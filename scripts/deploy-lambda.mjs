import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const backendDir = path.join(rootDir, 'backend');
const distDir = path.join(backendDir, 'dist');
const zipPath = path.join(distDir, 'function.zip');

const region = process.env.AWS_REGION || 'ap-south-1';
const functionName = process.env.LAMBDA_FUNCTION_NAME || 'blanket-run-api';
const roleName = process.env.LAMBDA_ROLE_NAME || 'blanket-run-lambda-role';
const tablePrefix = process.env.TABLE_PREFIX || process.env.DYNAMODB_TABLE_PREFIX || 'blanket-prod-';
const frontendOriginsRaw = (process.env.ALLOWED_ORIGINS || process.env.FRONTEND_URL || '').trim();
const jwtSecret = (process.env.JWT_SECRET || '').trim();
const refreshSecret = (process.env.JWT_REFRESH_SECRET || process.env.REFRESH_TOKEN_SECRET || '').trim();
const otpSecret = (process.env.OTP_SECRET || '').trim();

function fail(msg) {
  console.error(`DEPLOYMENT CONFIG ERROR: ${msg}`);
  process.exit(1);
}

if (!tablePrefix) fail('TABLE_PREFIX must be set (e.g. blanket-prod-).');
if (jwtSecret.length < 32 || jwtSecret.includes('change-me')) {
  fail('JWT_SECRET must be at least 32 characters and non-default.');
}
if (refreshSecret.length < 32 || refreshSecret.includes('change-me')) {
  fail('JWT_REFRESH_SECRET / REFRESH_TOKEN_SECRET must be at least 32 characters and non-default.');
}
if (otpSecret.length < 32 || otpSecret.includes('change-me')) {
  fail('OTP_SECRET must be at least 32 characters and non-default.');
}
if (!frontendOriginsRaw || frontendOriginsRaw.includes('*')) {
  fail('FRONTEND_URL / ALLOWED_ORIGINS must be set to your restricted Amplify HTTPS origin (no wildcard *).');
}

const allowedOriginsList = frontendOriginsRaw
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

function run(cmd, cwd = rootDir) {
  console.log(`> ${cmd}`);
  return execSync(cmd, { cwd, stdio: 'pipe', encoding: 'utf8' }).trim();
}

async function main() {
  fs.mkdirSync(distDir, { recursive: true });

  const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const npxBin = process.platform === 'win32' ? 'npx.cmd' : 'npx';

  // 1. Validate TypeScript compilation before bundling
  console.log('Building backend TypeScript...');
  run(`${npmBin} --workspace=backend run build`, rootDir);

  // 2. Bundle backend handler with esbuild (Node.js 22 ESM, @aws-sdk/* externalized to Lambda runtime)
  console.log('Bundling backend with esbuild...');
  run(
    `${npxBin} esbuild src/handler.ts --bundle --platform=node --target=node22 --format=esm --outfile=dist/index.mjs --external:@aws-sdk/* --banner:js="import { createRequire } from 'module'; const require = createRequire(import.meta.url);"`,
    backendDir,
  );

  // 3. Create deployment ZIP
  if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);
  if (process.platform === 'win32') {
    run(
      `powershell -NoProfile -Command "Compress-Archive -Path '${path.join(distDir, 'index.mjs')}' -DestinationPath '${zipPath}' -Force"`,
    );
  } else {
    run(`zip -j "${zipPath}" "${path.join(distDir, 'index.mjs')}"`);
  }
  console.log(`Created deployment package: ${zipPath}`);

  // 4. Ensure least-privilege IAM execution role scoped strictly to tablePrefix*
  const accountId = run(`aws sts get-caller-identity --query Account --output text --region ${region}`);
  let roleArn = '';
  try {
    roleArn = run(`aws iam get-role --role-name ${roleName} --query Role.Arn --output text`);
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
    roleArn = run(
      `aws iam create-role --role-name ${roleName} --assume-role-policy-document file://${trustFile} --query Role.Arn --output text`,
    );
    run(
      `aws iam attach-role-policy --role-name ${roleName} --policy-arn arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole`,
    );
    console.log('Waiting 10s for IAM role propagation...');
    await new Promise((r) => setTimeout(r, 10_000));
  }

  // Always sync least-privilege inline DynamoDB policy to match tablePrefix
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
  run(
    `aws iam put-role-policy --role-name ${roleName} --policy-name MeritlyDynamoAccess --policy-document file://${ddbPolicyFile}`,
  );

  // 5. Create or Update Lambda function (512MB, 30s, x86_64)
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

  let exists = false;
  try {
    run(`aws lambda get-function --function-name ${functionName} --region ${region}`);
    exists = true;
  } catch {
    exists = false;
  }

  if (!exists) {
    run(
      `aws lambda create-function --function-name ${functionName} --runtime nodejs22.x --architectures x86_64 --role ${roleArn} --handler index.handler --memory-size 512 --timeout 30 --zip-file fileb://${zipPath} --environment file://${envFile} --region ${region}`,
    );
  } else {
    run(
      `aws lambda update-function-code --function-name ${functionName} --zip-file fileb://${zipPath} --region ${region}`,
    );
    run(`aws lambda wait function-updated --function-name ${functionName} --region ${region}`);
    run(
      `aws lambda update-function-configuration --function-name ${functionName} --memory-size 512 --timeout 30 --environment file://${envFile} --region ${region}`,
    );
  }

  run(`aws lambda wait function-updated --function-name ${functionName} --region ${region}`);
  const updateStatus = run(
    `aws lambda get-function --function-name ${functionName} --query Configuration.LastUpdateStatus --output text --region ${region}`,
  );
  if (updateStatus !== 'Successful') {
    fail(`Lambda update reported status: ${updateStatus}`);
  }

  // 6. Configure Lambda Function URL (HTTPS, restricted CORS)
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
    functionUrl = run(
      `aws lambda get-function-url-config --function-name ${functionName} --query FunctionUrl --output text --region ${region}`,
    );
    run(
      `aws lambda update-function-url-config --function-name ${functionName} --auth-type NONE --cors file://${corsFile} --region ${region}`,
    );
  } catch {
    functionUrl = run(
      `aws lambda create-function-url-config --function-name ${functionName} --auth-type NONE --cors file://${corsFile} --query FunctionUrl --output text --region ${region}`,
    );
    try {
      run(
        `aws lambda add-permission --function-name ${functionName} --statement-id FunctionURLAllowPublicAccess --action lambda:InvokeFunctionUrl --principal "*" --function-url-auth-type NONE --region ${region}`,
      );
    } catch {
      // Permission already exists
    }
  }

  // 7. Verify live /health endpoint
  const healthUrl = `${functionUrl.replace(/\/+$/, '')}/health`;
  console.log(`Verifying health endpoint: ${healthUrl}`);
  const healthRes = await fetch(healthUrl);
  if (!healthRes.ok) {
    fail(`Health endpoint check failed with HTTP ${healthRes.status}`);
  }
  const healthJson = await healthRes.json();
  console.log(`Health check OK: ${JSON.stringify(healthJson)}`);
  console.log(`\nDeployment complete!\nLambda Function URL: ${functionUrl}`);
}

main().catch((err) => {
  console.error(err.stderr || err.message);
  process.exit(1);
});
