import {
  CreateTableCommand,
  DescribeTableCommand,
  DynamoDBClient,
  UpdateContinuousBackupsCommand,
  UpdateTableCommand,
  UpdateTimeToLiveCommand,
  waitUntilTableExists,
} from '@aws-sdk/client-dynamodb';

function getArg(flag) {
  const idx = process.argv.indexOf(flag);
  return idx !== -1 && process.argv[idx + 1] ? process.argv[idx + 1].trim() : '';
}

const cliProfile = getArg('--profile');
if (cliProfile) process.env.AWS_PROFILE = cliProfile;

const region = getArg('--region') || process.env.AWS_REGION || 'ap-south-1';
const prefix =
  getArg('--prefix') ||
  process.env.TABLE_PREFIX ||
  process.env.DYNAMODB_TABLE_PREFIX ||
  (process.env.NODE_ENV === 'production' ? 'meritly-prod-' : 'meritly-dev-');
const endpoint = process.env.DYNAMODB_ENDPOINT || undefined;
const isProd = prefix.includes('prod') || process.env.NODE_ENV === 'production';
const enableDeletionProtection = isProd || process.env.DELETION_PROTECTION === 'true';
const enablePitr = isProd || process.env.ENABLE_PITR === 'true';

const client = new DynamoDBClient({
  region,
  ...(endpoint ? { endpoint } : {}),
});

const SCHEMAS = [
  {
    baseName: 'users',
    pk: 'userId',
    gsis: [{ indexName: 'by-role', pk: 'role', sk: 'approvalStatusCreatedAt' }],
  },
  { baseName: 'email-index', pk: 'email' },
  {
    baseName: 'sessions',
    pk: 'sessionId',
    ttlAttribute: 'expiresAtEpoch',
    gsis: [{ indexName: 'by-user', pk: 'userId', sk: 'createdAt' }],
  },
  {
    baseName: 'addresses',
    pk: 'userId',
    sk: 'addressId',
    gsis: [{ indexName: 'by-addressId', pk: 'addressId' }],
  },
  {
    baseName: 'donations',
    pk: 'donationId',
    gsis: [
      { indexName: 'by-donor', pk: 'donorId', sk: 'createdAt' },
      { indexName: 'by-centre', pk: 'centrePartition', sk: 'statusCreatedAt' },
      { indexName: 'by-all', pk: 'allKey', sk: 'createdAt' },
    ],
  },
  {
    baseName: 'shelters',
    pk: 'shelterId',
    gsis: [
      { indexName: 'by-manager', pk: 'managerId', sk: 'shelterId' },
      { indexName: 'by-status', pk: 'verificationStatus', sk: 'createdAt' },
      { indexName: 'by-all', pk: 'allKey', sk: 'createdAt' },
    ],
  },
  {
    baseName: 'centres',
    pk: 'centreId',
    gsis: [
      { indexName: 'by-manager', pk: 'managerId', sk: 'centreId' },
      { indexName: 'by-status', pk: 'verificationStatus', sk: 'createdAt' },
      { indexName: 'by-all', pk: 'allKey', sk: 'createdAt' },
    ],
  },
  {
    baseName: 'requirements',
    pk: 'requirementId',
    gsis: [
      { indexName: 'by-shelter', pk: 'shelterId', sk: 'createdAt' },
      { indexName: 'by-active', pk: 'activeKey', sk: 'urgencyRequiredBy' },
      { indexName: 'by-all', pk: 'allKey', sk: 'createdAt' },
    ],
  },
  {
    baseName: 'inventory',
    pk: 'centreId',
    sk: 'category',
    gsis: [
      { indexName: 'by-category', pk: 'category', sk: 'centreId' },
      { indexName: 'by-all', pk: 'allKey', sk: 'centreCategory' },
    ],
  },
  {
    baseName: 'allocations',
    pk: 'allocationId',
    gsis: [
      { indexName: 'by-requirement', pk: 'requirementPartition', sk: 'createdAt' },
      { indexName: 'by-donation', pk: 'donationPartition', sk: 'createdAt' },
      { indexName: 'by-centre', pk: 'centreId', sk: 'createdAt' },
      { indexName: 'by-all', pk: 'allKey', sk: 'createdAt' },
    ],
  },
  {
    baseName: 'deliveries',
    pk: 'taskId',
    gsis: [
      { indexName: 'by-status', pk: 'status', sk: 'priorityCreatedAt' },
      { indexName: 'by-volunteer', pk: 'volunteerId', sk: 'createdAt' },
      { indexName: 'by-shelter', pk: 'shelterId', sk: 'createdAt' },
      { indexName: 'by-donation', pk: 'donationPartition', sk: 'createdAt' },
      { indexName: 'by-all', pk: 'allKey', sk: 'createdAt' },
    ],
  },
  {
    baseName: 'transactions',
    pk: 'ledgerKey',
    sk: 'createdAtTxId',
    gsis: [
      { indexName: 'by-category', pk: 'category', sk: 'createdAtTxId' },
      { indexName: 'by-all', pk: 'allKey', sk: 'createdAtTxId' },
    ],
  },
  { baseName: 'notifications', pk: 'userId', sk: 'createdAtNotifId' },
  {
    baseName: 'audit-logs',
    pk: 'logPartition',
    sk: 'createdAtAuditId',
    gsis: [{ indexName: 'by-actor', pk: 'actorId', sk: 'createdAtAuditId' }],
  },
  { baseName: 'idempotency', pk: 'idempKey', ttlAttribute: 'ttl' },
  { baseName: 'settings', pk: 'settingKey' },
];

async function ensureTable(schema) {
  const tableName = `${prefix}${schema.baseName}`;
  let alreadyExists = false;
  try {
    const desc = await client.send(new DescribeTableCommand({ TableName: tableName }));
    alreadyExists = true;
    console.log(`[EXISTS] ${tableName} (Status: ${desc.Table?.TableStatus})`);
  } catch (err) {
    if (err.name !== 'ResourceNotFoundException') throw err;
  }

  if (!alreadyExists) {
    const attrSet = new Set([schema.pk]);
    if (schema.sk) attrSet.add(schema.sk);
    for (const g of schema.gsis || []) {
      attrSet.add(g.pk);
      if (g.sk) attrSet.add(g.sk);
    }

    const AttributeDefinitions = Array.from(attrSet).map((name) => ({
      AttributeName: name,
      AttributeType: 'S',
    }));

    const KeySchema = [{ AttributeName: schema.pk, KeyType: 'HASH' }];
    if (schema.sk) KeySchema.push({ AttributeName: schema.sk, KeyType: 'RANGE' });

    const GlobalSecondaryIndexes = (schema.gsis || []).map((g) => ({
      IndexName: g.indexName,
      KeySchema: [
        { AttributeName: g.pk, KeyType: 'HASH' },
        ...(g.sk ? [{ AttributeName: g.sk, KeyType: 'RANGE' }] : []),
      ],
      Projection: { ProjectionType: 'ALL' },
    }));

    await client.send(
      new CreateTableCommand({
        TableName: tableName,
        BillingMode: 'PAY_PER_REQUEST',
        AttributeDefinitions,
        KeySchema,
        SSESpecification: { Enabled: true },
        DeletionProtectionEnabled: enableDeletionProtection,
        ...(GlobalSecondaryIndexes.length > 0 ? { GlobalSecondaryIndexes } : {}),
      }),
    );

    await waitUntilTableExists({ client, maxWaitTime: 120 }, { TableName: tableName });
    console.log(`[CREATED] ${tableName}`);
  } else if (enableDeletionProtection && !endpoint) {
    await client.send(
      new UpdateTableCommand({
        TableName: tableName,
        DeletionProtectionEnabled: true,
      }),
    );
  }

  if (schema.ttlAttribute) {
    try {
      await client.send(
        new UpdateTimeToLiveCommand({
          TableName: tableName,
          TimeToLiveSpecification: { Enabled: true, AttributeName: schema.ttlAttribute },
        }),
      );
    } catch {
      // Already enabled
    }
  }

  if (enablePitr && !endpoint) {
    for (let attempt = 1; attempt <= 6; attempt++) {
      try {
        await client.send(
          new UpdateContinuousBackupsCommand({
            TableName: tableName,
            PointInTimeRecoverySpecification: { PointInTimeRecoveryEnabled: true },
          }),
        );
        break;
      } catch (err) {
        const msg = err?.message || '';
        const retryable =
          err?.name === 'ContinuousBackupsUnavailableException' ||
          err?.name === 'TableInUseException' ||
          msg.includes('Backups are being enabled');
        if (!retryable || attempt === 6) throw err;
        const delayMs = 3000 * attempt;
        console.log(`[RETRY ${attempt}/6] Waiting ${delayMs / 1000}s before enabling PITR on ${tableName}...`);
        await new Promise((r) => setTimeout(r, delayMs));
      }
    }
  }
}

async function main() {
  console.log(
    `Initializing 16 DynamoDB tables in ${region} (prefix="${prefix}", deletionProtection=${enableDeletionProtection}, pitr=${enablePitr})...`,
  );
  for (const schema of SCHEMAS) {
    await ensureTable(schema);
  }
  console.log('All 16 DynamoDB tables are ready.');
}

main().catch((err) => {
  console.error('Table initialization failed:', err.message);
  process.exit(1);
});
