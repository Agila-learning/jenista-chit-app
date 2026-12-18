import { Request, Response, NextFunction } from 'express';
import { ChitGroup } from './chit-group.model';
import { ChitPlan } from '../chit-plans/chit-plan.model';
import { ApiError } from '../../common/ApiError';
import { AuthRequest } from '../../middleware/authenticate';
import { AuditService } from '../audit/audit.service';
import { ChitSubscription } from '../chit-subscriptions/chit-subscription.model';
import { Customer } from '../customers/customer.model';

const cleanPhoneDigits = (p: any) => String(p || '').replace(/\D/g, '');
const normalizeTicketKey = (t: any) => String(t || '1').replace(/[^0-9]/g, '').replace(/^0+/, '') || String(t || '1').trim().toLowerCase();

const computeCurrentMonth = (g: any, dur: number): number => {
  const explicitCycle = Number(g.currentCycle || 0);
  if (explicitCycle > 0) return Math.min(dur, explicitCycle);
  const startRaw = g.startMonth || g.firstDueDate || g.startDate;
  if (!startRaw) return 0;
  try {
    const startStr = String(startRaw);
    let sy = 0;
    let sm = 0;
    const ymMatch = startStr.match(/^(\d{4})-(\d{2})/);
    if (ymMatch) {
      sy = parseInt(ymMatch[1], 10);
      sm = parseInt(ymMatch[2], 10);
    } else {
      const d = new Date(startRaw);
      if (!isNaN(d.getTime())) {
        sy = d.getFullYear();
        sm = d.getMonth() + 1;
      }
    }
    if (sy > 0 && sm > 0) {
      const now = new Date();
      const monthsElapsed = (now.getFullYear() - sy) * 12 + ((now.getMonth() + 1) - sm) + 1;
      if (monthsElapsed <= 0) return 0;
      return Math.min(dur, monthsElapsed);
    }
  } catch {}
  return 0;
};

const normalizeGroup = (doc: any, enrolledMembers: any[] = []) => {
  const g = doc?.toObject ? doc.toObject() : doc;
  if (!g) return g;
  const duration = Number(g.durationMonths || 20);
  const members = Number(g.memberCount || 20);
  const filled = enrolledMembers.length;
  const currentMonth = computeCurrentMonth(g, duration);
  const resolvedStartMonth =
    g.startMonth ||
    (g.firstDueDate ? String(g.firstDueDate).slice(0, 7) : undefined) ||
    (g.startDate ? new Date(g.startDate).toISOString().slice(0, 7) : undefined);
  const resolvedFirstDue = g.firstDueDate || (resolvedStartMonth ? `${resolvedStartMonth}-15` : undefined);
  return {
    ...g,
    id: g.groupCode || String(g._id),
    mongoId: String(g._id),
    code: g.groupCode,
    name: g.groupName,
    type: g.planType || 'Mixed Schemes',
    scheme: g.planType || 'Mixed Schemes',
    value: Number(g.chitValue || 0),
    duration,
    currentMonth,
    startMonth: resolvedStartMonth,
    firstDueDate: resolvedFirstDue,
    members,
    memberCount: members,
    filled,
    enrolledCount: filled,
    remaining: Math.max(0, members - filled),
    enrolledMembers,
    syncedToMongo: true,
  };
};

async function enrichGroupsWithOccupancy(groups: any[]) {
  const [subs, customers, deletedChitIds] = await Promise.all([
    ChitSubscription.find({ isDeleted: { $ne: true } }).lean(),
    Customer.find({}, { _id: 1, customerCode: 1, fullName: 1, phone: 1, status: 1, chits: 1 }).lean(),
    AuditService.getDeletedIds('CHIT_SUBSCRIPTION'),
  ]);

  const custById = new Map<string, any>();
  customers.forEach((c: any) => {
    custById.set(String(c._id), c);
    if (c.customerCode) custById.set(String(c.customerCode).toLowerCase(), c);
    const p = cleanPhoneDigits(c.phone);
    if (p) custById.set(p, c);
  });

  return groups.map((gDoc: any) => {
    const g = gDoc?.toObject ? gDoc.toObject() : gDoc;
    const gMongoId = String(g._id || '');
    const gCodeLower = String(g.groupCode || '').trim().toLowerCase();
    const gNameLower = String(g.groupName || '').trim().toLowerCase();

    const matchesThisGroup = (itemGroupMongoId: any, itemGroupId: any, itemGroupName: any) => {
      if (itemGroupMongoId && String(itemGroupMongoId) === gMongoId) return true;
      const cId = String(itemGroupId || '').trim().toLowerCase();
      const cName = String(itemGroupName || '').trim().toLowerCase();
      return Boolean(
        (cId && ((gCodeLower && cId === gCodeLower) || (gNameLower && cId === gNameLower) || cId === gMongoId.toLowerCase())) ||
        (cName && ((gNameLower && cName === gNameLower) || (gCodeLower && cName === gCodeLower)))
      );
    };

    const seatMap = new Map<string, any>();

    // 1. Authoritative ChitSubscription records
    subs.forEach((s: any) => {
      if (deletedChitIds.has(String(s.chitId || '').toLowerCase())) return;
      if (!matchesThisGroup(s.chitGroupId, s.groupId, s.groupName)) return;
      const cust = custById.get(String(s.customerId || '')) || custById.get(String(s.customerCode || '').toLowerCase());
      const custKey = s.customerCode || cleanPhoneDigits(cust?.phone) || String(s.customerId || s.customerName || '');
      const schKey = String(s.scheme || g.planType || 'Regular').trim().toLowerCase();
      const seatKey = s.chitId ? `ID:${s.chitId}` : `${custKey}::t${normalizeTicketKey(s.ticketNumber)}::${schKey}`;
      seatMap.set(seatKey, {
        id: s.chitId,
        chitId: s.chitId,
        customerId: s.customerCode || String(s.customerId || ''),
        customerName: s.customerName || cust?.fullName || 'Customer',
        mobile: cust?.phone || '',
        phone: cust?.phone || '',
        ticketNumber: String(s.ticketNumber || '1'),
        scheme: s.scheme || g.planType || 'Regular',
        chitValue: Number(s.chitValue || g.chitValue || 0),
        monthlyInstallment: Number(s.monthlyInstallment || g.monthlyInstallment || 0),
        duration: Number(s.durationMonths || g.durationMonths || 20),
        paymentStatus: s.paymentStatus || 'DUE',
        joiningDate: s.joiningDate || s.createdAt,
        firstDueDate: s.firstDueDate || s.dueDate,
        dueDate: s.firstDueDate || s.dueDate,
        startMonth: s.startMonth,
        status: s.status || 'ACTIVE',
      });
    });

    // 2. Fallback scan of Customer.chits for any seat not yet indexed in ChitSubscription
    customers.forEach((c: any) => {
      if (!Array.isArray(c.chits)) return;
      const cPhone = cleanPhoneDigits(c.phone);
      const custKey = c.customerCode || cPhone || String(c._id);
      c.chits.forEach((ch: any) => {
        const chId = String(ch.chitId || ch.id || '').trim();
        if (chId && deletedChitIds.has(chId.toLowerCase())) return;
        if (!matchesThisGroup(null, ch.groupId, ch.groupName)) return;
        const schKey = String(ch.scheme || g.planType || 'Regular').trim().toLowerCase();
        const fallbackKey = `${custKey}::t${normalizeTicketKey(ch.ticketNumber)}::${schKey}`;
        const hasIdMatch = chId && seatMap.has(`ID:${chId}`);
        const hasFallbackMatch = Array.from(seatMap.values()).some((existing) =>
          (existing.customerId === custKey || (cPhone && cleanPhoneDigits(existing.mobile) === cPhone)) &&
          normalizeTicketKey(existing.ticketNumber) === normalizeTicketKey(ch.ticketNumber) &&
          String(existing.scheme || '').trim().toLowerCase() === schKey
        );
        if (!hasIdMatch && !hasFallbackMatch && !seatMap.has(fallbackKey)) {
          const seatKey = chId ? `ID:${chId}` : fallbackKey;
          seatMap.set(seatKey, {
            id: chId || seatKey,
            chitId: chId || undefined,
            customerId: c.customerCode || String(c._id),
            customerName: c.fullName || 'Customer',
            mobile: c.phone || '',
            phone: c.phone || '',
            ticketNumber: String(ch.ticketNumber || '1'),
            scheme: ch.scheme || g.planType || 'Regular',
            chitValue: Number(ch.chitValue || g.chitValue || 0),
            monthlyInstallment: Number(ch.monthlyInstallment || g.monthlyInstallment || 0),
            duration: Number(ch.duration || ch.months || g.durationMonths || 20),
            paymentStatus: ch.paymentStatus || 'DUE',
            joiningDate: ch.joiningDate || c.createdAt,
            firstDueDate: ch.firstDueDate || ch.dueDate,
            dueDate: ch.dueDate || ch.firstDueDate,
            startMonth: ch.startMonth,
            paymentStartsMonth: ch.paymentStartsMonth,
            status: ch.status || 'ACTIVE',
          });
        }
      });
    });

    return normalizeGroup(g, Array.from(seatMap.values()));
  });
}

export class ChitGroupController {
  static async createGroup(req: Request, res: Response, next: NextFunction) {
    try {
      const paramIdRaw = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      const paramId = paramIdRaw ? decodeURIComponent(paramIdRaw).trim() : '';
      const gCode = (req.body.groupCode || req.body.id || paramId || req.body.groupName || req.body.name || `CG-${Date.now().toString().slice(-4)}`).trim();
      const gName = (req.body.groupName || req.body.name || gCode).trim();
      const val = Number(req.body.chitValue ?? req.body.value ?? 100000);
      const dur = Number(req.body.durationMonths ?? req.body.duration ?? 20);
      const members = Number(req.body.memberCount ?? req.body.members ?? 20);
      const monthly = Number(req.body.monthlyInstallment ?? (dur > 0 ? Math.round(val / dur) : 5000));
      const pType = req.body.planType || req.body.type || req.body.scheme || 'AUCTION';
      const startMonth = req.body.startMonth || req.body.startingMonth || undefined;
      const firstDueDate = req.body.firstDueDate || (startMonth ? `${startMonth}-15` : undefined);
      const startDate = req.body.startDate || firstDueDate || undefined;

      // Never allow stale browser sync to resurrect a deleted group or bogus ticket/month placeholder
      const deletedGroups = await AuditService.getDeletedIds('CHIT_GROUP');
      if (
        deletedGroups.has(gCode.toLowerCase()) ||
        deletedGroups.has(gName.toLowerCase()) ||
        (paramId && deletedGroups.has(paramId.toLowerCase())) ||
        /\(Ticket\s*#/i.test(gName) ||
        /\(Ticket\s*#/i.test(gCode)
      ) {
        res.status(200).json({ success: true, skippedDeleted: true, message: 'Skipped deleted or placeholder group' });
        return;
      }

      const orLookup: any[] = [{ groupCode: gCode }, { groupName: gName }];
      if (paramId) {
        if (/^[0-9a-fA-F]{24}$/.test(paramId)) orLookup.unshift({ _id: paramId });
        orLookup.push({ groupCode: paramId }, { groupName: paramId });
      }

      let existing = await ChitGroup.findOne({ $or: orLookup });

      if (existing) {
        const prevStartMonth = existing.startMonth;
        const prevFirstDue = existing.firstDueDate;
        if (req.body.groupName || req.body.name) existing.groupName = gName;
        existing.chitValue = val;
        existing.durationMonths = dur;
        existing.memberCount = members;
        existing.monthlyInstallment = monthly;
        existing.planType = pType;
        if (startMonth) existing.startMonth = startMonth;
        if (firstDueDate) existing.firstDueDate = firstDueDate;
        if (startDate) existing.startDate = new Date(startDate);
        if (req.body.status) existing.status = req.body.status;
        await existing.save();

        // Keep ChitSubscriptions in sync when the group's starting month / firstDueDate is updated
        if (startMonth || firstDueDate) {
          const nextStart = startMonth || existing.startMonth;
          const nextFirstDue = firstDueDate || existing.firstDueDate || (nextStart ? `${nextStart}-15` : undefined);
          await ChitSubscription.updateMany(
            {
              $and: [
                {
                  $or: [
                    { chitGroupId: existing._id },
                    { groupId: existing.groupCode },
                    { groupName: existing.groupName },
                  ],
                },
                {
                  $or: [
                    { firstDueDate: { $exists: false } },
                    { firstDueDate: null },
                    { firstDueDate: '' },
                    ...(prevFirstDue ? [{ firstDueDate: prevFirstDue }] : []),
                    ...(prevStartMonth ? [{ startMonth: prevStartMonth }] : []),
                  ],
                },
              ],
            },
            {
              $set: {
                ...(nextStart ? { startMonth: nextStart } : {}),
                ...(nextFirstDue ? { firstDueDate: nextFirstDue } : {}),
              },
            }
          ).catch(() => {});
        }

        res.status(200).json({ success: true, message: 'Group updated successfully', data: normalizeGroup(existing) });
        return;
      }

      let planSnapshot: any = {};
      if (req.body.planId) {
        const plan = await ChitPlan.findById(req.body.planId);
        if (plan) {
          planSnapshot = plan.configuration;
        }
      }

      const group = await ChitGroup.create({
        groupCode: gCode,
        groupName: gName,
        planType: pType,
        chitValue: val,
        durationMonths: dur,
        memberCount: members,
        monthlyInstallment: monthly,
        startMonth,
        firstDueDate,
        startDate: startDate ? new Date(startDate) : undefined,
        planSnapshot,
        status: req.body.status || 'ACTIVE',
        branchId: req.body.branchId || undefined,
        createdBy: (req as any).user?.userId || undefined,
      });

      res.status(201).json({ success: true, message: 'Group created successfully', data: normalizeGroup(group) });
    } catch (error) {
      next(error);
    }
  }

  static async getGroups(req: Request, res: Response, next: NextFunction) {
    try {
      const [groups, deletedGroups] = await Promise.all([
        ChitGroup.find()
          .populate('planId', 'planName planCode')
          .populate('branchId', 'branchName')
          .sort({ createdAt: -1 }),
        AuditService.getDeletedIds('CHIT_GROUP'),
      ]);
      const activeGroups = groups.filter((g: any) => {
        const gId = String(g._id || '').trim().toLowerCase();
        const gCode = String(g.groupCode || '').trim().toLowerCase();
        const gName = String(g.groupName || '').trim().toLowerCase();
        if (deletedGroups.has(gId) || deletedGroups.has(gCode) || deletedGroups.has(gName)) return false;
        if (/\(Ticket\s*#/i.test(String(g.groupName || '')) || /\(Ticket\s*#/i.test(String(g.groupCode || ''))) return false;
        return true;
      });
      const enriched = await enrichGroupsWithOccupancy(activeGroups);
      res.status(200).json({ success: true, data: enriched });
    } catch (error) {
      next(error);
    }
  }

  static async getGroupById(req: Request, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      const isObjectId = typeof id === 'string' && /^[0-9a-fA-F]{24}$/.test(id);
      const group = await ChitGroup.findOne(
        isObjectId ? { $or: [{ _id: id }, { groupCode: id }, { groupName: id }] } : { $or: [{ groupCode: id }, { groupName: id }] }
      );
      if (!group) {
        throw new ApiError(404, 'Chit Group not found', 'NOT_FOUND');
      }
      const [enriched] = await enrichGroupsWithOccupancy([group]);
      res.status(200).json({ success: true, data: enriched });
    } catch (error) {
      next(error);
    }
  }

  static async deleteGroup(req: Request, res: Response, next: NextFunction) {
    try {
      const rawId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
      const cleanId = decodeURIComponent(rawId || '').trim();
      const isObjectId = typeof cleanId === 'string' && /^[0-9a-fA-F]{24}$/.test(cleanId);

      const orConditions: any[] = [
        { groupCode: cleanId },
        { groupName: cleanId },
        { groupName: new RegExp('^' + cleanId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$', 'i') },
        { groupCode: new RegExp('^' + cleanId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$', 'i') }
      ];
      if (isObjectId) {
        orConditions.unshift({ _id: cleanId });
      }

      const existingGroup = await ChitGroup.findOne({ $or: orConditions });

      const allGroupCodes = new Set<string>();
      const allGroupNames = new Set<string>();
      const mongoIds: any[] = [];

      allGroupCodes.add(cleanId);
      allGroupNames.add(cleanId);
      if (isObjectId) mongoIds.push(cleanId);

      if (existingGroup) {
        mongoIds.push(existingGroup._id);
        if (existingGroup.groupCode) allGroupCodes.add(existingGroup.groupCode);
        if (existingGroup.groupName) allGroupNames.add(existingGroup.groupName);
      }

      const codesArr = Array.from(allGroupCodes);
      const namesArr = Array.from(allGroupNames);

      // 1. Delete ChitGroup document(s)
      await ChitGroup.deleteMany({
        $or: [
          ...(mongoIds.length > 0 ? [{ _id: { $in: mongoIds } }] : []),
          { groupCode: { $in: codesArr } },
          { groupName: { $in: namesArr } }
        ]
      });

      // 2. Cascade Delete: ChitMember
      try {
        const { ChitMember } = await import('../chit-members/chit-member.model');
        if (mongoIds.length > 0) {
          await ChitMember.deleteMany({ chitGroupId: { $in: mongoIds } });
        }
      } catch (err) {
        console.warn('Error deleting chit members:', err);
      }

      // 3. Cascade Delete: ChitCycle
      try {
        const { ChitCycle } = await import('../chit-cycles/chit-cycle.model');
        if (mongoIds.length > 0) {
          await ChitCycle.deleteMany({ chitGroupId: { $in: mongoIds } });
        }
      } catch (err) {
        console.warn('Error deleting chit cycles:', err);
      }

      // 4. Cascade Delete: Payments & Payouts
      try {
        const { Payment } = await import('../payments/payment.model');
        if (mongoIds.length > 0) {
          await Payment.deleteMany({ chitGroupId: { $in: mongoIds } });
        }
      } catch (err) {
        console.warn('Error deleting payments:', err);
      }

      try {
        const { Payout } = await import('../payouts/payout.model');
        if (mongoIds.length > 0) {
          await Payout.deleteMany({ chitGroupId: { $in: mongoIds } });
        }
      } catch (err) {
        console.warn('Error deleting payouts:', err);
      }

      // 5. Cascade Delete: Installments
      try {
        const { Installment } = await import('../installments/installment.model');
        if (mongoIds.length > 0) {
          await Installment.deleteMany({ chitGroupId: { $in: mongoIds } });
        }
      } catch (err) {
        console.warn('Error deleting installments:', err);
      }

      // 6. Cascade Delete: Auctions & Auction Bids
      try {
        const { Auction } = await import('../auctions/auction.model');
        if (mongoIds.length > 0) {
          await Auction.deleteMany({ chitGroupId: { $in: mongoIds } });
        }
      } catch (err) {
        console.warn('Error deleting auctions:', err);
      }

      try {
        const { AuctionBid } = await import('../auction-bids/auction-bid.model');
        if (mongoIds.length > 0) {
          await AuctionBid.deleteMany({ chitGroupId: { $in: mongoIds } });
        }
      } catch (err) {
        // AuctionBid might not have chitGroupId field directly or module path
      }

      // 7. Cascade Delete: Payment Requests
      try {
        const { PaymentRequestModel } = await import('../payments/payment-request.model');
        await PaymentRequestModel.deleteMany({
          $or: [
            { groupId: { $in: codesArr } },
            { groupId: { $in: namesArr } },
            { groupName: { $in: namesArr } },
            { groupName: { $in: codesArr } },
            ...(mongoIds.length > 0 ? [{ chitGroupId: { $in: mongoIds.map(id => id.toString()) } }] : [])
          ]
        });
      } catch (err) {
        console.warn('Error deleting payment requests:', err);
      }

      // 8. Cascade Delete: Withdrawal Requests
      try {
        const { WithdrawalRequestModel } = await import('../payments/withdrawal-request.model');
        await WithdrawalRequestModel.deleteMany({
          $or: [
            { groupId: { $in: codesArr } },
            { groupId: { $in: namesArr } },
            { groupName: { $in: namesArr } },
            { groupName: { $in: codesArr } }
          ]
        });
      } catch (err) {
        console.warn('Error deleting withdrawal requests:', err);
      }

      // 9. Cascade Delete: Receipts
      try {
        const { Receipt } = await import('../receipts/receipt.model');
        await Receipt.deleteMany({
          $or: [
            { chitGroupId: { $in: codesArr } },
            { chitGroupId: { $in: namesArr } },
            { groupName: { $in: namesArr } },
            { groupName: { $in: codesArr } },
            ...(mongoIds.length > 0 ? [{ chitGroupId: { $in: mongoIds.map(id => id.toString()) } }] : [])
          ]
        });
      } catch (err) {
        console.warn('Error deleting receipts:', err);
      }

      // 10. Update Customer documents: remove this group from their chits array
      try {
        const { Customer } = await import('../customers/customer.model');
        await Customer.updateMany(
          {},
          {
            $pull: {
              chits: {
                $or: [
                  { groupId: { $in: codesArr } },
                  { groupId: { $in: namesArr } },
                  { groupName: { $in: namesArr } },
                  { groupName: { $in: codesArr } },
                  ...(mongoIds.length > 0 ? [{ groupId: { $in: mongoIds.map(id => id.toString()) } }] : [])
                ]
              }
            } as any
          }
        );
      } catch (err) {
        console.warn('Error cleaning customer chits:', err);
      }

      // 11. Soft-delete ChitSubscriptions belonging to this group + Audit log & tombstone
      try {
        await ChitSubscription.updateMany(
          {
            $or: [
              ...(mongoIds.length > 0 ? [{ chitGroupId: { $in: mongoIds } }] : []),
              { groupId: { $in: codesArr } },
              { groupId: { $in: namesArr } },
              { groupName: { $in: namesArr } },
              { groupName: { $in: codesArr } },
            ],
          },
          { $set: { isDeleted: true, status: 'DELETED', deletedAt: new Date(), deletedBy: 'Admin' } }
        );
      } catch {}

      await AuditService.markDeleted('CHIT_GROUP', cleanId, 'Admin');
      for (const code of codesArr) await AuditService.markDeleted('CHIT_GROUP', code, 'Admin');
      for (const name of namesArr) await AuditService.markDeleted('CHIT_GROUP', name, 'Admin');
      await AuditService.log({
        action: 'GROUP_DELETE',
        entityType: 'ChitGroup',
        entityId: cleanId,
        beforeData: existingGroup,
      });

      res.status(200).json({ success: true, message: 'Chit group and all associated records deleted permanently' });
    } catch (error) {
      next(error);
    }
  }
}
