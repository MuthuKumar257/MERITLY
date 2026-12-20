import { randomUUID } from 'node:crypto';
import { BlanketRunRepository } from '../repositories/blanketRunRepository.js';
import { TransactionCanceledError } from '../repositories/dynamoAdapter.js';
import { TABLE_NAMES } from '../repositories/tableSchemas.js';
import {
  AppError,
  AuthenticatedUser,
  InventoryEntity,
  InventoryTransactionEntity,
  ItemCategory,
  PaginatedResult,
} from '../types/domain.js';

export class InventoryService {
  constructor(private readonly repo: BlanketRunRepository) {}

  async listInventory(
    actor: AuthenticatedUser,
    params: { centreId?: string; category?: ItemCategory; limit: number; cursor?: string },
  ): Promise<PaginatedResult<InventoryEntity>> {
    if (actor.role === 'COLLECTION_MANAGER' && params.centreId) {
      const centre = await this.repo.getCollectionCentre(params.centreId);
      if (!centre || centre.managerId !== actor.userId) {
        throw new AppError(403, 'FORBIDDEN', 'You do not manage the specified collection centre');
      }
    }
    const res = await this.repo.listInventory(params);
    if (!params.centreId) {
      return {
        items: res.items.filter((i) => !i.centreId.startsWith('DIRECT_')),
        nextCursor: res.nextCursor,
      };
    }
    return res;
  }

  async listTransactions(
    actor: AuthenticatedUser,
    params: { centreId?: string; category?: ItemCategory; limit: number; cursor?: string },
  ): Promise<PaginatedResult<InventoryTransactionEntity>> {
    if (actor.role === 'COLLECTION_MANAGER') {
      const centres = await this.repo.listCollectionCentres(20, undefined, undefined, actor.userId);
      if (centres.items.length === 0) return { items: [], nextCursor: null };
      if (params.centreId) {
        if (!centres.items.some((c) => c.centreId === params.centreId)) {
          throw new AppError(403, 'FORBIDDEN', 'You do not manage this collection centre');
        }
        return this.repo.listInventoryTransactions({ ...params, centreId: params.centreId });
      }
      const pages = await Promise.all(
        centres.items.map((c) =>
          this.repo.listInventoryTransactions({ ...params, centreId: c.centreId }),
        ),
      );
      const merged = pages
        .flatMap((p) => p.items)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, params.limit);
      return { items: merged, nextCursor: null };
    }
    if (actor.role !== 'ADMIN') {
      throw new AppError(403, 'FORBIDDEN', 'Only collection centre managers and admins can view inventory ledger');
    }
    return this.repo.listInventoryTransactions(params);
  }

  async reportDamagedOrLost(
    actor: AuthenticatedUser,
    input: {
      centreId: string;
      category: ItemCategory;
      quantity: number;
      kind: 'DAMAGED' | 'LOST';
      reason: string;
      idempotencyKey?: string;
    },
    requestId: string,
  ): Promise<InventoryEntity> {
    if (actor.role !== 'COLLECTION_MANAGER' && actor.role !== 'ADMIN') {
      throw new AppError(403, 'FORBIDDEN', 'Only collection centre managers or admins can adjust stock');
    }
    const centre = await this.repo.getCollectionCentre(input.centreId);
    if (!centre) throw new AppError(404, 'CENTRE_NOT_FOUND', 'Collection centre not found');
    if (actor.role !== 'ADMIN' && centre.managerId !== actor.userId) {
      throw new AppError(403, 'FORBIDDEN', 'You do not manage this collection centre');
    }

    const idempKey = input.idempotencyKey ?? `adj-${randomUUID()}`;
    const existing = await this.repo.getIdempotencyRecord('INVENTORY_ADJUST', idempKey);
    if (existing) {
      const inv = await this.repo.getInventory(input.centreId, input.category);
      if (inv) return inv;
    }

    const inv = await this.repo.getInventory(input.centreId, input.category);
    if (!inv || inv.availableQty < input.quantity) {
      throw new AppError(409, 'INSUFFICIENT_AVAILABLE_STOCK', 'Available stock is insufficient for adjustment');
    }

    const now = new Date().toISOString();
    const txId = `tx_${randomUUID().slice(0, 12)}`;
    const isLost = input.kind === 'LOST';

    const tx: InventoryTransactionEntity = {
      ledgerKey: `CENTRE#${input.centreId}`,
      createdAtTxId: `${now}#${txId}`,
      txId,
      centreId: input.centreId,
      category: input.category,
      txType: isLost ? 'LOST_ADJUST' : 'DAMAGE_ADJUST',
      deltaPledged: 0,
      deltaAvailable: -input.quantity,
      deltaReserved: 0,
      deltaInTransit: 0,
      deltaDelivered: 0,
      deltaDamaged: isLost ? 0 : input.quantity,
      deltaLost: isLost ? input.quantity : 0,
      deltaVerified: 0,
      referenceType: 'MANUAL',
      referenceId: input.centreId,
      actorId: actor.userId,
      idempotencyKey: idempKey,
      reason: input.reason,
      createdAt: now,
    };

    try {
      await this.repo.store.transactWrite([
        this.repo.buildIdempotencyPut('INVENTORY_ADJUST', idempKey, actor.userId, input),
        {
          kind: 'Update',
          params: {
            table: TABLE_NAMES.INVENTORY,
            key: { centreId: input.centreId, category: input.category },
            updateExpression: isLost
              ? 'SET availableQty = availableQty - :qty, lostQty = lostQty + :qty, lastUpdatedAt = :now, version = version + :one'
              : 'SET availableQty = availableQty - :qty, damagedQty = damagedQty + :qty, lastUpdatedAt = :now, version = version + :one',
            condition: {
              expression: 'availableQty >= :qty AND version = :ver',
              values: { ':qty': input.quantity, ':ver': inv.version },
            },
            values: { ':qty': input.quantity, ':now': now, ':one': 1 },
          },
        },
        this.repo.buildInventoryTxPut(tx),
        this.repo.buildAuditLogPut({
          logPartition: 'AUDIT#ALL',
          createdAtAuditId: `${now}#aud_${randomUUID().slice(0, 8)}`,
          auditId: `aud_${randomUUID().slice(0, 12)}`,
          actorId: actor.userId,
          actorRole: actor.role,
          action: isLost ? 'INVENTORY_LOST_REPORTED' : 'INVENTORY_DAMAGE_REPORTED',
          entityType: 'INVENTORY',
          entityId: `${input.centreId}#${input.category}`,
          before: { availableQty: inv.availableQty, damagedQty: inv.damagedQty, lostQty: inv.lostQty },
          after: {
            availableQty: inv.availableQty - input.quantity,
            damagedQty: isLost ? inv.damagedQty : inv.damagedQty + input.quantity,
            lostQty: isLost ? inv.lostQty + input.quantity : inv.lostQty,
          },
          reason: input.reason,
          requestId,
          createdAt: now,
        }),
      ]);
    } catch (err) {
      if (err instanceof TransactionCanceledError || (err instanceof Error && err.name === 'TransactionCanceledException')) {
        throw new AppError(409, 'INVENTORY_CONFLICT', 'Inventory changed concurrently; retry adjustment');
      }
      throw err;
    }

    const updated = await this.repo.getInventory(input.centreId, input.category);
    if (!updated) throw new AppError(500, 'INVENTORY_READ_ERROR', 'Failed to read updated inventory');
    return updated;
  }
}
