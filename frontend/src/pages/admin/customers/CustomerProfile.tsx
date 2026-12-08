import { useState, useEffect, useRef } from 'react';
import { useParams, Link, useSearchParams, useNavigate } from 'react-router-dom';
import { Button } from '../../../components/common/Button';
import { formatCurrency, formatDate } from '../../../utils/format';
import {
  User, Phone, MapPin, Building,
  Wallet, FileText, AlertCircle, CheckCircle2,
  Calendar, Mail, CreditCard, Activity, ArrowUpRight, ArrowDownRight, Clock, Layers, X, Users, BookOpen, Download, Award,
  Eye, ExternalLink, Printer, Landmark, Filter, UserX, UserCheck, Pencil, Check, Receipt, Edit2, Trash2
} from 'lucide-react';
import { cn } from '../../../utils/cn';
import { fetchClient } from '../../../api/client';
import { printCashReceipt } from '../../../utils/receiptPrinter';
import { downloadPassbookPDF } from '../../../utils/passbookPrinter';
import { calculateFixedPlanSchedule } from '../../../utils/chitCalculations';
import {
  buildCustomerChitSchedule,
  type CustomerChitScheduleSummary,
  type DueInstallmentRow,
} from '../../../utils/customerChitSchedule';
import {
  getStoredBankAccounts,
  getStoredBankAssignments,
  assignBankToCustomer,
  resolveBankForPayment
} from '../../../utils/bankAccountsData';
import { isMockGroup } from '../../../utils/cleanMockData';
import { addSystemNotification } from '../../../utils/notificationsData';
import { isSameTicket, cascadeDeleteCustomer } from '../../../utils/cascadeDelete';
import { isRealChitId, normalizePhone10, purgePaymentsForSeat } from '../../../utils/seatKey';
import { syncDeletedTombstonesFromBackend, syncReceiptsWithBackend } from '../../../utils/serverSync';

const getTodayIsoDate = () => new Date().toISOString().split('T')[0];
const nowIsoString = () => new Date().toISOString();
const generateDisbursalId = () => `DISB-${Date.now().toString().slice(-6)}`;

export const CustomerProfile = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [activeTab, setActiveTab] = useState('overview');
  const [customer, setCustomer] = useState<any>(null);
  const [referralCount, setReferralCount] = useState(0);
  const [renderDateFormatted] = useState(() => formatDate(new Date()));
  const [generatedTimestamp] = useState(() => new Date().toLocaleString('en-IN'));

  // Group Filter Scope: When arrived from a specific chit group (e.g. JJ-2), focus only on that group by default
  const initialGroup = searchParams.get('chitGroup') || searchParams.get('group') || searchParams.get('groupId') || '';
  const [selectedGroupScope, setSelectedGroupScope] = useState<string>(initialGroup);

  // Receive Payment Modal & Past Record States
  const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false);
  const [paymentAmount, setPaymentAmount] = useState('');
  const [selectedChitForPayment, setSelectedChitForPayment] = useState('');
  const [paymentMode, setPaymentMode] = useState('Cash');
  const [paymentDate, setPaymentDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [paymentMonth, setPaymentMonth] = useState('1');
  const [paymentReceiptNo, setPaymentReceiptNo] = useState('');
  const [paymentRemarks, setPaymentRemarks] = useState('');
  const [paymentSuccessToast, setPaymentSuccessToast] = useState<string | null>(null);
  const isSubmittingPaymentRef = useRef(false);

  // Disburse / Withdraw Modal States
  const [isWithdrawModalOpen, setIsWithdrawModalOpen] = useState(false);
  const [selectedChitForWithdraw, setSelectedChitForWithdraw] = useState<any>(null);
  const [withdrawMonth, setWithdrawMonth] = useState<number>(2);
  const [withdrawAmount, setWithdrawAmount] = useState('');
  const [withdrawDate, setWithdrawDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [withdrawMode, setWithdrawMode] = useState('Bank Transfer');
  const [withdrawRef, setWithdrawRef] = useState('');
  const [withdrawNotes, setWithdrawNotes] = useState('');
  const [disbursalSuccessMsg, setDisbursalSuccessMsg] = useState<string | null>(null);
  const [selectedProofModal, setSelectedProofModal] = useState<any | null>(null);

  // Edit Transaction / Payment Modal States
  const [isEditTxnModalOpen, setIsEditTxnModalOpen] = useState(false);
  const [editingTxn, setEditingTxn] = useState<any | null>(null);
  const [editTxnAmount, setEditTxnAmount] = useState('');
  const [editTxnMode, setEditTxnMode] = useState('Cash');
  const [editTxnDate, setEditTxnDate] = useState('');
  const [editTxnDesc, setEditTxnDesc] = useState('');
  const [editTxnSuccessMsg, setEditTxnSuccessMsg] = useState<string | null>(null);

  // Date-wise Sorting States for Payment History & Digital Passbook
  const [paymentSortOrder, setPaymentSortOrder] = useState<'DESC' | 'ASC'>('DESC');
  const [passbookSortOrder, setPassbookSortOrder] = useState<'ASC' | 'DESC'>('ASC');

  // Bank Customization States
  const [isChangeBankModalOpen, setIsChangeBankModalOpen] = useState(false);
  const [selectedBankToAssign, setSelectedBankToAssign] = useState('INHERIT');
  const [bankUpdateMsg, setBankUpdateMsg] = useState<string | null>(null);

  // Customer Status Deactivation States
  const [isStatusConfirmModalOpen, setIsStatusConfirmModalOpen] = useState(false);
  const [statusActionLoading, setStatusActionLoading] = useState(false);
  const [statusActionSuccess, setStatusActionSuccess] = useState<string | null>(null);

  // Customer Name Edit States
  const [isEditNameModalOpen, setIsEditNameModalOpen] = useState(false);
  const [editNameInput, setEditNameInput] = useState('');
  const [isUpdatingName, setIsUpdatingName] = useState(false);
  const [nameUpdateSuccess, setNameUpdateSuccess] = useState<string | null>(null);
  const [isOverdueModalOpen, setIsOverdueModalOpen] = useState(false);

  const resolveRealGroupName = (ch: any) => {
    if (ch.groupName && !ch.groupName.startsWith('CG-')) return ch.groupName;
    try {
      const allGroups = JSON.parse(localStorage.getItem('mockChitGroups') || '[]');
      const match = allGroups.find((g: any) =>
        g.id === ch.groupId || g.code === ch.groupId || g.name === ch.groupId || g.id === ch.id
      );
      if (match?.name) return match.name;
    } catch { }
    if (ch.groupName) return ch.groupName;
    return ch.groupId || 'Chit Group';
  };

  const handleSaveCustomerName = async () => {
    if (!editNameInput.trim()) {
      alert('Please enter a valid customer name.');
      return;
    }
    setIsUpdatingName(true);
    const newName = editNameInput.trim();
    const targetId = customer?.id || customer?.customerCode || id;

    try {
      // 1. Update mockCustomers
      const stored = JSON.parse(localStorage.getItem('mockCustomers') || '[]');
      const updated = stored.map((c: any) => {
        if (c.id === targetId || c.customerCode === targetId || c.mongoId === targetId) {
          return { ...c, name: newName, fullName: newName };
        }
        return c;
      });
      localStorage.setItem('mockCustomers', JSON.stringify(updated));

      // 2. Update chitGroupMemberships
      const mems = JSON.parse(localStorage.getItem('chitGroupMemberships') || '[]');
      const updatedMems = mems.map((m: any) => {
        if (m.customerId === targetId) {
          return { ...m, customerName: newName };
        }
        return m;
      });
      localStorage.setItem('chitGroupMemberships', JSON.stringify(updatedMems));

      // 3. Update ledgerTransactions
      const txns = JSON.parse(localStorage.getItem('ledgerTransactions') || '[]');
      const updatedTxns = txns.map((t: any) => {
        if (t.customerId === targetId) {
          return { ...t, customerName: newName };
        }
        return t;
      });
      localStorage.setItem('ledgerTransactions', JSON.stringify(updatedTxns));

      // 4. Update backend if target exists
      if (customer?.mongoId || targetId) {
        try {
          await fetchClient(`/customers/${customer?.mongoId || targetId}`, {
            method: 'PATCH',
            body: JSON.stringify({ fullName: newName, name: newName })
          });
        } catch { }
      }

      setCustomer((prev: any) => prev ? { ...prev, name: newName, fullName: newName } : prev);
      setIsEditNameModalOpen(false);
      setNameUpdateSuccess(`Customer name updated to "${newName}" successfully.`);
      setTimeout(() => setNameUpdateSuccess(null), 3500);
      window.dispatchEvent(new Event('storage'));
    } finally {
      setIsUpdatingName(false);
    }
  };

  const handleApproveAccount = async () => {
    if (!customer) return;
    setStatusActionLoading(true);
    const targetId = customer.id || customer.customerCode || id;
    const phone = (customer.mobile || customer.phone || '').replace(/\D/g, '');

    // 1. Update local storage
    const customers = JSON.parse(localStorage.getItem('mockCustomers') || '[]');
    const updatedCustomers = customers.map((c: any) => {
      const cPhone = (c.mobile || c.phone || '').replace(/\D/g, '');
      if (c.id === targetId || c.mongoId === targetId || c.customerCode === targetId || (phone && cPhone === phone)) {
        return { ...c, status: 'ACTIVE' };
      }
      return c;
    });
    localStorage.setItem('mockCustomers', JSON.stringify(updatedCustomers));

    setCustomer((prev: any) => ({ ...prev, status: 'ACTIVE' }));

    // Enroll in chitGroupMemberships and mockChitGroups if customer has chits or requestedGroupId
    try {
      const chitsToEnroll = customer.chits && customer.chits.length > 0
        ? customer.chits
        : (customer.requestedGroupId ? [{
          groupId: customer.requestedGroupId,
          groupName: customer.requestedGroupName || customer.requestedGroupId,
          chitValue: 100000,
          monthlyInstallment: 5000,
          duration: 20,
          ticketNumber: '1',
          scheme: customer.scheme || 'Regular'
        }] : []);

      if (chitsToEnroll.length > 0) {
        const memberships = JSON.parse(localStorage.getItem('chitGroupMemberships') || '[]');
        const groups = JSON.parse(localStorage.getItem('mockChitGroups') || '[]');
        let membershipsModified = false;
        let groupsModified = false;

        chitsToEnroll.forEach((ch: any) => {
          const gId = ch.groupId || ch.groupName;
          const tNum = ch.ticketNumber || '1';
          const resolvedChitId = (ch.chitId && !String(ch.chitId).startsWith('MEM-'))
            ? String(ch.chitId)
            : `CHIT-${String(ch.groupId || 'GRP').replace(/[^a-zA-Z0-9-]/g, '').slice(0, 12).toUpperCase()}-T${String(tNum).replace(/^#+/, '')}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`;
          ch.id = ch.id || resolvedChitId;
          ch.chitId = ch.chitId || resolvedChitId;

          const alreadyInMemberships = memberships.some((m: any) =>
            (m.chitId && m.chitId === resolvedChitId) ||
            ((m.customerId === targetId || (phone && (m.mobile === phone || m.phone === phone))) &&
              (m.groupId === gId || m.groupName === gId) &&
              isSameTicket(m.ticketNumber, tNum))
          );

          if (!alreadyInMemberships) {
            memberships.push({
              id: resolvedChitId,
              chitId: resolvedChitId,
              customerId: targetId,
              customerName: customer.name || customer.fullName,
              mobile: phone,
              phone: phone,
              groupId: ch.groupId,
              groupName: ch.groupName || ch.groupId,
              ticketNumber: String(tNum),
              scheme: ch.scheme || customer.scheme || 'Regular',
              chitValue: Number(ch.chitValue || 100000),
              monthlyInstallment: Number(ch.monthlyInstallment || 5000),
              duration: Number(ch.duration || 20),
              paymentStatus: ch.paymentStatus || 'DUE',
              enrolledAt: new Date().toISOString()
            });
            membershipsModified = true;
          }

          // Update mockChitGroups enrolledMembers
          groups.forEach((g: any) => {
            if (g.id === gId || g.code === gId || g.name === gId || (ch.groupName && g.name === ch.groupName)) {
              const enrolled = Array.isArray(g.enrolledMembers) ? g.enrolledMembers : [];
              const alreadyInGroup = enrolled.some((em: any) =>
                (em.chitId && em.chitId === resolvedChitId) ||
                ((em.customerId === targetId || (phone && (em.mobile === phone || em.phone === phone))) &&
                  isSameTicket(em.ticketNumber, tNum))
              );
              if (!alreadyInGroup) {
                enrolled.push({
                  id: resolvedChitId,
                  chitId: resolvedChitId,
                  customerId: targetId,
                  name: customer.name || customer.fullName,
                  customerName: customer.name || customer.fullName,
                  mobile: phone,
                  ticketNumber: String(tNum),
                  scheme: ch.scheme || customer.scheme || 'Regular',
                  chitValue: Number(ch.chitValue || 100000),
                  monthlyInstallment: Number(ch.monthlyInstallment || 5000),
                  enrolledAt: new Date().toISOString(),
                  paymentStatus: ch.paymentStatus || 'DUE'
                });
                g.enrolledMembers = enrolled;
                g.filled = enrolled.length;
                groupsModified = true;
              }
            }
          });
        });

        if (membershipsModified) {
          localStorage.setItem('chitGroupMemberships', JSON.stringify(memberships));
        }
        if (groupsModified) {
          localStorage.setItem('mockChitGroups', JSON.stringify(groups));
        }
      }
    } catch (e) {
      console.warn('Could not auto-enroll chits on approval:', e);
    }

    // Also update websiteLeads status to CONVERTED
    try {
      const storedLeads = JSON.parse(localStorage.getItem('websiteLeads') || '[]');
      const updatedLeads = storedLeads.map((ld: any) => {
        const ldPhone = (ld.phone || '').replace(/\D/g, '');
        if ((phone && ldPhone === phone) || (ld.fullName && ld.fullName.toLowerCase() === (customer.name || '').toLowerCase())) {
          return { ...ld, status: 'CONVERTED' };
        }
        return ld;
      });
      localStorage.setItem('websiteLeads', JSON.stringify(updatedLeads));
    } catch (e) {
      console.warn('Could not update websiteLeads status on approval:', e);
    }

    // 2. Sync to MongoDB backend (including auto-enrolled chits if any)
    try {
      const updatedCustObj = updatedCustomers.find((c: any) => {
        const cPhone = (c.mobile || c.phone || '').replace(/\D/g, '');
        return c.id === targetId || c.mongoId === targetId || c.customerCode === targetId || (phone && cPhone === phone);
      });
      await fetchClient(`/customers/${encodeURIComponent(customer.mongoId || targetId)}`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: 'ACTIVE',
          ...(Array.isArray(updatedCustObj?.chits) && updatedCustObj.chits.length > 0 ? { chits: updatedCustObj.chits } : {})
        })
      });
    } catch (err) {
      console.warn('Backend approval sync fallback in profile:', err);
    }

    // 3. Send real-time notification
    addSystemNotification({
      type: 'SYSTEM',
      title: 'Account Approved! 🎉',
      message: `Congratulations ${customer.name}! Your Jenista Chits account has been approved by the Administrator. You can now log into your customer portal using your registered mobile number.`,
      targetRole: 'CUSTOMER',
      targetUserId: customer.id || customer.phone || customer.mobile,
      metadata: {
        customerId: customer.id,
        customerName: customer.name
      }
    });

    window.dispatchEvent(new Event('storage'));
    setStatusActionLoading(false);
    setStatusActionSuccess('Customer approved successfully! Credentials are now active for portal login.');
    setTimeout(() => setStatusActionSuccess(null), 4000);
  };

  const handleToggleCustomerStatus = async () => {
    if (!customer) return;
    setStatusActionLoading(true);
    setStatusActionSuccess(null);

    const isCurrentlyDeactivated = customer.status === 'INACTIVE' || customer.status === 'DEACTIVATED';
    const newStatus = isCurrentlyDeactivated ? 'ACTIVE' : 'INACTIVE';
    const targetId = customer.id || customer.customerCode || id;
    const phone = (customer.mobile || customer.phone || '').replace(/\D/g, '');

    // 1. Update localStorage mockCustomers
    try {
      const customers = JSON.parse(localStorage.getItem('mockCustomers') || '[]');
      const updatedCustomers = customers.map((c: any) => {
        const cPhone = (c.mobile || c.phone || '').replace(/\D/g, '');
        if (
          c.id === targetId ||
          c.mongoId === targetId ||
          c.customerCode === targetId ||
          (phone && cPhone === phone)
        ) {
          return { ...c, status: newStatus };
        }
        return c;
      });
      localStorage.setItem('mockCustomers', JSON.stringify(updatedCustomers));
    } catch (e) {
      console.warn('Error updating mockCustomers status:', e);
    }

    // 2. Update local state immediately
    setCustomer((prev: any) => ({ ...prev, status: newStatus }));

    // 3. Sync to backend API
    try {
      const mongoId = customer.mongoId || customer._id || targetId;
      await fetchClient(`/customers/${mongoId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: newStatus })
      });
    } catch (err) {
      console.warn('Backend status update fallback:', err);
      // Try generic patch
      try {
        const mongoId = customer.mongoId || customer._id || targetId;
        await fetchClient(`/customers/${mongoId}`, {
          method: 'PATCH',
          body: JSON.stringify({ status: newStatus })
        });
      } catch (e) {
        console.warn('Generic customer patch also failed:', e);
      }
    }

    window.dispatchEvent(new Event('storage'));
    setStatusActionLoading(false);
    setIsStatusConfirmModalOpen(false);
    setStatusActionSuccess(
      newStatus === 'INACTIVE'
        ? 'Customer deactivated successfully. App access has been restricted.'
        : 'Customer reactivated successfully. App access has been restored.'
    );
    setTimeout(() => setStatusActionSuccess(null), 4000);
  };

  // Helper to resolve chits from all local and group sources
  const resolveChitsForCustomer = (custTarget: any, targetId: string) => {
    let chits: any[] = Array.isArray(custTarget?.chits) ? [...custTarget.chits] : [];
    const phone = (custTarget?.phone || custTarget?.mobile || '').replace(/\D/g, '');

    const isSameChit = (existing: any, incoming: any) => {
      if (incoming.id && existing.id && String(incoming.id) === String(existing.id)) return true;
      const g1 = String(existing.groupId || existing.groupName || '').trim().toLowerCase();
      const g2 = String(incoming.groupId || incoming.groupName || '').trim().toLowerCase();
      if (g1 && g2 && g1 === g2) {
        if (existing.ticketNumber && incoming.ticketNumber && String(existing.ticketNumber) === String(incoming.ticketNumber)) return true;
      }
      return false;
    };

    // 1. Check local mockCustomers
    const saved = localStorage.getItem('mockCustomers');
    if (saved) {
      const parsed = JSON.parse(saved);
      const local = parsed.find((c: any) => {
        const cPhone = (c.mobile || c.phone || '').replace(/\D/g, '');
        return c.id === targetId || c.mongoId === targetId || c.customerCode === targetId || (phone && cPhone === phone);
      });
      if (local?.chits && Array.isArray(local.chits)) {
        local.chits.forEach((ch: any) => {
          if (!chits.some(existing => isSameChit(existing, ch)) && !isMockGroup({ id: ch.groupId, name: ch.groupName })) {
            chits.push(ch);
          }
        });
      }
    }

    // 2. Check chitGroupMemberships
    const memberships = JSON.parse(localStorage.getItem('chitGroupMemberships') || '[]');
    memberships.forEach((m: any) => {
      if (isMockGroup({ id: m.groupId, name: m.groupName })) return;
      const mPhone = (m.mobile || m.phone || '').replace(/\D/g, '');
      if (
        m.customerId === targetId ||
        m.customerId === custTarget?.customerCode ||
        m.customerId === custTarget?.id ||
        (phone && mPhone === phone)
      ) {
        if (!chits.some(existing => isSameChit(existing, m))) {
          chits.push({
            groupId: m.groupId,
            groupName: m.groupName || m.groupId,
            scheme: m.scheme || 'Fixed Chit Plan',
            ticketNumber: m.ticketNumber || '1',
            chitValue: m.chitValue || 100000,
            monthlyInstallment: m.monthlyInstallment || 5000,
            dueDate: m.dueDate,
            joiningDate: m.joiningDate || new Date().toISOString(),
            paymentStatus: m.paymentStatus || 'PAID',
            status: m.status || 'Active',
            isWithdrawn: m.isWithdrawn || false,
            withdrawnAmount: m.withdrawnAmount || 0,
            withdrawnAt: m.withdrawnAt || null
          });
        }
      }
    });

    // 3. Check mockChitGroups enrolledMembers
    const groups = JSON.parse(localStorage.getItem('mockChitGroups') || '[]');
    groups.forEach((g: any) => {
      if (isMockGroup(g)) return;
      if (Array.isArray(g.enrolledMembers)) {
        g.enrolledMembers.forEach((m: any) => {
          const mPhone = (m.mobile || m.phone || '').replace(/\D/g, '');
          if (
            m.customerId === targetId ||
            m.customerId === custTarget?.customerCode ||
            m.customerId === custTarget?.id ||
            (phone && mPhone === phone)
          ) {
            const grpCode = g.code || g.id;
            const incomingChit = {
              groupId: grpCode,
              groupName: g.name || grpCode,
              scheme: g.scheme || m.scheme || 'Chit Plan',
              ticketNumber: m.ticketNumber || '1',
              chitValue: g.chitValue || m.chitValue || 100000,
              monthlyInstallment: g.monthlyInstallment || m.monthlyInstallment || 5000,
            };
            if (!chits.some(existing => isSameChit(existing, incomingChit))) {
              chits.push({
                ...incomingChit,
                dueDate: m.dueDate,
                joiningDate: m.joiningDate || new Date().toISOString(),
                paymentStatus: m.paymentStatus || 'PAID',
                status: m.status || 'Active',
                isWithdrawn: m.isWithdrawn || false,
                withdrawnAmount: m.withdrawnAmount || 0,
                withdrawnAt: m.withdrawnAt || null
              });
            }
          }
        });
      }
    });

    // Ledger transaction free-text descriptions are never parsed into fake groups/chits.
    return chits;
  };

  useEffect(() => {
    const loadCustomer = async () => {
      if (!id) return;

      // Calculate total verified payments directly from ledger transactions
      const ledger = JSON.parse(localStorage.getItem('ledgerTransactions') || '[]');
      const customerLedgerCredits = ledger.filter((t: any) =>
        (t.type === 'CREDIT' || t.category === 'INSTALLMENT') &&
        (t.customerId === id || t.reference?.includes(id) || t.description?.includes(id))
      );
      const ledgerTotalPaid = customerLedgerCredits.reduce((sum: number, t: any) => sum + (Number(t.amount) || 0), 0);

      const customerLedgerDebits = ledger.filter((t: any) =>
        t.type === 'DEBIT' &&
        (t.customerId === id || t.reference?.includes(id) || t.description?.includes(id))
      );
      const ledgerTotalWithdrawn = customerLedgerDebits.reduce((sum: number, t: any) => sum + (Number(t.amount) || 0), 0);

      // Local storage fallback data
      const saved = localStorage.getItem('mockCustomers');
      let localFound: any = null;
      if (saved) {
        const parsed = JSON.parse(saved);
        localFound = parsed.find((c: any) => c.id === id || c.mongoId === id || c.customerCode === id);
        if (localFound) {
          const myId = localFound.id || localFound.customerCode;
          const myCode = localFound.customerCode;
          const myPhone = (localFound.phone || localFound.mobile || '').replace(/\D/g, '');
          const myName = (localFound.name || localFound.fullName || '').toLowerCase();
          const referrals = parsed.filter((c: any) => {
            if (!c.referredBy || c.referredBy === 'Direct Registration') return false;
            const refStr = String(c.referredBy).toLowerCase();
            return (
              (myId && refStr.includes(myId.toLowerCase())) ||
              (myCode && refStr.includes(myCode.toLowerCase())) ||
              (myPhone && refStr.includes(myPhone)) ||
              (myName && refStr.includes(myName))
            );
          });
          setReferralCount(referrals.length);
        }
      }

      // 1. Fetch from MongoDB
      let mongoFound: any = null;
      try {
        const res = await fetchClient(`/customers?search=${id}`);
        if (res && res.data && Array.isArray(res.data) && res.data.length > 0) {
          mongoFound = res.data.find((c: any) => c.customerCode === id || c._id === id) || res.data[0];
        }
      } catch (err) {
        console.warn('Could not fetch customer profile from API:', err);
      }

      // 2. Query all local data sources for customer data
      // A. websiteLeads (e.g. Lead converted to customer)
      const storedLeads = JSON.parse(localStorage.getItem('websiteLeads') || '[]');
      let matchedLead = storedLeads.find((l: any) =>
        l.convertedCustomerId === id ||
        l.id === id ||
        (l.phone && (id.replace(/\D/g, '').length >= 10 && id.replace(/\D/g, '') === l.phone.replace(/\D/g, '')))
      );

      // If no lead matched directly by ID, check if any converted lead has this customer ID or phone in transactions
      if (!matchedLead) {
        matchedLead = storedLeads.find((l: any) => l.status === 'CONVERTED' && !l.convertedCustomerId);
        if (matchedLead) {
          matchedLead.convertedCustomerId = id;
          try {
            localStorage.setItem('websiteLeads', JSON.stringify(storedLeads));
          } catch { }
        }
      }

      // B. ledgerTransactions (check if real name or phone was recorded during transactions)
      const ledgerTxnWithRealName = ledger.find((t: any) =>
        (t.customerId === id || t.reference?.includes(id) || t.description?.includes(id)) &&
        t.customerName &&
        t.customerName.trim().toLowerCase() !== 'customer' &&
        t.customerName.trim().toLowerCase() !== 'n/a'
      );

      // C. withdrawalRequests
      const withdrawals = JSON.parse(localStorage.getItem('withdrawalRequests') || '[]');
      const withdrawalWithRealName = withdrawals.find((w: any) =>
        (w.customerId === id || w.customerCode === id) &&
        w.customerName &&
        w.customerName.trim().toLowerCase() !== 'customer'
      );

      // D. paymentRequests
      const paymentReqs = JSON.parse(localStorage.getItem('paymentRequests') || '[]');
      const payReqWithRealName = paymentReqs.find((p: any) =>
        (p.customerId === id || p.customerCode === id) &&
        p.customerName &&
        p.customerName.trim().toLowerCase() !== 'customer'
      );

      // E. chitGroupMemberships or mockChitGroups
      const memberships = JSON.parse(localStorage.getItem('chitGroupMemberships') || '[]');
      const mem = memberships.find((m: any) => m.customerId === id || (id.replace(/\D/g, '') && (m.mobile || m.phone || '').replace(/\D/g, '') === id.replace(/\D/g, '')));
      const groups = JSON.parse(localStorage.getItem('mockChitGroups') || '[]');
      let groupMem: any = null;
      groups.forEach((g: any) => {
        if (isMockGroup(g)) return;
        if (Array.isArray(g.enrolledMembers)) {
          const foundM = g.enrolledMembers.find((m: any) => m.customerId === id || (id.replace(/\D/g, '') && (m.mobile || m.phone || '').replace(/\D/g, '') === id.replace(/\D/g, '')));
          if (foundM) groupMem = { ...foundM, groupId: g.code || g.id, groupName: g.name };
        }
      });

      // 3. Resolve real Customer Name (reject 'Customer' and 'N/A' placeholders)
      const candidateNames = [
        mongoFound?.fullName,
        mongoFound?.name,
        localFound?.name,
        localFound?.fullName,
        matchedLead?.fullName,
        matchedLead?.name,
        ledgerTxnWithRealName?.customerName,
        withdrawalWithRealName?.customerName,
        payReqWithRealName?.customerName,
        mem?.customerName,
        groupMem?.customerName,
      ].filter(n => n && typeof n === 'string' && n.trim() !== '' && n.trim().toLowerCase() !== 'customer' && n.trim().toLowerCase() !== 'n/a');

      const resolvedName = candidateNames[0] || (localFound?.name && localFound.name !== 'Customer' ? localFound.name : 'Customer');

      // 4. Resolve real Phone Number
      const candidatePhones = [
        mongoFound?.phone,
        mongoFound?.mobile,
        localFound?.mobile,
        localFound?.phone,
        matchedLead?.phone,
        matchedLead?.mobile,
        withdrawalWithRealName?.mobile,
        withdrawalWithRealName?.phone,
        payReqWithRealName?.customerMobile,
        mem?.mobile,
        mem?.phone,
        groupMem?.mobile,
        groupMem?.phone,
      ].filter(p => p && typeof p === 'string' && p.trim() !== '' && p.trim().toLowerCase() !== 'n/a');

      const resolvedPhone = candidatePhones[0] || (id.startsWith('9') || id.startsWith('8') || id.startsWith('7') || id.startsWith('6') ? id : '');
      const resolvedEmail = mongoFound?.email || localFound?.email || matchedLead?.email || '';
      const resolvedAddress = mongoFound?.address || localFound?.address || matchedLead?.address || '—';
      const resolvedAadhar = mongoFound?.aadhar || localFound?.aadhar || matchedLead?.aadhar || '—';
      const resolvedPan = mongoFound?.pan || localFound?.pan || matchedLead?.pan || '—';

      const baseRecord = mongoFound || localFound || mem || groupMem || {};
      const resolvedChits = resolveChitsForCustomer(baseRecord, id);
      const trueTotalPaid = Math.max(Number(baseRecord.totalPaid || 0), Number(localFound?.totalPaid || 0), ledgerTotalPaid);
      const trueWithdrawn = Math.max(
        Number(baseRecord.withdrawnAmount || 0),
        resolvedChits.filter((ch: any) => ch.isWithdrawn).reduce((sum: number, ch: any) => sum + Number(ch.withdrawnAmount || 0), 0),
        ledgerTotalWithdrawn
      );

      const customerObj = {
        id: id,
        mongoId: mongoFound?._id || localFound?.mongoId,
        customerCode: id,
        name: resolvedName,
        fullName: resolvedName,
        mobile: resolvedPhone,
        phone: resolvedPhone,
        email: resolvedEmail,
        address: resolvedAddress,
        aadhar: resolvedAadhar,
        pan: resolvedPan,
        branch: mongoFound?.branchId?.branchName || localFound?.branch || 'Head Office',
        agent: mongoFound?.assignedAgentId?.name || localFound?.agent || 'System Admin',
        totalPaid: trueTotalPaid,
        pending: baseRecord.pending !== undefined ? baseRecord.pending : (localFound?.pending || 0),
        activeChits: resolvedChits.length,
        chits: resolvedChits,
        withdrawnAmount: trueWithdrawn,
        status: baseRecord.status || localFound?.status || 'ACTIVE'
      };

      setCustomer(customerObj);

      // Permanently update mockCustomers so this record is never lost
      const currentCustomers = JSON.parse(localStorage.getItem('mockCustomers') || '[]');
      const existsIndex = currentCustomers.findIndex((c: any) => c.id === id || c.customerCode === id || (c.mongoId && c.mongoId === id));
      if (existsIndex >= 0) {
        currentCustomers[existsIndex] = { ...currentCustomers[existsIndex], ...customerObj };
      } else {
        currentCustomers.unshift(customerObj);
      }
      localStorage.setItem('mockCustomers', JSON.stringify(currentCustomers));

      // Self-heal ledgerTransactions if customerName was recorded as 'Customer'
      if (resolvedName && resolvedName !== 'Customer') {
        let hasLedgerChanges = false;
        const updatedLedger = ledger.map((t: any) => {
          if ((t.customerId === id || t.reference?.includes(id)) && (!t.customerName || t.customerName === 'Customer')) {
            hasLedgerChanges = true;
            return { ...t, customerName: resolvedName };
          }
          return t;
        });
        if (hasLedgerChanges) {
          localStorage.setItem('ledgerTransactions', JSON.stringify(updatedLedger));
        }
      }

      // Auto-heal MongoDB backend record if connected
      const targetMongoId = mongoFound?._id || localFound?.mongoId;
      if (targetMongoId) {
        fetchClient(`/customers/${targetMongoId}`, {
          method: 'PATCH',
          body: JSON.stringify({
            fullName: resolvedName,
            phone: resolvedPhone,
            totalPaid: trueTotalPaid,
            chits: resolvedChits
          })
        }).catch(err => console.warn('Could not auto-sync customer to MongoDB:', err));
      }
    };

    loadCustomer();
    syncDeletedTombstonesFromBackend()
      .then(() => syncReceiptsWithBackend())
      .then(() => loadCustomer())
      .catch(() => { });
    window.addEventListener('storage', loadCustomer);
    window.addEventListener('ledgerSync', loadCustomer);
    const interval = setInterval(loadCustomer, 4000);
    return () => {
      window.removeEventListener('storage', loadCustomer);
      window.removeEventListener('ledgerSync', loadCustomer);
      clearInterval(interval);
    };
  }, [id]);

  // Handle URL query action to automatically open Receive Payment modal
  useEffect(() => {
    const action = searchParams.get('action');
    const pay = searchParams.get('pay');
    const groupParam = searchParams.get('chitGroup') || searchParams.get('groupId') || searchParams.get('group');
    const chitIdParam = searchParams.get('chitId');
    const ticketParam = searchParams.get('ticket');
    const amountParam = searchParams.get('amount');

    if (action === 'receive-payment' || pay === 'true' || searchParams.has('receivePayment')) {
      const timer = setTimeout(() => {
        setIsPaymentModalOpen(true);
        const chitsList = customer?.chits || [];
        const exactChit = chitsList.find((c: any) => {
          const cId = c.chitId || c.id;
          if (chitIdParam && cId) return cId === chitIdParam;
          if (groupParam && ticketParam) {
            const sameGrp = c.groupId === groupParam || c.groupName === groupParam;
            return sameGrp && isSameTicket(c.ticketNumber, ticketParam);
          }
          return groupParam && (c.groupId === groupParam || c.groupName === groupParam);
        });
        if (exactChit) {
          const exactIdx = chitsList.indexOf(exactChit);
          const exactKey = exactChit.chitId || exactChit.id || `${exactChit.groupId}_${exactChit.ticketNumber || exactIdx}`;
          setSelectedChitForPayment(exactKey);
          if (!amountParam && exactChit.monthlyInstallment) {
            setPaymentAmount(String(exactChit.monthlyInstallment));
          }
        } else if (groupParam) {
          setSelectedChitForPayment(groupParam);
        }
        if (amountParam) {
          setPaymentAmount(amountParam);
        }
      }, 0);
      return () => clearTimeout(timer);
    }
  }, [searchParams, customer]);

  // Open Disbursal / Withdrawal Modal (supports both new disbursals & editing past customers)
  const openWithdrawModal = (chit: any) => {
    const chitVal = Number(chit.chitValue || chit.amount || 100000);
    const isFixedScheme = String(chit.scheme || chit.groupId || chit.groupName || '').toLowerCase().includes('fix');
    const existingMonth = Number(chit.disbursedMonth || chit.withdrawnMonth || 0);
    const defaultMonth = existingMonth >= 1 ? existingMonth : 2;
    setWithdrawMonth(defaultMonth);
    setSelectedChitForWithdraw(chit);

    if (chit.isWithdrawn && chit.withdrawnAmount !== undefined && Number(chit.withdrawnAmount) >= 0) {
      setWithdrawAmount(String(chit.withdrawnAmount));
    } else if (isFixedScheme) {
      const fixedDetails = calculateFixedPlanSchedule(chitVal, 20);
      const row = fixedDetails.schedule.find(r => r.month === defaultMonth);
      const payout = row?.payout || Math.round(chitVal * 0.70);
      setWithdrawAmount(String(payout));
    } else {
      const eligibleAmount = Math.round(chitVal * (1 - Number(chit.foremanCommissionPct ?? 5) / 100));
      setWithdrawAmount(String(eligibleAmount));
    }

    setWithdrawDate(chit.withdrawnAt ? String(chit.withdrawnAt).slice(0, 10) : getTodayIsoDate());
    setWithdrawMode(chit.payoutMode || chit.withdrawnMode || 'Bank Transfer');
    setWithdrawRef(chit.payoutRef || chit.withdrawnRef || '');
    setWithdrawNotes(`Prize money disbursal for ${chit.groupId} - Month ${defaultMonth}`);
    setIsWithdrawModalOpen(true);
  };

  const handleWithdrawMonthChange = (m: number) => {
    setWithdrawMonth(m);
    if (!selectedChitForWithdraw) return;
    const chitVal = Number(selectedChitForWithdraw.chitValue || selectedChitForWithdraw.amount || 100000);
    const duration = Number(selectedChitForWithdraw.durationMonths || selectedChitForWithdraw.duration || selectedChitForWithdraw.months || 20);
    const isFixedScheme = String(selectedChitForWithdraw.scheme || selectedChitForWithdraw.groupId || selectedChitForWithdraw.groupName || '').toLowerCase().includes('fix');

    if (m === 1) {
      if (!selectedChitForWithdraw.isWithdrawn) {
        setWithdrawAmount(String(Math.round(chitVal * (1 - Number(selectedChitForWithdraw.foremanCommissionPct ?? 5) / 100))));
      }
      setWithdrawNotes('Month 1 Historical / Company Chit Disbursal');
    } else if (isFixedScheme) {
      const fixedDetails = calculateFixedPlanSchedule(chitVal, duration);
      const row = fixedDetails.schedule.find(r => r.month === m);
      if (row) {
        setWithdrawAmount(String(row.payout));
        setWithdrawNotes(`Prize payout for Month ${m} (${(row.payoutPct * 100).toFixed(0)}%)`);
      }
    } else {
      const commPct = Number(selectedChitForWithdraw.foremanCommissionPct ?? 5);
      setWithdrawAmount(String(Math.round(chitVal * (1 - commPct / 100))));
      setWithdrawNotes(`Prize payout for Month ${m}`);
    }
  };

  // Confirm Withdrawal & Disburse Prize Money (or Update Past Customer Disbursal)
  const handleConfirmWithdrawal = () => {
    if (!customer || !selectedChitForWithdraw || withdrawAmount === '' || isNaN(Number(withdrawAmount)) || Number(withdrawAmount) < 0) {
      alert('Please enter a valid withdrawal amount.');
      return;
    }

        const wasAlreadyWithdrawn = Boolean(selectedChitForWithdraw.isWithdrawn);
        const amount = Number(withdrawAmount);
        const payoutRefNo = withdrawRef.trim() || generateDisbursalId();
        const withdrawnIso = withdrawDate ? new Date(`${withdrawDate}T12:00:00`).toISOString() : nowIsoString();
        const chitVal = Number(selectedChitForWithdraw.chitValue || selectedChitForWithdraw.amount || 100000);
        const duration = Number(selectedChitForWithdraw.durationMonths || selectedChitForWithdraw.duration || selectedChitForWithdraw.months || 20);
        const postInterestPct = Number(selectedChitForWithdraw.postDrawInterestPct ?? 1);
        const isFixedScheme = String(selectedChitForWithdraw.scheme || selectedChitForWithdraw.groupId || '').toLowerCase().includes('fix');
        const fixedDetails = isFixedScheme ? calculateFixedPlanSchedule(chitVal, duration) : null;
        const nextMonthRow = fixedDetails?.schedule.find(r => r.month === Math.min(duration, withdrawMonth + 1));
        const configuredMonthly = Number(selectedChitForWithdraw.monthlyInstallment || 0);
        const baseInstallment = (isFixedScheme ? nextMonthRow?.due : (configuredMonthly > 0 && selectedChitForWithdraw.useConfiguredInstallment ? configuredMonthly : 0)) || Math.round(chitVal / duration);
        const postInstallment = baseInstallment + Math.round(chitVal * (postInterestPct / 100));

        const targetChitId = String(selectedChitForWithdraw.chitId || selectedChitForWithdraw.id || '').trim();
        const doesMatchTargetChit = (c: any) => {
          const cChitId = String(c.chitId || c.id || '').trim();
          if (isRealChitId(targetChitId) && isRealChitId(cChitId)) {
            return cChitId === targetChitId;
          }
          return (
            c.groupId === selectedChitForWithdraw.groupId &&
            isSameTicket(c.ticketNumber, selectedChitForWithdraw.ticketNumber)
          );
        };

        // 1. Update customer chits
        const updatedChits = customer.chits.map((c: any) => {
          if (doesMatchTargetChit(c)) {
            return {
              ...c,
              isWithdrawn: true,
              withdrawnAmount: amount,
              withdrawnAt: withdrawnIso,
              payoutMode: withdrawMode,
              withdrawnMode: withdrawMode,
              payoutRef: payoutRefNo,
              withdrawnRef: payoutRefNo,
              disbursedMonth: withdrawMonth,
              withdrawnMonth: withdrawMonth,
              postInstallmentDue: postInstallment,
              postDrawInterestPct: postInterestPct,
              status: 'Withdrawn'
            };
          }
          return c;
        });

        const totalWithdrawnAcrossChits = updatedChits
          .filter((c: any) => c.isWithdrawn)
          .reduce((sum: number, c: any) => sum + Number(c.withdrawnAmount || 0), 0);

        const updatedCustomer = {
          ...customer,
          chits: updatedChits,
          withdrawnAmount: totalWithdrawnAcrossChits
        };
        setCustomer(updatedCustomer);

        // 2. Add or update DEBIT record in ledgerTransactions
        const ledger = JSON.parse(localStorage.getItem('ledgerTransactions') || '[]');
        if (wasAlreadyWithdrawn) {
          let updatedExistingDisb = false;
          const nextLedger = ledger.map((t: any) => {
            if (
              !updatedExistingDisb &&
              t.category === 'DISBURSAL' &&
              (t.customerId === displayId || t.customerId === customer?.customerCode) &&
              t.groupId === selectedChitForWithdraw.groupId
            ) {
              updatedExistingDisb = true;
              return {
                ...t,
                date: withdrawnIso,
                amount,
                description: `Prize Money Disbursal - Month ${withdrawMonth} (${withdrawMode} Ref: ${payoutRefNo})`,
              };
            }
            return t;
          });
          if (!updatedExistingDisb) {
            nextLedger.unshift({
              id: generateDisbursalId(),
              date: withdrawnIso,
              reference: `${displayId} / ${selectedChitForWithdraw.groupId}`,
              description: `Prize Money Disbursal - Month ${withdrawMonth} (${withdrawMode} Ref: ${payoutRefNo})`,
              amount: amount,
              type: 'DEBIT',
              category: 'DISBURSAL',
              customerName: displayName,
              customerId: displayId,
              groupId: selectedChitForWithdraw.groupId,
              status: 'DISBURSED'
            });
          }
          localStorage.setItem('ledgerTransactions', JSON.stringify(nextLedger));
        } else {
          const newTxn = {
            id: generateDisbursalId(),
            date: withdrawnIso,
            reference: `${displayId} / ${selectedChitForWithdraw.groupId}`,
            description: `Prize Money Disbursal - Month ${withdrawMonth} (${withdrawMode} Ref: ${payoutRefNo})`,
            amount: amount,
            type: 'DEBIT',
            category: 'DISBURSAL',
            customerName: displayName,
            customerId: displayId,
            groupId: selectedChitForWithdraw.groupId,
            status: 'DISBURSED'
          };
          localStorage.setItem('ledgerTransactions', JSON.stringify([newTxn, ...ledger]));
        }

        // 3. Update mockCustomers
        const saved = localStorage.getItem('mockCustomers');
        if (saved) {
          const parsed = JSON.parse(saved);
          const newCustomers = parsed.map((c: any) => (c.id === displayId || c.mongoId === displayId) ? updatedCustomer : c);
          localStorage.setItem('mockCustomers', JSON.stringify(newCustomers));
        }

        // 4. Update chitGroupMemberships
        const memberships = JSON.parse(localStorage.getItem('chitGroupMemberships') || '[]');
        const updatedMemberships = memberships.map((m: any) => {
          if ((m.customerId === displayId || m.customerId === customer?.customerCode) && m.groupId === selectedChitForWithdraw.groupId) {
            return {
              ...m,
              isWithdrawn: true,
              withdrawnAmount: amount,
              withdrawnAt: new Date().toISOString(),
              disbursedMonth: withdrawMonth,
              postInstallmentDue: postInstallment,
              status: 'Withdrawn'
            };
          }
          return m;
        });
        localStorage.setItem('chitGroupMemberships', JSON.stringify(updatedMemberships));

        // 5. Update any pending customer withdrawal request
        const wReqs = JSON.parse(localStorage.getItem('withdrawalRequests') || '[]');
        const updatedWReqs = wReqs.map((r: any) => {
          if (r.customerId === displayId && r.groupId === selectedChitForWithdraw.groupId && r.status === 'PENDING_ADMIN_DISBURSAL') {
            return {
              ...r,
              status: 'DISBURSED',
              disbursedAt: new Date().toISOString(),
              disbursedMonth: withdrawMonth,
              disbursedRef: payoutRefNo
            };
          }
          return r;
        });
        localStorage.setItem('withdrawalRequests', JSON.stringify(updatedWReqs));

        // 5b. Dispatch System Notification to Admin, Staff & Customer with Full Group, Month & Post-Disbursal info
        try {
          addSystemNotification({
            type: 'PRIZE_DISBURSED',
            title: 'Prize Money Disbursed 🏆',
            message: `🏆 Disbursal Complete | Group: ${selectedChitForWithdraw.groupId} | Month ${withdrawMonth} | Ticket #${selectedChitForWithdraw.ticketNumber || '1'} | Winner: ${displayName} | Amount: ₹${amount.toLocaleString('en-IN')} via ${withdrawMode} (Ref: ${payoutRefNo}). Post-disbursal installment from Month ${withdrawMonth + 1}: ₹${postInstallment.toLocaleString('en-IN')}/mo.`,
            targetRole: 'ALL',
            metadata: {
              customerId: displayId,
              customerName: displayName,
              groupId: selectedChitForWithdraw.groupId,
              groupName: selectedChitForWithdraw.groupName || selectedChitForWithdraw.groupId,
              month: withdrawMonth,
              ticketNumber: selectedChitForWithdraw.ticketNumber || '1',
              amount: amount,
              postInstallment: postInstallment,
              referenceNo: payoutRefNo
            }
          });

          addSystemNotification({
            type: 'PRIZE_DISBURSED',
            title: 'Prize Money Disbursed! 🏆',
            message: `Your prize payout of ₹${amount.toLocaleString('en-IN')} for Group ${selectedChitForWithdraw.groupId} (Month ${withdrawMonth}) has been disbursed via ${withdrawMode} (Ref: ${payoutRefNo}). Your post-disbursal monthly installment from Month ${withdrawMonth + 1} will be ₹${postInstallment.toLocaleString('en-IN')}/mo (includes 1% prized member fee).`,
            targetRole: 'CUSTOMER',
            targetUserId: displayId,
            metadata: {
              customerId: displayId,
              customerName: displayName,
              groupId: selectedChitForWithdraw.groupId,
              month: withdrawMonth,
              ticketNumber: selectedChitForWithdraw.ticketNumber || '1',
              amount: amount,
              postInstallment: postInstallment,
              referenceNo: payoutRefNo
            }
          });
        } catch (notifErr) {
          console.warn('Could not dispatch prize disbursal notification:', notifErr);
        }

        // 6. Sync to backend MongoDB & unified FinancialService
        const targetMongoId = customer.mongoId || customer.id || id;
        const withdrawKey = isRealChitId(targetChitId) ? targetChitId : 'resolve';
        fetchClient(`/financials/chits/${encodeURIComponent(withdrawKey)}/withdrawal`, {
          method: 'PATCH',
          body: JSON.stringify({
            customerId: displayId,
            groupId: selectedChitForWithdraw.groupId,
            groupName: selectedChitForWithdraw.groupName,
            ticketNumber: selectedChitForWithdraw.ticketNumber,
            scheme: selectedChitForWithdraw.scheme,
            isWithdrawn: true,
            disbursedMonth: withdrawMonth,
            withdrawnAt: withdrawnIso,
            withdrawnAmount: amount,
            withdrawnMode: withdrawMode,
            withdrawnRef: payoutRefNo,
            postDrawInterestPct: postInterestPct,
          })
        }).catch(err => console.warn('Could not sync chit withdrawal via FinancialService:', err));
        if (targetMongoId) {
          fetchClient(`/customers/${targetMongoId}`, {
            method: 'PATCH',
            body: JSON.stringify({
              chits: updatedChits
            })
          }).catch(err => console.warn('Could not sync chit withdrawal to MongoDB:', err));
        }

        window.dispatchEvent(new Event('storage'));
        setIsWithdrawModalOpen(false);
        setDisbursalSuccessMsg(`Prize money of ₹${amount.toLocaleString('en-IN')} disbursed successfully to ${displayName}! (Ref: ${payoutRefNo})`);
        setTimeout(() => setDisbursalSuccessMsg(null), 5000);
      };

      const handleReceivePayment = async () => {
        if (isSubmittingPaymentRef.current) return;
        if (!paymentAmount || isNaN(Number(paymentAmount)) || !customer) return;

        isSubmittingPaymentRef.current = true;

        try {
          const amount = Number(paymentAmount);
          const txnDate = paymentDate
            ? new Date(paymentDate.includes('T') ? paymentDate : `${paymentDate}T12:00:00`).toISOString()
            : new Date().toISOString();
          const txnId = paymentReceiptNo.trim() || (`REC-${Date.now().toString().slice(-6)}-${Math.floor(10 + Math.random() * 90)}`);

          // Resolve the exact target chit
          const targetChit = (customer.chits || []).find((c: any, idx: number) => {
            const chitKey = c.chitId || c.id || `${c.groupId}_${c.ticketNumber || idx}`;
            return chitKey === selectedChitForPayment || (c.id && c.id === selectedChitForPayment);
          }) || (customer.chits || []).find((c: any) => c.groupId === selectedChitForPayment || c.groupName === selectedChitForPayment) || (customer.chits && customer.chits.length > 0 ? customer.chits[0] : null);

          const targetChitId = targetChit?.chitId || targetChit?.id || '';
          const targetGroupId = targetChit?.groupId || targetChit?.groupName || selectedGroupScope;
          const targetGroupName = targetChit?.groupName || targetGroupId;
          const targetTicket = targetChit?.ticketNumber || '';
          const targetScheme = targetChit?.scheme ? String(targetChit.scheme).toLowerCase().trim() : '';
          const targetMonthStr = paymentMonth && paymentMonth !== 'GENERAL' ? `Month ${paymentMonth}` : 'General Installment';
          const groupRef = targetChit
            ? `${targetGroupName} (Ticket #${targetTicket || '1'} · ${targetMonthStr})`
            : (targetGroupId && targetGroupId !== 'ALL' ? `${targetGroupId} (${targetMonthStr})` : targetMonthStr);

          // Add to ledger with explicit groupId, chitGroup, chitId, ticketNumber and monthNumber
          const ledger = JSON.parse(localStorage.getItem('ledgerTransactions') || '[]');
          const newTxn = {
            id: txnId,
            receiptNo: txnId,
            syncedToMongo: false,
            date: txnDate,
            reference: `${customer.id || displayId} / ${groupRef}`,
            description: `Installment Payment - ${targetMonthStr} (${paymentMode})${paymentRemarks ? ' - ' + paymentRemarks : ''}`,
            amount: amount,
            type: 'CREDIT',
            category: 'INSTALLMENT',
            customerName: displayName,
            customerId: displayId,
            mobileNumber: customer.mobile || customer.phone || '',
            groupId: targetGroupId,
            chitGroup: targetGroupName,
            ticketNumber: targetTicket,
            chitId: targetChitId || undefined,
            scheme: targetChit?.scheme,
            month: Number(paymentMonth) || 1,
            monthNumber: Number(paymentMonth) || 1,
            paymentMode: paymentMode,
            status: 'VERIFIED',
            notes: paymentRemarks || undefined
          };
          localStorage.setItem('ledgerTransactions', JSON.stringify([newTxn, ...ledger]));

          // Update customer totalPaid and mark ONLY this specific chit as PAID
          const newTotalPaid = (customer.totalPaid || 0) + amount;
          const newPending = Math.max(0, (customer.pending || 0) - amount);

          const updatedChits = (customer.chits || []).map((ch: any, idx: number) => {
            const chId = ch.chitId || ch.id;
            const chitKey = chId || `${ch.groupId}_${ch.ticketNumber || idx}`;
            const isThisChit = targetChit
              ? (targetChitId && chId
                ? chId === targetChitId
                : (chitKey === (targetChitId || `${targetChit.groupId}_${targetChit.ticketNumber}`) ||
                  ((ch.groupId === targetChit.groupId || ch.groupName === targetChit.groupName) &&
                    isSameTicket(ch.ticketNumber, targetTicket) &&
                    (!targetScheme || !ch.scheme || String(ch.scheme).toLowerCase().trim() === targetScheme))))
              : false;

            if (isThisChit) {
              return {
                ...ch,
                paymentStatus: 'PAID',
                totalPaid: (Number(ch.totalPaid) || 0) + amount,
                installmentsPaid: (Number(ch.installmentsPaid) || 0) + 1
              };
            }
            return ch;
          });

          const updatedCustomer = {
            ...customer,
            totalPaid: newTotalPaid,
            pending: newPending,
            chits: updatedChits
          };

          setCustomer(updatedCustomer);

          // Update mockCustomers
          const saved = localStorage.getItem('mockCustomers');
          if (saved) {
            const parsed = JSON.parse(saved);
            const newCustomers = parsed.map((c: any) =>
              (c.id === customer.id || c.customerCode === customer.customerCode || c.mongoId === customer.mongoId)
                ? updatedCustomer
                : c
            );
            localStorage.setItem('mockCustomers', JSON.stringify(newCustomers));
          }

          // Update chitGroupMemberships ONLY for this chit/ticket
          if (targetGroupId && targetGroupId !== 'ALL') {
            const cPhone10 = normalizePhone10(customer?.mobile || customer?.phone);
            const targetIsRealChitId = isRealChitId(targetChitId, displayId, cPhone10);

            const isTargetSeat = (item: any, checkGroup: boolean) => {
              if (checkGroup) {
                const isGroup = item.groupId === targetGroupId || item.groupName === targetGroupId || (targetGroupName && item.groupName === targetGroupName);
                if (!isGroup) return false;
              }
              const itemChit = String(item.chitId || item.id || '').trim();
              if (targetIsRealChitId && isRealChitId(itemChit, item.customerId || displayId, item.mobile || item.phone || cPhone10)) {
                return itemChit === targetChitId;
              }
              const isTicket = isSameTicket(item.ticketNumber, targetTicket);
              const isScheme = !targetScheme || !item.scheme || String(item.scheme).toLowerCase().trim() === targetScheme;
              return isTicket && isScheme;
            };

            const memberships = JSON.parse(localStorage.getItem('chitGroupMemberships') || '[]');
            const updatedMemberships = memberships.map((m: any) => {
              const mPhone10 = normalizePhone10(m.mobile || m.phone);
              const isCust = (m.customerId === displayId || m.customerId === customer?.customerCode || m.customerId === customer?.id || (cPhone10 && mPhone10 === cPhone10));
              if (isCust && isTargetSeat(m, true)) {
                return { ...m, paymentStatus: 'PAID' };
              }
              return m;
            });
            localStorage.setItem('chitGroupMemberships', JSON.stringify(updatedMemberships));

            // Update mockChitGroups enrolledMembers ONLY for this chit/ticket
            const groups = JSON.parse(localStorage.getItem('mockChitGroups') || '[]');
            const updatedGroups = groups.map((g: any) => {
              if (g.code === targetGroupId || g.id === targetGroupId || g.name === targetGroupId || (targetGroupName && g.name === targetGroupName)) {
                if (Array.isArray(g.enrolledMembers)) {
                  const updatedEnrolled = g.enrolledMembers.map((em: any) => {
                    const emPhone10 = normalizePhone10(em.mobile || em.phone);
                    const isCust = (em.customerId === displayId || em.customerId === customer?.customerCode || em.customerId === customer?.id || (cPhone10 && emPhone10 === cPhone10));
                    if (isCust && isTargetSeat(em, false)) {
                      return { ...em, paymentStatus: 'PAID' };
                    }
                    return em;
                  });
                  return { ...g, enrolledMembers: updatedEnrolled };
                }
              }
              return g;
            });
            localStorage.setItem('mockChitGroups', JSON.stringify(updatedGroups));
          }

          // Sync to backend MongoDB
          const targetMongoId = customer.mongoId || customer.id || id;
          if (targetMongoId) {
            await fetchClient(`/customers/${targetMongoId}`, {
              method: 'PATCH',
              body: JSON.stringify({
                totalPaid: newTotalPaid,
                pending: newPending,
                chits: updatedChits
              })
            }).catch(err => console.warn('Could not sync payment to MongoDB:', err));
          }

          try {
            await fetchClient('/receipts', {
              method: 'POST',
              body: JSON.stringify({
                receiptNo: txnId,
                customerId: displayId,
                customerName: displayName,
                chitGroup: targetGroupName,
                groupName: targetGroupName,
                chitId: targetChitId || undefined,
                ticketNumber: String(targetTicket || ''),
                scheme: targetChit?.scheme || 'Regular',
                monthNumber: String(paymentMonth || 1),
                amount,
                paymentMode,
                referenceNo: paymentReceiptNo.trim() || txnId,
                receiptDate: txnDate,
                skipCustomerUpdate: true
              })
            });
            const latestLedger = JSON.parse(localStorage.getItem('ledgerTransactions') || '[]');
            localStorage.setItem(
              'ledgerTransactions',
              JSON.stringify(latestLedger.map((x: any) => (x.id === txnId ? { ...x, syncedToMongo: true } : x)))
            );
          } catch { }

          window.dispatchEvent(new Event('storage'));
          setIsPaymentModalOpen(false);
          setPaymentSuccessToast(`Payment record of ₹${amount.toLocaleString('en-IN')} for ${targetMonthStr} on ${paymentDate} added successfully! (Receipt: ${txnId})`);
          setTimeout(() => setPaymentSuccessToast(null), 6000);
          setPaymentAmount('');
          setSelectedChitForPayment('');
          setPaymentRemarks('');
          setPaymentReceiptNo('');
        } finally {
          setTimeout(() => {
            isSubmittingPaymentRef.current = false;
          }, 500);
        }
      };

      // Dynamic values or clean fallbacks
      const displayName = customer?.name || customer?.fullName || 'Customer';
      const displayId = customer?.id || customer?.customerCode || id || 'N/A';
      const displayPhone = customer?.mobile || customer?.phone || 'N/A';
      const displayEmail = customer?.email || 'N/A';

      const handleDeleteCustomerProfile = async () => {
        if (!customer) return;
        if (!window.confirm(`Are you sure you want to permanently delete customer ${displayName}? This will remove all their records, chits, and enrollments.`)) return;
        await cascadeDeleteCustomer({
          customerId: customer.id || id,
          mongoId: customer.mongoId,
          phone: customer.phone || customer.mobile,
          name: customer.fullName || customer.name
        });
        navigate('/admin/customers');
      };

      // Delete an individual chit subscription independently (never deletes customer master or other chits)
      const handleDeleteSingleChit = (chit: any) => {
        if (!customer) return;
        const gName = resolveRealGroupName(chit);
        const tNo = String(chit.ticketNumber || '1');
        const custPhone10 = normalizePhone10(customer.mobile || customer.phone);
        const rawTargetChitId = String(chit.chitId || chit.id || '').trim();
        const targetChitId = isRealChitId(rawTargetChitId, customer.id || displayId, custPhone10) ? rawTargetChitId : '';
        const targetGId = String(chit.groupId || '').trim().toLowerCase();
        const targetGName = String(chit.groupName || '').trim().toLowerCase();
        const targetScheme = chit.scheme ? String(chit.scheme).trim().toLowerCase() : '';

        if (!window.confirm(`Delete Chit Subscription?\n\nCustomer: ${displayName}\nChit ID: ${targetChitId || `${gName} Ticket #${tNo}`}\nGroup: ${gName} (Ticket #${tNo})\n\nOnly this specific chit will be removed. Remaining chits and customer master records stay untouched.`)) {
          return;
        }

        const isTargetSeat = (item: any, checkGrp: boolean) => {
          if (checkGrp) {
            const cGId = String(item.groupId || '').trim().toLowerCase();
            const cGName = String(item.groupName || '').trim().toLowerCase();
            if (!(cGId === targetGId || cGName === targetGName || (targetGId && cGName === targetGId) || (targetGName && cGId === targetGName))) return false;
          }
          const chId = String(item.chitId || item.id || '').trim();
          if (targetChitId && isRealChitId(chId, customer.id || displayId, custPhone10)) {
            return chId === targetChitId;
          }
          const isTick = isSameTicket(item.ticketNumber, tNo);
          const isSch = !targetScheme || !item.scheme || String(item.scheme).trim().toLowerCase() === targetScheme;
          return isTick && isSch;
        };

        const remainingChits = (customer.chits || []).filter((ch: any) => !isTargetSeat(ch, true));

        const updatedCustomer = { ...customer, chits: remainingChits, activeChits: remainingChits.length };
        setCustomer(updatedCustomer);

        try {
          const custs = JSON.parse(localStorage.getItem('mockCustomers') || '[]');
          localStorage.setItem('mockCustomers', JSON.stringify(custs.map((c: any) =>
            (c.id === customer.id || c.customerCode === customer.customerCode || (customer.mongoId && c.mongoId === customer.mongoId))
              ? updatedCustomer : c
          )));
        } catch { }

        try {
          const groups = JSON.parse(localStorage.getItem('mockChitGroups') || '[]');
          localStorage.setItem('mockChitGroups', JSON.stringify(groups.map((g: any) => {
            const gId = String(g.id || '').trim().toLowerCase();
            const gCode = String(g.code || '').trim().toLowerCase();
            const gN = String(g.name || '').trim().toLowerCase();
            if ((targetGId && (gId === targetGId || gCode === targetGId || gN === targetGId)) || (targetGName && gN === targetGName)) {
              const enrolled = Array.isArray(g.enrolledMembers) ? g.enrolledMembers : [];
              const nextEnrolled = enrolled.filter((mem: any) => {
                const memPhone10 = normalizePhone10(mem.mobile || mem.phone);
                const sameCust = mem.customerId === customer.id || mem.customerId === displayId || (custPhone10 && memPhone10 === custPhone10);
                if (!sameCust) return true;
                return !isTargetSeat(mem, false);
              });
              return { ...g, enrolledMembers: nextEnrolled, filled: nextEnrolled.length };
            }
            return g;
          })));
        } catch { }

        try {
          const memberships = JSON.parse(localStorage.getItem('chitGroupMemberships') || '[]');
          localStorage.setItem('chitGroupMemberships', JSON.stringify(memberships.filter((mem: any) => {
            const memPhone10 = normalizePhone10(mem.mobile || mem.phone);
            const sameCust = mem.customerId === customer.id || mem.customerId === displayId || (custPhone10 && memPhone10 === custPhone10);
            if (!sameCust) return true;
            return !isTargetSeat(mem, true);
          })));
        } catch { }

        try {
          const seats = JSON.parse(localStorage.getItem('deletedMemberSeats') || '[]');
          localStorage.setItem('deletedMemberSeats', JSON.stringify([...seats, {
            ...(targetChitId ? { chitId: targetChitId } : {}),
            groupId: targetGId,
            groupName: targetGName,
            customerId: customer.id || displayId,
            mobile: custPhone10,
            ticketNumber: tNo,
            scheme: targetScheme,
            deletedAt: nowIsoString()
          }]));
        } catch { }

        const targetMongoId = customer.mongoId || customer.id || customer.customerCode || id;
        purgePaymentsForSeat({
          chitId: targetChitId,
          customerId: customer.id || displayId,
          customerIds: [customer.id, customer.customerCode, customer.mongoId, displayId].filter(Boolean),
          phone: custPhone10,
          groupId: chit.groupId,
          groupName: chit.groupName,
          ticketNumber: tNo,
          scheme: targetScheme,
          knownPaidAmount: Number(chit.totalPaid || 0)
        });

        if (targetMongoId) {
          fetchClient(`/customers/${encodeURIComponent(targetMongoId)}/chits?chitId=${encodeURIComponent(targetChitId)}&groupId=${encodeURIComponent(chit.groupId || '')}&ticketNumber=${encodeURIComponent(tNo)}&scheme=${encodeURIComponent(targetScheme)}`, {
            method: 'DELETE'
          }).catch(err => console.warn('Could not delete individual chit on backend:', err));
        }

        window.dispatchEvent(new Event('storage'));
        setPaymentSuccessToast(`Chit ${targetChitId || `${gName} #${tNo}`} deleted for ${displayName}. Remaining chits are preserved.`);
        setTimeout(() => setPaymentSuccessToast(null), 5000);
      };

      // Delete an individual payment transaction cleanly without touching other chits
      const handleDeleteTxn = (txn: any) => {
        if (!customer || !txn) return;
        if (!window.confirm(`Delete Transaction ${txn.id}?\n\nAmount: ₹${Number(txn.amount || 0).toLocaleString('en-IN')}\nRef: ${txn.reference || ''}\n\nThis reverses only this receipt and preserves audit history.`)) {
          return;
        }
        const amt = Number(txn.amount || 0);
        const ledger = JSON.parse(localStorage.getItem('ledgerTransactions') || '[]');
        localStorage.setItem('ledgerTransactions', JSON.stringify(ledger.filter((t: any) => t.id !== txn.id)));

        const staffRecs = JSON.parse(localStorage.getItem('staffReceipts') || '[]');
        localStorage.setItem('staffReceipts', JSON.stringify(staffRecs.filter((r: any) => r.receiptNo !== txn.id)));

        const nextChits = (customer.chits || []).map((ch: any) => {
          const chId = ch.chitId || ch.id;
          const matchesChit = (txn.chitId && chId && txn.chitId === chId) ||
            ((ch.groupId === txn.groupId || ch.groupName === txn.chitGroup) && (!txn.ticketNumber || isSameTicket(ch.ticketNumber, txn.ticketNumber)));
          if (matchesChit && txn.type === 'CREDIT') {
            return {
              ...ch,
              totalPaid: Math.max(0, (Number(ch.totalPaid) || 0) - amt),
              installmentsPaid: Math.max(0, (Number(ch.installmentsPaid) || 0) - 1)
            };
          }
          return ch;
        });

        const updatedCustomer = {
          ...customer,
          totalPaid: txn.type === 'CREDIT' ? Math.max(0, (Number(customer.totalPaid) || 0) - amt) : customer.totalPaid,
          pending: txn.type === 'CREDIT' ? (Number(customer.pending) || 0) + amt : customer.pending,
          chits: nextChits
        };
        setCustomer(updatedCustomer);

        try {
          const custs = JSON.parse(localStorage.getItem('mockCustomers') || '[]');
          localStorage.setItem('mockCustomers', JSON.stringify(custs.map((c: any) =>
            (c.id === displayId || c.mongoId === displayId || c.customerCode === displayId) ? updatedCustomer : c
          )));
        } catch { }

        const targetMongoId = customer.mongoId || customer.id || id;
        if (targetMongoId) {
          fetchClient(`/customers/${targetMongoId}`, {
            method: 'PATCH',
            body: JSON.stringify({
              totalPaid: updatedCustomer.totalPaid,
              pending: updatedCustomer.pending,
              chits: updatedCustomer.chits
            })
          }).catch(() => { });
        }

        try {
          const prevDel: string[] = JSON.parse(localStorage.getItem('deletedReceiptIds') || '[]');
          if (txn.id && !prevDel.includes(String(txn.id))) {
            localStorage.setItem('deletedReceiptIds', JSON.stringify([...prevDel, String(txn.id)]));
          }
        } catch { }

        fetchClient(`/receipts/${encodeURIComponent(txn.id)}?skipCustomerUpdate=true`, {
          method: 'DELETE'
        }).catch(() => { });

        window.dispatchEvent(new Event('storage'));
        setPaymentSuccessToast(`Payment receipt ${txn.id} deleted and balance adjusted cleanly.`);
        setTimeout(() => setPaymentSuccessToast(null), 4000);
      };
      const displayAddress = customer?.address || 'N/A';
      const displayAadhar = customer?.aadhar || '—';
      const displayPan = customer?.pan || '—';

      const displayActiveChits = customer?.chits?.length || customer?.activeChits || 0;
      const displayAgent = customer?.agent || 'System Admin';

      const handlePrintReceiptSlip = (tx: any) => {
        printCashReceipt({
          receiptNo: tx.id,
          date: tx.date,
          customerName: displayName,
          customerId: displayId,
          customerMobile: displayPhone !== 'N/A' ? displayPhone : '',
          groupName: tx.desc || tx.reference || (customer?.chits?.[0]?.groupName || customer?.chits?.[0]?.groupId || 'Chit Fund Group'),
          paymentMode: tx.paymentMode || ((tx.title || tx.description || '').toLowerCase().includes('cash') ? 'CASH' : 'Online / Bank'),
          amount: tx.amount,
          description: tx.title || tx.description || tx.desc || 'Installment Payment',
          referenceNo: tx.referenceNo || tx.reference,
          collectedBy: displayAgent || 'Jenista Cash Counter'
        });
      };

      // Helper to safely format dates
      const formatChitDate = (dateVal: any) => {
        if (!dateVal) return 'N/A';
        try {
          const d = new Date(dateVal);
          if (!isNaN(d.getTime())) {
            return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
          }
        } catch { }
        return String(dateVal);
      };

      // Helper to compile passbook transactions with running balance
      const getPassbookData = () => {
        const ledger = JSON.parse(localStorage.getItem('ledgerTransactions') || '[]');
        let customerTxns = ledger.filter((t: any) =>
          displayId !== 'N/A' && (t.reference?.includes(displayId) || t.description?.includes(displayId) || t.customerId === displayId)
        ).sort((a: any, b: any) => new Date(a.date).getTime() - new Date(b.date).getTime());

        if (selectedGroupScope && selectedGroupScope !== 'ALL') {
          customerTxns = customerTxns.filter((t: any) => matchesGroupScope(t, selectedGroupScope));
        }

        let runningBalance = 0;
        const processedTxns = customerTxns.map((t: any) => {
          const amt = Number(t.amount) || 0;
          if (t.type === 'CREDIT') {
            runningBalance += amt;
          } else {
            runningBalance -= amt;
          }
          return {
            id: t.id,
            date: t.date,
            description: t.description || 'Transaction',
            reference: t.reference,
            type: t.type as 'CREDIT' | 'DEBIT',
            amount: amt,
            paymentMode: t.paymentMode,
            runningBalance: runningBalance
          };
        });

        return { customerTxns: processedTxns, runningBalance };
      };

      // Download official Digital Passbook statement as PDF
      const handleDownloadPassbook = () => {
        const { customerTxns, runningBalance } = getPassbookData();
        const totalDebits = customerTxns
          .filter((t: any) => t.type === 'DEBIT')
          .reduce((sum: number, t: any) => sum + (Number(t.amount) || 0), 0);

        downloadPassbookPDF({
          customerName: displayName,
          customerId: displayId,
          customerMobile: displayPhone !== 'N/A' ? displayPhone : '',
          customerEmail: displayEmail !== 'N/A' ? displayEmail : '',
          customerAddress: displayAddress !== 'N/A' ? displayAddress : '',
          groupScope: selectedGroupScope,
          totalPaid: displayTotalPaid,
          totalWithdrawn: totalDebits,
          currentBalance: runningBalance,
          pendingDue: scopedPending,
          transactions: customerTxns,
        });
      };

      // Open Edit Transaction modal
      const handleOpenEditTxn = (txn: any) => {
        setEditingTxn(txn);
        setEditTxnAmount(String(txn.amount || ''));
        setEditTxnMode(txn.paymentMode || ((txn.description || '').toLowerCase().includes('cash') ? 'Cash' : 'Bank Transfer'));
        setEditTxnDate(txn.date ? new Date(txn.date).toISOString().split('T')[0] : new Date().toISOString().split('T')[0]);
        setEditTxnDesc(txn.description || '');
        setEditTxnSuccessMsg(null);
        setIsEditTxnModalOpen(true);
      };

      // Save edited transaction
      const handleSaveEditTxn = async () => {
        if (!editingTxn) return;
        const newAmount = Number(editTxnAmount);
        if (isNaN(newAmount) || newAmount <= 0) {
          alert('Please enter a valid amount greater than 0.');
          return;
        }

        const oldAmount = Number(editingTxn.amount) || 0;
        const delta = newAmount - oldAmount;
        const isCredit = editingTxn.type === 'CREDIT';
        const resolvedEditIsoDate = editTxnDate
          ? new Date(editTxnDate.includes('T') ? editTxnDate : `${editTxnDate}T12:00:00`).toISOString()
          : nowIsoString();
        const descMonthMatch = editTxnDesc.match(/Month\s+(\d+)/i);
        const resolvedMonthNum = descMonthMatch ? Number(descMonthMatch[1]) : Number(editingTxn.monthNumber || editingTxn.month || 1);

        // 1. Update ledgerTransactions in localStorage
        const ledger = JSON.parse(localStorage.getItem('ledgerTransactions') || '[]');
        const updatedLedger = ledger.map((t: any) => {
          if (t.id === editingTxn.id) {
            let updatedDesc = editTxnDesc.trim();
            if (editTxnMode.toLowerCase() === 'cash' && !updatedDesc.toLowerCase().includes('cash')) {
              updatedDesc = updatedDesc.replace(/\((.*?)\)/, `(Cash Ref: ${t.id})`);
              if (!updatedDesc.includes('Cash')) updatedDesc += ' (Cash)';
            }
            return {
              ...t,
              amount: newAmount,
              description: updatedDesc,
              date: resolvedEditIsoDate,
              month: resolvedMonthNum,
              monthNumber: resolvedMonthNum,
              paymentMode: editTxnMode,
            };
          }
          return t;
        });
        localStorage.setItem('ledgerTransactions', JSON.stringify(updatedLedger));

        // 2. Adjust customer totalPaid or withdrawnAmount AND only the matching chit's totalPaid
        if (customer) {
          const updatedCustomer = { ...customer };
          if (isCredit) {
            updatedCustomer.totalPaid = Math.max(0, (Number(customer.totalPaid) || 0) + delta);
            const txnPhone10 = normalizePhone10(editingTxn.mobileNumber || customer.mobile || customer.phone);
            const txnHasRealChit = isRealChitId(editingTxn.chitId, displayId, txnPhone10);
            updatedCustomer.chits = (customer.chits || []).map((ch: any) => {
              const chId = String(ch.chitId || ch.id || '').trim();
              const chHasReal = isRealChitId(chId, displayId, txnPhone10);
              const matchesChit = (txnHasRealChit && chHasReal)
                ? chId === String(editingTxn.chitId).trim()
                : ((ch.groupId === editingTxn.groupId || ch.groupName === editingTxn.chitGroup) &&
                  (!editingTxn.ticketNumber || isSameTicket(ch.ticketNumber, editingTxn.ticketNumber)));
              if (matchesChit) {
                return { ...ch, totalPaid: Math.max(0, (Number(ch.totalPaid) || 0) + delta) };
              }
              return ch;
            });
          } else {
            updatedCustomer.withdrawnAmount = Math.max(0, (Number(customer.withdrawnAmount) || 0) + delta);
          }
          setCustomer(updatedCustomer);

          const saved = localStorage.getItem('mockCustomers');
          if (saved) {
            const parsed = JSON.parse(saved);
            const newCustomers = parsed.map((c: any) =>
              (c.id === displayId || c.mongoId === displayId || c.customerCode === displayId) ? updatedCustomer : c
            );
            localStorage.setItem('mockCustomers', JSON.stringify(newCustomers));
          }

          // Sync to MongoDB if applicable
          const targetMongoId = customer.mongoId || customer.id || id;
          if (targetMongoId) {
            await fetchClient(`/customers/${targetMongoId}`, {
              method: 'PATCH',
              body: JSON.stringify({
                totalPaid: updatedCustomer.totalPaid,
                withdrawnAmount: updatedCustomer.withdrawnAmount,
                chits: updatedCustomer.chits
              })
            }).catch(err => console.warn('Could not sync customer payment edit to MongoDB:', err));
          }
          await fetchClient(`/receipts/${encodeURIComponent(editingTxn.id)}`, {
            method: 'PATCH',
            body: JSON.stringify({
              amount: newAmount,
              paymentMethod: editTxnMode,
              monthNumber: String(resolvedMonthNum),
              receiptDate: resolvedEditIsoDate,
              skipCustomerUpdate: true
            })
          }).catch(() => { });
        }

        // 3. Dispatch system notification for audit trail
        try {
          addSystemNotification({
            type: 'PAYMENT_RECEIVED',
            title: 'Payment Record Updated',
            message: `Transaction ${editingTxn.id} for ${displayName} was updated: Amount changed from ₹${oldAmount.toLocaleString('en-IN')} to ₹${newAmount.toLocaleString('en-IN')} (${editTxnMode}).`,
            targetRole: 'ADMIN',
            metadata: {
              customerId: displayId,
              customerName: displayName,
              txnId: editingTxn.id,
              oldAmount,
              newAmount,
              mode: editTxnMode
            }
          });
        } catch (err) {
          console.warn('Could not add edit notification:', err);
        }

        // 4. Trigger storage event to refresh all dependent UI
        window.dispatchEvent(new Event('storage'));

        setEditTxnSuccessMsg(`Transaction updated successfully! Amount changed to ₹${newAmount.toLocaleString('en-IN')}.`);
        setTimeout(() => {
          setIsEditTxnModalOpen(false);
          setEditTxnSuccessMsg(null);
        }, 1200);
      };

      // Helper to test if a transaction belongs to the scoped group
      const matchesGroupScope = (t: any, groupKey: string) => {
        if (!groupKey || groupKey === 'ALL') return true;
        const ref = (t.reference || t.desc || '').toLowerCase();
        const grp = groupKey.toLowerCase();
        const desc = (t.description || t.title || '').toLowerCase();
        return ref.includes(grp) || desc.includes(grp) || (t.groupId && t.groupId.toLowerCase().includes(grp));
      };

      // Real transactions from ledger for recent activity (overall)
      const allRecentActivity = (() => {
        const ledger = JSON.parse(localStorage.getItem('ledgerTransactions') || '[]');
        const paymentReqs = JSON.parse(localStorage.getItem('paymentRequests') || '[]');
        return ledger.filter((t: any) =>
          (displayId !== 'N/A' && (t.reference?.includes(displayId) || t.description?.includes(displayId) || t.customerId === displayId))
        ).map((t: any) => {
          const matchedReq = paymentReqs.find((r: any) =>
            (r.customerId === t.customerId || (t.reference && t.reference.includes(r.customerId))) &&
            (r.paymentScreenshot || r.screenshotUrl)
          );
          const proofImg = t.paymentScreenshot || t.screenshotUrl || matchedReq?.paymentScreenshot || matchedReq?.screenshotUrl;
          return {
            id: t.id,
            title: t.description || 'Payment Transaction',
            amount: t.amount,
            desc: t.reference || 'Ledger Entry',
            date: new Date(t.date),
            type: t.type === 'CREDIT' ? 'credit' : 'debit',
            proofImg: proofImg,
            rawTxn: t
          };
        });
      })();

      // Filtered transactions when a particular group is scoped
      const recentActivity = selectedGroupScope && selectedGroupScope !== 'ALL'
        ? allRecentActivity.filter((a: any) => matchesGroupScope(a.rawTxn, selectedGroupScope))
        : allRecentActivity;

      // Group-scoped and overall calculations
      const scopedChits = (selectedGroupScope && selectedGroupScope !== 'ALL')
        ? (customer?.chits || []).filter((ch: any) =>
          ch.groupId === selectedGroupScope ||
          ch.groupName === selectedGroupScope ||
          (ch.groupId && ch.groupId.toLowerCase().includes(selectedGroupScope.toLowerCase())) ||
          (ch.groupName && ch.groupName.toLowerCase().includes(selectedGroupScope.toLowerCase()))
        )
        : (customer?.chits || []);

      // Total Paid: scoped vs overall
      const scopedLedgerTotalPaid = recentActivity.filter((a: any) => a.type === 'credit').reduce((s: number, a: any) => s + (Number(a.amount) || 0), 0);
      const overallLedgerTotalPaid = allRecentActivity.filter((a: any) => a.type === 'credit').reduce((s: number, a: any) => s + (Number(a.amount) || 0), 0);
      const displayTotalPaid = (selectedGroupScope && selectedGroupScope !== 'ALL')
        ? scopedLedgerTotalPaid
        : Math.max(Number(customer?.totalPaid || 0), overallLedgerTotalPaid);

      // Total Withdrawn: scoped vs overall
      const scopedLedgerTotalWithdrawn = recentActivity.filter((a: any) => a.type === 'debit').reduce((s: number, a: any) => s + (Number(a.amount) || 0), 0);
      const scopedChitsWithdrawnSum = scopedChits.filter((c: any) => c.isWithdrawn).reduce((s: number, c: any) => s + (Number(c.withdrawnAmount) || 0), 0);
      const displayTotalWithdrawn = (selectedGroupScope && selectedGroupScope !== 'ALL')
        ? Math.max(scopedChitsWithdrawnSum, scopedLedgerTotalWithdrawn)
        : Math.max(
          Number(customer?.withdrawnAmount || 0),
          (customer?.chits || []).filter((c: any) => c.isWithdrawn).reduce((s: number, c: any) => s + (Number(c.withdrawnAmount) || 0), 0),
          allRecentActivity.filter((a: any) => a.type === 'debit').reduce((s: number, a: any) => s + (Number(a.amount) || 0), 0)
        );

      // Schedule-driven KPIs across scoped chits (consistent with CustomerChitScheduleScreen & backend FinancialService)
      const scopedScheduleSummaries: CustomerChitScheduleSummary[] = (() => {
        if (!customer) return [];
        const ledger = JSON.parse(localStorage.getItem('ledgerTransactions') || '[]');
        const allGroups = JSON.parse(localStorage.getItem('mockChitGroups') || '[]');
        return scopedChits.map((ch: any) => {
          const matchedGrp = allGroups.find((g: any) =>
            (ch.groupId && (g.id === ch.groupId || g.code === ch.groupId)) ||
            (ch.groupName && (g.name === ch.groupName || g.id === ch.groupName))
          );
          return buildCustomerChitSchedule({
            customer,
            chit: ch,
            group: matchedGrp,
            ledgerTransactions: ledger,
          });
        });
      })();

      const scopedTotalPayable = scopedScheduleSummaries.reduce((s, r) => s + r.totalDueAmount, 0);
      const scopedSchedulePaid = scopedScheduleSummaries.reduce((s, r) => s + r.totalPaidAmount, 0);
      const scopedTotalOverdue = scopedScheduleSummaries.reduce((s, r) => s + r.totalOverdueAmount, 0);
      const scopedOverdueMonthsCount = scopedScheduleSummaries.reduce((s, r) => s + r.overdueMonthsCount, 0);
      const scopedOverdueBreakdown: Array<{
        summary: CustomerChitScheduleSummary;
        row: DueInstallmentRow;
      }> = scopedScheduleSummaries.flatMap((summary) =>
        summary.schedule
          .filter((r) => r.status === 'OVERDUE' && r.outstandingDue > 0)
          .map((row) => ({ summary, row }))
      );

      // Remaining balance: sum of remainingBalanceDue across all scoped schedules (fallback to legacy if no schedules)
      const scopedPending = (() => {
        if (scopedScheduleSummaries.length > 0) {
          return scopedScheduleSummaries.reduce((sum, r) => sum + r.remainingBalanceDue, 0);
        }
        if (selectedGroupScope && selectedGroupScope !== 'ALL') {
          const totalExpectedDue = scopedChits.reduce((sum: number, ch: any) => sum + Number(ch.monthlyInstallment || 5000) * Number(ch.durationMonths || ch.duration || 20), 0);
          return Math.max(0, totalExpectedDue - scopedLedgerTotalPaid);
        }
        const totalExpectedDueAll = (customer?.chits || []).reduce((sum: number, ch: any) => sum + Number(ch.monthlyInstallment || 5000) * Number(ch.durationMonths || ch.duration || 20), 0);
        return Math.max(0, totalExpectedDueAll - overallLedgerTotalPaid);
      })();


      const displayActiveChitsCount = (selectedGroupScope && selectedGroupScope !== 'ALL')
        ? scopedChits.length
        : displayActiveChits;

      const tabs = [
        { id: 'overview', name: 'Overview' },
        { id: 'chits', name: 'Chit Groups' },
        { id: 'passbook', name: 'Digital Passbook' },
        { id: 'payments', name: 'Payments' },
      ];

      return (
        <div className="flex flex-col lg:flex-row gap-6 pb-10 w-full min-w-0">
          {/* Left Sidebar - Profile Summary */}
          <div className="w-full lg:w-72 xl:w-80 shrink-0 space-y-6">
            <div className="bg-white rounded-xl shadow-sm border border-neutral-200 overflow-hidden">
              {/* Cover Photo / Top Accent */}
              <div className="h-24 bg-gradient-to-r from-primary-900 to-primary-700"></div>

              <div className="px-6 pb-6 relative">
                {/* Avatar */}
                <div className="w-24 h-24 bg-white rounded-xl shadow-md border-4 border-white flex items-center justify-center -mt-12 mb-4">
                  <User className="w-12 h-12 text-primary-200" />
                </div>

                <div className="mb-2">
                  <div className="flex items-center gap-2 mb-1 flex-wrap">
                    <h2 className="text-xl font-bold text-neutral-900">{displayName}</h2>
                    <button
                      type="button"
                      onClick={() => {
                        setEditNameInput(displayName);
                        setIsEditNameModalOpen(true);
                      }}
                      className="p-1 text-slate-400 hover:text-blue-600 rounded-lg hover:bg-slate-100 transition-colors cursor-pointer"
                      title="Edit Customer Name"
                    >
                      <Edit2 className="w-4 h-4" />
                    </button>
                    {customer?.status === 'INACTIVE' || customer?.status === 'DEACTIVATED' ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-bold bg-danger/10 text-danger border border-danger/20">
                        <UserX className="w-3.5 h-3.5 text-danger" />
                        Deactivated
                      </span>
                    ) : (customer?.status === 'PENDING_APPROVAL' || customer?.status === 'PENDING') ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-bold bg-amber-100 text-amber-900 border border-amber-300">
                        <Clock className="w-3.5 h-3.5 text-amber-700" />
                        Pending Approval
                      </span>
                    ) : (
                      <CheckCircle2 className="w-5 h-5 text-success" />
                    )}
                  </div>
                  {nameUpdateSuccess && (
                    <div className="mb-2 p-2 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-lg text-xs font-bold flex items-center gap-1.5 animate-in fade-in">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      <span>{nameUpdateSuccess}</span>
                    </div>
                  )}
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="text-sm font-medium text-primary-900 bg-primary-50 inline-flex px-2 py-0.5 rounded">
                      {displayId}
                    </p>
                    {customer?.status === 'INACTIVE' || customer?.status === 'DEACTIVATED' ? (
                      <span className="text-[11px] font-semibold text-danger bg-danger/5 border border-danger/20 px-2 py-0.5 rounded">
                        App Access Restricted
                      </span>
                    ) : (customer?.status === 'PENDING_APPROVAL' || customer?.status === 'PENDING') ? (
                      <span className="text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-300 px-2 py-0.5 rounded">
                        Awaiting Admin Approval
                      </span>
                    ) : (
                      <span className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
                        App Active
                      </span>
                    )}
                  </div>
                </div>

                {/* Pending Approval Action Banner */}
                {(customer?.status === 'PENDING_APPROVAL' || customer?.status === 'PENDING') && (
                  <div className="mt-3 p-3 bg-amber-50 border border-amber-300 rounded-xl text-xs text-amber-900 space-y-2.5">
                    <div className="flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
                      <div>
                        <p className="font-bold">Approval Required</p>
                        <p className="text-[11px] text-amber-800 leading-tight">Credentials are locked until approved. Click below to activate this member account.</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={handleApproveAccount}
                      disabled={statusActionLoading}
                      className="w-full py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-bold text-xs flex items-center justify-center gap-1.5 shadow-xs cursor-pointer active:scale-95 transition-all"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>{statusActionLoading ? 'Approving...' : '✓ Approve & Activate Account'}</span>
                    </button>
                  </div>
                )}

                {/* Warning banner if deactivated */}
                {(customer?.status === 'INACTIVE' || customer?.status === 'DEACTIVATED') && (
                  <div className="mt-3 p-2.5 bg-danger/10 border border-danger/30 rounded-lg text-xs text-danger flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-bold">Account Deactivated</p>
                      <p className="text-[11px] text-danger/80">Customer cannot login or raise payment requests from the customer app.</p>
                    </div>
                  </div>
                )}
              </div>

              <div className="border-t border-neutral-100 px-6 py-5 bg-neutral-50/50 space-y-4">
                <h3 className="text-xs font-bold text-neutral-500 uppercase tracking-wider mb-2">Contact Info</h3>
                <div className="flex items-start gap-3">
                  <Phone className="w-4 h-4 text-neutral-400 mt-0.5" />
                  <div className="text-sm text-neutral-700">{displayPhone}</div>
                </div>
                <div className="flex items-start gap-3">
                  <Mail className="w-4 h-4 text-neutral-400 mt-0.5" />
                  <div className="text-sm text-neutral-700">{displayEmail}</div>
                </div>
                <div className="flex items-start gap-3">
                  <MapPin className="w-4 h-4 text-neutral-400 mt-0.5" />
                  <div className="text-sm text-neutral-700 leading-relaxed">{displayAddress}</div>
                </div>
              </div>

              <div className="border-t border-neutral-100 px-6 py-5 bg-neutral-50/50 space-y-4">
                <h3 className="text-xs font-bold text-neutral-500 uppercase tracking-wider mb-2">Account Info</h3>
                <div className="flex justify-between items-center text-sm">
                  <span className="text-neutral-500 flex items-center gap-2"><Building className="w-4 h-4" /> Branch</span>
                  <span className="font-medium text-neutral-900 text-right">{customer?.branch || 'Head Office'}</span>
                </div>
                <div className="flex justify-between items-center text-sm">
                  <span className="text-neutral-500 flex items-center gap-2"><User className="w-4 h-4" /> Agent</span>
                  <span className="font-medium text-neutral-900 text-right">{displayAgent}</span>
                </div>
                <div className="flex justify-between items-center text-sm">
                  <span className="text-neutral-500 flex items-center gap-2"><Calendar className="w-4 h-4" /> Joined</span>
                  <span className="font-medium text-neutral-900 text-right">{renderDateFormatted}</span>
                </div>
              </div>
            </div>

            {/* Designated Receiving Bank Account for UPI/Bank Transfer */}
            {(() => {
              const firstGroupKey = customer?.chits?.[0]?.groupId || customer?.chits?.[0]?.groupName;
              const resolvedBankResult = resolveBankForPayment(displayId, firstGroupKey);
              const currentAssignments = getStoredBankAssignments();
              const customAssignment = currentAssignments.customerAssignments[displayId];

              return (
                <div className="bg-white rounded-xl shadow-sm border border-neutral-200 p-5 space-y-3">
                  <div className="flex items-center justify-between pb-2 border-b border-neutral-100">
                    <h3 className="text-xs font-bold text-neutral-900 uppercase tracking-wider flex items-center gap-1.5">
                      <Landmark className="w-4 h-4 text-primary-700" />
                      Payment Bank Account
                    </h3>
                    <button
                      onClick={() => {
                        setSelectedBankToAssign(customAssignment || 'INHERIT');
                        setIsChangeBankModalOpen(true);
                      }}
                      className="text-xs text-primary-700 hover:text-primary-900 font-bold hover:underline"
                    >
                      Change
                    </button>
                  </div>

                  {bankUpdateMsg && (
                    <div className="text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg p-2 flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5" /> {bankUpdateMsg}
                    </div>
                  )}

                  <div className="bg-amber-50/70 p-3.5 rounded-xl border border-amber-200/80 space-y-2">
                    <div className="flex justify-between items-start">
                      <div>
                        <span className="font-extrabold text-sm text-neutral-900 block">{resolvedBankResult.bank.bankName}</span>
                        <span className="text-[11px] text-neutral-500 font-medium">{resolvedBankResult.bank.accountHolderName}</span>
                      </div>
                      <span className={`text-[9px] font-black uppercase px-2 py-0.5 rounded-full ${resolvedBankResult.scope === 'CUSTOMER' ? 'bg-primary-100 text-primary-900 border border-primary-200' : 'bg-neutral-100 text-neutral-600'
                        }`}>
                        {resolvedBankResult.scope === 'CUSTOMER' ? 'Custom Customer' : 'Group / Default'}
                      </span>
                    </div>

                    <div className="text-xs font-mono space-y-1.5 pt-2 border-t border-amber-200/60">
                      <div className="flex justify-between items-center text-neutral-700">
                        <span className="text-[10px] text-neutral-400 font-sans uppercase font-bold">A/C:</span>
                        <span className="font-bold text-neutral-900">{resolvedBankResult.bank.accountNumber}</span>
                      </div>
                      <div className="flex justify-between items-center text-neutral-700">
                        <span className="text-[10px] text-neutral-400 font-sans uppercase font-bold">IFSC:</span>
                        <span className="font-bold text-neutral-900">{resolvedBankResult.bank.ifscCode}</span>
                      </div>
                      <div className="flex justify-between items-center text-amber-950">
                        <span className="text-[10px] text-amber-800 font-sans uppercase font-bold">UPI ID:</span>
                        <span className="font-bold text-amber-950 truncate max-w-[170px]" title={resolvedBankResult.bank.upiId}>
                          {resolvedBankResult.bank.upiId}
                        </span>
                      </div>
                    </div>
                  </div>
                  <p className="text-[11px] text-neutral-500">
                    Customer uses these bank & UPI details to make payments via UPI or Bank Transfer.
                  </p>
                </div>
              );
            })()}

            {/* KYC Mini Card */}
            <div className="bg-white rounded-xl shadow-sm border border-neutral-200 p-5">
              <h3 className="text-sm font-bold text-neutral-900 mb-4 flex items-center justify-between">
                KYC Status
                <span className="text-xs bg-success-light text-success px-2 py-1 rounded-md font-semibold">Verified</span>
              </h3>
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-sm text-neutral-600">
                    <CreditCard className="w-4 h-4" /> Aadhar
                  </div>
                  <span className="text-sm font-medium text-neutral-900">{displayAadhar}</span>
                </div>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-sm text-neutral-600">
                    <FileText className="w-4 h-4" /> PAN
                  </div>
                  <span className="text-sm font-medium text-neutral-900">{displayPan}</span>
                </div>
              </div>
            </div>
          </div>

          {/* Right Content Area */}
          <div className="flex-1 min-w-0 space-y-6">
            {/* Breadcrumb & Action */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-sm text-neutral-500 bg-white px-5 py-4 rounded-xl shadow-sm border border-neutral-200">
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => {
                    const returnTo = searchParams.get('returnTo');
                    if (returnTo) {
                      navigate(returnTo);
                    } else if (window.history.length > 1) {
                      navigate(-1);
                    } else {
                      navigate('/admin/customers');
                    }
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs border border-slate-200 transition-colors cursor-pointer mr-1"
                  title="Back to previous page"
                >
                  <span>&larr; Back</span>
                </button>
                <Link to="/admin/customers" className="hover:text-primary-900 transition-colors">Customers</Link>
                <span className="mx-1">/</span>
                <span className="text-neutral-900 font-medium">{displayName}</span>
                {selectedGroupScope && selectedGroupScope !== 'ALL' && (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-100 text-amber-900 border border-amber-300">
                    <Layers className="w-3.5 h-3.5 text-amber-700" />
                    <span>Group: {selectedGroupScope}</span>
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                {/* Status Deactivate / Reactivate button */}
                {customer?.status === 'INACTIVE' || customer?.status === 'DEACTIVATED' ? (
                  <button
                    type="button"
                    className="bg-emerald-600 text-white px-3.5 py-1.5 rounded-lg text-xs font-bold hover:bg-emerald-700 transition-colors flex items-center gap-1.5 shadow-xs"
                    onClick={() => setIsStatusConfirmModalOpen(true)}
                  >
                    <UserCheck className="w-3.5 h-3.5" />
                    Reactivate Customer
                  </button>
                ) : (
                  <button
                    type="button"
                    className="bg-danger/10 text-danger border border-danger/30 px-3.5 py-1.5 rounded-lg text-xs font-bold hover:bg-danger hover:text-white transition-colors flex items-center gap-1.5 shadow-xs"
                    onClick={() => setIsStatusConfirmModalOpen(true)}
                  >
                    <UserX className="w-3.5 h-3.5" />
                    Deactivate & Restrict App
                  </button>
                )}

                <button
                  type="button"
                  className="bg-emerald-600 hover:bg-emerald-700 text-white px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors flex items-center gap-1.5 shadow-xs"
                  onClick={() => {
                    if (selectedGroupScope && selectedGroupScope !== 'ALL') {
                      setSelectedChitForPayment(selectedGroupScope);
                      const matchedChit = customer?.chits?.find((c: any) => c.groupId === selectedGroupScope || c.groupName === selectedGroupScope);
                      if (matchedChit?.monthlyInstallment) {
                        setPaymentAmount(String(matchedChit.monthlyInstallment));
                      }
                    }
                    setPaymentReceiptNo('REC-' + Math.floor(100000 + Math.random() * 900000));
                    setIsPaymentModalOpen(true);
                  }}
                  title="Add past or existing offline payment record with custom date and month"
                >
                  <Calendar className="w-3.5 h-3.5" />
                  <span>Add Past / Existing Record</span>
                </button>

                <button
                  className="bg-primary-600 text-white px-4 py-1.5 rounded-lg font-semibold hover:bg-primary-700 transition-colors text-xs sm:text-sm cursor-pointer"
                  onClick={() => {
                    if (selectedGroupScope && selectedGroupScope !== 'ALL') {
                      setSelectedChitForPayment(selectedGroupScope);
                      const matchedChit = customer?.chits?.find((c: any) => c.groupId === selectedGroupScope || c.groupName === selectedGroupScope);
                      if (matchedChit?.monthlyInstallment) {
                        setPaymentAmount(String(matchedChit.monthlyInstallment));
                      }
                    }
                    setPaymentReceiptNo('REC-' + Math.floor(100000 + Math.random() * 900000));
                    setIsPaymentModalOpen(true);
                  }}
                >
                  Receive Payment
                </button>
                <button
                  type="button"
                  onClick={handleDeleteCustomerProfile}
                  className="px-3 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-lg text-xs font-bold transition-colors flex items-center gap-1 cursor-pointer"
                  title="Permanently delete this customer"
                >
                  <UserX className="w-3.5 h-3.5" />
                  <span>Delete</span>
                </button>
              </div>
            </div>

            {/* Payment Success Toast / Banner */}
            {paymentSuccessToast && (
              <div className="p-3.5 bg-emerald-50 border border-emerald-300 text-emerald-900 rounded-xl text-xs font-bold flex items-center gap-2 shadow-xs animate-in fade-in">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>{paymentSuccessToast}</span>
              </div>
            )}

            {/* Status Action Success Banner */}
            {statusActionSuccess && (
              <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-xl text-xs font-semibold flex items-center gap-2 shadow-xs">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>{statusActionSuccess}</span>
              </div>
            )}

            {/* Group Context Switcher / Notice Banner */}
            {customer?.chits && customer.chits.length > 0 && (
              <div className="bg-white rounded-xl shadow-sm border border-neutral-200 p-4 flex flex-col md:flex-row items-start md:items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 bg-amber-50 text-amber-800 rounded-lg shrink-0">
                    <Filter className="w-4 h-4" />
                  </div>
                  <div>
                    <p className="text-xs font-bold text-neutral-800 uppercase tracking-wider">
                      {selectedGroupScope && selectedGroupScope !== 'ALL' ? (
                        <span>Viewing Data For Group: <span className="text-amber-800 font-extrabold">{selectedGroupScope}</span></span>
                      ) : (
                        <span>Viewing <span className="text-primary-900 font-extrabold">Overall Customer Profile</span> (All Groups)</span>
                      )}
                    </p>
                    <p className="text-[11px] text-neutral-500">
                      {selectedGroupScope && selectedGroupScope !== 'ALL'
                        ? `Showing passbook, payments, dues & transactions for ${selectedGroupScope} only to prevent payment confusions.`
                        : 'Showing aggregated summary of all enrollments, passbooks, and total payments across all groups.'}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0 self-stretch md:self-auto">
                  <button
                    onClick={() => {
                      setSelectedGroupScope('ALL');
                      setSearchParams(prev => {
                        const next = new URLSearchParams(prev);
                        next.delete('group');
                        next.delete('chitGroup');
                        next.delete('groupId');
                        return next;
                      }, { replace: true });
                    }}
                    className={cn(
                      "px-3 py-1.5 rounded-lg text-xs font-bold transition-all border",
                      (!selectedGroupScope || selectedGroupScope === 'ALL')
                        ? "bg-primary-900 text-white border-primary-900 shadow-2xs"
                        : "bg-neutral-50 hover:bg-neutral-100 text-neutral-700 border-neutral-200"
                    )}
                  >
                    Overall Profile (All)
                  </button>

                  {customer.chits.map((ch: any) => {
                    const grpId = ch.groupId || ch.groupName;
                    const isSelected = selectedGroupScope === grpId;
                    const realName = resolveRealGroupName(ch);
                    return (
                      <button
                        key={`${grpId}-${ch.ticketNumber || ''}`}
                        onClick={() => {
                          setSelectedGroupScope(grpId);
                          setSearchParams(prev => {
                            const next = new URLSearchParams(prev);
                            next.set('group', grpId);
                            return next;
                          }, { replace: true });
                        }}
                        className={cn(
                          "px-3 py-1.5 rounded-lg text-xs font-bold transition-all border flex items-center gap-1",
                          isSelected
                            ? "bg-amber-600 text-white border-amber-600 shadow-2xs"
                            : "bg-neutral-50 hover:bg-neutral-100 text-neutral-700 border-neutral-200"
                        )}
                      >
                        <span className="font-extrabold">{realName}</span>
                        <span className="text-[10px] opacity-80">(#{ch.ticketNumber || '1'})</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Custom Tabs */}
            <div className="bg-white p-1.5 rounded-xl shadow-sm border border-neutral-200 inline-flex w-full overflow-x-auto scrollbar-none">
              {tabs.map(tab => (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className={cn(
                    "flex-1 px-6 py-2.5 text-sm font-semibold rounded-lg transition-all whitespace-nowrap",
                    activeTab === tab.id
                      ? "bg-primary-50 text-primary-900 shadow-sm"
                      : "text-neutral-500 hover:text-neutral-800 hover:bg-neutral-50"
                  )}
                >
                  {tab.name}
                </button>
              ))}
            </div>

            {activeTab === 'overview' && (
              <div className="space-y-6">
                {/* SUCCESS BANNER FOR DISBURSAL */}
                {disbursalSuccessMsg && (
                  <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 px-5 py-3.5 rounded-xl shadow-sm flex items-center justify-between animate-in fade-in">
                    <div className="flex items-center gap-2.5">
                      <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                      <p className="text-sm font-bold">{disbursalSuccessMsg}</p>
                    </div>
                    <button onClick={() => setDisbursalSuccessMsg(null)} className="text-emerald-700 hover:text-emerald-950 text-xs font-bold">
                      Dismiss
                    </button>
                  </div>
                )}

                {/* KPI Cards */}
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3.5">
                  <div className="bg-white p-5 rounded-xl shadow-sm border border-neutral-200 relative overflow-hidden group">
                    <div className="absolute right-0 top-0 w-20 h-20 bg-gradient-to-bl from-primary-50 to-transparent opacity-50 rounded-bl-full transform group-hover:scale-110 transition-transform duration-500"></div>
                    <div className="flex items-center justify-between mb-3">
                      <div className="p-2 bg-primary-50 text-primary-900 rounded-lg">
                        <Activity className="w-5 h-5" />
                      </div>
                    </div>
                    <p className="text-xs font-bold text-neutral-500 uppercase tracking-wider mb-1">
                      {selectedGroupScope && selectedGroupScope !== 'ALL' ? 'Group Scheme' : 'Active Chits'}
                    </p>
                    <h4 className="text-xl font-bold text-neutral-900">
                      {selectedGroupScope && selectedGroupScope !== 'ALL'
                        ? (scopedChits[0]?.scheme || 'Chit Plan')
                        : displayActiveChitsCount}
                    </h4>
                    {scopedTotalPayable > 0 && (
                      <p className="text-[11px] text-neutral-500 font-semibold mt-1">
                        Payable: {formatCurrency(scopedTotalPayable)}
                      </p>
                    )}
                  </div>

                  <div className="bg-white p-5 rounded-xl shadow-sm border border-neutral-200 relative overflow-hidden group">
                    <div className="absolute right-0 top-0 w-20 h-20 bg-gradient-to-bl from-success-light/50 to-transparent opacity-50 rounded-bl-full transform group-hover:scale-110 transition-transform duration-500"></div>
                    <div className="flex items-center justify-between mb-3">
                      <div className="p-2 bg-success-light text-success rounded-lg">
                        <Wallet className="w-5 h-5" />
                      </div>
                    </div>
                    <p className="text-xs font-bold text-neutral-500 uppercase tracking-wider mb-1">
                      {selectedGroupScope && selectedGroupScope !== 'ALL' ? `${selectedGroupScope} Paid` : 'Total Paid'}
                    </p>
                    <h4 className="text-xl font-bold text-neutral-900">
                      {formatCurrency(scopedSchedulePaid > 0 ? scopedSchedulePaid : displayTotalPaid)}
                    </h4>
                  </div>

                  <div className={cn("bg-white p-5 rounded-xl shadow-sm border relative overflow-hidden group transition-all", scopedPending > 0 ? "border-amber-200" : "border-emerald-200")}>
                    <div className={cn("absolute right-0 top-0 w-20 h-20 bg-gradient-to-bl to-transparent opacity-50 rounded-bl-full transform group-hover:scale-110 transition-transform duration-500", scopedPending > 0 ? "from-amber-100" : "from-emerald-50")}></div>
                    <div className="flex items-center justify-between mb-3">
                      <div className={cn("p-2 rounded-lg", scopedPending > 0 ? "bg-amber-50 text-amber-700" : "bg-emerald-50 text-emerald-600")}>
                        {scopedPending > 0 ? <Clock className="w-5 h-5" /> : <CheckCircle2 className="w-5 h-5" />}
                      </div>
                      {scopedPending > 0 ? (
                        <span className="text-[10px] font-bold bg-amber-50 text-amber-700 px-2 py-0.5 rounded-full border border-amber-200">Remaining</span>
                      ) : (
                        <span className="text-[10px] font-bold bg-emerald-50 text-emerald-700 px-2 py-0.5 rounded-full border border-emerald-200">All Paid</span>
                      )}
                    </div>
                    <p className="text-xs font-bold text-neutral-500 uppercase tracking-wider mb-1">
                      {selectedGroupScope && selectedGroupScope !== 'ALL' ? `${selectedGroupScope} Balance` : 'Remaining Balance'}
                    </p>
                    <h4 className={cn("text-xl font-bold", scopedPending > 0 ? "text-amber-800" : "text-emerald-700")}>
                      {formatCurrency(scopedPending)}
                    </h4>
                  </div>

                  <button
                    type="button"
                    onClick={() => setIsOverdueModalOpen(true)}
                    className={cn(
                      "text-left bg-white p-5 rounded-xl shadow-sm border relative overflow-hidden group transition-all cursor-pointer hover:shadow-md",
                      scopedTotalOverdue > 0 ? "border-rose-300 bg-rose-50/40" : "border-emerald-200"
                    )}
                    title="Click to inspect month-wise overdue breakdown"
                  >
                    <div className="flex items-center justify-between mb-3">
                      <div className={cn("p-2 rounded-lg", scopedTotalOverdue > 0 ? "bg-rose-100 text-rose-700" : "bg-emerald-50 text-emerald-600")}>
                        <AlertCircle className="w-5 h-5" />
                      </div>
                      <span className={cn("text-[10px] font-bold px-2 py-0.5 rounded-full border", scopedTotalOverdue > 0 ? "bg-rose-100 text-rose-800 border-rose-300" : "bg-emerald-50 text-emerald-700 border-emerald-200")}>
                        {scopedOverdueMonthsCount > 0 ? `${scopedOverdueMonthsCount} Mo Overdue` : 'On Track'}
                      </span>
                    </div>
                    <p className="text-xs font-bold text-rose-700 uppercase tracking-wider mb-1">Total Overdue</p>
                    <h4 className={cn("text-xl font-bold", scopedTotalOverdue > 0 ? "text-rose-700" : "text-emerald-700")}>
                      {formatCurrency(scopedTotalOverdue)}
                    </h4>
                    <p className="text-[10px] font-semibold text-rose-600 mt-1 underline">
                      {scopedOverdueMonthsCount > 0 ? 'View month-wise breakdown' : 'No overdue installments'}
                    </p>
                  </button>

                  <div className="bg-white p-5 rounded-xl shadow-sm border border-amber-200 relative overflow-hidden group">
                    <div className="absolute right-0 top-0 w-20 h-20 bg-gradient-to-bl from-amber-50 to-transparent opacity-50 rounded-bl-full transform group-hover:scale-110 transition-transform duration-500"></div>
                    <div className="flex items-center justify-between mb-3">
                      <div className="p-2 bg-amber-50 text-amber-700 rounded-lg">
                        <Award className="w-5 h-5" />
                      </div>
                      {displayTotalWithdrawn > 0 && (
                        <span className="text-[10px] font-bold bg-amber-100 text-amber-800 px-2 py-0.5 rounded-full border border-amber-300">Prize Claimed</span>
                      )}
                    </div>
                    <p className="text-xs font-bold text-amber-700 uppercase tracking-wider mb-1">
                      {selectedGroupScope && selectedGroupScope !== 'ALL' ? `${selectedGroupScope} Withdrawn` : 'Total Withdrawn'}
                    </p>
                    <h4 className="text-xl font-bold text-amber-900">{formatCurrency(displayTotalWithdrawn)}</h4>
                  </div>

                  <div className="bg-white p-5 rounded-xl shadow-sm border border-neutral-200 relative overflow-hidden group">
                    <div className="absolute right-0 top-0 w-20 h-20 bg-gradient-to-bl from-primary-100 to-transparent opacity-50 rounded-bl-full transform group-hover:scale-110 transition-transform duration-500"></div>
                    <div className="flex items-center justify-between mb-3">
                      <div className="p-2 bg-primary-100 text-primary-600 rounded-lg">
                        <Users className="w-5 h-5" />
                      </div>
                    </div>
                    <p className="text-xs font-bold text-neutral-500 uppercase tracking-wider mb-1">Total Referrals</p>
                    <h4 className="text-xl font-bold text-neutral-900">{referralCount}</h4>
                  </div>
                </div>

                {/* Recent Activity Table */}
                <div className="bg-white rounded-xl shadow-sm border border-neutral-200 overflow-hidden">
                  <div className="px-6 py-5 border-b border-neutral-200 flex items-center justify-between">
                    <h3 className="text-lg font-bold text-neutral-900">Recent Activity</h3>
                    <Button variant="secondary" className="!py-1.5 !px-3 !text-xs !rounded-md">View All</Button>
                  </div>

                  {recentActivity.length > 0 ? (
                    <div className="overflow-x-auto">
                      <table className="min-w-full divide-y divide-neutral-200">
                        <thead className="bg-neutral-50/50">
                          <tr>
                            <th className="px-6 py-4 text-left text-xs font-bold text-neutral-500 uppercase tracking-wider">Transaction</th>
                            <th className="px-6 py-4 text-left text-xs font-bold text-neutral-500 uppercase tracking-wider">Date</th>
                            <th className="px-6 py-4 text-left text-xs font-bold text-neutral-500 uppercase tracking-wider">Group</th>
                            <th className="px-6 py-4 text-center text-xs font-bold text-neutral-500 uppercase tracking-wider">Receipt & Proof</th>
                            <th className="px-6 py-4 text-right text-xs font-bold text-neutral-500 uppercase tracking-wider">Amount</th>
                          </tr>
                        </thead>
                        <tbody className="bg-white divide-y divide-neutral-100">
                          {recentActivity.map((act: any, i: number) => (
                            <tr key={i} className="hover:bg-neutral-50/80 transition-colors">
                              <td className="px-6 py-4 whitespace-nowrap">
                                <div className="flex items-center">
                                  <div className={cn("w-9 h-9 rounded-full flex items-center justify-center mr-3 shrink-0", act.type === 'credit' ? 'bg-success-light text-success' : 'bg-danger-light text-danger')}>
                                    {act.type === 'credit' ? <ArrowUpRight className="w-4 h-4" /> : <ArrowDownRight className="w-4 h-4" />}
                                  </div>
                                  <div>
                                    <span className="text-sm font-semibold text-neutral-900 block">{act.title}</span>
                                    {act.id && <span className="text-[10px] text-neutral-400 font-mono">{act.id}</span>}
                                  </div>
                                </div>
                              </td>
                              <td className="px-6 py-4 whitespace-nowrap text-sm text-neutral-500">
                                {formatDate(act.date)}
                              </td>
                              <td className="px-6 py-4 whitespace-nowrap text-sm text-neutral-500">
                                {act.desc}
                              </td>
                              <td className="px-6 py-4 whitespace-nowrap text-center">
                                <div className="flex items-center justify-center gap-1.5">
                                  {act.proofImg && (
                                    <button
                                      onClick={() => setSelectedProofModal({
                                        url: act.proofImg,
                                        title: act.title,
                                        amount: act.amount,
                                        desc: act.desc,
                                        date: act.date
                                      })}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold text-primary-700 bg-primary-50 hover:bg-primary-100 rounded-lg border border-primary-200 shadow-2xs transition-all hover:scale-105"
                                      title="View Customer Proof Screenshot"
                                    >
                                      <Eye className="w-3.5 h-3.5" /> Proof
                                    </button>
                                  )}
                                  <button
                                    onClick={() => handlePrintReceiptSlip(act)}
                                    className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold rounded-lg border shadow-2xs transition-all hover:scale-105 ${(act.title || '').toLowerCase().includes('cash')
                                      ? 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-600'
                                      : 'bg-neutral-50 hover:bg-neutral-100 text-neutral-700 border-neutral-300'
                                      }`}
                                    title="Print Official Payment Receipt"
                                  >
                                    <Printer className="w-3.5 h-3.5" /> Print
                                  </button>
                                </div>
                              </td>
                              <td className={cn("px-6 py-4 whitespace-nowrap text-sm font-bold text-right", act.type === 'credit' ? 'text-success' : 'text-danger')}>
                                {act.type === 'credit' ? '+' : '-'}{formatCurrency(act.amount)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="py-16 flex flex-col items-center justify-center text-center">
                      <div className="w-16 h-16 bg-neutral-50 rounded-full flex items-center justify-center mb-4">
                        <Clock className="w-8 h-8 text-neutral-300" />
                      </div>
                      <h4 className="text-neutral-900 font-bold mb-1">No Activity Yet</h4>
                      <p className="text-sm text-neutral-500 max-w-sm mx-auto">When this customer makes payments or joins groups, their transactions will appear here.</p>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Chit Groups Tab */}
            {activeTab === 'chits' && (
              <div className="bg-white rounded-xl shadow-sm border border-neutral-200 overflow-hidden">
                <div className="px-6 py-5 border-b border-neutral-200 flex justify-between items-center">
                  <div>
                    <h3 className="text-lg font-bold text-neutral-900">
                      {selectedGroupScope && selectedGroupScope !== 'ALL' ? `Chit Group: ${selectedGroupScope}` : 'Active Chit Groups'}
                    </h3>
                    <p className="text-xs text-neutral-500 mt-0.5">
                      {selectedGroupScope && selectedGroupScope !== 'ALL'
                        ? `Displaying enrollment details for ${selectedGroupScope}`
                        : 'Displaying all enrolled chit groups for this customer'}
                    </p>
                  </div>
                  {selectedGroupScope && selectedGroupScope !== 'ALL' && (
                    <button
                      onClick={() => {
                        setSelectedGroupScope('ALL');
                        setSearchParams(prev => {
                          const next = new URLSearchParams(prev);
                          next.delete('group');
                          next.delete('chitGroup');
                          next.delete('groupId');
                          return next;
                        }, { replace: true });
                      }}
                      className="text-xs font-bold text-primary-700 hover:text-primary-900 bg-primary-50 px-3 py-1.5 rounded-lg border border-primary-200"
                    >
                      Show All Groups
                    </button>
                  )}
                </div>

                {scopedChits.length > 0 ? (
                  <div className="p-6 grid grid-cols-1 gap-4">
                    {scopedChits.map((chit: any, i: number) => (
                      <div key={i} className="flex flex-col md:flex-row justify-between items-center bg-slate-50 border border-slate-200 rounded-xl p-5 shadow-sm">
                        <div className="flex items-center mb-4 md:mb-0">
                          <div className="w-12 h-12 bg-primary-100 text-primary-700 rounded-xl flex items-center justify-center mr-4 shrink-0">
                            <Layers className="w-6 h-6" />
                          </div>
                          <div>
                            <h4 className="text-xl font-black text-slate-900 tracking-tight">{resolveRealGroupName(chit)}</h4>
                            <div className="flex items-center flex-wrap gap-2 mt-0.5">
                              <span className="text-xs font-semibold text-slate-500 font-mono">Code: {chit.groupId}</span>
                              {(chit.chitId || chit.id) && (
                                <>
                                  <span className="text-slate-300">•</span>
                                  <span className="text-[11px] font-mono font-bold text-slate-700 bg-slate-100 px-2 py-0.5 rounded border border-slate-200">
                                    Chit ID: {chit.chitId || chit.id}
                                  </span>
                                </>
                              )}
                              <span className="text-slate-300">•</span>
                              <span className="text-xs font-bold text-amber-700 bg-amber-50 px-2 py-0.5 rounded-full border border-amber-200">{chit.scheme}</span>
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-col md:flex-row items-center gap-6">
                          <div className="text-center md:text-right">
                            <p className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-1">Ticket / Joined</p>
                            <p className="text-sm font-semibold text-slate-700">#{chit.ticketNumber} • {formatChitDate(chit.joinedAt || chit.joiningDate)}</p>
                          </div>

                          <div className="text-center md:text-right">
                            <p className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-1">Chit Value</p>
                            <p className="text-lg font-black text-amber-600">{formatCurrency(chit.chitValue || chit.amount || 0)}</p>
                          </div>

                          {(() => {
                            const wReqs = JSON.parse(localStorage.getItem('withdrawalRequests') || '[]');
                            const hasWReq = wReqs.some((r: any) =>
                              (r.customerId === displayId || r.customerId === customer?.customerCode) &&
                              r.groupId === chit.groupId &&
                              r.status === 'PENDING_ADMIN_DISBURSAL'
                            );

                            if (chit.isWithdrawn) {
                              return (
                                <div className="flex flex-col md:flex-row items-center gap-4">
                                  <div className="text-center md:text-right">
                                    <p className="text-xs font-bold text-success uppercase tracking-wider mb-1">
                                      Prize Disbursed {(chit.disbursedMonth || chit.withdrawnMonth) ? `(M${chit.disbursedMonth || chit.withdrawnMonth})` : ''}
                                    </p>
                                    <p className="text-lg font-black text-success">{formatCurrency(chit.withdrawnAmount || 0)}</p>
                                    {chit.withdrawnAt && (
                                      <p className="text-[11px] text-neutral-400 font-medium">{formatChitDate(chit.withdrawnAt)}</p>
                                    )}
                                  </div>
                                  <div className="flex flex-col items-center gap-2">
                                    <span className="px-3 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider border bg-emerald-100 text-emerald-800 border-emerald-300">
                                      Disbursed
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => openWithdrawModal(chit)}
                                      className="text-xs px-3 py-1.5 rounded-lg font-bold bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 transition-all shadow-2xs flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                                      title="Edit prize disbursal amount, month & date for past/present customer"
                                    >
                                      <Pencil className="w-3.5 h-3.5 text-amber-700" />
                                      <span>Edit Prize / Month</span>
                                    </button>
                                    <Link
                                      to={`/admin/customers/${displayId}/schedule?group=${encodeURIComponent(chit.groupId)}${chit.ticketNumber ? `&ticket=${encodeURIComponent(String(chit.ticketNumber).replace(/^#+/, ''))}` : ''}${(chit.chitId || chit.id) ? `&chitId=${encodeURIComponent(String(chit.chitId || chit.id))}` : ''}&returnTo=${encodeURIComponent(`/admin/customers/${displayId}${selectedGroupScope && selectedGroupScope !== 'ALL' ? `?group=${encodeURIComponent(selectedGroupScope)}` : ''}`)}`}
                                      className="text-xs px-3 py-1.5 rounded-lg font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 transition-all flex items-center gap-1.5 whitespace-nowrap"
                                    >
                                      <Calendar className="w-3.5 h-3.5 text-slate-500" />
                                      <span>Due Chart & Schedule</span>
                                    </Link>
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteSingleChit(chit)}
                                      className="text-xs px-3 py-1.5 rounded-lg font-bold text-rose-600 hover:text-rose-800 bg-rose-50 hover:bg-rose-100 border border-rose-200 transition-all flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                                      title={`Delete Chit ${chit.chitId || chit.id || chit.groupId}`}
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                      <span>Delete Chit</span>
                                    </button>
                                  </div>
                                </div>
                              );
                            }

                                  const chitVal = Number(chit.chitValue || chit.amount || 100000);
                                  const isFixedScheme = String(chit.scheme || chit.groupId || '').toLowerCase().includes('fix');
                                  const fixedDetails = isFixedScheme ? calculateFixedPlanSchedule(chitVal, 20) : null;
                                  const eligible = isFixedScheme ? (fixedDetails?.minPayout || Math.round(chitVal * 0.70)) : Math.round(chitVal * 0.95);

                                  return (
                                  <div className="flex flex-col md:flex-row items-center gap-4">
                                    <div className="text-center md:text-right">
                                      <p className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-1">Eligible Withdraw</p>
                                      <p className="text-lg font-black text-primary-600">
                                        {formatCurrency(eligible)}
                                      </p>
                                      <p className="text-[10px] text-slate-400">{isFixedScheme ? 'M2-M8 Base Payout (70%)' : '95% Standard Prize'}</p>
                                    </div>

                                    <div className="flex flex-col items-center gap-2">
                                      {hasWReq ? (
                                        <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider border bg-amber-100 text-amber-800 border-amber-300 animate-pulse">
                                          Customer Requested
                                        </span>
                                      ) : (
                                        <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider border bg-green-100 text-green-700 border-green-200">
                                          Eligible
                                        </span>
                                      )}

                                      <button
                                        onClick={() => openWithdrawModal(chit)}
                                        className={cn(
                                          "text-xs px-3.5 py-1.5 rounded-lg font-bold transition-all shadow-sm flex items-center gap-1.5 whitespace-nowrap",
                                          hasWReq
                                            ? "bg-amber-600 hover:bg-amber-700 text-white"
                                            : "bg-primary-600 hover:bg-primary-700 text-white"
                                        )}
                                      >
                                        <Award className="w-3.5 h-3.5" />
                                        {hasWReq ? 'Process Requested Disbursal' : 'Withdraw / Disburse Prize'}
                                      </button>

                                      <Link
                                        to={`/admin/customers/${displayId}/schedule?group=${encodeURIComponent(chit.groupId)}${chit.ticketNumber ? `&ticket=${encodeURIComponent(String(chit.ticketNumber).replace(/^#+/, ''))}` : ''}${(chit.chitId || chit.id) ? `&chitId=${encodeURIComponent(String(chit.chitId || chit.id))}` : ''}&returnTo=${encodeURIComponent(`/admin/customers/${displayId}${selectedGroupScope && selectedGroupScope !== 'ALL' ? `?group=${encodeURIComponent(selectedGroupScope)}` : ''}`)}`}
                                        className="text-xs px-3 py-1.5 rounded-lg font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 transition-all flex items-center gap-1.5 whitespace-nowrap"
                                        title="View autocalculated 20-month due schedule, due date, paid on, and payment status"
                                      >
                                        <Calendar className="w-3.5 h-3.5 text-slate-500" />
                                        <span>Due Chart & Schedule</span>
                                      </Link>

                                      <button
                                        type="button"
                                        onClick={() => handleDeleteSingleChit(chit)}
                                        className="text-xs px-3 py-1.5 rounded-lg font-bold text-rose-600 hover:text-rose-800 bg-rose-50 hover:bg-rose-100 border border-rose-200 transition-all flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                                        title={`Delete Chit ${chit.chitId || chit.id || chit.groupId}`}
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                        <span>Delete Chit</span>
                                      </button>
                                    </div>
                                  </div>
                                  );
                      })()}
                                </div>
                  </div>
                ))}
                      </div>
                    ) : (
                    <div className="py-16 flex flex-col items-center justify-center text-center">
                      <div className="w-16 h-16 bg-neutral-50 rounded-full flex items-center justify-center mb-4">
                        <Layers className="w-8 h-8 text-neutral-300" />
                      </div>
                      <h4 className="text-neutral-900 font-bold mb-1">No Chit Groups Found</h4>
                      <p className="text-sm text-neutral-500 max-w-sm mx-auto">
                        {selectedGroupScope && selectedGroupScope !== 'ALL'
                          ? `No enrollment found matching group "${selectedGroupScope}".`
                          : 'This customer is not currently mapped to any chit groups.'}
                      </p>
                    </div>
            )}
                  </div>
                )}

                {/* Payments Tab */}
                {activeTab === 'payments' && (
                  <div className="bg-white rounded-xl shadow-sm border border-neutral-200 overflow-hidden">
                    <div className="p-6 border-b border-neutral-200 flex justify-between items-center">
                      <div>
                        <h3 className="text-lg font-bold text-neutral-900">
                          {selectedGroupScope && selectedGroupScope !== 'ALL' ? `Payment History (${selectedGroupScope})` : 'Payment History'}
                        </h3>
                        <p className="text-xs text-neutral-500 mt-0.5">
                          {selectedGroupScope && selectedGroupScope !== 'ALL'
                            ? `Showing verified receipts and payments for group ${selectedGroupScope} only.`
                            : 'Showing verified payments across all groups.'}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <button
                          type="button"
                          onClick={() => {
                            if (selectedGroupScope && selectedGroupScope !== 'ALL') {
                              setSelectedChitForPayment(selectedGroupScope);
                              const matchedChit = customer?.chits?.find((c: any) => c.groupId === selectedGroupScope || c.groupName === selectedGroupScope);
                              if (matchedChit?.monthlyInstallment) {
                                setPaymentAmount(String(matchedChit.monthlyInstallment));
                              }
                            }
                            setPaymentReceiptNo('REC-' + Math.floor(100000 + Math.random() * 900000));
                            setIsPaymentModalOpen(true);
                          }}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold shadow-xs transition-colors"
                          title="Choose payment date and month to record past offline payments"
                        >
                          <Calendar className="w-3.5 h-3.5" />
                          + Add Past / Existing Record
                        </button>
                        {selectedGroupScope && selectedGroupScope !== 'ALL' && (
                          <button
                            onClick={() => {
                              setSelectedGroupScope('ALL');
                              setSearchParams(prev => {
                                const next = new URLSearchParams(prev);
                                next.delete('group');
                                next.delete('chitGroup');
                                next.delete('groupId');
                                return next;
                              }, { replace: true });
                            }}
                            className="text-xs font-bold text-primary-700 hover:text-primary-900 bg-primary-50 px-3 py-1.5 rounded-lg border border-primary-200"
                          >
                            View All Groups History
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left min-w-full">
                        <thead className="bg-neutral-50 text-xs font-bold text-neutral-500 uppercase tracking-wider border-b border-neutral-200">
                          <tr>
                            <th className="p-4">Receipt ID</th>
                            <th
                              className="p-4 cursor-pointer hover:bg-neutral-100 transition-colors select-none"
                              onClick={() => setPaymentSortOrder(prev => prev === 'DESC' ? 'ASC' : 'DESC')}
                              title="Click to toggle Date sorting (Newest / Oldest)"
                            >
                              <div className="flex items-center gap-1.5">
                                <span>Date</span>
                                <span className="text-[10px] text-primary-700 bg-primary-100 px-1.5 py-0.5 rounded font-black tracking-wider">
                                  {paymentSortOrder === 'DESC' ? '↓ Newest' : '↑ Oldest'}
                                </span>
                              </div>
                            </th>
                            <th className="p-4">Group / Reference</th>
                            <th className="p-4">Description</th>
                            <th className="p-4 text-center">Receipt</th>
                            <th className="p-4 text-right">Amount</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-neutral-100 bg-white">
                          {(() => {
                            const ledger = JSON.parse(localStorage.getItem('ledgerTransactions') || '[]');
                            let customerTxns = ledger.filter((t: any) =>
                              t.reference?.includes(displayId) || t.description?.includes(displayId) || t.customerId === displayId
                            ).sort((a: any, b: any) => {
                              const timeA = new Date(a.date).getTime() || 0;
                              const timeB = new Date(b.date).getTime() || 0;
                              return paymentSortOrder === 'DESC' ? timeB - timeA : timeA - timeB;
                            });

                            if (selectedGroupScope && selectedGroupScope !== 'ALL') {
                              customerTxns = customerTxns.filter((t: any) => matchesGroupScope(t, selectedGroupScope));
                            }

                            if (customerTxns.length === 0) {
                              return (
                                <tr>
                                  <td colSpan={6} className="py-12 text-center text-neutral-400">
                                    <Wallet className="w-8 h-8 mx-auto mb-3 text-neutral-300" />
                                    <p>
                                      {selectedGroupScope && selectedGroupScope !== 'ALL'
                                        ? `No payments recorded for group "${selectedGroupScope}".`
                                        : 'No payments recorded for this customer.'}
                                    </p>
                                  </td>
                                </tr>
                              );
                            }

                            return customerTxns.map((t: any, idx: number) => {
                              const isCash = (t.description || '').toLowerCase().includes('cash');
                              return (
                                <tr key={idx} className="hover:bg-neutral-50 transition-colors">
                                  <td className="p-4 font-bold text-primary-900 font-mono">{t.id}</td>
                                  <td className="p-4 text-sm text-neutral-600">{new Date(t.date).toLocaleDateString('en-GB')}</td>
                                  <td className="p-4 text-sm font-bold text-neutral-800">{t.reference}</td>
                                  <td className="p-4 text-sm text-neutral-600">
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <span>{t.description}</span>
                                      {isCash && (
                                        <span className="px-1.5 py-0.5 rounded text-[9px] font-black bg-emerald-100 text-emerald-800 uppercase tracking-wider">
                                          CASH
                                        </span>
                                      )}
                                    </div>
                                  </td>
                                  <td className="p-4 text-center whitespace-nowrap">
                                    <div className="flex items-center justify-center gap-1.5">
                                      {t.paymentScreenshot && (
                                        <button
                                          onClick={() => setSelectedProofModal({
                                            url: t.paymentScreenshot,
                                            title: t.description,
                                            amount: t.amount,
                                            desc: t.reference,
                                            date: t.date
                                          })}
                                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold text-primary-700 bg-primary-50 hover:bg-primary-100 rounded-lg border border-primary-200 shadow-2xs transition-all hover:scale-105"
                                          title="View Customer Proof Screenshot"
                                        >
                                          <Eye className="w-3.5 h-3.5" /> Proof
                                        </button>
                                      )}
                                      <button
                                        onClick={() => handlePrintReceiptSlip(t)}
                                        className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold rounded-lg border shadow-2xs transition-all hover:scale-105 ${isCash
                                          ? 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-600'
                                          : 'bg-neutral-50 hover:bg-neutral-100 text-neutral-700 border-neutral-300'
                                          }`}
                                        title="Print Official Payment Receipt Voucher"
                                      >
                                        <Printer className="w-3.5 h-3.5" /> Print
                                      </button>
                                      <button
                                        onClick={() => handleOpenEditTxn(t)}
                                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg shadow-2xs transition-all hover:scale-105"
                                        title="Edit payment amount / details"
                                      >
                                        <Pencil className="w-3.5 h-3.5 text-slate-600" /> Edit
                                      </button>
                                      <button
                                        onClick={() => handleDeleteTxn(t)}
                                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold text-rose-600 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg shadow-2xs transition-all hover:scale-105 cursor-pointer"
                                        title="Delete this individual payment receipt"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" /> Delete
                                      </button>
                                    </div>
                                  </td>
                                  <td className={`p-4 text-sm font-bold text-right whitespace-nowrap tabular-nums ${t.type === 'CREDIT' ? 'text-success' : 'text-danger'}`}>
                                    {t.type === 'CREDIT' ? '+' : '-'}{formatCurrency(t.amount)}
                                  </td>
                                </tr>
                              );
                            });
                          })()}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {/* Passbook Tab */}
                {activeTab === 'passbook' && (
                  <div className="bg-white rounded-xl shadow-sm border border-neutral-200 overflow-hidden">
                    <div className="p-6 border-b border-neutral-200 bg-primary-900 text-white rounded-t-xl flex justify-between items-center">
                      <div>
                        <h3 className="text-xl font-bold">
                          {selectedGroupScope && selectedGroupScope !== 'ALL' ? `Digital Passbook (${selectedGroupScope})` : 'Digital Passbook'}
                        </h3>
                        <p className="text-primary-200 text-sm opacity-90 mt-1">
                          {selectedGroupScope && selectedGroupScope !== 'ALL'
                            ? `Official statement of account for group ${selectedGroupScope}`
                            : 'Official statement of account (Overall)'}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="text-sm text-primary-200 mb-1">Current Balance</p>
                        <p className="text-2xl font-bold text-white whitespace-nowrap tabular-nums">{formatCurrency(displayTotalPaid - scopedPending)}</p>
                      </div>
                    </div>

                    <div className="overflow-x-auto w-full">
                      <table className="w-full text-left border-collapse min-w-[760px]">
                        <thead className="bg-neutral-100/80 text-xs font-bold text-neutral-500 uppercase tracking-wider border-b border-neutral-200">
                          <tr>
                            <th
                              className="p-4 border-r border-neutral-200 whitespace-nowrap cursor-pointer hover:bg-neutral-200/60 select-none transition-colors"
                              onClick={() => setPassbookSortOrder(prev => prev === 'ASC' ? 'DESC' : 'ASC')}
                              title="Click to toggle Date sort order"
                            >
                              <div className="flex items-center gap-1.5">
                                <span>Date</span>
                                <span className="text-[10px] text-amber-800 bg-amber-100 px-1.5 py-0.5 rounded font-black tracking-wider">
                                  {passbookSortOrder === 'ASC' ? '↑ Oldest (Chrono)' : '↓ Newest'}
                                </span>
                              </div>
                            </th>
                            <th className="p-4 border-r border-neutral-200 min-w-[200px]">Particulars</th>
                            <th className="p-4 border-r border-neutral-200 whitespace-nowrap">Ref / Txn ID</th>
                            <th className="p-4 border-r border-neutral-200 text-right whitespace-nowrap">Debit (-)</th>
                            <th className="p-4 border-r border-neutral-200 text-right whitespace-nowrap">Credit (+)</th>
                            <th className="p-4 border-r border-neutral-200 text-right whitespace-nowrap">Balance</th>
                            <th className="p-4 text-center whitespace-nowrap">Receipt / Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-neutral-100 bg-white">
                          {(() => {
                            const ledger = JSON.parse(localStorage.getItem('ledgerTransactions') || '[]');
                            let customerTxns = ledger.filter((t: any) =>
                              t.reference?.includes(displayId) || t.description?.includes(displayId) || t.customerId === displayId
                            );

                            if (selectedGroupScope && selectedGroupScope !== 'ALL') {
                              customerTxns = customerTxns.filter((t: any) => matchesGroupScope(t, selectedGroupScope));
                            }

                            if (customerTxns.length === 0) {
                              return (
                                <tr>
                                  <td colSpan={7} className="py-16 text-center text-neutral-400">
                                    <BookOpen className="w-10 h-10 mx-auto mb-3 text-neutral-300" />
                                    <p className="font-medium text-neutral-500">
                                      {selectedGroupScope && selectedGroupScope !== 'ALL'
                                        ? `No passbook entries recorded for group "${selectedGroupScope}".`
                                        : 'No transactions recorded yet.'}
                                    </p>
                                  </td>
                                </tr>
                              );
                            }

                            // Sort chronologically from oldest to newest to compute running balance accurately
                            const chronoSorted = [...customerTxns].sort(
                              (a: any, b: any) => (new Date(a.date).getTime() || 0) - (new Date(b.date).getTime() || 0)
                            );

                            let runningBalance = 0;
                            const withBalances = chronoSorted.map((t: any) => {
                              if (t.type === 'CREDIT') {
                                runningBalance += Number(t.amount) || 0;
                              } else {
                                runningBalance -= Number(t.amount) || 0;
                              }
                              return {
                                ...t,
                                calculatedBalance: runningBalance
                              };
                            });

                            // Order by user selection: either chronological (oldest first) or reverse chronological (newest first)
                            const displayTxns = passbookSortOrder === 'DESC' ? [...withBalances].reverse() : withBalances;

                            return displayTxns.map((t: any, idx: number) => {
                              const isCash = (t.description || '').toLowerCase().includes('cash');

                              return (
                                <tr key={idx} className="hover:bg-neutral-50/80 transition-colors">
                                  <td className="p-4 text-sm font-medium text-neutral-600 border-r border-neutral-100 whitespace-nowrap">
                                    {new Date(t.date).toLocaleDateString('en-GB')}
                                  </td>
                                  <td className="p-4 text-sm text-neutral-800 font-medium border-r border-neutral-100">
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <span>{t.description}</span>
                                      {isCash && (
                                        <span className="px-1.5 py-0.5 rounded text-[9px] font-black bg-emerald-100 text-emerald-800 uppercase tracking-wider">
                                          CASH
                                        </span>
                                      )}
                                    </div>
                                  </td>
                                  <td className="p-4 text-xs font-mono text-neutral-600 border-r border-neutral-100 whitespace-nowrap">
                                    {t.id}
                                  </td>
                                  <td className="p-4 text-sm font-medium text-danger text-right border-r border-neutral-100 whitespace-nowrap tabular-nums">
                                    {t.type === 'DEBIT' ? formatCurrency(t.amount) : '-'}
                                  </td>
                                  <td className="p-4 text-sm font-medium text-success text-right border-r border-neutral-100 whitespace-nowrap tabular-nums">
                                    {t.type === 'CREDIT' ? formatCurrency(t.amount) : '-'}
                                  </td>
                                  <td className="p-4 text-sm font-bold text-right bg-neutral-50/30 border-r border-neutral-100 whitespace-nowrap tabular-nums">
                                    <span className={t.calculatedBalance < 0 ? 'text-danger inline-block whitespace-nowrap' : 'text-primary-900 inline-block whitespace-nowrap'}>
                                      {formatCurrency(t.calculatedBalance)}
                                    </span>
                                  </td>
                                  <td className="p-4 text-center whitespace-nowrap">
                                    <div className="flex items-center justify-center gap-1.5">
                                      {t.type === 'CREDIT' ? (
                                        <button
                                          onClick={() => handlePrintReceiptSlip(t)}
                                          className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold rounded-lg border shadow-2xs transition-all hover:scale-105 ${isCash
                                            ? 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-600'
                                            : 'bg-neutral-50 hover:bg-neutral-100 text-neutral-700 border-neutral-300'
                                            }`}
                                          title="Print Payment Receipt"
                                        >
                                          <Printer className="w-3 h-3" /> Print
                                        </button>
                                      ) : (
                                        <span className="text-neutral-300 text-xs px-2">—</span>
                                      )}
                                      <button
                                        onClick={() => handleOpenEditTxn(t)}
                                        className="inline-flex items-center gap-1 px-2 py-1 text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg shadow-2xs transition-all hover:scale-105"
                                        title="Edit payment amount / details"
                                      >
                                        <Pencil className="w-3 h-3 text-slate-600" /> Edit
                                      </button>
                                    </div>
                                  </td>
                                </tr>
                              );
                            });
                          })()}
                        </tbody>
                      </table>
                    </div>
                    <div className="p-4 border-t border-neutral-200 bg-neutral-50 flex justify-between items-center text-sm text-neutral-500">
                      <p>Generated on {generatedTimestamp}</p>
                      <button
                        onClick={handleDownloadPassbook}
                        className="flex items-center text-primary-600 font-bold hover:text-primary-800 transition-colors cursor-pointer hover:underline"
                      >
                        <Download className="w-4 h-4 mr-2" /> Download PDF
                      </button>
                    </div>
                  </div>
                )}

                {/* Tab Placeholder for others */}
                {activeTab !== 'overview' && activeTab !== 'chits' && activeTab !== 'payments' && activeTab !== 'passbook' && (
                  <div className="bg-white rounded-xl shadow-sm border border-neutral-200 flex flex-col items-center justify-center p-16 text-center text-neutral-500 min-h-[400px]">
                    <Wallet className="w-16 h-16 mb-4 text-neutral-200" />
                    <h3 className="text-xl font-bold text-neutral-900 mb-2">{tabs.find(t => t.id === activeTab)?.name}</h3>
                    <p className="text-sm max-w-md mx-auto leading-relaxed">This module is currently under development. Detailed {tabs.find(t => t.id === activeTab)?.name.toLowerCase()} views will be available in the next release.</p>
                  </div>
                )}
              </div>

      {/* Receive Payment / Past Record Modal */}
            {isPaymentModalOpen && (
              <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-[100] p-4 animate-in fade-in">
                <div className="bg-white rounded-2xl shadow-2xl border border-neutral-200 w-full max-w-lg overflow-hidden animate-in zoom-in-95 duration-200">
                  <div className="px-6 py-4 bg-primary-950 text-white flex justify-between items-center">
                    <div>
                      <h2 className="text-lg font-bold flex items-center gap-2">
                        <Receipt className="w-5 h-5 text-accent" />
                        Record Customer Payment
                      </h2>
                      <p className="text-xs text-primary-200 mt-0.5">
                        Record new collections or backfill existing records with custom payment date & month.
                      </p>
                    </div>
                    <button
                      onClick={() => setIsPaymentModalOpen(false)}
                      className="text-white/70 hover:text-white p-1 rounded-lg hover:bg-white/10 transition-colors"
                    >
                      <X className="w-5 h-5" />
                    </button>
                  </div>

                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      handleReceivePayment();
                    }}
                    data-smart-enter="true"
                    className="p-6 space-y-4 max-h-[80vh] overflow-y-auto"
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      {/* 1. Payment Date */}
                      <div>
                        <label className="block text-xs font-bold uppercase tracking-wider text-neutral-700 mb-1 flex items-center gap-1.5">
                          <Calendar className="w-3.5 h-3.5 text-primary-700" />
                          Payment Date *
                        </label>
                        <input
                          type="date"
                          className="w-full border border-neutral-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-600 bg-white"
                          value={paymentDate}
                          onChange={(e) => setPaymentDate(e.target.value)}
                          required
                        />
                        <span className="text-[10px] text-neutral-500 mt-0.5 block">
                          Choose past date for historical entries.
                        </span>
                      </div>

                      {/* 2. Month / Period Selector */}
                      <div>
                        <label className="block text-xs font-bold uppercase tracking-wider text-neutral-700 mb-1">
                          Chit Month / Period *
                        </label>
                        <select
                          className="w-full border border-neutral-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-600 bg-white"
                          value={paymentMonth}
                          onChange={(e) => setPaymentMonth(e.target.value)}
                        >
                          {Array.from({ length: 20 }, (_, i) => i + 1).map((m) => (
                            <option key={m} value={String(m)}>
                              Month {m} {m === 1 ? '(1st Month / Company)' : ''}
                            </option>
                          ))}
                          <option value="GENERAL">General Advance / Custom</option>
                        </select>
                        <span className="text-[10px] text-neutral-500 mt-0.5 block">
                          Target installment month (1 - 20).
                        </span>
                      </div>
                    </div>

                    {/* 3. Chit Group & Ticket Selection */}
                    <div>
                      <label className="block text-xs font-bold uppercase tracking-wider text-neutral-700 mb-1">
                        Enrolled Chit Plan / Ticket *
                      </label>
                      <select
                        className="w-full border border-neutral-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-600 bg-white font-medium text-slate-800"
                        value={selectedChitForPayment}
                        onChange={(e) => {
                          const chosen = e.target.value;
                          setSelectedChitForPayment(chosen);
                          const chit = (customer?.chits || []).find((c: any, idx: number) => {
                            const chitKey = c.chitId || c.id || `${c.groupId}_${c.ticketNumber || idx}`;
                            return chitKey === chosen || c.id === chosen || c.groupId === chosen;
                          });
                          if (chit && chit.monthlyInstallment) {
                            setPaymentAmount(chit.monthlyInstallment.toString());
                          }
                        }}
                        required
                      >
                        {(customer?.chits || []).map((c: any, idx: number) => {
                          const chitKey = c.chitId || c.id || `${c.groupId}_${c.ticketNumber || idx}`;
                          const dur = Number(c.duration || c.months || 20);
                          const monthly = Number(c.monthlyInstallment || (c.chitValue ? Math.round(c.chitValue / dur) : 5000));
                          return (
                            <option key={chitKey} value={chitKey}>
                              Ticket #{String(c.ticketNumber || (idx + 1)).replace(/^#+/, '')} — {c.groupName || c.groupId} ({c.scheme || 'Regular'} · {formatCurrency(monthly)}/mo)
                            </option>
                          );
                        })}
                        {(!customer?.chits || customer.chits.length === 0) && (
                          <option value="">-- General Account Payment --</option>
                        )}
                      </select>
                      <span className="text-[10px] text-neutral-500 mt-0.5 block">
                        Select the specific ticket and group to credit payment exclusively.
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      {/* 4. Amount */}
                      <div>
                        <label className="block text-xs font-bold uppercase tracking-wider text-neutral-700 mb-1">
                          Amount Paid (₹) *
                        </label>
                        <div className="relative">
                          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400 font-bold text-sm">₹</span>
                          <input
                            type="number"
                            className="w-full border border-neutral-300 rounded-lg pl-8 pr-3 py-2 text-sm font-bold text-neutral-900 focus:outline-none focus:ring-2 focus:ring-primary-600 bg-white"
                            value={paymentAmount}
                            onChange={(e) => setPaymentAmount(e.target.value)}
                            placeholder="e.g. 5000"
                            min="1"
                          />
                        </div>
                      </div>

                      {/* 5. Payment Mode */}
                      <div>
                        <label className="block text-xs font-bold uppercase tracking-wider text-neutral-700 mb-1">
                          Payment Mode *
                        </label>
                        <select
                          className="w-full border border-neutral-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-600 bg-white"
                          value={paymentMode}
                          onChange={(e) => setPaymentMode(e.target.value)}
                        >
                          <option value="Cash">Cash</option>
                          <option value="UPI">UPI / QR Code</option>
                          <option value="Bank Transfer">Bank Transfer (NEFT/RTGS/IMPS)</option>
                          <option value="Cheque">Cheque</option>
                          <option value="Demand Draft">Demand Draft</option>
                        </select>
                      </div>
                    </div>

                    {/* 6. Receipt / Ref Number */}
                    <div>
                      <label className="block text-xs font-bold uppercase tracking-wider text-neutral-700 mb-1">
                        Receipt / Ref Number (Optional)
                      </label>
                      <input
                        type="text"
                        className="w-full border border-neutral-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-600 font-mono text-neutral-800 bg-white"
                        value={paymentReceiptNo}
                        onChange={(e) => setPaymentReceiptNo(e.target.value)}
                        placeholder="e.g. REC-123456 or Physical Receipt Book No."
                      />
                      <span className="text-[10px] text-neutral-500 mt-0.5 block">
                        Leave blank to auto-generate a unique system receipt ID.
                      </span>
                    </div>

                    {/* 7. Notes / Remarks */}
                    <div>
                      <label className="block text-xs font-bold uppercase tracking-wider text-neutral-700 mb-1">
                        Remarks / Notes (Optional)
                      </label>
                      <input
                        type="text"
                        className="w-full border border-neutral-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-600 text-neutral-800 bg-white"
                        value={paymentRemarks}
                        onChange={(e) => setPaymentRemarks(e.target.value)}
                        placeholder="e.g. Existing record added from manual passbook"
                      />
                    </div>

                    <div className="p-3 bg-blue-50 border border-blue-200 rounded-xl text-[11px] text-blue-900 flex items-start gap-2">
                      <CheckCircle2 className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                      <div>
                        <strong>Admin Ledger Entry:</strong> This record will be credited directly to the customer's passbook, ledger history, and verified collection totals for {displayName}.
                      </div>
                    </div>

                    <div className="flex justify-end space-x-3 pt-3 border-t border-neutral-100">
                      <button
                        type="button"
                        className="px-4 py-2 text-sm font-semibold text-neutral-700 hover:bg-neutral-100 rounded-lg transition-colors"
                        onClick={() => setIsPaymentModalOpen(false)}
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        className="px-5 py-2 bg-primary-600 hover:bg-primary-700 text-white rounded-lg text-sm font-bold shadow-md transition-all flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                        disabled={!paymentAmount || Number(paymentAmount) <= 0}
                      >
                        <Check className="w-4 h-4" />
                        Save Payment Record
                      </button>
                    </div>
                  </form>
                </div>
              </div>
            )}

            {/* Disburse Chit Prize / Withdrawal Modal */}
            {isWithdrawModalOpen && selectedChitForWithdraw && (
              <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-[100] p-4 animate-in fade-in">
                <div className="bg-white p-6 rounded-2xl shadow-xl w-full max-w-lg border border-neutral-200">
                  <div className="flex justify-between items-center mb-5 pb-3 border-b border-neutral-100">
                    <div className="flex items-center gap-2.5">
                      <div className="p-2 bg-amber-50 text-amber-700 rounded-xl">
                        <Award className="w-5 h-5" />
                      </div>
                      <div>
                        <h2 className="text-lg font-bold text-neutral-900">Disburse Prize / Withdrawal</h2>
                        <p className="text-xs text-neutral-500">Process outgoing prize payout for this chit group</p>
                      </div>
                    </div>
                    <button
                      onClick={() => setIsWithdrawModalOpen(false)}
                      className="text-neutral-400 hover:text-neutral-700 p-1 rounded-lg"
                    >
                      <X className="w-5 h-5" />
                    </button>
                  </div>

                  <div className="space-y-4">
                    {/* Chit Summary Card */}
                    <div className="bg-amber-50/60 border border-amber-200 rounded-xl p-4">
                      <div className="flex justify-between items-center mb-2">
                        <span className="text-xs font-bold text-amber-800 uppercase tracking-wider">Chit Group</span>
                        <span className="font-bold text-sm text-neutral-900 font-mono">{selectedChitForWithdraw.groupId}</span>
                      </div>
                      <div className="flex justify-between items-center text-xs text-neutral-600 mb-1">
                        <span>Customer Name:</span>
                        <span className="font-semibold text-neutral-900">{displayName} ({displayId})</span>
                      </div>
                      <div className="flex justify-between items-center text-xs text-neutral-600 mb-1">
                        <span>Ticket Number:</span>
                        <span className="font-semibold text-neutral-900">#{selectedChitForWithdraw.ticketNumber || '1'}</span>
                      </div>
                      <div className="flex justify-between items-center text-xs text-neutral-600 border-t border-amber-200/60 pt-2 mt-2">
                        <span className="font-bold">Total Chit Value:</span>
                        <span className="font-extrabold text-amber-900 text-sm">{formatCurrency(selectedChitForWithdraw.chitValue || selectedChitForWithdraw.amount || 100000)}</span>
                      </div>
                    </div>

                    {/* Disbursal Month, Date & Mode */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-xs font-bold text-neutral-700 uppercase tracking-wider mb-1.5">
                          Disbursal Month <span className="text-danger">*</span>
                        </label>
                        <select
                          className="w-full border border-neutral-300 rounded-lg px-3 py-2 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-primary-500 bg-white shadow-xs"
                          value={withdrawMonth}
                          onChange={(e) => handleWithdrawMonthChange(Number(e.target.value))}
                        >
                          {Array.from({ length: Number(selectedChitForWithdraw.durationMonths || selectedChitForWithdraw.duration || selectedChitForWithdraw.months || 20) }, (_, idx) => idx + 1).map((m) => (
                            <option key={m} value={m}>
                              Month {m} {m === 1 ? '(Company / Past)' : ''}
                            </option>
                          ))}
                        </select>
                      </div>

                        <div>
                          <label className="block text-xs font-bold text-neutral-700 uppercase tracking-wider mb-1.5">
                            Disbursal Date
                          </label>
                          <input
                            type="date"
                            className="w-full border border-neutral-300 rounded-lg px-3 py-2 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-primary-500 bg-white shadow-xs"
                            value={withdrawDate}
                            onChange={(e) => setWithdrawDate(e.target.value)}
                          />
                        </div>

                        <div>
                          <label className="block text-xs font-bold text-neutral-700 uppercase tracking-wider mb-1.5">
                            Payout Mode
                          </label>
                          <select
                            className="w-full border border-neutral-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500 bg-white shadow-xs"
                            value={withdrawMode}
                            onChange={(e) => setWithdrawMode(e.target.value)}
                          >
                            <option value="Bank Transfer">Bank Transfer (NEFT/IMPS)</option>
                            <option value="Cheque">Cheque</option>
                            <option value="UPI">UPI / GPay / PhonePe</option>
                            <option value="Cash">Cash</option>
                          </select>
                        </div>
                      </div>

                      {/* Dynamic Month Payout & Post-Disbursal Calculation Box */}
                      {(() => {
                        const chitVal = Number(selectedChitForWithdraw.chitValue || selectedChitForWithdraw.amount || 100000);
                        const duration = Number(selectedChitForWithdraw.durationMonths || selectedChitForWithdraw.duration || selectedChitForWithdraw.months || 20);
                        const postInterestPct = Number(selectedChitForWithdraw.postDrawInterestPct ?? 1);
                        const isFixedScheme = String(selectedChitForWithdraw.scheme || selectedChitForWithdraw.groupId || '').toLowerCase().includes('fix');
                        const fixedSchedule = isFixedScheme ? calculateFixedPlanSchedule(chitVal, duration) : null;
                        const monthRow = fixedSchedule?.schedule.find(r => r.month === withdrawMonth);
                        const nextMonthRow = fixedSchedule?.schedule.find(r => r.month === Math.min(duration, withdrawMonth + 1));
                        const configuredMonthly = Number(selectedChitForWithdraw.monthlyInstallment || 0);
                        const standardInstallment = (isFixedScheme ? nextMonthRow?.due : (configuredMonthly > 0 && selectedChitForWithdraw.useConfiguredInstallment ? configuredMonthly : 0)) || Math.round(chitVal / duration);
                        const postInterestAmt = Math.round(chitVal * (postInterestPct / 100));
                        const postInstallment = standardInstallment + postInterestAmt;
                        const defaultEligible = Math.round(chitVal * (1 - Number(selectedChitForWithdraw.foremanCommissionPct ?? 5) / 100));

                        if (withdrawMonth === 1) {
                          return (
                            <div className="p-3.5 bg-amber-50 border border-amber-300 rounded-xl text-xs text-amber-900 space-y-1">
                              <p className="font-bold flex items-center gap-1.5">
                                <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                                Month 1 is Reserved for Company / Foreman Chit
                              </p>
                              <p className="text-neutral-600 text-[11px] leading-relaxed">
                                Company collects the full chit pool in Month 1 per standard chit norms. Member prize disbursal is eligible starting Month 2.
                              </p>
                            </div>
                          );
                        }

                        return (
                          <div className="p-3.5 bg-blue-50/70 border border-blue-200 rounded-xl space-y-2 text-xs">
                            <div className="flex justify-between items-center">
                              <span className="font-semibold text-blue-900">Available Prize for Month {withdrawMonth}:</span>
                              <span className="font-black text-sm text-blue-950">
                                {formatCurrency(monthRow?.payout || Number(withdrawAmount) || defaultEligible)}
                                {monthRow?.payoutPct && (
                                  <span className="text-[11px] font-semibold text-blue-700 ml-1">
                                    ({(monthRow.payoutPct * 100).toFixed(0)}%)
                                  </span>
                                )}
                              </span>
                            </div>
                            <div className="flex justify-between items-center border-t border-blue-200/60 pt-2 text-neutral-700">
                              <span>Post-Disbursal Monthly Installment:</span>
                              <span className="font-bold text-neutral-900">
                                {formatCurrency(postInstallment)} / mo
                              </span>
                            </div>
                            <p className="text-[11px] text-blue-800 italic leading-snug">
                              *From Month {withdrawMonth + 1} to Month {duration}, member pays {formatCurrency(postInstallment)}/month (₹{standardInstallment.toLocaleString('en-IN')} base + ₹{postInterestAmt.toLocaleString('en-IN')} ({postInterestPct}% fee)).
                            </p>
                          </div>
                        );
                      })()}

                      <div>
                        <label className="block text-xs font-bold text-neutral-700 uppercase tracking-wider mb-1.5">
                          Disbursal Amount (₹) <span className="text-danger">*</span>
                        </label>
                        <input
                          type="number"
                          className="w-full border border-neutral-300 rounded-lg px-3.5 py-2.5 text-sm font-bold text-neutral-900 focus:outline-none focus:ring-2 focus:ring-primary-500 shadow-sm"
                          value={withdrawAmount}
                          onChange={(e) => setWithdrawAmount(e.target.value)}
                          placeholder="e.g. 70000"
                        />
                        <p className="text-[11px] text-neutral-500 mt-1">
                          {withdrawMonth === 1 ? 'Month 1 is Company Chit' : `Auto-calculated according to Month ${withdrawMonth} payout schedule.`}
                        </p>
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-neutral-700 uppercase tracking-wider mb-1.5">
                          UTR / Cheque / Txn Ref No.
                        </label>
                        <input
                          type="text"
                          className="w-full border border-neutral-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500 shadow-sm"
                          value={withdrawRef}
                          onChange={(e) => setWithdrawRef(e.target.value)}
                          placeholder="e.g. UTR129849204"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-neutral-700 uppercase tracking-wider mb-1.5">
                          Remarks / Purpose
                        </label>
                        <input
                          type="text"
                          className="w-full border border-neutral-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500 shadow-sm"
                          value={withdrawNotes}
                          onChange={(e) => setWithdrawNotes(e.target.value)}
                          placeholder="e.g. Month 2 prize money disbursed"
                        />
                      </div>

                      <div className="flex justify-end gap-3 pt-3 border-t border-neutral-100">
                        <button
                          className="px-4 py-2 text-xs font-bold text-neutral-600 hover:bg-neutral-100 rounded-lg transition-colors"
                          onClick={() => setIsWithdrawModalOpen(false)}
                        >
                          Cancel
                        </button>
                        <button
                          className="bg-primary-900 hover:bg-primary-950 text-white px-5 py-2 rounded-lg text-xs font-bold shadow-sm transition-colors flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                          onClick={handleConfirmWithdrawal}
                          disabled={withdrawAmount === '' || isNaN(Number(withdrawAmount)) || Number(withdrawAmount) < 0}
                        >
                          <Award className="w-4 h-4 text-amber-300" />
                          {selectedChitForWithdraw?.isWithdrawn ? 'Save Updated Disbursal' : 'Confirm & Disburse Prize'}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
      )}

                {/* Edit Payment / Transaction Modal */}
                {isEditTxnModalOpen && editingTxn && (
                  <div className="fixed inset-0 bg-black/50 backdrop-blur-xs flex items-center justify-center z-[100] p-4 animate-in fade-in">
                    <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg border border-neutral-200 overflow-hidden">
                      <div className="p-5 border-b border-neutral-100 flex justify-between items-center bg-slate-50">
                        <div className="flex items-center gap-2.5">
                          <div className="p-2 bg-primary-100 text-primary-800 rounded-xl">
                            <Pencil className="w-5 h-5" />
                          </div>
                          <div>
                            <h2 className="text-base font-bold text-neutral-900">Edit Payment / Transaction</h2>
                            <p className="text-xs text-neutral-500">Modify amount, mode, or reference for {displayName}</p>
                          </div>
                        </div>
                        <button
                          onClick={() => setIsEditTxnModalOpen(false)}
                          className="text-neutral-400 hover:text-neutral-700 p-1.5 rounded-lg hover:bg-neutral-200 transition-colors"
                        >
                          <X className="w-5 h-5" />
                        </button>
                      </div>

                      <div className="p-6 space-y-4">
                        {editTxnSuccessMsg && (
                          <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs font-semibold text-emerald-800 flex items-center gap-2">
                            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                            <span>{editTxnSuccessMsg}</span>
                          </div>
                        )}

                        {/* Transaction Meta Card */}
                        <div className="bg-neutral-50 border border-neutral-200/80 rounded-xl p-3.5 space-y-2 text-xs">
                          <div className="flex justify-between items-center">
                            <span className="text-neutral-500">Transaction ID / Ref:</span>
                            <span className="font-mono font-bold text-primary-900">{editingTxn.id}</span>
                          </div>
                          <div className="flex justify-between items-center">
                            <span className="text-neutral-500">Type:</span>
                            <span className={`font-bold px-2 py-0.5 rounded text-[10px] uppercase ${editingTxn.type === 'CREDIT' ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-800'}`}>
                              {editingTxn.type === 'CREDIT' ? 'Credit (Customer Payment)' : 'Debit (Prize Disbursal)'}
                            </span>
                          </div>
                          <div className="flex justify-between items-center">
                            <span className="text-neutral-500">Original Entered Amount:</span>
                            <span className="font-bold text-neutral-800">{formatCurrency(editingTxn.amount)}</span>
                          </div>
                        </div>

                        {/* Editable Amount */}
                        <div>
                          <label className="block text-xs font-bold text-neutral-700 uppercase tracking-wider mb-1.5">
                            Updated Amount (₹) <span className="text-danger">*</span>
                          </label>
                          <div className="relative">
                            <span className="absolute left-3.5 top-1/2 -translate-y-1/2 font-bold text-neutral-400">₹</span>
                            <input
                              type="number"
                              className="w-full pl-8 pr-3.5 py-2.5 border border-neutral-300 rounded-xl text-base font-black text-neutral-900 focus:outline-none focus:ring-2 focus:ring-primary-500 shadow-xs"
                              value={editTxnAmount}
                              onChange={(e) => setEditTxnAmount(e.target.value)}
                              placeholder="e.g. 5500"
                              autoFocus
                            />
                          </div>
                          <p className="text-[11px] text-neutral-500 mt-1">
                            Example: If 5000 was entered by mistake but customer actually paid 5500, enter 5500 here.
                          </p>
                        </div>

                        {/* Mode and Date */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <label className="block text-xs font-bold text-neutral-700 uppercase tracking-wider mb-1.5">
                              Payment Mode
                            </label>
                            <select
                              className="w-full border border-neutral-300 rounded-xl px-3 py-2 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-primary-500 bg-white shadow-xs"
                              value={editTxnMode}
                              onChange={(e) => setEditTxnMode(e.target.value)}
                            >
                              <option value="Cash">Cash</option>
                              <option value="UPI">UPI / GPay / PhonePe</option>
                              <option value="Bank Transfer">Bank Transfer (NEFT/IMPS)</option>
                              <option value="Cheque">Cheque</option>
                            </select>
                          </div>

                          <div>
                            <label className="block text-xs font-bold text-neutral-700 uppercase tracking-wider mb-1.5">
                              Payment Date
                            </label>
                            <input
                              type="date"
                              className="w-full border border-neutral-300 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500 shadow-xs"
                              value={editTxnDate}
                              onChange={(e) => setEditTxnDate(e.target.value)}
                            />
                          </div>
                        </div>

                        {/* Description / Particulars */}
                        <div>
                          <label className="block text-xs font-bold text-neutral-700 uppercase tracking-wider mb-1.5">
                            Particulars / Description
                          </label>
                          <input
                            type="text"
                            className="w-full border border-neutral-300 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500 shadow-xs"
                            value={editTxnDesc}
                            onChange={(e) => setEditTxnDesc(e.target.value)}
                            placeholder="e.g. Installment Payment (Cash)"
                          />
                        </div>

                        <div className="flex justify-end gap-2.5 pt-4 border-t border-neutral-100">
                          <button
                            type="button"
                            className="px-4 py-2 text-xs font-bold text-neutral-600 hover:bg-neutral-100 rounded-xl transition-colors"
                            onClick={() => setIsEditTxnModalOpen(false)}
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            className="px-5 py-2 text-xs font-bold text-white bg-primary-900 hover:bg-primary-950 rounded-xl shadow-sm transition-all flex items-center gap-1.5"
                            onClick={handleSaveEditTxn}
                            disabled={!editTxnAmount || Number(editTxnAmount) <= 0}
                          >
                            <Check className="w-4 h-4" />
                            Save Changes
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* Customer Payment Proof Screenshot Viewer Modal */}
                {selectedProofModal && (
                  <div className="fixed inset-0 bg-black/75 backdrop-blur-xs flex items-center justify-center z-50 p-4 animate-in fade-in duration-150">
                    <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl border border-neutral-200 overflow-hidden animate-in zoom-in-95 duration-150">
                      <div className="px-6 py-4 bg-primary-900 text-white flex justify-between items-center">
                        <div>
                          <h3 className="font-bold text-base flex items-center gap-2">
                            <Eye className="w-4 h-4 text-primary-200" />
                            Customer Payment Proof Screenshot
                          </h3>
                          <p className="text-xs text-primary-200 mt-0.5">
                            {displayName} ({displayId}) · {selectedProofModal.desc}
                          </p>
                        </div>
                        <button
                          onClick={() => setSelectedProofModal(null)}
                          className="text-white/80 hover:text-white p-1 rounded-lg hover:bg-white/10 transition-colors"
                        >
                          <X className="w-5 h-5" />
                        </button>
                      </div>

                      <div className="p-5 space-y-4">
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 p-3.5 bg-neutral-50 rounded-xl border border-neutral-200 text-xs">
                          <div>
                            <span className="text-neutral-500 font-semibold block text-[10px] uppercase tracking-wider">Amount Paid</span>
                            <span className="font-bold text-neutral-900 text-sm">₹{Number(selectedProofModal.amount || 0).toLocaleString('en-IN')}</span>
                          </div>
                          <div>
                            <span className="text-neutral-500 font-semibold block text-[10px] uppercase tracking-wider">Transaction Info</span>
                            <span className="font-bold text-primary-800 truncate block">{selectedProofModal.title}</span>
                          </div>
                          <div>
                            <span className="text-neutral-500 font-semibold block text-[10px] uppercase tracking-wider">Date</span>
                            <span className="font-semibold text-neutral-700">
                              {new Date(selectedProofModal.date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
                            </span>
                          </div>
                        </div>

                        <div className="bg-neutral-900 rounded-xl p-2 flex items-center justify-center max-h-[55vh] overflow-auto border border-neutral-300">
                          <img
                            src={selectedProofModal.url}
                            alt="Customer Payment Receipt Proof"
                            className="max-h-[50vh] max-w-full object-contain rounded-lg shadow-md"
                          />
                        </div>

                        <div className="flex items-center justify-between pt-2 border-t border-neutral-100">
                          <a
                            href={selectedProofModal.url}
                            target="_blank"
                            rel="noreferrer"
                            download={`receipt-${displayId}.png`}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold text-primary-700 bg-primary-50 hover:bg-primary-100 border border-primary-200 transition-colors"
                          >
                            <ExternalLink className="w-3.5 h-3.5" /> Open / Download Full Resolution
                          </a>
                          <button
                            type="button"
                            onClick={() => setSelectedProofModal(null)}
                            className="px-4 py-2 bg-neutral-100 hover:bg-neutral-200 text-neutral-700 rounded-lg text-xs font-bold transition-colors"
                          >
                            Close
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
                {/* MODAL: CUSTOMIZE CUSTOMER ASSIGNED BANK */}
                {isChangeBankModalOpen && (
                  <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200">
                    <div className="bg-white rounded-2xl shadow-2xl border border-neutral-200 w-full max-w-md max-h-[90vh] flex flex-col overflow-hidden animate-in zoom-in-95 duration-200">
                      <div className="px-6 py-4 bg-primary-950 text-white flex justify-between items-center shrink-0">
                        <div>
                          <h3 className="font-bold text-base flex items-center gap-2">
                            <Landmark className="w-4 h-4 text-accent" /> Customize Customer Bank Account
                          </h3>
                          <p className="text-xs text-primary-200 mt-0.5">Assign which company bank account this customer pays to.</p>
                        </div>
                        <button onClick={() => setIsChangeBankModalOpen(false)} className="text-white/70 hover:text-white p-1 rounded-lg hover:bg-white/10 transition-colors">
                          <X className="w-5 h-5" />
                        </button>
                      </div>

                      <div className="p-6 space-y-4 flex-1 overflow-y-auto min-h-0">
                        <div>
                          <label className="block text-xs font-bold uppercase tracking-wider text-neutral-600 mb-2">
                            Select Receiving Bank Account
                          </label>
                          <div className="space-y-2">
                            <label className={`flex items-start p-3 rounded-xl border cursor-pointer transition-colors ${selectedBankToAssign === 'INHERIT' ? 'border-primary-600 bg-primary-50/50' : 'border-neutral-200 hover:bg-neutral-50'
                              }`}>
                              <input
                                type="radio"
                                name="bankChoice"
                                value="INHERIT"
                                checked={selectedBankToAssign === 'INHERIT'}
                                onChange={() => setSelectedBankToAssign('INHERIT')}
                                className="mt-0.5 text-primary-600 mr-3"
                              />
                              <div>
                                <span className="font-bold text-xs text-neutral-900 block">Use Chit Group / Default Account</span>
                                <span className="text-[11px] text-neutral-500">Inherits the bank account assigned to customer's chit group</span>
                              </div>
                            </label>

                            {getStoredBankAccounts().filter(b => b.status === 'ACTIVE').map(b => (
                              <label key={b.id} className={`flex items-start p-3 rounded-xl border cursor-pointer transition-colors ${selectedBankToAssign === b.id ? 'border-primary-600 bg-primary-50/50' : 'border-neutral-200 hover:bg-neutral-50'
                                }`}>
                                <input
                                  type="radio"
                                  name="bankChoice"
                                  value={b.id}
                                  checked={selectedBankToAssign === b.id}
                                  onChange={() => setSelectedBankToAssign(b.id)}
                                  className="mt-0.5 text-primary-600 mr-3"
                                />
                                <div className="flex-1">
                                  <div className="flex justify-between items-center">
                                    <span className="font-bold text-xs text-neutral-900">{b.bankName}</span>
                                    {b.isDefault && <span className="text-[9px] bg-amber-100 text-amber-900 font-bold px-1.5 py-0.5 rounded">Default</span>}
                                  </div>
                                  <p className="text-[11px] font-mono text-neutral-500 mt-0.5">
                                    A/C •••• {b.accountNumber.slice(-4)} · UPI: {b.upiId}
                                  </p>
                                </div>
                              </label>
                            ))}
                          </div>
                        </div>
                      </div>

                      <div className="px-6 py-3.5 bg-neutral-50 border-t border-neutral-100 flex justify-end gap-2.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => setIsChangeBankModalOpen(false)}
                          className="px-4 py-2 text-xs font-bold text-neutral-600 hover:bg-neutral-100 rounded-lg"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            assignBankToCustomer(displayId, selectedBankToAssign);
                            setIsChangeBankModalOpen(false);
                            setBankUpdateMsg('Payment bank account updated successfully!');
                            setTimeout(() => setBankUpdateMsg(null), 3500);
                          }}
                          className="px-4 py-2 bg-primary-900 hover:bg-primary-800 text-white text-xs font-bold rounded-lg shadow-sm"
                        >
                          Save Custom Bank
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {/* Confirmation Modal for Deactivate / Reactivate Customer */}
                {isStatusConfirmModalOpen && (
                  <div className="fixed inset-0 bg-neutral-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-in fade-in duration-150">
                    <div className="bg-white rounded-2xl shadow-xl w-full max-w-md overflow-hidden animate-in zoom-in-95 duration-150 border border-neutral-200">
                      <div className={`p-5 flex items-start gap-4 ${customer?.status === 'INACTIVE' || customer?.status === 'DEACTIVATED' ? 'bg-emerald-50/60 border-b border-emerald-100' : 'bg-red-50/60 border-b border-red-100'}`}>
                        <div className={`p-3 rounded-xl shrink-0 ${customer?.status === 'INACTIVE' || customer?.status === 'DEACTIVATED' ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-700'}`}>
                          {customer?.status === 'INACTIVE' || customer?.status === 'DEACTIVATED' ? (
                            <UserCheck className="w-6 h-6" />
                          ) : (
                            <UserX className="w-6 h-6" />
                          )}
                        </div>
                        <div className="flex-1">
                          <h3 className="text-base font-bold text-neutral-900">
                            {customer?.status === 'INACTIVE' || customer?.status === 'DEACTIVATED'
                              ? `Reactivate Customer Account?`
                              : `Deactivate & Restrict Customer?`}
                          </h3>
                          <p className="text-xs text-neutral-600 mt-1">
                            Customer: <span className="font-bold text-neutral-900">{displayName}</span> ({displayId})
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setIsStatusConfirmModalOpen(false)}
                          className="text-neutral-400 hover:text-neutral-600 p-1"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>

                      <div className="p-6 space-y-3 text-xs text-neutral-600">
                        {customer?.status === 'INACTIVE' || customer?.status === 'DEACTIVATED' ? (
                          <>
                            <p>
                              Reactivating this customer will immediately:
                            </p>
                            <ul className="list-disc pl-5 space-y-1 text-neutral-700">
                              <li>Restore their ability to log into the Customer mobile / web application.</li>
                              <li>Allow them to view their chit schedules, statement history, and raise payment requests.</li>
                              <li>Update their status to <strong>ACTIVE</strong> in the system.</li>
                            </ul>
                          </>
                        ) : (
                          <>
                            <p className="text-danger font-medium">
                              Are you sure you want to deactivate this customer?
                            </p>
                            <ul className="list-disc pl-5 space-y-1.5 text-neutral-700">
                              <li><strong>App Access Restriction:</strong> The customer will be immediately blocked from logging into the mobile/web application.</li>
                              <li>If already logged in, their session will show an Account Suspended notice restricting dashboard access.</li>
                              <li>Existing enrolled chit records and payment transactions will remain intact for audit and bookkeeping.</li>
                            </ul>
                          </>
                        )}
                      </div>

                      <div className="px-6 py-4 bg-neutral-50 border-t border-neutral-100 flex justify-end gap-2.5">
                        <button
                          type="button"
                          onClick={() => setIsStatusConfirmModalOpen(false)}
                          disabled={statusActionLoading}
                          className="px-4 py-2 text-xs font-bold text-neutral-600 hover:bg-neutral-100 rounded-lg transition-colors"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={handleToggleCustomerStatus}
                          disabled={statusActionLoading}
                          className={`px-4 py-2 text-xs font-bold text-white rounded-lg shadow-sm transition-colors flex items-center gap-1.5 ${customer?.status === 'INACTIVE' || customer?.status === 'DEACTIVATED'
                            ? 'bg-emerald-600 hover:bg-emerald-700'
                            : 'bg-danger hover:bg-danger/90'
                            }`}
                        >
                          {statusActionLoading ? (
                            <span>Processing...</span>
                          ) : customer?.status === 'INACTIVE' || customer?.status === 'DEACTIVATED' ? (
                            <>
                              <UserCheck className="w-4 h-4" />
                              Confirm Reactivation
                            </>
                          ) : (
                            <>
                              <UserX className="w-4 h-4" />
                              Confirm Deactivation & Restrict
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  </div>
                )}
                {/* Month-Wise Overdue Breakdown Modal */}
                {isOverdueModalOpen && (
                  <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4 z-50">
                    <div className="bg-white rounded-2xl shadow-2xl w-full max-w-4xl max-h-[85vh] flex flex-col overflow-hidden border border-rose-200">
                      <div className="px-6 py-4 bg-rose-50 border-b border-rose-100 flex items-center justify-between">
                        <div>
                          <h3 className="text-base font-bold text-rose-950 flex items-center gap-2">
                            <AlertCircle className="w-5 h-5 text-rose-600" />
                            Month-Wise Overdue Breakdown — {displayName}
                          </h3>
                          <p className="text-xs text-rose-700 mt-0.5">
                            {scopedOverdueMonthsCount} overdue installment{scopedOverdueMonthsCount === 1 ? '' : 's'} totaling {formatCurrency(scopedTotalOverdue)}. Click any month row to inspect or record its payment.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setIsOverdueModalOpen(false)}
                          className="text-rose-600 hover:bg-rose-100 p-1.5 rounded-lg font-bold"
                        >
                          ✕
                        </button>
                      </div>
                      <div className="overflow-y-auto flex-1 p-5">
                        {scopedOverdueBreakdown.length === 0 ? (
                          <div className="py-12 text-center text-sm text-emerald-700 font-semibold">
                            All past due installments for this scope are settled!
                          </div>
                        ) : (
                          <div className="overflow-x-auto">
                            <table className="min-w-full divide-y divide-slate-200 text-xs">
                              <thead className="bg-slate-50">
                                <tr>
                                  <th className="px-3 py-2.5 text-left font-bold text-slate-600">Chit Group / Plan</th>
                                  <th className="px-3 py-2.5 text-left font-bold text-slate-600">Month</th>
                                  <th className="px-3 py-2.5 text-left font-bold text-slate-600">Due Date</th>
                                  <th className="px-3 py-2.5 text-right font-bold text-slate-600">Original</th>
                                  <th className="px-3 py-2.5 text-right font-bold text-slate-600">Interest</th>
                                  <th className="px-3 py-2.5 text-right font-bold text-slate-600">Paid</th>
                                  <th className="px-3 py-2.5 text-right font-bold text-rose-700">Outstanding</th>
                                  <th className="px-3 py-2.5 text-center font-bold text-slate-600">Overdue</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100">
                                {scopedOverdueBreakdown.map(({ summary, row }) => (
                                  <tr
                                    key={`${summary.chitId || summary.groupId}-${row.monthNumber}`}
                                    onClick={() => {
                                      setIsOverdueModalOpen(false);
                                      navigate(
                                        `/admin/customers/${displayId}/schedule?group=${encodeURIComponent(summary.groupId)}&ticket=${encodeURIComponent(summary.ticketNumber)}${summary.chitId ? `&chitId=${encodeURIComponent(summary.chitId)}` : ''}&openMonth=${row.monthNumber}`
                                      );
                                    }}
                                    className="hover:bg-rose-50/70 cursor-pointer transition-colors"
                                  >
                                    <td className="px-3 py-2.5">
                                      <p className="font-bold text-slate-900">{summary.groupName}</p>
                                      <p className="text-[11px] text-slate-500">{summary.scheme} (#{summary.ticketNumber})</p>
                                    </td>
                                    <td className="px-3 py-2.5 font-bold text-slate-900">M{row.monthNumber} · {row.monthName}</td>
                                    <td className="px-3 py-2.5 text-slate-600">{row.dueDate}</td>
                                    <td className="px-3 py-2.5 text-right font-medium">{formatCurrency(row.originalDue)}</td>
                                    <td className="px-3 py-2.5 text-right text-amber-700">{row.interestCharge > 0 ? `+${formatCurrency(row.interestCharge)}` : '—'}</td>
                                    <td className="px-3 py-2.5 text-right text-emerald-700 font-semibold">{formatCurrency(row.amountPaid)}</td>
                                    <td className="px-3 py-2.5 text-right font-black text-rose-700">{formatCurrency(row.outstandingDue)}</td>
                                    <td className="px-3 py-2.5 text-center">
                                      <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 font-bold text-[10px]">
                                        {row.overdueDays || 1}d
                                      </span>
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {/* Edit Customer Name Modal */}
                {isEditNameModalOpen && (
                  <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-in fade-in duration-150">
                    <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden border border-slate-200 animate-in zoom-in-95 duration-150">
                      <div className="px-6 py-4 bg-slate-50 border-b border-slate-100 flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <Edit2 className="w-4 h-4 text-primary-700" />
                          <h3 className="text-sm font-bold text-slate-900">Edit Customer Directory Name</h3>
                        </div>
                        <button
                          type="button"
                          onClick={() => setIsEditNameModalOpen(false)}
                          className="text-slate-400 hover:text-slate-600 p-1 rounded-lg"
                        >
                          ✕
                        </button>
                      </div>

                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          handleSaveCustomerName();
                        }}
                        className="p-6 space-y-4"
                      >
                        <div>
                          <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5">
                            Customer Full Name *
                          </label>
                          <input
                            type="text"
                            required
                            value={editNameInput}
                            onChange={(e) => setEditNameInput(e.target.value)}
                            placeholder="Enter updated customer full name"
                            className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl text-sm font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-primary-500"
                            autoFocus
                          />
                          <p className="text-[11px] text-slate-500 mt-1.5">
                            This updates the name across the customer directory, member allocations, passbooks, and payment ledgers.
                          </p>
                        </div>

                        <div className="pt-3 border-t border-slate-100 flex justify-end gap-2.5">
                          <button
                            type="button"
                            onClick={() => setIsEditNameModalOpen(false)}
                            className="px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-xl"
                          >
                            Cancel
                          </button>
                          <button
                            type="submit"
                            disabled={isUpdatingName || !editNameInput.trim()}
                            className="px-5 py-2 bg-primary-900 hover:bg-primary-800 disabled:opacity-50 text-white text-xs font-bold rounded-xl shadow-xs transition-all flex items-center gap-1.5"
                          >
                            {isUpdatingName ? (
                              <span>Saving...</span>
                            ) : (
                              <>
                                <Check className="w-4 h-4" />
                                <span>Save Name</span>
                              </>
                            )}
                          </button>
                        </div>
                      </form>
                    </div>
                  </div>
                )}
              </div>
            );
};
