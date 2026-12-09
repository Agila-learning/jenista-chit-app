import { Request, Response, NextFunction } from 'express';
import { ChitSubscription } from './chit-subscription.model';
import { Customer } from '../customers/customer.model';
import { ChitGroup } from '../chit-groups/chit-group.model';
import { AuditService } from '../audit/audit.service';
import { FinancialService } from '../financials/financial.service';
import { normalizeTicket } from '../financials/chit-math';
import { ApiError } from '../../common/ApiError';

export const resolveGroupTicketNumber = async (params: {
  groupId?: string;
  groupName?: string;
  requestedTicket?: any;
  excludeChitId?: string;
}): Promise<string> => {
  const gId = String(params.groupId || '').trim();
  const gName = String(params.groupName || '').trim();
  const gOr: any[] = [];
  if (gId && gId !== 'PENDING') {
    gOr.push({ groupId: gId }, { groupName: gId });
  }
  if (gName && gName !== 'PENDING') {
    gOr.push({ groupName: gName }, { groupId: gName });
  }

  const taken = new Set<string>();
  const excludeId = String(params.excludeChitId || '').trim();

  if (gOr.length > 0) {
    const subs = await ChitSubscription.find(
      { isDeleted: { $ne: true }, $or: gOr },
      { chitId: 1, ticketNumber: 1 }
    ).lean();
    subs.forEach((s: any) => {
      if (excludeId && String(s.chitId || '').trim() === excludeId) return;
      const n = normalizeTicket(s.ticketNumber);
      if (n) taken.add(n);
    });

    const custOr: any[] = [];
    if (gId && gId !== 'PENDING') custOr.push({ 'chits.groupId': gId }, { 'chits.groupName': gId });
    if (gName && gName !== 'PENDING') custOr.push({ 'chits.groupName': gName }, { 'chits.groupId': gName });
    const custs = await Customer.find({ $or: custOr }, { chits: 1 }).lean();
    const gIdLow = gId.toLowerCase();
    const gNameLow = gName.toLowerCase();
    custs.forEach((c: any) => {
      (Array.isArray(c.chits) ? c.chits : []).forEach((ch: any) => {
        const chCid = String(ch.chitId || ch.id || '').trim();
        if (excludeId && chCid && chCid === excludeId) return;
        const cg = String(ch.groupId || '').trim().toLowerCase();
        const cn = String(ch.groupName || '').trim().toLowerCase();
        const sameGrp =
          (gIdLow && (cg === gIdLow || cn === gIdLow)) ||
          (gNameLow && (cn === gNameLow || cg === gNameLow));
        if (sameGrp && ch.ticketNumber) {
          const n = normalizeTicket(ch.ticketNumber);
          if (n) taken.add(n);
        }
      });
    });
  }

  const rawReq = params.requestedTicket !== undefined && params.requestedTicket !== null
    ? String(params.requestedTicket).trim()
    : '';

  if (rawReq) {
    const reqKey = normalizeTicket(rawReq);
    if (reqKey && taken.has(reqKey)) {
      throw new ApiError(
        409,
        `Ticket #${reqKey} is already allocated in ${gName || gId || 'this group'}. Duplicate ticket numbers are not allowed.`,
        'DUPLICATE_TICKET'
      );
    }
    return rawReq;
  }

  let candidate = 1;
  while (taken.has(String(candidate))) {
    candidate++;
  }
  return String(candidate);
};

export const generateUniqueChitId = (groupNameOrCode: string, ticketNumber?: any): string => {
  const prefix = String(groupNameOrCode || 'CHIT')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toUpperCase()
    .slice(0, 6) || 'CHIT';
  const tick = String(ticketNumber || '1').replace(/[^a-zA-Z0-9]/g, '').padStart(3, '0');
  const suffix = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `${prefix}-${tick}-${suffix}`;
};

export class ChitSubscriptionController {
  static async listSubscriptions(req: Request, res: Response, next: NextFunction) {
    try {
      const { customerId, groupId, includeDeleted } = req.query;
      const filter: any = {};
      if (includeDeleted !== 'true') {
        filter.isDeleted = { $ne: true };
      }
      if (customerId) {
        const cleanId = String(customerId).trim();
        if (/^[0-9a-fA-F]{24}$/.test(cleanId)) {
          filter.$or = [{ customerId: cleanId }, { customerCode: cleanId }];
        } else {
          filter.customerCode = cleanId;
        }
      }
      if (groupId) {
        const gStr = String(groupId).trim();
        filter.$or = [...(filter.$or || []), { groupId: gStr }, { groupName: gStr }];
      }

      const list = await ChitSubscription.find(filter).sort({ createdAt: -1 }).lean();
      res.status(200).json({ success: true, data: list });
    } catch (error) {
      next(error);
    }
  }

  static async createSubscription(req: Request, res: Response, next: NextFunction) {
    try {
      const {
        chitId,
        customerId,
        customerCode,
        groupId,
        groupName,
        scheme,
        chitValue,
        monthlyInstallment,
        durationMonths,
        duration,
        ticketNumber,
        joiningDate,
        firstDueDate,
        startMonth,
      } = req.body;

      const lookupId = customerId || customerCode;
      if (!lookupId) {
        res.status(400).json({ success: false, message: 'customerId is required' });
        return;
      }

      const orConds: any[] = [{ customerCode: lookupId }, { phone: String(lookupId).replace(/\D/g, '') }];
      if (/^[0-9a-fA-F]{24}$/.test(String(lookupId))) {
        orConds.unshift({ _id: lookupId });
      }
      const customer = await Customer.findOne({ $or: orConds });
      if (!customer) {
        res.status(404).json({ success: false, message: 'Customer not found' });
        return;
      }

      const group = await ChitGroup.findOne({
        $or: [
          ...(groupId && /^[0-9a-fA-F]{24}$/.test(String(groupId)) ? [{ _id: groupId }] : []),
          ...(groupId ? [{ groupCode: groupId }, { groupName: groupId }] : []),
          ...(groupName ? [{ groupName }] : []),
        ],
      });

      const resolvedGroupId = group?.groupCode || groupId || groupName || 'GROUP';
      const resolvedGroupName = group?.groupName || groupName || resolvedGroupId;
      const resolvedTicket = await resolveGroupTicketNumber({
        groupId: resolvedGroupId,
        groupName: resolvedGroupName,
        requestedTicket: ticketNumber,
        excludeChitId: chitId ? String(chitId).trim() : undefined,
      });
      const assignedChitId = String(chitId || generateUniqueChitId(resolvedGroupId, resolvedTicket)).trim();
      const val = Number(chitValue || group?.chitValue || 100000);
      const dur = Number(durationMonths || duration || group?.durationMonths || 20);
      const inst = Number(monthlyInstallment || (dur > 0 ? Math.round(val / dur) : 5000));

      const sub = await ChitSubscription.create({
        chitId: assignedChitId,
        customerId: customer._id,
        customerCode: customer.customerCode,
        customerName: customer.fullName,
        chitGroupId: group?._id,
        groupId: resolvedGroupId,
        groupName: resolvedGroupName,
        scheme: scheme || group?.planType || 'Regular',
        chitValue: val,
        monthlyInstallment: inst,
        durationMonths: dur,
        ticketNumber: resolvedTicket,
        joiningDate: joiningDate ? new Date(joiningDate) : new Date(),
        firstDueDate,
        startMonth,
        pendingAmount: inst,
        paymentStatus: 'DUE',
        status: 'ACTIVE',
        isDeleted: false,
      });

      // Mirror in Customer.chits for backward compatibility
      const existingChits = Array.isArray(customer.chits) ? customer.chits : [];
      const newEmbedded = {
        id: assignedChitId,
        chitId: assignedChitId,
        subscriptionId: String(sub._id),
        groupId: resolvedGroupId,
        groupName: resolvedGroupName,
        scheme: sub.scheme,
        chitValue: val,
        monthlyInstallment: inst,
        duration: dur,
        months: dur,
        ticketNumber: resolvedTicket,
        joiningDate: sub.joiningDate,
        firstDueDate,
        startMonth,
        paymentStatus: 'DUE',
        syncedToMongo: true,
      };
      customer.chits = [...existingChits, newEmbedded];
      customer.activeChits = customer.chits.length;
      customer.markModified('chits');
      await customer.save();

      await AuditService.log({
        action: 'CHIT_SUBSCRIPTION_CREATE',
        entityType: 'ChitSubscription',
        entityId: assignedChitId,
        userId: (req as any).user?.userId,
        userName: (req as any).user?.name || 'Admin',
        afterData: newEmbedded,
        metadata: { customerCode: customer.customerCode, customerName: customer.fullName, groupName: resolvedGroupName },
      });

      // Immediately generate all 1..durationMonths Installment documents in MongoDB
      await FinancialService.syncAndComputeChit(sub).catch(() => {});

      res.status(201).json({ success: true, data: sub });
    } catch (error) {
      next(error);
    }
  }

  static async deleteSubscriptionByChitId(req: Request, res: Response, next: NextFunction) {
    try {
      const rawChitId = Array.isArray(req.params.chitId) ? req.params.chitId[0] : req.params.chitId;
      const cleanChitId = decodeURIComponent(rawChitId || '').trim();
      if (!cleanChitId) {
        res.status(400).json({ success: false, message: 'Unique chitId is required for independent chit deletion' });
        return;
      }

      const orConds: any[] = [{ chitId: cleanChitId }];
      if (/^[0-9a-fA-F]{24}$/.test(cleanChitId)) {
        orConds.push({ _id: cleanChitId });
      }

      const sub = await ChitSubscription.findOne({ $or: orConds, isDeleted: { $ne: true } });
      if (!sub) {
        // Fallback: remove ONLY matching chitId from Customer.chits if subscription wasn't migrated yet
        const cust = await Customer.findOne({
          $or: [{ 'chits.chitId': cleanChitId }, { 'chits.id': cleanChitId }],
        });
        if (cust && Array.isArray(cust.chits)) {
          const before = cust.chits.find((ch: any) => ch.chitId === cleanChitId || ch.id === cleanChitId);
          cust.chits = cust.chits.filter((ch: any) => ch.chitId !== cleanChitId && ch.id !== cleanChitId);
          cust.activeChits = cust.chits.length;
          cust.markModified('chits');
          await cust.save();
          await AuditService.markDeleted('CHIT_SUBSCRIPTION', cleanChitId, (req as any).user?.name || 'Admin');
          await AuditService.log({
            action: 'CHIT_SUBSCRIPTION_DELETE',
            entityType: 'ChitSubscription',
            entityId: cleanChitId,
            userId: (req as any).user?.userId,
            userName: (req as any).user?.name || 'Admin',
            beforeData: before,
            metadata: { customerCode: cust.customerCode, customerName: cust.fullName },
          });
          res.status(200).json({ success: true, message: `Chit ${cleanChitId} deleted independently`, data: { chitId: cleanChitId } });
          return;
        }
        res.status(404).json({ success: false, message: `Chit subscription ${cleanChitId} not found` });
        return;
      }

      sub.isDeleted = true;
      sub.status = 'DELETED';
      sub.deletedAt = new Date();
      sub.deletedBy = (req as any).user?.name || 'Admin';
      await sub.save();

      // Remove ONLY this chitId from Customer.chits (leave all other chits & master customer untouched)
      const customer = await Customer.findById(sub.customerId);
      if (customer && Array.isArray(customer.chits)) {
        customer.chits = customer.chits.filter(
          (ch: any) =>
            ch.chitId !== sub.chitId &&
            ch.id !== sub.chitId &&
            ch.subscriptionId !== String(sub._id)
        );
        customer.activeChits = customer.chits.length;
        customer.markModified('chits');
        await customer.save();
      }

      await AuditService.markDeleted('CHIT_SUBSCRIPTION', sub.chitId, (req as any).user?.name || 'Admin');
      await AuditService.log({
        action: 'CHIT_SUBSCRIPTION_DELETE',
        entityType: 'ChitSubscription',
        entityId: sub.chitId,
        userId: (req as any).user?.userId,
        userName: (req as any).user?.name || 'Admin',
        beforeData: sub.toObject(),
        metadata: { customerCode: sub.customerCode, customerName: sub.customerName, groupName: sub.groupName },
      });

      res.status(200).json({
        success: true,
        message: `Chit ${sub.chitId} deleted independently. Customer profile and remaining chits preserved.`,
        data: sub,
      });
    } catch (error) {
      next(error);
    }
  }
}
