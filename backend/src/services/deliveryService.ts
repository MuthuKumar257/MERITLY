import { randomUUID } from 'node:crypto';
import { haversineKm } from '../algorithms/allocationEngine.js';
import { getConfig } from '../config/env.js';
import {
  BlanketRunRepository,
  isActiveRequirementStatus,
  padUrgency,
} from '../repositories/blanketRunRepository.js';
import {
  ConditionalCheckFailedError,
  TransactItem,
  TransactionCanceledError,
} from '../repositories/dynamoAdapter.js';
import { TABLE_NAMES } from '../repositories/tableSchemas.js';
import {
  AppError,
  AuthenticatedUser,
  DeliveryTaskEntity,
  InventoryTransactionEntity,
  ItemCondition,
  PaginatedResult,
} from '../types/domain.js';
import {
  decryptOtpHint,
  encryptOtpHint,
  generateNumericOtp,
  hashOtp,
  verifyOtpHash,
} from '../utils/crypto.js';
import { NotificationService } from './notificationService.js';
import { computeRequirementStatus } from './requirementService.js';

const MAX_OTP_ATTEMPTS = 5;

const ACTIVE_VOLUNTEER_PRIVACY_STATES = new Set([
  'CLAIMED',
  'PICKUP_SCHEDULED',
  'PICKUP_VERIFIED',
  'IN_TRANSIT',
  'DELIVERED',
]);

export function sanitizeTaskForActor(
  task: DeliveryTaskEntity,
  actor: AuthenticatedUser,
  isOwnerDonorOverride = false,
): DeliveryTaskEntity {
  const clone: DeliveryTaskEntity = {
    ...task,
    // Never expose internal OTP hashes or ciphertexts in task listings
    pickupOtpHash: undefined,
    pickupOtpCiphertext: undefined,
    deliveryOtpHash: undefined,
    deliveryOtpCiphertext: undefined,
  };

  if (task.sourceType !== 'DONOR') {
    return clone;
  }

  const isAdmin = actor.role === 'ADMIN';
  const isOwnerDonor = isOwnerDonorOverride || (actor.role === 'DONOR' && task.pickupAddressRef === actor.userId);
  const isActiveAssignedVolunteer =
    actor.role === 'VOLUNTEER' &&
    task.volunteerId === actor.userId &&
    ACTIVE_VOLUNTEER_PRIVACY_STATES.has(task.status);

  if (isAdmin || isOwnerDonor || isActiveAssignedVolunteer) {
    return clone;
  }

  const area = task.pickupAreaSummary.area || 'Local Area';
  const city = task.pickupAreaSummary.city || '';
  const pinCode = task.pickupAreaSummary.pinCode || '';
  const approx = [area, city, pinCode].filter(Boolean).join(', ');

  return {
    ...clone,
    pickupContactName: undefined,
    pickupContactPhone: undefined,
    pickupLandmark: undefined,
    pickupLocation: {
      address: `${approx} (Full address revealed after claiming)`,
      area,
      city,
      pinCode,
    },
    redacted: true,
  };
}

export class DeliveryService {
  constructor(
    private readonly repo: BlanketRunRepository,
    private readonly notifications: NotificationService,
  ) {}

  async listTasks(
    actor: AuthenticatedUser,
    params: {
      status?: string;
      maxDistanceKm?: number;
      minPriority?: number;
      limit: number;
      cursor?: string;
    },
  ): Promise<PaginatedResult<DeliveryTaskEntity>> {
    let result: PaginatedResult<DeliveryTaskEntity>;

    if (actor.role === 'VOLUNTEER') {
      if (params.status === 'AVAILABLE') {
        result = await this.repo.listDeliveryTasks({
          status: 'AVAILABLE',
          limit: params.limit,
          cursor: params.cursor,
        });
      } else if (!params.status) {
        result = await this.repo.listDeliveryTasks({
          volunteerId: actor.userId,
          limit: params.limit,
          cursor: params.cursor,
        });
      } else {
        const own = await this.repo.listDeliveryTasks({
          volunteerId: actor.userId,
          limit: params.limit,
          cursor: params.cursor,
        });
        result = {
          items: own.items.filter((t) => t.status === params.status),
          nextCursor: own.nextCursor,
        };
      }
    } else if (actor.role === 'SHELTER_MANAGER') {
      const shelters = await this.repo.listShelters(20, undefined, undefined, actor.userId);
      if (shelters.items.length === 0) return { items: [], nextCursor: null };
      const pages = await Promise.all(
        shelters.items.map((s) => this.repo.listDeliveryTasks({ shelterId: s.shelterId, limit: params.limit })),
      );
      const merged = pages
        .flatMap((p) => p.items)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, params.limit);
      result = { items: merged, nextCursor: null };
    } else if (actor.role === 'COLLECTION_MANAGER') {
      const centres = await this.repo.listCollectionCentres(20, undefined, undefined, actor.userId);
      const ownedIds = new Set(centres.items.map((c) => c.centreId));
      const all = await this.repo.listDeliveryTasks({
        status: params.status,
        limit: 100,
        cursor: params.cursor,
      });
      result = {
        items: all.items.filter(
          (t) =>
            ownedIds.has(t.centreId) ||
            (t.destinationType === 'COLLECTION_CENTRE' && ownedIds.has(t.deliveryAddressRef)),
        ),
        nextCursor: all.nextCursor,
      };
    } else if (actor.role === 'DONOR') {
      const donations = await this.repo.listDonations({ donorId: actor.userId, limit: 50 });
      if (donations.items.length === 0) return { items: [], nextCursor: null };
      const pages = await Promise.all(
        donations.items.map((d) => this.repo.listDeliveryTasks({ donationId: d.donationId, limit: params.limit })),
      );
      let merged = pages
        .flatMap((p) => p.items)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      if (params.status) merged = merged.filter((t) => t.status === params.status);
      return {
        items: merged.slice(0, params.limit).map((t) => sanitizeTaskForActor(t, actor, true)),
        nextCursor: null,
      };
    } else if (actor.role === 'ADMIN') {
      result = await this.repo.listDeliveryTasks({
        status: params.status,
        limit: params.limit,
        cursor: params.cursor,
      });
    } else {
      throw new AppError(403, 'FORBIDDEN', 'Role cannot view delivery tasks');
    }

    let items = result.items;
    if (params.maxDistanceKm !== undefined) {
      items = items.filter((t) => t.estimatedDistanceKm <= params.maxDistanceKm!);
    }
    if (params.minPriority !== undefined) {
      items = items.filter((t) => t.priorityScore >= params.minPriority!);
    }

    return {
      items: items.map((t) => sanitizeTaskForActor(t, actor)),
      nextCursor: result.nextCursor,
    };
  }

  async listNearbyTasks(
    actor: AuthenticatedUser,
    params: {
      lat?: number;
      lng?: number;
      maxDistanceKm?: number;
      minPriority?: number;
      limit: number;
    },
  ): Promise<PaginatedResult<DeliveryTaskEntity & { volunteerToPickupKm?: number }>> {
    if (actor.role !== 'VOLUNTEER' && actor.role !== 'ADMIN') {
      throw new AppError(403, 'FORBIDDEN', 'Only volunteers or admins can query nearby tasks');
    }

    const vol = await this.repo.getUserById(actor.userId);
    const vLat = params.lat ?? vol?.volunteerProfile?.location?.lat;
    const vLng = params.lng ?? vol?.volunteerProfile?.location?.lng;
    const maxDist = params.maxDistanceKm ?? vol?.volunteerProfile?.maxTravelDistanceKm ?? 100;
    const capacity = vol?.volunteerProfile?.carryingCapacity ?? 10_000;

    const avail = await this.repo.listDeliveryTasks({ status: 'AVAILABLE', limit: 100 });
    const enriched = avail.items
      .map((t) => {
        const volToPickupKm =
          vLat !== undefined && vLng !== undefined && t.pickupLocation.lat !== undefined && t.pickupLocation.lng !== undefined
            ? haversineKm(vLat, vLng, t.pickupLocation.lat, t.pickupLocation.lng)
            : t.estimatedDistanceKm;
        return { task: t, volToPickupKm };
      })
      .filter(({ task, volToPickupKm }) => {
        if (volToPickupKm > maxDist) return false;
        if (actor.role === 'VOLUNTEER' && task.allocatedQty > capacity) return false;
        if (params.minPriority !== undefined && task.priorityScore < params.minPriority) return false;
        return true;
      })
      .sort((a, b) => a.volToPickupKm - b.volToPickupKm || b.task.priorityScore - a.task.priorityScore)
      .slice(0, params.limit)
      .map(({ task, volToPickupKm }) => ({
        ...sanitizeTaskForActor(task, actor),
        volunteerToPickupKm: volToPickupKm,
      }));

    return { items: enriched, nextCursor: null };
  }

  async getTaskById(
    actor: AuthenticatedUser,
    taskId: string,
  ): Promise<DeliveryTaskEntity & { receiverDeliveryOtp?: string }> {
    const task = await this.repo.getDeliveryTask(taskId);
    if (!task) throw new AppError(404, 'TASK_NOT_FOUND', 'Delivery task not found');

    if (actor.role === 'ADMIN') {
      const sanitized = sanitizeTaskForActor(task, actor);
      const otp =
        task.deliveryOtpCiphertext && !task.deliveryOtpUsed
          ? decryptOtpHint(task.deliveryOtpCiphertext) ?? undefined
          : undefined;
      return { ...sanitized, ...(otp ? { receiverDeliveryOtp: otp } : {}) };
    }
    if (actor.role === 'DONOR' && task.sourceType === 'DONOR' && task.donationId) {
      const don = await this.repo.getDonation(task.donationId);
      if (don && don.donorId === actor.userId) return sanitizeTaskForActor(task, actor, true);
    }
    if (actor.role === 'VOLUNTEER') {
      if (task.status === 'AVAILABLE' || task.volunteerId === actor.userId) {
        return sanitizeTaskForActor(task, actor);
      }
      throw new AppError(403, 'FORBIDDEN', 'You cannot access private tasks assigned to another volunteer');
    }
    if (actor.role === 'COLLECTION_MANAGER') {
      const centre = await this.repo.getCollectionCentre(
        task.destinationType === 'COLLECTION_CENTRE' ? task.deliveryAddressRef : task.centreId,
      );
      if (centre && centre.managerId === actor.userId) {
        const sanitized = sanitizeTaskForActor(task, actor);
        const otp =
          task.destinationType === 'COLLECTION_CENTRE' &&
          task.deliveryOtpCiphertext &&
          !task.deliveryOtpUsed
            ? decryptOtpHint(task.deliveryOtpCiphertext) ?? undefined
            : undefined;
        return { ...sanitized, ...(otp ? { receiverDeliveryOtp: otp } : {}) };
      }
    }
    if (actor.role === 'SHELTER_MANAGER') {
      const shelter = await this.repo.getShelter(task.shelterId);
      if (shelter && shelter.managerId === actor.userId) {
        const sanitized = sanitizeTaskForActor(task, actor);
        const otp =
          task.deliveryOtpCiphertext && !task.deliveryOtpUsed
            ? decryptOtpHint(task.deliveryOtpCiphertext) ?? undefined
            : undefined;
        return { ...sanitized, ...(otp ? { receiverDeliveryOtp: otp } : {}) };
      }
    }

    throw new AppError(403, 'FORBIDDEN', 'Not authorized to view this delivery task');
  }

  async claimTask(
    actor: AuthenticatedUser,
    taskId: string,
    expectedVersion: number | undefined,
    requestId: string,
  ): Promise<{ task: DeliveryTaskEntity; pickupOtp?: string; pickupOtpIssuedToDonor?: boolean }> {
    if (actor.role !== 'VOLUNTEER') {
      throw new AppError(403, 'FORBIDDEN', 'Only volunteers can claim delivery tasks');
    }

    const volunteer = await this.repo.getUserById(actor.userId);
    if (!volunteer) throw new AppError(404, 'USER_NOT_FOUND', 'Volunteer profile not found');
    if (volunteer.volunteerProfile && !volunteer.volunteerProfile.available) {
      throw new AppError(400, 'VOLUNTEER_UNAVAILABLE', 'Set your profile to available before claiming tasks');
    }

    const task = await this.repo.getDeliveryTask(taskId);
    if (!task) throw new AppError(404, 'TASK_NOT_FOUND', 'Delivery task not found');

    if (
      volunteer.volunteerProfile &&
      volunteer.volunteerProfile.carryingCapacity > 0 &&
      task.allocatedQty > volunteer.volunteerProfile.carryingCapacity
    ) {
      throw new AppError(
        400,
        'EXCEEDS_VEHICLE_CAPACITY',
        `Task quantity (${task.allocatedQty}) exceeds vehicle capacity (${volunteer.volunteerProfile.carryingCapacity})`,
      );
    }

    const versionToMatch = expectedVersion ?? task.version;
    const now = new Date().toISOString();
    const cfg = getConfig();
    const pickupOtp = generateNumericOtp(6);
    const expiresAt = new Date(Date.now() + cfg.OTP_EXPIRY_MINUTES * 60 * 1000).toISOString();
    const otpHash = hashOtp(taskId, 'PICKUP', pickupOtp);
    const otpCipher = encryptOtpHint(pickupOtp);

    try {
      await this.repo.store.update({
        table: TABLE_NAMES.DELIVERIES,
        key: { taskId },
        updateExpression:
          'SET #status = :claimed, volunteerId = :volId, volunteerName = :volName, claimedAt = :now, pickupOtpHash = :oh, pickupOtpCiphertext = :oc, pickupOtpExpiresAt = :oe, pickupOtpAttempts = :zero, pickupOtpUsed = :false, updatedAt = :now, version = version + :one',
        condition: {
          expression: '#status = :available AND attribute_not_exists(volunteerId) AND version = :expectedVersion',
          names: { '#status': 'status' },
          values: { ':available': 'AVAILABLE', ':expectedVersion': versionToMatch },
        },
        names: { '#status': 'status' },
        values: {
          ':claimed': 'CLAIMED',
          ':volId': actor.userId,
          ':volName': actor.name,
          ':now': now,
          ':oh': otpHash,
          ':oc': otpCipher,
          ':oe': expiresAt,
          ':zero': 0,
          ':false': false,
          ':one': 1,
        },
      });
    } catch (err) {
      if (err instanceof ConditionalCheckFailedError || (err instanceof Error && err.name === 'ConditionalCheckFailedException')) {
        throw new AppError(
          409,
          'TASK_ALREADY_CLAIMED',
          'This delivery task was claimed by another volunteer or is no longer available',
        );
      }
      throw err;
    }

    await this.repo.putAuditLog({
      logPartition: 'AUDIT#ALL',
      createdAtAuditId: `${now}#aud_${randomUUID().slice(0, 8)}`,
      auditId: `aud_${randomUUID().slice(0, 12)}`,
      actorId: actor.userId,
      actorRole: actor.role,
      action: 'DELIVERY_TASK_CLAIMED',
      entityType: 'DELIVERY_TASK',
      entityId: taskId,
      before: { status: 'AVAILABLE' },
      after: { status: 'CLAIMED', volunteerId: actor.userId },
      requestId,
      createdAt: now,
    });

    if (task.sourceType === 'DONOR' && task.donationId) {
      const donation = await this.repo.getDonation(task.donationId);
      if (donation) {
        await this.notifications.notifyUser({
          userId: donation.donorId,
          eventId: `task_claimed_donor_${taskId}_${versionToMatch}`,
          type: 'TASK_CLAIMED',
          title: 'Volunteer assigned for doorstep pickup',
          message: `${actor.name} will collect ${task.allocatedQty} ${task.category}. Provide Pickup OTP ${pickupOtp} upon arrival.`,
          metadata: { taskId, volunteerId: actor.userId },
        });
      }
    } else {
      const centre = await this.repo.getCollectionCentre(task.centreId);
      if (centre) {
        await this.notifications.notifyUser({
          userId: centre.managerId,
          eventId: `task_claimed_${taskId}_${versionToMatch}`,
          type: 'TASK_CLAIMED',
          title: 'Volunteer claimed centre pickup',
          message: `${actor.name} claimed delivery of ${task.allocatedQty} ${task.category} to ${task.shelterName}. Pickup OTP: ${pickupOtp}`,
          metadata: { taskId, volunteerId: actor.userId },
        });
      }
    }

    if (task.destinationType === 'SHELTER' && task.shelterId) {
      const shelter = await this.repo.getShelter(task.shelterId);
      if (shelter) {
        await this.notifications.notifyUser({
          userId: shelter.managerId,
          eventId: `task_claimed_shelter_${taskId}_${versionToMatch}`,
          type: 'TASK_CLAIMED',
          title: 'Volunteer assigned to upcoming delivery',
          message: `${actor.name} claimed delivery of ${task.allocatedQty} ${task.category} for ${shelter.name}.`,
          metadata: { taskId, volunteerId: actor.userId },
        });
      }
    }

    const updated = (await this.repo.getDeliveryTask(taskId))!;
    if (task.sourceType === 'DONOR') {
      return { task: sanitizeTaskForActor(updated, actor), pickupOtpIssuedToDonor: true };
    }
    return { task: sanitizeTaskForActor(updated, actor), pickupOtp };
  }

  async schedulePickup(
    actor: AuthenticatedUser,
    taskId: string,
    pickupSchedule: string,
    requestId: string,
  ): Promise<DeliveryTaskEntity> {
    const task = await this.repo.getDeliveryTask(taskId);
    if (!task) throw new AppError(404, 'TASK_NOT_FOUND', 'Delivery task not found');
    if (actor.role === 'VOLUNTEER' && task.volunteerId !== actor.userId) {
      throw new AppError(403, 'FORBIDDEN', 'Only assigned volunteer can schedule pickup');
    }

    const now = new Date().toISOString();
    try {
      await this.repo.store.update({
        table: TABLE_NAMES.DELIVERIES,
        key: { taskId },
        updateExpression:
          'SET #status = :sched, pickupSchedule = :slot, scheduledAt = :now, updatedAt = :now, version = version + :one',
        condition: {
          expression: '#status = :claimed AND version = :ver',
          names: { '#status': 'status' },
          values: { ':claimed': 'CLAIMED', ':ver': task.version },
        },
        names: { '#status': 'status' },
        values: { ':sched': 'PICKUP_SCHEDULED', ':slot': pickupSchedule, ':now': now, ':one': 1 },
      });
    } catch {
      throw new AppError(409, 'TASK_SCHEDULE_CONFLICT', 'Task must be CLAIMED to schedule pickup');
    }

    if (task.sourceType === 'DONOR' && task.donationId) {
      const don = await this.repo.getDonation(task.donationId);
      if (don) {
        await this.notifications.notifyUser({
          userId: don.donorId,
          eventId: `pickup_sched_${taskId}_${task.version}`,
          type: 'PICKUP_SCHEDULED',
          title: 'Doorstep pickup scheduled',
          message: `Volunteer scheduled pickup for ${pickupSchedule}.`,
        });
      }
    }

    await this.repo.putAuditLog({
      logPartition: 'AUDIT#ALL',
      createdAtAuditId: `${now}#aud_${randomUUID().slice(0, 8)}`,
      auditId: `aud_${randomUUID().slice(0, 12)}`,
      actorId: actor.userId,
      actorRole: actor.role,
      action: 'PICKUP_SCHEDULED',
      entityType: 'DELIVERY_TASK',
      entityId: taskId,
      after: { status: 'PICKUP_SCHEDULED', pickupSchedule },
      requestId,
      createdAt: now,
    });

    return sanitizeTaskForActor((await this.repo.getDeliveryTask(taskId))!, actor);
  }

  async cancelTask(
    actor: AuthenticatedUser,
    taskId: string,
    reason: string,
    requestId: string,
  ): Promise<DeliveryTaskEntity> {
    const task = await this.repo.getDeliveryTask(taskId);
    if (!task) throw new AppError(404, 'TASK_NOT_FOUND', 'Delivery task not found');

    if (actor.role === 'VOLUNTEER') {
      if (task.volunteerId !== actor.userId) {
        throw new AppError(403, 'FORBIDDEN', 'You can only cancel your own claimed tasks');
      }
      if (task.status !== 'CLAIMED' && task.status !== 'PICKUP_SCHEDULED') {
        throw new AppError(409, 'CANNOT_CANCEL_AFTER_PICKUP', 'Cannot cancel task after pickup verification');
      }

      const now = new Date().toISOString();
      try {
        await this.repo.store.update({
          table: TABLE_NAMES.DELIVERIES,
          key: { taskId },
          updateExpression:
            'SET #status = :available, pickupOtpUsed = :true, updatedAt = :now, version = version + :one REMOVE volunteerId, volunteerName, claimedAt, scheduledAt, pickupOtpHash, pickupOtpCiphertext',
          condition: {
            expression: '#status IN (:s1, :s2) AND volunteerId = :volId AND version = :ver',
            names: { '#status': 'status' },
            values: { ':s1': 'CLAIMED', ':s2': 'PICKUP_SCHEDULED', ':volId': actor.userId, ':ver': task.version },
          },
          names: { '#status': 'status' },
          values: { ':available': 'AVAILABLE', ':true': true, ':now': now, ':one': 1 },
        });
      } catch {
        throw new AppError(409, 'TASK_CANCEL_CONFLICT', 'Task state changed concurrently');
      }

      await this.repo.putAuditLog({
        logPartition: 'AUDIT#ALL',
        createdAtAuditId: `${now}#aud_${randomUUID().slice(0, 8)}`,
        auditId: `aud_${randomUUID().slice(0, 12)}`,
        actorId: actor.userId,
        actorRole: actor.role,
        action: 'DELIVERY_TASK_RELEASED_BY_VOLUNTEER',
        entityType: 'DELIVERY_TASK',
        entityId: taskId,
        reason,
        requestId,
        createdAt: now,
      });

      if (task.sourceType === 'DONOR' && task.donationId) {
        const don = await this.repo.getDonation(task.donationId);
        if (don) {
          await this.notifications.notifyUser({
            userId: don.donorId,
            eventId: `task_released_${taskId}_${task.version}`,
            type: 'TASK_RELEASED',
            title: 'Pickup task reopened for another volunteer',
            message: `Volunteer released pickup for ${task.allocatedQty} ${task.category}. Task is available again.`,
          });
        }
      } else {
        const centre = await this.repo.getCollectionCentre(task.centreId);
        if (centre) {
          await this.notifications.notifyUser({
            userId: centre.managerId,
            eventId: `task_released_ctr_${taskId}_${task.version}`,
            type: 'TASK_RELEASED',
            title: 'Centre pickup reopened for volunteers',
            message: `Volunteer released task ${taskId} (${task.allocatedQty} ${task.category}).`,
          });
        }
      }

      return sanitizeTaskForActor((await this.repo.getDeliveryTask(taskId))!, actor);
    }

    if (actor.role !== 'ADMIN') {
      throw new AppError(403, 'FORBIDDEN', 'Not authorized to cancel this task');
    }

    if (!['AVAILABLE', 'CLAIMED', 'PICKUP_SCHEDULED'].includes(task.status)) {
      throw new AppError(409, 'CANNOT_CANCEL_IN_TRANSIT', `Cannot cancel task in status ${task.status}`);
    }

    const now = new Date().toISOString();
    const alloc = await this.repo.getAllocation(task.allocationId);
    if (!alloc) throw new AppError(500, 'ALLOCATION_MISSING', 'Allocation missing');

    const txItems: TransactItem[] = [
      {
        kind: 'Update',
        params: {
          table: TABLE_NAMES.DELIVERIES,
          key: { taskId },
          updateExpression: 'SET #status = :cancelled, pickupOtpUsed = :true, updatedAt = :now, version = version + :one',
          condition: {
            expression: '#status IN (:s1, :s2, :s3) AND version = :ver',
            names: { '#status': 'status' },
            values: { ':s1': 'AVAILABLE', ':s2': 'CLAIMED', ':s3': 'PICKUP_SCHEDULED', ':ver': task.version },
          },
          names: { '#status': 'status' },
          values: { ':cancelled': 'CANCELLED', ':true': true, ':now': now, ':one': 1 },
        },
      },
      {
        kind: 'Update',
        params: {
          table: TABLE_NAMES.ALLOCATIONS,
          key: { allocationId: alloc.allocationId },
          updateExpression: 'SET #status = :cancelled, updatedAt = :now, version = version + :one',
          names: { '#status': 'status' },
          values: { ':cancelled': 'CANCELLED', ':now': now, ':one': 1 },
        },
      },
    ];

    if (task.requirementId) {
      const req = await this.repo.getRequirement(task.requirementId);
      if (req) {
        const newReserved = Math.max(0, req.reservedQty - task.allocatedQty);
        const newOutstanding = Math.max(0, req.requestedQty - req.deliveredQty - newReserved);
        const nextReqStatus = computeRequirementStatus(req.requestedQty, newReserved, req.deliveredQty, req.status);
        txItems.push({
          kind: 'Update',
          params: {
            table: TABLE_NAMES.REQUIREMENTS,
            key: { requirementId: req.requirementId },
            updateExpression:
              'SET reservedQty = :resQty, outstandingQty = :outQty, #status = :status, activeKey = :ak, urgencyRequiredBy = :urb, updatedAt = :now, version = version + :one',
            names: { '#status': 'status' },
            values: {
              ':resQty': newReserved,
              ':outQty': newOutstanding,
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

    if (task.sourceType === 'DONOR' && task.donationId) {
      const don = await this.repo.getDonation(task.donationId);
      if (don) {
        const nextResPledged = Math.max(0, don.reservedPledgedQty - task.allocatedQty);
        const nextDonStatus = nextResPledged > 0 ? 'ALLOCATED' : 'SUBMITTED';
        txItems.push({
          kind: 'Update',
          params: {
            table: TABLE_NAMES.DONATIONS,
            key: { donationId: don.donationId },
            updateExpression:
              'SET reservedPledgedQty = :rp, #status = :status, statusCreatedAt = :sc, updatedAt = :now, version = version + :one',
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
      const inv = await this.repo.getInventory(task.centreId, task.category);
      if (!inv) throw new AppError(500, 'INVENTORY_MISSING', 'Inventory missing');
      const txId = `tx_${randomUUID().slice(0, 12)}`;
      txItems.push(
        {
          kind: 'Update',
          params: {
            table: TABLE_NAMES.INVENTORY,
            key: { centreId: task.centreId, category: task.category },
            updateExpression:
              'SET availableQty = availableQty + :qty, reservedQty = reservedQty - :qty, lastUpdatedAt = :now, version = version + :one',
            condition: {
              expression: 'reservedQty >= :qty AND version = :invVer',
              values: { ':qty': task.allocatedQty, ':invVer': inv.version },
            },
            values: { ':qty': task.allocatedQty, ':now': now, ':one': 1 },
          },
        },
        this.repo.buildInventoryTxPut({
          ledgerKey: `CENTRE#${task.centreId}`,
          createdAtTxId: `${now}#${txId}`,
          txId,
          centreId: task.centreId,
          category: task.category,
          txType: 'CANCEL_RETURN',
          deltaPledged: 0,
          deltaAvailable: task.allocatedQty,
          deltaReserved: -task.allocatedQty,
          deltaInTransit: 0,
          deltaDelivered: 0,
          deltaDamaged: 0,
          deltaLost: 0,
          deltaVerified: 0,
          referenceType: 'DELIVERY_TASK',
          referenceId: taskId,
          actorId: actor.userId,
          idempotencyKey: `cancel-${taskId}`,
          reason,
          createdAt: now,
        }),
      );
    }

    await this.repo.store.transactWrite(txItems);

    if (task.volunteerId) {
      await this.notifications.notifyUser({
        userId: task.volunteerId,
        eventId: `task_admin_cancel_vol_${taskId}`,
        type: 'TASK_CANCELLED',
        title: 'Assigned delivery task cancelled',
        message: `Task ${taskId} (${task.allocatedQty} ${task.category} → ${task.shelterName}) was cancelled: ${reason}`,
      });
    }
    if (task.sourceType === 'DONOR' && task.donationId) {
      const don = await this.repo.getDonation(task.donationId);
      if (don) {
        await this.notifications.notifyUser({
          userId: don.donorId,
          eventId: `task_admin_cancel_donor_${taskId}`,
          type: 'TASK_CANCELLED',
          title: 'Pickup task cancelled',
          message: `Pickup task ${taskId} for ${task.allocatedQty} ${task.category} was cancelled: ${reason}`,
        });
      }
    } else {
      const centre = await this.repo.getCollectionCentre(task.centreId);
      if (centre) {
        await this.notifications.notifyUser({
          userId: centre.managerId,
          eventId: `task_admin_cancel_ctr_${taskId}`,
          type: 'TASK_CANCELLED',
          title: 'Centre delivery task cancelled',
          message: `Task ${taskId} cancelled and reserved stock returned: ${reason}`,
        });
      }
    }
    if (task.destinationType === 'SHELTER' && task.shelterId) {
      const shelter = await this.repo.getShelter(task.shelterId);
      if (shelter) {
        await this.notifications.notifyUser({
          userId: shelter.managerId,
          eventId: `task_admin_cancel_shl_${taskId}`,
          type: 'TASK_CANCELLED',
          title: 'Scheduled shelter delivery cancelled',
          message: `Task ${taskId} (${task.allocatedQty} ${task.category}) was cancelled: ${reason}`,
        });
      }
    }

    return sanitizeTaskForActor((await this.repo.getDeliveryTask(taskId))!, actor);
  }

  async verifyPickup(
    actor: AuthenticatedUser,
    taskId: string,
    input: { otp: string; collectedQty?: number; condition?: ItemCondition; idempotencyKey?: string },
    requestId: string,
  ): Promise<{ task: DeliveryTaskEntity; deliveryOtp: string }> {
    const task = await this.repo.getDeliveryTask(taskId);
    if (!task) throw new AppError(404, 'TASK_NOT_FOUND', 'Delivery task not found');

    if (actor.role === 'COLLECTION_MANAGER') {
      if (task.sourceType === 'DONOR') {
        throw new AppError(403, 'FORBIDDEN', 'Doorstep pickups must be verified by the assigned volunteer');
      }
      const centre = await this.repo.getCollectionCentre(task.centreId);
      if (!centre || centre.managerId !== actor.userId) {
        throw new AppError(403, 'FORBIDDEN', 'You do not manage this collection centre');
      }
    } else if (actor.role === 'VOLUNTEER') {
      if (task.volunteerId !== actor.userId) {
        throw new AppError(403, 'FORBIDDEN', 'Only the assigned volunteer can verify this pickup');
      }
    } else if (actor.role !== 'ADMIN') {
      throw new AppError(403, 'FORBIDDEN', 'Not authorized to verify pickup');
    }

    const idempKey = input.idempotencyKey ?? `pickup-${taskId}`;
    const existingIdemp = await this.repo.getIdempotencyRecord('VERIFY_PICKUP', idempKey);
    if (existingIdemp) {
      const latest = await this.repo.getDeliveryTask(taskId);
      if (latest) {
        return {
          task: sanitizeTaskForActor(latest, actor),
          deliveryOtp: latest.deliveryOtpCiphertext ? decryptOtpHint(latest.deliveryOtpCiphertext) ?? '' : '',
        };
      }
    }

    if (task.status !== 'CLAIMED' && task.status !== 'PICKUP_SCHEDULED') {
      throw new AppError(409, 'INVALID_TASK_STATE', `Cannot verify pickup when task is ${task.status}`);
    }
    if (task.pickupOtpUsed || !task.pickupOtpHash || !task.pickupOtpExpiresAt) {
      throw new AppError(400, 'OTP_INVALID_OR_USED', 'Pickup OTP is invalid or already used');
    }
    const attempts = task.pickupOtpAttempts ?? 0;
    if (attempts >= MAX_OTP_ATTEMPTS) {
      throw new AppError(429, 'OTP_ATTEMPTS_EXCEEDED', 'Maximum OTP verification attempts exceeded');
    }
    const nowIso = new Date().toISOString();
    if (task.pickupOtpExpiresAt <= nowIso) {
      throw new AppError(400, 'OTP_EXPIRED', 'Pickup OTP has expired');
    }

    if (!verifyOtpHash(taskId, 'PICKUP', input.otp, task.pickupOtpHash)) {
      await this.repo.store.update({
        table: TABLE_NAMES.DELIVERIES,
        key: { taskId },
        updateExpression: 'SET pickupOtpAttempts = pickupOtpAttempts + :one, updatedAt = :now',
        values: { ':one': 1, ':now': nowIso },
      });
      throw new AppError(400, 'INVALID_OTP', 'Pickup OTP does not match');
    }

    const alloc = await this.repo.getAllocation(task.allocationId);
    if (!alloc) throw new AppError(500, 'ALLOCATION_MISSING', 'Allocation missing');

    const collectedQty = input.collectedQty ?? task.allocatedQty;
    if (collectedQty <= 0 || collectedQty > task.allocatedQty) {
      throw new AppError(400, 'INVALID_COLLECTED_QTY', `Collected quantity must be between 1 and ${task.allocatedQty}`);
    }

    const cfg = getConfig();
    const deliveryOtp = generateNumericOtp(6);
    const deliveryExp = new Date(
      Date.now() + Math.max(cfg.OTP_EXPIRY_MINUTES, 60) * 60 * 1000,
    ).toISOString();
    const deliveryHash = hashOtp(taskId, 'DELIVERY', deliveryOtp);
    const deliveryCipher = encryptOtpHint(deliveryOtp);

    const txItems: TransactItem[] = [
      this.repo.buildIdempotencyPut('VERIFY_PICKUP', idempKey, actor.userId, { taskId, collectedQty }),
      {
        kind: 'Update',
        params: {
          table: TABLE_NAMES.DELIVERIES,
          key: { taskId },
          updateExpression:
            'SET #status = :pv, verifiedPickupQty = :cqty, allocatedQty = :cqty, pickupCondition = :cond, pickedUpAt = :now, pickupOtpUsed = :true, deliveryOtpHash = :dh, deliveryOtpCiphertext = :dc, deliveryOtpExpiresAt = :de, deliveryOtpAttempts = :zero, deliveryOtpUsed = :false, updatedAt = :now, version = version + :one REMOVE pickupOtpCiphertext',
          condition: {
            expression: '#status IN (:s1, :s2) AND pickupOtpUsed = :false AND pickupOtpExpiresAt > :now AND version = :ver',
            names: { '#status': 'status' },
            values: {
              ':s1': 'CLAIMED',
              ':s2': 'PICKUP_SCHEDULED',
              ':false': false,
              ':now': nowIso,
              ':ver': task.version,
            },
          },
          names: { '#status': 'status' },
          values: {
            ':pv': 'PICKUP_VERIFIED',
            ':cqty': collectedQty,
            ':cond': input.condition ?? 'GOOD',
            ':now': nowIso,
            ':true': true,
            ':dh': deliveryHash,
            ':dc': deliveryCipher,
            ':de': deliveryExp,
            ':zero': 0,
            ':false': false,
            ':one': 1,
          },
        },
      },
      {
        kind: 'Update',
        params: {
          table: TABLE_NAMES.ALLOCATIONS,
          key: { allocationId: alloc.allocationId },
          updateExpression:
            'SET #status = :inTransit, allocatedQty = :cqty, updatedAt = :now, version = version + :one',
          names: { '#status': 'status' },
          values: { ':inTransit': 'IN_TRANSIT', ':cqty': collectedQty, ':now': nowIso, ':one': 1 },
        },
      },
    ];

    if (task.sourceType === 'DONOR' && task.donationId) {
      const directLedgerCentreId = `DIRECT_${task.donationId}`;
      const directInv = await this.repo.ensureInventoryRecord(directLedgerCentreId, task.category);
      const donation = await this.repo.getDonation(task.donationId);
      if (!donation) throw new AppError(404, 'DONATION_NOT_FOUND', 'Donation missing');

      const qtyDiff = task.allocatedQty - collectedQty;
      const newResPledged = Math.max(0, donation.reservedPledgedQty - qtyDiff);
      const nextDonStatus = newResPledged > 0 ? 'ALLOCATED' : 'VERIFIED';
      const txId = `tx_${randomUUID().slice(0, 12)}`;

      txItems.push(
        {
          kind: 'Update',
          params: {
            table: TABLE_NAMES.DONATIONS,
            key: { donationId: donation.donationId },
            updateExpression:
              'SET #status = :dstatus, collectedQty = :cqty, verifiedQuantity = :cqty, reservedPledgedQty = :rp, statusCreatedAt = :sc, updatedAt = :now, version = version + :one',
            names: { '#status': 'status' },
            values: {
              ':dstatus': nextDonStatus,
              ':cqty': donation.collectedQty + collectedQty,
              ':rp': newResPledged,
              ':sc': `${nextDonStatus}#${donation.createdAt}#${donation.donationId}`,
              ':now': nowIso,
              ':one': 1,
            },
          },
        },
        {
          kind: 'Update',
          params: {
            table: TABLE_NAMES.INVENTORY,
            key: { centreId: directLedgerCentreId, category: task.category },
            updateExpression:
              'SET inTransitQty = inTransitQty + :cqty, totalVerifiedQty = totalVerifiedQty + :cqty, lastUpdatedAt = :now, version = version + :one',
            condition: {
              expression: 'version = :invVer',
              values: { ':invVer': directInv.version },
            },
            values: { ':cqty': collectedQty, ':now': nowIso, ':one': 1 },
          },
        },
        this.repo.buildInventoryTxPut({
          ledgerKey: `CENTRE#${directLedgerCentreId}`,
          createdAtTxId: `${nowIso}#${txId}`,
          txId,
          centreId: directLedgerCentreId,
          category: task.category,
          txType: 'PICKUP_TRANSIT',
          deltaPledged: 0,
          deltaAvailable: 0,
          deltaReserved: 0,
          deltaInTransit: collectedQty,
          deltaDelivered: 0,
          deltaDamaged: 0,
          deltaLost: 0,
          deltaVerified: collectedQty,
          referenceType: 'DELIVERY_TASK',
          referenceId: taskId,
          actorId: actor.userId,
          idempotencyKey: idempKey,
          reason: qtyDiff > 0 ? `Doorstep pickup discrepancy (${collectedQty}/${task.allocatedQty})` : undefined,
          createdAt: nowIso,
        }),
      );

      if (qtyDiff > 0 && task.requirementId) {
        const req = await this.repo.getRequirement(task.requirementId);
        if (req) {
          const newReqReserved = Math.max(0, req.reservedQty - qtyDiff);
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
                ':now': nowIso,
                ':one': 1,
              },
            },
          });
        }
      }
    } else {
      const inv = await this.repo.getInventory(task.centreId, task.category);
      if (!inv) throw new AppError(500, 'INVENTORY_MISSING', 'Inventory missing');
      const qtyDiff = task.allocatedQty - collectedQty;
      const txId = `tx_${randomUUID().slice(0, 12)}`;

      txItems.push(
        {
          kind: 'Update',
          params: {
            table: TABLE_NAMES.INVENTORY,
            key: { centreId: task.centreId, category: task.category },
            updateExpression:
              'SET availableQty = availableQty + :diff, reservedQty = reservedQty - :origQty, inTransitQty = inTransitQty + :cqty, lastUpdatedAt = :now, version = version + :one',
            condition: {
              expression: 'reservedQty >= :origQty AND version = :invVer',
              values: { ':origQty': task.allocatedQty, ':invVer': inv.version },
            },
            values: {
              ':diff': qtyDiff,
              ':origQty': task.allocatedQty,
              ':cqty': collectedQty,
              ':now': nowIso,
              ':one': 1,
            },
          },
        },
        this.repo.buildInventoryTxPut({
          ledgerKey: `CENTRE#${task.centreId}`,
          createdAtTxId: `${nowIso}#${txId}`,
          txId,
          centreId: task.centreId,
          category: task.category,
          txType: 'PICKUP_TRANSIT',
          deltaPledged: 0,
          deltaAvailable: qtyDiff,
          deltaReserved: -task.allocatedQty,
          deltaInTransit: collectedQty,
          deltaDelivered: 0,
          deltaDamaged: 0,
          deltaLost: 0,
          deltaVerified: 0,
          referenceType: 'DELIVERY_TASK',
          referenceId: taskId,
          actorId: actor.userId,
          idempotencyKey: idempKey,
          reason: qtyDiff > 0 ? `Centre pickup discrepancy (${collectedQty}/${task.allocatedQty})` : undefined,
          createdAt: nowIso,
        }),
      );

      if (qtyDiff > 0 && task.requirementId) {
        const req = await this.repo.getRequirement(task.requirementId);
        if (req) {
          const newReqReserved = Math.max(0, req.reservedQty - qtyDiff);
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
                ':now': nowIso,
                ':one': 1,
              },
            },
          });
        }
      }
    }

    txItems.push(
      this.repo.buildAuditLogPut({
        logPartition: 'AUDIT#ALL',
        createdAtAuditId: `${nowIso}#aud_${randomUUID().slice(0, 8)}`,
        auditId: `aud_${randomUUID().slice(0, 12)}`,
        actorId: actor.userId,
        actorRole: actor.role,
        action: 'PICKUP_VERIFIED',
        entityType: 'DELIVERY_TASK',
        entityId: taskId,
        before: { status: task.status, allocatedQty: task.allocatedQty },
        after: { status: 'PICKUP_VERIFIED', collectedQty },
        requestId,
        createdAt: nowIso,
      }),
    );

    try {
      await this.repo.store.transactWrite(txItems);
    } catch (err) {
      if (err instanceof TransactionCanceledError || (err instanceof Error && err.name === 'TransactionCanceledException')) {
        const recheck = await this.repo.getIdempotencyRecord('VERIFY_PICKUP', idempKey);
        if (recheck) {
          const latest = await this.repo.getDeliveryTask(taskId);
          if (latest) {
            return {
              task: sanitizeTaskForActor(latest, actor),
              deliveryOtp: latest.deliveryOtpCiphertext ? decryptOtpHint(latest.deliveryOtpCiphertext) ?? '' : '',
            };
          }
        }
        throw new AppError(409, 'PICKUP_CONFLICT', 'Pickup verification failed due to concurrent update or expired OTP');
      }
      throw err;
    }

    if (task.destinationType === 'COLLECTION_CENTRE') {
      const destCentre = await this.repo.getCollectionCentre(task.deliveryAddressRef);
      if (destCentre) {
        await this.notifications.notifyUser({
          userId: destCentre.managerId,
          eventId: `pickup_verified_${taskId}`,
          type: 'PICKUP_VERIFIED',
          title: 'Incoming volunteer donation pickup',
          message: `${collectedQty} ${task.category} picked up from donor. Centre Delivery OTP: ${deliveryOtp}`,
        });
      }
    } else {
      const shelter = await this.repo.getShelter(task.shelterId);
      if (shelter) {
        await this.notifications.notifyUser({
          userId: shelter.managerId,
          eventId: `pickup_verified_${taskId}`,
          type: 'PICKUP_VERIFIED',
          title: 'Items picked up and heading to shelter',
          message: `${collectedQty} ${task.category} picked up by ${task.volunteerName ?? 'volunteer'}. Delivery OTP: ${deliveryOtp}`,
        });
      }
    }

    if (task.sourceType === 'DONOR' && task.donationId) {
      const don = await this.repo.getDonation(task.donationId);
      if (don) {
        await this.notifications.notifyUser({
          userId: don.donorId,
          eventId: `pickup_verified_donor_${taskId}`,
          type: 'PICKUP_VERIFIED',
          title: 'Pickup confirmed',
          message: `${collectedQty} ${task.category} collected from your doorstep and now in transit to ${task.shelterName}.`,
        });
      }
    } else {
      const srcCentre = await this.repo.getCollectionCentre(task.centreId);
      if (srcCentre) {
        await this.notifications.notifyUser({
          userId: srcCentre.managerId,
          eventId: `pickup_verified_src_${taskId}`,
          type: 'PICKUP_VERIFIED',
          title: 'Centre stock dispatched for delivery',
          message: `${collectedQty} ${task.category} moved from reserved to in-transit toward ${task.shelterName}.`,
        });
      }
    }

    return {
      task: sanitizeTaskForActor((await this.repo.getDeliveryTask(taskId))!, actor),
      deliveryOtp,
    };
  }

  async startDelivery(
    actor: AuthenticatedUser,
    taskId: string,
    requestId: string,
  ): Promise<DeliveryTaskEntity> {
    const task = await this.repo.getDeliveryTask(taskId);
    if (!task) throw new AppError(404, 'TASK_NOT_FOUND', 'Delivery task not found');

    if (actor.role === 'VOLUNTEER' && task.volunteerId !== actor.userId) {
      throw new AppError(403, 'FORBIDDEN', 'Only the assigned volunteer can start transit');
    }
    if (actor.role !== 'VOLUNTEER' && actor.role !== 'ADMIN') {
      throw new AppError(403, 'FORBIDDEN', 'Only assigned volunteer or admin can start delivery');
    }
    if (task.status !== 'PICKUP_VERIFIED') {
      throw new AppError(409, 'INVALID_STATE_TRANSITION', 'Task must be PICKUP_VERIFIED before starting transit');
    }

    const now = new Date().toISOString();
    await this.repo.store.update({
      table: TABLE_NAMES.DELIVERIES,
      key: { taskId },
      updateExpression: 'SET #status = :inTransit, updatedAt = :now, version = version + :one',
      condition: {
        expression: '#status = :pv AND version = :ver',
        names: { '#status': 'status' },
        values: { ':pv': 'PICKUP_VERIFIED', ':ver': task.version },
      },
      names: { '#status': 'status' },
      values: { ':inTransit': 'IN_TRANSIT', ':now': now, ':one': 1 },
    });

    await this.repo.putAuditLog({
      logPartition: 'AUDIT#ALL',
      createdAtAuditId: `${now}#aud_${randomUUID().slice(0, 8)}`,
      auditId: `aud_${randomUUID().slice(0, 12)}`,
      actorId: actor.userId,
      actorRole: actor.role,
      action: 'DELIVERY_STARTED',
      entityType: 'DELIVERY_TASK',
      entityId: taskId,
      before: { status: 'PICKUP_VERIFIED' },
      after: { status: 'IN_TRANSIT' },
      requestId,
      createdAt: now,
    });

    return sanitizeTaskForActor((await this.repo.getDeliveryTask(taskId))!, actor);
  }

  async confirmDelivery(
    actor: AuthenticatedUser,
    taskId: string,
    input: {
      receivedQty: number;
      otp?: string;
      deliveryRemarks?: string;
      discrepancyNotes?: string;
      idempotencyKey?: string;
    },
    requestId: string,
  ): Promise<{ task: DeliveryTaskEntity; idempotentReplay: boolean }> {
    if (actor.role === 'VOLUNTEER') {
      throw new AppError(
        403,
        'RECEIVER_VERIFICATION_REQUIRED',
        'Volunteers cannot confirm their own final delivery; shelter or collection centre confirmation is required',
      );
    }

    const task = await this.repo.getDeliveryTask(taskId);
    if (!task) throw new AppError(404, 'TASK_NOT_FOUND', 'Delivery task not found');

    const isCentreDestination = task.destinationType === 'COLLECTION_CENTRE';
    if (isCentreDestination) {
      if (actor.role !== 'COLLECTION_MANAGER' && actor.role !== 'ADMIN') {
        throw new AppError(403, 'FORBIDDEN', 'Only destination collection centre managers or admins can confirm receipt');
      }
      if (actor.role === 'COLLECTION_MANAGER') {
        const destCentre = await this.repo.getCollectionCentre(task.deliveryAddressRef);
        if (!destCentre || destCentre.managerId !== actor.userId) {
          throw new AppError(403, 'FORBIDDEN', 'You do not manage the destination collection centre');
        }
      }
    } else {
      if (actor.role !== 'SHELTER_MANAGER' && actor.role !== 'ADMIN') {
        throw new AppError(403, 'FORBIDDEN', 'Only shelter managers or admins can confirm delivery');
      }
      if (actor.role === 'SHELTER_MANAGER') {
        const shelter = await this.repo.getShelter(task.shelterId);
        if (!shelter || shelter.managerId !== actor.userId) {
          throw new AppError(403, 'FORBIDDEN', 'You do not manage the destination shelter');
        }
      }
    }

    const idempKey = input.idempotencyKey ?? `confirm-del-${taskId}`;
    const existingIdemp = await this.repo.getIdempotencyRecord('CONFIRM_DELIVERY', idempKey);
    if (existingIdemp) {
      const current = await this.repo.getDeliveryTask(taskId);
      if (current) return { task: sanitizeTaskForActor(current, actor), idempotentReplay: true };
    }

    if (task.status === 'COMPLETED') {
      throw new AppError(409, 'ALREADY_DELIVERED', 'Delivery has already been confirmed');
    }
    if (!['PICKUP_VERIFIED', 'IN_TRANSIT', 'DELIVERED'].includes(task.status)) {
      throw new AppError(409, 'INVALID_TASK_STATE', `Task in status ${task.status} cannot be confirmed`);
    }
    if (input.receivedQty > task.allocatedQty) {
      throw new AppError(400, 'EXCEEDS_DISPATCHED_QTY', 'Received quantity cannot exceed dispatched quantity');
    }

    const nowIso = new Date().toISOString();
    if (input.otp) {
      if (task.deliveryOtpUsed || !task.deliveryOtpHash || !task.deliveryOtpExpiresAt) {
        throw new AppError(400, 'DELIVERY_OTP_INVALID', 'Delivery OTP is invalid or already used');
      }
      if ((task.deliveryOtpAttempts ?? 0) >= MAX_OTP_ATTEMPTS) {
        throw new AppError(429, 'OTP_ATTEMPTS_EXCEEDED', 'Maximum delivery OTP attempts exceeded');
      }
      if (task.deliveryOtpExpiresAt <= nowIso) {
        throw new AppError(400, 'DELIVERY_OTP_EXPIRED', 'Delivery OTP has expired');
      }
      if (!verifyOtpHash(taskId, 'DELIVERY', input.otp, task.deliveryOtpHash)) {
        await this.repo.store.update({
          table: TABLE_NAMES.DELIVERIES,
          key: { taskId },
          updateExpression: 'SET deliveryOtpAttempts = deliveryOtpAttempts + :one, updatedAt = :now',
          values: { ':one': 1, ':now': nowIso },
        });
        throw new AppError(400, 'DELIVERY_OTP_MISMATCH', 'Delivery OTP does not match');
      }
    }

    const alloc = await this.repo.getAllocation(task.allocationId);
    if (!alloc) throw new AppError(500, 'ALLOCATION_MISSING', 'Allocation record missing');

    const discrepancyQty = task.allocatedQty - input.receivedQty;
    const hasDiscrepancy = discrepancyQty > 0;
    const nextTaskStatus = hasDiscrepancy ? 'DISPUTED' : 'COMPLETED';
    const nextAllocStatus = hasDiscrepancy ? 'PARTIALLY_COMPLETED' : 'COMPLETED';

    const invCentreId =
      task.sourceType === 'DONOR' && task.donationId ? `DIRECT_${task.donationId}` : task.centreId;
    const inv = await this.repo.getInventory(invCentreId, task.category);
    if (!inv) throw new AppError(500, 'RELATED_RECORDS_MISSING', 'In-transit inventory record missing');

    const txId = `tx_${randomUUID().slice(0, 12)}`;
    const txItems: TransactItem[] = [
      this.repo.buildIdempotencyPut('CONFIRM_DELIVERY', idempKey, actor.userId, {
        taskId,
        receivedQty: input.receivedQty,
      }),
      {
        kind: 'Update',
        params: {
          table: TABLE_NAMES.DELIVERIES,
          key: { taskId },
          updateExpression:
            'SET #status = :status, deliveredQty = :recQty, receiverId = :recvId, deliveryRemarks = :remarks, discrepancyNotes = :notes, deliveryOtpUsed = :true, deliveredAt = :now, completedAt = :now, updatedAt = :now, version = version + :one REMOVE deliveryOtpCiphertext',
          condition: {
            expression: '#status IN (:s1, :s2, :s3) AND version = :ver',
            names: { '#status': 'status' },
            values: {
              ':s1': 'PICKUP_VERIFIED',
              ':s2': 'IN_TRANSIT',
              ':s3': 'DELIVERED',
              ':ver': task.version,
            },
          },
          names: { '#status': 'status' },
          values: {
            ':status': nextTaskStatus,
            ':recQty': input.receivedQty,
            ':recvId': actor.userId,
            ':remarks': input.deliveryRemarks ?? '',
            ':notes': input.discrepancyNotes ?? '',
            ':true': true,
            ':now': nowIso,
            ':one': 1,
          },
        },
      },
      {
        kind: 'Update',
        params: {
          table: TABLE_NAMES.INVENTORY,
          key: { centreId: invCentreId, category: task.category },
          updateExpression:
            'SET inTransitQty = inTransitQty - :dispQty, deliveredQty = deliveredQty + :recQty, damagedQty = damagedQty + :discQty, lastUpdatedAt = :now, version = version + :one',
          condition: {
            expression: 'inTransitQty >= :dispQty AND version = :invVer',
            values: { ':dispQty': task.allocatedQty, ':invVer': inv.version },
          },
          values: {
            ':dispQty': task.allocatedQty,
            ':recQty': input.receivedQty,
            ':discQty': discrepancyQty,
            ':now': nowIso,
            ':one': 1,
          },
        },
      },
      {
        kind: 'Update',
        params: {
          table: TABLE_NAMES.ALLOCATIONS,
          key: { allocationId: alloc.allocationId },
          updateExpression: 'SET #status = :status, deliveredQty = :recQty, updatedAt = :now, version = version + :one',
          names: { '#status': 'status' },
          values: { ':status': nextAllocStatus, ':recQty': input.receivedQty, ':now': nowIso, ':one': 1 },
        },
      },
      this.repo.buildInventoryTxPut({
        ledgerKey: `CENTRE#${invCentreId}`,
        createdAtTxId: `${nowIso}#${txId}`,
        txId,
        centreId: invCentreId,
        category: task.category,
        txType: hasDiscrepancy ? 'DISCREPANCY_ADJUST' : 'DELIVER_COMPLETE',
        deltaPledged: 0,
        deltaAvailable: 0,
        deltaReserved: 0,
        deltaInTransit: -task.allocatedQty,
        deltaDelivered: input.receivedQty,
        deltaDamaged: discrepancyQty,
        deltaLost: 0,
        deltaVerified: 0,
        referenceType: 'DELIVERY_TASK',
        referenceId: taskId,
        actorId: actor.userId,
        idempotencyKey: idempKey,
        reason: input.discrepancyNotes ?? input.deliveryRemarks,
        createdAt: nowIso,
      }),
      this.repo.buildAuditLogPut({
        logPartition: 'AUDIT#ALL',
        createdAtAuditId: `${nowIso}#aud_${randomUUID().slice(0, 8)}`,
        auditId: `aud_${randomUUID().slice(0, 12)}`,
        actorId: actor.userId,
        actorRole: actor.role,
        action: hasDiscrepancy ? 'DELIVERY_DISCREPANCY_REPORTED' : 'DELIVERY_CONFIRMED',
        entityType: 'DELIVERY_TASK',
        entityId: taskId,
        before: { status: task.status, inTransitQty: inv.inTransitQty },
        after: { status: nextTaskStatus, deliveredQty: input.receivedQty, discrepancyQty },
        reason: input.discrepancyNotes,
        requestId,
        createdAt: nowIso,
      }),
    ];

    if (task.requirementId) {
      const req = await this.repo.getRequirement(task.requirementId);
      if (!req) throw new AppError(500, 'REQUIREMENT_MISSING', 'Requirement record missing');
      const newReqReserved = Math.max(0, req.reservedQty - task.allocatedQty);
      const newReqDelivered = req.deliveredQty + input.receivedQty;
      const newReqOutstanding = Math.max(0, req.requestedQty - newReqDelivered - newReqReserved);
      const nextReqStatus = computeRequirementStatus(req.requestedQty, newReqReserved, newReqDelivered, req.status);

      txItems.push({
        kind: 'Update',
        params: {
          table: TABLE_NAMES.REQUIREMENTS,
          key: { requirementId: req.requirementId },
          updateExpression:
            'SET reservedQty = :resQty, deliveredQty = :delQty, outstandingQty = :outQty, #status = :status, activeKey = :ak, urgencyRequiredBy = :urb, updatedAt = :now, version = version + :one',
          condition: {
            expression: 'version = :reqVer',
            values: { ':reqVer': req.version },
          },
          names: { '#status': 'status' },
          values: {
            ':resQty': newReqReserved,
            ':delQty': newReqDelivered,
            ':outQty': newReqOutstanding,
            ':status': nextReqStatus,
            ':ak': String(isActiveRequirementStatus(nextReqStatus)),
            ':urb': `${padUrgency(req.urgency)}#${req.requiredBy}#${req.requirementId}`,
            ':now': nowIso,
            ':one': 1,
          },
        },
      });
    }

    if (isCentreDestination && input.receivedQty > 0) {
      const centreInv = await this.repo.ensureInventoryRecord(task.deliveryAddressRef, task.category);
      const cTxId = `tx_${randomUUID().slice(0, 12)}`;
      txItems.push(
        {
          kind: 'Update',
          params: {
            table: TABLE_NAMES.INVENTORY,
            key: { centreId: task.deliveryAddressRef, category: task.category },
            updateExpression:
              'SET availableQty = availableQty + :recQty, totalVerifiedQty = totalVerifiedQty + :recQty, lastUpdatedAt = :now, version = version + :one',
            condition: {
              expression: 'version = :cInvVer',
              values: { ':cInvVer': centreInv.version },
            },
            values: { ':recQty': input.receivedQty, ':now': nowIso, ':one': 1 },
          },
        },
        this.repo.buildInventoryTxPut({
          ledgerKey: `CENTRE#${task.deliveryAddressRef}`,
          createdAtTxId: `${nowIso}#${cTxId}`,
          txId: cTxId,
          centreId: task.deliveryAddressRef,
          category: task.category,
          txType: 'VERIFY_DONATION',
          deltaPledged: 0,
          deltaAvailable: input.receivedQty,
          deltaReserved: 0,
          deltaInTransit: 0,
          deltaDelivered: 0,
          deltaDamaged: 0,
          deltaLost: 0,
          deltaVerified: input.receivedQty,
          referenceType: 'DELIVERY_TASK',
          referenceId: taskId,
          actorId: actor.userId,
          idempotencyKey: `${idempKey}-centre-credit`,
          createdAt: nowIso,
        }),
      );
    }

    if (task.sourceType === 'DONOR' && task.donationId) {
      const don = await this.repo.getDonation(task.donationId);
      if (don) {
        const siblingTasks = await this.repo.listDeliveryTasks({ donationId: don.donationId, limit: 50 });
        const hasOtherOpenTasks = siblingTasks.items.some(
          (t) =>
            t.taskId !== taskId &&
            ['AVAILABLE', 'CLAIMED', 'PICKUP_SCHEDULED', 'PICKUP_VERIFIED', 'IN_TRANSIT', 'DELIVERED'].includes(
              t.status,
            ),
        );
        const donStatus = hasOtherOpenTasks
          ? 'ALLOCATED'
          : isCentreDestination
            ? 'VERIFIED'
            : 'DELIVERED';
        txItems.push({
          kind: 'Update',
          params: {
            table: TABLE_NAMES.DONATIONS,
            key: { donationId: don.donationId },
            updateExpression: 'SET #status = :dstatus, statusCreatedAt = :sc, updatedAt = :now, version = version + :one',
            names: { '#status': 'status' },
            values: {
              ':dstatus': donStatus,
              ':sc': `${donStatus}#${don.createdAt}#${don.donationId}`,
              ':now': nowIso,
              ':one': 1,
            },
          },
        });
      }
    }

    try {
      await this.repo.store.transactWrite(txItems);
    } catch (err) {
      if (err instanceof TransactionCanceledError || (err instanceof Error && err.name === 'TransactionCanceledException')) {
        const recheck = await this.repo.getIdempotencyRecord('CONFIRM_DELIVERY', idempKey);
        if (recheck) {
          const latest = await this.repo.getDeliveryTask(taskId);
          if (latest) return { task: sanitizeTaskForActor(latest, actor), idempotentReplay: true };
        }
        throw new AppError(409, 'DELIVERY_CONFIRM_CONFLICT', 'Delivery confirmation conflicted with another update');
      }
      throw err;
    }

    const updated = (await this.repo.getDeliveryTask(taskId))!;
    if (task.volunteerId) {
      await this.notifications.notifyUser({
        userId: task.volunteerId,
        eventId: `del_confirmed_${taskId}`,
        type: hasDiscrepancy ? 'DELIVERY_DISPUTED' : 'DELIVERY_COMPLETED',
        title: hasDiscrepancy ? 'Delivery recorded with discrepancy' : 'Delivery completed!',
        message: `${input.receivedQty}/${task.allocatedQty} ${task.category} confirmed at ${task.shelterName}.`,
      });
    }

    if (task.sourceType === 'DONOR' && task.donationId) {
      const don = await this.repo.getDonation(task.donationId);
      if (don) {
        await this.notifications.notifyUser({
          userId: don.donorId,
          eventId: `donor_delivered_${taskId}`,
          type: 'DONATION_DELIVERED',
          title: isCentreDestination
            ? 'Your donation arrived at the Collection Centre'
            : 'Your donation reached the shelter!',
          message: `${input.receivedQty} ${task.category} delivered to ${task.shelterName}.`,
        });
      }
    } else {
      const srcCentre = await this.repo.getCollectionCentre(task.centreId);
      if (srcCentre) {
        await this.notifications.notifyUser({
          userId: srcCentre.managerId,
          eventId: `centre_delivered_${taskId}`,
          type: 'DELIVERY_COMPLETED',
          title: 'Shelter delivery confirmed',
          message: `${input.receivedQty} ${task.category} from ${srcCentre.name} delivered to ${task.shelterName}.`,
        });
      }
    }

    return { task: sanitizeTaskForActor(updated, actor), idempotentReplay: false };
  }

  async resolveDispute(
    actor: AuthenticatedUser,
    taskId: string,
    resolutionNotes: string,
    requestId: string,
  ): Promise<DeliveryTaskEntity> {
    if (actor.role !== 'ADMIN') {
      throw new AppError(403, 'FORBIDDEN', 'Only administrators can resolve delivery disputes');
    }
    const task = await this.repo.getDeliveryTask(taskId);
    if (!task) throw new AppError(404, 'TASK_NOT_FOUND', 'Delivery task not found');
    if (task.status !== 'DISPUTED') throw new AppError(409, 'NOT_DISPUTED', 'Only DISPUTED tasks can be resolved');

    const now = new Date().toISOString();
    await this.repo.store.update({
      table: TABLE_NAMES.DELIVERIES,
      key: { taskId },
      updateExpression: 'SET #status = :completed, discrepancyNotes = :notes, updatedAt = :now, version = version + :one',
      names: { '#status': 'status' },
      values: {
        ':completed': 'COMPLETED',
        ':notes': `${task.discrepancyNotes ? `${task.discrepancyNotes} | ` : ''}Resolved: ${resolutionNotes}`,
        ':now': now,
        ':one': 1,
      },
    });

    await this.repo.putAuditLog({
      logPartition: 'AUDIT#ALL',
      createdAtAuditId: `${now}#aud_${randomUUID().slice(0, 8)}`,
      auditId: `aud_${randomUUID().slice(0, 12)}`,
      actorId: actor.userId,
      actorRole: actor.role,
      action: 'DELIVERY_DISPUTE_RESOLVED',
      entityType: 'DELIVERY_TASK',
      entityId: taskId,
      before: { status: 'DISPUTED' },
      after: { status: 'COMPLETED' },
      reason: resolutionNotes,
      requestId,
      createdAt: now,
    });

    return sanitizeTaskForActor((await this.repo.getDeliveryTask(taskId))!, actor);
  }
}
