import { Donation, ITEM_CATEGORY_LABELS } from '../types/api';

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
    for (let i = 0; i < remaining.length; i += 1) {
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

export function buildGoogleMapsDirectionsUrl(params: {
  origin?: { lat?: number; lng?: number; address?: string };
  destination: { lat?: number; lng?: number; address?: string };
  waypoints?: Array<{ lat?: number; lng?: number; address?: string }>;
}): string {
  const fmt = (loc: { lat?: number; lng?: number; address?: string }) =>
    loc.lat !== undefined && loc.lng !== undefined ? `${loc.lat},${loc.lng}` : loc.address ?? '';

  const q = new URLSearchParams({
    api: '1',
    destination: fmt(params.destination),
    travelmode: 'driving',
  });
  if (params.origin && fmt(params.origin)) {
    q.set('origin', fmt(params.origin));
  }
  const wp = (params.waypoints ?? []).map(fmt).filter(Boolean);
  if (wp.length > 0) {
    q.set('waypoints', wp.join('|'));
  }
  return `https://www.google.com/maps/dir/?${q.toString()}`;
}

export function downloadDonationAcknowledgement(d: Donation): void {
  const lines = [
    '====================================================',
    '              MERITLY - DONATION RECEIPT            ',
    '      Connecting kindness. Delivering warmth.       ',
    '====================================================',
    `Acknowledgement Code : ${d.acknowledgementCode}`,
    `Donation ID          : ${d.donationId}`,
    `Donor Name           : ${d.donorName}`,
    `Category             : ${ITEM_CATEGORY_LABELS[d.category]}`,
    `Pledged Quantity     : ${d.quantity}`,
    `Verified Quantity    : ${d.verifiedQuantity}`,
    `Item Condition       : ${d.condition}`,
    `Workflow             : ${d.deliveryWorkflow}`,
    `Current Status       : ${d.status}`,
    `Created At           : ${new Date(d.createdAt).toLocaleString()}`,
    `Updated At           : ${new Date(d.updatedAt).toLocaleString()}`,
    ...(d.pickupDetails
      ? [
          `Pickup Area          : ${d.pickupDetails.area}, ${d.pickupDetails.city} (${d.pickupDetails.pinCode})`,
          `Preferred Schedule   : ${d.pickupDetails.preferredPickupDate} | ${d.pickupDetails.preferredPickupTimeSlot}`,
        ]
      : []),
    '====================================================',
    'Thank you for helping deliver warmth this winter.',
  ];
  const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `meritly-${d.acknowledgementCode}.txt`;
  a.click();
  URL.revokeObjectURL(url);
}
