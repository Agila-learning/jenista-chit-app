import React, { useState, useEffect, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  StatusBar,
  TouchableOpacity,
  Modal,
  TextInput,
  Alert,
  Image,
  ScrollView,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Colors } from '../../theme/colors';
import {
  buildCustomerChitSchedule,
  mapBackendFinancialsToSummary,
  CustomerChitScheduleSummary,
  DueInstallmentRow,
  MonthPaymentRecord,
} from '../../utils/customerChitSchedule';
import { formatCurrency } from '../../utils/format';
import { DataSyncManager } from '../../services/dataSync';
import { secureStorage } from '../../services/storage';
import { useAuth } from '../../store/AuthContext';
import { showAlert } from '../../utils/alert';
import { sanitizeUtr, isValidUtr } from '../../utils/validators';

const getTodayLocalYmd = () => {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

export const CustomerScheduleScreen: React.FC<{ route: any; navigation: any }> = ({ route, navigation }) => {
  const { user } = useAuth();
  const isStaffOrAdmin = Boolean(
    user &&
    ['SUPER_ADMIN', 'ADMIN', 'BRANCH_MANAGER', 'STAFF', 'COLLECTION_AGENT', 'ACCOUNTANT'].includes(
      String(user.role || '').toUpperCase()
    )
  );

  const [liveCustomer, setLiveCustomer] = useState<any>(route.params?.customer || {});
  const initialChit = route.params?.chit || route.params?.customer?.chits?.[0] || {
    groupId: route.params?.groupId || 'CHIT-SCHEME',
    groupName: route.params?.groupName || 'Chit Scheme',
    chitValue: route.params?.customer?.chitValue || 100000,
    duration: 20,
    scheme: 'Auction',
  };
  const [liveChit, setLiveChit] = useState<any>(initialChit);

  const [companyBank, setCompanyBank] = useState<any>(null);
  const [chitGroups, setChitGroups] = useState<any[]>([]);
  const [ledgerTransactions, setLedgerTransactions] = useState<any[]>([]);
  const [selectedMonth, setSelectedMonth] = useState<DueInstallmentRow | null>(null);
  const [selectedMonthNum, setSelectedMonthNum] = useState<number>(1);
  const [payModalVisible, setPayModalVisible] = useState(false);
  const [isEditMode, setIsEditMode] = useState(false);
  const [editingTxId, setEditingTxId] = useState<string>('');
  const [payAmount, setPayAmount] = useState('');
  const [payDateStr, setPayDateStr] = useState(getTodayLocalYmd());
  const [payMode, setPayMode] = useState<'UPI' | 'Bank Transfer' | 'Cash'>('UPI');
  const [payRef, setPayRef] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [backendSummary, setBackendSummary] = useState<CustomerChitScheduleSummary | null>(null);
  const [overdueModalVisible, setOverdueModalVisible] = useState(false);
  const [detailMonthRow, setDetailMonthRow] = useState<DueInstallmentRow | null>(null);
  const [withdrawModalVisible, setWithdrawModalVisible] = useState(false);
  const [withdrawMonthInput, setWithdrawMonthInput] = useState('1');
  const [withdrawInterestPctInput, setWithdrawInterestPctInput] = useState('1');
  const [withdrawAmountInput, setWithdrawAmountInput] = useState('');
  const [withdrawRefInput, setWithdrawRefInput] = useState('');
  const [savingWithdrawal, setSavingWithdrawal] = useState(false);

  const refreshScheduleData = async () => {
    try {
      const targetChitId = String((liveChit as any)?.chitId || (liveChit as any)?.id || 'resolve');
      const [banks, groups, ledger, customers, reqsList, wReqsList, finData] = await Promise.all([
        DataSyncManager.getBankAccounts(),
        DataSyncManager.getChitGroups().catch(() => []),
        DataSyncManager.getLedgerTransactions().catch(() => []),
        DataSyncManager.getCustomers().catch(() => []),
        DataSyncManager.getPaymentRequests().catch(() => []),
        DataSyncManager.getWithdrawalRequests().catch(() => []),
        DataSyncManager.getChitFinancials(targetChitId, {
          customerId: String(route.params?.customer?.id || route.params?.customer?.mongoId || ''),
          groupId: String(initialChit.groupId || ''),
          groupName: String(initialChit.groupName || ''),
          ticketNumber: String(initialChit.ticketNumber || ''),
          scheme: String(initialChit.scheme || ''),
        }).catch(() => null),
      ]);
      if (banks && banks.length > 0) {
        const defaultB = banks.find((b: any) => b.isDefault) || banks[0];
        setCompanyBank(defaultB);
      }
      if (groups && groups.length > 0) {
        setChitGroups(groups);
      }
      // Merge APPROVED payment requests missing from receipts/ledger so mobile mirrors web immediately
      const baseLedger: any[] = Array.isArray(ledger) ? [...ledger] : [];
      const existingRefs = new Set<string>(
        baseLedger.flatMap((t: any) =>
          [t.id, t.receiptNo, t.referenceNo, t.paymentRequestId].filter(Boolean).map((v: any) => String(v).toLowerCase().trim())
        )
      );
      const custPhoneClean = String(liveCustomer?.mobile || liveCustomer?.phone || '').replace(/\D/g, '').slice(-10);
      const custIdCandidates = new Set(
        [liveCustomer?.id, liveCustomer?.mongoId, liveCustomer?.customerCode].filter(Boolean).map((v: any) => String(v).trim())
      );
      (Array.isArray(reqsList) ? reqsList : [])
        .filter((r: any) => {
          if (r.status !== 'APPROVED') return false;
          const rPhone = String(r.customerMobile || (r as any).mobile || '').replace(/\D/g, '').slice(-10);
          return (
            custIdCandidates.has(String(r.customerId || '').trim()) ||
            (custPhoneClean && rPhone && custPhoneClean === rPhone)
          );
        })
        .forEach((r: any) => {
          const synId = `REC-${r.id}`;
          const rRef = String(r.referenceNumber || '').toLowerCase().trim();
          const alreadyHas =
            existingRefs.has(synId.toLowerCase()) ||
            existingRefs.has(String(r.id || '').toLowerCase()) ||
            (rRef && existingRefs.has(rRef));
          if (!alreadyHas) {
            baseLedger.push({
              id: synId,
              receiptNo: synId,
              paymentRequestId: r.id,
              customerId: r.customerId || liveCustomer?.id,
              customerName: r.customerName || liveCustomer?.name,
              groupId: r.groupId || '',
              groupName: r.groupName || r.groupId || '',
              chitGroup: r.groupName || r.groupId || '',
              chitId: r.chitId || r.groupId || '',
              ticketNumber: r.ticketNumber || '',
              scheme: r.scheme || r.planName || '',
              monthNumber: Number(r.monthNumber || 1),
              amount: Number(r.amount || 0),
              paymentMode: r.paymentMode || 'UPI',
              referenceNo: r.referenceNumber || r.id,
              date: r.paymentDate || r.approvedAt || r.verifiedAt || r.submittedAt || new Date().toISOString(),
              paymentDate: r.paymentDate,
              type: 'CREDIT',
              category: 'INSTALLMENT',
              status: 'VERIFIED',
            });
          }
        });
      setLedgerTransactions(baseLedger);

      // Find any DISBURSED withdrawal claim for this customer's chit seat
      const matchedWReq = (Array.isArray(wReqsList) ? wReqsList : []).find((w: any) => {
        if (w.status !== 'DISBURSED') return false;
        const wCustId = String(w.customerId || '').trim();
        const wPhone = String(w.mobile || '').replace(/\D/g, '').slice(-10);
        const custMatches = custIdCandidates.has(wCustId) || (custPhoneClean && wPhone && custPhoneClean === wPhone);
        if (!custMatches) return false;
        const gMatches =
          String(w.groupId || '').toLowerCase() === String(initialChit.groupId || '').toLowerCase() ||
          String(w.groupName || '').toLowerCase() === String(initialChit.groupName || '').toLowerCase();
        const tMatches =
          !initialChit.ticketNumber ||
          !w.ticketNumber ||
          String(w.ticketNumber).replace(/^#+/, '') === String(initialChit.ticketNumber).replace(/^#+/, '');
        return gMatches && tMatches;
      });

      if (finData && Array.isArray(finData.schedule)) {
        const mapped = mapBackendFinancialsToSummary(finData);
        setBackendSummary(mapped);
        setLiveChit((prev: any) => ({
          ...prev,
          chitId: mapped.chitId || prev.chitId,
          isWithdrawn: mapped.isWithdrawn || Boolean(matchedWReq),
          disbursedMonth: mapped.disbursalMonthIndex || matchedWReq?.disbursedMonth || prev.disbursedMonth,
          withdrawnAmount: mapped.withdrawnAmount ?? matchedWReq?.eligibleAmount ?? prev.withdrawnAmount,
          foremanCommissionPct: mapped.foremanCommissionPct,
          postDrawInterestPct: mapped.postDrawInterestPct,
        }));
      } else {
        setBackendSummary(null);
        if (matchedWReq) {
          setLiveChit((prev: any) => ({
            ...prev,
            isWithdrawn: prev.isWithdrawn || true,
            disbursedMonth: prev.disbursedMonth || matchedWReq.disbursedMonth || matchedWReq.monthNumber,
            withdrawnAt: prev.withdrawnAt || matchedWReq.disbursedAt || matchedWReq.requestedAt,
            withdrawnAmount: prev.withdrawnAmount || matchedWReq.eligibleAmount,
          }));
        }
      }
      if (Array.isArray(customers) && customers.length > 0) {
        const custId = String(route.params?.customer?.id || route.params?.customer?.mongoId || '').trim();
        const custName = String(route.params?.customer?.name || route.params?.customer?.fullName || '').trim().toLowerCase();
        const updatedCust = customers.find((c: any) =>
          (custId && (String(c.id || '') === custId || String(c.mongoId || '') === custId)) ||
          (custName && String(c.name || c.fullName || '').trim().toLowerCase() === custName)
        );
        if (updatedCust) {
          setLiveCustomer(updatedCust);
          const matchedChit = (updatedCust.chits || []).find((c: any) => {
            const cGroup = String(c.groupName || c.groupId || '').toLowerCase();
            const initGroup = String(initialChit.groupName || initialChit.groupId || '').toLowerCase();
            const cTicket = String(c.ticketNumber || '');
            const initTicket = String(initialChit.ticketNumber || '');
            return cGroup === initGroup && (!initTicket || cTicket === initTicket);
          });
          if (matchedChit) {
            setLiveChit(
              matchedWReq && !matchedChit.isWithdrawn
                ? {
                  ...matchedChit,
                  isWithdrawn: true,
                  disbursedMonth: matchedChit.disbursedMonth || matchedWReq.disbursedMonth || matchedWReq.monthNumber,
                  withdrawnAt: matchedChit.withdrawnAt || matchedWReq.disbursedAt || matchedWReq.requestedAt,
                  withdrawnAmount: matchedChit.withdrawnAmount || matchedWReq.eligibleAmount,
                }
                : matchedChit
            );
          }
        }
      }
    } catch (e) {
      console.warn('Error loading schedule data in CustomerScheduleScreen:', e);
    }
  };

  useEffect(() => {
    refreshScheduleData();
  }, []);

  const matchedGroup = useMemo(() => {
    const cleanId = String(liveChit.groupId || '').toLowerCase().trim();
    const cleanName = String(liveChit.groupName || '').toLowerCase().trim();
    return chitGroups.find((grp: any) => {
      const gId = String(grp.id || '').toLowerCase().trim();
      const gName = String(grp.name || '').toLowerCase().trim();
      const gCode = String(grp.code || '').toLowerCase().trim();
      return (
        (cleanId && (gId === cleanId || gName === cleanId || gCode === cleanId)) ||
        (cleanName && (gName === cleanName || gId === cleanName || gCode === cleanName))
      );
    });
  }, [chitGroups, liveChit]);

  const localScheduleSummary = useMemo(() => {
    return buildCustomerChitSchedule({
      customer: liveCustomer,
      chit: liveChit,
      group: matchedGroup,
      ledgerTransactions,
    });
  }, [liveCustomer, liveChit, matchedGroup, ledgerTransactions]);

  const scheduleSummary = useMemo(() => {
    const hasUnsyncedLocal = ledgerTransactions.some((t: any) => t.syncedToMongo === false);
    if (
      backendSummary &&
      Array.isArray(backendSummary.schedule) &&
      backendSummary.schedule.length > 0 &&
      !hasUnsyncedLocal &&
      backendSummary.totalPaidAmount >= localScheduleSummary.totalPaidAmount
    ) {
      return backendSummary;
    }
    return localScheduleSummary;
  }, [backendSummary, localScheduleSummary, ledgerTransactions]);

  const overdueRows = useMemo(
    () => scheduleSummary.schedule.filter((r) => r.status === 'OVERDUE' && r.outstandingDue > 0),
    [scheduleSummary]
  );

  // Open specific month if navigated with openMonth param
  useEffect(() => {
    const om = Number(route.params?.openMonth || 0);
    if (om > 0 && scheduleSummary.schedule.length > 0) {
      const found = scheduleSummary.schedule.find((r) => r.monthNumber === om);
      if (found) setDetailMonthRow(found);
    }
  }, [route.params?.openMonth, scheduleSummary.schedule.length]);

  // Group Details (Total Members & Enrolled Members)
  const groupDetails = useMemo(() => {
    const g = matchedGroup;
    const totalMembers = Number(g?.totalMembers || g?.members || g?.duration || liveChit.duration || 20);
    const directEnrolled = Array.isArray(g?.enrolledMembers) ? g.enrolledMembers.length : 0;
    const enrolledCount = Math.max(directEnrolled, Number(g?.filled || 0)) || totalMembers;
    return {
      group: g,
      totalMembers,
      enrolledCount,
    };
  }, [matchedGroup, liveChit]);

  const chitVal = scheduleSummary.kpis.chitValue;
  const duration = scheduleSummary.totalDurationMonths;
  const postDrawMonthlyDue = scheduleSummary.kpis.postDrawMonthlyDue;
  const isDisbursed = scheduleSummary.isWithdrawn;
  const disbursedPrize = scheduleSummary.withdrawnAmount || scheduleSummary.kpis.netPrizeOnDisbursal;

  const resolveDefaultDisbursalMonth = () => {
    const rawStart =
      (liveChit as any)?.firstDueDate ||
      (liveChit as any)?.dueDate ||
      (matchedGroup as any)?.firstDueDate ||
      (matchedGroup as any)?.startDate ||
      (liveChit as any)?.startMonth;
    if (rawStart) {
      const s = String(rawStart).trim();
      const dm = s.match(/^(\d{2})[-/](\d{2})[-/](\d{4})$/);
      const dt = dm
        ? new Date(Number(dm[3]), Number(dm[2]) - 1, Number(dm[1]))
        : new Date(s.length === 7 ? `${s}-15` : s);
      if (!isNaN(dt.getTime())) {
        const now = new Date();
        const diff = (now.getFullYear() - dt.getFullYear()) * 12 + (now.getMonth() - dt.getMonth()) + 1;
        return Math.max(1, Math.min(duration || 20, diff));
      }
    }
    return 1;
  };

  const handleOpenWithdrawConfig = () => {
    const fallbackMonth = resolveDefaultDisbursalMonth();
    setWithdrawMonthInput(String(scheduleSummary.disbursalMonthIndex > 0 ? scheduleSummary.disbursalMonthIndex : fallbackMonth));
    setWithdrawInterestPctInput(String(scheduleSummary.postDrawInterestPct ?? 1));
    setWithdrawAmountInput(String(scheduleSummary.withdrawnAmount || scheduleSummary.kpis.netPrizeOnDisbursal));
    setWithdrawRefInput(scheduleSummary.withdrawnRef || '');
    setWithdrawModalVisible(true);
  };

  const handleSaveWithdrawalConfig = async (isWithdrawnNext: boolean) => {
    const targetId = scheduleSummary.chitId || String((liveChit as any).chitId || (liveChit as any).id || '') || 'resolve';
    const rawMonth = Number(withdrawMonthInput);
    const dMonth = rawMonth >= 1 && rawMonth <= duration ? rawMonth : resolveDefaultDisbursalMonth();
    const intPct = withdrawInterestPctInput !== '' && !isNaN(Number(withdrawInterestPctInput)) ? Math.max(0, Number(withdrawInterestPctInput)) : 1;
    const amt = withdrawAmountInput !== '' && !isNaN(Number(withdrawAmountInput)) ? Number(withdrawAmountInput) : scheduleSummary.kpis.netPrizeOnDisbursal;
    setSavingWithdrawal(true);
    try {
      await DataSyncManager.updateChitWithdrawal(targetId, {
        customerId: scheduleSummary.customerId,
        groupId: scheduleSummary.groupId,
        groupName: scheduleSummary.groupName,
        ticketNumber: scheduleSummary.ticketNumber,
        scheme: scheduleSummary.scheme,
        isWithdrawn: isWithdrawnNext,
        disbursedMonth: isWithdrawnNext ? dMonth : 0,
        withdrawnAmount: isWithdrawnNext ? amt : 0,
        withdrawnRef: isWithdrawnNext ? withdrawRefInput.trim() : '',
        withdrawnMode: 'Bank Transfer',
        postDrawInterestPct: intPct,
      });
      setLiveChit((prev: any) => ({
        ...prev,
        isWithdrawn: isWithdrawnNext,
        disbursedMonth: isWithdrawnNext ? dMonth : 0,
        withdrawnAmount: isWithdrawnNext ? amt : 0,
        postDrawInterestPct: intPct,
      }));
      await refreshScheduleData();
      setWithdrawModalVisible(false);
      showAlert(
        'Schedule Recalculated',
        isWithdrawnNext
          ? `Prize disbursal set for Month ${dMonth} (${formatCurrency(amt)}). Post-draw +${intPct}% interest starts from Month ${dMonth + 1}.`
          : 'Reverted to pre-draw schedule.'
      );
    } catch (e: any) {
      showAlert('Error', e?.message || 'Failed to recalculate withdrawal schedule.');
    } finally {
      setSavingWithdrawal(false);
    }
  };

  const handleDeletePaymentRecord = (p: MonthPaymentRecord, monthNum: number) => {
    Alert.alert(
      'Delete Payment Receipt?',
      `Delete receipt ${p.receiptNumber} (${formatCurrency(p.amount)}) from Month ${monthNum}? Only this transaction will be removed.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              await DataSyncManager.deleteReceipt(p.receiptId || p.receiptNumber);
              await refreshScheduleData();
              setDetailMonthRow((prev) => (prev ? { ...prev, payments: (prev.payments || []).filter((x) => x.receiptNumber !== p.receiptNumber) } : null));
              showAlert('Deleted', `Removed ${p.receiptNumber} from Month ${monthNum}.`);
            } catch (e: any) {
              showAlert('Error', e?.message || 'Could not delete payment.');
            }
          },
        },
      ]
    );
  };

  const handleOpenPay = (row: DueInstallmentRow, editExisting = false) => {
    setSelectedMonth(row);
    setSelectedMonthNum(row.monthNumber);
    setIsEditMode(editExisting);
    if (editExisting) {
      setEditingTxId(row.transactionId || row.receiptNo || '');
      setPayAmount(String(row.amountPaid > 0 ? row.amountPaid : row.revisedDue));
      setPayDateStr(row.paidOnIso || getTodayLocalYmd());
      const rawMode = String(row.paymentMode || '').toUpperCase();
      setPayMode(rawMode === 'CASH' ? 'Cash' : rawMode.includes('BANK') ? 'Bank Transfer' : 'UPI');
      setPayRef(row.referenceNo || '');
    } else {
      setEditingTxId('');
      const due = row.revisedDue - (row.amountPaid || 0);
      setPayAmount(String(due > 0 ? due : row.revisedDue));
      setPayDateStr(getTodayLocalYmd());
      setPayMode('UPI');
      setPayRef('');
    }
    setPayModalVisible(true);
  };

  const handleOpenCustomEntry = () => {
    const nowLabel = new Date().toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
    const currentCalRow = scheduleSummary.schedule.find((r) => r.monthName === nowLabel);
    const defaultRow =
      (currentCalRow && currentCalRow.status !== 'PAID' ? currentCalRow : null) ||
      scheduleSummary.schedule.find((r) => r.status !== 'PAID') ||
      scheduleSummary.schedule[0];
    if (defaultRow) {
      handleOpenPay(defaultRow, false);
    }
  };

  const copyToClipboard = (text: string, key: string) => {
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
    Alert.alert('Copied to Clipboard', text);
  };

  const handleSubmitPayment = async () => {
    if (!payAmount || Number(payAmount) <= 0) {
      showAlert('Invalid Amount', 'Please enter a valid installment amount.');
      return;
    }

    if (isStaffOrAdmin) {
      const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
      const cleanDate = dateRegex.test(payDateStr.trim()) ? payDateStr.trim() : getTodayLocalYmd();
      const targetRow =
        scheduleSummary.schedule.find((r) => r.monthNumber === selectedMonthNum) || selectedMonth;
      const modeVal: 'UPI' | 'CASH' | 'BANK_TRANSFER' =
        payMode === 'Cash' ? 'CASH' : payMode === 'Bank Transfer' ? 'BANK_TRANSFER' : 'UPI';
      const resolvedChitId = String(
        (liveChit as any).chitId || (liveChit as any).id || (liveChit as any).groupId || ''
      );
      const resolvedCustId = String(liveCustomer.id || liveCustomer.mongoId || 'CUST');
      const resolvedCustName = String(liveCustomer.name || liveCustomer.fullName || 'Member');
      const resolvedGroupName = String(liveChit.groupName || liveChit.groupId || 'Chit Group');
      const resolvedTicket = liveChit.ticketNumber ? String(liveChit.ticketNumber) : undefined;
      const paymentIso = `${cleanDate}T12:00:00`;

      try {
        setSubmitting(true);
        if (isEditMode && editingTxId) {
          await DataSyncManager.updateReceipt({
            receiptNo: targetRow?.receiptNo || editingTxId,
            customerId: resolvedCustId,
            customerName: resolvedCustName,
            chitGroup: resolvedGroupName,
            chitId: resolvedChitId || undefined,
            ticketNumber: resolvedTicket,
            scheme: scheduleSummary.scheme,
            monthNumber: Number(selectedMonthNum) || 1,
            amount: Number(payAmount),
            paymentMode: modeVal,
            referenceNo: payRef.trim() || 'PAID',
            paymentDate: paymentIso,
          });
          await refreshScheduleData();
          setPayModalVisible(false);
          setPayRef('');
          showAlert('Payment Updated', `Updated Month ${selectedMonthNum} payment to ${formatCurrency(Number(payAmount))}.`);
        } else {
          const receiptNo = `REC-${Date.now().toString().slice(-6)}`;
          await DataSyncManager.recordReceipt({
            receiptNo,
            customerId: resolvedCustId,
            customerName: resolvedCustName,
            chitGroup: resolvedGroupName,
            chitId: resolvedChitId || undefined,
            ticketNumber: resolvedTicket,
            scheme: scheduleSummary.scheme,
            monthNumber: String(selectedMonthNum),
            amount: Number(payAmount),
            paymentMode: modeVal,
            referenceNo: payRef.trim() || `${modeVal === 'CASH' ? 'CASH' : 'PAID'}-${Date.now().toString().slice(-4)}`,
            executive: user?.name || 'Admin',
            paymentDate: paymentIso,
          });
          await refreshScheduleData();
          setPayModalVisible(false);
          setPayRef('');
          showAlert('Payment Recorded', `Recorded Month ${selectedMonthNum} payment of ${formatCurrency(Number(payAmount))}.`);
        }
      } catch (e: any) {
        showAlert('Error', e?.message || 'Failed to save payment.');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (payMode !== 'Cash') {
      const cleanUtr = payRef.trim();
      if (!cleanUtr) {
        showAlert('Reference Required', 'Please enter your 12-digit UPI reference or bank UTR number.');
        return;
      }
      if (!isValidUtr(cleanUtr)) {
        showAlert('Invalid UTR', 'UPI / Transaction UTR number must be exactly 12 numeric digits.');
        return;
      }
    }

    try {
      setSubmitting(true);
      const resolvedChitId = String(
        (liveChit as any).chitId || (liveChit as any).id || (liveChit as any).groupId || ''
      );
      const newReq = {
        id: `REQ-${Date.now().toString().slice(-6)}`,
        customerId: liveCustomer.id || liveCustomer.mongoId || 'CUST',
        customerName: liveCustomer.name || liveCustomer.fullName || 'Member',
        customerMobile: liveCustomer.mobile || liveCustomer.phone || '',
        groupId: liveChit.groupId,
        groupName: liveChit.groupName || liveChit.groupId,
        chitId: resolvedChitId || undefined,
        ticketNumber: liveChit.ticketNumber || '1',
        planName: scheduleSummary.scheme,
        scheme: scheduleSummary.scheme,
        monthNumber: String(selectedMonth?.monthNumber || selectedMonthNum || 1),
        amount: Number(payAmount),
        paymentMode: payMode,
        referenceNumber: payRef.trim() || `CASH-${Date.now().toString().slice(-6)}`,
        bankAccountId: companyBank?.id,
        bankName: companyBank?.bankName || 'Company Bank',
        submittedAt: new Date().toISOString(),
        status: 'PENDING' as const,
        adminNotes: selectedMonth ? `Month ${selectedMonth.monthNumber} (${selectedMonth.monthName}) Installment` : 'Chit Installment',
      };

      await DataSyncManager.submitPaymentRequest(newReq);
      setPayModalVisible(false);
      setPayRef('');
      showAlert(
        'Payment Submitted!',
        `Your payment of ${formatCurrency(Number(payAmount))} has been submitted. Admin will verify and issue your receipt voucher.`
      );
    } catch (e: any) {
      showAlert('Error', e?.message || 'Failed to submit payment.');
    } finally {
      setSubmitting(false);
    }
  };

  const renderMonthItem = ({ item }: { item: DueInstallmentRow }) => {
    const isPaid = item.status === 'PAID';
    const isPartial = item.status === 'PARTIALLY_PAID' || Boolean(item.isPartial);
    const isOverdue = item.status === 'OVERDUE';

    return (
      <TouchableOpacity
        activeOpacity={0.92}
        onPress={() => setDetailMonthRow(item)}
        style={styles.rowCard}
      >
        <View style={styles.monthHeader}>
          <View style={styles.monthPill}>
            <Text style={styles.monthPillText}>M{item.monthNumber} · {item.monthName}</Text>
          </View>
          {item.isCompanyMonth && (
            <View style={{ backgroundColor: '#FEF3C7', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6, marginLeft: 6 }}>
              <Text style={{ fontSize: 10, fontWeight: '700', color: '#92400E' }}>Foreman Chit</Text>
            </View>
          )}
          {item.isPostDisbursalMonth && (
            <View style={{ backgroundColor: '#FFFBEB', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6, marginLeft: 6 }}>
              <Text style={{ fontSize: 10, fontWeight: '700', color: '#B45309' }}>+{scheduleSummary.postDrawInterestPct}% Fee</Text>
            </View>
          )}
          <Text style={styles.dueDateText}>Due: {item.dueDate}</Text>
          <View
            style={[
              styles.statusPill,
              isPaid
                ? styles.pillSuccess
                : isOverdue
                  ? styles.pillDanger
                  : isPartial
                    ? styles.pillWarning
                    : styles.pillNeutral,
            ]}
          >
            <Text
              style={[
                styles.statusText,
                isPaid
                  ? styles.textSuccess
                  : isOverdue
                    ? styles.textDanger
                    : isPartial
                      ? styles.textWarning
                      : styles.textNeutral,
              ]}
            >
              {isOverdue && isPartial ? 'OVERDUE · PARTIAL' : item.status}
            </Text>
          </View>
        </View>

        <View style={styles.cardDivider} />

        <View style={styles.rowDetails}>
          <View style={styles.col}>
            <Text style={styles.colLabel}>Monthly Due</Text>
            <Text style={styles.colValue}>{formatCurrency(item.revisedDue)}</Text>
            {item.interestCharge > 0 && (
              <Text style={{ fontSize: 10, color: '#B45309', fontWeight: '600' }}>
                {formatCurrency(item.originalDue)} + {formatCurrency(item.interestCharge)}
              </Text>
            )}
          </View>
          <View style={styles.col}>
            <Text style={styles.colLabel}>Paid / Outstanding</Text>
            <Text
              style={[
                styles.colValue,
                { color: isPaid ? Colors.success : Colors.text },
              ]}
            >
              {item.amountPaid > 0 ? formatCurrency(item.amountPaid) : '—'}
            </Text>
            {item.outstandingDue > 0 && (
              <Text style={{ fontSize: 10, color: isOverdue ? Colors.danger : Colors.textSecondary, fontWeight: '700' }}>
                Bal: {formatCurrency(item.outstandingDue)}
              </Text>
            )}
          </View>
          <View style={styles.col}>
            <Text style={styles.colLabel}>Eligible Prize</Text>
            <Text style={[styles.colValue, { color: Colors.gold.text }]}>
              {item.isCompanyMonth ? 'COMPANY' : (item.isDisbursalMonth ? 'DISBURSAL MO' : (isDisbursed ? 'Disbursed' : formatCurrency(item.eligiblePayout)))}
            </Text>
          </View>
        </View>

        {/* Paid Metadata */}
        {item.paidOn ? (
          <Text style={styles.paidMetaText}>
            Paid: {item.paidOn}
            {item.paymentMode ? ` • ${item.paymentMode}` : ''}
            {item.receiptNo ? ` • ${item.receiptNo}` : ''}
            {(item.payments?.length || 0) > 1 ? ` (+${item.payments!.length} txns)` : ''}
          </Text>
        ) : null}

        {/* Action Buttons */}
        {(!isPaid || isStaffOrAdmin) && (
          <View style={[styles.actionRow, { flexDirection: 'row', gap: 8 }]}>
            {!isPaid && (
              <TouchableOpacity
                style={[styles.payNowSmallBtn, { flex: 1 }]}
                onPress={() => handleOpenPay(item, false)}
                activeOpacity={0.85}
              >
                <Ionicons name="card" size={13} color="#FFFFFF" />
                <Text style={styles.payNowSmallBtnText}>
                  {isStaffOrAdmin ? (item.amountPaid > 0 ? 'Add Part' : 'Record') : 'Pay'} M{item.monthNumber} ({formatCurrency(item.outstandingDue)})
                </Text>
              </TouchableOpacity>
            )}
            {(isPaid || item.amountPaid > 0) && isStaffOrAdmin && (
              <TouchableOpacity
                style={[styles.editRowBtn, isPaid ? { flex: 1 } : undefined]}
                onPress={() => handleOpenPay(item, true)}
                activeOpacity={0.85}
              >
                <Ionicons name="create-outline" size={14} color={Colors.navy.primary} />
                <Text style={styles.editRowBtnText}>
                  {isPaid ? `Edit M${item.monthNumber}` : 'Edit'}
                </Text>
              </TouchableOpacity>
            )}
          </View>
        )}
      </TouchableOpacity>
    );
  };

  return (
    <View style={styles.container}>
      <StatusBar barStyle="light-content" />

      {/* Summary Header */}
      <View style={styles.summaryBox}>
        <View style={styles.topHeaderRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.schemeName}>
              {scheduleSummary.groupName}
            </Text>
            <Text style={styles.schemeSubtitle}>
              {scheduleSummary.scheme} Chit Plan • {duration} Months
            </Text>
          </View>
          {/* Total Members Badge */}
          <View style={styles.membersBadge}>
            <Ionicons name="people" size={12} color="#fef3c7" />
            <Text style={styles.membersBadgeText}>
              {groupDetails.totalMembers} Members ({groupDetails.enrolledCount} Enrolled)
            </Text>
          </View>
        </View>

        {/* Disbursal & Repayment with Interest Matrix */}
        <View style={styles.disbursalMatrixBox}>
          <View style={styles.matrixRow}>
            <View style={styles.matrixItem}>
              <Text style={styles.matrixLabel}>
                {isDisbursed ? `DISBURSED (${scheduleSummary.foremanCommissionPct}% FEE)` : `NET PRIZE (${100 - scheduleSummary.foremanCommissionPct}%)`}
              </Text>
              <Text style={[styles.matrixVal, { color: '#FCD34D' }]}>
                {formatCurrency(disbursedPrize)}
              </Text>
            </View>
            <View style={styles.matrixVDivider} />
            <View style={styles.matrixItem}>
              <Text style={styles.matrixLabel}>POST-DRAW (+{scheduleSummary.postDrawInterestPct}% INT)</Text>
              <Text style={styles.matrixVal}>
                {formatCurrency(postDrawMonthlyDue)}
                <Text style={styles.matrixSubVal}>/mo</Text>
              </Text>
            </View>
          </View>

          <View style={styles.matrixHDivider} />

          <View style={styles.matrixBottomRow}>
            <View style={styles.matrixMiniCol}>
              <Text style={styles.matrixMiniLabel}>TOTAL PAYABLE</Text>
              <Text style={styles.matrixMiniVal}>{formatCurrency(scheduleSummary.totalDueAmount)}</Text>
            </View>
            <View style={styles.matrixMiniCol}>
              <Text style={styles.matrixMiniLabel}>TOTAL PAID</Text>
              <Text style={[styles.matrixMiniVal, { color: '#34D399' }]}>
                {formatCurrency(scheduleSummary.totalPaidAmount)}
              </Text>
            </View>
            <View style={styles.matrixMiniCol}>
              <Text style={styles.matrixMiniLabel}>BALANCE DUE</Text>
              <Text style={[styles.matrixMiniVal, { color: '#FCD34D' }]}>
                {formatCurrency(scheduleSummary.remainingBalanceDue)}
              </Text>
            </View>
          </View>

          <View style={styles.matrixHDivider} />

          {/* Clickable Total Overdue Bar */}
          <TouchableOpacity
            onPress={() => setOverdueModalVisible(true)}
            activeOpacity={0.8}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              backgroundColor: scheduleSummary.totalOverdueAmount > 0 ? 'rgba(248, 113, 113, 0.16)' : 'rgba(52, 211, 153, 0.12)',
              borderRadius: 10,
              paddingHorizontal: 10,
              paddingVertical: 8,
            }}
          >
            <View>
              <Text style={{ fontSize: 10, fontWeight: '800', color: scheduleSummary.totalOverdueAmount > 0 ? '#FCA5A5' : '#6EE7B7' }}>
                TOTAL OVERDUE ({scheduleSummary.overdueMonthsCount} MO) · TAP FOR BREAKDOWN
              </Text>
              <Text style={{ fontSize: 15, fontWeight: '900', color: scheduleSummary.totalOverdueAmount > 0 ? '#FECACA' : '#A7F3D0', marginTop: 1 }}>
                {formatCurrency(scheduleSummary.totalOverdueAmount)}
              </Text>
            </View>
            <View style={{ alignItems: 'flex-end' }}>
              <Text style={{ fontSize: 10, fontWeight: '700', color: '#E2E8F0' }}>
                Paid: {scheduleSummary.completedMonthsCount} · Pending: {scheduleSummary.pendingMonthsCount}
              </Text>
              <Ionicons name="chevron-forward" size={16} color="#FCA5A5" style={{ marginTop: 2 }} />
            </View>
          </TouchableOpacity>
        </View>

        <View style={styles.summaryGrid}>
          <View style={styles.sumCol}>
            <Text style={styles.sumLabel}>INSTALLMENTS</Text>
            <Text style={styles.sumVal}>
              {scheduleSummary.completedMonthsCount} Paid / {scheduleSummary.pendingMonthsCount + scheduleSummary.overdueMonthsCount} Due
            </Text>
          </View>
          <View style={styles.vLine} />
          <View style={styles.sumCol}>
            <Text style={styles.sumLabel}>STATUS</Text>
            <Text style={[styles.sumVal, { color: isDisbursed ? '#FCD34D' : '#93C5FD' }]}>
              {isDisbursed ? `Disbursed (M${scheduleSummary.disbursalMonthIndex})` : 'Active Savings'}
            </Text>
          </View>
        </View>

        {isStaffOrAdmin && (
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
            <TouchableOpacity
              style={[styles.recordTopBtn, { flex: 1, marginTop: 0 }]}
              onPress={handleOpenCustomEntry}
              activeOpacity={0.85}
            >
              <Ionicons name="add-circle-outline" size={15} color="#FFFFFF" />
              <Text style={styles.recordTopBtnText}>Record Payment</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.recordTopBtn, { backgroundColor: '#1E40AF', marginTop: 0, paddingHorizontal: 12 }]}
              onPress={handleOpenWithdrawConfig}
              activeOpacity={0.85}
            >
              <Ionicons name="trophy-outline" size={15} color="#FCD34D" />
              <Text style={styles.recordTopBtnText}>Prize / Int</Text>
            </TouchableOpacity>
          </View>
        )}
      </View>

      {/* Schedule Rows */}
      <FlatList
        data={scheduleSummary.schedule}
        keyExtractor={(item) => String(item.monthNumber)}
        renderItem={renderMonthItem}
        contentContainerStyle={styles.listContent}
        showsVerticalScrollIndicator={false}
      />

      {/* MODAL: Pay Now / Admin Record & Edit Payment */}
      {payModalVisible && (
        <Modal visible transparent animationType="slide" onRequestClose={() => setPayModalVisible(false)}>
          <View style={styles.modalOverlay}>
            <View style={styles.modalCard}>
              <View style={styles.modalHeader}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.modalTitle}>
                    {isStaffOrAdmin
                      ? isEditMode
                        ? `Edit Month ${selectedMonthNum} Payment`
                        : `Record Month ${selectedMonthNum} Payment`
                      : selectedMonth
                        ? `Pay Month ${selectedMonth.monthNumber} Installment`
                        : 'Pay Installment'}
                  </Text>
                  <Text style={styles.modalSubtitle}>
                    {liveChit.groupName} • Due: {(scheduleSummary.schedule.find((r) => r.monthNumber === selectedMonthNum) || selectedMonth)?.dueDate}
                  </Text>
                </View>
                <TouchableOpacity onPress={() => setPayModalVisible(false)} style={{ padding: 4 }}>
                  <Ionicons name="close" size={24} color={Colors.textSecondary} />
                </TouchableOpacity>
              </View>

              <ScrollView style={{ maxHeight: 460 }} showsVerticalScrollIndicator={false}>
                {/* Amount Banner & Honest Fee Breakdown */}
                <View style={styles.modalAmountBanner}>
                  <Text style={styles.modalAmountLabel}>
                    {isStaffOrAdmin
                      ? `MONTH ${selectedMonthNum} AMOUNT`
                      : `MONTH ${selectedMonth?.monthNumber || selectedMonthNum} PAYABLE AMOUNT`}
                  </Text>
                  <Text style={styles.modalAmountValue}>{formatCurrency(Number(payAmount) || 0)}</Text>
                  {selectedMonth && (
                    <View style={{ width: '100%', marginTop: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: '#FDE68A', gap: 4 }}>
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                        <Text style={{ fontSize: 11, color: '#78350F', fontWeight: '600' }}>Base Installment Due:</Text>
                        <Text style={{ fontSize: 11, color: '#78350F', fontWeight: '800' }}>{formatCurrency(selectedMonth.originalDue)}</Text>
                      </View>
                      {selectedMonth.interestCharge > 0 && (
                        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                          <Text style={{ fontSize: 11, color: '#6D28D9', fontWeight: '600' }}>
                            Post-Draw Prize Fee (+{scheduleSummary.postDrawInterestPct}%):
                          </Text>
                          <Text style={{ fontSize: 11, color: '#6D28D9', fontWeight: '800' }}>
                            +{formatCurrency(selectedMonth.interestCharge)}
                          </Text>
                        </View>
                      )}
                      {selectedMonth.amountPaid > 0 && (
                        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                          <Text style={{ fontSize: 11, color: '#047857', fontWeight: '600' }}>Already Paid:</Text>
                          <Text style={{ fontSize: 11, color: '#047857', fontWeight: '800' }}>-{formatCurrency(selectedMonth.amountPaid)}</Text>
                        </View>
                      )}
                    </View>
                  )}
                </View>

                {isStaffOrAdmin && (
                  <View style={{ marginBottom: 12 }}>
                    <Text style={styles.inputLabel}>INSTALLMENT MONTH (PRESENT / PAST / FUTURE)</Text>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingVertical: 2 }}>
                      {scheduleSummary.schedule.map((row) => {
                        const active = selectedMonthNum === row.monthNumber;
                        return (
                          <TouchableOpacity
                            key={row.monthNumber}
                            style={[styles.monthChip, active && styles.monthChipActive]}
                            onPress={() => {
                              setSelectedMonthNum(row.monthNumber);
                              setSelectedMonth(row);
                              if (!isEditMode) {
                                const rem = row.revisedDue - (row.amountPaid || 0);
                                setPayAmount(String(rem > 0 ? rem : row.revisedDue));
                              }
                            }}
                          >
                            <Text style={[styles.monthChipText, active && styles.monthChipTextActive]}>
                              M{row.monthNumber} ({row.monthName})
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </ScrollView>

                    <Text style={[styles.inputLabel, { marginTop: 12 }]}>PAYMENT DATE (YYYY-MM-DD)</Text>
                    <TextInput
                      style={styles.modalInput}
                      value={payDateStr}
                      onChangeText={setPayDateStr}
                      placeholder="YYYY-MM-DD"
                    />
                  </View>
                )}

                {/* Amount Input */}
                <Text style={styles.inputLabel}>AMOUNT TO PAY (₹)</Text>
                <TextInput
                  style={styles.modalInput}
                  keyboardType="numeric"
                  value={payAmount}
                  onChangeText={setPayAmount}
                  placeholder="Installment amount"
                />

                {/* Mode Selector */}
                <Text style={[styles.inputLabel, { marginTop: 12 }]}>PAYMENT METHOD</Text>
                <View style={styles.modeRow}>
                  {(['UPI', 'Bank Transfer', 'Cash'] as const).map((m) => (
                    <TouchableOpacity
                      key={m}
                      style={[styles.modePill, payMode === m && styles.modePillActive]}
                      onPress={() => setPayMode(m)}
                    >
                      <Text style={[styles.modeText, payMode === m && styles.modeTextActive]}>
                        {m === 'UPI' ? 'UPI / QR' : m}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>

                {/* Admin-Configured Company Bank Account & QR (for customer submissions) */}
                {!isStaffOrAdmin && companyBank && (
                  <View style={styles.adminBankCard}>
                    <View style={styles.adminBankHeader}>
                      <Ionicons name="shield-checkmark" size={16} color={Colors.navy.primary} />
                      <Text style={styles.adminBankTitle}>Receiving Company Bank Account</Text>
                    </View>

                    {/* QR Code view for UPI */}
                    {payMode === 'UPI' && (
                      <View style={styles.qrContainer}>
                        {companyBank.qrCodeUrl || companyBank.qrCode ? (
                          <Image
                            source={{ uri: companyBank.qrCodeUrl || companyBank.qrCode }}
                            style={styles.qrImage}
                            resizeMode="contain"
                          />
                        ) : (
                          <View style={styles.qrFallback}>
                            <Ionicons name="qr-code" size={54} color={Colors.navy.primary} />
                          </View>
                        )}
                        <Text style={styles.qrScanText}>Scan QR using GPay, PhonePe, Paytm, or BHIM</Text>

                        {/* UPI ID Copy */}
                        <TouchableOpacity
                          style={styles.upiCopyRow}
                          onPress={() => copyToClipboard(companyBank.upiId || 'jenistachits@hdfcbank', 'modal-upi')}
                          activeOpacity={0.8}
                        >
                          <Text style={styles.upiIdText}>{companyBank.upiId || 'jenistachits@hdfcbank'}</Text>
                          <Ionicons name="copy-outline" size={14} color={Colors.gold.dark} />
                        </TouchableOpacity>
                      </View>
                    )}

                    {/* Bank Details View */}
                    {payMode === 'Bank Transfer' && (
                      <View style={styles.bankDetailsBox}>
                        <View style={styles.bankDetailRow}>
                          <Text style={styles.bdLabel}>BANK NAME</Text>
                          <Text style={styles.bdValue}>{companyBank.bankName}</Text>
                        </View>
                        <View style={styles.bankDetailRow}>
                          <Text style={styles.bdLabel}>ACCOUNT NUMBER</Text>
                          <TouchableOpacity
                            style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}
                            onPress={() => copyToClipboard(companyBank.accountNumber, 'modal-acc')}
                          >
                            <Text style={styles.bdValueMono}>{companyBank.accountNumber}</Text>
                            <Ionicons name="copy-outline" size={13} color={Colors.navy.primary} />
                          </TouchableOpacity>
                        </View>
                        <View style={styles.bankDetailRow}>
                          <Text style={styles.bdLabel}>IFSC CODE</Text>
                          <TouchableOpacity
                            style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}
                            onPress={() => copyToClipboard(companyBank.ifscCode || companyBank.ifsc, 'modal-ifsc')}
                          >
                            <Text style={styles.bdValueMono}>{companyBank.ifscCode || companyBank.ifsc}</Text>
                            <Ionicons name="copy-outline" size={13} color={Colors.navy.primary} />
                          </TouchableOpacity>
                        </View>
                        <View style={styles.bankDetailRow}>
                          <Text style={styles.bdLabel}>A/C HOLDER</Text>
                          <Text style={styles.bdValue}>{companyBank.accountHolderName}</Text>
                        </View>
                      </View>
                    )}
                  </View>
                )}

                {/* UTR Reference Input */}
                {(isStaffOrAdmin || payMode !== 'Cash') && (
                  <>
                    <Text style={[styles.inputLabel, { marginTop: 12 }]}>
                      {isStaffOrAdmin ? 'REFERENCE / UTR / RECEIPT NOTE' : 'UTR / TRANSACTION REFERENCE (12 DIGITS)'}{' '}
                      {!isStaffOrAdmin && <Text style={{ color: Colors.danger }}>*</Text>}
                    </Text>
                    <TextInput
                      style={styles.modalInput}
                      value={payRef}
                      onChangeText={(text) => setPayRef(isStaffOrAdmin ? text : sanitizeUtr(text, 12))}
                      placeholder={isStaffOrAdmin ? 'Optional UTR / Cash ref' : 'e.g. 12-digit numeric UTR 329048102948'}
                      keyboardType={isStaffOrAdmin ? 'default' : 'numeric'}
                      maxLength={isStaffOrAdmin ? 40 : 12}
                    />
                  </>
                )}

                {/* Submit CTA */}
                <TouchableOpacity
                  style={[styles.modalSubmitBtn, submitting && { opacity: 0.6 }]}
                  onPress={handleSubmitPayment}
                  disabled={submitting}
                  activeOpacity={0.85}
                >
                  <Ionicons name="checkmark-circle-outline" size={18} color="#FFFFFF" />
                  <Text style={styles.modalSubmitBtnText}>
                    {submitting
                      ? 'Saving...'
                      : isStaffOrAdmin
                        ? isEditMode
                          ? `Update Month ${selectedMonthNum} Payment`
                          : `Record Month ${selectedMonthNum} Payment`
                        : 'Submit Payment Proof'}
                  </Text>
                </TouchableOpacity>
              </ScrollView>
            </View>
          </View>
        </Modal>
      )}

      {/* MODAL: Month-Wise Overdue Breakdown */}
      {overdueModalVisible && (
        <Modal visible transparent animationType="slide" onRequestClose={() => setOverdueModalVisible(false)}>
          <View style={styles.modalOverlay}>
            <View style={styles.modalCard}>
              <View style={styles.modalHeader}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.modalTitle, { color: Colors.danger }]}>Month-Wise Overdue Breakdown</Text>
                  <Text style={styles.modalSubtitle}>
                    {scheduleSummary.customerName} • {scheduleSummary.groupName} ({scheduleSummary.scheme})
                  </Text>
                </View>
                <TouchableOpacity onPress={() => setOverdueModalVisible(false)} style={{ padding: 4 }}>
                  <Ionicons name="close" size={24} color={Colors.textSecondary} />
                </TouchableOpacity>
              </View>
              <ScrollView style={{ maxHeight: 420 }} showsVerticalScrollIndicator={false}>
                {overdueRows.length === 0 ? (
                  <Text style={{ textAlign: 'center', color: Colors.success, fontWeight: '700', paddingVertical: 28 }}>
                    All past-due installments are paid!
                  </Text>
                ) : (
                  overdueRows.map((row) => (
                    <TouchableOpacity
                      key={row.monthNumber}
                      onPress={() => {
                        setOverdueModalVisible(false);
                        setDetailMonthRow(row);
                      }}
                      style={{
                        borderWidth: 1,
                        borderColor: '#FECACA',
                        backgroundColor: '#FEF2F2',
                        borderRadius: 12,
                        padding: 12,
                        marginBottom: 8,
                      }}
                    >
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                        <Text style={{ fontWeight: '800', fontSize: 13, color: '#991B1B' }}>
                          M{row.monthNumber} · {row.monthName}
                        </Text>
                        <Text style={{ fontWeight: '900', fontSize: 14, color: '#B91C1C' }}>
                          {formatCurrency(row.outstandingDue)}
                        </Text>
                      </View>
                      <Text style={{ fontSize: 11, color: '#7F1D1D', marginTop: 3 }}>
                        Due Date: {row.dueDate} • {row.overdueDays || 1} days overdue
                      </Text>
                      <Text style={{ fontSize: 11, color: '#374151', marginTop: 2 }}>
                        Orig: {formatCurrency(row.originalDue)}
                        {row.interestCharge > 0 ? ` + Int: ${formatCurrency(row.interestCharge)}` : ''} • Paid: {formatCurrency(row.amountPaid)}
                      </Text>
                    </TouchableOpacity>
                  ))
                )}
              </ScrollView>
            </View>
          </View>
        </Modal>
      )}

      {/* MODAL: Month Payment Details & History */}
      {detailMonthRow && (
        <Modal visible transparent animationType="slide" onRequestClose={() => setDetailMonthRow(null)}>
          <View style={styles.modalOverlay}>
            <View style={styles.modalCard}>
              <View style={styles.modalHeader}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.modalTitle}>M{detailMonthRow.monthNumber} · {detailMonthRow.monthName}</Text>
                  <Text style={styles.modalSubtitle}>
                    Due {detailMonthRow.dueDate} • Status: {detailMonthRow.status}
                  </Text>
                </View>
                <TouchableOpacity onPress={() => setDetailMonthRow(null)} style={{ padding: 4 }}>
                  <Ionicons name="close" size={24} color={Colors.textSecondary} />
                </TouchableOpacity>
              </View>
              <ScrollView style={{ maxHeight: 420 }} showsVerticalScrollIndicator={false}>
                <View style={{ backgroundColor: '#F8FAFC', borderRadius: 12, padding: 12, marginBottom: 12 }}>
                  <Text style={{ fontSize: 12, color: Colors.textSecondary }}>
                    Original: {formatCurrency(detailMonthRow.originalDue)} • Interest: +{formatCurrency(detailMonthRow.interestCharge)}
                  </Text>
                  <Text style={{ fontSize: 13, fontWeight: '800', color: Colors.text, marginTop: 4 }}>
                    Revised Due: {formatCurrency(detailMonthRow.revisedDue)} • Paid: {formatCurrency(detailMonthRow.amountPaid)}
                  </Text>
                  <Text style={{ fontSize: 13, fontWeight: '900', color: detailMonthRow.outstandingDue > 0 ? Colors.danger : Colors.success, marginTop: 4 }}>
                    Outstanding: {formatCurrency(detailMonthRow.outstandingDue)}
                  </Text>
                </View>

                <Text style={styles.inputLabel}>PAYMENT HISTORY ({detailMonthRow.payments?.length || 0})</Text>
                {(detailMonthRow.payments || []).length === 0 ? (
                  <Text style={{ fontSize: 12, color: Colors.textSecondary, marginBottom: 12 }}>
                    No receipts recorded for Month {detailMonthRow.monthNumber} yet.
                  </Text>
                ) : (
                  (detailMonthRow.payments || []).map((p) => (
                    <View key={p.receiptNumber} style={{ borderWidth: 1, borderColor: Colors.border, borderRadius: 10, padding: 10, marginBottom: 8 }}>
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                        <Text style={{ fontWeight: '800', fontSize: 12, color: Colors.navy.primary }}>{p.receiptNumber}</Text>
                        <Text style={{ fontWeight: '800', fontSize: 13, color: Colors.success }}>{formatCurrency(p.amount)}</Text>
                      </View>
                      <Text style={{ fontSize: 11, color: Colors.textSecondary, marginTop: 2 }}>
                        {p.paymentMode}{p.referenceNo ? ` • Ref: ${p.referenceNo}` : ''}
                      </Text>
                      {isStaffOrAdmin && (
                        <View style={{ flexDirection: 'row', gap: 10, marginTop: 6 }}>
                          <TouchableOpacity
                            onPress={() => {
                              setDetailMonthRow(null);
                              setSelectedMonth(detailMonthRow);
                              setSelectedMonthNum(detailMonthRow.monthNumber);
                              setIsEditMode(true);
                              setEditingTxId(p.receiptNumber);
                              setPayAmount(String(p.amount));
                              setPayDateStr(p.paymentDate ? p.paymentDate.slice(0, 10) : getTodayLocalYmd());
                              const mU = String(p.paymentMode || '').toUpperCase();
                              setPayMode(mU === 'CASH' ? 'Cash' : mU.includes('BANK') ? 'Bank Transfer' : 'UPI');
                              setPayRef(p.referenceNo || '');
                              setPayModalVisible(true);
                            }}
                          >
                            <Text style={{ fontSize: 11, fontWeight: '700', color: Colors.navy.primary }}>Edit</Text>
                          </TouchableOpacity>
                          <TouchableOpacity onPress={() => handleDeletePaymentRecord(p, detailMonthRow.monthNumber)}>
                            <Text style={{ fontSize: 11, fontWeight: '700', color: Colors.danger }}>Delete</Text>
                          </TouchableOpacity>
                        </View>
                      )}
                    </View>
                  ))
                )}

                {detailMonthRow.outstandingDue > 0 && (
                  <TouchableOpacity
                    style={styles.modalSubmitBtn}
                    onPress={() => {
                      const target = detailMonthRow;
                      setDetailMonthRow(null);
                      handleOpenPay(target, false);
                    }}
                  >
                    <Text style={styles.modalSubmitBtnText}>
                      {isStaffOrAdmin ? `Add / Record Payment (${formatCurrency(detailMonthRow.outstandingDue)})` : `Pay Now (${formatCurrency(detailMonthRow.outstandingDue)})`}
                    </Text>
                  </TouchableOpacity>
                )}
              </ScrollView>
            </View>
          </View>
        </Modal>
      )}

      {/* MODAL: Prize Withdrawal & Interest Recalculation */}
      {withdrawModalVisible && (
        <Modal visible transparent animationType="slide" onRequestClose={() => setWithdrawModalVisible(false)}>
          <View style={styles.modalOverlay}>
            <View style={styles.modalCard}>
              <View style={styles.modalHeader}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.modalTitle}>Prize Withdrawal & Post-Draw Interest</Text>
                  <Text style={styles.modalSubtitle}>Recalculates future dues (Month D+1 onward) without modifying past months.</Text>
                </View>
                <TouchableOpacity onPress={() => setWithdrawModalVisible(false)} style={{ padding: 4 }}>
                  <Ionicons name="close" size={24} color={Colors.textSecondary} />
                </TouchableOpacity>
              </View>
              <ScrollView style={{ maxHeight: 380 }}>
                <Text style={styles.inputLabel}>DISBURSAL MONTH (1 TO {duration})</Text>
                <TextInput
                  style={styles.modalInput}
                  keyboardType="numeric"
                  value={withdrawMonthInput}
                  onChangeText={setWithdrawMonthInput}
                />
                <Text style={[styles.inputLabel, { marginTop: 10 }]}>POST-DRAW INTEREST (% OF CHIT VALUE)</Text>
                <TextInput
                  style={styles.modalInput}
                  keyboardType="numeric"
                  value={withdrawInterestPctInput}
                  onChangeText={setWithdrawInterestPctInput}
                />
                <Text style={[styles.inputLabel, { marginTop: 10 }]}>NET PRIZE AMOUNT (₹)</Text>
                <TextInput
                  style={styles.modalInput}
                  keyboardType="numeric"
                  value={withdrawAmountInput}
                  onChangeText={setWithdrawAmountInput}
                />
                <Text style={[styles.inputLabel, { marginTop: 10 }]}>DISBURSAL REFERENCE (OPTIONAL)</Text>
                <TextInput
                  style={styles.modalInput}
                  value={withdrawRefInput}
                  onChangeText={setWithdrawRefInput}
                  placeholder="e.g. NEFT-9910"
                />
                <TouchableOpacity
                  style={[styles.modalSubmitBtn, savingWithdrawal && { opacity: 0.6 }]}
                  disabled={savingWithdrawal}
                  onPress={() => handleSaveWithdrawalConfig(true)}
                >
                  <Text style={styles.modalSubmitBtnText}>Save & Recalculate Future Dues</Text>
                </TouchableOpacity>
                {isDisbursed && (
                  <TouchableOpacity
                    style={[styles.editRowBtn, { marginTop: 8 }]}
                    disabled={savingWithdrawal}
                    onPress={() => handleSaveWithdrawalConfig(false)}
                  >
                    <Text style={[styles.editRowBtnText, { color: Colors.danger }]}>Clear Withdrawal (Revert to Pre-Draw)</Text>
                  </TouchableOpacity>
                )}
              </ScrollView>
            </View>
          </View>
        </Modal>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.background,
    maxWidth: 768,
    width: '100%',
    alignSelf: 'center',
  },
  summaryBox: {
    backgroundColor: Colors.navy.primary,
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 22,
    borderBottomLeftRadius: 24,
    borderBottomRightRadius: 24,
  },
  topHeaderRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  schemeName: {
    fontSize: 18,
    fontWeight: '800',
    color: Colors.white,
    letterSpacing: 0.2,
  },
  schemeSubtitle: {
    fontSize: 12,
    color: Colors.gold.primary,
    marginTop: 2,
    fontWeight: '600',
  },
  membersBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(245, 158, 11, 0.2)',
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.4)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
  },
  membersBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#fef3c7',
  },
  disbursalMatrixBox: {
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderRadius: 16,
    padding: 12,
    marginTop: 14,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
  },
  matrixRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  matrixItem: {
    flex: 1,
    alignItems: 'center',
  },
  matrixVDivider: {
    width: 1,
    height: 32,
    backgroundColor: 'rgba(255, 255, 255, 0.15)',
  },
  matrixLabel: {
    fontSize: 9,
    fontWeight: '700',
    color: 'rgba(255, 255, 255, 0.7)',
    letterSpacing: 0.5,
  },
  matrixVal: {
    fontSize: 16,
    fontWeight: '900',
    color: Colors.white,
    marginTop: 2,
  },
  matrixSubVal: {
    fontSize: 11,
    fontWeight: '500',
    color: 'rgba(255, 255, 255, 0.6)',
  },
  matrixHDivider: {
    height: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    marginVertical: 10,
  },
  matrixBottomRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  matrixMiniCol: {
    flex: 1,
    alignItems: 'center',
  },
  matrixMiniLabel: {
    fontSize: 9,
    fontWeight: '700',
    color: 'rgba(255, 255, 255, 0.65)',
  },
  matrixMiniVal: {
    fontSize: 12,
    fontWeight: '800',
    color: Colors.white,
    marginTop: 1,
  },
  summaryGrid: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 14,
    paddingTop: 12,
    borderTopWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.1)',
  },
  sumCol: {
    flex: 1,
    alignItems: 'center',
  },
  sumLabel: {
    fontSize: 10,
    color: 'rgba(255, 255, 255, 0.65)',
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  sumVal: {
    fontSize: 14,
    fontWeight: '800',
    color: Colors.white,
    marginTop: 2,
  },
  vLine: {
    width: 1,
    height: 26,
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
  },
  listContent: {
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 32,
    gap: 12,
  },
  rowCard: {
    backgroundColor: Colors.surface,
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: Colors.border,
    shadowColor: Colors.navy.primary,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 1,
  },
  monthHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  monthPill: {
    backgroundColor: Colors.blueSubtle,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  monthPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.blueAccent,
  },
  dueDateText: {
    fontSize: 11,
    fontWeight: '500',
    color: Colors.textSecondary,
  },
  statusPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  pillSuccess: { backgroundColor: Colors.successLight },
  pillWarning: { backgroundColor: Colors.warningLight },
  pillDanger: { backgroundColor: Colors.dangerLight },
  pillNeutral: { backgroundColor: Colors.borderLight },
  statusText: { fontSize: 10, fontWeight: '700' },
  textSuccess: { color: Colors.success },
  textWarning: { color: Colors.warning },
  textDanger: { color: Colors.danger },
  textNeutral: { color: Colors.textMuted },
  cardDivider: {
    height: 1,
    backgroundColor: Colors.borderLight,
    marginVertical: 8,
  },
  rowDetails: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  col: {
    flex: 1,
  },
  colLabel: {
    fontSize: 9,
    fontWeight: '600',
    color: Colors.textSecondary,
    textTransform: 'uppercase',
  },
  colValue: {
    fontSize: 13,
    fontWeight: '800',
    color: Colors.text,
    marginTop: 2,
  },
  actionRow: {
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderColor: Colors.borderLight,
  },
  payNowSmallBtn: {
    backgroundColor: '#b45309',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 7,
    paddingHorizontal: 12,
    borderRadius: 10,
  },
  payNowSmallBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  modalCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 24,
    padding: 20,
    maxHeight: '90%',
    width: '100%',
    maxWidth: 540,
    alignSelf: 'center',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderColor: Colors.borderLight,
  },
  modalTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: Colors.navy.primary,
  },
  modalSubtitle: {
    fontSize: 11,
    color: Colors.textSecondary,
    marginTop: 2,
  },
  modalAmountBanner: {
    backgroundColor: '#fef3c7',
    borderWidth: 1,
    borderColor: '#fde68a',
    borderRadius: 12,
    padding: 12,
    alignItems: 'center',
    marginBottom: 14,
  },
  modalAmountLabel: {
    fontSize: 10,
    fontWeight: '800',
    color: '#92400e',
    letterSpacing: 0.5,
  },
  modalAmountValue: {
    fontSize: 22,
    fontWeight: '900',
    color: '#78350f',
    marginTop: 2,
  },
  inputLabel: {
    fontSize: 10,
    fontWeight: '800',
    color: Colors.textSecondary,
    letterSpacing: 0.5,
    marginBottom: 6,
  },
  modalInput: {
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14,
    fontWeight: '700',
    color: Colors.text,
  },
  modeRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 12,
  },
  modePill: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: Colors.borderLight,
    alignItems: 'center',
  },
  modePillActive: {
    backgroundColor: Colors.navy.primary,
  },
  modeText: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.textSecondary,
  },
  modeTextActive: {
    color: '#FFFFFF',
  },
  adminBankCard: {
    backgroundColor: '#f8fafc',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: Colors.border,
    marginBottom: 12,
  },
  adminBankHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 8,
    paddingBottom: 6,
    borderBottomWidth: 1,
    borderColor: Colors.borderLight,
  },
  adminBankTitle: {
    fontSize: 11,
    fontWeight: '800',
    color: Colors.navy.primary,
  },
  qrContainer: {
    alignItems: 'center',
    paddingVertical: 6,
  },
  qrImage: {
    width: 140,
    height: 140,
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  qrFallback: {
    width: 100,
    height: 100,
    backgroundColor: '#e2e8f0',
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  qrScanText: {
    fontSize: 10,
    color: Colors.textSecondary,
    marginTop: 6,
    textAlign: 'center',
  },
  upiCopyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#fde68a',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    marginTop: 6,
  },
  upiIdText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#92400e',
  },
  bankDetailsBox: {
    gap: 6,
    paddingVertical: 4,
  },
  bankDetailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  bdLabel: {
    fontSize: 10,
    fontWeight: '700',
    color: Colors.textSecondary,
  },
  bdValue: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.text,
  },
  bdValueMono: {
    fontSize: 11,
    fontWeight: '800',
    color: Colors.navy.primary,
    fontFamily: 'monospace',
  },
  modalSubmitBtn: {
    backgroundColor: '#b45309',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 12,
    borderRadius: 12,
    marginTop: 16,
    marginBottom: 10,
  },
  modalSubmitBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
  },
  recordTopBtn: {
    marginTop: 12,
    backgroundColor: '#b45309',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    borderRadius: 12,
  },
  recordTopBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },
  paidMetaText: {
    fontSize: 11,
    fontWeight: '600',
    color: Colors.success,
    marginTop: 8,
  },
  editRowBtn: {
    backgroundColor: Colors.blueSubtle,
    borderWidth: 1,
    borderColor: Colors.border,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingVertical: 7,
    paddingHorizontal: 12,
    borderRadius: 10,
  },
  editRowBtnText: {
    color: Colors.navy.primary,
    fontSize: 12,
    fontWeight: '700',
  },
  monthChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: Colors.borderLight,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  monthChipActive: {
    backgroundColor: Colors.navy.primary,
    borderColor: Colors.navy.primary,
  },
  monthChipText: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.textSecondary,
  },
  monthChipTextActive: {
    color: '#FFFFFF',
  },
});
