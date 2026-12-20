import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '../services/api';
import { AppNotification, Paginated } from '../types/api';
import { POLL_INTERVALS } from '../utils/querySync';

export function useNotifications(enabled: boolean) {
  return useQuery({
    queryKey: ['notifications'],
    queryFn: () => apiFetch<Paginated<AppNotification>>('/notifications?limit=50'),
    enabled,
    refetchInterval: POLL_INTERVALS.NOTIFICATIONS,
    refetchIntervalInBackground: false,
  });
}
