import mongoose from 'mongoose';
import { Customer } from '../customers/customer.model';
import { ChitGroup } from '../chit-groups/chit-group.model';
import { ChitPlan } from '../chit-plans/chit-plan.model';
import { ChitSubscription } from '../chit-subscriptions/chit-subscription.model';
import { Installment } from '../installments/installment.model';
import { Receipt } from '../receipts/receipt.model';
import { WithdrawalRequestModel } from '../payments/withdrawal-request.model';
import { Auction } from '../auctions/auction.model';
import { AuditService } from '../audit/audit.service';
import { ApiError } from '../../common/ApiError';
import { generateUniqueChitId } from '../chit-subscriptions/chit-subscription.controller';
import {
  computeChitFinancials,
  ComputedChitFinancials,
  extractMonthNumberFromReceipt,
  isRealChitId,
  normalizePhone10,
  normalizeTicket,
} from './chit-math';

let indexesChecked = false;

async function ensureInstallmentIndexes() {
  if (indexesChecked) return;
  indexesChecked = true;
  try {
    const existingIndexes = await Installment.collection.indexes().catch(() => []);
    for (const idx of existingIndexes) {
      if (idx.name === 'chitMemberId_1_cycleId_1' && !idx.partialFilterExpression) {
        await Installment.collection.dropIndex('chitMemberId_1_cycleId_1').catch(() => {});
      }
    }
    await Installment.syncIndexes().catch(() => {});
  } catch {
    indexesChecked = false;
  }
}

export async function runAtomic<T>(
  work: (session: mongoose.ClientSession | undefined) => Promise<T>
): Promise<T> {
  let session: mongoose.ClientSession | undefined;
  try {
    session = await mongoose.startSession();
    let result!: T;
    await session.withTransaction(async () => {
      result = await work(session);
    });
    return result;
  } catch (err: any) {
    const msg = String(err?.message || '');
    const isUnsupportedTxn =
      err?.code === 20 ||
      msg.includes('Transaction numbers are only allowed') ||
      msg.includes('replica set') ||
      msg.includes('does not support transactions');
    if (isUnsupportedTxn) {
      return await work(undefined);
    }
    throw err;
  } finally {
    if (session) {
      await session.endSession().catch(() => {});
    }
  }
}

export interface OverdueMonthDetailItem {
  customerId: string;
  customerMongoId?: string;
  customerName: string;
  mobile: string;
  chitId: string;
  groupId: string;
  groupName: string;
  ticketNumber: string;
  chitPlan: string;
  monthNumber: number;
  monthName: string;
  dueDate: string;
  dueDateIso: string;
  originalAmount: number;
  interestCharge: number;
  dueAmount: number;
  paidAmount: number;
  outstandingAmount: number;
  overdueDays: number;
  status: 'OVERDUE';
  isPartial: boolean;
  payments: any[];
}

export class FinancialService {
  private static async findCustomerFlexible(customerRef?: string, session?: mongoose.ClientSession) {
    if (!customerRef) return null;
    const clean = String(customerRef).trim();
    const orConds: any[] = [{ customerCode: clean }, { phone: clean }];
    const p10 = normalizePhone10(clean);
    if (p10 && p10 !== clean) orConds.push({ phone: p10 });
    if (/^[0-9a-fA-F]{24}$/.test(clean)) orConds.unshift({ _id: clean });
    const q = Customer.findOne({ $or: orConds });
    if (session) q.session(session);
    return await q;
  }

  private static async resolveGroupAndPlan(
    groupId?: string,
    groupName?: string,
    planId?: any,
    session?: mongoose.ClientSession
  ) {
    const orConds: any[] = [];
    if (groupId) {
      if (/^[0-9a-fA-F]{24}$/.test(String(groupId))) orConds.push({ _id: groupId });
      orConds.push({ groupCode: groupId }, { groupName: groupId });
    }
    if (groupName) {
      orConds.push({ groupName }, { groupCode: groupName });
    }
    let group: any = null;
    if (orConds.length > 0) {
      const gq = ChitGroup.findOne({ $or: orConds });
      if (session) gq.session(session);
      group = await gq;
    }

    let planConfig: any = group?.planSnapshot || {};
    const targetPlanId = planId || group?.planId;
    if (targetPlanId) {
      const pq = ChitPlan.findById(targetPlanId);
      if (session) pq.session(session);
      const plan = await pq.catch(() => null);
      if (plan?.configuration) {
        planConfig = { ...plan.configuration, ...planConfig };
      }
    }
    return { group, planConfig };
  }

  /**
   * Resolves a unique chit subscription either by explicit chitId or exact composite seat
   * (customerId + group + ticketNumber + scheme). Never matches by customerId alone.
   */
  static async resolveSubscription(
    params: {
      chitId?: string;
      customerId?: string;
      groupId?: string;
      groupName?: string;
      ticketNumber?: string;
      scheme?: string;
    },
    session?: mongoose.ClientSession
  ): Promise<{ subscription: any; customer: any }> {
    const rawChitId = String(params.chitId || '').trim();
    const isObj = /^[0-9a-fA-F]{24}$/.test(rawChitId);

    if (rawChitId && isRealChitId(rawChitId)) {
      const sq = ChitSubscription.findOne({
        $or: isObj ? [{ chitId: rawChitId }, { _id: rawChitId }] : [{ chitId: rawChitId }],
        isDeleted: { $ne: true },
      });
      if (session) sq.session(session);
      const existingSub = await sq;
      if (existingSub) {
        const cq = Customer.findById(existingSub.customerId);
        if (session) cq.session(session);
        const cust = await cq;
        return { subscription: existingSub, customer: cust };
      }
    }

    // Fallback: locate via Customer + specific chitId OR (group + ticketNumber + scheme)
    let customer = await this.findCustomerFlexible(params.customerId, session);
    if (!customer && rawChitId && isRealChitId(rawChitId)) {
      const cq = Customer.findOne({ $or: [{ 'chits.chitId': rawChitId }, { 'chits.id': rawChitId }] });
      if (session) cq.session(session);
      customer = await cq;
    }

    if (!customer) {
      throw new ApiError(404, 'Customer or Chit Subscription not found', 'NOT_FOUND');
    }

    const chits = Array.isArray(customer.chits) ? customer.chits : [];
    const targetGrp = String(params.groupId || params.groupName || '').trim().toLowerCase();
    const targetTick = normalizeTicket(params.ticketNumber);
    const targetSch = String(params.scheme || '').trim().toLowerCase();

    let matchedEmbedded: any = null;
    if (rawChitId && isRealChitId(rawChitId, customer.customerCode, customer.phone)) {
      matchedEmbedded = chits.find(
        (c: any) => String(c.chitId || c.id || '').trim() === rawChitId
      );
    }
    if (!matchedEmbedded && targetGrp && targetTick) {
      matchedEmbedded = chits.find((c: any) => {
        const cg = String(c.groupId || '').trim().toLowerCase();
        const cgn = String(c.groupName || '').trim().toLowerCase();
        const sameGrp = cg === targetGrp || cgn === targetGrp;
        const sameTick = normalizeTicket(c.ticketNumber) === targetTick;
        const cs = String(c.scheme || '').trim().toLowerCase();
        const sameSch = !targetSch || !cs || cs === targetSch;
        return sameGrp && sameTick && sameSch;
      });
    }
    if (!matchedEmbedded && !rawChitId && !targetGrp && chits.length === 1) {
      matchedEmbedded = chits[0];
    }

    if (!matchedEmbedded) {
      throw new ApiError(
        404,
        'Exact chit subscription could not be identified. Provide chitId or groupId + ticketNumber.',
        'SUBSCRIPTION_NOT_FOUND'
      );
    }

    const assignedChitId = String(
      matchedEmbedded.chitId ||
        matchedEmbedded.id ||
        generateUniqueChitId(matchedEmbedded.groupId || matchedEmbedded.groupName || 'CHIT', matchedEmbedded.ticketNumber)
    ).trim();

    if (!matchedEmbedded.chitId || !matchedEmbedded.id) {
      matchedEmbedded.chitId = assignedChitId;
      matchedEmbedded.id = assignedChitId;
      customer.markModified('chits');
      await customer.save({ session });
    }

    const { group } = await this.resolveGroupAndPlan(
      matchedEmbedded.groupId,
      matchedEmbedded.groupName,
      undefined,
      session
    );

    const subQ = ChitSubscription.findOne({ chitId: assignedChitId, isDeleted: { $ne: true } });
    if (session) subQ.session(session);
    let subscription = await subQ;

    if (!subscription) {
      const val = Number(matchedEmbedded.chitValue || matchedEmbedded.amount || group?.chitValue || 100000);
      const dur = Number(matchedEmbedded.duration || matchedEmbedded.months || group?.durationMonths || 20);
      const inst = Number(matchedEmbedded.monthlyInstallment || Math.round(val / dur));
      const [createdSub] = await ChitSubscription.create(
        [
          {
            chitId: assignedChitId,
            customerId: customer._id,
            customerCode: customer.customerCode,
            customerName: customer.fullName,
            chitGroupId: group?._id,
            groupId: matchedEmbedded.groupId || group?.groupCode || matchedEmbedded.groupName || 'GROUP',
            groupName: matchedEmbedded.groupName || group?.groupName || matchedEmbedded.groupId || 'Group',
            scheme: matchedEmbedded.scheme || group?.planType || 'Regular',
            chitValue: val,
            monthlyInstallment: inst,
            durationMonths: dur,
            ticketNumber: String(matchedEmbedded.ticketNumber || '1'),
            joiningDate: matchedEmbedded.joiningDate ? new Date(matchedEmbedded.joiningDate) : new Date(),
            firstDueDate: matchedEmbedded.firstDueDate || matchedEmbedded.dueDate || group?.firstDueDate,
            startMonth: matchedEmbedded.startMonth || group?.startMonth,
            dueDayOfMonth: Number(matchedEmbedded.dueDayOfMonth || 15),
            foremanCommissionPct: Number(matchedEmbedded.foremanCommissionPct ?? 5),
            postDrawInterestPct: Number(matchedEmbedded.postDrawInterestPct ?? 1),
            isWithdrawn: Boolean(matchedEmbedded.isWithdrawn),
            withdrawnAmount: Number(matchedEmbedded.withdrawnAmount || 0),
            disbursedMonth: matchedEmbedded.disbursedMonth || matchedEmbedded.withdrawnMonth || undefined,
            withdrawnAt: matchedEmbedded.withdrawnAt ? new Date(matchedEmbedded.withdrawnAt) : undefined,
            withdrawnRef: matchedEmbedded.payoutRef || matchedEmbedded.withdrawnRef,
            withdrawnMode: matchedEmbedded.payoutMode || matchedEmbedded.withdrawnMode,
            status: 'ACTIVE',
            isDeleted: false,
          },
        ],
        session ? { session } : undefined
      );
      subscription = createdSub;
    } else {
      // Keep existing ChitSubscription start dates aligned with explicit embedded/group changes
      const explicitEmbeddedDue = matchedEmbedded.firstDueDate || matchedEmbedded.dueDate;
      const explicitEmbeddedStart = matchedEmbedded.startMonth;
      let dirty = false;
      if (explicitEmbeddedDue && !subscription.firstDueDate) {
        subscription.firstDueDate = explicitEmbeddedDue;
        dirty = true;
      }
      if (explicitEmbeddedStart && !subscription.startMonth) {
        subscription.startMonth = explicitEmbeddedStart;
        dirty = true;
      }
      if (!subscription.firstDueDate && group?.firstDueDate) {
        subscription.firstDueDate = group.firstDueDate;
        dirty = true;
      }
      if (!subscription.startMonth && group?.startMonth) {
        subscription.startMonth = group.startMonth;
        dirty = true;
      }
      if (dirty) {
        await subscription.save(session ? { session } : undefined).catch(() => {});
      }
    }

    return { subscription, customer };
  }

  /**
   * Loads active receipts strictly scoped to THIS chit subscription (multi-chit safe).
   */
  private static async findReceiptsForSubscription(
    subscription: any,
    customer: any,
    session?: mongoose.ClientSession
  ) {
    const custIds = [
      customer?.customerCode,
      customer?.phone,
      customer?._id ? String(customer._id) : undefined,
      subscription.customerCode,
    ].filter(Boolean) as string[];

    const query: any = {
      status: { $ne: 'CANCELLED' },
      $or: [
        { chitId: subscription.chitId },
        { chitSubscriptionId: subscription._id },
        ...(custIds.length > 0 ? [{ customerId: { $in: custIds }, chitId: { $in: [null, ''] } }] : []),
      ],
    };
    const rq = Receipt.find(query).sort({ receiptDate: 1, createdAt: 1 });
    if (session) rq.session(session);
    const allCandidates = await rq;

    const targetGrpId = String(subscription.groupId || '').trim().toLowerCase();
    const targetGrpName = String(subscription.groupName || '').trim().toLowerCase();
    const targetTicket = normalizeTicket(subscription.ticketNumber);
    const targetScheme = String(subscription.scheme || '').trim().toLowerCase();

    return allCandidates.filter((r: any) => {
      if (String(r.chitSubscriptionId || '') === String(subscription._id)) return true;
      const rChit = String(r.chitId || '').trim();
      if (isRealChitId(rChit, subscription.customerCode, customer?.phone)) {
        return rChit === subscription.chitId;
      }
      // Legacy receipt lacking chitId -> isolate by group + ticket + scheme
      const rgId = String(r.chitGroupId || '').trim().toLowerCase();
      const rgName = String(r.groupName || '').trim().toLowerCase();
      const sameGrp =
        (targetGrpId && (rgId === targetGrpId || rgName === targetGrpId)) ||
        (targetGrpName && (rgName === targetGrpName || rgId === targetGrpName));
      if (!sameGrp) return false;
      const rTick = normalizeTicket(r.ticketNumber);
      if (rTick && targetTicket && rTick !== targetTicket) return false;
      if (!rTick && Array.isArray(customer?.chits)) {
        const seatsInSameGrp = customer.chits.filter((c: any) => {
          const cg = String(c.groupId || '').trim().toLowerCase();
          const cgn = String(c.groupName || '').trim().toLowerCase();
          return (targetGrpId && (cg === targetGrpId || cgn === targetGrpId)) || (targetGrpName && (cgn === targetGrpName || cg === targetGrpName));
        });
        if (seatsInSameGrp.length > 1) return false;
      }
      const rSch = String(r.scheme || '').trim().toLowerCase();
      if (rSch && targetScheme && rSch !== targetScheme) return false;
      return true;
    });
  }

  /**
   * Syncs all 1..duration Installment documents, updates ChitSubscription & Customer totals,
   * and returns the authoritative financial computation.
   */
  static async syncAndComputeChit(
    subscriptionOrChitId: any,
    options?: {
      session?: mongoose.ClientSession;
      asOfDate?: Date;
      persistInstallments?: boolean;
    }
  ): Promise<ComputedChitFinancials> {
    await ensureInstallmentIndexes();
    const session = options?.session;
    const persist = options?.persistInstallments !== false;

    let subscription: any;
    let customer: any;
    if (typeof subscriptionOrChitId === 'string') {
      const resolved = await this.resolveSubscription({ chitId: subscriptionOrChitId }, session);
      subscription = resolved.subscription;
      customer = resolved.customer;
    } else {
      subscription = subscriptionOrChitId;
      const cq = Customer.findById(subscription.customerId);
      if (session) cq.session(session);
      customer = await cq;
    }

    const [{ group, planConfig }, receipts, withdrawalReq, auctions] = await Promise.all([
      this.resolveGroupAndPlan(subscription.groupId, subscription.groupName, subscription.chitPlanId, session),
      this.findReceiptsForSubscription(subscription, customer, session),
      (async () => {
        const custRefs = [customer?.customerCode, customer?.phone, subscription.customerCode].filter(Boolean);
        if (custRefs.length === 0) return null;
        const wq = WithdrawalRequestModel.findOne({
          customerId: { $in: custRefs },
          groupId: subscription.groupId,
          status: { $in: ['DISBURSED', 'APPROVED'] } as any,
        } as any).sort({ disbursedAt: -1 });
        if (session) wq.session(session);
        return await wq;
      })(),
      (async () => {
        if (!subscription.chitGroupId) return {};
        const aq = Auction.find({ chitGroupId: subscription.chitGroupId, status: 'COMPLETED' }).lean();
        if (session) aq.session(session);
        const list = await aq;
        const map: Record<number, { discountPct?: number; bidAmount?: number }> = {};
        list.forEach((a: any) => {
          if (a.cycleNumber && a.winningBidAmount) {
            map[Number(a.cycleNumber)] = { bidAmount: Number(a.winningBidAmount) };
          }
        });
        return map;
      })(),
    ]);

    const embeddedChit = Array.isArray(customer?.chits)
      ? customer.chits.find((c: any) => String(c.chitId || c.id || '') === subscription.chitId)
      : undefined;

    const mergedChitInput = {
      ...(embeddedChit || {}),
      ...subscription.toObject(),
      chitId: subscription.chitId,
      firstDueDate: subscription.firstDueDate || embeddedChit?.firstDueDate || embeddedChit?.dueDate || group?.firstDueDate,
      startMonth: subscription.startMonth || embeddedChit?.startMonth || group?.startMonth,
      isWithdrawn: subscription.isWithdrawn || Boolean(embeddedChit?.isWithdrawn),
      withdrawnAmount: subscription.withdrawnAmount || embeddedChit?.withdrawnAmount || 0,
      disbursedMonth: subscription.disbursedMonth || embeddedChit?.disbursedMonth || embeddedChit?.withdrawnMonth,
      withdrawnAt: subscription.withdrawnAt || embeddedChit?.withdrawnAt,
      foremanCommissionPct: subscription.foremanCommissionPct ?? embeddedChit?.foremanCommissionPct ?? 5,
      postDrawInterestPct: subscription.postDrawInterestPct ?? embeddedChit?.postDrawInterestPct ?? 1,
    };

    const computed = computeChitFinancials({
      customer,
      chit: mergedChitInput,
      group,
      planConfig,
      receipts,
      withdrawalRequest: withdrawalReq,
      auctionCycles: auctions,
      asOfDate: options?.asOfDate,
    });

    if (persist) {
      // 1. Atomic bulk upsert for all 1..duration Installment documents
      const bulkOps = computed.schedule.map((row) => {
        const dbStatus: 'PAID' | 'PARTIAL' | 'PENDING' | 'OVERDUE' =
          row.status === 'PAID'
            ? 'PAID'
            : row.isOverdue
            ? 'OVERDUE'
            : row.status === 'PARTIALLY_PAID'
            ? 'PARTIAL'
            : 'PENDING';
        const dueDt = new Date(`${row.dueDateIso}T12:00:00.000Z`);
        const setFields: any = {
          chitId: subscription.chitId,
          chitSubscriptionId: subscription._id,
          chitGroupId: subscription.chitGroupId,
          customerId: customer?._id,
          customerCode: computed.customerId,
          customerName: computed.customerName,
          groupId: computed.groupId,
          groupName: computed.groupName,
          scheme: computed.scheme,
          ticketNumber: computed.ticketNumber,
          monthNumber: row.monthNumber,
          cycleNumber: row.monthNumber,
          monthName: row.monthName,
          dueDate: dueDt,
          dueDateIso: row.dueDateIso,
          originalDueAmount: row.originalDue,
          interestCharge: row.interestCharge,
          dueAmount: row.revisedDue,
          paidAmount: row.amountPaid,
          pendingAmount: row.outstandingDue,
          eligiblePayout: row.eligiblePayout,
          isCompanyMonth: row.isCompanyMonth,
          isDisbursalMonth: row.isDisbursalMonth,
          isPostDisbursalMonth: row.isPostDisbursalMonth,
          overdueDays: row.overdueDays,
          status: dbStatus,
        };
        if (row.paidOnIso) {
          setFields.paidAt = new Date(row.paidOnIso);
        }
        const updateDoc: any = { $set: setFields };
        if (!row.paidOnIso) {
          updateDoc.$unset = { paidAt: '' };
        }
        return {
          updateOne: {
            filter: { chitId: subscription.chitId, monthNumber: row.monthNumber },
            update: updateDoc,
            upsert: true,
          },
        };
      });

      if (bulkOps.length > 0) {
        await Installment.bulkWrite(bulkOps as any, session ? { session } : undefined);
      }

      // 2. Link Receipts with exact installmentId + chitSubscriptionId + numeric monthNum
      const instQuery = Installment.find({ chitId: subscription.chitId });
      if (session) instQuery.session(session);
      const instDocs = await instQuery;
      const instByMonth = new Map<number, any>(instDocs.map((d: any) => [Number(d.monthNumber), d]));

      for (const rec of receipts) {
        const mNum = extractMonthNumberFromReceipt(rec, computed.totalDurationMonths) || 1;
        const targetInst = instByMonth.get(mNum);
        let dirty = false;
        if (!rec.chitId) {
          rec.chitId = subscription.chitId;
          dirty = true;
        }
        if (String(rec.chitSubscriptionId || '') !== String(subscription._id)) {
          rec.chitSubscriptionId = subscription._id;
          dirty = true;
        }
        if (rec.monthNum !== mNum) {
          rec.monthNum = mNum;
          rec.monthNumber = String(mNum);
          dirty = true;
        }
        if (targetInst && String(rec.installmentId || '') !== String(targetInst._id)) {
          rec.installmentId = targetInst._id;
          dirty = true;
        }
        if (dirty) {
          await rec.save(session ? { session } : undefined);
        }
      }

      // 3. Update ChitSubscription cached KPIs
      subscription.totalPayable = computed.totalDueAmount;
      subscription.totalPaid = computed.totalPaidAmount;
      subscription.pendingAmount = computed.remainingBalanceDue;
      subscription.overdueAmount = computed.totalOverdueAmount;
      subscription.overdueCount = computed.overdueMonthsCount;
      subscription.pendingCount = computed.pendingMonthsCount;
      subscription.installmentsPaid = computed.completedMonthsCount;
      subscription.isWithdrawn = computed.isWithdrawn;
      subscription.disbursedMonth = computed.disbursalMonthIndex || undefined;
      if (computed.withdrawnAmount) subscription.withdrawnAmount = computed.withdrawnAmount;
      subscription.paymentStatus =
        computed.remainingBalanceDue === 0
          ? 'PAID'
          : computed.overdueMonthsCount > 0
          ? 'OVERDUE'
          : computed.totalPaidAmount > 0
          ? 'PARTIAL'
          : 'DUE';
      subscription.lastRecalculatedAt = new Date();
      await subscription.save(session ? { session } : undefined);

      // 4. Sync Customer embedded chit entry + recompute Customer.totalPaid & Customer.pending from all active subscriptions
      if (customer) {
        const allSubsQ = ChitSubscription.find({ customerId: customer._id, isDeleted: { $ne: true } });
        if (session) allSubsQ.session(session);
        const allCustomerSubs = await allSubsQ;

        const subMap = new Map<string, any>(allCustomerSubs.map((s: any) => [s.chitId, s]));
        subMap.set(subscription.chitId, subscription);

        const nextChits = (Array.isArray(customer.chits) ? customer.chits : []).map((ch: any) => {
          if (String(ch.chitId || ch.id || '') === subscription.chitId) {
            return {
              ...ch,
              id: subscription.chitId,
              chitId: subscription.chitId,
              subscriptionId: String(subscription._id),
              totalPayable: computed.totalDueAmount,
              totalPaid: computed.totalPaidAmount,
              pending: computed.remainingBalanceDue,
              overdueAmount: computed.totalOverdueAmount,
              overdueCount: computed.overdueMonthsCount,
              installmentsPaid: computed.completedMonthsCount,
              paymentStatus: subscription.paymentStatus,
              isWithdrawn: computed.isWithdrawn,
              withdrawnAmount: computed.withdrawnAmount || ch.withdrawnAmount || 0,
              disbursedMonth: computed.disbursalMonthIndex || ch.disbursedMonth,
              withdrawnAt: computed.withdrawnAt || ch.withdrawnAt,
              payoutRef: computed.withdrawnRef || ch.payoutRef,
              payoutMode: computed.withdrawnMode || ch.payoutMode,
              foremanCommissionPct: computed.foremanCommissionPct,
              postDrawInterestPct: computed.postDrawInterestPct,
              postInstallmentDue: computed.kpis.postDrawMonthlyDue,
              syncedToMongo: true,
            };
          }
          return ch;
        });

        let sumPaid = 0;
        let sumPending = 0;
        subMap.forEach((s: any) => {
          sumPaid += Number(s.totalPaid || 0);
          sumPending += Number(s.pendingAmount || 0);
        });

        customer.chits = nextChits;
        customer.activeChits = nextChits.length;
        customer.totalPaid = sumPaid;
        customer.pending = sumPending;
        customer.markModified('chits');
        await customer.save(session ? { session } : undefined);
      }
    }

    return computed;
  }

  static async getChitFinancials(
    chitLookup: {
      chitId?: string;
      customerId?: string;
      groupId?: string;
      groupName?: string;
      ticketNumber?: string;
      scheme?: string;
    },
    asOfDate?: Date
  ): Promise<ComputedChitFinancials> {
    return await runAtomic(async (session) => {
      const { subscription } = await this.resolveSubscription(chitLookup, session);
      return await this.syncAndComputeChit(subscription, {
        session,
        asOfDate,
        persistInstallments: !asOfDate,
      });
    });
  }

  static async recordInstallmentPayment(params: {
    chitId: string;
    customerId?: string;
    groupId?: string;
    groupName?: string;
    ticketNumber?: string;
    scheme?: string;
    monthNumber: number;
    amount: number;
    paymentMode?: string;
    paymentDate?: string;
    referenceNo?: string;
    receiptNo?: string;
    executive?: string;
    notes?: string;
    enforcePermittedFutureRule?: boolean;
    asOfDate?: Date;
  }) {
    const amount = Number(params.amount || 0);
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new ApiError(400, 'Payment amount must be greater than 0', 'VALIDATION_ERROR');
    }

    return await runAtomic(async (session) => {
      const cleanChitId = params.chitId && params.chitId !== 'resolve' ? params.chitId : undefined;
      const { subscription, customer } = await this.resolveSubscription(
        {
          chitId: cleanChitId,
          customerId: params.customerId,
          groupId: params.groupId,
          groupName: params.groupName,
          ticketNumber: params.ticketNumber,
          scheme: params.scheme,
        },
        session
      );
      const duration = Number(subscription.durationMonths || 20);
      const monthNumber = Number(params.monthNumber || 0);
      if (!Number.isInteger(monthNumber) || monthNumber < 1 || monthNumber > duration) {
        throw new ApiError(400, `monthNumber must be between 1 and ${duration}`, 'VALIDATION_ERROR');
      }

      // Compute current schedule to validate permitted future payment rule if enforced
      const preCheck = await this.syncAndComputeChit(subscription, {
        session,
        asOfDate: params.asOfDate,
        persistInstallments: false,
      });

      if (params.enforcePermittedFutureRule) {
        const hasEarlierOverdue = preCheck.schedule.some(
          (r) => r.monthNumber < monthNumber && r.isOverdue && r.outstandingDue > 0
        );
        const firstUnpaidMonth = preCheck.currentDueMonthIndex;
        if (monthNumber > firstUnpaidMonth && hasEarlierOverdue) {
          throw new ApiError(
            400,
            `Please clear overdue Month ${firstUnpaidMonth} installment before paying future Month ${monthNumber}.`,
            'FUTURE_PAYMENT_RESTRICTED'
          );
        }
      }

      const rNum = (params.receiptNo || `REC-${Date.now().toString().slice(-6)}-${Math.floor(10 + Math.random() * 90)}`).trim();
      const existingDup = await Receipt.findOne({ receiptNumber: rNum }).session(session || null);
      if (existingDup) {
        const financials = await this.syncAndComputeChit(subscription, { session, asOfDate: params.asOfDate });
        return { receipt: existingDup, financials, duplicatePrevented: true };
      }

      const targetRow = preCheck.schedule.find((r) => r.monthNumber === monthNumber);
      const rDate = params.paymentDate ? new Date(params.paymentDate) : new Date();
      const validDate = isNaN(rDate.getTime()) ? new Date() : rDate;
      const mode = params.paymentMode || 'CASH';

      const [receipt] = await Receipt.create(
        [
          {
            receiptNumber: rNum,
            customerId: subscription.customerCode || String(subscription.customerId),
            customerName: subscription.customerName || customer?.fullName || 'Customer',
            chitGroupId: subscription.groupId,
            groupName: subscription.groupName,
            chitId: subscription.chitId,
            chitSubscriptionId: subscription._id,
            ticketNumber: subscription.ticketNumber,
            scheme: subscription.scheme,
            monthNumber: String(monthNumber),
            monthNum: monthNumber,
            amount,
            paymentMethod: mode,
            referenceNo: params.referenceNo || '',
            executive: params.executive || 'Admin',
            notes: params.notes || (targetRow ? `Month ${monthNumber} (${targetRow.monthName}) Installment Payment (${mode})` : ''),
            receiptDate: validDate,
            status: 'ACTIVE',
          },
        ],
        session ? { session } : undefined
      );

      const financials = await this.syncAndComputeChit(subscription, {
        session,
        asOfDate: params.asOfDate,
      });

      await AuditService.log({
        action: 'PAYMENT_CREATE',
        entityType: 'Receipt',
        entityId: rNum,
        afterData: receipt.toObject(),
        metadata: {
          chitId: subscription.chitId,
          monthNumber,
          amount,
        },
      });

      return { receipt, financials };
    });
  }

  static async updateInstallmentPayment(
    receiptLookupId: string,
    updates: {
      amount?: number;
      monthNumber?: number;
      paymentMode?: string;
      paymentMethod?: string;
      paymentDate?: string;
      receiptDate?: string;
      date?: string;
      referenceNo?: string;
      notes?: string;
    },
    asOfDate?: Date
  ) {
    return await runAtomic(async (session) => {
      const targetId = String(receiptLookupId || '').trim();
      const isObj = /^[0-9a-fA-F]{24}$/.test(targetId);
      const rq = Receipt.findOne(
        isObj ? { $or: [{ _id: targetId }, { receiptNumber: targetId }] } : { receiptNumber: targetId }
      );
      if (session) rq.session(session);
      const receipt = await rq;
      if (!receipt || receipt.status === 'CANCELLED') {
        throw new ApiError(404, 'Receipt not found', 'NOT_FOUND');
      }

      const before = receipt.toObject();
      if (updates.amount !== undefined) {
        const nextAmt = Number(updates.amount);
        if (!Number.isFinite(nextAmt) || nextAmt <= 0) {
          throw new ApiError(400, 'Payment amount must be greater than 0', 'VALIDATION_ERROR');
        }
        receipt.amount = nextAmt;
      }

      const nextMonthRaw = updates.monthNumber;
      if (nextMonthRaw !== undefined && nextMonthRaw !== null) {
        const mNum = Number(nextMonthRaw);
        if (!Number.isInteger(mNum) || mNum < 1) {
          throw new ApiError(400, 'Invalid monthNumber', 'VALIDATION_ERROR');
        }
        receipt.monthNumber = String(mNum);
        receipt.monthNum = mNum;
      }

      if (updates.paymentMethod || updates.paymentMode) {
        receipt.paymentMethod = String(updates.paymentMethod || updates.paymentMode);
      }
      if (updates.referenceNo !== undefined) receipt.referenceNo = updates.referenceNo;
      if (updates.notes !== undefined) receipt.notes = updates.notes;

      const rawDate = updates.receiptDate || updates.paymentDate || updates.date;
      if (rawDate) {
        const parsed = new Date(rawDate);
        if (!isNaN(parsed.getTime())) {
          receipt.receiptDate = parsed;
        }
      }

      await receipt.save(session ? { session } : undefined);

      let financials: ComputedChitFinancials | null = null;
      try {
        const { subscription } = await this.resolveSubscription(
          {
            chitId: receipt.chitId,
            customerId: receipt.customerId,
            groupId: receipt.chitGroupId,
            groupName: receipt.groupName,
            ticketNumber: receipt.ticketNumber,
            scheme: receipt.scheme,
          },
          session
        );
        financials = await this.syncAndComputeChit(subscription, { session, asOfDate });
      } catch {
        financials = null;
      }

      await AuditService.log({
        action: 'PAYMENT_UPDATE',
        entityType: 'Receipt',
        entityId: receipt.receiptNumber,
        beforeData: before,
        afterData: receipt.toObject(),
      });

      return { receipt, financials };
    });
  }

  static async deleteInstallmentPayment(receiptLookupId: string, asOfDate?: Date) {
    return await runAtomic(async (session) => {
      const targetId = String(receiptLookupId || '').trim();
      const isObj = /^[0-9a-fA-F]{24}$/.test(targetId);
      const rq = Receipt.findOne(
        isObj ? { $or: [{ _id: targetId }, { receiptNumber: targetId }] } : { receiptNumber: targetId }
      );
      if (session) rq.session(session);
      const receipt = await rq;
      if (!receipt) {
        throw new ApiError(404, 'Receipt not found', 'NOT_FOUND');
      }

      const before = receipt.toObject();
      receipt.status = 'CANCELLED';
      await receipt.save(session ? { session } : undefined);

      let financials: ComputedChitFinancials | null = null;
      try {
        const { subscription } = await this.resolveSubscription(
          {
            chitId: receipt.chitId,
            customerId: receipt.customerId,
            groupId: receipt.chitGroupId,
            groupName: receipt.groupName,
            ticketNumber: receipt.ticketNumber,
            scheme: receipt.scheme,
          },
          session
        );
        financials = await this.syncAndComputeChit(subscription, { session, asOfDate });
      } catch {
        financials = null;
      }

      await AuditService.markDeleted('PAYMENT', receipt.receiptNumber, 'Admin');
      await AuditService.log({
        action: 'PAYMENT_DELETE',
        entityType: 'Receipt',
        entityId: receipt.receiptNumber,
        beforeData: before,
        afterData: receipt.toObject(),
      });

      return { receipt, financials };
    });
  }

  static async updateChitWithdrawalOrAgreement(
    chitId: string,
    payload: {
      customerId?: string;
      groupId?: string;
      groupName?: string;
      ticketNumber?: string;
      scheme?: string;
      isWithdrawn?: boolean;
      disbursedMonth?: number;
      withdrawnAt?: string | Date;
      withdrawnAmount?: number;
      withdrawnMode?: string;
      withdrawnRef?: string;
      foremanCommissionPct?: number;
      postDrawInterestPct?: number;
      monthlyInstallment?: number;
      firstDueDate?: string;
      startMonth?: string;
      dueDayOfMonth?: number;
    },
    asOfDate?: Date
  ) {
    return await runAtomic(async (session) => {
      const cleanChitId = chitId && chitId !== 'resolve' ? chitId : undefined;
      const { subscription, customer } = await this.resolveSubscription(
        {
          chitId: cleanChitId,
          customerId: payload.customerId,
          groupId: payload.groupId,
          groupName: payload.groupName,
          ticketNumber: payload.ticketNumber,
          scheme: payload.scheme,
        },
        session
      );

      if (payload.foremanCommissionPct !== undefined) {
        subscription.foremanCommissionPct = Number(payload.foremanCommissionPct);
      }
      if (payload.postDrawInterestPct !== undefined) {
        subscription.postDrawInterestPct = Number(payload.postDrawInterestPct);
      }
      if (payload.monthlyInstallment !== undefined && Number(payload.monthlyInstallment) > 0) {
        subscription.monthlyInstallment = Number(payload.monthlyInstallment);
      }
      if (payload.firstDueDate !== undefined) subscription.firstDueDate = payload.firstDueDate;
      if (payload.startMonth !== undefined) subscription.startMonth = payload.startMonth;
      if (payload.dueDayOfMonth !== undefined) subscription.dueDayOfMonth = Number(payload.dueDayOfMonth);

      if (payload.isWithdrawn !== undefined) {
        subscription.isWithdrawn = Boolean(payload.isWithdrawn);
      }
      if (payload.disbursedMonth !== undefined) {
        subscription.disbursedMonth = Number(payload.disbursedMonth);
        if (subscription.disbursedMonth > 0 && payload.isWithdrawn === undefined) {
          subscription.isWithdrawn = true;
        }
      }
      if (payload.withdrawnAt !== undefined) {
        const dt = new Date(payload.withdrawnAt);
        if (!isNaN(dt.getTime())) subscription.withdrawnAt = dt;
      }
      if (payload.withdrawnAmount !== undefined) {
        subscription.withdrawnAmount = Number(payload.withdrawnAmount);
      }
      if (payload.withdrawnMode !== undefined) subscription.withdrawnMode = payload.withdrawnMode;
      if (payload.withdrawnRef !== undefined) subscription.withdrawnRef = payload.withdrawnRef;

      if (!subscription.isWithdrawn) {
        subscription.disbursedMonth = undefined;
        subscription.withdrawnAmount = 0;
        subscription.withdrawnAt = undefined;
        subscription.withdrawnRef = undefined;
      } else {
        if (payload.withdrawnAmount === undefined && !subscription.withdrawnAmount) {
          const commPct = Number(subscription.foremanCommissionPct ?? 5);
          subscription.withdrawnAmount = Math.round(Number(subscription.chitValue) * (1 - commPct / 100));
        }
        if (!subscription.withdrawnAt) {
          subscription.withdrawnAt = new Date();
        }
      }

      await subscription.save(session ? { session } : undefined);

      // Keep embedded customer chit copy in sync too
      if (customer && Array.isArray(customer.chits)) {
        customer.chits = customer.chits.map((c: any) => {
          if (String(c.chitId || c.id || '') === subscription.chitId) {
            return {
              ...c,
              isWithdrawn: subscription.isWithdrawn,
              disbursedMonth: subscription.disbursedMonth,
              withdrawnMonth: subscription.disbursedMonth,
              withdrawnAt: subscription.withdrawnAt?.toISOString(),
              withdrawnAmount: subscription.withdrawnAmount,
              payoutMode: subscription.withdrawnMode,
              payoutRef: subscription.withdrawnRef,
              foremanCommissionPct: subscription.foremanCommissionPct,
              postDrawInterestPct: subscription.postDrawInterestPct,
              firstDueDate: subscription.firstDueDate || c.firstDueDate,
              startMonth: subscription.startMonth || c.startMonth,
              status: subscription.isWithdrawn ? 'Withdrawn' : 'ACTIVE',
            };
          }
          return c;
        });
        customer.markModified('chits');
        await customer.save(session ? { session } : undefined);
      }

      const financials = await this.syncAndComputeChit(subscription, { session, asOfDate });
      return financials;
    });
  }

  static async getCustomerFinancialSummary(customerRef: string, asOfDate?: Date) {
    const customer = await this.findCustomerFlexible(customerRef);
    if (!customer) {
      throw new ApiError(404, 'Customer not found', 'NOT_FOUND');
    }

    const subs = await ChitSubscription.find({
      customerId: customer._id,
      isDeleted: { $ne: true },
    });

    const embeddedChits = Array.isArray(customer.chits) ? customer.chits : [];
    const seenChitIds = new Set<string>(subs.map((s) => s.chitId));

    for (const ch of embeddedChits) {
      const cid = String(ch.chitId || ch.id || '').trim();
      if (!cid || !seenChitIds.has(cid)) {
        try {
          const { subscription } = await this.resolveSubscription({
            chitId: cid || undefined,
            customerId: customer.customerCode || String(customer._id),
            groupId: ch.groupId,
            groupName: ch.groupName,
            ticketNumber: ch.ticketNumber,
            scheme: ch.scheme,
          });
          if (!seenChitIds.has(subscription.chitId)) {
            seenChitIds.add(subscription.chitId);
            subs.push(subscription);
          }
        } catch {}
      }
    }

    const chitSummaries: ComputedChitFinancials[] = [];
    for (const sub of subs) {
      const fin = await this.syncAndComputeChit(sub, { asOfDate, persistInstallments: !asOfDate });
      chitSummaries.push(fin);
    }

    const overdueItems: OverdueMonthDetailItem[] = [];
    let totalPayable = 0;
    let totalPaid = 0;
    let remainingBalance = 0;
    let totalOverdueAmount = 0;
    let paidInstallmentsCount = 0;
    let pendingInstallmentsCount = 0;
    let overdueInstallmentsCount = 0;

    for (const summary of chitSummaries) {
      totalPayable += summary.kpis.totalPayableWithInterest;
      totalPaid += summary.kpis.totalAmountPaid;
      remainingBalance += summary.kpis.remainingBalance;
      totalOverdueAmount += summary.kpis.totalOverdueAmount;
      paidInstallmentsCount += summary.kpis.paidInstallmentsCount;
      pendingInstallmentsCount += summary.kpis.pendingInstallmentsCount;
      overdueInstallmentsCount += summary.kpis.overdueInstallmentsCount;

      summary.schedule.forEach((row) => {
        if (row.isOverdue && row.outstandingDue > 0) {
          overdueItems.push({
            customerId: summary.customerId,
            customerMongoId: summary.customerMongoId,
            customerName: summary.customerName,
            mobile: summary.mobile,
            chitId: summary.chitId,
            groupId: summary.groupId,
            groupName: summary.groupName,
            ticketNumber: summary.ticketNumber,
            chitPlan: summary.scheme,
            monthNumber: row.monthNumber,
            monthName: row.monthName,
            dueDate: row.dueDate,
            dueDateIso: row.dueDateIso,
            originalAmount: row.originalDue,
            interestCharge: row.interestCharge,
            dueAmount: row.revisedDue,
            paidAmount: row.amountPaid,
            outstandingAmount: row.outstandingDue,
            overdueDays: row.overdueDays,
            status: 'OVERDUE',
            isPartial: row.isPartial,
            payments: row.payments,
          });
        }
      });
    }

    return {
      customer: {
        id: customer.customerCode || String(customer._id),
        mongoId: String(customer._id),
        fullName: customer.fullName,
        phone: customer.phone,
        status: customer.status,
      },
      kpis: {
        totalPayableWithInterest: totalPayable,
        totalAmountPaid: totalPaid,
        remainingBalance: Math.max(0, totalPayable - totalPaid),
        totalOverdueAmount,
        paidInstallmentsCount,
        pendingInstallmentsCount,
        overdueInstallmentsCount,
        activeChitsCount: chitSummaries.length,
      },
      chits: chitSummaries,
      overdueItems,
    };
  }

  static async getGlobalOverdueReport(filters?: {
    customerId?: string;
    chitId?: string;
    groupId?: string;
    asOfDate?: Date;
  }) {
    if (filters?.chitId) {
      const fin = await this.getChitFinancials({ chitId: filters.chitId }, filters.asOfDate);
      const items: OverdueMonthDetailItem[] = fin.schedule
        .filter((r) => r.isOverdue && r.outstandingDue > 0)
        .map((r) => ({
          customerId: fin.customerId,
          customerMongoId: fin.customerMongoId,
          customerName: fin.customerName,
          mobile: fin.mobile,
          chitId: fin.chitId,
          groupId: fin.groupId,
          groupName: fin.groupName,
          ticketNumber: fin.ticketNumber,
          chitPlan: fin.scheme,
          monthNumber: r.monthNumber,
          monthName: r.monthName,
          dueDate: r.dueDate,
          dueDateIso: r.dueDateIso,
          originalAmount: r.originalDue,
          interestCharge: r.interestCharge,
          dueAmount: r.revisedDue,
          paidAmount: r.amountPaid,
          outstandingAmount: r.outstandingDue,
          overdueDays: r.overdueDays,
          status: 'OVERDUE',
          isPartial: r.isPartial,
          payments: r.payments,
        }));
      return {
        totalOverdueAmount: fin.kpis.totalOverdueAmount,
        totalOverdueMonths: fin.kpis.overdueInstallmentsCount,
        affectedCustomersCount: items.length > 0 ? 1 : 0,
        affectedChitsCount: items.length > 0 ? 1 : 0,
        totalCollected: fin.kpis.totalAmountPaid,
        totalExpected: fin.kpis.totalPayableWithInterest,
        items,
      };
    }

    if (filters?.customerId) {
      const summary = await this.getCustomerFinancialSummary(filters.customerId, filters.asOfDate);
      const chits = new Set(summary.overdueItems.map((i) => i.chitId));
      return {
        totalOverdueAmount: summary.kpis.totalOverdueAmount,
        totalOverdueMonths: summary.kpis.overdueInstallmentsCount,
        affectedCustomersCount: summary.overdueItems.length > 0 ? 1 : 0,
        affectedChitsCount: chits.size,
        totalCollected: summary.kpis.totalAmountPaid,
        totalExpected: summary.kpis.totalPayableWithInterest,
        items: summary.overdueItems,
      };
    }

    const customers = await Customer.find({ status: { $nin: ['REJECTED', 'INACTIVE'] } });
    const items: OverdueMonthDetailItem[] = [];
    const affectedCusts = new Set<string>();
    const affectedChits = new Set<string>();
    let totalOverdueAmount = 0;
    let totalCollected = 0;
    let totalExpected = 0;

    for (const c of customers) {
      const summary = await this.getCustomerFinancialSummary(String(c._id), filters?.asOfDate);
      const scopedChits = filters?.groupId
        ? summary.chits.filter(
            (ch) =>
              ch.groupId.toLowerCase() === String(filters.groupId).toLowerCase() ||
              ch.groupName.toLowerCase() === String(filters.groupId).toLowerCase()
          )
        : summary.chits;

      for (const ch of scopedChits) {
        totalCollected += ch.kpis.totalAmountPaid;
        totalExpected += ch.kpis.totalPayableWithInterest;
        ch.schedule.forEach((row) => {
          if (row.isOverdue && row.outstandingDue > 0) {
            totalOverdueAmount += row.outstandingDue;
            affectedCusts.add(ch.customerId);
            affectedChits.add(ch.chitId);
            items.push({
              customerId: ch.customerId,
              customerMongoId: ch.customerMongoId,
              customerName: ch.customerName,
              mobile: ch.mobile,
              chitId: ch.chitId,
              groupId: ch.groupId,
              groupName: ch.groupName,
              ticketNumber: ch.ticketNumber,
              chitPlan: ch.scheme,
              monthNumber: row.monthNumber,
              monthName: row.monthName,
              dueDate: row.dueDate,
              dueDateIso: row.dueDateIso,
              originalAmount: row.originalDue,
              interestCharge: row.interestCharge,
              dueAmount: row.revisedDue,
              paidAmount: row.amountPaid,
              outstandingAmount: row.outstandingDue,
              overdueDays: row.overdueDays,
              status: 'OVERDUE',
              isPartial: row.isPartial,
              payments: row.payments,
            });
          }
        });
      }
    }

    items.sort((a, b) => new Date(a.dueDateIso).getTime() - new Date(b.dueDateIso).getTime());

    return {
      totalOverdueAmount,
      totalOverdueMonths: items.length,
      affectedCustomersCount: affectedCusts.size,
      affectedChitsCount: affectedChits.size,
      totalCollected,
      totalExpected,
      items,
    };
  }
}
