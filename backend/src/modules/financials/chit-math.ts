export interface MonthPaymentItem {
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

export interface ComputedInstallmentRow {
  monthNumber: number;
  monthName: string;
  dueDate: string;
  dueDateIso: string;
  grossDue: number;
  originalDue: number;
  interestCharge: number;
  revisedDue: number;
  eligiblePayout: number;
  isCompanyMonth: boolean;
  isWithdrawn: boolean;
  isDisbursalMonth: boolean;
  isPostDisbursalMonth: boolean;
  status: 'PAID' | 'DUE' | 'PARTIALLY_PAID' | 'OVERDUE';
  isPartial: boolean;
  isOverdue: boolean;
  overdueDays: number;
  amountPaid: number;
  outstandingDue: number;
  paidOn?: string;
  paidOnIso?: string;
  paidDateOnly?: string;
  paidTimeOnly?: string;
  paymentMode?: string;
  receiptNo?: string;
  referenceNo?: string;
  transactionId?: string;
  dividend?: number;
  payments: MonthPaymentItem[];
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

export interface ComputedChitFinancials {
  customerId: string;
  customerMongoId?: string;
  customerName: string;
  mobile: string;
  chitId: string;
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
  isWithdrawn: boolean;
  disbursalMonthIndex: number;
  withdrawnAmount?: number;
  withdrawnAt?: string;
  withdrawnRef?: string;
  withdrawnMode?: string;
  totalDueAmount: number;
  totalPaidAmount: number;
  remainingBalanceDue: number;
  totalOverdueAmount: number;
  completedMonthsCount: number;
  pendingMonthsCount: number;
  overdueMonthsCount: number;
  currentDueMonthIndex: number;
  currentEligiblePrizeAmount: number;
  kpis: FinancialKPIs;
  schedule: ComputedInstallmentRow[];
}

const regularRatioMatrix: { month: number; duePct: number; paymentPct: number; isCompany?: boolean }[] = [
  { month: 1, duePct: 0.05, paymentPct: 0, isCompany: true },
  { month: 2, duePct: 0.0375, paymentPct: 0.7 },
  { month: 3, duePct: 0.0375, paymentPct: 0.7 },
  { month: 4, duePct: 0.0375, paymentPct: 0.7 },
  { month: 5, duePct: 0.0375, paymentPct: 0.7 },
  { month: 6, duePct: 0.0375, paymentPct: 0.7 },
  { month: 7, duePct: 0.0375, paymentPct: 0.7 },
  { month: 8, duePct: 0.0375, paymentPct: 0.7 },
  { month: 9, duePct: 0.0385, paymentPct: 0.72 },
  { month: 10, duePct: 0.0395, paymentPct: 0.74 },
  { month: 11, duePct: 0.0405, paymentPct: 0.76 },
  { month: 12, duePct: 0.0415, paymentPct: 0.78 },
  { month: 13, duePct: 0.0425, paymentPct: 0.8 },
  { month: 14, duePct: 0.0435, paymentPct: 0.82 },
  { month: 15, duePct: 0.045, paymentPct: 0.85 },
  { month: 16, duePct: 0.046, paymentPct: 0.87 },
  { month: 17, duePct: 0.047, paymentPct: 0.89 },
  { month: 18, duePct: 0.048, paymentPct: 0.91 },
  { month: 19, duePct: 0.049, paymentPct: 0.93 },
  { month: 20, duePct: 0.05, paymentPct: 0.95 },
];

const defaultAuctionDiscountSchedule = [
  5, 30, 28, 26, 24, 22, 20, 18, 16, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5,
];

export const normalizePhone10 = (v: any): string => {
  const digits = String(v || '').replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : digits;
};

export const normalizeTicket = (v: any): string => {
  const raw = String(v ?? '').trim();
  if (!raw) return '';
  const digits = raw.replace(/[^0-9]/g, '').replace(/^0+/, '');
  return digits || raw.replace(/^#+/, '').trim().toLowerCase();
};

export const isRealChitId = (candidate: any, customerId?: any, phone?: any): boolean => {
  const c = String(candidate || '').trim();
  if (!c) return false;
  if (c.startsWith('MEM-')) return false;
  if (/^\+?\d{10,13}$/.test(c)) return false;
  const cust = String(customerId || '').trim();
  const ph10 = normalizePhone10(phone);
  if (cust && c === cust) return false;
  if (ph10 && normalizePhone10(c) === ph10) return false;
  return true;
};

export const resolveScheme = (
  chitScheme?: any,
  customerScheme?: any,
  groupScheme?: any,
  groupName?: any
): 'Regular' | 'Fixed' | 'Auction' => {
  const direct = String(chitScheme || customerScheme || '').toUpperCase();
  if (direct.includes('FIX')) return 'Fixed';
  if (direct.includes('REG')) return 'Regular';
  if (direct.includes('AUC')) return 'Auction';
  const hint = `${groupScheme || ''} ${groupName || ''}`.toUpperCase();
  if (hint.includes('FIX')) return 'Fixed';
  if (hint.includes('AUC')) return 'Auction';
  return 'Regular';
};

/**
 * Extracts explicit month number strictly using numeric fields or word-boundary "Month N".
 * Avoids substring collision where "Month 10" used to match "Month 1".
 */
export const extractMonthNumberFromReceipt = (tx: any, totalDurationMonths: number): number | null => {
  const direct = Number(tx?.monthNum ?? tx?.monthNumber ?? tx?.month ?? 0);
  if (Number.isInteger(direct) && direct >= 1 && direct <= totalDurationMonths) {
    return direct;
  }
  const text = `${tx?.description || ''} ${tx?.remarks || ''} ${tx?.reference || ''}`;
  const match = text.match(/\bMonth\s+#?(\d+)\b/i);
  if (match && match[1]) {
    const num = parseInt(match[1], 10);
    if (num >= 1 && num <= totalDurationMonths) return num;
  }
  return null;
};

export const parseStartYearMonthDay = (params: {
  firstDueDate?: any;
  startMonth?: any;
  joiningDate?: any;
  groupFirstDueDate?: any;
  groupStartMonth?: any;
  groupStartDate?: any;
  dueDayOfMonth?: any;
}): { year: number; month0: number; day: number; joiningIso: string } => {
  const fallbackJoin = params.joiningDate ? new Date(params.joiningDate) : new Date();
  const validJoin = isNaN(fallbackJoin.getTime()) ? new Date() : fallbackJoin;
  const defaultDay = Math.max(1, Math.min(28, Number(params.dueDayOfMonth || 15)));

  const candidates = [
    params.firstDueDate,
    params.startMonth,
    params.groupStartMonth,
    params.groupFirstDueDate,
    params.groupStartDate,
  ].filter(Boolean);

  for (const raw of candidates) {
    const s = String(raw).trim();
    const ym = s.match(/^(\d{4})-(\d{1,2})$/);
    if (ym) {
      return {
        year: parseInt(ym[1], 10),
        month0: parseInt(ym[2], 10) - 1,
        day: defaultDay,
        joiningIso: validJoin.toISOString(),
      };
    }
    const dmy = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
    if (dmy) {
      return {
        year: parseInt(dmy[3], 10),
        month0: parseInt(dmy[2], 10) - 1,
        day: parseInt(dmy[1], 10),
        joiningIso: validJoin.toISOString(),
      };
    }
    const ymd = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (ymd) {
      return {
        year: parseInt(ymd[1], 10),
        month0: parseInt(ymd[2], 10) - 1,
        day: parseInt(ymd[3], 10),
        joiningIso: validJoin.toISOString(),
      };
    }
    const parsed = new Date(s);
    if (!isNaN(parsed.getTime())) {
      return {
        year: parsed.getFullYear(),
        month0: parsed.getMonth(),
        day: parsed.getDate(),
        joiningIso: validJoin.toISOString(),
      };
    }
  }

  return {
    year: validJoin.getFullYear(),
    month0: validJoin.getMonth(),
    day: defaultDay,
    joiningIso: validJoin.toISOString(),
  };
};

export const buildLocalDateClamped = (year: number, month0: number, day: number): Date => {
  const probe = new Date(year, month0, 1);
  const lastDay = new Date(probe.getFullYear(), probe.getMonth() + 1, 0).getDate();
  return new Date(probe.getFullYear(), probe.getMonth(), Math.min(day, lastDay));
};

export const formatYmdLocal = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export const computeChitFinancials = (params: {
  customer: any;
  chit: any;
  group?: any;
  planConfig?: any;
  receipts: any[];
  withdrawalRequest?: any;
  auctionCycles?: Record<number, { discountPct?: number; bidAmount?: number }>;
  asOfDate?: Date;
}): ComputedChitFinancials => {
  const { customer, chit, group, planConfig, withdrawalRequest, auctionCycles } = params;
  const asOf = params.asOfDate || new Date();

  const customerId = String(customer?.customerCode || customer?.id || customer?._id || 'CUST');
  const customerMongoId = customer?._id ? String(customer._id) : undefined;
  const customerName = String(customer?.fullName || customer?.name || 'Customer');
  const mobile = String(customer?.phone || customer?.mobile || '—');

  const groupId = String(chit?.groupId || group?.groupCode || group?.id || 'GROUP');
  const groupName = String(chit?.groupName || group?.groupName || group?.name || groupId);
  const ticketNumber = String(chit?.ticketNumber || '1');
  const chitId = String(chit?.chitId || chit?.id || `${groupId}#${ticketNumber}`);
  const subscriptionId = chit?._id ? String(chit._id) : (chit?.subscriptionId ? String(chit.subscriptionId) : undefined);

  const scheme = resolveScheme(chit?.scheme, customer?.scheme, group?.planType || group?.scheme, groupName);
  const chitValue = Number(chit?.chitValue || chit?.amount || group?.chitValue || group?.value || 100000);
  const totalDurationMonths = Math.max(
    1,
    Number(chit?.durationMonths || chit?.duration || chit?.months || group?.durationMonths || group?.duration || 20)
  );

  // Configurable agreement percentages (default 5% foreman commission, 1% post-draw interest)
  const foremanCommissionPct = Number(
    chit?.foremanCommissionPct ??
      planConfig?.foremanCommissionPct ??
      group?.planSnapshot?.foremanCommissionPct ??
      group?.planSnapshot?.commissionRule?.value ??
      5
  );
  const postDrawInterestPct = Number(
    chit?.postDrawInterestPct ??
      planConfig?.postDrawInterestPct ??
      group?.planSnapshot?.postDrawInterestPct ??
      1
  );

  const defaultBaseDue = Math.round(chitValue / totalDurationMonths);
  const configuredMonthly = Number(chit?.monthlyInstallment || group?.monthlyInstallment || 0);
  const baseMonthlyDue =
    configuredMonthly > 0 && (scheme === 'Fixed' || chit?.useConfiguredInstallment)
      ? configuredMonthly
      : defaultBaseDue;

  const foremanCommissionAmount = Math.round(chitValue * (foremanCommissionPct / 100));
  const netDefaultPrize = Math.max(0, chitValue - foremanCommissionAmount);
  const postDrawInterestAmount = Math.round(chitValue * (postDrawInterestPct / 100));
  const postDrawMonthlyDue = baseMonthlyDue + postDrawInterestAmount;

  const startInfo = parseStartYearMonthDay({
    firstDueDate: chit?.firstDueDate || chit?.dueDate,
    startMonth: chit?.startMonth || chit?.startingMonth,
    joiningDate: chit?.joiningDate || chit?.createdAt,
    groupFirstDueDate: group?.firstDueDate,
    groupStartMonth: group?.startMonth || group?.startingMonth,
    groupStartDate: group?.startDate,
    dueDayOfMonth: chit?.dueDayOfMonth ?? group?.planSnapshot?.dueDayOfMonth ?? 15,
  });

  // Withdrawal & Disbursal effective month (extra charge begins from m > disbursalMonthIndex)
  const wDisbursed = withdrawalRequest && ['DISBURSED', 'APPROVED'].includes(String(withdrawalRequest.status || '').toUpperCase());
  const isWithdrawn = Boolean(chit?.isWithdrawn || chit?.status === 'Withdrawn' || wDisbursed);
  const withdrawnAtRaw = chit?.withdrawnAt || chit?.disbursedAt || withdrawalRequest?.disbursedAt || withdrawalRequest?.requestedAt;
  const withdrawnAmount = Number(chit?.withdrawnAmount || withdrawalRequest?.disbursedAmount || withdrawalRequest?.eligibleAmount || 0);
  const withdrawnRef = chit?.withdrawnRef || chit?.payoutRef || withdrawalRequest?.disbursedRef;
  const withdrawnMode = chit?.withdrawnMode || chit?.payoutMode || withdrawalRequest?.disbursedMode || withdrawalRequest?.payoutMethod;

  let disbursalMonthIndex = 0;
  if (isWithdrawn) {
    const explicitMonth = Number(
      chit?.disbursedMonth || chit?.withdrawnMonth || withdrawalRequest?.disbursedMonth || withdrawalRequest?.monthNumber || 0
    );
    if (explicitMonth >= 1 && explicitMonth <= totalDurationMonths) {
      disbursalMonthIndex = explicitMonth;
    } else if (withdrawnAtRaw) {
      const wDate = new Date(withdrawnAtRaw);
      if (!isNaN(wDate.getTime())) {
        const diffMonths =
          (wDate.getFullYear() - startInfo.year) * 12 +
          (wDate.getMonth() - startInfo.month0) +
          1;
        disbursalMonthIndex = Math.max(1, Math.min(totalDurationMonths, diffMonths));
      } else {
        disbursalMonthIndex = 1;
      }
    } else {
      disbursalMonthIndex = 1;
    }
  }

  // Filter active receipts chronologically
  const activeReceipts = (params.receipts || [])
    .filter((r) => String(r?.status || 'ACTIVE').toUpperCase() !== 'CANCELLED' && Number(r?.amount || 0) > 0)
    .sort((a, b) => {
      const ta = new Date(a.receiptDate || a.date || a.createdAt || 0).getTime();
      const tb = new Date(b.receiptDate || b.date || b.createdAt || 0).getTime();
      return ta - tb;
    });

  const monthSpecificMap: Record<number, any[]> = {};
  const unassignedList: any[] = [];

  activeReceipts.forEach((r) => {
    const targetM = extractMonthNumberFromReceipt(r, totalDurationMonths);
    if (targetM !== null) {
      if (!monthSpecificMap[targetM]) monthSpecificMap[targetM] = [];
      monthSpecificMap[targetM].push(r);
    } else {
      unassignedList.push(r);
    }
  });

  // Track unassigned balances sequentially without losing source receipt provenance
  const unassignedQueue = unassignedList.map((r) => ({
    receipt: r,
    remaining: Number(r.amount || 0),
  }));

  const schedule: ComputedInstallmentRow[] = [];
  let totalDueAmount = 0;
  let totalOverdueAmount = 0;
  let completedMonthsCount = 0;
  let overdueMonthsCount = 0;
  let pendingMonthsCount = 0;

  const asOfDayStartMs = new Date(asOf.getFullYear(), asOf.getMonth(), asOf.getDate(), 0, 0, 0, 0).getTime();
  const asOfMs = asOf.getTime();
  const commissionFrac = foremanCommissionPct / 100;
  const maxPayoutFrac = Math.max(0.5, 1 - commissionFrac);

  for (let m = 1; m <= totalDurationMonths; m++) {
    const rowDate = buildLocalDateClamped(startInfo.year, startInfo.month0 + (m - 1), startInfo.day);
    const dueDateIso = formatYmdLocal(rowDate);
    const dueDateFormatted = rowDate.toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
    const monthName = rowDate.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });

    const isDisbursalMonth = isWithdrawn && disbursalMonthIndex === m;
    const isPostDisbursalMonth = isWithdrawn && disbursalMonthIndex > 0 && m > disbursalMonthIndex;

    let isCompanyMonth = false;
    let grossDue = baseMonthlyDue;
    let originalDue = baseMonthlyDue;
    let interestCharge = 0;
    let revisedDue = baseMonthlyDue;
    let eligiblePayout = netDefaultPrize;
    let dividend = 0;

    if (scheme === 'Fixed') {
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
    } else if (scheme === 'Auction') {
      const cycleBid = auctionCycles?.[m];
      let discountPct = foremanCommissionPct;
      if (cycleBid?.discountPct !== undefined) {
        discountPct = Number(cycleBid.discountPct);
      } else if (cycleBid?.bidAmount !== undefined && chitValue > 0) {
        discountPct = Math.round((Number(cycleBid.bidAmount) / chitValue) * 100);
      } else if (totalDurationMonths === 20 && defaultAuctionDiscountSchedule[m - 1] !== undefined) {
        discountPct = defaultAuctionDiscountSchedule[m - 1];
      } else {
        const maxCapEnd = Math.round(totalDurationMonths * 0.4);
        if (m === 1 || m === totalDurationMonths) discountPct = foremanCommissionPct;
        else if (m <= maxCapEnd) discountPct = 30;
        else {
          const t = (m - (maxCapEnd + 1)) / Math.max(1, totalDurationMonths - (maxCapEnd + 1));
          discountPct = Math.round(28 - t * 23);
        }
      }
      const totalDiscount = Math.round(chitValue * (discountPct / 100));
      eligiblePayout = Math.max(0, chitValue - totalDiscount);
      if (m > 1 && discountPct > foremanCommissionPct) {
        dividend = Math.round(Math.max(0, totalDiscount - foremanCommissionAmount) / totalDurationMonths);
      }
      const preDrawNet = Math.max(0, grossDue - dividend);
      originalDue = isPostDisbursalMonth ? baseMonthlyDue : preDrawNet;
      if (isPostDisbursalMonth) {
        interestCharge = postDrawInterestAmount;
        revisedDue = originalDue + interestCharge;
      } else {
        revisedDue = preDrawNet;
      }
    } else {
      // Regular Plan
      isCompanyMonth = m === 1;
      if (totalDurationMonths === 20 && regularRatioMatrix[m - 1]) {
        const rItem = regularRatioMatrix[m - 1];
        const preDue = Math.round(chitValue * rItem.duePct);
        eligiblePayout = isCompanyMonth ? 0 : Math.round(chitValue * rItem.paymentPct);
        dividend = isCompanyMonth ? 0 : Math.max(0, grossDue - preDue);
        originalDue = isPostDisbursalMonth ? baseMonthlyDue : preDue;
      } else {
        const maxCapEnd = Math.round(totalDurationMonths * 0.4);
        let bidDiscPct = foremanCommissionPct;
        if (!isCompanyMonth) {
          if (m <= maxCapEnd) bidDiscPct = 30;
          else if (m === totalDurationMonths) bidDiscPct = foremanCommissionPct;
          else {
            const t = (m - (maxCapEnd + 1)) / Math.max(1, totalDurationMonths - (maxCapEnd + 1));
            bidDiscPct = Math.round(28 - t * 23);
          }
        }
        const totDisc = isCompanyMonth ? foremanCommissionAmount : Math.round(chitValue * (bidDiscPct / 100));
        eligiblePayout = isCompanyMonth ? 0 : Math.max(0, chitValue - totDisc);
        dividend = isCompanyMonth ? 0 : Math.round(Math.max(0, totDisc - foremanCommissionAmount) / totalDurationMonths);
        const preDue = Math.max(0, grossDue - dividend);
        originalDue = isPostDisbursalMonth ? baseMonthlyDue : preDue;
      }

      if (isPostDisbursalMonth) {
        interestCharge = postDrawInterestAmount;
        revisedDue = originalDue + interestCharge;
      } else {
        revisedDue = originalDue;
      }
    }

    totalDueAmount += revisedDue;

    // Payments for this exact month
    const specificReceipts = monthSpecificMap[m] || [];
    const monthPayments: MonthPaymentItem[] = specificReceipts.map((r) => ({
      receiptId: String(r._id || r.receiptNumber || r.id || ''),
      receiptNumber: String(r.receiptNumber || r.receiptNo || r.id || ''),
      amount: Number(r.amount || 0),
      paymentDate: r.receiptDate ? new Date(r.receiptDate).toISOString() : new Date(r.date || Date.now()).toISOString(),
      paymentMode: String(r.paymentMethod || r.paymentMode || 'CASH'),
      referenceNo: r.referenceNo || '',
      executive: r.executive || '',
      notes: r.notes || '',
      createdAt: r.createdAt ? new Date(r.createdAt).toISOString() : undefined,
      monthNumber: m,
    }));

    let amountPaidForThisMonth = monthPayments.reduce((s, p) => s + p.amount, 0);

    // Fill shortfall from unassigned receipts earliest-first
    if (amountPaidForThisMonth < revisedDue) {
      for (const item of unassignedQueue) {
        if (item.remaining <= 0) continue;
        const needed = revisedDue - amountPaidForThisMonth;
        if (needed <= 0) break;
        const take = Math.min(needed, item.remaining);
        if (take > 0) {
          amountPaidForThisMonth += take;
          item.remaining -= take;
          const r = item.receipt;
          monthPayments.push({
            receiptId: String(r._id || r.receiptNumber || r.id || ''),
            receiptNumber: String(r.receiptNumber || r.receiptNo || r.id || ''),
            amount: take,
            paymentDate: r.receiptDate ? new Date(r.receiptDate).toISOString() : new Date(r.date || Date.now()).toISOString(),
            paymentMode: String(r.paymentMethod || r.paymentMode || 'CASH'),
            referenceNo: r.referenceNo || '',
            executive: r.executive || '',
            notes: r.notes || '',
            createdAt: r.createdAt ? new Date(r.createdAt).toISOString() : undefined,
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
    const isOverdue = !isPaid && outstandingDue > 0 && asOfMs > dueDayEndMs;
    const overdueDays = isOverdue ? Math.max(1, Math.floor((asOfDayStartMs - dueDayStartMs) / 86400000)) : 0;

    let rowStatus: ComputedInstallmentRow['status'] = 'DUE';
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

    const latestPayment = monthPayments.length > 0 ? monthPayments[monthPayments.length - 1] : undefined;
    let paidOn: string | undefined;
    let paidDateOnly: string | undefined;
    let paidTimeOnly: string | undefined;
    let paidOnIso: string | undefined;

    if (amountPaidForThisMonth > 0 && latestPayment) {
      paidOnIso = latestPayment.paymentDate;
      const dObj = new Date(latestPayment.paymentDate);
      if (!isNaN(dObj.getTime())) {
        paidDateOnly = dObj.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
        paidTimeOnly = dObj.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true });
        paidOn = `${paidDateOnly} · ${paidTimeOnly}`;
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
      paymentMode: latestPayment?.paymentMode,
      receiptNo: latestPayment?.receiptNumber,
      referenceNo: latestPayment?.referenceNo,
      transactionId: latestPayment?.receiptNumber || latestPayment?.receiptId,
      dividend,
      payments: monthPayments,
    });
  }

  // Exact sum of all active recorded receipts for this subscription
  const totalPaidAmount = activeReceipts.reduce((sum, r) => sum + Number(r.amount || 0), 0);
  const remainingBalanceDue = Math.max(0, totalDueAmount - totalPaidAmount);

  const firstUnpaidIdx = schedule.findIndex((r) => r.status !== 'PAID');
  const currentDueMonthIndex = firstUnpaidIdx === -1 ? totalDurationMonths : firstUnpaidIdx + 1;
  const activeRow = schedule[currentDueMonthIndex - 1] || schedule[0];

  let currentEligiblePrizeAmount = 0;
  if (isWithdrawn) {
    currentEligiblePrizeAmount = withdrawnAmount || netDefaultPrize;
  } else if (scheme === 'Fixed' && currentDueMonthIndex === 1) {
    currentEligiblePrizeAmount = schedule[1]?.eligiblePayout || netDefaultPrize;
  } else {
    currentEligiblePrizeAmount = activeRow?.eligiblePayout || netDefaultPrize;
  }

  const netPrizeOnDisbursal = isWithdrawn ? (withdrawnAmount || netDefaultPrize) : netDefaultPrize;

  const kpis: FinancialKPIs = {
    chitValue,
    durationMonths: totalDurationMonths,
    foremanCommissionPct,
    foremanCommissionAmount,
    postDrawInterestPct,
    postDrawInterestAmount,
    baseMonthlyDue,
    postDrawMonthlyDue,
    netPrizeOnDisbursal,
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
    customerMongoId,
    customerName,
    mobile,
    chitId,
    subscriptionId,
    groupId,
    groupName,
    ticketNumber,
    scheme,
    chitValue,
    totalDurationMonths,
    joiningDate: startInfo.joiningIso,
    dueDayOfMonth: startInfo.day,
    foremanCommissionPct,
    postDrawInterestPct,
    isWithdrawn,
    disbursalMonthIndex,
    withdrawnAmount: isWithdrawn ? (withdrawnAmount || netDefaultPrize) : undefined,
    withdrawnAt: withdrawnAtRaw ? new Date(withdrawnAtRaw).toISOString() : undefined,
    withdrawnRef,
    withdrawnMode,
    totalDueAmount,
    totalPaidAmount,
    remainingBalanceDue,
    totalOverdueAmount,
    completedMonthsCount,
    pendingMonthsCount,
    overdueMonthsCount,
    currentDueMonthIndex,
    currentEligiblePrizeAmount,
    kpis,
    schedule,
  };
};
