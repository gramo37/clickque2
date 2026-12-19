import { CfnOutput, RemovalPolicy, Stack, StackProps } from 'aws-cdk-lib';
import * as acm from 'aws-cdk-lib/aws-certificatemanager';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as ecr from 'aws-cdk-lib/aws-ecr';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import { Construct } from 'constructs';

export interface ApiStackProps extends StackProps {
  host: string;
  /** Port the container listens on (PORT in backend/docker-compose.yml). The server lets CloudFront reach 4000-4009. */
  port: number;
  /** ACM certificate for host, in us-east-1. Empty: the API is served on its *.cloudfront.net address only. */
  certificateArn: string;
}

/**
 * The API on the shared EC2 server: its image repository, the server's permission to pull it and to
 * queue photos, and CloudFront in front of it for HTTPS.
 *
 * The server itself belongs to another project. All this needs from it are two SSM parameters,
 * /server/host and /server/role-name. `npm run publish:api` ships the container.
 */
export class ApiStack extends Stack {
  constructor(scope: Construct, id: string, props: ApiStackProps) {
    super(scope, id, props);

    const repo = new ecr.Repository(this, 'Repo', {
      repositoryName: 'clickque-api',
      lifecycleRules: [{ description: 'Keep the last 5 images', maxImageCount: 5 }],
      removalPolicy: RemovalPolicy.RETAIN,
    });

    const serverRole = iam.Role.fromRoleName(this, 'ServerRole', ssm.StringParameter.valueForStringParameter(this, '/server/role-name'));
    repo.grantPull(serverRole);
    serverRole.addToPrincipalPolicy(
      new iam.PolicyStatement({
        actions: ['sqs:SendMessage'],
        resources: [this.formatArn({ service: 'sqs', resource: 'clickque-photo-processing' })],
      }),
    );

    const cdn = new cloudfront.Distribution(this, 'Cdn', {
      comment: `ClickQue API: ${props.host}`,
      domainNames: props.certificateArn ? [props.host] : undefined,
      certificate: props.certificateArn ? acm.Certificate.fromCertificateArn(this, 'Certificate', props.certificateArn) : undefined,
      priceClass: cloudfront.PriceClass.PRICE_CLASS_200, // includes India edge locations
      defaultBehavior: {
        origin: new origins.HttpOrigin(ssm.StringParameter.valueForStringParameter(this, '/server/host'), {
          protocolPolicy: cloudfront.OriginProtocolPolicy.HTTP_ONLY,
          httpPort: props.port,
        }),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.HTTPS_ONLY,
        allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
        cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
        originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
      },
    });

    new CfnOutput(this, 'RepoUri', { value: repo.repositoryUri });
    new CfnOutput(this, 'ApiCdnDomain', { value: cdn.distributionDomainName, description: `CNAME target for ${props.host} (DNS only in Cloudflare)` });
  }
}
