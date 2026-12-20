import { execFileSync, execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

function createPosixZip(sourceDir, outZipPath) {
  const files = [];
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile()) {
        const relPosix = path.relative(sourceDir, fullPath).split(path.sep).join('/');
        files.push({ fullPath, relPosix });
      }
    }
  }
  walk(sourceDir);

  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const f of files) {
    const raw = fs.readFileSync(f.fullPath);
    const compressed = zlib.deflateRawSync(raw);
    const crc = zlib.crc32(raw) >>> 0;
    const nameBuf = Buffer.from(f.relPosix, 'utf8');

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4); // version needed
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 flag
    localHeader.writeUInt16LE(8, 8); // deflate
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0x5421, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(raw.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, compressed);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(0x031e, 4); // Unix + version 3.0
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0x5421, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(raw.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE((0o100644 << 16) >>> 0, 38); // regular file rw-r--r--
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  fs.writeFileSync(outZipPath, Buffer.concat([...localParts, centralDir, eocd]));
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const frontendDir = path.join(rootDir, 'frontend');
const distDir = path.join(frontendDir, 'dist');

function getArg(flag) {
  const idx = process.argv.indexOf(flag);
  return idx !== -1 && process.argv[idx + 1] ? process.argv[idx + 1].trim() : '';
}

const dryRun = process.argv.includes('--dry-run');
const manualDeploy = process.argv.includes('--manual');
const cliProfile = getArg('--profile');
if (cliProfile) process.env.AWS_PROFILE = cliProfile;

if (process.platform === 'win32' && process.env.LOCALAPPDATA) {
  const awsBinDir = path.join(process.env.LOCALAPPDATA, 'Programs', 'Amazon', 'AWSCLIV2');
  if (fs.existsSync(awsBinDir) && !(process.env.PATH || '').includes(awsBinDir)) {
    process.env.PATH = `${awsBinDir};${process.env.PATH || ''}`;
  }
}

const region = getArg('--region') || process.env.AWS_REGION || 'ap-south-1';
const appName = getArg('--app-name') || process.env.AMPLIFY_APP_NAME || 'meritly';
const branchName = getArg('--branch') || process.env.AMPLIFY_BRANCH || 'main';
const repoUrl = getArg('--repo') || process.env.GITHUB_REPO_URL || 'https://github.com/MuthuKumar257/MERITLY';
const apiUrl = (getArg('--api-url') || process.env.VITE_API_URL || '').replace(/\/+$/, '');

function fail(msg) {
  console.error(`AMPLIFY CONFIG ERROR: ${msg}`);
  process.exit(1);
}

if (!apiUrl || apiUrl.includes('localhost') || apiUrl.includes('127.0.0.1')) {
  fail('VITE_API_URL (--api-url) must be set to your deployed HTTPS Lambda Function URL.');
}

function runAws(args) {
  return execFileSync('aws', [...args, '--region', region], {
    cwd: rootDir,
    stdio: 'pipe',
    encoding: 'utf8',
  }).trim();
}

async function waitForJob(appId, jobId) {
  const maxAttempts = 60;
  for (let i = 0; i < maxAttempts; i++) {
    const raw = runAws([
      'amplify',
      'get-job',
      '--app-id',
      appId,
      '--branch-name',
      branchName,
      '--job-id',
      jobId,
      '--output',
      'json',
    ]);
    const job = JSON.parse(raw);
    const status = job.job?.summary?.status;
    console.log(`[Amplify job ${jobId}] status=${status}`);
    if (status === 'SUCCEED') return job.job;
    if (status === 'FAILED' || status === 'CANCELLED') {
      fail(`Amplify deployment job ${jobId} ended with status: ${status}`);
    }
    await new Promise((r) => setTimeout(r, 5000));
  }
  fail(`Timed out waiting for Amplify job ${jobId}.`);
}

async function main() {
  const appsRaw = runAws(['amplify', 'list-apps', '--output', 'json']);
  const apps = JSON.parse(appsRaw).apps || [];
  let app = apps.find((a) => a.name === appName);

  const envJson = JSON.stringify({
    VITE_APP_NAME: 'Meritly',
    VITE_API_URL: apiUrl,
    VITE_AWS_REGION: region,
    AMPLIFY_MONOREPO_APP_ROOT: 'frontend',
  });
  const customRulesJson = JSON.stringify([
    {
      source: '</^[^.]+$|\\.(?!(css|gif|ico|jpg|js|mjs|png|svg|txt|woff|woff2|map|json|webp)$)([^.]+$)/>',
      target: '/index.html',
      status: '200',
    },
  ]);

  if (dryRun) {
    console.log(
      JSON.stringify(
        {
          dryRun: true,
          region,
          appName,
          existingAppId: app?.appId || null,
          branchName,
          repoUrl,
          apiUrl,
          manualDeploy,
        },
        null,
        2,
      ),
    );
    return;
  }

  const buildSpec = fs.readFileSync(path.join(rootDir, 'amplify.yml'), 'utf8');

  if (!app) {
    const createArgs = [
      'amplify',
      'create-app',
      '--name',
      appName,
      '--platform',
      'WEB',
      '--environment-variables',
      envJson,
      '--custom-rules',
      customRulesJson,
      '--build-spec',
      buildSpec,
      '--output',
      'json',
    ];
    if (!manualDeploy && process.env.GITHUB_ACCESS_TOKEN) {
      createArgs.push('--repository', repoUrl, '--access-token', process.env.GITHUB_ACCESS_TOKEN);
    }
    const created = JSON.parse(runAws(createArgs));
    app = created.app;
    console.log(`Created Amplify app: ${app.appId} (${app.name})`);
  } else {
    const updated = JSON.parse(
      runAws([
        'amplify',
        'update-app',
        '--app-id',
        app.appId,
        '--environment-variables',
        envJson,
        '--custom-rules',
        customRulesJson,
        '--build-spec',
        buildSpec,
        '--output',
        'json',
      ]),
    );
    app = updated.app;
    console.log(`Updated Amplify app: ${app.appId} (${app.name})`);
  }

  const appId = app.appId;
  const branchesRaw = runAws(['amplify', 'list-branches', '--app-id', appId, '--output', 'json']);
  const branches = JSON.parse(branchesRaw).branches || [];
  const hasBranch = branches.some((b) => b.branchName === branchName);

  if (!hasBranch) {
    runAws([
      'amplify',
      'create-branch',
      '--app-id',
      appId,
      '--branch-name',
      branchName,
      '--stage',
      'PRODUCTION',
      '--framework',
      'React',
      ...(app.repository ? ['--enable-auto-build'] : ['--no-enable-auto-build']),
    ]);
    console.log(`Created Amplify branch: ${branchName}`);
  } else {
    runAws([
      'amplify',
      'update-branch',
      '--app-id',
      appId,
      '--branch-name',
      branchName,
      '--stage',
      'PRODUCTION',
      '--framework',
      'React',
      ...(app.repository ? ['--enable-auto-build'] : ['--no-enable-auto-build']),
    ]);
  }

  const productionUrl = `https://${branchName}.${app.defaultDomain}`;

  if (app.repository && !manualDeploy) {
    const jobRes = JSON.parse(
      runAws([
        'amplify',
        'start-job',
        '--app-id',
        appId,
        '--branch-name',
        branchName,
        '--job-type',
        'RELEASE',
        '--output',
        'json',
      ]),
    );
    await waitForJob(appId, jobRes.jobSummary.jobId);
  } else {
    // CLI manual artifact deployment: build frontend with VITE_API_URL and upload dist.zip to Amplify
    const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    console.log('Building frontend bundle with production VITE_API_URL...');
    execSync(`${npmBin} --workspace=frontend run build`, {
      cwd: rootDir,
      stdio: 'inherit',
      env: {
        ...process.env,
        VITE_APP_NAME: 'Meritly',
        VITE_API_URL: apiUrl,
        VITE_AWS_REGION: region,
      },
    });

    const artifactZip = path.join(frontendDir, 'amplify-dist.zip');
    if (fs.existsSync(artifactZip)) fs.unlinkSync(artifactZip);
    // Always write POSIX forward-slash ZIP paths so Amplify Linux unpacks /assets/* cleanly on Windows hosts
    createPosixZip(distDir, artifactZip);

    try {
      const deployment = JSON.parse(
        runAws([
          'amplify',
          'create-deployment',
          '--app-id',
          appId,
          '--branch-name',
          branchName,
          '--output',
          'json',
        ]),
      );
      const zipBuffer = fs.readFileSync(artifactZip);
      const putRes = await fetch(deployment.zipUploadUrl, {
        method: 'PUT',
        body: zipBuffer,
      });
      if (!putRes.ok) {
        fail(`Failed uploading Amplify artifact ZIP: HTTP ${putRes.status}`);
      }
      runAws([
        'amplify',
        'start-deployment',
        '--app-id',
        appId,
        '--branch-name',
        branchName,
        '--job-id',
        deployment.jobId,
      ]);
      await waitForJob(appId, deployment.jobId);
    } finally {
      if (fs.existsSync(artifactZip)) fs.unlinkSync(artifactZip);
    }
  }

  console.log(
    JSON.stringify(
      {
        status: 'AMPLIFY_DEPLOYED',
        appId,
        appName,
        branchName,
        defaultDomain: app.defaultDomain,
        productionUrl,
        repositoryConnected: Boolean(app.repository),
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
