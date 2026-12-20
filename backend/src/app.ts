import { getConfig } from './config/env.js';
import { InMemoryRateLimiter } from './middleware/rateLimit.js';
import { BlanketRunRepository } from './repositories/blanketRunRepository.js';
import { createDynamoStore, IDynamoStore } from './repositories/dynamoAdapter.js';
import { AddressService } from './services/addressService.js';
import { AllocationService } from './services/allocationService.js';
import { AnalyticsService } from './services/analyticsService.js';
import { AuthService } from './services/authService.js';
import { DeliveryService } from './services/deliveryService.js';
import { DonationService } from './services/donationService.js';
import { InventoryService } from './services/inventoryService.js';
import { NotificationService } from './services/notificationService.js';
import { OrgService } from './services/orgService.js';
import { RequirementService } from './services/requirementService.js';
import { UserService } from './services/userService.js';

export interface BlanketRunApp {
  store: IDynamoStore;
  repo: BlanketRunRepository;
  rateLimiter: InMemoryRateLimiter;
  authRateLimiter: InMemoryRateLimiter;
  auth: AuthService;
  users: UserService;
  addresses: AddressService;
  orgs: OrgService;
  inventory: InventoryService;
  donations: DonationService;
  requirements: RequirementService;
  allocations: AllocationService;
  deliveries: DeliveryService;
  notifications: NotificationService;
  analytics: AnalyticsService;
}

export function createBlanketRunApp(storeOverride?: IDynamoStore): BlanketRunApp {
  const cfg = getConfig();
  const store = storeOverride ?? createDynamoStore();
  const repo = new BlanketRunRepository(store);
  const notifications = new NotificationService(repo);
  const requirements = new RequirementService(repo, notifications);

  return {
    store,
    repo,
    rateLimiter: new InMemoryRateLimiter(),
    authRateLimiter: new InMemoryRateLimiter(
      cfg.AUTH_RATE_LIMIT_MAX_REQUESTS,
      cfg.AUTH_RATE_LIMIT_WINDOW_MS,
    ),
    auth: new AuthService(repo, notifications),
    users: new UserService(repo, notifications),
    addresses: new AddressService(repo),
    orgs: new OrgService(repo, notifications),
    inventory: new InventoryService(repo),
    donations: new DonationService(repo, notifications, requirements),
    requirements,
    allocations: new AllocationService(repo, notifications, requirements),
    deliveries: new DeliveryService(repo, notifications),
    notifications,
    analytics: new AnalyticsService(repo),
  };
}
