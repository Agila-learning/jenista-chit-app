import { Request, Response, NextFunction } from 'express';
import mongoose from 'mongoose';
import { ChatMessage, StoryModel } from './chat.model';
import { Customer } from '../customers/customer.model';

async function findStorySafe(id: string) {
  if (!id) return null;
  try {
    // 1. If valid ObjectId, try finding by _id
    if (mongoose.Types.ObjectId.isValid(id)) {
      const byId = await StoryModel.findById(id);
      if (byId) return byId;
    }

    // 2. Try finding by customId
    const byCustom = await StoryModel.findOne({ customId: id });
    if (byCustom) return byCustom;
  } catch (err) {
    console.warn('findStorySafe error for id:', id, err);
  }
  return null;
}

export class ChatController {
  /**
   * List all conversations with the latest message and unread count
   * Used by Admin and Staff
   */
  static async getConversations(req: Request, res: Response, next: NextFunction) {
    try {
      // Find all distinct conversationIds
      const conversationIds = await ChatMessage.distinct('conversationId');

      const conversations = await Promise.all(
        conversationIds.map(async (convId) => {
          const lastMsg = await ChatMessage.findOne({ conversationId: convId })
            .sort({ createdAt: -1 })
            .lean();

          const unreadCount = await ChatMessage.countDocuments({
            conversationId: convId,
            senderRole: 'CUSTOMER',
            status: { $ne: 'READ' },
          });

          // Resolve real customer profile by phone number or customerCode
          let cust: any = null;
          const cleanDigits = String(convId).replace(/\D/g, '');
          const lastPhoneDigits = String(lastMsg?.customerPhone || '').replace(/\D/g, '');
          const lastCustId = String(lastMsg?.customerId || '');

          try {
            cust = await Customer.findOne({
              $or: [
                { phone: convId },
                { phone: cleanDigits },
                { phone: lastPhoneDigits },
                { customerCode: convId },
                { customerCode: lastCustId },
                ...(cleanDigits.length >= 10 ? [{ phone: { $regex: cleanDigits.slice(-10) } }] : []),
                ...(lastPhoneDigits.length >= 10 ? [{ phone: { $regex: lastPhoneDigits.slice(-10) } }] : []),
                ...(mongoose.Types.ObjectId.isValid(convId) ? [{ _id: convId }] : []),
                ...(mongoose.Types.ObjectId.isValid(lastCustId) ? [{ _id: lastCustId }] : [])
              ]
            }).lean();
          } catch { }

          const resolvedName = cust?.fullName || cust?.name || 
            (lastMsg?.customerName && lastMsg.customerName !== 'Customer' && lastMsg.customerName !== 'Member' && !/^\d+$/.test(lastMsg.customerName) ? lastMsg.customerName : '') || 
            (cust?.phone ? `Member (${cust.phone})` : (cleanDigits.length === 10 ? `Member (${cleanDigits})` : 'Customer'));
          const resolvedPhone = cust?.phone || cust?.mobile || lastMsg?.customerPhone || (cleanDigits.length === 10 ? cleanDigits : '');
          const resolvedId = cust?.customerCode || (cust?._id ? String(cust._id) : (lastMsg?.customerId || convId));

          return {
            conversationId: convId,
            customerId: resolvedId,
            customerName: resolvedName,
            customerPhone: resolvedPhone,
            lastMessage: lastMsg?.text || (lastMsg?.attachment ? `[${lastMsg.attachment.type || 'Attachment'}]` : ''),
            lastMessageAt: lastMsg?.createdAt || new Date(),
            lastSenderRole: lastMsg?.senderRole || 'CUSTOMER',
            unreadCount,
          };
        })
      );

      // Sort by newest message
      conversations.sort(
        (a, b) => new Date(b.lastMessageAt).getTime() - new Date(a.lastMessageAt).getTime()
      );

      res.status(200).json({ success: true, data: conversations });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Get messages for a given conversationId
   */
  static async getMessages(req: Request, res: Response, next: NextFunction) {
    try {
      const { conversationId } = req.params;
      const cleanId = String(conversationId || '').trim();
      const cleanDigits = cleanId.replace(/\D/g, '');

      const queryConditions: any[] = [
        { conversationId: cleanId },
        { customerId: cleanId },
        { customerPhone: cleanId },
      ];
      if (cleanDigits.length >= 10) {
        queryConditions.push({ conversationId: cleanDigits });
        queryConditions.push({ customerPhone: cleanDigits });
        queryConditions.push({ customerId: cleanDigits });
        queryConditions.push({ customerPhone: { $regex: cleanDigits.slice(-10) } });
      }

      const messages = await ChatMessage.find({
        $or: queryConditions,
      })
        .sort({ createdAt: 1 })
        .lean();

      res.status(200).json({ success: true, data: messages });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Send a new message (supports text and/or attachments)
   */
  static async sendMessage(req: Request, res: Response, next: NextFunction) {
    try {
      const {
        conversationId,
        customerId,
        customerName,
        customerPhone,
        senderId,
        senderName,
        senderRole,
        text,
        attachment,
      } = req.body;

      if ((!text || !text.trim()) && !attachment) {
        res.status(400).json({ success: false, message: 'Message text or attachment is required' });
        return;
      }

      const convId = conversationId || customerId || `chat-${Date.now()}`;
      const cId = customerId || convId;

      let resolvedCustomerName = customerName;
      let resolvedCustomerPhone = customerPhone;

      if (!resolvedCustomerName || resolvedCustomerName === 'Member' || resolvedCustomerName === 'Customer' || /^\d+$/.test(resolvedCustomerName)) {
        try {
          const cleanPhone = String(customerPhone || convId || cId).replace(/\D/g, '');
          const found = await Customer.findOne({
            $or: [
              { phone: cleanPhone },
              { customerCode: cId },
              { customerCode: convId },
              ...(cleanPhone.length >= 10 ? [{ phone: { $regex: cleanPhone.slice(-10) } }] : []),
              ...(mongoose.Types.ObjectId.isValid(cId) ? [{ _id: cId }] : []),
              ...(mongoose.Types.ObjectId.isValid(convId) ? [{ _id: convId }] : [])
            ]
          }).lean();
          if (found) {
            resolvedCustomerName = found.fullName || (found as any).name || resolvedCustomerName;
            resolvedCustomerPhone = found.phone || (found as any).mobile || resolvedCustomerPhone;
          }
        } catch {}
      }

      const newMsg = await ChatMessage.create({
        conversationId: convId,
        customerId: cId,
        customerName: resolvedCustomerName || 'Member',
        customerPhone: resolvedCustomerPhone || '',
        senderId: senderId || (req as any).user?.id || 'user',
        senderName: senderName || (req as any).user?.name || 'Support Staff',
        senderRole: senderRole || (req as any).user?.role || 'CUSTOMER',
        text: text ? text.trim() : (attachment?.name || 'Attachment'),
        attachment: attachment || undefined,
        status: 'SENT',
      });

      // Send Firebase FCM Push Notification if message is sent by Admin/Staff to a Customer
      if (senderRole === 'ADMIN' || senderRole === 'STAFF') {
        try {
          const cleanPhone = String(resolvedCustomerPhone || convId || cId).replace(/\D/g, '');
          const targetCust = await Customer.findOne({
            $or: [
              { phone: cleanPhone },
              { customerCode: cId },
              { customerCode: convId },
              ...(cleanPhone.length >= 10 ? [{ phone: { $regex: cleanPhone.slice(-10) } }] : []),
              ...(mongoose.Types.ObjectId.isValid(cId) ? [{ _id: cId }] : []),
              ...(mongoose.Types.ObjectId.isValid(convId) ? [{ _id: convId }] : [])
            ]
          }).lean();

          if (targetCust?.fcmToken) {
            const { sendPushNotification } = await import('../../config/firebase');
            await sendPushNotification(
              targetCust.fcmToken,
              `💬 Support Desk (${senderName || 'Admin'})`,
              text ? text.trim() : 'Sent an attachment',
              { conversationId: convId, type: 'CHAT_MESSAGE' }
            );
          }
        } catch (pushErr) {
          console.warn('Chat push notification failed (device may be offline):', pushErr);
        }
      }

      res.status(201).json({ success: true, data: newMsg });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Mark all messages in a conversation as read
   */
  static async markAsRead(req: Request, res: Response, next: NextFunction) {
    try {
      const { conversationId } = req.params;
      const cleanId = String(conversationId || '').trim();

      await ChatMessage.updateMany(
        {
          $or: [{ conversationId: cleanId }, { customerId: cleanId }],
          status: { $ne: 'READ' },
        },
        { $set: { status: 'READ' } }
      );

      res.status(200).json({ success: true, message: 'Messages marked as read' });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Delete an entire conversation thread (all messages matching conversationId / customerId / phone)
   */
  static async deleteConversation(req: Request, res: Response, next: NextFunction) {
    try {
      const rawId = Array.isArray(req.params.conversationId)
        ? req.params.conversationId[0]
        : req.params.conversationId;
      const cleanId = decodeURIComponent(String(rawId || '')).trim();
      if (!cleanId) {
        return res.status(400).json({ success: false, message: 'conversationId is required' });
      }

      const digits = cleanId.replace(/\D/g, '');
      const filters: any[] = [{ conversationId: cleanId }, { customerId: cleanId }];
      if (digits.length >= 10) {
        const last10 = digits.slice(-10);
        filters.push({ conversationId: { $regex: last10 } });
        filters.push({ customerPhone: { $regex: last10 } });
      }

      const result = await ChatMessage.deleteMany({ $or: filters });
      res.status(200).json({
        success: true,
        deletedCount: result.deletedCount || 0,
        message: 'Conversation deleted',
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Delete a single chat message by its MongoDB _id
   */
  static async deleteMessage(req: Request, res: Response, next: NextFunction) {
    try {
      const rawId = Array.isArray(req.params.messageId)
        ? req.params.messageId[0]
        : req.params.messageId;
      const messageId = decodeURIComponent(String(rawId || '')).trim();
      if (!messageId) {
        return res.status(400).json({ success: false, message: 'messageId is required' });
      }

      if (mongoose.Types.ObjectId.isValid(messageId)) {
        await ChatMessage.findByIdAndDelete(messageId);
      }

      res.status(200).json({ success: true, message: 'Message deleted' });
    } catch (error) {
      next(error);
    }
  }

  // ==========================================
  // INSTAGRAM-STYLE STORIES ENDPOINTS
  // ==========================================

  /**
   * Get all active (unexpired) stories
   * All chit members and staff can view these stories!
   */
  static async getStories(req: Request, res: Response, next: NextFunction) {
    try {
      const now = new Date();
      const stories = await StoryModel.find({
        expiresAt: { $gt: now },
        customId: { $nin: ['STORY-001', 'STORY-002', 'STORY-003', 'STORY-004'] },
      })
        .sort({ createdAt: -1 })
        .lean();

      const mapped = stories.map((s: any) => {
        const viewersList = Array.isArray(s.viewersList) ? s.viewersList : [];
        const viewers = Array.isArray(s.viewers) ? s.viewers : [];
        const realViewCount = viewersList.length > 0 ? viewersList.length : viewers.length;
        return {
          id: s.customId || s._id.toString(),
          mongoId: s._id.toString(),
          authorId: s.authorId,
          authorName: s.authorName,
          authorRole: s.authorRole,
          category: s.category,
          title: s.title,
          caption: s.caption,
          mediaUrl: s.mediaUrl,
          viewCount: realViewCount,
          viewers,
          viewersList,
          gradient: s.gradient && s.gradient.length > 0 ? s.gradient : ['#7952D6', '#2563EB'],
          createdAt: s.createdAt,
          expiresAt: s.expiresAt,
        };
      });

      res.status(200).json({ success: true, data: mapped });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Post a new story (Admin)
   */
  static async createStory(req: Request, res: Response, next: NextFunction) {
    try {
      const { title, caption, category, mediaUrl, durationHours, gradient } = req.body;
      const user = (req as any).user;

      if (!title || !title.trim()) {
        res.status(400).json({ success: false, message: 'Story title is required' });
        return;
      }

      const hours = Number(durationHours) || 24;
      const expiresAt = new Date(Date.now() + hours * 60 * 60 * 1000);

      const defaultGradients = [
        ['#7952D6', '#2563EB'],
        ['#D7A928', '#102B63'],
        ['#18A875', '#059669'],
        ['#EA580C', '#E11D48'],
        ['#0284C7', '#0F172A'],
      ];
      const pickedGradient = gradient && Array.isArray(gradient) && gradient.length >= 2 
        ? gradient 
        : defaultGradients[Math.floor(Math.random() * defaultGradients.length)];

      const customId = `STORY-${Date.now()}`;
      const story = await StoryModel.create({
        customId,
        authorId: user?.id || 'admin',
        authorName: user?.name || 'Jenista Administrator',
        authorRole: user?.role || 'ADMIN',
        category: category || 'NOTICE',
        title: title.trim(),
        caption: (caption || '').trim(),
        mediaUrl: mediaUrl || '',
        viewers: [],
        viewersList: [],
        viewCount: 0,
        gradient: pickedGradient,
        expiresAt,
      });

      res.status(201).json({
        success: true,
        data: {
          id: story.customId || story._id.toString(),
          mongoId: story._id.toString(),
          authorId: story.authorId,
          authorName: story.authorName,
          authorRole: story.authorRole,
          category: story.category,
          title: story.title,
          caption: story.caption,
          mediaUrl: story.mediaUrl,
          viewCount: 0,
          viewers: [],
          viewersList: [],
          gradient: story.gradient,
          createdAt: story.createdAt,
          expiresAt: story.expiresAt,
        },
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Record a view on a story with full member identity
   */
  static async recordStoryView(req: Request, res: Response, next: NextFunction) {
    try {
      const id = String(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id || '');
      const user = (req as any).user;
      const viewerId = (req.body?.viewerId || user?.id || `viewer-${Date.now()}`).toString();
      const viewerName = (req.body?.viewerName || user?.name || 'Subscribed Member').toString();
      const viewerRole = (req.body?.viewerRole || user?.role || 'CUSTOMER').toString();
      const viewerPhone = (req.body?.viewerPhone || user?.phone || user?.mobile || '').toString();

      const story = await findStorySafe(id);
      if (!story) {
        // Return 200 view acknowledged gracefully so client never encounters a 500 or 404
        res.status(200).json({ success: true, message: 'View acknowledged' });
        return;
      }

      const alreadyViewed = story.viewers && story.viewers.includes(viewerId);
      if (!alreadyViewed) {
        await StoryModel.findByIdAndUpdate(story._id, {
          $addToSet: { viewers: viewerId },
          $push: {
            viewersList: {
              viewerId,
              viewerName,
              viewerRole,
              viewerPhone,
              viewedAt: new Date(),
            },
          },
          $inc: { viewCount: 1 },
        });
      }

      res.status(200).json({ success: true, message: 'View recorded', alreadyViewed: !!alreadyViewed });
    } catch (error) {
      console.warn('recordStoryView error:', error);
      res.status(200).json({ success: true, message: 'View acknowledged' });
    }
  }

  /**
   * Get Real-time List of Members who viewed a Story
   */
  static async getStoryViewers(req: Request, res: Response, next: NextFunction) {
    try {
      const id = String(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id || '');
      const story = await findStorySafe(id);
      if (!story) {
        res.status(200).json({
          success: true,
          storyId: id,
          storyTitle: 'Jenista Story',
          totalViews: 0,
          viewers: [],
        });
        return;
      }

      const viewersList = (story as any).viewersList || [];
      // Sort most recent viewers first
      viewersList.sort((a: any, b: any) => new Date(b.viewedAt).getTime() - new Date(a.viewedAt).getTime());

      res.status(200).json({
        success: true,
        storyId: id,
        storyTitle: (story as any).title,
        totalViews: (story as any).viewCount || viewersList.length,
        viewers: viewersList,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Delete a story
   */
  static async deleteStory(req: Request, res: Response, next: NextFunction) {
    try {
      const id = String(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id || '');
      if (mongoose.Types.ObjectId.isValid(id)) {
        await StoryModel.findByIdAndDelete(id);
      } else {
        await StoryModel.deleteOne({ customId: id });
      }
      res.status(200).json({ success: true, message: 'Story deleted' });
    } catch (error) {
      next(error);
    }
  }
}


