import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { BlanketRunApp, createBlanketRunApp } from '../../src/app.js';
import { resetConfigForTest } from '../../src/config/env.js';
import { HttpResponse } from '../../src/controllers/httpTypes.js';
import { InMemoryMultiTableStore } from '../../src/repositories/dynamoAdapter.js';
import { TABLE_NAMES } from '../../src/repositories/tableSchemas.js';
import { routeRequest } from '../../src/routes/apiRouter.js';
import { AnalyticsSummary } from '../../src/services/analyticsService.js';
import {
  AllocationEntity,
  CollectionCentreEntity,
  DeliveryTaskEntity,
  DonationEntity,
  InventoryEntity,
  NotificationEntity,
  RequirementEntity,
  ShelterEntity,
} from '../../src/types/domain.js';
import { hashPassword } from '../../src/utils/crypto.js';

interface TestResponse<T = unknown> {
  status: number;
  data: T;
  error?: { code: string; message: string };
}

async function callApi<T = unknown>(
  app: BlanketRunApp,
  method: string,
  path: string,
  options: { token?: string; body?: unknown; query?: Record<string, string | undefined> } = {},
): Promise<TestResponse<T>> {
  const res: HttpResponse = await routeRequest(app, {
    method,
    path,
    query: options.query ?? {},
    headers: options.token ? { authorization: `Bearer ${options.token}` } : {},
    body: options.body ?? {},
    sourceIp: '127.0.0.1',
    requestId: `sync_${randomUUID().slice(0, 8)}`,
  });
  const parsed = JSON.parse(res.body) as {
    success: boolean;
    data?: T;
    error?: { code: string; message: string };
  };
  return { status: res.statusCode, data: parsed.data as T, error: parsed.error };
}

async function registerUser(
  app: BlanketRunApp,
  input: { email: string; name: string; role: 'DONOR' | 'VOLUNTEER' | 'COLLECTION_MANAGER' | 'SHELTER_MANAGER' },
) {
  return callApi<{ accessToken: string; user: { userId: string; email: string; approvalStatus: string } }>(
    app,
    'POST',
    '/api/v1/auth/register',
    {
      body: {
        email: input.email,
        password: 'SyncPass123!',
        name: input.name,
        role: input.role,
      },
    },
  );
}

describe('Cross-Module Data Synchronization & Event Propagation', () => {
  let app: BlanketRunApp;
  let adminToken: string;

  beforeEach(async () => {
    resetConfigForTest();
    const store = new InMemoryMultiTableStore();
    app = createBlanketRunApp(store);

    const adminId = 'usr_sync_admin';
    const now = new Date().toISOString();
    await store.put(TABLE_NAMES.EMAIL_INDEX, { email: 'admin@sync.org', userId: adminId, createdAt: now });
    await store.put(TABLE_NAMES.USERS, {
      userId: adminId,
      email: 'admin@sync.org',
      name: 'Sync Admin',
      role: 'ADMIN',
      approvalStatus: 'APPROVED',
      passwordHash: await hashPassword('SyncAdmin123!'),
      approvalStatusCreatedAt: `APPROVED#${now}#${adminId}`,
      createdAt: now,
      updatedAt: now,
      version: 1,
    });

    const loginRes = await callApi<{ accessToken: string }>(app, 'POST', '/api/v1/auth/login', {
      body: { email: 'admin@sync.org', password: 'SyncAdmin123!' },
    });
    adminToken = loginRes.data.accessToken;
  });

  it('propagates registration -> approval -> org verification -> allocation -> claim -> pickup/delivery -> notifications -> analytics', async () => {
    const donor = await registerUser(app, { email: 'donor@sync.org', name: 'Sync Donor', role: 'DONOR' });
    const shelterMgr = await registerUser(app, {
      email: 'shelter@sync.org',
      name: 'Sync Shelter Mgr',
      role: 'SHELTER_MANAGER',
    });
    const vol1 = await registerUser(app, { email: 'vol1@sync.org', name: 'Vol One', role: 'VOLUNTEER' });
    const vol2 = await registerUser(app, { email: 'vol2@sync.org', name: 'Vol Two', role: 'VOLUNTEER' });

    // Admin sees new registrations in user management and receives notifications
    const adminUsers = await callApi<{ items: Array<{ userId: string }> }>(app, 'GET', '/api/v1/admin/users', {
      token: adminToken,
    });
    expect(adminUsers.data.items.some((u) => u.userId === shelterMgr.data.user.userId)).toBe(true);
    const adminNotifs1 = await callApi<{ items: NotificationEntity[] }>(app, 'GET', '/api/v1/notifications', {
      token: adminToken,
    });
    expect(adminNotifs1.data.items.some((n) => n.type === 'USER_REGISTERED')).toBe(true);

    // Approve shelter manager -> profile & notification synchronize
    await callApi(app, 'PATCH', `/api/v1/admin/users/${shelterMgr.data.user.userId}/status`, {
      token: adminToken,
      body: { approvalStatus: 'APPROVED', reason: 'Verified NGO' },
    });
    const shelterMe = await callApi<{ approvalStatus: string }>(app, 'GET', '/api/v1/auth/me', {
      token: shelterMgr.data.accessToken,
    });
    expect(shelterMe.data.approvalStatus).toBe('APPROVED');

    // Create & verify shelter
    const shelterRes = await callApi<ShelterEntity>(app, 'POST', '/api/v1/shelters', {
      token: shelterMgr.data.accessToken,
      body: {
        name: 'Winter Care Home',
        location: { lat: 28.61, lng: 77.21, address: '10 Shelter Rd', city: 'New Delhi', state: 'Delhi', pinCode: '110001' },
        beneficiaryCount: 60,
        contactPhone: '+91-9811100011',
      },
    });
    const adminNotifs2 = await callApi<{ items: NotificationEntity[] }>(app, 'GET', '/api/v1/notifications', {
      token: adminToken,
    });
    expect(adminNotifs2.data.items.some((n) => n.type === 'SHELTER_PENDING_VERIFICATION')).toBe(true);

    await callApi(app, 'PATCH', `/api/v1/shelters/${shelterRes.data.shelterId}`, {
      token: adminToken,
      body: { verificationStatus: 'VERIFIED' },
    });

    // Requirement + Doorstep donation + Allocation
    const reqRes = await callApi<RequirementEntity>(app, 'POST', '/api/v1/requirements', {
      token: shelterMgr.data.accessToken,
      body: {
        shelterId: shelterRes.data.shelterId,
        category: 'BLANKETS',
        requestedQty: 50,
        urgency: 'CRITICAL',
        requiredBy: new Date(Date.now() + 86400_000).toISOString(),
      },
    });
    const donRes = await callApi<DonationEntity>(app, 'POST', '/api/v1/donations', {
      token: donor.data.accessToken,
      body: {
        category: 'BLANKETS',
        quantity: 50,
        condition: 'NEW',
        description: '50 warm fleece blankets',
        deliveryMethod: 'PICKUP',
        deliveryWorkflow: 'DIRECT_SHELTER_DELIVERY',
        pickupDetails: {
          contactName: 'Sync Donor',
          mobileNumber: '+91-9811100022',
          houseNumber: '5',
          street: 'Park St',
          area: 'Connaught Place',
          city: 'New Delhi',
          district: 'Central Delhi',
          state: 'Delhi',
          pinCode: '110001',
          completeAddress: '5 Park St, Connaught Place, New Delhi',
          preferredPickupDate: '2026-12-22',
          preferredPickupTimeSlot: '10:00 - 13:00',
        },
      },
    });

    const allocRes = await callApi<{ allocations: AllocationEntity[]; tasks: DeliveryTaskEntity[] }>(
      app,
      'POST',
      '/api/v1/allocations/confirm',
      {
        token: adminToken,
        body: {
          allocations: [
            {
              sourceType: 'DONOR',
              donationId: donRes.data.donationId,
              destinationType: 'SHELTER',
              destinationId: shelterRes.data.shelterId,
              requirementId: reqRes.data.requirementId,
              quantity: 50,
            },
          ],
          idempotencyKey: 'sync-alloc-50',
        },
      },
    );
    expect(allocRes.status).toBe(201);
    const task = allocRes.data.tasks[0]!;

    // Donor sees own task unredacted; Volunteer sees redacted address before claiming
    const donorTasks = await callApi<{ items: DeliveryTaskEntity[] }>(app, 'GET', '/api/v1/delivery-tasks', {
      token: donor.data.accessToken,
    });
    expect(donorTasks.data.items).toHaveLength(1);
    expect(donorTasks.data.items[0]?.redacted).toBeUndefined();

    // Concurrent volunteer claim -> only 1 succeeds, other gets 409 and sees task gone from AVAILABLE
    const [c1, c2] = await Promise.all([
      callApi(app, 'POST', `/api/v1/delivery-tasks/${task.taskId}/claim`, {
        token: vol1.data.accessToken,
        body: { expectedVersion: task.version },
      }),
      callApi(app, 'POST', `/api/v1/delivery-tasks/${task.taskId}/claim`, {
        token: vol2.data.accessToken,
        body: { expectedVersion: task.version },
      }),
    ]);
    expect([c1.status, c2.status].sort()).toEqual([200, 409]);
    const winnerToken = c1.status === 200 ? vol1.data.accessToken : vol2.data.accessToken;
    const loserToken = c1.status === 200 ? vol2.data.accessToken : vol1.data.accessToken;

    const availAfterClaim = await callApi<{ items: DeliveryTaskEntity[] }>(
      app,
      'GET',
      '/api/v1/delivery-tasks',
      { token: loserToken, query: { status: 'AVAILABLE' } },
    );
    expect(availAfterClaim.status).toBe(200);
    expect(availAfterClaim.data.items).toHaveLength(0);

    // Donor & Shelter both received TASK_CLAIMED notifications; test markRead using notificationId
    const shelterNotifs = await callApi<{ items: NotificationEntity[] }>(app, 'GET', '/api/v1/notifications', {
      token: shelterMgr.data.accessToken,
    });
    const claimNotif = shelterNotifs.data.items.find((n) => n.type === 'TASK_CLAIMED');
    expect(claimNotif).toBeDefined();
    const markReadRes = await callApi<NotificationEntity>(
      app,
      'PATCH',
      `/api/v1/notifications/${claimNotif!.notificationId}/read`,
      { token: shelterMgr.data.accessToken },
    );
    expect(markReadRes.status).toBe(200);
    expect(markReadRes.data.read).toBe(true);

    // Pickup OTP verification -> Donor, Shelter & Analytics synchronized
    const donDetail = await callApi<DonationEntity>(app, 'GET', `/api/v1/donations/${donRes.data.donationId}`, {
      token: donor.data.accessToken,
    });
    const pickupOtp = donDetail.data.activePickupOtps![0]!.otp;
    const pv = await callApi<{ deliveryOtp: string }>(
      app,
      'POST',
      `/api/v1/delivery-tasks/${task.taskId}/verify-pickup`,
      { token: winnerToken, body: { otp: pickupOtp, collectedQty: 50, idempotencyKey: 'sync-pv-50' } },
    );
    expect(pv.status).toBe(200);

    const donorNotifsAfterPickup = await callApi<{ items: NotificationEntity[] }>(
      app,
      'GET',
      '/api/v1/notifications',
      { token: donor.data.accessToken },
    );
    expect(donorNotifsAfterPickup.data.items.some((n) => n.type === 'PICKUP_VERIFIED')).toBe(true);

    // Delivery confirmation -> requirement fulfilled, donation delivered, analytics consistent
    const dc = await callApi(app, 'POST', `/api/v1/delivery-tasks/${task.taskId}/confirm-delivery`, {
      token: shelterMgr.data.accessToken,
      body: { receivedQty: 50, otp: pv.data.deliveryOtp, idempotencyKey: 'sync-dc-50' },
    });
    expect(dc.status).toBe(200);

    const finalDon = await callApi<DonationEntity>(app, 'GET', `/api/v1/donations/${donRes.data.donationId}`, {
      token: donor.data.accessToken,
    });
    expect(finalDon.data.status).toBe('DELIVERED');

    const analytics = await callApi<AnalyticsSummary>(app, 'GET', '/api/v1/analytics/summary', {
      token: adminToken,
    });
    expect(analytics.data.totals.deliveredInventory).toBe(50);
    expect(analytics.data.totals.completedDeliveries).toBe(1);
    expect(analytics.data.totals.requirementFulfilmentPct).toBe(100);

    // Account suspension immediately invalidates existing session
    await callApi(app, 'PATCH', `/api/v1/admin/users/${vol2.data.user.userId}/status`, {
      token: adminToken,
      body: { approvalStatus: 'SUSPENDED', reason: 'Policy violation' },
    });
    const suspendedMe = await callApi(app, 'GET', '/api/v1/auth/me', { token: vol2.data.accessToken });
    expect([401, 403]).toContain(suspendedMe.status);
  });

  it('synchronizes donation cancellation and centre pickup discrepancies back to requirements and inventory', async () => {
    const donor = await registerUser(app, { email: 'd.cancel@sync.org', name: 'D Cancel', role: 'DONOR' });
    const cm = await registerUser(app, { email: 'cm.sync@sync.org', name: 'CM Sync', role: 'COLLECTION_MANAGER' });
    const sm = await registerUser(app, { email: 'sm.sync@sync.org', name: 'SM Sync', role: 'SHELTER_MANAGER' });
    const vol = await registerUser(app, { email: 'v.sync@sync.org', name: 'V Sync', role: 'VOLUNTEER' });

    await callApi(app, 'PATCH', `/api/v1/admin/users/${cm.data.user.userId}/status`, {
      token: adminToken,
      body: { approvalStatus: 'APPROVED' },
    });
    await callApi(app, 'PATCH', `/api/v1/admin/users/${sm.data.user.userId}/status`, {
      token: adminToken,
      body: { approvalStatus: 'APPROVED' },
    });

    const ctr = await callApi<CollectionCentreEntity>(app, 'POST', '/api/v1/collection-centres', {
      token: cm.data.accessToken,
      body: {
        name: 'Sync Hub',
        location: { lat: 28.65, lng: 77.22, address: '1 Hub Way', city: 'New Delhi', state: 'Delhi', pinCode: '110001' },
        operatingHours: '09-18',
        capacity: 500,
        contactPhone: '+91-9811100033',
      },
    });
    await callApi(app, 'PATCH', `/api/v1/collection-centres/${ctr.data.centreId}`, {
      token: adminToken,
      body: { verificationStatus: 'VERIFIED' },
    });

    const shl = await callApi<ShelterEntity>(app, 'POST', '/api/v1/shelters', {
      token: sm.data.accessToken,
      body: {
        name: 'Sync Haven',
        location: { lat: 28.62, lng: 77.24, address: '2 Haven Ln', city: 'New Delhi', state: 'Delhi', pinCode: '110002' },
        beneficiaryCount: 40,
        contactPhone: '+91-9811100044',
      },
    });
    await callApi(app, 'PATCH', `/api/v1/shelters/${shl.data.shelterId}`, {
      token: adminToken,
      body: { verificationStatus: 'VERIFIED' },
    });

    const req = await callApi<RequirementEntity>(app, 'POST', '/api/v1/requirements', {
      token: sm.data.accessToken,
      body: {
        shelterId: shl.data.shelterId,
        category: 'JACKETS',
        requestedQty: 30,
        urgency: 'HIGH',
        requiredBy: new Date(Date.now() + 86400_000).toISOString(),
      },
    });

    // 1. Donor creates & allocates 20 jackets, then cancels donation -> shelter reservation must release cleanly
    const don = await callApi<DonationEntity>(app, 'POST', '/api/v1/donations', {
      token: donor.data.accessToken,
      body: {
        category: 'JACKETS',
        quantity: 20,
        condition: 'GOOD',
        description: '20 jackets',
        deliveryMethod: 'PICKUP',
        deliveryWorkflow: 'DIRECT_SHELTER_DELIVERY',
        pickupDetails: {
          contactName: 'D Cancel',
          mobileNumber: '+91-9811100055',
          houseNumber: '9',
          street: 'Main St',
          area: 'Karol Bagh',
          city: 'New Delhi',
          district: 'Central',
          state: 'Delhi',
          pinCode: '110005',
          completeAddress: '9 Main St, Karol Bagh, New Delhi',
          preferredPickupDate: '2026-12-23',
          preferredPickupTimeSlot: '14:00 - 17:00',
        },
      },
    });
    const allocDon = await callApi<{ tasks: DeliveryTaskEntity[] }>(app, 'POST', '/api/v1/allocations/confirm', {
      token: adminToken,
      body: {
        allocations: [
          {
            sourceType: 'DONOR',
            donationId: don.data.donationId,
            destinationType: 'SHELTER',
            destinationId: shl.data.shelterId,
            requirementId: req.data.requirementId,
            quantity: 20,
          },
        ],
        idempotencyKey: 'cancel-don-alloc',
      },
    });
    const cancelRes = await callApi<DonationEntity>(app, 'POST', `/api/v1/donations/${don.data.donationId}/cancel`, {
      token: donor.data.accessToken,
      body: { reason: 'Items unavailable' },
    });
    expect(cancelRes.status).toBe(200);

    const reqAfterCancel = await callApi<{ items: RequirementEntity[] }>(app, 'GET', '/api/v1/requirements', {
      token: sm.data.accessToken,
    });
    expect(reqAfterCancel.data.items[0]?.reservedQty).toBe(0);
    expect(reqAfterCancel.data.items[0]?.outstandingQty).toBe(30);
    expect(reqAfterCancel.data.items[0]?.status).toBe('OPEN');

    const taskAfterCancel = await callApi<DeliveryTaskEntity>(
      app,
      'GET',
      `/api/v1/delivery-tasks/${allocDon.data.tasks[0]!.taskId}`,
      { token: adminToken },
    );
    expect(taskAfterCancel.data.status).toBe('CANCELLED');

    // 2. Centre-sourced partial pickup discrepancy (allocated 20, collected 15) returns 5 to available inventory & requirement
    const centreDon = await callApi<DonationEntity>(app, 'POST', '/api/v1/donations', {
      token: donor.data.accessToken,
      body: {
        category: 'JACKETS',
        quantity: 20,
        condition: 'NEW',
        description: '20 drop-off jackets',
        centreId: ctr.data.centreId,
        deliveryMethod: 'DROP_OFF',
      },
    });
    await callApi(app, 'POST', `/api/v1/donations/${centreDon.data.donationId}/verify`, {
      token: cm.data.accessToken,
      body: { action: 'VERIFY', verifiedQuantity: 20, idempotencyKey: 'sync-ctr-ver-20' },
    });
    const allocCtr = await callApi<{ tasks: DeliveryTaskEntity[] }>(app, 'POST', '/api/v1/allocations/confirm', {
      token: cm.data.accessToken,
      body: {
        allocations: [
          {
            sourceType: 'COLLECTION_CENTRE',
            centreId: ctr.data.centreId,
            destinationType: 'SHELTER',
            destinationId: shl.data.shelterId,
            requirementId: req.data.requirementId,
            quantity: 20,
          },
        ],
        idempotencyKey: 'sync-ctr-alloc-20',
      },
    });
    const ctrTask = allocCtr.data.tasks[0]!;
    const claimCtr = await callApi<{ pickupOtp: string }>(
      app,
      'POST',
      `/api/v1/delivery-tasks/${ctrTask.taskId}/claim`,
      { token: vol.data.accessToken, body: { expectedVersion: ctrTask.version } },
    );
    await callApi(app, 'POST', `/api/v1/delivery-tasks/${ctrTask.taskId}/verify-pickup`, {
      token: vol.data.accessToken,
      body: { otp: claimCtr.data.pickupOtp, collectedQty: 15, idempotencyKey: 'sync-ctr-pv-15' },
    });

    const invAfterPv = await callApi<{ items: InventoryEntity[] }>(app, 'GET', '/api/v1/inventory', {
      token: cm.data.accessToken,
      query: { centreId: ctr.data.centreId },
    });
    expect(invAfterPv.data.items[0]?.availableQty).toBe(5);
    expect(invAfterPv.data.items[0]?.reservedQty).toBe(0);
    expect(invAfterPv.data.items[0]?.inTransitQty).toBe(15);

    const reqAfterPv = await callApi<{ items: RequirementEntity[] }>(app, 'GET', '/api/v1/requirements', {
      token: sm.data.accessToken,
    });
    expect(reqAfterPv.data.items[0]?.reservedQty).toBe(15);
    expect(reqAfterPv.data.items[0]?.outstandingQty).toBe(15);
  });
});
