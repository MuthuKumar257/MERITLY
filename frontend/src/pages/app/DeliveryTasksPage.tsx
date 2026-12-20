import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CalendarClock,
  CheckCircle2,
  KeyRound,
  ShieldAlert,
  Truck,
  XCircle,
} from 'lucide-react';
import { Button, Card, EmptyState, Modal, SkeletonCard, StatusBadge } from '../../components/ui';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { AppLayout } from '../../layouts/AppLayout';
import { apiFetch } from '../../services/api';
import { DeliveryTask, ITEM_CATEGORY_LABELS, Paginated } from '../../types/api';
import { invalidateAllOperationalQueries, POLL_INTERVALS } from '../../utils/querySync';

export function DeliveryTasksPage() {
  const { user } = useAuth();
  const { pushToast } = useToast();
  const qc = useQueryClient();

  const [tab, setTab] = useState<'AVAILABLE' | 'NEARBY' | 'MINE'>(
    user?.role === 'VOLUNTEER' ? 'AVAILABLE' : 'MINE',
  );
  const [maxDistance, setMaxDistance] = useState('');
  const [minPriority, setMinPriority] = useState('');

  const [pickupOtpBanner, setPickupOtpBanner] = useState<{ taskId: string; pickupOtp: string } | null>(null);
  const [deliveryOtpBanner, setDeliveryOtpBanner] = useState<{ taskId: string; deliveryOtp: string } | null>(null);

  const [scheduleTask, setScheduleTask] = useState<DeliveryTask | null>(null);
  const [pickupSlot, setPickupSlot] = useState('10:00 - 13:00');

  const [pickupTask, setPickupTask] = useState<DeliveryTask | null>(null);
  const [pickupCode, setPickupCode] = useState('');
  const [collectedQty, setCollectedQty] = useState(0);
  const [pickupCondition, setPickupCondition] = useState<'NEW' | 'LIKE_NEW' | 'GOOD' | 'FAIR'>('GOOD');

  const [confirmTask, setConfirmTask] = useState<DeliveryTask | null>(null);
  const [receivedQty, setReceivedQty] = useState(0);
  const [deliveryCode, setDeliveryCode] = useState('');
  const [receiverDeliveryOtpHint, setReceiverDeliveryOtpHint] = useState<string | null>(null);
  const [deliveryRemarks, setDeliveryRemarks] = useState('');
  const [discrepancyNotes, setDiscrepancyNotes] = useState('');

  const [cancelTask, setCancelTask] = useState<DeliveryTask | null>(null);
  const [cancelReason, setCancelReason] = useState('');

  const [disputeTask, setDisputeTask] = useState<DeliveryTask | null>(null);
  const [disputeReason, setDisputeReason] = useState('');

  const queryPath = (() => {
    const params = new URLSearchParams({ limit: '50' });
    if (maxDistance) params.set('maxDistanceKm', maxDistance);
    if (minPriority) params.set('minPriority', minPriority);
    if (user?.role === 'VOLUNTEER' && tab === 'NEARBY') {
      return `/delivery-tasks/nearby?${params.toString()}`;
    }
    if (user?.role === 'VOLUNTEER' && tab === 'AVAILABLE') {
      params.set('status', 'AVAILABLE');
    }
    return `/delivery-tasks?${params.toString()}`;
  })();

  const { data: tasksData, isLoading } = useQuery({
    queryKey: ['tasks', user?.role, tab, maxDistance, minPriority],
    queryFn: () => apiFetch<Paginated<DeliveryTask>>(queryPath),
    refetchInterval: POLL_INTERVALS.TASKS,
    refetchIntervalInBackground: false,
  });

  const refreshAll = () => {
    invalidateAllOperationalQueries(qc);
  };

  const claimMutation = useMutation({
    mutationFn: (task: DeliveryTask) =>
      apiFetch<{ task: DeliveryTask; pickupOtp?: string; pickupOtpIssuedToDonor?: boolean }>(
        `/delivery-tasks/${task.taskId}/claim`,
        {
          method: 'POST',
          body: { expectedVersion: task.version },
        },
      ),
    onSuccess: (res) => {
      pushToast(
        'success',
        res.pickupOtpIssuedToDonor
          ? 'Task claimed atomically! Ask the donor for their 6-digit pickup OTP upon arrival.'
          : 'Task claimed atomically!',
      );
      if (res.pickupOtp) {
        setPickupOtpBanner({ taskId: res.task.taskId, pickupOtp: res.pickupOtp });
      }
      setTab('MINE');
      refreshAll();
    },
    onError: (err: Error) => {
      pushToast('error', err.message);
      refreshAll();
    },
  });

  const scheduleMutation = useMutation({
    mutationFn: (vars: { taskId: string; pickupSchedule: string }) =>
      apiFetch(`/delivery-tasks/${vars.taskId}/schedule-pickup`, {
        method: 'POST',
        body: { pickupSchedule: vars.pickupSchedule },
      }),
    onSuccess: () => {
      pushToast('success', 'Pickup time slot scheduled');
      setScheduleTask(null);
      refreshAll();
    },
    onError: (err: Error) => {
      pushToast('error', err.message);
      refreshAll();
    },
  });

  const verifyPickupMutation = useMutation({
    mutationFn: (vars: { taskId: string; otp: string; collectedQty: number }) =>
      apiFetch<{ task: DeliveryTask; deliveryOtp: string }>(`/delivery-tasks/${vars.taskId}/verify-pickup`, {
        method: 'POST',
        body: {
          otp: vars.otp.trim(),
          collectedQty: vars.collectedQty,
          condition: pickupCondition,
          idempotencyKey: `ui-pickup-${vars.taskId}-${vars.collectedQty}`,
        },
      }),
    onSuccess: (res) => {
      pushToast('success', 'Pickup verified! Delivery OTP generated for destination confirmation.');
      setPickupTask(null);
      setPickupCode('');
      if (res.deliveryOtp) {
        setDeliveryOtpBanner({ taskId: res.task.taskId, deliveryOtp: res.deliveryOtp });
      }
      refreshAll();
    },
    onError: (err: Error) => {
      pushToast('error', err.message);
      refreshAll();
    },
  });

  const startMutation = useMutation({
    mutationFn: (taskId: string) =>
      apiFetch(`/delivery-tasks/${taskId}/start`, { method: 'POST', body: {} }),
    onSuccess: () => {
      pushToast('success', 'Marked delivery IN TRANSIT');
      refreshAll();
    },
    onError: (err: Error) => {
      pushToast('error', err.message);
      refreshAll();
    },
  });

  const confirmDeliveryMutation = useMutation({
    mutationFn: (vars: { taskId: string }) =>
      apiFetch(`/delivery-tasks/${vars.taskId}/confirm-delivery`, {
        method: 'POST',
        body: {
          receivedQty: Number(receivedQty),
          otp: deliveryCode.trim() || undefined,
          deliveryRemarks: deliveryRemarks || undefined,
          discrepancyNotes: discrepancyNotes || undefined,
          idempotencyKey: `ui-confirm-${vars.taskId}-${receivedQty}`,
        },
      }),
    onSuccess: () => {
      pushToast('success', 'Delivery confirmed and inventory updated atomically!');
      setConfirmTask(null);
      setDeliveryCode('');
      setDeliveryRemarks('');
      setDiscrepancyNotes('');
      setReceiverDeliveryOtpHint(null);
      refreshAll();
    },
    onError: (err: Error) => {
      pushToast('error', err.message);
      refreshAll();
    },
  });

  const cancelMutation = useMutation({
    mutationFn: (vars: { taskId: string; reason: string }) =>
      apiFetch(`/delivery-tasks/${vars.taskId}/cancel`, {
        method: 'POST',
        body: { reason: vars.reason },
      }),
    onSuccess: () => {
      pushToast('info', 'Task returned to AVAILABLE pool');
      setCancelTask(null);
      setCancelReason('');
      refreshAll();
    },
    onError: (err: Error) => {
      pushToast('error', err.message);
      refreshAll();
    },
  });

  const resolveDisputeMutation = useMutation({
    mutationFn: (vars: { taskId: string; resolutionNotes: string }) =>
      apiFetch(`/delivery-tasks/${vars.taskId}/resolve-dispute`, {
        method: 'POST',
        body: { resolutionNotes: vars.resolutionNotes },
      }),
    onSuccess: () => {
      pushToast('success', 'Dispute resolved');
      setDisputeTask(null);
      setDisputeReason('');
      refreshAll();
    },
    onError: (err: Error) => {
      pushToast('error', err.message);
      refreshAll();
    },
  });

  const openConfirmModal = async (t: DeliveryTask) => {
    setConfirmTask(t);
    setReceivedQty(t.verifiedPickupQty || t.allocatedQty);
    setDeliveryCode('');
    setReceiverDeliveryOtpHint(null);
    try {
      const detail = await apiFetch<DeliveryTask>(`/delivery-tasks/${t.taskId}`);
      if (detail.receiverDeliveryOtp) {
        setReceiverDeliveryOtpHint(detail.receiverDeliveryOtp);
        setDeliveryCode(detail.receiverDeliveryOtp);
      }
    } catch {
      // Optional hint fetch failed; user can enter OTP manually
    }
  };

  return (
    <AppLayout>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold">Delivery Tasks & Dispatch</h1>
            <p className="text-sm text-stone-600 dark:text-stone-400">
              Optimistic concurrency control prevents duplicate volunteer claims (HTTP 409 Conflict).
            </p>
          </div>
          {user?.role === 'VOLUNTEER' && (
            <div className="flex gap-2">
              <Button
                variant={tab === 'AVAILABLE' ? 'primary' : 'secondary'}
                onClick={() => setTab('AVAILABLE')}
              >
                Available Pool
              </Button>
              <Button
                variant={tab === 'NEARBY' ? 'primary' : 'secondary'}
                onClick={() => setTab('NEARBY')}
              >
                Nearby Matching Runs
              </Button>
              <Button variant={tab === 'MINE' ? 'primary' : 'secondary'} onClick={() => setTab('MINE')}>
                My Claimed Tasks
              </Button>
            </div>
          )}
        </div>

        <Card className="p-4 flex flex-wrap gap-3 items-center">
          <input
            type="number"
            min={1}
            value={maxDistance}
            onChange={(e) => setMaxDistance(e.target.value)}
            placeholder="Max straight-line km"
            className="rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm w-48"
          />
          <input
            type="number"
            min={0}
            max={100}
            value={minPriority}
            onChange={(e) => setMinPriority(e.target.value)}
            placeholder="Min priority (0-100)"
            className="rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm w-44"
          />
        </Card>

        {pickupOtpBanner && (
          <Card className="p-4 border-amberwarm-300 bg-amberwarm-50 dark:bg-amberwarm-700/20 flex items-center justify-between gap-4">
            <div className="text-sm">
              <p className="font-semibold text-amberwarm-800 dark:text-amberwarm-200 flex items-center gap-1.5">
                <KeyRound className="w-4 h-4" /> Centre Pickup Verification Code ({pickupOtpBanner.taskId})
              </p>
              <p className="text-xs text-stone-700 dark:text-stone-300 mt-1">
                Pickup OTP: <strong>{pickupOtpBanner.pickupOtp}</strong>
              </p>
            </div>
            <Button size="sm" variant="secondary" onClick={() => setPickupOtpBanner(null)}>
              Dismiss
            </Button>
          </Card>
        )}

        {deliveryOtpBanner && (
          <Card className="p-4 border-forest-300 bg-forest-50 dark:bg-forest-900/30 flex items-center justify-between gap-4">
            <div className="text-sm">
              <p className="font-semibold text-forest-800 dark:text-forest-200 flex items-center gap-1.5">
                <KeyRound className="w-4 h-4" /> Pickup Verified — Destination Receipt OTP ({deliveryOtpBanner.taskId})
              </p>
              <p className="text-xs text-stone-700 dark:text-stone-300 mt-1">
                Destination Delivery OTP: <strong>{deliveryOtpBanner.deliveryOtp}</strong> (also visible to the authorized shelter/centre manager).
              </p>
            </div>
            <Button size="sm" variant="secondary" onClick={() => setDeliveryOtpBanner(null)}>
              Dismiss
            </Button>
          </Card>
        )}

        {isLoading ? (
          <SkeletonCard />
        ) : !tasksData || tasksData.items.length === 0 ? (
          <EmptyState
            icon={<Truck className="w-6 h-6" />}
            title="No delivery tasks in this view"
            description="New delivery tasks appear automatically when donations or centre stock are allocated."
          />
        ) : (
          <div className="grid gap-4">
            {tasksData.items.map((t) => {
              const canClaim = user?.role === 'VOLUNTEER' && t.status === 'AVAILABLE';
              const isAssignedVolunteer = user?.role === 'VOLUNTEER' && t.volunteerId === user.userId;
              const isCentreSender = user?.role === 'COLLECTION_MANAGER' && t.sourceType === 'COLLECTION_CENTRE';
              const isReceiver =
                (t.destinationType === 'SHELTER' && user?.role === 'SHELTER_MANAGER') ||
                (t.destinationType === 'COLLECTION_CENTRE' && user?.role === 'COLLECTION_MANAGER') ||
                user?.role === 'ADMIN';

              return (
                <Card key={t.taskId} className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-base">
                        {t.allocatedQty} {ITEM_CATEGORY_LABELS[t.category]} • {t.centreName} → {t.shelterName}
                      </span>
                      <StatusBadge status={t.status} />
                      <span className="text-xs font-medium text-forest-700 dark:text-forest-300">
                        Priority {t.priorityScore.toFixed(1)}/100
                      </span>
                    </div>
                    <p className="text-xs text-stone-600 dark:text-stone-400">
                      Pickup:{' '}
                      {t.redacted
                        ? `${t.pickupAreaSummary.area}, ${t.pickupAreaSummary.city} (${t.pickupAreaSummary.pinCode}) — full address revealed after claim`
                        : `${t.pickupLocation.address}${t.pickupContactPhone ? ` (${t.pickupContactPhone})` : ''}`}
                    </p>
                    <p className="text-xs text-stone-500">
                      Destination: {t.deliveryLocation.address} • Est. straight-line: {t.estimatedDistanceKm} km
                      {t.volunteerToPickupKm !== undefined ? ` • Volunteer to pickup: ${t.volunteerToPickupKm} km` : ''}
                      {t.pickupSchedule ? ` • Slot: ${t.pickupSchedule}` : ''}
                    </p>
                    {t.discrepancyNotes && (
                      <p className="text-xs text-red-600">Discrepancy: {t.discrepancyNotes}</p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {canClaim && (
                      <Button size="sm" loading={claimMutation.isPending} onClick={() => claimMutation.mutate(t)}>
                        Claim Task
                      </Button>
                    )}

                    {isAssignedVolunteer && t.status === 'CLAIMED' && (
                      <Button size="sm" variant="secondary" onClick={() => setScheduleTask(t)}>
                        <CalendarClock className="w-3.5 h-3.5" /> Schedule Pickup
                      </Button>
                    )}

                    {(isAssignedVolunteer || isCentreSender || user?.role === 'ADMIN') &&
                      (t.status === 'CLAIMED' || t.status === 'PICKUP_SCHEDULED') && (
                        <Button
                          size="sm"
                          onClick={() => {
                            setPickupTask(t);
                            setCollectedQty(t.allocatedQty);
                          }}
                        >
                          Verify Pickup OTP
                        </Button>
                      )}

                    {(isAssignedVolunteer || user?.role === 'ADMIN') && t.status === 'PICKUP_VERIFIED' && (
                      <Button
                        size="sm"
                        variant="accent"
                        loading={startMutation.isPending}
                        onClick={() => startMutation.mutate(t.taskId)}
                      >
                        Start Transit
                      </Button>
                    )}

                    {isReceiver && (t.status === 'PICKUP_VERIFIED' || t.status === 'IN_TRANSIT') && (
                      <Button size="sm" onClick={() => void openConfirmModal(t)}>
                        <CheckCircle2 className="w-3.5 h-3.5" /> Confirm Receipt
                      </Button>
                    )}

                    {(isAssignedVolunteer || user?.role === 'ADMIN') &&
                      (t.status === 'CLAIMED' || t.status === 'PICKUP_SCHEDULED') && (
                        <Button size="sm" variant="ghost" onClick={() => setCancelTask(t)}>
                          <XCircle className="w-3.5 h-3.5 text-red-500" /> Cancel
                        </Button>
                      )}

                    {user?.role === 'ADMIN' && t.status === 'DISPUTED' && (
                      <Button size="sm" variant="danger" onClick={() => setDisputeTask(t)}>
                        <ShieldAlert className="w-3.5 h-3.5" /> Resolve Dispute
                      </Button>
                    )}
                  </div>
                </Card>
              );
            })}
          </div>
        )}

        <Modal open={Boolean(scheduleTask)} onClose={() => setScheduleTask(null)} title="Schedule Pickup Slot">
          {scheduleTask && (
            <div className="space-y-4">
              <input
                value={pickupSlot}
                onChange={(e) => setPickupSlot(e.target.value)}
                placeholder="e.g. Today 14:00 - 16:00"
                className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
              />
              <Button
                className="w-full"
                loading={scheduleMutation.isPending}
                onClick={() =>
                  scheduleMutation.mutate({ taskId: scheduleTask.taskId, pickupSchedule: pickupSlot })
                }
              >
                Confirm Pickup Schedule
              </Button>
            </div>
          )}
        </Modal>

        <Modal open={Boolean(pickupTask)} onClose={() => setPickupTask(null)} title="Verify Pickup with Donor OTP">
          {pickupTask && (
            <div className="space-y-4">
              <p className="text-xs text-stone-600 dark:text-stone-400">
                Enter the 6-digit pickup OTP provided by the donor (or centre manager) and record actual quantity collected.
              </p>
              <div>
                <label className="block text-xs font-medium mb-1">6-Digit Pickup OTP</label>
                <input
                  value={pickupCode}
                  onChange={(e) => setPickupCode(e.target.value)}
                  placeholder="123456"
                  className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">Collected Quantity</label>
                  <input
                    type="number"
                    min={1}
                    max={pickupTask.allocatedQty}
                    value={collectedQty}
                    onChange={(e) => setCollectedQty(Number(e.target.value))}
                    className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Observed Condition</label>
                  <select
                    value={pickupCondition}
                    onChange={(e) => setPickupCondition(e.target.value as typeof pickupCondition)}
                    className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
                  >
                    <option value="NEW">New</option>
                    <option value="LIKE_NEW">Like New</option>
                    <option value="GOOD">Good</option>
                    <option value="FAIR">Fair</option>
                  </select>
                </div>
              </div>
              <Button
                className="w-full"
                loading={verifyPickupMutation.isPending}
                disabled={pickupCode.trim().length < 4}
                onClick={() =>
                  verifyPickupMutation.mutate({
                    taskId: pickupTask.taskId,
                    otp: pickupCode,
                    collectedQty: Number(collectedQty),
                  })
                }
              >
                Verify Collection
              </Button>
            </div>
          )}
        </Modal>

        <Modal open={Boolean(confirmTask)} onClose={() => setConfirmTask(null)} title="Confirm Receipt at Destination">
          {confirmTask && (
            <div className="space-y-4">
              {receiverDeliveryOtpHint && (
                <div className="rounded-xl bg-amberwarm-50 dark:bg-amberwarm-700/20 border border-amberwarm-200 p-3 text-xs">
                  Authorized Destination Receipt OTP: <strong>{receiverDeliveryOtpHint}</strong>
                </div>
              )}
              <div>
                <label className="block text-xs font-medium mb-1">Delivery OTP</label>
                <input
                  value={deliveryCode}
                  onChange={(e) => setDeliveryCode(e.target.value)}
                  placeholder="6-digit delivery OTP"
                  className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">
                  Received Quantity (Expected {confirmTask.verifiedPickupQty || confirmTask.allocatedQty})
                </label>
                <input
                  type="number"
                  min={0}
                  max={confirmTask.verifiedPickupQty || confirmTask.allocatedQty}
                  value={receivedQty}
                  onChange={(e) => setReceivedQty(Number(e.target.value))}
                  className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Delivery Remarks (optional)</label>
                <input
                  value={deliveryRemarks}
                  onChange={(e) => setDeliveryRemarks(e.target.value)}
                  placeholder="Received dry and intact"
                  className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Discrepancy Notes (if partial/damaged)</label>
                <input
                  value={discrepancyNotes}
                  onChange={(e) => setDiscrepancyNotes(e.target.value)}
                  placeholder="Optional discrepancy description"
                  className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
                />
              </div>
              <Button
                className="w-full"
                loading={confirmDeliveryMutation.isPending}
                onClick={() => confirmDeliveryMutation.mutate({ taskId: confirmTask.taskId })}
              >
                Confirm Delivery Atomically
              </Button>
            </div>
          )}
        </Modal>

        <Modal open={Boolean(cancelTask)} onClose={() => setCancelTask(null)} title="Cancel Claimed Task">
          {cancelTask && (
            <div className="space-y-4">
              <textarea
                rows={2}
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="Reason for releasing task back to available pool..."
                className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
              />
              <Button
                variant="danger"
                className="w-full"
                loading={cancelMutation.isPending}
                disabled={cancelReason.trim().length < 3}
                onClick={() => cancelMutation.mutate({ taskId: cancelTask.taskId, reason: cancelReason })}
              >
                Release Task
              </Button>
            </div>
          )}
        </Modal>

        <Modal open={Boolean(disputeTask)} onClose={() => setDisputeTask(null)} title="Resolve Delivery Dispute">
          {disputeTask && (
            <div className="space-y-4">
              <textarea
                rows={2}
                value={disputeReason}
                onChange={(e) => setDisputeReason(e.target.value)}
                placeholder="Admin resolution notes..."
                className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
              />
              <Button
                className="w-full"
                loading={resolveDisputeMutation.isPending}
                disabled={disputeReason.trim().length < 3}
                onClick={() =>
                  resolveDisputeMutation.mutate({ taskId: disputeTask.taskId, resolutionNotes: disputeReason })
                }
              >
                Mark Dispute Resolved
              </Button>
            </div>
          )}
        </Modal>
      </div>
    </AppLayout>
  );
}
