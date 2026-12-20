import { randomUUID } from 'node:crypto';
import {
  BlanketRunRepository,
  isActiveRequirementStatus,
  padUrgency,
} from '../repositories/blanketRunRepository.js';
import { TransactItem } from '../repositories/dynamoAdapter.js';
import { TABLE_NAMES } from '../repositories/tableSchemas.js';
import {
  AppError,
  AuthenticatedUser,
  InventoryTransactionEntity,
  ItemCategory,
  PaginatedResult,
  RequirementEntity,
  RequirementStatus,
  UrgencyLevel,
} from '../types/domain.js';
import { NotificationService } from './notificationService.js';

export function computeRequirementStatus(
  requestedQty: number,
  reservedQty: number,
  deliveredQty: number,
  currentStatus: RequirementStatus,
): RequirementStatus {
  if (currentStatus === 'CANCELLED' || currentStatus === 'EXPIRED') return currentStatus;
  if (deliveredQty >= requestedQty) return 'FULFILLED';
  if (deliveredQty > 0) return 'PARTIALLY_FULFILLED';
  if (reservedQty >= requestedQty) return 'ALLOCATED';
  if (reservedQty > 0) return 'PARTIALLY_ALLOCATED';
  return 'OPEN';
}

export class RequirementService {
  constructor(
    private readonly repo: BlanketRunRepository,
    private readonly notifications: NotificationService,
  ) {}

  async createRequirement(
    actor: AuthenticatedUser,
    input: {
      shelterId: string;
      category: ItemCategory;
      requestedQty: number;
      beneficiaryCount?: number;
      urgency: UrgencyLevel;
      requiredBy: string;
      notes?: string;
    },
    requestId: string,
  ): Promise<RequirementEntity> {
    if (actor.role !== 'SHELTER_MANAGER' && actor.role !== 'ADMIN') {
      throw new AppError(403, 'FORBIDDEN', 'Only shelter managers or administrators can submit requirements');
    }

    const shelter = await this.repo.getShelter(input.shelterId);
    if (!shelter) throw new AppError(404, 'SHELTER_NOT_FOUND', 'Shelter not found');
    if (actor.role !== 'ADMIN' && shelter.managerId !== actor.userId) {
      throw new AppError(403, 'FORBIDDEN', 'You do not manage this shelter');
    }
    if (shelter.verificationStatus !== 'VERIFIED') {
      throw new AppError(400, 'SHELTER_NOT_VERIFIED', 'Shelter must be verified before submitting requirements');
    }

    const now = new Date().toISOString();
    const requirement: RequirementEntity = {
      requirementId: `req_${randomUUID().slice(0, 12)}`,
      shelterId: shelter.shelterId,
      shelterName: shelter.name,
      category: input.category,
      requestedQty: input.requestedQty,
      reservedQty: 0,
      deliveredQty: 0,
      outstandingQty: input.requestedQty,
      beneficiaryCount: input.beneficiaryCount ?? shelter.beneficiaryCount,
      urgency: input.urgency,
      requiredBy: input.requiredBy,
      lat: shelter.location.lat ?? 0,
      lng: shelter.location.lng ?? 0,
      locationAddress: shelter.location.address,
      status: 'OPEN',
      notes: input.notes,
      version: 1,
      createdAt: now,
      updatedAt: now,
    };

    await this.repo.putRequirement(requirement);
    await this.repo.putAuditLog({
      logPartition: 'AUDIT#ALL',
      createdAtAuditId: `${now}#aud_${randomUUID().slice(0, 8)}`,
      auditId: `aud_${randomUUID().slice(0, 12)}`,
      actorId: actor.userId,
      actorRole: actor.role,
      action: 'REQUIREMENT_CREATED',
      entityType: 'REQUIREMENT',
      entityId: requirement.requirementId,
      after: requirement,
      requestId,
      createdAt: now,
    });

    await this.notifications.notifyAdmins({
      eventId: `req_created_${requirement.requirementId}`,
      type: 'NEW_REQUIREMENT',
      title: `New ${requirement.urgency} shelter requirement`,
      message: `${shelter.name} requested ${requirement.requestedQty} ${requirement.category}.`,
      metadata: { requirementId: requirement.requirementId, shelterId: shelter.shelterId },
    });

    return requirement;
  }

  async listRequirements(
    actor: AuthenticatedUser,
    params: { shelterId?: string; activeOnly?: boolean; limit: number; cursor?: string },
  ): Promise<PaginatedResult<RequirementEntity>> {
    if (actor.role === 'SHELTER_MANAGER') {
      const shelters = await this.repo.listShelters(20, undefined, undefined, actor.userId);
      if (shelters.items.length === 0) return { items: [], nextCursor: null };
      if (params.shelterId) {
        if (!shelters.items.some((s) => s.shelterId === params.shelterId)) {
          throw new AppError(403, 'FORBIDDEN', 'You do not manage the requested shelter');
        }
        return this.repo.listRequirements({
          shelterId: params.shelterId,
          limit: params.limit,
          cursor: params.cursor,
        });
      }
      const pages = await Promise.all(
        shelters.items.map((s) => this.repo.listRequirements({ shelterId: s.shelterId, limit: params.limit })),
      );
      const merged = pages
        .flatMap((p) => p.items)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, params.limit);
      return { items: merged, nextCursor: null };
    }

    return this.repo.listRequirements(params);
  }

  async updateRequirement(
    actor: AuthenticatedUser,
    requirementId: string,
    patch: {
      requestedQty?: number;
      urgency?: UrgencyLevel;
      beneficiaryCount?: number;
      requiredBy?: string;
      notes?: string;
    },
    requestId: string,
  ): Promise<RequirementEntity> {
    if (actor.role !== 'SHELTER_MANAGER' && actor.role !== 'ADMIN') {
      throw new AppError(403, 'FORBIDDEN', 'Only shelter managers or admins can update requirements');
    }

    const req = await this.repo.getRequirement(requirementId);
    if (!req) throw new AppError(404, 'REQUIREMENT_NOT_FOUND', 'Requirement not found');

    const shelter = await this.repo.getShelter(req.shelterId);
    if (!shelter) throw new AppError(404, 'SHELTER_NOT_FOUND', 'Shelter not found');
    if (actor.role !== 'ADMIN' && shelter.managerId !== actor.userId) {
      throw new AppError(403, 'FORBIDDEN', 'You do not manage this shelter');
    }
    if (req.status === 'CANCELLED' || req.status === 'FULFILLED' || req.status === 'EXPIRED') {
      throw new AppError(409, 'IMMUTABLE_REQUIREMENT', `Cannot edit a ${req.status} requirement`);
    }

    const newRequestedQty = patch.requestedQty ?? req.requestedQty;
    if (newRequestedQty < req.deliveredQty) {
      throw new AppError(
        400,
        'BELOW_DELIVERED_QTY',
        `Requested quantity (${newRequestedQty}) cannot be below delivered quantity (${req.deliveredQty})`,
      );
    }

    if (newRequestedQty < req.deliveredQty + req.reservedQty) {
      let excess = req.deliveredQty + req.reservedQty - newRequestedQty;
      const allocs = await this.repo.listAllocations({ requirementId, limit: 100 });
      for (const alloc of allocs.items) {
        if (excess <= 0) break;
        if (alloc.status !== 'RESERVED') continue;
        const task = await this.repo.getDeliveryTask(alloc.taskId);
        if (!task || !['AVAILABLE', 'CLAIMED', 'PICKUP_SCHEDULED'].includes(task.status)) continue;
        if (alloc.allocatedQty <= excess) {
          await this.releaseAllocationReservation(alloc.allocationId, actor, 'Requirement quantity reduced', requestId, 'CANCELLED');
          excess -= alloc.allocatedQty;
        }
      }
    }

    const latest = (await this.repo.getRequirement(requirementId))!;
    if (newRequestedQty < latest.deliveredQty + latest.reservedQty) {
      throw new AppError(409, 'ACTIVE_TRANSIT_EXCEEDS_NEW_QTY', 'In-transit deliveries exceed new requested quantity');
    }

    const now = new Date().toISOString();
    const before = { ...latest };
    latest.requestedQty = newRequestedQty;
    latest.outstandingQty = Math.max(0, newRequestedQty - latest.deliveredQty - latest.reservedQty);
    latest.urgency = patch.urgency ?? latest.urgency;
    latest.beneficiaryCount = patch.beneficiaryCount ?? latest.beneficiaryCount;
    latest.requiredBy = patch.requiredBy ?? latest.requiredBy;
    latest.notes = patch.notes ?? latest.notes;
    latest.status = computeRequirementStatus(latest.requestedQty, latest.reservedQty, latest.deliveredQty, latest.status);
    latest.updatedAt = now;
    latest.version += 1;

    await this.repo.putRequirement(latest);
    await this.repo.putAuditLog({
      logPartition: 'AUDIT#ALL',
      createdAtAuditId: `${now}#aud_${randomUUID().slice(0, 8)}`,
      auditId: `aud_${randomUUID().slice(0, 12)}`,
      actorId: actor.userId,
      actorRole: actor.role,
      action: 'REQUIREMENT_UPDATED',
      entityType: 'REQUIREMENT',
      entityId: requirementId,
      before,
      after: latest,
      requestId,
      createdAt: now,
    });

    return latest;
  }

  async cancelRequirement(
    actor: AuthenticatedUser,
    requirementId: string,
    reason: string | undefined,
    requestId: string,
  ): Promise<{ requirement: RequirementEntity; releasedQty: number }> {
    if (actor.role !== 'SHELTER_MANAGER' && actor.role !== 'ADMIN') {
      throw new AppError(403, 'FORBIDDEN', 'Only shelter managers or admins can cancel requirements');
    }

    const req = await this.repo.getRequirement(requirementId);
    if (!req) throw new AppError(404, 'REQUIREMENT_NOT_FOUND', 'Requirement not found');

    const shelter = await this.repo.getShelter(req.shelterId);
    if (!shelter) throw new AppError(404, 'SHELTER_NOT_FOUND', 'Shelter not found');
    if (actor.role !== 'ADMIN' && shelter.managerId !== actor.userId) {
      throw new AppError(403, 'FORBIDDEN', 'You do not manage this shelter');
    }
    if (req.status === 'FULFILLED' || req.status === 'CANCELLED') {
      throw new AppError(409, 'CANNOT_CANCEL_REQUIREMENT', `Requirement is already ${req.status}`);
    }

    let releasedQty = 0;
    const allocs = await this.repo.listAllocations({ requirementId, limit: 100 });
    for (const alloc of allocs.items) {
      if (alloc.status !== 'RESERVED') continue;
      const task = await this.repo.getDeliveryTask(alloc.taskId);
      if (!task) continue;
      if (['AVAILABLE', 'CLAIMED', 'PICKUP_SCHEDULED'].includes(task.status)) {
        await this.releaseAllocationReservation(
          alloc.allocationId,
          actor,
          reason ?? 'Requirement cancelled by shelter',
          requestId,
          'CANCELLED',
        );
        releasedQty += alloc.allocatedQty;
      }
    }

    const latest = (await this.repo.getRequirement(requirementId))!;
    const now = new Date().toISOString();
    latest.status = 'CANCELLED';
    latest.outstandingQty = 0;
    latest.updatedAt = now;
    latest.version += 1;

    await this.repo.putRequirement(latest);
    await this.repo.putAuditLog({
      logPartition: 'AUDIT#ALL',
      createdAtAuditId: `${now}#aud_${randomUUID().slice(0, 8)}`,
      auditId: `aud_${randomUUID().slice(0, 12)}`,
      actorId: actor.userId,
      actorRole: actor.role,
      action: 'REQUIREMENT_CANCELLED',
      entityType: 'REQUIREMENT',
      entityId: requirementId,
      after: { status: 'CANCELLED', releasedQty },
      reason,
      requestId,
      createdAt: now,
    });

    return { requirement: latest, releasedQty };
  }

  async releaseAllocationReservation(
    allocationId: string,
    actor: AuthenticatedUser,
    reason: string,
    requestId: string,
    targetAllocStatus: 'CANCELLED' | 'EXPIRED' = 'CANCELLED',
  ): Promise<boolean> {
    const alloc = await this.repo.getAllocation(allocationId);
    if (!alloc || alloc.status !== 'RESERVED') return false;

    const task = await this.repo.getDeliveryTask(alloc.taskId);
    if (!task || !['AVAILABLE', 'CLAIMED', 'PICKUP_SCHEDULED'].includes(task.status)) {
      return false; // Never automatically release active IN_TRANSIT or completed deliveries
    }

    const now = new Date().toISOString();
    const qty = alloc.allocatedQty;
    const txItems: TransactItem[] = [
      {
        kind: 'Update',
        params: {
          table: TABLE_NAMES.ALLOCATIONS,
          key: { allocationId },
          updateExpression: 'SET #status = :targetStatus, updatedAt = :now, version = version + :one',
          condition: {
            expression: '#status = :reserved AND version = :allocVer',
            names: { '#status': 'status' },
            values: { ':reserved': 'RESERVED', ':allocVer': alloc.version },
          },
          names: { '#status': 'status' },
          values: { ':targetStatus': targetAllocStatus, ':now': now, ':one': 1 },
        },
      },
      {
        kind: 'Update',
        params: {
          table: TABLE_NAMES.DELIVERIES,
          key: { taskId: task.taskId },
          updateExpression: 'SET #status = :cancelled, updatedAt = :now, version = version + :one',
          condition: {
            expression: '#status IN (:s1, :s2, :s3) AND version = :taskVer',
            names: { '#status': 'status' },
            values: { ':s1': 'AVAILABLE', ':s2': 'CLAIMED', ':s3': 'PICKUP_SCHEDULED', ':taskVer': task.version },
          },
          names: { '#status': 'status' },
          values: { ':cancelled': 'CANCELLED', ':now': now, ':one': 1 },
        },
      },
    ];

    if (alloc.requirementId) {
      const req = await this.repo.getRequirement(alloc.requirementId);
      if (req) {
        const newReqReserved = Math.max(0, req.reservedQty - qty);
        const newReqOutstanding = Math.max(0, req.requestedQty - req.deliveredQty - newReqReserved);
        const nextReqStatus = computeRequirementStatus(req.requestedQty, newReqReserved, req.deliveredQty, req.status);
        txItems.push({
          kind: 'Update',
          params: {
            table: TABLE_NAMES.REQUIREMENTS,
            key: { requirementId: req.requirementId },
            updateExpression:
              'SET reservedQty = :resQty, outstandingQty = :outQty, #status = :status, activeKey = :ak, urgencyRequiredBy = :urb, updatedAt = :now, version = version + :one',
            condition: {
              expression: 'version = :reqVer',
              values: { ':reqVer': req.version },
            },
            names: { '#status': 'status' },
            values: {
              ':resQty': newReqReserved,
              ':outQty': newReqOutstanding,
              ':status': nextReqStatus,
              ':ak': String(isActiveRequirementStatus(nextReqStatus)),
              ':urb': `${padUrgency(req.urgency)}#${req.requiredBy}#${req.requirementId}`,
              ':now': now,
              ':one': 1,
            },
          },
        });
      }
    }

    if (alloc.sourceType === 'DONOR' && alloc.donationId) {
      const don = await this.repo.getDonation(alloc.donationId);
      if (don) {
        const nextResPledged = Math.max(0, don.reservedPledgedQty - qty);
        const nextDonStatus = nextResPledged > 0 ? 'ALLOCATED' : 'SUBMITTED';
        txItems.push({
          kind: 'Update',
          params: {
            table: TABLE_NAMES.DONATIONS,
            key: { donationId: don.donationId },
            updateExpression:
              'SET reservedPledgedQty = :rp, #status = :status, statusCreatedAt = :sc, updatedAt = :now, version = version + :one',
            condition: {
              expression: 'version = :donVer',
              values: { ':donVer': don.version },
            },
            names: { '#status': 'status' },
            values: {
              ':rp': nextResPledged,
              ':status': nextDonStatus,
              ':sc': `${nextDonStatus}#${don.createdAt}#${don.donationId}`,
              ':now': now,
              ':one': 1,
            },
          },
        });
      }
    } else {
      const inv = await this.repo.getInventory(alloc.centreId, alloc.category);
      if (!inv) return false;
      const txId = `tx_${randomUUID().slice(0, 12)}`;
      const tx: InventoryTransactionEntity = {
        ledgerKey: `CENTRE#${alloc.centreId}`,
        createdAtTxId: `${now}#${txId}`,
        txId,
        centreId: alloc.centreId,
        category: alloc.category,
        txType: targetAllocStatus === 'EXPIRED' ? 'RESERVATION_EXPIRED' : 'RELEASE_RESERVATION',
        deltaPledged: 0,
        deltaAvailable: qty,
        deltaReserved: -qty,
        deltaInTransit: 0,
        deltaDelivered: 0,
        deltaDamaged: 0,
        deltaLost: 0,
        deltaVerified: 0,
        referenceType: 'ALLOCATION',
        referenceId: allocationId,
        actorId: actor.userId,
        idempotencyKey: `rel-${allocationId}`,
        reason,
        createdAt: now,
      };
      txItems.push(
        {
          kind: 'Update',
          params: {
            table: TABLE_NAMES.INVENTORY,
            key: { centreId: alloc.centreId, category: alloc.category },
            updateExpression:
              'SET availableQty = availableQty + :qty, reservedQty = reservedQty - :qty, lastUpdatedAt = :now, version = version + :one',
            condition: {
              expression: 'reservedQty >= :qty AND version = :invVer',
              values: { ':qty': qty, ':invVer': inv.version },
            },
            values: { ':qty': qty, ':now': now, ':one': 1 },
          },
        },
        this.repo.buildInventoryTxPut(tx),
      );
    }

    txItems.push(
      this.repo.buildAuditLogPut({
        logPartition: 'AUDIT#ALL',
        createdAtAuditId: `${now}#aud_${randomUUID().slice(0, 8)}`,
        auditId: `aud_${randomUUID().slice(0, 12)}`,
        actorId: actor.userId,
        actorRole: actor.role,
        action: targetAllocStatus === 'EXPIRED' ? 'RESERVATION_EXPIRED_RELEASED' : 'RESERVATION_RELEASED',
        entityType: 'ALLOCATION',
        entityId: allocationId,
        before: { status: 'RESERVED', qty },
        after: { status: targetAllocStatus, releasedQty: qty },
        reason,
        requestId,
        createdAt: now,
      }),
    );

    await this.repo.store.transactWrite(txItems);

    if (task.volunteerId) {
      await this.notifications.notifyUser({
        userId: task.volunteerId,
        eventId: `task_cancelled_${task.taskId}`,
        type: 'TASK_CANCELLED',
        title: 'Delivery task cancelled',
        message: `Task ${task.taskId} for ${task.shelterName} was cancelled: ${reason}`,
      });
    }

    return true;
  }
}
