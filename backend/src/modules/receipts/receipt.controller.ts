import { Request, Response, NextFunction } from 'express';
import { Receipt } from './receipt.model';
import { Customer } from '../customers/customer.model';
import { ChitSubscription } from '../chit-subscriptions/chit-subscription.model';
import { AuditService } from '../audit/audit.service';
import { FinancialService, runAtomic } from '../financials/financial.service';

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
        month,
        amount,
        paymentMode,
        paymentMethod,
        referenceNo,
        executive,
        receiptDate,
        date,
        notes,
      } = req.body;

      const rNum = (receiptNo || receiptNumber || `REC-${Date.now().toString().slice(-6)}`).trim();
      const rAmount = Number(amount || 0);
      const parsedMonth = Number(monthNumber ?? month ?? 0);
      const normalizedMonth = Number.isInteger(parsedMonth) && parsedMonth >= 1 ? parsedMonth : undefined;

      // Idempotent upsert by receiptNumber so multi-browser sync never duplicates receipts
      const existingByNum = await Receipt.findOne({ receiptNumber: rNum });
      if (existingByNum) {
        res.status(200).json({ success: true, message: 'Receipt already synced', data: existingByNum });
        return;
      }

      const result = await runAtomic(async (session) => {
        let resolvedSub: any = null;
        try {
          const resolved = await FinancialService.resolveSubscription(
            {
              chitId: chitId ? String(chitId) : undefined,
              customerId: customerId ? String(customerId) : undefined,
              groupId: chitGroup ? String(chitGroup) : undefined,
              groupName: (groupName || chitGroup) ? String(groupName || chitGroup) : undefined,
              ticketNumber: ticketNumber ? String(ticketNumber) : undefined,
              scheme: scheme ? String(scheme) : undefined,
            },
            session
          );
          resolvedSub = resolved.subscription;
        } catch {
          resolvedSub = null;
        }

        const effectiveChitId = resolvedSub?.chitId || chitId || undefined;
        const rawDate = receiptDate || date;
        const parsedDate = rawDate ? new Date(rawDate) : new Date();

        const [receipt] = await Receipt.create(
          [
            {
              receiptNumber: rNum,
              customerId: customerId || resolvedSub?.customerCode || undefined,
              customerName: customerName || resolvedSub?.customerName || undefined,
              chitGroupId: chitGroup || resolvedSub?.groupId || undefined,
              groupName: groupName || chitGroup || resolvedSub?.groupName || undefined,
              chitId: effectiveChitId,
              chitSubscriptionId: resolvedSub?._id || undefined,
              ticketNumber: ticketNumber ? String(ticketNumber) : (resolvedSub?.ticketNumber || undefined),
              scheme: scheme || resolvedSub?.scheme || undefined,
              monthNumber: normalizedMonth ? String(normalizedMonth) : (monthNumber ? String(monthNumber) : undefined),
              monthNum: normalizedMonth,
              amount: rAmount,
              paymentMethod: paymentMode || paymentMethod || 'CASH',
              referenceNo: referenceNo || '',
              executive: executive || '',
              notes: notes || '',
              receiptDate: isNaN(parsedDate.getTime()) ? new Date() : parsedDate,
              status: 'ACTIVE',
            },
          ],
          session ? { session } : undefined
        );

        let financials: any = null;
        if (resolvedSub) {
          financials = await FinancialService.syncAndComputeChit(resolvedSub, { session });
        } else if (!req.body.skipCustomerUpdate && (customerId || customerName)) {
          const query: any[] = [];
          if (customerId) {
            query.push({ customerCode: customerId });
            query.push({ phone: customerId });
            if (/^[0-9a-fA-F]{24}$/.test(customerId)) {
              query.push({ _id: customerId });
            }
          }
          if (customerName) query.push({ fullName: customerName });
          const customer = await Customer.findOne({ $or: query }).session(session || null);
          if (customer) {
            customer.totalPaid = (Number(customer.totalPaid) || 0) + rAmount;
            customer.pending = Math.max(0, (Number(customer.pending) || 0) - rAmount);
            await customer.save(session ? { session } : undefined);
          }
        }

        await AuditService.log({
          action: 'PAYMENT_CREATE',
          entityType: 'Receipt',
          entityId: rNum,
          afterData: receipt.toObject(),
          metadata: {
            customerId: receipt.customerId,
            customerName: receipt.customerName,
            chitId: receipt.chitId,
            chitGroup: receipt.chitGroupId,
            monthNumber: normalizedMonth,
            ticketNumber: receipt.ticketNumber,
            amount: rAmount,
          },
        });

        return { receipt, financials };
      });

      res.status(201).json({
        success: true,
        message: 'Receipt recorded successfully',
        data: result.receipt,
        financials: result.financials,
      });
    } catch (error) {
      next(error);
    }
  }

  static async getReceipts(req: Request, res: Response, next: NextFunction) {
    try {
      const { customerId, chitGroupId, chitId, page, limit } = req.query;
      const filter: any = { status: { $ne: 'CANCELLED' } };
      if (customerId) filter.customerId = String(customerId);
      if (chitGroupId) filter.chitGroupId = String(chitGroupId);
      if (chitId) filter.chitId = String(chitId);

      const pageNum = Math.max(1, Number(page || 1));
      const limitNum = limit ? Math.min(Number(limit), 10000) : (customerId || chitId ? 0 : 5000);
      const skipNum = limitNum > 0 ? (pageNum - 1) * limitNum : 0;

      const receiptQuery = Receipt.find(filter).sort({ receiptDate: -1, createdAt: -1 });
      if (skipNum > 0) receiptQuery.skip(skipNum);
      if (limitNum > 0) receiptQuery.limit(limitNum);

      const [receipts, deletedSubs] = await Promise.all([
        receiptQuery,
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
      const targetId = decodeURIComponent(Array.isArray(id) ? id[0] : id);
      const rawMonth = req.body.monthNumber ?? req.body.month;
      const parsedMonth = rawMonth !== undefined && rawMonth !== null && String(rawMonth).trim() !== ''
        ? Number(rawMonth)
        : undefined;

      const result = await FinancialService.updateInstallmentPayment(targetId, {
        amount: req.body.amount !== undefined ? Number(req.body.amount) : undefined,
        monthNumber: parsedMonth,
        paymentMode: req.body.paymentMethod || req.body.paymentMode,
        paymentDate: req.body.receiptDate || req.body.date || req.body.paymentDate,
        referenceNo: req.body.referenceNo,
        notes: req.body.notes,
      });

      res.status(200).json({ success: true, data: result.receipt, financials: result.financials });
    } catch (error) {
      next(error);
    }
  }

  static async deleteReceipt(req: Request, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      const targetId = decodeURIComponent(Array.isArray(id) ? id[0] : id);
      const result = await FinancialService.deleteInstallmentPayment(targetId);

      res.status(200).json({
        success: true,
        message: 'Receipt cancelled safely with audit preserved',
        data: result.receipt,
        financials: result.financials,
      });
    } catch (error) {
      next(error);
    }
  }
}
