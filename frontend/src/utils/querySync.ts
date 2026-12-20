import type { QueryClient } from '@tanstack/react-query';

export const POLL_INTERVALS = {
  TASKS: 4_000, // 3-5s for active delivery tasks & volunteer claims
  OPERATIONS: 6_000, // 5-10s for donations, requirements, allocations, inventory & admin queues
  NOTIFICATIONS: 6_000, // 5-10s for in-app notifications
  ANALYTICS: 20_000, // 15-30s for dashboard & distribution analytics
} as const;

const OPERATIONAL_QUERY_PREFIXES = [
  'donations',
  'dash-donations',
  'tasks',
  'dash-tasks',
  'requirements',
  'dash-reqs',
  'allocations',
  'inventory',
  'inventory-transactions',
  'notifications',
  'analytics-summary',
  'analytics-summary-dash',
  'public-impact',
  'admin-users',
  'admin-centres',
  'admin-shelters',
  'admin-audit',
  'admin-settings',
  'centres-verified',
  'centres-all',
  'shelters-mine',
  'analytics-centres',
  'analytics-shelters',
  'my-addresses',
] as const;

export function invalidateAllOperationalQueries(qc: QueryClient): void {
  for (const prefix of OPERATIONAL_QUERY_PREFIXES) {
    void qc.invalidateQueries({ queryKey: [prefix] });
  }
}
