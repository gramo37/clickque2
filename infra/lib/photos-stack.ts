import * as path from 'node:path';
import { CfnOutput, Duration, RemovalPolicy, Stack, StackProps } from 'aws-cdk-lib';
import { Platform } from 'aws-cdk-lib/aws-ecr-assets';
import * as events from 'aws-cdk-lib/aws-events';
import * as targets from 'aws-cdk-lib/aws-events-targets';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import { SqsEventSource } from 'aws-cdk-lib/aws-lambda-event-sources';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as sqs from 'aws-cdk-lib/aws-sqs';
import { Construct } from 'constructs';

export interface ProcessingConfig {
  memoryMb: number;
  timeoutSeconds: number;
  /** Most Lambdas running at once. Keep under the account's concurrency limit for the region. */
  maxConcurrency: number;
  /** SSM SecureString holding the API's DATABASE_URL. Created by hand, so the secret never enters CloudFormation. */
  databaseUrlParameter: string;
  /** How often the sweep queues uploads whose confirmation never reached the API. */
  sweepMinutes: number;
}

/** The Cloudflare R2 bucket that holds the photos. It is created in Cloudflare, not by this stack. */
export interface R2Config {
  accountId: string;
  bucket: string;
  /** SSM SecureStrings holding the R2 API token's keys, created by hand like the database URL. */
  accessKeyIdParameter: string;
  secretAccessKeyParameter: string;
}

/** Deletes photos 30 days after a plan ends, after two warning emails (backend/app/cleanup.py). */
export interface CleanupConfig {
  enabled: boolean;
  everyHours: number;
  /** SSM SecureString holding the Resend API key, created by hand. Must exist before `enabled` is true. */
  resendApiKeyParameter: string;
  /** Sender of the emails. Its domain must be verified in Resend. */
  emailFrom: string;
}

export interface PhotosStackProps extends StackProps {
  processing: ProcessingConfig;
  r2: R2Config;
  cleanup: CleanupConfig;
  /** Base URL of the app, for links in emails. */
  appUrl: string;
}

/**
 * The pipeline that processes event photos. The photos themselves live in a private Cloudflare R2
 * bucket; browsers upload and view them through presigned URLs issued by the API.
 *
 *   browser PUT to R2 -> API confirm -> SQS queue -> Lambda (thumbnails + faces) -> R2 + database
 *                                       3 failed tries -> dead-letter queue
 *   every few minutes: schedule -> Lambda sweep -> queues uploads whose confirm never arrived
 *   every few hours: schedule -> cleanup Lambda -> warns, then deletes photos 30 days after a plan ends
 *
 * R2 cannot notify SQS, which is why the API queues each upload and the sweep catches the rest.
 * Attach the managed policy to whatever identity the API server runs as (EC2 instance role or an IAM user).
 */
export class PhotosStack extends Stack {
  constructor(scope: Construct, id: string, props: PhotosStackProps) {
    super(scope, id, props);
    const cfg = props.processing;
    const r2 = props.r2;
    const cleanup = props.cleanup;

    // ---------- Processing queue ----------

    const deadLetters = new sqs.Queue(this, 'ProcessingDeadLetters', {
      queueName: 'clickque-photo-processing-dlq',
      retentionPeriod: Duration.days(14),
      encryption: sqs.QueueEncryption.SQS_MANAGED,
      enforceSSL: true,
    });

    const queue = new sqs.Queue(this, 'ProcessingQueue', {
      queueName: 'clickque-photo-processing',
      // AWS recommends at least 6x the function timeout, so a message is not handed out again mid-run.
      visibilityTimeout: Duration.seconds(cfg.timeoutSeconds * 6),
      retentionPeriod: Duration.days(4),
      encryption: sqs.QueueEncryption.SQS_MANAGED,
      enforceSSL: true,
      deadLetterQueue: { queue: deadLetters, maxReceiveCount: 3 },
    });

    // ---------- Processing Lambda ----------

    const logGroup = new logs.LogGroup(this, 'ProcessorLogs', {
      logGroupName: '/aws/lambda/clickque-photo-processor',
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    const asset = {
      file: 'Dockerfile.lambda',
      platform: Platform.LINUX_ARM64,
      // Keep the virtualenv, local databases and secrets out of the asset (cdk.out) and the build.
      exclude: ['.venv', 'models', '**/__pycache__', '*.db', '.env', '.env.*'],
    };
    const backend = path.join(__dirname, '..', '..', 'backend');

    const processor = new lambda.DockerImageFunction(this, 'Processor', {
      functionName: 'clickque-photo-processor',
      description: 'Makes web copies and thumbnails of event photos and indexes their faces',
      code: lambda.DockerImageCode.fromImageAsset(backend, asset),
      architecture: lambda.Architecture.ARM_64,
      memorySize: cfg.memoryMb,
      timeout: Duration.seconds(cfg.timeoutSeconds),
      logGroup,
    });

    const secrets: Record<string, string> = {
      DATABASE_URL: cfg.databaseUrlParameter,
      R2_ACCESS_KEY_ID: r2.accessKeyIdParameter,
      R2_SECRET_ACCESS_KEY: r2.secretAccessKeyParameter,
    };
    this.giveSecrets(processor, secrets);
    processor.addEnvironment('R2_ACCOUNT_ID', r2.accountId);
    processor.addEnvironment('R2_BUCKET', r2.bucket);
    processor.addEnvironment('SQS_QUEUE_URL', queue.queueUrl);
    queue.grantSendMessages(processor); // the sweep queues photos

    processor.addEventSource(
      new SqsEventSource(queue, {
        batchSize: 1, // one photo per run: the most parallel within maxConcurrency, and a bad photo retries alone
        maxConcurrency: cfg.maxConcurrency,
        reportBatchItemFailures: true,
      }),
    );

    new events.Rule(this, 'Sweep', {
      description: 'Queues uploads whose confirmation never reached the API (R2 cannot notify SQS)',
      schedule: events.Schedule.rate(Duration.minutes(cfg.sweepMinutes)),
      targets: [new targets.LambdaFunction(processor, { event: events.RuleTargetInput.fromObject({ sweep: true }) })],
    });

    // ---------- Cleanup Lambda ----------

    if (cleanup.enabled) {
      // The same image with another entry point. Its own function, so that a missing Resend key or a long
      // deletion cannot hold up photo processing.
      const cleaner = new lambda.DockerImageFunction(this, 'Cleaner', {
        functionName: 'clickque-cleanup',
        description: 'Warns about and deletes photos 30 days after a plan ends',
        code: lambda.DockerImageCode.fromImageAsset(backend, { ...asset, cmd: ['app.cleanup_handler.handler'] }),
        architecture: lambda.Architecture.ARM_64,
        memorySize: 512,
        timeout: Duration.minutes(10),
        environment: {
          R2_ACCOUNT_ID: r2.accountId,
          R2_BUCKET: r2.bucket,
          FRONTEND_URL: props.appUrl,
          EMAIL_FROM: cleanup.emailFrom,
        },
        logGroup: new logs.LogGroup(this, 'CleanerLogs', {
          logGroupName: '/aws/lambda/clickque-cleanup',
          retention: logs.RetentionDays.ONE_MONTH,
          removalPolicy: RemovalPolicy.DESTROY,
        }),
      });
      this.giveSecrets(cleaner, { ...secrets, RESEND_API_KEY: cleanup.resendApiKeyParameter });
      new events.Rule(this, 'Cleanup', {
        description: 'Warns about and deletes photos whose plan ended',
        schedule: events.Schedule.rate(Duration.hours(cleanup.everyHours)),
        targets: [new targets.LambdaFunction(cleaner)],
      });
    }

    // ---------- API access ----------

    const policy = new iam.ManagedPolicy(this, 'ApiAccess', {
      managedPolicyName: 'ClickQuePhotosAccess',
      // Changing the description replaces the policy, which would drop its hand-made attachment to the
      // API server's role. Keep it as is; the statements below can change freely.
      description: 'Lets the ClickQue API read, write and delete event photos',
      // Photos are in R2 now (its own API token); the API only needs to queue them.
      statements: [new iam.PolicyStatement({ actions: ['sqs:SendMessage'], resources: [queue.queueArn] })],
    });

    new CfnOutput(this, 'ApiPolicyArn', { value: policy.managedPolicyArn });
    new CfnOutput(this, 'QueueUrl', { value: queue.queueUrl, description: 'Set as SQS_QUEUE_URL in the API .env' });
    new CfnOutput(this, 'DeadLetterQueueUrl', { value: deadLetters.queueUrl });
    new CfnOutput(this, 'ProcessorFunctionName', { value: processor.functionName });
  }

  /** Let a function read secrets from SSM when a container starts (app/lambda_secrets.py). They never go in its environment here. */
  private giveSecrets(fn: lambda.Function, secrets: Record<string, string>) {
    fn.addEnvironment(
      'SECRET_PARAMS',
      Object.entries(secrets)
        .map(([name, param]) => `${name}=${param}`)
        .join(','),
    );
    fn.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['ssm:GetParameters'],
        resources: Object.values(secrets).map((param) =>
          this.formatArn({ service: 'ssm', resource: 'parameter', resourceName: param.replace(/^\//, '') }),
        ),
      }),
    );
  }
}
