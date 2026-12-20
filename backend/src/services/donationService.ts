import { randomUUID } from 'node:crypto';
import { BlanketRunRepository } from '../repositories/blanketRunRepository.js';
import { TransactionCanceledError } from '../repositories/dynamoAdapter.js';
import { TABLE_NAMES } from '../repositories/tableSchemas.js';
import {
  AppError,
  AuthenticatedUser,
  DeliveryMethod,
  DeliveryWorkflow,
  DonationEntity,
  InventoryTransactionEntity,
  ItemCategory,
  ItemCondition,
  PaginatedResult,
  PickupDetails,
} from '../types/domain.js';
import { decryptOtpHint } from '../utils/crypto.js';
import { NotificationService } from './notificationService.js';
import { RequirementService } from './requirementService.js';

export class DonationService {
  constructor(
    private readonly repo: BlanketRunRepository,
    private readonly notifications: NotificationService,
    private readonly requirements?: RequirementService,
  ) {}

  async createDonation(
    actor: AuthenticatedUser,
    input: {
      category: ItemCategory;
      quantity: number;
      condition: ItemCondition;
      description: string;
      centreId?: string;
      deliveryMethod: DeliveryMethod;
      deliveryWorkflow?: DeliveryWorkflow;
      addressId?: string;
      pickupDetails?: PickupDetails;
    },
    requestId: string,
  ): Promise<DonationEntity> {
    if (actor.role !== 'DONOR') {
      throw new AppError(403, 'FORBIDDEN', 'Only donors can submit donation requests');
    }

    const workflow: DeliveryWorkflow =
      input.deliveryWorkflow ??
      (input.deliveryMethod === 'DROP_OFF'
        ? 'COLLECTION_CENTRE_DROP_OFF'
        : input.centreId
          ? 'DOORSTEP_COLLECTION_TO_CENTRE'
          : 'DIRECT_SHELTER_DELIVERY');

    let centreName: string | undefined;
    let centreManagerId: string | undefined;
    if (input.centreId) {
      const centre = await this.repo.getCollectionCentre(input.centreId);
      if (!centre) throw new AppError(404, 'CENTRE_NOT_FOUND', 'Selected collection centre does not exist');
      if (centre.verificationStatus !== 'VERIFIED') {
        throw new AppError(400, 'CENTRE_NOT_VERIFIED', 'Selected collection centre is not verified');
      }
      centreName = centre.name;
      centreManagerId = centre.managerId;
    } else if (workflow === 'COLLECTION_CENTRE_DROP_OFF') {
      throw new AppError(400, 'CENTRE_REQUIRED', 'Collection centre is required for drop-off donations');
    }

    let resolvedPickupDetails = input.pickupDetails;
    if (!resolvedPickupDetails && input.addressId) {
      const saved = await this.repo.getAddressById(input.addressId);
      if (!saved || saved.userId !== actor.userId) {
        throw new AppError(403, 'FORBIDDEN', 'Selected address not found or not owned by you');
      }
      resolvedPickupDetails = {
        contactName: saved.contactName,
        mobileNumber: saved.mobileNumber,
        addressId: saved.addressId,
        houseNumber: saved.houseNumber,
        street: saved.street,
        area: saved.area,
        city: saved.city,
        district: saved.district,
        state: saved.state,
        pinCode: saved.pinCode,
        landmark: saved.landmark,
        completeAddress: saved.fullAddress,
        lat: saved.lat,
        lng: saved.lng,
        preferredPickupDate: new Date(Date.now() + 86400_000).toISOString().slice(0, 10),
        preferredPickupTimeSlot: '10:00 - 13:00',
      };
    }

    if (input.deliveryMethod === 'PICKUP' && !resolvedPickupDetails) {
      throw new AppError(400, 'PICKUP_DETAILS_REQUIRED', 'Complete pickup address details are required for doorstep pickup');
    }

    const now = new Date().toISOString();
    const donation: DonationEntity = {
      donationId: `don_${randomUUID().slice(0, 12)}`,
      donorId: actor.userId,
      donorName: actor.name,
      category: input.category,
      quantity: input.quantity,
      reservedPledgedQty: 0,
      collectedQty: 0,
      verifiedQuantity: 0,
      condition: input.condition,
      description: input.description,
      centreId: input.centreId,
      deliveryMethod: input.deliveryMethod,
      deliveryWorkflow: workflow,
      pickupDetails: resolvedPickupDetails,
      status: 'SUBMITTED',
      acknowledgementCode: `ACK-${randomUUID().slice(0, 8).toUpperCase()}`,
      createdAt: now,
      updatedAt: now,
      version: 1,
    };

    await this.repo.putDonation(donation);
    await this.repo.putAuditLog({
      logPartition: 'AUDIT#ALL',
      createdAtAuditId: `${now}#aud_${randomUUID().slice(0, 8)}`,
      auditId: `aud_${randomUUID().slice(0, 12)}`,
      actorId: actor.userId,
      actorRole: actor.role,
      action: 'DONATION_SUBMITTED',
      entityType: 'DONATION',
      entityId: donation.donationId,
      after: { donationId: donation.donationId, category: donation.category, quantity: donation.quantity, workflow },
      requestId,
      createdAt: now,
    });

    if (centreManagerId && centreName && input.centreId) {
      await this.notifications.notifyUser({
        userId: centreManagerId,
        eventId: `don_submitted_${donation.donationId}`,
        type: 'DONATION_SUBMITTED',
        title: 'New incoming donation',
        message: `${actor.name} pledged ${donation.quantity} ${donation.category} to ${centreName}.`,
        metadata: { donationId: donation.donationId, centreId: input.centreId },
      });
    } else {
      await this.notifications.notifyAdmins({
        eventId: `don_doorstep_${donation.donationId}`,
        type: 'DONATION_SUBMITTED',
        title: 'New doorstep donation ready for matching',
        message: `${actor.name} pledged ${donation.quantity} ${donation.category} for doorstep pickup (${resolvedPickupDetails?.area ?? 'local area'}).`,
        metadata: { donationId: donation.donationId },
      });
    }

    return donation;
  }

  async getDonationById(
    actor: AuthenticatedUser,
    donationId: string,
  ): Promise<DonationEntity & { activePickupOtps?: Array<{ taskId: string; otp: string; expiresAt: string }> }> {
    const donation = await this.repo.getDonation(donationId);
    if (!donation) throw new AppError(404, 'DONATION_NOT_FOUND', 'Donation not found');

    let authorized = false;
    if (actor.role === 'ADMIN') authorized = true;
    else if (actor.role === 'DONOR' && donation.donorId === actor.userId) authorized = true;
    else if (actor.role === 'COLLECTION_MANAGER' && donation.centreId) {
      const centre = await this.repo.getCollectionCentre(donation.centreId);
      if (centre && centre.managerId === actor.userId) authorized = true;
    }

    if (!authorized) {
      throw new AppError(403, 'FORBIDDEN', 'Not authorized to view this donation');
    }

    if (actor.role === 'DONOR' || actor.role === 'ADMIN') {
      const linked = await this.repo.listDeliveryTasks({ donationId, limit: 50 });
      const activePickupOtps: Array<{ taskId: string; otp: string; expiresAt: string }> = [];
      for (const t of linked.items) {
        if (
          (t.status === 'CLAIMED' || t.status === 'PICKUP_SCHEDULED') &&
          !t.pickupOtpUsed &&
          t.pickupOtpCiphertext &&
          t.pickupOtpExpiresAt &&
          t.pickupOtpExpiresAt > new Date().toISOString()
        ) {
          const otp = decryptOtpHint(t.pickupOtpCiphertext);
          if (otp) {
            activePickupOtps.push({ taskId: t.taskId, otp, expiresAt: t.pickupOtpExpiresAt });
          }
        }
      }
      return { ...donation, activePickupOtps };
    }

    return donation;
  }

  async listDonations(
    actor: AuthenticatedUser,
    params: { centreId?: string; status?: string; limit: number; cursor?: string },
  ): Promise<PaginatedResult<DonationEntity>> {
    if (actor.role === 'DONOR') {
      return this.repo.listDonations({
        donorId: actor.userId,
        limit: params.limit,
        cursor: params.cursor,
      });
    }
    if (actor.role === 'COLLECTION_MANAGER') {
      const centres = await this.repo.listCollectionCentres(20, undefined, undefined, actor.userId);
      if (centres.items.length === 0) return { items: [], nextCursor: null };
      if (params.centreId) {
        if (!centres.items.some((c) => c.centreId === params.centreId)) {
          throw new AppError(403, 'FORBIDDEN', 'You do not manage the requested collection centre');
        }
        return this.repo.listDonations({
          centreId: params.centreId,
          status: params.status,
          limit: params.limit,
          cursor: params.cursor,
        });
      }
      const pages = await Promise.all(
        centres.items.map((c) =>
          this.repo.listDonations({ centreId: c.centreId, status: params.status, limit: params.limit }),
        ),
      );
      const merged = pages
        .flatMap((p) => p.items)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, params.limit);
      return { items: merged, nextCursor: null };
    }
    if (actor.role === 'ADMIN') {
      return this.repo.listDonations({
        centreId: params.centreId,
        status: params.status,
        limit: params.limit,
        cursor: params.cursor,
      });
    }

    throw new AppError(403, 'FORBIDDEN', 'Role cannot list donations');
  }

  async updateDonation(
    actor: AuthenticatedUser,
    donationId: string,
    patch: {
      quantity?: number;
      condition?: ItemCondition;
      description?: string;
      pickupDetails?: PickupDetails;
    },
    requestId: string,
  ): Promise<DonationEntity> {
    const donation = await this.repo.getDonation(donationId);
    if (!donation) throw new AppError(404, 'DONATION_NOT_FOUND', 'Donation not found');
    if (actor.role !== 'ADMIN' && donation.donorId !== actor.userId) {
      throw new AppError(403, 'FORBIDDEN', 'You can only update your own donations');
    }
    if (donation.status !== 'SUBMITTED' || donation.reservedPledgedQty > 0) {
      throw new AppError(409, 'CANNOT_MODIFY_DONATION', 'Donation can only be edited before allocation or pickup');
    }

    const now = new Date().toISOString();
    if (patch.quantity !== undefined) donation.quantity = patch.quantity;
    if (patch.condition !== undefined) donation.condition = patch.condition;
    if (patch.description !== undefined) donation.description = patch.description;
    if (patch.pickupDetails !== undefined) donation.pickupDetails = patch.pickupDetails;
    donation.updatedAt = now;
    donation.version += 1;

    await this.repo.putDonation(donation);
    await this.repo.putAuditLog({
      logPartition: 'AUDIT#ALL',
      createdAtAuditId: `${now}#aud_${randomUUID().slice(0, 8)}`,
      auditId: `aud_${randomUUID().slice(0, 12)}`,
      actorId: actor.userId,
      actorRole: actor.role,
      action: 'DONATION_UPDATED',
      entityType: 'DONATION',
      entityId: donationId,
      after: { quantity: donation.quantity, condition: donation.condition },
      requestId,
      createdAt: now,
    });
    return donation;
  }

  async cancelDonation(
    actor: AuthenticatedUser,
    donationId: string,
    reason: string | undefined,
    requestId: string,
  ): Promise<DonationEntity> {
    const donation = await this.repo.getDonation(donationId);
    if (!donation) throw new AppError(404, 'DONATION_NOT_FOUND', 'Donation not found');
    if (actor.role !== 'ADMIN' && donation.donorId !== actor.userId) {
      throw new AppError(403, 'FORBIDDEN', 'You can only cancel your own donations');
    }
    if (!['SUBMITTED', 'ACCEPTED', 'ALLOCATED'].includes(donation.status)) {
      throw new AppError(409, 'CANNOT_CANCEL_DONATION', `Cannot cancel donation in status ${donation.status}`);
    }
    if (donation.collectedQty > 0) {
      throw new AppError(409, 'ALREADY_COLLECTED', 'Cannot cancel donation after items have been collected');
    }

    // Check if any linked task is already picked up / in transit
    const linkedTasks = await this.repo.listDeliveryTasks({ donationId, limit: 50 });
    if (linkedTasks.items.some((t) => ['PICKUP_VERIFIED', 'IN_TRANSIT', 'DELIVERED', 'COMPLETED'].includes(t.status))) {
      throw new AppError(409, 'ACTIVE_DELIVERY_EXISTS', 'Cannot cancel donation once pickup has started');
    }

    // Release any reserved allocations & pending tasks atomically so shelter requirements & volunteers stay synchronized
    const linkedAllocs = await this.repo.listAllocations({ donationId, limit: 50 });
    for (const alloc of linkedAllocs.items) {
      if (alloc.status === 'RESERVED' && this.requirements) {
        await this.requirements.releaseAllocationReservation(
          alloc.allocationId,
          actor,
          reason ?? 'Donation cancelled before pickup',
          requestId,
          'CANCELLED',
        );
      }
    }

    const latestDonation = (await this.repo.getDonation(donationId)) ?? donation;
    const now = new Date().toISOString();
    latestDonation.status = 'CANCELLED';
    latestDonation.reservedPledgedQty = 0;
    latestDonation.rejectionReason = reason ?? 'Cancelled by donor';
    latestDonation.updatedAt = now;
    latestDonation.version += 1;
    await this.repo.putDonation(latestDonation);

    await this.repo.putAuditLog({
      logPartition: 'AUDIT#ALL',
      createdAtAuditId: `${now}#aud_${randomUUID().slice(0, 8)}`,
      auditId: `aud_${randomUUID().slice(0, 12)}`,
      actorId: actor.userId,
      actorRole: actor.role,
      action: 'DONATION_CANCELLED',
      entityType: 'DONATION',
      entityId: donationId,
      reason,
      requestId,
      createdAt: now,
    });

    return latestDonation;
  }

  async handleVerificationAction(
    actor: AuthenticatedUser,
    donationId: string,
    input: {
      action: 'ACCEPT' | 'RECEIVE' | 'VERIFY' | 'REJECT';
      verifiedQuantity?: number;
      condition?: ItemCondition;
      batchId?: string;
      verificationNotes?: string;
      reason?: string;
      idempotencyKey?: string;
    },
    requestId: string,
  ): Promise<{ donation: DonationEntity; idempotentReplay?: boolean }> {
    if (actor.role !== 'COLLECTION_MANAGER' && actor.role !== 'ADMIN') {
      throw new AppError(403, 'FORBIDDEN', 'Only collection centre managers or admins can process intake');
    }

    const donation = await this.repo.getDonation(donationId);
    if (!donation) throw new AppError(404, 'DONATION_NOT_FOUND', 'Donation not found');
    if (!donation.centreId) {
      throw new AppError(400, 'NO_CENTRE_ASSIGNED', 'Direct doorstep donations are verified via volunteer pickup OTP');
    }

    const centre = await this.repo.getCollectionCentre(donation.centreId);
    if (!centre) throw new AppError(404, 'CENTRE_NOT_FOUND', 'Collection centre not found');
    if (actor.role !== 'ADMIN' && centre.managerId !== actor.userId) {
      throw new AppError(403, 'FORBIDDEN', 'You do not manage this collection centre');
    }

    const now = new Date().toISOString();

    if (input.action === 'ACCEPT' || input.action === 'RECEIVE') {
      const validPrev = input.action === 'ACCEPT' ? ['SUBMITTED'] : ['SUBMITTED', 'ACCEPTED'];
      if (!validPrev.includes(donation.status)) {
        throw new AppError(409, 'INVALID_STATE_TRANSITION', `Cannot transition from ${donation.status}`);
      }
      const nextStatus = input.action === 'ACCEPT' ? 'ACCEPTED' : 'RECEIVED';
      donation.status = nextStatus;
      donation.updatedAt = now;
      donation.version += 1;
      await this.repo.putDonation(donation);
      await this.notifications.notifyUser({
        userId: donation.donorId,
        eventId: `don_${nextStatus}_${donationId}`,
        type: `DONATION_${nextStatus}`,
        title: `Donation ${nextStatus.toLowerCase()}`,
        message: `Your donation of ${donation.quantity} ${donation.category} is now ${nextStatus}.`,
      });
      return { donation };
    }

    if (input.action === 'REJECT') {
      if (['VERIFIED', 'ALLOCATED', 'DELIVERED'].includes(donation.status)) {
        throw new AppError(409, 'CANNOT_REJECT_VERIFIED', 'Cannot reject a verified donation');
      }
      const reason = input.reason || 'Rejected by collection centre';
      donation.status = 'REJECTED';
      donation.rejectionReason = reason;
      donation.updatedAt = now;
      donation.version += 1;
      await this.repo.putDonation(donation);
      await this.repo.putAuditLog({
        logPartition: 'AUDIT#ALL',
        createdAtAuditId: `${now}#aud_${randomUUID().slice(0, 8)}`,
        auditId: `aud_${randomUUID().slice(0, 12)}`,
        actorId: actor.userId,
        actorRole: actor.role,
        action: 'DONATION_REJECTED',
        entityType: 'DONATION',
        entityId: donationId,
        reason,
        requestId,
        createdAt: now,
      });
      await this.notifications.notifyUser({
        userId: donation.donorId,
        eventId: `don_rejected_${donationId}`,
        type: 'DONATION_REJECTED',
        title: 'Donation rejected',
        message: `Your donation (${donation.quantity} ${donation.category}) was rejected: ${reason}`,
      });
      return { donation };
    }

    // VERIFY into physical collection centre inventory
    const idempKey = input.idempotencyKey ?? `verify-${donationId}`;
    const existingIdemp = await this.repo.getIdempotencyRecord('VERIFY_DONATION', idempKey);
    if (existingIdemp) {
      const latest = await this.repo.getDonation(donationId);
      if (latest) return { donation: latest, idempotentReplay: true };
    }

    if (centre.verificationStatus !== 'VERIFIED') {
      throw new AppError(400, 'CENTRE_NOT_VERIFIED', 'Collection centre must be verified first');
    }
    if (['VERIFIED', 'ALLOCATED', 'DELIVERED'].includes(donation.status)) {
      throw new AppError(409, 'ALREADY_VERIFIED', 'Donation has already been verified');
    }
    if (['REJECTED', 'CANCELLED'].includes(donation.status)) {
      throw new AppError(409, 'INVALID_STATE_TRANSITION', `Cannot verify a ${donation.status} donation`);
    }

    const verifiedQty = input.verifiedQuantity ?? donation.quantity;
    const inv = await this.repo.ensureInventoryRecord(donation.centreId, donation.category);
    const txId = `tx_${randomUUID().slice(0, 12)}`;

    const invTx: InventoryTransactionEntity = {
      ledgerKey: `CENTRE#${donation.centreId}`,
      createdAtTxId: `${now}#${txId}`,
      txId,
      centreId: donation.centreId,
      category: donation.category,
      txType: 'VERIFY_DONATION',
      deltaPledged: 0,
      deltaAvailable: verifiedQty,
      deltaReserved: 0,
      deltaInTransit: 0,
      deltaDelivered: 0,
      deltaDamaged: 0,
      deltaLost: 0,
      deltaVerified: verifiedQty,
      referenceType: 'DONATION',
      referenceId: donationId,
      actorId: actor.userId,
      idempotencyKey: idempKey,
      reason: input.verificationNotes,
      createdAt: now,
    };

    try {
      await this.repo.store.transactWrite([
        this.repo.buildIdempotencyPut('VERIFY_DONATION', idempKey, actor.userId, { donationId, verifiedQty }),
        {
          kind: 'Update',
          params: {
            table: TABLE_NAMES.DONATIONS,
            key: { donationId },
            updateExpression:
              'SET #status = :verified, verifiedQuantity = :vqty, #cond = :cond, batchId = :batchId, verificationNotes = :vnotes, statusCreatedAt = :sc, updatedAt = :now, version = version + :one',
            condition: {
              expression: '#status IN (:s1, :s2, :s3) AND version = :expectedVer',
              names: { '#status': 'status' },
              values: {
                ':s1': 'SUBMITTED',
                ':s2': 'ACCEPTED',
                ':s3': 'RECEIVED',
                ':expectedVer': donation.version,
              },
            },
            names: { '#status': 'status', '#cond': 'condition' },
            values: {
              ':verified': 'VERIFIED',
              ':vqty': verifiedQty,
              ':cond': input.condition ?? donation.condition,
              ':batchId': input.batchId ?? donation.batchId ?? `BATCH-${now.slice(0, 10)}`,
              ':vnotes': input.verificationNotes ?? '',
              ':sc': `VERIFIED#${donation.createdAt}#${donationId}`,
              ':now': now,
              ':one': 1,
            },
          },
        },
        {
          kind: 'Update',
          params: {
            table: TABLE_NAMES.INVENTORY,
            key: { centreId: donation.centreId, category: donation.category },
            updateExpression:
              'SET availableQty = availableQty + :vqty, totalVerifiedQty = totalVerifiedQty + :vqty, lastUpdatedAt = :now, version = version + :one',
            condition: {
              expression: 'version = :invVer',
              values: { ':invVer': inv.version },
            },
            values: { ':vqty': verifiedQty, ':now': now, ':one': 1 },
          },
        },
        this.repo.buildInventoryTxPut(invTx),
        this.repo.buildAuditLogPut({
          logPartition: 'AUDIT#ALL',
          createdAtAuditId: `${now}#aud_${randomUUID().slice(0, 8)}`,
          auditId: `aud_${randomUUID().slice(0, 12)}`,
          actorId: actor.userId,
          actorRole: actor.role,
          action: 'DONATION_VERIFIED',
          entityType: 'DONATION',
          entityId: donationId,
          before: { status: donation.status, availableQty: inv.availableQty },
          after: { status: 'VERIFIED', verifiedQuantity: verifiedQty, availableQty: inv.availableQty + verifiedQty },
          requestId,
          createdAt: now,
        }),
      ]);
    } catch (err) {
      if (err instanceof TransactionCanceledError || (err instanceof Error && err.name === 'TransactionCanceledException')) {
        const recheck = await this.repo.getIdempotencyRecord('VERIFY_DONATION', idempKey);
        if (recheck) {
          const latest = await this.repo.getDonation(donationId);
          if (latest) return { donation: latest, idempotentReplay: true };
        }
        throw new AppError(409, 'VERIFICATION_CONFLICT', 'Donation already verified or modified concurrently');
      }
      throw err;
    }

    const updated = (await this.repo.getDonation(donationId))!;
    await this.notifications.notifyUser({
      userId: donation.donorId,
      eventId: `don_verified_${donationId}`,
      type: 'DONATION_VERIFIED',
      title: 'Donation verified & added to inventory',
      message: `${verifiedQty} ${donation.category} verified by ${centre.name}.`,
    });

    return { donation: updated, idempotentReplay: false };
  }
}
