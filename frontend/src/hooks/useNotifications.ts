import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '../services/api';
import { AppNotification, Paginated } from '../types/api';

export function useNotifications(enabled: boolean) {
  return useQuery({
    queryKey: ['notifications'],
    queryFn: () => apiFetch<Paginated<AppNotification>>('/notifications?limit=50'),
    enabled,
    refetchInterval: 20_000,
  });
}
