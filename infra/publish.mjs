// Upload a site to its bucket and refresh CloudFront.
//   node publish.mjs web   -> ../clickque.app        (clickque.app)
//   node publish.mjs app   -> ../frontend (built)    (app.clickque.app)
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const API_URL = 'https://api.clickque.app';
const target = process.argv[2];
const stack = { web: 'ClickQue-Web', app: 'ClickQue-App' }[target];
if (!stack) {
  console.error('Usage: node publish.mjs web|app');
  process.exit(1);
}

const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: 'inherit', shell: process.platform === 'win32', ...opts });
const aws = (args) => execFileSync('aws', args, { encoding: 'utf8', shell: process.platform === 'win32' }).trim();

const outputs = Object.fromEntries(
  JSON.parse(aws(['cloudformation', 'describe-stacks', '--region', 'us-east-1', '--stack-name', stack, '--query', 'Stacks[0].Outputs', '--output', 'json']))
    .map((o) => [o.OutputKey, o.OutputValue]),
);
const bucket = `s3://${outputs.BucketName}`;

if (target === 'app') {
  const dir = path.join(root, 'frontend');
  run('npm', ['run', 'build'], { cwd: dir, env: { ...process.env, VITE_API_URL: API_URL } });
  const dist = path.join(dir, 'dist');
  // Hashed assets never change: cache for a year. index.html must always be fresh.
  run('aws', ['s3', 'sync', dist, bucket, '--delete', '--exclude', 'index.html', '--cache-control', 'public,max-age=31536000,immutable']);
  run('aws', ['s3', 'cp', path.join(dist, 'index.html'), `${bucket}/index.html`, '--cache-control', 'no-cache']);
} else {
  // Plain files without hashes: short cache, refreshed by the invalidation below.
  run('aws', ['s3', 'sync', path.join(root, 'clickque.app'), bucket, '--delete', '--cache-control', 'public,max-age=300']);
}

run('aws', ['cloudfront', 'create-invalidation', '--distribution-id', outputs.DistributionId, '--paths', '/*', '--query', 'Invalidation.Id', '--output', 'text']);
console.log(`\nPublished ${target} to ${bucket}`);
