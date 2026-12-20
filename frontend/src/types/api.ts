export type UserRole =
  | 'DONOR'
  | 'COLLECTION_MANAGER'
  | 'SHELTER_MANAGER'
  | 'VOLUNTEER'
  | 'ADMIN';

export type ApprovalStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'SUSPENDED';
export type VerificationStatus = 'PENDING' | 'VERIFIED' | 'SUSPENDED';
export type VehicleType = 'WALKING' | 'BICYCLE' | 'MOTORCYCLE' | 'CAR' | 'VAN' | 'TRUCK';

export type ItemCategory =
  | 'BLANKETS'
  | 'JACKETS'
  | 'SWEATERS'
  | 'SHAWLS'
  | 'SOCKS'
  | 'GLOVES'
  | 'WINTER_CAPS'
  | 'OTHER_WINTER_ESSENTIALS';

export const ITEM_CATEGORY_LABELS: Record<ItemCategory, string> = {
  BLANKETS: 'Blankets',
  JACKETS: 'Jackets',
  SWEATERS: 'Sweaters',
  SHAWLS: 'Shawls',
  SOCKS: 'Socks',
  GLOVES: 'Gloves',
  WINTER_CAPS: 'Winter Caps',
  OTHER_WINTER_ESSENTIALS: 'Other Winter Essentials',
};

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

export interface SavedAddress {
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

export type DeliveryWorkflow =
  | 'DIRECT_SHELTER_DELIVERY'
  | 'COLLECTION_CENTRE_DROP_OFF'
  | 'DOORSTEP_COLLECTION_TO_CENTRE';

export interface UserProfile {
  userId: string;
  email: string;
  name: string;
  phone?: string;
  role: UserRole;
  approvalStatus: ApprovalStatus;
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

export interface CollectionCentre {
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

export interface Shelter {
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

export interface Donation {
  donationId: string;
  donorId: string;
  donorName: string;
  category: ItemCategory;
  quantity: number;
  reservedPledgedQty: number;
  collectedQty: number;
  verifiedQuantity: number;
  condition: 'NEW' | 'LIKE_NEW' | 'GOOD' | 'FAIR';
  description: string;
  centreId?: string;
  deliveryMethod: 'DROP_OFF' | 'PICKUP';
  deliveryWorkflow: DeliveryWorkflow;
  pickupDetails?: PickupDetails;
  activePickupOtps?: Array<{ taskId: string; otp: string; expiresAt: string }>;
  status: string;
  verificationNotes?: string;
  rejectionReason?: string;
  batchId?: string;
  acknowledgementCode: string;
  createdAt: string;
  updatedAt: string;
  version: number;
}

export interface InventoryItem {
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

export interface InventoryTransaction {
  txId: string;
  centreId: string;
  category: ItemCategory;
  txType: string;
  deltaPledged: number;
  deltaAvailable: number;
  deltaReserved: number;
  deltaInTransit: number;
  deltaDelivered: number;
  deltaDamaged: number;
  deltaLost: number;
  deltaVerified: number;
  referenceType: string;
  referenceId: string;
  actorId: string;
  reason?: string;
  createdAt: string;
}

export interface ShelterRequirement {
  requirementId: string;
  shelterId: string;
  shelterName: string;
  category: ItemCategory;
  requestedQty: number;
  reservedQty: number;
  deliveredQty: number;
  outstandingQty: number;
  beneficiaryCount: number;
  urgency: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
  requiredBy: string;
  lat: number;
  lng: number;
  locationAddress: string;
  status: string;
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

export interface AllocationRecommendation {
  sourceType: 'DONOR' | 'COLLECTION_CENTRE';
  donationId?: string;
  centreId?: string;
  centreName: string;
  destinationType: 'SHELTER' | 'COLLECTION_CENTRE';
  destinationId: string;
  destinationName: string;
  requirementId?: string;
  category: ItemCategory;
  recommendedQty: number;
  priorityScore: number;
  scoreBreakdown: ScoreBreakdown;
  nearestVolunteerId?: string;
  nearestVolunteerName?: string;
  volunteerToPickupKm?: number;
  explanation: string;
}

export interface Allocation {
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
  status: string;
  priorityScore: number;
  scoreBreakdown: ScoreBreakdown;
  explanation: string;
  reservationExpiresAt: string;
  overrideReason?: string;
  createdAt: string;
}

export interface DeliveryTask {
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
  volunteerToPickupKm?: number;
  pickupSchedule?: string;
  pickupCondition?: string;
  volunteerId?: string;
  volunteerName?: string;
  receiverId?: string;
  deliveryRemarks?: string;
  discrepancyNotes?: string;
  receiverDeliveryOtp?: string;
  redacted?: boolean;
  status: string;
  version: number;
  claimedAt?: string;
  scheduledAt?: string;
  pickedUpAt?: string;
  deliveredAt?: string;
  completedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AppNotification {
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

export interface AuditLog {
  auditId: string;
  actorId: string;
  actorRole: string;
  action: string;
  entityType: string;
  entityId: string;
  before?: unknown;
  after?: unknown;
  reason?: string;
  requestId: string;
  createdAt: string;
}

export interface AnalyticsSummary {
  totals: {
    totalRegisteredDonors: number;
    totalVolunteers: number;
    activeShelters: number;
    activeCollectionCentres: number;
    totalPledgedDonations: number;
    totalVerifiedDonations: number;
    pledgedItemsRemaining: number;
    availableInventory: number;
    reservedInventory: number;
    inTransitInventory: number;
    deliveredInventory: number;
    damagedInventory: number;
    lostInventory: number;
    pendingPickupTasks: number;
    completedDeliveries: number;
    outstandingRequirements: number;
    requirementFulfilmentPct: number;
  };
  categoryDistribution: Array<{
    category: ItemCategory;
    pledgedQty: number;
    verifiedQty: number;
    availableQty: number;
    deliveredQty: number;
  }>;
  volunteerPerformance: Array<{
    volunteerId: string;
    volunteerName: string;
    completedTasks: number;
    deliveredItems: number;
  }>;
  collectionCentrePerformance: Array<{
    centreId: string;
    centreName: string;
    availableQty: number;
    reservedQty: number;
    inTransitQty: number;
    deliveredQty: number;
    totalVerifiedQty: number;
  }>;
  unfulfilledRequirements: ShelterRequirement[];
  generatedAt: string;
}

export interface PublicImpactSummary {
  totals: AnalyticsSummary['totals'];
  categoryDistribution: AnalyticsSummary['categoryDistribution'];
  generatedAt: string;
}

export interface Paginated<T> {
  items: T[];
  nextCursor: string | null;
}
