import { randomUUID } from 'node:crypto';
import {
  AllocationRecommendation,
  computePriorityScore,
  generatePriorityRecommendations,
  haversineKm,
} from '../algorithms/allocationEngine.js';
import { getConfig } from '../config/env.js';
import {
  BlanketRunRepository,
  isActiveRequirementStatus,
  padUrgency,
} from '../repositories/blanketRunRepository.js';
import { TransactItem, TransactionCanceledError } from '../repositories/dynamoAdapter.js';
import { TABLE_NAMES } from '../repositories/tableSchemas.js';
import {
  AllocationEntity,
  AllocationWeights,
  AppError,
  AuthenticatedUser,
  CollectionCentreEntity,
  DeliveryTaskEntity,
  InventoryTransactionEntity,
  ItemCategory,
  PaginatedResult,
} from '../types/domain.js';
import { NotificationService } from './notificationService.js';
import { computeRequirementStatus, RequirementService } from './requirementService.js';

export class AllocationService {
  constructor(
    private readonly repo: BlanketRunRepository,
    private readonly notifications: NotificationService,
    private readonly requirements: RequirementService,
  ) {}

  async cleanupExpiredReservations(
    actor: AuthenticatedUser,
    requestId: string,
  ): Promise<{ checked: number; released: number }> {
    const allocs = await this.repo.listAllocations({ limit: 100 });
    const nowIso = new Date().toISOString();
    let released = 0;

    for (const alloc of allocs.items) {
      if (alloc.status === 'RESERVED' && alloc.reservationExpiresAt && alloc.reservationExpiresAt <= nowIso) {
        try {
          const didRelease = await this.requirements.releaseAllocationReservation(
            alloc.allocationId,
            actor,
            'Reservation expired before pickup',
            requestId,
            'EXPIRED',
          );
          if (didRelease) released += 1;
        } catch {
          // Concurrent modification or in-transit protection; skip safely
        }
      }
    }

    return { checked: allocs.items.length, released };
  }

  async recommend(
    actor: AuthenticatedUser,
    input: { donationId?: string; requirementIds?: string[]; category?: ItemCategory },
  ): Promise<{ weights: AllocationWeights; recommendations: AllocationRecommendation[] }> {
    if (actor.role !== 'ADMIN' && actor.role !== 'COLLECTION_MANAGER' && actor.role !== 'DONOR') {
      throw new AppError(403, 'FORBIDDEN', 'Not authorized to generate allocation recommendations');
    }

    // Lazily release expired reservations before computing recommendations
    await this.cleanupExpiredReservations(
      { userId: 'SYSTEM', email: 'system@blanketrun.org', name: 'System', role: 'ADMIN', approvalStatus: 'APPROVED' },
      `lazy-${randomUUID().slice(0, 8)}`,
    );

    const [reqList, invList, centreList, donList, volList, weights] = await Promise.all([
      this.repo.listRequirements({ activeOnly: true, limit: 100 }),
      this.repo.listInventory({ category: input.category, limit: 100 }),
      this.repo.listCollectionCentres(100, undefined, 'VERIFIED'),
      this.repo.listDonations({ limit: 100 }),
      this.repo.listUsers(100, undefined, 'VOLUNTEER'),
      this.repo.getAllocationWeights(),
    ]);

    let reqs = reqList.items;
    if (input.requirementIds && input.requirementIds.length > 0) {
      const set = new Set(input.requirementIds);
      reqs = reqs.filter((r) => set.has(r.requirementId));
    }
    if (input.category) reqs = reqs.filter((r) => r.category === input.category);

    let donations = donList.items;
    if (input.donationId) {
      donations = donations.filter((d) => d.donationId === input.donationId);
      if (donations[0]) {
        reqs = reqs.filter((r) => r.category === donations[0]!.category);
      }
    } else if (actor.role === 'DONOR') {
      donations = donations.filter((d) => d.donorId === actor.userId);
    }

    const centres = new Map<string, CollectionCentreEntity>();
    for (const c of centreList.items) {
      if (actor.role === 'COLLECTION_MANAGER' && c.managerId !== actor.userId) continue;
      centres.set(c.centreId, c);
    }

    const recommendations = generatePriorityRecommendations({
      donations,
      requirements: reqs,
      inventories: invList.items,
      centres,
      volunteers: volList.items,
      weights,
    });

    return { weights, recommendations };
  }

  async confirmAllocations(
    actor: AuthenticatedUser,
    input: {
      allocations: Array<{
        sourceType: 'DONOR' | 'COLLECTION_CENTRE';
        donationId?: string;
        centreId?: string;
        destinationType: 'SHELTER' | 'COLLECTION_CENTRE';
        destinationId?: string;
        requirementId?: string;
        quantity: number;
      }>;
      overrideReason?: string;
      idempotencyKey?: string;
    },
    requestId: string,
  ): Promise<{ allocations: AllocationEntity[]; tasks: DeliveryTaskEntity[]; idempotentReplay: boolean }> {
    if (actor.role !== 'ADMIN' && actor.role !== 'COLLECTION_MANAGER' && actor.role !== 'DONOR') {
      throw new AppError(403, 'FORBIDDEN', 'Not authorized to confirm allocations');
    }

    const idempKey = input.idempotencyKey ?? `alloc-${randomUUID()}`;
    const existingIdemp = await this.repo.getIdempotencyRecord('ALLOCATE_CONFIRM', idempKey);
    if (existingIdemp) {
      const metadata = existingIdemp.metadata as { allocationIds?: string[]; taskIds?: string[] } | undefined;
      const allocations: AllocationEntity[] = [];
      const tasks: DeliveryTaskEntity[] = [];
      for (const aid of metadata?.allocationIds ?? []) {
        const a = await this.repo.getAllocation(aid);
        if (a) allocations.push(a);
      }
      for (const tid of metadata?.taskIds ?? []) {
        const t = await this.repo.getDeliveryTask(tid);
        if (t) tasks.push(t);
      }
      return { allocations, tasks, idempotentReplay: true };
    }

    const cfg = getConfig();
    const weights = await this.repo.getAllocationWeights();
    const createdAllocations: AllocationEntity[] = [];
    const createdTasks: DeliveryTaskEntity[] = [];

    for (let idx = 0; idx < input.allocations.length; idx++) {
      const item = input.allocations[idx]!;
      const now = new Date().toISOString();
      const reservationExpiresAt = new Date(Date.now() + cfg.RESERVATION_EXPIRY_HOURS * 3600_000).toISOString();
      const allocationId = `alc_${randomUUID().slice(0, 12)}`;
      const taskId = `tsk_${randomUUID().slice(0, 12)}`;
      const txItems: TransactItem[] = [];

      if (item.sourceType === 'DONOR') {
        if (!item.donationId) throw new AppError(400, 'DONATION_ID_REQUIRED', 'donationId is required for donor source');
        const donation = await this.repo.getDonation(item.donationId);
        if (!donation) throw new AppError(404, 'DONATION_NOT_FOUND', 'Donation not found');
        if (actor.role === 'DONOR' && donation.donorId !== actor.userId) {
          throw new AppError(403, 'FORBIDDEN', 'You can only match your own donations');
        }
        const remainingPledged = donation.quantity - donation.reservedPledgedQty;
        if (item.quantity > remainingPledged) {
          throw new AppError(409, 'EXCEEDS_PLEDGED_STOCK', `Requested (${item.quantity}) exceeds pledged balance (${remainingPledged})`);
        }

        const pLat = donation.pickupDetails?.lat;
        const pLng = donation.pickupDetails?.lng;
        const pickupArea = {
          area: donation.pickupDetails?.area ?? 'Donor Area',
          city: donation.pickupDetails?.city ?? 'City',
          pinCode: donation.pickupDetails?.pinCode ?? '000000',
        };
        const pickupLoc = {
          lat: pLat,
          lng: pLng,
          address: donation.pickupDetails?.completeAddress ?? 'Doorstep Address',
          area: pickupArea.area,
          city: pickupArea.city,
          pinCode: pickupArea.pinCode,
        };

        txItems.push({
          kind: 'Update',
          params: {
            table: TABLE_NAMES.DONATIONS,
            key: { donationId: donation.donationId },
            updateExpression:
              'SET reservedPledgedQty = reservedPledgedQty + :qty, #status = :allocated, statusCreatedAt = :sc, updatedAt = :now, version = version + :one',
            condition: {
              expression: 'version = :donVer',
              values: { ':donVer': donation.version },
            },
            names: { '#status': 'status' },
            values: {
              ':qty': item.quantity,
              ':allocated': 'ALLOCATED',
              ':sc': `ALLOCATED#${donation.createdAt}#${donation.donationId}`,
              ':now': now,
              ':one': 1,
            },
          },
        });

        let destLoc: { lat?: number; lng?: number; address: string };
        let shelterId = '';
        let shelterName = '';
        let destManagerId: string | undefined;
        let centreId = 'DIRECT_PICKUP';
        let priorityScore = 45;
        let breakdown = {
          urgencyScore: 45,
          unmetDemandScore: 45,
          proximityScore: 50,
          waitingTimeScore: 10,
          weights,
          estimatedStraightLineKm: 0,
        };
        let explanation = '';

        if (item.destinationType === 'SHELTER') {
          if (!item.requirementId) throw new AppError(400, 'REQUIREMENT_ID_REQUIRED', 'requirementId required');
          const req = await this.repo.getRequirement(item.requirementId);
          if (!req) throw new AppError(404, 'REQUIREMENT_NOT_FOUND', 'Requirement not found');
          const shelter = await this.repo.getShelter(req.shelterId);
          if (!shelter) throw new AppError(404, 'SHELTER_NOT_FOUND', 'Shelter not found');
          if (item.quantity > req.outstandingQty) {
            throw new AppError(409, 'EXCEEDS_OUTSTANDING_DEMAND', 'Allocation exceeds outstanding demand');
          }

          const distKm =
            pLat !== undefined && pLng !== undefined && shelter.location.lat !== undefined && shelter.location.lng !== undefined
              ? haversineKm(pLat, pLng, shelter.location.lat, shelter.location.lng)
              : null;
          const scored = computePriorityScore({ requirement: req, distanceKm: distKm, weights });
          priorityScore = scored.priorityScore;
          breakdown = scored.breakdown;

          const newReserved = req.reservedQty + item.quantity;
          const newOutstanding = Math.max(0, req.requestedQty - req.deliveredQty - newReserved);
          const nextReqStatus = computeRequirementStatus(req.requestedQty, newReserved, req.deliveredQty, req.status);

          txItems.push({
            kind: 'Update',
            params: {
              table: TABLE_NAMES.REQUIREMENTS,
              key: { requirementId: req.requirementId },
              updateExpression:
                'SET reservedQty = :resQty, outstandingQty = :outQty, #status = :status, activeKey = :ak, urgencyRequiredBy = :urb, updatedAt = :now, version = version + :one',
              condition: {
                expression: 'outstandingQty >= :qty AND version = :reqVer',
                values: { ':qty': item.quantity, ':reqVer': req.version },
              },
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

          destLoc = shelter.location;
          shelterId = shelter.shelterId;
          shelterName = shelter.name;
          destManagerId = shelter.managerId;
          explanation =
            `Direct Donor-to-Shelter: ${item.quantity} ${donation.category} → ${shelter.name} (Priority ${priorityScore.toFixed(1)}/100)` +
            (input.overrideReason ? ` Override: ${input.overrideReason}` : '');
        } else {
          const destCentreId = item.destinationId ?? item.centreId ?? donation.centreId;
          if (!destCentreId) throw new AppError(400, 'CENTRE_REQUIRED', 'Destination collection centre required');
          const centre = await this.repo.getCollectionCentre(destCentreId);
          if (!centre || centre.verificationStatus !== 'VERIFIED') {
            throw new AppError(400, 'CENTRE_NOT_VERIFIED', 'Verified collection centre required');
          }
          const distKm =
            pLat !== undefined && pLng !== undefined && centre.location.lat !== undefined && centre.location.lng !== undefined
              ? haversineKm(pLat, pLng, centre.location.lat, centre.location.lng)
              : 0;
          breakdown.estimatedStraightLineKm = distKm;
          destLoc = centre.location;
          shelterId = centre.centreId;
          shelterName = centre.name;
          destManagerId = centre.managerId;
          centreId = centre.centreId;
          explanation = `Doorstep-to-Centre: ${item.quantity} ${donation.category} → ${centre.name} (Est. straight-line ${distKm} km)`;
        }

        const allocation: AllocationEntity = {
          allocationId,
          donationId: donation.donationId,
          requirementId: item.requirementId,
          sourceType: 'DONOR',
          destinationType: item.destinationType,
          destinationId: shelterId,
          shelterId,
          centreId,
          taskId,
          category: donation.category,
          allocatedQty: item.quantity,
          deliveredQty: 0,
          status: 'RESERVED',
          priorityScore,
          scoreBreakdown: breakdown,
          explanation,
          reservationExpiresAt,
          ...(input.overrideReason ? { overriddenBy: actor.userId, overrideReason: input.overrideReason } : {}),
          createdBy: actor.userId,
          createdAt: now,
          updatedAt: now,
          version: 1,
        };

        const task: DeliveryTaskEntity = {
          taskId,
          donationId: donation.donationId,
          allocationId,
          requirementId: item.requirementId,
          sourceType: 'DONOR',
          destinationType: item.destinationType,
          pickupAddressRef: donation.pickupDetails?.addressId ?? donation.donationId,
          pickupAreaSummary: pickupArea,
          pickupContactName: donation.pickupDetails?.contactName ?? donation.donorName,
          pickupContactPhone: donation.pickupDetails?.mobileNumber,
          pickupLandmark: donation.pickupDetails?.landmark,
          pickupLocation: pickupLoc,
          deliveryAddressRef: shelterId,
          deliveryLocation: destLoc,
          centreId,
          centreName: `Doorstep (${pickupArea.area})`,
          shelterId,
          shelterName,
          category: donation.category,
          allocatedQty: item.quantity,
          verifiedPickupQty: 0,
          deliveredQty: 0,
          priorityScore,
          estimatedDistanceKm: breakdown.estimatedStraightLineKm,
          pickupSchedule: donation.pickupDetails
            ? `${donation.pickupDetails.preferredPickupDate} ${donation.pickupDetails.preferredPickupTimeSlot}`
            : undefined,
          status: 'AVAILABLE',
          version: 1,
          createdAt: now,
          updatedAt: now,
        };

        txItems.push(
          { kind: 'Put', table: TABLE_NAMES.ALLOCATIONS, item: this.repo.buildAllocationItem(allocation) },
          { kind: 'Put', table: TABLE_NAMES.DELIVERIES, item: this.repo.buildDeliveryTaskItem(task) },
          this.repo.buildAuditLogPut({
            logPartition: 'AUDIT#ALL',
            createdAtAuditId: `${now}#aud_${randomUUID().slice(0, 8)}`,
            auditId: `aud_${randomUUID().slice(0, 12)}`,
            actorId: actor.userId,
            actorRole: actor.role,
            action: input.overrideReason ? 'ALLOCATION_OVERRIDDEN' : 'ALLOCATION_CONFIRMED',
            entityType: 'ALLOCATION',
            entityId: allocationId,
            after: { allocationId, taskId, quantity: item.quantity, sourceType: 'DONOR' },
            reason: input.overrideReason,
            requestId,
            createdAt: now,
          }),
        );
        if (input.allocations.length === 1) {
          txItems.push(
            this.repo.buildIdempotencyPut('ALLOCATE_CONFIRM', idempKey, actor.userId, {
              allocationIds: [allocationId],
              taskIds: [taskId],
            }),
          );
        }

        try {
          await this.repo.store.transactWrite(txItems);
        } catch (err) {
          if (err instanceof TransactionCanceledError || (err instanceof Error && err.name === 'TransactionCanceledException')) {
            throw new AppError(409, 'ALLOCATION_CONFLICT', 'Donation pledge or shelter demand changed concurrently');
          }
          throw err;
        }
        createdAllocations.push(allocation);
        createdTasks.push(task);

        await this.notifications.notifyUser({
          userId: donation.donorId,
          eventId: `alloc_donor_${allocationId}`,
          type: 'ALLOCATION_CONFIRMED',
          title: 'Your donation has been matched!',
          message: `${item.quantity} ${donation.category} matched for pickup toward ${shelterName}.`,
        });
        if (destManagerId && destManagerId !== donation.donorId) {
          await this.notifications.notifyUser({
            userId: destManagerId,
            eventId: `alloc_dest_${allocationId}`,
            type: 'ALLOCATION_CONFIRMED',
            title:
              item.destinationType === 'SHELTER'
                ? 'Donation matched to your shelter'
                : 'Incoming doorstep donation routed to your centre',
            message: `${item.quantity} ${donation.category} allocated from donor pickup. Task ${taskId} is open for volunteers.`,
          });
        }
      } else {
        // Collection Centre -> Shelter allocation
        if (!item.centreId || !item.requirementId) {
          throw new AppError(400, 'CENTRE_AND_REQ_REQUIRED', 'centreId and requirementId are required');
        }
        if (actor.role === 'DONOR') {
          throw new AppError(403, 'FORBIDDEN', 'Donors cannot allocate collection centre stock');
        }

        const [req, centre] = await Promise.all([
          this.repo.getRequirement(item.requirementId),
          this.repo.getCollectionCentre(item.centreId),
        ]);
        if (!req) throw new AppError(404, 'REQUIREMENT_NOT_FOUND', 'Requirement not found');
        if (!centre || centre.verificationStatus !== 'VERIFIED') {
          throw new AppError(400, 'CENTRE_NOT_VERIFIED', 'Verified collection centre required');
        }
        if (actor.role === 'COLLECTION_MANAGER' && centre.managerId !== actor.userId) {
          throw new AppError(403, 'FORBIDDEN', 'You do not manage this collection centre');
        }
        if (['CANCELLED', 'FULFILLED', 'EXPIRED'].includes(req.status)) {
          throw new AppError(409, 'REQUIREMENT_CLOSED', `Requirement is ${req.status}`);
        }
        if (item.quantity > req.outstandingQty) {
          throw new AppError(409, 'EXCEEDS_OUTSTANDING_DEMAND', 'Allocation exceeds outstanding demand');
        }

        const inv = await this.repo.getInventory(centre.centreId, req.category);
        if (!inv || inv.availableQty < item.quantity) {
          throw new AppError(409, 'INSUFFICIENT_INVENTORY', 'Available centre inventory is insufficient');
        }

        const shelter = await this.repo.getShelter(req.shelterId);
        if (!shelter) throw new AppError(404, 'SHELTER_NOT_FOUND', 'Shelter not found');

        const distKm =
          centre.location.lat !== undefined && centre.location.lng !== undefined
            ? haversineKm(centre.location.lat, centre.location.lng, req.lat, req.lng)
            : null;
        const { priorityScore, breakdown } = computePriorityScore({ requirement: req, distanceKm: distKm, weights });

        const newReserved = req.reservedQty + item.quantity;
        const newOutstanding = Math.max(0, req.requestedQty - req.deliveredQty - newReserved);
        const nextReqStatus = computeRequirementStatus(req.requestedQty, newReserved, req.deliveredQty, req.status);

        const allocation: AllocationEntity = {
          allocationId,
          requirementId: req.requirementId,
          sourceType: 'COLLECTION_CENTRE',
          destinationType: 'SHELTER',
          destinationId: shelter.shelterId,
          shelterId: shelter.shelterId,
          centreId: centre.centreId,
          taskId,
          category: req.category,
          allocatedQty: item.quantity,
          deliveredQty: 0,
          status: 'RESERVED',
          priorityScore,
          scoreBreakdown: breakdown,
          explanation:
            `Centre-to-Shelter: ${item.quantity} ${req.category} from ${centre.name} → ${shelter.name} (Priority ${priorityScore.toFixed(1)}/100; Est. straight-line ${breakdown.estimatedStraightLineKm} km)` +
            (input.overrideReason ? ` Override: ${input.overrideReason}` : ''),
          reservationExpiresAt,
          ...(input.overrideReason ? { overriddenBy: actor.userId, overrideReason: input.overrideReason } : {}),
          createdBy: actor.userId,
          createdAt: now,
          updatedAt: now,
          version: 1,
        };

        const task: DeliveryTaskEntity = {
          taskId,
          allocationId,
          requirementId: req.requirementId,
          sourceType: 'COLLECTION_CENTRE',
          destinationType: 'SHELTER',
          pickupAddressRef: centre.centreId,
          pickupAreaSummary: {
            area: centre.location.area ?? centre.name,
            city: centre.location.city ?? '',
            pinCode: centre.location.pinCode ?? '',
          },
          pickupLocation: centre.location,
          deliveryAddressRef: shelter.shelterId,
          deliveryLocation: shelter.location,
          centreId: centre.centreId,
          centreName: centre.name,
          shelterId: shelter.shelterId,
          shelterName: shelter.name,
          category: req.category,
          allocatedQty: item.quantity,
          verifiedPickupQty: 0,
          deliveredQty: 0,
          priorityScore,
          estimatedDistanceKm: breakdown.estimatedStraightLineKm,
          status: 'AVAILABLE',
          version: 1,
          createdAt: now,
          updatedAt: now,
        };

        const txId = `tx_${randomUUID().slice(0, 12)}`;
        const invTx: InventoryTransactionEntity = {
          ledgerKey: `CENTRE#${centre.centreId}`,
          createdAtTxId: `${now}#${txId}`,
          txId,
          centreId: centre.centreId,
          category: req.category,
          txType: 'ALLOCATE_RESERVE',
          deltaPledged: 0,
          deltaAvailable: -item.quantity,
          deltaReserved: item.quantity,
          deltaInTransit: 0,
          deltaDelivered: 0,
          deltaDamaged: 0,
          deltaLost: 0,
          deltaVerified: 0,
          referenceType: 'ALLOCATION',
          referenceId: allocationId,
          actorId: actor.userId,
          idempotencyKey: `${idempKey}-${allocationId}`,
          reason: input.overrideReason,
          createdAt: now,
        };

        const centreTxItems: TransactItem[] = [
          {
            kind: 'Update',
            params: {
              table: TABLE_NAMES.INVENTORY,
              key: { centreId: centre.centreId, category: req.category },
              updateExpression:
                'SET availableQty = availableQty - :qty, reservedQty = reservedQty + :qty, lastUpdatedAt = :now, version = version + :one',
              condition: {
                expression: 'availableQty >= :qty AND version = :invVer',
                values: { ':qty': item.quantity, ':invVer': inv.version },
              },
              values: { ':qty': item.quantity, ':now': now, ':one': 1 },
            },
          },
          {
            kind: 'Update',
            params: {
              table: TABLE_NAMES.REQUIREMENTS,
              key: { requirementId: req.requirementId },
              updateExpression:
                'SET reservedQty = :resQty, outstandingQty = :outQty, #status = :status, activeKey = :ak, urgencyRequiredBy = :urb, updatedAt = :now, version = version + :one',
              condition: {
                expression: 'outstandingQty >= :qty AND #status IN (:s1, :s2, :s3) AND version = :reqVer',
                names: { '#status': 'status' },
                values: {
                  ':qty': item.quantity,
                  ':s1': 'OPEN',
                  ':s2': 'PARTIALLY_ALLOCATED',
                  ':s3': 'PARTIALLY_FULFILLED',
                  ':reqVer': req.version,
                },
              },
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
          },
          { kind: 'Put', table: TABLE_NAMES.ALLOCATIONS, item: this.repo.buildAllocationItem(allocation) },
          { kind: 'Put', table: TABLE_NAMES.DELIVERIES, item: this.repo.buildDeliveryTaskItem(task) },
          this.repo.buildInventoryTxPut(invTx),
          this.repo.buildAuditLogPut({
            logPartition: 'AUDIT#ALL',
            createdAtAuditId: `${now}#aud_${randomUUID().slice(0, 8)}`,
            auditId: `aud_${randomUUID().slice(0, 12)}`,
            actorId: actor.userId,
            actorRole: actor.role,
            action: input.overrideReason ? 'ALLOCATION_OVERRIDDEN' : 'ALLOCATION_CONFIRMED',
            entityType: 'ALLOCATION',
            entityId: allocationId,
            after: { requirementId: req.requirementId, centreId: centre.centreId, quantity: item.quantity, taskId },
            reason: input.overrideReason,
            requestId,
            createdAt: now,
          }),
        ];

        if (input.allocations.length === 1) {
          centreTxItems.push(
            this.repo.buildIdempotencyPut('ALLOCATE_CONFIRM', idempKey, actor.userId, {
              allocationIds: [allocationId],
              taskIds: [taskId],
            }),
          );
        }

        try {
          await this.repo.store.transactWrite(centreTxItems);
        } catch (err) {
          if (err instanceof TransactionCanceledError || (err instanceof Error && err.name === 'TransactionCanceledException')) {
            throw new AppError(409, 'ALLOCATION_CONFLICT', 'Available inventory or shelter demand changed concurrently');
          }
          throw err;
        }

        createdAllocations.push(allocation);
        createdTasks.push(task);

        await this.notifications.notifyUser({
          userId: shelter.managerId,
          eventId: `alloc_created_${allocationId}`,
          type: 'ALLOCATION_CONFIRMED',
          title: 'Stock allocated to your shelter',
          message: `${item.quantity} ${req.category} allocated from ${centre.name}. Task ${taskId} is open for volunteers.`,
        });
        if (centre.managerId && centre.managerId !== actor.userId && centre.managerId !== shelter.managerId) {
          await this.notifications.notifyUser({
            userId: centre.managerId,
            eventId: `alloc_centre_${allocationId}`,
            type: 'ALLOCATION_CONFIRMED',
            title: 'Centre stock reserved for shelter',
            message: `${item.quantity} ${req.category} reserved from ${centre.name} for ${shelter.name} (Task ${taskId}).`,
          });
        }
      }
    }

    if (input.allocations.length > 1) {
      const idempPut = this.repo.buildIdempotencyPut('ALLOCATE_CONFIRM', idempKey, actor.userId, {
        allocationIds: createdAllocations.map((a) => a.allocationId),
        taskIds: createdTasks.map((t) => t.taskId),
      });
      if (idempPut.kind === 'Put') {
        await this.repo.store.put(TABLE_NAMES.IDEMPOTENCY, idempPut.item);
      }
    }

    return { allocations: createdAllocations, tasks: createdTasks, idempotentReplay: false };
  }

  async listAllocations(
    actor: AuthenticatedUser,
    params: { requirementId?: string; donationId?: string; centreId?: string; limit: number; cursor?: string },
  ): Promise<PaginatedResult<AllocationEntity>> {
    if (actor.role === 'COLLECTION_MANAGER' && !params.centreId) {
      const centres = await this.repo.listCollectionCentres(20, undefined, undefined, actor.userId);
      const firstId = centres.items[0]?.centreId;
      if (!firstId) return { items: [], nextCursor: null };
      return this.repo.listAllocations({ ...params, centreId: firstId });
    }
    return this.repo.listAllocations(params);
  }

  async getWeights(): Promise<AllocationWeights> {
    return this.repo.getAllocationWeights();
  }

  async updateWeights(
    actor: AuthenticatedUser,
    weights: { urgency: number; unmetDemand: number; proximity: number; waitingTime: number },
    requestId: string,
  ): Promise<AllocationWeights> {
    if (actor.role !== 'ADMIN') {
      throw new AppError(403, 'FORBIDDEN', 'Only administrators can update allocation weights');
    }
    const existing = await this.repo.getAllocationWeights();
    const updated: AllocationWeights = {
      ...weights,
      updatedBy: actor.userId,
      updatedAt: new Date().toISOString(),
      version: (existing.version ?? 1) + 1,
    };
    await this.repo.putAllocationWeights(updated);
    await this.repo.putAuditLog({
      logPartition: 'AUDIT#ALL',
      createdAtAuditId: `${updated.updatedAt}#aud_${randomUUID().slice(0, 8)}`,
      auditId: `aud_${randomUUID().slice(0, 12)}`,
      actorId: actor.userId,
      actorRole: actor.role,
      action: 'ALLOCATION_WEIGHTS_UPDATED',
      entityType: 'SETTINGS',
      entityId: 'ALLOCATION_WEIGHTS',
      before: existing,
      after: updated,
      requestId,
      createdAt: updated.updatedAt!,
    });
    return updated;
  }
}
