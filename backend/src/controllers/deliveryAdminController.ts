import { z } from 'zod';
import type { BlanketRunApp } from '../app.js';
import { assertRoles } from '../middleware/auth.js';
import {
  adminResetPasswordSchema,
  cancelTaskSchema,
  claimTaskSchema,
  confirmDeliverySchema,
  paginationQuerySchema,
  updateSettingsSchema,
  updateUserStatusSchema,
  verifyPickupSchema,
} from '../schemas/index.js';
import {
  DELIVERY_TASK_STATUSES,
  DeliveryTaskStatus,
  ITEM_CATEGORIES,
  ItemCategory,
  USER_ROLES,
  UserRole,
} from '../types/domain.js';
import { HttpRequest, HttpResponse, okResponse } from './httpTypes.js';

const schedulePickupSchema = z.object({
  pickupSchedule: z.string().trim().min(3).max(80),
});

const resolveDisputeSchema = z.object({
  resolutionNotes: z.string().trim().min(3).max(400),
});

export class DeliveryAdminController {
  constructor(private readonly app: BlanketRunApp) {}

  async listTasks(req: HttpRequest): Promise<HttpResponse> {
    const { limit, cursor } = paginationQuerySchema.parse(req.query);
    const status = DELIVERY_TASK_STATUSES.includes(req.query.status as DeliveryTaskStatus)
      ? (req.query.status as DeliveryTaskStatus)
      : undefined;
    const maxDistanceKm = req.query.maxDistanceKm !== undefined ? Number(req.query.maxDistanceKm) : undefined;
    const minPriority = req.query.minPriority !== undefined ? Number(req.query.minPriority) : undefined;
    const result = await this.app.deliveries.listTasks(req.user!, {
      status,
      maxDistanceKm: maxDistanceKm !== undefined && !Number.isNaN(maxDistanceKm) ? maxDistanceKm : undefined,
      minPriority: minPriority !== undefined && !Number.isNaN(minPriority) ? minPriority : undefined,
      limit,
      cursor,
    });
    return okResponse(200, result, req.requestId);
  }

  async listNearbyTasks(req: HttpRequest): Promise<HttpResponse> {
    assertRoles(req.user!, ['VOLUNTEER', 'ADMIN']);
    const { limit } = paginationQuerySchema.parse(req.query);
    const lat = req.query.lat !== undefined ? Number(req.query.lat) : undefined;
    const lng = req.query.lng !== undefined ? Number(req.query.lng) : undefined;
    const maxDistanceKm = req.query.maxDistanceKm !== undefined ? Number(req.query.maxDistanceKm) : undefined;
    const minPriority = req.query.minPriority !== undefined ? Number(req.query.minPriority) : undefined;
    const result = await this.app.deliveries.listNearbyTasks(req.user!, {
      lat: lat !== undefined && !Number.isNaN(lat) ? lat : undefined,
      lng: lng !== undefined && !Number.isNaN(lng) ? lng : undefined,
      maxDistanceKm: maxDistanceKm !== undefined && !Number.isNaN(maxDistanceKm) ? maxDistanceKm : undefined,
      minPriority: minPriority !== undefined && !Number.isNaN(minPriority) ? minPriority : undefined,
      limit,
    });
    return okResponse(200, result, req.requestId);
  }

  async getTask(req: HttpRequest, taskId: string): Promise<HttpResponse> {
    const task = await this.app.deliveries.getTaskById(req.user!, taskId);
    return okResponse(200, task, req.requestId);
  }

  async claimTask(req: HttpRequest, taskId: string): Promise<HttpResponse> {
    assertRoles(req.user!, ['VOLUNTEER', 'ADMIN']);
    const input = claimTaskSchema.parse(req.body ?? {});
    const task = await this.app.deliveries.claimTask(req.user!, taskId, input.expectedVersion, req.requestId);
    return okResponse(200, task, req.requestId);
  }

  async schedulePickup(req: HttpRequest, taskId: string): Promise<HttpResponse> {
    assertRoles(req.user!, ['VOLUNTEER', 'ADMIN']);
    const input = schedulePickupSchema.parse(req.body ?? {});
    const task = await this.app.deliveries.schedulePickup(req.user!, taskId, input.pickupSchedule, req.requestId);
    return okResponse(200, task, req.requestId);
  }

  async cancelTask(req: HttpRequest, taskId: string): Promise<HttpResponse> {
    assertRoles(req.user!, ['VOLUNTEER', 'ADMIN']);
    const input = cancelTaskSchema.parse(req.body ?? {});
    const task = await this.app.deliveries.cancelTask(req.user!, taskId, input.reason, req.requestId);
    return okResponse(200, task, req.requestId);
  }

  async verifyPickup(req: HttpRequest, taskId: string): Promise<HttpResponse> {
    assertRoles(req.user!, ['VOLUNTEER', 'COLLECTION_MANAGER', 'ADMIN']);
    const input = verifyPickupSchema.parse(req.body ?? {});
    const idemp = req.headers['idempotency-key'] ?? input.idempotencyKey;
    const result = await this.app.deliveries.verifyPickup(
      req.user!,
      taskId,
      { ...input, idempotencyKey: idemp },
      req.requestId,
    );
    return okResponse(200, result, req.requestId);
  }

  async startDelivery(req: HttpRequest, taskId: string): Promise<HttpResponse> {
    assertRoles(req.user!, ['VOLUNTEER', 'ADMIN']);
    const task = await this.app.deliveries.startDelivery(req.user!, taskId, req.requestId);
    return okResponse(200, task, req.requestId);
  }

  async confirmDelivery(req: HttpRequest, taskId: string): Promise<HttpResponse> {
    assertRoles(req.user!, ['SHELTER_MANAGER', 'COLLECTION_MANAGER', 'ADMIN']);
    const input = confirmDeliverySchema.parse(req.body ?? {});
    const idemp = req.headers['idempotency-key'] ?? input.idempotencyKey;
    const result = await this.app.deliveries.confirmDelivery(
      req.user!,
      taskId,
      { ...input, idempotencyKey: idemp },
      req.requestId,
    );
    return okResponse(200, result, req.requestId);
  }

  async resolveDispute(req: HttpRequest, taskId: string): Promise<HttpResponse> {
    assertRoles(req.user!, ['ADMIN']);
    const input = resolveDisputeSchema.parse(req.body ?? {});
    const task = await this.app.deliveries.resolveDispute(req.user!, taskId, input.resolutionNotes, req.requestId);
    return okResponse(200, task, req.requestId);
  }

  async listNotifications(req: HttpRequest): Promise<HttpResponse> {
    const { limit, cursor } = paginationQuerySchema.parse(req.query);
    const result = await this.app.notifications.listForUser(req.user!.userId, limit, cursor);
    return okResponse(200, result, req.requestId);
  }

  async markNotificationRead(req: HttpRequest, notificationKey: string): Promise<HttpResponse> {
    const result = await this.app.notifications.markRead(
      req.user!.userId,
      decodeURIComponent(notificationKey),
    );
    return okResponse(200, result, req.requestId);
  }

  async markAllNotificationsRead(req: HttpRequest): Promise<HttpResponse> {
    const result = await this.app.notifications.markAllRead(req.user!.userId);
    return okResponse(200, result, req.requestId);
  }

  async listUsers(req: HttpRequest): Promise<HttpResponse> {
    assertRoles(req.user!, ['ADMIN']);
    const { limit, cursor } = paginationQuerySchema.parse(req.query);
    const role = USER_ROLES.includes(req.query.role as UserRole) ? (req.query.role as UserRole) : undefined;
    const result = await this.app.users.listUsers(limit, cursor, role);
    return okResponse(200, result, req.requestId);
  }

  async updateUserStatus(req: HttpRequest, userId: string): Promise<HttpResponse> {
    assertRoles(req.user!, ['ADMIN']);
    const input = updateUserStatusSchema.parse(req.body ?? {});
    const user = await this.app.users.updateUserStatus(
      req.user!,
      userId,
      input.approvalStatus,
      input.reason,
      req.requestId,
    );
    return okResponse(200, user, req.requestId);
  }

  async adminResetPassword(req: HttpRequest, userId: string): Promise<HttpResponse> {
    assertRoles(req.user!, ['ADMIN']);
    const input = adminResetPasswordSchema.parse(req.body ?? {});
    const user = await this.app.users.adminResetPassword(
      req.user!,
      userId,
      input.newPassword,
      input.reason,
      req.requestId,
    );
    return okResponse(200, user, req.requestId);
  }

  async listAuditLogs(req: HttpRequest): Promise<HttpResponse> {
    assertRoles(req.user!, ['ADMIN']);
    const { limit, cursor } = paginationQuerySchema.parse(req.query);
    const result = await this.app.repo.listAuditLogs({
      actorId: req.query.actorId,
      limit,
      cursor,
    });
    return okResponse(200, result, req.requestId);
  }

  async cleanupReservations(req: HttpRequest): Promise<HttpResponse> {
    assertRoles(req.user!, ['ADMIN']);
    const result = await this.app.allocations.cleanupExpiredReservations(req.user!, req.requestId);
    return okResponse(200, result, req.requestId);
  }

  async getSettings(req: HttpRequest): Promise<HttpResponse> {
    assertRoles(req.user!, ['ADMIN']);
    const weights = await this.app.allocations.getWeights();
    return okResponse(200, weights, req.requestId);
  }

  async updateSettings(req: HttpRequest): Promise<HttpResponse> {
    assertRoles(req.user!, ['ADMIN']);
    const input = updateSettingsSchema.parse(req.body ?? {});
    const weights = await this.app.allocations.updateWeights(req.user!, input, req.requestId);
    return okResponse(200, weights, req.requestId);
  }

  async getAnalyticsSummary(req: HttpRequest): Promise<HttpResponse> {
    const category = ITEM_CATEGORIES.includes(req.query.category as ItemCategory)
      ? (req.query.category as ItemCategory)
      : undefined;
    const summary = await this.app.analytics.getSummary({
      category,
      centreId: req.query.centreId,
      shelterId: req.query.shelterId,
    });
    return okResponse(200, summary, req.requestId);
  }

  async getPublicImpact(req: HttpRequest): Promise<HttpResponse> {
    const summary = await this.app.analytics.getSummary({});
    // Privacy-safe public aggregate: strip unfulfilledRequirements location details & volunteer names
    return okResponse(
      200,
      {
        totals: summary.totals,
        categoryDistribution: summary.categoryDistribution,
        generatedAt: summary.generatedAt,
      },
      req.requestId,
    );
  }
}
