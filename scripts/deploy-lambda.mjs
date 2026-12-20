import { execFileSync, execSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const backendDir = path.join(rootDir, 'backend');
const distDir = path.join(backendDir, 'dist');
const zipPath = path.join(distDir, 'function.zip');

function getArg(flag) {
  const idx = process.argv.indexOf(flag);
  return idx !== -1 && process.argv[idx + 1] ? process.argv[idx + 1].trim() : '';
}

const dryRun = process.argv.includes('--dry-run');
const rotateSecrets = process.argv.includes('--rotate-secrets');
const cliProfile = getArg('--profile');
if (cliProfile) process.env.AWS_PROFILE = cliProfile;

// Ensure Windows AWS CLI v2 install path is searchable in non-login shells
if (process.platform === 'win32' && process.env.LOCALAPPDATA) {
  const awsBinDir = path.join(process.env.LOCALAPPDATA, 'Programs', 'Amazon', 'AWSCLIV2');
  if (fs.existsSync(awsBinDir) && !(process.env.PATH || '').includes(awsBinDir)) {
    process.env.PATH = `${awsBinDir};${process.env.PATH || ''}`;
  }
}

const region = getArg('--region') || process.env.AWS_REGION || 'ap-south-1';
const functionName = getArg('--function-name') || process.env.LAMBDA_FUNCTION_NAME || 'meritly-prod-api';
const roleName = getArg('--role-name') || process.env.LAMBDA_ROLE_NAME || 'meritly-prod-lambda-role';
const tablePrefix =
  getArg('--prefix') || process.env.TABLE_PREFIX || process.env.DYNAMODB_TABLE_PREFIX || 'meritly-prod-';
const frontendOriginsRaw = (
  getArg('--origins') ||
  process.env.ALLOWED_ORIGINS ||
  process.env.FRONTEND_URL ||
  ''
).trim();

function fail(msg) {
  console.error(`DEPLOYMENT CONFIG ERROR: ${msg}`);
  process.exit(1);
}

if (!tablePrefix) fail('TABLE_PREFIX must be set (e.g. meritly-prod-).');
if (!frontendOriginsRaw || frontendOriginsRaw.includes('*')) {
  fail('FRONTEND_URL / ALLOWED_ORIGINS must be set to an explicit HTTPS origin (no wildcard *).');
}

const allowedOriginsList = frontendOriginsRaw
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

function runAws(args) {
  return execFileSync('aws', [...args, '--region', region], {
    cwd: rootDir,
    stdio: 'pipe',
    encoding: 'utf8',
  }).trim();
}

function runShell(cmd, cwd = rootDir) {
  console.log(`> ${cmd}`);
  return execSync(cmd, { cwd, stdio: 'pipe', encoding: 'utf8' }).trim();
}

function isStrongSecret(val) {
  return typeof val === 'string' && val.trim().length >= 32 && !val.includes('change-me');
}

async function resolveSecrets(lambdaExists) {
  let existingVars = {};
  if (lambdaExists) {
    try {
      const raw = runAws([
        'lambda',
        'get-function-configuration',
        '--function-name',
        functionName,
        '--query',
        'Environment.Variables',
        '--output',
        'json',
      ]);
      existingVars = JSON.parse(raw || '{}') || {};
    } catch {
      existingVars = {};
    }
  }

  const envJwt = (process.env.JWT_SECRET || '').trim();
  const envRefresh = (process.env.JWT_REFRESH_SECRET || process.env.REFRESH_TOKEN_SECRET || '').trim();
  const envOtp = (process.env.OTP_SECRET || '').trim();

  const jwtSecret = isStrongSecret(envJwt)
    ? envJwt
    : !rotateSecrets && isStrongSecret(existingVars.JWT_SECRET)
      ? existingVars.JWT_SECRET
      : crypto.randomBytes(48).toString('hex');

  const refreshSecret = isStrongSecret(envRefresh)
    ? envRefresh
    : !rotateSecrets && isStrongSecret(existingVars.JWT_REFRESH_SECRET)
      ? existingVars.JWT_REFRESH_SECRET
      : crypto.randomBytes(48).toString('hex');

  const otpSecret = isStrongSecret(envOtp)
    ? envOtp
    : !rotateSecrets && isStrongSecret(existingVars.OTP_SECRET)
      ? existingVars.OTP_SECRET
      : crypto.randomBytes(48).toString('hex');

  return { jwtSecret, refreshSecret, otpSecret, reusedExisting: Boolean(lambdaExists && !rotateSecrets && isStrongSecret(existingVars.JWT_SECRET)) };
}

async function main() {
  const accountId = runAws(['sts', 'get-caller-identity', '--query', 'Account', '--output', 'text']);

  if (dryRun) {
    console.log(
      JSON.stringify(
        {
          dryRun: true,
          accountId,
          region,
          functionName,
          roleName,
          tablePrefix,
          allowedOrigins: allowedOriginsList,
        },
        null,
        2,
      ),
    );
    return;
  }

  fs.mkdirSync(distDir, { recursive: true });

  const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const npxBin = process.platform === 'win32' ? 'npx.cmd' : 'npx';

  // 1. Validate TypeScript compilation before bundling
  console.log('Building backend TypeScript...');
  runShell(`${npmBin} --workspace=backend run build`, rootDir);

  // 2. Bundle backend handler with esbuild (Node.js 22 ESM, @aws-sdk/* externalized to Lambda runtime)
  console.log('Bundling backend with esbuild...');
  runShell(
    `${npxBin} esbuild src/handler.ts --bundle --platform=node --target=node22 --format=esm --outfile=dist/index.mjs --external:@aws-sdk/* --banner:js="import { createRequire } from 'module'; const require = createRequire(import.meta.url);"`,
    backendDir,
  );

  // 3. Create deployment ZIP
  if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);
  if (process.platform === 'win32') {
    runShell(
      `powershell -NoProfile -Command "Compress-Archive -Path '${path.join(distDir, 'index.mjs')}' -DestinationPath '${zipPath}' -Force"`,
    );
  } else {
    runShell(`zip -j "${zipPath}" "${path.join(distDir, 'index.mjs')}"`);
  }
  console.log(`Created deployment package: ${zipPath}`);

  // 4. Ensure least-privilege IAM execution role scoped strictly to tablePrefix*
  let roleArn = '';
  let createdRole = false;
  try {
    roleArn = runAws(['iam', 'get-role', '--role-name', roleName, '--query', 'Role.Arn', '--output', 'text']);
  } catch {
    const trustPolicy = JSON.stringify({
      Version: '2012-10-17',
      Statement: [
        {
          Effect: 'Allow',
          Principal: { Service: 'lambda.amazonaws.com' },
          Action: 'sts:AssumeRole',
        },
      ],
    });
    const trustFile = path.join(distDir, 'trust-policy.json');
    fs.writeFileSync(trustFile, trustPolicy);
    roleArn = runAws([
      'iam',
      'create-role',
      '--role-name',
      roleName,
      '--assume-role-policy-document',
      `file://${trustFile}`,
      '--query',
      'Role.Arn',
      '--output',
      'text',
    ]);
    runAws([
      'iam',
      'attach-role-policy',
      '--role-name',
      roleName,
      '--policy-arn',
      'arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole',
    ]);
    createdRole = true;
  }

  const ddbPolicy = JSON.stringify({
    Version: '2012-10-17',
    Statement: [
      {
        Effect: 'Allow',
        Action: [
          'dynamodb:GetItem',
          'dynamodb:PutItem',
          'dynamodb:UpdateItem',
          'dynamodb:DeleteItem',
          'dynamodb:Query',
          'dynamodb:ConditionCheckItem',
        ],
        Resource: [
          `arn:aws:dynamodb:${region}:${accountId}:table/${tablePrefix}*`,
          `arn:aws:dynamodb:${region}:${accountId}:table/${tablePrefix}*/index/*`,
        ],
      },
    ],
  });
  const ddbPolicyFile = path.join(distDir, 'ddb-policy.json');
  fs.writeFileSync(ddbPolicyFile, ddbPolicy);
  runAws([
    'iam',
    'put-role-policy',
    '--role-name',
    roleName,
    '--policy-name',
    'MeritlyDynamoAccess',
    '--policy-document',
    `file://${ddbPolicyFile}`,
  ]);

  if (createdRole) {
    console.log('Waiting 10s for IAM role propagation...');
    await new Promise((r) => setTimeout(r, 10_000));
  }

  // 5. Ensure CloudWatch Log Group with 14-day retention for cost control
  const logGroupName = `/aws/lambda/${functionName}`;
  try {
    runAws(['logs', 'create-log-group', '--log-group-name', logGroupName]);
  } catch {
    // Log group already exists
  }
  try {
    runAws(['logs', 'put-retention-policy', '--log-group-name', logGroupName, '--retention-in-days', '14']);
  } catch {
    // Ignore if already configured or unsupported
  }

  // 6. Check existing Lambda & preserve existing secrets unless rotating
  let exists = false;
  try {
    runAws(['lambda', 'get-function', '--function-name', functionName]);
    exists = true;
  } catch {
    exists = false;
  }

  const { jwtSecret, refreshSecret, otpSecret, reusedExisting } = await resolveSecrets(exists);
  console.log(
    reusedExisting
      ? 'Preserving existing Lambda signing secrets.'
      : 'Configured newly generated cryptographic signing secrets in Lambda environment.',
  );

  const envVars = {
    Variables: {
      NODE_ENV: 'production',
      STORAGE_MODE: 'aws',
      TABLE_PREFIX: tablePrefix,
      FRONTEND_URL: allowedOriginsList[0] || '',
      ALLOWED_ORIGINS: allowedOriginsList.join(','),
      JWT_SECRET: jwtSecret,
      JWT_REFRESH_SECRET: refreshSecret,
      OTP_SECRET: otpSecret,
      ACCESS_TOKEN_EXPIRY: process.env.ACCESS_TOKEN_EXPIRY || '15m',
      REFRESH_TOKEN_EXPIRY_DAYS: process.env.REFRESH_TOKEN_EXPIRY_DAYS || '7',
      OTP_EXPIRY_MINUTES: process.env.OTP_EXPIRY_MINUTES || '10',
    },
  };
  const envFile = path.join(distDir, 'lambda-env.json');
  fs.writeFileSync(envFile, JSON.stringify(envVars));

  try {
    if (!exists) {
      runAws([
        'lambda',
        'create-function',
        '--function-name',
        functionName,
        '--runtime',
        'nodejs22.x',
        '--architectures',
        'x86_64',
        '--role',
        roleArn,
        '--handler',
        'index.handler',
        '--memory-size',
        '512',
        '--timeout',
        '30',
        '--zip-file',
        `fileb://${zipPath}`,
        '--environment',
        `file://${envFile}`,
      ]);
    } else {
      runAws([
        'lambda',
        'update-function-code',
        '--function-name',
        functionName,
        '--zip-file',
        `fileb://${zipPath}`,
      ]);
      runAws(['lambda', 'wait', 'function-updated', '--function-name', functionName]);
      runAws([
        'lambda',
        'update-function-configuration',
        '--function-name',
        functionName,
        '--role',
        roleArn,
        '--handler',
        'index.handler',
        '--runtime',
        'nodejs22.x',
        '--memory-size',
        '512',
        '--timeout',
        '30',
        '--environment',
        `file://${envFile}`,
      ]);
    }
  } finally {
    // Always remove temporary plaintext secret file from local disk
    if (fs.existsSync(envFile)) fs.unlinkSync(envFile);
  }

  runAws(['lambda', 'wait', 'function-updated', '--function-name', functionName]);
  const fnCfgRaw = runAws([
    'lambda',
    'get-function-configuration',
    '--function-name',
    functionName,
    '--output',
    'json',
  ]);
  const fnCfg = JSON.parse(fnCfgRaw);
  if (fnCfg.State !== 'Active' || fnCfg.LastUpdateStatus !== 'Successful') {
    fail(`Lambda status unexpected: State=${fnCfg.State}, LastUpdateStatus=${fnCfg.LastUpdateStatus}`);
  }

  // 7. Configure Lambda Function URL (HTTPS, BUFFERED, restricted CORS)
  const corsConfig = JSON.stringify({
    AllowOrigins: allowedOriginsList,
    AllowMethods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'],
    AllowHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key', 'X-Request-Id'],
    MaxAge: 600,
  });
  const corsFile = path.join(distDir, 'url-cors.json');
  fs.writeFileSync(corsFile, corsConfig);

  let functionUrl = '';
  try {
    functionUrl = runAws([
      'lambda',
      'get-function-url-config',
      '--function-name',
      functionName,
      '--query',
      'FunctionUrl',
      '--output',
      'text',
    ]);
    runAws([
      'lambda',
      'update-function-url-config',
      '--function-name',
      functionName,
      '--auth-type',
      'NONE',
      '--invoke-mode',
      'BUFFERED',
      '--cors',
      `file://${corsFile}`,
    ]);
  } catch {
    functionUrl = runAws([
      'lambda',
      'create-function-url-config',
      '--function-name',
      functionName,
      '--auth-type',
      'NONE',
      '--invoke-mode',
      'BUFFERED',
      '--cors',
      `file://${corsFile}`,
      '--query',
      'FunctionUrl',
      '--output',
      'text',
    ]);
  }

  // Ensure both required public Function URL resource permissions exist
  try {
    runAws([
      'lambda',
      'add-permission',
      '--function-name',
      functionName,
      '--statement-id',
      'FunctionURLAllowPublicAccess',
      '--action',
      'lambda:InvokeFunctionUrl',
      '--principal',
      '*',
      '--function-url-auth-type',
      'NONE',
    ]);
  } catch {
    // Permission already exists
  }

  try {
    runAws([
      'lambda',
      'add-permission',
      '--function-name',
      functionName,
      '--statement-id',
      'FunctionURLAllowPublicInvoke',
      '--action',
      'lambda:InvokeFunction',
      '--principal',
      '*',
      '--invoked-via-function-url',
    ]);
  } catch {
    // Permission already exists
  }

  // 8. Verify live /health endpoint (with brief retry for resource policy propagation)
  const healthUrl = `${functionUrl.replace(/\/+$/, '')}/health`;
  console.log(`Verifying health endpoint: ${healthUrl}`);
  let healthRes = null;
  for (let attempt = 1; attempt <= 4; attempt++) {
    healthRes = await fetch(healthUrl);
    if (healthRes.ok || healthRes.status !== 403 || attempt === 4) break;
    await new Promise((r) => setTimeout(r, 2000 * attempt));
  }
  if (!healthRes || !healthRes.ok) {
    fail(`Health endpoint check failed with HTTP ${healthRes?.status}`);
  }
  const healthJson = await healthRes.json();
  console.log(`Health check OK: ${JSON.stringify(healthJson)}`);
  console.log(
    JSON.stringify(
      {
        status: 'DEPLOYED',
        functionName,
        roleArn,
        runtime: fnCfg.Runtime,
        handler: fnCfg.Handler,
        state: fnCfg.State,
        lastUpdateStatus: fnCfg.LastUpdateStatus,
        functionUrl,
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error(err.stderr || err.message);
  process.exit(1);
});
