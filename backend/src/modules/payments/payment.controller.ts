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

      // If approved, idempotently create official Receipt + recalculate FinancialService + notify
      if (req.body.status === 'APPROVED' && updated) {
        try {
          const { Receipt } = await import('../receipts/receipt.model');
          const { FinancialService } = await import('../financials/financial.service');

          const recNumber = `REC-${updated.id}`;
          const existingRec = await Receipt.findOne({
            status: { $ne: 'CANCELLED' },
            $or: [
              { receiptNumber: recNumber },
              ...(updated.referenceNo
                ? [{ customerId: updated.customerId, referenceNo: updated.referenceNo, amount: Number(updated.amount || 0) }]
                : []),
            ],
          });

          if (!existingRec) {
            let resolvedSub: any = null;
            try {
              const resolved = await FinancialService.resolveSubscription({
                chitId: updated.chitId ? String(updated.chitId) : undefined,
                customerId: updated.customerId ? String(updated.customerId) : undefined,
                groupId: updated.groupId ? String(updated.groupId) : undefined,
                groupName: (updated.groupName || updated.groupId) ? String(updated.groupName || updated.groupId) : undefined,
                ticketNumber: updated.ticketNumber ? String(updated.ticketNumber) : undefined,
                scheme: (updated.scheme || updated.planName) ? String(updated.scheme || updated.planName) : undefined,
              });
              resolvedSub = resolved.subscription;
            } catch {
              resolvedSub = null;
            }

            const parsedMonth = Number(updated.monthNumber || 1);
            const normalizedMonth = Number.isInteger(parsedMonth) && parsedMonth >= 1 ? parsedMonth : 1;
            const rawDate = updated.verifiedAt || updated.submittedAt || (updated as any).createdAt;
            const receiptDate = rawDate && !isNaN(new Date(rawDate).getTime()) ? new Date(rawDate) : new Date();

            await Receipt.create({
              receiptNumber: recNumber,
              customerId: updated.customerId || resolvedSub?.customerCode,
              customerName: updated.customerName || resolvedSub?.customerName,
              chitGroupId: updated.groupId || resolvedSub?.groupId,
              groupName: updated.groupName || updated.groupId || resolvedSub?.groupName,
              chitId: resolvedSub?.chitId || updated.chitId || undefined,
              chitSubscriptionId: resolvedSub?._id || undefined,
              ticketNumber: updated.ticketNumber || resolvedSub?.ticketNumber || undefined,
              scheme: updated.scheme || updated.planName || resolvedSub?.scheme || undefined,
              monthNumber: String(normalizedMonth),
              monthNum: normalizedMonth,
              amount: Number(updated.amount || 0),
              paymentMethod: updated.paymentMode || 'ONLINE',
              referenceNo: updated.referenceNo || '',
              executive: 'Online Portal / Verified by Admin',
              notes: updated.remarks || `Approved payment request ${updated.id}`,
              receiptDate,
              status: 'ACTIVE',
            });

            if (resolvedSub) {
              await FinancialService.syncAndComputeChit(resolvedSub).catch(() => {});
            }
          }
        } catch (syncErr) {
          console.warn('Payment approval receipt sync warning:', syncErr);
        }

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

      // Keep ChitSubscription and FinancialService synchronized whenever prize money is disbursed
      if (updated && updated.status === 'DISBURSED') {
        try {
          const { FinancialService } = await import('../financials/financial.service');
          const { ChitSubscription } = await import('../chit-subscriptions/chit-subscription.model');
          const resolved = await FinancialService.resolveSubscription({
            customerId: updated.customerId ? String(updated.customerId) : undefined,
            groupId: updated.groupId ? String(updated.groupId) : undefined,
            groupName: updated.groupName ? String(updated.groupName) : undefined,
            ticketNumber: updated.ticketNumber ? String(updated.ticketNumber) : undefined,
          });
          const sub = resolved.subscription;
          if (sub) {
            const disbDate = updated.disbursedAt ? new Date(updated.disbursedAt) : new Date();
            let resolvedMonth = Number(req.body?.disbursedMonth ?? req.body?.monthNumber ?? (updated as any).disbursedMonth ?? 0);
            if (!resolvedMonth || resolvedMonth < 1) {
              const startD = sub.firstDueDate
                ? new Date(sub.firstDueDate)
                : sub.startDate
                  ? new Date(sub.startDate)
                  : new Date();
              if (!isNaN(startD.getTime()) && !isNaN(disbDate.getTime())) {
                const diff = (disbDate.getFullYear() - startD.getFullYear()) * 12 + (disbDate.getMonth() - startD.getMonth()) + 1;
                resolvedMonth = Math.max(1, Math.min(Number(sub.durationMonths || 20), diff));
              } else {
                resolvedMonth = 1;
              }
            }
            await ChitSubscription.findByIdAndUpdate(sub._id, {
              $set: {
                isWithdrawn: true,
                disbursedMonth: resolvedMonth,
                withdrawnAt: isNaN(disbDate.getTime()) ? new Date() : disbDate,
                withdrawnAmount: Number(updated.eligibleAmount || sub.netPrizeAmount || 0),
                withdrawnRef: updated.disbursedRef || (updated as any).transactionReference || sub.withdrawnRef || '',
              },
            });
            if (!(updated as any).disbursedMonth) {
              await WithdrawalRequestModel.findByIdAndUpdate(updated._id, {
                $set: { disbursedMonth: resolvedMonth },
              });
            }
            await FinancialService.syncAndComputeChit({ chitId: sub.chitId });
          }
        } catch (syncErr) {
          console.warn('Withdrawal disbursal subscription sync warning:', syncErr);
        }
      }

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
