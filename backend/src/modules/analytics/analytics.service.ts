import mongoose from 'mongoose';
import { Payment } from '../payments/payment.model';
import { Installment } from '../installments/installment.model';
import { ChitMember } from '../chit-members/chit-member.model';
import { ChitSubscription } from '../chit-subscriptions/chit-subscription.model';
import { Receipt } from '../receipts/receipt.model';
import { Ledger } from '../ledgers/ledger.model';
import { FinancialService } from '../financials/financial.service';

export class AnalyticsService {
  static async getDashboardMetrics(filters: { branchId?: string; startDate?: string; endDate?: string }) {
    const { branchId, startDate, endDate } = filters;
    const matchQuery: any = {};
    if (branchId) matchQuery.branchId = new mongoose.Types.ObjectId(branchId);
    if (startDate || endDate) {
      matchQuery.paymentDate = {};
      if (startDate) matchQuery.paymentDate.$gte = new Date(startDate);
      if (endDate) matchQuery.paymentDate.$lte = new Date(endDate);
    }

    const receiptMatch: any = { status: { $ne: 'CANCELLED' } };
    if (startDate || endDate) {
      receiptMatch.receiptDate = {};
      if (startDate) receiptMatch.receiptDate.$gte = new Date(startDate);
      if (endDate) receiptMatch.receiptDate.$lte = new Date(endDate);
    }

    const [receiptCollections, paymentCollections, overdueSummary, activeSubs, activeMembers, revenue] =
      await Promise.all([
        Receipt.aggregate([
          { $match: receiptMatch },
          { $group: { _id: null, totalCollected: { $sum: '$amount' } } },
        ]),
        Payment.aggregate([
          { $match: { ...matchQuery, status: 'SUCCESS' } },
          { $group: { _id: null, totalCollected: { $sum: '$amount' } } },
        ]),
        FinancialService.getGlobalOverdueReport().catch(async () => {
          const fallback = await Installment.aggregate([
            { $match: { status: 'OVERDUE' } },
            { $group: { _id: null, totalOverdue: { $sum: '$pendingAmount' } } },
          ]);
          return {
            totalOverdueAmount: fallback[0]?.totalOverdue || 0,
            totalOverdueMonths: 0,
            items: [],
          };
        }),
        ChitSubscription.countDocuments({ isDeleted: { $ne: true }, status: 'ACTIVE' }),
        ChitMember.countDocuments({ status: 'ACTIVE' }),
        Ledger.aggregate([
          { $match: { accountType: 'COMMISSION' } },
          { $group: { _id: null, totalRevenue: { $sum: '$credit' } } },
        ]),
      ]);

    const totalCollected =
      (receiptCollections[0]?.totalCollected || 0) > 0
        ? receiptCollections[0]?.totalCollected || 0
        : paymentCollections[0]?.totalCollected || 0;

    return {
      totalCollected,
      totalOverdue: overdueSummary.totalOverdueAmount || 0,
      totalOverdueMonths: overdueSummary.totalOverdueMonths || 0,
      activeMembers: activeSubs || activeMembers,
      totalRevenue: revenue[0]?.totalRevenue || 0,
    };
  }

  static async getBranchPerformance() {
    return await Payment.aggregate([
      { $match: { status: 'SUCCESS' } },
      {
        $group: {
          _id: '$branchId',
          totalCollections: { $sum: '$amount' },
          transactionCount: { $sum: 1 }
        }
      },
      {
        $lookup: {
          from: 'branches',
          localField: '_id',
          foreignField: '_id',
          as: 'branchDetails'
        }
      },
      { $unwind: '$branchDetails' },
      {
        $project: {
          branchName: '$branchDetails.branchName',
          totalCollections: 1,
          transactionCount: 1
        }
      },
      { $sort: { totalCollections: -1 } }
    ]);
  }
}
