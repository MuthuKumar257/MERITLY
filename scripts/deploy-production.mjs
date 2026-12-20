import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.platform === 'win32' && process.env.LOCALAPPDATA) {
  const awsBinDir = path.join(process.env.LOCALAPPDATA, 'Programs', 'Amazon', 'AWSCLIV2');
  if (fs.existsSync(awsBinDir) && !(process.env.PATH || '').includes(awsBinDir)) {
    process.env.PATH = `${awsBinDir};${process.env.PATH || ''}`;
  }
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

function getArg(flag) {
  const idx = process.argv.indexOf(flag);
  return idx !== -1 && process.argv[idx + 1] ? process.argv[idx + 1].trim() : '';
}

const profile = getArg('--profile') || process.env.AWS_PROFILE || '';
const region = getArg('--region') || process.env.AWS_REGION || 'ap-south-1';
const envName = getArg('--env') || 'prod';
const prefix = getArg('--prefix') || process.env.TABLE_PREFIX || `meritly-${envName}-`;
const functionName = getArg('--function-name') || process.env.LAMBDA_FUNCTION_NAME || `meritly-${envName}-api`;
const roleName = getArg('--role-name') || process.env.LAMBDA_ROLE_NAME || `meritly-${envName}-lambda-role`;
const appName = getArg('--app-name') || process.env.AMPLIFY_APP_NAME || (envName === 'prod' ? 'meritly' : `meritly-${envName}`);
const dryRun = process.argv.includes('--dry-run');
const manualAmplify = process.argv.includes('--manual-amplify');

const commonFlags = [
  ...(profile ? ['--profile', profile] : []),
  '--region',
  region,
  ...(dryRun ? ['--dry-run'] : []),
];

function runNodeScript(scriptRel, extraArgs = []) {
  const scriptPath = path.join(rootDir, 'scripts', scriptRel);
  console.log(`\n=== Running scripts/${scriptRel} ===`);
  execFileSync('node', [scriptPath, ...extraArgs], {
    cwd: rootDir,
    stdio: 'inherit',
    env: {
      ...process.env,
      ...(profile ? { AWS_PROFILE: profile } : {}),
      AWS_REGION: region,
      TABLE_PREFIX: prefix,
    },
  });
}

async function main() {
  console.log(
    `Meritly Production Orchestrator -> env=${envName}, region=${region}, prefix=${prefix}, dryRun=${dryRun}`,
  );

  // 1. Ensure DynamoDB tables exist (skip mutation on dry-run)
  if (dryRun) {
    console.log(`[dry-run] Would initialize 16 DynamoDB tables with prefix "${prefix}" in ${region}`);
  } else {
    runNodeScript('create-tables.mjs', [...(profile ? ['--profile', profile] : []), '--region', region, '--prefix', prefix]);
  }

  // 2. Deploy Lambda (initially using current ALLOWED_ORIGINS/FRONTEND_URL or safe placeholder until Amplify URL is known)
  const initialOrigins = process.env.ALLOWED_ORIGINS || process.env.FRONTEND_URL || 'https://main.placeholder.amplifyapp.com';
  runNodeScript('deploy-lambda.mjs', [
    ...commonFlags,
    '--prefix',
    prefix,
    '--function-name',
    functionName,
    '--role-name',
    roleName,
    '--origins',
    initialOrigins,
  ]);

  if (dryRun) {
    console.log('[dry-run] Orchestration dry-run completed.');
    return;
  }

  // 3. Query Lambda Function URL and deploy Amplify with it
  const functionUrl = execFileSync(
    'aws',
    [
      'lambda',
      'get-function-url-config',
      '--function-name',
      functionName,
      '--region',
      region,
      ...(profile ? ['--profile', profile] : []),
      '--query',
      'FunctionUrl',
      '--output',
      'text',
    ],
    { encoding: 'utf8' },
  )
    .trim()
    .replace(/\/+$/, '');

  runNodeScript('deploy-amplify.mjs', [
    ...(profile ? ['--profile', profile] : []),
    '--region',
    region,
    '--app-name',
    appName,
    '--api-url',
    functionUrl,
    ...(manualAmplify ? ['--manual'] : []),
  ]);

  // 4. Sync Amplify production origin back into Lambda CORS & FRONTEND_URL
  const appsRaw = execFileSync(
    'aws',
    ['amplify', 'list-apps', '--region', region, ...(profile ? ['--profile', profile] : []), '--output', 'json'],
    { encoding: 'utf8' },
  );
  const app = (JSON.parse(appsRaw).apps || []).find((a) => a.name === appName);
  if (app) {
    const prodOrigin = `https://main.${app.defaultDomain}`;
    runNodeScript('deploy-lambda.mjs', [
      ...(profile ? ['--profile', profile] : []),
      '--region',
      region,
      '--prefix',
      prefix,
      '--function-name',
      functionName,
      '--role-name',
      roleName,
      '--origins',
      prodOrigin,
    ]);
  }

  // 5. Verify full deployment
  runNodeScript('verify-deployment.mjs', [
    ...(profile ? ['--profile', profile] : []),
    '--region',
    region,
    '--prefix',
    prefix,
    '--function-name',
    functionName,
    '--app-name',
    appName,
  ]);
}

main().catch((err) => {
  console.error('ORCHESTRATION FAILED:', err.message);
  process.exit(1);
});
