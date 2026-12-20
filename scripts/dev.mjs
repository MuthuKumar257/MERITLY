import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';

const procs = [
  spawn(npmBin, ['--workspace=backend', 'run', 'dev'], {
    cwd: rootDir,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  }),
  spawn(npmBin, ['--workspace=frontend', 'run', 'dev'], {
    cwd: rootDir,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  }),
];

function shutdown() {
  for (const p of procs) {
    if (!p.killed) {
      p.kill();
    }
  }
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

for (const p of procs) {
  p.on('exit', (code) => {
    if (code && code !== 0) {
      console.error(`Process exited with code ${code}`);
    }
  });
}
