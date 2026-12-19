// Build the API image, push it to ECR and restart the API on the server.
//   npm run publish:api       image + backend/docker-compose.yml
//   npm run publish:api:env   the same, after uploading backend/.env.production
// The compose file and .env are kept in Parameter Store (/apps/clickque/), so a replaced server
// starts the API by itself.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { region } = JSON.parse(readFileSync(new URL('./config.json', import.meta.url), 'utf8')).api;
const backend = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'backend');
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { cwd: backend, stdio: 'inherit', ...opts });
const aws = (...args) =>
  execFileSync('aws', [...args, '--region', region, '--no-cli-pager'], { cwd: backend, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();

const account = aws('sts', 'get-caller-identity', '--query', 'Account', '--output', 'text');
const registry = `${account}.dkr.ecr.${region}.amazonaws.com`;
const image = `${registry}/clickque-api`;
const tag = new Date().toISOString().replace(/\D/g, '').slice(0, 14);

run('docker', ['login', '--username', 'AWS', '--password-stdin', registry], {
  input: aws('ecr', 'get-login-password'),
  stdio: ['pipe', 'inherit', 'inherit'],
});
run('docker', ['build', '--platform', 'linux/amd64', '--provenance=false', '-t', `${image}:${tag}`, '-t', `${image}:latest`, '.']);
run('docker', ['push', `${image}:${tag}`]);
run('docker', ['push', `${image}:latest`]);

if (process.argv.includes('--env')) {
  if (!existsSync(path.join(backend, '.env.production'))) throw new Error('backend/.env.production is missing (see README > Deploying > API)');
  aws('ssm', 'put-parameter', '--name', '/apps/clickque/env', '--type', 'SecureString', '--overwrite', '--value', 'file://.env.production');
  console.log('Uploaded .env.production');
}
aws('ssm', 'put-parameter', '--name', '/apps/clickque/compose', '--type', 'String', '--overwrite', '--value', 'file://docker-compose.yml');

const id = aws('ssm', 'send-command', '--document-name', 'server-app-up', '--targets', 'Key=tag:Role,Values=apps-server',
  '--parameters', 'app=clickque', '--query', 'Command.CommandId', '--output', 'text');
console.log(`Restarting the API (${id})`);
let status;
do {
  await new Promise((r) => setTimeout(r, 3000));
  status = aws('ssm', 'list-command-invocations', '--command-id', id, '--query', 'CommandInvocations[0].Status', '--output', 'text');
} while (['Pending', 'InProgress', 'Delayed', 'None', ''].includes(status));
console.log(aws('ssm', 'list-command-invocations', '--command-id', id, '--details', '--query', 'CommandInvocations[0].CommandPlugins[0].Output', '--output', 'text'));
if (status !== 'Success') {
  console.error(`Deploy failed: ${status}`);
  process.exit(1);
}
