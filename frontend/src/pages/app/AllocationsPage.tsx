import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Info, Sparkles } from 'lucide-react';
import { Button, Card, EmptyState, Modal, SkeletonCard, StatusBadge } from '../../components/ui';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { AppLayout } from '../../layouts/AppLayout';
import { apiFetch } from '../../services/api';
import {
  Allocation,
  AllocationRecommendation,
  AllocationWeights,
  ITEM_CATEGORY_LABELS,
  Paginated,
} from '../../types/api';
import { invalidateAllOperationalQueries, POLL_INTERVALS } from '../../utils/querySync';

export function AllocationsPage() {
  const { user } = useAuth();
  const { pushToast } = useToast();
  const qc = useQueryClient();

  const [recommendations, setRecommendations] = useState<AllocationRecommendation[] | null>(null);
  const [weightsSnapshot, setWeightsSnapshot] = useState<AllocationWeights | null>(null);
  const [overrideTarget, setOverrideTarget] = useState<AllocationRecommendation | null>(null);
  const [overrideQty, setOverrideQty] = useState(0);
  const [overrideReason, setOverrideReason] = useState('');

  const { data: allocData, isLoading } = useQuery({
    queryKey: ['allocations'],
    queryFn: () => apiFetch<Paginated<Allocation>>('/allocations?limit=50'),
    refetchInterval: POLL_INTERVALS.OPERATIONS,
    refetchIntervalInBackground: false,
  });

  const recommendMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ weights: AllocationWeights; recommendations: AllocationRecommendation[] }>(
        '/allocations/recommend',
        {
          method: 'POST',
          body: {},
        },
      ),
    onSuccess: (res) => {
      setWeightsSnapshot(res.weights);
      setRecommendations(res.recommendations);
      pushToast('info', `Generated ${res.recommendations.length} allocation recommendation(s)`);
    },
    onError: (err: Error) => pushToast('error', err.message),
  });

  const confirmMutation = useMutation({
    mutationFn: (vars: {
      allocations: Array<{
        sourceType: 'DONOR' | 'COLLECTION_CENTRE';
        donationId?: string;
        centreId?: string;
        destinationType: 'SHELTER' | 'COLLECTION_CENTRE';
        destinationId?: string;
        requirementId?: string;
        quantity: number;
      }>;
      overrideReason?: string;
    }) =>
      apiFetch('/allocations/confirm', {
        method: 'POST',
        body: {
          ...vars,
          idempotencyKey: `ui-alloc-${Date.now()}-${vars.allocations[0]?.requirementId ?? vars.allocations[0]?.donationId}`,
        },
      }),
    onSuccess: () => {
      pushToast('success', 'Stock reserved atomically and delivery task created');
      setRecommendations(null);
      setOverrideTarget(null);
      setOverrideReason('');
      invalidateAllOperationalQueries(qc);
    },
    onError: (err: Error) => {
      pushToast('error', err.message);
      invalidateAllOperationalQueries(qc);
    },
  });

  const canManage = user?.role === 'ADMIN' || user?.role === 'COLLECTION_MANAGER';

  return (
    <AppLayout>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold">Intelligent Allocation Engine</h1>
            <p className="text-sm text-stone-600 dark:text-stone-400">
              Deterministic priority scoring: Urgency + Unmet Demand + Haversine Proximity + Waiting Time.
            </p>
          </div>
          {canManage && (
            <Button onClick={() => recommendMutation.mutate()} loading={recommendMutation.isPending}>
              <Sparkles className="w-4 h-4" /> Generate Recommendations
            </Button>
          )}
        </div>

        {weightsSnapshot && (
          <Card className="p-4 flex flex-wrap items-center gap-4 text-xs text-stone-600 dark:text-stone-300">
            <span className="font-semibold text-forest-700 dark:text-forest-300 flex items-center gap-1.5">
              <Info className="w-4 h-4" /> Active Priority Weights:
            </span>
            <span>Urgency: {(weightsSnapshot.urgency * 100).toFixed(0)}%</span>
            <span>Unmet Demand: {(weightsSnapshot.unmetDemand * 100).toFixed(0)}%</span>
            <span>Proximity: {(weightsSnapshot.proximity * 100).toFixed(0)}%</span>
            <span>Waiting Time: {(weightsSnapshot.waitingTime * 100).toFixed(0)}%</span>
          </Card>
        )}

        {recommendations && (
          <Card className="p-5 space-y-4 border-forest-300 dark:border-forest-700">
            <div className="flex items-center justify-between flex-wrap gap-3">
              <h2 className="font-semibold text-base">
                Recommended Allocations ({recommendations.length})
              </h2>
              {recommendations.length > 0 && (
                <Button
                  size="sm"
                  loading={confirmMutation.isPending}
                  onClick={() =>
                    confirmMutation.mutate({
                      allocations: recommendations.map((r) => ({
                        sourceType: r.sourceType,
                        donationId: r.donationId,
                        centreId: r.centreId,
                        destinationType: r.destinationType,
                        destinationId: r.destinationId,
                        requirementId: r.requirementId,
                        quantity: r.recommendedQty,
                      })),
                    })
                  }
                >
                  <CheckCircle2 className="w-4 h-4" /> Confirm All Recommendations
                </Button>
              )}
            </div>

            {recommendations.length === 0 ? (
              <p className="text-sm text-stone-500">No compatible stock & active shelter requirements matched right now.</p>
            ) : (
              <div className="space-y-3">
                {recommendations.map((rec, i) => (
                  <div
                    key={`${rec.destinationId}-${rec.requirementId ?? rec.donationId}-${i}`}
                    className="rounded-xl border border-cream-200 dark:border-stone-800 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                  >
                    <div className="space-y-1">
                      <p className="font-semibold text-sm">
                        {rec.recommendedQty} {ITEM_CATEGORY_LABELS[rec.category]} • {rec.centreName} →{' '}
                        {rec.destinationName}
                      </p>
                      <p className="text-xs text-stone-600 dark:text-stone-400">{rec.explanation}</p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <Button
                        size="sm"
                        onClick={() =>
                          confirmMutation.mutate({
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
                          })
                        }
                      >
                        Confirm
                      </Button>
                      {user?.role === 'ADMIN' && (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            setOverrideTarget(rec);
                            setOverrideQty(rec.recommendedQty);
                          }}
                        >
                          Override Qty
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        )}

        <div>
          <h2 className="text-lg font-semibold mb-3">Committed Allocations</h2>
          {isLoading ? (
            <SkeletonCard />
          ) : !allocData || allocData.items.length === 0 ? (
            <EmptyState
              icon={<Sparkles className="w-6 h-6" />}
              title="No allocations committed yet"
              description="Generate recommendations above to atomically reserve stock for waiting shelters."
            />
          ) : (
            <div className="space-y-3">
              {allocData.items.map((a) => (
                <Card key={a.allocationId} className="p-4 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-sm">
                      {a.allocatedQty} {ITEM_CATEGORY_LABELS[a.category]} • {a.sourceType} → {a.destinationType}
                    </span>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-medium text-forest-700 dark:text-forest-300">
                        Priority {a.priorityScore.toFixed(1)}/100
                      </span>
                      <StatusBadge status={a.status} />
                    </div>
                  </div>
                  <p className="text-xs text-stone-600 dark:text-stone-400">{a.explanation}</p>
                  {a.overrideReason && (
                    <p className="text-xs text-amberwarm-600 dark:text-amberwarm-300">
                      Admin Override Reason: {a.overrideReason}
                    </p>
                  )}
                </Card>
              ))}
            </div>
          )}
        </div>

        <Modal open={Boolean(overrideTarget)} onClose={() => setOverrideTarget(null)} title="Administrator Allocation Override">
          {overrideTarget && (
            <div className="space-y-4">
              <p className="text-xs text-stone-600 dark:text-stone-400">
                Override requires a mandatory audit reason and still enforces inventory conservation.
              </p>
              <div>
                <label className="block text-xs font-medium mb-1">Override Quantity</label>
                <input
                  type="number"
                  min={1}
                  value={overrideQty}
                  onChange={(e) => setOverrideQty(Number(e.target.value))}
                  className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Mandatory Override Reason</label>
                <textarea
                  rows={2}
                  value={overrideReason}
                  onChange={(e) => setOverrideReason(e.target.value)}
                  className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
                  placeholder="Emergency severe cold wave priority adjustment"
                />
              </div>
              <Button
                className="w-full"
                loading={confirmMutation.isPending}
                disabled={overrideReason.trim().length < 3}
                onClick={() =>
                  confirmMutation.mutate({
                    allocations: [
                      {
                        sourceType: overrideTarget.sourceType,
                        donationId: overrideTarget.donationId,
                        centreId: overrideTarget.centreId,
                        destinationType: overrideTarget.destinationType,
                        destinationId: overrideTarget.destinationId,
                        requirementId: overrideTarget.requirementId,
                        quantity: Number(overrideQty),
                      },
                    ],
                    overrideReason: overrideReason.trim(),
                  })
                }
              >
                Confirm Override Allocation
              </Button>
            </div>
          )}
        </Modal>
      </div>
    </AppLayout>
  );
}
