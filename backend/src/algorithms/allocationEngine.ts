import {
  AllocationWeights,
  CollectionCentreEntity,
  DonationEntity,
  InventoryEntity,
  RequirementEntity,
  ScoreBreakdown,
  UrgencyLevel,
  UserEntity,
} from '../types/domain.js';

export interface AllocationRecommendation {
  sourceType: 'DONOR' | 'COLLECTION_CENTRE';
  donationId?: string;
  centreId?: string;
  centreName: string;
  destinationType: 'SHELTER' | 'COLLECTION_CENTRE';
  destinationId: string;
  destinationName: string;
  requirementId?: string;
  category: RequirementEntity['category'];
  recommendedQty: number;
  priorityScore: number;
  scoreBreakdown: ScoreBreakdown;
  nearestVolunteerId?: string;
  nearestVolunteerName?: string;
  volunteerToPickupKm?: number;
  explanation: string;
}

const EARTH_RADIUS_KM = 6371;

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(EARTH_RADIUS_KM * c * 100) / 100;
}

export function normalizeUrgency(urgency: UrgencyLevel, requiredByIso: string, nowMs = Date.now()): number {
  const baseMap: Record<UrgencyLevel, number> = {
    CRITICAL: 92,
    HIGH: 74,
    MEDIUM: 50,
    LOW: 25,
  };
  const base = baseMap[urgency];
  const dueMs = Date.parse(requiredByIso);
  if (Number.isNaN(dueMs)) return base;
  const hoursRemaining = (dueMs - nowMs) / (1000 * 60 * 60);
  if (hoursRemaining <= 24) return Math.min(100, base + 8);
  if (hoursRemaining <= 72) return Math.min(100, base + 4);
  return base;
}

export function normalizeUnmetDemand(req: RequirementEntity): number {
  if (req.requestedQty <= 0) return 0;
  const unmetRatio = req.outstandingQty / req.requestedQty;
  const beneficiaryScale = Math.min(1, req.beneficiaryCount / 200);
  const raw = unmetRatio * 80 + beneficiaryScale * 20;
  return Math.round(Math.max(0, Math.min(100, raw)) * 100) / 100;
}

export function normalizeProximity(distanceKm: number | null): number {
  if (distanceKm === null) return 50; // Neutral score when coordinates are absent
  const score = Math.max(0, 100 - distanceKm);
  return Math.round(Math.min(100, score) * 100) / 100;
}

export function normalizeWaitingTime(createdAtIso: string, nowMs = Date.now()): number {
  const createdMs = Date.parse(createdAtIso);
  if (Number.isNaN(createdMs)) return 0;
  const hoursWaiting = Math.max(0, (nowMs - createdMs) / (1000 * 60 * 60));
  // Saturates at 100 after 72 hours waiting
  return Math.round(Math.min(100, (hoursWaiting / 72) * 100) * 100) / 100;
}

export function computePriorityScore(params: {
  requirement: RequirementEntity;
  distanceKm: number | null;
  weights: AllocationWeights;
  nowMs?: number;
}): { priorityScore: number; breakdown: ScoreBreakdown } {
  const urgencyScore = normalizeUrgency(params.requirement.urgency, params.requirement.requiredBy, params.nowMs);
  const unmetDemandScore = normalizeUnmetDemand(params.requirement);
  const proximityScore = normalizeProximity(params.distanceKm);
  const waitingTimeScore = normalizeWaitingTime(params.requirement.createdAt, params.nowMs);

  const weighted =
    params.weights.urgency * urgencyScore +
    params.weights.unmetDemand * unmetDemandScore +
    params.weights.proximity * proximityScore +
    params.weights.waitingTime * waitingTimeScore;

  const priorityScore = Math.round(Math.max(0, Math.min(100, weighted)) * 100) / 100;

  return {
    priorityScore,
    breakdown: {
      urgencyScore,
      unmetDemandScore,
      proximityScore,
      waitingTimeScore,
      weights: {
        urgency: params.weights.urgency,
        unmetDemand: params.weights.unmetDemand,
        proximity: params.weights.proximity,
        waitingTime: params.weights.waitingTime,
      },
      estimatedStraightLineKm: params.distanceKm ?? 0,
    },
  };
}

/**
 * Nearest-neighbor ordering for multiple destinations using straight-line Haversine distance.
 */
export function orderStopsNearestNeighbor<T extends { lat?: number; lng?: number }>(
  startLat: number,
  startLng: number,
  stops: T[],
): Array<{ stop: T; estimatedStraightLineKm: number }> {
  const remaining = [...stops];
  const ordered: Array<{ stop: T; estimatedStraightLineKm: number }> = [];
  let curLat = startLat;
  let curLng = startLng;

  while (remaining.length > 0) {
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const s = remaining[i]!;
      const d =
        s.lat !== undefined && s.lng !== undefined ? haversineKm(curLat, curLng, s.lat, s.lng) : 9999;
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    const chosen = remaining.splice(bestIdx, 1)[0]!;
    ordered.push({ stop: chosen, estimatedStraightLineKm: bestDist === 9999 ? 0 : bestDist });
    if (chosen.lat !== undefined && chosen.lng !== undefined) {
      curLat = chosen.lat;
      curLng = chosen.lng;
    }
  }
  return ordered;
}

export function generatePriorityRecommendations(params: {
  donations: DonationEntity[];
  requirements: RequirementEntity[];
  inventories: InventoryEntity[];
  centres: Map<string, CollectionCentreEntity>;
  volunteers: UserEntity[];
  weights: AllocationWeights;
}): AllocationRecommendation[] {
  const activeReqs = params.requirements.filter(
    (r) =>
      r.outstandingQty > 0 &&
      (r.status === 'OPEN' || r.status === 'PARTIALLY_ALLOCATED' || r.status === 'PARTIALLY_FULFILLED'),
  );

  // Track remaining supply from verified centre inventories AND eligible doorstep donations
  const centreAvail = new Map<string, number>();
  for (const inv of params.inventories) {
    if (inv.availableQty > 0 && params.centres.get(inv.centreId)?.verificationStatus === 'VERIFIED') {
      centreAvail.set(`${inv.centreId}#${inv.category}`, inv.availableQty);
    }
  }

  const pledgedAvail = new Map<string, number>();
  const eligibleDonations = params.donations.filter(
    (d) =>
      d.deliveryMethod === 'PICKUP' &&
      (d.status === 'SUBMITTED' || d.status === 'ALLOCATED') &&
      d.quantity - d.reservedPledgedQty > 0,
  );
  for (const d of eligibleDonations) {
    pledgedAvail.set(d.donationId, d.quantity - d.reservedPledgedQty);
  }

  const activeVols = params.volunteers.filter(
    (v) => v.approvalStatus === 'APPROVED' && (v.volunteerProfile?.available ?? true),
  );

  const reqDemand = new Map<string, number>(activeReqs.map((r) => [r.requirementId, r.outstandingQty]));

  // Sort requirements by baseline priority descending
  const sortedReqs = [...activeReqs]
    .map((req) => ({
      req,
      baseScore: computePriorityScore({ requirement: req, distanceKm: 0, weights: params.weights }).priorityScore,
    }))
    .sort((a, b) => b.baseScore - a.baseScore || a.req.requiredBy.localeCompare(b.req.requiredBy));

  const recommendations: AllocationRecommendation[] = [];

  for (const { req } of sortedReqs) {
    let demandLeft = reqDemand.get(req.requirementId) ?? 0;
    if (demandLeft <= 0) continue;

    // 1. Prefer direct Donor -> Volunteer -> Shelter when matching pledged donation & suitable volunteer exist
    const donorCandidates: Array<{
      donation: DonationEntity;
      distKm: number | null;
      score: number;
      breakdown: ScoreBreakdown;
      vol?: { userId: string; name: string; distKm: number };
    }> = [];

    for (const d of eligibleDonations) {
      if (d.category !== req.category) continue;
      const avail = pledgedAvail.get(d.donationId) ?? 0;
      if (avail <= 0) continue;

      const pLat = d.pickupDetails?.lat;
      const pLng = d.pickupDetails?.lng;
      const distKm =
        pLat !== undefined && pLng !== undefined ? haversineKm(pLat, pLng, req.lat, req.lng) : null;

      let bestVol: { userId: string; name: string; distKm: number } | undefined;
      for (const v of activeVols) {
        const cap = v.volunteerProfile?.carryingCapacity ?? 250;
        const maxDist = v.volunteerProfile?.maxTravelDistanceKm ?? 100;
        const vLoc = v.volunteerProfile?.location;
        const vDist =
          vLoc &&
          vLoc.lat !== undefined &&
          vLoc.lng !== undefined &&
          pLat !== undefined &&
          pLng !== undefined
            ? haversineKm(vLoc.lat, vLoc.lng, pLat, pLng)
            : 0;
        if (vDist <= maxDist && cap >= 1) {
          if (!bestVol || vDist < bestVol.distKm) {
            bestVol = { userId: v.userId, name: v.name, distKm: vDist };
          }
        }
      }

      if (activeVols.length > 0 && !bestVol) continue;

      const { priorityScore, breakdown } = computePriorityScore({
        requirement: req,
        distanceKm: distKm,
        weights: params.weights,
      });
      donorCandidates.push({ donation: d, distKm, score: priorityScore, breakdown, vol: bestVol });
    }

    donorCandidates.sort((a, b) => b.score - a.score);

    for (const dc of donorCandidates) {
      if (demandLeft <= 0) break;
      const avail = pledgedAvail.get(dc.donation.donationId) ?? 0;
      if (avail <= 0) continue;

      const qty = Math.min(demandLeft, avail);
      pledgedAvail.set(dc.donation.donationId, avail - qty);
      demandLeft -= qty;
      reqDemand.set(req.requirementId, demandLeft);

      const area = dc.donation.pickupDetails?.area ?? 'Donor Pickup';
      recommendations.push({
        sourceType: 'DONOR',
        donationId: dc.donation.donationId,
        centreName: `Doorstep (${area})`,
        destinationType: 'SHELTER',
        destinationId: req.shelterId,
        destinationName: req.shelterName,
        requirementId: req.requirementId,
        category: req.category,
        recommendedQty: qty,
        priorityScore: dc.score,
        scoreBreakdown: dc.breakdown,
        nearestVolunteerId: dc.vol?.userId,
        nearestVolunteerName: dc.vol?.name,
        volunteerToPickupKm: dc.vol?.distKm,
        explanation:
          `Direct Donor-to-Shelter: ${qty} ${req.category} from ${area} → ${req.shelterName} ` +
          `(Priority ${dc.score.toFixed(1)}/100: Urgency ${dc.breakdown.urgencyScore.toFixed(0)}, ` +
          `Unmet ${dc.breakdown.unmetDemandScore.toFixed(0)}, Proximity ${dc.breakdown.proximityScore.toFixed(0)}, ` +
          `Wait ${dc.breakdown.waitingTimeScore.toFixed(0)}; Est. straight-line ${dc.breakdown.estimatedStraightLineKm} km).`,
      });
    }

    // 2. Fulfill remaining demand from verified Collection Centres
    if (demandLeft > 0) {
      const centreCandidates: Array<{
        centre: CollectionCentreEntity;
        key: string;
        distKm: number | null;
        score: number;
        breakdown: ScoreBreakdown;
      }> = [];

      for (const centre of params.centres.values()) {
        if (centre.verificationStatus !== 'VERIFIED') continue;
        const key = `${centre.centreId}#${req.category}`;
        const stock = centreAvail.get(key) ?? 0;
        if (stock <= 0) continue;

        const distKm =
          centre.location.lat !== undefined && centre.location.lng !== undefined
            ? haversineKm(centre.location.lat, centre.location.lng, req.lat, req.lng)
            : null;
        const { priorityScore, breakdown } = computePriorityScore({
          requirement: req,
          distanceKm: distKm,
          weights: params.weights,
        });
        centreCandidates.push({ centre, key, distKm, score: priorityScore, breakdown });
      }

      centreCandidates.sort((a, b) => b.score - a.score);

      for (const cc of centreCandidates) {
        if (demandLeft <= 0) break;
        const stock = centreAvail.get(cc.key) ?? 0;
        if (stock <= 0) continue;

        const qty = Math.min(demandLeft, stock);
        centreAvail.set(cc.key, stock - qty);
        demandLeft -= qty;
        reqDemand.set(req.requirementId, demandLeft);

        recommendations.push({
          sourceType: 'COLLECTION_CENTRE',
          centreId: cc.centre.centreId,
          centreName: cc.centre.name,
          destinationType: 'SHELTER',
          destinationId: req.shelterId,
          destinationName: req.shelterName,
          requirementId: req.requirementId,
          category: req.category,
          recommendedQty: qty,
          priorityScore: cc.score,
          scoreBreakdown: cc.breakdown,
          explanation:
            `Centre-to-Shelter: ${qty} ${req.category} from ${cc.centre.name} → ${req.shelterName} ` +
            `(Priority ${cc.score.toFixed(1)}/100; Est. straight-line ${cc.breakdown.estimatedStraightLineKm} km).`,
        });
      }
    }
  }

  // 3. Route unmatched pledged doorstep donations to nearest verified Collection Centre
  for (const d of eligibleDonations) {
    const leftover = pledgedAvail.get(d.donationId) ?? 0;
    if (leftover <= 0) continue;

    const verifiedCentres = Array.from(params.centres.values()).filter(
      (c) => c.verificationStatus === 'VERIFIED',
    );
    if (verifiedCentres.length === 0) continue;

    const pLat = d.pickupDetails?.lat;
    const pLng = d.pickupDetails?.lng;
    const preferred = d.centreId ? params.centres.get(d.centreId) : undefined;
    const sortedCentres = [...verifiedCentres].sort((a, b) => {
      const da =
        pLat !== undefined && pLng !== undefined && a.location.lat !== undefined && a.location.lng !== undefined
          ? haversineKm(pLat, pLng, a.location.lat, a.location.lng)
          : 9999;
      const db =
        pLat !== undefined && pLng !== undefined && b.location.lat !== undefined && b.location.lng !== undefined
          ? haversineKm(pLat, pLng, b.location.lat, b.location.lng)
          : 9999;
      return da - db;
    });
    const target = preferred ?? sortedCentres[0]!;
    const distKm =
      pLat !== undefined && pLng !== undefined && target.location.lat !== undefined && target.location.lng !== undefined
        ? haversineKm(pLat, pLng, target.location.lat, target.location.lng)
        : 0;

    recommendations.push({
      sourceType: 'DONOR',
      donationId: d.donationId,
      centreId: target.centreId,
      centreName: `Doorstep (${d.pickupDetails?.area ?? 'Donor'})`,
      destinationType: 'COLLECTION_CENTRE',
      destinationId: target.centreId,
      destinationName: target.name,
      category: d.category,
      recommendedQty: leftover,
      priorityScore: 45,
      scoreBreakdown: {
        urgencyScore: 45,
        unmetDemandScore: 45,
        proximityScore: normalizeProximity(distKm),
        waitingTimeScore: normalizeWaitingTime(d.createdAt),
        weights: params.weights,
        estimatedStraightLineKm: distKm,
      },
      explanation: `No matching shelter requirement; route ${leftover} ${d.category} to nearest verified centre ${target.name} (Est. straight-line ${distKm} km).`,
    });
  }

  return recommendations;
}
