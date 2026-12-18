import { useState, useEffect, useRef, useCallback } from 'react';
import { useParams, useSearchParams, useNavigate, Link } from 'react-router-dom';
import { 
  ArrowLeft, 
  Calendar, 
  CreditCard, 
  CheckCircle2, 
  Clock, 
  AlertCircle, 
  Award, 
  Printer, 
  Wallet,
  Users,
  QrCode,
  Landmark,
  Copy,
  Check,
  Lock,
  Upload,
  Info,
  Pencil,
  Trash2
} from 'lucide-react';
import { formatCurrency } from '../../../utils/format';
import { printCashReceipt } from '../../../utils/receiptPrinter';
import { useAuth } from '../../../store/useAuth';
import {
  buildCustomerChitSchedule,
  mapBackendFinancialsToSummary,
  extractStrictMonthNumber,
  type CustomerChitScheduleSummary,
  type DueInstallmentRow,
  type MonthPaymentRecord
} from '../../../utils/customerChitSchedule';
import { fetchClient } from '../../../api/client';
import { resolveBankForPayment, generateUpiQrBadge, getStoredBankAccounts } from '../../../utils/bankAccountsData';
import { savePaymentRequest } from '../../../utils/paymentRequestsData';
import { isSameTicket } from '../../../utils/cascadeDelete';
import { isRealChitId, normalizePhone10, doesTxnMatchSeat } from '../../../utils/seatKey';
import { syncDeletedTombstonesFromBackend, syncReceiptsWithBackend } from '../../../utils/serverSync';

const getTodayIsoDate = () => new Date().toISOString().split('T')[0];

export const CustomerChitScheduleScreen = () => {
  const { id: customerIdParam } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user, logout } = useAuth();

  const groupParam = searchParams.get('group') || searchParams.get('groupId') || searchParams.get('chitGroup') || '';
  const ticketParam = searchParams.get('ticket') || '';
  const chitIdParam = searchParams.get('chitId') || '';
  const openMonthParam = Number(searchParams.get('openMonth') || 0);
  const [scheduleData, setScheduleData] = useState<CustomerChitScheduleSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const openMonthHandledRef = useRef(false);

  // Overdue Breakdown & Month Payment Details Modal state
  const [isOverdueModalOpen, setIsOverdueModalOpen] = useState(false);
  const [selectedMonthForDetails, setSelectedMonthForDetails] = useState<DueInstallmentRow | null>(null);

  // Prize Withdrawal / Agreement Recalculation Modal state
  const [isWithdrawalModalOpen, setIsWithdrawalModalOpen] = useState(false);
  const [wIsWithdrawn, setWIsWithdrawn] = useState(true);
  const [wDisbursedMonth, setWDisbursedMonth] = useState(2);
  const [wDate, setWDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [wAmount, setWAmount] = useState('');
  const [wCommissionPct, setWCommissionPct] = useState('5');
  const [wInterestPct, setWInterestPct] = useState('1');
  const [wMode, setWMode] = useState('Bank Transfer');
  const [wRef, setWRef] = useState('');
  const [savingWithdrawal, setSavingWithdrawal] = useState(false);

  // Quick Payment Modal state
  const isSubmittingPaymentRef = useRef(false);
  const [isPayModalOpen, setIsPayModalOpen] = useState(false);
  const [selectedMonthForPay, setSelectedMonthForPay] = useState<DueInstallmentRow | null>(null);
  const [selectedMonthNumber, setSelectedMonthNumber] = useState(1);
  const [isEditMode, setIsEditMode] = useState(false);
  const [editingTxnId, setEditingTxnId] = useState<string | null>(null);
  const [paymentDate, setPaymentDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [payAmount, setPayAmount] = useState('');
  const [payMode, setPayMode] = useState('UPI');
  const [payRef, setPayRef] = useState('');
  const [payScreenshot, setPayScreenshot] = useState('');
  const [screenshotName, setScreenshotName] = useState('');
  const [paySuccessMsg, setPaySuccessMsg] = useState('');
  const [payErrorMsg, setPayErrorMsg] = useState('');
  const [isSavingPayment, setIsSavingPayment] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [chitGroups, setChitGroups] = useState<any[]>([]);

  const loadData = useCallback(async () => {
    try {
      const targetId = customerIdParam || user?.id || '';
      if (!targetId) return;

      // 1. Locate Customer
      let foundCustomer: any = null;
      const rawCustomers = localStorage.getItem('mockCustomers');
      if (rawCustomers) {
        try {
          const parsed = JSON.parse(rawCustomers);
          foundCustomer = parsed.find((c: any) => 
            c.id === targetId || 
            c.customerCode === targetId || 
            c.mongoId === targetId ||
            (c.mobile && user?.phone && c.mobile === user.phone)
          );
        } catch { }
      }

      // If not in local, check backend
      if (!foundCustomer) {
        try {
          const res = await fetchClient(`/customers?search=${targetId}`);
          if (res && res.data && Array.isArray(res.data) && res.data.length > 0) {
            foundCustomer = res.data.find((c: any) => c.customerCode === targetId || c._id === targetId) || res.data[0];
          }
        } catch { }
      }

      // If still not found and current user is customer, use current session
      if (!foundCustomer && user) {
        foundCustomer = {
          id: user.id || targetId,
          name: user.name || 'Customer',
          mobile: user.phone || '—',
          chits: []
        };
      }

      // 2. Locate Target Chit from group
      // Normalize groupParam for resilient matching (handles URL encoded characters like %20, symbols like ₹ and commas)
      const cleanGroupParam = decodeURIComponent(groupParam || '').trim().toLowerCase();

      // Check group from mockChitGroups first (preferring exact ID/code/name matches before fallback)
      let targetGroup: any = null;
      const matchExactGroup = (g: any, normParam: string) => {
        if (!normParam) return false;
        const gId = String(g.id || '').trim().toLowerCase();
        const gCode = String(g.code || g.groupCode || '').trim().toLowerCase();
        const gName = String(g.name || g.groupName || '').trim().toLowerCase();
        return gId === normParam || gCode === normParam || gName === normParam;
      };
      try {
        let groups = JSON.parse(localStorage.getItem('mockChitGroups') || '[]');
        if ((!Array.isArray(groups) || groups.length === 0) && cleanGroupParam) {
          const grpRes: any = await fetchClient('/chit-groups').catch(() => null);
          if (grpRes?.data && Array.isArray(grpRes.data)) {
            groups = grpRes.data.map((bg: any) => ({
              ...bg,
              id: bg.groupCode || bg.id || bg._id,
              code: bg.groupCode || bg.code,
              name: bg.groupName || bg.name,
            }));
          }
        }
        setChitGroups(groups);
        targetGroup = groups.find((g: any) => matchExactGroup(g, cleanGroupParam));
        if (!targetGroup && cleanGroupParam) {
          targetGroup = groups.find((g: any) => {
            const gId = String(g.id || '').trim().toLowerCase();
            const gName = String(g.name || '').trim().toLowerCase();
            return (gId && gId === cleanGroupParam) || (gName && gName === cleanGroupParam);
          });
        }
      } catch { }

      let matchedChit: any = null;
      if (foundCustomer?.chits && Array.isArray(foundCustomer.chits)) {
        // Exact chitId or exact group match first
        matchedChit = foundCustomer.chits.find((ch: any) => {
          const cChitId = String(ch.chitId || ch.id || '').trim();
          if (chitIdParam && cChitId) return cChitId === chitIdParam;
          if (!cleanGroupParam && !ticketParam) return true;
          const chId = String(ch.groupId || '').trim().toLowerCase();
          const chName = String(ch.groupName || '').trim().toLowerCase();
          const grpMatch = !cleanGroupParam || chId === cleanGroupParam || chName === cleanGroupParam;
          if (!grpMatch) return false;
          if (ticketParam) return isSameTicket(ch.ticketNumber, ticketParam);
          return true;
        });
        // Flexible fallback only if exact failed
        if (!matchedChit && cleanGroupParam) {
          matchedChit = foundCustomer.chits.find((ch: any) => {
            const chId = String(ch.groupId || '').trim().toLowerCase();
            const chName = String(ch.groupName || '').trim().toLowerCase();
            const grpMatch =
              (targetGroup && (chId === String(targetGroup.id || '').toLowerCase() || chName === String(targetGroup.name || '').toLowerCase())) ||
              chId.includes(cleanGroupParam) ||
              chName.includes(cleanGroupParam);
            if (!grpMatch) return false;
            if (ticketParam) return isSameTicket(ch.ticketNumber, ticketParam);
            return true;
          });
        }
      }

      // Fallback: check chitGroupMemberships
      if (!matchedChit) {
        try {
          const memberships = JSON.parse(localStorage.getItem('chitGroupMemberships') || '[]');
          const findMemberRow = (allowPartial: boolean) =>
            memberships.find((m: any) => {
              const mChitId = String(m.chitId || m.id || '').trim();
              if (chitIdParam && isRealChitId(mChitId, targetId, m.mobile || m.phone) && mChitId === chitIdParam) {
                return true;
              }
              const mPhone10 = normalizePhone10(m.mobile || m.phone);
              const fPhone10 = normalizePhone10(foundCustomer?.mobile || foundCustomer?.phone);
              const matchesCust = m.customerId === targetId || m.customerId === foundCustomer?.id || m.customerId === foundCustomer?.customerCode || (fPhone10 && mPhone10 === fPhone10);
              if (!matchesCust) return false;
              if (cleanGroupParam) {
                const mId = String(m.groupId || '').trim().toLowerCase();
                const mName = String(m.groupName || '').trim().toLowerCase();
                const exact = mId === cleanGroupParam || mName === cleanGroupParam;
                const partial = allowPartial && (mId.includes(cleanGroupParam) || mName.includes(cleanGroupParam));
                if (!exact && !partial) return false;
              }
              if (ticketParam) return isSameTicket(m.ticketNumber, ticketParam);
              return true;
            });
          const memberFound = findMemberRow(false) || findMemberRow(true);
          if (memberFound) {
            const resolvedMemberChitId = isRealChitId(memberFound.chitId || memberFound.id, targetId, memberFound.mobile || memberFound.phone)
              ? String(memberFound.chitId || memberFound.id).trim()
              : undefined;
            matchedChit = {
              ...(resolvedMemberChitId ? { id: resolvedMemberChitId, chitId: resolvedMemberChitId } : {}),
              groupId: memberFound.groupId,
              groupName: memberFound.groupName,
              ticketNumber: memberFound.ticketNumber || '1',
              scheme: memberFound.scheme || (cleanGroupParam.includes('fix') ? 'Fixed' : cleanGroupParam.includes('auc') ? 'Auction' : 'Regular'),
              chitValue: memberFound.chitValue || 100000,
              monthlyInstallment: memberFound.monthlyInstallment || 5000,
              duration: memberFound.months || memberFound.duration || 20,
              joiningDate: memberFound.joiningDate || memberFound.joinedAt || new Date().toISOString(),
              firstDueDate: memberFound.firstDueDate || memberFound.dueDate,
              dueDate: memberFound.dueDate || memberFound.firstDueDate,
              startMonth: memberFound.startMonth,
              paymentStartsMonth: memberFound.paymentStartsMonth,
              isWithdrawn: memberFound.isWithdrawn || false,
              withdrawnAmount: memberFound.withdrawnAmount || 0,
              withdrawnAt: memberFound.withdrawnAt || null,
              payoutRef: memberFound.payoutRef || memberFound.disbursedRef || null,
              paymentStatus: memberFound.paymentStatus || 'DUE'
            };
          }
        } catch { }
      }

      // Inferred scheme from groupParam or customer scheme if not already explicit
      const inferredScheme =
        cleanGroupParam.includes('fix')
          ? 'Fixed'
          : cleanGroupParam.includes('auc')
            ? 'Auction'
            : targetGroup?.scheme || targetGroup?.type || foundCustomer?.scheme || 'Regular';

      // Default fallback chit if none found
      if (!matchedChit) {
        matchedChit = {
          ...(chitIdParam ? { id: chitIdParam, chitId: chitIdParam } : {}),
          groupId: groupParam || targetGroup?.name || targetGroup?.code || 'FIXED-GROUP',
          groupName: targetGroup?.name || groupParam || 'Fixed Chit Plan',
          ticketNumber: ticketParam || '1',
          scheme: inferredScheme,
          chitValue: targetGroup?.value || 100000,
          monthlyInstallment: targetGroup?.customerChitAmount || 5000,
          duration: targetGroup?.duration || targetGroup?.months || 20,
          joiningDate: new Date().toISOString(),
          isWithdrawn: false,
          paymentStatus: 'DUE'
        };
      } else {
        // If matchedChit exists but its scheme is generic or contradicts a clearly named Fixed/Auction group
        if (cleanGroupParam.includes('fix') && !String(matchedChit.scheme).toUpperCase().includes('FIX')) {
          matchedChit.scheme = 'Fixed';
        } else if (cleanGroupParam.includes('auc') && !String(matchedChit.scheme).toUpperCase().includes('AUC')) {
          matchedChit.scheme = 'Auction';
        }
      }

      // 3. Build immediate local summary right away so screen renders without blocking on network
      let summary = buildCustomerChitSchedule({
        customer: foundCustomer,
        chit: matchedChit,
        group: targetGroup
      });
      setScheduleData(summary);
      setSelectedMonthForDetails((prev) =>
        prev ? summary.schedule.find((r) => r.monthNumber === prev.monthNumber) || null : null
      );
      if (openMonthParam >= 1 && !openMonthHandledRef.current && summary.schedule.length > 0) {
        const targetRow = summary.schedule.find((r) => r.monthNumber === openMonthParam);
        if (targetRow) {
          openMonthHandledRef.current = true;
          setSelectedMonthForDetails(targetRow);
        }
      }
      setLoading(false);

      // 4. Hydrate from authoritative backend financial engine without clobbering unsynced local receipts
      try {
        const lookupChitId = String(matchedChit?.chitId || matchedChit?.id || chitIdParam || 'resolve').trim() || 'resolve';
        const qs = new URLSearchParams();
        if (foundCustomer?.customerCode || foundCustomer?.id || targetId) {
          qs.set('customerId', String(foundCustomer?.customerCode || foundCustomer?.id || targetId));
        }
        if (matchedChit?.groupId) qs.set('groupId', String(matchedChit.groupId));
        if (matchedChit?.groupName) qs.set('groupName', String(matchedChit.groupName));
        if (matchedChit?.ticketNumber) qs.set('ticketNumber', String(matchedChit.ticketNumber));
        if (matchedChit?.scheme) qs.set('scheme', String(matchedChit.scheme));

        const backendRes: any = await fetchClient(`/financials/chits/${encodeURIComponent(lookupChitId)}?${qs.toString()}`);
        if (backendRes?.success && backendRes?.data && Array.isArray(backendRes.data.schedule)) {
          const backendSummary = mapBackendFinancialsToSummary(backendRes.data);
          const localLedger: any[] = JSON.parse(localStorage.getItem('ledgerTransactions') || '[]');
          const seatPhone10 = normalizePhone10(summary.mobile);
          const hasUnsyncedLocal = localLedger.some(
            (t: any) =>
              t.syncedToMongo === false &&
              (t.type === 'CREDIT' || t.category === 'INSTALLMENT') &&
              doesTxnMatchSeat(t, {
                chitId: String(matchedChit?.chitId || matchedChit?.id || chitIdParam || ''),
                customerId: summary.customerId,
                phone: seatPhone10,
                groupId: summary.groupId,
                groupName: summary.groupName,
                ticketNumber: summary.ticketNumber,
                scheme: summary.scheme,
              })
          );
          if (!hasUnsyncedLocal && backendSummary.totalPaidAmount >= summary.totalPaidAmount) {
            summary = backendSummary;
            setScheduleData(summary);
            setSelectedMonthForDetails((prev) =>
              prev ? summary.schedule.find((r) => r.monthNumber === prev.monthNumber) || null : null
            );
          }
        }
      } catch {
        // Offline / slow server fallback cleanly keeps computed local summary
      }
    } finally {
      setLoading(false);
    }
  }, [customerIdParam, user, groupParam, ticketParam, chitIdParam, openMonthParam]);

  useEffect(() => {
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    loadData();
    syncDeletedTombstonesFromBackend()
      .then(() => syncReceiptsWithBackend())
      .then(() => loadData())
      .catch(() => {});

    const debouncedReload = () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        loadData();
      }, 300);
    };
    window.addEventListener('storage', debouncedReload);
    window.addEventListener('ledgerSync', debouncedReload);
    return () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      window.removeEventListener('storage', debouncedReload);
      window.removeEventListener('ledgerSync', debouncedReload);
    };
  }, [loadData]);

  const getGroupDetails = (groupId?: string, groupName?: string) => {
    const cleanId = String(groupId || '').toLowerCase();
    const cleanName = String(groupName || '').toLowerCase();
    const g = chitGroups.find((grp: any) => {
      const gId = String(grp.id || '').toLowerCase();
      const gCode = String(grp.code || '').toLowerCase();
      const gName = String(grp.name || '').toLowerCase();
      return (
        (cleanId && (gId === cleanId || gCode === cleanId || gName === cleanId)) ||
        (cleanName && (gName === cleanName || gId === cleanName || gCode === cleanName))
      );
    });
    const totalMembers = Number(g?.totalMembers || g?.members || g?.duration || g?.months || 20);
    const directEnrolled = Array.isArray(g?.enrolledMembers) ? g.enrolledMembers.length : 0;
    const filledCount = Number(g?.filled || directEnrolled || 0);
    const enrolledCount = Math.max(directEnrolled, filledCount);
    return {
      group: g,
      totalMembers,
      enrolledCount: enrolledCount > 0 ? enrolledCount : totalMembers
    };
  };

  const handleOpenPayForMonth = (row: DueInstallmentRow) => {
    setIsEditMode(false);
    setEditingTxnId(null);
    setSelectedMonthForPay(row);
    setSelectedMonthNumber(row.monthNumber);
    const remainingDue = row.revisedDue - (row.amountPaid || 0);
    setPayAmount(String(remainingDue > 0 ? remainingDue : row.revisedDue));
    setPayMode('UPI');
    setPayRef('');
    setPaymentDate(getTodayIsoDate());
    setPayScreenshot('');
    setScreenshotName('');
    setPaySuccessMsg('');
    setPayErrorMsg('');
    setIsPayModalOpen(true);
  };

  const handleOpenEditForMonth = (row: DueInstallmentRow, specificPayment?: MonthPaymentRecord) => {
    setIsEditMode(true);
    const chosen = specificPayment || (row.payments && row.payments.length > 0 ? row.payments[row.payments.length - 1] : null);
    setEditingTxnId(chosen?.receiptNumber || chosen?.receiptId || row.transactionId || null);
    setSelectedMonthForPay(row);
    setSelectedMonthNumber(row.monthNumber);
    setPayAmount(String(chosen ? chosen.amount : (row.amountPaid || row.revisedDue)));
    setPayMode(chosen?.paymentMode || row.paymentMode || 'Cash');
    setPayRef(chosen?.referenceNo || row.referenceNo || '');
    const rawDt = chosen?.paymentDate || row.paidOnIso;
    setPaymentDate(rawDt ? rawDt.slice(0, 10) : getTodayIsoDate());
    setPayScreenshot('');
    setScreenshotName('');
    setPaySuccessMsg('');
    setPayErrorMsg('');
    setIsPayModalOpen(true);
  };

  const handleDeleteSingleReceipt = async (row: DueInstallmentRow, recIdToDelete: string, recAmount: number) => {
    if (!recIdToDelete) return;
    if (!window.confirm(`Delete payment receipt ${recIdToDelete} (${formatCurrency(recAmount)}) for Month ${row.monthNumber}? This will restore the remaining balance for Month ${row.monthNumber} only.`)) {
      return;
    }
    try {
      const ledger: any[] = JSON.parse(localStorage.getItem('ledgerTransactions') || '[]');
      localStorage.setItem(
        'ledgerTransactions',
        JSON.stringify(ledger.filter((t: any) => String(t.id || t.receiptNo || '') !== recIdToDelete))
      );
      try {
        const prevDel: string[] = JSON.parse(localStorage.getItem('deletedReceiptIds') || '[]');
        localStorage.setItem('deletedReceiptIds', JSON.stringify(Array.from(new Set([...prevDel, recIdToDelete]))));
      } catch {}

      const res: any = await fetchClient(`/financials/receipts/${encodeURIComponent(recIdToDelete)}`, { method: 'DELETE' }).catch(() => null);
      if (!res?.success) {
        await fetchClient(`/receipts/${encodeURIComponent(recIdToDelete)}`, { method: 'DELETE' }).catch(() => {});
      }
      if (res?.data?.financials) {
        const mapped = mapBackendFinancialsToSummary(res.data.financials);
        setScheduleData(mapped);
        setSelectedMonthForDetails(mapped.schedule.find((r) => r.monthNumber === row.monthNumber) || null);
      } else {
        await loadData();
      }
      window.dispatchEvent(new Event('storage'));
    } catch (err) {
      console.warn('Error deleting payment receipt:', err);
    }
  };

  const handleOpenWithdrawalModal = () => {
    if (!scheduleData) return;
    const commPct = Number(scheduleData.foremanCommissionPct ?? 5);
    const defaultNet = Math.round(scheduleData.chitValue * (1 - commPct / 100));
    setWIsWithdrawn(scheduleData.isWithdrawn || false);
    let computedCurrentMonth = 1;
    if (scheduleData.schedule && scheduleData.schedule.length > 0) {
      const now = new Date();
      const ymNow = now.getFullYear() * 12 + now.getMonth();
      const firstDt = scheduleData.schedule[0]?.dueDateIso ? new Date(scheduleData.schedule[0].dueDateIso) : new Date(scheduleData.joiningDate);
      if (!isNaN(firstDt.getTime())) {
        const ymStart = firstDt.getFullYear() * 12 + firstDt.getMonth();
        computedCurrentMonth = Math.max(1, Math.min(scheduleData.totalDurationMonths || 20, ymNow - ymStart + 1));
      }
    }
    setWDisbursedMonth(scheduleData.disbursalMonthIndex > 0 ? scheduleData.disbursalMonthIndex : computedCurrentMonth);
    setWDate(scheduleData.withdrawnAt ? String(scheduleData.withdrawnAt).slice(0, 10) : new Date().toISOString().slice(0, 10));
    setWAmount(String(scheduleData.withdrawnAmount || defaultNet));
    setWCommissionPct(String(commPct));
    setWInterestPct(String(scheduleData.postDrawInterestPct ?? 1));
    setWMode(scheduleData.withdrawnMode || 'Bank Transfer');
    setWRef(scheduleData.withdrawnRef || '');
    setIsWithdrawalModalOpen(true);
  };

  const handleSaveWithdrawalSettings = async () => {
    if (!scheduleData) return;
    const targetChitId = String(scheduleData.chitId || chitIdParam || '').trim();
    const commPct = wCommissionPct !== '' && !isNaN(Number(wCommissionPct)) ? Number(wCommissionPct) : 5;
    const intPct = wInterestPct !== '' && !isNaN(Number(wInterestPct)) ? Number(wInterestPct) : 1;
    const defaultNetAmt = Math.round(scheduleData.chitValue * (1 - commPct / 100));
    const amt = wAmount !== '' && !isNaN(Number(wAmount)) ? Number(wAmount) : defaultNetAmt;
    const withdrawnIso = wDate ? new Date(`${wDate}T12:00:00`).toISOString() : new Date().toISOString();

    setSavingWithdrawal(true);
    try {
      let matchedCustObj: any = null;
      const targetPhone10 = normalizePhone10(scheduleData.mobile);
      try {
        const custs: any[] = JSON.parse(localStorage.getItem('mockCustomers') || '[]');
        const nextCusts = custs.map((c: any) => {
          const cPhone10 = normalizePhone10(c.mobile || c.phone);
          const isCust =
            c.id === scheduleData.customerId ||
            c.customerCode === scheduleData.customerId ||
            c.mongoId === scheduleData.customerId ||
            (targetPhone10 && cPhone10 === targetPhone10);
          if (!isCust || !Array.isArray(c.chits)) return c;
          const nextChits = c.chits.map((ch: any) => {
            const cId = String(ch.chitId || ch.id || '');
            const matchesChit = targetChitId && cId
              ? cId === targetChitId
              : (
                  (ch.groupId === scheduleData.groupId || ch.groupName === scheduleData.groupName) &&
                  isSameTicket(ch.ticketNumber, scheduleData.ticketNumber)
                );
            if (!matchesChit) return ch;
            return {
              ...ch,
              isWithdrawn: wIsWithdrawn,
              disbursedMonth: wIsWithdrawn ? wDisbursedMonth : undefined,
              withdrawnMonth: wIsWithdrawn ? wDisbursedMonth : undefined,
              withdrawnAt: wIsWithdrawn ? withdrawnIso : undefined,
              withdrawnAmount: wIsWithdrawn ? amt : 0,
              payoutMode: wIsWithdrawn ? wMode : undefined,
              withdrawnMode: wIsWithdrawn ? wMode : undefined,
              payoutRef: wIsWithdrawn ? wRef : undefined,
              withdrawnRef: wIsWithdrawn ? wRef : undefined,
              foremanCommissionPct: commPct,
              postDrawInterestPct: intPct,
              status: wIsWithdrawn ? 'Withdrawn' : 'ACTIVE',
            };
          });
          matchedCustObj = { ...c, chits: nextChits };
          return matchedCustObj;
        });
        localStorage.setItem('mockCustomers', JSON.stringify(nextCusts));
      } catch {}

      // Update chitGroupMemberships & mockChitGroups for consistent directory display
      try {
        const memberships: any[] = JSON.parse(localStorage.getItem('chitGroupMemberships') || '[]');
        localStorage.setItem(
          'chitGroupMemberships',
          JSON.stringify(
            memberships.map((m: any) => {
              const mId = String(m.chitId || m.id || '');
              const sameSeat = (targetChitId && mId === targetChitId) ||
                ((m.customerId === scheduleData.customerId || (targetPhone10 && normalizePhone10(m.mobile || m.phone) === targetPhone10)) &&
                 (m.groupId === scheduleData.groupId || m.groupName === scheduleData.groupName) &&
                 isSameTicket(m.ticketNumber, scheduleData.ticketNumber));
              if (!sameSeat) return m;
              return {
                ...m,
                isWithdrawn: wIsWithdrawn,
                disbursedMonth: wIsWithdrawn ? wDisbursedMonth : undefined,
                withdrawnAmount: wIsWithdrawn ? amt : 0,
                withdrawnAt: wIsWithdrawn ? withdrawnIso : undefined,
                payoutRef: wIsWithdrawn ? wRef : undefined,
                status: wIsWithdrawn ? 'Withdrawn' : 'Active',
              };
            })
          )
        );
      } catch {}

      const lookupWithdrawId = targetChitId || 'resolve';
      const res: any = await fetchClient(`/financials/chits/${encodeURIComponent(lookupWithdrawId)}/withdrawal`, {
        method: 'PATCH',
        body: JSON.stringify({
          customerId: scheduleData.customerId,
          groupId: scheduleData.groupId,
          groupName: scheduleData.groupName,
          ticketNumber: scheduleData.ticketNumber,
          scheme: scheduleData.scheme,
          isWithdrawn: wIsWithdrawn,
          disbursedMonth: wIsWithdrawn ? wDisbursedMonth : undefined,
          withdrawnAt: wIsWithdrawn ? withdrawnIso : undefined,
          withdrawnAmount: wIsWithdrawn ? amt : 0,
          withdrawnMode: wMode,
          withdrawnRef: wRef,
          foremanCommissionPct: commPct,
          postDrawInterestPct: intPct,
        }),
      }).catch(() => null);

      const mongoCustId = scheduleData.customerMongoId || matchedCustObj?.mongoId || matchedCustObj?.id || scheduleData.customerId;
      if (mongoCustId && matchedCustObj) {
        fetchClient(`/customers/${encodeURIComponent(mongoCustId)}`, {
          method: 'PATCH',
          body: JSON.stringify({ chits: matchedCustObj.chits }),
        }).catch(() => {});
      }

      if (res?.success && res?.data) {
        setScheduleData(mapBackendFinancialsToSummary(res.data));
      } else {
        // Recompute local summary immediately
        const freshCustomers: any[] = JSON.parse(localStorage.getItem('mockCustomers') || '[]');
        const cObj = freshCustomers.find((c: any) => c.id === scheduleData.customerId || c.customerCode === scheduleData.customerId) || matchedCustObj || { id: scheduleData.customerId, name: scheduleData.customerName, mobile: scheduleData.mobile, chits: [] };
        const chObj = (cObj.chits || []).find((ch: any) =>
          (targetChitId && (ch.chitId === targetChitId || ch.id === targetChitId)) ||
          (ch.groupId === scheduleData.groupId && isSameTicket(ch.ticketNumber, scheduleData.ticketNumber))
        ) || {
          chitId: targetChitId || undefined,
          groupId: scheduleData.groupId,
          groupName: scheduleData.groupName,
          ticketNumber: scheduleData.ticketNumber,
          scheme: scheduleData.scheme,
          chitValue: scheduleData.chitValue,
          duration: scheduleData.totalDurationMonths,
          isWithdrawn: wIsWithdrawn,
          disbursedMonth: wIsWithdrawn ? wDisbursedMonth : undefined,
          withdrawnAmount: wIsWithdrawn ? amt : 0,
          withdrawnAt: wIsWithdrawn ? withdrawnIso : undefined,
          payoutMode: wIsWithdrawn ? wMode : undefined,
          payoutRef: wIsWithdrawn ? wRef : undefined,
          foremanCommissionPct: commPct,
          postDrawInterestPct: intPct,
        };
        setScheduleData(buildCustomerChitSchedule({ customer: cObj, chit: chObj }));
      }
      setIsWithdrawalModalOpen(false);
      window.dispatchEvent(new Event('storage'));
    } finally {
      setSavingWithdrawal(false);
    }
  };

  const handleOpenCustomEntry = () => {
    setIsEditMode(false);
    setEditingTxnId(null);
    const today = new Date();
    const currentCalendarRow = scheduleData?.schedule.find((r) => {
      const d = new Date(r.dueDateIso);
      return !isNaN(d.getTime()) && d.getFullYear() === today.getFullYear() && d.getMonth() === today.getMonth() && r.status !== 'PAID';
    });
    const firstUnpaid = currentCalendarRow || scheduleData?.schedule.find(r => r.status !== 'PAID') || scheduleData?.schedule[0];
    const targetRow = firstUnpaid || null;
    setSelectedMonthForPay(targetRow);
    setSelectedMonthNumber(targetRow?.monthNumber || 1);
    const remaining = targetRow ? targetRow.revisedDue - (targetRow.amountPaid || 0) : 5000;
    setPayAmount(String(remaining > 0 ? remaining : (targetRow?.revisedDue || 5000)));
    setPayMode('Cash');
    setPayRef('');
    setPaymentDate(getTodayIsoDate());
    setPayScreenshot('');
    setScreenshotName('');
    setPaySuccessMsg('');
    setPayErrorMsg('');
    setIsPayModalOpen(true);
  };

  const handleMonthChange = (monthNum: number) => {
    setSelectedMonthNumber(monthNum);
    if (!scheduleData) return;
    const targetRow = scheduleData.schedule.find(r => r.monthNumber === monthNum);
    if (targetRow) {
      setSelectedMonthForPay(targetRow);
      if (!isEditMode) {
        const remaining = targetRow.revisedDue - (targetRow.amountPaid || 0);
        setPayAmount(String(remaining > 0 ? remaining : targetRow.revisedDue));
      }
    }
  };

  const handleDeletePayment = () => {
    if (!editingTxnId && !selectedMonthForPay) return;
    const confirmMsg = `Are you sure you want to void / delete this payment record of ${formatCurrency(Number(payAmount) || 0)} for Month ${selectedMonthNumber}? This will revert the cleared status and restore dues.`;
    if (!window.confirm(confirmMsg)) return;

    const targetChId = String(scheduleData?.chitId || chitIdParam || '').trim();
    const targetPhone10 = normalizePhone10(scheduleData?.mobile);
    const ledger: any[] = JSON.parse(localStorage.getItem('ledgerTransactions') || '[]');
    let removedAmount = Number(payAmount) || 0;
    const deletedRecIds: string[] = [];

    const updatedLedger = ledger.filter((t: any) => {
      if (editingTxnId && t.id === editingTxnId) {
        removedAmount = Number(t.amount) || removedAmount;
        if (t.id) deletedRecIds.push(String(t.id));
        return false;
      }
      if (!editingTxnId && scheduleData) {
        const matchesSeat = doesTxnMatchSeat(t, {
          chitId: targetChId,
          customerId: scheduleData.customerId,
          phone: targetPhone10,
          groupId: scheduleData.groupId,
          groupName: scheduleData.groupName,
          ticketNumber: scheduleData.ticketNumber,
          scheme: scheduleData.scheme
        });
        const matchesMonth = extractStrictMonthNumber(t, scheduleData.totalDurationMonths) === selectedMonthNumber;
        if (matchesSeat && matchesMonth) {
          removedAmount = Number(t.amount) || removedAmount;
          if (t.id) deletedRecIds.push(String(t.id));
          return false;
        }
      }
      return true;
    });

    localStorage.setItem('ledgerTransactions', JSON.stringify(updatedLedger));
    if (deletedRecIds.length > 0) {
      try {
        const prevDel: string[] = JSON.parse(localStorage.getItem('deletedReceiptIds') || '[]');
        localStorage.setItem('deletedReceiptIds', JSON.stringify(Array.from(new Set([...prevDel, ...deletedRecIds]))));
      } catch {}
      deletedRecIds.forEach((recId) => {
        fetchClient(`/receipts/${encodeURIComponent(recId)}`, { method: 'DELETE' }).catch(() => {});
      });
    }

    if (scheduleData) {
      const targetSchemeLower = String(scheduleData.scheme || '').trim().toLowerCase();
      const hasRealTargetChId = isRealChitId(targetChId, scheduleData.customerId, targetPhone10);
      const isThisTargetChit = (item: any, checkGroup: boolean) => {
        if (checkGroup) {
          const sameGrp = item.groupId === scheduleData.groupId || item.groupName === scheduleData.groupName || item.groupId === scheduleData.groupName;
          if (!sameGrp) return false;
        }
        const itemChit = String(item.chitId || item.id || '').trim();
        if (hasRealTargetChId && isRealChitId(itemChit, item.customerId || scheduleData.customerId, item.mobile || item.phone || targetPhone10)) {
          return itemChit === targetChId;
        }
        const sameTick = isSameTicket(item.ticketNumber, scheduleData.ticketNumber);
        const sameSch = !targetSchemeLower || !item.scheme || String(item.scheme).trim().toLowerCase() === targetSchemeLower;
        return sameTick && sameSch;
      };

      const customers: any[] = JSON.parse(localStorage.getItem('mockCustomers') || '[]');
      const updatedCustomers = customers.map((c: any) => {
        const cPhone10 = normalizePhone10(c.mobile || c.phone);
        if (c.id === scheduleData.customerId || c.customerCode === scheduleData.customerId || c.mongoId === scheduleData.customerId || (targetPhone10 && cPhone10 === targetPhone10)) {
          const updatedChits = (c.chits || []).map((ch: any) => {
            if (isThisTargetChit(ch, true)) {
              const nextChitPaid = Math.max(0, (Number(ch.totalPaid) || 0) - removedAmount);
              return {
                ...ch,
                totalPaid: nextChitPaid,
                paymentStatus: nextChitPaid > 0 ? ch.paymentStatus : 'DUE'
              };
            }
            return ch;
          });
          return {
            ...c,
            totalPaid: Math.max(0, (Number(c.totalPaid) || 0) - removedAmount),
            pending: (Number(c.pending) || 0) + removedAmount,
            chits: updatedChits
          };
        }
        return c;
      });
      localStorage.setItem('mockCustomers', JSON.stringify(updatedCustomers));
    }

    window.dispatchEvent(new Event('storage'));
    setIsPayModalOpen(false);
    setSelectedMonthForPay(null);
    setIsEditMode(false);
    setEditingTxnId(null);
    loadData();
  };

  const handleScreenshotUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      alert('Please upload an image file (PNG, JPG, JPEG, WEBP).');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      alert('Image file size must be less than 5MB.');
      return;
    }
    setScreenshotName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setPayScreenshot(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  // Handle Cash or Direct Installment Payment Recording / Submission
  const handleRecordPayment = async () => {
    if (isSubmittingPaymentRef.current || isSavingPayment) return;
    setPayErrorMsg('');
    if (!scheduleData) {
      setPayErrorMsg('Schedule data is still initializing. Please try again.');
      return;
    }
    if (!payAmount || isNaN(Number(payAmount)) || Number(payAmount) <= 0) {
      setPayErrorMsg('Please enter a valid payment amount greater than ₹0.');
      return;
    }

    isSubmittingPaymentRef.current = true;
    setIsSavingPayment(true);

    try {
      const amount = Number(payAmount);
      const isOnAdminPath = window.location.pathname.startsWith('/admin/');
      const isCustomerUser = !isOnAdminPath && String(user?.role || '').toUpperCase() === 'CUSTOMER';
      const assignedBankResult = resolveBankForPayment(scheduleData.customerId, scheduleData.groupId, scheduleData.groupName);
      const b = assignedBankResult.bank;

      if (isCustomerUser) {
        if (payMode !== 'Cash' && !payRef.trim()) {
          setPayErrorMsg('Please enter your UPI / Bank UTR transaction reference number.');
          return;
        }
        const newReq = {
          id: `PAY-${Date.now().toString().slice(-6)}`,
          customerId: scheduleData.customerId,
          customerName: scheduleData.customerName,
          mobile: scheduleData.mobile || user?.phone || '',
          groupId: scheduleData.groupId,
          groupName: scheduleData.groupName || scheduleData.groupId,
          chitId: scheduleData.chitId || chitIdParam || undefined,
          planName: scheduleData.scheme || 'Regular',
          scheme: scheduleData.scheme || 'Regular',
          monthNumber: String(selectedMonthNumber),
          ticketNumber: scheduleData.ticketNumber || '',
          amount: amount,
          paymentMode: payMode,
          referenceNo: payMode === 'Cash' ? (payRef.trim() || `CASH-${Date.now().toString().slice(-6)}`) : payRef.trim(),
          bankAccountId: b?.id,
          bankName: b?.bankName,
          paymentScreenshot: payScreenshot || undefined,
          screenshotUrl: payScreenshot || undefined,
          submittedAt: paymentDate ? new Date(`${paymentDate}T12:00:00`).toISOString() : new Date().toISOString(),
          status: 'PENDING_VERIFICATION' as const,
          remarks: `[Month ${selectedMonthNumber} Installment] Paid via ${payMode} to ${b?.bankName || 'Company Bank'}`
        };

        await savePaymentRequest(newReq);
        setPaySuccessMsg('Payment submitted successfully! Admin will verify and update your receipt.');
        setTimeout(() => {
          setIsPayModalOpen(false);
          setSelectedMonthForPay(null);
          setPayRef('');
          setPayScreenshot('');
          setScreenshotName('');
          setPaySuccessMsg('');
        }, 1800);
        return;
      }

      // Admin or Staff direct recording / editing:
      const ledger: any[] = JSON.parse(localStorage.getItem('ledgerTransactions') || '[]');
      const customers: any[] = JSON.parse(localStorage.getItem('mockCustomers') || '[]');
      const txnIsoDate = paymentDate
        ? new Date(paymentDate.includes('T') ? paymentDate : `${paymentDate}T12:00:00`).toISOString()
        : new Date().toISOString();
      const activeChitId = String(scheduleData.chitId || chitIdParam || '').trim();
      const targetPhone10 = normalizePhone10(scheduleData.mobile);
      const targetSchemeLower = String(scheduleData.scheme || '').trim().toLowerCase();
      const hasRealTargetChId = isRealChitId(activeChitId, scheduleData.customerId, targetPhone10);

      const isTargetSeatItem = (item: any, checkGroup: boolean) => {
        if (checkGroup) {
          const isGrp = item.groupId === scheduleData.groupId || item.groupName === scheduleData.groupName || item.groupId === scheduleData.groupName;
          if (!isGrp) return false;
        }
        const itemChit = String(item.chitId || item.id || '').trim();
        if (hasRealTargetChId && isRealChitId(itemChit, item.customerId || scheduleData.customerId, item.mobile || item.phone || targetPhone10)) {
          return itemChit === activeChitId;
        }
        const isTkt = isSameTicket(item.ticketNumber, scheduleData.ticketNumber);
        const isSch = !targetSchemeLower || !item.scheme || String(item.scheme).trim().toLowerCase() === targetSchemeLower;
        return isTkt && isSch;
      };

      const applyLocalScheduleSnapshot = () => {
        const latestCusts: any[] = JSON.parse(localStorage.getItem('mockCustomers') || '[]');
        const cObj = latestCusts.find((c: any) =>
          c.id === scheduleData.customerId ||
          c.customerCode === scheduleData.customerId ||
          c.mongoId === scheduleData.customerId ||
          (targetPhone10 && normalizePhone10(c.mobile || c.phone) === targetPhone10)
        ) || {
          id: scheduleData.customerId,
          mongoId: scheduleData.customerMongoId,
          name: scheduleData.customerName,
          mobile: scheduleData.mobile,
          chits: [],
        };
        const matchedGrpObj = chitGroups.find((g: any) =>
          (scheduleData.groupId && (g.id === scheduleData.groupId || g.code === scheduleData.groupId)) ||
          (scheduleData.groupName && g.name === scheduleData.groupName)
        );
        const chObj = (cObj.chits || []).find((ch: any) => isTargetSeatItem(ch, true)) || {
          chitId: activeChitId || undefined,
          groupId: scheduleData.groupId,
          groupName: scheduleData.groupName,
          ticketNumber: scheduleData.ticketNumber,
          scheme: scheduleData.scheme,
          chitValue: scheduleData.chitValue,
          duration: scheduleData.totalDurationMonths,
          joiningDate: scheduleData.joiningDate,
          dueDayOfMonth: scheduleData.dueDayOfMonth,
          foremanCommissionPct: scheduleData.foremanCommissionPct,
          postDrawInterestPct: scheduleData.postDrawInterestPct,
          isWithdrawn: scheduleData.isWithdrawn,
          disbursedMonth: scheduleData.disbursalMonthIndex || undefined,
          withdrawnAmount: scheduleData.withdrawnAmount,
          withdrawnAt: scheduleData.withdrawnAt,
        };
        const updatedSummary = buildCustomerChitSchedule({
          customer: cObj,
          chit: chObj,
          group: matchedGrpObj,
        });
        setScheduleData(updatedSummary);
        setSelectedMonthForDetails((prev) =>
          prev ? updatedSummary.schedule.find((r) => r.monthNumber === prev.monthNumber) || null : null
        );
      };

      if (isEditMode) {
        let oldAmount = 0;
        let txnFound = false;
        let editedRecId: string | null = editingTxnId || null;

        const updatedLedger = ledger.map((t: any) => {
          const isTarget = (editingTxnId && (t.id === editingTxnId || t.receiptNo === editingTxnId)) ||
            (!editingTxnId &&
              doesTxnMatchSeat(t, {
                chitId: activeChitId,
                customerId: scheduleData.customerId,
                phone: targetPhone10,
                groupId: scheduleData.groupId,
                groupName: scheduleData.groupName,
                ticketNumber: scheduleData.ticketNumber,
                scheme: scheduleData.scheme
              }) &&
              (extractStrictMonthNumber(t, scheduleData.totalDurationMonths) === selectedMonthNumber));

          if (isTarget && !txnFound) {
            txnFound = true;
            editedRecId = t.id || t.receiptNo || editedRecId;
            oldAmount = Number(t.amount) || 0;
            return {
              ...t,
              amount: amount,
              paymentMode: payMode,
              referenceNo: payRef,
              chitId: t.chitId || (hasRealTargetChId ? activeChitId : undefined),
              date: txnIsoDate,
              month: selectedMonthNumber,
              monthNumber: selectedMonthNumber,
              description: `Month ${selectedMonthNumber} Installment Payment (${payMode}${payRef ? ` Ref: ${payRef}` : ''})`,
              lastEditedAt: new Date().toISOString(),
              lastEditedBy: user?.name || 'Admin'
            };
          }
          return t;
        });

        let createdFallbackTxn: any = null;
        if (!txnFound) {
          const fallbackId = editedRecId || `REC-${Date.now().toString().slice(-6)}-${Math.floor(10 + Math.random() * 90)}`;
          editedRecId = fallbackId;
          createdFallbackTxn = {
            id: fallbackId,
            receiptNo: fallbackId,
            syncedToMongo: false,
            date: txnIsoDate,
            type: 'CREDIT',
            category: 'INSTALLMENT',
            amount: amount,
            month: selectedMonthNumber,
            monthNumber: selectedMonthNumber,
            reference: `${scheduleData.customerId} / ${scheduleData.groupId} (Ticket #${scheduleData.ticketNumber})`,
            description: `Month ${selectedMonthNumber} Installment Payment (${payMode}${payRef ? ` Ref: ${payRef}` : ''})`,
            customerName: scheduleData.customerName,
            customerId: scheduleData.customerId,
            mobileNumber: scheduleData.mobile || '',
            groupId: scheduleData.groupId,
            groupName: scheduleData.groupName,
            ticketNumber: scheduleData.ticketNumber,
            scheme: scheduleData.scheme,
            chitId: hasRealTargetChId ? activeChitId : undefined,
            paymentMode: payMode,
            referenceNo: payRef,
            status: 'VERIFIED',
            collectedBy: user?.name || 'Staff User'
          };
          updatedLedger.unshift(createdFallbackTxn);
        }

        localStorage.setItem('ledgerTransactions', JSON.stringify(updatedLedger));

        const amountDiff = amount - oldAmount;
        const updatedCustomers = customers.map((c: any) => {
          const cPhone10 = normalizePhone10(c.mobile || c.phone);
          if (c.id === scheduleData.customerId || c.customerCode === scheduleData.customerId || c.mongoId === scheduleData.customerId || (targetPhone10 && cPhone10 === targetPhone10)) {
            const updatedChits = (c.chits || []).map((ch: any) => {
              if (isTargetSeatItem(ch, true)) {
                return {
                  ...ch,
                  paymentStatus: 'PAID',
                  totalPaid: Math.max(0, (Number(ch.totalPaid) || 0) + amountDiff)
                };
              }
              return ch;
            });
            return {
              ...c,
              totalPaid: Math.max(0, (Number(c.totalPaid) || 0) + amountDiff),
              pending: Math.max(0, (Number(c.pending) || 0) - amountDiff),
              chits: updatedChits
            };
          }
          return c;
        });
        localStorage.setItem('mockCustomers', JSON.stringify(updatedCustomers));
        applyLocalScheduleSnapshot();

        // Sync edit to MongoDB /receipts (best-effort with timeout so UI never hangs)
        const postFallbackReceipt = async (recId: string) => {
          const res: any = await fetchClient('/receipts', {
            method: 'POST',
            body: JSON.stringify({
              receiptNo: recId,
              customerId: scheduleData.customerId,
              customerName: scheduleData.customerName,
              chitGroup: scheduleData.groupId || scheduleData.groupName,
              groupName: scheduleData.groupName || scheduleData.groupId,
              chitId: hasRealTargetChId ? activeChitId : undefined,
              ticketNumber: String(scheduleData.ticketNumber || ''),
              scheme: scheduleData.scheme || 'Regular',
              monthNumber: String(selectedMonthNumber),
              amount,
              paymentMode: payMode,
              referenceNo: payRef || recId,
              receiptDate: txnIsoDate,
              skipCustomerUpdate: true
            })
          });
          const latestLedger = JSON.parse(localStorage.getItem('ledgerTransactions') || '[]');
          localStorage.setItem(
            'ledgerTransactions',
            JSON.stringify(latestLedger.map((x: any) => (x.id === recId ? { ...x, syncedToMongo: true } : x)))
          );
          if (res?.financials && Array.isArray(res.financials.schedule)) {
            const mappedFin = mapBackendFinancialsToSummary(res.financials);
            setScheduleData(mappedFin);
          }
        };

        if (createdFallbackTxn && editedRecId) {
          await postFallbackReceipt(editedRecId).catch(() => {});
        } else if (editedRecId) {
          try {
            const patchRes: any = await fetchClient(`/receipts/${encodeURIComponent(editedRecId)}`, {
              method: 'PATCH',
              body: JSON.stringify({
                amount,
                paymentMethod: payMode,
                referenceNo: payRef,
                monthNumber: String(selectedMonthNumber),
                receiptDate: txnIsoDate,
                chitId: hasRealTargetChId ? activeChitId : undefined,
                ticketNumber: String(scheduleData.ticketNumber || ''),
                scheme: scheduleData.scheme || 'Regular',
                skipCustomerUpdate: true
              })
            });
            const latestLedger = JSON.parse(localStorage.getItem('ledgerTransactions') || '[]');
            localStorage.setItem(
              'ledgerTransactions',
              JSON.stringify(latestLedger.map((x: any) => (x.id === editedRecId ? { ...x, syncedToMongo: true } : x)))
            );
            if (patchRes?.financials && Array.isArray(patchRes.financials.schedule)) {
              setScheduleData(mapBackendFinancialsToSummary(patchRes.financials));
            }
          } catch {
            await postFallbackReceipt(editedRecId).catch(() => {});
          }
        }
        const editedCustObj = updatedCustomers.find((c: any) => c.id === scheduleData.customerId || c.customerCode === scheduleData.customerId || c.mongoId === scheduleData.customerId);
        const editedMongoId = editedCustObj?.mongoId || scheduleData.customerMongoId || scheduleData.customerId;
        if (editedMongoId && editedCustObj) {
          fetchClient(`/customers/${encodeURIComponent(editedMongoId)}`, {
            method: 'PATCH',
            body: JSON.stringify({
              totalPaid: editedCustObj.totalPaid,
              pending: editedCustObj.pending,
              chits: editedCustObj.chits
            })
          }).catch(() => {});
        }
      } else {
        const nextReceiptNo = `REC-${Date.now().toString().slice(-6)}-${Math.floor(10 + Math.random() * 90)}`;
        const newTxn = {
          id: nextReceiptNo,
          receiptNo: nextReceiptNo,
          syncedToMongo: false,
          date: txnIsoDate,
          type: 'CREDIT',
          category: 'INSTALLMENT',
          amount: amount,
          month: selectedMonthNumber,
          monthNumber: selectedMonthNumber,
          reference: `${scheduleData.customerId} / ${scheduleData.groupId} (Ticket #${scheduleData.ticketNumber})`,
          description: `Month ${selectedMonthNumber} Installment Payment (${payMode}${payRef ? ` Ref: ${payRef}` : ''})`,
          customerName: scheduleData.customerName,
          customerId: scheduleData.customerId,
          mobileNumber: scheduleData.mobile || '',
          groupId: scheduleData.groupId,
          groupName: scheduleData.groupName,
          ticketNumber: scheduleData.ticketNumber,
          scheme: scheduleData.scheme,
          chitId: hasRealTargetChId ? activeChitId : undefined,
          paymentMode: payMode,
          referenceNo: payRef,
          status: 'VERIFIED',
          collectedBy: user?.name || 'Staff User'
        };

        localStorage.setItem('ledgerTransactions', JSON.stringify([newTxn, ...ledger]));

        const updatedCustomers = customers.map((c: any) => {
          const cPhone10 = normalizePhone10(c.mobile || c.phone);
          if (c.id === scheduleData.customerId || c.customerCode === scheduleData.customerId || c.mongoId === scheduleData.customerId || (targetPhone10 && cPhone10 === targetPhone10)) {
            const updatedChits = (c.chits || []).map((ch: any) => {
              if (isTargetSeatItem(ch, true)) {
                return {
                  ...ch,
                  paymentStatus: 'PAID',
                  totalPaid: (Number(ch.totalPaid) || 0) + amount,
                  installmentsPaid: (Number(ch.installmentsPaid) || 0) + 1
                };
              }
              return ch;
            });

            return {
              ...c,
              totalPaid: (Number(c.totalPaid) || 0) + amount,
              pending: Math.max(0, (Number(c.pending) || 0) - amount),
              chits: updatedChits
            };
          }
          return c;
        });
        localStorage.setItem('mockCustomers', JSON.stringify(updatedCustomers));

        // Update chitGroupMemberships & mockChitGroups cleanly before UI update
        try {
          const memberships = JSON.parse(localStorage.getItem('chitGroupMemberships') || '[]');
          const updatedM = memberships.map((m: any) => {
            const mPhone10 = normalizePhone10(m.mobile || m.phone);
            const isCust = (m.customerId === scheduleData.customerId || (targetPhone10 && mPhone10 === targetPhone10));
            if (isCust && isTargetSeatItem(m, true)) {
              return { ...m, paymentStatus: 'PAID' };
            }
            return m;
          });
          localStorage.setItem('chitGroupMemberships', JSON.stringify(updatedM));
        } catch {}

        try {
          const groups = JSON.parse(localStorage.getItem('mockChitGroups') || '[]');
          const updatedG = groups.map((g: any) => {
            if (g.id === scheduleData.groupId || g.code === scheduleData.groupId || g.name === scheduleData.groupName) {
              if (Array.isArray(g.enrolledMembers)) {
                const updatedEnrolled = g.enrolledMembers.map((em: any) => {
                  const emPhone10 = normalizePhone10(em.mobile || em.phone);
                  const isCust = (em.customerId === scheduleData.customerId || em.id === scheduleData.customerId || (targetPhone10 && emPhone10 === targetPhone10));
                  if (isCust && isTargetSeatItem(em, false)) {
                    return { ...em, paymentStatus: 'PAID' };
                  }
                  return em;
                });
                return { ...g, enrolledMembers: updatedEnrolled };
              }
            }
            return g;
          });
          localStorage.setItem('mockChitGroups', JSON.stringify(updatedG));
        } catch {}

        applyLocalScheduleSnapshot();

        // Sync newly recorded payment to MongoDB /receipts
        try {
          const res: any = await fetchClient('/receipts', {
            method: 'POST',
            body: JSON.stringify({
              receiptNo: nextReceiptNo,
              customerId: scheduleData.customerId,
              customerName: scheduleData.customerName,
              chitGroup: scheduleData.groupId || scheduleData.groupName,
              groupName: scheduleData.groupName || scheduleData.groupId,
              chitId: hasRealTargetChId ? activeChitId : undefined,
              ticketNumber: String(scheduleData.ticketNumber || ''),
              scheme: scheduleData.scheme || 'Regular',
              monthNumber: String(selectedMonthNumber),
              amount,
              paymentMode: payMode,
              referenceNo: payRef || nextReceiptNo,
              receiptDate: txnIsoDate,
              skipCustomerUpdate: true
            })
          });
          const latestLedger = JSON.parse(localStorage.getItem('ledgerTransactions') || '[]');
          localStorage.setItem(
            'ledgerTransactions',
            JSON.stringify(latestLedger.map((x: any) => (x.id === nextReceiptNo ? { ...x, syncedToMongo: true } : x)))
          );
          if (res?.financials && Array.isArray(res.financials.schedule)) {
            const mappedFin = mapBackendFinancialsToSummary(res.financials);
            setScheduleData(mappedFin);
            setSelectedMonthForDetails((prev) =>
              prev ? mappedFin.schedule.find((r) => r.monthNumber === prev.monthNumber) || null : null
            );
          }
        } catch {}

        const paidCustObj = updatedCustomers.find((c: any) => c.id === scheduleData.customerId || c.customerCode === scheduleData.customerId || c.mongoId === scheduleData.customerId);
        const paidMongoId = paidCustObj?.mongoId || scheduleData.customerMongoId || scheduleData.customerId;
        if (paidMongoId && paidCustObj) {
          fetchClient(`/customers/${encodeURIComponent(paidMongoId)}`, {
            method: 'PATCH',
            body: JSON.stringify({
              totalPaid: paidCustObj.totalPaid,
              pending: paidCustObj.pending,
              chits: paidCustObj.chits
            })
          }).catch(() => {});
        }
      }

      window.dispatchEvent(new Event('storage'));
      setIsPayModalOpen(false);
      setSelectedMonthForPay(null);
      setIsEditMode(false);
      setEditingTxnId(null);
      setPayRef('');
    } catch (err: any) {
      setPayErrorMsg(err?.message || 'Could not save payment. Please try again.');
    } finally {
      setIsSavingPayment(false);
      setTimeout(() => {
        isSubmittingPaymentRef.current = false;
      }, 300);
    }
  };

  const handlePrintSlip = (row: any) => {
    if (!scheduleData) return;
    if (row.status !== 'PAID' && !(row.amountPaid && row.amountPaid > 0)) {
      alert('Receipt cannot be generated because payment has not been completed for this month.');
      return;
    }
    printCashReceipt({
      receiptNo: row.receiptNo || `REC-M${row.monthNumber}-${scheduleData.ticketNumber}`,
      date: row.paidOn || getTodayIsoDate(),
      customerName: scheduleData.customerName,
      customerId: scheduleData.customerId,
      customerMobile: scheduleData.mobile,
      groupName: scheduleData.groupName || scheduleData.groupId,
      ticketNumber: scheduleData.ticketNumber,
      paymentMode: row.paymentMode || 'CASH',
      amount: row.amountPaid || row.revisedDue,
      description: `Month ${row.monthNumber} (${row.monthName}) Chit Installment Payment Receipt`,
      referenceNo: row.referenceNo || row.receiptNo || 'Official Record',
      collectedBy: user?.name || 'Jenista Chit Funds'
    });
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <div className="flex flex-col items-center gap-3">
          <div className="w-10 h-10 border-4 border-amber-600 border-t-transparent rounded-full animate-spin"></div>
          <span className="text-xs font-semibold text-slate-500">Generating Installment Pre-Chart...</span>
        </div>
      </div>
    );
  }

  if (!scheduleData) {
    return (
      <div className="bg-white p-8 rounded-2xl border border-slate-200 text-center max-w-lg mx-auto my-12">
        <AlertCircle className="w-10 h-10 text-amber-600 mx-auto mb-3" />
        <h3 className="font-bold text-slate-800 text-base">Schedule Not Available</h3>
        <p className="text-xs text-slate-500 mt-1">Could not load the dues schedule for this customer and group.</p>
        <button
          onClick={() => navigate(-1)}
          className="mt-4 px-4 py-2 bg-[#9a6d25] text-white text-xs font-bold rounded-xl"
        >
          Go Back
        </button>
      </div>
    );
  }

  const isAdminOrStaff = user?.role === 'ADMIN' || 
    user?.role === 'SUPER_ADMIN' || 
    user?.role === 'STAFF' || 
    user?.role === 'BRANCH_MANAGER' || 
    user?.role === 'ACCOUNTANT' || 
    user?.role === 'COLLECTION_AGENT';

  const isStaffOrAdmin = isAdminOrStaff;
  const isOnAdminRoute = window.location.pathname.startsWith('/admin/');
  const isCustomerView = !isOnAdminRoute && user?.role === 'CUSTOMER';

  const handleBackNavigation = () => {
    const returnTo = searchParams.get('returnTo');
    if (returnTo) {
      navigate(returnTo);
      return;
    }
    if (window.history.state && window.history.state.idx > 0) {
      navigate(-1);
    } else if (window.history.length > 1) {
      navigate(-1);
    } else if (scheduleData?.customerId) {
      navigate(`/admin/customers/${encodeURIComponent(scheduleData.customerId)}`);
    } else if (scheduleData?.groupId && scheduleData.groupId !== 'PENDING') {
      navigate(`/admin/chit-groups/${encodeURIComponent(scheduleData.groupId)}`);
    } else if (isAdminOrStaff || isOnAdminRoute) {
      navigate('/admin/chit-groups');
    } else {
      navigate('/customer/dashboard');
    }
  };

  return (
    <div className={`space-y-6 pb-12 max-w-7xl mx-auto animate-in fade-in duration-200 ${isCustomerView ? 'pt-2 px-4 sm:px-6' : ''}`}>
      
      {/* Customer Dedicated Portal Header (Only when accessed directly on customer standalone route) */}
      {isCustomerView && (
        <header className="bg-white/95 backdrop-blur-md border-b border-neutral-200 sticky top-0 z-30 shadow-xs mb-6 -mx-4 sm:-mx-6 px-4 sm:px-6 py-3.5">
          <div className="flex justify-between items-center">
            <div className="flex items-center space-x-3">
              <button
                onClick={handleBackNavigation}
                className="p-2 text-primary-900 hover:bg-neutral-100 rounded-xl transition-colors flex items-center gap-1.5 font-bold text-xs border border-neutral-200 shadow-2xs cursor-pointer"
                title="Back to Previous Page"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Back</span>
              </button>
              <img src="/assets/Chit logo.jpg.jpeg" alt="Jenista Chits Logo" className="h-9 w-9 object-contain rounded-lg shadow-2xs" />
              <div>
                <span className="font-extrabold text-base sm:text-lg text-primary-900 tracking-tight block leading-tight">Jenista Chits</span>
                <span className="text-[10px] text-amber-800 font-bold tracking-wider uppercase block">Customer Passbook & Full Pre-Chart</span>
              </div>
            </div>
            
            <div className="flex items-center space-x-3">
              <span className="text-xs font-semibold text-neutral-600 hidden sm:inline-block">
                Welcome, <strong className="text-neutral-900">{user?.name || scheduleData.customerName}</strong>
                <span className="font-mono text-primary-900 ml-1 font-bold">({user?.id || scheduleData.customerId})</span>
              </span>
              <button 
                onClick={logout}
                className="text-xs font-bold text-rose-600 hover:text-rose-800 bg-rose-50 hover:bg-rose-100 px-3 py-1.5 rounded-xl border border-rose-200 transition-colors cursor-pointer"
              >
                Logout
              </button>
            </div>
          </div>
        </header>
      )}

      {/* Top Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-5 rounded-2xl border border-slate-200/80 shadow-2xs">
        <div className="flex items-center gap-3.5">
          <button
            onClick={handleBackNavigation}
            className="p-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl transition-colors shrink-0 cursor-pointer"
            title="Back to Previous Page"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div>
            {(() => {
              const gDetails = getGroupDetails(scheduleData.groupId, scheduleData.groupName);
              return (
                <div className="flex items-center gap-2 flex-wrap">
                  <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
                    {scheduleData.customerName}
                  </h1>
                  {(() => {
                    const resolvedName = gDetails.group?.name || (scheduleData.groupName && !scheduleData.groupName.startsWith('CG-') ? scheduleData.groupName : (scheduleData.groupName || scheduleData.groupId));
                    return (
                      <span className="px-3 py-1 rounded-xl text-sm font-black bg-[#fef5e6] text-[#8c601c] border border-[#edd7b6] shadow-xs">
                        Group: <strong className="text-base font-black text-slate-900">{resolvedName}</strong> (Ticket #{scheduleData.ticketNumber})
                      </span>
                    );
                  })()}
                  <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-50 text-amber-900 border border-amber-300 flex items-center gap-1.5 shadow-2xs">
                    <Users className="w-3.5 h-3.5 text-amber-700" />
                    <span>Total Members: <strong>{gDetails.totalMembers}</strong></span>
                    <span className="text-amber-700/80 font-medium">({gDetails.enrolledCount} Enrolled)</span>
                  </span>
                  <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                    scheduleData.scheme === 'Fixed'
                      ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                      : scheduleData.scheme === 'Auction'
                        ? 'bg-purple-50 text-purple-800 border border-purple-200'
                        : 'bg-blue-50 text-blue-800 border border-blue-200'
                  }`}>
                    {scheduleData.scheme} Scheme ({scheduleData.totalDurationMonths}M)
                  </span>
                </div>
              );
            })()}
            <p className="text-xs text-slate-500 font-medium mt-1 flex items-center gap-2 flex-wrap">
              <span>Customer ID: <strong className="font-mono text-slate-700">{scheduleData.customerId}</strong></span>
              <span>•</span>
              <span>Mobile: <strong className="font-mono text-slate-700">{scheduleData.mobile}</strong></span>
              <span>•</span>
              <span>Due Date: <strong>Every {scheduleData.dueDayOfMonth}th</strong> of the month</span>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 self-end sm:self-auto">
          {/* Receive Payment / Pay Online Entry */}
          <button
            onClick={handleOpenCustomEntry}
            className="px-4 py-2 bg-[#9a6d25] hover:bg-[#855c1b] text-white text-xs font-bold rounded-xl shadow-xs transition-all flex items-center gap-1.5 active:scale-95 cursor-pointer"
            title="Record received installment payment or submit online payment proof"
          >
            <CreditCard className="w-4 h-4" />
            <span>{isCustomerView ? 'Pay Online / Submit Proof' : 'Receive Payment'}</span>
          </button>

          {/* Full Customer Profile Navigation (Staff/Admin only) */}
          {isStaffOrAdmin && (
            <Link
              to={`/admin/customers/${scheduleData.customerId}?chitGroup=${encodeURIComponent(scheduleData.groupId)}`}
              className="px-3.5 py-2 bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-xs font-semibold rounded-xl shadow-2xs inline-flex items-center gap-1 transition-colors"
              title="View full customer KYC & documents"
            >
              <span>Full Profile</span>
              <span className="text-[10px]">&rarr;</span>
            </Link>
          )}
        </div>
      </div>

      {/* 4 Top Summary Metric Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Card 1: Monthly Due & Next Date */}
        <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-2xs relative overflow-hidden">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Current Due Amount</span>
            <div className="w-8 h-8 rounded-full bg-amber-50 text-amber-700 flex items-center justify-center">
              <Calendar className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-black text-slate-900">
            {formatCurrency(
              scheduleData.schedule.find((r: DueInstallmentRow) => r.status !== 'PAID')?.outstandingDue ||
              scheduleData.schedule.find((r: DueInstallmentRow) => r.status !== 'PAID')?.revisedDue ||
              0
            )}
          </div>
          <div className="text-xs font-semibold text-amber-700 mt-1 flex items-center gap-1">
            <Clock className="w-3.5 h-3.5" />
            <span>Next Due: {scheduleData.schedule.find((r: DueInstallmentRow) => r.status !== 'PAID')?.dueDate || 'All Paid'}</span>
          </div>
        </div>

        {/* Card 2: Total Paid Amount */}
        <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-2xs relative overflow-hidden">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Total Amount Paid</span>
            <div className="w-8 h-8 rounded-full bg-emerald-50 text-emerald-700 flex items-center justify-center">
              <Wallet className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-black text-emerald-700">
            {formatCurrency(scheduleData.kpis.totalAmountPaid)}
          </div>
          <div className="text-xs font-medium text-slate-500 mt-1">
            <span>{scheduleData.kpis.paidInstallmentsCount} Paid · {scheduleData.kpis.pendingInstallmentsCount} Pending</span>
          </div>
        </div>

        {/* Card 3: Remaining Balance Due */}
        <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-2xs relative overflow-hidden">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Remaining Balance</span>
            <div className="w-8 h-8 rounded-full bg-slate-100 text-slate-700 flex items-center justify-center">
              <Clock className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-black text-slate-900">
            {formatCurrency(scheduleData.kpis.remainingBalance)}
          </div>
          <div className="text-xs font-medium text-slate-500 mt-1">
            <span>Total Payable: {formatCurrency(scheduleData.kpis.totalPayableWithInterest)}</span>
          </div>
        </div>

        {/* Card 4: Clickable Total Overdue Amount KPI */}
        <button
          type="button"
          onClick={() => setIsOverdueModalOpen(true)}
          className={`text-left p-5 rounded-2xl border shadow-2xs relative overflow-hidden transition-all cursor-pointer hover:shadow-md active:scale-[0.99] ${
            scheduleData.kpis.totalOverdueAmount > 0
              ? 'bg-rose-50/80 border-rose-300 hover:border-rose-400'
              : 'bg-emerald-50/60 border-emerald-200 hover:border-emerald-300'
          }`}
          title="Click to inspect month-wise overdue breakdown"
        >
          <div className="flex items-center justify-between mb-2">
            <span className={`text-xs font-bold uppercase tracking-wider ${
              scheduleData.kpis.totalOverdueAmount > 0 ? 'text-rose-800' : 'text-emerald-800'
            }`}>
              Total Overdue Amount
            </span>
            <div className={`w-8 h-8 rounded-full flex items-center justify-center ${
              scheduleData.kpis.totalOverdueAmount > 0 ? 'bg-rose-200 text-rose-800' : 'bg-emerald-200 text-emerald-800'
            }`}>
              <AlertCircle className="w-4 h-4" />
            </div>
          </div>
          <div className={`text-2xl font-black ${
            scheduleData.kpis.totalOverdueAmount > 0 ? 'text-rose-700' : 'text-emerald-800'
          }`}>
            {formatCurrency(scheduleData.kpis.totalOverdueAmount)}
          </div>
          <div className="text-xs font-semibold mt-1 flex items-center justify-between gap-2">
            <span className={scheduleData.kpis.totalOverdueAmount > 0 ? 'text-rose-700' : 'text-emerald-700'}>
              {scheduleData.kpis.overdueInstallmentsCount} Overdue Month{scheduleData.kpis.overdueInstallmentsCount !== 1 ? 's' : ''}
            </span>
            <span className="text-[10px] underline font-bold text-slate-600">View Breakdown &rarr;</span>
          </div>
        </button>
      </div>

      {/* Comprehensive Payment & Disbursal Interest Calculation Card */}
      {(() => {
        const k = scheduleData.kpis;
        const chitVal = k.chitValue;
        const duration = k.durationMonths;
        const baseMonthlyDue = k.baseMonthlyDue;
        const monthlyInterest = k.postDrawInterestAmount;
        const postDrawMonthlyDue = k.postDrawMonthlyDue;

        const isDisbursed = Boolean(scheduleData.isWithdrawn);
        const disbursedAmount = k.netPrizeOnDisbursal;

        const totalPaid = k.totalAmountPaid;
        const totalPayableWithInterest = k.totalPayableWithInterest;
        const remainingToPay = k.remainingBalance;
        const completedMonths = k.paidInstallmentsCount;
        const pendingMonths = k.pendingInstallmentsCount;
        const overdueMonths = k.overdueInstallmentsCount;
        const totalOverdue = k.totalOverdueAmount;

        return (
          <div className="bg-gradient-to-br from-amber-50/60 via-white to-slate-50/70 p-5 rounded-2xl border border-amber-200/80 shadow-2xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-amber-200/60">
              <div className="flex items-center gap-2.5">
                <div className={`p-2 rounded-xl shrink-0 ${isDisbursed ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-900'}`}>
                  <Award className="w-5 h-5" />
                </div>
                <div>
                  <h4 className="font-black text-sm text-slate-900 tracking-tight flex items-center gap-1.5">
                    <span>{isDisbursed ? 'Prize Disbursed & Repayment Calculation (With Interest)' : 'Prize Disbursal & Installment Repayment Structure'}</span>
                  </h4>
                  <p className="text-xs text-slate-500 font-medium">
                    {isDisbursed
                      ? `Prize disbursed at Month ${scheduleData.disbursalMonthIndex}. ${k.postDrawInterestPct}% monthly fee (${formatCurrency(monthlyInterest)}) applies from Month ${scheduleData.disbursalMonthIndex + 1} onwards.`
                      : `Configured rules: ${k.foremanCommissionPct}% foreman commission, ${k.postDrawInterestPct}% post-draw monthly charge after withdrawal.`}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                {isStaffOrAdmin && (
                  <button
                    type="button"
                    onClick={handleOpenWithdrawalModal}
                    className="px-3 py-1 rounded-full text-xs font-bold bg-white hover:bg-amber-50 text-amber-900 border border-amber-300 shadow-2xs cursor-pointer transition-colors"
                  >
                    {isDisbursed ? 'Edit Withdrawal / Interest' : '+ Record Prize Withdrawal'}
                  </button>
                )}
                {isDisbursed ? (
                  <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-black bg-emerald-100 text-emerald-800 border border-emerald-300">
                    <CheckCircle2 className="w-3.5 h-3.5" /> Disbursed (M{scheduleData.disbursalMonthIndex}) ✓
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-bold bg-blue-100 text-blue-900 border border-blue-300">
                    Eligible: {formatCurrency(k.currentEligiblePrizeAmount)}
                  </span>
                )}
              </div>
            </div>

            {/* 6 Key Metric Financial Tiles (All Powered by Same Backend KPIs) */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              {/* Tile 1: Net Prize on Disbursal */}
              <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-2xs">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
                  {isDisbursed ? 'Net Prize Disbursed' : 'Net Prize on Disbursal'}
                </span>
                <p className="text-lg font-black text-slate-900 mt-0.5">
                  {formatCurrency(disbursedAmount)}
                </p>
                <span className="text-[10px] text-slate-400 font-medium">
                  {100 - k.foremanCommissionPct}% Pool ({k.foremanCommissionPct}% fee)
                </span>
              </div>

              {/* Tile 2: Post-Draw Monthly Due */}
              <div className={`p-3.5 rounded-xl border shadow-2xs ${isDisbursed ? 'bg-amber-50/70 border-amber-300' : 'bg-white border-slate-200'}`}>
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-600 block">
                  Post-Draw Monthly Due
                </span>
                <p className={`text-lg font-black mt-0.5 ${isDisbursed ? 'text-amber-900' : 'text-slate-900'}`}>
                  {formatCurrency(postDrawMonthlyDue)} <span className="text-[10px] font-normal text-slate-500">/mo</span>
                </p>
                <span className="text-[10px] text-amber-800 font-semibold block truncate" title={`${formatCurrency(baseMonthlyDue)} base + ${formatCurrency(monthlyInterest)} (${k.postDrawInterestPct}% interest)`}>
                  {formatCurrency(baseMonthlyDue)} + {formatCurrency(monthlyInterest)} ({k.postDrawInterestPct}%)
                </span>
              </div>

              {/* Tile 3: Total Payable (With Interest) */}
              <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-2xs">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
                  Total Payable (With Interest)
                </span>
                <p className="text-lg font-black text-slate-900 mt-0.5">
                  {formatCurrency(totalPayableWithInterest)}
                </p>
                <span className="text-[10px] text-slate-400 font-medium">
                  Across {duration} Months
                </span>
              </div>

              {/* Tile 4: Total Amount Paid */}
              <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-2xs">
                <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 block">
                  Total Amount Paid
                </span>
                <p className="text-lg font-black text-emerald-700 mt-0.5">
                  {formatCurrency(totalPaid)}
                </p>
                <span className="text-[10px] text-slate-500 font-medium">
                  {completedMonths} Paid Installments
                </span>
              </div>

              {/* Tile 5: Remaining Balance */}
              <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-2xs">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-700 block">
                  Remaining Balance
                </span>
                <p className="text-lg font-black text-slate-900 mt-0.5">
                  {formatCurrency(remainingToPay)}
                </p>
                <span className="text-[10px] text-slate-500 font-medium">
                  {pendingMonths} Pending · {k.unpaidInstallmentsCount} Left
                </span>
              </div>

              {/* Tile 6: Clickable Total Overdue Amount */}
              <button
                type="button"
                onClick={() => setIsOverdueModalOpen(true)}
                className={`text-left p-3.5 rounded-xl border shadow-2xs transition-all cursor-pointer hover:shadow-sm ${
                  totalOverdue > 0
                    ? 'bg-rose-50/90 border-rose-300 hover:border-rose-400'
                    : 'bg-white border-emerald-200'
                }`}
              >
                <span className="text-[10px] font-bold uppercase tracking-wider text-rose-700 block">
                  Total Overdue
                </span>
                <p className={`text-lg font-black mt-0.5 ${totalOverdue > 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
                  {formatCurrency(totalOverdue)}
                </p>
                <span className="text-[10px] text-rose-600 font-bold underline">
                  {overdueMonths} Overdue Month{overdueMonths !== 1 ? 's' : ''} &rarr;
                </span>
              </button>
            </div>

            {/* Explanatory Note */}
            <div className="bg-white/95 p-3 rounded-xl border border-amber-200/80 text-xs text-slate-700 flex items-start gap-2.5">
              <Info className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <div className="text-[11px] leading-relaxed">
                <strong>Financial Calculation Details: </strong>
                {isDisbursed ? (
                  <span>
                    Prize money of <strong className="text-slate-900 font-bold">{formatCurrency(disbursedAmount)}</strong> was disbursed at Month {scheduleData.disbursalMonthIndex}.
                    From Month {scheduleData.disbursalMonthIndex + 1} onwards, monthly installment is <strong className="text-slate-900 font-bold">{formatCurrency(postDrawMonthlyDue)}</strong>{' '}
                    ({formatCurrency(baseMonthlyDue)} base + {k.postDrawInterestPct}% post-draw charge of {formatCurrency(monthlyInterest)}).
                    Total Payable: <strong>{formatCurrency(totalPayableWithInterest)}</strong> · Paid: <strong className="text-emerald-700">{formatCurrency(totalPaid)}</strong> ({completedMonths} paid) ·{' '}
                    Remaining: <strong>{formatCurrency(remainingToPay)}</strong> ({pendingMonths} pending, <span className="text-rose-700 font-bold">{overdueMonths} overdue: {formatCurrency(totalOverdue)}</span>).
                  </span>
                ) : (
                  <span>
                    Standard net prize on disbursal is <strong className="text-slate-900 font-bold">{formatCurrency(disbursedAmount)}</strong> ({100 - k.foremanCommissionPct}% of {formatCurrency(chitVal)} after {k.foremanCommissionPct}% foreman commission).
                    Pre-draw base installment is <strong className="text-slate-900 font-bold">{formatCurrency(baseMonthlyDue)}/month</strong>.
                    After prize withdrawal, {k.postDrawInterestPct}% monthly charge (<strong className="text-slate-800">{formatCurrency(monthlyInterest)}/mo</strong>) applies from the following month onwards (<strong className="text-slate-900">{formatCurrency(postDrawMonthlyDue)}/mo</strong>).
                  </span>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* Complete Month-by-Month Pre-Chart Table */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="font-bold text-slate-900 text-sm sm:text-base flex items-center gap-2">
              <Calendar className="w-4 h-4 text-[#9a6d25]" />
              <span>Full 20-Month Installment & Due Pre-Chart</span>
            </h3>
            <p className="text-xs text-slate-500 font-medium">
              Autocalculated schedule showing monthly dues, due dates, paid on dates, payment status, and prize values
            </p>
          </div>

          <div className="flex items-center gap-2.5 flex-wrap">
            {isStaffOrAdmin && (
              <button
                type="button"
                onClick={handleOpenCustomEntry}
                className="px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 text-xs font-bold transition-all flex items-center gap-1.5 shadow-2xs cursor-pointer active:scale-95"
                title="Record or customize cash/UPI payments for past months and years"
              >
                <Calendar className="w-3.5 h-3.5 text-amber-700" />
                <span>+ Custom / Past Month Payment</span>
              </button>
            )}
            <span className="text-xs font-semibold text-slate-500">
              {scheduleData.completedMonthsCount} of {scheduleData.totalDurationMonths} Paid
            </span>
            <div className="w-28 bg-slate-100 rounded-full h-2 overflow-hidden">
              <div 
                className="bg-emerald-500 h-full rounded-full transition-all"
                style={{ width: `${Math.min(100, (scheduleData.completedMonthsCount / scheduleData.totalDurationMonths) * 100)}%` }}
              />
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50/80 uppercase font-black text-[10px] tracking-wider text-slate-500 border-b border-slate-200">
              <tr>
                <th className="py-3 px-2.5 sm:px-3">Month #</th>
                <th className="py-3 px-2.5 sm:px-3">Due Date</th>
                <th className="py-3 px-2.5 sm:px-3 text-right">Due Amount</th>
                <th className="py-3 px-2.5 sm:px-3 text-right">Eligible Prize Value</th>
                <th className="py-3 px-2.5 sm:px-3 text-center">Status</th>
                <th className="py-3 px-2.5 sm:px-3 text-right">Amount Paid</th>
                <th className="py-3 px-2.5 sm:px-3">Paid Date</th>
                <th className="py-3 px-2.5 sm:px-3">Mode / Ref</th>
                <th className="py-3 px-2.5 sm:px-3 text-center sticky right-0 z-10 bg-slate-50 border-l border-slate-200">Action / Receipt</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {scheduleData.schedule.map((row: DueInstallmentRow) => {
                const isPaid = row.status === 'PAID';
                const isOverdue = row.status === 'OVERDUE' || Boolean(row.isOverdue);
                const isPartial = row.status === 'PARTIALLY_PAID' || Boolean(row.isPartial);
                const isNextDue = !isPaid && row.monthNumber === scheduleData.currentDueMonthIndex;

                return (
                  <tr 
                    key={row.monthNumber} 
                    className={`transition-colors ${
                      isNextDue 
                        ? 'bg-amber-50/50 hover:bg-amber-50' 
                        : isPaid 
                          ? 'hover:bg-slate-50/60' 
                          : 'hover:bg-slate-50/40'
                    }`}
                  >
                    {/* Month # */}
                    <td className="py-3.5 px-4 font-bold text-slate-900 whitespace-nowrap">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="w-6 h-6 rounded-full bg-slate-100 text-slate-700 font-black text-[11px] flex items-center justify-center">
                          {row.monthNumber}
                        </span>
                        <span>{row.monthName}</span>
                        {row.isDisbursalMonth && (
                          <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-purple-100 text-purple-900 border border-purple-200">
                            Disbursed Month
                          </span>
                        )}
                        {row.isPostDisbursalMonth && (
                          <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-amber-100 text-amber-900 border border-amber-300" title="Extra 1% monthly fee added after prize disbursal">
                            +1% Fee Active
                          </span>
                        )}
                      </div>
                    </td>

                    {/* Due Date */}
                    <td className="py-3.5 px-4 font-semibold text-slate-700 whitespace-nowrap">
                      <div className="flex items-center gap-1">
                        <Calendar className="w-3.5 h-3.5 text-slate-400" />
                        <span>{row.dueDate}</span>
                      </div>
                    </td>

                    {/* Due Amount */}
                    <td className="py-3.5 px-4 text-right font-black text-slate-900 whitespace-nowrap">
                      <span className="text-sm">{formatCurrency(row.revisedDue)}</span>
                      {row.isPostDisbursalMonth && (
                        <span className="block text-[10px] text-amber-800 font-semibold">(+1% post-draw fee)</span>
                      )}
                    </td>

                    {/* Eligible Prize Value */}
                    <td className="py-3.5 px-4 text-right whitespace-nowrap font-bold text-purple-900">
                      {scheduleData.isWithdrawn ? (
                        <span className="text-[11px] text-slate-400 italic">Disbursed</span>
                      ) : row.isCompanyMonth ? (
                        <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-black bg-slate-100 text-slate-700 border border-slate-300" title="First month is allocated to company (members cannot withdraw)">
                          COMPANY
                        </span>
                      ) : (
                        formatCurrency(row.eligiblePayout)
                      )}
                    </td>

                    {/* Payment Status Badge */}
                    <td className="py-3.5 px-4 text-center whitespace-nowrap">
                      {isPaid && (
                        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                          <CheckCircle2 className="w-3 h-3 mr-1" /> PAID
                        </span>
                      )}
                      {isOverdue && (
                        <div className="inline-flex flex-col items-center gap-0.5">
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-800 border border-rose-200">
                            <AlertCircle className="w-3 h-3 mr-1" /> {isPartial ? 'OVERDUE · PARTIAL' : 'OVERDUE'}
                          </span>
                          {(row.overdueDays || 0) > 0 && (
                            <span className="text-[9px] font-semibold text-rose-600">{row.overdueDays}d overdue</span>
                          )}
                        </div>
                      )}
                      {!isOverdue && isPartial && (
                        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200">
                          <Clock className="w-3 h-3 mr-1" /> PARTIAL
                        </span>
                      )}
                      {!isPaid && !isPartial && !isOverdue && (
                        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-600 border border-slate-200">
                          DUE
                        </span>
                      )}
                    </td>

                    {/* Amount Paid */}
                    <td className="py-3.5 px-4 text-right font-bold whitespace-nowrap">
                      <span className={row.amountPaid > 0 ? 'text-emerald-700' : 'text-slate-400'}>
                        {row.amountPaid > 0 ? formatCurrency(row.amountPaid) : '—'}
                      </span>
                      {row.outstandingDue > 0 && row.amountPaid > 0 && (
                        <span className="block text-[10px] text-rose-600 font-semibold">
                          Bal: {formatCurrency(row.outstandingDue)}
                        </span>
                      )}
                    </td>

                    {/* Paid Date */}
                    <td className="py-3.5 px-4 whitespace-nowrap text-slate-600 font-medium">
                      {row.paidOn ? (
                        <div className="text-xs font-bold text-slate-800">{row.paidDateOnly || row.paidOn}</div>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>

                    {/* Mode / Ref */}
                    <td className="py-3.5 px-4 whitespace-nowrap">
                      {row.paymentMode ? (
                        <div>
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-bold">
                            {row.paymentMode}
                          </span>
                          {row.receiptNo && (
                            <span className="block font-mono text-[10px] text-slate-400 mt-0.5">
                              {row.receiptNo}
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>

                    {/* Action / Receipt (pinned sticky right so Edit is always reachable) */}
                    <td className={`py-3 px-2.5 sm:px-3 text-center whitespace-nowrap sticky right-0 z-10 border-l border-slate-100 ${isNextDue ? 'bg-amber-50' : 'bg-white'}`}>
                      <div className="flex items-center justify-center gap-1 flex-nowrap">
                        <button
                          onClick={() => setSelectedMonthForDetails(row)}
                          className="px-2 py-1.5 rounded-lg border bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200 transition-all shadow-2xs inline-flex items-center gap-1 text-[11px] font-bold cursor-pointer"
                          title={`View Month ${row.monthNumber} details & payment history (${row.payments?.length || 0} receipts)`}
                        >
                          <span>Details{row.payments && row.payments.length > 0 ? ` (${row.payments.length})` : ''}</span>
                        </button>

                        {row.amountPaid > 0 && (
                          <button
                            onClick={() => handlePrintSlip(row)}
                            className="p-1.5 rounded-lg border bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border-emerald-200 transition-all shadow-2xs active:scale-95 inline-flex items-center gap-1 text-[11px] font-bold cursor-pointer"
                            title="Print Payment Receipt Voucher"
                          >
                            <Printer className="w-3.5 h-3.5" />
                            <span>Receipt</span>
                          </button>
                        )}

                        {isStaffOrAdmin && (
                          <button
                            onClick={() =>
                              row.amountPaid > 0 || (row.payments && row.payments.length > 0)
                                ? handleOpenEditForMonth(row)
                                : handleOpenPayForMonth(row)
                            }
                            className="p-1.5 rounded-lg border bg-amber-50 hover:bg-amber-100 text-amber-900 border-amber-300 transition-all shadow-2xs active:scale-95 inline-flex items-center gap-1 text-[11px] font-bold cursor-pointer"
                            title={row.amountPaid > 0 ? 'Edit Cash / UPI Amount & Payment Date' : `Record / Edit Month ${row.monthNumber} Payment`}
                          >
                            <Pencil className="w-3.5 h-3.5 text-amber-700" />
                            <span>Edit</span>
                          </button>
                        )}

                        {!isPaid && (
                          <button
                            onClick={() => handleOpenPayForMonth(row)}
                            className="px-2.5 py-1.5 rounded-lg bg-linear-to-r from-amber-600 to-[#9a6d25] hover:from-amber-700 hover:to-[#855c1b] text-white text-[11px] font-bold shadow-xs inline-flex items-center gap-1 active:scale-95 transition-all cursor-pointer"
                            title={`Pay Month ${row.monthNumber} Remaining (${formatCurrency(row.outstandingDue || row.revisedDue)})`}
                          >
                            <QrCode className="w-3.5 h-3.5" />
                            <span>{row.amountPaid > 0 ? 'Pay Due' : 'Pay Now'}</span>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* MODAL: Installment Payment with Admin Bank Details & QR Code */}
      {isPayModalOpen && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-50 p-4 animate-in fade-in duration-150">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg border border-slate-200 flex flex-col overflow-hidden max-h-[92vh] animate-in zoom-in-95 duration-150">
            {/* Modal Header */}
            <div className="px-6 py-4 bg-[#1f1a14] text-white flex justify-between items-center shrink-0">
              <div>
                <h3 className="text-base font-bold text-white flex items-center gap-2">
                  {isEditMode ? <Pencil className="w-4 h-4 text-amber-400" /> : <CreditCard className="w-4 h-4 text-amber-400" />}
                  <span>
                    {isEditMode
                      ? `Edit Month ${selectedMonthNumber} Payment Record`
                      : selectedMonthForPay
                      ? `Pay Month ${selectedMonthForPay.monthNumber} (${selectedMonthForPay.monthName}) Installment`
                      : `Record Installment Payment - Month ${selectedMonthNumber}`}
                  </span>
                </h3>
                <p className="text-xs text-amber-200/80 mt-0.5">
                  Customer: <strong>{scheduleData.customerName}</strong> · Group: <strong>{scheduleData.groupName || scheduleData.groupId}</strong>
                </p>
              </div>
              <button 
                onClick={() => {
                  setIsPayModalOpen(false);
                  setSelectedMonthForPay(null);
                  setIsEditMode(false);
                  setEditingTxnId(null);
                }} 
                className="text-white/70 hover:text-white p-1 rounded-lg hover:bg-white/10 transition-colors cursor-pointer"
              >
                ✕
              </button>
            </div>

            {paySuccessMsg ? (
              <div className="p-8 text-center space-y-3">
                <div className="w-14 h-14 mx-auto rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center text-2xl font-bold">
                  ✓
                </div>
                <h4 className="text-lg font-bold text-slate-800">Payment Submitted!</h4>
                <p className="text-sm text-slate-600">{paySuccessMsg}</p>
              </div>
            ) : (
              <form 
                onSubmit={(e) => { 
                  e.preventDefault(); 
                  handleRecordPayment(); 
                }} 
                data-smart-enter="true" 
                className="p-5 sm:p-6 space-y-4 overflow-y-auto min-h-0 flex-1"
              >
                {/* Due Amount Highlight Banner */}
                {payErrorMsg && (
                  <div className="p-3 rounded-xl border border-rose-200 bg-rose-50 text-xs font-bold text-rose-700 flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{payErrorMsg}</span>
                  </div>
                )}

                <div className="p-4 rounded-xl border border-amber-200 bg-amber-50/70 flex items-center justify-between">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wider text-amber-800">
                      {isEditMode 
                        ? `Editing Payment for Month ${selectedMonthNumber}`
                        : selectedMonthForPay
                        ? `Month ${selectedMonthForPay.monthNumber} Due Amount (with interest)`
                        : 'Installment Payable Amount'}
                    </p>
                    <p className="text-2xl font-black text-slate-900 mt-0.5">
                      {formatCurrency(Number(payAmount) || 0)}
                    </p>
                  </div>
                  <div className="text-right">
                    <span className="text-xs font-bold px-2.5 py-1 rounded-md bg-amber-100 text-amber-900 border border-amber-300">
                      {selectedMonthForPay ? `Due: ${selectedMonthForPay.dueDate}` : 'Immediate Due'}
                    </span>
                  </div>
                </div>

                {/* Chit Installment Month Selection for Historical / Past Year Payments */}
                {isStaffOrAdmin && (
                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1 flex items-center gap-1.5">
                      <Calendar className="w-3.5 h-3.5 text-[#9a6d25]" />
                      <span>Chit Installment Month Period *</span>
                    </label>
                    <select
                      value={selectedMonthNumber}
                      onChange={(e) => handleMonthChange(Number(e.target.value))}
                      className="w-full border border-slate-300 rounded-xl px-3.5 py-2.5 text-xs font-bold text-slate-900 bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#9a6d25]"
                    >
                      {scheduleData.schedule.map((m) => (
                        <option key={m.monthNumber} value={m.monthNumber}>
                          Month {m.monthNumber} ({m.monthName}) — Due: {formatCurrency(m.revisedDue)} {m.status === 'PAID' ? '(PAID ✓)' : m.status === 'PARTIALLY_PAID' ? '(PARTIALLY PAID)' : ''}
                        </option>
                      ))}
                    </select>
                    <p className="text-[10px] text-slate-500 mt-1">
                      Choose which historical or current installment period this transaction applies to.
                    </p>
                  </div>
                )}

                {/* Payment Date Input (without time) */}
                {isStaffOrAdmin && (
                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1 flex items-center gap-1.5">
                      <Calendar className="w-3.5 h-3.5 text-[#9a6d25]" />
                      <span>Payment Date *</span>
                    </label>
                    <input
                      type="date"
                      value={paymentDate}
                      onChange={(e) => setPaymentDate(e.target.value)}
                      className="w-full border border-slate-300 rounded-xl px-3.5 py-2 text-xs font-mono font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#9a6d25]"
                    />
                    <p className="text-[10px] text-slate-500 mt-1">
                      Payment record date. Select past or current date without needing any time entry.
                    </p>
                  </div>
                )}

                {/* Amount to Pay */}
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-bold uppercase tracking-wider text-slate-700">
                      Amount Payable (₹) *
                    </label>
                    {!isStaffOrAdmin && (
                      <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-50 text-amber-900 border border-amber-300 flex items-center gap-1">
                        <Lock className="w-2.5 h-2.5 text-amber-800" /> Fixed Due Amount
                      </span>
                    )}
                  </div>
                  <input
                    type="number"
                    readOnly={!isStaffOrAdmin}
                    className={`w-full border rounded-xl px-3.5 py-2.5 text-sm font-bold focus:outline-none transition-colors ${
                      !isStaffOrAdmin 
                        ? 'bg-slate-100 text-slate-800 border-slate-300 cursor-not-allowed select-none' 
                        : 'bg-white text-slate-900 border-slate-300 focus:ring-2 focus:ring-[#9a6d25]'
                    }`}
                    value={payAmount}
                    onChange={(e) => {
                      if (isStaffOrAdmin) {
                        setPayAmount(e.target.value);
                      }
                    }}
                    placeholder="Enter amount..."
                  />
                  {!isStaffOrAdmin && (
                    <div className="mt-1.5 p-2 bg-amber-50/70 border border-amber-200/80 rounded-lg text-[11px] text-amber-950 space-y-0.5">
                      <div className="flex justify-between">
                        <span className="text-amber-800">Base Installment Due:</span>
                        <span className="font-bold">
                          {formatCurrency(selectedMonthForPay?.originalDue ?? selectedMonthForPay?.grossDue ?? Math.round((scheduleData?.chitValue || 100000) / (scheduleData?.totalDurationMonths || 20)))}
                        </span>
                      </div>
                      {(selectedMonthForPay?.interestCharge ?? 0) > 0 && (
                        <div className="flex justify-between text-purple-900">
                          <span>Post-Draw Prize Fee (+{scheduleData?.postDrawInterestPct ?? 1}%):</span>
                          <span className="font-bold">+{formatCurrency(Number(selectedMonthForPay?.interestCharge || 0))}</span>
                        </div>
                      )}
                      {(selectedMonthForPay?.amountPaid ?? 0) > 0 && (
                        <div className="flex justify-between text-emerald-800">
                          <span>Already Paid:</span>
                          <span className="font-bold">-{formatCurrency(Number(selectedMonthForPay?.amountPaid || 0))}</span>
                        </div>
                      )}
                      <div className="flex justify-between pt-1 border-t border-amber-200/60 font-black text-slate-900">
                        <span>Total Payable Amount:</span>
                        <span>{formatCurrency(Number(payAmount) || 0)}</span>
                      </div>
                      <p className="text-[10px] text-slate-500 pt-1 border-t border-amber-200/50">
                        🔒 Note: Amount is strictly fixed by the system to match your official due schedule. Partial payments cannot be submitted.
                      </p>
                    </div>
                  )}
                </div>

                {/* Payment Mode Selector */}
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5">
                    Payment Mode *
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    {(['UPI', 'Bank Transfer', 'Cash'] as const).map(mode => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => setPayMode(mode)}
                        className={`py-2 px-3 text-xs font-bold rounded-xl border text-center transition-all ${
                          payMode === mode
                            ? 'bg-[#9a6d25] text-white border-[#9a6d25] shadow-xs'
                            : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {mode === 'UPI' && 'UPI / QR'}
                        {mode === 'Bank Transfer' && 'Bank Transfer'}
                        {mode === 'Cash' && 'Cash'}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Admin Designated Company Bank Details & QR Code */}
                {(() => {
                  const activeCompanyBanks = getStoredBankAccounts().filter(b => b.status === 'ACTIVE');
                  const assignedBankResult = resolveBankForPayment(scheduleData.customerId, scheduleData.groupId, scheduleData.groupName);
                  const b = assignedBankResult.bank || activeCompanyBanks[0];

                  if (!b) return null;

                  return (
                    <div className="space-y-3">
                      {/* Fixed & Read-only Designated Bank Account */}
                      <div>
                        <div className="flex items-center justify-between mb-1.5">
                          <label className="text-[11px] font-bold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
                            <Landmark className="w-3.5 h-3.5 text-[#9a6d25]" />
                            <span>Receiving Bank Account</span>
                          </label>
                          <span className="text-[10px] text-amber-900 font-bold bg-amber-100 border border-amber-300 px-2 py-0.5 rounded-full flex items-center gap-1">
                            <Lock className="w-2.5 h-2.5 text-amber-800" /> Admin Assigned
                          </span>
                        </div>
                        <div className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="w-8 h-8 rounded-lg bg-[#9a6d25] text-white flex items-center justify-center font-bold text-xs shrink-0 shadow-2xs">
                              {b.bankName.slice(0, 2).toUpperCase()}
                            </div>
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-slate-900 truncate">
                                {b.bankName} <span className="font-mono text-slate-500 font-medium">(A/C •••• {b.accountNumber.slice(-4)})</span>
                              </p>
                              <p className="text-[10px] text-slate-500 truncate">
                                {b.accountHolderName} · {b.accountType} A/C
                              </p>
                            </div>
                          </div>
                          <span className="text-[10px] font-medium text-slate-400 bg-slate-200/60 px-2 py-0.5 rounded-md shrink-0 ml-2">
                            Locked
                          </span>
                        </div>
                      </div>

                      {/* UPI QR Code Block */}
                      {payMode === 'UPI' && (
                        <div className="bg-amber-50/80 border border-amber-200 rounded-xl p-3.5 space-y-3">
                          <div className="flex items-center justify-between pb-2 border-b border-amber-200">
                            <span className="text-xs font-bold text-amber-950 flex items-center gap-1.5">
                              <QrCode className="w-4 h-4 text-amber-700" /> Scan UPI QR or Pay to UPI ID
                            </span>
                            <span className="text-[10px] bg-amber-200/70 text-amber-900 font-bold px-2 py-0.5 rounded-full">
                              {b.bankName}
                            </span>
                          </div>

                          <div className="flex items-center gap-3">
                            <div className="w-24 h-24 bg-white p-1 rounded-lg border border-amber-200 shrink-0 shadow-2xs">
                              <img 
                                src={b.qrCodeUrl || generateUpiQrBadge(b.upiId, b.accountHolderName, Number(payAmount) || undefined)} 
                                alt="UPI QR" 
                                className="w-full h-full object-contain"
                              />
                            </div>
                            <div className="overflow-hidden flex-1 space-y-1.5">
                              <p className="text-[11px] font-bold text-slate-800">{b.accountHolderName}</p>
                              <div className="flex items-center justify-between bg-white px-2.5 py-1 rounded-md border border-amber-200">
                                <span className="font-mono text-xs font-bold text-amber-950 truncate">{b.upiId}</span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    navigator.clipboard.writeText(b.upiId);
                                    setCopiedKey('modal-upi');
                                    setTimeout(() => setCopiedKey(null), 2000);
                                  }}
                                  className="text-amber-800 hover:text-amber-950 p-1 rounded transition-colors shrink-0"
                                  title="Copy UPI ID"
                                >
                                  {copiedKey === 'modal-upi' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                                </button>
                              </div>
                              <p className="text-[10px] text-amber-800">
                                Scan using GPay, PhonePe, Paytm, or BHIM UPI app.
                              </p>
                            </div>
                          </div>
                        </div>
                      )}

                      {/* Bank Transfer Details Block */}
                      {payMode === 'Bank Transfer' && (
                        <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-2.5">
                          <div className="flex items-center justify-between pb-2 border-b border-slate-200">
                            <span className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                              <Landmark className="w-4 h-4 text-[#9a6d25]" /> Designated Bank Transfer Details
                            </span>
                            <span className="text-[10px] bg-slate-200 text-slate-800 font-bold px-2 py-0.5 rounded-full">
                              {b.bankName}
                            </span>
                          </div>

                          <div className="grid grid-cols-2 gap-2 text-xs">
                            <div className="bg-white p-2 rounded-lg border border-slate-200">
                              <span className="text-[10px] text-slate-500 uppercase font-bold block">Account Number</span>
                              <div className="flex items-center justify-between mt-0.5">
                                <span className="font-mono font-bold text-slate-900 text-[11px] truncate">{b.accountNumber}</span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    navigator.clipboard.writeText(b.accountNumber);
                                    setCopiedKey('modal-acc');
                                    setTimeout(() => setCopiedKey(null), 2000);
                                  }}
                                  className="text-slate-400 hover:text-slate-700 p-0.5 rounded transition-colors shrink-0"
                                  title="Copy Account Number"
                                >
                                  {copiedKey === 'modal-acc' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                                </button>
                              </div>
                            </div>

                            <div className="bg-white p-2 rounded-lg border border-slate-200">
                              <span className="text-[10px] text-slate-500 uppercase font-bold block">IFSC Code</span>
                              <div className="flex items-center justify-between mt-0.5">
                                <span className="font-mono font-bold text-slate-900 text-[11px]">{b.ifscCode}</span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    navigator.clipboard.writeText(b.ifscCode);
                                    setCopiedKey('modal-ifsc');
                                    setTimeout(() => setCopiedKey(null), 2000);
                                  }}
                                  className="text-slate-400 hover:text-slate-700 p-0.5 rounded transition-colors shrink-0"
                                  title="Copy IFSC"
                                >
                                  {copiedKey === 'modal-ifsc' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                                </button>
                              </div>
                            </div>
                          </div>

                          <div className="text-[10px] text-slate-500 pt-1 space-y-0.5">
                            <p><strong>Beneficiary:</strong> {b.accountHolderName}</p>
                            <p><strong>Branch:</strong> {b.branch || 'Main Branch'} · {b.accountType} Account</p>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* Reference Number / UTR */}
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1">
                    {payMode === 'Cash' ? 'Cash Receipt / Officer Notes' : 'Transaction Reference / UTR Number *'}
                  </label>
                  <input
                    type="text"
                    className="w-full border border-slate-300 rounded-xl px-3.5 py-2 text-xs font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#9a6d25]"
                    placeholder={payMode === 'Cash' ? 'e.g. Received at counter by branch manager' : 'e.g. 12-digit UTR: 429182749102'}
                    value={payRef}
                    onChange={(e) => setPayRef(e.target.value)}
                  />
                </div>

                {/* Screenshot Upload for Online / UPI / Bank Transfer */}
                {payMode !== 'Cash' && (
                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1">
                      Upload Payment Proof Screenshot (Optional)
                    </label>
                    <div className="border border-dashed border-slate-300 hover:border-[#9a6d25] rounded-xl p-3 bg-slate-50 transition-colors">
                      <input
                        type="file"
                        accept="image/*"
                        id="modal-proof-upload"
                        onChange={handleScreenshotUpload}
                        className="hidden"
                      />
                      <label 
                        htmlFor="modal-proof-upload"
                        className="flex items-center justify-center gap-2 cursor-pointer text-xs font-bold text-[#9a6d25] hover:text-[#7d561a]"
                      >
                        <Upload className="w-4 h-4" />
                        <span>{screenshotName ? `Selected: ${screenshotName}` : 'Click to select screenshot (Max 5MB)'}</span>
                      </label>
                      {payScreenshot && (
                        <div className="mt-2 text-center">
                          <img 
                            src={payScreenshot} 
                            alt="Payment Proof" 
                            className="max-h-24 mx-auto rounded-lg border border-slate-200 object-contain shadow-2xs" 
                          />
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* Action Buttons */}
                <div className="flex items-center justify-between gap-2.5 pt-3 border-t border-slate-100">
                  {isEditMode && isStaffOrAdmin ? (
                    <button
                      type="button"
                      onClick={handleDeletePayment}
                      className="px-3.5 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold rounded-xl text-xs border border-rose-200 transition-colors flex items-center gap-1 cursor-pointer"
                      title="Void and delete this payment record"
                    >
                      <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                      <span>Void / Delete</span>
                    </button>
                  ) : <div />}

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setIsPayModalOpen(false);
                        setSelectedMonthForPay(null);
                        setIsEditMode(false);
                        setEditingTxnId(null);
                      }}
                      className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-xs transition-colors cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={!payAmount || Number(payAmount) <= 0 || isSavingPayment}
                      className="px-5 py-2 bg-[#9a6d25] hover:bg-[#855c1b] text-white font-bold rounded-xl text-xs shadow-xs disabled:opacity-50 transition-all flex items-center gap-1.5 cursor-pointer"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>
                        {isSavingPayment
                          ? 'Saving...'
                          : isEditMode
                          ? 'Update Payment Record'
                          : isCustomerView
                          ? 'Submit Payment Proof'
                          : 'Save & Update Chart'}
                      </span>
                    </button>
                  </div>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* MODAL: Clickable Total Overdue Month-Wise Breakdown */}
      {isOverdueModalOpen && scheduleData && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-50 p-4 animate-in fade-in duration-150">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-5xl border border-slate-200 flex flex-col overflow-hidden max-h-[90vh]">
            <div className="px-6 py-4 bg-rose-900 text-white flex justify-between items-center shrink-0">
              <div>
                <h3 className="text-base font-bold flex items-center gap-2">
                  <AlertCircle className="w-5 h-5 text-rose-200" />
                  <span>Month-Wise Overdue Breakdown — {scheduleData.customerName}</span>
                </h3>
                <p className="text-xs text-rose-100 mt-0.5">
                  Group: <strong>{scheduleData.groupName}</strong> (#{scheduleData.ticketNumber}) · Plan: <strong>{scheduleData.scheme}</strong> · Click any overdue month to open its payment details
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsOverdueModalOpen(false)}
                className="text-white/80 hover:text-white p-1.5 rounded-lg hover:bg-white/10 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="p-5 overflow-y-auto flex-1 space-y-4">
              {(() => {
                const overdueRows = scheduleData.schedule.filter((r) => r.isOverdue && r.outstandingDue > 0);
                if (overdueRows.length === 0) {
                  return (
                    <div className="py-12 text-center text-slate-500">
                      <CheckCircle2 className="w-10 h-10 text-emerald-500 mx-auto mb-2" />
                      <p className="font-bold text-slate-800">No Overdue Installments</p>
                      <p className="text-xs mt-1">All past due dates for this chit are completely paid.</p>
                    </div>
                  );
                }
                return (
                  <div className="overflow-x-auto border border-slate-200 rounded-xl">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 text-[10px] font-black uppercase tracking-wider text-slate-600 border-b border-slate-200">
                        <tr>
                          <th className="py-3 px-3">Customer / Group / Plan</th>
                          <th className="py-3 px-3">Month</th>
                          <th className="py-3 px-3">Due Date</th>
                          <th className="py-3 px-3 text-right">Original Due</th>
                          <th className="py-3 px-3 text-right">Post-Draw Int.</th>
                          <th className="py-3 px-3 text-right">Paid</th>
                          <th className="py-3 px-3 text-right">Outstanding</th>
                          <th className="py-3 px-3 text-center">Overdue Days</th>
                          <th className="py-3 px-3 text-center">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {overdueRows.map((row) => (
                          <tr
                            key={row.monthNumber}
                            onClick={() => {
                              setIsOverdueModalOpen(false);
                              setSelectedMonthForDetails(row);
                            }}
                            className="hover:bg-rose-50/50 cursor-pointer transition-colors"
                            title={`Click to open Month ${row.monthNumber} (${row.monthName}) payment details`}
                          >
                            <td className="py-3 px-3">
                              <div className="font-bold text-slate-900">{scheduleData.customerName}</div>
                              <div className="text-[11px] text-slate-500">{scheduleData.groupName} · {scheduleData.scheme}</div>
                            </td>
                            <td className="py-3 px-3 font-bold text-slate-900 whitespace-nowrap">
                              M{row.monthNumber} · {row.monthName}
                            </td>
                            <td className="py-3 px-3 whitespace-nowrap text-slate-700">{row.dueDate}</td>
                            <td className="py-3 px-3 text-right font-semibold">{formatCurrency(row.originalDue)}</td>
                            <td className="py-3 px-3 text-right text-amber-800 font-semibold">
                              {row.interestCharge > 0 ? `+${formatCurrency(row.interestCharge)}` : '—'}
                            </td>
                            <td className="py-3 px-3 text-right font-bold text-emerald-700">
                              {formatCurrency(row.amountPaid)}
                            </td>
                            <td className="py-3 px-3 text-right font-black text-rose-700">
                              {formatCurrency(row.outstandingDue)}
                            </td>
                            <td className="py-3 px-3 text-center font-bold text-rose-700">
                              {row.overdueDays || 1} d
                            </td>
                            <td className="py-3 px-3 text-center">
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-800 border border-rose-200">
                                {row.isPartial ? 'OVERDUE · PARTIAL' : 'OVERDUE'}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot className="bg-rose-50 border-t-2 border-rose-200 font-black text-xs">
                        <tr>
                          <td colSpan={6} className="py-3 px-3 text-right text-slate-800">
                            TOTAL OVERDUE ({overdueRows.length} Months):
                          </td>
                          <td className="py-3 px-3 text-right text-rose-700 text-sm">
                            {formatCurrency(scheduleData.kpis.totalOverdueAmount)}
                          </td>
                          <td colSpan={2}></td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                );
              })()}
            </div>

            <div className="px-6 py-3 bg-slate-50 border-t border-slate-200 flex justify-end">
              <button
                type="button"
                onClick={() => setIsOverdueModalOpen(false)}
                className="px-4 py-2 bg-slate-200 hover:bg-slate-300 text-slate-800 font-bold rounded-xl text-xs cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: Month-Wise Independent Payment Details, History & Partial Payments */}
      {selectedMonthForDetails && scheduleData && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-50 p-4 animate-in fade-in duration-150">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl border border-slate-200 flex flex-col overflow-hidden max-h-[90vh]">
            <div className="px-6 py-4 bg-[#1f1a14] text-white flex justify-between items-center shrink-0">
              <div>
                <h3 className="text-base font-bold">
                  Month {selectedMonthForDetails.monthNumber} ({selectedMonthForDetails.monthName}) — Payment Details
                </h3>
                <p className="text-xs text-amber-200/80 mt-0.5">
                  {scheduleData.customerName} · {scheduleData.groupName} (#{scheduleData.ticketNumber}) · Due Date: {selectedMonthForDetails.dueDate}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedMonthForDetails(null)}
                className="text-white/80 hover:text-white p-1.5 rounded-lg hover:bg-white/10 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              {/* Month Balance Summary Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                  <span className="text-[10px] font-bold uppercase text-slate-500 block">Installment Due</span>
                  <span className="text-base font-black text-slate-900">{formatCurrency(selectedMonthForDetails.revisedDue)}</span>
                  {selectedMonthForDetails.interestCharge > 0 && (
                    <span className="text-[10px] text-amber-800 block">
                      Incl. +{formatCurrency(selectedMonthForDetails.interestCharge)} interest
                    </span>
                  )}
                </div>
                <div className="p-3 bg-emerald-50 rounded-xl border border-emerald-200">
                  <span className="text-[10px] font-bold uppercase text-emerald-700 block">Amount Paid</span>
                  <span className="text-base font-black text-emerald-700">{formatCurrency(selectedMonthForDetails.amountPaid)}</span>
                </div>
                <div className="p-3 bg-rose-50 rounded-xl border border-rose-200">
                  <span className="text-[10px] font-bold uppercase text-rose-700 block">Outstanding</span>
                  <span className="text-base font-black text-rose-700">{formatCurrency(selectedMonthForDetails.outstandingDue)}</span>
                </div>
                <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                  <span className="text-[10px] font-bold uppercase text-slate-500 block">Status</span>
                  <span className="text-xs font-black text-slate-900 mt-1 block">
                    {selectedMonthForDetails.status}
                    {(selectedMonthForDetails.overdueDays || 0) > 0 ? ` (${selectedMonthForDetails.overdueDays}d)` : ''}
                  </span>
                </div>
              </div>

              {/* Payment History for THIS Specific Month */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <h4 className="text-xs font-black uppercase tracking-wider text-slate-700">
                    Recorded Receipts for Month {selectedMonthForDetails.monthNumber} ({selectedMonthForDetails.payments?.length || 0})
                  </h4>
                  {selectedMonthForDetails.outstandingDue > 0 && (
                    <button
                      type="button"
                      onClick={() => handleOpenPayForMonth(selectedMonthForDetails)}
                      className="px-3 py-1.5 rounded-lg bg-[#9a6d25] hover:bg-[#855c1b] text-white text-xs font-bold shadow-xs cursor-pointer"
                    >
                      + Add Payment ({formatCurrency(selectedMonthForDetails.outstandingDue)})
                    </button>
                  )}
                </div>

                {selectedMonthForDetails.payments && selectedMonthForDetails.payments.length > 0 ? (
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                    {selectedMonthForDetails.payments.map((p, idx) => (
                      <div key={p.receiptNumber || p.receiptId || idx} className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-white hover:bg-slate-50">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-xs font-bold text-slate-900">{p.receiptNumber}</span>
                            <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-bold">
                              {p.paymentMode}
                            </span>
                            {p.referenceNo && (
                              <span className="text-[11px] font-mono text-slate-500">Ref: {p.referenceNo}</span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            Date: {new Date(p.paymentDate).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
                            {p.executive ? ` · By ${p.executive}` : ''}
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-black text-emerald-700 mr-2">{formatCurrency(p.amount)}</span>
                          <button
                            type="button"
                            onClick={() => handlePrintSlip({ ...selectedMonthForDetails, amountPaid: p.amount, receiptNo: p.receiptNumber, referenceNo: p.referenceNo, paymentMode: p.paymentMode, paidOn: new Date(p.paymentDate).toLocaleDateString('en-IN') })}
                            className="p-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-bold cursor-pointer"
                            title="Print Receipt"
                          >
                            <Printer className="w-3.5 h-3.5" />
                          </button>
                          {isStaffOrAdmin && (
                            <>
                              <button
                                type="button"
                                onClick={() => handleOpenEditForMonth(selectedMonthForDetails, p)}
                                className="p-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-xs font-bold cursor-pointer"
                                title="Edit Receipt"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteSingleReceipt(selectedMonthForDetails, p.receiptNumber || p.receiptId, p.amount)}
                                className="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold cursor-pointer"
                                title="Delete Receipt"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="p-6 text-center bg-slate-50 rounded-xl border border-slate-200 text-xs text-slate-500">
                    No payments recorded for Month {selectedMonthForDetails.monthNumber} yet.
                  </div>
                )}
              </div>
            </div>

            <div className="px-6 py-3 bg-slate-50 border-t border-slate-200 flex justify-end gap-2">
              {isStaffOrAdmin && selectedMonthForDetails.amountPaid > 0 && (
                <button
                  type="button"
                  onClick={() => handleOpenEditForMonth(selectedMonthForDetails)}
                  className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold cursor-pointer inline-flex items-center gap-1.5"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  <span>Edit Month {selectedMonthForDetails.monthNumber} Payment</span>
                </button>
              )}
              {selectedMonthForDetails.outstandingDue > 0 && (
                <button
                  type="button"
                  onClick={() => handleOpenPayForMonth(selectedMonthForDetails)}
                  className="px-4 py-2 bg-[#9a6d25] hover:bg-[#855c1b] text-white font-bold rounded-xl text-xs cursor-pointer"
                >
                  Record / Pay Month {selectedMonthForDetails.monthNumber}
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelectedMonthForDetails(null)}
                className="px-4 py-2 bg-slate-200 hover:bg-slate-300 text-slate-800 font-bold rounded-xl text-xs cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: Record / Edit Prize Withdrawal & Interest Recalculation */}
      {isWithdrawalModalOpen && scheduleData && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-50 p-4 animate-in fade-in duration-150">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg border border-slate-200 overflow-hidden">
            <div className="px-6 py-4 bg-[#1f1a14] text-white flex justify-between items-center">
              <div>
                <h3 className="text-base font-bold flex items-center gap-2">
                  <Award className="w-4 h-4 text-amber-400" />
                  <span>Prize Withdrawal & Interest Settings</span>
                </h3>
                <p className="text-xs text-amber-200/80">
                  Recalculates future installments from Month {wDisbursedMonth + 1} onwards without altering earlier months.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsWithdrawalModalOpen(false)}
                className="text-white/80 hover:text-white p-1 rounded-lg hover:bg-white/10 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="p-5 space-y-4">
              <label className="flex items-center gap-2.5 p-3 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer">
                <input
                  type="checkbox"
                  checked={wIsWithdrawn}
                  onChange={(e) => setWIsWithdrawn(e.target.checked)}
                  className="w-4 h-4 accent-[#9a6d25]"
                />
                <span className="text-xs font-bold text-slate-800">
                  Customer Has Withdrawn / Disbursed Chit Prize
                </span>
              </label>

              {wIsWithdrawn && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold uppercase text-slate-600 mb-1">Disbursal Month</label>
                    <select
                      value={wDisbursedMonth}
                      onChange={(e) => setWDisbursedMonth(Number(e.target.value))}
                      className="w-full border border-slate-300 rounded-xl px-3 py-2 text-xs font-bold"
                    >
                      {scheduleData.schedule.map((r) => (
                        <option key={r.monthNumber} value={r.monthNumber}>
                          Month {r.monthNumber} ({r.monthName})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold uppercase text-slate-600 mb-1">Withdrawal Date</label>
                    <input
                      type="date"
                      value={wDate}
                      onChange={(e) => setWDate(e.target.value)}
                      className="w-full border border-slate-300 rounded-xl px-3 py-2 text-xs font-mono"
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-[11px] font-bold uppercase text-slate-600">Net Prize Amount (₹)</label>
                      <button
                        type="button"
                        onClick={() => {
                          const rowMatch = scheduleData.schedule.find((r) => r.monthNumber === wDisbursedMonth);
                          const commPctVal = wCommissionPct !== '' && !isNaN(Number(wCommissionPct)) ? Number(wCommissionPct) : 5;
                          const calc = rowMatch && rowMatch.eligiblePayout > 0
                            ? rowMatch.eligiblePayout
                            : Math.round(scheduleData.chitValue * (1 - commPctVal / 100));
                          setWAmount(String(calc));
                        }}
                        className="text-[10px] font-bold text-amber-800 hover:underline cursor-pointer"
                      >
                        Auto-fill M{wDisbursedMonth}
                      </button>
                    </div>
                    <input
                      type="number"
                      value={wAmount}
                      onChange={(e) => setWAmount(e.target.value)}
                      placeholder="Enter prize amount"
                      className="w-full border border-slate-300 rounded-xl px-3 py-2 text-xs font-bold"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold uppercase text-slate-600 mb-1">Payout Mode</label>
                    <select
                      value={wMode}
                      onChange={(e) => setWMode(e.target.value)}
                      className="w-full border border-slate-300 rounded-xl px-3 py-2 text-xs font-bold"
                    >
                      <option value="Bank Transfer">Bank Transfer</option>
                      <option value="UPI">UPI</option>
                      <option value="Cheque">Cheque</option>
                      <option value="Cash">Cash</option>
                    </select>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-600 mb-1">Foreman Commission (%)</label>
                  <input
                    type="number"
                    step="0.1"
                    value={wCommissionPct}
                    onChange={(e) => setWCommissionPct(e.target.value)}
                    className="w-full border border-slate-300 rounded-xl px-3 py-2 text-xs font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-600 mb-1">Post-Draw Interest (%)</label>
                  <input
                    type="number"
                    step="0.1"
                    value={wInterestPct}
                    onChange={(e) => setWInterestPct(e.target.value)}
                    className="w-full border border-slate-300 rounded-xl px-3 py-2 text-xs font-bold"
                  />
                </div>
              </div>

              {wIsWithdrawn && (
                <div>
                  <label className="block text-[11px] font-bold uppercase text-slate-600 mb-1">Reference / Cheque / UTR</label>
                  <input
                    type="text"
                    value={wRef}
                    onChange={(e) => setWRef(e.target.value)}
                    placeholder="e.g. DISB-904821"
                    className="w-full border border-slate-300 rounded-xl px-3 py-2 text-xs font-mono"
                  />
                </div>
              )}

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsWithdrawalModalOpen(false)}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-xs cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={savingWithdrawal}
                  onClick={handleSaveWithdrawalSettings}
                  className="px-5 py-2 bg-[#9a6d25] hover:bg-[#855c1b] text-white font-bold rounded-xl text-xs cursor-pointer disabled:opacity-50"
                >
                  {savingWithdrawal ? 'Recalculating...' : 'Save & Recalculate Schedule'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

    </div>
  );
};
