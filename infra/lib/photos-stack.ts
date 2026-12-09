import * as path from 'node:path';
import { CfnOutput, Duration, RemovalPolicy, Stack, StackProps } from 'aws-cdk-lib';
import { Platform } from 'aws-cdk-lib/aws-ecr-assets';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import { SqsEventSource } from 'aws-cdk-lib/aws-lambda-event-sources';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as s3n from 'aws-cdk-lib/aws-s3-notifications';
import * as sqs from 'aws-cdk-lib/aws-sqs';
import { Construct } from 'constructs';

export interface ProcessingConfig {
  memoryMb: number;
  timeoutSeconds: number;
  /** Most Lambdas running at once. Keep under the account's concurrency limit for the region. */
  maxConcurrency: number;
  /** SSM SecureString holding the API's DATABASE_URL. Created by hand, so the secret never enters CloudFormation. */
  databaseUrlParameter: string;
}

export interface PhotosStackProps extends StackProps {
  corsOrigins: string[];
  processing: ProcessingConfig;
}

/** Originals uploaded by browsers land here; must match UPLOAD_PREFIX in backend/app/storage.py. */
const UPLOAD_PREFIX = 'uploads/';

/**
 * Private bucket for event photos, and the pipeline that processes them.
 * Browsers upload and view through presigned URLs issued by the API, so the bucket is never public.
 *
 *   browser PUT uploads/... -> S3 event -> SQS queue -> Lambda (thumbnails + faces) -> S3 + database
 *                                          3 failed tries -> dead-letter queue
 *
 * Attach the managed policy to whatever identity the API server runs as (EC2 instance role or an IAM user).
 */
export class PhotosStack extends Stack {
  constructor(scope: Construct, id: string, props: PhotosStackProps) {
    super(scope, id, props);
    const cfg = props.processing;

    const bucket = new s3.Bucket(this, 'Bucket', {
      bucketName: `clickque-photos-${this.account}`,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      removalPolicy: RemovalPolicy.RETAIN,
      cors: [
        {
          allowedOrigins: props.corsOrigins,
          allowedMethods: [s3.HttpMethods.PUT, s3.HttpMethods.GET, s3.HttpMethods.HEAD],
          allowedHeaders: ['Content-Type'],
          maxAge: 3600,
        },
      ],
      lifecycleRules: [{ abortIncompleteMultipartUploadAfter: Duration.days(2) }],
    });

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

    // Only originals start processing; the web copies and thumbnails it writes live under buckets/.
    bucket.addEventNotification(s3.EventType.OBJECT_CREATED, new s3n.SqsDestination(queue), {
      prefix: UPLOAD_PREFIX,
    });

    // ---------- Processing Lambda ----------

    const logGroup = new logs.LogGroup(this, 'ProcessorLogs', {
      logGroupName: '/aws/lambda/clickque-photo-processor',
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    const processor = new lambda.DockerImageFunction(this, 'Processor', {
      functionName: 'clickque-photo-processor',
      description: 'Makes web copies and thumbnails of event photos and indexes their faces',
      code: lambda.DockerImageCode.fromImageAsset(path.join(__dirname, '..', '..', 'backend'), {
        file: 'Dockerfile.lambda',
        platform: Platform.LINUX_ARM64,
        // Keep the virtualenv, local databases and secrets out of the asset (cdk.out) and the build.
        exclude: ['.venv', 'models', '**/__pycache__', '*.db', '.env', '.env.*'],
      }),
      architecture: lambda.Architecture.ARM_64,
      memorySize: cfg.memoryMb,
      timeout: Duration.seconds(cfg.timeoutSeconds),
      logGroup,
      environment: {
        S3_BUCKET: bucket.bucketName,
        S3_REGION: this.region,
        DATABASE_URL_PARAM: cfg.databaseUrlParameter,
      },
    });

    bucket.grantReadWrite(processor);
    processor.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['ssm:GetParameter'],
        resources: [
          this.formatArn({
            service: 'ssm',
            resource: 'parameter',
            resourceName: cfg.databaseUrlParameter.replace(/^\//, ''),
          }),
        ],
      }),
    );

    processor.addEventSource(
      new SqsEventSource(queue, {
        batchSize: 1, // one photo per run: the most parallel within maxConcurrency, and a bad photo retries alone
        maxConcurrency: cfg.maxConcurrency,
        reportBatchItemFailures: true,
      }),
    );

    // ---------- API access ----------

    const policy = new iam.ManagedPolicy(this, 'ApiAccess', {
      managedPolicyName: 'ClickQuePhotosAccess',
      // Changing the description replaces the policy, which would drop its hand-made attachment to the
      // API server's role. Keep it as is; the statements below can change freely.
      description: 'Lets the ClickQue API read, write and delete event photos',
      statements: [
        new iam.PolicyStatement({
          actions: ['s3:GetObject', 's3:PutObject', 's3:DeleteObject'],
          resources: [bucket.arnForObjects('*')],
        }),
        new iam.PolicyStatement({ actions: ['s3:ListBucket'], resources: [bucket.bucketArn] }),
        new iam.PolicyStatement({ actions: ['sqs:SendMessage'], resources: [queue.queueArn] }),
      ],
    });

    new CfnOutput(this, 'BucketName', { value: bucket.bucketName });
    new CfnOutput(this, 'ApiPolicyArn', { value: policy.managedPolicyArn });
    new CfnOutput(this, 'QueueUrl', { value: queue.queueUrl, description: 'Set as SQS_QUEUE_URL in the API .env' });
    new CfnOutput(this, 'DeadLetterQueueUrl', { value: deadLetters.queueUrl });
    new CfnOutput(this, 'ProcessorFunctionName', { value: processor.functionName });
  }
}
