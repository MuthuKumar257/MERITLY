import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Bell, Check, CheckCheck } from 'lucide-react';
import { Button, Card, EmptyState, SkeletonCard } from '../../components/ui';
import { useNotifications } from '../../hooks/useNotifications';
import { AppLayout } from '../../layouts/AppLayout';
import { apiFetch } from '../../services/api';

export function NotificationsPage() {
  const qc = useQueryClient();
  const { data, isLoading } = useNotifications(true);

  const markReadMutation = useMutation({
    mutationFn: (notificationId: string) =>
      apiFetch(`/notifications/${encodeURIComponent(notificationId)}/read`, {
        method: 'PATCH',
        body: {},
      }),
    onMutate: async (notificationId: string) => {
      await qc.cancelQueries({ queryKey: ['notifications'] });
      const prev = qc.getQueryData(['notifications']);
      qc.setQueryData(['notifications'], (old: typeof data) =>
        old
          ? {
              ...old,
              items: old.items.map((item) =>
                item.notificationId === notificationId ? { ...item, read: true } : item,
              ),
            }
          : old,
      );
      return { prev };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.prev) qc.setQueryData(['notifications'], ctx.prev);
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['notifications'] });
    },
  });

  const markAllMutation = useMutation({
    mutationFn: () => apiFetch('/notifications/read-all', { method: 'POST', body: {} }),
    onMutate: async () => {
      await qc.cancelQueries({ queryKey: ['notifications'] });
      const prev = qc.getQueryData(['notifications']);
      qc.setQueryData(['notifications'], (old: typeof data) =>
        old ? { ...old, items: old.items.map((item) => ({ ...item, read: true })) } : old,
      );
      return { prev };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.prev) qc.setQueryData(['notifications'], ctx.prev);
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['notifications'] });
    },
  });

  const unreadCount = data?.items.filter((n) => !n.read).length ?? 0;

  return (
    <AppLayout>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold">Notifications</h1>
            <p className="text-sm text-stone-600 dark:text-stone-400">
              In-app operational alerts persisted in DynamoDB (auto-refreshed via TanStack Query).
            </p>
          </div>
          {unreadCount > 0 && (
            <Button
              size="sm"
              variant="secondary"
              loading={markAllMutation.isPending}
              onClick={() => markAllMutation.mutate()}
            >
              <CheckCheck className="w-4 h-4" /> Mark All Read ({unreadCount})
            </Button>
          )}
        </div>

        {isLoading ? (
          <SkeletonCard />
        ) : !data || data.items.length === 0 ? (
          <EmptyState
            icon={<Bell className="w-6 h-6" />}
            title="You are all caught up"
            description="Notifications for donations, allocations, volunteer claims, and deliveries appear here."
          />
        ) : (
          <div className="space-y-3">
            {data.items.map((n) => (
              <Card
                key={n.notificationId}
                className={`p-4 flex items-start justify-between gap-4 ${
                  !n.read ? 'border-forest-300 dark:border-forest-700 bg-forest-50/40 dark:bg-forest-900/20' : ''
                }`}
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-sm">{n.title}</span>
                    {!n.read && (
                      <span className="rounded-full bg-amberwarm-500 text-white text-[10px] px-2 py-0.5 font-semibold">
                        New
                      </span>
                    )}
                  </div>
                  <p className="text-sm text-stone-700 dark:text-stone-300">{n.message}</p>
                  <p className="text-xs text-stone-500">{new Date(n.createdAt).toLocaleString()}</p>
                </div>
                {!n.read && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => markReadMutation.mutate(n.notificationId)}
                  >
                    <Check className="w-3.5 h-3.5" /> Mark Read
                  </Button>
                )}
              </Card>
            ))}
          </div>
        )}
      </div>
    </AppLayout>
  );
}
