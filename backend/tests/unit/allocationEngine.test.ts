import { describe, expect, it } from 'vitest';
import {
  computePriorityScore,
  generatePriorityRecommendations,
  haversineKm,
  orderStopsNearestNeighbor,
} from '../../src/algorithms/allocationEngine.js';
import {
  AllocationWeights,
  CollectionCentreEntity,
  DonationEntity,
  InventoryEntity,
  RequirementEntity,
  UserEntity,
} from '../../src/types/domain.js';

describe('Allocation Engine & Haversine Unit Tests', () => {
  const weights: AllocationWeights = {
    urgency: 0.4,
    unmetDemand: 0.3,
    proximity: 0.2,
    waitingTime: 0.1,
    version: 1,
  };

  it('computes Haversine straight-line distance accurately using 6371 km Earth radius', () => {
    // Connaught Place (28.628, 77.218) to Paharganj (28.6415, 77.2194) -> ~1.51 km
    const dist = haversineKm(28.628, 77.218, 28.6415, 77.2194);
    expect(dist).toBeGreaterThan(1.3);
    expect(dist).toBeLessThan(1.7);
    expect(haversineKm(28.6, 77.2, 28.6, 77.2)).toBe(0);
  });

  it('computes normalized 0..100 priority score using Urgency, Unmet Demand, Proximity, Waiting Time', () => {
    const now = Date.now();
    const req: RequirementEntity = {
      requirementId: 'req_1',
      shelterId: 'shl_1',
      shelterName: 'Hope Haven',
      category: 'BLANKETS',
      requestedQty: 100,
      reservedQty: 0,
      deliveredQty: 0,
      outstandingQty: 100,
      beneficiaryCount: 200,
      urgency: 'CRITICAL',
      requiredBy: new Date(now + 12 * 3600_000).toISOString(),
      lat: 28.6415,
      lng: 77.2194,
      locationAddress: '105 Paharganj Shelter Lane',
      status: 'OPEN',
      version: 1,
      createdAt: new Date(now - 36 * 3600_000).toISOString(),
      updatedAt: new Date(now).toISOString(),
    };

    const { priorityScore, breakdown } = computePriorityScore({
      requirement: req,
      distanceKm: 10,
      weights,
      nowMs: now,
    });

    expect(priorityScore).toBeGreaterThan(80);
    expect(priorityScore).toBeLessThanOrEqual(100);
    expect(breakdown.urgencyScore).toBe(100);
    expect(breakdown.unmetDemandScore).toBe(100);
    expect(breakdown.proximityScore).toBe(90);
    expect(breakdown.waitingTimeScore).toBe(50);
  });

  it('prefers direct donor-to-shelter allocation, supports partial fulfilment, and falls back to nearest centre', () => {
    const now = new Date().toISOString();
    const due = new Date(Date.now() + 48 * 3600_000).toISOString();

    const centres = new Map<string, CollectionCentreEntity>([
      [
        'ctr_1',
        {
          centreId: 'ctr_1',
          managerId: 'm1',
          name: 'Northside Hub',
          location: { lat: 28.6692, lng: 77.2289, address: '42 Civil Lines' },
          operatingHours: '08:00 - 20:00',
          capacity: 1000,
          contactPhone: '+91-9800000001',
          verificationStatus: 'VERIFIED',
          createdAt: now,
          updatedAt: now,
          version: 1,
        },
      ],
    ]);

    const donations: DonationEntity[] = [
      {
        donationId: 'don_direct_100',
        donorId: 'donor_1',
        donorName: 'Elena Vance',
        category: 'BLANKETS',
        quantity: 100,
        reservedPledgedQty: 0,
        collectedQty: 0,
        verifiedQuantity: 0,
        condition: 'NEW',
        description: 'Thermal wool blankets',
        deliveryMethod: 'PICKUP',
        deliveryWorkflow: 'DIRECT_SHELTER_DELIVERY',
        pickupDetails: {
          contactName: 'Elena',
          mobileNumber: '+91-9800000011',
          houseNumber: '24B',
          street: 'Lodhi Estate',
          area: 'Lodhi Colony',
          city: 'New Delhi',
          district: 'South Delhi',
          state: 'Delhi',
          pinCode: '110003',
          completeAddress: '24B Lodhi Estate, New Delhi',
          lat: 28.5897,
          lng: 77.2249,
          preferredPickupDate: '2026-12-20',
          preferredPickupTimeSlot: '09:00 - 12:00',
        },
        status: 'SUBMITTED',
        acknowledgementCode: 'ACK-001',
        createdAt: now,
        updatedAt: now,
        version: 1,
      },
    ];

    const requirements: RequirementEntity[] = [
      {
        requirementId: 'req_70',
        shelterId: 'shl_hope',
        shelterName: 'Hope Haven Night Shelter',
        category: 'BLANKETS',
        requestedQty: 70,
        reservedQty: 0,
        deliveredQty: 0,
        outstandingQty: 70,
        beneficiaryCount: 150,
        urgency: 'CRITICAL',
        requiredBy: due,
        lat: 28.6415,
        lng: 77.2194,
        locationAddress: '105 Paharganj',
        status: 'OPEN',
        version: 1,
        createdAt: now,
        updatedAt: now,
      },
    ];

    const inventories: InventoryEntity[] = [];
    const volunteers: UserEntity[] = [
      {
        userId: 'vol_1',
        email: 'vol@blanketrun.org',
        name: 'Devon',
        role: 'VOLUNTEER',
        approvalStatus: 'APPROVED',
        passwordHash: 'hash',
        volunteerProfile: {
          available: true,
          vehicleType: 'VAN',
          carryingCapacity: 500,
          location: { lat: 28.628, lng: 77.218 },
        },
        createdAt: now,
        updatedAt: now,
        version: 1,
      },
    ];

    const recs = generatePriorityRecommendations({
      donations,
      requirements,
      inventories,
      centres,
      volunteers,
      weights,
    });

    const shelterRec = recs.find((r) => r.destinationType === 'SHELTER');
    const centreFallback = recs.find((r) => r.destinationType === 'COLLECTION_CENTRE');

    expect(shelterRec).toBeDefined();
    expect(shelterRec?.sourceType).toBe('DONOR');
    expect(shelterRec?.recommendedQty).toBe(70);
    expect(shelterRec?.nearestVolunteerId).toBe('vol_1');

    // Remaining 30 blankets are recommended for nearest collection centre storage
    expect(centreFallback).toBeDefined();
    expect(centreFallback?.recommendedQty).toBe(30);
    expect(centreFallback?.destinationId).toBe('ctr_1');
  });

  it('orders multi-stop deliveries using nearest-neighbor straight-line heuristic', () => {
    const stops = [
      { id: 'far', lat: 28.75, lng: 77.3 },
      { id: 'near', lat: 28.63, lng: 77.22 },
      { id: 'mid', lat: 28.67, lng: 77.25 },
    ];
    const ordered = orderStopsNearestNeighbor(28.628, 77.218, stops);
    expect(ordered.map((o) => o.stop.id)).toEqual(['near', 'mid', 'far']);
  });
});
