import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  ScanCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';

function getArg(flag) {
  const idx = process.argv.indexOf(flag);
  return idx !== -1 && process.argv[idx + 1] ? process.argv[idx + 1].trim() : '';
}

const cliProfile = getArg('--profile');
if (cliProfile) process.env.AWS_PROFILE = cliProfile;

const region = getArg('--region') || process.env.AWS_REGION || 'ap-south-1';
const prefix =
  getArg('--prefix') || process.env.TABLE_PREFIX || process.env.DYNAMODB_TABLE_PREFIX || 'meritly-dev-';
const endpoint = process.env.DYNAMODB_ENDPOINT || undefined;
const execute = process.argv.includes('--confirm');

const client = new DynamoDBClient({
  region,
  ...(endpoint ? { endpoint } : {}),
});
const doc = DynamoDBDocumentClient.from(client);

const TRANSIENT_ERRORS = new Set([
  'ProvisionedThroughputExceededException',
  'RequestLimitExceeded',
  'ThrottlingException',
  'InternalServerError',
]);

async function withBackoff(fn, maxAttempts = 5) {
  let attempt = 0;
  while (true) {
    try {
      return await fn();
    } catch (err) {
      attempt += 1;
      if (attempt >= maxAttempts || !TRANSIENT_ERRORS.has(err.name)) throw err;
      const waitMs = 50 * 2 ** (attempt - 1) + Math.floor(Math.random() * 50);
      await new Promise((r) => setTimeout(r, waitMs));
    }
  }
}

async function scanAllPaginated(tableName) {
  const items = [];
  let exclusiveStartKey;
  do {
    const res = await withBackoff(() =>
      doc.send(
        new ScanCommand({
          TableName: tableName,
          ExclusiveStartKey: exclusiveStartKey,
        }),
      ),
    );
    if (res.Items) items.push(...res.Items);
    exclusiveStartKey = res.LastEvaluatedKey;
  } while (exclusiveStartKey);
  return items;
}

function hasExplicitTestId(val) {
  if (typeof val !== 'string') return false;
  return (
    val.startsWith('usr_demo_') ||
    val.startsWith('ctr_demo_') ||
    val.startsWith('shl_demo_') ||
    val.startsWith('adr_demo_') ||
    val.startsWith('test_')
  );
}

async function main() {
  console.log(
    `[cleanup-test-data] Scanning tables with prefix="${prefix}" in ${region} (mode=${execute ? 'EXECUTE' : 'DRY-RUN'})...`,
  );

  const tables = [
    'users',
    'email-index',
    'sessions',
    'addresses',
    'donations',
    'centres',
    'shelters',
    'requirements',
    'allocations',
    'deliveries',
    'inventory',
    'transactions',
    'notifications',
    'audit-logs',
    'idempotency',
  ];

  const data = {};
  for (const t of tables) {
    try {
      data[t] = await scanAllPaginated(`${prefix}${t}`);
    } catch (err) {
      if (err.name === 'ResourceNotFoundException') {
        data[t] = [];
      } else {
        throw err;
      }
    }
  }

  // Build explicit dependency graph starting ONLY from explicitly flagged demo/test records
  const testUserIds = new Set();
  const testEmails = new Set();
  const testCentreIds = new Set();
  const testShelterIds = new Set();
  const testDonationIds = new Set();
  const testReqIds = new Set();
  const testAllocIds = new Set();
  const testTaskIds = new Set();

  for (const u of data.users) {
    if (u.isDemoData === true || hasExplicitTestId(u.userId)) {
      testUserIds.add(u.userId);
      if (u.email) testEmails.add(u.email);
    }
  }

  for (const c of data.centres) {
    if (c.isDemoData === true || hasExplicitTestId(c.centreId) || testUserIds.has(c.managerId)) {
      testCentreIds.add(c.centreId);
    }
  }

  for (const s of data.shelters) {
    if (s.isDemoData === true || hasExplicitTestId(s.shelterId) || testUserIds.has(s.managerId)) {
      testShelterIds.add(s.shelterId);
    }
  }

  for (const d of data.donations) {
    if (
      d.isDemoData === true ||
      hasExplicitTestId(d.donationId) ||
      testUserIds.has(d.donorId) ||
      testCentreIds.has(d.centreId)
    ) {
      testDonationIds.add(d.donationId);
    }
  }

  for (const r of data.requirements) {
    if (r.isDemoData === true || hasExplicitTestId(r.requirementId) || testShelterIds.has(r.shelterId)) {
      testReqIds.add(r.requirementId);
    }
  }

  for (const a of data.allocations) {
    if (
      hasExplicitTestId(a.allocationId) ||
      testDonationIds.has(a.donationId) ||
      testReqIds.has(a.requirementId) ||
      testCentreIds.has(a.centreId) ||
      testShelterIds.has(a.shelterId)
    ) {
      testAllocIds.add(a.allocationId);
    }
  }

  for (const t of data.deliveries) {
    if (
      hasExplicitTestId(t.taskId) ||
      testAllocIds.has(t.allocationId) ||
      testDonationIds.has(t.donationId) ||
      testUserIds.has(t.volunteerId) ||
      testCentreIds.has(t.centreId) ||
      testShelterIds.has(t.shelterId)
    ) {
      testTaskIds.add(t.taskId);
    }
  }

  const deletions = {
    users: data.users.filter((u) => testUserIds.has(u.userId)).map((u) => ({ userId: u.userId })),
    'email-index': data['email-index']
      .filter((e) => testUserIds.has(e.userId) || testEmails.has(e.email))
      .map((e) => ({ email: e.email })),
    sessions: data.sessions.filter((s) => testUserIds.has(s.userId)).map((s) => ({ sessionId: s.sessionId })),
    addresses: data.addresses
      .filter((a) => testUserIds.has(a.userId) || hasExplicitTestId(a.addressId))
      .map((a) => ({ userId: a.userId, addressId: a.addressId })),
    donations: data.donations
      .filter((d) => testDonationIds.has(d.donationId))
      .map((d) => ({ donationId: d.donationId })),
    centres: data.centres
      .filter((c) => testCentreIds.has(c.centreId))
      .map((c) => ({ centreId: c.centreId })),
    shelters: data.shelters
      .filter((s) => testShelterIds.has(s.shelterId))
      .map((s) => ({ shelterId: s.shelterId })),
    requirements: data.requirements
      .filter((r) => testReqIds.has(r.requirementId))
      .map((r) => ({ requirementId: r.requirementId })),
    allocations: data.allocations
      .filter((a) => testAllocIds.has(a.allocationId))
      .map((a) => ({ allocationId: a.allocationId })),
    deliveries: data.deliveries
      .filter((t) => testTaskIds.has(t.taskId))
      .map((t) => ({ taskId: t.taskId })),
    inventory: data.inventory
      .filter((i) => testCentreIds.has(i.centreId) || (i.centreId?.startsWith('DIRECT_') && testCentreIds.has(i.centreId.replace('DIRECT_', ''))))
      .map((i) => ({ centreId: i.centreId, category: i.category })),
    transactions: data.transactions
      .filter(
        (tx) =>
          testCentreIds.has(tx.centreId) ||
          testUserIds.has(tx.actorId) ||
          testDonationIds.has(tx.referenceId) ||
          testAllocIds.has(tx.referenceId) ||
          testTaskIds.has(tx.referenceId),
      )
      .map((tx) => ({ ledgerKey: tx.ledgerKey, createdAtTxId: tx.createdAtTxId })),
    notifications: data.notifications
      .filter((n) => testUserIds.has(n.userId))
      .map((n) => ({ userId: n.userId, createdAtNotifId: n.createdAtNotifId })),
    'audit-logs': data['audit-logs']
      .filter((l) => testUserIds.has(l.actorId))
      .map((l) => ({ logPartition: l.logPartition, createdAtAuditId: l.createdAtAuditId })),
    idempotency: data.idempotency
      .filter((i) => testUserIds.has(i.actorId))
      .map((i) => ({ idempKey: i.idempKey })),
  };

  // Detect any remaining legitimate requirements referencing deleted test allocations so reservations stay consistent
  const reqReleaseAdjustments = new Map();
  for (const a of data.allocations) {
    if (testAllocIds.has(a.allocationId) && a.requirementId && !testReqIds.has(a.requirementId) && a.status === 'RESERVED') {
      reqReleaseAdjustments.set(a.requirementId, (reqReleaseAdjustments.get(a.requirementId) ?? 0) + Number(a.allocatedQty || 0));
    }
  }

  console.log('\nProposed cleanup plan (IDs only, no credentials or private info):');
  let totalProposed = 0;
  for (const [tbl, keys] of Object.entries(deletions)) {
    totalProposed += keys.length;
    console.log(`  - ${prefix}${tbl}: ${keys.length} record(s)`);
  }
  if (reqReleaseAdjustments.size > 0) {
    console.log(`  - Legitimate requirement reservation adjustments: ${reqReleaseAdjustments.size}`);
  }

  if (totalProposed === 0) {
    console.log('\nNo test or demo records found. Database is clean.');
    return;
  }

  if (!execute) {
    console.log('\nDry-run complete. No records were modified.');
    console.log('To execute deletion after reviewing counts above, re-run with: --confirm');
    return;
  }

  let deletedTotal = 0;
  for (const [tbl, keys] of Object.entries(deletions)) {
    for (const key of keys) {
      await withBackoff(() =>
        doc.send(
          new DeleteCommand({
            TableName: `${prefix}${tbl}`,
            Key: key,
          }),
        ),
      );
      deletedTotal += 1;
    }
  }

  for (const [reqId, qty] of reqReleaseAdjustments.entries()) {
    await withBackoff(() =>
      doc.send(
        new UpdateCommand({
          TableName: `${prefix}requirements`,
          Key: { requirementId: reqId },
          UpdateExpression:
            'SET reservedQty = if_not_exists(reservedQty, :z) - :q, outstandingQty = outstandingQty + :q, updatedAt = :now',
          ConditionExpression: 'reservedQty >= :q',
          ExpressionAttributeValues: { ':q': qty, ':z': 0, ':now': new Date().toISOString() },
        }),
      ),
    );
  }

  console.log(`\nCleanup complete. Deleted ${deletedTotal} test/demo record(s) across ${prefix}*.`);
}

main().catch((err) => {
  console.error('Cleanup failed:', err.message);
  process.exit(1);
});
