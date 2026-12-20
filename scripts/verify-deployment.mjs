import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

function getArg(flag) {
  const idx = process.argv.indexOf(flag);
  return idx !== -1 && process.argv[idx + 1] ? process.argv[idx + 1].trim() : '';
}

const cliProfile = getArg('--profile');
if (cliProfile) process.env.AWS_PROFILE = cliProfile;

if (process.platform === 'win32' && process.env.LOCALAPPDATA) {
  const awsBinDir = path.join(process.env.LOCALAPPDATA, 'Programs', 'Amazon', 'AWSCLIV2');
  if (fs.existsSync(awsBinDir) && !(process.env.PATH || '').includes(awsBinDir)) {
    process.env.PATH = `${awsBinDir};${process.env.PATH || ''}`;
  }
}

const region = getArg('--region') || process.env.AWS_REGION || 'ap-south-1';
const tablePrefix = getArg('--prefix') || process.env.TABLE_PREFIX || 'meritly-prod-';
const functionName = getArg('--function-name') || process.env.LAMBDA_FUNCTION_NAME || 'meritly-prod-api';
const appName = getArg('--app-name') || process.env.AMPLIFY_APP_NAME || 'meritly';
const branchName = getArg('--branch') || process.env.AMPLIFY_BRANCH || 'main';

const EXPECTED_TABLES = [
  'users',
  'email-index',
  'sessions',
  'addresses',
  'donations',
  'shelters',
  'centres',
  'requirements',
  'inventory',
  'allocations',
  'deliveries',
  'transactions',
  'notifications',
  'audit-logs',
  'idempotency',
  'settings',
];

function awsJson(args) {
  const raw = execFileSync('aws', [...args, '--region', region, '--output', 'json'], {
    stdio: 'pipe',
    encoding: 'utf8',
  }).trim();
  return JSON.parse(raw);
}

async function main() {
  const report = { region, tablePrefix, functionName, appName };

  // 1. Identity
  const identity = awsJson(['sts', 'get-caller-identity']);
  report.accountId = identity.Account;

  // 2. DynamoDB tables
  const tableChecks = [];
  for (const base of EXPECTED_TABLES) {
    const name = `${tablePrefix}${base}`;
    const desc = awsJson(['dynamodb', 'describe-table', '--table-name', name]).Table;
    tableChecks.push({
      table: name,
      status: desc.TableStatus,
      itemCount: desc.ItemCount,
      deletionProtection: Boolean(desc.DeletionProtectionEnabled),
      billingMode: desc.BillingModeSummary?.BillingMode || 'UNKNOWN',
    });
  }
  const nonActive = tableChecks.filter((t) => t.status !== 'ACTIVE');
  if (nonActive.length > 0) {
    throw new Error(`Non-active tables found: ${JSON.stringify(nonActive)}`);
  }
  report.dynamoTables = { count: tableChecks.length, allActive: true, details: tableChecks };

  // 3. Lambda + Function URL
  const fnCfg = awsJson(['lambda', 'get-function-configuration', '--function-name', functionName]);
  const urlCfg = awsJson(['lambda', 'get-function-url-config', '--function-name', functionName]);
  const functionUrl = urlCfg.FunctionUrl.replace(/\/+$/, '');
  report.lambda = {
    state: fnCfg.State,
    lastUpdateStatus: fnCfg.LastUpdateStatus,
    runtime: fnCfg.Runtime,
    handler: fnCfg.Handler,
    memorySize: fnCfg.MemorySize,
    timeout: fnCfg.Timeout,
    tablePrefixConfigured: fnCfg.Environment?.Variables?.TABLE_PREFIX,
    allowedOriginsConfigured: fnCfg.Environment?.Variables?.ALLOWED_ORIGINS,
    functionUrl,
    corsAllowOrigins: urlCfg.Cors?.AllowOrigins || [],
  };

  // 4. Health check
  const healthRes = await fetch(`${functionUrl}/health`);
  if (!healthRes.ok) throw new Error(`Health check returned HTTP ${healthRes.status}`);
  const healthBody = await healthRes.json();
  report.healthCheck = { status: healthRes.status, body: healthBody };

  // 5. Unauthorized request rejection check
  const unauthRes = await fetch(`${functionUrl}/api/v1/admin/users`);
  if (unauthRes.status !== 401) {
    throw new Error(`Expected 401 on unauthenticated /api/v1/admin/users, got HTTP ${unauthRes.status}`);
  }
  report.unauthorizedCheck = { path: '/api/v1/admin/users', status: unauthRes.status };

  // 6. Amplify check
  const apps = awsJson(['amplify', 'list-apps']).apps || [];
  const app = apps.find((a) => a.name === appName);
  if (app) {
    const frontendUrl = `https://${branchName}.${app.defaultDomain}`;
    const feRes = await fetch(frontendUrl);
    const feHtml = await feRes.text();
    const spaRouteRes = await fetch(`${frontendUrl}/login`);
    const assetPaths = Array.from(
      new Set(
        [...feHtml.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]),
      ),
    );
    const assetChecks = [];
    for (const assetPath of assetPaths) {
      const aRes = await fetch(`${frontendUrl}${assetPath}`);
      const cType = aRes.headers.get('content-type') || '';
      if (!aRes.ok || cType.includes('text/html')) {
        throw new Error(
          `Asset ${assetPath} failed verification: status=${aRes.status}, content-type=${cType}`,
        );
      }
      assetChecks.push({ path: assetPath, status: aRes.status, contentType: cType });
    }
    report.amplify = {
      appId: app.appId,
      frontendUrl,
      homeStatus: feRes.status,
      hasTitle: feHtml.includes('Meritly'),
      spaLoginRouteStatus: spaRouteRes.status,
      assetChecks,
      viteApiUrlConfigured: app.environmentVariables?.VITE_API_URL || '',
    };
  } else {
    report.amplify = null;
  }

  console.log(JSON.stringify(report, null, 2));
}

main().catch((err) => {
  console.error('DEPLOYMENT VERIFICATION FAILED:', err.stderr || err.message);
  process.exit(1);
});
