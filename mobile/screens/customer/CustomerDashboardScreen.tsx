import React, { useState, useEffect, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  FlatList,
  TouchableOpacity,
  RefreshControl,
  StatusBar,
  Modal,
  TextInput,
  Alert,
  Linking,
  Image,
  useWindowDimensions,
  Share,
  Platform,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Colors } from '../../theme/colors';
import { useAuth } from '../../store/AuthContext';
import { DataSyncManager } from '../../services/dataSync';
import { formatCurrency, formatDate } from '../../utils/format';
import { CustomerChit } from '../../types';
import { secureStorage } from '../../services/storage';
import { generateAndShareReceipt } from '../../services/receiptService';
import {
  calculateRegularPlanSchedule,
  calculateFixedPlanSchedule,
  calculateAuctionPlanSchedule,
  defaultRegularCategories,
  defaultFixedCategories,
  defaultAuctionCategories,
} from '../../utils/chitCalculations';
import { buildCustomerChitSchedule } from '../../utils/customerChitSchedule';
import { showConfirmDialog, showAlert } from '../../utils/alert';
import { sanitizeUtr, isValidUtr } from '../../utils/validators';
import {
  MobileNotificationsManager,
  SystemNotification,
  Announcement,
} from '../../services/notificationsData';
import { JenistaStoriesTray } from '../../components/chat/InstagramStoriesTray';

export const CustomerDashboardScreen: React.FC<{ navigation: any }> = ({ navigation }) => {
  const { user, logout } = useAuth();
  const { width } = useWindowDimensions();
  const isTabletOrWeb = width >= 640;
  const [activeTab, setActiveTab] = useState<'myChits' | 'regularPlan' | 'fixedPlan' | 'auctionPlan' | 'prizesRewards'>('myChits');
  const [customerRecord, setCustomerRecord] = useState<any>(null);
  const [chits, setChits] = useState<CustomerChit[]>([]);
  const [totalInvested, setTotalInvested] = useState(0);
  const [pendingDues, setPendingDues] = useState(0);
  const [notifications, setNotifications] = useState<SystemNotification[]>([]);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [showNotifModal, setShowNotifModal] = useState(false);
  const [companyBank, setCompanyBank] = useState<any>(null);
  const [allCompanyBanks, setAllCompanyBanks] = useState<any[]>([]);
  const [transactions, setTransactions] = useState<any[]>([]);
  const [pendingRequests, setPendingRequests] = useState<any[]>([]);
  const [pendingWithdrawals, setPendingWithdrawals] = useState<any[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [loading, setLoading] = useState(true);

  // Modals state
  const [paymentModalChit, setPaymentModalChit] = useState<any | null>(null);
  const [paymentModalMonth, setPaymentModalMonth] = useState<number>(1);
  const [isAdvancePayment, setIsAdvancePayment] = useState(false);
  const [payAmount, setPayAmount] = useState<string>('');
  const [payMode, setPayMode] = useState<'UPI' | 'Bank Transfer' | 'Cash'>('UPI');
  const [payRefNo, setPayRefNo] = useState<string>('');
  const [paySubmitting, setPaySubmitting] = useState(false);

  const [withdrawModalChit, setWithdrawModalChit] = useState<any | null>(null);
  const [withdrawPayoutMethod, setWithdrawPayoutMethod] = useState<'Bank Transfer' | 'UPI'>('Bank Transfer');
  const [bankName, setBankName] = useState('');
  const [accNo, setAccNo] = useState('');
  const [ifsc, setIfsc] = useState('');
  const [holderName, setHolderName] = useState('');
  const [upiId, setUpiId] = useState('');
  const [withdrawSubmitting, setWithdrawSubmitting] = useState(false);

  const [showStatementsModal, setShowStatementsModal] = useState(false);
  const [statementFilter, setStatementFilter] = useState<'ALL' | 'CASH' | 'ONLINE'>('ALL');
  const [statementSearch, setStatementSearch] = useState('');

  const [showQrModal, setShowQrModal] = useState<any | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [isReferModalOpen, setIsReferModalOpen] = useState(false);

  const [chitGroups, setChitGroups] = useState<any[]>([]);
  const [selectedRegularCat, setSelectedRegularCat] = useState<number>(100000);
  const [selectedFixedCat, setSelectedFixedCat] = useState<number>(100000);
  const [selectedAuctionCat, setSelectedAuctionCat] = useState<number>(100000);
  const [storiesCount, setStoriesCount] = useState<number>(0);

  const getGroupDetails = (groupId?: string, groupName?: string) => {
    const cleanId = String(groupId || '').toLowerCase().trim();
    const cleanName = String(groupName || '').toLowerCase().trim();
    const g = chitGroups.find((grp: any) => {
      const gId = String(grp.id || '').toLowerCase().trim();
      const gName = String(grp.name || '').toLowerCase().trim();
      const gCode = String(grp.code || '').toLowerCase().trim();
      return (
        (cleanId && (gId === cleanId || gName === cleanId || gCode === cleanId)) ||
        (cleanName && (gName === cleanName || gId === cleanName || gCode === cleanName))
      );
    });
    const totalMembers = Number(g?.totalMembers || g?.members || g?.duration || 20);
    const directEnrolled = Array.isArray(g?.enrolledMembers) ? g.enrolledMembers.length : 0;
    const enrolledCount = g?.syncedToMongo
      ? Math.max(directEnrolled, Number(g?.filled ?? 0))
      : (Math.max(directEnrolled, Number(g?.filled ?? 0)) || (g ? 0 : totalMembers));
    return { group: g, totalMembers, enrolledCount, remaining: Math.max(0, totalMembers - enrolledCount) };
  };

  // Compute accurate upcoming installment due for the current cycle across seats
  const upcomingDueThisMonth = useMemo(() => {
    if (!chits || chits.length === 0) return 0;
    return chits.reduce((acc, c: any) => {
      const wReq = pendingWithdrawals.find(
        (w: any) =>
          (w.groupId === c.groupId || w.groupName === c.groupName || w.groupId === c.groupName) &&
          (!c.ticketNumber || !w.ticketNumber || String(w.ticketNumber).replace(/^#+/, '') === String(c.ticketNumber).replace(/^#+/, ''))
      );
      const mergedChit =
        wReq?.status === 'DISBURSED' && !c.isWithdrawn
          ? {
              ...c,
              isWithdrawn: true,
              disbursedMonth: c.disbursedMonth || wReq.disbursedMonth || wReq.monthNumber,
              withdrawnAt: c.withdrawnAt || wReq.disbursedAt || wReq.requestedAt,
              withdrawnAmount: c.withdrawnAmount || wReq.eligibleAmount,
            }
          : c;
      const gDetails = getGroupDetails(c.groupId, c.groupName);
      const summ = buildCustomerChitSchedule({
        customer: customerRecord || user,
        chit: mergedChit,
        group: gDetails.group,
        ledgerTransactions: transactions,
      });
      const firstUnpaid = summ.schedule.find((r) => r.status !== 'PAID');
      if (!firstUnpaid) return acc;
      const rem = Math.max(0, firstUnpaid.revisedDue - (firstUnpaid.amountPaid || 0));
      return acc + (rem > 0 ? rem : firstUnpaid.revisedDue);
    }, 0);
  }, [chits, pendingWithdrawals, chitGroups, customerRecord, user, transactions]);

  const handleShareReferral = async () => {
    const rawId = (user?.phone || user?.id || '8921').replace(/\D/g, '');
    const refCode = `JC-${rawId.slice(-4) || '8921'}`;
    const refLink = `https://jenistachits.com/register?ref=${refCode}`;
    try {
      await Share.share({
        title: 'Join Jenista Chit Funds',
        message: `Namaste! Join Jenista Chit Funds for safe, transparent savings with guaranteed milestone dividends. Use my referral code ${refCode} to register: ${refLink}`,
        url: refLink,
      });
    } catch {
      copyToClipboard(refLink, 'referral-link');
    }
  };

  const fetchCustomerProfile = async () => {
    try {
      if (!user) return;
      const [allCustomers, banks, allLedger, reqsList, wReqsList, notifs, anns, groups] = await Promise.all([
        DataSyncManager.getCustomers(),
        DataSyncManager.getBankAccounts(),
        DataSyncManager.getLedgerTransactions().catch(() => []),
        DataSyncManager.getPaymentRequests().catch(() => []),
        DataSyncManager.getWithdrawalRequests().catch(() => []),
        MobileNotificationsManager.getNotificationsForUser(user?.id, 'CUSTOMER'),
        MobileNotificationsManager.getAnnouncements(),
        DataSyncManager.getChitGroups().catch(() => []),
      ]);

      setNotifications(notifs || []);
      setAnnouncements(anns || []);
      if (groups && groups.length > 0) {
        setChitGroups(groups);
      }

      if (banks && banks.length > 0) {
        setAllCompanyBanks(banks);
        const defaultB = banks.find((b: any) => b.isDefault) || banks[0];
        setCompanyBank(defaultB);
      }

      const cleanUserPhone = (user.phone || user.mobile || user.id || '').replace(/\D/g, '');
      const found = allCustomers.find((c) => {
        const cPhone = (c.mobile || c.phone || '').replace(/\D/g, '');
        return (
          c.id === user.id ||
          c.mongoId === user.id ||
          (cleanUserPhone && cPhone === cleanUserPhone)
        );
      });

      // Filter Ledger Transactions from backend receipts + local cache
      const foundId = found?.id;
      const foundCode = found?.customerCode;
      const foundName = found?.name;
      let userTrx: any[] = (Array.isArray(allLedger) ? allLedger : []).filter(
        (t: any) => {
          const tCust = String(t.customerId || '').trim();
          const tPhone = String(t.customerMobile || t.mobileNumber || t.mobile || '').replace(/\D/g, '');
          return (
            tCust === user.id ||
            (foundId && tCust === foundId) ||
            (foundCode && tCust === foundCode) ||
            (cleanUserPhone && tPhone && (tPhone.endsWith(cleanUserPhone.slice(-10)) || cleanUserPhone.endsWith(tPhone.slice(-10)))) ||
            t.reference?.includes(user.id) ||
            t.description?.includes(user.id) ||
            (foundName && t.reference?.includes(foundName))
          );
        }
      );

      // Filter Payment Requests for user
      const userReqs = (reqsList || []).filter(
        (r: any) =>
          r.customerId === user.id ||
          (foundId && r.customerId === foundId) ||
          (foundCode && r.customerId === foundCode) ||
          (cleanUserPhone && r.customerMobile && String(r.customerMobile).replace(/\D/g, '').endsWith(cleanUserPhone.slice(-10))) ||
          (cleanUserPhone && r.mobile && String(r.mobile).replace(/\D/g, '').endsWith(cleanUserPhone.slice(-10)))
      );
      setPendingRequests(userReqs);

      // Ensure every APPROVED payment request also appears as a verified CREDIT in schedule calculations
      const existingRefs = new Set<string>(
        userTrx.flatMap((t: any) =>
          [t.id, t.receiptNo, t.referenceNo, t.paymentRequestId].filter(Boolean).map((v: any) => String(v).toLowerCase().trim())
        )
      );
      userReqs
        .filter((r: any) => r.status === 'APPROVED')
        .forEach((r: any) => {
          const synId = `REC-${r.id}`;
          const rRef = String(r.referenceNumber || '').toLowerCase().trim();
          const alreadyHas =
            existingRefs.has(synId.toLowerCase()) ||
            existingRefs.has(String(r.id || '').toLowerCase()) ||
            (rRef && existingRefs.has(rRef));
          if (!alreadyHas) {
            userTrx.push({
              id: synId,
              receiptNo: synId,
              paymentRequestId: r.id,
              customerId: r.customerId || foundId || user.id,
              customerName: r.customerName || foundName || user.name,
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
      setTransactions(userTrx);

      // Filter Withdrawal Requests for user
      const userWReqs = (wReqsList || []).filter(
        (w: any) =>
          w.customerId === user.id ||
          (foundId && w.customerId === foundId) ||
          (foundCode && w.customerId === foundCode) ||
          (cleanUserPhone && w.mobile && String(w.mobile).replace(/\D/g, '').endsWith(cleanUserPhone.slice(-10)))
      );
      setPendingWithdrawals(userWReqs);

      if (found) {
        setCustomerRecord(found);
        const foundChits = Array.isArray(found.chits) ? found.chits : [];
        let schedPaidSum = 0;
        let schedRemainingSum = 0;
        const activeGroups = groups && groups.length > 0 ? groups : chitGroups;
        foundChits.forEach((c: any) => {
          const wReq = userWReqs.find(
            (w: any) =>
              (w.groupId === c.groupId || w.groupName === c.groupName || w.groupId === c.groupName) &&
              (!c.ticketNumber || !w.ticketNumber || String(w.ticketNumber).replace(/^#+/, '') === String(c.ticketNumber).replace(/^#+/, ''))
          );
          const mergedChit =
            wReq?.status === 'DISBURSED' && !c.isWithdrawn
              ? {
                  ...c,
                  isWithdrawn: true,
                  disbursedMonth: c.disbursedMonth || wReq.disbursedMonth || wReq.monthNumber,
                  withdrawnAt: c.withdrawnAt || wReq.disbursedAt || wReq.requestedAt,
                  withdrawnAmount: c.withdrawnAmount || wReq.eligibleAmount,
                }
              : c;
          const matchedGrp = activeGroups.find((grp: any) => {
            const gId = String(grp.id || '').toLowerCase().trim();
            const gName = String(grp.name || '').toLowerCase().trim();
            const cId = String(c.groupId || '').toLowerCase().trim();
            const cName = String(c.groupName || '').toLowerCase().trim();
            return (cId && (gId === cId || gName === cId)) || (cName && (gName === cName || gId === cName));
          });
          const s = buildCustomerChitSchedule({
            customer: found,
            chit: mergedChit,
            group: matchedGrp,
            ledgerTransactions: userTrx,
          });
          schedPaidSum += Number(s.totalPaidAmount || 0);
          schedRemainingSum += Number(s.remainingBalanceDue || 0);
        });
        const txPaidSum = userTrx.reduce((s: number, t: any) => s + Number(t.amount || 0), 0);
        setTotalInvested(Math.max(Number(found.totalPaid || 0), schedPaidSum, txPaidSum));
        setPendingDues(foundChits.length > 0 ? schedRemainingSum : Number(found.pending || 0));
        setChits(foundChits);
      } else {
        setCustomerRecord(null);
        setTotalInvested(0);
        setPendingDues(0);
        setChits([]);
      }
    } catch (e) {
      console.warn('Error fetching customer profile:', e);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    fetchCustomerProfile();
  }, [user]);

  const onRefresh = () => {
    setRefreshing(true);
    fetchCustomerProfile();
  };

  const copyToClipboard = (text: string, key: string) => {
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
    Alert.alert('Copied', `"${text}" copied to clipboard.`);
  };

  // Payment Submission
  const handleOpenPay = (
    chit: any,
    isAdvance: boolean = false,
    suggestedAmount?: number,
    monthNumber?: number
  ) => {
    setPaymentModalChit(chit);
    setPaymentModalMonth(Number(monthNumber || chit.currentMonth || chit.month || 1));
    setIsAdvancePayment(isAdvance);
    setPayAmount(String(suggestedAmount || chit.monthlyInstallment || 5000));
    setPayMode('UPI');
    setPayRefNo('');
  };

  const submitPaymentRequest = async () => {
    if (payMode !== 'Cash') {
      const cleanUtr = payRefNo.trim();
      if (!cleanUtr) {
        showAlert('Missing Reference', 'Please enter your Transaction / Reference / UTR ID.');
        return;
      }
      if (!isValidUtr(cleanUtr)) {
        showAlert('Invalid UTR', 'UPI / Transaction UTR number must be exactly 12 numeric digits.');
        return;
      }
    }
    setPaySubmitting(true);
    try {
      const activeBank = companyBank || allCompanyBanks[0];
      const resolvedPlan = paymentModalChit?.scheme || paymentModalChit?.planName || 'Regular';
      const resolvedMonth = paymentModalMonth || paymentModalChit?.currentMonth || paymentModalChit?.month || 1;
      const resolvedChitId = paymentModalChit?.chitId || paymentModalChit?.id || paymentModalChit?.groupId;

      const newReq = {
        id: `PAY-${Date.now().toString().slice(-6)}`,
        customerId: user?.id || 'CUST',
        customerName: user?.name || 'Customer',
        customerMobile: user?.phone || user?.mobile || '',
        groupId: paymentModalChit?.groupId || 'CHIT-GROUP',
        groupName: paymentModalChit?.groupName || paymentModalChit?.groupId,
        chitId: resolvedChitId,
        planName: resolvedPlan,
        scheme: resolvedPlan,
        monthNumber: resolvedMonth,
        ticketNumber: paymentModalChit?.ticketNumber || '1',
        amount: Number(payAmount) || 0,
        paymentMode: payMode,
        referenceNumber: payRefNo.trim() || `CASH-${Date.now().toString().slice(-4)}`,
        bankAccountId: activeBank?.id,
        bankName: activeBank?.bankName || 'Company Bank',
        requestedAt: new Date().toISOString(),
        status: 'PENDING' as const,
        adminNotes: isAdvancePayment
          ? `[${resolvedPlan} Plan - Month ${resolvedMonth} Advance Payment] Submitted from mobile app via ${payMode}`
          : `[${resolvedPlan} Plan - Month ${resolvedMonth}] Submitted from mobile app via ${payMode}`,
      };

      await DataSyncManager.submitPaymentRequest(newReq);
      setPendingRequests((prev) => [newReq, ...prev.filter((r) => r.id !== newReq.id)]);
      setPaymentModalChit(null);
      Alert.alert(
        isAdvancePayment ? 'Advance Payment Submitted' : 'Payment Request Submitted',
        isAdvancePayment
          ? 'Your advance payment has been submitted for admin verification. It will be credited towards your upcoming installment.'
          : 'Your payment request has been submitted for admin verification. Receipt will be generated once verified.'
      );
    } catch (e: any) {
      Alert.alert('Error', e?.message || 'Failed to submit payment request');
    } finally {
      setPaySubmitting(false);
    }
  };

  // Withdrawal / Prize Claim Submission
  const handleOpenWithdraw = (chit: any) => {
    setWithdrawModalChit(chit);
    setWithdrawPayoutMethod('Bank Transfer');
    setBankName('');
    setAccNo('');
    setIfsc('');
    setHolderName(user?.name || customerRecord?.name || '');
    setUpiId('');
  };

  const submitWithdrawalRequest = async () => {
    if (withdrawPayoutMethod === 'Bank Transfer') {
      if (!accNo.trim() || !ifsc.trim()) {
        Alert.alert('Required Fields', 'Please enter your Account Number and IFSC Code.');
        return;
      }
    } else {
      if (!upiId.trim()) {
        Alert.alert('Required Fields', 'Please enter your UPI ID.');
        return;
      }
    }

    setWithdrawSubmitting(true);
    try {
      const chitVal = withdrawModalChit.chitValue || withdrawModalChit.amount || 100000;
      const prizeAmount = chitVal * 0.95;

      const newWReq = {
        id: `WDR-${Date.now().toString().slice(-6)}`,
        customerId: user?.id || 'CUST',
        customerName: user?.name || 'Customer',
        mobile: user?.phone || '',
        groupId: withdrawModalChit.groupId,
        groupName: withdrawModalChit.groupName || withdrawModalChit.groupId,
        ticketNumber: withdrawModalChit.ticketNumber || '',
        chitValue: chitVal,
        eligibleAmount: prizeAmount,
        payoutMethod: withdrawPayoutMethod,
        payoutDetails: {
          bankName: withdrawPayoutMethod === 'Bank Transfer' ? bankName.trim() : undefined,
          accountNumber: withdrawPayoutMethod === 'Bank Transfer' ? accNo.trim() : undefined,
          ifsc: withdrawPayoutMethod === 'Bank Transfer' ? ifsc.trim().toUpperCase() : undefined,
          accountHolderName: withdrawPayoutMethod === 'Bank Transfer' ? holderName.trim() : undefined,
          upiId: withdrawPayoutMethod === 'UPI' ? upiId.trim() : undefined,
        },
        requestedAt: new Date().toISOString(),
        status: 'PENDING_ADMIN_DISBURSAL',
      };

      await DataSyncManager.submitWithdrawalRequest(newWReq);
      setPendingWithdrawals((prev) => [newWReq, ...prev.filter((w) => w.id !== newWReq.id)]);
      setWithdrawModalChit(null);
      Alert.alert(
        'Claim Submitted',
        'Prize money withdrawal claim has been submitted to admin for verification and disbursal.'
      );
    } catch (e: any) {
      Alert.alert('Error', e?.message || 'Failed to submit claim request');
    } finally {
      setWithdrawSubmitting(false);
    }
  };

  // Calculations for Schedule tabs
  const regularPlan = useMemo(() => calculateRegularPlanSchedule(selectedRegularCat), [selectedRegularCat]);
  const fixedPlan = useMemo(() => calculateFixedPlanSchedule(selectedFixedCat), [selectedFixedCat]);
  const auctionPlan = useMemo(() => calculateAuctionPlanSchedule(selectedAuctionCat), [selectedAuctionCat]);

  // Total Withdrawn metric (deduplicated per chit vs withdrawal claim)
  const totalWithdrawnAmount = useMemo(() => {
    const matchedClaimIds = new Set<string>();
    const fromChits = chits.reduce((acc, c: any) => {
      const wReq = pendingWithdrawals.find(
        (w: any) =>
          w.status === 'DISBURSED' &&
          (w.groupId === c.groupId || w.groupName === c.groupName || w.groupId === c.groupName) &&
          (!c.ticketNumber || !w.ticketNumber || String(w.ticketNumber).replace(/^#+/, '') === String(c.ticketNumber).replace(/^#+/, ''))
      );
      if (wReq?.id) matchedClaimIds.add(wReq.id);
      if (c.isWithdrawn || wReq?.status === 'DISBURSED') {
        return acc + Number(c.withdrawnAmount || wReq?.eligibleAmount || 0);
      }
      return acc;
    }, 0);
    const unmatchedWReqs = pendingWithdrawals
      .filter((w) => w.status === 'DISBURSED' && !matchedClaimIds.has(w.id))
      .reduce((acc, w) => acc + Number(w.eligibleAmount || 0), 0);
    return fromChits + unmatchedWReqs;
  }, [chits, pendingWithdrawals]);

  return (
    <View style={{ flex: 1, backgroundColor: '#F8FAFC' }}>
      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.scrollContentContainer}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={Colors.gold.primary} />}
      >
        <StatusBar barStyle="dark-content" />

        {/* Top Welcome Brand Greeting Bar */}
        <View style={styles.topGreetingBar}>
          <View style={{ flex: 1 }}>
            <Text style={styles.topGreetingBrand}>JENISTA CHITS</Text>
            <Text style={styles.topGreetingHeading}>
              Welcome, <Text style={styles.topGreetingName}>{customerRecord?.name || user?.name || 'Valued Member'}</Text> 👋
            </Text>
          </View>
          <View style={styles.activeSubscriberBadge}>
            <Ionicons name="shield-checkmark" size={13} color="#059669" />
            <Text style={styles.activeSubscriberBadgeText}>Verified</Text>
          </View>
        </View>

        {/* 1. Account Hero Card (Screenshot 2 Match) */}
        <View style={styles.heroCardScreenshot2}>
          <View style={styles.heroTopScreenshot2}>
            <View style={styles.avatarCircleScreenshot2}>
              <Text style={styles.avatarTextScreenshot2}>
                {(customerRecord?.name || user?.name || 'C').charAt(0).toUpperCase()}
              </Text>
            </View>

            <View style={{ flex: 1, marginLeft: 12 }}>
              <View style={styles.welcomePillWrap}>
                <Text style={styles.welcomeSalutationText}>WELCOME BACK</Text>
              </View>
              <Text style={styles.clientNameScreenshot2} numberOfLines={1}>
                {customerRecord?.name || user?.name || 'Valued Member'}
              </Text>
              <View style={styles.clientMetaRow}>
                <Ionicons name="card-outline" size={12} color="#102B63" />
                <Text style={styles.clientMetaText}>ID: {customerRecord?.id || user?.id || '2 - 9840123'}</Text>
              </View>
              <View style={styles.clientMetaRow}>
                <Ionicons name="call-outline" size={12} color="#102B63" />
                <Text style={styles.clientMetaText}>{customerRecord?.phone || user?.phone || '456'}</Text>
              </View>
            </View>

            {/* Right Action Icons Row */}
            <View style={styles.heroActionsRow}>
              <TouchableOpacity
                style={styles.heroIconBtn}
                onPress={() => setShowNotifModal(true)}
                activeOpacity={0.8}
              >
                <Ionicons name="notifications-outline" size={18} color="#102B63" />
                {notifications.filter((n) => !n.isRead).length > 0 && (
                  <View style={styles.heroDotBadge} />
                )}
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.heroReferBtn}
                onPress={() => setIsReferModalOpen(true)}
                activeOpacity={0.8}
              >
                <Ionicons name="gift-outline" size={14} color="#102B63" />
                <Text style={styles.heroReferText}>Refer & Earn</Text>
              </TouchableOpacity>

              <TouchableOpacity style={styles.heroLogoutBtn} onPress={logout} activeOpacity={0.8}>
                <Ionicons name="exit-outline" size={18} color="#EF4444" />
              </TouchableOpacity>
            </View>
          </View>
        </View>

        {/* 1.1 Jenista Chits Stories Tray (Only visible when real stories exist) */}
        <View style={storiesCount > 0 ? styles.storiesContainerSection : { height: 0, overflow: 'hidden', opacity: 0 }}>
          {storiesCount > 0 && (
            <View style={styles.storiesSectionHeader}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Ionicons name="sparkles" size={14} color="#D7A928" />
                <Text style={styles.storiesSectionTitle}>JENISTA CHITS STORIES</Text>
              </View>
              <View style={styles.storiesLiveBadge}>
                <View style={styles.storiesLiveDot} />
                <Text style={styles.storiesLiveText}>UPDATES</Text>
              </View>
            </View>
          )}
          <JenistaStoriesTray navigation={navigation} onStoriesCountChange={setStoriesCount} />
        </View>

        {/* 4-Stat Metric Cards Grid (Screenshot 2 Match) */}
        <View style={styles.metricsGridScreenshot2}>
          {/* Card 1: Active Chits */}
          <TouchableOpacity
            style={styles.metricCardScreenshot2}
            activeOpacity={0.85}
            onPress={() => setActiveTab('myChits')}
          >
            <View style={[styles.metricIconCircle, { backgroundColor: '#DBEAFE' }]}>
              <Ionicons name="people" size={18} color="#2563EB" />
            </View>
            <View style={{ flex: 1, marginLeft: 10 }}>
              <Text style={styles.metricLabelScreenshot2}>ACTIVE CHITS</Text>
              <Text style={[styles.metricValScreenshot2, { color: '#102B63' }]}>{chits.length}</Text>
            </View>
            <View style={[styles.chevronCircle, { backgroundColor: '#EFF6FF' }]}>
              <Ionicons name="chevron-forward" size={14} color="#2563EB" />
            </View>
          </TouchableOpacity>

          {/* Card 2: Total Invested */}
          <TouchableOpacity
            style={styles.metricCardScreenshot2}
            activeOpacity={0.85}
            onPress={() => setShowStatementsModal(true)}
          >
            <View style={[styles.metricIconCircle, { backgroundColor: '#D1FAE5' }]}>
              <Ionicons name="cash" size={18} color="#059669" />
            </View>
            <View style={{ flex: 1, marginLeft: 10 }}>
              <Text style={styles.metricLabelScreenshot2}>TOTAL INVESTED</Text>
              <Text style={[styles.metricValScreenshot2, { color: '#059669' }]}>{formatCurrency(totalInvested)}</Text>
            </View>
            <View style={[styles.chevronCircle, { backgroundColor: '#ECFDF5' }]}>
              <Ionicons name="chevron-forward" size={14} color="#059669" />
            </View>
          </TouchableOpacity>

          {/* Card 3: Total Withdrawn */}
          <TouchableOpacity
            style={styles.metricCardScreenshot2}
            activeOpacity={0.85}
            onPress={() => setActiveTab('prizesRewards')}
          >
            <View style={[styles.metricIconCircle, { backgroundColor: '#EDE9FE' }]}>
              <Ionicons name="wallet" size={18} color="#7C3AED" />
            </View>
            <View style={{ flex: 1, marginLeft: 10 }}>
              <Text style={styles.metricLabelScreenshot2}>TOTAL WITHDRAWN</Text>
              <Text style={[styles.metricValScreenshot2, { color: '#7C3AED' }]}>{formatCurrency(totalWithdrawnAmount)}</Text>
            </View>
            <View style={[styles.chevronCircle, { backgroundColor: '#F5F3FF' }]}>
              <Ionicons name="chevron-forward" size={14} color="#7C3AED" />
            </View>
          </TouchableOpacity>

          {/* Card 4: Next Due */}
          <TouchableOpacity
            style={styles.metricCardScreenshot2}
            activeOpacity={0.85}
            onPress={() => {
              if (chits.length > 0) {
                const primary: any = chits[0];
                const wReq = pendingWithdrawals.find(
                  (w: any) =>
                    (w.groupId === primary.groupId || w.groupName === primary.groupName || w.groupId === primary.groupName) &&
                    (!primary.ticketNumber || !w.ticketNumber || String(w.ticketNumber).replace(/^#+/, '') === String(primary.ticketNumber).replace(/^#+/, ''))
                );
                const mergedPrimary =
                  wReq?.status === 'DISBURSED' && !primary.isWithdrawn
                    ? {
                        ...primary,
                        isWithdrawn: true,
                        disbursedMonth: primary.disbursedMonth || wReq.disbursedMonth || wReq.monthNumber,
                        withdrawnAt: primary.withdrawnAt || wReq.disbursedAt || wReq.requestedAt,
                        withdrawnAmount: primary.withdrawnAmount || wReq.eligibleAmount,
                      }
                    : primary;
                const gD = getGroupDetails(primary.groupId, primary.groupName);
                const s = buildCustomerChitSchedule({
                  customer: customerRecord || user,
                  chit: mergedPrimary,
                  group: gD.group,
                  ledgerTransactions: transactions,
                });
                const unpaidRow = s.schedule.find((r) => r.status !== 'PAID') || s.schedule[0];
                const rem = unpaidRow ? (Math.max(0, unpaidRow.revisedDue - (unpaidRow.amountPaid || 0)) || unpaidRow.revisedDue) : (primary.monthlyInstallment || 5000);
                const isAdv = !unpaidRow || (unpaidRow.monthNumber > 1 && primary.paymentStatus === 'PAID');
                handleOpenPay(primary, isAdv, rem, unpaidRow?.monthNumber || 1);
              }
            }}
          >
            <View style={[styles.metricIconCircle, { backgroundColor: '#FFEDD5' }]}>
              <Ionicons name="calendar" size={18} color="#D97706" />
            </View>
            <View style={{ flex: 1, marginLeft: 10 }}>
              <Text style={styles.metricLabelScreenshot2}>NEXT DUE</Text>
              <Text style={[styles.metricValScreenshot2, { color: '#D97706' }]}>
                {formatCurrency(upcomingDueThisMonth > 0 ? upcomingDueThisMonth : (chits[0]?.monthlyInstallment || 0))}
              </Text>
            </View>
            <View style={[styles.chevronCircle, { backgroundColor: '#FFFBEB' }]}>
              <Ionicons name="chevron-forward" size={14} color="#D97706" />
            </View>
          </TouchableOpacity>
        </View>

        {/* 2. Web-Style Segment Tabs Bar */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.tabsScrollContent}
          style={styles.tabsScroll}
        >
          <TouchableOpacity
            style={[styles.tabButtonScreenshot2, activeTab === 'myChits' && styles.tabButtonActiveScreenshot2]}
            onPress={() => setActiveTab('myChits')}
            activeOpacity={0.8}
          >
            <Ionicons
              name="pie-chart"
              size={15}
              color={activeTab === 'myChits' ? '#FFFFFF' : '#102B63'}
            />
            <Text style={[styles.tabButtonTextScreenshot2, activeTab === 'myChits' && styles.tabButtonTextActiveScreenshot2]}>
              My Portfolio
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.tabButton, activeTab === 'regularPlan' && styles.tabButtonActive]}
            onPress={() => setActiveTab('regularPlan')}
            activeOpacity={0.8}
          >
            <Ionicons
              name="calendar"
              size={15}
              color={activeTab === 'regularPlan' ? Colors.gold.dark : Colors.textSecondary}
            />
            <Text style={[styles.tabButtonText, activeTab === 'regularPlan' && styles.tabButtonTextActive]}>
              Regular (20M)
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.tabButton, activeTab === 'fixedPlan' && styles.tabButtonActive]}
            onPress={() => setActiveTab('fixedPlan')}
            activeOpacity={0.8}
          >
            <Ionicons
              name="grid"
              size={15}
              color={activeTab === 'fixedPlan' ? Colors.gold.dark : Colors.textSecondary}
            />
            <Text style={[styles.tabButtonText, activeTab === 'fixedPlan' && styles.tabButtonTextActive]}>
              Fixed (20M)
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.tabButton, activeTab === 'auctionPlan' && styles.tabButtonActive]}
            onPress={() => setActiveTab('auctionPlan')}
            activeOpacity={0.8}
          >
            <Ionicons
              name="hammer"
              size={15}
              color={activeTab === 'auctionPlan' ? Colors.gold.dark : Colors.textSecondary}
            />
            <Text style={[styles.tabButtonText, activeTab === 'auctionPlan' && styles.tabButtonTextActive]}>
              Auction (20M)
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.tabButton, activeTab === 'prizesRewards' && styles.tabButtonActive]}
            onPress={() => setActiveTab('prizesRewards')}
            activeOpacity={0.8}
          >
            <Ionicons
              name="trophy"
              size={15}
              color={activeTab === 'prizesRewards' ? Colors.gold.dark : Colors.textSecondary}
            />
            <Text style={[styles.tabButtonText, activeTab === 'prizesRewards' && styles.tabButtonTextActive]}>
              Prizes & Notices
            </Text>
          </TouchableOpacity>
        </ScrollView>

        {/* TAB 1: MY PORTFOLIO */}
        {activeTab === 'myChits' && (
          <View style={{ gap: 14 }}>
            {/* Pending Verifications Banner */}
            {pendingRequests.filter((r) => r.status === 'PENDING').length > 0 && (
              <View style={styles.pendingVerifyBanner}>
                <View style={styles.pulsingDot} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.pendingVerifyTitle}>
                    Pending Payment Verifications ({pendingRequests.filter((r) => r.status === 'PENDING').length})
                  </Text>
                  <Text style={styles.pendingVerifySub}>
                    Awaiting branch admin verification. Receipts will update immediately upon approval.
                  </Text>
                </View>
              </View>
            )}

            {/* Quick Pay CTA Bar when due */}
            {upcomingDueThisMonth > 0 ? (
              <View style={styles.alertBanner}>
                <Ionicons name="information-circle" size={20} color="#c2410c" />
                <View style={{ flex: 1 }}>
                  <Text style={styles.alertTitle}>Installment Payment Due</Text>
                  <Text style={styles.alertText}>
                    You have {formatCurrency(upcomingDueThisMonth)} due for this month (Upcoming Due: 15th). Pay online via UPI or Bank Transfer.
                    {pendingDues > upcomingDueThisMonth && ` (Total balance: ${formatCurrency(pendingDues)})`}
                  </Text>
                </View>
              </View>
            ) : pendingDues > 0 ? (
              <View style={styles.alertBanner}>
                <Ionicons name="information-circle" size={20} color="#c2410c" />
                <View style={{ flex: 1 }}>
                  <Text style={styles.alertTitle}>Installment Payment Due</Text>
                  <Text style={styles.alertText}>
                    You have {formatCurrency(pendingDues)} outstanding dues. Pay online via UPI or Bank Transfer.
                  </Text>
                </View>
              </View>
            ) : null}

            {/* Section: My Chit Groups */}
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>My Chit Enrollments ({chits.length})</Text>
              <TouchableOpacity
                style={styles.statementsActionPill}
                onPress={() => setShowStatementsModal(true)}
                activeOpacity={0.8}
              >
                <Ionicons name="document-text-outline" size={13} color={Colors.navy.primary} />
                <Text style={styles.statementsActionText}>All Statements</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.chitsList}>
              {chits.length === 0 ? (
                <View style={styles.emptyCardScreenshot2}>
                  {/* Illustrated Clipboard Card */}
                  <View style={styles.clipboardGraphicBox}>
                    <View style={styles.clipboardLeavesBg}>
                      <Ionicons name="leaf" size={28} color="#93C5FD" style={{ transform: [{ rotate: '-25deg' }] }} />
                      <Ionicons name="leaf" size={32} color="#60A5FA" style={{ transform: [{ rotate: '35deg' }], marginLeft: 14 }} />
                    </View>
                    <View style={styles.clipboardBody}>
                      <View style={styles.clipboardTopClip} />
                      <View style={styles.clipboardRowLine}>
                        <Ionicons name="checkmark-circle" size={14} color="#2563EB" />
                        <View style={styles.clipboardLine} />
                      </View>
                      <View style={styles.clipboardRowLine}>
                        <Ionicons name="checkmark-circle" size={14} color="#2563EB" />
                        <View style={styles.clipboardLine} />
                      </View>
                      <View style={styles.clipboardRowLine}>
                        <Ionicons name="checkmark-circle" size={14} color="#2563EB" />
                        <View style={styles.clipboardLine} />
                      </View>
                    </View>
                    <View style={styles.clipboardPlusBadge}>
                      <Ionicons name="add" size={18} color="#FFFFFF" />
                    </View>
                  </View>

                  <Text style={styles.emptyTitleScreenshot2}>No Active Chit Enrollments</Text>
                  <Text style={styles.emptySubScreenshot2}>
                    You are not currently enrolled in any chit groups. Contact admin to join a savings scheme.
                  </Text>

                  <TouchableOpacity
                    style={styles.chatSupportQuickBtn}
                    onPress={() => navigation.navigate('ChatScreen')}
                    activeOpacity={0.85}
                  >
                    <Ionicons name="chatbubbles" size={16} color="#FFFFFF" />
                    <Text style={styles.chatSupportQuickBtnText}>Chat with Customer Desk</Text>
                  </TouchableOpacity>
                </View>
              ) : (
                chits.map((item, idx) => {
                  const chitVal = item.chitValue || 100000;
                  const prizeVal = chitVal * 0.95;
                  const wReq = pendingWithdrawals.find(
                    (w) =>
                      (w.groupId === item.groupId || w.groupName === item.groupName || w.groupId === item.groupName) &&
                      (!item.ticketNumber || !w.ticketNumber || String(w.ticketNumber).replace(/^#+/, '') === String(item.ticketNumber).replace(/^#+/, ''))
                  );
                  const isDisbursed = item.isWithdrawn || (wReq && wReq.status === 'DISBURSED');
                  const isPending = wReq && wReq.status === 'PENDING_ADMIN_DISBURSAL';

                  const chitForSchedule = isDisbursed && wReq && !item.isWithdrawn
                    ? {
                        ...item,
                        isWithdrawn: true,
                        disbursedMonth: (item as any).disbursedMonth || wReq.disbursedMonth || wReq.monthNumber,
                        withdrawnAt: (item as any).withdrawnAt || wReq.disbursedAt || wReq.requestedAt,
                        withdrawnAmount: (item as any).withdrawnAmount || wReq.eligibleAmount,
                      }
                    : item;

                  const gDetails = getGroupDetails(item.groupId, item.groupName);
                  const scheduleSummary = buildCustomerChitSchedule({
                    customer: customerRecord || user,
                    chit: chitForSchedule,
                    group: gDetails.group,
                    ledgerTransactions: transactions,
                  });
                  const firstUnpaidRow = scheduleSummary.schedule.find((r) => r.status !== 'PAID');
                  const isCurrentMonthPaid =
                    !firstUnpaidRow ||
                    (firstUnpaidRow.monthNumber > 1 && item.paymentStatus === 'PAID') ||
                    (item.paymentStatus === 'PAID' && scheduleSummary.remainingBalanceDue === 0);
                  const targetRow = firstUnpaidRow || scheduleSummary.schedule[scheduleSummary.schedule.length - 1];
                  const nextDueStr = targetRow ? targetRow.dueDate : (item as any)?.dueDate || '15 Oct, 2026';
                  const amountDueForChit = targetRow ? (Math.max(0, targetRow.revisedDue - (targetRow.amountPaid || 0)) || targetRow.revisedDue) : (item.monthlyInstallment || 5000);
                  const duration = Number(item.duration || scheduleSummary.totalDurationMonths || 20);
                  const baseMonthlyDue = Math.round(chitVal / duration);
                  const monthlyInterest = Math.round(chitVal * 0.01); // 1% per month post-disbursal fee
                  const postDrawDue = baseMonthlyDue + monthlyInterest;

                  return (
                    <View key={idx} style={styles.chitCard}>
                      {/* Header Row */}
                      <View style={styles.chitHeader}>
                        <View style={{ flex: 1 }}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                            <Text style={styles.groupTitle}>{item.groupName}</Text>
                            {isCurrentMonthPaid && (
                              <View style={styles.currentMonthPaidBadge}>
                                <Text style={styles.currentMonthPaidBadgeText}>✓ CURRENT MONTH PAID</Text>
                              </View>
                            )}
                          </View>
                          <Text style={styles.ticketSubtitle}>
                            Ticket #{item.ticketNumber} • {scheduleSummary.scheme || item.scheme || 'Fixed'} Plan ({duration}M)
                          </Text>

                          {/* Group Total Members Badge */}
                          <View style={styles.groupMembersPill}>
                            <Ionicons name="people" size={11} color="#92400e" />
                            <Text style={styles.groupMembersPillText}>
                              Total Members: {gDetails.totalMembers} ({gDetails.enrolledCount} Enrolled)
                            </Text>
                          </View>
                        </View>
                        <View style={[styles.activePlanBadge, isCurrentMonthPaid && { backgroundColor: '#d1fae5' }]}>
                          <Text style={[styles.activePlanText, isCurrentMonthPaid && { color: '#065f46' }]}>
                            {isCurrentMonthPaid ? 'ADVANCE ELIGIBLE' : item.paymentStatus || 'ACTIVE'}
                          </Text>
                        </View>
                      </View>

                      <View style={styles.cardDivider} />

                      {/* Disbursed Prize & 1% Interest Repayment Breakdown Box */}
                      <View style={styles.disbursalCardMobile}>
                        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                          <View>
                            <Text style={styles.disbursalLabel}>
                              {isDisbursed ? 'DISBURSED PRIZE (95%)' : 'ELIGIBLE PRIZE (95%)'}
                            </Text>
                            <Text style={styles.disbursalValGold}>{formatCurrency(prizeVal)}</Text>
                            <Text style={styles.disbursalNote}>Net after 5% foreman fee</Text>
                          </View>
                          <View style={{ alignItems: 'flex-end' }}>
                            <Text style={styles.disbursalLabel}>REPAYMENT (+1% INT)</Text>
                            <Text style={styles.disbursalValWhite}>{formatCurrency(postDrawDue)}/mo</Text>
                            <Text style={styles.disbursalNote}>Base due + 1% interest</Text>
                          </View>
                        </View>

                        <View style={styles.disbursalSubDivider} />

                        <View style={styles.disbursalSubRow}>
                          <View>
                            <Text style={styles.disbursalSubLabel}>TOTAL PAYABLE</Text>
                            <Text style={styles.disbursalSubVal}>{formatCurrency(scheduleSummary.totalDueAmount)}</Text>
                          </View>
                          <View style={{ alignItems: 'center' }}>
                            <Text style={styles.disbursalSubLabel}>TOTAL PAID</Text>
                            <Text style={[styles.disbursalSubVal, { color: '#059669' }]}>
                              {formatCurrency(scheduleSummary.totalPaidAmount)}
                            </Text>
                          </View>
                          <View style={{ alignItems: 'flex-end' }}>
                            <Text style={styles.disbursalSubLabel}>REMAINING BALANCE</Text>
                            <Text style={[styles.disbursalSubVal, { color: '#dc2626' }]}>
                              {formatCurrency(scheduleSummary.remainingBalanceDue)}
                            </Text>
                          </View>
                        </View>
                      </View>

                      {/* Action Bar (Pay Now / Pay in Advance, Due Chart, Claim Prize) */}
                      <View style={styles.cardActionRow}>
                        <TouchableOpacity
                          style={[styles.payNowBtn, isCurrentMonthPaid && { backgroundColor: '#d97706' }]}
                          onPress={() => handleOpenPay(item, isCurrentMonthPaid, amountDueForChit, targetRow?.monthNumber)}
                          activeOpacity={0.85}
                        >
                          <Ionicons name={isCurrentMonthPaid ? "arrow-forward-circle-outline" : "card-outline"} size={14} color={Colors.white} />
                          <Text style={styles.payNowBtnText}>
                            {isCurrentMonthPaid ? 'Pay in Advance' : 'Pay Now'}
                          </Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={styles.scheduleBtn}
                          onPress={() =>
                            navigation.navigate('CustomerSchedule', {
                              customer: customerRecord,
                              chit: item,
                            })
                          }
                          activeOpacity={0.8}
                        >
                          <Ionicons name="calendar-outline" size={13} color={Colors.text} />
                          <Text style={styles.scheduleBtnText}>Due Chart</Text>
                        </TouchableOpacity>

                        {isDisbursed ? (
                          <View style={styles.disbursedPill}>
                            <Ionicons name="checkmark-circle" size={13} color="#065f46" />
                            <Text style={styles.disbursedText}>Disbursed</Text>
                          </View>
                        ) : isPending ? (
                          <View style={styles.pendingClaimPill}>
                            <Text style={styles.pendingClaimText}>In Review</Text>
                          </View>
                        ) : (
                          <TouchableOpacity
                            style={styles.claimPrizeBtn}
                            onPress={() => handleOpenWithdraw(item)}
                            activeOpacity={0.8}
                          >
                            <Ionicons name="trophy-outline" size={13} color={Colors.gold.dark} />
                            <Text style={styles.claimPrizeBtnText}>Claim</Text>
                          </TouchableOpacity>
                        )}
                      </View>
                    </View>
                  );
                })
              )}
            </View>

            {/* Official Company Bank & UPI Transfer Card */}
            <View style={styles.bankCard}>
              <View style={styles.bankTopRow}>
                <View style={styles.bankIconCircle}>
                  <Ionicons name="shield-checkmark" size={20} color={Colors.navy.primary} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.bankCardTitle}>Official Payment Account</Text>
                  <Text style={styles.bankCardSub}>{companyBank?.bankName || 'HDFC Bank'} • Verified Direct Deposit</Text>
                </View>
                <TouchableOpacity
                  style={styles.viewQrPill}
                  onPress={() => setShowQrModal(companyBank)}
                  activeOpacity={0.8}
                >
                  <Ionicons name="qr-code-outline" size={14} color={Colors.navy.primary} />
                  <Text style={styles.viewQrPillText}>QR</Text>
                </TouchableOpacity>
              </View>

              <View style={styles.bankGrid}>
                <View style={styles.bankDetailItem}>
                  <Text style={styles.bLabel}>HOLDER</Text>
                  <Text style={styles.bVal}>{companyBank?.accountHolderName || 'Jenista Chits Pvt Ltd'}</Text>
                </View>
                <View style={styles.bankDetailItem}>
                  <Text style={styles.bLabel}>A/C NUMBER</Text>
                  <TouchableOpacity
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}
                    onPress={() => copyToClipboard(companyBank?.accountNumber || '', 'acc')}
                  >
                    <Text style={styles.bValMono}>{companyBank?.accountNumber || '50200084729104'}</Text>
                    <Ionicons name="copy-outline" size={12} color={Colors.navy.primary} />
                  </TouchableOpacity>
                </View>
                <View style={styles.bankDetailItem}>
                  <Text style={styles.bLabel}>IFSC</Text>
                  <TouchableOpacity
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}
                    onPress={() => copyToClipboard(companyBank?.ifscCode || companyBank?.ifsc || '', 'ifsc')}
                  >
                    <Text style={styles.bValMono}>{companyBank?.ifscCode || companyBank?.ifsc || 'HDFC0000123'}</Text>
                    <Ionicons name="copy-outline" size={12} color={Colors.navy.primary} />
                  </TouchableOpacity>
                </View>
                <View style={styles.bankDetailItem}>
                  <Text style={styles.bLabel}>UPI ID</Text>
                  <TouchableOpacity
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}
                    onPress={() => copyToClipboard(companyBank?.upiId || 'jenistachits@hdfcbank', 'upi')}
                  >
                    <Text style={styles.bValGold}>{companyBank?.upiId || 'jenistachits@hdfcbank'}</Text>
                    <Ionicons name="copy-outline" size={12} color={Colors.gold.dark} />
                  </TouchableOpacity>
                </View>
              </View>
            </View>

            {/* Recent Transactions List with Print Receipt */}
            <View style={{ paddingHorizontal: 16 }}>
              <View style={styles.sectionHeader}>
                <Text style={styles.sectionTitle}>Recent Receipts ({transactions.length})</Text>
                <TouchableOpacity onPress={() => setShowStatementsModal(true)}>
                  <Text style={styles.viewAllText}>View All</Text>
                </TouchableOpacity>
              </View>

              {transactions.length === 0 ? (
                <View style={styles.emptyCardSmall}>
                  <Text style={{ fontSize: 12, color: Colors.textMuted }}>No transactions recorded yet.</Text>
                </View>
              ) : (
                transactions.slice(0, 5).map((t, idx) => (
                  <View key={idx} style={styles.trxRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.trxTitle} numberOfLines={1}>
                        {t.description || 'Chit Installment Payment'}
                      </Text>
                      <Text style={styles.trxMeta}>
                        {formatDate(t.date)} • Ref: {t.id}
                      </Text>
                    </View>
                    <View style={{ alignItems: 'flex-end', gap: 4 }}>
                      <Text style={styles.trxAmount}>+{formatCurrency(t.amount)}</Text>
                      <TouchableOpacity
                        style={styles.printReceiptBtn}
                        onPress={() =>
                          generateAndShareReceipt({
                            receiptNo: t.id,
                            date: t.date,
                            customerName: user?.name,
                            customerId: user?.id,
                            customerMobile: user?.phone,
                            amount: t.amount,
                            description: t.description,
                            referenceNo: t.reference,
                          })
                        }
                        activeOpacity={0.8}
                      >
                        <Ionicons name="print-outline" size={11} color={Colors.navy.primary} />
                        <Text style={styles.printReceiptText}>Receipt</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                ))
              )}
            </View>
          </View>
        )}

        {/* TAB 2: REGULAR PLAN SCHEDULE (20M) */}
        {activeTab === 'regularPlan' && (
          <View style={styles.planScheduleContainer}>
            <View style={styles.planHeaderCard}>
              <Text style={styles.planHeaderBadge}>OFFICIAL BROCHURE PLAN</Text>
              <Text style={styles.planHeaderTitle}>Regular Scheme (20 Months)</Text>
              <Text style={styles.planHeaderSub}>
                Low dues starting from 3.75%, guaranteed prize payouts up to 95%, total dues capped at 84.35%.
              </Text>

              {/* Category Pills */}
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 12 }}>
                {defaultRegularCategories.map((cat) => (
                  <TouchableOpacity
                    key={cat.id}
                    style={[styles.catPill, selectedRegularCat === cat.value && styles.catPillActive]}
                    onPress={() => setSelectedRegularCat(cat.value)}
                  >
                    <Text
                      style={[styles.catPillText, selectedRegularCat === cat.value && styles.catPillTextActive]}
                    >
                      {formatCurrency(cat.value)}
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            </View>

            {/* Schedule Table */}
            <View style={styles.scheduleTableCard}>
              <View style={styles.scheduleTableHeader}>
                <Text style={[styles.scheduleThText, { width: 50 }]}>MONTH</Text>
                <Text style={[styles.scheduleThText, { flex: 1, textAlign: 'center' }]}>INSTALLMENT</Text>
                <Text style={[styles.scheduleThText, { flex: 1, textAlign: 'right' }]}>PRIZE MONEY</Text>
              </View>
              {regularPlan.schedule.map((row) => (
                <View key={row.month} style={styles.scheduleTableRow}>
                  <Text style={[styles.scheduleTdText, { width: 50, fontWeight: '800' }]}>M{row.month}</Text>
                  <Text style={[styles.scheduleTdText, { flex: 1, textAlign: 'center', color: Colors.navy.primary }]}>
                    {formatCurrency(row.due)}
                  </Text>
                  <Text style={[styles.scheduleTdText, { flex: 1, textAlign: 'right', color: Colors.gold.dark, fontWeight: '800' }]}>
                    {row.isCompany ? 'Company' : formatCurrency(row.payment)}
                  </Text>
                </View>
              ))}
              {/* TOTAL Row */}
              <View style={[styles.scheduleTableRow, { backgroundColor: '#fef3c7', borderTopWidth: 2, borderTopColor: '#f59e0b' }]}>
                <Text style={[styles.scheduleTdText, { width: 50, fontWeight: '900', color: Colors.navy.primary }]}>TOTAL</Text>
                <Text style={[styles.scheduleTdText, { flex: 1, textAlign: 'center', color: Colors.navy.primary, fontWeight: '900' }]}>
                  {formatCurrency(regularPlan.totalDue)}
                </Text>
                <Text style={[styles.scheduleTdText, { flex: 1, textAlign: 'right', color: Colors.gold.dark, fontWeight: '900' }]}>
                  {formatCurrency(regularPlan.maxPayout)}
                </Text>
              </View>
            </View>
          </View>
        )}

        {/* TAB 3: FIXED PLAN SCHEDULE (20M) */}
        {activeTab === 'fixedPlan' && (
          <View style={styles.planScheduleContainer}>
            <View style={[styles.planHeaderCard, { backgroundColor: '#064e3b' }]}>
              <Text style={[styles.planHeaderBadge, { backgroundColor: '#a7f3d0', color: '#065f46' }]}>
                FIXED PLAN SCHEME
              </Text>
              <Text style={styles.planHeaderTitle}>Fixed Plan (20 Months)</Text>
              <Text style={styles.planHeaderSub}>
                Predetermined fixed monthly installments with increasing payout multipliers up to 114%.
              </Text>

              {/* Category Pills */}
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 12 }}>
                {defaultFixedCategories.map((cat) => (
                  <TouchableOpacity
                    key={cat.id}
                    style={[styles.catPill, selectedFixedCat === cat.value && styles.catPillActive]}
                    onPress={() => setSelectedFixedCat(cat.value)}
                  >
                    <Text
                      style={[styles.catPillText, selectedFixedCat === cat.value && styles.catPillTextActive]}
                    >
                      {formatCurrency(cat.value)}
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            </View>

            {/* Schedule Table */}
            <View style={styles.scheduleTableCard}>
              <View style={styles.scheduleTableHeader}>
                <Text style={[styles.scheduleThText, { width: 50 }]}>MONTH</Text>
                <Text style={[styles.scheduleThText, { flex: 1, textAlign: 'center' }]}>FIXED DUE</Text>
                <Text style={[styles.scheduleThText, { flex: 1, textAlign: 'right' }]}>PAYOUT</Text>
              </View>
              {fixedPlan.schedule.map((row) => (
                <View key={row.month} style={styles.scheduleTableRow}>
                  <Text style={[styles.scheduleTdText, { width: 50, fontWeight: '800' }]}>M{row.month}</Text>
                  <Text style={[styles.scheduleTdText, { flex: 1, textAlign: 'center', color: Colors.navy.primary }]}>
                    {formatCurrency(row.due)}
                  </Text>
                  <Text style={[styles.scheduleTdText, { flex: 1, textAlign: 'right', color: row.isCompany ? '#1e293b' : '#047857', fontWeight: '800' }]}>
                    {row.isCompany ? 'COMPANY' : formatCurrency(row.payout)}
                  </Text>
                </View>
              ))}
              {/* TOTAL Row */}
              <View style={[styles.scheduleTableRow, { backgroundColor: '#f1f5f9', borderTopWidth: 2, borderTopColor: '#cbd5e1' }]}>
                <Text style={[styles.scheduleTdText, { width: 50, fontWeight: '900', color: Colors.navy.primary }]}>TOTAL</Text>
                <Text style={[styles.scheduleTdText, { flex: 1, textAlign: 'center', color: Colors.navy.primary, fontWeight: '900' }]}>
                  {formatCurrency(fixedPlan.totalDue)}
                </Text>
                <Text style={[styles.scheduleTdText, { flex: 1, textAlign: 'right', color: '#047857', fontWeight: '900' }]}>
                  {formatCurrency(fixedPlan.maxPayout)}
                </Text>
              </View>
            </View>
          </View>
        )}

        {/* TAB 4: AUCTION PLAN SCHEDULE (20M) */}
        {activeTab === 'auctionPlan' && (
          <View style={styles.planScheduleContainer}>
            <View style={[styles.planHeaderCard, { backgroundColor: '#581c87' }]}>
              <Text style={[styles.planHeaderBadge, { backgroundColor: '#e9d5ff', color: '#6b21a8' }]}>
                AUCTION REVERSE BID
              </Text>
              <Text style={styles.planHeaderTitle}>Auction Scheme (20 Months)</Text>
              <Text style={styles.planHeaderSub}>
                Transparent reverse bidding capped at 30% discount. Dividends distributed to members monthly.
              </Text>

              {/* Category Pills */}
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 12 }}>
                {defaultAuctionCategories.map((cat) => (
                  <TouchableOpacity
                    key={cat.id}
                    style={[styles.catPill, selectedAuctionCat === cat.value && styles.catPillActive]}
                    onPress={() => setSelectedAuctionCat(cat.value)}
                  >
                    <Text
                      style={[styles.catPillText, selectedAuctionCat === cat.value && styles.catPillTextActive]}
                    >
                      {formatCurrency(cat.value)}
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            </View>

            {/* Schedule Table */}
            <View style={styles.scheduleTableCard}>
              <View style={styles.scheduleTableHeader}>
                <Text style={[styles.scheduleThText, { width: 45 }]}>MO</Text>
                <Text style={[styles.scheduleThText, { flex: 1, textAlign: 'center' }]}>NET DUE</Text>
                <Text style={[styles.scheduleThText, { flex: 0.9, textAlign: 'center' }]}>DIVIDEND</Text>
                <Text style={[styles.scheduleThText, { flex: 1, textAlign: 'right' }]}>PRIZE</Text>
              </View>
              {auctionPlan.schedule.map((row) => (
                <View key={row.month} style={styles.scheduleTableRow}>
                  <Text style={[styles.scheduleTdText, { width: 45, fontWeight: '800' }]}>M{row.month}</Text>
                  <Text style={[styles.scheduleTdText, { flex: 1, textAlign: 'center', color: Colors.navy.primary }]}>
                    {formatCurrency(row.netDue)}
                  </Text>
                  <Text style={[styles.scheduleTdText, { flex: 0.9, textAlign: 'center', color: '#047857' }]}>
                    {row.dividend > 0 ? `+${formatCurrency(row.dividend)}` : '—'}
                  </Text>
                  <Text style={[styles.scheduleTdText, { flex: 1, textAlign: 'right', color: '#6b21a8', fontWeight: '800' }]}>
                    {formatCurrency(row.payout)}
                  </Text>
                </View>
              ))}
            </View>
          </View>
        )}

        {/* TAB 5: PRIZES, REWARDS & ANNOUNCEMENTS */}
        {activeTab === 'prizesRewards' && (
          <View style={styles.prizesRewardsContainer}>
            {/* Festive Dividend Promotion Banner */}
            <View style={styles.festivePromoCard}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <View style={styles.trophyCircle}>
                  <Ionicons name="sparkles" size={20} color={Colors.gold.primary} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.festivePromoTag}>FESTIVAL PRIVILEGE 2026</Text>
                  <Text style={styles.festivePromoTitle}>1% Festive Dividend Credit</Text>
                  <Text style={styles.festivePromoSub}>
                    Pay before the 10th of every month to receive direct dividend cashback applied to your account.
                  </Text>
                </View>
              </View>
            </View>

            {/* Prize Claims & Disbursals Section */}
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>Prize Money Claims & Disbursals</Text>
            </View>

            {chits.length === 0 && pendingWithdrawals.length === 0 ? (
              <View style={styles.emptyCard}>
                <Ionicons name="trophy-outline" size={36} color={Colors.textMuted} />
                <Text style={styles.emptyTitle}>No Prize Claims Yet</Text>
                <Text style={styles.emptySub}>
                  When you win an auction or complete a fixed plan, claim your prize payout here.
                </Text>
              </View>
            ) : (
              <View style={{ gap: 10, paddingHorizontal: 16 }}>
                {chits.map((item, idx) => {
                  const chitVal = item.chitValue || 100000;
                  const netPrize = chitVal * 0.95;
                  const wReq = pendingWithdrawals.find(
                    (w) =>
                      (w.groupId === item.groupId || w.groupName === item.groupName || w.groupId === item.groupName) &&
                      (!item.ticketNumber || !w.ticketNumber || String(w.ticketNumber).replace(/^#+/, '') === String(item.ticketNumber).replace(/^#+/, ''))
                  );
                  const isDisbursed = item.isWithdrawn || (wReq && wReq.status === 'DISBURSED');
                  const isPending = wReq && wReq.status === 'PENDING_ADMIN_DISBURSAL';

                  return (
                    <View key={`prize-${idx}`} style={styles.prizeCard}>
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.prizeCardTitle}>{item.groupName}</Text>
                          <Text style={styles.prizeCardSub}>
                            Ticket #{item.ticketNumber} • Value: {formatCurrency(chitVal)}
                          </Text>
                        </View>
                        <View
                          style={[
                            styles.prizeStatusPill,
                            isDisbursed
                              ? styles.prizeStatusDisbursed
                              : isPending
                                ? styles.prizeStatusPending
                                : styles.prizeStatusReady,
                          ]}
                        >
                          <Text
                            style={[
                              styles.prizeStatusText,
                              isDisbursed
                                ? { color: '#065f46' }
                                : isPending
                                  ? { color: '#92400e' }
                                  : { color: Colors.navy.primary },
                            ]}
                          >
                            {isDisbursed ? '✓ DISBURSED' : isPending ? '⏳ UNDER REVIEW' : 'ELIGIBLE'}
                          </Text>
                        </View>
                      </View>

                      <View style={styles.prizeCardDivider} />

                      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                        <View>
                          <Text style={styles.subLabel}>NET PRIZE (95%)</Text>
                          <Text style={[styles.mainVal, { color: Colors.gold.dark }]}>{formatCurrency(netPrize)}</Text>
                        </View>

                        {!isDisbursed && !isPending && (
                          <TouchableOpacity
                            style={styles.claimPrizeActionBtn}
                            onPress={() => handleOpenWithdraw(item)}
                            activeOpacity={0.85}
                          >
                            <Ionicons name="wallet-outline" size={14} color={Colors.white} />
                            <Text style={styles.claimPrizeActionText}>Claim Prize</Text>
                          </TouchableOpacity>
                        )}

                        {isPending && (
                          <Text style={styles.pendingReviewNotice}>
                            Payment details submitted. Disbursal in progress.
                          </Text>
                        )}

                        {isDisbursed && (
                          <View style={{ alignItems: 'flex-end' }}>
                            <Text style={{ fontSize: 11, color: '#059669', fontWeight: '800' }}>
                              Transferred to Bank/UPI
                            </Text>
                            <Text style={{ fontSize: 10, color: Colors.textMuted }}>
                              Ref: {wReq?.id || 'DISBURSED'}
                            </Text>
                          </View>
                        )}
                      </View>
                    </View>
                  );
                })}
              </View>
            )}

            {/* Company Announcements & Circulars */}
            <View style={[styles.sectionHeader, { marginTop: 14 }]}>
              <Text style={styles.sectionTitle}>Company Notices & Broadcasts</Text>
              <View style={styles.annBadge}>
                <Text style={styles.annBadgeText}>{announcements.length} Active</Text>
              </View>
            </View>

            <View style={{ gap: 10, paddingHorizontal: 16 }}>
              {announcements.map((ann) => (
                <View key={ann.id} style={styles.announcementCard}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                    <View style={styles.annCategoryPill}>
                      <Text style={styles.annCategoryText}>{ann.category.replace('_', ' ')}</Text>
                    </View>
                    <Text style={styles.annDateText}>{formatDate(ann.publishedAt)}</Text>
                  </View>
                  <Text style={styles.annTitle}>{ann.title}</Text>
                  <Text style={styles.annContent}>{ann.content}</Text>
                  <View style={styles.annFooter}>
                    <Ionicons name="shield-checkmark" size={12} color={Colors.gold.dark} />
                    <Text style={styles.annAuthor}>Verified Notice by {ann.author}</Text>
                  </View>
                </View>
              ))}
            </View>

            {/* Member Referral Reward Card */}
            <View style={styles.referralHeroCard}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <View style={[styles.trophyCircle, { backgroundColor: '#3b82f6' }]}>
                  <Ionicons name="gift" size={20} color={Colors.white} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.referralHeroTitle}>Member Referral Rewards</Text>
                  <Text style={styles.referralHeroSub}>
                    Earn 0.5% dividend bonus credit for every friend or colleague who joins Jenista Chits through your link.
                  </Text>
                </View>
              </View>
              <TouchableOpacity
                style={styles.referralHeroCopyBtn}
                onPress={() => copyToClipboard(`https://jenistachits.com/register?ref=${user?.id}`, 'ref-link-tab')}
                activeOpacity={0.8}
              >
                <Ionicons name="share-social-outline" size={15} color={Colors.white} />
                <Text style={styles.referralHeroCopyText}>
                  {copiedKey === 'ref-link-tab' ? '✓ Link Copied' : 'Share My Referral Link'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {/* 3. MODAL: SUBMIT PAYMENT */}
        {paymentModalChit && (
          <Modal visible transparent animationType="fade" onRequestClose={() => setPaymentModalChit(null)}>
            <View style={styles.modalOverlay}>
              <View style={styles.modalCard}>
                <View style={styles.modalHeader}>
                  <View>
                    <Text style={styles.modalTitle}>
                      {isAdvancePayment ? 'Pay in Advance' : 'Submit Payment'}
                    </Text>
                    <Text style={styles.modalSubtitle}>
                      {paymentModalChit.groupName} • Ticket #{paymentModalChit.ticketNumber}
                      {isAdvancePayment ? ' • Advance Pay' : ''}
                    </Text>
                  </View>
                  <TouchableOpacity onPress={() => setPaymentModalChit(null)}>
                    <Ionicons name="close" size={22} color={Colors.textSecondary} />
                  </TouchableOpacity>
                </View>

                <ScrollView style={{ maxHeight: 420 }} showsVerticalScrollIndicator={false}>
                  {(() => {
                    const modalWReq = pendingWithdrawals.find(
                      (w: any) =>
                        w.status === 'DISBURSED' &&
                        (w.groupId === paymentModalChit.groupId || w.groupName === paymentModalChit.groupName || w.groupId === paymentModalChit.groupName) &&
                        (!paymentModalChit.ticketNumber || !w.ticketNumber || String(w.ticketNumber).replace(/^#+/, '') === String(paymentModalChit.ticketNumber).replace(/^#+/, ''))
                    );
                    const modalChitMerged =
                      modalWReq && !paymentModalChit.isWithdrawn
                        ? {
                            ...paymentModalChit,
                            isWithdrawn: true,
                            disbursedMonth: paymentModalChit.disbursedMonth || modalWReq.disbursedMonth || modalWReq.monthNumber,
                            withdrawnAt: paymentModalChit.withdrawnAt || modalWReq.disbursedAt || modalWReq.requestedAt,
                            withdrawnAmount: paymentModalChit.withdrawnAmount || modalWReq.eligibleAmount,
                          }
                        : paymentModalChit;
                    const gD = getGroupDetails(paymentModalChit.groupId, paymentModalChit.groupName);
                    const modalSumm = buildCustomerChitSchedule({
                      customer: customerRecord || user,
                      chit: modalChitMerged,
                      group: gD.group,
                      ledgerTransactions: transactions,
                    });
                    const mRow = modalSumm.schedule.find((r) => r.monthNumber === (paymentModalMonth || 1));
                    if (!mRow) return null;
                    return (
                      <View style={{ backgroundColor: '#FFFBEB', borderColor: '#FDE68A', borderWidth: 1, borderRadius: 10, padding: 10, marginBottom: 12, gap: 4 }}>
                        <Text style={{ fontSize: 11, fontWeight: '800', color: '#92400E', marginBottom: 2 }}>
                          MONTH {mRow.monthNumber} ({mRow.monthName}) BREAKDOWN
                        </Text>
                        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                          <Text style={{ fontSize: 11, color: '#78350F', fontWeight: '600' }}>Base Installment Due:</Text>
                          <Text style={{ fontSize: 11, color: '#78350F', fontWeight: '800' }}>{formatCurrency(mRow.originalDue)}</Text>
                        </View>
                        {mRow.interestCharge > 0 && (
                          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                            <Text style={{ fontSize: 11, color: '#6D28D9', fontWeight: '600' }}>
                              Post-Draw Prize Fee (+{modalSumm.postDrawInterestPct}%):
                            </Text>
                            <Text style={{ fontSize: 11, color: '#6D28D9', fontWeight: '800' }}>
                              +{formatCurrency(mRow.interestCharge)}
                            </Text>
                          </View>
                        )}
                        {mRow.amountPaid > 0 && (
                          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                            <Text style={{ fontSize: 11, color: '#047857', fontWeight: '600' }}>Already Paid:</Text>
                            <Text style={{ fontSize: 11, color: '#047857', fontWeight: '800' }}>-{formatCurrency(mRow.amountPaid)}</Text>
                          </View>
                        )}
                        <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingTop: 4, borderTopWidth: 1, borderTopColor: '#FDE68A' }}>
                          <Text style={{ fontSize: 12, color: '#0F172A', fontWeight: '800' }}>Total Payable Amount:</Text>
                          <Text style={{ fontSize: 12, color: '#0F172A', fontWeight: '900' }}>
                            {formatCurrency(Math.max(0, mRow.revisedDue - (mRow.amountPaid || 0)) || mRow.revisedDue)}
                          </Text>
                        </View>
                      </View>
                    );
                  })()}
                  <Text style={styles.inputLabel}>
                    {isAdvancePayment ? 'ADVANCE PAYMENT AMOUNT (₹)' : 'PAYMENT AMOUNT (₹)'}
                  </Text>
                  <TextInput
                    style={styles.modalInput}
                    keyboardType="numeric"
                    value={payAmount}
                    onChangeText={setPayAmount}
                    placeholder="Installment amount"
                  />

                  <Text style={[styles.inputLabel, { marginTop: 12 }]}>PAYMENT METHOD</Text>
                  <View style={styles.modeRow}>
                    {(['UPI', 'Bank Transfer', 'Cash'] as const).map((m) => (
                      <TouchableOpacity
                        key={m}
                        style={[styles.modePill, payMode === m && styles.modePillActive]}
                        onPress={() => setPayMode(m)}
                      >
                        <Text style={[styles.modeText, payMode === m && styles.modeTextActive]}>{m}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>

                  {payMode !== 'Cash' && (
                    <>
                      <Text style={[styles.inputLabel, { marginTop: 12 }]}>
                        TRANSACTION / UTR REFERENCE NUMBER (12 DIGITS) <Text style={{ color: Colors.danger }}>*</Text>
                      </Text>
                      <TextInput
                        style={styles.modalInput}
                        value={payRefNo}
                        onChangeText={(text) => setPayRefNo(sanitizeUtr(text, 12))}
                        placeholder="e.g. 12-digit numeric UTR 329048102948"
                        keyboardType="numeric"
                        maxLength={12}
                      />
                    </>
                  )}

                  {/* Admin-Configured Receiving Bank Account & QR */}
                  {companyBank && (
                    <View style={styles.modalBankBox}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 8, paddingBottom: 6, borderBottomWidth: 1, borderColor: Colors.borderLight }}>
                        <Ionicons name="shield-checkmark" size={15} color={Colors.navy.primary} />
                        <Text style={styles.modalBankBoxTitle}>Receiving Company Bank Account (Admin Configured)</Text>
                      </View>

                      {/* UPI QR Display */}
                      {payMode === 'UPI' && (
                        <View style={{ alignItems: 'center', paddingVertical: 8 }}>
                          {companyBank.qrCodeUrl || companyBank.qrCode ? (
                            <Image
                              source={{ uri: companyBank.qrCodeUrl || companyBank.qrCode }}
                              style={{ width: 140, height: 140, borderRadius: 10, borderWidth: 1, borderColor: '#e2e8f0', backgroundColor: '#FFFFFF' }}
                              resizeMode="contain"
                            />
                          ) : (
                            <View style={{ width: 110, height: 110, backgroundColor: '#f1f5f9', borderRadius: 10, alignItems: 'center', justifyContent: 'center' }}>
                              <Ionicons name="qr-code" size={54} color={Colors.navy.primary} />
                            </View>
                          )}
                          <Text style={{ fontSize: 10, color: Colors.textSecondary, marginTop: 6 }}>
                            Scan UPI QR via GPay, PhonePe, Paytm, or BHIM
                          </Text>

                          {/* UPI ID with Copy */}
                          <TouchableOpacity
                            style={{ flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#fde68a', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 8, marginTop: 6 }}
                            onPress={() => copyToClipboard(companyBank.upiId || 'jenistachits@hdfcbank', 'modal-upi')}
                            activeOpacity={0.8}
                          >
                            <Text style={{ fontSize: 11, fontWeight: '800', color: '#92400e' }}>
                              {companyBank.upiId || 'jenistachits@hdfcbank'}
                            </Text>
                            <Ionicons name="copy-outline" size={13} color={Colors.gold.dark} />
                          </TouchableOpacity>
                        </View>
                      )}

                      {/* Bank Transfer Details with Copy */}
                      <View style={{ gap: 4, marginTop: 4 }}>
                        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                          <Text style={{ fontSize: 10, fontWeight: '700', color: Colors.textSecondary }}>BANK</Text>
                          <Text style={{ fontSize: 11, fontWeight: '800', color: Colors.text }}>{companyBank?.bankName}</Text>
                        </View>
                        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                          <Text style={{ fontSize: 10, fontWeight: '700', color: Colors.textSecondary }}>A/C NUMBER</Text>
                          <TouchableOpacity
                            style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}
                            onPress={() => copyToClipboard(companyBank?.accountNumber, 'modal-acc')}
                          >
                            <Text style={{ fontSize: 11, fontWeight: '800', fontFamily: 'monospace', color: Colors.navy.primary }}>
                              {companyBank?.accountNumber}
                            </Text>
                            <Ionicons name="copy-outline" size={12} color={Colors.navy.primary} />
                          </TouchableOpacity>
                        </View>
                        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                          <Text style={{ fontSize: 10, fontWeight: '700', color: Colors.textSecondary }}>IFSC</Text>
                          <TouchableOpacity
                            style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}
                            onPress={() => copyToClipboard(companyBank?.ifscCode || companyBank?.ifsc, 'modal-ifsc')}
                          >
                            <Text style={{ fontSize: 11, fontWeight: '800', fontFamily: 'monospace', color: Colors.navy.primary }}>
                              {companyBank?.ifscCode || companyBank?.ifsc}
                            </Text>
                            <Ionicons name="copy-outline" size={12} color={Colors.navy.primary} />
                          </TouchableOpacity>
                        </View>
                        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                          <Text style={{ fontSize: 10, fontWeight: '700', color: Colors.textSecondary }}>BENEFICIARY</Text>
                          <Text style={{ fontSize: 11, fontWeight: '700', color: Colors.text }}>
                            {companyBank?.accountHolderName || 'Jenista Chits Pvt Ltd'}
                          </Text>
                        </View>
                      </View>
                    </View>
                  )}

                  <TouchableOpacity
                    style={[styles.submitActionBtn, paySubmitting && { opacity: 0.6 }]}
                    onPress={submitPaymentRequest}
                    disabled={paySubmitting}
                  >
                    <Text style={styles.submitActionBtnText}>
                      {paySubmitting ? 'Submitting...' : 'Submit Payment for Verification'}
                    </Text>
                  </TouchableOpacity>
                </ScrollView>
              </View>
            </View>
          </Modal>
        )}

        {/* 4. MODAL: CLAIM PRIZE / WITHDRAW */}
        {withdrawModalChit && (
          <Modal visible transparent animationType="fade" onRequestClose={() => setWithdrawModalChit(null)}>
            <View style={styles.modalOverlay}>
              <View style={styles.modalCard}>
                <View style={styles.modalHeader}>
                  <View>
                    <Text style={styles.modalTitle}>Claim Chit Prize Money</Text>
                    <Text style={styles.modalSubtitle}>
                      {withdrawModalChit.groupName} • Ticket #{withdrawModalChit.ticketNumber}
                    </Text>
                  </View>
                  <TouchableOpacity onPress={() => setWithdrawModalChit(null)}>
                    <Ionicons name="close" size={22} color={Colors.textSecondary} />
                  </TouchableOpacity>
                </View>

                <ScrollView style={{ maxHeight: 420 }} showsVerticalScrollIndicator={false}>
                  {/* Prize Breakdown */}
                  <View style={styles.prizeBanner}>
                    <Text style={styles.prizeBannerLabel}>Net Payout (95% after 5% foreman fee):</Text>
                    <Text style={styles.prizeBannerAmount}>
                      {formatCurrency((withdrawModalChit.chitValue || 100000) * 0.95)}
                    </Text>
                  </View>

                  <Text style={styles.inputLabel}>RECEIVING METHOD</Text>
                  <View style={styles.modeRow}>
                    {(['Bank Transfer', 'UPI'] as const).map((m) => (
                      <TouchableOpacity
                        key={m}
                        style={[styles.modePill, withdrawPayoutMethod === m && styles.modePillActive]}
                        onPress={() => setWithdrawPayoutMethod(m)}
                      >
                        <Text style={[styles.modeText, withdrawPayoutMethod === m && styles.modeTextActive]}>
                          {m}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>

                  {withdrawPayoutMethod === 'Bank Transfer' ? (
                    <>
                      <Text style={[styles.inputLabel, { marginTop: 10 }]}>BANK NAME</Text>
                      <TextInput
                        style={styles.modalInput}
                        value={bankName}
                        onChangeText={setBankName}
                        placeholder="e.g. State Bank of India"
                      />

                      <Text style={[styles.inputLabel, { marginTop: 10 }]}>ACCOUNT NUMBER *</Text>
                      <TextInput
                        style={styles.modalInput}
                        value={accNo}
                        onChangeText={setAccNo}
                        keyboardType="numeric"
                        placeholder="Your bank account number"
                      />

                      <Text style={[styles.inputLabel, { marginTop: 10 }]}>IFSC CODE *</Text>
                      <TextInput
                        style={styles.modalInput}
                        value={ifsc}
                        onChangeText={setIfsc}
                        placeholder="Bank IFSC code"
                        autoCapitalize="characters"
                      />
                    </>
                  ) : (
                    <>
                      <Text style={[styles.inputLabel, { marginTop: 10 }]}>UPI ID *</Text>
                      <TextInput
                        style={styles.modalInput}
                        value={upiId}
                        onChangeText={setUpiId}
                        placeholder="e.g. yourname@okaxis"
                        autoCapitalize="none"
                      />
                    </>
                  )}

                  <TouchableOpacity
                    style={[styles.submitActionBtn, withdrawSubmitting && { opacity: 0.6 }]}
                    onPress={submitWithdrawalRequest}
                    disabled={withdrawSubmitting}
                  >
                    <Text style={styles.submitActionBtnText}>
                      {withdrawSubmitting ? 'Submitting Claim...' : 'Submit Claim Request'}
                    </Text>
                  </TouchableOpacity>
                </ScrollView>
              </View>
            </View>
          </Modal>
        )}

        {/* 5. MODAL: ALL STATEMENTS & RECEIPTS */}
        {showStatementsModal && (
          <Modal visible transparent animationType="slide" onRequestClose={() => setShowStatementsModal(false)}>
            <View style={styles.modalOverlay}>
              <View style={[styles.modalCard, { maxHeight: '90%' }]}>
                <View style={styles.modalHeader}>
                  <View>
                    <Text style={styles.modalTitle}>All Receipts & Statements</Text>
                    <Text style={styles.modalSubtitle}>{transactions.length} total payment record(s)</Text>
                  </View>
                  <TouchableOpacity onPress={() => setShowStatementsModal(false)}>
                    <Ionicons name="close" size={22} color={Colors.textSecondary} />
                  </TouchableOpacity>
                </View>

                {/* Filter Pills */}
                <View style={[styles.modeRow, { paddingVertical: 10 }]}>
                  {(['ALL', 'CASH', 'ONLINE'] as const).map((f) => (
                    <TouchableOpacity
                      key={f}
                      style={[styles.modePill, statementFilter === f && styles.modePillActive]}
                      onPress={() => setStatementFilter(f)}
                    >
                      <Text style={[styles.modeText, statementFilter === f && styles.modeTextActive]}>
                        {f === 'ALL' ? 'All' : f === 'CASH' ? 'Cash' : 'Online'}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>

                <FlatList
                  data={transactions.filter((t) => {
                    const isCash = (t.description || '').toLowerCase().includes('cash') || (t.paymentMode || '').toLowerCase().includes('cash');
                    if (statementFilter === 'CASH' && !isCash) return false;
                    if (statementFilter === 'ONLINE' && isCash) return false;
                    if (statementSearch) {
                      const q = statementSearch.toLowerCase();
                      return (t.id || '').toLowerCase().includes(q) || (t.description || '').toLowerCase().includes(q);
                    }
                    return true;
                  })}
                  keyExtractor={(item: any, idx: number) => `${item.id}-${idx}`}
                  renderItem={({ item }: { item: any }) => (
                    <View style={styles.statementItemRow}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.statementItemTitle}>{item.description || 'Payment'}</Text>
                        <Text style={styles.statementItemMeta}>
                          {formatDate(item.date)} • Ref: {item.id}
                        </Text>
                      </View>
                      <View style={{ alignItems: 'flex-end', gap: 4 }}>
                        <Text style={styles.statementItemAmount}>+{formatCurrency(item.amount)}</Text>
                        <TouchableOpacity
                          style={styles.printReceiptBtn}
                          onPress={() =>
                            generateAndShareReceipt({
                              receiptNo: item.id,
                              date: item.date,
                              customerName: user?.name,
                              customerId: user?.id,
                              customerMobile: user?.phone,
                              amount: item.amount,
                              description: item.description,
                              referenceNo: item.reference,
                            })
                          }
                        >
                          <Ionicons name="print-outline" size={11} color={Colors.navy.primary} />
                          <Text style={styles.printReceiptText}>Receipt</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  )}
                  ListEmptyComponent={
                    <View style={{ padding: 30, alignItems: 'center' }}>
                      <Text style={{ fontSize: 13, color: Colors.textMuted }}>No statements found.</Text>
                    </View>
                  }
                />
              </View>
            </View>
          </Modal>
        )}

        {/* 6. MODAL: QR CODE PREVIEW */}
        {showQrModal && (
          <Modal visible transparent animationType="fade" onRequestClose={() => setShowQrModal(null)}>
            <View style={styles.modalOverlay}>
              <View style={[styles.modalCard, { alignItems: 'center' }]}>
                <View style={{ flexDirection: 'row', width: '100%', justifyContent: 'space-between', marginBottom: 12 }}>
                  <Text style={styles.modalTitle}>Scan & Pay via UPI</Text>
                  <TouchableOpacity onPress={() => setShowQrModal(null)}>
                    <Ionicons name="close" size={22} color={Colors.textSecondary} />
                  </TouchableOpacity>
                </View>

                <View style={styles.qrImageBox}>
                  <Ionicons name="qr-code-outline" size={120} color={Colors.navy.primary} />
                </View>

                <Text style={styles.qrAccountName}>{showQrModal.accountHolderName || 'Jenista Chits Pvt Ltd'}</Text>
                <Text style={styles.qrUpiId}>{showQrModal.upiId || 'jenistachits@hdfcbank'}</Text>
                <Text style={styles.qrBankSub}>{showQrModal.bankName} • Thoothukudi Branch</Text>

                <TouchableOpacity
                  style={styles.copyUpiBtn}
                  onPress={() => copyToClipboard(showQrModal.upiId || '', 'qr-upi')}
                >
                  <Ionicons name="copy-outline" size={14} color={Colors.white} />
                  <Text style={styles.copyUpiBtnText}>Copy UPI ID</Text>
                </TouchableOpacity>
              </View>
            </View>
          </Modal>
        )}

        {/* 5. MODAL: NOTIFICATIONS & ANNOUNCEMENTS SLIDE-UP */}
        <Modal visible={showNotifModal} transparent animationType="slide" onRequestClose={() => setShowNotifModal(false)}>
          <View style={styles.modalOverlay}>
            <View style={[styles.modalCard, { maxHeight: '82%' }]}>
              <View style={styles.modalHeader}>
                <View>
                  <Text style={styles.modalTitle}>Notifications & Notices</Text>
                  <Text style={styles.modalSubtitle}>
                    {notifications.filter((n) => !n.isRead).length} unread updates
                  </Text>
                </View>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  {notifications.some((n) => !n.isRead) && (
                    <TouchableOpacity
                      onPress={async () => {
                        await MobileNotificationsManager.markAllAsRead();
                        setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
                      }}
                    >
                      <Text style={{ fontSize: 12, fontWeight: '700', color: Colors.gold.dark }}>
                        Mark all read
                      </Text>
                    </TouchableOpacity>
                  )}
                  <TouchableOpacity onPress={() => setShowNotifModal(false)}>
                    <Ionicons name="close" size={22} color={Colors.textSecondary} />
                  </TouchableOpacity>
                </View>
              </View>

              <ScrollView style={{ marginTop: 8 }} showsVerticalScrollIndicator={false}>
                {notifications.length === 0 ? (
                  <View style={{ alignItems: 'center', paddingVertical: 40 }}>
                    <Ionicons name="notifications-off-outline" size={40} color={Colors.textMuted} />
                    <Text style={{ marginTop: 8, fontSize: 14, fontWeight: '700', color: Colors.textMuted }}>
                      No notifications right now
                    </Text>
                  </View>
                ) : (
                  notifications.map((item) => {
                    const isPayment = item.type.includes('PAYMENT');
                    const isPrize = item.type.includes('PRIZE');
                    return (
                      <TouchableOpacity
                        key={item.id}
                        style={[styles.notifItemCard, !item.isRead && styles.notifItemUnread]}
                        onPress={async () => {
                          await MobileNotificationsManager.markAsRead(item.id);
                          setNotifications((prev) =>
                            prev.map((n) => (n.id === item.id ? { ...n, isRead: true } : n))
                          );
                        }}
                        activeOpacity={0.8}
                      >
                        <View
                          style={[
                            styles.notifIconCircle,
                            {
                              backgroundColor: isPayment
                                ? '#d1fae5'
                                : isPrize
                                  ? '#fef3c7'
                                  : '#e0e7ff',
                            },
                          ]}
                        >
                          <Ionicons
                            name={
                              isPayment
                                ? 'checkmark-circle'
                                : isPrize
                                  ? 'trophy'
                                  : 'notifications'
                            }
                            size={18}
                            color={
                              isPayment
                                ? '#059669'
                                : isPrize
                                  ? Colors.gold.dark
                                  : Colors.navy.primary
                            }
                          />
                        </View>
                        <View style={{ flex: 1 }}>
                          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                            <Text style={styles.notifItemTitle}>{item.title}</Text>
                            {!item.isRead && <View style={styles.unreadDot} />}
                          </View>
                          <Text style={styles.notifItemMessage}>{item.message}</Text>
                          <Text style={styles.notifItemTime}>{formatDate(item.timestamp)}</Text>
                        </View>
                      </TouchableOpacity>
                    );
                  })
                )}
              </ScrollView>
            </View>
          </View>
        </Modal>

        {/* Refer & Earn Modal */}
        <Modal
          visible={isReferModalOpen}
          transparent={true}
          animationType="slide"
          onRequestClose={() => setIsReferModalOpen(false)}
        >
          <View style={styles.modalOverlay}>
            <View style={styles.referModalCard}>
              <View style={styles.referModalHeader}>
                <View style={{ flex: 1 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <Ionicons name="gift" size={20} color="#D7A928" />
                    <Text style={styles.referModalTitle}>Refer & Earn Dividends</Text>
                  </View>
                  <Text style={styles.referModalSub}>
                    Invite friends to join Jenista Chit Funds and receive bonus payouts!
                  </Text>
                </View>
                <TouchableOpacity
                  onPress={() => setIsReferModalOpen(false)}
                  style={{ padding: 4 }}
                  hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                >
                  <Ionicons name="close" size={22} color="#0F172A" />
                </TouchableOpacity>
              </View>

              <View style={styles.referCardBody}>
                {/* Gift Badge */}
                <View style={styles.referGiftBadgeBox}>
                  <Ionicons name="sparkles" size={24} color="#D7A928" />
                  <Text style={styles.referRewardText}>Earn ₹500 Bonus Dividend</Text>
                  <Text style={styles.referRewardSub}>
                    Credited directly to your active chit ledger when your referred member enrolls!
                  </Text>
                </View>

                {/* Unique Code Box */}
                <Text style={styles.referCodeLabel}>YOUR EXCLUSIVE REFERRAL CODE</Text>
                <View style={styles.referCodeBox}>
                  <Text style={styles.referCodeText}>
                    {`JC-${((user?.phone || user?.id || '8921').replace(/\D/g, '')).slice(-4) || '8921'}`}
                  </Text>
                  <TouchableOpacity
                    style={styles.copyCodeBtn}
                    onPress={() => {
                      const code = `JC-${((user?.phone || user?.id || '8921').replace(/\D/g, '')).slice(-4) || '8921'}`;
                      copyToClipboard(code, 'ref-code');
                    }}
                    activeOpacity={0.8}
                  >
                    <Ionicons name="copy-outline" size={16} color="#102B63" />
                    <Text style={styles.copyCodeBtnText}>Copy</Text>
                  </TouchableOpacity>
                </View>

                {/* Share via Native Apps Button */}
                <TouchableOpacity
                  style={styles.shareReferralBtn}
                  onPress={handleShareReferral}
                  activeOpacity={0.88}
                >
                  <Ionicons name="share-social" size={18} color="#FFFFFF" />
                  <Text style={styles.shareReferralBtnText}>Share via WhatsApp / Social</Text>
                </TouchableOpacity>

                {/* 3 Step Workflow */}
                <View style={styles.referWorkflowBox}>
                  <View style={styles.referStepRow}>
                    <View style={styles.stepNumBubble}><Text style={styles.stepNumText}>1</Text></View>
                    <Text style={styles.stepDescText}>Share your link or referral code with relatives and friends.</Text>
                  </View>
                  <View style={styles.referStepRow}>
                    <View style={styles.stepNumBubble}><Text style={styles.stepNumText}>2</Text></View>
                    <Text style={styles.stepDescText}>They download the app or register via link on Web.</Text>
                  </View>
                  <View style={styles.referStepRow}>
                    <View style={styles.stepNumBubble}><Text style={styles.stepNumText}>3</Text></View>
                    <Text style={styles.stepDescText}>You both unlock dividend credits on their first installment.</Text>
                  </View>
                </View>
              </View>
            </View>
          </View>
        </Modal>

        <View style={{ height: 40 }} />
      </ScrollView>

      {/* Floating Customer Support Chat Button */}
      <TouchableOpacity
        style={styles.floatingChatFab}
        onPress={() => navigation.navigate('ChatScreen')}
        activeOpacity={0.88}
      >
        <Ionicons name="chatbubbles" size={20} color="#FFFFFF" />
        <Text style={styles.floatingChatFabText}>Support Chat</Text>
      </TouchableOpacity>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  scrollContentContainer: {
    maxWidth: 768,
    width: '100%',
    alignSelf: 'center',
    paddingBottom: 100,
  },
  floatingChatFab: {
    position: 'absolute',
    bottom: 24,
    right: 18,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#102B63',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 24,
    shadowColor: '#102B63',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 8,
    elevation: 6,
    borderWidth: 1.5,
    borderColor: '#D7A928',
    zIndex: 99,
  },
  floatingChatFabText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },
  heroCardScreenshot2: {
    backgroundColor: '#F0F7FF',
    marginHorizontal: 16,
    marginTop: 12,
    marginBottom: 14,
    borderRadius: 22,
    padding: 16,
    borderWidth: 1,
    borderColor: '#DCEBFE',
    elevation: 2,
    shadowColor: '#102B63',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.06,
    shadowRadius: 8,
  },
  heroTopScreenshot2: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  avatarCircleScreenshot2: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: '#DCEBFE',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: '#BFDBFE',
  },
  avatarTextScreenshot2: {
    fontSize: 22,
    fontWeight: '900',
    color: '#102B63',
  },
  clientNameScreenshot2: {
    fontSize: 16,
    fontWeight: '800',
    color: '#102B63',
  },
  clientMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 2,
  },
  clientMetaText: {
    fontSize: 11,
    color: '#475569',
    fontWeight: '600',
  },
  heroActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  heroIconBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    position: 'relative',
  },
  heroDotBadge: {
    position: 'absolute',
    top: 4,
    right: 4,
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: '#EF4444',
  },
  heroReferBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  heroReferText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#102B63',
  },
  heroLogoutBtn: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#FEE2E2',
  },
  metricsGridScreenshot2: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    paddingHorizontal: 16,
    marginBottom: 14,
  },
  metricCardScreenshot2: {
    flexBasis: '48%',
    flexGrow: 1,
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    flexDirection: 'row',
    alignItems: 'center',
    elevation: 1,
    shadowColor: '#102B63',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 4,
  },
  metricIconCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  metricLabelScreenshot2: {
    fontSize: 9,
    fontWeight: '800',
    color: '#64748B',
    letterSpacing: 0.3,
  },
  metricValScreenshot2: {
    fontSize: 16,
    fontWeight: '900',
    marginTop: 2,
  },
  chevronCircle: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabButtonScreenshot2: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginRight: 8,
  },
  tabButtonActiveScreenshot2: {
    backgroundColor: '#102B63',
    borderColor: '#102B63',
  },
  tabButtonTextScreenshot2: {
    fontSize: 12,
    fontWeight: '700',
    color: '#475569',
  },
  tabButtonTextActiveScreenshot2: {
    color: '#FFFFFF',
    fontWeight: '800',
  },
  emptyCardScreenshot2: {
    backgroundColor: '#FFFFFF',
    borderRadius: 22,
    padding: 24,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    elevation: 1,
  },
  clipboardGraphicBox: {
    width: 90,
    height: 85,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
    position: 'relative',
  },
  clipboardLeavesBg: {
    position: 'absolute',
    top: 0,
    flexDirection: 'row',
    zIndex: 1,
  },
  clipboardBody: {
    width: 60,
    height: 72,
    backgroundColor: '#FFFFFF',
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: '#93C5FD',
    alignItems: 'center',
    paddingTop: 12,
    gap: 6,
    zIndex: 2,
    elevation: 2,
  },
  clipboardTopClip: {
    position: 'absolute',
    top: -5,
    width: 24,
    height: 8,
    backgroundColor: '#2563EB',
    borderRadius: 3,
  },
  clipboardRowLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    width: '80%',
  },
  clipboardLine: {
    flex: 1,
    height: 3,
    backgroundColor: '#E2E8F0',
    borderRadius: 2,
  },
  clipboardPlusBadge: {
    position: 'absolute',
    bottom: -2,
    right: 6,
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: '#102B63',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 3,
    elevation: 3,
    borderWidth: 2,
    borderColor: '#FFFFFF',
  },
  emptyTitleScreenshot2: {
    fontSize: 16,
    fontWeight: '800',
    color: '#102B63',
    textAlign: 'center',
  },
  emptySubScreenshot2: {
    fontSize: 12,
    color: '#64748B',
    textAlign: 'center',
    marginTop: 6,
    lineHeight: 18,
    maxWidth: 280,
  },
  chatSupportQuickBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#102B63',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 14,
    marginTop: 16,
  },
  chatSupportQuickBtnText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  heroCard: {
    backgroundColor: Colors.navy.primary,
    margin: 16,
    borderRadius: 22,
    padding: 20,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
    shadowColor: Colors.navy.primary,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.12,
    shadowRadius: 10,
    elevation: 3,
  },
  heroTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  avatarCircle: {
    width: 48,
    height: 48,
    borderRadius: 16,
    backgroundColor: Colors.gold.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    fontSize: 20,
    fontWeight: '900',
    color: '#0B1A30',
  },
  clientName: {
    fontSize: 18,
    fontWeight: '800',
    color: Colors.white,
  },
  clientMeta: {
    fontSize: 12,
    color: Colors.neutral[400],
    marginTop: 2,
  },
  logoutPill: {
    padding: 8,
    borderRadius: 8,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
  },
  heroDivider: {
    height: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    marginVertical: 16,
  },
  referralBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
  },
  referralBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.gold.primary,
  },
  metricsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    paddingHorizontal: 16,
    marginBottom: 16,
  },
  metricBox: {
    flexBasis: '47%',
    flexGrow: 1,
    maxWidth: '48.5%',
    backgroundColor: Colors.white,
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 4,
    elevation: 1,
  },
  metricBoxWide: {
    flexBasis: '23%',
    maxWidth: '23.5%',
  },
  metricLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.textMuted,
    letterSpacing: 0.3,
  },
  metricVal: {
    fontSize: 18,
    fontWeight: '900',
    color: Colors.text,
    marginTop: 4,
  },
  metricValInvested: {
    color: '#059669',
  },
  metricValGold: {
    color: Colors.gold.dark,
  },
  tabsScroll: {
    marginBottom: 14,
  },
  tabsScrollContent: {
    paddingHorizontal: 16,
    gap: 8,
  },
  tabButton: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  tabButtonActive: {
    backgroundColor: Colors.navy.primary,
    borderColor: Colors.navy.primary,
  },
  tabButtonText: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.textMuted,
  },
  tabButtonTextActive: {
    color: Colors.white,
  },
  pendingVerifyBanner: {
    flexDirection: 'row',
    backgroundColor: '#eff6ff',
    marginHorizontal: 16,
    padding: 12,
    borderRadius: 12,
    gap: 10,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#bfdbfe',
  },
  pulsingDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#2563eb',
  },
  pendingVerifyTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: '#1e40af',
  },
  pendingVerifySub: {
    fontSize: 11,
    color: '#3b82f6',
    marginTop: 1,
  },
  alertBanner: {
    flexDirection: 'row',
    backgroundColor: '#ffedd5',
    marginHorizontal: 16,
    marginBottom: 4,
    padding: 14,
    borderRadius: 12,
    gap: 10,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#fed7aa',
  },
  alertTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: '#9a3412',
  },
  alertText: {
    fontSize: 11,
    color: '#c2410c',
    marginTop: 1,
  },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 18,
    marginTop: 6,
    marginBottom: 4,
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0f172a',
  },
  statementsActionPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
    backgroundColor: '#e0e7ff',
  },
  statementsActionText: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.navy.primary,
  },
  chitsList: {
    paddingHorizontal: 16,
    gap: 12,
  },
  chitCard: {
    backgroundColor: Colors.white,
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 2,
  },
  chitHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
  },
  groupTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#0f172a',
  },
  ticketSubtitle: {
    fontSize: 12,
    color: '#64748b',
    marginTop: 2,
  },
  activePlanBadge: {
    backgroundColor: '#dcfce7',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  activePlanText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#15803d',
  },
  currentMonthPaidBadge: {
    backgroundColor: '#d1fae5',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: '#a7f3d0',
  },
  currentMonthPaidBadgeText: {
    fontSize: 9,
    fontWeight: '900',
    color: '#065f46',
  },
  cardDivider: {
    height: 1,
    backgroundColor: '#f1f5f9',
    marginVertical: 12,
  },
  statsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  subLabel: {
    fontSize: 10,
    fontWeight: '700',
    color: '#94a3b8',
    letterSpacing: 0.5,
  },
  mainVal: {
    fontSize: 14,
    fontWeight: '800',
    color: '#0f172a',
    marginTop: 2,
  },
  cardActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 14,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#f1f5f9',
  },
  payNowBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    backgroundColor: Colors.navy.primary,
    paddingVertical: 8,
    borderRadius: 8,
  },
  payNowBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.white,
  },
  scheduleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 8,
    backgroundColor: '#f1f5f9',
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  scheduleBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.text,
  },
  claimPrizeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 8,
    backgroundColor: '#fef3c7',
    borderWidth: 1,
    borderColor: '#fde68a',
  },
  claimPrizeBtnText: {
    fontSize: 12,
    fontWeight: '800',
    color: Colors.gold.dark,
  },
  disbursedPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 7,
    paddingHorizontal: 10,
    borderRadius: 8,
    backgroundColor: '#d1fae5',
  },
  disbursedText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#065f46',
  },
  pendingClaimPill: {
    paddingVertical: 7,
    paddingHorizontal: 10,
    borderRadius: 8,
    backgroundColor: '#fef3c7',
  },
  pendingClaimText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#92400e',
  },
  emptyCard: {
    backgroundColor: Colors.white,
    padding: 30,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: Colors.text,
    marginTop: 10,
  },
  emptySub: {
    fontSize: 12,
    color: Colors.textMuted,
    textAlign: 'center',
    marginTop: 4,
    lineHeight: 18,
  },
  emptyCardSmall: {
    backgroundColor: Colors.white,
    padding: 16,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  bankCard: {
    backgroundColor: Colors.white,
    marginHorizontal: 16,
    padding: 16,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  bankTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 14,
  },
  bankIconCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#fef3c7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  bankCardTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#0f172a',
  },
  bankCardSub: {
    fontSize: 11,
    color: '#64748b',
  },
  viewQrPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#f1f5f9',
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  viewQrPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.navy.primary,
  },
  bankGrid: {
    backgroundColor: '#f8fafc',
    padding: 12,
    borderRadius: 12,
    gap: 8,
  },
  bankDetailItem: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  bLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: '#64748b',
  },
  bVal: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0f172a',
  },
  bValMono: {
    fontSize: 12,
    fontWeight: '700',
    fontFamily: 'monospace',
    color: '#0f172a',
  },
  bValGold: {
    fontSize: 12,
    fontWeight: '800',
    color: Colors.primary[700],
  },
  receiptsCard: {
    backgroundColor: Colors.white,
    marginHorizontal: 16,
    padding: 16,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  trxRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#f1f5f9',
  },
  trxTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: Colors.text,
  },
  trxMeta: {
    fontSize: 11,
    color: Colors.textMuted,
    marginTop: 2,
  },
  trxAmount: {
    fontSize: 14,
    fontWeight: '800',
    color: '#059669',
  },
  printReceiptBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#f1f5f9',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  printReceiptText: {
    fontSize: 10,
    fontWeight: '700',
    color: Colors.navy.primary,
  },
  viewAllBtn: {
    alignItems: 'center',
    paddingTop: 10,
  },
  viewAllText: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.primary[700],
  },
  planScheduleContainer: {
    paddingHorizontal: 16,
    gap: 14,
  },
  planHeaderCard: {
    backgroundColor: Colors.white,
    padding: 16,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  planHeaderBadge: {
    fontSize: 10,
    fontWeight: '800',
    color: Colors.gold.dark,
    backgroundColor: '#fef3c7',
    alignSelf: 'flex-start',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 4,
    marginBottom: 6,
  },
  planHeaderTitle: {
    fontSize: 16,
    fontWeight: '900',
    color: Colors.text,
  },
  planHeaderSub: {
    fontSize: 12,
    color: Colors.textMuted,
    marginTop: 2,
  },
  catScroll: {
    marginTop: 12,
  },
  catPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 14,
    backgroundColor: '#f1f5f9',
    marginRight: 8,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  catPillActive: {
    backgroundColor: Colors.navy.primary,
    borderColor: Colors.navy.primary,
  },
  catPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.textMuted,
  },
  catPillTextActive: {
    color: Colors.white,
  },
  scheduleTableCard: {
    backgroundColor: Colors.white,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    overflow: 'hidden',
  },
  scheduleTableHeader: {
    flexDirection: 'row',
    backgroundColor: Colors.navy.primary,
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  scheduleThText: {
    fontSize: 11,
    fontWeight: '800',
    color: Colors.white,
    textAlign: 'center',
  },
  scheduleTableRow: {
    flexDirection: 'row',
    paddingVertical: 9,
    paddingHorizontal: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#f1f5f9',
  },
  scheduleTableRowAlt: {
    backgroundColor: '#f8fafc',
  },
  scheduleTdText: {
    fontSize: 11,
    color: Colors.text,
    textAlign: 'center',
    fontWeight: '600',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  modalCard: {
    backgroundColor: Colors.white,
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
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '900',
    color: Colors.text,
  },
  modalSubtitle: {
    fontSize: 12,
    color: Colors.textMuted,
    marginTop: 2,
  },
  inputLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#334155',
    marginTop: 12,
    marginBottom: 6,
  },
  modalInput: {
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13,
    color: Colors.text,
    fontWeight: '600',
  },
  modeRow: {
    flexDirection: 'row',
    gap: 8,
  },
  modePill: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 8,
    borderRadius: 8,
    backgroundColor: '#f1f5f9',
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  modePillActive: {
    backgroundColor: Colors.navy.primary,
    borderColor: Colors.navy.primary,
  },
  modeText: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.textMuted,
  },
  modeTextActive: {
    color: Colors.white,
  },
  modalBankBox: {
    backgroundColor: '#f8fafc',
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    marginTop: 12,
    gap: 4,
  },
  modalBankBoxTitle: {
    fontSize: 11,
    fontWeight: '800',
    color: Colors.navy.primary,
    marginBottom: 4,
  },
  modalBankBoxVal: {
    fontSize: 11,
    color: '#475569',
    fontWeight: '600',
  },
  prizeBanner: {
    backgroundColor: '#fef3c7',
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#fde68a',
    marginTop: 10,
    alignItems: 'center',
  },
  prizeBannerLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: '#92400e',
  },
  prizeBannerAmount: {
    fontSize: 20,
    fontWeight: '900',
    color: Colors.gold.dark,
    marginTop: 2,
  },
  submitActionBtn: {
    backgroundColor: Colors.navy.primary,
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 18,
  },
  submitActionBtnText: {
    fontSize: 14,
    fontWeight: '800',
    color: Colors.white,
  },
  filterPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 12,
    backgroundColor: '#f1f5f9',
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  filterPillActive: {
    backgroundColor: Colors.navy.primary,
    borderColor: Colors.navy.primary,
  },
  filterPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.textMuted,
  },
  filterPillTextActive: {
    color: Colors.white,
  },
  statementItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#f1f5f9',
  },
  statementItemTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: Colors.text,
  },
  statementItemMeta: {
    fontSize: 11,
    color: Colors.textMuted,
    marginTop: 2,
  },
  statementItemAmount: {
    fontSize: 14,
    fontWeight: '800',
    color: '#059669',
  },
  qrImageBox: {
    alignItems: 'center',
    padding: 16,
    backgroundColor: '#f8fafc',
    borderRadius: 16,
    marginVertical: 14,
  },
  qrAccountName: {
    fontSize: 15,
    fontWeight: '800',
    color: Colors.text,
    marginTop: 10,
  },
  qrUpiId: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.navy.primary,
    marginTop: 4,
    fontFamily: 'monospace',
  },
  qrBankSub: {
    fontSize: 11,
    color: Colors.textMuted,
    marginTop: 2,
  },
  copyUpiBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: Colors.navy.primary,
    paddingVertical: 10,
    borderRadius: 8,
    marginTop: 8,
  },
  copyUpiBtnText: {
    fontSize: 13,
    fontWeight: '800',
    color: Colors.white,
  },
  notifIconBtn: {
    padding: 8,
    borderRadius: 8,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    position: 'relative',
  },
  headerNotifBadge: {
    position: 'absolute',
    top: 4,
    right: 4,
    backgroundColor: '#dc2626',
    borderRadius: 7,
    minWidth: 14,
    height: 14,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 2,
  },
  headerNotifBadgeText: {
    fontSize: 8,
    fontWeight: '900',
    color: Colors.white,
  },
  prizesRewardsContainer: {
    gap: 12,
    marginBottom: 16,
  },
  festivePromoCard: {
    backgroundColor: '#1e1b4b',
    marginHorizontal: 16,
    padding: 16,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#3730a3',
  },
  trophyCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#312e81',
    alignItems: 'center',
    justifyContent: 'center',
  },
  festivePromoTag: {
    fontSize: 10,
    fontWeight: '800',
    color: Colors.gold.primary,
    letterSpacing: 0.5,
  },
  festivePromoTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: Colors.white,
    marginTop: 2,
  },
  festivePromoSub: {
    fontSize: 11,
    color: '#c7d2fe',
    marginTop: 4,
    lineHeight: 16,
  },
  prizeCard: {
    backgroundColor: Colors.white,
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.03,
    shadowRadius: 3,
    elevation: 1,
  },
  prizeCardTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: Colors.text,
  },
  prizeCardSub: {
    fontSize: 11,
    color: Colors.textMuted,
    marginTop: 2,
  },
  prizeStatusPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
  },
  prizeStatusDisbursed: {
    backgroundColor: '#d1fae5',
  },
  prizeStatusPending: {
    backgroundColor: '#fef3c7',
  },
  prizeStatusReady: {
    backgroundColor: '#e0e7ff',
  },
  prizeStatusText: {
    fontSize: 10,
    fontWeight: '800',
  },
  prizeCardDivider: {
    height: 1,
    backgroundColor: '#f1f5f9',
    marginVertical: 10,
  },
  claimPrizeActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: Colors.navy.primary,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
  },
  claimPrizeActionText: {
    fontSize: 12,
    fontWeight: '800',
    color: Colors.white,
  },
  pendingReviewNotice: {
    fontSize: 11,
    fontStyle: 'italic',
    color: '#b45309',
    maxWidth: 160,
    textAlign: 'right',
  },
  annBadge: {
    backgroundColor: '#e0e7ff',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 10,
  },
  annBadgeText: {
    fontSize: 11,
    fontWeight: '800',
    color: Colors.navy.primary,
  },
  announcementCard: {
    backgroundColor: Colors.white,
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  annCategoryPill: {
    backgroundColor: '#f1f5f9',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
  },
  annCategoryText: {
    fontSize: 10,
    fontWeight: '800',
    color: Colors.textMuted,
  },
  annDateText: {
    fontSize: 11,
    color: Colors.textMuted,
  },
  annTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: Colors.text,
    marginTop: 8,
  },
  annContent: {
    fontSize: 12,
    color: Colors.textSecondary,
    marginTop: 4,
    lineHeight: 18,
  },
  annFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 10,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#f8fafc',
  },
  annAuthor: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.gold.dark,
  },
  referralHeroCard: {
    backgroundColor: '#0f172a',
    marginHorizontal: 16,
    marginTop: 6,
    padding: 16,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#1e293b',
  },
  referralHeroTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: Colors.white,
  },
  referralHeroSub: {
    fontSize: 11,
    color: '#94a3b8',
    marginTop: 3,
    lineHeight: 16,
  },
  referralHeroCopyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#2563eb',
    marginTop: 12,
    paddingVertical: 10,
    borderRadius: 8,
  },
  referralHeroCopyText: {
    fontSize: 13,
    fontWeight: '800',
    color: Colors.white,
  },
  notifItemCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    padding: 12,
    borderRadius: 12,
    backgroundColor: '#f8fafc',
    marginBottom: 8,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  notifItemUnread: {
    backgroundColor: '#eff6ff',
    borderColor: '#bfdbfe',
  },
  notifIconCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  notifItemTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: Colors.text,
  },
  unreadDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#2563eb',
  },
  notifItemMessage: {
    fontSize: 11,
    color: Colors.textSecondary,
    marginTop: 2,
    lineHeight: 16,
  },
  notifItemTime: {
    fontSize: 10,
    color: Colors.textMuted,
    marginTop: 4,
  },
  groupMembersPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#fef3c7',
    borderWidth: 1,
    borderColor: '#fde68a',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    marginTop: 5,
    alignSelf: 'flex-start',
  },
  groupMembersPillText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#92400e',
  },
  disbursalCardMobile: {
    backgroundColor: '#1e293b',
    borderRadius: 14,
    padding: 12,
    marginBottom: 12,
  },
  disbursalLabel: {
    fontSize: 9,
    fontWeight: '800',
    color: '#94a3b8',
    letterSpacing: 0.5,
  },
  disbursalValGold: {
    fontSize: 16,
    fontWeight: '900',
    color: '#fbbf24',
    marginTop: 2,
  },
  disbursalValWhite: {
    fontSize: 16,
    fontWeight: '900',
    color: '#FFFFFF',
    marginTop: 2,
  },
  disbursalNote: {
    fontSize: 9,
    color: '#64748b',
    marginTop: 1,
  },
  disbursalSubDivider: {
    height: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    marginVertical: 10,
  },
  disbursalSubRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  disbursalSubLabel: {
    fontSize: 8,
    fontWeight: '800',
    color: '#94a3b8',
  },
  disbursalSubVal: {
    fontSize: 12,
    fontWeight: '800',
    color: '#FFFFFF',
    marginTop: 1,
  },

  // Customer Welcome & Stories Tray Styles
  topGreetingBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingTop: 14,
    paddingBottom: 6,
  },
  topGreetingBrand: {
    fontSize: 11,
    fontWeight: '800',
    color: '#D7A928',
    letterSpacing: 1.2,
    textTransform: 'uppercase',
  },
  topGreetingHeading: {
    fontSize: 17,
    fontWeight: '900',
    color: '#0F172A',
    marginTop: 2,
  },
  topGreetingName: {
    color: '#2563EB',
  },
  activeSubscriberBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 12,
  },
  activeSubscriberBadgeText: {
    fontSize: 10.5,
    fontWeight: '800',
    color: '#059669',
  },
  welcomePillWrap: {
    alignSelf: 'flex-start',
    backgroundColor: 'rgba(37, 99, 235, 0.10)',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    marginBottom: 3,
  },
  welcomeSalutationText: {
    fontSize: 10,
    fontWeight: '900',
    color: '#2563EB',
    letterSpacing: 0.6,
  },
  storiesContainerSection: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingVertical: 10,
    marginBottom: 12,
    shadowColor: '#102B63',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 2,
  },
  storiesSectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 6,
  },
  storiesSectionTitle: {
    fontSize: 11,
    fontWeight: '800',
    color: '#102B63',
    letterSpacing: 0.6,
  },
  storiesLiveBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 8,
  },
  storiesLiveDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#D97706',
  },
  storiesLiveText: {
    fontSize: 9,
    fontWeight: '800',
    color: '#92400E',
  },

  // Refer & Earn Modal Styles
  referModalCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 24,
    padding: 20,
    width: '100%',
    maxWidth: 420,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.2,
    shadowRadius: 20,
    elevation: 12,
  },
  referModalHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  referModalTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#0F172A',
  },
  referModalSub: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 3,
    lineHeight: 16,
  },
  referCardBody: {
    paddingTop: 16,
  },
  referGiftBadgeBox: {
    backgroundColor: '#FEF9E7',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 16,
    padding: 14,
    alignItems: 'center',
    marginBottom: 16,
  },
  referRewardText: {
    fontSize: 15,
    fontWeight: '900',
    color: '#92400E',
    marginTop: 4,
  },
  referRewardSub: {
    fontSize: 11,
    color: '#A16207',
    textAlign: 'center',
    marginTop: 4,
    lineHeight: 15,
  },
  referCodeLabel: {
    fontSize: 11,
    fontWeight: '800',
    color: '#64748B',
    letterSpacing: 0.6,
    marginBottom: 6,
  },
  referCodeBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F8FAFC',
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    borderStyle: 'dashed',
    borderRadius: 14,
    paddingHorizontal: 16,
    paddingVertical: 10,
    marginBottom: 14,
  },
  referCodeText: {
    fontSize: 18,
    fontWeight: '900',
    color: '#102B63',
    letterSpacing: 2,
    fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace',
  },
  copyCodeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#EFF6FF',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#BFDBFE',
  },
  copyCodeBtnText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#1D4ED8',
  },
  shareReferralBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#102B63',
    paddingVertical: 13,
    borderRadius: 14,
    shadowColor: '#102B63',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 8,
    elevation: 4,
    marginBottom: 16,
  },
  shareReferralBtnText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  referWorkflowBox: {
    backgroundColor: '#F8FAFC',
    borderRadius: 14,
    padding: 12,
    gap: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  referStepRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  stepNumBubble: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#DBEAFE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepNumText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#1D4ED8',
  },
  stepDescText: {
    flex: 1,
    fontSize: 11,
    color: '#475569',
    lineHeight: 15,
  },
});

