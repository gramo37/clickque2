#!/usr/bin/env node
import { App } from 'aws-cdk-lib';
import config from '../config.json';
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

new PhotosStack(app, 'ClickQue-Photos', {
  env: { account, region: config.photos.region },
  corsOrigins: config.photos.corsOrigins,
  processing: config.photos.processing,
  description: 'ClickQue event photos: private S3 bucket, processing queue + Lambda, API access policy',
});
