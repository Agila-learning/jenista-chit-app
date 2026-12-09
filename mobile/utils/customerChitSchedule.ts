import {
  calculateFixedPlanSchedule,
  calculateAuctionPlanSchedule,
  calculateRegularPlanSchedule,
} from './chitCalculations';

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
  dueDate: string;
  dueDateIso: string;
  grossDue: number;
  originalDue: number;
  interestCharge: number;
  revisedDue: number;
  eligiblePayout: number;
  isCompanyMonth?: boolean;
  isDisbursalMonth?: boolean;
  isPostDisbursalMonth?: boolean;
  isWithdrawn: boolean;
  status: 'PAID' | 'DUE' | 'PARTIALLY_PAID' | 'OVERDUE';
  isPartial?: boolean;
  isOverdue?: boolean;
  overdueDays?: number;
  amountPaid: number;
  outstandingDue: number;
  paidOn?: string;
  paidOnIso?: string;
  paymentMode?: string;
  receiptNo?: string;
  referenceNo?: string;
  transactionId?: string;
  dividend?: number;
  notes?: string;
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
  totalDueAmount: number;
  totalPaidAmount: number;
  remainingBalanceDue: number;
  totalOverdueAmount: number;
  completedMonthsCount: number;
  pendingMonthsCount: number;
  overdueMonthsCount: number;
  currentDueMonthIndex: number;
  isWithdrawn: boolean;
  disbursalMonthIndex: number;
  withdrawnAmount?: number;
  withdrawnAt?: string;
  withdrawnRef?: string;
  withdrawnMode?: string;
  currentEligiblePrizeAmount: number;
  kpis: FinancialKPIs;
  source?: 'BACKEND' | 'LOCAL';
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

export const mapBackendFinancialsToSummary = (data: any): CustomerChitScheduleSummary => {
  const schedule: DueInstallmentRow[] = (Array.isArray(data?.schedule) ? data.schedule : []).map((r: any) => ({
    monthNumber: Number(r.monthNumber),
    monthName: String(r.monthName || `M${r.monthNumber}`),
    dueDate: String(r.dueDate || ''),
    dueDateIso: String(r.dueDateIso || ''),
    grossDue: Number(r.originalDue ?? r.grossDue ?? 0),
    originalDue: Number(r.originalDue ?? r.grossDue ?? 0),
    interestCharge: Number(r.interestCharge ?? 0),
    revisedDue: Number(r.revisedDue ?? 0),
    eligiblePayout: Number(r.eligiblePayout ?? 0),
    isWithdrawn: Boolean(data?.isWithdrawn),
    isDisbursalMonth: Boolean(r.isDisbursalMonth),
    isPostDisbursalMonth: Boolean(r.isPostDisbursalMonth),
    isCompanyMonth: Boolean(r.isCompanyMonth),
    status: (r.status || 'DUE') as DueInstallmentRow['status'],
    isPartial: Boolean(r.isPartial),
    isOverdue: Boolean(r.isOverdue),
    overdueDays: Number(r.overdueDays ?? 0),
    amountPaid: Number(r.amountPaid ?? 0),
    outstandingDue: Number(r.outstandingDue ?? Math.max(0, Number(r.revisedDue ?? 0) - Number(r.amountPaid ?? 0))),
    paidOn: r.paidOn,
    paidOnIso: r.paidOnIso,
    paymentMode: r.paymentMode,
    receiptNo: r.receiptNo,
    referenceNo: r.referenceNo,
    transactionId: r.transactionId,
    dividend: Number(r.dividend ?? 0),
    notes: r.notes,
    payments: Array.isArray(r.payments) ? r.payments : [],
  }));

  const kpis: FinancialKPIs = data?.kpis || {
    chitValue: Number(data?.chitValue || 100000),
    durationMonths: Number(data?.totalDurationMonths || 20),
    foremanCommissionPct: Number(data?.foremanCommissionPct ?? 5),
    foremanCommissionAmount: Math.round(Number(data?.chitValue || 100000) * 0.05),
    postDrawInterestPct: Number(data?.postDrawInterestPct ?? 1),
    postDrawInterestAmount: Math.round(Number(data?.chitValue || 100000) * 0.01),
    baseMonthlyDue: Number(data?.baseMonthlyDue || 5000),
    postDrawMonthlyDue: Number(data?.postDrawMonthlyDue || 6000),
    netPrizeOnDisbursal: Number(data?.netPrizeOnDisbursal || 95000),
    currentEligiblePrizeAmount: Number(data?.currentEligiblePrizeAmount || 95000),
    totalPayableWithInterest: Number(data?.totalDueAmount || 0),
    totalAmountPaid: Number(data?.totalPaidAmount || 0),
    remainingBalance: Number(data?.remainingBalanceDue || 0),
    totalOverdueAmount: Number(data?.totalOverdueAmount || 0),
    paidInstallmentsCount: Number(data?.completedMonthsCount || 0),
    pendingInstallmentsCount: Number(data?.pendingMonthsCount || 0),
    overdueInstallmentsCount: Number(data?.overdueMonthsCount || 0),
    unpaidInstallmentsCount: Number(data?.pendingMonthsCount || 0) + Number(data?.overdueMonthsCount || 0),
  };

  return {
    customerId: String(data?.customerId || ''),
    customerMongoId: data?.customerMongoId,
    customerName: String(data?.customerName || 'Customer'),
    mobile: String(data?.mobile || '—'),
    chitId: data?.chitId,
    subscriptionId: data?.subscriptionId,
    groupId: String(data?.groupId || ''),
    groupName: String(data?.groupName || data?.groupId || ''),
    ticketNumber: String(data?.ticketNumber || '1'),
    scheme: (data?.scheme || 'Regular') as 'Regular' | 'Fixed' | 'Auction',
    chitValue: Number(data?.chitValue || 100000),
    totalDurationMonths: Number(data?.totalDurationMonths || 20),
    joiningDate: String(data?.joiningDate || ''),
    dueDayOfMonth: Number(data?.dueDayOfMonth || 15),
    foremanCommissionPct: kpis.foremanCommissionPct,
    postDrawInterestPct: kpis.postDrawInterestPct,
    totalDueAmount: kpis.totalPayableWithInterest,
    totalPaidAmount: kpis.totalAmountPaid,
    remainingBalanceDue: kpis.remainingBalance,
    totalOverdueAmount: kpis.totalOverdueAmount,
    completedMonthsCount: kpis.paidInstallmentsCount,
    pendingMonthsCount: kpis.pendingInstallmentsCount,
    overdueMonthsCount: kpis.overdueInstallmentsCount,
    currentDueMonthIndex: Number(data?.currentDueMonthIndex || 1),
    isWithdrawn: Boolean(data?.isWithdrawn),
    disbursalMonthIndex: Number(data?.disbursalMonthIndex || 0),
    withdrawnAmount: data?.withdrawnAmount,
    withdrawnAt: data?.withdrawnAt,
    withdrawnRef: data?.withdrawnRef,
    withdrawnMode: data?.withdrawnMode,
    currentEligiblePrizeAmount: kpis.currentEligiblePrizeAmount,
    kpis,
    source: 'BACKEND',
    schedule,
  };
};

export const buildCustomerChitSchedule = (params: {
  customer: any;
  chit: any;
  group?: any;
  ledgerTransactions?: any[];
  asOfDate?: Date;
}): CustomerChitScheduleSummary => {
  const { customer, chit, group, ledgerTransactions = [] } = params;
  const now = params.asOfDate || new Date();

  const customerId = String(customer?.id || customer?.customerCode || customer?.mongoId || 'CUST');
  const customerName = String(customer?.name || customer?.fullName || 'Customer');
  const mobile = String(customer?.mobile || customer?.phone || '—');

  const groupId = String(chit?.groupId || group?.id || group?.code || 'GROUP');
  const groupName = String(chit?.groupName || group?.name || groupId);
  const ticketNumber = String(chit?.ticketNumber || '1');
  const seatChitId = String(chit?.chitId || chit?.id || '').trim();
  const isRealChit = Boolean(
    seatChitId &&
      !seatChitId.startsWith('MEM-') &&
      seatChitId !== customerId &&
      !/^\+?\d{10,13}$/.test(seatChitId)
  );

  const chitValue = Number(chit?.chitValue || chit?.amount || group?.chitValue || group?.value || 100000);
  const totalDurationMonths = Math.max(
    1,
    Number(chit?.durationMonths || chit?.duration || chit?.months || group?.durationMonths || group?.duration || group?.months || 20)
  );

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

  const isWithdrawn = Boolean(chit?.isWithdrawn || chit?.withdrawn || chit?.status === 'Withdrawn');
  const withdrawnAmount = chit?.withdrawnAmount ? Number(chit.withdrawnAmount) : undefined;
  const withdrawnAt = chit?.withdrawnAt || chit?.disbursedAt;
  const withdrawnRef = chit?.payoutRef || chit?.withdrawnRef;
  const withdrawnMode = chit?.withdrawnMode || chit?.payoutMode;

  const joiningDate =
    chit?.joiningDate ||
    chit?.joinedDate ||
    chit?.createdAt ||
    group?.startDate ||
    new Date().toISOString().split('T')[0];

  const startDate = new Date(joiningDate);
  if (isNaN(startDate.getTime())) startDate.setTime(Date.now());

  let dueDayOfMonth = Number(group?.dueDayOfMonth || group?.dueDay || chit?.dueDayOfMonth || chit?.dueDay || 15);
  dueDayOfMonth = Math.max(1, Math.min(28, dueDayOfMonth));
  let firstDueYear: number | null = null;
  let firstDueMonth: number | null = null;
  let firstDueDay = dueDayOfMonth;

  const explicitDueDate =
    chit?.firstDueDate ||
    chit?.dueDate ||
    chit?.startMonth ||
    chit?.startingMonth ||
    group?.startMonth ||
    group?.startingMonth ||
    group?.firstDueDate ||
    group?.startDate;

  if (explicitDueDate) {
    const rawStr = String(explicitDueDate).trim();
    const ym = rawStr.match(/^(\d{4})-(\d{2})$/);
    const dmy = rawStr.match(/^(\d{2})[-/](\d{2})[-/](\d{4})$/);
    if (dmy) {
      firstDueYear = parseInt(dmy[3], 10);
      firstDueMonth = parseInt(dmy[2], 10) - 1;
      firstDueDay = Math.max(1, Math.min(28, parseInt(dmy[1], 10) || dueDayOfMonth));
      dueDayOfMonth = firstDueDay;
    } else if (ym) {
      firstDueYear = parseInt(ym[1], 10);
      firstDueMonth = parseInt(ym[2], 10) - 1;
      firstDueDay = dueDayOfMonth;
    } else {
      const parsedDue = new Date(rawStr);
      if (!isNaN(parsedDue.getTime())) {
        firstDueYear = parsedDue.getFullYear();
        firstDueMonth = parsedDue.getMonth();
        firstDueDay = Math.max(1, Math.min(28, parsedDue.getDate() || dueDayOfMonth));
        dueDayOfMonth = firstDueDay;
      }
    }
  }

  let disbursalMonthIndex = 0;
  if (isWithdrawn) {
    if (chit?.disbursedMonth && Number(chit.disbursedMonth) >= 1 && Number(chit.disbursedMonth) <= totalDurationMonths) {
      disbursalMonthIndex = Number(chit.disbursedMonth);
    } else if (withdrawnAt) {
      const wDate = new Date(withdrawnAt);
      const baseYear = firstDueYear ?? startDate.getFullYear();
      const baseMonth0 = firstDueMonth ?? startDate.getMonth();
      const diff = (wDate.getFullYear() - baseYear) * 12 + (wDate.getMonth() - baseMonth0) + 1;
      disbursalMonthIndex = Math.max(1, Math.min(totalDurationMonths, diff));
    } else {
      disbursalMonthIndex = 2;
    }
  }

  const fixedDetails = scheme === 'Fixed' ? calculateFixedPlanSchedule(chitValue, totalDurationMonths) : null;
  const regDetails = scheme === 'Regular' ? calculateRegularPlanSchedule(chitValue, totalDurationMonths) : null;
  const auctionDetails = scheme === 'Auction' ? calculateAuctionPlanSchedule(chitValue, totalDurationMonths) : null;

  const calculatedRows = Array.from({ length: totalDurationMonths }, (_, i) => {
    const m = i + 1;
    const isCompanyMonth = m === 1;
    const isDisbursalMonth = isWithdrawn && disbursalMonthIndex === m;
    const isPostDisbursalMonth = isWithdrawn && disbursalMonthIndex > 0 && m > disbursalMonthIndex;

    let originalDue = baseMonthlyDue;
    let eligiblePayout = netDefaultPrize;
    let dividend = 0;

    if (scheme === 'Fixed' && fixedDetails) {
      const r = fixedDetails.schedule[i];
      if (r) {
        originalDue = configuredMonthly > 0 ? configuredMonthly : r.due;
        eligiblePayout = isCompanyMonth ? 0 : r.payout;
      }
    } else if (scheme === 'Regular' && regDetails) {
      const r = regDetails.schedule[i];
      if (r) {
        originalDue = isPostDisbursalMonth ? defaultBaseDue : r.due;
        eligiblePayout = isCompanyMonth ? 0 : (r.payment || netDefaultPrize);
        dividend = r.dividend || 0;
      }
    } else if (scheme === 'Auction' && auctionDetails) {
      const r = auctionDetails.schedule[i];
      if (r) {
        originalDue = isPostDisbursalMonth ? defaultBaseDue : (r.netDue || defaultBaseDue);
        eligiblePayout = isCompanyMonth ? 0 : (r.payout || netDefaultPrize);
        dividend = r.dividend || 0;
      }
    }

    const interestCharge = isPostDisbursalMonth ? postDrawInterestAmount : 0;
    const revisedDue = originalDue + interestCharge;

    return {
      monthNumber: m,
      grossDue: originalDue,
      originalDue,
      interestCharge,
      revisedDue,
      eligiblePayout,
      dividend,
      isCompanyMonth,
      isDisbursalMonth,
      isPostDisbursalMonth,
    };
  });

  const normPhone10 = (p: any) => {
    const d = String(p || '').replace(/\D/g, '');
    return d.length >= 10 ? d.slice(-10) : d;
  };
  const normTkt = (t: any) =>
    String(t || '').replace(/^#+/, '').replace(/[^0-9]/g, '').replace(/^0+/, '') ||
    String(t || '').replace(/^#+/, '').trim().toLowerCase();

  const cPhone10 = normPhone10(mobile);
  const custIdSet = new Set(
    [customerId, customer?.id, customer?.customerCode, customer?.mongoId]
      .filter(Boolean)
      .map((v) => String(v).trim().toLowerCase())
  );
  const gIdLower = groupId.toLowerCase().trim();
  const gNameLower = groupName.toLowerCase().trim();
  const chTktNorm = normTkt(ticketNumber);
  const chSchemeLower = String(scheme).toLowerCase().trim();

  const relevantCredits = ledgerTransactions
    .filter((tx: any) => {
      if (tx.status && ['VOIDED', 'REJECTED', 'CANCELLED', 'DELETED'].includes(String(tx.status).toUpperCase())) {
        return false;
      }
      if (tx.type !== 'CREDIT' && tx.category !== 'INSTALLMENT' && !tx.receiptNo) return false;
      const ref = String(tx.reference || '').toLowerCase();
      const desc = String(tx.description || '').toLowerCase();
      const txPhone10 = normPhone10(tx.mobileNumber || tx.mobile || tx.phone);
      const txCustId = String(tx.customerId || '').trim().toLowerCase();

      let matchesCust =
        (txCustId && custIdSet.has(txCustId)) ||
        (cPhone10 && txPhone10 && txPhone10 === cPhone10) ||
        (cPhone10 && (ref.includes(cPhone10) || desc.includes(cPhone10)));
      if (!matchesCust) {
        for (const cid of custIdSet) {
          if (cid.length >= 4 && (ref.includes(cid) || desc.includes(cid))) {
            matchesCust = true;
            break;
          }
        }
      }
      if (!matchesCust) return false;

      const txChitId = String(tx.chitId || '').trim();
      const txHasRealChit = Boolean(txChitId && !txChitId.startsWith('MEM-') && !/^\+?\d{10,13}$/.test(txChitId));
      if (isRealChit && txHasRealChit) {
        return txChitId === seatChitId;
      }

      const txGId = String(tx.groupId || '').toLowerCase().trim();
      const txGName = String(tx.groupName || tx.chitGroup || '').toLowerCase().trim();
      const matchesGroup =
        (!gIdLower && !gNameLower) ||
        (gIdLower && (txGId === gIdLower || txGName === gIdLower || ref.includes(gIdLower) || desc.includes(gIdLower))) ||
        (gNameLower && (txGId === gNameLower || txGName === gNameLower || ref.includes(gNameLower) || desc.includes(gNameLower)));
      if (!matchesGroup) return false;

      const txTkt = tx.ticketNumber ? normTkt(tx.ticketNumber) : '';
      if (chTktNorm && txTkt && txTkt !== chTktNorm) return false;
      if (chTktNorm && !txTkt && !txHasRealChit) return false;
      if (tx.scheme && chSchemeLower && String(tx.scheme).toLowerCase().trim() !== chSchemeLower) return false;
      return true;
    })
    .sort((a: any, b: any) => new Date(a.date || a.receiptDate || 0).getTime() - new Date(b.date || b.receiptDate || 0).getTime());

  const monthSpecificPaymentsMap: Record<number, any[]> = {};
  const unassignedPayments: any[] = [];

  relevantCredits.forEach((t: any) => {
    const targetM = extractStrictMonthNumber(t, totalDurationMonths);
    if (targetM !== null) {
      if (!monthSpecificPaymentsMap[targetM]) monthSpecificPaymentsMap[targetM] = [];
      monthSpecificPaymentsMap[targetM].push(t);
    } else {
      unassignedPayments.push(t);
    }
  });

  let totalPaidInLedger = relevantCredits.reduce((s, tx) => s + Number(tx.amount || 0), 0);
  if (totalPaidInLedger === 0 && chit?.totalPaid && relevantCredits.length === 0) {
    totalPaidInLedger = Number(chit.totalPaid);
  }
  let remainingUnassignedPool = unassignedPayments.reduce((s, tx) => s + Number(tx.amount || 0), 0);
  if (
    totalPaidInLedger > 0 &&
    relevantCredits.length === 0 &&
    remainingUnassignedPool === 0 &&
    Object.keys(monthSpecificPaymentsMap).length === 0
  ) {
    remainingUnassignedPool = totalPaidInLedger;
  }

  let completedMonthsCount = 0;
  let pendingMonthsCount = 0;
  let overdueMonthsCount = 0;
  let totalOverdueAmount = 0;
  let firstUnpaidIndex = -1;

  const scheduleRows: DueInstallmentRow[] = calculatedRows.map((item, idx) => {
    const m = item.monthNumber;
    const baseYear = firstDueYear ?? startDate.getFullYear();
    const baseMonth0 = firstDueMonth ?? startDate.getMonth();
    const targetDay = firstDueYear !== null ? firstDueDay : dueDayOfMonth;
    const probe = new Date(baseYear, baseMonth0 + idx, 1);
    const lastDay = new Date(probe.getFullYear(), probe.getMonth() + 1, 0).getDate();
    const dateObj = new Date(probe.getFullYear(), probe.getMonth(), Math.min(targetDay, lastDay));

    const dueDateIso = `${dateObj.getFullYear()}-${String(dateObj.getMonth() + 1).padStart(2, '0')}-${String(dateObj.getDate()).padStart(2, '0')}`;
    const dueDate = dateObj.toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
    const monthName = dateObj.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });

    const specificTxs = monthSpecificPaymentsMap[m] || [];
    let amountPaid = specificTxs.reduce((sum: number, t: any) => sum + (Number(t.amount) || 0), 0);
    const payments: MonthPaymentRecord[] = specificTxs.map((t: any) => ({
      receiptId: String(t._id || t.id || t.receiptNo || ''),
      receiptNumber: String(t.receiptNo || t.receiptNumber || t.id || ''),
      amount: Number(t.amount || 0),
      paymentDate: String(t.receiptDate || t.date || ''),
      paymentMode: String(t.paymentMode || t.paymentMethod || 'CASH'),
      referenceNo: t.referenceNo || t.reference || undefined,
      executive: t.collectedBy || t.executive || undefined,
      notes: t.notes || t.description || undefined,
      createdAt: t.createdAt || undefined,
      monthNumber: m,
    }));

    if (amountPaid < item.revisedDue && remainingUnassignedPool > 0) {
      const needed = item.revisedDue - amountPaid;
      const take = Math.min(needed, remainingUnassignedPool);
      amountPaid += take;
      remainingUnassignedPool -= take;
    }

    const outstandingDue = Math.max(0, item.revisedDue - amountPaid);
    const dueDayEnd = new Date(dateObj.getFullYear(), dateObj.getMonth(), dateObj.getDate(), 23, 59, 59, 999);
    const isPastDueDate = now.getTime() > dueDayEnd.getTime();
    const isPartial = amountPaid > 0 && outstandingDue > 0;
    const isOverdue = outstandingDue > 0 && isPastDueDate;
    const overdueDays = isOverdue ? Math.max(1, Math.floor((now.getTime() - dueDayEnd.getTime()) / (1000 * 60 * 60 * 24)) + 1) : 0;

    let status: 'PAID' | 'DUE' | 'PARTIALLY_PAID' | 'OVERDUE' = 'DUE';
    if (outstandingDue <= 0) {
      status = 'PAID';
      completedMonthsCount++;
    } else if (isPastDueDate) {
      status = 'OVERDUE';
      overdueMonthsCount++;
      totalOverdueAmount += outstandingDue;
      if (firstUnpaidIndex === -1) firstUnpaidIndex = item.monthNumber;
    } else if (amountPaid > 0) {
      status = 'PARTIALLY_PAID';
      pendingMonthsCount++;
      if (firstUnpaidIndex === -1) firstUnpaidIndex = item.monthNumber;
    } else {
      status = 'DUE';
      pendingMonthsCount++;
      if (firstUnpaidIndex === -1) firstUnpaidIndex = item.monthNumber;
    }

    const latestTx = specificTxs.length > 0 ? specificTxs[specificTxs.length - 1] : null;
    let paidOn: string | undefined;
    let paidOnIso: string | undefined;
    let paymentMode: string | undefined;
    let receiptNo: string | undefined;
    let referenceNo: string | undefined;
    let transactionId: string | undefined;

    const parseFlexiblePaidDate = (rawVal: any): Date | null => {
      if (!rawVal) return null;
      const str = String(rawVal).trim();
      const dmMatch = str.match(/^(\d{2})-(\d{2})-(\d{4})$/);
      if (dmMatch) {
        return new Date(Number(dmMatch[3]), Number(dmMatch[2]) - 1, Number(dmMatch[1]));
      }
      const d = new Date(str);
      return isNaN(d.getTime()) ? null : d;
    };

    if (amountPaid > 0 && latestTx) {
      paidOnIso = latestTx.paymentDate || latestTx.date || latestTx.receiptDate || latestTx.createdAt || chit?.paidAt || chit?.verifiedAt;
      transactionId = latestTx.id || latestTx._id;
      receiptNo = latestTx.receiptNo || latestTx.receiptNumber || latestTx.id;
      paymentMode = latestTx.paymentMode || latestTx.paymentMethod;
      referenceNo = latestTx.referenceNo || latestTx.referenceNumber || latestTx.reference;
      const txD = parseFlexiblePaidDate(paidOnIso);
      if (txD) {
        paidOn = txD.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
      }
    } else if (amountPaid > 0 && (chit?.paidAt || chit?.verifiedAt || chit?.lastPaidDate)) {
      paidOnIso = chit?.paidAt || chit?.verifiedAt || chit?.lastPaidDate;
      const fbD = parseFlexiblePaidDate(paidOnIso);
      if (fbD) {
        paidOn = fbD.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
      }
    }

    return {
      monthNumber: item.monthNumber,
      monthName,
      dueDate,
      dueDateIso,
      grossDue: item.grossDue,
      originalDue: item.originalDue,
      interestCharge: item.interestCharge,
      revisedDue: item.revisedDue,
      eligiblePayout: item.eligiblePayout,
      isWithdrawn,
      isDisbursalMonth: item.isDisbursalMonth,
      isPostDisbursalMonth: item.isPostDisbursalMonth,
      isCompanyMonth: item.isCompanyMonth,
      status,
      isPartial,
      isOverdue,
      overdueDays,
      amountPaid,
      outstandingDue,
      paidOn,
      paidOnIso,
      paymentMode,
      receiptNo,
      referenceNo,
      transactionId,
      dividend: item.dividend,
      payments,
    };
  });

  const totalDueAmount = scheduleRows.reduce((sum, r) => sum + r.revisedDue, 0);
  const totalPaidAmount = relevantCredits.length > 0
    ? relevantCredits.reduce((s, r) => s + Number(r.amount || 0), 0)
    : scheduleRows.reduce((sum, r) => sum + r.amountPaid, 0);
  const remainingBalanceDue = Math.max(0, totalDueAmount - totalPaidAmount);
  const currentDueMonthIndex = firstUnpaidIndex === -1 ? totalDurationMonths : firstUnpaidIndex;

  const currentMonthRow = scheduleRows.find((r) => r.monthNumber === currentDueMonthIndex);
  const currentEligiblePrizeAmount = currentMonthRow ? currentMonthRow.eligiblePayout : netDefaultPrize;

  const kpis: FinancialKPIs = {
    chitValue,
    durationMonths: totalDurationMonths,
    foremanCommissionPct,
    foremanCommissionAmount,
    postDrawInterestPct,
    postDrawInterestAmount,
    baseMonthlyDue,
    postDrawMonthlyDue,
    netPrizeOnDisbursal: netDefaultPrize,
    currentEligiblePrizeAmount,
    totalPayableWithInterest: totalDueAmount,
    totalAmountPaid: totalPaidAmount,
    remainingBalance: remainingBalanceDue,
    totalOverdueAmount,
    paidInstallmentsCount: completedMonthsCount,
    pendingInstallmentsCount: pendingMonthsCount,
    overdueInstallmentsCount: overdueMonthsCount,
    unpaidInstallmentsCount: pendingMonthsCount + overdueMonthsCount,
  };

  return {
    customerId,
    customerName,
    mobile,
    chitId: isRealChit ? seatChitId : undefined,
    groupId,
    groupName,
    ticketNumber,
    scheme,
    chitValue,
    totalDurationMonths,
    joiningDate,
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
    withdrawnAmount,
    withdrawnAt,
    withdrawnRef,
    withdrawnMode,
    currentEligiblePrizeAmount,
    kpis,
    source: 'LOCAL',
    schedule: scheduleRows,
  };
};
