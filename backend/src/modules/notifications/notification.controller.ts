import { Request, Response, NextFunction } from 'express';
import { Notification, SystemNotificationModel } from './notification.model';
import { NotificationService } from './notification.service';
import { AnnouncementModel } from './announcement.model';
import { sendPushNotification, sendTopicNotification } from '../../config/firebase';
import { AuditService } from '../audit/audit.service';

export class NotificationController {
  static async getNotificationsByCustomer(req: Request, res: Response, next: NextFunction) {
    try {
      const { customerId } = req.params;
      const notifications = await Notification.find({ customerId }).sort({ createdAt: -1 });
      res.status(200).json({ success: true, data: notifications });
    } catch (error) {
      next(error);
    }
  }

  static async manuallyQueueNotification(req: Request, res: Response, next: NextFunction) {
    try {
      const notification = await NotificationService.queueNotification(req.body);
      res.status(201).json({ success: true, data: notification });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Get all published announcements
   */
  static async getAnnouncements(req: Request, res: Response, next: NextFunction) {
    try {
      const announcements = await AnnouncementModel.find().sort({ publishedAt: -1, createdAt: -1 }).lean();
      const mapped = announcements.map((a: any) => ({
        id: a._id.toString(),
        title: a.title,
        content: a.content,
        category: a.category,
        author: a.author,
        publishedAt: a.publishedAt || a.createdAt,
        targetRole: a.targetRole || 'ALL',
        pinned: a.pinned || false,
        priority: a.priority || 'NORMAL',
        metadata: a.metadata || {},
      }));
      res.status(200).json({ success: true, data: mapped });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Broadcast a new announcement
   */
  static async createAnnouncement(req: Request, res: Response, next: NextFunction) {
    try {
      const { title, content, category, author, targetRole, pinned, priority, metadata } = req.body;
      if (!title || !content) {
        res.status(400).json({ success: false, message: 'Title and content are required' });
        return;
      }

      const announcement = await AnnouncementModel.create({
        title: title.trim(),
        content: content.trim(),
        category: category || 'GENERAL',
        author: author || 'Administrator',
        targetRole: targetRole || 'ALL',
        pinned: Boolean(pinned),
        priority: priority || 'NORMAL',
        metadata: metadata || {},
        publishedAt: new Date(),
      });

      // Dispatch background push alerts to subscribed customer devices
      Promise.resolve()
        .then(async () => {
          const tRole = String(targetRole || 'ALL').toUpperCase();
          if (tRole === 'ALL' || tRole === 'CUSTOMERS' || tRole === 'CUSTOMER') {
            const { Customer } = await import('../customers/customer.model');
            const recipients = await Customer.find({
              fcmToken: { $exists: true, $nin: ['', null] },
            })
              .select('fcmToken')
              .limit(200)
              .lean();
            await Promise.allSettled(
              recipients
                .map((c: any) => c.fcmToken)
                .filter(Boolean)
                .map((tok: string) =>
                  sendPushNotification(tok, title.trim(), content.trim(), {
                    type: 'ANNOUNCEMENT',
                    announcementId: announcement._id.toString(),
                  })
                )
            );
          }
        })
        .catch(() => {});

      res.status(201).json({
        success: true,
        data: {
          id: announcement._id.toString(),
          title: announcement.title,
          content: announcement.content,
          category: announcement.category,
          author: announcement.author,
          publishedAt: announcement.publishedAt,
          targetRole: announcement.targetRole,
          pinned: announcement.pinned,
          priority: announcement.priority,
          metadata: announcement.metadata,
        },
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Delete an announcement by ID
   */
  static async deleteAnnouncement(req: Request, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      const cleanId = String(id || '').trim();

      await AnnouncementModel.deleteMany({
        $or: [
          ...(cleanId.match(/^[0-9a-fA-F]{24}$/) ? [{ _id: cleanId }] : []),
          { title: cleanId },
        ],
      });

      res.status(200).json({ success: true, message: 'Announcement deleted successfully' });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Get all system notifications (for real-time sync with mobile & web)
   */
  static async getAllNotifications(req: Request, res: Response, next: NextFunction) {
    try {
      const { role, userId } = req.query;

      let filter: any = {};
      if (role || userId) {
        const clauses: any[] = [{ targetRole: 'ALL' }];
        if (role) clauses.push({ targetRole: String(role).toUpperCase() });
        if (userId) clauses.push({ targetUserId: String(userId) }, { 'metadata.customerId': String(userId) });
        filter = { $or: clauses };
      }

      const deletedSet = await AuditService.getDeletedIds('NOTIFICATION');
      const notifs = await SystemNotificationModel.find(filter)
        .sort({ createdAt: -1 })
        .limit(150)
        .lean();

      const mapped = notifs
        .filter((n: any) => !deletedSet.has(String(n.id)) && !deletedSet.has(String(n._id)))
        .map((n) => ({
        id: n.id,
        type: n.type,
        title: n.title,
        message: n.message,
        timestamp: n.timestamp || (n as any).createdAt,
        isRead: Boolean(n.isRead),
        targetRole: n.targetRole,
        targetUserId: n.targetUserId,
        metadata: n.metadata || {},
      }));

      res.status(200).json({ success: true, data: mapped });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Create / Broadcast a system notification
   */
  static async createNotification(req: Request, res: Response, next: NextFunction) {
    try {
      const { id, type, title, message, targetRole, targetUserId, metadata } = req.body;
      if (!title || !message) {
        res.status(400).json({ success: false, message: 'Title and message are required' });
        return;
      }

      const notifId = id || `NOTIF-${Date.now().toString().slice(-6)}`;
      if (await AuditService.isDeleted('NOTIFICATION', notifId)) {
        res.status(200).json({ success: true, ignored: true, message: 'Notification was previously deleted' });
        return;
      }

      const created = await SystemNotificationModel.findOneAndUpdate(
        { id: notifId },
        {
          id: notifId,
          type: type || 'SYSTEM',
          title: title.trim(),
          message: message.trim(),
          timestamp: new Date().toISOString(),
          isRead: false,
          targetRole: targetRole || 'ALL',
          targetUserId: targetUserId || undefined,
          metadata: metadata || {},
        },
        { upsert: true, new: true }
      );

      // Dispatch remote push notifications so recipients are alerted even when app is closed
      Promise.resolve()
        .then(async () => {
          const { Customer } = await import('../customers/customer.model');
          const tRole = String(targetRole || 'ALL').toUpperCase();
          const tUser = String(targetUserId || metadata?.customerId || '').trim();
          const pushData = {
            type: String(type || 'SYSTEM'),
            notifId,
          };

          if (tUser) {
            const isObj = /^[0-9a-fA-F]{24}$/.test(tUser);
            const digits = tUser.replace(/\D/g, '').slice(-10);
            const targetCustomers = await Customer.find({
              fcmToken: { $exists: true, $nin: ['', null] },
              $or: [
                { customerCode: tUser },
                { phone: tUser },
                ...(digits.length === 10 ? [{ phone: { $regex: `${digits}$` } }] : []),
                ...(isObj ? [{ _id: tUser }] : []),
              ],
            })
              .select('fcmToken')
              .lean();
            await Promise.allSettled(
              targetCustomers
                .map((c: any) => c.fcmToken)
                .filter(Boolean)
                .map((tok: string) => sendPushNotification(tok, title.trim(), message.trim(), pushData))
            );
          } else if (tRole === 'ALL' || tRole === 'CUSTOMER') {
            const recipients = await Customer.find({
              fcmToken: { $exists: true, $nin: ['', null] },
            })
              .select('fcmToken')
              .limit(200)
              .lean();
            await Promise.allSettled(
              recipients
                .map((c: any) => c.fcmToken)
                .filter(Boolean)
                .map((tok: string) => sendPushNotification(tok, title.trim(), message.trim(), pushData))
            );
          }
        })
        .catch(() => {});

      res.status(201).json({ success: true, data: created });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Mark a notification as read
   */
  static async markNotificationRead(req: Request, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      await SystemNotificationModel.updateOne({ id }, { $set: { isRead: true } });
      res.status(200).json({ success: true, message: 'Marked as read' });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Mark all notifications as read
   */
  static async markAllNotificationsRead(req: Request, res: Response, next: NextFunction) {
    try {
      const { role, userId } = req.body;
      let filter: any = {};
      if (role || userId) {
        const clauses: any[] = [{ targetRole: 'ALL' }];
        if (role) clauses.push({ targetRole: String(role).toUpperCase() });
        if (userId) clauses.push({ targetUserId: String(userId) });
        filter = { $or: clauses };
      }

      await SystemNotificationModel.updateMany(filter, { $set: { isRead: true } });
      res.status(200).json({ success: true, message: 'All marked as read' });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Delete an individual notification (scoped by userId if provided so other users are never affected)
   */
  static async deleteNotification(req: Request, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      const targetUserId = (req.query.userId || req.query.targetUserId) ? String(req.query.userId || req.query.targetUserId).trim() : undefined;
      const cleanId = decodeURIComponent(Array.isArray(id) ? id[0] : id).trim();
      const isObj = /^[0-9a-fA-F]{24}$/.test(cleanId);

      const lookupQuery: any = {
        $or: [{ id: cleanId }, ...(isObj ? [{ _id: cleanId }] : [])],
      };

      const existing = await SystemNotificationModel.findOne(lookupQuery);
      if (existing && targetUserId && existing.targetUserId && existing.targetUserId !== targetUserId) {
        res.status(403).json({ success: false, message: 'Forbidden: cannot delete notification belonging to another user' });
        return;
      }

      const deleted = await SystemNotificationModel.findOneAndDelete(
        targetUserId ? { ...lookupQuery, $or: [{ id: cleanId }, ...(isObj ? [{ _id: cleanId }] : [])], ...(existing?.targetUserId ? { targetUserId } : {}) } : lookupQuery
      );
      if (!deleted && targetUserId) {
        res.status(404).json({ success: false, message: 'Notification not found for this user' });
        return;
      }

      await AuditService.markDeleted('NOTIFICATION', cleanId, targetUserId || 'Admin');
      if (deleted?.id) await AuditService.markDeleted('NOTIFICATION', deleted.id, targetUserId || 'Admin');
      await AuditService.log({
        action: 'NOTIFICATION_DELETE',
        entityType: 'SystemNotification',
        entityId: deleted?.id || cleanId,
        userId: targetUserId,
        beforeData: deleted,
      });

      res.status(200).json({ success: true, message: 'Notification deleted', data: deleted });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Bulk delete notifications for a specific user/role (retains individual deletion & never affects other users)
   */
  static async bulkClearNotifications(req: Request, res: Response, next: NextFunction) {
    try {
      const { userId, role, onlyRead } = req.body || {};
      const filter: any = {};
      if (onlyRead === true) filter.isRead = true;

      if (userId) {
        filter.targetUserId = String(userId);
      } else if (role) {
        filter.targetRole = String(role).toUpperCase();
      } else {
        // Require either userId or role so we never wipe notifications belonging to unrelated users unintentionally
        filter.targetRole = { $in: ['ADMIN', 'ALL'] };
      }

      const targets = await SystemNotificationModel.find(filter).select('id _id').lean();
      await SystemNotificationModel.deleteMany(filter);
      for (const t of targets) {
        await AuditService.markDeleted('NOTIFICATION', String(t.id || t._id), userId || role || 'Admin');
      }
      await AuditService.log({
        action: 'NOTIFICATION_DELETE',
        entityType: 'SystemNotification',
        entityId: `BULK-${targets.length}`,
        userId,
        metadata: { count: targets.length, role, onlyRead },
      });

      res.status(200).json({ success: true, message: `${targets.length} notifications cleared` });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Send Firebase Cloud Messaging (FCM) Push Notification
   */
  static async sendFcmPush(req: Request, res: Response, next: NextFunction) {
    try {
      const { token, topic, title, body, data } = req.body;
      if (!title || !body) {
        res.status(400).json({ success: false, message: 'Title and body are required' });
        return;
      }
      let result;
      if (token) {
        result = await sendPushNotification(token, title, body, data);
      } else if (topic) {
        result = await sendTopicNotification(topic, title, body, data);
      } else {
        result = await sendTopicNotification('all_customers', title, body, data);
      }
      res.status(200).json({ success: true, message: 'Push notification dispatched successfully', result });
    } catch (err: any) {
      res.status(500).json({ success: false, message: err?.message || 'Failed to send push notification' });
    }
  }
}

