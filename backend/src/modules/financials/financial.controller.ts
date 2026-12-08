import { Request, Response, NextFunction } from 'express';
import { FinancialService } from './financial.service';

const parseAsOf = (raw: any): Date | undefined => {
  if (!raw) return undefined;
  const d = new Date(String(raw));
  return isNaN(d.getTime()) ? undefined : d;
};

export class FinancialController {
  static async getChitFinancials(req: Request, res: Response, next: NextFunction) {
    try {
      const rawChitId = Array.isArray(req.params.chitId) ? req.params.chitId[0] : req.params.chitId;
      const chitId = decodeURIComponent(rawChitId || '').trim();
      const { customerId, groupId, groupName, ticketNumber, scheme, asOf } = req.query;

      const data = await FinancialService.getChitFinancials(
        {
          chitId: chitId && chitId !== 'resolve' ? chitId : undefined,
          customerId: customerId ? String(customerId) : undefined,
          groupId: groupId ? String(groupId) : undefined,
          groupName: groupName ? String(groupName) : undefined,
          ticketNumber: ticketNumber ? String(ticketNumber) : undefined,
          scheme: scheme ? String(scheme) : undefined,
        },
        parseAsOf(asOf)
      );

      res.status(200).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  }

  static async getCustomerFinancialSummary(req: Request, res: Response, next: NextFunction) {
    try {
      const rawCustomerId = Array.isArray(req.params.customerId) ? req.params.customerId[0] : req.params.customerId;
      const customerId = decodeURIComponent(rawCustomerId || '').trim();
      const data = await FinancialService.getCustomerFinancialSummary(customerId, parseAsOf(req.query.asOf));
      res.status(200).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  }

  static async getOverdueBreakdown(req: Request, res: Response, next: NextFunction) {
    try {
      const { customerId, chitId, groupId, asOf } = req.query;
      const data = await FinancialService.getGlobalOverdueReport({
        customerId: customerId ? String(customerId) : undefined,
        chitId: chitId ? String(chitId) : undefined,
        groupId: groupId ? String(groupId) : undefined,
        asOfDate: parseAsOf(asOf),
      });
      res.status(200).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  }

  static async recordInstallmentPayment(req: Request, res: Response, next: NextFunction) {
    try {
      const rawChitId = Array.isArray(req.params.chitId) ? req.params.chitId[0] : req.params.chitId;
      const chitId = decodeURIComponent(rawChitId || '').trim();
      const {
        customerId,
        groupId,
        groupName,
        ticketNumber,
        scheme,
        monthNumber,
        month,
        amount,
        paymentMode,
        paymentMethod,
        paymentDate,
        receiptDate,
        date,
        referenceNo,
        receiptNo,
        receiptNumber,
        executive,
        notes,
        enforcePermittedFutureRule,
        asOf,
      } = req.body;

      const result = await FinancialService.recordInstallmentPayment({
        chitId,
        customerId: customerId ? String(customerId) : undefined,
        groupId: groupId ? String(groupId) : undefined,
        groupName: groupName ? String(groupName) : undefined,
        ticketNumber: ticketNumber ? String(ticketNumber) : undefined,
        scheme: scheme ? String(scheme) : undefined,
        monthNumber: Number(monthNumber ?? month ?? 1),
        amount: Number(amount),
        paymentMode: paymentMode || paymentMethod || 'CASH',
        paymentDate: receiptDate || paymentDate || date,
        referenceNo,
        receiptNo: receiptNo || receiptNumber,
        executive: executive || (req as any).user?.name || 'Admin',
        notes,
        enforcePermittedFutureRule: Boolean(enforcePermittedFutureRule),
        asOfDate: parseAsOf(asOf),
      });

      res.status(201).json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  }

  static async updateReceiptPayment(req: Request, res: Response, next: NextFunction) {
    try {
      const rawId = Array.isArray(req.params.receiptId) ? req.params.receiptId[0] : req.params.receiptId;
      const receiptId = decodeURIComponent(rawId || '').trim();
      const result = await FinancialService.updateInstallmentPayment(
        receiptId,
        {
          amount: req.body.amount !== undefined ? Number(req.body.amount) : undefined,
          monthNumber:
            req.body.monthNumber !== undefined
              ? Number(req.body.monthNumber)
              : req.body.month !== undefined
              ? Number(req.body.month)
              : undefined,
          paymentMode: req.body.paymentMode || req.body.paymentMethod,
          paymentDate: req.body.receiptDate || req.body.paymentDate || req.body.date,
          referenceNo: req.body.referenceNo,
          notes: req.body.notes,
        },
        parseAsOf(req.body?.asOf || req.query?.asOf)
      );

      res.status(200).json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  }

  static async deleteReceiptPayment(req: Request, res: Response, next: NextFunction) {
    try {
      const rawId = Array.isArray(req.params.receiptId) ? req.params.receiptId[0] : req.params.receiptId;
      const receiptId = decodeURIComponent(rawId || '').trim();
      const result = await FinancialService.deleteInstallmentPayment(receiptId, parseAsOf(req.query.asOf));
      res.status(200).json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  }

  static async updateWithdrawalOrAgreement(req: Request, res: Response, next: NextFunction) {
    try {
      const rawChitId = Array.isArray(req.params.chitId) ? req.params.chitId[0] : req.params.chitId;
      const chitId = decodeURIComponent(rawChitId || '').trim();
      const financials = await FinancialService.updateChitWithdrawalOrAgreement(
        chitId,
        req.body,
        parseAsOf(req.body?.asOf || req.query?.asOf)
      );
      res.status(200).json({ success: true, data: financials });
    } catch (error) {
      next(error);
    }
  }
}
