import { Request, Response, NextFunction } from 'express';
import { PaymentService } from './payment.service';
import { Payment } from './payment.model';
import { AuthRequest } from '../../middleware/authenticate';
import { AuditService } from '../audit/audit.service';

export class PaymentController {
  static async processPayment(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const result = await PaymentService.processPayment(req.body, req.user!.userId);
      res.status(201).json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  }

  static async getPayments(req: Request, res: Response, next: NextFunction) {
    try {
      const payments = await Payment.find()
        .populate('customerId', 'fullName customerCode')
        .populate('chitGroupId', 'groupName');
      res.status(200).json({ success: true, data: payments });
    } catch (error) {
      next(error);
    }
  }

  // Payment Requests (Customer submissions for verification)
  static async createPaymentRequest(req: Request, res: Response, next: NextFunction) {
    try {
      const { PaymentRequestModel } = await import('./payment-request.model');
      const data = req.body;
      if (!data.id) {
        data.id = `PAY-${Date.now().toString().slice(-6)}`;
      }

      const planName = data.planName || data.scheme || 'Regular';
      const monthNumber = String(data.monthNumber || '1');
      const groupId = String(data.groupId || data.groupName || '');

      // Duplicate check: Do not allow duplicate payment request for same customer, same group, same plan, same month
      if (data.customerId) {
        const existing = await PaymentRequestModel.findOne({
          customerId: data.customerId,
          $or: [{ groupId }, { groupName: data.groupName || groupId }],
          planName: { $regex: new RegExp(`^${planName}$`, 'i') },
          monthNumber,
          status: { $in: ['PENDING_VERIFICATION', 'APPROVED'] },
          id: { $ne: data.id },
        });

        if (existing) {
          res.status(409).json({
            success: false,
            message: `Duplicate Payment Alert: A payment request for ${data.groupName || groupId} (${planName} Plan - Month ${monthNumber}) is already submitted and pending verification or approved. Duplicate requests are not permitted.`,
          });
          return;
        }
      }

      const created = await PaymentRequestModel.findOneAndUpdate(
        { id: data.id },
        { $set: data },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );
      res.status(201).json({ success: true, data: created });
    } catch (error) {
      next(error);
    }
  }

  static async getPaymentRequests(req: Request, res: Response, next: NextFunction) {
    try {
      const { PaymentRequestModel } = await import('./payment-request.model');
      const { customerId, status } = req.query;
      const query: any = {};
      if (customerId) query.customerId = customerId;
      if (status) query.status = status;
      const list = await PaymentRequestModel.find(query).sort({ createdAt: -1 });
      res.status(200).json({ success: true, data: list });
    } catch (error) {
      next(error);
    }
  }

  static async updatePaymentRequestStatus(req: Request, res: Response, next: NextFunction) {
    try {
      const { PaymentRequestModel } = await import('./payment-request.model');
      const { id } = req.params;
      const updated = await PaymentRequestModel.findOneAndUpdate(
        { id },
        { $set: req.body },
        { new: true }
      );

      // If approved, trigger FCM background push notification to customer
      if (req.body.status === 'APPROVED' && updated) {
        try {
          const { Customer } = await import('../customers/customer.model');
          const targetCust = await Customer.findOne({
            $or: [
              { customerCode: updated.customerId },
              { phone: updated.customerId },
              { phone: updated.mobile },
            ],
          }).lean();

          if (targetCust?.fcmToken) {
            const { sendPushNotification } = await import('../../config/firebase');
            await sendPushNotification(
              targetCust.fcmToken,
              '🎉 Payment Verified & Credited!',
              `Your installment payment of ₹${Number(updated.amount || 0).toLocaleString('en-IN')} for ${updated.groupName || updated.groupId} has been verified and added to your digital passbook.`,
              { type: 'PAYMENT_APPROVED', requestId: updated.id }
            );
          }
        } catch (pushErr) {
          console.warn('Payment approval push notification failed:', pushErr);
        }
      }

      res.status(200).json({ success: true, data: updated });
    } catch (error) {
      next(error);
    }
  }

  // Prize Money Withdrawal / Disbursal Claims
  static async createWithdrawalRequest(req: Request, res: Response, next: NextFunction) {
    try {
      const { WithdrawalRequestModel } = await import('./withdrawal-request.model');
      const data = req.body;
      if (!data.id) {
        data.id = `WDR-${Date.now().toString().slice(-6)}`;
      }
      // Prevent stale browsers from resurrecting deleted withdrawal claims
      if (await AuditService.isDeleted('WITHDRAWAL', data.id)) {
        res.status(200).json({ success: true, ignored: true, message: 'Withdrawal request was previously deleted' });
        return;
      }
      const created = await WithdrawalRequestModel.findOneAndUpdate(
        { id: data.id },
        { $set: data },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );
      await AuditService.log({
        action: 'WITHDRAWAL_CREATE',
        entityType: 'WithdrawalRequest',
        entityId: data.id,
        afterData: created,
        metadata: { customerId: data.customerId, customerName: data.customerName, groupId: data.groupId },
      });
      res.status(201).json({ success: true, data: created });
    } catch (error) {
      next(error);
    }
  }

  static async getWithdrawalRequests(req: Request, res: Response, next: NextFunction) {
    try {
      const { WithdrawalRequestModel } = await import('./withdrawal-request.model');
      const { customerId, status } = req.query;
      const query: any = {};
      if (customerId) query.customerId = customerId;
      if (status) query.status = status;
      const deletedSet = await AuditService.getDeletedIds('WITHDRAWAL');
      const rawList = await WithdrawalRequestModel.find(query).sort({ createdAt: -1 });
      const list = rawList.filter((w: any) => !deletedSet.has(String(w.id)) && !deletedSet.has(String(w._id)));
      res.status(200).json({ success: true, data: list });
    } catch (error) {
      next(error);
    }
  }

  static async updateWithdrawalRequestStatus(req: Request, res: Response, next: NextFunction) {
    try {
      const { WithdrawalRequestModel } = await import('./withdrawal-request.model');
      const { id } = req.params;
      const targetId = Array.isArray(id) ? id[0] : id;
      const isObjectId = /^[0-9a-fA-F]{24}$/.test(targetId);
      const updated = await WithdrawalRequestModel.findOneAndUpdate(
        isObjectId ? { $or: [{ id: targetId }, { _id: targetId }] } : { id: targetId },
        { $set: req.body },
        { new: true }
      );
      await AuditService.log({
        action: 'WITHDRAWAL_UPDATE',
        entityType: 'WithdrawalRequest',
        entityId: targetId,
        afterData: updated,
      });
      res.status(200).json({ success: true, data: updated });
    } catch (error) {
      next(error);
    }
  }

  static async deletePaymentRequest(req: Request, res: Response, next: NextFunction) {
    try {
      const { PaymentRequestModel } = await import('./payment-request.model');
      const { id } = req.params;
      const targetId = Array.isArray(id) ? id[0] : id;
      const isObjectId = /^[0-9a-fA-F]{24}$/.test(targetId);

      const query: any = {
        $or: [
          { id: targetId },
          ...(isObjectId ? [{ _id: targetId }] : [])
        ]
      };
      const deleted = await PaymentRequestModel.findOneAndDelete(query);
      await AuditService.markDeleted('PAYMENT_REQUEST', targetId, (req as any).user?.name || 'Admin');
      if (deleted?.id) await AuditService.markDeleted('PAYMENT_REQUEST', deleted.id, (req as any).user?.name || 'Admin');
      await AuditService.log({
        action: 'PAYMENT_DELETE',
        entityType: 'PaymentRequest',
        entityId: deleted?.id || targetId,
        beforeData: deleted,
      });
      res.status(200).json({ success: true, message: 'Payment request deleted', data: deleted });
    } catch (error) {
      next(error);
    }
  }

  static async deleteWithdrawalRequest(req: Request, res: Response, next: NextFunction) {
    try {
      const { WithdrawalRequestModel } = await import('./withdrawal-request.model');
      const { id } = req.params;
      const targetId = decodeURIComponent(Array.isArray(id) ? id[0] : id).trim();
      const isObjectId = /^[0-9a-fA-F]{24}$/.test(targetId);

      const query: any = {
        $or: [
          { id: targetId },
          ...(isObjectId ? [{ _id: targetId }] : [])
        ]
      };
      const foundList = await WithdrawalRequestModel.find(query);
      await WithdrawalRequestModel.deleteMany(query);

      await AuditService.markDeleted('WITHDRAWAL', targetId, (req as any).user?.name || 'Admin');
      for (const item of foundList) {
        if (item.id) await AuditService.markDeleted('WITHDRAWAL', item.id, (req as any).user?.name || 'Admin');
        if (item._id) await AuditService.markDeleted('WITHDRAWAL', String(item._id), (req as any).user?.name || 'Admin');
      }

      await AuditService.log({
        action: 'WITHDRAWAL_DELETE',
        entityType: 'WithdrawalRequest',
        entityId: targetId,
        beforeData: foundList,
        userName: (req as any).user?.name || 'Admin',
      });
      res.status(200).json({ success: true, message: 'Withdrawal request deleted permanently', data: foundList[0] || { id: targetId } });
    } catch (error) {
      next(error);
    }
  }
}
