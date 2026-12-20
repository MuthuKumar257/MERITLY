import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { BlanketRunApp, createBlanketRunApp } from '../../src/app.js';
import { getConfig, resetConfigForTest } from '../../src/config/env.js';
import { HttpResponse } from '../../src/controllers/httpTypes.js';
import { InMemoryMultiTableStore } from '../../src/repositories/dynamoAdapter.js';
import { TABLE_NAMES } from '../../src/repositories/tableSchemas.js';
import { routeRequest } from '../../src/routes/apiRouter.js';
import { AnalyticsSummary } from '../../src/services/analyticsService.js';
import {
  AddressEntity,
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
  options: {
    token?: string;
    body?: unknown;
    query?: Record<string, string | undefined>;
    headers?: Record<string, string | undefined>;
  } = {},
): Promise<TestResponse<T>> {
  const res: HttpResponse = await routeRequest(app, {
    method,
    path,
    query: options.query ?? {},
    headers: {
      ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
      ...options.headers,
    },
    body: options.body ?? {},
    sourceIp: '127.0.0.1',
    requestId: `test_${randomUUID().slice(0, 8)}`,
  });

  const parsed = JSON.parse(res.body) as {
    success: boolean;
    data?: T;
    error?: { code: string; message: string };
  };
  return {
    status: res.statusCode,
    data: parsed.data as T,
    error: parsed.error,
  };
}

async function registerUser(
  app: BlanketRunApp,
  input: { email: string; password?: string; name: string; role: string; phone?: string },
) {
  return callApi<{
    accessToken: string;
    refreshToken: string;
    user: { userId: string; email: string; role: string; approvalStatus: string };
  }>(app, 'POST', '/api/v1/auth/register', {
    body: {
      email: input.email,
      password: input.password ?? 'WinterPass123!',
      name: input.name,
      role: input.role,
      phone: input.phone ?? '+91-9811111111',
    },
  });
}

if (process.env.TABLE_PREFIX?.includes('prod') || process.env.DYNAMODB_TABLE_PREFIX?.includes('prod')) {
  throw new Error('Integration test suite cannot run against production table prefix');
}

describe('Blanket Run Full Backend Integration & Concurrency Suite (Scenarios 1-22)', () => {
  let app: BlanketRunApp;
  let adminToken: string;

  beforeEach(async () => {
    app = createBlanketRunApp(new InMemoryMultiTableStore());
    const now = new Date().toISOString();
    await app.repo.createUserWithUniqueEmail({
      userId: 'usr_admin_1',
      email: 'admin@blanketrun.org',
      name: 'System Admin',
      phone: '+91-9800000000',
      role: 'ADMIN',
      approvalStatus: 'APPROVED',
      passwordHash: await hashPassword('WinterAdmin123!'),
      createdAt: now,
      updatedAt: now,
      version: 1,
    });

    const loginRes = await callApi<{ accessToken: string; refreshToken: string }>(
      app,
      'POST',
      '/api/v1/auth/login',
      {
        body: { email: 'admin@blanketrun.org', password: 'WinterAdmin123!' },
      },
    );
    expect(loginRes.status).toBe(200);
    adminToken = loginRes.data.accessToken;
  });

  it('Scenarios 1-4: Auth registration, refresh rotation, logout, duplicate email, RBAC, and role escalation prevention', async () => {
    // 1. Register donor & login
    const donorReg = await registerUser(app, {
      email: 'elena@donor.org',
      name: 'Elena Vance',
      role: 'DONOR',
    });
    expect(donorReg.status).toBe(201);
    expect(donorReg.data.user.approvalStatus).toBe('APPROVED');

    // Refresh token rotation
    const refreshRes = await callApi<{ accessToken: string; refreshToken: string }>(
      app,
      'POST',
      '/api/v1/auth/refresh',
      { body: { refreshToken: donorReg.data.refreshToken } },
    );
    expect(refreshRes.status).toBe(200);
    expect(refreshRes.data.refreshToken).not.toBe(donorReg.data.refreshToken);

    // Reusing old refresh token triggers token reuse protection (401)
    const reuseRes = await callApi(app, 'POST', '/api/v1/auth/refresh', {
      body: { refreshToken: donorReg.data.refreshToken },
    });
    expect(reuseRes.status).toBe(401);

    // Re-login & logout revocation
    const relogin = await callApi<{ accessToken: string; refreshToken: string }>(
      app,
      'POST',
      '/api/v1/auth/login',
      { body: { email: 'elena@donor.org', password: 'WinterPass123!' } },
    );
    expect(relogin.status).toBe(200);
    const logoutRes = await callApi(app, 'POST', '/api/v1/auth/logout', {
      token: relogin.data.accessToken,
      body: { refreshToken: relogin.data.refreshToken },
    });
    expect(logoutRes.status).toBe(200);

    const revokedUse = await callApi(app, 'GET', '/api/v1/auth/me', {
      token: relogin.data.accessToken,
    });
    expect(revokedUse.status).toBe(401);

    // 2. Duplicate email prevention (409)
    const dupRes = await registerUser(app, {
      email: 'elena@donor.org',
      name: 'Elena Duplicate',
      role: 'DONOR',
    });
    expect(dupRes.status).toBe(409);
    expect(dupRes.error?.code).toBe('EMAIL_EXISTS');

    // 2b. Registration with blank optional phone string succeeds (UI empty input normalization)
    const blankPhoneReg = await callApi<{ user: { email: string } }>(app, 'POST', '/api/v1/auth/register', {
      body: {
        email: 'blank.phone@donor.org',
        password: 'WinterPass123!',
        name: 'Blank Phone Donor',
        phone: '',
        role: 'DONOR',
      },
    });
    expect(blankPhoneReg.status).toBe(201);

    // 3. Unauthorized API rejection (401)
    const unauth = await callApi(app, 'GET', '/api/v1/donations');
    expect(unauth.status).toBe(401);

    // 4. Role escalation prevention: public cannot register as ADMIN
    const adminEsc = await registerUser(app, {
      email: 'hacker@evil.org',
      name: 'Hacker',
      role: 'ADMIN',
    });
    expect(adminEsc.status).toBe(400);

    // Non-admin cannot access admin users or approve themselves
    const donorLogin = await callApi<{ accessToken: string }>(app, 'POST', '/api/v1/auth/login', {
      body: { email: 'elena@donor.org', password: 'WinterPass123!' },
    });
    const forbiddenAdmin = await callApi(app, 'GET', '/api/v1/admin/users', {
      token: donorLogin.data.accessToken,
    });
    expect(forbiddenAdmin.status).toBe(403);

    // Centre manager & shelter manager start as PENDING approval
    const shelterMgr = await registerUser(app, {
      email: 'priya@shelter.org',
      name: 'Priya Nair',
      role: 'SHELTER_MANAGER',
    });
    expect(shelterMgr.status).toBe(201);
    expect(shelterMgr.data.user.approvalStatus).toBe('PENDING');

    const unapprovedCreate = await callApi(app, 'POST', '/api/v1/shelters', {
      token: shelterMgr.data.accessToken,
      body: {
        name: 'Unapproved Shelter',
        location: { address: '12 Road', city: 'Delhi', state: 'Delhi', pinCode: '110001' },
        beneficiaryCount: 50,
        contactPhone: '+91-9811111112',
      },
    });
    expect(unapprovedCreate.status).toBe(403);

    // Admin cannot directly create donations or shelter requirements (admin verifies centres/shelters only)
    const adminCreateDon = await callApi(app, 'POST', '/api/v1/donations', {
      token: adminToken,
      body: {
        category: 'BLANKETS',
        quantity: 10,
        condition: 'NEW',
        description: 'Admin test',
        deliveryMethod: 'DROP_OFF',
        centreId: 'ctr_fake',
      },
    });
    expect(adminCreateDon.status).toBe(403);

    const adminCreateReq = await callApi(app, 'POST', '/api/v1/requirements', {
      token: adminToken,
      body: {
        shelterId: 'shl_fake',
        category: 'BLANKETS',
        requestedQty: 10,
        urgency: 'HIGH',
        requiredBy: new Date(Date.now() + 86400_000).toISOString(),
      },
    });
    expect(adminCreateReq.status).toBe(403);
  });

  it('Scenarios 5-6: Doorstep pickup address management & GPS denial manual address fallback without fake coords', async () => {
    const donor = await registerUser(app, {
      email: 'donor.addr@blanketrun.org',
      name: 'Addr Donor',
      role: 'DONOR',
    });
    const token = donor.data.accessToken;

    // Manual address without coordinates (simulating GPS permission denied)
    const manualAddr = await callApi<AddressEntity>(app, 'POST', '/api/v1/addresses', {
      token,
      body: {
        label: 'Manual Home',
        contactName: 'Addr Donor',
        mobileNumber: '+91-9811112222',
        houseNumber: '19A',
        street: 'Ring Road',
        area: 'Lajpat Nagar',
        city: 'New Delhi',
        district: 'South Delhi',
        state: 'Delhi',
        pinCode: '110024',
        isDefault: true,
      },
    });
    expect(manualAddr.status).toBe(201);
    expect(manualAddr.data.lat).toBeUndefined();
    expect(manualAddr.data.lng).toBeUndefined();

    // Doorstep donation referencing manual address does NOT invent coordinates
    const manualDon = await callApi<DonationEntity>(app, 'POST', '/api/v1/donations', {
      token,
      body: {
        category: 'JACKETS',
        quantity: 25,
        condition: 'GOOD',
        description: 'Winter jackets from manual address',
        deliveryMethod: 'PICKUP',
        deliveryWorkflow: 'DIRECT_SHELTER_DELIVERY',
        pickupDetails: {
          contactName: 'Addr Donor',
          mobileNumber: '+91-9811112222',
          addressId: manualAddr.data.addressId,
          houseNumber: '19A',
          street: 'Ring Road',
          area: 'Lajpat Nagar',
          city: 'New Delhi',
          district: 'South Delhi',
          state: 'Delhi',
          pinCode: '110024',
          completeAddress: '19A, Ring Road, Lajpat Nagar, New Delhi',
          preferredPickupDate: '2026-12-21',
          preferredPickupTimeSlot: '10:00 - 13:00',
        },
      },
    });
    expect(manualDon.status).toBe(201);
    expect(manualDon.data.pickupDetails?.lat).toBeUndefined();
    expect(manualDon.data.pickupDetails?.lng).toBeUndefined();
  });

  it('Scenarios 7-17 & 21-22: Full E2E 100 blankets -> 70 shelter match -> concurrent claims (409) -> pickup & delivery OTPs -> conservation -> privacy -> analytics', async () => {
    const donor = await registerUser(app, { email: 'd1@test.org', name: 'Donor 1', role: 'DONOR' });
    const shelterMgr = await registerUser(app, { email: 's1@test.org', name: 'Shelter 1', role: 'SHELTER_MANAGER' });
    const vol1 = await registerUser(app, { email: 'v1@test.org', name: 'Vol 1', role: 'VOLUNTEER' });
    const vol2 = await registerUser(app, { email: 'v2@test.org', name: 'Vol 2', role: 'VOLUNTEER' });

    // Approve shelter manager & update volunteer coordinates
    await callApi(app, 'PATCH', `/api/v1/admin/users/${shelterMgr.data.user.userId}/status`, {
      token: adminToken,
      body: { approvalStatus: 'APPROVED' },
    });
    await callApi(app, 'PATCH', '/api/v1/auth/me', {
      token: vol1.data.accessToken,
      body: {
        volunteerProfile: {
          available: true,
          vehicleType: 'VAN',
          carryingCapacity: 500,
          maxTravelDistanceKm: 50,
          location: { lat: 28.628, lng: 77.218, address: 'Connaught Place' },
        },
      },
    });

    // Create and verify shelter
    const shelterRes = await callApi<ShelterEntity>(app, 'POST', '/api/v1/shelters', {
      token: shelterMgr.data.accessToken,
      body: {
        name: 'Hope Haven Shelter',
        location: { lat: 28.6415, lng: 77.2194, address: '105 Paharganj', city: 'New Delhi', state: 'Delhi', pinCode: '110055' },
        beneficiaryCount: 150,
        contactPhone: '+91-9811113333',
      },
    });
    await callApi(app, 'PATCH', `/api/v1/shelters/${shelterRes.data.shelterId}`, {
      token: adminToken,
      body: { verificationStatus: 'VERIFIED' },
    });

    // Shelter requests 70 blankets
    const reqRes = await callApi<RequirementEntity>(app, 'POST', '/api/v1/requirements', {
      token: shelterMgr.data.accessToken,
      body: {
        shelterId: shelterRes.data.shelterId,
        category: 'BLANKETS',
        requestedQty: 70,
        urgency: 'CRITICAL',
        requiredBy: new Date(Date.now() + 24 * 3600_000).toISOString(),
      },
    });
    expect(reqRes.status).toBe(201);

    // Donor registers 100 blankets with pickup coordinates
    const donRes = await callApi<DonationEntity>(app, 'POST', '/api/v1/donations', {
      token: donor.data.accessToken,
      body: {
        category: 'BLANKETS',
        quantity: 100,
        condition: 'NEW',
        description: '100 warm blankets',
        deliveryMethod: 'PICKUP',
        deliveryWorkflow: 'DIRECT_SHELTER_DELIVERY',
        pickupDetails: {
          contactName: 'Elena Vance',
          mobileNumber: '+91-9899998888',
          houseNumber: '24B',
          street: 'Lodhi Estate Lane',
          area: 'Lodhi Colony',
          city: 'New Delhi',
          district: 'South Delhi',
          state: 'Delhi',
          pinCode: '110003',
          completeAddress: '24B Lodhi Estate Lane, Lodhi Colony, New Delhi',
          lat: 28.5897,
          lng: 77.2249,
          preferredPickupDate: '2026-12-20',
          preferredPickupTimeSlot: '09:00 - 12:00',
        },
      },
    });
    expect(donRes.status).toBe(201);

    // Recommend matching allocations (donor-to-shelter partial allocation of 70)
    const recRes = await callApi<{ recommendations: Array<{ sourceType: string; destinationType: string; recommendedQty: number; destinationId: string; requirementId?: string }> }>(
      app,
      'POST',
      '/api/v1/allocations/recommend',
      { token: adminToken, body: { donationId: donRes.data.donationId } },
    );
    expect(recRes.status).toBe(200);
    const directRec = recRes.data.recommendations.find((r) => r.destinationType === 'SHELTER');
    expect(directRec?.recommendedQty).toBe(70);

    // Confirm 70 allocation + attempt concurrent double-allocation of another 70 (must not exceed 100 pledged / 70 outstanding)
    const [allocA, allocB] = await Promise.all([
      callApi<{ allocations: unknown[]; tasks: DeliveryTaskEntity[] }>(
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
                quantity: 70,
              },
            ],
            idempotencyKey: 'alloc-req-A',
          },
        },
      ),
      callApi(app, 'POST', '/api/v1/allocations/confirm', {
        token: adminToken,
        body: {
          allocations: [
            {
              sourceType: 'DONOR',
              donationId: donRes.data.donationId,
              destinationType: 'SHELTER',
              destinationId: shelterRes.data.shelterId,
              requirementId: reqRes.data.requirementId,
              quantity: 70,
            },
          ],
          idempotencyKey: 'alloc-req-B',
        },
      }),
    ]);

    const statuses = [allocA.status, allocB.status].sort();
    expect(statuses).toEqual([201, 409]);
    const succeededAlloc = allocA.status === 201 ? allocA.data : (allocB.data as typeof allocA.data);
    const task = succeededAlloc.tasks[0]!;

    // Scenario 21: Privacy before claim — nearby task redacts house number & phone
    const nearbyBefore = await callApi<{ items: DeliveryTaskEntity[] }>(
      app,
      'GET',
      '/api/v1/delivery-tasks/nearby',
      { token: vol1.data.accessToken, query: { lat: '28.628', lng: '77.218', maxDistanceKm: '50' } },
    );
    expect(nearbyBefore.status).toBe(200);
    const previewTask = nearbyBefore.data.items.find((t) => t.taskId === task.taskId)!;
    expect(previewTask.redacted).toBe(true);
    expect(previewTask.pickupLocation.address).not.toContain('24B Lodhi Estate');
    expect(previewTask.pickupContactPhone).toBeUndefined();

    // Scenario 11: Concurrent volunteer claims -> exactly ONE 200 and ONE 409 Conflict!
    const [claim1, claim2] = await Promise.all([
      callApi<DeliveryTaskEntity>(app, 'POST', `/api/v1/delivery-tasks/${task.taskId}/claim`, {
        token: vol1.data.accessToken,
        body: { expectedVersion: task.version },
      }),
      callApi<DeliveryTaskEntity>(app, 'POST', `/api/v1/delivery-tasks/${task.taskId}/claim`, {
        token: vol2.data.accessToken,
        body: { expectedVersion: task.version },
      }),
    ]);
    expect([claim1.status, claim2.status].sort()).toEqual([200, 409]);

    const winnerToken = claim1.status === 200 ? vol1.data.accessToken : vol2.data.accessToken;
    const loserToken = claim1.status === 200 ? vol2.data.accessToken : vol1.data.accessToken;

    // Winner now sees complete pickup address; loser cannot access task details
    const winnerTaskRes = await callApi<DeliveryTaskEntity>(app, 'GET', `/api/v1/delivery-tasks/${task.taskId}`, {
      token: winnerToken,
    });
    expect(winnerTaskRes.data.redacted).toBeFalsy();
    expect(winnerTaskRes.data.pickupLocation.address).toContain('24B Lodhi Estate');
    expect(winnerTaskRes.data.pickupContactPhone).toBe('+91-9899998888');

    const loserTaskRes = await callApi(app, 'GET', `/api/v1/delivery-tasks/${task.taskId}`, {
      token: loserToken,
    });
    expect(loserTaskRes.status).toBe(403);

    // Donor sees pickup OTP
    const donorView = await callApi<DonationEntity & { activePickupOtps?: Array<{ taskId: string; otp: string }> }>(
      app,
      'GET',
      `/api/v1/donations/${donRes.data.donationId}`,
      { token: donor.data.accessToken },
    );
    const pickupOtp = donorView.data.activePickupOtps?.[0]?.otp;
    expect(pickupOtp).toMatch(/^\d{6}$/);

    // Scenario 13: Invalid OTP rejected
    const badOtpRes = await callApi(app, 'POST', `/api/v1/delivery-tasks/${task.taskId}/verify-pickup`, {
      token: winnerToken,
      body: { otp: '000000', collectedQty: 70, condition: 'NEW' },
    });
    expect(badOtpRes.status).toBe(400);

    // Scenario 12 & 14: Valid pickup OTP succeeds with idempotency; second non-idempotent call rejected
    const pickupIdemp = 'pickup-verify-1';
    const goodPickup = await callApi<{ task: DeliveryTaskEntity; idempotentReplay: boolean }>(
      app,
      'POST',
      `/api/v1/delivery-tasks/${task.taskId}/verify-pickup`,
      {
        token: winnerToken,
        body: { otp: pickupOtp, collectedQty: 70, condition: 'NEW', idempotencyKey: pickupIdemp },
      },
    );
    expect(goodPickup.status).toBe(200);
    expect(goodPickup.data.task.status).toBe('PICKUP_VERIFIED');

    const replayPickup = await callApi<{ task: DeliveryTaskEntity }>(
      app,
      'POST',
      `/api/v1/delivery-tasks/${task.taskId}/verify-pickup`,
      {
        token: winnerToken,
        body: { otp: pickupOtp, collectedQty: 70, condition: 'NEW', idempotencyKey: pickupIdemp },
      },
    );
    expect(replayPickup.status).toBe(200);
    expect(replayPickup.data.task.version).toBe(goodPickup.data.task.version);

    const dupPickupNoKey = await callApi(app, 'POST', `/api/v1/delivery-tasks/${task.taskId}/verify-pickup`, {
      token: winnerToken,
      body: { otp: pickupOtp, collectedQty: 70, condition: 'NEW' },
    });
    expect(dupPickupNoKey.status).toBe(409);

    // Start delivery -> IN_TRANSIT
    const startRes = await callApi<DeliveryTaskEntity>(app, 'POST', `/api/v1/delivery-tasks/${task.taskId}/start`, {
      token: winnerToken,
    });
    expect(startRes.status).toBe(200);
    expect(startRes.data.status).toBe('IN_TRANSIT');

    // Volunteer cannot confirm final delivery without shelter verification (403)
    const volConfirmAttempt = await callApi(app, 'POST', `/api/v1/delivery-tasks/${task.taskId}/confirm-delivery`, {
      token: winnerToken,
      body: { receivedQty: 70 },
    });
    expect(volConfirmAttempt.status).toBe(403);

    // Shelter views delivery OTP and confirms receipt of 70 blankets
    const shelterTaskView = await callApi<DeliveryTaskEntity & { receiverDeliveryOtp?: string }>(
      app,
      'GET',
      `/api/v1/delivery-tasks/${task.taskId}`,
      { token: shelterMgr.data.accessToken },
    );
    const deliveryOtp = shelterTaskView.data.receiverDeliveryOtp;
    expect(deliveryOtp).toMatch(/^\d{6}$/);

    // Scenario 15 & 16: Delivery completion + duplicate prevention
    const delIdemp = 'del-confirm-1';
    const confirmRes = await callApi<{ task: DeliveryTaskEntity; idempotentReplay: boolean }>(
      app,
      'POST',
      `/api/v1/delivery-tasks/${task.taskId}/confirm-delivery`,
      {
        token: shelterMgr.data.accessToken,
        body: { receivedQty: 70, otp: deliveryOtp, deliveryRemarks: 'Received intact', idempotencyKey: delIdemp },
      },
    );
    expect(confirmRes.status).toBe(200);
    expect(confirmRes.data.task.status).toBe('COMPLETED');

    const dupConfirm = await callApi(app, 'POST', `/api/v1/delivery-tasks/${task.taskId}/confirm-delivery`, {
      token: shelterMgr.data.accessToken,
      body: { receivedQty: 70, otp: deliveryOtp, idempotencyKey: 'del-confirm-other' },
    });
    expect(dupConfirm.status).toBe(409);

    // Scenario 21: Completed task redacts donor address from volunteer again
    const completedVolView = await callApi<DeliveryTaskEntity>(app, 'GET', `/api/v1/delivery-tasks/${task.taskId}`, {
      token: winnerToken,
    });
    expect(completedVolView.data.redacted).toBe(true);
    expect(completedVolView.data.pickupContactPhone).toBeUndefined();

    // Verify 30 remaining blankets stay pledged, requirement is FULFILLED, donor notified, analytics match
    const finalDon = await callApi<DonationEntity>(app, 'GET', `/api/v1/donations/${donRes.data.donationId}`, {
      token: donor.data.accessToken,
    });
    expect(finalDon.data.quantity - finalDon.data.reservedPledgedQty).toBe(30);

    const reqList = await callApi<{ items: RequirementEntity[] }>(app, 'GET', '/api/v1/requirements', {
      token: shelterMgr.data.accessToken,
    });
    expect(reqList.data.items[0]?.status).toBe('FULFILLED');
    expect(reqList.data.items[0]?.deliveredQty).toBe(70);

    const notifs = await callApi<{ items: NotificationEntity[] }>(app, 'GET', '/api/v1/notifications', {
      token: donor.data.accessToken,
    });
    expect(notifs.data.items.some((n) => n.type === 'DONATION_DELIVERED')).toBe(true);

    // Scenario 22: Analytics matches DB exactly
    const summaryRes = await callApi<AnalyticsSummary>(app, 'GET', '/api/v1/analytics/summary', {
      token: adminToken,
    });
    expect(summaryRes.status).toBe(200);
    expect(summaryRes.data.totals.deliveredInventory).toBe(70);
    expect(summaryRes.data.totals.completedDeliveries).toBe(1);
    expect(summaryRes.data.totals.requirementFulfilmentPct).toBe(100);
  });

  it('Scenarios 1 & 17-20: Centre verification idempotency, inventory conservation, requirement updates/cancel, task cancellation, and reservation expiration', async () => {
    const donor = await registerUser(app, { email: 'd2@test.org', name: 'D2', role: 'DONOR' });
    const cm = await registerUser(app, { email: 'cm@test.org', name: 'CM', role: 'COLLECTION_MANAGER' });
    const sm = await registerUser(app, { email: 'sm@test.org', name: 'SM', role: 'SHELTER_MANAGER' });
    const vol = await registerUser(app, { email: 'v3@test.org', name: 'V3', role: 'VOLUNTEER' });

    await callApi(app, 'PATCH', `/api/v1/admin/users/${cm.data.user.userId}/status`, {
      token: adminToken,
      body: { approvalStatus: 'APPROVED' },
    });
    await callApi(app, 'PATCH', `/api/v1/admin/users/${sm.data.user.userId}/status`, {
      token: adminToken,
      body: { approvalStatus: 'APPROVED' },
    });

    const centreRes = await callApi<CollectionCentreEntity>(app, 'POST', '/api/v1/collection-centres', {
      token: cm.data.accessToken,
      body: {
        name: 'Central Hub',
        location: { lat: 28.669, lng: 77.228, address: '42 Civil Lines', city: 'Delhi', state: 'Delhi', pinCode: '110054' },
        operatingHours: '09-18',
        capacity: 1000,
        contactPhone: '+91-9800001111',
      },
    });
    await callApi(app, 'PATCH', `/api/v1/collection-centres/${centreRes.data.centreId}`, {
      token: adminToken,
      body: { verificationStatus: 'VERIFIED' },
    });

    const shelterRes = await callApi<ShelterEntity>(app, 'POST', '/api/v1/shelters', {
      token: sm.data.accessToken,
      body: {
        name: 'Sunrise Shelter',
        location: { lat: 28.582, lng: 77.234, address: '77 Nizamuddin', city: 'Delhi', state: 'Delhi', pinCode: '110013' },
        beneficiaryCount: 100,
        contactPhone: '+91-9800002222',
      },
    });
    await callApi(app, 'PATCH', `/api/v1/shelters/${shelterRes.data.shelterId}`, {
      token: adminToken,
      body: { verificationStatus: 'VERIFIED' },
    });

    // Drop-off donation to centre -> verify once + duplicate verify check
    const don = await callApi<DonationEntity>(app, 'POST', '/api/v1/donations', {
      token: donor.data.accessToken,
      body: {
        category: 'SWEATERS',
        quantity: 60,
        condition: 'LIKE_NEW',
        description: '60 wool sweaters',
        centreId: centreRes.data.centreId,
        deliveryMethod: 'DROP_OFF',
      },
    });
    const verify1 = await callApi(app, 'POST', `/api/v1/donations/${don.data.donationId}/verify`, {
      token: cm.data.accessToken,
      body: { action: 'VERIFY', verifiedQuantity: 60, idempotencyKey: 'ver-60' },
    });
    expect(verify1.status).toBe(200);
    const verify2 = await callApi(app, 'POST', `/api/v1/donations/${don.data.donationId}/verify`, {
      token: cm.data.accessToken,
      body: { action: 'VERIFY', verifiedQuantity: 60, idempotencyKey: 'ver-60-second' },
    });
    expect(verify2.status).toBe(409);

    // Check inventory = 60 available
    const inv1 = await callApi<{ items: InventoryEntity[] }>(app, 'GET', '/api/v1/inventory', {
      token: cm.data.accessToken,
      query: { centreId: centreRes.data.centreId },
    });
    expect(inv1.data.items[0]?.availableQty).toBe(60);

    // Shelter creates requirement of 40 sweaters -> reserve 40 -> volunteer claims and then cancels task (returns to AVAILABLE)
    const req = await callApi<RequirementEntity>(app, 'POST', '/api/v1/requirements', {
      token: sm.data.accessToken,
      body: {
        shelterId: shelterRes.data.shelterId,
        category: 'SWEATERS',
        requestedQty: 40,
        urgency: 'HIGH',
        requiredBy: new Date(Date.now() + 36 * 3600_000).toISOString(),
      },
    });

    const alloc = await callApi<{ allocations: Array<{ allocationId: string }>; tasks: DeliveryTaskEntity[] }>(
      app,
      'POST',
      '/api/v1/allocations/confirm',
      {
        token: cm.data.accessToken,
        body: {
          allocations: [
            {
              sourceType: 'COLLECTION_CENTRE',
              centreId: centreRes.data.centreId,
              destinationType: 'SHELTER',
              destinationId: shelterRes.data.shelterId,
              requirementId: req.data.requirementId,
              quantity: 40,
            },
          ],
          idempotencyKey: 'alloc-sw-40',
        },
      },
    );
    expect(alloc.status).toBe(201);
    const taskId = alloc.data.tasks[0]!.taskId;

    // Claim & cancel task -> returns to AVAILABLE
    await callApi(app, 'POST', `/api/v1/delivery-tasks/${taskId}/claim`, { token: vol.data.accessToken });
    const cancelledTask = await callApi<DeliveryTaskEntity>(app, 'POST', `/api/v1/delivery-tasks/${taskId}/cancel`, {
      token: vol.data.accessToken,
      body: { reason: 'Flat tire before pickup' },
    });
    expect(cancelledTask.status).toBe(200);
    expect(cancelledTask.data.status).toBe('AVAILABLE');

    // Scenario 18: Cancel requirement -> releases reserved inventory back to 60 available
    const reqCancel = await callApi<{ requirement: RequirementEntity; releasedQty: number }>(
      app,
      'POST',
      `/api/v1/requirements/${req.data.requirementId}/cancel`,
      {
        token: sm.data.accessToken,
        body: { reason: 'Received supplies locally' },
      },
    );
    expect(reqCancel.status).toBe(200);
    expect(reqCancel.data.requirement.status).toBe('CANCELLED');
    expect(reqCancel.data.releasedQty).toBe(40);

    const invAfterCancel = await callApi<{ items: InventoryEntity[] }>(app, 'GET', '/api/v1/inventory', {
      token: cm.data.accessToken,
      query: { centreId: centreRes.data.centreId },
    });
    const invRec = invAfterCancel.data.items[0]!;
    expect(invRec.availableQty).toBe(60);
    expect(invRec.reservedQty).toBe(0);
    expect(
      invRec.availableQty +
        invRec.reservedQty +
        invRec.inTransitQty +
        invRec.deliveredQty +
        invRec.damagedQty +
        invRec.lostQty,
    ).toBe(invRec.totalVerifiedQty);

    // Scenario 20: Reservation expiration cleanup releases stale allocation
    const req2 = await callApi<RequirementEntity>(app, 'POST', '/api/v1/requirements', {
      token: sm.data.accessToken,
      body: {
        shelterId: shelterRes.data.shelterId,
        category: 'SWEATERS',
        requestedQty: 20,
        urgency: 'MEDIUM',
        requiredBy: new Date(Date.now() + 36 * 3600_000).toISOString(),
      },
    });
    const alloc2 = await callApi<{ allocations: Array<{ allocationId: string }> }>(
      app,
      'POST',
      '/api/v1/allocations/confirm',
      {
        token: cm.data.accessToken,
        body: {
          allocations: [
            {
              sourceType: 'COLLECTION_CENTRE',
              centreId: centreRes.data.centreId,
              destinationType: 'SHELTER',
              destinationId: shelterRes.data.shelterId,
              requirementId: req2.data.requirementId,
              quantity: 20,
            },
          ],
          idempotencyKey: 'alloc-sw-20',
        },
      },
    );
    const alloc2Id = alloc2.data.allocations[0]!.allocationId;
    // Force expiry timestamp in store to test cleanup job
    const storedAlloc = await app.repo.getAllocation(alloc2Id);
    await app.repo.store.put(TABLE_NAMES.ALLOCATIONS, {
      ...app.repo.buildAllocationItem({
        ...storedAlloc!,
        reservationExpiresAt: new Date(Date.now() - 60_000).toISOString(),
      }),
    });

    const cleanupRes = await callApi<{ checked: number; released: number }>(
      app,
      'POST',
      '/api/v1/admin/cleanup-reservations',
      { token: adminToken },
    );
    expect(cleanupRes.status).toBe(200);
    expect(cleanupRes.data.released).toBe(1);

    const invAfterExpiry = await callApi<{ items: InventoryEntity[] }>(app, 'GET', '/api/v1/inventory', {
      token: cm.data.accessToken,
      query: { centreId: centreRes.data.centreId },
    });
    expect(invAfterExpiry.data.items[0]?.availableQty).toBe(60);
    expect(invAfterExpiry.data.items[0]?.reservedQty).toBe(0);
  });

  it('Production Hardening: Admin password recovery, login rate limiting, and fail-safe prod env checks', async () => {
    const donor = await registerUser(app, {
      email: 'recovery@donor.org',
      name: 'Recovery Donor',
      role: 'DONOR',
    });

    // Admin resets user password and revokes prior sessions
    const resetRes = await callApi(app, 'POST', `/api/v1/admin/users/${donor.data.user.userId}/reset-password`, {
      token: adminToken,
      body: { newPassword: 'NewStrongPassword123', reason: 'Account recovery test' },
    });
    expect(resetRes.status).toBe(200);

    // Old session revoked
    const oldSessionMe = await callApi(app, 'GET', '/api/v1/auth/me', { token: donor.data.accessToken });
    expect(oldSessionMe.status).toBe(401);

    // Login succeeds with new password
    const newLogin = await callApi(app, 'POST', '/api/v1/auth/login', {
      body: { email: 'recovery@donor.org', password: 'NewStrongPassword123' },
    });
    expect(newLogin.status).toBe(200);

    // Brute-force login rate limiter blocks excessive failures with 429
    let got429 = false;
    for (let i = 0; i < 12; i++) {
      const attempt = await callApi(app, 'POST', '/api/v1/auth/login', {
        body: { email: 'bruteforce@donor.org', password: 'WrongPassword1!' },
      });
      if (attempt.status === 429) {
        got429 = true;
        break;
      }
    }
    expect(got429).toBe(true);

    // Production config fails safely if secrets or STORAGE_MODE=aws are missing
    const prevNodeEnv = process.env.NODE_ENV;
    const prevStorage = process.env.STORAGE_MODE;
    try {
      process.env.NODE_ENV = 'production';
      process.env.STORAGE_MODE = 'local';
      resetConfigForTest();
      expect(() => getConfig()).toThrow(/STORAGE_MODE=aws/i);
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
      process.env.STORAGE_MODE = prevStorage;
      resetConfigForTest();
    }
  });
});
