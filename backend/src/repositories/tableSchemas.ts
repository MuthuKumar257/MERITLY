export interface TableGsiDefinition {
  indexName: string;
  pk: string;
  sk?: string;
}

export interface TableSchemaDefinition {
  baseName: string;
  pk: string;
  sk?: string;
  ttlAttribute?: string;
  gsis?: TableGsiDefinition[];
}

export const TABLE_NAMES = {
  USERS: 'users',
  EMAIL_INDEX: 'email-index',
  SESSIONS: 'sessions',
  ADDRESSES: 'addresses',
  DONATIONS: 'donations',
  SHELTERS: 'shelters',
  CENTRES: 'centres',
  REQUIREMENTS: 'requirements',
  INVENTORY: 'inventory',
  ALLOCATIONS: 'allocations',
  DELIVERIES: 'deliveries',
  TRANSACTIONS: 'transactions',
  NOTIFICATIONS: 'notifications',
  AUDIT_LOGS: 'audit-logs',
  IDEMPOTENCY: 'idempotency',
  SETTINGS: 'settings',
} as const;

export type TableKey = (typeof TABLE_NAMES)[keyof typeof TABLE_NAMES];

export const TABLE_SCHEMAS: TableSchemaDefinition[] = [
  {
    baseName: TABLE_NAMES.USERS,
    pk: 'userId',
    gsis: [{ indexName: 'by-role', pk: 'role', sk: 'approvalStatusCreatedAt' }],
  },
  {
    baseName: TABLE_NAMES.EMAIL_INDEX,
    pk: 'email',
  },
  {
    baseName: TABLE_NAMES.SESSIONS,
    pk: 'sessionId',
    ttlAttribute: 'expiresAtEpoch',
    gsis: [{ indexName: 'by-user', pk: 'userId', sk: 'createdAt' }],
  },
  {
    baseName: TABLE_NAMES.ADDRESSES,
    pk: 'userId',
    sk: 'addressId',
    gsis: [{ indexName: 'by-addressId', pk: 'addressId' }],
  },
  {
    baseName: TABLE_NAMES.DONATIONS,
    pk: 'donationId',
    gsis: [
      { indexName: 'by-donor', pk: 'donorId', sk: 'createdAt' },
      { indexName: 'by-centre', pk: 'centrePartition', sk: 'statusCreatedAt' },
      { indexName: 'by-all', pk: 'allKey', sk: 'createdAt' },
    ],
  },
  {
    baseName: TABLE_NAMES.SHELTERS,
    pk: 'shelterId',
    gsis: [
      { indexName: 'by-manager', pk: 'managerId', sk: 'shelterId' },
      { indexName: 'by-status', pk: 'verificationStatus', sk: 'createdAt' },
      { indexName: 'by-all', pk: 'allKey', sk: 'createdAt' },
    ],
  },
  {
    baseName: TABLE_NAMES.CENTRES,
    pk: 'centreId',
    gsis: [
      { indexName: 'by-manager', pk: 'managerId', sk: 'centreId' },
      { indexName: 'by-status', pk: 'verificationStatus', sk: 'createdAt' },
      { indexName: 'by-all', pk: 'allKey', sk: 'createdAt' },
    ],
  },
  {
    baseName: TABLE_NAMES.REQUIREMENTS,
    pk: 'requirementId',
    gsis: [
      { indexName: 'by-shelter', pk: 'shelterId', sk: 'createdAt' },
      { indexName: 'by-active', pk: 'activeKey', sk: 'urgencyRequiredBy' },
      { indexName: 'by-all', pk: 'allKey', sk: 'createdAt' },
    ],
  },
  {
    baseName: TABLE_NAMES.INVENTORY,
    pk: 'centreId',
    sk: 'category',
    gsis: [
      { indexName: 'by-category', pk: 'category', sk: 'centreId' },
      { indexName: 'by-all', pk: 'allKey', sk: 'centreCategory' },
    ],
  },
  {
    baseName: TABLE_NAMES.ALLOCATIONS,
    pk: 'allocationId',
    gsis: [
      { indexName: 'by-requirement', pk: 'requirementPartition', sk: 'createdAt' },
      { indexName: 'by-donation', pk: 'donationPartition', sk: 'createdAt' },
      { indexName: 'by-centre', pk: 'centreId', sk: 'createdAt' },
      { indexName: 'by-all', pk: 'allKey', sk: 'createdAt' },
    ],
  },
  {
    baseName: TABLE_NAMES.DELIVERIES,
    pk: 'taskId',
    gsis: [
      { indexName: 'by-status', pk: 'status', sk: 'priorityCreatedAt' },
      { indexName: 'by-volunteer', pk: 'volunteerId', sk: 'createdAt' },
      { indexName: 'by-shelter', pk: 'shelterId', sk: 'createdAt' },
      { indexName: 'by-donation', pk: 'donationPartition', sk: 'createdAt' },
      { indexName: TABLE_NAMES.DELIVERIES === 'deliveries' ? 'by-all' : 'by-all', pk: 'allKey', sk: 'createdAt' },
    ],
  },
  {
    baseName: TABLE_NAMES.TRANSACTIONS,
    pk: 'ledgerKey',
    sk: 'createdAtTxId',
    gsis: [
      { indexName: 'by-category', pk: 'category', sk: 'createdAtTxId' },
      { indexName: 'by-all', pk: 'allKey', sk: 'createdAtTxId' },
    ],
  },
  {
    baseName: TABLE_NAMES.NOTIFICATIONS,
    pk: 'userId',
    sk: 'createdAtNotifId',
  },
  {
    baseName: TABLE_NAMES.AUDIT_LOGS,
    pk: 'logPartition',
    sk: 'createdAtAuditId',
    gsis: [{ indexName: 'by-actor', pk: 'actorId', sk: 'createdAtAuditId' }],
  },
  {
    baseName: TABLE_NAMES.IDEMPOTENCY,
    pk: 'idempKey',
    ttlAttribute: 'ttl',
  },
  {
    baseName: TABLE_NAMES.SETTINGS,
    pk: 'settingKey',
  },
];
