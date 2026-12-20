import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { BarChart3 } from 'lucide-react';
import { Card, SkeletonCard, StatusBadge } from '../../components/ui';
import { AppLayout } from '../../layouts/AppLayout';
import { apiFetch } from '../../services/api';
import {
  AnalyticsSummary,
  CollectionCentre,
  ITEM_CATEGORY_LABELS,
  ItemCategory,
  Paginated,
  Shelter,
} from '../../types/api';
import { POLL_INTERVALS } from '../../utils/querySync';

export function AnalyticsPage() {
  const [category, setCategory] = useState('');
  const [centreId, setCentreId] = useState('');
  const [shelterId, setShelterId] = useState('');

  const queryStr = (() => {
    const p = new URLSearchParams();
    if (category) p.set('category', category);
    if (centreId) p.set('centreId', centreId);
    if (shelterId) p.set('shelterId', shelterId);
    return p.toString() ? `?${p.toString()}` : '';
  })();

  const { data, isLoading } = useQuery({
    queryKey: ['analytics-summary', category, centreId, shelterId],
    queryFn: () => apiFetch<AnalyticsSummary>(`/analytics/summary${queryStr}`),
    refetchInterval: POLL_INTERVALS.ANALYTICS,
    refetchIntervalInBackground: false,
  });

  const { data: centres } = useQuery({
    queryKey: ['analytics-centres'],
    queryFn: () => apiFetch<Paginated<CollectionCentre>>('/collection-centres?limit=50'),
    refetchInterval: POLL_INTERVALS.OPERATIONS,
    refetchIntervalInBackground: false,
  });

  const { data: shelters } = useQuery({
    queryKey: ['analytics-shelters'],
    queryFn: () => apiFetch<Paginated<Shelter>>('/shelters?limit=50'),
    refetchInterval: POLL_INTERVALS.OPERATIONS,
    refetchIntervalInBackground: false,
  });

  return (
    <AppLayout>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold flex items-center gap-2">
              <BarChart3 className="w-6 h-6 text-forest-600" /> Analytics & Distribution Reports
            </h1>
            <p className="text-sm text-stone-600 dark:text-stone-400">
              Live database-derived metrics across donors, volunteers, centres, shelters, and stock conservation.
            </p>
          </div>
        </div>

        <Card className="p-4 flex flex-wrap gap-3">
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
          >
            <option value="">All Categories</option>
            {(Object.keys(ITEM_CATEGORY_LABELS) as ItemCategory[]).map((c) => (
              <option key={c} value={c}>
                {ITEM_CATEGORY_LABELS[c]}
              </option>
            ))}
          </select>

          <select
            value={centreId}
            onChange={(e) => setCentreId(e.target.value)}
            className="rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
          >
            <option value="">All Collection Centres</option>
            {(centres?.items ?? []).map((c) => (
              <option key={c.centreId} value={c.centreId}>
                {c.name}
              </option>
            ))}
          </select>

          <select
            value={shelterId}
            onChange={(e) => setShelterId(e.target.value)}
            className="rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
          >
            <option value="">All Shelters</option>
            {(shelters?.items ?? []).map((s) => (
              <option key={s.shelterId} value={s.shelterId}>
                {s.name}
              </option>
            ))}
          </select>
        </Card>

        {isLoading || !data ? (
          <div className="grid sm:grid-cols-3 gap-4">
            <SkeletonCard />
            <SkeletonCard />
            <SkeletonCard />
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              {[
                { label: 'Donors', value: data.totals.totalRegisteredDonors },
                { label: 'Volunteers', value: data.totals.totalVolunteers },
                { label: 'Active Shelters', value: data.totals.activeShelters },
                { label: 'Active Centres', value: data.totals.activeCollectionCentres },
                { label: 'Pledged Remaining', value: data.totals.pledgedItemsRemaining },
                { label: 'Available Stock', value: data.totals.availableInventory },
                { label: 'Reserved Stock', value: data.totals.reservedInventory },
                { label: 'In Transit', value: data.totals.inTransitInventory },
                { label: 'Delivered Items', value: data.totals.deliveredInventory },
                { label: 'Pending Pickups', value: data.totals.pendingPickupTasks },
                { label: 'Completed Runs', value: data.totals.completedDeliveries },
                { label: 'Fulfilment', value: `${data.totals.requirementFulfilmentPct}%` },
              ].map((stat) => (
                <Card key={stat.label} className="p-4">
                  <p className="text-[11px] font-medium text-stone-500 uppercase">{stat.label}</p>
                  <p className="mt-1.5 text-2xl font-bold text-forest-700 dark:text-forest-300">
                    {stat.value}
                  </p>
                </Card>
              ))}
            </div>

            <div className="grid lg:grid-cols-2 gap-6">
              <Card className="p-5">
                <h2 className="font-semibold mb-4">Category Distribution (Pledged vs Verified vs Delivered)</h2>
                <div className="h-72">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.categoryDistribution}>
                      <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
                      <XAxis
                        dataKey="category"
                        tick={{ fontSize: 10 }}
                        tickFormatter={(v) => ITEM_CATEGORY_LABELS[v as ItemCategory]?.slice(0, 8) ?? v}
                      />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Legend />
                      <Bar dataKey="pledgedQty" name="Pledged" fill="#a8a29e" radius={[4, 4, 0, 0]} />
                      <Bar dataKey="verifiedQty" name="Verified" fill="#1b5e3a" radius={[4, 4, 0, 0]} />
                      <Bar dataKey="deliveredQty" name="Delivered" fill="#f59e0b" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </Card>

              <Card className="p-5">
                <h2 className="font-semibold mb-4">Collection Centre Performance</h2>
                <div className="h-72">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.collectionCentrePerformance}>
                      <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
                      <XAxis dataKey="centreName" tick={{ fontSize: 10 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Legend />
                      <Bar dataKey="availableQty" name="Available" fill="#2e8b57" radius={[4, 4, 0, 0]} />
                      <Bar dataKey="reservedQty" name="Reserved" fill="#f59e0b" radius={[4, 4, 0, 0]} />
                      <Bar dataKey="deliveredQty" name="Delivered" fill="#1b5e3a" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </Card>
            </div>

            {data.volunteerPerformance.length > 0 && (
              <Card className="p-5 space-y-3">
                <h2 className="font-semibold">Volunteer Performance</h2>
                <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {data.volunteerPerformance.map((v) => (
                    <div
                      key={v.volunteerId}
                      className="rounded-xl border border-cream-200 dark:border-stone-800 px-3.5 py-2.5 text-sm"
                    >
                      <p className="font-medium">{v.volunteerName}</p>
                      <p className="text-xs text-stone-500">
                        Completed Runs: {v.completedTasks} • Delivered Items: {v.deliveredItems}
                      </p>
                    </div>
                  ))}
                </div>
              </Card>
            )}

            <Card className="p-5 space-y-3">
              <h2 className="font-semibold">Unfulfilled Shelter Requirements ({data.unfulfilledRequirements.length})</h2>
              {data.unfulfilledRequirements.length === 0 ? (
                <p className="text-sm text-stone-500">All active shelter requirements are fulfilled.</p>
              ) : (
                <div className="space-y-2">
                  {data.unfulfilledRequirements.map((r) => (
                    <div
                      key={r.requirementId}
                      className="flex items-center justify-between rounded-xl border border-cream-200 dark:border-stone-800 px-3.5 py-2.5 text-sm"
                    >
                      <div>
                        <p className="font-medium">
                          {r.shelterName} — {r.outstandingQty} {ITEM_CATEGORY_LABELS[r.category]} remaining
                        </p>
                        <p className="text-xs text-stone-500">
                          Requested {r.requestedQty} • Delivered {r.deliveredQty}
                        </p>
                      </div>
                      <StatusBadge status={r.urgency} />
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </>
        )}
      </div>
    </AppLayout>
  );
}
