export const USER_ROLES = [
  'DONOR',
  'VOLUNTEER',
  'COLLECTION_MANAGER',
  'SHELTER_MANAGER',
  'ADMIN',
] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const PUBLIC_REGISTRATION_ROLES = [
  'DONOR',
  'VOLUNTEER',
  'COLLECTION_MANAGER',
  'SHELTER_MANAGER',
] as const;
export type PublicRegistrationRole = (typeof PUBLIC_REGISTRATION_ROLES)[number];

export const APPROVAL_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED'] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

export const VERIFICATION_STATUSES = ['PENDING', 'VERIFIED', 'SUSPENDED'] as const;
export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];

export const ITEM_CATEGORIES = [
  'BLANKETS',
  'JACKETS',
  'SWEATERS',
  'SHAWLS',
  'GLOVES',
  'SOCKS',
  'WINTER_CAPS',
  'OTHER_WINTER_ESSENTIALS',
] as const;
export type ItemCategory = (typeof ITEM_CATEGORIES)[number];

export const ITEM_CONDITIONS = ['NEW', 'LIKE_NEW', 'GOOD', 'FAIR'] as const;
export type ItemCondition = (typeof ITEM_CONDITIONS)[number];

export const DONATION_STATUSES = [
  'SUBMITTED',
  'ACCEPTED',
  'RECEIVED',
  'VERIFIED',
  'ALLOCATED',
  'DELIVERED',
  'REJECTED',
  'CANCELLED',
] as const;
export type DonationStatus = (typeof DONATION_STATUSES)[number];

export const DELIVERY_METHODS = ['DROP_OFF', 'PICKUP'] as const;
export type DeliveryMethod = (typeof DELIVERY_METHODS)[number];

export const DELIVERY_WORKFLOWS = [
  'DIRECT_SHELTER_DELIVERY',
  'COLLECTION_CENTRE_DROP_OFF',
  'DOORSTEP_COLLECTION_TO_CENTRE',
] as const;
export type DeliveryWorkflow = (typeof DELIVERY_WORKFLOWS)[number];

export const URGENCY_LEVELS = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as const;
export type UrgencyLevel = (typeof URGENCY_LEVELS)[number];

export const REQUIREMENT_STATUSES = [
  'OPEN',
  'PARTIALLY_ALLOCATED',
  'ALLOCATED',
  'PARTIALLY_FULFILLED',
  'FULFILLED',
  'CANCELLED',
  'EXPIRED',
] as const;
export type RequirementStatus = (typeof REQUIREMENT_STATUSES)[number];

export const ALLOCATION_STATUSES = [
  'RESERVED',
  'IN_TRANSIT',
  'COMPLETED',
  'PARTIALLY_COMPLETED',
  'CANCELLED',
  'EXPIRED',
] as const;
export type AllocationStatus = (typeof ALLOCATION_STATUSES)[number];

export const DELIVERY_TASK_STATUSES = [
  'AVAILABLE',
  'CLAIMED',
  'PICKUP_SCHEDULED',
  'PICKUP_VERIFIED',
  'IN_TRANSIT',
  'DELIVERED',
  'COMPLETED',
  'CANCELLED',
  'FAILED',
  'DISPUTED',
] as const;
export type DeliveryTaskStatus = (typeof DELIVERY_TASK_STATUSES)[number];

export const VEHICLE_TYPES = ['WALKING', 'BICYCLE', 'MOTORCYCLE', 'CAR', 'VAN', 'TRUCK'] as const;
export type VehicleType = (typeof VEHICLE_TYPES)[number];

export const INVENTORY_TX_TYPES = [
  'VERIFY_DONATION',
  'ALLOCATE_RESERVE',
  'RELEASE_RESERVATION',
  'RESERVATION_EXPIRED',
  'PICKUP_TRANSIT',
  'DELIVER_COMPLETE',
  'DAMAGE_ADJUST',
  'LOST_ADJUST',
  'CANCEL_RETURN',
  'DISCREPANCY_ADJUST',
] as const;
export type InventoryTxType = (typeof INVENTORY_TX_TYPES)[number];

export interface GeoLocation {
  lat?: number;
  lng?: number;
  address: string;
  houseNumber?: string;
  street?: string;
  area?: string;
  city?: string;
  district?: string;
  state?: string;
  pinCode?: string;
  landmark?: string;
}

export interface AddressEntity {
  addressId: string;
  userId: string;
  label: string;
  contactName: string;
  mobileNumber: string;
  houseNumber: string;
  street: string;
  area: string;
  city: string;
  district: string;
  state: string;
  pinCode: string;
  landmark?: string;
  fullAddress: string;
  lat?: number;
  lng?: number;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
  version: number;
}

export interface PickupDetails {
  contactName: string;
  mobileNumber: string;
  addressId?: string;
  houseNumber: string;
  street: string;
  area: string;
  city: string;
  district: string;
  state: string;
  pinCode: string;
  landmark?: string;
  completeAddress: string;
  lat?: number;
  lng?: number;
  preferredPickupDate: string;
  preferredPickupTimeSlot: string;
  pickupInstructions?: string;
}

export interface UserEntity {
  userId: string;
  email: string;
  name: string;
  phone?: string;
  role: UserRole;
  approvalStatus: ApprovalStatus;
  passwordHash: string;
  volunteerProfile?: {
    available: boolean;
    vehicleType: VehicleType;
    carryingCapacity: number;
    preferredServiceArea?: string;
    maxTravelDistanceKm?: number;
    availablePickupTimes?: string[];
    location?: {
      lat?: number;
      lng?: number;
      address?: string;
      updatedAt?: string;
    };
  };
  createdAt: string;
  updatedAt: string;
  version: number;
}

export interface SessionEntity {
  sessionId: string;
  userId: string;
  refreshTokenHash: string;
  revoked: boolean;
  expiresAtEpoch: number;
  createdAt: string;
  updatedAt: string;
}

export interface CollectionCentreEntity {
  centreId: string;
  managerId: string;
  name: string;
  location: GeoLocation;
  operatingHours: string;
  capacity: number;
  contactPhone: string;
  verificationStatus: VerificationStatus;
  createdAt: string;
  updatedAt: string;
  version: number;
}

export interface ShelterEntity {
  shelterId: string;
  managerId: string;
  name: string;
  location: GeoLocation;
  beneficiaryCount: number;
  authorizedContactPerson: string;
  contactPhone: string;
  deliveryAvailability: string;
  verificationStatus: VerificationStatus;
  createdAt: string;
  updatedAt: string;
  version: number;
}

export interface DonationEntity {
  donationId: string;
  donorId: string;
  donorName: string;
  category: ItemCategory;
  quantity: number;
  reservedPledgedQty: number;
  collectedQty: number;
  verifiedQuantity: number;
  condition: ItemCondition;
  description: string;
  centreId?: string;
  deliveryMethod: DeliveryMethod;
  deliveryWorkflow: DeliveryWorkflow;
  pickupDetails?: PickupDetails;
  status: DonationStatus;
  verificationNotes?: string;
  rejectionReason?: string;
  batchId?: string;
  acknowledgementCode: string;
  createdAt: string;
  updatedAt: string;
  version: number;
}

export interface InventoryEntity {
  centreId: string;
  category: ItemCategory;
  pledgedQty: number;
  availableQty: number;
  reservedQty: number;
  inTransitQty: number;
  deliveredQty: number;
  damagedQty: number;
  lostQty: number;
  totalVerifiedQty: number;
  lastUpdatedAt: string;
  version: number;
}

export interface InventoryTransactionEntity {
  ledgerKey: string;
  createdAtTxId: string;
  txId: string;
  centreId: string;
  category: ItemCategory;
  txType: InventoryTxType;
  deltaPledged: number;
  deltaAvailable: number;
  deltaReserved: number;
  deltaInTransit: number;
  deltaDelivered: number;
  deltaDamaged: number;
  deltaLost: number;
  deltaVerified: number;
  referenceType: 'DONATION' | 'ALLOCATION' | 'DELIVERY_TASK' | 'REQUIREMENT' | 'MANUAL';
  referenceId: string;
  actorId: string;
  idempotencyKey: string;
  reason?: string;
  createdAt: string;
}

export interface RequirementEntity {
  requirementId: string;
  shelterId: string;
  shelterName: string;
  category: ItemCategory;
  requestedQty: number;
  reservedQty: number;
  deliveredQty: number;
  outstandingQty: number;
  beneficiaryCount: number;
  urgency: UrgencyLevel;
  requiredBy: string;
  lat: number;
  lng: number;
  locationAddress: string;
  status: RequirementStatus;
  notes?: string;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface AllocationWeights {
  urgency: number;
  unmetDemand: number;
  proximity: number;
  waitingTime: number;
  updatedBy?: string;
  updatedAt?: string;
  version?: number;
}

export interface ScoreBreakdown {
  urgencyScore: number;
  unmetDemandScore: number;
  proximityScore: number;
  waitingTimeScore: number;
  weights: AllocationWeights;
  estimatedStraightLineKm: number;
}

export interface AllocationEntity {
  allocationId: string;
  donationId?: string;
  requirementId?: string;
  sourceType: 'DONOR' | 'COLLECTION_CENTRE';
  destinationType: 'SHELTER' | 'COLLECTION_CENTRE';
  destinationId: string;
  shelterId: string;
  centreId: string;
  taskId: string;
  category: ItemCategory;
  allocatedQty: number;
  deliveredQty: number;
  status: AllocationStatus;
  priorityScore: number;
  scoreBreakdown: ScoreBreakdown;
  explanation: string;
  reservationExpiresAt: string;
  overriddenBy?: string;
  overrideReason?: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  version: number;
}

export interface DeliveryTaskEntity {
  taskId: string;
  donationId?: string;
  allocationId: string;
  requirementId?: string;
  sourceType: 'DONOR' | 'COLLECTION_CENTRE';
  destinationType: 'SHELTER' | 'COLLECTION_CENTRE';
  pickupAddressRef: string;
  pickupAreaSummary: { area: string; city: string; pinCode: string };
  pickupContactName?: string;
  pickupContactPhone?: string;
  pickupLandmark?: string;
  pickupLocation: GeoLocation;
  deliveryAddressRef: string;
  deliveryLocation: GeoLocation;
  centreId: string;
  centreName: string;
  shelterId: string;
  shelterName: string;
  category: ItemCategory;
  allocatedQty: number;
  verifiedPickupQty: number;
  deliveredQty: number;
  priorityScore: number;
  estimatedDistanceKm: number;
  pickupSchedule?: string;
  pickupCondition?: ItemCondition;
  volunteerId?: string;
  volunteerName?: string;
  receiverId?: string;
  deliveryRemarks?: string;
  discrepancyNotes?: string;
  // Keyed OTP hashes & encrypted donor/receiver hints (never plaintext!)
  pickupOtpHash?: string;
  pickupOtpCiphertext?: string;
  pickupOtpExpiresAt?: string;
  pickupOtpAttempts?: number;
  pickupOtpUsed?: boolean;
  deliveryOtpHash?: string;
  deliveryOtpCiphertext?: string;
  deliveryOtpExpiresAt?: string;
  deliveryOtpAttempts?: number;
  deliveryOtpUsed?: boolean;
  redacted?: boolean;
  status: DeliveryTaskStatus;
  version: number;
  claimedAt?: string;
  scheduledAt?: string;
  pickedUpAt?: string;
  deliveredAt?: string;
  completedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface NotificationEntity {
  notificationId: string;
  userId: string;
  createdAtNotifId: string;
  eventId: string;
  type: string;
  title: string;
  message: string;
  metadata?: Record<string, unknown>;
  read: boolean;
  createdAt: string;
}

export interface AuditLogEntity {
  logPartition: string;
  createdAtAuditId: string;
  auditId: string;
  actorId: string;
  actorRole: UserRole | 'SYSTEM';
  action: string;
  entityType: string;
  entityId: string;
  before?: unknown;
  after?: unknown;
  reason?: string;
  requestId: string;
  createdAt: string;
}

export interface AuthenticatedUser {
  userId: string;
  email: string;
  name: string;
  role: UserRole;
  approvalStatus: ApprovalStatus;
}

export interface PaginatedResult<T> {
  items: T[];
  nextCursor: string | null;
}

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(statusCode: number, code: string, message: string, details?: unknown) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}
