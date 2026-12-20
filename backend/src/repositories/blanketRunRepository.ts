import {
  AddressEntity,
  AllocationEntity,
  AllocationWeights,
  AuditLogEntity,
  CollectionCentreEntity,
  DeliveryTaskEntity,
  DonationEntity,
  InventoryEntity,
  InventoryTransactionEntity,
  ItemCategory,
  NotificationEntity,
  RequirementEntity,
  SessionEntity,
  ShelterEntity,
  UserEntity,
} from '../types/domain.js';
import { decodeCursor, encodeCursor } from '../utils/pagination.js';
import {
  ConditionalCheckFailedError,
  DynamoRecord,
  IDynamoStore,
  TransactItem,
} from './dynamoAdapter.js';
import { TABLE_NAMES } from './tableSchemas.js';

function stripIndexFields<T>(item: DynamoRecord): T {
  const clone: Record<string, unknown> = { ...item };
  delete clone.allKey;
  delete clone.approvalStatusCreatedAt;
  delete clone.centrePartition;
  delete clone.statusCreatedAt;
  delete clone.activeKey;
  delete clone.urgencyRequiredBy;
  delete clone.centreCategory;
  delete clone.requirementPartition;
  delete clone.donationPartition;
  delete clone.priorityCreatedAt;
  return clone as T;
}

export function padScore(score: number): string {
  const clamped = Math.max(0, Math.min(999.99, score));
  const inv = Math.round((1000 - clamped) * 100);
  return String(inv).padStart(6, '0');
}

export function padUrgency(urgency: RequirementEntity['urgency']): string {
  switch (urgency) {
    case 'CRITICAL':
      return '1';
    case 'HIGH':
      return '2';
    case 'MEDIUM':
      return '3';
    case 'LOW':
      return '4';
  }
}

export function isActiveRequirementStatus(status: RequirementEntity['status']): boolean {
  return (
    status === 'OPEN' ||
    status === 'PARTIALLY_ALLOCATED' ||
    status === 'ALLOCATED' ||
    status === 'PARTIALLY_FULFILLED'
  );
}

export class BlanketRunRepository {
  constructor(public readonly store: IDynamoStore) {}

  // ============================================================================
  // 1 & 2. Users + Unique Email Index (Transactional)
  // ============================================================================
  async createUserWithUniqueEmail(user: UserEntity): Promise<void> {
    const email = user.email.toLowerCase();
    await this.store.transactWrite([
      {
        kind: 'Put',
        table: TABLE_NAMES.EMAIL_INDEX,
        item: {
          email,
          userId: user.userId,
          createdAt: user.createdAt,
        },
        condition: { expression: 'attribute_not_exists(email)' },
      },
      {
        kind: 'Put',
        table: TABLE_NAMES.USERS,
        item: {
          ...user,
          email,
          approvalStatusCreatedAt: `${user.approvalStatus}#${user.createdAt}#${user.userId}`,
        },
        condition: { expression: 'attribute_not_exists(userId)' },
      },
    ]);
  }

  async getUserById(userId: string): Promise<UserEntity | null> {
    const item = await this.store.get(TABLE_NAMES.USERS, { userId });
    return item ? stripIndexFields<UserEntity>(item) : null;
  }

  async getUserByEmail(email: string): Promise<UserEntity | null> {
    const idx = await this.store.get(TABLE_NAMES.EMAIL_INDEX, { email: email.toLowerCase() });
    if (!idx || typeof idx.userId !== 'string') return null;
    return this.getUserById(idx.userId);
  }

  async updateUser(user: UserEntity): Promise<void> {
    await this.store.put(TABLE_NAMES.USERS, {
      ...user,
      email: user.email.toLowerCase(),
      approvalStatusCreatedAt: `${user.approvalStatus}#${user.createdAt}#${user.userId}`,
    });
  }

  async listUsers(limit = 25, cursor?: string, role?: string): Promise<{ items: UserEntity[]; nextCursor: string | null }> {
    if (role) {
      const res = await this.store.query({
        table: TABLE_NAMES.USERS,
        indexName: 'by-role',
        pkValue: role,
        limit,
        exclusiveStartKey: decodeCursor(cursor),
        scanIndexForward: false,
      });
      return {
        items: res.items.map((it) => stripIndexFields<UserEntity>(it)),
        nextCursor: encodeCursor(res.lastEvaluatedKey),
      };
    }

    // Paginated query across all roles via by-role index
    const roles = ['DONOR', 'VOLUNTEER', 'COLLECTION_MANAGER', 'SHELTER_MANAGER', 'ADMIN'];
    const pages = await Promise.all(
      roles.map((r) =>
        this.store.query({
          table: TABLE_NAMES.USERS,
          indexName: 'by-role',
          pkValue: r,
          limit,
          scanIndexForward: false,
        }),
      ),
    );
    const merged = pages
      .flatMap((p) => p.items.map((it) => stripIndexFields<UserEntity>(it)))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit);
    return { items: merged, nextCursor: null };
  }

  // ============================================================================
  // 3. Sessions (Refresh Token Rotation & Revocation)
  // ============================================================================
  async putSession(session: SessionEntity): Promise<void> {
    await this.store.put(TABLE_NAMES.SESSIONS, { ...session });
  }

  async getSession(sessionId: string): Promise<SessionEntity | null> {
    const item = await this.store.get(TABLE_NAMES.SESSIONS, { sessionId });
    return item ? stripIndexFields<SessionEntity>(item) : null;
  }

  async revokeAllUserSessions(userId: string): Promise<void> {
    const res = await this.store.query({
      table: TABLE_NAMES.SESSIONS,
      indexName: 'by-user',
      pkValue: userId,
      limit: 100,
    });
    for (const s of res.items) {
      if (!s.revoked && typeof s.sessionId === 'string') {
        await this.store.update({
          table: TABLE_NAMES.SESSIONS,
          key: { sessionId: s.sessionId },
          updateExpression: 'SET revoked = :true, updatedAt = :now',
          values: { ':true': true, ':now': new Date().toISOString() },
        });
      }
    }
  }

  // ============================================================================
  // 4. Addresses
  // ============================================================================
  async putAddress(address: AddressEntity): Promise<void> {
    await this.store.put(TABLE_NAMES.ADDRESSES, { ...address });
  }

  async getAddressById(addressId: string): Promise<AddressEntity | null> {
    const res = await this.store.query({
      table: TABLE_NAMES.ADDRESSES,
      indexName: 'by-addressId',
      pkValue: addressId,
      limit: 1,
    });
    const first = res.items[0];
    return first ? stripIndexFields<AddressEntity>(first) : null;
  }

  async listAddresses(userId: string, limit = 25, cursor?: string) {
    const res = await this.store.query({
      table: TABLE_NAMES.ADDRESSES,
      pkValue: userId,
      limit,
      exclusiveStartKey: decodeCursor(cursor),
    });
    return {
      items: res.items.map((it) => stripIndexFields<AddressEntity>(it)),
      nextCursor: encodeCursor(res.lastEvaluatedKey),
    };
  }

  async deleteAddress(userId: string, addressId: string): Promise<void> {
    await this.store.delete(TABLE_NAMES.ADDRESSES, { userId, addressId }, {
      expression: 'attribute_exists(addressId)',
    });
  }

  // ============================================================================
  // 5. Donations
  // ============================================================================
  async putDonation(donation: DonationEntity): Promise<void> {
    await this.store.put(TABLE_NAMES.DONATIONS, {
      ...donation,
      centrePartition: donation.centreId ?? 'DIRECT',
      statusCreatedAt: `${donation.status}#${donation.createdAt}#${donation.donationId}`,
      allKey: 'ALL',
    });
  }

  async getDonation(donationId: string): Promise<DonationEntity | null> {
    const item = await this.store.get(TABLE_NAMES.DONATIONS, { donationId });
    return item ? stripIndexFields<DonationEntity>(item) : null;
  }

  async listDonations(params: {
    donorId?: string;
    centreId?: string;
    status?: string;
    limit?: number;
    cursor?: string;
  }) {
    let indexName = 'by-all';
    let pkValue = 'ALL';
    let skPrefix: string | undefined;

    if (params.donorId) {
      indexName = 'by-donor';
      pkValue = params.donorId;
    } else if (params.centreId) {
      indexName = 'by-centre';
      pkValue = params.centreId;
      if (params.status) skPrefix = `${params.status}#`;
    }

    const res = await this.store.query({
      table: TABLE_NAMES.DONATIONS,
      indexName,
      pkValue,
      skPrefix,
      limit: params.limit ?? 25,
      exclusiveStartKey: decodeCursor(params.cursor),
      scanIndexForward: false,
    });
    return {
      items: res.items.map((it) => stripIndexFields<DonationEntity>(it)),
      nextCursor: encodeCursor(res.lastEvaluatedKey),
    };
  }

  // ============================================================================
  // 6 & 7. Shelters & Collection Centres
  // ============================================================================
  async putShelter(shelter: ShelterEntity): Promise<void> {
    await this.store.put(TABLE_NAMES.SHELTERS, { ...shelter, allKey: 'ALL' });
  }

  async getShelter(shelterId: string): Promise<ShelterEntity | null> {
    const item = await this.store.get(TABLE_NAMES.SHELTERS, { shelterId });
    return item ? stripIndexFields<ShelterEntity>(item) : null;
  }

  async listShelters(limit = 25, cursor?: string, status?: string, managerId?: string) {
    const indexName = managerId ? 'by-manager' : status ? 'by-status' : 'by-all';
    const pkValue = managerId ?? status ?? 'ALL';
    const res = await this.store.query({
      table: TABLE_NAMES.SHELTERS,
      indexName,
      pkValue,
      limit,
      exclusiveStartKey: decodeCursor(cursor),
      scanIndexForward: false,
    });
    return {
      items: res.items.map((it) => stripIndexFields<ShelterEntity>(it)),
      nextCursor: encodeCursor(res.lastEvaluatedKey),
    };
  }

  async putCollectionCentre(centre: CollectionCentreEntity): Promise<void> {
    await this.store.put(TABLE_NAMES.CENTRES, { ...centre, allKey: 'ALL' });
  }

  async getCollectionCentre(centreId: string): Promise<CollectionCentreEntity | null> {
    const item = await this.store.get(TABLE_NAMES.CENTRES, { centreId });
    return item ? stripIndexFields<CollectionCentreEntity>(item) : null;
  }

  async listCollectionCentres(limit = 25, cursor?: string, status?: string, managerId?: string) {
    const indexName = managerId ? 'by-manager' : status ? 'by-status' : 'by-all';
    const pkValue = managerId ?? status ?? 'ALL';
    const res = await this.store.query({
      table: TABLE_NAMES.CENTRES,
      indexName,
      pkValue,
      limit,
      exclusiveStartKey: decodeCursor(cursor),
      scanIndexForward: false,
    });
    return {
      items: res.items.map((it) => stripIndexFields<CollectionCentreEntity>(it)),
      nextCursor: encodeCursor(res.lastEvaluatedKey),
    };
  }

  // ============================================================================
  // 8. Requirements
  // ============================================================================
  async putRequirement(req: RequirementEntity): Promise<void> {
    await this.store.put(TABLE_NAMES.REQUIREMENTS, {
      ...req,
      activeKey: String(isActiveRequirementStatus(req.status)),
      urgencyRequiredBy: `${padUrgency(req.urgency)}#${req.requiredBy}#${req.requirementId}`,
      allKey: 'ALL',
    });
  }

  async getRequirement(requirementId: string): Promise<RequirementEntity | null> {
    const item = await this.store.get(TABLE_NAMES.REQUIREMENTS, { requirementId });
    return item ? stripIndexFields<RequirementEntity>(item) : null;
  }

  async listRequirements(params: {
    shelterId?: string;
    activeOnly?: boolean;
    limit?: number;
    cursor?: string;
  }) {
    const indexName = params.shelterId ? 'by-shelter' : params.activeOnly ? 'by-active' : 'by-all';
    const pkValue = params.shelterId ?? (params.activeOnly ? 'true' : 'ALL');
    const res = await this.store.query({
      table: TABLE_NAMES.REQUIREMENTS,
      indexName,
      pkValue,
      limit: params.limit ?? 25,
      exclusiveStartKey: decodeCursor(params.cursor),
      scanIndexForward: params.activeOnly ? true : false,
    });
    return {
      items: res.items.map((it) => stripIndexFields<RequirementEntity>(it)),
      nextCursor: encodeCursor(res.lastEvaluatedKey),
    };
  }

  // ============================================================================
  // 9. Inventory
  // ============================================================================
  async ensureInventoryRecord(centreId: string, category: ItemCategory): Promise<InventoryEntity> {
    const now = new Date().toISOString();
    const initial: InventoryEntity = {
      centreId,
      category,
      pledgedQty: 0,
      availableQty: 0,
      reservedQty: 0,
      inTransitQty: 0,
      deliveredQty: 0,
      damagedQty: 0,
      lostQty: 0,
      totalVerifiedQty: 0,
      lastUpdatedAt: now,
      version: 0,
    };
    try {
      await this.store.put(
        TABLE_NAMES.INVENTORY,
        {
          ...initial,
          allKey: 'ALL',
          centreCategory: `${centreId}#${category}`,
        },
        { expression: 'attribute_not_exists(centreId)' },
      );
      return initial;
    } catch (err) {
      if (err instanceof ConditionalCheckFailedError) {
        const existing = await this.getInventory(centreId, category);
        if (existing) return existing;
      }
      throw err;
    }
  }

  async getInventory(centreId: string, category: ItemCategory): Promise<InventoryEntity | null> {
    const item = await this.store.get(TABLE_NAMES.INVENTORY, { centreId, category });
    return item ? stripIndexFields<InventoryEntity>(item) : null;
  }

  async listInventory(params: {
    centreId?: string;
    category?: ItemCategory;
    limit?: number;
    cursor?: string;
  }) {
    if (params.centreId) {
      const res = await this.store.query({
        table: TABLE_NAMES.INVENTORY,
        pkValue: params.centreId,
        skPrefix: params.category,
        limit: params.limit ?? 50,
        exclusiveStartKey: decodeCursor(params.cursor),
      });
      return {
        items: res.items.map((it) => stripIndexFields<InventoryEntity>(it)),
        nextCursor: encodeCursor(res.lastEvaluatedKey),
      };
    }

    const res = await this.store.query({
      table: TABLE_NAMES.INVENTORY,
      indexName: params.category ? 'by-category' : 'by-all',
      pkValue: params.category ?? 'ALL',
      limit: params.limit ?? 50,
      exclusiveStartKey: decodeCursor(params.cursor),
    });
    return {
      items: res.items.map((it) => stripIndexFields<InventoryEntity>(it)),
      nextCursor: encodeCursor(res.lastEvaluatedKey),
    };
  }

  // ============================================================================
  // 10. Allocations
  // ============================================================================
  buildAllocationItem(alloc: AllocationEntity): DynamoRecord {
    return {
      ...alloc,
      requirementPartition: alloc.requirementId ?? 'NONE',
      donationPartition: alloc.donationId ?? 'NONE',
      allKey: 'ALL',
    };
  }

  async getAllocation(allocationId: string): Promise<AllocationEntity | null> {
    const item = await this.store.get(TABLE_NAMES.ALLOCATIONS, { allocationId });
    return item ? stripIndexFields<AllocationEntity>(item) : null;
  }

  async listAllocations(params: {
    requirementId?: string;
    donationId?: string;
    centreId?: string;
    limit?: number;
    cursor?: string;
  }) {
    let indexName = 'by-all';
    let pkValue = 'ALL';
    if (params.requirementId) {
      indexName = 'by-requirement';
      pkValue = params.requirementId;
    } else if (params.donationId) {
      indexName = 'by-donation';
      pkValue = params.donationId;
    } else if (params.centreId) {
      indexName = 'by-centre';
      pkValue = params.centreId;
    }

    const res = await this.store.query({
      table: TABLE_NAMES.ALLOCATIONS,
      indexName,
      pkValue,
      limit: params.limit ?? 25,
      exclusiveStartKey: decodeCursor(params.cursor),
      scanIndexForward: false,
    });
    return {
      items: res.items.map((it) => stripIndexFields<AllocationEntity>(it)),
      nextCursor: encodeCursor(res.lastEvaluatedKey),
    };
  }

  // ============================================================================
  // 11. Deliveries
  // ============================================================================
  buildDeliveryTaskItem(task: DeliveryTaskEntity): DynamoRecord {
    return {
      ...task,
      donationPartition: task.donationId ?? 'NONE',
      priorityCreatedAt: `${padScore(task.priorityScore)}#${task.createdAt}#${task.taskId}`,
      allKey: 'ALL',
    };
  }

  async getDeliveryTask(taskId: string): Promise<DeliveryTaskEntity | null> {
    const item = await this.store.get(TABLE_NAMES.DELIVERIES, { taskId });
    return item ? stripIndexFields<DeliveryTaskEntity>(item) : null;
  }

  async listDeliveryTasks(params: {
    status?: string;
    volunteerId?: string;
    shelterId?: string;
    donationId?: string;
    limit?: number;
    cursor?: string;
  }) {
    let indexName = 'by-all';
    let pkValue = 'ALL';
    let scanIndexForward = false;

    if (params.volunteerId) {
      indexName = 'by-volunteer';
      pkValue = params.volunteerId;
    } else if (params.shelterId) {
      indexName = 'by-shelter';
      pkValue = params.shelterId;
    } else if (params.donationId) {
      indexName = 'by-donation';
      pkValue = params.donationId;
    } else if (params.status) {
      indexName = 'by-status';
      pkValue = params.status;
      scanIndexForward = true;
    }

    const res = await this.store.query({
      table: TABLE_NAMES.DELIVERIES,
      indexName,
      pkValue,
      limit: params.limit ?? 25,
      exclusiveStartKey: decodeCursor(params.cursor),
      scanIndexForward,
    });
    return {
      items: res.items.map((it) => stripIndexFields<DeliveryTaskEntity>(it)),
      nextCursor: encodeCursor(res.lastEvaluatedKey),
    };
  }

  // ============================================================================
  // 12. Transactions
  // ============================================================================
  buildInventoryTxPut(tx: InventoryTransactionEntity): TransactItem {
    return {
      kind: 'Put',
      table: TABLE_NAMES.TRANSACTIONS,
      item: {
        ...tx,
        allKey: 'ALL',
      },
    };
  }

  async listInventoryTransactions(params: {
    centreId?: string;
    category?: ItemCategory;
    limit?: number;
    cursor?: string;
  }) {
    const res = await this.store.query({
      table: TABLE_NAMES.TRANSACTIONS,
      indexName: params.centreId ? undefined : params.category ? 'by-category' : 'by-all',
      pkValue: params.centreId
        ? `CENTRE#${params.centreId}`
        : params.category
          ? params.category
          : 'ALL',
      limit: params.limit ?? 25,
      exclusiveStartKey: decodeCursor(params.cursor),
      scanIndexForward: false,
    });
    return {
      items: res.items.map((it) => stripIndexFields<InventoryTransactionEntity>(it)),
      nextCursor: encodeCursor(res.lastEvaluatedKey),
    };
  }

  // ============================================================================
  // 13. Notifications (Idempotent via blanket-idempotency)
  // ============================================================================
  async putNotificationIdempotent(notif: NotificationEntity): Promise<boolean> {
    const ttl = Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 7;
    try {
      await this.store.transactWrite([
        {
          kind: 'Put',
          table: TABLE_NAMES.IDEMPOTENCY,
          item: {
            idempKey: `NOTIF#${notif.eventId}#${notif.userId}`,
            ttl,
            createdAt: notif.createdAt,
          },
          condition: { expression: 'attribute_not_exists(idempKey)' },
        },
        {
          kind: 'Put',
          table: TABLE_NAMES.NOTIFICATIONS,
          item: { ...notif },
        },
      ]);
      return true;
    } catch {
      return false;
    }
  }

  async listNotifications(userId: string, limit = 25, cursor?: string) {
    const res = await this.store.query({
      table: TABLE_NAMES.NOTIFICATIONS,
      pkValue: userId,
      limit,
      exclusiveStartKey: decodeCursor(cursor),
      scanIndexForward: false,
    });
    return {
      items: res.items.map((it) => stripIndexFields<NotificationEntity>(it)),
      nextCursor: encodeCursor(res.lastEvaluatedKey),
    };
  }

  async markNotificationRead(userId: string, createdAtNotifId: string): Promise<NotificationEntity> {
    const updated = await this.store.update({
      table: TABLE_NAMES.NOTIFICATIONS,
      key: { userId, createdAtNotifId },
      updateExpression: 'SET #read = :true',
      condition: { expression: 'attribute_exists(userId)' },
      names: { '#read': 'read' },
      values: { ':true': true },
    });
    return stripIndexFields<NotificationEntity>(updated);
  }

  // ============================================================================
  // 14. Audit Logs
  // ============================================================================
  buildAuditLogPut(log: AuditLogEntity): TransactItem {
    return {
      kind: 'Put',
      table: TABLE_NAMES.AUDIT_LOGS,
      item: { ...log },
    };
  }

  async putAuditLog(log: AuditLogEntity): Promise<void> {
    await this.store.put(TABLE_NAMES.AUDIT_LOGS, { ...log });
  }

  async listAuditLogs(params: { actorId?: string; limit?: number; cursor?: string }) {
    const res = await this.store.query({
      table: TABLE_NAMES.AUDIT_LOGS,
      indexName: params.actorId ? 'by-actor' : undefined,
      pkValue: params.actorId ?? 'AUDIT#ALL',
      limit: params.limit ?? 25,
      exclusiveStartKey: decodeCursor(params.cursor),
      scanIndexForward: false,
    });
    return {
      items: res.items.map((it) => stripIndexFields<AuditLogEntity>(it)),
      nextCursor: encodeCursor(res.lastEvaluatedKey),
    };
  }

  // ============================================================================
  // 15. Idempotency
  // ============================================================================
  buildIdempotencyPut(operation: string, key: string, actorId: string, metadata?: unknown): TransactItem {
    const ttl = Math.floor(Date.now() / 1000) + 60 * 60 * 24;
    return {
      kind: 'Put',
      table: TABLE_NAMES.IDEMPOTENCY,
      item: {
        idempKey: `${operation}#${key}`,
        operation,
        key,
        actorId,
        metadata,
        createdAt: new Date().toISOString(),
        ttl,
      },
      condition: { expression: 'attribute_not_exists(idempKey)' },
    };
  }

  async getIdempotencyRecord(operation: string, key: string) {
    return this.store.get(TABLE_NAMES.IDEMPOTENCY, { idempKey: `${operation}#${key}` });
  }

  // ============================================================================
  // 16. Settings
  // ============================================================================
  async getAllocationWeights(): Promise<AllocationWeights> {
    const item = await this.store.get(TABLE_NAMES.SETTINGS, { settingKey: 'ALLOCATION_WEIGHTS' });
    if (!item) {
      return {
        urgency: 0.4,
        unmetDemand: 0.3,
        proximity: 0.2,
        waitingTime: 0.1,
        version: 1,
      };
    }
    return stripIndexFields<AllocationWeights>(item);
  }

  async putAllocationWeights(weights: AllocationWeights): Promise<void> {
    await this.store.put(TABLE_NAMES.SETTINGS, {
      settingKey: 'ALLOCATION_WEIGHTS',
      ...weights,
    });
  }
}
