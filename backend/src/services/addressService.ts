import { randomUUID } from 'node:crypto';
import { BlanketRunRepository } from '../repositories/blanketRunRepository.js';
import { AddressEntity, AppError, AuthenticatedUser, PaginatedResult } from '../types/domain.js';

export class AddressService {
  constructor(private readonly repo: BlanketRunRepository) {}

  async createAddress(
    actor: AuthenticatedUser,
    input: {
      label: string;
      contactName: string;
      mobileNumber: string;
      houseNumber: string;
      street: string;
      area: string;
      city: string;
      district: string;
      state: string;
      pinCode: string;
      landmark?: string;
      fullAddress?: string;
      lat?: number;
      lng?: number;
      isDefault: boolean;
    },
    requestId: string,
  ): Promise<AddressEntity> {
    const existing = await this.repo.listAddresses(actor.userId, 50);
    if (input.isDefault) {
      for (const addr of existing.items) {
        if (addr.isDefault) {
          await this.repo.putAddress({ ...addr, isDefault: false, updatedAt: new Date().toISOString() });
        }
      }
    }

    const now = new Date().toISOString();
    const fullAddress =
      input.fullAddress ||
      [input.houseNumber, input.street, input.area, input.city, input.district, input.state, input.pinCode]
        .filter(Boolean)
        .join(', ');

    const address: AddressEntity = {
      addressId: `adr_${randomUUID().slice(0, 12)}`,
      userId: actor.userId,
      label: input.label,
      contactName: input.contactName,
      mobileNumber: input.mobileNumber,
      houseNumber: input.houseNumber,
      street: input.street,
      area: input.area,
      city: input.city,
      district: input.district,
      state: input.state,
      pinCode: input.pinCode,
      landmark: input.landmark,
      fullAddress,
      lat: input.lat,
      lng: input.lng,
      isDefault: input.isDefault || existing.items.length === 0,
      createdAt: now,
      updatedAt: now,
      version: 1,
    };

    await this.repo.putAddress(address);
    await this.repo.putAuditLog({
      logPartition: 'AUDIT#ALL',
      createdAtAuditId: `${now}#aud_${randomUUID().slice(0, 8)}`,
      auditId: `aud_${randomUUID().slice(0, 12)}`,
      actorId: actor.userId,
      actorRole: actor.role,
      action: 'ADDRESS_CREATED',
      entityType: 'ADDRESS',
      entityId: address.addressId,
      after: { addressId: address.addressId, area: address.area, city: address.city, pinCode: address.pinCode },
      requestId,
      createdAt: now,
    });

    return address;
  }

  async listMyAddresses(
    actor: AuthenticatedUser,
    limit: number,
    cursor?: string,
  ): Promise<PaginatedResult<AddressEntity>> {
    return this.repo.listAddresses(actor.userId, limit, cursor);
  }

  async updateAddress(
    actor: AuthenticatedUser,
    addressId: string,
    patch: Partial<{
      label: string;
      contactName: string;
      mobileNumber: string;
      houseNumber: string;
      street: string;
      area: string;
      city: string;
      district: string;
      state: string;
      pinCode: string;
      landmark: string;
      fullAddress: string;
      lat: number;
      lng: number;
      isDefault: boolean;
    }>,
    requestId: string,
  ): Promise<AddressEntity> {
    const existing = await this.repo.getAddressById(addressId);
    if (!existing) {
      throw new AppError(404, 'ADDRESS_NOT_FOUND', 'Saved address not found');
    }
    if (existing.userId !== actor.userId && actor.role !== 'ADMIN') {
      throw new AppError(403, 'FORBIDDEN', 'You do not have permission to modify this address');
    }

    if (patch.isDefault) {
      const list = await this.repo.listAddresses(existing.userId, 50);
      for (const item of list.items) {
        if (item.isDefault && item.addressId !== addressId) {
          await this.repo.putAddress({ ...item, isDefault: false, updatedAt: new Date().toISOString() });
        }
      }
    }

    const updated: AddressEntity = {
      ...existing,
      ...patch,
      updatedAt: new Date().toISOString(),
      version: existing.version + 1,
    };
    if (!patch.fullAddress) {
      updated.fullAddress = [
        updated.houseNumber,
        updated.street,
        updated.area,
        updated.city,
        updated.district,
        updated.state,
        updated.pinCode,
      ]
        .filter(Boolean)
        .join(', ');
    }

    await this.repo.putAddress(updated);
    await this.repo.putAuditLog({
      logPartition: 'AUDIT#ALL',
      createdAtAuditId: `${updated.updatedAt}#aud_${randomUUID().slice(0, 8)}`,
      auditId: `aud_${randomUUID().slice(0, 12)}`,
      actorId: actor.userId,
      actorRole: actor.role,
      action: 'ADDRESS_UPDATED',
      entityType: 'ADDRESS',
      entityId: addressId,
      requestId,
      createdAt: updated.updatedAt,
    });
    return updated;
  }

  async deleteAddress(
    actor: AuthenticatedUser,
    addressId: string,
    requestId: string,
  ): Promise<{ deleted: boolean; addressId: string }> {
    const existing = await this.repo.getAddressById(addressId);
    if (!existing) {
      throw new AppError(404, 'ADDRESS_NOT_FOUND', 'Saved address not found');
    }
    if (existing.userId !== actor.userId && actor.role !== 'ADMIN') {
      throw new AppError(403, 'FORBIDDEN', 'You do not have permission to delete this address');
    }

    await this.repo.deleteAddress(existing.userId, addressId);
    const now = new Date().toISOString();
    await this.repo.putAuditLog({
      logPartition: 'AUDIT#ALL',
      createdAtAuditId: `${now}#aud_${randomUUID().slice(0, 8)}`,
      auditId: `aud_${randomUUID().slice(0, 12)}`,
      actorId: actor.userId,
      actorRole: actor.role,
      action: 'ADDRESS_DELETED',
      entityType: 'ADDRESS',
      entityId: addressId,
      requestId,
      createdAt: now,
    });
    return { deleted: true, addressId };
  }
}
