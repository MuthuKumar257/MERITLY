import { BlanketRunRepository } from '../repositories/blanketRunRepository.js';
import {
  CollectionCentreEntity,
  DeliveryTaskEntity,
  DonationEntity,
  InventoryEntity,
  ITEM_CATEGORIES,
  ItemCategory,
  RequirementEntity,
  ShelterEntity,
  UserEntity,
} from '../types/domain.js';

export interface AnalyticsSummary {
  totals: {
    totalRegisteredDonors: number;
    totalVolunteers: number;
    activeShelters: number;
    activeCollectionCentres: number;
    totalPledgedDonations: number;
    totalVerifiedDonations: number;
    pledgedItemsRemaining: number;
    availableInventory: number;
    reservedInventory: number;
    inTransitInventory: number;
    deliveredInventory: number;
    damagedInventory: number;
    lostInventory: number;
    pendingPickupTasks: number;
    completedDeliveries: number;
    outstandingRequirements: number;
    requirementFulfilmentPct: number;
  };
  categoryDistribution: Array<{
    category: ItemCategory;
    pledgedQty: number;
    verifiedQty: number;
    availableQty: number;
    deliveredQty: number;
  }>;
  volunteerPerformance: Array<{
    volunteerId: string;
    volunteerName: string;
    completedTasks: number;
    deliveredItems: number;
  }>;
  collectionCentrePerformance: Array<{
    centreId: string;
    centreName: string;
    availableQty: number;
    reservedQty: number;
    inTransitQty: number;
    deliveredQty: number;
    totalVerifiedQty: number;
  }>;
  unfulfilledRequirements: RequirementEntity[];
  generatedAt: string;
}

async function fetchAllPages<T>(
  fetcher: (cursor?: string) => Promise<{ items: T[]; nextCursor: string | null }>,
): Promise<T[]> {
  const all: T[] = [];
  let cursor: string | undefined;
  do {
    const page = await fetcher(cursor);
    all.push(...page.items);
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return all;
}

export class AnalyticsService {
  constructor(private readonly repo: BlanketRunRepository) {}

  async getSummary(filters: {
    category?: ItemCategory;
    centreId?: string;
    shelterId?: string;
  }): Promise<AnalyticsSummary> {
    const [donations, inventories, centres, shelters, donors, volunteers, requirements, tasks] = await Promise.all([
      fetchAllPages<DonationEntity>((c) => this.repo.listDonations({ centreId: filters.centreId, limit: 100, cursor: c })),
      fetchAllPages<InventoryEntity>((c) =>
        this.repo.listInventory({ centreId: filters.centreId, category: filters.category, limit: 100, cursor: c }),
      ),
      fetchAllPages<CollectionCentreEntity>((c) => this.repo.listCollectionCentres(100, c)),
      fetchAllPages<ShelterEntity>((c) => this.repo.listShelters(100, c)),
      fetchAllPages<UserEntity>((c) => this.repo.listUsers(100, c, 'DONOR')),
      fetchAllPages<UserEntity>((c) => this.repo.listUsers(100, c, 'VOLUNTEER')),
      fetchAllPages<RequirementEntity>((c) =>
        this.repo.listRequirements({ shelterId: filters.shelterId, limit: 100, cursor: c }),
      ),
      fetchAllPages<DeliveryTaskEntity>((c) => this.repo.listDeliveryTasks({ limit: 100, cursor: c })),
    ]);

    const filteredDonations = donations.filter(
      (d) =>
        (!filters.category || d.category === filters.category) &&
        (!filters.centreId || d.centreId === filters.centreId),
    );
    const filteredReqs = requirements.filter(
      (r) =>
        (!filters.category || r.category === filters.category) &&
        (!filters.shelterId || r.shelterId === filters.shelterId),
    );
    const filteredTasks = tasks.filter(
      (t) =>
        (!filters.category || t.category === filters.category) &&
        (!filters.centreId || t.centreId === filters.centreId) &&
        (!filters.shelterId || t.shelterId === filters.shelterId),
    );
    const filteredInv = inventories.filter(
      (i) =>
        (!filters.category || i.category === filters.category) &&
        (!filters.centreId || i.centreId === filters.centreId),
    );

    let availableInventory = 0;
    let reservedInventory = 0;
    let inTransitInventory = 0;
    let deliveredInventory = 0;
    let damagedInventory = 0;
    let lostInventory = 0;

    for (const inv of filteredInv) {
      availableInventory += inv.availableQty;
      reservedInventory += inv.reservedQty;
      inTransitInventory += inv.inTransitQty;
      deliveredInventory += inv.deliveredQty;
      damagedInventory += inv.damagedQty;
      lostInventory += inv.lostQty;
    }

    const pledgedItemsRemaining = filteredDonations
      .filter((d) => ['SUBMITTED', 'ACCEPTED', 'RECEIVED', 'ALLOCATED'].includes(d.status))
      .reduce((s, d) => s + Math.max(0, d.quantity - d.collectedQty), 0);

    const totalRequested = filteredReqs
      .filter((r) => r.status !== 'CANCELLED')
      .reduce((sum, r) => sum + r.requestedQty, 0);
    const totalReqDelivered = filteredReqs
      .filter((r) => r.status !== 'CANCELLED')
      .reduce((sum, r) => sum + r.deliveredQty, 0);
    const requirementFulfilmentPct =
      totalRequested > 0 ? Math.round((totalReqDelivered / totalRequested) * 10000) / 100 : 0;

    const pendingPickupTasks = filteredTasks.filter((t) =>
      ['AVAILABLE', 'CLAIMED', 'PICKUP_SCHEDULED'].includes(t.status),
    ).length;
    const completedDeliveries = filteredTasks.filter((t) => t.status === 'COMPLETED').length;

    const categoryDistribution = ITEM_CATEGORIES.map((cat) => {
      const catDonations = filteredDonations.filter((d) => d.category === cat);
      const catInvs = filteredInv.filter((i) => i.category === cat);
      return {
        category: cat,
        pledgedQty: catDonations.reduce((s, d) => s + d.quantity, 0),
        verifiedQty: catInvs.reduce((s, i) => s + i.totalVerifiedQty, 0),
        availableQty: catInvs.reduce((s, i) => s + i.availableQty, 0),
        deliveredQty: catInvs.reduce((s, i) => s + i.deliveredQty, 0),
      };
    }).filter((c) => !filters.category || c.category === filters.category);

    const volPerfMap = new Map<string, { volunteerId: string; volunteerName: string; completedTasks: number; deliveredItems: number }>();
    for (const t of filteredTasks) {
      if ((t.status === 'COMPLETED' || t.status === 'DISPUTED') && t.volunteerId) {
        const entry = volPerfMap.get(t.volunteerId) ?? {
          volunteerId: t.volunteerId,
          volunteerName: t.volunteerName ?? t.volunteerId,
          completedTasks: 0,
          deliveredItems: 0,
        };
        entry.completedTasks += 1;
        entry.deliveredItems += t.deliveredQty;
        volPerfMap.set(t.volunteerId, entry);
      }
    }

    const centreMap = new Map(centres.map((c) => [c.centreId, c]));
    const centrePerfMap = new Map<
      string,
      {
        centreId: string;
        centreName: string;
        availableQty: number;
        reservedQty: number;
        inTransitQty: number;
        deliveredQty: number;
        totalVerifiedQty: number;
      }
    >();

    for (const inv of filteredInv) {
      if (inv.centreId.startsWith('DIRECT_')) continue;
      const existing = centrePerfMap.get(inv.centreId) ?? {
        centreId: inv.centreId,
        centreName: centreMap.get(inv.centreId)?.name ?? inv.centreId,
        availableQty: 0,
        reservedQty: 0,
        inTransitQty: 0,
        deliveredQty: 0,
        totalVerifiedQty: 0,
      };
      existing.availableQty += inv.availableQty;
      existing.reservedQty += inv.reservedQty;
      existing.inTransitQty += inv.inTransitQty;
      existing.deliveredQty += inv.deliveredQty;
      existing.totalVerifiedQty += inv.totalVerifiedQty;
      centrePerfMap.set(inv.centreId, existing);
    }

    const unfulfilledRequirements = filteredReqs.filter(
      (r) => r.outstandingQty > 0 && !['CANCELLED', 'FULFILLED', 'EXPIRED'].includes(r.status),
    );

    return {
      totals: {
        totalRegisteredDonors: donors.length,
        totalVolunteers: volunteers.filter((v) => v.approvalStatus === 'APPROVED').length,
        activeShelters: shelters.filter((s) => s.verificationStatus === 'VERIFIED').length,
        activeCollectionCentres: centres.filter((c) => c.verificationStatus === 'VERIFIED').length,
        totalPledgedDonations: filteredDonations.length,
        totalVerifiedDonations: filteredDonations.filter((d) =>
          ['VERIFIED', 'ALLOCATED', 'DELIVERED'].includes(d.status),
        ).length,
        pledgedItemsRemaining,
        availableInventory,
        reservedInventory,
        inTransitInventory,
        deliveredInventory,
        damagedInventory,
        lostInventory,
        pendingPickupTasks,
        completedDeliveries,
        outstandingRequirements: unfulfilledRequirements.length,
        requirementFulfilmentPct,
      },
      categoryDistribution,
      volunteerPerformance: Array.from(volPerfMap.values()),
      collectionCentrePerformance: Array.from(centrePerfMap.values()),
      unfulfilledRequirements,
      generatedAt: new Date().toISOString(),
    };
  }
}
