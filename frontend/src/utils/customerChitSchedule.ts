import {
  calculateFixedPlanSchedule,
  calculateAuctionPlanSchedule,
  calculateRegularPlanSchedule,
} from './chitCalculations';
import { doesTxnMatchSeat, isRealChitId, normalizePhone10 } from './seatKey';

export interface MonthPaymentRecord {
  receiptId: string;
  receiptNumber: string;
  amount: number;
  paymentDate: string;
  paymentMode: string;
  referenceNo?: string;
  executive?: string;
  notes?: string;
  createdAt?: string;
  monthNumber?: number;
}

export interface DueInstallmentRow {
  monthNumber: number;
  monthName: string;
  dueDate: string;          // Formatted e.g. "15 Nov 2026"
  dueDateIso: string;
  grossDue: number;         // Base standard installment
  originalDue: number;      // Pre-interest scheduled installment
  interestCharge: number;   // Post-draw interest fee (0 pre-draw, 1% of chit value post-draw)
  revisedDue: number;       // Total due for month = originalDue + interestCharge
  eligiblePayout: number;   // Prize / withdrawal money eligible if claimed in this month
  isWithdrawn: boolean;
  isDisbursalMonth?: boolean;
  isPostDisbursalMonth?: boolean;
  isCompanyMonth?: boolean;
  status: 'PAID' | 'DUE' | 'PARTIALLY_PAID' | 'OVERDUE';
  isPartial?: boolean;
  isOverdue?: boolean;
  overdueDays?: number;
  amountPaid: number;       // Cumulative amount credited towards this month's installment
  outstandingDue: number;   // Math.max(0, revisedDue - amountPaid)
  paidOn?: string;
  paidOnIso?: string;
  paidDateOnly?: string;
  paidTimeOnly?: string;
  recordCreatedAt?: string;
  paymentMode?: string;
  receiptNo?: string;
  referenceNo?: string;
  dividend?: number;
  notes?: string;
  transactionId?: string;
  payments?: MonthPaymentRecord[];
}

export interface FinancialKPIs {
  chitValue: number;
  durationMonths: number;
  foremanCommissionPct: number;
  foremanCommissionAmount: number;
  postDrawInterestPct: number;
  postDrawInterestAmount: number;
  baseMonthlyDue: number;
  postDrawMonthlyDue: number;
  netPrizeOnDisbursal: number;
  currentEligiblePrizeAmount: number;
  totalPayableWithInterest: number;
  totalAmountPaid: number;
  remainingBalance: number;
  totalOverdueAmount: number;
  paidInstallmentsCount: number;
  pendingInstallmentsCount: number;
  overdueInstallmentsCount: number;
  unpaidInstallmentsCount: number;
}

export interface CustomerChitScheduleSummary {
  customerId: string;
  customerMongoId?: string;
  customerName: string;
  mobile: string;
  chitId?: string;
  subscriptionId?: string;
  groupId: string;
  groupName: string;
  ticketNumber: string;
  scheme: 'Regular' | 'Fixed' | 'Auction';
  chitValue: number;
  totalDurationMonths: number;
  joiningDate: string;
  dueDayOfMonth: number;
  foremanCommissionPct: number;
  postDrawInterestPct: number;

  // Financial totals
  totalDueAmount: number;       // Sum of all months revised dues (with post-draw interest)
  totalPaidAmount: number;      // Sum of all successfully recorded payments
  remainingBalanceDue: number;  // Total Payable - Total Paid
  totalOverdueAmount: number;   // Sum of unpaid amounts whose due dates have passed
  completedMonthsCount: number; // Number of Paid Installments
  pendingMonthsCount: number;   // Number of Pending Installments (upcoming/not overdue)
  overdueMonthsCount: number;   // Number of Overdue Installments
  currentDueMonthIndex: number; // Next unpaid month (1-indexed)

  // Status & Prize Details
  isWithdrawn: boolean;
  disbursalMonthIndex: number;
  withdrawnAmount?: number;
  withdrawnAt?: string;
  withdrawnRef?: string;
  withdrawnMode?: string;
  currentEligiblePrizeAmount: number;
  kpis: FinancialKPIs;
  source?: 'BACKEND' | 'LOCAL';

  // Schedule Rows (1 to totalDurationMonths)
  schedule: DueInstallmentRow[];
}

export const extractStrictMonthNumber = (t: any, maxMonths: number): number | null => {
  const direct = Number(t?.monthNum ?? t?.monthNumber ?? t?.month ?? 0);
  if (Number.isInteger(direct) && direct >= 1 && direct <= maxMonths) {
    return direct;
  }
  const text = `${t?.description || ''} ${t?.remarks || ''} ${t?.reference || ''}`;
  const match = text.match(/\bMonth\s+#?(\d+)\b/i);
  if (match && match[1]) {
    const num = parseInt(match[1], 10);
    if (num >= 1 && num <= maxMonths) return num;
  }
  return null;
};

/**
 * Converts authoritative backend `/financials/chits/:chitId` payload into `CustomerChitScheduleSummary`.
 */
export const mapBackendFinancialsToSummary = (data: any): CustomerChitScheduleSummary => {
  const schedule: DueInstallmentRow[] = (Array.isArray(data?.schedule) ? data.schedule : []).map((r: any) => ({
    monthNumber: Number(r.monthNumber),
    monthName: String(r.monthName || `M${r.monthNumber}`),
    dueDate: String(r.dueDate || ''),
    dueDateIso: String(r.dueDateIso || ''),
    grossDue: Number(r.grossDue || 0),
    originalDue: Number(r.originalDue ?? r.grossDue ?? 0),
    interestCharge: Number(r.interestCharge || 0),
    revisedDue: Number(r.revisedDue || 0),
    eligiblePayout: Number(r.eligiblePayout || 0),
    isCompanyMonth: Boolean(r.isCompanyMonth),
    isWithdrawn: Boolean(r.isWithdrawn),
    isDisbursalMonth: Boolean(r.isDisbursalMonth),
    isPostDisbursalMonth: Boolean(r.isPostDisbursalMonth),
    status: r.status || 'DUE',
    isPartial: Boolean(r.isPartial),
    isOverdue: Boolean(r.isOverdue),
    overdueDays: Number(r.overdueDays || 0),
    amountPaid: Number(r.amountPaid || 0),
    outstandingDue: Number(r.outstandingDue ?? Math.max(0, Number(r.revisedDue || 0) - Number(r.amountPaid || 0))),
    paidOn: r.paidOn,
    paidOnIso: r.paidOnIso,
    paidDateOnly: r.paidDateOnly,
    paidTimeOnly: r.paidTimeOnly,
    paymentMode: r.paymentMode,
    receiptNo: r.receiptNo,
    referenceNo: r.referenceNo,
    transactionId: r.transactionId,
    dividend: r.dividend,
    payments: Array.isArray(r.payments) ? r.payments : [],
  }));

  const kpis: FinancialKPIs = data?.kpis || {
    chitValue: Number(data?.chitValue || 100000),
    durationMonths: Number(data?.totalDurationMonths || 20),
    foremanCommissionPct: Number(data?.foremanCommissionPct ?? 5),
    foremanCommissionAmount: Math.round(Number(data?.chitValue || 100000) * (Number(data?.foremanCommissionPct ?? 5) / 100)),
    postDrawInterestPct: Number(data?.postDrawInterestPct ?? 1),
    postDrawInterestAmount: Math.round(Number(data?.chitValue || 100000) * (Number(data?.postDrawInterestPct ?? 1) / 100)),
    baseMonthlyDue: Math.round(Number(data?.chitValue || 100000) / Number(data?.totalDurationMonths || 20)),
    postDrawMonthlyDue:
      Math.round(Number(data?.chitValue || 100000) / Number(data?.totalDurationMonths || 20)) +
      Math.round(Number(data?.chitValue || 100000) * (Number(data?.postDrawInterestPct ?? 1) / 100)),
    netPrizeOnDisbursal: Number(data?.withdrawnAmount || data?.currentEligiblePrizeAmount || 0),
    currentEligiblePrizeAmount: Number(data?.currentEligiblePrizeAmount || 0),
    totalPayableWithInterest: Number(data?.totalDueAmount || 0),
    totalAmountPaid: Number(data?.totalPaidAmount || 0),
    remainingBalance: Number(data?.remainingBalanceDue || 0),
    totalOverdueAmount: Number(data?.totalOverdueAmount || 0),
    paidInstallmentsCount: Number(data?.completedMonthsCount || 0),
    pendingInstallmentsCount: Number(data?.pendingMonthsCount || 0),
    overdueInstallmentsCount: Number(data?.overdueMonthsCount || 0),
    unpaidInstallmentsCount: Math.max(0, Number(data?.totalDurationMonths || 20) - Number(data?.completedMonthsCount || 0)),
  };

  return {
    customerId: String(data?.customerId || 'CUST'),
    customerMongoId: data?.customerMongoId,
    customerName: String(data?.customerName || 'Customer'),
    mobile: String(data?.mobile || '—'),
    chitId: data?.chitId,
    subscriptionId: data?.subscriptionId,
    groupId: String(data?.groupId || ''),
    groupName: String(data?.groupName || data?.groupId || ''),
    ticketNumber: String(data?.ticketNumber || '1'),
    scheme: data?.scheme || 'Regular',
    chitValue: Number(data?.chitValue || 100000),
    totalDurationMonths: Number(data?.totalDurationMonths || 20),
    joiningDate: String(data?.joiningDate || new Date().toISOString()),
    dueDayOfMonth: Number(data?.dueDayOfMonth || 15),
    foremanCommissionPct: Number(data?.foremanCommissionPct ?? 5),
    postDrawInterestPct: Number(data?.postDrawInterestPct ?? 1),
    totalDueAmount: Number(data?.totalDueAmount || kpis.totalPayableWithInterest || 0),
    totalPaidAmount: Number(data?.totalPaidAmount || kpis.totalAmountPaid || 0),
    remainingBalanceDue: Number(data?.remainingBalanceDue ?? kpis.remainingBalance ?? 0),
    totalOverdueAmount: Number(data?.totalOverdueAmount ?? kpis.totalOverdueAmount ?? 0),
    completedMonthsCount: Number(data?.completedMonthsCount ?? kpis.paidInstallmentsCount ?? 0),
    pendingMonthsCount: Number(data?.pendingMonthsCount ?? kpis.pendingInstallmentsCount ?? 0),
    overdueMonthsCount: Number(data?.overdueMonthsCount ?? kpis.overdueInstallmentsCount ?? 0),
    currentDueMonthIndex: Number(data?.currentDueMonthIndex || 1),
    isWithdrawn: Boolean(data?.isWithdrawn),
    disbursalMonthIndex: Number(data?.disbursalMonthIndex || 0),
    withdrawnAmount: data?.withdrawnAmount,
    withdrawnAt: data?.withdrawnAt,
    withdrawnRef: data?.withdrawnRef,
    withdrawnMode: data?.withdrawnMode,
    currentEligiblePrizeAmount: Number(data?.currentEligiblePrizeAmount || 0),
    kpis,
    source: 'BACKEND',
    schedule,
  };
};

/**
 * Local offline-capable schedule & KPI calculation (kept 100% aligned with backend FinancialService).
 */
export const buildCustomerChitSchedule = (params: {
  customer: any;
  chit: any;
  group?: any;
  ledgerTransactions?: any[];
  asOfDate?: Date;
}): CustomerChitScheduleSummary => {
  const { customer, chit, group } = params;
  const today = params.asOfDate || new Date();

  const customerId = customer?.id || customer?.customerCode || customer?.mongoId || 'CUST';
  const customerName = customer?.name || customer?.fullName || 'Customer';
  const mobile = customer?.mobile || customer?.phone || '—';

  const groupId = chit?.groupId || group?.id || group?.code || 'GROUP';
  const groupName = chit?.groupName || group?.name || groupId;
  const ticketNumber = chit?.ticketNumber || '1';
  const rawSeatChitId = String(chit?.chitId || chit?.id || '').trim();
  const seatChitId = isRealChitId(rawSeatChitId, customerId, mobile) ? rawSeatChitId : '';

  const chitValue = Number(chit?.chitValue || chit?.amount || group?.value || 100000);
  const totalDurationMonths = Math.max(1, Number(chit?.durationMonths || chit?.duration || chit?.months || group?.duration || group?.months || 20));

  let scheme: 'Regular' | 'Fixed' | 'Auction' = 'Regular';
  const directScheme = String(chit?.scheme || customer?.scheme || '').toUpperCase();
  if (directScheme.includes('FIX')) scheme = 'Fixed';
  else if (directScheme.includes('REG')) scheme = 'Regular';
  else if (directScheme.includes('AUC')) scheme = 'Auction';
  else {
    const combinedSchemeHint = `${group?.scheme || ''} ${group?.type || ''} ${chit?.groupName || ''} ${chit?.groupId || ''} ${group?.name || ''} ${group?.id || ''} ${customer?.interestedPlan || ''}`.toUpperCase();
    if (combinedSchemeHint.includes('FIX')) scheme = 'Fixed';
    else if (combinedSchemeHint.includes('REG')) scheme = 'Regular';
    else if (combinedSchemeHint.includes('AUC')) scheme = 'Auction';
    else scheme = 'Regular';
  }

  const foremanCommissionPct = Number(chit?.foremanCommissionPct ?? group?.planSnapshot?.foremanCommissionPct ?? 5);
  const postDrawInterestPct = Number(chit?.postDrawInterestPct ?? group?.planSnapshot?.postDrawInterestPct ?? 1);
  const foremanCommissionAmount = Math.round(chitValue * (foremanCommissionPct / 100));
  const netDefaultPrize = Math.max(0, chitValue - foremanCommissionAmount);
  const postDrawInterestAmount = Math.round(chitValue * (postDrawInterestPct / 100));

  const defaultBaseDue = Math.round(chitValue / totalDurationMonths);
  const configuredMonthly = Number(chit?.monthlyInstallment || group?.customerChitAmount || 0);
  const baseMonthlyDue = configuredMonthly > 0 && (scheme === 'Fixed' || chit?.useConfiguredInstallment) ? configuredMonthly : defaultBaseDue;
  const postDrawMonthlyDue = baseMonthlyDue + postDrawInterestAmount;

  const joiningDateIso = chit?.joiningDate || chit?.createdAt || new Date().toISOString();
  const startDate = new Date(joiningDateIso);
  if (isNaN(startDate.getTime())) startDate.setTime(Date.now());

  let dueDayOfMonth = Number(chit?.dueDayOfMonth || 15);
  let firstDueYear: number | null = null;
  let firstDueMonth: number | null = null;
  let firstDueDay = dueDayOfMonth;

  let explicitDueDate = chit?.firstDueDate || chit?.dueDate || chit?.startMonth || chit?.startingMonth || group?.startMonth || group?.firstDueDate || group?.startDate;
  if (!explicitDueDate && (chit?.groupId || chit?.groupName)) {
    try {
      const allGroups = JSON.parse(localStorage.getItem('mockChitGroups') || '[]');
      const matchedG = allGroups.find((g: any) =>
        (chit.groupId && (g.id === chit.groupId || g.code === chit.groupId)) ||
        (chit.groupName && (g.name === chit.groupName || g.id === chit.groupName))
      );
      if (matchedG?.startMonth) explicitDueDate = matchedG.startMonth;
      else if (matchedG?.firstDueDate) explicitDueDate = matchedG.firstDueDate;
      else if (matchedG?.startDate) explicitDueDate = matchedG.startDate;
    } catch {}
  }

  if (explicitDueDate) {
    const rawStr = String(explicitDueDate).trim();
    const ym = rawStr.match(/^(\d{4})-(\d{1,2})$/);
    if (ym) {
      firstDueYear = parseInt(ym[1], 10);
      firstDueMonth = parseInt(ym[2], 10) - 1;
      firstDueDay = dueDayOfMonth;
    } else {
      const dmy = rawStr.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
      if (dmy) {
        firstDueYear = parseInt(dmy[3], 10);
        firstDueMonth = parseInt(dmy[2], 10) - 1;
        firstDueDay = parseInt(dmy[1], 10);
        dueDayOfMonth = firstDueDay;
      } else {
        const ymd = rawStr.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
        if (ymd) {
          firstDueYear = parseInt(ymd[1], 10);
          firstDueMonth = parseInt(ymd[2], 10) - 1;
          firstDueDay = parseInt(ymd[3], 10);
          dueDayOfMonth = firstDueDay;
        } else {
          const parsedDue = new Date(rawStr);
          if (!isNaN(parsedDue.getTime())) {
            firstDueYear = parsedDue.getFullYear();
            firstDueMonth = parsedDue.getMonth();
            firstDueDay = parsedDue.getDate();
            dueDayOfMonth = firstDueDay;
          }
        }
      }
    }
  }

  const baseYear = firstDueYear ?? startDate.getFullYear();
  const baseMonth0 = firstDueMonth ?? startDate.getMonth();

  const isWithdrawn = Boolean(chit?.isWithdrawn || chit?.status === 'Withdrawn');
  const withdrawnAmount = Number(chit?.withdrawnAmount || 0);
  const withdrawnAt = chit?.withdrawnAt || chit?.disbursedAt;
  const withdrawnRef = chit?.payoutRef || chit?.disbursedRef || chit?.withdrawnRef;
  const withdrawnMode = chit?.payoutMode || chit?.withdrawnMode;

  let disbursalMonthIndex = 0;
  if (isWithdrawn) {
    const explicitM = Number(chit?.disbursedMonth || chit?.withdrawnMonth || 0);
    if (explicitM >= 1 && explicitM <= totalDurationMonths) {
      disbursalMonthIndex = explicitM;
    } else if (withdrawnAt) {
      const wDate = new Date(withdrawnAt);
      if (!isNaN(wDate.getTime())) {
        const diffMonths = (wDate.getFullYear() - baseYear) * 12 + (wDate.getMonth() - baseMonth0) + 1;
        disbursalMonthIndex = Math.max(1, Math.min(totalDurationMonths, diffMonths));
      } else {
        disbursalMonthIndex = 1;
      }
    } else {
      disbursalMonthIndex = 1;
    }
  }

  try {
    const rawW = localStorage.getItem('withdrawalRequests');
    if (rawW && (!disbursalMonthIndex || disbursalMonthIndex === 0)) {
      const parsedW = JSON.parse(rawW);
      const matchedW = parsedW.find((w: any) =>
        (w.status === 'DISBURSED' || w.status === 'APPROVED') &&
        (w.customerId === customerId || w.mobile === mobile) &&
        (String(w.groupId).toLowerCase() === String(groupId).toLowerCase() || String(w.groupName).toLowerCase() === String(groupName).toLowerCase())
      );
      if (matchedW) {
        if (matchedW.disbursedMonth || matchedW.monthNumber) {
          disbursalMonthIndex = Number(matchedW.disbursedMonth || matchedW.monthNumber);
        } else if (matchedW.disbursedAt || matchedW.requestedAt) {
          const wDate = new Date(matchedW.disbursedAt || matchedW.requestedAt);
          if (!isNaN(wDate.getTime())) {
            const diffMonths = (wDate.getFullYear() - baseYear) * 12 + (wDate.getMonth() - baseMonth0) + 1;
            disbursalMonthIndex = Math.max(1, Math.min(totalDurationMonths, diffMonths));
          }
        }
      }
    }
  } catch {}

  const fixedDetails = scheme === 'Fixed' ? calculateFixedPlanSchedule(chitValue, totalDurationMonths) : null;
  const auctionDetails = scheme === 'Auction' ? calculateAuctionPlanSchedule(chitValue, totalDurationMonths) : null;
  const regularDetails = scheme === 'Regular' ? calculateRegularPlanSchedule(chitValue, totalDurationMonths) : null;

  const rawLedger = params.ledgerTransactions || (() => {
    try {
      return JSON.parse(localStorage.getItem('ledgerTransactions') || '[]');
    } catch {
      return [];
    }
  })();

  const matchedPayments = rawLedger
    .filter((t: any) => {
      if (t.type !== 'CREDIT' && t.category !== 'INSTALLMENT') return false;
      return doesTxnMatchSeat(t, {
        chitId: seatChitId,
        customerId,
        customerIds: [customerId, customer?.id, customer?.customerCode, customer?.mongoId].filter(Boolean),
        phone: normalizePhone10(mobile),
        groupId,
        groupName,
        ticketNumber,
        scheme,
      });
    })
    .sort((a: any, b: any) => new Date(a.date || 0).getTime() - new Date(b.date || 0).getTime());

  const monthSpecificPaymentsMap: Record<number, any[]> = {};
  const unassignedPayments: any[] = [];

  matchedPayments.forEach((t: any) => {
    const targetM = extractStrictMonthNumber(t, totalDurationMonths);
    if (targetM !== null) {
      if (!monthSpecificPaymentsMap[targetM]) monthSpecificPaymentsMap[targetM] = [];
      monthSpecificPaymentsMap[targetM].push(t);
    } else {
      unassignedPayments.push(t);
    }
  });

  const unassignedQueue = unassignedPayments.map((t: any) => ({
    tx: t,
    remaining: Number(t.amount || 0),
  }));

  const schedule: DueInstallmentRow[] = [];
  let totalDueAmount = 0;
  let totalOverdueAmount = 0;
  let completedMonthsCount = 0;
  let overdueMonthsCount = 0;
  let pendingMonthsCount = 0;

  const todayDayStartMs = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 0, 0, 0, 0).getTime();
  const todayMs = today.getTime();
  const maxPayoutFrac = Math.max(0.5, 1 - foremanCommissionPct / 100);

  for (let m = 1; m <= totalDurationMonths; m++) {
    const probe = new Date(baseYear, baseMonth0 + (m - 1), 1);
    const lastDay = new Date(probe.getFullYear(), probe.getMonth() + 1, 0).getDate();
    const rowDate = new Date(probe.getFullYear(), probe.getMonth(), Math.min(firstDueDay, lastDay));
    const dueDateIso = `${rowDate.getFullYear()}-${String(rowDate.getMonth() + 1).padStart(2, '0')}-${String(rowDate.getDate()).padStart(2, '0')}`;
    const dueDateFormatted = rowDate.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
    const monthName = rowDate.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });

    const isPostDisbursalMonth = isWithdrawn && disbursalMonthIndex > 0 && m > disbursalMonthIndex;
    const isDisbursalMonth = isWithdrawn && disbursalMonthIndex === m;

    let grossDue = baseMonthlyDue;
    let originalDue = baseMonthlyDue;
    let interestCharge = 0;
    let revisedDue = baseMonthlyDue;
    let eligiblePayout = netDefaultPrize;
    let dividend = 0;
    let isCompanyMonth = false;

    if (scheme === 'Fixed' && fixedDetails) {
      isCompanyMonth = m === 1;
      const payoutPct = isCompanyMonth ? 0 : Math.min(1.2, maxPayoutFrac + (m - 2) * 0.01);
      eligiblePayout = isCompanyMonth ? 0 : Math.round(chitValue * payoutPct);
      originalDue = baseMonthlyDue;
      if (isPostDisbursalMonth) {
        interestCharge = postDrawInterestAmount;
        revisedDue = originalDue + interestCharge;
      } else {
        revisedDue = originalDue;
      }
    } else if (scheme === 'Auction' && auctionDetails) {
      const aucRow = auctionDetails.schedule[m - 1];
      grossDue = baseMonthlyDue;
      eligiblePayout = aucRow?.payout || netDefaultPrize;
      dividend = aucRow?.dividend || 0;
      const preDraw = aucRow?.netDue ?? Math.max(0, grossDue - dividend);
      originalDue = isPostDisbursalMonth ? baseMonthlyDue : preDraw;
      if (isPostDisbursalMonth) {
        interestCharge = postDrawInterestAmount;
        revisedDue = originalDue + interestCharge;
      } else {
        revisedDue = preDraw;
      }
    } else if (scheme === 'Regular' && regularDetails) {
      const regRow = regularDetails.schedule[m - 1];
      grossDue = baseMonthlyDue;
      isCompanyMonth = !!regRow?.isCompany || m === 1;
      eligiblePayout = isCompanyMonth ? 0 : (regRow?.payment || netDefaultPrize);
      dividend = regRow?.dividend || 0;
      const preDraw = regRow?.due ?? grossDue;
      originalDue = isPostDisbursalMonth ? baseMonthlyDue : preDraw;
      if (isPostDisbursalMonth) {
        interestCharge = postDrawInterestAmount;
        revisedDue = originalDue + interestCharge;
      } else {
        revisedDue = preDraw;
      }
    }

    totalDueAmount += revisedDue;

    const specificTxs = monthSpecificPaymentsMap[m] || [];
    const monthPayments: MonthPaymentRecord[] = specificTxs.map((t: any) => ({
      receiptId: String(t.id || t.receiptNo || ''),
      receiptNumber: String(t.receiptNo || t.id || ''),
      amount: Number(t.amount || 0),
      paymentDate: String(t.date || new Date().toISOString()),
      paymentMode: String(t.paymentMode || ((t.description || '').toLowerCase().includes('cash') ? 'CASH' : 'Online / UPI')),
      referenceNo: t.referenceNo || t.reference || '',
      executive: t.collectedBy || t.executive || '',
      notes: t.description || t.notes || '',
      createdAt: t.createdAt || t.recordedAt,
      monthNumber: m,
    }));

    let amountPaidForThisMonth = monthPayments.reduce((s, p) => s + p.amount, 0);

    if (amountPaidForThisMonth < revisedDue) {
      for (const qItem of unassignedQueue) {
        if (qItem.remaining <= 0) continue;
        const needed = revisedDue - amountPaidForThisMonth;
        if (needed <= 0) break;
        const take = Math.min(needed, qItem.remaining);
        if (take > 0) {
          amountPaidForThisMonth += take;
          qItem.remaining -= take;
          const t = qItem.tx;
          monthPayments.push({
            receiptId: String(t.id || t.receiptNo || ''),
            receiptNumber: String(t.receiptNo || t.id || ''),
            amount: take,
            paymentDate: String(t.date || new Date().toISOString()),
            paymentMode: String(t.paymentMode || 'Cash'),
            referenceNo: t.referenceNo || t.reference || '',
            executive: t.collectedBy || '',
            notes: t.description || '',
            monthNumber: m,
          });
        }
      }
    }

    const outstandingDue = Math.max(0, revisedDue - amountPaidForThisMonth);
    const dueDayStartMs = new Date(rowDate.getFullYear(), rowDate.getMonth(), rowDate.getDate(), 0, 0, 0, 0).getTime();
    const dueDayEndMs = new Date(rowDate.getFullYear(), rowDate.getMonth(), rowDate.getDate(), 23, 59, 59, 999).getTime();

    const isPaid = amountPaidForThisMonth >= revisedDue;
    const isPartial = !isPaid && amountPaidForThisMonth > 0;
    const isOverdue = !isPaid && outstandingDue > 0 && todayMs > dueDayEndMs;
    const overdueDays = isOverdue ? Math.max(1, Math.floor((todayDayStartMs - dueDayStartMs) / 86400000)) : 0;

    let rowStatus: DueInstallmentRow['status'] = 'DUE';
    if (isPaid) {
      rowStatus = 'PAID';
      completedMonthsCount++;
    } else if (isOverdue) {
      rowStatus = 'OVERDUE';
      overdueMonthsCount++;
      totalOverdueAmount += outstandingDue;
    } else if (isPartial) {
      rowStatus = 'PARTIALLY_PAID';
      pendingMonthsCount++;
    } else {
      rowStatus = 'DUE';
      pendingMonthsCount++;
    }

    const latestPayment = monthPayments.length > 0 ? monthPayments[monthPayments.length - 1] : null;
    let paidOn: string | undefined;
    let paidDateOnly: string | undefined;
    let paidTimeOnly: string | undefined;
    let paidOnIso: string | undefined;

    if (amountPaidForThisMonth > 0 && latestPayment) {
      const candidatePayDate = latestPayment.paymentDate || latestPayment.createdAt || chit?.paidAt || chit?.verifiedAt;
      paidOnIso = candidatePayDate ? String(candidatePayDate) : undefined;
      let txDateObj = candidatePayDate ? new Date(candidatePayDate) : new Date(NaN);
      if (isNaN(txDateObj.getTime()) && typeof candidatePayDate === 'string') {
        const dmy = candidatePayDate.trim().match(/^(\d{2})[-/](\d{2})[-/](\d{4})/);
        if (dmy) {
          txDateObj = new Date(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1]), 12, 0, 0);
        }
      }
      if (!isNaN(txDateObj.getTime())) {
        paidDateOnly = txDateObj.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
        paidTimeOnly = txDateObj.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true });
        paidOn = `${paidDateOnly} · ${paidTimeOnly}`;
      } else if (candidatePayDate) {
        paidDateOnly = String(candidatePayDate);
        paidOn = String(candidatePayDate);
      }
    }

    schedule.push({
      monthNumber: m,
      monthName,
      dueDate: dueDateFormatted,
      dueDateIso,
      grossDue,
      originalDue,
      interestCharge,
      revisedDue,
      eligiblePayout,
      isCompanyMonth,
      isWithdrawn,
      isDisbursalMonth,
      isPostDisbursalMonth,
      status: rowStatus,
      isPartial,
      isOverdue,
      overdueDays,
      amountPaid: amountPaidForThisMonth,
      outstandingDue,
      paidOn,
      paidOnIso,
      paidDateOnly,
      paidTimeOnly,
      recordCreatedAt: latestPayment?.createdAt,
      transactionId: latestPayment?.receiptNumber || latestPayment?.receiptId,
      paymentMode: latestPayment?.paymentMode,
      receiptNo: latestPayment?.receiptNumber,
      referenceNo: latestPayment?.referenceNo,
      dividend,
      payments: monthPayments,
    });
  }

  const firstUnpaid = schedule.findIndex((r) => r.status !== 'PAID');
  const currentDueMonthIndex = firstUnpaid === -1 ? totalDurationMonths : firstUnpaid + 1;
  const currentMonthRow = schedule[currentDueMonthIndex - 1] || schedule[0];

  let currentEligiblePrizeAmount = 0;
  if (isWithdrawn) {
    currentEligiblePrizeAmount = withdrawnAmount || netDefaultPrize;
  } else if (scheme === 'Fixed' && currentDueMonthIndex === 1) {
    currentEligiblePrizeAmount = schedule[1]?.eligiblePayout || netDefaultPrize;
  } else {
    currentEligiblePrizeAmount = currentMonthRow?.eligiblePayout || netDefaultPrize;
  }

  const totalPaidAmount = matchedPayments.reduce((sum: number, t: any) => sum + (Number(t.amount) || 0), 0);
  const remainingBalanceDue = Math.max(0, totalDueAmount - totalPaidAmount);

  const kpis: FinancialKPIs = {
    chitValue,
    durationMonths: totalDurationMonths,
    foremanCommissionPct,
    foremanCommissionAmount,
    postDrawInterestPct,
    postDrawInterestAmount,
    baseMonthlyDue,
    postDrawMonthlyDue,
    netPrizeOnDisbursal: isWithdrawn ? (withdrawnAmount || netDefaultPrize) : netDefaultPrize,
    currentEligiblePrizeAmount,
    totalPayableWithInterest: totalDueAmount,
    totalAmountPaid: totalPaidAmount,
    remainingBalance: remainingBalanceDue,
    totalOverdueAmount,
    paidInstallmentsCount: completedMonthsCount,
    pendingInstallmentsCount: pendingMonthsCount,
    overdueInstallmentsCount: overdueMonthsCount,
    unpaidInstallmentsCount: totalDurationMonths - completedMonthsCount,
  };

  return {
    customerId,
    customerName,
    mobile,
    chitId: seatChitId || undefined,
    groupId,
    groupName,
    ticketNumber,
    scheme,
    chitValue,
    totalDurationMonths,
    joiningDate: joiningDateIso,
    dueDayOfMonth,
    foremanCommissionPct,
    postDrawInterestPct,
    totalDueAmount,
    totalPaidAmount,
    remainingBalanceDue,
    totalOverdueAmount,
    completedMonthsCount,
    pendingMonthsCount,
    overdueMonthsCount,
    currentDueMonthIndex,
    isWithdrawn,
    disbursalMonthIndex,
    withdrawnAmount: isWithdrawn ? (withdrawnAmount || netDefaultPrize) : undefined,
    withdrawnAt,
    withdrawnRef,
    withdrawnMode,
    currentEligiblePrizeAmount,
    kpis,
    source: 'LOCAL',
    schedule,
  };
};
