import os from 'node:os';
import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';

const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const e2eStateFile = path.join(os.tmpdir(), `meritly-e2e-${Date.now()}.json`);

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 120_000,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:5174',
    trace: 'on-first-retry',
  },
  projects: [
    {
      name: 'desktop-chromium',
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'mobile-chromium',
      use: { ...devices['Pixel 7'] },
    },
  ],
  webServer: [
    {
      command: `node frontend/tests/e2e/setup-e2e-admin.mjs && ${npmCmd} --workspace=backend run dev`,
      cwd: '..',
      url: 'http://127.0.0.1:4100/health',
      reuseExistingServer: false,
      env: {
        PORT: '4100',
        STORAGE_MODE: 'local',
        LOCAL_STATE_FILE: e2eStateFile,
        TABLE_PREFIX: 'blanket-test-',
        JWT_SECRET: 'e2e-test-jwt-secret-key-min-32-chars!!',
        JWT_REFRESH_SECRET: 'e2e-test-refresh-secret-min-32-chars!!',
        OTP_SECRET: 'e2e-test-otp-secret-key-min-32-chars!!',
        ALLOWED_ORIGINS: 'http://127.0.0.1:5174,http://localhost:5174',
        RATE_LIMIT_MAX_REQUESTS: '2000',
        AUTH_RATE_LIMIT_MAX_REQUESTS: '200',
      },
    },
    {
      command: `${npmCmd} --workspace=frontend run dev -- --host 127.0.0.1 --port 5174`,
      cwd: '..',
      url: 'http://127.0.0.1:5174',
      reuseExistingServer: false,
      env: {
        VITE_API_URL: 'http://127.0.0.1:4100',
        VITE_APP_NAME: 'Meritly',
      },
    },
  ],
});
