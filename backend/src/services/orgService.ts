import { randomUUID } from 'node:crypto';
import { BlanketRunRepository } from '../repositories/blanketRunRepository.js';
import {
  AppError,
  AuthenticatedUser,
  CollectionCentreEntity,
  GeoLocation,
  PaginatedResult,
  ShelterEntity,
  VerificationStatus,
} from '../types/domain.js';
import { NotificationService } from './notificationService.js';

export class OrgService {
  constructor(
    private readonly repo: BlanketRunRepository,
    private readonly notifications: NotificationService,
  ) {}

  async createCollectionCentre(
    actor: AuthenticatedUser,
    input: {
      name: string;
      location: GeoLocation;
      operatingHours: string;
      capacity: number;
      contactPhone: string;
    },
    requestId: string,
  ): Promise<CollectionCentreEntity> {
    if (actor.role !== 'COLLECTION_MANAGER' && actor.role !== 'ADMIN') {
      throw new AppError(403, 'FORBIDDEN', 'Only collection centre managers or admins can register centres');
    }

    const now = new Date().toISOString();
    const centre: CollectionCentreEntity = {
      centreId: `ctr_${randomUUID().slice(0, 12)}`,
      managerId: actor.userId,
      name: input.name,
      location: input.location,
      operatingHours: input.operatingHours,
      capacity: input.capacity,
      contactPhone: input.contactPhone,
      verificationStatus: actor.role === 'ADMIN' ? 'VERIFIED' : 'PENDING',
      createdAt: now,
      updatedAt: now,
      version: 1,
    };

    await this.repo.putCollectionCentre(centre);
    await this.repo.putAuditLog({
      logPartition: 'AUDIT#ALL',
      createdAtAuditId: `${now}#aud_${randomUUID().slice(0, 8)}`,
      auditId: `aud_${randomUUID().slice(0, 12)}`,
      actorId: actor.userId,
      actorRole: actor.role,
      action: 'COLLECTION_CENTRE_CREATED',
      entityType: 'COLLECTION_CENTRE',
      entityId: centre.centreId,
      after: centre,
      requestId,
      createdAt: now,
    });

    if (centre.verificationStatus === 'PENDING') {
      await this.notifications.notifyAdmins({
        eventId: `ctr_pending_${centre.centreId}`,
        type: 'CENTRE_PENDING_VERIFICATION',
        title: 'Collection centre awaiting verification',
        message: `${centre.name} (${centre.location.city ?? centre.location.address}) was registered and awaits admin verification.`,
        metadata: { centreId: centre.centreId },
      });
    }
    return centre;
  }

  async updateCollectionCentre(
    actor: AuthenticatedUser,
    centreId: string,
    patch: {
      name?: string;
      location?: GeoLocation;
      operatingHours?: string;
      capacity?: number;
      contactPhone?: string;
      verificationStatus?: VerificationStatus;
    },
    requestId: string,
  ): Promise<CollectionCentreEntity> {
    const centre = await this.repo.getCollectionCentre(centreId);
    if (!centre) throw new AppError(404, 'CENTRE_NOT_FOUND', 'Collection centre not found');

    if (actor.role !== 'ADMIN' && centre.managerId !== actor.userId) {
      throw new AppError(403, 'FORBIDDEN', 'You do not manage this collection centre');
    }
    if (patch.verificationStatus !== undefined && actor.role !== 'ADMIN') {
      throw new AppError(403, 'FORBIDDEN', 'Only administrators can verify or suspend collection centres');
    }

    const before = { ...centre };
    if (patch.name !== undefined) centre.name = patch.name;
    if (patch.location !== undefined) centre.location = patch.location;
    if (patch.operatingHours !== undefined) centre.operatingHours = patch.operatingHours;
    if (patch.capacity !== undefined) centre.capacity = patch.capacity;
    if (patch.contactPhone !== undefined) centre.contactPhone = patch.contactPhone;
    if (patch.verificationStatus !== undefined) centre.verificationStatus = patch.verificationStatus;
    centre.updatedAt = new Date().toISOString();
    centre.version += 1;

    await this.repo.putCollectionCentre(centre);
    await this.repo.putAuditLog({
      logPartition: 'AUDIT#ALL',
      createdAtAuditId: `${centre.updatedAt}#aud_${randomUUID().slice(0, 8)}`,
      auditId: `aud_${randomUUID().slice(0, 12)}`,
      actorId: actor.userId,
      actorRole: actor.role,
      action: 'COLLECTION_CENTRE_UPDATED',
      entityType: 'COLLECTION_CENTRE',
      entityId: centreId,
      before: { verificationStatus: before.verificationStatus },
      after: { verificationStatus: centre.verificationStatus },
      requestId,
      createdAt: centre.updatedAt,
    });

    if (patch.verificationStatus && patch.verificationStatus !== before.verificationStatus) {
      await this.notifications.notifyUser({
        userId: centre.managerId,
        eventId: `ctr_ver_${centreId}_${centre.version}`,
        type: 'CENTRE_VERIFICATION',
        title: `Collection centre ${patch.verificationStatus}`,
        message: `${centre.name} verification status is now ${patch.verificationStatus}.`,
      });
    }

    return centre;
  }

  async listCollectionCentres(params: {
    limit: number;
    cursor?: string;
    status?: string;
    managerId?: string;
  }): Promise<PaginatedResult<CollectionCentreEntity>> {
    return this.repo.listCollectionCentres(params.limit, params.cursor, params.status, params.managerId);
  }

  async createShelter(
    actor: AuthenticatedUser,
    input: {
      name: string;
      location: GeoLocation;
      beneficiaryCount: number;
      authorizedContactPerson?: string;
      contactPhone: string;
      deliveryAvailability?: string;
    },
    requestId: string,
  ): Promise<ShelterEntity> {
    if (actor.role !== 'SHELTER_MANAGER' && actor.role !== 'ADMIN') {
      throw new AppError(403, 'FORBIDDEN', 'Only shelter managers or admins can register shelters');
    }

    const now = new Date().toISOString();
    const shelter: ShelterEntity = {
      shelterId: `shl_${randomUUID().slice(0, 12)}`,
      managerId: actor.userId,
      name: input.name,
      location: input.location,
      beneficiaryCount: input.beneficiaryCount,
      authorizedContactPerson: input.authorizedContactPerson ?? actor.name,
      contactPhone: input.contactPhone,
      deliveryAvailability: input.deliveryAvailability ?? '08:00 - 21:00 Daily',
      verificationStatus: actor.role === 'ADMIN' ? 'VERIFIED' : 'PENDING',
      createdAt: now,
      updatedAt: now,
      version: 1,
    };

    await this.repo.putShelter(shelter);
    await this.repo.putAuditLog({
      logPartition: 'AUDIT#ALL',
      createdAtAuditId: `${now}#aud_${randomUUID().slice(0, 8)}`,
      auditId: `aud_${randomUUID().slice(0, 12)}`,
      actorId: actor.userId,
      actorRole: actor.role,
      action: 'SHELTER_CREATED',
      entityType: 'SHELTER',
      entityId: shelter.shelterId,
      after: shelter,
      requestId,
      createdAt: now,
    });

    if (shelter.verificationStatus === 'PENDING') {
      await this.notifications.notifyAdmins({
        eventId: `shl_pending_${shelter.shelterId}`,
        type: 'SHELTER_PENDING_VERIFICATION',
        title: 'Shelter awaiting verification',
        message: `${shelter.name} (${shelter.location.city ?? shelter.location.address}) was registered and awaits admin verification.`,
        metadata: { shelterId: shelter.shelterId },
      });
    }
    return shelter;
  }

  async updateShelter(
    actor: AuthenticatedUser,
    shelterId: string,
    patch: {
      name?: string;
      location?: GeoLocation;
      beneficiaryCount?: number;
      authorizedContactPerson?: string;
      contactPhone?: string;
      deliveryAvailability?: string;
      verificationStatus?: VerificationStatus;
    },
    requestId: string,
  ): Promise<ShelterEntity> {
    const shelter = await this.repo.getShelter(shelterId);
    if (!shelter) throw new AppError(404, 'SHELTER_NOT_FOUND', 'Shelter not found');

    if (actor.role !== 'ADMIN' && shelter.managerId !== actor.userId) {
      throw new AppError(403, 'FORBIDDEN', 'You do not manage this shelter');
    }
    if (patch.verificationStatus !== undefined && actor.role !== 'ADMIN') {
      throw new AppError(403, 'FORBIDDEN', 'Only administrators can verify or suspend shelters');
    }

    const before = { ...shelter };
    if (patch.name !== undefined) shelter.name = patch.name;
    if (patch.location !== undefined) shelter.location = patch.location;
    if (patch.beneficiaryCount !== undefined) shelter.beneficiaryCount = patch.beneficiaryCount;
    if (patch.authorizedContactPerson !== undefined) {
      shelter.authorizedContactPerson = patch.authorizedContactPerson;
    }
    if (patch.contactPhone !== undefined) shelter.contactPhone = patch.contactPhone;
    if (patch.deliveryAvailability !== undefined) {
      shelter.deliveryAvailability = patch.deliveryAvailability;
    }
    if (patch.verificationStatus !== undefined) shelter.verificationStatus = patch.verificationStatus;
    shelter.updatedAt = new Date().toISOString();
    shelter.version += 1;

    await this.repo.putShelter(shelter);
    await this.repo.putAuditLog({
      logPartition: 'AUDIT#ALL',
      createdAtAuditId: `${shelter.updatedAt}#aud_${randomUUID().slice(0, 8)}`,
      auditId: `aud_${randomUUID().slice(0, 12)}`,
      actorId: actor.userId,
      actorRole: actor.role,
      action: 'SHELTER_UPDATED',
      entityType: 'SHELTER',
      entityId: shelterId,
      before: { verificationStatus: before.verificationStatus },
      after: { verificationStatus: shelter.verificationStatus },
      requestId,
      createdAt: shelter.updatedAt,
    });

    if (patch.verificationStatus && patch.verificationStatus !== before.verificationStatus) {
      await this.notifications.notifyUser({
        userId: shelter.managerId,
        eventId: `shl_ver_${shelterId}_${shelter.version}`,
        type: 'SHELTER_VERIFICATION',
        title: `Shelter ${patch.verificationStatus}`,
        message: `${shelter.name} verification status is now ${patch.verificationStatus}.`,
      });
    }

    return shelter;
  }

  async listShelters(params: {
    limit: number;
    cursor?: string;
    status?: string;
    managerId?: string;
  }): Promise<PaginatedResult<ShelterEntity>> {
    return this.repo.listShelters(params.limit, params.cursor, params.status, params.managerId);
  }
}
