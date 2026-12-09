import * as fs from 'fs';
import * as path from 'path';
import { CfnOutput, RemovalPolicy, Stack, StackProps } from 'aws-cdk-lib';
import * as acm from 'aws-cdk-lib/aws-certificatemanager';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as s3 from 'aws-cdk-lib/aws-s3';
import { Construct } from 'constructs';

export interface StaticSiteProps extends StackProps {
  host: string;
  redirectHosts?: string[];
  /** Single-page app: unknown paths serve /index.html */
  spa: boolean;
}

/** Private S3 bucket behind CloudFront with an ACM certificate. DNS is at Cloudflare. */
export class StaticSiteStack extends Stack {
  constructor(scope: Construct, id: string, props: StaticSiteProps) {
    super(scope, id, props);
    const redirects = props.redirectHosts ?? [];

    // No Route 53 zone: CloudFormation waits until the validation CNAME exists in Cloudflare.
    const certificate = new acm.Certificate(this, 'Certificate', {
      domainName: props.host,
      subjectAlternativeNames: redirects.length ? redirects : undefined,
      validation: acm.CertificateValidation.fromDns(),
    });

    const bucket = new s3.Bucket(this, 'Bucket', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      removalPolicy: RemovalPolicy.RETAIN,
    });

    const code = fs
      .readFileSync(path.join(__dirname, '..', 'functions', 'rewrite.js'), 'utf8')
      .replaceAll('__PRIMARY__', props.host)
      .replaceAll('__REDIRECTS__', redirects.join(','))
      .replaceAll('__SPA__', String(props.spa));
    const rewrite = new cloudfront.Function(this, 'Rewrite', {
      code: cloudfront.FunctionCode.fromInline(code),
      runtime: cloudfront.FunctionRuntime.JS_2_0,
    });

    const distribution = new cloudfront.Distribution(this, 'Distribution', {
      comment: `ClickQue: ${props.host}`,
      defaultRootObject: 'index.html',
      domainNames: [props.host, ...redirects],
      certificate,
      minimumProtocolVersion: cloudfront.SecurityPolicyProtocol.TLS_V1_2_2021,
      httpVersion: cloudfront.HttpVersion.HTTP2_AND_3,
      priceClass: cloudfront.PriceClass.PRICE_CLASS_200, // includes India edge locations
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(bucket),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
        responseHeadersPolicy: cloudfront.ResponseHeadersPolicy.SECURITY_HEADERS,
        compress: true,
        functionAssociations: [{ function: rewrite, eventType: cloudfront.FunctionEventType.VIEWER_REQUEST }],
      },
    });

    new CfnOutput(this, 'BucketName', { value: bucket.bucketName });
    new CfnOutput(this, 'DistributionId', { value: distribution.distributionId });
    new CfnOutput(this, 'DistributionDomainName', { value: distribution.distributionDomainName });
    new CfnOutput(this, 'CertificateArn', { value: certificate.certificateArn });
  }
}
