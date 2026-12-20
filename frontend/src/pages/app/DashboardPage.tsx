import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  Boxes,
  Building2,
  CheckCircle2,
  HeartHandshake,
  ShieldCheck,
  Sparkles,
  Truck,
} from 'lucide-react';
import { Button, Card, SkeletonCard, StatusBadge } from '../../components/ui';
import { useAuth } from '../../contexts/AuthContext';
import { AppLayout } from '../../layouts/AppLayout';
import { apiFetch } from '../../services/api';
import { AnalyticsSummary, DeliveryTask, Donation, Paginated, ShelterRequirement } from '../../types/api';
import { POLL_INTERVALS } from '../../utils/querySync';

export function DashboardPage() {
  const { user } = useAuth();
  const { data: summary, isLoading: sumLoading } = useQuery({
    queryKey: ['analytics-summary-dash'],
    queryFn: () => apiFetch<AnalyticsSummary>('/analytics/summary'),
    refetchInterval: POLL_INTERVALS.ANALYTICS,
    refetchIntervalInBackground: false,
  });

  const { data: donations } = useQuery({
    queryKey: ['dash-donations'],
    queryFn: () => apiFetch<Paginated<Donation>>('/donations?limit=5'),
    enabled: ['DONOR', 'COLLECTION_MANAGER', 'ADMIN'].includes(user?.role ?? ''),
    refetchInterval: POLL_INTERVALS.OPERATIONS,
    refetchIntervalInBackground: false,
  });

  const { data: tasks } = useQuery({
    queryKey: ['dash-tasks'],
    queryFn: () =>
      apiFetch<Paginated<DeliveryTask>>(
        user?.role === 'VOLUNTEER' ? '/delivery-tasks?status=AVAILABLE&limit=5' : '/delivery-tasks?limit=5',
      ),
    enabled: ['DONOR', 'VOLUNTEER', 'COLLECTION_MANAGER', 'SHELTER_MANAGER', 'ADMIN'].includes(user?.role ?? ''),
    refetchInterval: POLL_INTERVALS.TASKS,
    refetchIntervalInBackground: false,
  });

  const { data: reqs } = useQuery({
    queryKey: ['dash-reqs'],
    queryFn: () => apiFetch<Paginated<ShelterRequirement>>('/requirements?limit=5'),
    enabled: ['SHELTER_MANAGER', 'COLLECTION_MANAGER', 'ADMIN'].includes(user?.role ?? ''),
    refetchInterval: POLL_INTERVALS.OPERATIONS,
    refetchIntervalInBackground: false,
  });

  if (!user) return null;

  return (
    <AppLayout>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold">Welcome, {user.name}</h1>
            <p className="text-sm text-stone-600 dark:text-stone-400">
              {user.role.replaceAll('_', ' ')} Portal • Real-time operational overview
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {user.role === 'DONOR' && (
              <Link to="/donations">
                <Button>
                  <HeartHandshake className="w-4 h-4" /> Create Donation
                </Button>
              </Link>
            )}
            {user.role === 'COLLECTION_MANAGER' && (
              <Link to="/donations">
                <Button>
                  <CheckCircle2 className="w-4 h-4" /> Verify Incoming Stock
                </Button>
              </Link>
            )}
            {user.role === 'SHELTER_MANAGER' && (
              <Link to="/requirements">
                <Button>
                  <Building2 className="w-4 h-4" /> Submit Requirement
                </Button>
              </Link>
            )}
            {user.role === 'VOLUNTEER' && (
              <Link to="/tasks">
                <Button>
                  <Truck className="w-4 h-4" /> Browse Available Runs
                </Button>
              </Link>
            )}
            {user.role === 'ADMIN' && (
              <Link to="/allocations">
                <Button>
                  <Sparkles className="w-4 h-4" /> Run Allocation Engine
                </Button>
              </Link>
            )}
          </div>
        </div>

        {sumLoading ? (
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <SkeletonCard />
            <SkeletonCard />
            <SkeletonCard />
            <SkeletonCard />
          </div>
        ) : summary ? (
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <Card className="p-5">
              <p className="text-xs font-medium text-stone-500 uppercase">Available Inventory</p>
              <p className="mt-2 text-3xl font-bold text-forest-700 dark:text-forest-300">
                {summary.totals.availableInventory}
              </p>
              <p className="mt-1 text-xs text-stone-500">
                Reserved: {summary.totals.reservedInventory} • In-Transit: {summary.totals.inTransitInventory}
              </p>
            </Card>
            <Card className="p-5">
              <p className="text-xs font-medium text-stone-500 uppercase">Delivered Items</p>
              <p className="mt-2 text-3xl font-bold text-forest-700 dark:text-forest-300">
                {summary.totals.deliveredInventory}
              </p>
              <p className="mt-1 text-xs text-stone-500">
                Pledged Remaining: {summary.totals.pledgedItemsRemaining}
              </p>
            </Card>
            <Card className="p-5">
              <p className="text-xs font-medium text-stone-500 uppercase">Fulfilment Rate</p>
              <p className="mt-2 text-3xl font-bold text-amberwarm-600 dark:text-amberwarm-400">
                {summary.totals.requirementFulfilmentPct}%
              </p>
              <p className="mt-1 text-xs text-stone-500">
                {summary.totals.activeShelters} verified shelters active
              </p>
            </Card>
            <Card className="p-5">
              <p className="text-xs font-medium text-stone-500 uppercase">Pending Pickups</p>
              <p className="mt-2 text-3xl font-bold">{summary.totals.pendingPickupTasks}</p>
              <p className="mt-1 text-xs text-stone-500">
                {summary.totals.completedDeliveries} completed • {summary.totals.totalVolunteers} volunteers
              </p>
            </Card>
          </div>
        ) : null}

        <div className="grid lg:grid-cols-2 gap-6">
          {donations && (
            <Card className="p-5">
              <div className="flex items-center justify-between mb-4">
                <h2 className="font-semibold flex items-center gap-2">
                  <HeartHandshake className="w-4 h-4 text-forest-600" /> Recent Donations
                </h2>
                <Link to="/donations" className="text-xs text-forest-600 hover:underline flex items-center gap-1">
                  View all <ArrowRight className="w-3 h-3" />
                </Link>
              </div>
              {donations.items.length === 0 ? (
                <p className="text-sm text-stone-500">No donations recorded yet.</p>
              ) : (
                <div className="space-y-2.5">
                  {donations.items.map((d) => (
                    <div
                      key={d.donationId}
                      className="flex items-center justify-between rounded-xl border border-cream-200 dark:border-stone-800 px-3.5 py-2.5 text-sm"
                    >
                      <div>
                        <p className="font-medium">
                          {d.quantity} {d.category.replaceAll('_', ' ')}
                        </p>
                        <p className="text-xs text-stone-500">
                          {d.donorName} • {d.deliveryWorkflow.replaceAll('_', ' ')}
                        </p>
                      </div>
                      <StatusBadge status={d.status} />
                    </div>
                  ))}
                </div>
              )}
            </Card>
          )}

          {reqs && (
            <Card className="p-5">
              <div className="flex items-center justify-between mb-4">
                <h2 className="font-semibold flex items-center gap-2">
                  <Building2 className="w-4 h-4 text-amberwarm-500" /> Shelter Requirements
                </h2>
                <Link to="/requirements" className="text-xs text-forest-600 hover:underline flex items-center gap-1">
                  Manage <ArrowRight className="w-3 h-3" />
                </Link>
              </div>
              {reqs.items.length === 0 ? (
                <p className="text-sm text-stone-500">No shelter requirements yet.</p>
              ) : (
                <div className="space-y-2.5">
                  {reqs.items.map((r) => (
                    <div
                      key={r.requirementId}
                      className="flex items-center justify-between rounded-xl border border-cream-200 dark:border-stone-800 px-3.5 py-2.5 text-sm"
                    >
                      <div>
                        <p className="font-medium">
                          {r.shelterName} — {r.requestedQty} {r.category}
                        </p>
                        <p className="text-xs text-stone-500">
                          Outstanding: {r.outstandingQty} • Delivered: {r.deliveredQty}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <StatusBadge status={r.urgency} />
                        <StatusBadge status={r.status} />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          )}

          {tasks && (
            <Card className="p-5">
              <div className="flex items-center justify-between mb-4">
                <h2 className="font-semibold flex items-center gap-2">
                  <Truck className="w-4 h-4 text-forest-600" />{' '}
                  {user.role === 'VOLUNTEER' ? 'Available Delivery Runs' : 'Recent Delivery Tasks'}
                </h2>
                <Link to="/tasks" className="text-xs text-forest-600 hover:underline flex items-center gap-1">
                  Open tasks <ArrowRight className="w-3 h-3" />
                </Link>
              </div>
              {tasks.items.length === 0 ? (
                <p className="text-sm text-stone-500">No delivery tasks currently in queue.</p>
              ) : (
                <div className="space-y-2.5">
                  {tasks.items.map((t) => (
                    <div
                      key={t.taskId}
                      className="flex items-center justify-between rounded-xl border border-cream-200 dark:border-stone-800 px-3.5 py-2.5 text-sm"
                    >
                      <div>
                        <p className="font-medium">
                          {t.allocatedQty} {t.category} → {t.shelterName}
                        </p>
                        <p className="text-xs text-stone-500">
                          From {t.centreName} • Est. straight-line {t.estimatedDistanceKm} km • Priority{' '}
                          {t.priorityScore.toFixed(0)}
                        </p>
                      </div>
                      <StatusBadge status={t.status} />
                    </div>
                  ))}
                </div>
              )}
            </Card>
          )}

          <Card className="p-5">
            <h2 className="font-semibold flex items-center gap-2 mb-3">
              <ShieldCheck className="w-4 h-4 text-forest-600" /> Quick Navigation
            </h2>
            <div className="grid sm:grid-cols-2 gap-2.5 text-sm">
              <Link
                to="/notifications"
                className="rounded-xl border border-cream-200 dark:border-stone-800 p-3 hover:bg-cream-100 dark:hover:bg-stone-800"
              >
                <p className="font-medium">Notifications</p>
                <p className="text-xs text-stone-500">Alerts, OTP updates & status changes</p>
              </Link>
              <Link
                to="/analytics"
                className="rounded-xl border border-cream-200 dark:border-stone-800 p-3 hover:bg-cream-100 dark:hover:bg-stone-800"
              >
                <p className="font-medium">Analytics Dashboard</p>
                <p className="text-xs text-stone-500">Live inventory & fulfilment charts</p>
              </Link>
              {['COLLECTION_MANAGER', 'ADMIN'].includes(user.role) && (
                <Link
                  to="/inventory"
                  className="rounded-xl border border-cream-200 dark:border-stone-800 p-3 hover:bg-cream-100 dark:hover:bg-stone-800"
                >
                  <p className="font-medium flex items-center gap-1.5">
                    <Boxes className="w-4 h-4" /> Atomic Inventory
                  </p>
                  <p className="text-xs text-stone-500">Stock & immutable ledger</p>
                </Link>
              )}
              <Link
                to="/profile"
                className="rounded-xl border border-cream-200 dark:border-stone-800 p-3 hover:bg-cream-100 dark:hover:bg-stone-800"
              >
                <p className="font-medium">Profile & Setup</p>
                <p className="text-xs text-stone-500">Addresses, password & volunteer vehicle</p>
              </Link>
            </div>
          </Card>
        </div>
      </div>
    </AppLayout>
  );
}
