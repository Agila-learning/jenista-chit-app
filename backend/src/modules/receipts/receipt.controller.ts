import { Request, Response, NextFunction } from 'express';
import { Receipt } from './receipt.model';
import { Customer } from '../customers/customer.model';
import { ChitSubscription } from '../chit-subscriptions/chit-subscription.model';
import { AuditService } from '../audit/audit.service';

export class ReceiptController {
  static async createReceipt(req: Request, res: Response, next: NextFunction) {
    try {
      const {
        receiptNo,
        receiptNumber,
        customerId,
        customerName,
        chitGroup,
        groupName,
        chitId,
        ticketNumber,
        scheme,
        monthNumber,
        amount,
        paymentMode,
        paymentMethod,
        referenceNo,
        executive,
        receiptDate,
      } = req.body;

      const rNum = (receiptNo || receiptNumber || `REC-${Date.now().toString().slice(-6)}`).trim();
      const rAmount = Number(amount || 0);

      // Idempotent upsert by receiptNumber so multi-browser sync never duplicates receipts
      const existingByNum = await Receipt.findOne({ receiptNumber: rNum });
      if (existingByNum) {
        res.status(200).json({ success: true, message: 'Receipt already synced', data: existingByNum });
        return;
      }

      const receipt = await Receipt.create({
        receiptNumber: rNum,
        customerId: customerId || undefined,
        customerName: customerName || undefined,
        chitGroupId: chitGroup || undefined,
        groupName: groupName || chitGroup || undefined,
        chitId: chitId || undefined,
        ticketNumber: ticketNumber ? String(ticketNumber) : undefined,
        scheme: scheme || undefined,
        monthNumber: monthNumber ? String(monthNumber) : undefined,
        amount: rAmount,
        paymentMethod: paymentMode || paymentMethod || 'CASH',
        referenceNo: referenceNo || '',
        executive: executive || '',
        receiptDate: receiptDate ? new Date(receiptDate) : new Date(),
        status: 'ACTIVE',
      });

      // Update ONLY the linked chit subscription (strictly by chitId first, then group + ticket + scheme)
      if (chitId) {
        const sub = await ChitSubscription.findOne({ chitId, isDeleted: { $ne: true } });
        if (sub) {
          sub.totalPaid = (Number(sub.totalPaid) || 0) + rAmount;
          sub.pendingAmount = Math.max(0, (Number(sub.pendingAmount) || 0) - rAmount);
          sub.installmentsPaid = (Number(sub.installmentsPaid) || 0) + 1;
          sub.paymentStatus = 'PAID';
          await sub.save();
        }
      }

      if (!req.body.skipCustomerUpdate && (customerId || customerName)) {
        const query: any[] = [];
        if (customerId) {
          query.push({ customerCode: customerId });
          query.push({ phone: customerId });
          if (/^[0-9a-fA-F]{24}$/.test(customerId)) {
            query.push({ _id: customerId });
          }
        }
        if (customerName) {
          query.push({ fullName: customerName });
        }

        const customer = await Customer.findOne({ $or: query });
        if (customer) {
          customer.totalPaid = (Number(customer.totalPaid) || 0) + rAmount;
          customer.pending = Math.max(0, (Number(customer.pending) || 0) - rAmount);
          if (Array.isArray(customer.chits) && (chitId || chitGroup || groupName)) {
            const normTicket = (t: any) => String(t || '').replace(/[^0-9]/g, '').replace(/^0+/, '') || String(t || '').trim().toLowerCase();
            const targetTick = ticketNumber ? normTicket(ticketNumber) : '';
            const targetSch = scheme ? String(scheme).trim().toLowerCase() : '';
            customer.chits.forEach((ch: any) => {
              const matchesChitId = Boolean(chitId && (ch.chitId === chitId || ch.id === chitId));
              const matchesGrp = ch.groupId === chitGroup || ch.groupName === chitGroup || ch.groupName === groupName || ch.groupId === groupName;
              const chTick = ch.ticketNumber ? normTicket(ch.ticketNumber) : '';
              const matchesTick = Boolean(targetTick && chTick && chTick === targetTick);
              const matchesSch = !targetSch || !ch.scheme || String(ch.scheme).trim().toLowerCase() === targetSch;
              if (matchesChitId || (!chitId && matchesGrp && matchesTick && matchesSch)) {
                ch.paymentStatus = 'PAID';
                ch.totalPaid = (Number(ch.totalPaid) || 0) + rAmount;
                ch.installmentsPaid = (Number(ch.installmentsPaid) || 0) + 1;
              }
            });
            customer.markModified('chits');
          }
          await customer.save();
        }
      }

      await AuditService.log({
        action: 'PAYMENT_CREATE',
        entityType: 'Receipt',
        entityId: rNum,
        afterData: receipt.toObject(),
        metadata: { customerId, customerName, chitId, chitGroup, ticketNumber, amount: rAmount },
      });

      res.status(201).json({ success: true, message: 'Receipt recorded successfully', data: receipt });
    } catch (error) {
      next(error);
    }
  }

  static async getReceipts(req: Request, res: Response, next: NextFunction) {
    try {
      const { customerId, chitGroupId, chitId } = req.query;
      const filter: any = { status: { $ne: 'CANCELLED' } };
      if (customerId) filter.customerId = customerId;
      if (chitGroupId) filter.chitGroupId = chitGroupId;
      if (chitId) filter.chitId = chitId;

      const [receipts, deletedSubs] = await Promise.all([
        Receipt.find(filter)
          .sort({ receiptDate: -1, createdAt: -1 })
          .limit(500),
        AuditService.getDeletedIds('CHIT_SUBSCRIPTION'),
      ]);

      const activeReceipts = receipts.filter((r: any) => {
        const rChit = String(r.chitId || '').trim();
        return !(rChit && deletedSubs.has(rChit.toLowerCase()));
      });

      res.status(200).json({ success: true, data: activeReceipts });
    } catch (error) {
      next(error);
    }
  }

  static async updateReceipt(req: Request, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      const targetId = Array.isArray(id) ? id[0] : id;
      const isObj = /^[0-9a-fA-F]{24}$/.test(targetId);
      const existing = await Receipt.findOne(isObj ? { $or: [{ _id: targetId }, { receiptNumber: targetId }] } : { receiptNumber: targetId });
      if (!existing) {
        res.status(404).json({ success: false, message: 'Receipt not found' });
        return;
      }

      const before = existing.toObject();
      const oldAmt = Number(existing.amount || 0);
      const newAmt = req.body.amount !== undefined ? Number(req.body.amount) : oldAmt;
      const diff = newAmt - oldAmt;

      if (req.body.amount !== undefined) existing.amount = newAmt;
      if (req.body.paymentMethod || req.body.paymentMode) existing.paymentMethod = req.body.paymentMethod || req.body.paymentMode;
      if (req.body.referenceNo !== undefined) existing.referenceNo = req.body.referenceNo;
      if (req.body.status) existing.status = req.body.status;
      await existing.save();

      // Adjust ONLY the linked chit subscription & customer balance by delta
      if (diff !== 0 && existing.chitId) {
        const sub = await ChitSubscription.findOne({ chitId: existing.chitId });
        if (sub) {
          sub.totalPaid = Math.max(0, (Number(sub.totalPaid) || 0) + diff);
          sub.pendingAmount = Math.max(0, (Number(sub.pendingAmount) || 0) - diff);
          await sub.save();
        }
      }
      if (!req.body.skipCustomerUpdate && diff !== 0 && existing.customerId) {
        const cust = await Customer.findOne({ $or: [{ customerCode: existing.customerId }, { phone: existing.customerId }] });
        if (cust) {
          cust.totalPaid = Math.max(0, (Number(cust.totalPaid) || 0) + diff);
          cust.pending = Math.max(0, (Number(cust.pending) || 0) - diff);
          if (Array.isArray(cust.chits) && existing.chitId) {
            cust.chits.forEach((ch: any) => {
              if (ch.chitId === existing.chitId || ch.id === existing.chitId) {
                ch.totalPaid = Math.max(0, (Number(ch.totalPaid) || 0) + diff);
              }
            });
            cust.markModified('chits');
          }
          await cust.save();
        }
      }

      await AuditService.log({
        action: 'PAYMENT_UPDATE',
        entityType: 'Receipt',
        entityId: existing.receiptNumber,
        beforeData: before,
        afterData: existing.toObject(),
      });

      res.status(200).json({ success: true, data: existing });
    } catch (error) {
      next(error);
    }
  }

  static async deleteReceipt(req: Request, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      const targetId = Array.isArray(id) ? id[0] : id;
      const isObj = /^[0-9a-fA-F]{24}$/.test(targetId);
      const existing = await Receipt.findOne(isObj ? { $or: [{ _id: targetId }, { receiptNumber: targetId }] } : { receiptNumber: targetId });
      if (!existing) {
        res.status(404).json({ success: false, message: 'Receipt not found' });
        return;
      }

      const before = existing.toObject();
      existing.status = 'CANCELLED';
      await existing.save();

      const amt = Number(existing.amount || 0);
      if (amt > 0 && existing.chitId) {
        const sub = await ChitSubscription.findOne({ chitId: existing.chitId });
        if (sub) {
          sub.totalPaid = Math.max(0, (Number(sub.totalPaid) || 0) - amt);
          sub.pendingAmount = (Number(sub.pendingAmount) || 0) + amt;
          sub.installmentsPaid = Math.max(0, (Number(sub.installmentsPaid) || 0) - 1);
          await sub.save();
        }
      }
      if (!req.query.skipCustomerUpdate && amt > 0 && existing.customerId) {
        const cust = await Customer.findOne({ $or: [{ customerCode: existing.customerId }, { phone: existing.customerId }] });
        if (cust) {
          cust.totalPaid = Math.max(0, (Number(cust.totalPaid) || 0) - amt);
          cust.pending = (Number(cust.pending) || 0) + amt;
          if (Array.isArray(cust.chits) && existing.chitId) {
            cust.chits.forEach((ch: any) => {
              if (ch.chitId === existing.chitId || ch.id === existing.chitId) {
                ch.totalPaid = Math.max(0, (Number(ch.totalPaid) || 0) - amt);
                ch.installmentsPaid = Math.max(0, (Number(ch.installmentsPaid) || 0) - 1);
              }
            });
            cust.markModified('chits');
          }
          await cust.save();
        }
      }

      await AuditService.markDeleted('PAYMENT', existing.receiptNumber, 'Admin');
      await AuditService.log({
        action: 'PAYMENT_DELETE',
        entityType: 'Receipt',
        entityId: existing.receiptNumber,
        beforeData: before,
        afterData: existing.toObject(),
      });

      res.status(200).json({ success: true, message: 'Receipt cancelled safely with audit preserved', data: existing });
    } catch (error) {
      next(error);
    }
  }
}
