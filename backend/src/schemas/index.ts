import { z } from 'zod';
import {
  APPROVAL_STATUSES,
  DELIVERY_METHODS,
  DELIVERY_WORKFLOWS,
  ITEM_CATEGORIES,
  ITEM_CONDITIONS,
  PUBLIC_REGISTRATION_ROLES,
  URGENCY_LEVELS,
  VEHICLE_TYPES,
} from '../types/domain.js';

export const geoLocationSchema = z.object({
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  address: z.string().trim().min(3).max(250),
  houseNumber: z.string().trim().max(40).optional(),
  street: z.string().trim().max(120).optional(),
  area: z.string().trim().max(120).optional(),
  city: z.string().trim().min(1).max(80).optional(),
  district: z.string().trim().max(80).optional(),
  state: z.string().trim().min(1).max(80).optional(),
  pinCode: z.string().trim().min(2).max(20).optional(),
  landmark: z.string().trim().max(150).optional(),
});

export const createAddressSchema = z.object({
  label: z.string().trim().min(1).max(40).default('Home'),
  contactName: z.string().trim().min(2).max(100),
  mobileNumber: z.string().trim().min(6).max(25),
  houseNumber: z.string().trim().min(1).max(40),
  street: z.string().trim().min(2).max(120),
  area: z.string().trim().min(2).max(120),
  city: z.string().trim().min(2).max(80),
  district: z.string().trim().min(2).max(80),
  state: z.string().trim().min(2).max(80),
  pinCode: z.string().trim().min(3).max(20),
  landmark: z.string().trim().max(150).optional(),
  fullAddress: z.string().trim().min(5).max(300).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  isDefault: z.boolean().default(false),
});

export const updateAddressSchema = createAddressSchema.partial();

export const pickupDetailsSchema = z.object({
  contactName: z.string().trim().min(2).max(100),
  mobileNumber: z.string().trim().min(6).max(25),
  addressId: z.string().trim().max(80).optional(),
  houseNumber: z.string().trim().min(1).max(40),
  street: z.string().trim().min(2).max(120),
  area: z.string().trim().min(2).max(120),
  city: z.string().trim().min(2).max(80),
  district: z.string().trim().min(2).max(80),
  state: z.string().trim().min(2).max(80),
  pinCode: z.string().trim().min(3).max(20),
  landmark: z.string().trim().max(150).optional(),
  completeAddress: z.string().trim().min(5).max(350),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  preferredPickupDate: z.string().trim().min(4).max(40),
  preferredPickupTimeSlot: z.string().trim().min(3).max(60),
  pickupInstructions: z.string().trim().max(300).optional(),
});

const optionalTrimmedString = (minLen: number, maxLen: number) =>
  z.preprocess(
    (val) => (typeof val === 'string' && val.trim() === '' ? undefined : val),
    z.string().trim().min(minLen).max(maxLen).optional(),
  );

export const registerSchema = z.object({
  email: z.string().trim().email().max(160),
  password: z
    .string()
    .min(8)
    .max(128)
    .regex(/[A-Z]/, 'Password must include an uppercase letter')
    .regex(/[a-z]/, 'Password must include a lowercase letter')
    .regex(/[0-9]/, 'Password must include a number'),
  name: z.string().trim().min(2).max(100),
  phone: optionalTrimmedString(6, 25),
  role: z.enum(PUBLIC_REGISTRATION_ROLES),
});

export const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1).max(128),
});

export const refreshSchema = z.object({
  refreshToken: z.string().min(10).max(400),
});

export const logoutSchema = z.object({
  refreshToken: z.string().min(10).max(400).optional(),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: z
    .string()
    .min(8)
    .max(128)
    .regex(/[A-Z]/, 'Password must include an uppercase letter')
    .regex(/[a-z]/, 'Password must include a lowercase letter')
    .regex(/[0-9]/, 'Password must include a number'),
});

export const updateProfileSchema = z.object({
  name: optionalTrimmedString(2, 100),
  phone: optionalTrimmedString(6, 25),
  volunteerProfile: z
    .object({
      available: z.boolean(),
      vehicleType: z.enum(VEHICLE_TYPES),
      carryingCapacity: z.number().int().min(1).max(10_000),
      preferredServiceArea: z.string().trim().max(120).optional(),
      maxTravelDistanceKm: z.number().min(1).max(500).optional(),
      availablePickupTimes: z.array(z.string().trim().max(60)).max(10).optional(),
      location: z
        .object({
          lat: z.number().min(-90).max(90).optional(),
          lng: z.number().min(-180).max(180).optional(),
          address: z.string().trim().max(250).optional(),
          updatedAt: z.string().optional(),
        })
        .optional(),
    })
    .optional(),
});

export const createCollectionCentreSchema = z.object({
  name: z.string().trim().min(2).max(120),
  location: geoLocationSchema,
  operatingHours: z.string().trim().min(2).max(120),
  capacity: z.number().int().min(10).max(1_000_000),
  contactPhone: z.string().trim().min(6).max(25),
});

export const updateCollectionCentreSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  location: geoLocationSchema.optional(),
  operatingHours: z.string().trim().min(2).max(120).optional(),
  capacity: z.number().int().min(10).max(1_000_000).optional(),
  contactPhone: z.string().trim().min(6).max(25).optional(),
  verificationStatus: z.enum(['VERIFIED', 'SUSPENDED', 'PENDING']).optional(),
});

export const createShelterSchema = z.object({
  name: z.string().trim().min(2).max(120),
  location: geoLocationSchema,
  beneficiaryCount: z.number().int().min(1).max(100_000),
  authorizedContactPerson: optionalTrimmedString(2, 100),
  contactPhone: z.string().trim().min(6).max(25),
  deliveryAvailability: z.string().trim().max(120).optional(),
});

export const updateShelterSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  location: geoLocationSchema.optional(),
  beneficiaryCount: z.number().int().min(1).max(100_000).optional(),
  authorizedContactPerson: optionalTrimmedString(2, 100),
  contactPhone: z.string().trim().min(6).max(25).optional(),
  deliveryAvailability: z.string().trim().max(120).optional(),
  verificationStatus: z.enum(['VERIFIED', 'SUSPENDED', 'PENDING']).optional(),
});

export const createDonationSchema = z.object({
  category: z.enum(ITEM_CATEGORIES),
  quantity: z.number().int().min(1).max(50_000),
  condition: z.enum(ITEM_CONDITIONS),
  description: z.string().trim().min(3).max(500),
  centreId: z.string().trim().min(3).max(100).optional(),
  deliveryMethod: z.enum(DELIVERY_METHODS),
  deliveryWorkflow: z.enum(DELIVERY_WORKFLOWS).optional(),
  addressId: z.string().trim().min(3).max(100).optional(),
  pickupDetails: pickupDetailsSchema.optional(),
});

export const updateDonationSchema = z.object({
  quantity: z.number().int().min(1).max(50_000).optional(),
  condition: z.enum(ITEM_CONDITIONS).optional(),
  description: z.string().trim().min(3).max(500).optional(),
  pickupDetails: pickupDetailsSchema.optional(),
});

export const cancelDonationSchema = z.object({
  reason: optionalTrimmedString(3, 300),
});

export const verifyDonationSchema = z.object({
  action: z.enum(['ACCEPT', 'RECEIVE', 'VERIFY', 'REJECT']).default('VERIFY'),
  verifiedQuantity: z.number().int().min(1).max(50_000).optional(),
  condition: z.enum(ITEM_CONDITIONS).optional(),
  batchId: z.string().trim().max(80).optional(),
  verificationNotes: z.string().trim().max(300).optional(),
  reason: z.string().trim().max(300).optional(),
  idempotencyKey: z.string().trim().min(4).max(128).optional(),
});

export const damageOrLostReportSchema = z.object({
  centreId: z.string().trim().min(3).max(100),
  category: z.enum(ITEM_CATEGORIES),
  quantity: z.number().int().min(1).max(50_000),
  kind: z.enum(['DAMAGED', 'LOST']).default('DAMAGED'),
  reason: z.string().trim().min(3).max(300),
  idempotencyKey: z.string().trim().min(4).max(128).optional(),
});

export const createRequirementSchema = z.object({
  shelterId: z.string().trim().min(3).max(100),
  category: z.enum(ITEM_CATEGORIES),
  requestedQty: z.number().int().min(1).max(100_000),
  beneficiaryCount: z.number().int().min(1).max(100_000).optional(),
  urgency: z.enum(URGENCY_LEVELS),
  requiredBy: z.string().trim().min(8).max(40),
  notes: z.string().trim().max(500).optional(),
});

export const updateRequirementSchema = z.object({
  requestedQty: z.number().int().min(1).max(100_000).optional(),
  urgency: z.enum(URGENCY_LEVELS).optional(),
  beneficiaryCount: z.number().int().min(1).max(100_000).optional(),
  requiredBy: z.string().trim().min(8).max(40).optional(),
  notes: z.string().trim().max(500).optional(),
});

export const cancelRequirementSchema = z.object({
  reason: optionalTrimmedString(3, 300),
});

export const recommendAllocationSchema = z.object({
  donationId: z.string().trim().min(3).optional(),
  requirementIds: z.array(z.string().trim().min(3)).optional(),
  category: z.enum(ITEM_CATEGORIES).optional(),
});

export const confirmAllocationSchema = z.object({
  allocations: z
    .array(
      z.object({
        sourceType: z.enum(['DONOR', 'COLLECTION_CENTRE']).default('COLLECTION_CENTRE'),
        donationId: z.string().trim().min(3).optional(),
        centreId: z.string().trim().min(3).optional(),
        destinationType: z.enum(['SHELTER', 'COLLECTION_CENTRE']).default('SHELTER'),
        destinationId: z.string().trim().min(3).optional(),
        requirementId: z.string().trim().min(3).optional(),
        quantity: z.number().int().min(1).max(100_000),
      }),
    )
    .min(1)
    .max(50),
  overrideReason: z.string().trim().min(3).max(300).optional(),
  idempotencyKey: z.string().trim().min(4).max(128).optional(),
});

export const claimTaskSchema = z.object({
  expectedVersion: z.number().int().min(1).optional(),
});

export const cancelTaskSchema = z.object({
  reason: z.string().trim().min(3).max(300),
});

export const verifyPickupSchema = z.object({
  otp: z.string().trim().min(4).max(12),
  collectedQty: z.number().int().min(1).max(100_000).optional(),
  condition: z.enum(ITEM_CONDITIONS).optional(),
  idempotencyKey: z.string().trim().min(4).max(128).optional(),
});

export const confirmDeliverySchema = z.object({
  receivedQty: z.number().int().min(0).max(100_000),
  otp: z.string().trim().min(4).max(12).optional(),
  deliveryRemarks: z.string().trim().max(400).optional(),
  discrepancyNotes: z.string().trim().max(400).optional(),
  idempotencyKey: z.string().trim().min(4).max(128).optional(),
});

export const updateUserStatusSchema = z.object({
  approvalStatus: z.enum(APPROVAL_STATUSES),
  reason: optionalTrimmedString(3, 300),
});

export const adminResetPasswordSchema = z.object({
  newPassword: z
    .string()
    .min(8)
    .max(128)
    .regex(/[A-Z]/, 'Password must include an uppercase letter')
    .regex(/[a-z]/, 'Password must include a lowercase letter')
    .regex(/[0-9]/, 'Password must include a number'),
  reason: optionalTrimmedString(3, 300),
});

export const updateSettingsSchema = z
  .object({
    urgency: z.number().min(0).max(1),
    unmetDemand: z.number().min(0).max(1),
    proximity: z.number().min(0).max(1),
    waitingTime: z.number().min(0).max(1),
  })
  .refine(
    (w) => Math.abs(w.urgency + w.unmetDemand + w.proximity + w.waitingTime - 1.0) < 0.001,
    { message: 'Allocation weights must sum to 1.00' },
  );

export const paginationQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().optional(),
});
