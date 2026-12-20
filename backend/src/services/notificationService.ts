import { randomUUID } from 'node:crypto';
import { BlanketRunRepository } from '../repositories/blanketRunRepository.js';
import { AppError, NotificationEntity, PaginatedResult } from '../types/domain.js';

export class NotificationService {
  constructor(private readonly repo: BlanketRunRepository) {}

  async notifyUser(params: {
    userId: string;
    eventId: string;
    type: string;
    title: string;
    message: string;
    metadata?: Record<string, unknown>;
  }): Promise<boolean> {
    const createdAt = new Date().toISOString();
    const notificationId = `ntf_${randomUUID().slice(0, 12)}`;
    const notif: NotificationEntity = {
      notificationId,
      userId: params.userId,
      createdAtNotifId: `${createdAt}#${notificationId}`,
      eventId: params.eventId,
      type: params.type,
      title: params.title,
      message: params.message,
      metadata: params.metadata,
      read: false,
      createdAt,
    };
    return this.repo.putNotificationIdempotent(notif);
  }

  async notifyAdmins(params: {
    eventId: string;
    type: string;
    title: string;
    message: string;
    metadata?: Record<string, unknown>;
  }): Promise<void> {
    const admins = await this.repo.listUsers(25, undefined, 'ADMIN');
    await Promise.all(
      admins.items.map((admin) =>
        this.notifyUser({
          userId: admin.userId,
          eventId: params.eventId,
          type: params.type,
          title: params.title,
          message: params.message,
          metadata: params.metadata,
        }),
      ),
    );
  }

  async listForUser(userId: string, limit: number, cursor?: string): Promise<PaginatedResult<NotificationEntity>> {
    return this.repo.listNotifications(userId, limit, cursor);
  }

  async markRead(userId: string, notificationId: string): Promise<NotificationEntity> {
    const list = await this.repo.listNotifications(userId, 100);
    const target = list.items.find(
      (n) => n.notificationId === notificationId || n.createdAtNotifId === notificationId,
    );
    if (!target) {
      throw new AppError(404, 'NOTIFICATION_NOT_FOUND', 'Notification not found');
    }
    return this.repo.markNotificationRead(userId, target.createdAtNotifId);
  }

  async markAllRead(userId: string): Promise<{ updated: number }> {
    const list = await this.repo.listNotifications(userId, 100);
    let updated = 0;
    for (const n of list.items) {
      if (!n.read) {
        await this.repo.markNotificationRead(userId, n.createdAtNotifId);
        updated += 1;
      }
    }
    return { updated };
  }
}
