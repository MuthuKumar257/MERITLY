import { randomUUID } from 'node:crypto';
import readline from 'node:readline';
import bcrypt from 'bcryptjs';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, QueryCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';

function getArg(flag) {
  const idx = process.argv.indexOf(flag);
  return idx !== -1 && process.argv[idx + 1] ? process.argv[idx + 1].trim() : '';
}

const cliProfile = getArg('--profile');
if (cliProfile) process.env.AWS_PROFILE = cliProfile;

const region = getArg('--region') || process.env.AWS_REGION || 'ap-south-1';
const prefix =
  getArg('--prefix') || process.env.TABLE_PREFIX || process.env.DYNAMODB_TABLE_PREFIX || 'meritly-prod-';
const endpoint = process.env.DYNAMODB_ENDPOINT || undefined;
const allowAdditional = process.argv.includes('--allow-additional');

function askLine(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(question, (ans) => {
      rl.close();
      resolve(ans.trim());
    });
  });
}

function askHidden(question) {
  return new Promise((resolve) => {
    if (!process.stdin.isTTY) {
      const rl = readline.createInterface({ input: process.stdin });
      rl.once('line', (line) => {
        rl.close();
        resolve(line);
      });
      return;
    }

    process.stdout.write(question);
    const stdin = process.stdin;
    const wasRaw = stdin.isRaw;
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');

    let value = '';
    const onData = (ch) => {
      for (const c of ch) {
        if (c === '\r' || c === '\n') {
          stdin.setRawMode(Boolean(wasRaw));
          stdin.pause();
          stdin.removeListener('data', onData);
          process.stdout.write('\n');
          resolve(value);
          return;
        }
        if (c === '\u0003') {
          stdin.setRawMode(Boolean(wasRaw));
          process.stdout.write('\n');
          process.exit(130);
        }
        if (c === '\u007f' || c === '\b') {
          if (value.length > 0) value = value.slice(0, -1);
          continue;
        }
        value += c;
      }
    };
    stdin.on('data', onData);
  });
}

function validatePasswordStrength(password) {
  if (password.length < 12) return 'Password must be at least 12 characters long.';
  if (!/[A-Z]/.test(password)) return 'Password must include an uppercase letter.';
  if (!/[a-z]/.test(password)) return 'Password must include a lowercase letter.';
  if (!/[0-9]/.test(password)) return 'Password must include a digit.';
  if (!/[^A-Za-z0-9]/.test(password)) return 'Password must include a special character.';
  return null;
}

async function main() {
  const emailRaw = (getArg('--email') || process.env.ADMIN_EMAIL || (await askLine('Administrator Email: '))).toLowerCase();
  const name = getArg('--name') || process.env.ADMIN_NAME || (await askLine('Administrator Full Name: '));

  if (!emailRaw || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailRaw)) {
    console.error('A valid administrator email address is required.');
    process.exit(1);
  }
  if (!name || name.length < 2) {
    console.error('Administrator name must be at least 2 characters.');
    process.exit(1);
  }

  let password = process.env.ADMIN_PASSWORD || '';
  if (!password) {
    password = await askHidden('Administrator Password (hidden, min 12 chars): ');
    const confirm = await askHidden('Confirm Administrator Password (hidden): ');
    if (password !== confirm) {
      console.error('Passwords do not match.');
      process.exit(1);
    }
  }

  const strengthErr = validatePasswordStrength(password);
  if (strengthErr) {
    console.error(strengthErr);
    process.exit(1);
  }

  const client = new DynamoDBClient({
    region,
    ...(endpoint ? { endpoint } : {}),
  });
  const doc = DynamoDBDocumentClient.from(client);

  if (!allowAdditional) {
    const existingAdmins = await doc.send(
      new QueryCommand({
        TableName: `${prefix}users`,
        IndexName: 'by-role',
        KeyConditionExpression: '#r = :admin',
        ExpressionAttributeNames: { '#r': 'role' },
        ExpressionAttributeValues: { ':admin': 'ADMIN' },
        Limit: 1,
      }),
    );
    if ((existingAdmins.Items ?? []).length > 0) {
      console.error(
        `An administrator already exists in ${prefix}users. Pass --allow-additional to explicitly create another administrator.`,
      );
      process.exit(1);
    }
  }

  const userId = `usr_admin_${randomUUID().slice(0, 10)}`;
  const now = new Date().toISOString();
  const passwordHash = await bcrypt.hash(password, 12);

  await doc.send(
    new TransactWriteCommand({
      TransactItems: [
        {
          Put: {
            TableName: `${prefix}email-index`,
            Item: { email: emailRaw, userId, createdAt: now },
            ConditionExpression: 'attribute_not_exists(email)',
          },
        },
        {
          Put: {
            TableName: `${prefix}users`,
            Item: {
              userId,
              email: emailRaw,
              name,
              role: 'ADMIN',
              approvalStatus: 'APPROVED',
              passwordHash,
              approvalStatusCreatedAt: `APPROVED#${now}#${userId}`,
              createdAt: now,
              updatedAt: now,
              version: 1,
            },
            ConditionExpression: 'attribute_not_exists(userId)',
          },
        },
      ],
    }),
  );

  console.log(`Administrator account initialized in ${prefix}users: ${emailRaw} (${userId})`);
}

main().catch((err) => {
  console.error('Administrator initialization failed:', err.message);
  process.exit(1);
});
