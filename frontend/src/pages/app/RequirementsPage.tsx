import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, Edit3, Plus, XCircle } from 'lucide-react';
import { Button, Card, EmptyState, Modal, SkeletonCard, StatusBadge } from '../../components/ui';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { AppLayout } from '../../layouts/AppLayout';
import { apiFetch } from '../../services/api';
import {
  ITEM_CATEGORY_LABELS,
  ItemCategory,
  Paginated,
  Shelter,
  ShelterRequirement,
} from '../../types/api';
import { invalidateAllOperationalQueries, POLL_INTERVALS } from '../../utils/querySync';

const CATEGORIES = Object.keys(ITEM_CATEGORY_LABELS) as ItemCategory[];

export function RequirementsPage() {
  const { user } = useAuth();
  const { pushToast } = useToast();
  const qc = useQueryClient();

  const [createOpen, setCreateOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<ShelterRequirement | null>(null);
  const [cancelTarget, setCancelTarget] = useState<ShelterRequirement | null>(null);

  const [shelterId, setShelterId] = useState('');
  const [category, setCategory] = useState<ItemCategory>('BLANKETS');
  const [requestedQty, setRequestedQty] = useState(70);
  const [urgency, setUrgency] = useState<'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW'>('CRITICAL');
  const [requiredBy, setRequiredBy] = useState(() =>
    new Date(Date.now() + 24 * 3600_000).toISOString().slice(0, 16),
  );
  const [notes, setNotes] = useState('');
  const [cancelReason, setCancelReason] = useState('');

  const { data: reqsData, isLoading } = useQuery({
    queryKey: ['requirements'],
    queryFn: () => apiFetch<Paginated<ShelterRequirement>>('/requirements?limit=50'),
    refetchInterval: POLL_INTERVALS.OPERATIONS,
    refetchIntervalInBackground: false,
  });

  const { data: sheltersData } = useQuery({
    queryKey: ['shelters-mine'],
    queryFn: () => apiFetch<Paginated<Shelter>>('/shelters?verifiedOnly=true&limit=50'),
    refetchInterval: POLL_INTERVALS.OPERATIONS,
    refetchIntervalInBackground: false,
  });

  const createMutation = useMutation({
    mutationFn: () =>
      apiFetch<ShelterRequirement>('/requirements', {
        method: 'POST',
        body: {
          shelterId: shelterId || sheltersData?.items[0]?.shelterId,
          category,
          requestedQty: Number(requestedQty),
          urgency,
          requiredBy: new Date(requiredBy).toISOString(),
          notes: notes || undefined,
        },
      }),
    onSuccess: () => {
      pushToast('success', 'Shelter requirement submitted');
      setCreateOpen(false);
      setNotes('');
      invalidateAllOperationalQueries(qc);
    },
    onError: (err: Error) => pushToast('error', err.message),
  });

  const updateMutation = useMutation({
    mutationFn: (vars: { id: string; requestedQty: number; urgency: string }) =>
      apiFetch(`/requirements/${vars.id}`, {
        method: 'PATCH',
        body: { requestedQty: vars.requestedQty, urgency: vars.urgency },
      }),
    onSuccess: () => {
      pushToast('success', 'Requirement updated safely');
      setEditTarget(null);
      invalidateAllOperationalQueries(qc);
    },
    onError: (err: Error) => pushToast('error', err.message),
  });

  const cancelMutation = useMutation({
    mutationFn: (vars: { id: string; reason?: string }) =>
      apiFetch<{ releasedQty: number }>(`/requirements/${vars.id}/cancel`, {
        method: 'POST',
        body: { reason: vars.reason || undefined },
      }),
    onSuccess: (res) => {
      pushToast('success', `Requirement cancelled (${res.releasedQty} uncollected units released)`);
      setCancelTarget(null);
      setCancelReason('');
      invalidateAllOperationalQueries(qc);
    },
    onError: (err: Error) => pushToast('error', err.message),
  });

  const canSubmit = user?.role === 'SHELTER_MANAGER';
  const canManage = user?.role === 'SHELTER_MANAGER' || user?.role === 'ADMIN';

  return (
    <AppLayout>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold">Shelter Requirements</h1>
            <p className="text-sm text-stone-600 dark:text-stone-400">
              {user?.role === 'ADMIN'
                ? 'Monitor shelter item needs across the network. Only verified Shelter Managers submit requirements; Administrators approve shelters in Administration.'
                : 'Declare needed winter items, urgency levels, and track partial/complete fulfilment.'}
            </p>
          </div>
          {canSubmit && (
            <Button
              onClick={() => {
                if (!shelterId && sheltersData?.items[0]) setShelterId(sheltersData.items[0].shelterId);
                setCreateOpen(true);
              }}
            >
              <Plus className="w-4 h-4" /> Submit Requirement
            </Button>
          )}
        </div>

        {isLoading ? (
          <div className="grid sm:grid-cols-2 gap-4">
            <SkeletonCard />
            <SkeletonCard />
          </div>
        ) : !reqsData || reqsData.items.length === 0 ? (
          <EmptyState
            icon={<Building2 className="w-6 h-6" />}
            title="No shelter requirements yet"
            description="Only verified Shelter Managers can submit requirements for blankets, jackets, and winter essentials."
          />
        ) : (
          <div className="grid gap-4">
            {reqsData.items.map((r) => (
              <Card key={r.requirementId} className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-base">
                      {r.shelterName} — {r.requestedQty} {ITEM_CATEGORY_LABELS[r.category]}
                    </span>
                    <StatusBadge status={r.urgency} />
                    <StatusBadge status={r.status} />
                  </div>
                  <p className="text-sm text-stone-600 dark:text-stone-300">
                    Reserved: <strong>{r.reservedQty}</strong> • Delivered: <strong>{r.deliveredQty}</strong> •
                    Outstanding: <strong>{r.outstandingQty}</strong>
                  </p>
                  <p className="text-xs text-stone-500">
                    Beneficiaries: {r.beneficiaryCount} • Required by: {new Date(r.requiredBy).toLocaleString()} •{' '}
                    {r.locationAddress}
                  </p>
                  {r.notes && <p className="text-xs text-stone-500 italic">{r.notes}</p>}
                </div>

                {canManage && !['FULFILLED', 'CANCELLED', 'EXPIRED'].includes(r.status) && (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setEditTarget(r);
                        setRequestedQty(r.requestedQty);
                        setUrgency(r.urgency);
                      }}
                    >
                      <Edit3 className="w-3.5 h-3.5" /> Update
                    </Button>
                    <Button size="sm" variant="danger" onClick={() => setCancelTarget(r)}>
                      <XCircle className="w-3.5 h-3.5" /> Cancel
                    </Button>
                  </div>
                )}
              </Card>
            ))}
          </div>
        )}

        <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Submit Shelter Requirement">
          <div className="space-y-4">
            <div>
              <label className="block text-xs font-medium mb-1">Verified Shelter</label>
              <select
                value={shelterId}
                onChange={(e) => setShelterId(e.target.value)}
                className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
              >
                {(sheltersData?.items ?? []).map((s) => (
                  <option key={s.shelterId} value={s.shelterId}>
                    {s.name} ({s.beneficiaryCount} beneficiaries)
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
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
                <label className="block text-xs font-medium mb-1">Quantity Needed</label>
                <input
                  type="number"
                  min={1}
                  value={requestedQty}
                  onChange={(e) => setRequestedQty(Number(e.target.value))}
                  className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium mb-1">Urgency</label>
                <select
                  value={urgency}
                  onChange={(e) => setUrgency(e.target.value as typeof urgency)}
                  className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
                >
                  <option value="CRITICAL">Critical</option>
                  <option value="HIGH">High</option>
                  <option value="MEDIUM">Medium</option>
                  <option value="LOW">Low</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Required By</label>
                <input
                  type="datetime-local"
                  value={requiredBy}
                  onChange={(e) => setRequiredBy(e.target.value)}
                  className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Notes (optional)</label>
              <input
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
                placeholder="Urgent cold wave shelter demand"
              />
            </div>
            <Button className="w-full" loading={createMutation.isPending} onClick={() => createMutation.mutate()}>
              Submit Requirement
            </Button>
          </div>
        </Modal>

        <Modal open={Boolean(editTarget)} onClose={() => setEditTarget(null)} title="Update Requirement">
          {editTarget && (
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-medium mb-1">Requested Quantity</label>
                <input
                  type="number"
                  min={Math.max(1, editTarget.deliveredQty)}
                  value={requestedQty}
                  onChange={(e) => setRequestedQty(Number(e.target.value))}
                  className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Urgency</label>
                <select
                  value={urgency}
                  onChange={(e) => setUrgency(e.target.value as typeof urgency)}
                  className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
                >
                  <option value="CRITICAL">Critical</option>
                  <option value="HIGH">High</option>
                  <option value="MEDIUM">Medium</option>
                  <option value="LOW">Low</option>
                </select>
              </div>
              <Button
                className="w-full"
                loading={updateMutation.isPending}
                onClick={() =>
                  updateMutation.mutate({
                    id: editTarget.requirementId,
                    requestedQty: Number(requestedQty),
                    urgency,
                  })
                }
              >
                Save Update
              </Button>
            </div>
          )}
        </Modal>

        <Modal open={Boolean(cancelTarget)} onClose={() => setCancelTarget(null)} title="Cancel Requirement">
          {cancelTarget && (
            <div className="space-y-4">
              <p className="text-sm text-stone-600 dark:text-stone-300">
                Uncollected reserved stock for {cancelTarget.shelterName} will be returned atomically.
              </p>
              <input
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="Reason for cancellation (optional)"
                className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
              />
              <Button
                variant="danger"
                className="w-full"
                loading={cancelMutation.isPending}
                onClick={() =>
                  cancelMutation.mutate({ id: cancelTarget.requirementId, reason: cancelReason })
                }
              >
                Confirm Cancellation
              </Button>
            </div>
          )}
        </Modal>
      </div>
    </AppLayout>
  );
}
