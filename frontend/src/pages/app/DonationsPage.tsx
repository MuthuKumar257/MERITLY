import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Download,
  HeartHandshake,
  KeyRound,
  Package,
  Plus,
  Search,
  Shirt,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { Button, Card, EmptyState, Modal, SkeletonCard, StatusBadge } from '../../components/ui';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { AppLayout } from '../../layouts/AppLayout';
import { apiFetch } from '../../services/api';
import {
  AllocationRecommendation,
  CollectionCentre,
  DeliveryWorkflow,
  Donation,
  ITEM_CATEGORY_LABELS,
  ItemCategory,
  Paginated,
  SavedAddress,
} from '../../types/api';
import { downloadDonationAcknowledgement } from '../../utils/distance';
import { invalidateAllOperationalQueries, POLL_INTERVALS } from '../../utils/querySync';

const CATEGORIES = Object.keys(ITEM_CATEGORY_LABELS) as ItemCategory[];

function CategoryIcon({ category }: { category: ItemCategory }) {
  if (category === 'JACKETS' || category === 'SWEATERS') {
    return <Shirt className="w-4 h-4 text-forest-600 dark:text-forest-300" />;
  }
  return <Package className="w-4 h-4 text-forest-600 dark:text-forest-300" />;
}

export function DonationsPage() {
  const { user } = useAuth();
  const { pushToast } = useToast();
  const qc = useQueryClient();

  const [createOpen, setCreateOpen] = useState(false);
  const [verifyTarget, setVerifyTarget] = useState<Donation | null>(null);
  const [rejectTarget, setRejectTarget] = useState<Donation | null>(null);
  const [matchTarget, setMatchTarget] = useState<Donation | null>(null);
  const [matchRecommendations, setMatchRecommendations] = useState<AllocationRecommendation[] | null>(null);
  const [otpModalData, setOtpModalData] = useState<{
    donationId: string;
    otps: Array<{ taskId: string; otp: string; expiresAt: string }>;
  } | null>(null);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');

  // Create donation form state
  const [category, setCategory] = useState<ItemCategory>('BLANKETS');
  const [quantity, setQuantity] = useState(100);
  const [condition, setCondition] = useState<'NEW' | 'LIKE_NEW' | 'GOOD' | 'FAIR'>('NEW');
  const [description, setDescription] = useState('');
  const [centreId, setCentreId] = useState('');
  const [deliveryWorkflow, setDeliveryWorkflow] = useState<DeliveryWorkflow>('DIRECT_SHELTER_DELIVERY');

  // Doorstep pickup details (lat/lng optional — never invent coordinates)
  const [selectedAddressId, setSelectedAddressId] = useState('');
  const [saveNewAddress, setSaveNewAddress] = useState(false);
  const [contactName, setContactName] = useState(user?.name ?? '');
  const [mobileNumber, setMobileNumber] = useState(user?.phone ?? '+91-9876543210');
  const [houseNumber, setHouseNumber] = useState('');
  const [street, setStreet] = useState('');
  const [area, setArea] = useState('');
  const [city, setCity] = useState('New Delhi');
  const [district, setDistrict] = useState('New Delhi');
  const [stateName, setStateName] = useState('Delhi');
  const [pinCode, setPinCode] = useState('110001');
  const [landmark, setLandmark] = useState('');
  const [preferredPickupDate, setPreferredPickupDate] = useState(() =>
    new Date(Date.now() + 86400_000).toISOString().slice(0, 10),
  );
  const [preferredPickupTimeSlot, setPreferredPickupTimeSlot] = useState('10:00 - 13:00');
  const [pickupInstructions, setPickupInstructions] = useState('');

  // Verify / Reject state
  const [verifiedQty, setVerifiedQty] = useState(0);
  const [batchId, setBatchId] = useState('');
  const [verificationNotes, setVerificationNotes] = useState('');
  const [rejectReason, setRejectReason] = useState('');

  const { data: donationsData, isLoading } = useQuery({
    queryKey: ['donations'],
    queryFn: () => apiFetch<Paginated<Donation>>('/donations?limit=50'),
    refetchInterval: POLL_INTERVALS.OPERATIONS,
    refetchIntervalInBackground: false,
  });

  const { data: centresData } = useQuery({
    queryKey: ['centres-verified'],
    queryFn: () => apiFetch<Paginated<CollectionCentre>>('/collection-centres?verifiedOnly=true&limit=50'),
    refetchInterval: POLL_INTERVALS.OPERATIONS,
    refetchIntervalInBackground: false,
  });

  const centreMap = new Map((centresData?.items ?? []).map((c) => [c.centreId, c]));
  const formatCentreAddress = (c: CollectionCentre) =>
    [c.location.address, c.location.city, c.location.state, c.location.pinCode].filter(Boolean).join(', ');
  const selectedCentre = centreMap.get(centreId) ?? centresData?.items[0];

  const { data: savedAddresses } = useQuery({
    queryKey: ['my-addresses'],
    queryFn: () => apiFetch<Paginated<SavedAddress>>('/addresses?limit=20'),
    enabled: user?.role === 'DONOR',
  });

  const applySavedAddress = (addrId: string) => {
    setSelectedAddressId(addrId);
    const found = savedAddresses?.items.find((a) => a.addressId === addrId);
    if (!found) return;
    setContactName(found.contactName);
    setMobileNumber(found.mobileNumber);
    setHouseNumber(found.houseNumber);
    setStreet(found.street);
    setArea(found.area);
    setCity(found.city);
    setDistrict(found.district);
    setStateName(found.state);
    setPinCode(found.pinCode);
    setLandmark(found.landmark ?? '');
  };

  const refreshAll = () => {
    invalidateAllOperationalQueries(qc);
  };

  const createMutation = useMutation({
    mutationFn: async () => {
      const isPickup = deliveryWorkflow !== 'COLLECTION_CENTRE_DROP_OFF';
      const completeAddress = [houseNumber, street, area, city, district, stateName, pinCode]
        .filter(Boolean)
        .join(', ');

      if (isPickup && saveNewAddress && !selectedAddressId) {
        await apiFetch('/addresses', {
          method: 'POST',
          body: {
            label: area || 'Pickup Address',
            contactName,
            mobileNumber,
            houseNumber,
            street,
            area,
            city,
            district,
            state: stateName,
            pinCode,
            landmark: landmark || undefined,
            isDefault: (savedAddresses?.items.length ?? 0) === 0,
          },
        }).catch(() => null);
      }

      return apiFetch<Donation>('/donations', {
        method: 'POST',
        body: {
          category,
          quantity: Number(quantity),
          condition,
          description,
          deliveryMethod: isPickup ? 'PICKUP' : 'DROP_OFF',
          deliveryWorkflow,
          centreId:
            deliveryWorkflow !== 'DIRECT_SHELTER_DELIVERY'
              ? centreId || centresData?.items[0]?.centreId
              : centreId || undefined,
          ...(isPickup
            ? {
                pickupDetails: {
                  contactName,
                  mobileNumber,
                  addressId: selectedAddressId || undefined,
                  houseNumber,
                  street,
                  area,
                  city,
                  district,
                  state: stateName,
                  pinCode,
                  landmark: landmark || undefined,
                  completeAddress,
                  preferredPickupDate,
                  preferredPickupTimeSlot,
                  pickupInstructions: pickupInstructions || undefined,
                },
              }
            : {}),
        },
      });
    },
    onSuccess: (created) => {
      pushToast('success', `Donation registered (${created.acknowledgementCode})`);
      setCreateOpen(false);
      setDescription('');
      refreshAll();
    },
    onError: (err: Error) => pushToast('error', err.message),
  });

  const cancelDonationMutation = useMutation({
    mutationFn: (id: string) =>
      apiFetch(`/donations/${id}/cancel`, {
        method: 'POST',
        body: { reason: 'Cancelled by donor before pickup' },
      }),
    onSuccess: () => {
      pushToast('info', 'Donation cancelled');
      refreshAll();
    },
    onError: (err: Error) => pushToast('error', err.message),
  });

  const verifyMutation = useMutation({
    mutationFn: (vars: { id: string; action: 'ACCEPT' | 'RECEIVE' | 'VERIFY' | 'REJECT' }) =>
      apiFetch(`/donations/${vars.id}/verify`, {
        method: 'POST',
        body: {
          action: vars.action,
          ...(vars.action === 'VERIFY'
            ? {
                verifiedQuantity: Number(verifiedQty),
                batchId: batchId || undefined,
                verificationNotes: verificationNotes || undefined,
                idempotencyKey: `ui-ver-${vars.id}-${verifiedQty}`,
              }
            : {}),
          ...(vars.action === 'REJECT' ? { reason: rejectReason } : {}),
        },
      }),
    onSuccess: (_res, vars) => {
      pushToast('success', `Donation ${vars.action.toLowerCase()} completed`);
      setVerifyTarget(null);
      setRejectTarget(null);
      setRejectReason('');
      setVerificationNotes('');
      refreshAll();
    },
    onError: (err: Error) => pushToast('error', err.message),
  });

  const matchPreviewMutation = useMutation({
    mutationFn: (donation: Donation) =>
      apiFetch<{ recommendations: AllocationRecommendation[] }>('/allocations/recommend', {
        method: 'POST',
        body: { donationId: donation.donationId },
      }),
    onSuccess: (res, donation) => {
      setMatchTarget(donation);
      setMatchRecommendations(res.recommendations);
    },
    onError: (err: Error) => pushToast('error', err.message),
  });

  const confirmMatchMutation = useMutation({
    mutationFn: (rec: AllocationRecommendation) =>
      apiFetch('/allocations/confirm', {
        method: 'POST',
        body: {
          allocations: [
            {
              sourceType: rec.sourceType,
              donationId: rec.donationId,
              centreId: rec.centreId,
              destinationType: rec.destinationType,
              destinationId: rec.destinationId,
              requirementId: rec.requirementId,
              quantity: rec.recommendedQty,
            },
          ],
          idempotencyKey: `ui-match-${Date.now()}-${rec.donationId ?? rec.centreId}`,
        },
      }),
    onSuccess: () => {
      pushToast('success', 'Donation matched & delivery task created');
      setMatchTarget(null);
      setMatchRecommendations(null);
      refreshAll();
    },
    onError: (err: Error) => pushToast('error', err.message),
  });

  const fetchPickupOtps = async (donationId: string) => {
    try {
      const d = await apiFetch<Donation>(`/donations/${donationId}`);
      setOtpModalData({
        donationId,
        otps: d.activePickupOtps ?? [],
      });
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Unable to fetch pickup OTP');
    }
  };

  const filtered = (donationsData?.items ?? []).filter((d) => {
    const matchesSearch =
      !search ||
      d.donorName.toLowerCase().includes(search.toLowerCase()) ||
      d.category.toLowerCase().includes(search.toLowerCase()) ||
      d.acknowledgementCode.toLowerCase().includes(search.toLowerCase());
    const matchesStatus = statusFilter === 'ALL' || d.status === statusFilter;
    return matchesSearch && matchesStatus;
  });

  const isPickupWorkflow = deliveryWorkflow !== 'COLLECTION_CENTRE_DROP_OFF';

  return (
    <AppLayout>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold">Donations & Doorstep Pickups</h1>
            <p className="text-sm text-stone-600 dark:text-stone-400">
              {user?.role === 'ADMIN'
                ? 'Monitor donor pledges across the network. Only Donors register donations; Administrators verify collection centres and shelters in Administration.'
                : 'Pledged donations enter verified inventory only after pickup or collection centre verification.'}
            </p>
          </div>
          {user?.role === 'DONOR' && (
            <Button
              onClick={() => {
                if (!centreId && centresData?.items[0]) setCentreId(centresData.items[0].centreId);
                if (savedAddresses?.items.length && !selectedAddressId) {
                  const def = savedAddresses.items.find((a) => a.isDefault) ?? savedAddresses.items[0]!;
                  applySavedAddress(def.addressId);
                }
                setCreateOpen(true);
              }}
            >
              <Plus className="w-4 h-4" /> Register Donation
            </Button>
          )}
        </div>

        <Card className="p-4 flex flex-wrap gap-3">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-4 h-4 absolute left-3 top-3 text-stone-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search donor, category, or receipt code..."
              className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 pl-9 pr-3 py-2 text-sm"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
          >
            <option value="ALL">All Statuses</option>
            <option value="SUBMITTED">Submitted</option>
            <option value="ACCEPTED">Accepted</option>
            <option value="RECEIVED">Received</option>
            <option value="VERIFIED">Verified</option>
            <option value="ALLOCATED">Allocated</option>
            <option value="DELIVERED">Delivered</option>
            <option value="REJECTED">Rejected</option>
            <option value="CANCELLED">Cancelled</option>
          </select>
        </Card>

        {isLoading ? (
          <div className="grid sm:grid-cols-2 gap-4">
            <SkeletonCard />
            <SkeletonCard />
          </div>
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={<HeartHandshake className="w-6 h-6" />}
            title="No donations found"
            description="Register a doorstep or drop-off donation to begin delivering warmth."
          />
        ) : (
          <div className="grid gap-4">
            {filtered.map((d) => {
              const remainingPledged = Math.max(0, d.quantity - d.reservedPledgedQty);
              return (
                <Card key={d.donationId} className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <CategoryIcon category={d.category} />
                      <span className="font-semibold text-base">
                        {d.quantity} {ITEM_CATEGORY_LABELS[d.category]} ({d.condition.replaceAll('_', ' ')})
                      </span>
                      <StatusBadge status={d.status} />
                    </div>
                    <p className="text-sm text-stone-600 dark:text-stone-300">{d.description}</p>
                    <p className="text-xs text-stone-500">
                      Receipt: <strong>{d.acknowledgementCode}</strong> • Donor: {d.donorName} •{' '}
                      {d.deliveryWorkflow.replaceAll('_', ' ')} • Remaining Pledged: {remainingPledged} • Verified:{' '}
                      {d.verifiedQuantity}
                    </p>
                    {d.pickupDetails ? (
                      <p className="text-xs text-forest-700 dark:text-forest-300">
                        Pickup: {d.pickupDetails.area}, {d.pickupDetails.city} ({d.pickupDetails.preferredPickupDate}{' '}
                        {d.pickupDetails.preferredPickupTimeSlot})
                      </p>
                    ) : d.centreId ? (
                      (() => {
                        const dropCentre = centreMap.get(d.centreId);
                        return dropCentre ? (
                          <p className="text-xs text-forest-700 dark:text-forest-300">
                            Drop-off Centre: <strong>{dropCentre.name}</strong> — {formatCentreAddress(dropCentre)} •{' '}
                            Hours: {dropCentre.operatingHours} • Phone: {dropCentre.contactPhone}
                          </p>
                        ) : null;
                      })()
                    ) : null}
                    {d.rejectionReason && (
                      <p className="text-xs text-red-600">Rejection reason: {d.rejectionReason}</p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button size="sm" variant="secondary" onClick={() => downloadDonationAcknowledgement(d)}>
                      <Download className="w-3.5 h-3.5" /> Receipt
                    </Button>

                    {(user?.role === 'DONOR' || user?.role === 'ADMIN') &&
                      d.deliveryMethod === 'PICKUP' &&
                      (d.status === 'ALLOCATED' || d.reservedPledgedQty > 0) && (
                        <Button size="sm" variant="accent" onClick={() => void fetchPickupOtps(d.donationId)}>
                          <KeyRound className="w-3.5 h-3.5" /> Pickup OTP
                        </Button>
                      )}

                    {(user?.role === 'DONOR' || user?.role === 'ADMIN') &&
                      d.deliveryMethod === 'PICKUP' &&
                      remainingPledged > 0 &&
                      ['SUBMITTED', 'ALLOCATED'].includes(d.status) && (
                        <Button
                          size="sm"
                          variant="secondary"
                          loading={matchPreviewMutation.isPending}
                          onClick={() => matchPreviewMutation.mutate(d)}
                        >
                          <Sparkles className="w-3.5 h-3.5" /> Match Shelters
                        </Button>
                      )}

                    {(user?.role === 'DONOR' || user?.role === 'ADMIN') &&
                      d.status === 'SUBMITTED' &&
                      d.collectedQty === 0 && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => cancelDonationMutation.mutate(d.donationId)}
                        >
                          <XCircle className="w-3.5 h-3.5 text-red-500" /> Cancel
                        </Button>
                      )}

                    {(user?.role === 'COLLECTION_MANAGER' || user?.role === 'ADMIN') &&
                      d.deliveryWorkflow !== 'DIRECT_SHELTER_DELIVERY' && (
                        <>
                          {d.status === 'SUBMITTED' && (
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => verifyMutation.mutate({ id: d.donationId, action: 'ACCEPT' })}
                            >
                              Accept
                            </Button>
                          )}
                          {(d.status === 'SUBMITTED' || d.status === 'ACCEPTED') && (
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => verifyMutation.mutate({ id: d.donationId, action: 'RECEIVE' })}
                            >
                              Mark Received
                            </Button>
                          )}
                          {['SUBMITTED', 'ACCEPTED', 'RECEIVED'].includes(d.status) && (
                            <>
                              <Button
                                size="sm"
                                onClick={() => {
                                  setVerifyTarget(d);
                                  setVerifiedQty(d.quantity);
                                  setBatchId(`BATCH-${d.acknowledgementCode}`);
                                }}
                              >
                                Verify Stock
                              </Button>
                              <Button size="sm" variant="danger" onClick={() => setRejectTarget(d)}>
                                Reject
                              </Button>
                            </>
                          )}
                        </>
                      )}
                  </div>
                </Card>
              );
            })}
          </div>
        )}

        <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Register Winter Donation">
          <div className="space-y-4">
            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium mb-1">Category</label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as ItemCategory)}
                  className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {ITEM_CATEGORY_LABELS[c]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Quantity</label>
                <input
                  type="number"
                  min={1}
                  value={quantity}
                  onChange={(e) => setQuantity(Number(e.target.value))}
                  className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium mb-1">Condition</label>
                <select
                  value={condition}
                  onChange={(e) => setCondition(e.target.value as typeof condition)}
                  className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
                >
                  <option value="NEW">New</option>
                  <option value="LIKE_NEW">Like New</option>
                  <option value="GOOD">Good</option>
                  <option value="FAIR">Fair</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Delivery Workflow</label>
                <select
                  value={deliveryWorkflow}
                  onChange={(e) => setDeliveryWorkflow(e.target.value as DeliveryWorkflow)}
                  className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
                >
                  <option value="DIRECT_SHELTER_DELIVERY">Doorstep Pickup → Volunteer → Shelter (Direct)</option>
                  <option value="DOORSTEP_COLLECTION_TO_CENTRE">Doorstep Pickup → Volunteer → Collection Centre</option>
                  <option value="COLLECTION_CENTRE_DROP_OFF">Self Drop-Off at Collection Centre</option>
                </select>
              </div>
            </div>

            {deliveryWorkflow !== 'DIRECT_SHELTER_DELIVERY' && (
              <div className="space-y-2">
                <label className="block text-xs font-medium mb-1">Collection Centre</label>
                <select
                  value={centreId || centresData?.items[0]?.centreId || ''}
                  onChange={(e) => setCentreId(e.target.value)}
                  className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
                >
                  {(centresData?.items ?? []).map((c) => (
                    <option key={c.centreId} value={c.centreId}>
                      {c.name} — {formatCentreAddress(c)}
                    </option>
                  ))}
                </select>
                {selectedCentre && (
                  <div className="rounded-xl border border-forest-200 dark:border-forest-800 bg-forest-50/70 dark:bg-forest-900/20 p-3 text-xs space-y-0.5">
                    <p className="font-semibold text-forest-800 dark:text-forest-200">
                      {deliveryWorkflow === 'COLLECTION_CENTRE_DROP_OFF'
                        ? `Drop-Off Address: ${selectedCentre.name}`
                        : `Destination Centre: ${selectedCentre.name}`}
                    </p>
                    <p className="text-stone-700 dark:text-stone-300">{formatCentreAddress(selectedCentre)}</p>
                    <p className="text-stone-500">
                      Hours: {selectedCentre.operatingHours} • Phone: {selectedCentre.contactPhone}
                    </p>
                  </div>
                )}
              </div>
            )}

            <div>
              <label className="block text-xs font-medium mb-1">Description</label>
              <textarea
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Clean, warm thermal wool blankets packed in bundles"
                className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
              />
            </div>

            {isPickupWorkflow && (
              <div className="space-y-3 pt-3 border-t border-cream-200 dark:border-stone-800">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-stone-500">
                    Doorstep Pickup Address & Slot
                  </h3>
                  {savedAddresses?.items.length ? (
                    <select
                      value={selectedAddressId}
                      onChange={(e) => applySavedAddress(e.target.value)}
                      className="rounded-lg border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-2.5 py-1 text-xs"
                    >
                      <option value="">-- Enter New Address --</option>
                      {savedAddresses.items.map((a) => (
                        <option key={a.addressId} value={a.addressId}>
                          {a.label}: {a.area}, {a.city}
                        </option>
                      ))}
                    </select>
                  ) : null}
                </div>

                <div className="grid sm:grid-cols-2 gap-2">
                  <input
                    value={contactName}
                    onChange={(e) => setContactName(e.target.value)}
                    placeholder="Contact Name"
                    className="rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
                  />
                  <input
                    value={mobileNumber}
                    onChange={(e) => setMobileNumber(e.target.value)}
                    placeholder="Mobile Number"
                    className="rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
                  />
                </div>
                <div className="grid sm:grid-cols-2 gap-2">
                  <input
                    value={houseNumber}
                    onChange={(e) => setHouseNumber(e.target.value)}
                    placeholder="House / Building No."
                    className="rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
                  />
                  <input
                    value={street}
                    onChange={(e) => setStreet(e.target.value)}
                    placeholder="Street"
                    className="rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
                  />
                </div>
                <div className="grid sm:grid-cols-3 gap-2">
                  <input
                    value={area}
                    onChange={(e) => setArea(e.target.value)}
                    placeholder="Area / Locality"
                    className="rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
                  />
                  <input
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    placeholder="City"
                    className="rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
                  />
                  <input
                    value={pinCode}
                    onChange={(e) => setPinCode(e.target.value)}
                    placeholder="PIN Code"
                    className="rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
                  />
                </div>
                <div className="grid sm:grid-cols-2 gap-2">
                  <input
                    value={district}
                    onChange={(e) => setDistrict(e.target.value)}
                    placeholder="District"
                    className="rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
                  />
                  <input
                    value={stateName}
                    onChange={(e) => setStateName(e.target.value)}
                    placeholder="State"
                    className="rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
                  />
                </div>
                <input
                  value={landmark}
                  onChange={(e) => setLandmark(e.target.value)}
                  placeholder="Landmark (optional)"
                  className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
                />

                <div className="grid sm:grid-cols-2 gap-2">
                  <div>
                    <label className="block text-xs font-medium mb-1">Preferred Pickup Date</label>
                    <input
                      type="date"
                      value={preferredPickupDate}
                      onChange={(e) => setPreferredPickupDate(e.target.value)}
                      className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Time Slot</label>
                    <select
                      value={preferredPickupTimeSlot}
                      onChange={(e) => setPreferredPickupTimeSlot(e.target.value)}
                      className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
                    >
                      <option value="09:00 - 12:00">09:00 - 12:00</option>
                      <option value="10:00 - 13:00">10:00 - 13:00</option>
                      <option value="14:00 - 17:00">14:00 - 17:00</option>
                      <option value="17:00 - 20:00">17:00 - 20:00</option>
                    </select>
                  </div>
                </div>
                <input
                  value={pickupInstructions}
                  onChange={(e) => setPickupInstructions(e.target.value)}
                  placeholder="Pickup instructions (optional)"
                  className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
                />
                {!selectedAddressId && (
                  <label className="flex items-center gap-2 text-xs">
                    <input
                      type="checkbox"
                      checked={saveNewAddress}
                      onChange={(e) => setSaveNewAddress(e.target.checked)}
                    />
                    Save this address to my profile for future donations
                  </label>
                )}
              </div>
            )}

            <Button
              className="w-full"
              loading={createMutation.isPending}
              disabled={
                description.trim().length < 3 ||
                (isPickupWorkflow && (!houseNumber || !street || !area || !city || !pinCode))
              }
              onClick={() => createMutation.mutate()}
            >
              Submit Donation
            </Button>
          </div>
        </Modal>

        <Modal open={Boolean(verifyTarget)} onClose={() => setVerifyTarget(null)} title="Verify Physical Donation">
          {verifyTarget && (
            <div className="space-y-4">
              <p className="text-sm text-stone-600 dark:text-stone-300">
                Inspect items from <strong>{verifyTarget.donorName}</strong> ({verifyTarget.quantity} pledged).
              </p>
              <div>
                <label className="block text-xs font-medium mb-1">Verified Quantity</label>
                <input
                  type="number"
                  min={1}
                  max={verifyTarget.quantity}
                  value={verifiedQty}
                  onChange={(e) => setVerifiedQty(Number(e.target.value))}
                  className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Batch ID (optional)</label>
                <input
                  value={batchId}
                  onChange={(e) => setBatchId(e.target.value)}
                  className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Verification Notes (optional)</label>
                <input
                  value={verificationNotes}
                  onChange={(e) => setVerificationNotes(e.target.value)}
                  placeholder="Condition checked and bagged"
                  className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
                />
              </div>
              <Button
                className="w-full"
                loading={verifyMutation.isPending}
                onClick={() => verifyMutation.mutate({ id: verifyTarget.donationId, action: 'VERIFY' })}
              >
                Confirm & Add to Available Inventory
              </Button>
            </div>
          )}
        </Modal>

        <Modal open={Boolean(rejectTarget)} onClose={() => setRejectTarget(null)} title="Reject Donation">
          {rejectTarget && (
            <div className="space-y-4">
              <textarea
                rows={3}
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="Reason for rejecting this donation..."
                className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
              />
              <Button
                variant="danger"
                className="w-full"
                loading={verifyMutation.isPending}
                disabled={rejectReason.trim().length < 3}
                onClick={() => verifyMutation.mutate({ id: rejectTarget.donationId, action: 'REJECT' })}
              >
                Reject Donation
              </Button>
            </div>
          )}
        </Modal>

        <Modal
          open={Boolean(matchTarget && matchRecommendations)}
          onClose={() => {
            setMatchTarget(null);
            setMatchRecommendations(null);
          }}
          title="Intelligent Shelter Matching"
        >
          {matchTarget && matchRecommendations && (
            <div className="space-y-3">
              {matchRecommendations.length === 0 ? (
                <p className="text-sm text-stone-500">
                  No matching shelter requirements or verified collection centres found right now.
                </p>
              ) : (
                matchRecommendations.map((rec, i) => (
                  <div
                    key={`${rec.destinationId}-${i}`}
                    className="rounded-xl border border-cream-200 dark:border-stone-800 p-3.5 space-y-2"
                  >
                    <p className="font-semibold text-sm">
                      {rec.recommendedQty} {ITEM_CATEGORY_LABELS[rec.category]} → {rec.destinationName} (
                      {rec.destinationType.replaceAll('_', ' ')})
                    </p>
                    <p className="text-xs text-stone-600 dark:text-stone-400">{rec.explanation}</p>
                    <Button
                      size="sm"
                      loading={confirmMatchMutation.isPending}
                      onClick={() => confirmMatchMutation.mutate(rec)}
                    >
                      Confirm & Create Delivery Task
                    </Button>
                  </div>
                ))
              )}
            </div>
          )}
        </Modal>

        <Modal
          open={Boolean(otpModalData)}
          onClose={() => setOtpModalData(null)}
          title="Donor Pickup Verification OTP"
        >
          {otpModalData && (
            <div className="space-y-3">
              <p className="text-xs text-stone-600 dark:text-stone-400">
                Share this 6-digit OTP only with the verified volunteer arriving at your doorstep.
              </p>
              {otpModalData.otps.length === 0 ? (
                <p className="text-sm text-stone-500">
                  No active pickup OTP yet. An OTP is generated once a volunteer claims the task.
                </p>
              ) : (
                otpModalData.otps.map((o) => (
                  <div
                    key={o.taskId}
                    className="rounded-xl border border-amberwarm-300 bg-amberwarm-50 dark:bg-amberwarm-700/20 p-4 text-center"
                  >
                    <p className="text-xs text-stone-500">Task {o.taskId}</p>
                    <p className="text-3xl font-extrabold tracking-widest text-forest-700 dark:text-forest-300 mt-1">
                      {o.otp}
                    </p>
                    <p className="text-[11px] text-stone-500 mt-1">
                      Expires: {new Date(o.expiresAt).toLocaleString()}
                    </p>
                  </div>
                ))
              )}
            </div>
          )}
        </Modal>
      </div>
    </AppLayout>
  );
}
