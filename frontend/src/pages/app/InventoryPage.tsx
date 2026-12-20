import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Boxes, History } from 'lucide-react';
import { Button, Card, EmptyState, Modal, SkeletonCard } from '../../components/ui';
import { useToast } from '../../contexts/ToastContext';
import { AppLayout } from '../../layouts/AppLayout';
import { apiFetch } from '../../services/api';
import {
  CollectionCentre,
  InventoryItem,
  InventoryTransaction,
  ITEM_CATEGORY_LABELS,
  ItemCategory,
  Paginated,
} from '../../types/api';
import { invalidateAllOperationalQueries, POLL_INTERVALS } from '../../utils/querySync';

export function InventoryPage() {
  const { pushToast } = useToast();
  const qc = useQueryClient();
  const [damageOpen, setDamageOpen] = useState(false);
  const [centreId, setCentreId] = useState('');
  const [category, setCategory] = useState<ItemCategory>('BLANKETS');
  const [kind, setKind] = useState<'DAMAGED' | 'LOST'>('DAMAGED');
  const [qty, setQty] = useState(1);
  const [reason, setReason] = useState('');

  const { data: invData, isLoading } = useQuery({
    queryKey: ['inventory'],
    queryFn: () => apiFetch<Paginated<InventoryItem>>('/inventory?limit=100'),
    refetchInterval: POLL_INTERVALS.OPERATIONS,
    refetchIntervalInBackground: false,
  });

  const { data: txData } = useQuery({
    queryKey: ['inventory-transactions'],
    queryFn: () => apiFetch<Paginated<InventoryTransaction>>('/inventory/transactions?limit=50'),
    refetchInterval: POLL_INTERVALS.OPERATIONS,
    refetchIntervalInBackground: false,
  });

  const { data: centresData } = useQuery({
    queryKey: ['centres-all'],
    queryFn: () => apiFetch<Paginated<CollectionCentre>>('/collection-centres?limit=50'),
    refetchInterval: POLL_INTERVALS.OPERATIONS,
    refetchIntervalInBackground: false,
  });

  const centreMap = new Map((centresData?.items ?? []).map((c) => [c.centreId, c.name]));

  const damageMutation = useMutation({
    mutationFn: () =>
      apiFetch('/inventory/adjust', {
        method: 'POST',
        body: {
          centreId: centreId || centresData?.items[0]?.centreId,
          category,
          kind,
          quantity: Number(qty),
          reason,
        },
      }),
    onSuccess: () => {
      pushToast('success', 'Inventory adjustment recorded');
      setDamageOpen(false);
      setReason('');
      invalidateAllOperationalQueries(qc);
    },
    onError: (err: Error) => pushToast('error', err.message),
  });

  return (
    <AppLayout>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold">Atomic Inventory & Ledger</h1>
            <p className="text-sm text-stone-600 dark:text-stone-400">
              Verified inventory conservation: Available + Reserved + In-Transit + Delivered + Damaged + Lost = Total Verified.
            </p>
          </div>
          <Button
            variant="secondary"
            onClick={() => {
              if (!centreId && centresData?.items[0]) setCentreId(centresData.items[0].centreId);
              setDamageOpen(true);
            }}
          >
            <AlertTriangle className="w-4 h-4 text-amberwarm-500" /> Report Damaged / Lost
          </Button>
        </div>

        {isLoading ? (
          <div className="grid sm:grid-cols-2 gap-4">
            <SkeletonCard />
            <SkeletonCard />
          </div>
        ) : !invData || invData.items.length === 0 ? (
          <EmptyState
            icon={<Boxes className="w-6 h-6" />}
            title="No verified inventory yet"
            description="Verify an incoming donation at a collection centre to populate stock balances."
          />
        ) : (
          <Card className="overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-cream-100 dark:bg-stone-800/80 text-xs uppercase text-stone-600 dark:text-stone-300">
                  <tr>
                    <th className="px-4 py-3">Collection Centre</th>
                    <th className="px-4 py-3">Category</th>
                    <th className="px-4 py-3">Available</th>
                    <th className="px-4 py-3">Reserved</th>
                    <th className="px-4 py-3">In Transit</th>
                    <th className="px-4 py-3">Delivered</th>
                    <th className="px-4 py-3">Damaged / Lost</th>
                    <th className="px-4 py-3">Total Verified</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-cream-200 dark:divide-stone-800">
                  {invData.items.map((item) => (
                    <tr key={`${item.centreId}-${item.category}`}>
                      <td className="px-4 py-3 font-medium">{centreMap.get(item.centreId) ?? item.centreId}</td>
                      <td className="px-4 py-3">{ITEM_CATEGORY_LABELS[item.category]}</td>
                      <td className="px-4 py-3 font-bold text-forest-700 dark:text-forest-300">
                        {item.availableQty}
                      </td>
                      <td className="px-4 py-3 text-amberwarm-600 dark:text-amberwarm-300 font-medium">
                        {item.reservedQty}
                      </td>
                      <td className="px-4 py-3">{item.inTransitQty}</td>
                      <td className="px-4 py-3">{item.deliveredQty}</td>
                      <td className="px-4 py-3">
                        {item.damagedQty} / {item.lostQty}
                      </td>
                      <td className="px-4 py-3 font-semibold">{item.totalVerifiedQty}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )}

        <Card className="p-5 space-y-4">
          <h2 className="font-semibold flex items-center gap-2">
            <History className="w-4 h-4 text-forest-600" /> Immutable Inventory Transaction Ledger
          </h2>
          {!txData || txData.items.length === 0 ? (
            <p className="text-sm text-stone-500">No transactions recorded yet.</p>
          ) : (
            <div className="space-y-2">
              {txData.items.map((tx) => (
                <div
                  key={tx.txId}
                  className="rounded-xl border border-cream-200 dark:border-stone-800 px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2"
                >
                  <div>
                    <span className="font-semibold text-forest-700 dark:text-forest-300">{tx.txType}</span>{' '}
                    • {ITEM_CATEGORY_LABELS[tx.category]} • {centreMap.get(tx.centreId) ?? tx.centreId}
                    {tx.reason && <p className="text-stone-500 mt-0.5">{tx.reason}</p>}
                  </div>
                  <div className="text-stone-500">
                    ΔAvail: {tx.deltaAvailable} | ΔRes: {tx.deltaReserved} | ΔTransit: {tx.deltaInTransit} | ΔDel:{' '}
                    {tx.deltaDelivered} • {new Date(tx.createdAt).toLocaleString()}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Modal open={damageOpen} onClose={() => setDamageOpen(false)} title="Report Damaged or Lost Stock">
          <div className="space-y-4">
            <div>
              <label className="block text-xs font-medium mb-1">Collection Centre</label>
              <select
                value={centreId}
                onChange={(e) => setCentreId(e.target.value)}
                className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
              >
                {(centresData?.items ?? []).map((c) => (
                  <option key={c.centreId} value={c.centreId}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-xs font-medium mb-1">Category</label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as ItemCategory)}
                  className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
                >
                  {(Object.keys(ITEM_CATEGORY_LABELS) as ItemCategory[]).map((c) => (
                    <option key={c} value={c}>
                      {ITEM_CATEGORY_LABELS[c]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Type</label>
                <select
                  value={kind}
                  onChange={(e) => setKind(e.target.value as 'DAMAGED' | 'LOST')}
                  className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
                >
                  <option value="DAMAGED">Damaged</option>
                  <option value="LOST">Lost</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Qty</label>
                <input
                  type="number"
                  min={1}
                  value={qty}
                  onChange={(e) => setQty(Number(e.target.value))}
                  className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Reason</label>
              <textarea
                rows={2}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Water damage during storage / lost in transit..."
                className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
              />
            </div>
            <Button
              className="w-full"
              loading={damageMutation.isPending}
              disabled={reason.trim().length < 3}
              onClick={() => damageMutation.mutate()}
            >
              Record Adjustment
            </Button>
          </div>
        </Modal>
      </div>
    </AppLayout>
  );
}
