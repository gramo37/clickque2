#!/usr/bin/env node
import { App } from 'aws-cdk-lib';
import config from '../config.json';
import { ApiStack } from '../lib/api-stack';
import { PhotosStack } from '../lib/photos-stack';
import { StaticSiteStack } from '../lib/static-site-stack';

const account = process.env.CDK_DEFAULT_ACCOUNT;
const app = new App();

// CloudFront only accepts ACM certificates from us-east-1.
new StaticSiteStack(app, 'ClickQue-Web', {
  env: { account, region: 'us-east-1' },
  host: config.web.host,
  redirectHosts: config.web.redirectHosts,
  spa: false,
  description: 'ClickQue marketing site (clickque.app): S3 + CloudFront',
});

new StaticSiteStack(app, 'ClickQue-App', {
  env: { account, region: 'us-east-1' },
  host: config.app.host,
  spa: true,
  description: 'ClickQue app (app.clickque.app): S3 + CloudFront',
});

// Not "ClickQue-Api": the retired "Clickque-Api" stack differs from that only in case.
new ApiStack(app, 'ClickQue-Backend', {
  env: { account, region: config.api.region },
  host: config.api.host,
  port: config.api.port,
  certificateArn: config.api.certificateArn,
  description: 'ClickQue API (api.clickque.app): image repository, server permissions, CloudFront',
});

new PhotosStack(app, 'ClickQue-Photos', {
  env: { account, region: config.photos.region },
  processing: config.photos.processing,
  r2: config.photos.r2,
  cleanup: config.photos.cleanup,
  appUrl: `https://${config.app.host}`,
  description: 'ClickQue event photos: processing queue + Lambda for photos in Cloudflare R2, API access policy',
});
