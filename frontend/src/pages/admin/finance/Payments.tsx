import { useState, useEffect } from 'react';
import { 
  CheckCircle2, 
  XCircle, 
  Clock, 
  Search, 
  Printer, 
  CreditCard,
  ShieldCheck,
  Check,
  Award,
  Eye,
  ExternalLink,
  Landmark,
  X,
  Trash2
} from 'lucide-react';
import { fetchClient } from '../../../api/client';
import { isMockCustomer } from '../../../utils/cleanMockData';
import { isGroupDeleted, isCustomerOrLeadDeleted, isWithdrawalDeleted, isSameTicket, cascadeDeletePaymentRequest, cascadeDeleteWithdrawalRequest } from '../../../utils/cascadeDelete';
import { isRealChitId } from '../../../utils/seatKey';
import { printCashReceipt } from '../../../utils/receiptPrinter';
import type { PaymentRequest } from '../../../utils/paymentRequestsData';
import {
  syncPaymentRequestsWithBackend,
  onPaymentSync,
  isPendingPayment,
  approvePaymentRequestAction,
  rejectPaymentRequestAction,
  resolvePaymentRequestDetails,
  isDuplicatePaymentRequest
} from '../../../utils/paymentRequestsData';
import { addSystemNotification } from '../../../utils/notificationsData';
import { calculateFixedPlanSchedule } from '../../../utils/chitCalculations';
import { resolveBankForPayment } from '../../../utils/bankAccountsData';
import { mergeCustomerChitsSafely, syncLocalCustomersToBackend } from '../../../utils/serverSync';

type TabType = 'VERIFICATION' | 'WITHDRAWALS';

interface WithdrawalRequest {
  id: string;
  customerId: string;
  customerName: string;
  mobile?: string;
  groupId: string;
  groupName?: string;
  ticketNumber?: string;
  chitValue?: number;
  eligibleAmount: number;
  disbursedMonth?: number;
  monthNumber?: number;
  payoutMethod: string;
  payoutDetails: {
    bankName?: string;
    accountNumber?: string;
    ifsc?: string;
    accountHolderName?: string;
    upiId?: string;
  };
  requestedAt: string;
  status: 'PENDING_ADMIN_DISBURSAL' | 'DISBURSED' | 'REJECTED';
  disbursedAt?: string;
  disbursedRef?: string;
  transactionReference?: string;
  customerAcknowledged?: boolean;
  customerAcknowledgedAt?: string;
  remarks?: string;
}



export const Payments = () => {
  const [activeTab, setActiveTab] = useState<TabType>('VERIFICATION');
  
  // Verification states
  const [paymentRequests, setPaymentRequests] = useState<PaymentRequest[]>([]);
  const [filterStatus, setFilterStatus] = useState<'ALL' | 'PENDING' | 'APPROVED' | 'REJECTED'>('ALL');
  const [filterPlan, setFilterPlan] = useState<'ALL' | 'REGULAR' | 'FIXED' | 'AUCTION'>('ALL');
  const [searchTerm, setSearchTerm] = useState('');
  const [actionInProgress, setActionInProgress] = useState<string | null>(null);
  const [actionSuccessMsg, setActionSuccessMsg] = useState<string | null>(null);
  const [viewingProof, setViewingProof] = useState<any | null>(null);

  // Withdrawal States
  const [withdrawalRequests, setWithdrawalRequests] = useState<WithdrawalRequest[]>([]);
  const [disbursingReq, setDisbursingReq] = useState<WithdrawalRequest | null>(null);
  const [disburseRefInput, setDisburseRefInput] = useState('');
  const [disburseModeInput, setDisburseModeInput] = useState('Bank Transfer');
  const [disburseMonthInput, setDisburseMonthInput] = useState<number>(1);



  // Load data
  const loadData = async () => {
    // Payment requests (synced with backend & local)
    const reqs = await syncPaymentRequestsWithBackend();
    setPaymentRequests(reqs);

    // Withdrawal requests (synced with backend & local)
    let backendWithdrawals: any[] | null = null;
    try {
      const wRes = await fetchClient('/payments/withdrawals');
      if (wRes && wRes.data && Array.isArray(wRes.data)) {
        backendWithdrawals = wRes.data;
      }
    } catch (e) {
      console.warn('Backend withdrawals fetch error:', e);
    }

    let tombIds: string[] = [];
    try {
      const tombRes: any = await fetchClient('/audit/deleted/WITHDRAWAL');
      if (tombRes && Array.isArray(tombRes.data)) {
        tombIds = tombRes.data.map((id: any) => String(id).trim().toLowerCase());
        const existingDeleted: string[] = JSON.parse(localStorage.getItem('deletedWithdrawalIds') || '[]');
        localStorage.setItem('deletedWithdrawalIds', JSON.stringify(Array.from(new Set([...existingDeleted, ...tombRes.data]))));
      }
    } catch {}

    const localWReqs = JSON.parse(localStorage.getItem('withdrawalRequests') || '[]');

    // Auto-sync only NON-deleted local withdrawal requests to backend if not already present
    if (localWReqs.length > 0) {
      for (const lw of localWReqs) {
        const lwId = lw.id || lw._id;
        if (isWithdrawalDeleted(lwId) || tombIds.includes(String(lwId || '').toLowerCase())) continue;
        if (isCustomerOrLeadDeleted(lw.customerId, lw.mobile, lw.customerName) || isGroupDeleted(lw.groupId, lw.groupName)) continue;
        const inBackend = backendWithdrawals && backendWithdrawals.some(m => m.id === lw.id || m._id === lw.id);
        if (!inBackend && !lw.syncedToMongo) {
          try {
            await fetchClient('/payments/withdrawals', {
              method: 'POST',
              body: JSON.stringify(lw)
            });
          } catch {}
        }
      }
    }

    const deletedIds = new Set<string>(JSON.parse(localStorage.getItem('deletedCustomerIds') || '[]'));
    const merged = backendWithdrawals ? [...backendWithdrawals] : [];
    localWReqs.forEach((lw: any) => {
      const lwId = lw.id || lw._id;
      if (isWithdrawalDeleted(lwId) || tombIds.includes(String(lwId || '').toLowerCase())) return;
      if (!merged.some(m => m.id === lw.id || m._id === lw.id)) {
        merged.push(lw);
      }
    });
    const cleanWithdrawals = merged.filter((w: any) => {
      const wId = w.id || w._id;
      return (
        !isWithdrawalDeleted(wId) &&
        !tombIds.includes(String(wId || '').toLowerCase()) &&
        !deletedIds.has(w.id) &&
        !deletedIds.has(w.customerId) &&
        (!w.mobile || !deletedIds.has(w.mobile.replace(/\D/g, ''))) &&
        !isCustomerOrLeadDeleted(w.customerId, w.mobile, w.customerName) &&
        !isGroupDeleted(w.groupId, w.groupName)
      );
    });
    setWithdrawalRequests(cleanWithdrawals);
    localStorage.setItem('withdrawalRequests', JSON.stringify(cleanWithdrawals));
  };

  useEffect(() => {
    const timer = setTimeout(loadData, 0);

    // Listen for storage changes and cross-tab/channel sync
    const unsubSync = onPaymentSync(loadData);
    const interval = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      loadData();
    }, 15000);

    fetchClient('/customers')
      .then((res: any) => {
        if (res && res.data && Array.isArray(res.data)) {
          const localSaved = JSON.parse(localStorage.getItem('mockCustomers') || '[]');
          const mapped = res.data.map((item: any) => {
            const itemPhone = (item.phone || item.mobile || '').replace(/\D/g, '');
            const local = localSaved.find((lc: any) => {
              const lPhone = (lc.mobile || lc.phone || '').replace(/\D/g, '');
              return lc.id === (item.customerCode || item._id) ||
                lc.mongoId === item._id ||
                (itemPhone && lPhone && lPhone === itemPhone);
            });
            const targetSyncId = item._id || item.customerCode || item.phone;
            const chits = mergeCustomerChitsSafely(item.chits, local?.chits, targetSyncId, {
              id: item.customerCode || item._id,
              mobile: item.phone || item.mobile
            });
            return {
              id: item.customerCode || item._id,
              mongoId: item._id,
              syncedToMongo: true,
              name: item.fullName || item.name,
              mobile: item.phone || item.mobile,
              phone: item.phone || item.mobile,
              pending: item.pending ?? local?.pending ?? 0,
              totalPaid: Math.max(Number(item.totalPaid || 0), Number(local?.totalPaid || 0)),
              chits: chits,
            };
          });
          const cleanMapped = mapped.filter((item: any) => !isMockCustomer(item) && !isCustomerOrLeadDeleted(item.id, item.mobile, item.name));
          const backendIdSet = new Set<string>();
          res.data.forEach((i: any) => {
            if (i._id) backendIdSet.add(String(i._id));
            if (i.customerCode) backendIdSet.add(String(i.customerCode));
          });
          const existingLocal = JSON.parse(localStorage.getItem('mockCustomers') || '[]');
          const localOnly = existingLocal.filter((loc: any) => {
            if (isMockCustomer(loc) || isCustomerOrLeadDeleted(loc.id, loc.mobile, loc.name)) return false;
            if ((loc.mongoId || loc.syncedToMongo) && (!loc.mongoId || !backendIdSet.has(String(loc.mongoId)))) return false;
            return !cleanMapped.some((m: any) => m.id === loc.id || (loc.mongoId && m.mongoId === loc.mongoId) || (loc.customerCode && m.customerCode === loc.customerCode));
          });
          if (localOnly.length > 0) {
            syncLocalCustomersToBackend(localOnly).catch(() => {});
          }
          localStorage.setItem('mockCustomers', JSON.stringify([...cleanMapped, ...localOnly]));
        }
      })
      .catch((err: any) => console.warn('Could not sync payments customers:', err));

    return () => {
      clearTimeout(timer);
      unsubSync();
      clearInterval(interval);
    };
  }, []);

  const pendingCount = paymentRequests.filter(r => isPendingPayment(r.status)).length;
  const pendingWithdrawalCount = withdrawalRequests.filter(r => r.status === 'PENDING_ADMIN_DISBURSAL').length;

  // Filter requests
  const filteredRequests = paymentRequests.filter(req => {
    if (filterStatus === 'PENDING' && !isPendingPayment(req.status)) return false;
    if (filterStatus === 'APPROVED' && req.status !== 'APPROVED') return false;
    if (filterStatus === 'REJECTED' && req.status !== 'REJECTED') return false;

    const details = resolvePaymentRequestDetails(req);
    if (filterPlan !== 'ALL') {
      const p = details.planName.toUpperCase();
      if (!p.includes(filterPlan)) return false;
    }

    if (searchTerm) {
      const q = searchTerm.toLowerCase();
      const matchName = req.customerName?.toLowerCase().includes(q);
      const matchId = req.customerId?.toLowerCase().includes(q);
      const matchPhone = req.mobile?.includes(q);
      const matchGroup = (req.groupName || req.groupId)?.toLowerCase().includes(q);
      const matchRef = req.referenceNo?.toLowerCase().includes(q);
      const matchPlan = details.planName.toLowerCase().includes(q);
      const matchMonth = `month ${details.monthNumber}`.includes(q) || details.monthNumber === q;
      return matchName || matchId || matchPhone || matchGroup || matchRef || matchPlan || matchMonth;
    }
    return true;
  });

  // Verify & Approve Request
  const handleApprove = (req: PaymentRequest) => {
    setActionInProgress(req.id);

    try {
      approvePaymentRequestAction(req);
      loadData();
      setActionSuccessMsg(`Payment of ₹${Number(req.amount).toLocaleString('en-IN')} for ${req.customerName} verified & approved!`);
      setTimeout(() => setActionSuccessMsg(null), 4000);
    } catch (err) {
      console.error('Error approving payment:', err);
      alert('Failed to approve payment. Please check console.');
    } finally {
      setActionInProgress(null);
    }
  };

  // Reject Request
  const handleReject = (req: PaymentRequest) => {
    if (!window.confirm(`Are you sure you want to reject payment request ${req.id} for ${req.customerName}?`)) {
      return;
    }
    setActionInProgress(req.id);
    try {
      rejectPaymentRequestAction(req.id);
      loadData();
    } finally {
      setActionInProgress(null);
    }
  };

  const resolveDefaultDisbursalMonth = (req: WithdrawalRequest): number => {
    const explicit = Number((req as any).month || req.disbursedMonth || req.monthNumber || 0);
    if (explicit >= 1) return explicit;
    try {
      const customers: any[] = JSON.parse(localStorage.getItem('mockCustomers') || '[]');
      const groups: any[] = JSON.parse(localStorage.getItem('mockChitGroups') || '[]');
      const cleanPhone = (req.mobile || '').replace(/\D/g, '');
      const cust = customers.find(
        (c: any) =>
          c.id === req.customerId ||
          c.customerCode === req.customerId ||
          (cleanPhone && (c.mobile || c.phone || '').replace(/\D/g, '') === cleanPhone)
      );
      const chit = cust?.chits?.find(
        (ch: any) =>
          (ch.groupId === req.groupId || ch.groupName === req.groupName || ch.groupId === req.groupName) &&
          (!req.ticketNumber || isSameTicket(ch.ticketNumber, req.ticketNumber))
      );
      const grp = groups.find(
        (g: any) => g.id === req.groupId || g.code === req.groupId || g.name === req.groupName || g.name === req.groupId
      );
      const rawStart =
        chit?.firstDueDate ||
        chit?.dueDate ||
        chit?.startMonth ||
        grp?.startMonth ||
        grp?.firstDueDate ||
        grp?.startDate ||
        chit?.joiningDate;
      const dur = Number(chit?.durationMonths || chit?.duration || grp?.duration || 20);
      if (rawStart) {
        const s = String(rawStart).trim();
        let startYear: number | null = null;
        let startMonth0: number | null = null;
        const dmy = s.match(/^(\d{2})[-/](\d{2})[-/](\d{4})$/);
        const ym = s.match(/^(\d{4})-(\d{2})/);
        if (dmy) {
          startYear = Number(dmy[3]);
          startMonth0 = Number(dmy[2]) - 1;
        } else if (ym) {
          startYear = Number(ym[1]);
          startMonth0 = Number(ym[2]) - 1;
        } else {
          const dt = new Date(s);
          if (!isNaN(dt.getTime())) {
            startYear = dt.getFullYear();
            startMonth0 = dt.getMonth();
          }
        }
        if (startYear !== null && startMonth0 !== null) {
          const now = new Date();
          const diff = (now.getFullYear() - startYear) * 12 + (now.getMonth() - startMonth0) + 1;
          return Math.max(1, Math.min(dur, diff));
        }
      }
    } catch {}
    return 1;
  };

  // Open Disbursal Modal for Withdrawal Request
  const openDisburseModal = (req: WithdrawalRequest) => {
    setDisbursingReq(req);
    setDisburseModeInput(req.payoutMethod || 'Bank Transfer');
    setDisburseRefInput(`DISB-${Date.now().toString().slice(-6)}`);
    setDisburseMonthInput(resolveDefaultDisbursalMonth(req));
  };

  // Confirm Prize Money Disbursal
  const handleConfirmDisbursal = () => {
    if (!disbursingReq) return;
    const req = disbursingReq;
    setActionInProgress(req.id);
    const payoutRefNo = disburseRefInput.trim() || `DISB-${Date.now().toString().slice(-6)}`;
    const reqDisbursedMonth = Math.max(1, Number(disburseMonthInput || resolveDefaultDisbursalMonth(req) || 1));
    const disbursedIso = new Date().toISOString();

    try {
      // 1. Update withdrawalRequests
      const allWReqs = JSON.parse(localStorage.getItem('withdrawalRequests') || '[]');
      const updatedWReqs = allWReqs.map((r: any) =>
        r.id === req.id ? {
          ...r,
          status: 'DISBURSED',
          disbursedMonth: reqDisbursedMonth,
          disbursedAt: disbursedIso,
          disbursedRef: payoutRefNo,
          payoutMethod: disburseModeInput
        } : r
      );
      localStorage.setItem('withdrawalRequests', JSON.stringify(updatedWReqs));

      // 1a. Sync to backend MongoDB so customer sees disbursal on any device
      fetchClient(`/payments/withdrawals/${encodeURIComponent(req.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: 'DISBURSED',
          disbursedMonth: reqDisbursedMonth,
          disbursedAt: disbursedIso,
          disbursedRef: payoutRefNo,
          payoutMethod: disburseModeInput,
          remarks: `Disbursed by Admin in Month ${reqDisbursedMonth} via ${disburseModeInput}`
        })
      }).catch(err => console.warn('Could not sync disbursal to MongoDB backend:', err));

      // 1b. Dispatch System Notification to Customer & Admin / Staff
      try {
        const chitVal = Number(req.chitValue || 100000);
        const reqMonth = reqDisbursedMonth;
        const fixedSchedule = calculateFixedPlanSchedule(chitVal, 20);
        const nextMonthRow = fixedSchedule.schedule.find(r => r.month === reqMonth + 1);
        const baseInstallment = nextMonthRow?.due || Math.round(chitVal / 20);
        const postInstallment = baseInstallment + Math.round(chitVal * 0.01);

        addSystemNotification({
          type: 'PRIZE_DISBURSED',
          title: 'Prize Money Disbursed! 🏆',
          message: `Your prize payout of ₹${Number(req.eligibleAmount).toLocaleString('en-IN')} for Group ${req.groupName || req.groupId} (Month ${reqMonth}) has been disbursed via ${disburseModeInput} (Ref: ${payoutRefNo}). Your post-disbursal monthly installment from Month ${reqMonth + 1} will be ₹${postInstallment.toLocaleString('en-IN')}/mo (includes 1% prized member fee).`,
          targetRole: 'CUSTOMER',
          targetUserId: req.customerId,
          metadata: {
            customerId: req.customerId,
            customerName: req.customerName,
            groupId: req.groupId,
            groupName: req.groupName || req.groupId,
            month: reqMonth,
            ticketNumber: req.ticketNumber || '1',
            amount: Number(req.eligibleAmount),
            postInstallment: postInstallment,
            referenceNo: payoutRefNo
          }
        });

        addSystemNotification({
          type: 'PRIZE_DISBURSED',
          title: 'Prize Disbursal Completed 🏆',
          message: `🏆 Disbursal Complete | Group: ${req.groupName || req.groupId} | Month ${reqMonth} | Ticket #${req.ticketNumber || '1'} | Winner: ${req.customerName} | Amount: ₹${Number(req.eligibleAmount).toLocaleString('en-IN')} via ${disburseModeInput} (Ref: ${payoutRefNo}). Post-disbursal installment from Month ${reqMonth + 1}: ₹${postInstallment.toLocaleString('en-IN')}/mo.`,
          targetRole: 'ALL',
          metadata: {
            customerId: req.customerId,
            customerName: req.customerName,
            groupId: req.groupId,
            groupName: req.groupName || req.groupId,
            month: reqMonth,
            ticketNumber: req.ticketNumber || '1',
            amount: Number(req.eligibleAmount),
            postInstallment: postInstallment,
            referenceNo: payoutRefNo
          }
        });
      } catch (notifErr) {
        console.warn('Could not dispatch prize disbursal notification:', notifErr);
      }

      // 2. Add DEBIT record to ledgerTransactions
      const ledger = JSON.parse(localStorage.getItem('ledgerTransactions') || '[]');
      const newLedgerEntry = {
        id: `DISB-${Date.now().toString().slice(-6)}`,
        date: new Date().toISOString(),
        type: 'DEBIT',
        category: 'DISBURSAL',
        amount: Number(req.eligibleAmount),
        reference: `${req.customerId} / ${req.groupId}`,
        description: `Prize Money Disbursal / Withdrawal (${disburseModeInput} Ref: ${payoutRefNo}) - Approved by Admin`,
        customerName: req.customerName,
        customerId: req.customerId,
        groupId: req.groupId,
        status: 'DISBURSED'
      };
      localStorage.setItem('ledgerTransactions', JSON.stringify([newLedgerEntry, ...ledger]));

      // 3. Update customer chits in mockCustomers (isolated strictly to target chitId or groupId+ticketNumber)
      const customers = JSON.parse(localStorage.getItem('mockCustomers') || '[]');
      const cleanPhone = (req.mobile || '').replace(/\D/g, '');
      const reqChitId = String((req as any).chitId || '').trim();
      let matchedChitIdForBackend = isRealChitId(reqChitId) ? reqChitId : '';
      let patchedCust: any = null;
      const updatedCustomers = customers.map((c: any) => {
        const cPhone = (c.mobile || c.phone || '').replace(/\D/g, '');
        if (c.id === req.customerId || c.customerCode === req.customerId || (cleanPhone && cPhone === cleanPhone)) {
          const chits = Array.isArray(c.chits) ? c.chits.map((ch: any) => {
            const chId = String(ch.chitId || ch.id || '').trim();
            const isTargetChit = (isRealChitId(reqChitId) && isRealChitId(chId))
              ? chId === reqChitId
              : (ch.groupId === req.groupId && (!req.ticketNumber || isSameTicket(ch.ticketNumber, req.ticketNumber)));
            if (isTargetChit) {
              if (!matchedChitIdForBackend && isRealChitId(chId)) matchedChitIdForBackend = chId;
              return { 
                ...ch, 
                isWithdrawn: true, 
                disbursedMonth: reqDisbursedMonth,
                withdrawnMonth: reqDisbursedMonth,
                withdrawnAmount: Number(req.eligibleAmount),
                withdrawnAt: disbursedIso,
                withdrawnMode: disburseModeInput,
                withdrawnRef: payoutRefNo,
                status: 'Withdrawn'
              };
            }
            return ch;
          }) : [];
          patchedCust = {
            ...c,
            chits,
            withdrawnAmount: (Number(c.withdrawnAmount || 0)) + Number(req.eligibleAmount)
          };
          return patchedCust;
        }
        return c;
      });
      localStorage.setItem('mockCustomers', JSON.stringify(updatedCustomers));

      // 4. Update chitGroupMemberships
      const memberships = JSON.parse(localStorage.getItem('chitGroupMemberships') || '[]');
      const updatedMemberships = memberships.map((m: any) => {
        const mPhone = (m.mobile || m.phone || '').replace(/\D/g, '');
        const mChitId = String(m.chitId || m.id || '').trim();
        const isTargetMem = (isRealChitId(reqChitId) && isRealChitId(mChitId))
          ? mChitId === reqChitId
          : ((m.customerId === req.customerId || (cleanPhone && mPhone === cleanPhone)) && m.groupId === req.groupId && (!req.ticketNumber || isSameTicket(m.ticketNumber, req.ticketNumber)));
        if (isTargetMem) {
          return { 
            ...m, 
            isWithdrawn: true, 
            disbursedMonth: reqDisbursedMonth,
            withdrawnAmount: Number(req.eligibleAmount), 
            withdrawnAt: new Date().toISOString(), 
            status: 'Withdrawn' 
          };
        }
        return m;
      });
      localStorage.setItem('chitGroupMemberships', JSON.stringify(updatedMemberships));

      // 5. Sync to MongoDB (unified FinancialService + customer fallback)
      if (isRealChitId(matchedChitIdForBackend)) {
        fetchClient(`/financials/chits/${encodeURIComponent(matchedChitIdForBackend)}/withdrawal`, {
          method: 'PATCH',
          body: JSON.stringify({
            isWithdrawn: true,
            disbursedMonth: reqDisbursedMonth,
            withdrawnAt: new Date().toISOString(),
            withdrawnAmount: Number(req.eligibleAmount),
            withdrawnMode: disburseModeInput,
            withdrawnRef: payoutRefNo,
          })
        }).catch(err => console.warn('Could not sync chit disbursal via FinancialService:', err));
      }
      const targetId = patchedCust?.mongoId || patchedCust?.customerCode || req.customerId;
      if (targetId && patchedCust) {
        fetchClient(`/customers/${targetId}`, {
          method: 'PATCH',
          body: JSON.stringify({
            chits: patchedCust.chits
          })
        }).catch(err => console.warn('Could not sync chit disbursal to MongoDB:', err));
      }

      window.dispatchEvent(new Event('storage'));
      loadData();
      setDisbursingReq(null);
      setActionSuccessMsg(`Prize money of ₹${Number(req.eligibleAmount).toLocaleString('en-IN')} for ${req.customerName} disbursed successfully! (Ref: ${payoutRefNo})`);
      setTimeout(() => setActionSuccessMsg(null), 5000);
    } catch (err) {
      console.error('Error disbursing prize:', err);
      alert('Failed to process disbursal. Please check console.');
    } finally {
      setActionInProgress(null);
    }
  };

  const handleRejectWithdrawal = (req: WithdrawalRequest) => {
    if (!window.confirm(`Are you sure you want to reject withdrawal request ${req.id} for ${req.customerName}?`)) {
      return;
    }
    const allWReqs = JSON.parse(localStorage.getItem('withdrawalRequests') || '[]');
    const updated = allWReqs.map((r: any) => r.id === req.id ? { ...r, status: 'REJECTED' } : r);
    localStorage.setItem('withdrawalRequests', JSON.stringify(updated));
    window.dispatchEvent(new Event('storage'));
    loadData();
  };

  const handleDeletePaymentRequest = async (req: PaymentRequest) => {
    if (!window.confirm(`Are you sure you want to permanently delete payment request ${req.id} for ${req.customerName || req.customerId}? This will remove it from verifications, receipts, and the general ledger.`)) {
      return;
    }
    setActionInProgress(req.id);
    try {
      await cascadeDeletePaymentRequest({
        id: req.id,
        customerId: req.customerId,
        customerName: req.customerName,
        mobile: req.mobile,
        referenceNo: req.referenceNo,
        groupId: req.groupId
      });
      setPaymentRequests(prev => prev.filter(p => p.id !== req.id));
      setActionSuccessMsg(`Payment request ${req.id} for ${req.customerName || req.customerId} deleted permanently.`);
      setTimeout(() => setActionSuccessMsg(null), 4000);
    } catch (err) {
      console.error('Error deleting payment request:', err);
      alert('Failed to delete payment request. Please try again.');
    } finally {
      setActionInProgress(null);
    }
  };

  const handleDeleteWithdrawalRequest = async (req: WithdrawalRequest) => {
    if (!window.confirm(`Are you sure you want to permanently delete withdrawal claim ${req.id} for ${req.customerName || req.customerId}?`)) {
      return;
    }
    setActionInProgress(req.id);
    try {
      await cascadeDeleteWithdrawalRequest({
        id: req.id,
        _id: (req as any)._id,
        customerId: req.customerId
      });
      setWithdrawalRequests(prev => prev.filter(w => w.id !== req.id));
      setActionSuccessMsg(`Withdrawal claim ${req.id} deleted permanently.`);
      setTimeout(() => setActionSuccessMsg(null), 4000);
    } catch (err) {
      console.error('Error deleting withdrawal request:', err);
      alert('Failed to delete withdrawal claim.');
    } finally {
      setActionInProgress(null);
    }
  };

  return (
    <div className="space-y-6">
      
      {/* PAGE HEADER */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-primary-900 tracking-tight flex items-center gap-2">
            <CreditCard className="w-7 h-7 text-primary-600" />
            Customer Payments & Verifications
          </h1>
          <p className="text-sm text-neutral-500">
            Review customer payment submissions, verify transaction references, and record receipts in the ledger.
          </p>
        </div>

        {/* Tab Switching */}
        <div className="flex items-center gap-2 bg-white p-1.5 rounded-xl border border-neutral-200 shadow-sm">
          <button
            onClick={() => setActiveTab('VERIFICATION')}
            className={`px-4 py-2 rounded-lg text-xs font-bold transition-all flex items-center gap-2 ${
              activeTab === 'VERIFICATION'
                ? 'bg-primary-900 text-white shadow-sm'
                : 'text-neutral-600 hover:text-neutral-900'
            }`}
          >
            <ShieldCheck className="w-4 h-4" />
            Payment Requests
            {pendingCount > 0 && (
              <span className={`px-2 py-0.5 rounded-full text-[11px] font-black ${
                activeTab === 'VERIFICATION' ? 'bg-amber-400 text-neutral-950' : 'bg-amber-100 text-amber-800'
              }`}>
                {pendingCount}
              </span>
            )}
          </button>

          <button
            onClick={() => setActiveTab('WITHDRAWALS')}
            className={`px-4 py-2 rounded-lg text-xs font-bold transition-all flex items-center gap-2 ${
              activeTab === 'WITHDRAWALS'
                ? 'bg-primary-900 text-white shadow-sm'
                : 'text-neutral-600 hover:text-neutral-900'
            }`}
          >
            <Award className="w-4 h-4" />
            Prize Withdrawals
            {pendingWithdrawalCount > 0 && (
              <span className={`px-2 py-0.5 rounded-full text-[11px] font-black ${
                activeTab === 'WITHDRAWALS' ? 'bg-amber-400 text-neutral-950' : 'bg-amber-100 text-amber-800'
              }`}>
                {pendingWithdrawalCount}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* SUCCESS NOTIFICATION BANNER */}
      {actionSuccessMsg && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 px-5 py-3.5 rounded-xl shadow-sm flex items-center justify-between animate-in fade-in slide-in-from-top-2">
          <div className="flex items-center gap-2.5">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
            <p className="text-sm font-bold">{actionSuccessMsg}</p>
          </div>
          <button onClick={() => setActionSuccessMsg(null)} className="text-emerald-700 hover:text-emerald-950 text-xs font-bold">
            Dismiss
          </button>
        </div>
      )}

      {/* ===================== TAB 1: VERIFICATION REQUESTS ===================== */}
      {activeTab === 'VERIFICATION' && (
        <div className="space-y-4">
          {/* Filter & Search Bar */}
          <div className="bg-white p-4 rounded-xl border border-neutral-200 shadow-sm flex flex-col lg:flex-row items-center justify-between gap-4">
            <div className="flex items-center gap-2 w-full lg:w-auto flex-wrap">
              {/* Status Filters */}
              {(['ALL', 'PENDING', 'APPROVED', 'REJECTED'] as const).map(st => (
                <button
                  key={st}
                  onClick={() => setFilterStatus(st)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all border ${
                    filterStatus === st
                      ? 'bg-primary-900 text-white border-primary-900 shadow-2xs'
                      : 'bg-neutral-50 text-neutral-600 border-neutral-200 hover:bg-neutral-100'
                  }`}
                >
                  {st === 'ALL' ? 'All Requests' : st === 'PENDING' ? `Pending (${pendingCount})` : st}
                </button>
              ))}

              <div className="h-5 w-px bg-neutral-200 hidden sm:block mx-1"></div>

              {/* Plan Filters */}
              <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider hidden sm:inline">Plan:</span>
              {(['ALL', 'REGULAR', 'FIXED', 'AUCTION'] as const).map(pl => (
                <button
                  key={pl}
                  onClick={() => setFilterPlan(pl)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all border ${
                    filterPlan === pl
                      ? pl === 'FIXED'
                        ? 'bg-blue-600 text-white border-blue-600 shadow-2xs'
                        : pl === 'AUCTION'
                        ? 'bg-purple-600 text-white border-purple-600 shadow-2xs'
                        : pl === 'REGULAR'
                        ? 'bg-emerald-600 text-white border-emerald-600 shadow-2xs'
                        : 'bg-slate-800 text-white border-slate-800 shadow-2xs'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {pl === 'ALL' ? 'All Schemes' : `${pl.charAt(0) + pl.slice(1).toLowerCase()} Chit`}
                </button>
              ))}
            </div>

            <div className="relative w-full lg:w-80">
              <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Search name, plan, UTR, group, month..."
                value={searchTerm}
                onChange={e => setSearchTerm(e.target.value)}
                className="w-full pl-9 pr-4 py-2 bg-neutral-50 border border-neutral-200 rounded-lg text-xs font-medium focus:bg-white focus:outline-none focus:border-primary-600"
              />
            </div>
          </div>

          {/* Requests Table / Cards */}
          {filteredRequests.length === 0 ? (
            <div className="bg-white rounded-2xl border border-neutral-200 p-12 text-center shadow-sm">
              <div className="w-16 h-16 bg-neutral-100 text-neutral-400 rounded-2xl flex items-center justify-center mx-auto mb-3">
                <ShieldCheck className="w-8 h-8" />
              </div>
              <h3 className="text-base font-bold text-neutral-800">No payment requests found</h3>
              <p className="text-xs text-neutral-500 mt-1 max-w-sm mx-auto">
                {filterStatus === 'PENDING' 
                  ? 'There are currently no customer payment submissions waiting for admin verification.' 
                  : 'No payment submissions matching your search criteria.'}
              </p>
            </div>
          ) : (
            <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-neutral-50 border-b border-neutral-200 text-neutral-500 uppercase font-black text-[10px] tracking-wider">
                    <tr>
                      <th className="py-3.5 px-4">Request ID & Date</th>
                      <th className="py-3.5 px-4">Customer Details</th>
                      <th className="py-3.5 px-4">Chit Group & Ticket</th>
                      <th className="py-3.5 px-4">Mode & Allocated Bank</th>
                      <th className="py-3.5 px-4 text-center">Receipt Proof</th>
                      <th className="py-3.5 px-4 text-right">Amount Paid</th>
                      <th className="py-3.5 px-4 text-center">Status</th>
                      <th className="py-3.5 px-4 text-right">Admin Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100">
                    {filteredRequests.map((req) => {
                      const isPending = isPendingPayment(req.status);
                      const isApproved = req.status === 'APPROVED';
                      const isRejected = req.status === 'REJECTED';
                      const details = resolvePaymentRequestDetails(req);
                      const isDuplicate = isDuplicatePaymentRequest(req, paymentRequests);
                      const planLower = details.planName.toLowerCase();

                      return (
                        <tr key={req.id} className={`hover:bg-neutral-50/70 transition-colors ${isDuplicate && isPending ? 'bg-rose-50/30' : ''}`}>
                          <td className="py-4 px-4 whitespace-nowrap">
                            <p className="font-mono font-bold text-xs text-primary-900">{req.id}</p>
                            <p className="text-[11px] text-neutral-400 flex items-center gap-1 mt-0.5">
                              <Clock className="w-3 h-3" />
                              {new Date(req.submittedAt).toLocaleDateString('en-IN', {
                                day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit'
                              })}
                            </p>
                          </td>

                          <td className="py-4 px-4">
                            <div className="flex items-center gap-2.5">
                              <div className="w-8 h-8 rounded-full bg-primary-100 text-primary-900 font-bold text-xs flex items-center justify-center shrink-0">
                                {req.customerName.charAt(0).toUpperCase()}
                              </div>
                              <div>
                                <p className="font-bold text-neutral-900 leading-snug">{req.customerName}</p>
                                <p className="text-[11px] text-neutral-400 font-mono">{req.customerId} · {req.mobile}</p>
                              </div>
                            </div>
                          </td>

                          <td className="py-4 px-4">
                            <div className="space-y-1.5">
                              {/* Group Name & Plan Badge */}
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="inline-block px-2.5 py-1 bg-slate-100 text-slate-900 border border-slate-200/90 rounded font-extrabold text-xs shadow-2xs">
                                  {req.groupName || req.groupId}
                                </span>
                                <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider ${
                                  planLower.includes('fix')
                                    ? 'bg-blue-100 text-blue-800 border border-blue-200'
                                    : planLower.includes('auc')
                                    ? 'bg-purple-100 text-purple-800 border border-purple-200'
                                    : 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                                }`}>
                                  {details.planName} Plan
                                </span>
                              </div>

                              {/* Month and Ticket */}
                              <div className="flex items-center gap-2 text-[11px] text-slate-600 font-medium">
                                <span className="px-2 py-0.5 bg-amber-50 text-amber-900 border border-amber-300 rounded font-bold text-[10px] shadow-2xs">
                                  Month {details.monthNumber}
                                </span>
                                {req.ticketNumber && (
                                  <span className="font-mono text-slate-500">
                                    Ticket: <strong className="text-slate-800 font-bold">#{req.ticketNumber}</strong>
                                  </span>
                                )}
                              </div>

                              {/* Duplicate Warning */}
                              {isDuplicate && (
                                <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-50 border border-rose-300 text-rose-700 text-[10px] font-extrabold animate-pulse">
                                  <span>⚠️ Duplicate Request</span>
                                </div>
                              )}
                            </div>
                          </td>

                          <td className="py-4 px-4">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="inline-block px-2 py-0.5 bg-blue-50 text-blue-700 border border-blue-200 rounded text-[11px] font-bold">
                                {req.paymentMode}
                              </span>
                              {(() => {
                                const resolved = resolveBankForPayment(req.customerId, req.groupId, req.groupName);
                                const allocatedBankName = req.bankName || resolved.bank.bankName;
                                return (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-amber-50 text-amber-900 border border-amber-300 rounded text-[10px] font-bold" title={`Allocated receiving bank: ${allocatedBankName} (A/C: ${resolved.bank.accountNumber})`}>
                                    <Landmark className="w-2.5 h-2.5 text-amber-700" />
                                    <span>{allocatedBankName}</span>
                                  </span>
                                );
                              })()}
                            </div>
                            <p className="text-xs font-mono font-bold text-neutral-800 mt-1">
                              Ref: {req.referenceNo || '—'}
                            </p>
                          </td>

                          <td className="py-4 px-4 text-center whitespace-nowrap">
                            {(req.paymentScreenshot || req.screenshotUrl) ? (
                              <button
                                onClick={() => setViewingProof({
                                  url: req.paymentScreenshot || req.screenshotUrl,
                                  customerName: req.customerName,
                                  customerId: req.customerId,
                                  amount: req.amount,
                                  groupName: req.groupName || req.groupId,
                                  date: req.submittedAt,
                                  ref: req.referenceNo,
                                  mode: req.paymentMode
                                })}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-bold bg-primary-50 text-primary-700 hover:bg-primary-100 border border-primary-200 rounded-lg shadow-2xs transition-colors"
                              >
                                <Eye className="w-3.5 h-3.5" /> View Proof
                              </button>
                            ) : (
                              <span className="text-xs text-neutral-400 italic">No Upload</span>
                            )}
                          </td>

                          <td className="py-4 px-4 text-right whitespace-nowrap">
                            <p className="text-base font-black text-primary-900">
                              ₹{Number(req.amount).toLocaleString('en-IN')}
                            </p>
                          </td>

                          <td className="py-4 px-4 text-center whitespace-nowrap">
                            {isPending && (
                              <span className="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-bold bg-amber-50 text-amber-700 border border-amber-200">
                                <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse mr-1.5"></span>
                                Needs Verification
                              </span>
                            )}
                            {isApproved && (
                              <span className="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                <Check className="w-3 h-3 mr-1" />
                                Verified & Paid
                              </span>
                            )}
                            {isRejected && (
                              <span className="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
                                <XCircle className="w-3 h-3 mr-1" />
                                Rejected
                              </span>
                            )}
                          </td>

                          <td className="py-4 px-4 text-right whitespace-nowrap">
                            <div className="flex items-center justify-end gap-2">
                              {isPending && (
                                <>
                                  <button
                                    onClick={() => handleReject(req)}
                                    disabled={actionInProgress === req.id}
                                    className="px-3 py-1.5 text-xs font-bold text-rose-600 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg transition-colors"
                                  >
                                    Reject
                                  </button>
                                  <button
                                    onClick={() => handleApprove(req)}
                                    disabled={actionInProgress === req.id}
                                    className="px-4 py-1.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg shadow-sm transition-colors flex items-center gap-1"
                                  >
                                    <Check className="w-3.5 h-3.5" />
                                    Verify & Approve
                                  </button>
                                </>
                              )}
                              {isApproved && (
                                <button
                                  onClick={() => printCashReceipt({
                                    receiptNo: req.id,
                                    date: req.submittedAt,
                                    customerName: req.customerName,
                                    customerId: req.customerId,
                                    customerMobile: req.mobile,
                                    groupName: req.groupName || req.groupId,
                                    ticketNumber: req.ticketNumber,
                                    paymentMode: req.paymentMode,
                                    amount: req.amount,
                                    description: `Verified Payment (${req.paymentMode} Ref: ${req.referenceNo})`,
                                    referenceNo: req.referenceNo,
                                    collectedBy: 'Jenista Admin Accounts'
                                  })}
                                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg border shadow-2xs transition-all hover:scale-105 ${
                                    (req.paymentMode || '').toLowerCase().includes('cash')
                                      ? 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-600'
                                      : 'bg-neutral-50 hover:bg-neutral-100 text-neutral-700 border-neutral-300'
                                  }`}
                                  title="Print Official Payment Receipt Voucher"
                                >
                                  <Printer className="w-3.5 h-3.5" />
                                  <span>Print Receipt</span>
                                </button>
                              )}
                              <button
                                onClick={() => handleDeletePaymentRequest(req)}
                                disabled={actionInProgress === req.id}
                                className="p-1.5 text-xs font-bold text-rose-600 bg-rose-50 hover:bg-rose-100 hover:text-rose-700 border border-rose-200 rounded-lg transition-all"
                                title="Permanently Delete Payment Record"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span className="sr-only">Delete Record</span>
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ===================== TAB 2: PRIZE WITHDRAWALS & DISBURSALS ===================== */}
      {activeTab === 'WITHDRAWALS' && (
        <div className="space-y-4">
          <div className="bg-white p-4 rounded-xl border border-neutral-200 shadow-sm flex flex-col md:flex-row items-center justify-between gap-4">
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-neutral-500 uppercase tracking-wider">
                Withdrawal Claims:
              </span>
              <span className="text-xs font-black px-2.5 py-1 bg-amber-50 text-amber-800 rounded-lg border border-amber-200">
                {pendingWithdrawalCount} Pending Action
              </span>
              <span className="text-xs font-black px-2.5 py-1 bg-emerald-50 text-emerald-800 rounded-lg border border-emerald-200">
                {withdrawalRequests.filter(r => r.status === 'DISBURSED').length} Disbursed
              </span>
            </div>

            <div className="relative w-full md:w-80">
              <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Search by customer name, group, UTR..."
                value={searchTerm}
                onChange={e => setSearchTerm(e.target.value)}
                className="w-full pl-9 pr-4 py-2 bg-neutral-50 border border-neutral-200 rounded-lg text-xs font-medium focus:bg-white focus:outline-none focus:border-primary-600"
              />
            </div>
          </div>

          {withdrawalRequests.length === 0 ? (
            <div className="bg-white rounded-2xl border border-neutral-200 p-12 text-center shadow-sm">
              <div className="w-16 h-16 bg-amber-50 text-amber-600 rounded-2xl flex items-center justify-center mx-auto mb-3">
                <Award className="w-8 h-8" />
              </div>
              <h3 className="text-base font-bold text-neutral-800">No withdrawal requests found</h3>
              <p className="text-xs text-neutral-500 mt-1 max-w-sm mx-auto">
                When customers submit prize money withdrawal requests from their dashboard, they will appear here for verification and disbursal.
              </p>
            </div>
          ) : (
            <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-neutral-50 border-b border-neutral-200 text-neutral-500 uppercase font-black text-[10px] tracking-wider">
                    <tr>
                      <th className="py-3.5 px-4">Claim ID & Date</th>
                      <th className="py-3.5 px-4">Customer Details</th>
                      <th className="py-3.5 px-4">Chit Group & Ticket</th>
                      <th className="py-3.5 px-4">Customer Payout Details</th>
                      <th className="py-3.5 px-4 text-right">Prize Disbursal Amount</th>
                      <th className="py-3.5 px-4 text-center">Status</th>
                      <th className="py-3.5 px-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100">
                    {withdrawalRequests
                      .filter(r => {
                        if (!searchTerm) return true;
                        const q = searchTerm.toLowerCase();
                        return (
                          r.customerName?.toLowerCase().includes(q) ||
                          r.customerId?.toLowerCase().includes(q) ||
                          r.groupId?.toLowerCase().includes(q) ||
                          r.payoutDetails?.accountNumber?.includes(q) ||
                          r.payoutDetails?.upiId?.toLowerCase().includes(q)
                        );
                      })
                      .map(req => {
                        const isPending = req.status === 'PENDING_ADMIN_DISBURSAL';
                        const isDisbursed = req.status === 'DISBURSED';
                        const isRejected = req.status === 'REJECTED';

                        return (
                          <tr key={req.id} className="hover:bg-neutral-50/70 transition-colors">
                            <td className="py-4 px-4 whitespace-nowrap">
                              <p className="font-mono font-bold text-xs text-primary-900">{req.id}</p>
                              <p className="text-[11px] text-neutral-500 flex items-center mt-1">
                                <Clock className="w-3 h-3 mr-1 text-neutral-400" />
                                {new Date(req.requestedAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}
                              </p>
                            </td>

                            <td className="py-4 px-4 whitespace-nowrap">
                              <p className="font-bold text-sm text-neutral-900">{req.customerName}</p>
                              <div className="flex items-center gap-2 mt-0.5">
                                <span className="font-mono text-xs font-semibold text-primary-700 bg-primary-50 px-1.5 py-0.5 rounded">
                                  {req.customerId}
                                </span>
                                {req.mobile && <span className="text-xs text-neutral-500">{req.mobile}</span>}
                              </div>
                            </td>

                            <td className="py-4 px-4">
                              <span className="inline-block px-2.5 py-1 bg-neutral-100 text-neutral-800 rounded font-bold text-xs font-mono">
                                {req.groupId}
                              </span>
                              {req.ticketNumber && (
                                <p className="text-[11px] text-neutral-500 mt-1">
                                  Ticket: <span className="font-bold text-neutral-700">#{req.ticketNumber}</span>
                                </p>
                              )}
                            </td>

                            <td className="py-4 px-4 text-xs">
                              {req.payoutMethod === 'Bank Transfer' ? (
                                <div>
                                  <span className="inline-block px-2 py-0.5 bg-blue-50 text-blue-700 rounded text-[10px] font-bold">
                                    Bank Transfer
                                  </span>
                                  <p className="font-medium text-neutral-800 mt-1">
                                    {req.payoutDetails?.bankName || 'Bank'} • A/C: <span className="font-mono font-bold">{req.payoutDetails?.accountNumber || '—'}</span>
                                  </p>
                                  <p className="text-[11px] text-neutral-500 font-mono">IFSC: {req.payoutDetails?.ifsc || '—'}</p>
                                </div>
                              ) : (
                                <div>
                                  <span className="inline-block px-2 py-0.5 bg-purple-50 text-purple-700 rounded text-[10px] font-bold">
                                    UPI
                                  </span>
                                  <p className="font-mono font-bold text-neutral-800 mt-1">{req.payoutDetails?.upiId || '—'}</p>
                                </div>
                              )}
                            </td>

                            <td className="py-4 px-4 text-right whitespace-nowrap">
                              <p className="text-base font-black text-amber-700">
                                ₹{Number(req.eligibleAmount).toLocaleString('en-IN')}
                              </p>
                              <span className="text-[10px] text-neutral-400">Net Prize Payout</span>
                            </td>

                            <td className="py-4 px-4 text-center whitespace-nowrap">
                              {isPending && (
                                <span className="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-bold bg-amber-50 text-amber-800 border border-amber-300">
                                  <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse mr-1.5"></span>
                                  Awaiting Disbursal
                                </span>
                              )}
                              {isDisbursed && (
                                <div className="flex flex-col items-center gap-1">
                                  <span className="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                    <Check className="w-3 h-3 mr-1" />
                                    Disbursed
                                  </span>
                                  {req.customerAcknowledged ? (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">
                                      <CheckCircle2 className="w-2.5 h-2.5 text-emerald-600" /> Member Confirmed Receipt
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-300" title="Customer has not yet pressed 'Confirm Receipt of Funds' on their dashboard">
                                      <Clock className="w-2.5 h-2.5 text-amber-600" /> Awaiting Member Confirmation
                                    </span>
                                  )}
                                </div>
                              )}
                              {isRejected && (
                                <span className="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
                                  <XCircle className="w-3 h-3 mr-1" />
                                  Rejected
                                </span>
                              )}
                            </td>

                            <td className="py-4 px-4 text-right whitespace-nowrap">
                              <div className="flex items-center justify-end gap-2">
                                {isPending && (
                                  <>
                                    <button
                                      onClick={() => handleRejectWithdrawal(req)}
                                      disabled={actionInProgress === req.id}
                                      className="px-3 py-1.5 text-xs font-bold text-rose-600 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg transition-colors"
                                    >
                                      Reject
                                    </button>
                                    <button
                                      onClick={() => openDisburseModal(req)}
                                      disabled={actionInProgress === req.id}
                                      className="px-3.5 py-1.5 text-xs font-bold text-white bg-primary-900 hover:bg-primary-950 rounded-lg shadow-sm transition-colors flex items-center gap-1.5"
                                    >
                                      <Award className="w-3.5 h-3.5 text-amber-300" />
                                      Process Disbursal
                                    </button>
                                  </>
                                )}
                                {isDisbursed && (
                                  <div className="text-right">
                                    <span className="text-[11px] font-mono font-bold text-neutral-800 block">
                                      UTR: {req.disbursedRef || req.transactionReference || 'DISBURSED'}
                                    </span>
                                    {req.disbursedAt && (
                                      <span className="text-[10px] text-neutral-400 block mt-0.5">
                                        {new Date(req.disbursedAt).toLocaleDateString('en-IN', {
                                          day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'
                                        })}
                                      </span>
                                    )}
                                    {req.customerAcknowledgedAt && (
                                      <span className="text-[9px] text-emerald-700 font-medium block">
                                        Ack: {new Date(req.customerAcknowledgedAt).toLocaleDateString('en-IN', {
                                          day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit'
                                        })}
                                      </span>
                                    )}
                                  </div>
                                )}
                                <button
                                  onClick={() => handleDeleteWithdrawalRequest(req)}
                                  disabled={actionInProgress === req.id}
                                  className="p-1.5 text-xs font-bold text-rose-600 bg-rose-50 hover:bg-rose-100 hover:text-rose-700 border border-rose-200 rounded-lg transition-all"
                                  title="Permanently Delete Withdrawal Record"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  <span className="sr-only">Delete Withdrawal</span>
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}



      {/* DISBURSEMENT CONFIRMATION MODAL */}
      {disbursingReq && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm animate-in fade-in">
          <div className="bg-white rounded-2xl shadow-2xl border border-neutral-200 w-full max-w-lg overflow-hidden">
            <div className="px-6 py-4 bg-amber-500 text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <Award className="w-5 h-5 text-amber-100" />
                <h3 className="font-bold text-base">Confirm Prize Money Disbursal</h3>
              </div>
              <button 
                onClick={() => setDisbursingReq(null)}
                className="text-amber-100 hover:text-white p-1 rounded-lg"
              >
                ✕
              </button>
            </div>

            <div className="p-6 space-y-4">
              <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-4 space-y-2">
                <div className="flex justify-between items-center text-xs">
                  <span className="text-neutral-500">Customer:</span>
                  <span className="font-bold text-neutral-900">{disbursingReq.customerName} ({disbursingReq.customerId})</span>
                </div>
                <div className="flex justify-between items-center text-xs">
                  <span className="text-neutral-500">Chit Group / Ticket:</span>
                  <span className="font-mono font-bold text-neutral-900">{disbursingReq.groupId} #{disbursingReq.ticketNumber || '1'}</span>
                </div>
                <div className="flex justify-between items-center text-xs border-t border-amber-200 pt-2">
                  <span className="font-bold text-neutral-700">Net Prize Payout:</span>
                  <span className="text-lg font-black text-amber-900">₹{Number(disbursingReq.eligibleAmount).toLocaleString('en-IN')}</span>
                </div>
              </div>

              {/* Customer Provided Bank / UPI Details */}
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 text-xs space-y-1">
                <p className="font-bold text-slate-700 uppercase tracking-wider text-[10px] mb-1">Customer Destination Details</p>
                {disbursingReq.payoutMethod === 'Bank Transfer' ? (
                  <>
                    <p className="text-slate-600">Bank: <span className="font-semibold text-slate-900">{disbursingReq.payoutDetails?.bankName || 'N/A'}</span></p>
                    <p className="text-slate-600">Account No: <span className="font-mono font-bold text-slate-900">{disbursingReq.payoutDetails?.accountNumber || 'N/A'}</span></p>
                    <p className="text-slate-600">IFSC Code: <span className="font-mono font-bold text-slate-900">{disbursingReq.payoutDetails?.ifsc || 'N/A'}</span></p>
                  </>
                ) : (
                  <p className="text-slate-600">UPI ID: <span className="font-mono font-bold text-slate-900">{disbursingReq.payoutDetails?.upiId || 'N/A'}</span></p>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-neutral-700 uppercase tracking-wider mb-1">
                    Disbursal Mode
                  </label>
                  <select 
                    value={disburseModeInput}
                    onChange={e => setDisburseModeInput(e.target.value)}
                    className="w-full bg-white border border-neutral-300 rounded-lg px-3 py-2 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-primary-500"
                  >
                    <option value="Bank Transfer">Bank Transfer (IMPS/NEFT)</option>
                    <option value="Cheque">Cheque</option>
                    <option value="UPI">UPI Transfer</option>
                    <option value="Cash">Cash</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-neutral-700 uppercase tracking-wider mb-1">
                    UTR / Cheque Ref No.
                  </label>
                  <input 
                    type="text"
                    value={disburseRefInput}
                    onChange={e => setDisburseRefInput(e.target.value)}
                    placeholder="e.g. UTR182904820"
                    className="w-full bg-white border border-neutral-300 rounded-lg px-3 py-2 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-primary-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-neutral-700 uppercase tracking-wider mb-1">
                  Disbursal Month (Extra 1% applies from next month)
                </label>
                <select
                  value={disburseMonthInput}
                  onChange={e => setDisburseMonthInput(Number(e.target.value))}
                  className="w-full bg-white border border-neutral-300 rounded-lg px-3 py-2 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-primary-500"
                >
                  {Array.from({ length: 20 }, (_, i) => i + 1).map(m => (
                    <option key={m} value={m}>
                      Month {m} (1% extra starts from Month {Math.min(20, m + 1)})
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-neutral-100">
                <button
                  onClick={() => setDisbursingReq(null)}
                  className="px-4 py-2 text-xs font-bold text-neutral-600 hover:bg-neutral-100 rounded-lg transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={handleConfirmDisbursal}
                  disabled={actionInProgress === disbursingReq.id}
                  className="px-5 py-2 text-xs font-bold text-white bg-primary-900 hover:bg-primary-950 rounded-lg shadow-sm transition-colors flex items-center gap-1.5"
                >
                  <Check className="w-3.5 h-3.5 text-amber-300" />
                  Approve & Disburse Payout
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Receipt Proof Screenshot Viewer Modal */}
      {viewingProof && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-xs flex items-center justify-center z-50 p-4 animate-in fade-in duration-150">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl border border-neutral-200 overflow-hidden animate-in zoom-in-95 duration-150">
            <div className="px-6 py-4 bg-primary-900 text-white flex justify-between items-center">
              <div>
                <h3 className="font-bold text-base flex items-center gap-2">
                  <Eye className="w-4 h-4 text-primary-200" />
                  Payment Proof Screenshot
                </h3>
                <p className="text-xs text-primary-200 mt-0.5">
                  {viewingProof.customerName} ({viewingProof.customerId}) · {viewingProof.groupName}
                </p>
              </div>
              <button 
                onClick={() => setViewingProof(null)} 
                className="text-white/80 hover:text-white p-1 rounded-lg hover:bg-white/10 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-3.5 bg-neutral-50 rounded-xl border border-neutral-200 text-xs">
                <div>
                  <span className="text-neutral-500 font-semibold block text-[10px] uppercase tracking-wider">Amount Paid</span>
                  <span className="font-bold text-neutral-900 text-sm">₹{Number(viewingProof.amount || 0).toLocaleString('en-IN')}</span>
                </div>
                <div>
                  <span className="text-neutral-500 font-semibold block text-[10px] uppercase tracking-wider">Payment Mode</span>
                  <span className="font-bold text-primary-800">{viewingProof.mode}</span>
                </div>
                <div>
                  <span className="text-neutral-500 font-semibold block text-[10px] uppercase tracking-wider">UTR / Ref No.</span>
                  <span className="font-mono font-bold text-neutral-900">{viewingProof.ref}</span>
                </div>
                <div>
                  <span className="text-neutral-500 font-semibold block text-[10px] uppercase tracking-wider">Date Submitted</span>
                  <span className="font-semibold text-neutral-700">
                    {new Date(viewingProof.date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
                  </span>
                </div>
              </div>

              <div className="bg-neutral-900 rounded-xl p-2 flex items-center justify-center max-h-[55vh] overflow-auto border border-neutral-300">
                <img 
                  src={viewingProof.url} 
                  alt="Customer Payment Receipt" 
                  className="max-h-[50vh] max-w-full object-contain rounded-lg shadow-md"
                />
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-neutral-100">
                <a
                  href={viewingProof.url}
                  target="_blank"
                  rel="noreferrer"
                  download={`receipt-${viewingProof.customerId}.png`}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold text-primary-700 bg-primary-50 hover:bg-primary-100 border border-primary-200 transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5" /> Open / Download Full Resolution
                </a>
                <button
                  type="button"
                  onClick={() => setViewingProof(null)}
                  className="px-4 py-2 bg-neutral-100 hover:bg-neutral-200 text-neutral-700 rounded-lg text-xs font-bold transition-colors"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

    </div>
  );
};


