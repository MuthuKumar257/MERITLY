import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Clock, KeyRound, RefreshCw, ShieldCheck, Sliders } from 'lucide-react';
import { Button, Card, Modal, StatusBadge } from '../../components/ui';
import { useToast } from '../../contexts/ToastContext';
import { AppLayout } from '../../layouts/AppLayout';
import { apiFetch } from '../../services/api';
import {
  AllocationWeights,
  AuditLog,
  CollectionCentre,
  Paginated,
  Shelter,
  UserProfile,
} from '../../types/api';
import { invalidateAllOperationalQueries, POLL_INTERVALS } from '../../utils/querySync';

export function AdminPage() {
  const { pushToast } = useToast();
  const qc = useQueryClient();

  const { data: usersData } = useQuery({
    queryKey: ['admin-users'],
    queryFn: () => apiFetch<Paginated<UserProfile>>('/admin/users?limit=50'),
    refetchInterval: POLL_INTERVALS.OPERATIONS,
    refetchIntervalInBackground: false,
  });

  const { data: centresData } = useQuery({
    queryKey: ['admin-centres'],
    queryFn: () => apiFetch<Paginated<CollectionCentre>>('/collection-centres?limit=50'),
    refetchInterval: POLL_INTERVALS.OPERATIONS,
    refetchIntervalInBackground: false,
  });

  const { data: sheltersData } = useQuery({
    queryKey: ['admin-shelters'],
    queryFn: () => apiFetch<Paginated<Shelter>>('/shelters?limit=50'),
    refetchInterval: POLL_INTERVALS.OPERATIONS,
    refetchIntervalInBackground: false,
  });

  const { data: auditData } = useQuery({
    queryKey: ['admin-audit'],
    queryFn: () => apiFetch<Paginated<AuditLog>>('/admin/audit-logs?limit=30'),
    refetchInterval: POLL_INTERVALS.OPERATIONS,
    refetchIntervalInBackground: false,
  });

  const { data: weightsData } = useQuery({
    queryKey: ['admin-settings'],
    queryFn: () => apiFetch<AllocationWeights>('/admin/settings'),
  });

  const [wUrgency, setWUrgency] = useState(0.4);
  const [wUnmet, setWUnmet] = useState(0.3);
  const [wProximity, setWProximity] = useState(0.2);
  const [wWaiting, setWWaiting] = useState(0.1);
  const [resetTarget, setResetTarget] = useState<UserProfile | null>(null);
  const [resetPasswordVal, setResetPasswordVal] = useState('');
  const [resetReason, setResetReason] = useState('');

  useEffect(() => {
    if (weightsData) {
      setWUrgency(weightsData.urgency);
      setWUnmet(weightsData.unmetDemand);
      setWProximity(weightsData.proximity);
      setWWaiting(weightsData.waitingTime);
    }
  }, [weightsData]);

  const userStatusMutation = useMutation({
    mutationFn: (vars: { userId: string; approvalStatus: string; reason: string }) =>
      apiFetch(`/admin/users/${vars.userId}/status`, {
        method: 'PATCH',
        body: { approvalStatus: vars.approvalStatus, reason: vars.reason },
      }),
    onSuccess: () => {
      pushToast('success', 'User status updated');
      invalidateAllOperationalQueries(qc);
    },
    onError: (err: Error) => pushToast('error', err.message),
  });

  const verifyOrgMutation = useMutation({
    mutationFn: (vars: { kind: 'collection-centres' | 'shelters'; id: string; verificationStatus: string }) =>
      apiFetch(`/${vars.kind}/${vars.id}`, {
        method: 'PATCH',
        body: { verificationStatus: vars.verificationStatus },
      }),
    onSuccess: () => {
      pushToast('success', 'Organization verification updated');
      invalidateAllOperationalQueries(qc);
    },
    onError: (err: Error) => pushToast('error', err.message),
  });

  const weightsMutation = useMutation({
    mutationFn: () =>
      apiFetch('/admin/settings', {
        method: 'PATCH',
        body: {
          urgency: Number(wUrgency),
          unmetDemand: Number(wUnmet),
          proximity: Number(wProximity),
          waitingTime: Number(wWaiting),
        },
      }),
    onSuccess: () => {
      pushToast('success', 'Allocation weights updated');
      invalidateAllOperationalQueries(qc);
    },
    onError: (err: Error) => pushToast('error', err.message),
  });

  const cleanupMutation = useMutation({
    mutationFn: () => apiFetch<{ checked: number; released: number }>('/admin/cleanup-reservations', { method: 'POST', body: {} }),
    onSuccess: (res) => {
      pushToast('success', `Checked ${res.checked} allocations; released ${res.released} expired reservation(s).`);
      invalidateAllOperationalQueries(qc);
    },
    onError: (err: Error) => pushToast('error', err.message),
  });

  const adminResetPwMutation = useMutation({
    mutationFn: (vars: { userId: string; newPassword: string; reason?: string }) =>
      apiFetch(`/admin/users/${vars.userId}/reset-password`, {
        method: 'POST',
        body: { newPassword: vars.newPassword, reason: vars.reason || undefined },
      }),
    onSuccess: () => {
      pushToast('success', 'Temporary password set and existing sessions revoked');
      setResetTarget(null);
      setResetPasswordVal('');
      setResetReason('');
      void qc.invalidateQueries({ queryKey: ['admin-audit'] });
    },
    onError: (err: Error) => pushToast('error', err.message),
  });

  const weightSum = Number(wUrgency) + Number(wUnmet) + Number(wProximity) + Number(wWaiting);

  return (
    <AppLayout>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold flex items-center gap-2">
              <ShieldCheck className="w-6 h-6 text-forest-600" /> Administrator Governance
            </h1>
            <p className="text-sm text-stone-600 dark:text-stone-400">
              Approve manager roles, verify collection centres and shelters, configure priority weights, and clean expired reservations.
            </p>
          </div>
          <Button
            variant="secondary"
            loading={cleanupMutation.isPending}
            onClick={() => cleanupMutation.mutate()}
          >
            <RefreshCw className="w-4 h-4" /> Cleanup Expired Reservations
          </Button>
        </div>

        <Card className="p-5 space-y-4">
          <h2 className="font-semibold flex items-center gap-2">
            <Sliders className="w-4 h-4 text-forest-600" /> Allocation Priority Weights (Sum must equal 1.00)
          </h2>
          <div className="grid sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">Urgency</label>
              <input
                type="number"
                step="0.05"
                min="0"
                max="1"
                value={wUrgency}
                onChange={(e) => setWUrgency(Number(e.target.value))}
                className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Unmet Demand</label>
              <input
                type="number"
                step="0.05"
                min="0"
                max="1"
                value={wUnmet}
                onChange={(e) => setWUnmet(Number(e.target.value))}
                className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Proximity</label>
              <input
                type="number"
                step="0.05"
                min="0"
                max="1"
                value={wProximity}
                onChange={(e) => setWProximity(Number(e.target.value))}
                className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Waiting Time</label>
              <input
                type="number"
                step="0.05"
                min="0"
                max="1"
                value={wWaiting}
                onChange={(e) => setWWaiting(Number(e.target.value))}
                className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
              />
            </div>
          </div>
          <div className="flex items-center justify-between flex-wrap gap-3">
            <span className="text-xs text-stone-500">Current Sum: {weightSum.toFixed(2)}</span>
            <Button
              size="sm"
              loading={weightsMutation.isPending}
              disabled={Math.abs(weightSum - 1) >= 0.001}
              onClick={() => weightsMutation.mutate()}
            >
              Save Weights
            </Button>
          </div>
        </Card>

        <div className="grid lg:grid-cols-2 gap-6">
          <Card className="p-5 space-y-3">
            <h2 className="font-semibold">User Role Approvals</h2>
            <div className="space-y-2.5 max-h-80 overflow-y-auto pr-1">
              {(usersData?.items ?? []).map((u) => (
                <div
                  key={u.userId}
                  className="rounded-xl border border-cream-200 dark:border-stone-800 p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div>
                    <p className="font-semibold text-sm">{u.name}</p>
                    <p className="text-stone-500">
                      {u.email} • {u.role}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <StatusBadge status={u.approvalStatus} />
                    {u.role !== 'ADMIN' && u.approvalStatus !== 'APPROVED' && (
                      <Button
                        size="sm"
                        onClick={() =>
                          userStatusMutation.mutate({
                            userId: u.userId,
                            approvalStatus: 'APPROVED',
                            reason: 'Verified by administrator',
                          })
                        }
                      >
                        Approve
                      </Button>
                    )}
                    {u.role !== 'ADMIN' && u.approvalStatus !== 'SUSPENDED' && (
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={() =>
                          userStatusMutation.mutate({
                            userId: u.userId,
                            approvalStatus: 'SUSPENDED',
                            reason: 'Suspended by administrator',
                          })
                        }
                      >
                        Suspend
                      </Button>
                    )}
                    {u.role !== 'ADMIN' && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => setResetTarget(u)}
                      >
                        <KeyRound className="w-3.5 h-3.5" /> Reset Password
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </Card>

          <Card className="p-5 space-y-3">
            <h2 className="font-semibold">Collection Centres & Shelters Verification</h2>
            <div className="space-y-2.5 max-h-80 overflow-y-auto pr-1">
              {(centresData?.items ?? []).length === 0 && (sheltersData?.items ?? []).length === 0 && (
                <p className="text-xs text-stone-500 py-4 text-center">
                  No collection centres or shelters registered yet. Approved managers register their organisation from Profile & Setup.
                </p>
              )}
              {(centresData?.items ?? []).map((c) => (
                <div
                  key={c.centreId}
                  className="rounded-xl border border-cream-200 dark:border-stone-800 p-3 flex items-center justify-between gap-2 text-xs"
                >
                  <div>
                    <p className="font-semibold text-sm">Centre: {c.name}</p>
                    <p className="text-stone-500">{c.location.address}</p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <StatusBadge status={c.verificationStatus} />
                    {c.verificationStatus !== 'VERIFIED' && (
                      <Button
                        size="sm"
                        onClick={() =>
                          verifyOrgMutation.mutate({
                            kind: 'collection-centres',
                            id: c.centreId,
                            verificationStatus: 'VERIFIED',
                          })
                        }
                      >
                        Verify
                      </Button>
                    )}
                  </div>
                </div>
              ))}
              {(sheltersData?.items ?? []).map((s) => (
                <div
                  key={s.shelterId}
                  className="rounded-xl border border-cream-200 dark:border-stone-800 p-3 flex items-center justify-between gap-2 text-xs"
                >
                  <div>
                    <p className="font-semibold text-sm">Shelter: {s.name}</p>
                    <p className="text-stone-500">
                      {s.location.address} • {s.beneficiaryCount} beneficiaries
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <StatusBadge status={s.verificationStatus} />
                    {s.verificationStatus !== 'VERIFIED' && (
                      <Button
                        size="sm"
                        onClick={() =>
                          verifyOrgMutation.mutate({
                            kind: 'shelters',
                            id: s.shelterId,
                            verificationStatus: 'VERIFIED',
                          })
                        }
                      >
                        Verify
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </div>

        <Card className="p-5 space-y-3">
          <h2 className="font-semibold flex items-center gap-2">
            <Clock className="w-4 h-4 text-forest-600" /> Audit Logs
          </h2>
          <div className="space-y-2 max-h-80 overflow-y-auto pr-1 text-xs">
            {(auditData?.items ?? []).map((log) => (
              <div
                key={log.auditId}
                className="rounded-xl border border-cream-200 dark:border-stone-800 px-3 py-2 flex flex-wrap justify-between gap-2"
              >
                <div>
                  <span className="font-semibold text-forest-700 dark:text-forest-300">{log.action}</span>{' '}
                  • {log.entityType} ({log.entityId}) • by {log.actorRole}
                  {log.reason && <p className="text-stone-500 mt-0.5">Reason: {log.reason}</p>}
                </div>
                <span className="text-stone-500">{new Date(log.createdAt).toLocaleString()}</span>
              </div>
            ))}
          </div>
        </Card>

        <Modal open={Boolean(resetTarget)} onClose={() => setResetTarget(null)} title="Administrator-Assisted Password Reset">
          {resetTarget && (
            <div className="space-y-4">
              <p className="text-xs text-stone-600 dark:text-stone-400">
                Set a temporary password for <strong>{resetTarget.email}</strong>. All existing active sessions for this user will be revoked immediately.
              </p>
              <div>
                <label className="block text-xs font-medium mb-1">Temporary Password (min 8 chars, upper, lower, digit)</label>
                <input
                  type="password"
                  value={resetPasswordVal}
                  onChange={(e) => setResetPasswordVal(e.target.value)}
                  className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Audit Reason (optional)</label>
                <input
                  value={resetReason}
                  onChange={(e) => setResetReason(e.target.value)}
                  placeholder="User locked out recovery request"
                  className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
                />
              </div>
              <Button
                className="w-full"
                loading={adminResetPwMutation.isPending}
                disabled={resetPasswordVal.length < 8}
                onClick={() =>
                  adminResetPwMutation.mutate({
                    userId: resetTarget.userId,
                    newPassword: resetPasswordVal,
                    reason: resetReason,
                  })
                }
              >
                Reset User Password
              </Button>
            </div>
          )}
        </Modal>
      </div>
    </AppLayout>
  );
}
