import fs from 'node:fs';
import path from 'node:path';
import bcrypt from 'bcryptjs';

const stateFile = process.env.LOCAL_STATE_FILE;
if (!stateFile) {
  console.error('LOCAL_STATE_FILE must be set for E2E setup');
  process.exit(1);
}

fs.mkdirSync(path.dirname(stateFile), { recursive: true });
const now = new Date().toISOString();
const passwordHash = await bcrypt.hash('E2eAdminPass123!', 10);
const email = 'admin@e2e.local';
const userId = 'usr_e2e_admin';

const initialState = {
  users: [
    {
      userId,
      email,
      name: 'E2E Administrator',
      role: 'ADMIN',
      approvalStatus: 'APPROVED',
      passwordHash,
      approvalStatusCreatedAt: `APPROVED#${now}#${userId}`,
      createdAt: now,
      updatedAt: now,
      version: 1,
    },
  ],
  'email-index': [{ email, userId, createdAt: now }],
};

fs.writeFileSync(stateFile, JSON.stringify(initialState), 'utf8');
console.log(`Initialized isolated E2E admin state at ${stateFile}`);
