import { useState, useEffect, useMemo, useRef } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import { formatCurrency, formatIsoToDmy, parseDmyToIso } from '../../../utils/format';
import { 
  Layers, 
  Gavel, 
  Calendar, 
  Users, 
  Target, 
  AlertCircle, 
  Landmark, 
  Trash2, 
  CheckCircle2, 
  X, 
  CreditCard, 
  Search, 
  UserPlus, 
  Check,
  Receipt
} from 'lucide-react';
import { resolveBankForPayment } from '../../../utils/bankAccountsData';
import { isMockGroup, isDeletedGroup, isMockCustomer } from '../../../utils/cleanMockData';
import { isSameTicket, cleanDigits } from '../../../utils/cascadeDelete';
import { isRealChitId, buildSeatCompositeKey, normalizePhone10, doesTxnMatchSeat, purgePaymentsForSeat, normalizeTicketKey, getNextAvailableTicketForGroup, isTicketAllocatedInGroup } from '../../../utils/seatKey';
import { mergeCustomerChitsSafely, normalizeBackendGroup, syncDeletedTombstonesFromBackend, syncReceiptsWithBackend } from '../../../utils/serverSync';
import { notifyPaymentSync } from '../../../utils/paymentRequestsData';
import { useAuth } from '../../../store/useAuth';
import { fetchClient } from '../../../api/client';
import { CurrencyInput } from '../../../components/common/CurrencyInput';

export const ChitGroupDetail = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();

  const [activeTab, setActiveTab] = useState('overview');
  const [group, setGroup] = useState<any>(null);
  const [groupRefreshTrigger, setGroupRefreshTrigger] = useState(0);

  // Modals state
  const [isAddMemberModalOpen, setIsAddMemberModalOpen] = useState(false);
  const [manageMembersModalTab, setManageMembersModalTab] = useState<'enrolled' | 'enroll'>('enrolled');
  const [isCollectModalOpen, setIsCollectModalOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const isSubmittingCollectRef = useRef(false);

  // MongoDB & synced local snapshot states
  const [mongoCustomers, setMongoCustomers] = useState<any[]>([]);
  const [ledger, setLedger] = useState<any[]>(() => {
    try {
      return JSON.parse(localStorage.getItem('ledgerTransactions') || '[]');
    } catch {
      return [];
    }
  });
  const [localCustomers, setLocalCustomers] = useState<any[]>(() => {
    try {
      return (JSON.parse(localStorage.getItem('mockCustomers') || '[]')).filter((c: any) => !isMockCustomer(c));
    } catch {
      return [];
    }
  });

  // Add Member Form state
  const [memberSearchQuery, setMemberSearchQuery] = useState('');
  const [selectedCustomer, setSelectedCustomer] = useState<any | null>(null);
  const [ticketNumberInput, setTicketNumberInput] = useState('');
  const [schemeInput, setSchemeInput] = useState('Regular');
  const [customChitValueInput, setCustomChitValueInput] = useState('');
  const [customInstallmentInput, setCustomInstallmentInput] = useState('');
  const [durationInput, setDurationInput] = useState('20');
  const [firstDueDateInput, setFirstDueDateInput] = useState(() => formatIsoToDmy(new Date()));
  const [joiningDateInput, setJoiningDateInput] = useState(() => formatIsoToDmy(new Date()));

  // Plan filtering & search in members tab
  const [memberPlanFilter, setMemberPlanFilter] = useState<'ALL' | 'REGULAR' | 'FIXED' | 'AUCTION'>('ALL');
  const [memberSearchTerm, setMemberSearchTerm] = useState('');

  // Quick Collect Form state
  const [collectMember, setCollectMember] = useState<any | null>(null);
  const [collectAmount, setCollectAmount] = useState('');
  const [collectMonth, setCollectMonth] = useState(1);
  const [collectMode, setCollectMode] = useState('Cash');
  const [collectReference, setCollectReference] = useState('');
  const [collectPaymentDate, setCollectPaymentDate] = useState(() => new Date().toISOString().split('T')[0]);

  // Auto-dismiss toast
  useEffect(() => {
    if (toastMessage) {
      const t = setTimeout(() => setToastMessage(null), 3500);
      return () => clearTimeout(t);
    }
  }, [toastMessage]);

  // Load and sync group data
  useEffect(() => {
    const loadGroup = () => {
      const decodedId = id ? decodeURIComponent(id).trim().toLowerCase() : '';
      let found: any = null;

      // 1. Check in mockChitGroups
      const saved = localStorage.getItem('mockChitGroups');
      if (saved) {
        try {
          const groups = JSON.parse(saved);
          if (Array.isArray(groups)) {
            found = groups.find((g: any) => {
              if (isMockGroup(g) || isDeletedGroup(g)) return false;
              const gId = String(g.id || g.code || '').trim().toLowerCase();
              const gName = String(g.name || '').trim().toLowerCase();
              return gId === decodedId || gName === decodedId;
            });
          }
        } catch { }
      }

      // 2. Discover from chitGroupMemberships if not directly found in mockChitGroups
      if (!found) {
        try {
          const mems = JSON.parse(localStorage.getItem('chitGroupMemberships') || '[]');
          const matchMem = mems.find((m: any) => {
            const mGroupId = String(m.groupId || '').trim().toLowerCase();
            const mGroupName = String(m.groupName || '').trim().toLowerCase();
            return mGroupId === decodedId || mGroupName === decodedId;
          });
          if (matchMem) {
            found = {
              id: matchMem.groupId || id,
              name: matchMem.groupName || matchMem.groupId || id,
              type: matchMem.scheme || 'Regular',
              value: Number(matchMem.chitValue || 100000),
              duration: Number(matchMem.duration || matchMem.months || 20),
              currentMonth: 1,
              members: 20,
              filled: 1,
              status: 'ACTIVE'
            };
          }
        } catch { }
      }

      // 3. Discover from mockCustomers chits
      if (!found) {
        try {
          const custs = JSON.parse(localStorage.getItem('mockCustomers') || '[]');
          for (const c of custs) {
            if (Array.isArray(c.chits)) {
              const matchedChit = c.chits.find((ch: any) => {
                const cGroupId = String(ch.groupId || '').trim().toLowerCase();
                const cGroupName = String(ch.groupName || '').trim().toLowerCase();
                return cGroupId === decodedId || cGroupName === decodedId;
              });
              if (matchedChit) {
                const dur = Number(matchedChit.duration || matchedChit.months || 20);
                const monthly = Number(matchedChit.monthlyInstallment || 0);
                const val = Number(matchedChit.chitValue || (monthly > 0 ? monthly * dur : 100000));
                found = {
                  id: matchedChit.groupId || id,
                  name: matchedChit.groupName || matchedChit.groupId || id,
                  type: matchedChit.scheme || 'Regular',
                  value: val,
                  duration: dur,
                  currentMonth: 1,
                  members: 20,
                  filled: 1,
                  status: 'ACTIVE'
                };
                break;
              }
            }
          }
        } catch { }
      }

      setGroup(found || null);
    };

    loadGroup();

    // Also verify/fetch group from MongoDB backend if not cached locally on this browser
    if (id) {
      fetchClient(`/chit-groups/${encodeURIComponent(id)}`)
        .then((res: any) => {
          if (res?.data && !isMockGroup(res.data) && !isDeletedGroup(res.data)) {
            const norm = normalizeBackendGroup(res.data);
            setGroup((prev: any) => prev ? { ...norm, ...prev, mongoId: norm.mongoId || prev.mongoId } : norm);
          }
        })
        .catch(() => {});
    }

    const handleStorage = () => {
      loadGroup();
      setGroupRefreshTrigger(prev => prev + 1);
    };

    window.addEventListener('storage', handleStorage);
    window.addEventListener('ledgerSync', handleStorage);
    return () => {
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('ledgerSync', handleStorage);
    };
  }, [id, groupRefreshTrigger]);

  const isAuction = group?.type === 'AUCTION' || (group?.name && group.name.toLowerCase().includes('auction'));

  // Dynamically compute tabs based on group type
  const tabs = [
    { id: 'overview', name: 'Overview & Health' },
    { id: 'members', name: 'Members & Allocations' },
    ...(isAuction ? [{ id: 'auctions', name: 'Auction History' }] : []),
    { id: 'ledger', name: 'Group Ledger' },
  ];

  const chitValue = Number(group?.chitValue || group?.value || 0);
  const members = Number(group?.members || 20);
  const duration = Number(group?.duration || group?.months || 20);
  const currentMonth = Number(group?.currentMonth || 1);
  const installmentPerMember = members > 0 ? Math.round(chitValue / members) : 0;
  const totalExpected = installmentPerMember * members;

  // Fetch Mongo customers, tombstones & receipts in background to keep data live
  useEffect(() => {
    let isMounted = true;
    const fetchMongo = async () => {
      try {
        try {
          const freshLedger = JSON.parse(localStorage.getItem('ledgerTransactions') || '[]');
          const freshCusts = (JSON.parse(localStorage.getItem('mockCustomers') || '[]')).filter((c: any) => !isMockCustomer(c));
          if (isMounted) {
            setLedger(Array.isArray(freshLedger) ? freshLedger : []);
            setLocalCustomers(Array.isArray(freshCusts) ? freshCusts : []);
          }
        } catch {}
        await syncDeletedTombstonesFromBackend();
        const [res] = await Promise.all([
          fetchClient('/customers').catch(() => null),
          syncReceiptsWithBackend().catch(() => {}),
        ]);
        if (isMounted && res && res.data && Array.isArray(res.data)) {
          setMongoCustomers(res.data);
        }
        if (isMounted) {
          try {
            const updatedLedger = JSON.parse(localStorage.getItem('ledgerTransactions') || '[]');
            setLedger(Array.isArray(updatedLedger) ? updatedLedger : []);
          } catch {}
        }
      } catch {}
    };
    fetchMongo();
    return () => { isMounted = false; };
  }, [groupRefreshTrigger]);

  const customers = useMemo(() => {
    try {
      const combined = [...localCustomers];

      // Also discover and restore from websiteLeads (e.g. Agila G)
      try {
        const storedLeads = JSON.parse(localStorage.getItem('websiteLeads') || '[]');
        storedLeads.filter((l: any) => l.status !== 'REJECTED').forEach((lead: any) => {
          const leadPhone = cleanDigits(lead.phone || lead.mobile);
          const leadName = (lead.fullName || '').trim().toLowerCase();
          const exists = combined.some((c: any) => {
            const cPhone = cleanDigits(c.mobile || c.phone);
            const cName = (c.name || c.fullName || '').trim().toLowerCase();
            return (leadPhone && cPhone && leadPhone === cPhone) || (leadName && cName && leadName === cName) || (lead.convertedCustomerId && c.id === lead.convertedCustomerId);
          });
          if (!exists) {
            const newCode = lead.convertedCustomerId || `LEAD-${lead.id}`;
            combined.push({
              id: newCode,
              customerCode: newCode,
              name: lead.fullName,
              fullName: lead.fullName,
              mobile: lead.phone,
              phone: lead.phone,
              address: lead.address || '',
              scheme: lead.interestedPlan?.includes('Fix') ? 'Fixed' : lead.interestedPlan?.includes('Auc') ? 'Auction' : 'Regular',
              status: 'ACTIVE',
              chits: []
            });
          }
        });
      } catch {}

      mongoCustomers.forEach((mc: any) => {
        if (!isMockCustomer(mc)) {
          const cPhone = cleanDigits(mc.phone || mc.mobile);
          const matchIdx = combined.findIndex(c => 
            c.id === (mc.customerCode || mc._id) || 
            c.mongoId === mc._id || 
            (cPhone && (cleanDigits(c.mobile || c.phone) === cPhone))
          );
          const localMatch = matchIdx !== -1 ? combined[matchIdx] : null;
          const mergedChits = mergeCustomerChitsSafely(mc.chits, localMatch?.chits, mc._id || mc.customerCode || cPhone, {
            id: mc.customerCode || mc._id,
            mobile: mc.phone || mc.mobile
          });
          const mapped = {
            ...mc,
            id: mc.customerCode || mc._id,
            mongoId: mc._id,
            syncedToMongo: true,
            name: mc.fullName || mc.name,
            phone: mc.phone || mc.mobile,
            mobile: mc.phone || mc.mobile,
            chits: mergedChits
          };
          if (matchIdx === -1) {
            combined.push(mapped);
          } else {
            combined[matchIdx] = { ...combined[matchIdx], ...mapped };
          }
        }
      });
      return combined;
    } catch {
      return [];
    }
  }, [localCustomers, mongoCustomers]);

  // Build resolved list of enrolled members for this group
  const groupMembers = useMemo(() => {
    if (!group) return [];
    const membersList: any[] = [];
    const targetGroupId = String(group.id || group.code || '').trim().toLowerCase();
    const targetGroupName = String(group.name || '').trim().toLowerCase();

    const deletedSeats: any[] = (() => {
      try {
        return JSON.parse(localStorage.getItem('deletedMemberSeats') || '[]');
      } catch {
        return [];
      }
    })();

    const isSeatDeleted = (memChitId: any, memTicket: any, memCustId: any, memPhone: any, memSch: any) => {
      const cleanMPhone = normalizePhone10(memPhone);
      const cleanCust = String(memCustId || '').trim();
      const realSeatChit = isRealChitId(memChitId, cleanCust, cleanMPhone) ? String(memChitId).trim() : '';
      return deletedSeats.some((ds: any) => {
        if (realSeatChit && ds.chitId && isRealChitId(ds.chitId, cleanCust, cleanMPhone)) {
          return String(ds.chitId).trim() === realSeatChit;
        }
        const matchGrp = ds.groupId === targetGroupId || ds.groupName === targetGroupName || (targetGroupId && ds.groupId && ds.groupId.includes(targetGroupId));
        const matchTicket = isSameTicket(ds.ticketNumber, memTicket);
        const dsPhone = normalizePhone10(ds.mobile || ds.phone);
        const matchCust = (cleanCust && (ds.customerId === cleanCust)) || (cleanMPhone && dsPhone && dsPhone === cleanMPhone);
        const matchSch = !ds.scheme || !memSch || String(ds.scheme).toLowerCase().trim() === String(memSch).toLowerCase().trim();
        return matchGrp && matchTicket && matchCust && matchSch;
      });
    };

    const compositeIndexMap = new Map<string, number>();
    const chitIdIndexMap = new Map<string, number>();

    const upsertGroupMember = (candidate: any) => {
      const custIdVal = String(candidate.customerId || '').trim();
      const phone10 = normalizePhone10(candidate.mobile || candidate.phone);
      const rawChitId = String(candidate.chitId || candidate.id || '').trim();
      const hasRealId = isRealChitId(rawChitId, custIdVal, phone10);
      const ticketNum = String(candidate.ticketNumber || membersList.length + 1);
      const schemeVal = candidate.scheme || group.type || 'Regular';

      if (isSeatDeleted(hasRealId ? rawChitId : '', ticketNum, custIdVal, phone10, schemeVal)) return;

      const compKey = buildSeatCompositeKey(phone10 || custIdVal || candidate.customerName, ticketNum, schemeVal);
      if (hasRealId && chitIdIndexMap.has(rawChitId)) {
        const idx = chitIdIndexMap.get(rawChitId)!;
        membersList[idx] = { ...membersList[idx], ...candidate, chitId: rawChitId, id: rawChitId };
        return;
      }
      if (compositeIndexMap.has(compKey)) {
        const idx = compositeIndexMap.get(compKey)!;
        const existingHasReal = isRealChitId(membersList[idx].chitId || membersList[idx].id, membersList[idx].customerId, membersList[idx].mobile);
        if (!existingHasReal && hasRealId) {
          membersList[idx] = { ...membersList[idx], ...candidate, chitId: rawChitId, id: rawChitId };
          chitIdIndexMap.set(rawChitId, idx);
        }
        return;
      }

      const nextIdx = membersList.length;
      membersList.push({
        ...candidate,
        ...(hasRealId ? { id: rawChitId, chitId: rawChitId } : {})
      });
      compositeIndexMap.set(compKey, nextIdx);
      if (hasRealId) chitIdIndexMap.set(rawChitId, nextIdx);
    };

    // 1. Prioritize members from customers list (contains authoritative chitId from MongoDB)
    customers.forEach((cust: any) => {
      if (isMockCustomer(cust)) return;
      if (Array.isArray(cust.chits)) {
        cust.chits.forEach((chit: any) => {
          const cGId = String(chit.groupId || '').trim().toLowerCase();
          const cGName = String(chit.groupName || '').trim().toLowerCase();
          const exactGrp = (targetGroupId && (cGId === targetGroupId || cGName === targetGroupId)) || (targetGroupName && (cGName === targetGroupName || cGId === targetGroupName));
          if (exactGrp) {
            const ticketNum = String(chit.ticketNumber || membersList.length + 1);
            const custName = chit.customerName || cust.name || cust.fullName || 'Customer';
            upsertGroupMember({
              ...chit,
              customerName: custName,
              customerId: cust.id || cust.customerCode || cust._id,
              mobile: cust.mobile || cust.phone || chit.mobile || '',
              ticketNumber: ticketNum,
              customerImage: cust.photoPreview || `https://ui-avatars.com/api/?name=${encodeURIComponent(custName)}&background=102B63&color=fff&size=150`
            });
          }
        });
      }
    });

    // 2. Direct enrolledMembers on group
    if (Array.isArray(group.enrolledMembers)) {
      group.enrolledMembers.forEach((m: any) => {
        if (isMockCustomer(m)) return;
        const ticketNum = String(m.ticketNumber || membersList.length + 1);
        const custName = m.customerName || m.name || 'Customer';
        upsertGroupMember({
          ...m,
          customerName: custName,
          ticketNumber: ticketNum,
          customerImage: `https://ui-avatars.com/api/?name=${encodeURIComponent(custName)}&background=102B63&color=fff&size=150`
        });
      });
    }

    // 3. Members from chitGroupMemberships
    try {
      const memberships = JSON.parse(localStorage.getItem('chitGroupMemberships') || '[]');
      memberships.forEach((m: any) => {
        if (isMockCustomer({ id: m.customerId, name: m.customerName })) return;
        const mGId = String(m.groupId || '').trim().toLowerCase();
        const mGName = String(m.groupName || '').trim().toLowerCase();
        if (mGId === targetGroupId || mGName === targetGroupName || (targetGroupId && mGId.includes(targetGroupId))) {
          const ticketNum = String(m.ticketNumber || membersList.length + 1);
          const custName = m.customerName || 'Customer';
          upsertGroupMember({
            ...m,
            ticketNumber: ticketNum,
            customerName: custName,
            customerImage: `https://ui-avatars.com/api/?name=${encodeURIComponent(custName)}&background=102B63&color=fff&size=150`
          });
        }
      });
    } catch { }

    membersList.sort((a, b) => Number(a.ticketNumber) - Number(b.ticketNumber));
    return membersList;
  }, [group, customers]);

  const isMemberPaid = (m: any) => {
    const mCustId = m.customerId || m.id;
    const mPhone10 = normalizePhone10(m.mobile || m.phone);
    const mChitId = isRealChitId(m.chitId || m.id, mCustId, mPhone10) ? String(m.chitId || m.id).trim() : '';
    return ledger.some((t: any) => {
      if (t.type !== 'CREDIT' && t.category !== 'INSTALLMENT') return false;
      const tMonth = Number(t.monthNumber || t.month || 0);
      if (tMonth && currentMonth && tMonth !== Number(currentMonth)) return false;
      return doesTxnMatchSeat(t, {
        chitId: mChitId,
        customerId: mCustId,
        phone: mPhone10,
        groupId: group.id || group.code,
        groupName: group.name,
        ticketNumber: m.ticketNumber,
        scheme: m.scheme
      });
    });
  };

  const paidMembersCount = groupMembers.filter(isMemberPaid).length;
  const filled = groupMembers.length;

  // Scheme plan breakdown & counts
  const regularMembers = useMemo(() => groupMembers.filter(m => {
    const s = (m.scheme || 'Regular').toLowerCase();
    return s.includes('reg') || (!s.includes('fix') && !s.includes('auc'));
  }), [groupMembers]);

  const fixedMembers = useMemo(() => groupMembers.filter(m => {
    const s = (m.scheme || '').toLowerCase();
    return s.includes('fix');
  }), [groupMembers]);

  const auctionMembers = useMemo(() => groupMembers.filter(m => {
    const s = (m.scheme || '').toLowerCase();
    return s.includes('auc');
  }), [groupMembers]);

  const regularCount = regularMembers.length;
  const fixedCount = fixedMembers.length;
  const auctionCount = auctionMembers.length;

  const regularExpected = regularMembers.reduce((sum, m) => sum + (Number(m.monthlyInstallment) || installmentPerMember), 0);
  const fixedExpected = fixedMembers.reduce((sum, m) => sum + (Number(m.monthlyInstallment) || installmentPerMember), 0);
  const auctionExpected = auctionMembers.reduce((sum, m) => sum + (Number(m.monthlyInstallment) || installmentPerMember), 0);

  // Filtered members for table display
  const displayedMembers = useMemo(() => {
    return groupMembers.filter(m => {
      const s = (m.scheme || 'Regular').toLowerCase();
      let matchPlan = true;
      if (memberPlanFilter === 'REGULAR') {
        matchPlan = s.includes('reg') || (!s.includes('fix') && !s.includes('auc'));
      } else if (memberPlanFilter === 'FIXED') {
        matchPlan = s.includes('fix');
      } else if (memberPlanFilter === 'AUCTION') {
        matchPlan = s.includes('auc');
      }
      if (!matchPlan) return false;

      if (!memberSearchTerm.trim()) return true;
      const q = memberSearchTerm.toLowerCase();
      const name = String(m.customerName || '').toLowerCase();
      const ticket = String(m.ticketNumber || '').toLowerCase();
      const phone = String(m.mobile || '').toLowerCase();
      const cId = String(m.customerId || '').toLowerCase();
      return name.includes(q) || ticket.includes(q) || phone.includes(q) || cId.includes(q);
    });
  }, [groupMembers, memberPlanFilter, memberSearchTerm]);

  // Auto calculate next suggested ticket number (checking groupMembers & storage across all seats)
  const nextTicketNumber = useMemo(() => {
    return getNextAvailableTicketForGroup(group?.id || group?.code || id, group?.name, groupMembers);
  }, [groupMembers, group, id]);

  // Open Manage Members flow (can specify 'enrolled' list or 'enroll' form)
  const handleOpenManageMembers = (tab?: 'enrolled' | 'enroll' | React.MouseEvent) => {
    const targetTab: 'enrolled' | 'enroll' = (tab === 'enroll' || tab === 'enrolled') ? tab : (groupMembers.length === 0 ? 'enroll' : 'enrolled');
    setActiveTab('members');
    setTicketNumberInput(nextTicketNumber);
    setSchemeInput(isAuction ? 'Auction' : group?.type?.includes('FIX') ? 'Fixed' : 'Regular');
    setCustomChitValueInput(String(chitValue || 100000));
    setCustomInstallmentInput(String(installmentPerMember || 5000));
    setDurationInput(String(group?.duration || group?.months || 20));
    const gStart = (group as any)?.firstDueDate || (group as any)?.startMonth || (group as any)?.startingMonth;
    setFirstDueDateInput(formatIsoToDmy(gStart || new Date()));
    setJoiningDateInput(formatIsoToDmy(new Date()));
    setSelectedCustomer(null);
    setMemberSearchQuery('');
    setManageMembersModalTab(targetTab);
    setIsAddMemberModalOpen(true);
  };

  // Open Collect Installment flow
  const handleOpenCollect = (targetMember?: any) => {
    const candidate = targetMember || groupMembers.find(m => !isMemberPaid(m)) || groupMembers[0] || null;
    setCollectMember(candidate);
    setCollectAmount(String(candidate?.monthlyInstallment || installmentPerMember || 5000));
    setCollectMonth(currentMonth > 0 ? currentMonth : 1);
    setCollectMode('Cash');
    setCollectReference('');
    setCollectPaymentDate(new Date().toISOString().split('T')[0]);
    setIsCollectModalOpen(true);
  };

  // Submit Member Enrollment
  const handleEnrollMemberSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCustomer) {
      alert('Please select a customer to enroll.');
      return;
    }

    const ticketNo = ticketNumberInput.trim() || nextTicketNumber;
    const normIncomingTicket = normalizeTicketKey(ticketNo);
    const dupInView = groupMembers.some(m => normalizeTicketKey(m.ticketNumber) === normIncomingTicket);
    const dupInStorage = isTicketAllocatedInGroup(ticketNo, group?.id || group?.code || id, group?.name, groupMembers);
    if (dupInView || dupInStorage) {
      alert(`Ticket #${normIncomingTicket || ticketNo} is already allocated in this group. Duplicate ticket numbers are not allowed. Please choose another ticket number.`);
      return;
    }

    const custName = selectedCustomer.name || selectedCustomer.fullName || 'Customer';
    const custId = selectedCustomer.id || selectedCustomer.customerCode || selectedCustomer._id;
    const custMobile = selectedCustomer.mobile || selectedCustomer.phone || '';
    const cleanChitVal = Number(String(customChitValueInput).replace(/\D/g, ''));
    const cleanInstVal = Number(String(customInstallmentInput).replace(/\D/g, ''));
    const finalChitValue = cleanChitVal > 0 ? cleanChitVal : (Number(chitValue) || 100000);
    const finalDuration = Number(durationInput) || duration || 20;
    const finalInstallment = cleanInstVal > 0 ? cleanInstVal : (finalDuration > 0 ? Math.round(finalChitValue / finalDuration) : (Number(installmentPerMember) || 5000));
    const normalizedJoiningDate = parseDmyToIso(joiningDateInput) || new Date().toISOString().split('T')[0];
    const effectiveFirstDueDate = parseDmyToIso(firstDueDateInput) || normalizedJoiningDate;
    const gStartMonth = (effectiveFirstDueDate ? effectiveFirstDueDate.slice(0, 7) : undefined) || (group as any)?.startMonth || (group as any)?.startingMonth;
    const paymentStartsMonthLabel = (() => {
      const parts = String(effectiveFirstDueDate || '').split('-');
      if (parts.length >= 2) {
        const dt = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2] || 15));
        if (!isNaN(dt.getTime())) {
          return dt.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
        }
      }
      return undefined;
    })();

    const uniqueChitId = `CHIT-${String(group.id || group.code || 'GRP').replace(/[^a-zA-Z0-9-]/g, '').slice(0, 12)}-${String(ticketNo).replace(/[^a-zA-Z0-9]/g, '') || '1'}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`;

    // 1. Add to chitGroupMemberships in localStorage
    const existingMemberships = JSON.parse(localStorage.getItem('chitGroupMemberships') || '[]');
    const newMembership = {
      id: uniqueChitId,
      chitId: uniqueChitId,
      groupId: group.id || group.code,
      groupName: group.name,
      customerId: custId,
      customerName: custName,
      mobile: custMobile,
      ticketNumber: ticketNo,
      scheme: schemeInput,
      duration: finalDuration,
      months: finalDuration,
      chitValue: finalChitValue,
      monthlyInstallment: finalInstallment,
      joiningDate: normalizedJoiningDate,
      joinedAt: normalizedJoiningDate,
      firstDueDate: effectiveFirstDueDate,
      dueDate: effectiveFirstDueDate,
      startMonth: gStartMonth,
      ...(paymentStartsMonthLabel ? { paymentStartsMonth: paymentStartsMonthLabel } : {}),
      status: 'ACTIVE'
    };
    localStorage.setItem('chitGroupMemberships', JSON.stringify([newMembership, ...existingMemberships]));

    // 2. Append chit to customer chits in mockCustomers
    const existingCustomers = JSON.parse(localStorage.getItem('mockCustomers') || '[]');
    const newChit = {
      id: uniqueChitId,
      chitId: uniqueChitId,
      groupId: group.id || group.code,
      groupName: group.name,
      chitValue: finalChitValue,
      monthlyInstallment: finalInstallment,
      ticketNumber: ticketNo,
      duration: finalDuration,
      months: finalDuration,
      scheme: schemeInput,
      joiningDate: normalizedJoiningDate,
      firstDueDate: effectiveFirstDueDate,
      dueDate: effectiveFirstDueDate,
      startMonth: gStartMonth,
      ...(paymentStartsMonthLabel ? { paymentStartsMonth: paymentStartsMonthLabel } : {}),
      status: 'ACTIVE'
    };

    let customerMatched = false;
    const updatedCusts = existingCustomers.map((c: any) => {
      if (c.id === custId || c.customerCode === custId || c.mongoId === custId) {
        customerMatched = true;
        const oldChits = Array.isArray(c.chits) ? c.chits : [];
        return {
          ...c,
          chits: [...oldChits, newChit],
          activeChits: oldChits.length + 1,
          pending: (Number(c.pending) || 0) + finalInstallment
        };
      }
      return c;
    });

    if (!customerMatched) {
      updatedCusts.push({
        ...selectedCustomer,
        id: custId,
        name: custName,
        chits: [newChit],
        activeChits: 1,
        pending: finalInstallment
      });
    }
    localStorage.setItem('mockCustomers', JSON.stringify(updatedCusts));

    // 3. Update mockChitGroups filled count
    const existingGroups = JSON.parse(localStorage.getItem('mockChitGroups') || '[]');
    const updatedGroups = existingGroups.map((g: any) => {
      if (g.id === group.id || g.name === group.name || g.code === group.id) {
        const currentEnrolled = Array.isArray(g.enrolledMembers) ? g.enrolledMembers : [];
        const nextEnrolled = [...currentEnrolled, newMembership];
        return {
          ...g,
          filled: nextEnrolled.length,
          enrolledMembers: nextEnrolled
        };
      }
      return g;
    });
    localStorage.setItem('mockChitGroups', JSON.stringify(updatedGroups));

    // Clear seat from deleted blacklist if previously unenrolled
    try {
      const seats = JSON.parse(localStorage.getItem('deletedMemberSeats') || '[]');
      const targetGId = String(group.id || group.code || '').trim().toLowerCase();
      const targetGName = String(group.name || '').trim().toLowerCase();
      const filteredSeats = seats.filter((s: any) => {
        const isGrp = s.groupId === targetGId || s.groupName === targetGName;
        const isTick = isSameTicket(s.ticketNumber, ticketNo);
        const isCust = s.customerId === custId || (custMobile && cleanDigits(s.mobile) === cleanDigits(custMobile));
        return !(isGrp && isTick && isCust);
      });
      localStorage.setItem('deletedMemberSeats', JSON.stringify(filteredSeats));
    } catch {}

    setGroup((prev: any) => {
      if (!prev) return prev;
      const currentEnrolled = Array.isArray(prev.enrolledMembers) ? prev.enrolledMembers : [];
      const nextEnrolled = [...currentEnrolled, newMembership];
      return {
        ...prev,
        filled: nextEnrolled.length,
        enrolledMembers: nextEnrolled
      };
    });

    // 4. Also call MongoDB backend API if available
    try {
      fetchClient(`/customers/${encodeURIComponent(custId)}/chits`, {
        method: 'POST',
        body: JSON.stringify(newChit)
      }).catch(() => {});
    } catch {}

    window.dispatchEvent(new Event('storage'));
    setGroupRefreshTrigger(prev => prev + 1);
    setIsAddMemberModalOpen(false);
    setToastMessage(`✓ ${custName} enrolled successfully with Ticket #${ticketNo}!`);
  };

  // Submit Collect Installment
  const handleCollectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmittingCollectRef.current) return;
    if (!collectMember) {
      alert('Please select a member to collect installment.');
      return;
    }

    isSubmittingCollectRef.current = true;

    try {
      const amt = Number(collectAmount) || installmentPerMember;
      const receiptNo = `REC-${Date.now().toString().slice(-6)}-${Math.floor(10 + Math.random() * 90)}`;
      const custId = collectMember.customerId || collectMember.id;
      const custName = collectMember.customerName || collectMember.name;
      const ticketNum = collectMember.ticketNumber;
      const memberScheme = collectMember.scheme ? String(collectMember.scheme).toLowerCase().trim() : '';
      const resolvedPaymentDateStr = collectPaymentDate || new Date().toISOString().split('T')[0];
      const resolvedPaymentIso = resolvedPaymentDateStr.includes('T')
        ? resolvedPaymentDateStr
        : new Date(`${resolvedPaymentDateStr}T12:00:00`).toISOString();

      // 1. Create entry in master ledgerTransactions
      const existingLedger = JSON.parse(localStorage.getItem('ledgerTransactions') || '[]');
      const ledgerEntry = {
        id: receiptNo,
        receiptNo: receiptNo,
        syncedToMongo: false,
        date: resolvedPaymentIso,
        type: 'CREDIT',
        category: 'INSTALLMENT',
        amount: amt,
        dueAmount: installmentPerMember,
        remainingBalance: Math.max(0, installmentPerMember - amt),
        customerId: custId,
        customerName: custName,
        mobileNumber: collectMember.mobile || '',
        groupId: group.id || group.code,
        chitGroup: group.name,
        chitId: collectMember.chitId || collectMember.id,
        ticketNumber: String(ticketNum || ''),
        month: Number(collectMonth) || 1,
        monthNumber: String(collectMonth),
        scheme: collectMember.scheme || group.type || 'Regular',
        reference: `${custId} / ${group.name} (Ticket #${ticketNum || '1'} · Month ${collectMonth})`,
        description: `Installment Collection - Month ${collectMonth} (${group.name} Ticket #${ticketNum || '1'})`,
        collectedBy: user?.name || 'Administrator',
        paymentMode: collectMode,
        referenceNo: collectReference,
        status: 'VERIFIED'
      };
      localStorage.setItem('ledgerTransactions', JSON.stringify([ledgerEntry, ...existingLedger]));

      // 2. Create entry in staffReceipts
      const existingStaff = JSON.parse(localStorage.getItem('staffReceipts') || '[]');
      const staffEntry = {
        receiptNo: receiptNo,
        date: resolvedPaymentDateStr,
        timestamp: resolvedPaymentIso,
        customerId: custId,
        customerName: custName,
        mobileNumber: collectMember.mobile || '',
        chitGroup: group.name,
        chitId: collectMember.chitId || collectMember.id,
        ticketNumber: String(ticketNum || ''),
        monthNumber: String(collectMonth),
        amount: amt,
        dueAmount: installmentPerMember,
        remainingBalance: Math.max(0, installmentPerMember - amt),
        mode: collectMode,
        referenceNo: collectReference,
        executive: user?.name || 'Administrator',
        status: 'COLLECTED',
        type: 'COLLECTION'
      };
      localStorage.setItem('staffReceipts', JSON.stringify([staffEntry, ...existingStaff]));

      // 3. Update customer totalPaid and ONLY this chit in mockCustomers
      const collectPhone10 = normalizePhone10(collectMember.mobile || collectMember.phone);
      const rawCollectChitId = String(collectMember.chitId || collectMember.id || '').trim();
      const targetCollectChitId = isRealChitId(rawCollectChitId, custId, collectPhone10) ? rawCollectChitId : '';

      const isTargetCollectSeat = (item: any, checkGroup: boolean) => {
        if (checkGroup) {
          const isGroupMatch = item.groupId === group.id || item.groupId === group.code || item.groupName === group.name || item.groupId === group.name;
          if (!isGroupMatch) return false;
        }
        const itemChit = String(item.chitId || item.id || '').trim();
        if (targetCollectChitId && isRealChitId(itemChit, item.customerId || custId, item.mobile || item.phone || collectPhone10)) {
          return itemChit === targetCollectChitId;
        }
        return isSameTicket(item.ticketNumber, ticketNum) && (!memberScheme || !item.scheme || String(item.scheme).toLowerCase().trim() === memberScheme);
      };

      const existingCusts = JSON.parse(localStorage.getItem('mockCustomers') || '[]');
      const updatedCusts = existingCusts.map((c: any) => {
        const cPhone10 = normalizePhone10(c.mobile || c.phone);
        if (c.id === custId || c.customerCode === custId || c.mongoId === custId || (collectPhone10 && cPhone10 === collectPhone10)) {
          const updatedChits = (c.chits || []).map((ch: any) => {
            if (isTargetCollectSeat(ch, true)) {
              return {
                ...ch,
                paymentStatus: 'PAID',
                totalPaid: (Number(ch.totalPaid) || 0) + amt,
                installmentsPaid: (Number(ch.installmentsPaid) || 0) + 1
              };
            }
            return ch;
          });

          return {
            ...c,
            totalPaid: (Number(c.totalPaid) || 0) + amt,
            pending: Math.max(0, (Number(c.pending) || 0) - amt),
            chits: updatedChits
          };
        }
        return c;
      });
      localStorage.setItem('mockCustomers', JSON.stringify(updatedCusts));

      // 4. Update chitGroupMemberships ONLY for this chit/ticket
      try {
        const memberships = JSON.parse(localStorage.getItem('chitGroupMemberships') || '[]');
        const updatedMemberships = memberships.map((m: any) => {
          const mPhone10 = normalizePhone10(m.mobile || m.phone);
          const isCust = (m.customerId === custId || (collectPhone10 && mPhone10 === collectPhone10));
          if (isCust && isTargetCollectSeat(m, true)) {
            return { ...m, paymentStatus: 'PAID' };
          }
          return m;
        });
        localStorage.setItem('chitGroupMemberships', JSON.stringify(updatedMemberships));
      } catch (err) {
        console.warn('Could not update chitGroupMemberships on collection:', err);
      }

      // 5. Update mockChitGroups enrolledMembers ONLY for this chit/ticket
      try {
        const groups = JSON.parse(localStorage.getItem('mockChitGroups') || '[]');
        const updatedGroups = groups.map((g: any) => {
          if (g.id === group.id || g.code === group.code || g.name === group.name) {
            if (Array.isArray(g.enrolledMembers)) {
              const updatedEnrolled = g.enrolledMembers.map((em: any) => {
                const emPhone10 = normalizePhone10(em.mobile || em.phone);
                const isCust = (em.customerId === custId || em.id === custId || (collectPhone10 && emPhone10 === collectPhone10));
                if (isCust && isTargetCollectSeat(em, false)) {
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
      } catch (err) {
        console.warn('Could not update mockChitGroups on collection:', err);
      }

      // Sync payment & receipt to backend MongoDB so other laptops & devices see the update
      const targetMongoId = custId || collectMember.mongoId || collectMember.id;
      if (targetMongoId) {
        const targetCustObj = updatedCusts.find((c: any) => c.id === custId || c.customerCode === custId || c.mongoId === custId);
        if (targetCustObj) {
          await fetchClient(`/customers/${encodeURIComponent(targetMongoId)}`, {
            method: 'PATCH',
            body: JSON.stringify({
              totalPaid: targetCustObj.totalPaid,
              pending: targetCustObj.pending,
              chits: targetCustObj.chits
            })
          }).catch(() => {});
        }
      }

      try {
        await fetchClient('/receipts', {
          method: 'POST',
          body: JSON.stringify({
            receiptNo,
            customerId: custId,
            customerName: custName,
            chitGroup: group.name,
            groupName: group.name,
            chitId: collectMember.chitId || collectMember.id,
            ticketNumber: String(ticketNum || ''),
            scheme: collectMember.scheme || group.type || 'Regular',
            monthNumber: String(collectMonth || 1),
            amount: amt,
            paymentMode: collectMode,
            referenceNo: collectReference,
            executive: user?.name || 'Administrator',
            receiptDate: ledgerEntry.date,
            skipCustomerUpdate: true
          })
        });
        const latestLedger = JSON.parse(localStorage.getItem('ledgerTransactions') || '[]');
        localStorage.setItem(
          'ledgerTransactions',
          JSON.stringify(latestLedger.map((x: any) => (x.id === receiptNo ? { ...x, syncedToMongo: true } : x)))
        );
      } catch {}

      notifyPaymentSync();
      window.dispatchEvent(new Event('storage'));
      setGroupRefreshTrigger(prev => prev + 1);
      setIsCollectModalOpen(false);
      setToastMessage(`✓ Receipt ${receiptNo} recorded: ₹${amt.toLocaleString('en-IN')} collected for ${custName}!`);
    } finally {
      setTimeout(() => {
        isSubmittingCollectRef.current = false;
      }, 500);
    }
  };

  // Remove / Unenroll Member
  const handleRemoveMember = (m: any) => {
    const custName = m.customerName || 'Customer';
    const ticketNo = String(m.ticketNumber || '');
    const mPhone10 = normalizePhone10(m.mobile || m.phone);
    const mCustId = String(m.customerId || m.id || '');
    const rawMemberChitId = String(m.chitId || m.id || '').trim();
    const memberChitId = isRealChitId(rawMemberChitId, mCustId, mPhone10) ? rawMemberChitId : '';
    const memberScheme = m.scheme ? String(m.scheme).toLowerCase().trim() : '';
    if (!window.confirm(`Delete Chit Subscription?\n\nCustomer: ${custName}\nChit ID: ${memberChitId || `${group.name} Ticket #${ticketNo}`}\nGroup: ${group.name} (Ticket #${ticketNo}${m.scheme ? ` · ${m.scheme}` : ''})\n\nOnly this chit will be removed. All other chits and customer profile details will remain intact.`)) {
      return;
    }

    const targetGId = String(group.id || group.code || '').trim().toLowerCase();
    const targetGName = String(group.name || '').trim().toLowerCase();
    const mPhone = cleanDigits(m.mobile || m.phone);

    const isTargetSeat = (item: any, checkGroup: boolean) => {
      if (checkGroup) {
        const cGId = String(item.groupId || '').trim().toLowerCase();
        const cGName = String(item.groupName || '').trim().toLowerCase();
        if (!(cGId === targetGId || cGName === targetGName || (targetGId && cGId.includes(targetGId)))) return false;
      }
      const itemChit = String(item.chitId || item.id || '').trim();
      if (memberChitId && isRealChitId(itemChit, item.customerId || mCustId, item.mobile || item.phone || mPhone10)) {
        return itemChit === memberChitId;
      }
      const isThisTicket = isSameTicket(item.ticketNumber, ticketNo);
      const isSameSch = !memberScheme || !item.scheme || String(item.scheme).toLowerCase().trim() === memberScheme;
      return isThisTicket && isSameSch;
    };

    // 1. Immediately update React state for instant UI disappearance
    setGroup((prev: any) => {
      if (!prev) return prev;
      const currentEnrolled = Array.isArray(prev.enrolledMembers) ? prev.enrolledMembers : [];
      const nextEnrolled = currentEnrolled.filter((mem: any) => {
        const memPhone10 = normalizePhone10(mem.mobile || mem.phone);
        const isSameCust = mem.customerId === m.customerId || mem.id === m.customerId || (mPhone10 && memPhone10 === mPhone10);
        if (!isSameCust) return true;
        return !isTargetSeat(mem, false);
      });
      return {
        ...prev,
        enrolledMembers: nextEnrolled,
        filled: nextEnrolled.length
      };
    });

    setMongoCustomers((prev: any[]) => {
      if (!Array.isArray(prev)) return prev;
      return prev.map((mc: any) => {
        const mcPhone10 = normalizePhone10(mc.mobile || mc.phone);
        const isTargetCust = mc.customerCode === mCustId || mc._id === mCustId || (mPhone10 && mcPhone10 === mPhone10);
        if (isTargetCust) {
          const oldChits = Array.isArray(mc.chits) ? mc.chits : [];
          const nextChits = oldChits.filter((ch: any) => !isTargetSeat(ch, true));
          return { ...mc, chits: nextChits, activeChits: nextChits.length };
        }
        return mc;
      });
    });

    // 2. Persist to deletedMemberSeats blacklist so it never resurrects
    try {
      const existingSeats = JSON.parse(localStorage.getItem('deletedMemberSeats') || '[]');
      const newSeatEntry = {
        ...(memberChitId ? { chitId: memberChitId } : {}),
        groupId: targetGId,
        groupName: targetGName,
        customerId: mCustId,
        mobile: mPhone10 || mPhone,
        ticketNumber: ticketNo,
        scheme: memberScheme,
        deletedAt: new Date().toISOString()
      };
      localStorage.setItem('deletedMemberSeats', JSON.stringify([...existingSeats, newSeatEntry]));
    } catch {}

    // 3. Remove from chitGroupMemberships
    const memberships = JSON.parse(localStorage.getItem('chitGroupMemberships') || '[]');
    const filteredMems = memberships.filter((mem: any) => {
      const isSameCust = mem.customerId === m.customerId || (mPhone10 && normalizePhone10(mem.mobile || mem.phone) === mPhone10);
      if (!isSameCust) return true;
      return !isTargetSeat(mem, true);
    });
    localStorage.setItem('chitGroupMemberships', JSON.stringify(filteredMems));

    // 4. Remove only this specific chit/ticket from customer chits in mockCustomers
    const storedCusts = JSON.parse(localStorage.getItem('mockCustomers') || '[]');
    const updatedCusts = storedCusts.map((c: any) => {
      const cId = c.id || c.customerCode || c.mongoId;
      const cPhone10 = normalizePhone10(c.mobile || c.phone);
      const isTargetCust = cId === m.customerId || c.customerCode === m.customerId || c.mongoId === m.customerId || (mPhone10 && cPhone10 === mPhone10);
      if (isTargetCust) {
        const oldChits = Array.isArray(c.chits) ? c.chits : [];
        const filteredChits = oldChits.filter((ch: any) => !isTargetSeat(ch, true));
        return {
          ...c,
          chits: filteredChits,
          activeChits: filteredChits.length
        };
      }
      return c;
    });
    localStorage.setItem('mockCustomers', JSON.stringify(updatedCusts));

    // 5. Update mockChitGroups - isolate by chitId first, then ticketNumber and customer
    const storedGroups = JSON.parse(localStorage.getItem('mockChitGroups') || '[]');
    const updatedGroups = storedGroups.map((g: any) => {
      const gId = String(g.id || g.code || '').trim().toLowerCase();
      const gNameStr = String(g.name || '').trim().toLowerCase();
      if (gId === targetGId || gNameStr === targetGName) {
        const enrolled = Array.isArray(g.enrolledMembers) ? g.enrolledMembers : [];
        const nextEnrolled = enrolled.filter((mem: any) => {
          const memPhone10 = normalizePhone10(mem.mobile || mem.phone);
          const isSameCust = mem.customerId === m.customerId || (mPhone10 && memPhone10 === mPhone10);
          if (!isSameCust) return true;
          return !isTargetSeat(mem, false);
        });
        return {
          ...g,
          filled: nextEnrolled.length,
          enrolledMembers: nextEnrolled
        };
      }
      return g;
    });
    localStorage.setItem('mockChitGroups', JSON.stringify(updatedGroups));

    // 5b. Purge linked payments & receipts for this deleted chit seat
    purgePaymentsForSeat({
      chitId: memberChitId,
      customerId: mCustId,
      customerIds: [m.customerId, m.id].filter(Boolean),
      phone: mPhone10 || mPhone,
      groupId: group.id || group.code,
      groupName: group.name,
      ticketNumber: ticketNo,
      scheme: memberScheme,
      knownPaidAmount: Number(m.totalPaid || 0)
    });

    // 6. Delete only this specific chit on MongoDB backend
    const custIdParam = mCustId || mPhone10 || mPhone;
    if (custIdParam) {
      fetchClient(`/customers/${encodeURIComponent(custIdParam)}/chits?chitId=${encodeURIComponent(memberChitId)}&groupId=${encodeURIComponent(group.id || group.code || group.name)}&ticketNumber=${encodeURIComponent(ticketNo)}&scheme=${encodeURIComponent(memberScheme)}`, {
        method: 'DELETE'
      }).catch((err) => console.warn('Could not delete chit on backend:', err));
    }

    window.dispatchEvent(new Event('storage'));
    setGroupRefreshTrigger(prev => prev + 1);
    setToastMessage(`✓ ${custName} removed from ${group.name}.`);
  };

  if (!group) {
    return (
      <div className="space-y-6">
        <div className="flex items-center text-sm text-neutral-500">
          <Link to="/admin/chit-groups" className="hover:text-primary-900 transition-colors">Chit Groups</Link>
          <span className="mx-2">/</span>
          <span className="text-neutral-900 font-medium">{id}</span>
        </div>
        <div className="flex flex-col items-center justify-center py-24 text-center text-neutral-400 bg-white rounded-xl border border-neutral-200">
          <AlertCircle className="w-12 h-12 mb-4 opacity-40 text-amber-500" />
          <p className="font-bold text-lg text-neutral-700">Group Not Found</p>
          <p className="text-sm mt-1 text-neutral-500">No chit group with ID <span className="font-mono font-bold text-neutral-800">{id}</span> exists.</p>
          <Link to="/admin/chit-groups" className="mt-6 px-4 py-2 bg-primary-900 text-white rounded-lg text-sm font-semibold hover:bg-primary-800 transition-colors shadow-xs">
            Back to Chit Groups
          </Link>
        </div>
      </div>
    );
  }

  // Filtered customer list for enrollment dropdown
  const filteredAvailableCustomers = customers.filter((c: any) => {
    if (!memberSearchQuery.trim()) return true;
    const q = memberSearchQuery.toLowerCase().trim();
    const cleanQ = cleanDigits(q);
    const name = (c.name || c.fullName || '').toLowerCase();
    const phone = cleanDigits(c.mobile || c.phone);
    const cId = (c.id || c.customerCode || '').toLowerCase();
    return name.includes(q) || (cleanQ && phone.includes(cleanQ)) || cId.includes(q);
  }).slice(0, memberSearchQuery.trim() ? 50 : 8);

  return (
    <div className="space-y-6">
      {/* Toast Alert */}
      {toastMessage && (
        <div className="fixed top-5 right-5 z-50 bg-[#102B63] text-white px-5 py-3 rounded-2xl shadow-xl flex items-center gap-3 border border-amber-400/50 animate-in fade-in slide-in-from-top-4 duration-200">
          <CheckCircle2 className="w-5 h-5 text-amber-400 shrink-0" />
          <span className="text-xs sm:text-sm font-bold">{toastMessage}</span>
        </div>
      )}

      {/* Breadcrumbs */}
      <div className="flex items-center text-sm text-neutral-500">
        <Link to="/admin/chit-groups" className="hover:text-primary-900 transition-colors font-medium">Chit Groups</Link>
        <span className="mx-2">/</span>
        <span className="text-neutral-900 font-bold">{group.id || group.code || group.name}</span>
      </div>

      {/* Header Banner - Responsive Mobile View */}
      <div className="bg-[#102B63] rounded-2xl p-5 sm:p-7 text-white relative overflow-hidden flex flex-col md:flex-row justify-between items-start md:items-center gap-5 shadow-sm border border-blue-950">
        <div className="relative z-10 flex items-center space-x-4">
          <div className="p-3 bg-white/10 rounded-xl border border-white/20 backdrop-blur-xs shrink-0">
            <Layers className="w-8 h-8 text-amber-400" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 mb-1">
              <h1 className="text-xl sm:text-3xl font-extrabold tracking-tight truncate">{group.name}</h1>
              <span className={`text-[10px] sm:text-xs font-black px-2.5 py-0.5 rounded-full uppercase tracking-wider shadow-xs ${
                group.status === 'ACTIVE' ? 'bg-emerald-500 text-white' : 'bg-amber-400 text-slate-950'
              }`}>
                {group.status || 'ACTIVE'}
              </span>
            </div>
            <p className="text-blue-200 text-xs sm:text-sm font-medium flex items-center flex-wrap gap-2">
              <span>{group.id || group.code} • {isAuction ? 'Registered Auction Plan' : 'Fixed Collection Plan'} • {duration} Months</span>
              {(() => {
                const rawGrpStart =
                  (group as any)?.startMonth ||
                  ((group as any)?.firstDueDate ? String((group as any).firstDueDate).slice(0, 7) : '') ||
                  ((group as any)?.startDate ? new Date((group as any).startDate).toISOString().slice(0, 7) : '');
                if (!rawGrpStart) return null;
                return (
                  <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-amber-400 text-slate-950 font-black text-xs">
                    Starts: {(() => {
                      try {
                        const parts = String(rawGrpStart).split('-');
                        const d = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, 1);
                        return !isNaN(d.getTime()) ? d.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' }) : rawGrpStart;
                      } catch {
                        return rawGrpStart;
                      }
                    })()}
                  </span>
                );
              })()}
            </p>
          </div>
        </div>

        {/* Action Buttons: Manage Members & Collect Installment */}
        <div className="relative z-20 flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 w-full md:w-auto shrink-0">
          <button
            type="button"
            onClick={() => handleOpenManageMembers('enrolled')}
            className="px-4 py-2.5 bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white font-bold rounded-xl text-xs sm:text-sm transition-all flex items-center justify-center gap-2 shadow-md hover:shadow-lg active:scale-95 cursor-pointer border border-blue-500/40"
            title="View, unenroll or add members to this chit group"
          >
            <Users className="w-4 h-4 text-white" />
            <span>Manage Members</span>
          </button>

          <button
            type="button"
            onClick={() => handleOpenCollect()}
            className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white font-bold rounded-xl text-xs sm:text-sm transition-all flex items-center justify-center gap-2 shadow-md hover:shadow-lg active:scale-95 cursor-pointer border border-emerald-500/40"
            title="Record installment collection for members"
          >
            <Target className="w-4 h-4 text-white" />
            <span>Collect Installment</span>
          </button>
        </div>

        {/* Decorative Graphic */}
        <div className="absolute right-0 top-0 w-64 h-full opacity-10 pointer-events-none hidden md:block">
          <svg viewBox="0 0 100 100" className="w-full h-full fill-current">
            <circle cx="50" cy="50" r="40" />
          </svg>
        </div>
      </div>

      {/* Core Metrics Ribbon - Fully Responsive Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4">
        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/90 shadow-2xs border-l-4 border-l-amber-500 flex items-center space-x-3.5">
          <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center shrink-0">
            <Target className="w-5 h-5" />
          </div>
          <div>
            <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Chit Value</p>
            <h3 className="text-xl sm:text-2xl font-black text-slate-900">{formatCurrency(chitValue)}</h3>
          </div>
        </div>

        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/90 shadow-2xs border-l-4 border-l-blue-600 flex items-center space-x-3.5">
          <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
            <Calendar className="w-5 h-5" />
          </div>
          <div>
            <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Cycle / Duration</p>
            <h3 className="text-xl sm:text-2xl font-black text-slate-900">
              Month {currentMonth} <span className="text-sm font-normal text-slate-400">/ {duration}</span>
            </h3>
          </div>
        </div>

        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/90 shadow-2xs border-l-4 border-l-emerald-600 flex items-center space-x-3.5">
          <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
            <Users className="w-5 h-5" />
          </div>
          <div>
            <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Total Members</p>
            <h3 className="text-xl sm:text-2xl font-black text-slate-900 flex items-center gap-2">
              <span>{filled} Enrolled</span>
              <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200">
                Unlimited
              </span>
            </h3>
          </div>
        </div>

        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/90 shadow-2xs border-l-4 border-l-purple-600 flex items-center space-x-3.5">
          <div className="w-10 h-10 rounded-xl bg-purple-50 text-purple-600 flex items-center justify-center shrink-0">
            {isAuction ? <Gavel className="w-5 h-5" /> : <CreditCard className="w-5 h-5" />}
          </div>
          <div>
            <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
              {isAuction ? 'Installment / Member' : 'Monthly Installment'}
            </p>
            <h3 className="text-xl sm:text-2xl font-black text-slate-900">{formatCurrency(installmentPerMember)}</h3>
          </div>
        </div>
      </div>

      {/* Main Content Area */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs overflow-hidden">
        {/* Navigation Tabs with Horizontal Scroll */}
        <div className="border-b border-slate-200 flex overflow-x-auto scrollbar-none bg-slate-50/70 p-1">
          {tabs.map(tab => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`px-5 py-3 text-xs sm:text-sm font-bold whitespace-nowrap transition-all rounded-xl outline-none cursor-pointer ${
                activeTab === tab.id
                  ? "bg-white text-[#102B63] shadow-xs border border-slate-200/80"
                  : "text-slate-500 hover:text-slate-800 hover:bg-white/50"
              }`}
            >
              {tab.name} {tab.id === 'members' && `(${groupMembers.length})`}
            </button>
          ))}
        </div>

        <div className="p-4 sm:p-6">
          {/* OVERVIEW TAB */}
          {activeTab === 'overview' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 sm:gap-8">
              <div>
                <h3 className="text-base sm:text-lg font-bold text-slate-900 mb-4 flex items-center gap-2">
                  <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                  <span>Current Cycle Status {currentMonth > 0 ? `(Month ${currentMonth})` : '(Not Started)'}</span>
                </h3>
                <div className="space-y-3.5">
                  <div className="flex justify-between items-center p-4 bg-slate-50 rounded-xl border border-slate-200">
                    <div>
                      <p className="text-xs sm:text-sm font-bold text-slate-900">Installment Expected</p>
                      <p className="text-xs text-slate-500">Per member: {formatCurrency(installmentPerMember)}</p>
                    </div>
                    <div className="text-right">
                      <p className="text-base sm:text-lg font-black text-slate-900">{formatCurrency(totalExpected)}</p>
                    </div>
                  </div>

                  <div className="flex justify-between items-center p-4 bg-emerald-50/80 rounded-xl border border-emerald-200/80">
                    <div>
                      <p className="text-xs sm:text-sm font-bold text-emerald-800">Collection Received</p>
                      <p className="text-xs text-emerald-600 font-medium">{paidMembersCount} of {members} members paid</p>
                    </div>
                    <div className="text-right">
                      <p className="text-base sm:text-lg font-black text-emerald-700">{formatCurrency(installmentPerMember * paidMembersCount)}</p>
                    </div>
                  </div>

                  <div className="flex justify-between items-center p-4 bg-rose-50/80 rounded-xl border border-rose-200/80">
                    <div>
                      <p className="text-xs sm:text-sm font-bold text-rose-800">Pending Collection</p>
                      <p className="text-xs text-rose-600 font-medium">{members - paidMembersCount} members pending</p>
                    </div>
                    <div className="text-right">
                      <p className="text-base sm:text-lg font-black text-rose-700">{formatCurrency(installmentPerMember * (members - paidMembersCount))}</p>
                    </div>
                  </div>
                </div>

                <div className="mt-5 flex gap-2.5">
                  <button
                    onClick={() => handleOpenCollect()}
                    className="flex-1 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs sm:text-sm rounded-xl transition-all shadow-xs flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Target className="w-4 h-4" />
                    <span>Collect Next Pending Due</span>
                  </button>
                  <button
                    onClick={() => navigate(`/admin/receipts?chitGroup=${encodeURIComponent(group.name || group.id)}`)}
                    className="px-4 py-2.5 bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 font-bold text-xs sm:text-sm rounded-xl transition-all flex items-center justify-center gap-1.5 cursor-pointer shadow-2xs"
                  >
                    <Receipt className="w-4 h-4 text-blue-600" />
                    <span className="hidden sm:inline">Open Receipts Desk</span>
                  </button>
                </div>
              </div>

              <div>
                <h3 className="text-base sm:text-lg font-bold text-slate-900 mb-4">Group Summary & Allocation</h3>
                <div className="border border-slate-200 rounded-2xl overflow-hidden shadow-2xs">
                  <div className="bg-[#102B63] p-4 text-white">
                    <div className="text-[10px] font-black uppercase tracking-wider text-amber-400 mb-0.5">
                      {isAuction ? 'Auction Plan' : 'Fixed Plan'}
                    </div>
                    <div className="flex justify-between items-center">
                      <div className="font-extrabold text-base sm:text-lg">{group.name}</div>
                      <div className="text-xs font-mono text-blue-200">{group.id || group.code}</div>
                    </div>
                  </div>
                  <div className="p-4 bg-white space-y-3">
                    <div className="flex justify-between text-xs sm:text-sm">
                      <span className="text-slate-500">Chit Value</span>
                      <span className="font-bold text-slate-900">{formatCurrency(chitValue)}</span>
                    </div>
                    <div className="flex justify-between text-xs sm:text-sm">
                      <span className="text-slate-500">Duration</span>
                      <span className="font-bold text-slate-900">{duration} Months</span>
                    </div>
                    <div className="flex justify-between text-xs sm:text-sm">
                      <span className="text-slate-500">Member Capacity</span>
                      <span className="font-bold text-slate-900">{members}</span>
                    </div>
                    <div className="flex justify-between text-xs sm:text-sm">
                      <span className="text-slate-500">Type</span>
                      <span className={`font-bold px-2 py-0.5 rounded text-[11px] uppercase ${isAuction ? 'bg-purple-100 text-purple-800' : 'bg-blue-100 text-blue-800'}`}>
                        {isAuction ? 'Auction' : 'Fixed'}
                      </span>
                    </div>
                    {(() => {
                      const bankInfo = resolveBankForPayment(undefined, group.id || group.code, group.name);
                      return (
                        <div className="flex justify-between items-center text-xs sm:text-sm pt-2.5 border-t border-slate-100">
                          <span className="text-slate-500 flex items-center gap-1.5">
                            <Landmark className="w-4 h-4 text-blue-700" /> Assigned Bank
                          </span>
                          <div className="text-right">
                            <span className="font-bold text-slate-900 block text-xs">{bankInfo.bank.bankName}</span>
                            <span className="font-mono text-[10px] text-slate-500 block">UPI: {bankInfo.bank.upiId}</span>
                            <Link to="/admin/banks" className="text-[11px] font-bold text-blue-700 hover:underline">
                              Manage Banks &rarr;
                            </Link>
                          </div>
                        </div>
                      );
                    })()}
                    <div className="flex justify-between text-xs sm:text-sm pt-1">
                      <span className="text-slate-500">Status</span>
                      <span className={`font-bold px-2 py-0.5 rounded text-[10px] uppercase ${group.status === 'ACTIVE' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                        {group.status || 'ACTIVE'}
                      </span>
                    </div>

                    {/* Multi-Scheme Breakdown in Group Summary */}
                    <div className="pt-3 border-t border-slate-100 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Supported Scheme Plans</span>
                        <span className="text-[11px] font-mono text-slate-400 font-bold">{groupMembers.length} enrolled</span>
                      </div>
                      <div className="grid grid-cols-3 gap-2">
                        <div className="p-2.5 rounded-xl bg-emerald-50/80 border border-emerald-200/60 text-center">
                          <span className="block text-[10px] font-bold text-emerald-800 uppercase">Regular</span>
                          <span className="text-sm font-black text-emerald-950">{regularCount}</span>
                          <span className="block text-[10px] text-emerald-600 font-mono mt-0.5">{formatCurrency(regularExpected)}</span>
                        </div>
                        <div className="p-2.5 rounded-xl bg-blue-50/80 border border-blue-200/60 text-center">
                          <span className="block text-[10px] font-bold text-blue-800 uppercase">Fixed</span>
                          <span className="text-sm font-black text-blue-950">{fixedCount}</span>
                          <span className="block text-[10px] text-blue-600 font-mono mt-0.5">{formatCurrency(fixedExpected)}</span>
                        </div>
                        <div className="p-2.5 rounded-xl bg-purple-50/80 border border-purple-200/60 text-center">
                          <span className="block text-[10px] font-bold text-purple-800 uppercase">Auction</span>
                          <span className="text-sm font-black text-purple-950">{auctionCount}</span>
                          <span className="block text-[10px] text-purple-600 font-mono mt-0.5">{formatCurrency(auctionExpected)}</span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* MEMBERS TAB */}
          {activeTab === 'members' && (
            <div className="space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-4 border-b border-slate-100 gap-3">
                <div>
                  <h3 className="text-base sm:text-lg font-bold text-slate-900">Enrolled Members Directory</h3>
                  <p className="text-xs text-slate-500">
                    {groupMembers.length} active subscribers enrolled • {members - groupMembers.length > 0 ? `${members - groupMembers.length} seats available` : 'Full capacity'}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleOpenManageMembers}
                    className="px-4 py-2 bg-[#102B63] hover:bg-[#0c224e] text-white rounded-xl text-xs sm:text-sm font-bold transition-all shadow-xs flex items-center gap-2 cursor-pointer active:scale-95"
                  >
                    <UserPlus className="w-4 h-4 text-amber-400" />
                    <span>+ Enroll Member</span>
                  </button>
                </div>
              </div>

              {/* Multi-Scheme Quick Summary Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div 
                  onClick={() => setMemberPlanFilter(memberPlanFilter === 'REGULAR' ? 'ALL' : 'REGULAR')}
                  className={`p-3.5 rounded-2xl border transition-all cursor-pointer ${
                    memberPlanFilter === 'REGULAR'
                      ? 'bg-emerald-50 border-emerald-400 shadow-xs ring-2 ring-emerald-400/30'
                      : 'bg-emerald-50/40 border-emerald-200/60 hover:bg-emerald-50'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-800">Regular Chit</span>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800">{regularCount} Members</span>
                  </div>
                  <div className="mt-2 flex items-baseline justify-between">
                    <span className="text-lg font-black text-emerald-950">{formatCurrency(regularExpected)}</span>
                    <span className="text-[11px] text-emerald-700 font-medium">per month</span>
                  </div>
                </div>

                <div 
                  onClick={() => setMemberPlanFilter(memberPlanFilter === 'FIXED' ? 'ALL' : 'FIXED')}
                  className={`p-3.5 rounded-2xl border transition-all cursor-pointer ${
                    memberPlanFilter === 'FIXED'
                      ? 'bg-blue-50 border-blue-400 shadow-xs ring-2 ring-blue-400/30'
                      : 'bg-blue-50/40 border-blue-200/60 hover:bg-blue-50'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-blue-800">Fixed Chit</span>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-100 text-blue-800">{fixedCount} Members</span>
                  </div>
                  <div className="mt-2 flex items-baseline justify-between">
                    <span className="text-lg font-black text-blue-950">{formatCurrency(fixedExpected)}</span>
                    <span className="text-[11px] text-blue-700 font-medium">per month</span>
                  </div>
                </div>

                <div 
                  onClick={() => setMemberPlanFilter(memberPlanFilter === 'AUCTION' ? 'ALL' : 'AUCTION')}
                  className={`p-3.5 rounded-2xl border transition-all cursor-pointer ${
                    memberPlanFilter === 'AUCTION'
                      ? 'bg-purple-50 border-purple-400 shadow-xs ring-2 ring-purple-400/30'
                      : 'bg-purple-50/40 border-purple-200/60 hover:bg-purple-50'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-purple-800">Auction Chit</span>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-purple-100 text-purple-800">{auctionCount} Members</span>
                  </div>
                  <div className="mt-2 flex items-baseline justify-between">
                    <span className="text-lg font-black text-purple-950">{formatCurrency(auctionExpected)}</span>
                    <span className="text-[11px] text-purple-700 font-medium">per month</span>
                  </div>
                </div>
              </div>

              {/* Filter Tabs & Search Bar */}
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 bg-slate-50 p-2.5 rounded-2xl border border-slate-200/80">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setMemberPlanFilter('ALL')}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                      memberPlanFilter === 'ALL'
                        ? 'bg-[#102B63] text-white shadow-xs'
                        : 'bg-white text-slate-600 hover:text-slate-900 border border-slate-200'
                    }`}
                  >
                    All Plans ({groupMembers.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setMemberPlanFilter('REGULAR')}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                      memberPlanFilter === 'REGULAR'
                        ? 'bg-emerald-600 text-white shadow-xs'
                        : 'bg-white text-emerald-800 hover:bg-emerald-50 border border-emerald-200'
                    }`}
                  >
                    Regular ({regularCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setMemberPlanFilter('FIXED')}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                      memberPlanFilter === 'FIXED'
                        ? 'bg-blue-600 text-white shadow-xs'
                        : 'bg-white text-blue-800 hover:bg-blue-50 border border-blue-200'
                    }`}
                  >
                    Fixed ({fixedCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setMemberPlanFilter('AUCTION')}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                      memberPlanFilter === 'AUCTION'
                        ? 'bg-purple-600 text-white shadow-xs'
                        : 'bg-white text-purple-800 hover:bg-purple-50 border border-purple-200'
                    }`}
                  >
                    Auction ({auctionCount})
                  </button>
                </div>

                <div className="relative sm:w-64">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={memberSearchTerm}
                    onChange={(e) => setMemberSearchTerm(e.target.value)}
                    placeholder="Search name, ticket, phone..."
                    className="w-full pl-8 pr-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                  {memberSearchTerm && (
                    <button
                      type="button"
                      onClick={() => setMemberSearchTerm('')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 text-xs"
                    >
                      ×
                    </button>
                  )}
                </div>
              </div>

              {/* Members Table - Responsive Mobile Wrap */}
              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="min-w-full divide-y divide-slate-100 text-xs">
                  <thead className="bg-slate-50 text-[11px] font-bold text-slate-500 uppercase tracking-wider whitespace-nowrap">
                    <tr>
                      <th className="p-3.5 text-left">Ticket</th>
                      <th className="p-3.5 text-left">Customer Name</th>
                      <th className="p-3.5 text-left">Scheme Plan</th>
                      <th className="p-3.5 text-right">Monthly Due</th>
                      <th className="p-3.5 text-center">Duration</th>
                      <th className="p-3.5 text-left">First Due / Start</th>
                      <th className="p-3.5 text-center">Month {currentMonth} Status</th>
                      <th className="p-3.5 text-center">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white whitespace-nowrap">
                    {displayedMembers.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="py-12 text-center text-slate-400">
                          <Users className="w-10 h-10 mx-auto mb-2 text-slate-300" />
                          <p className="font-semibold text-slate-600">
                            {groupMembers.length === 0 
                              ? 'No members enrolled in this group yet.'
                              : 'No members match the selected scheme or search criteria.'}
                          </p>
                          {groupMembers.length === 0 ? (
                            <button
                              onClick={handleOpenManageMembers}
                              className="mt-4 px-4 py-2 bg-[#102B63] text-white text-xs font-bold rounded-xl shadow-xs"
                            >
                              + Enroll First Member
                            </button>
                          ) : (
                            <button
                              onClick={() => { setMemberPlanFilter('ALL'); setMemberSearchTerm(''); }}
                              className="mt-2 text-xs text-blue-600 font-bold hover:underline"
                            >
                              Clear filters & view all members
                            </button>
                          )}
                        </td>
                      </tr>
                    ) : (
                      displayedMembers.map((m, idx) => {
                        const hasPaid = isMemberPaid(m);
                        const scheme = m.scheme || 'Regular';
                        const isFixed = scheme.toLowerCase().includes('fix');
                        const isAuctionScheme = scheme.toLowerCase().includes('auc');
                        const memberInstallment = Number(m.monthlyInstallment) || installmentPerMember;

                        return (
                          <tr key={m.chitId || m.id || `${m.customerId}_${m.ticketNumber}_${idx}`} className="hover:bg-slate-50/70 transition-colors">
                            <td className="p-3.5 font-black text-slate-900 font-mono text-sm">
                              #{String(m.ticketNumber || '').replace(/^#+/, '')}
                            </td>
                            <td className="p-3.5">
                              <div className="flex items-center gap-3">
                                <img src={m.customerImage} className="w-8 h-8 rounded-full border border-slate-200 shrink-0" alt="" />
                                <div>
                                  <Link
                                    to={`/admin/customers/${m.customerId}/schedule?group=${encodeURIComponent(group.name || group.id)}&ticket=${encodeURIComponent(String(m.ticketNumber || '').replace(/^#+/, ''))}&chitId=${encodeURIComponent(m.chitId || m.id || '')}&returnTo=${encodeURIComponent(`/admin/chit-groups/${group.id || group.code}`)}`}
                                    className="font-bold text-slate-900 hover:text-blue-700 hover:underline transition-colors block text-xs sm:text-sm"
                                  >
                                    {m.customerName}
                                  </Link>
                                  <div className="text-[11px] text-slate-500 font-mono flex flex-wrap items-center gap-1.5">
                                    {(m.chitId || m.id) && (
                                      <span className="font-bold text-slate-700 bg-slate-100 px-1.5 py-0.2 rounded border border-slate-200">
                                        {m.chitId || m.id}
                                      </span>
                                    )}
                                    <span>Cust ID: {m.customerId} {m.mobile && `• 📞 ${m.mobile}`}</span>
                                  </div>
                                </div>
                              </div>
                            </td>
                            <td className="p-3.5">
                              <span className={`inline-flex items-center px-2.5 py-1 rounded-lg text-[11px] font-bold ${
                                isFixed
                                  ? 'bg-blue-50 text-blue-800 border border-blue-200'
                                  : isAuctionScheme
                                    ? 'bg-purple-50 text-purple-800 border border-purple-200'
                                    : 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                              }`}>
                                {isFixed ? 'Fixed Plan' : isAuctionScheme ? 'Auction Plan' : 'Regular Plan'}
                              </span>
                            </td>
                            <td className="p-3.5 text-right font-black text-slate-900 font-mono">
                              {formatCurrency(memberInstallment)}
                            </td>
                            <td className="p-3.5 text-center font-bold text-slate-700">
                              {m.months || m.duration || duration} Mos
                            </td>
                            <td className="p-3.5 text-slate-600 font-semibold">
                              {(() => {
                                const rawDt = m.firstDueDate || m.dueDate || m.startMonth || (group as any)?.firstDueDate || (group as any)?.startMonth || m.joiningDate || m.joinedAt;
                                if (!rawDt) return '—';
                                const dmy = formatIsoToDmy(String(rawDt));
                                const parts = String(rawDt).match(/^(\d{4})-(\d{1,2})/);
                                if (parts) {
                                  const dt = new Date(parseInt(parts[1], 10), parseInt(parts[2], 10) - 1, 15);
                                  if (!isNaN(dt.getTime())) {
                                    return `${dt.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' })} (${dmy})`;
                                  }
                                }
                                return dmy || String(rawDt);
                              })()}
                            </td>
                            <td className="p-3.5 text-center">
                              {hasPaid ? (
                                <span className="px-2.5 py-1 bg-emerald-100 text-emerald-800 text-[11px] font-black rounded-lg border border-emerald-200 uppercase">
                                  Paid ✓
                                </span>
                              ) : (
                                <span className="px-2.5 py-1 bg-rose-100 text-rose-800 text-[11px] font-black rounded-lg border border-rose-200 uppercase">
                                  Pending Due
                                </span>
                              )}
                            </td>
                            <td className="p-3.5 text-center">
                              <div className="flex items-center justify-center gap-1.5">
                                {!hasPaid ? (
                                  <button
                                    type="button"
                                    onClick={() => handleOpenCollect(m)}
                                    className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg shadow-2xs transition-colors flex items-center gap-1 cursor-pointer active:scale-95"
                                    title="Collect installment for this member"
                                  >
                                    <CreditCard className="w-3.5 h-3.5" />
                                    <span>Collect {formatCurrency(memberInstallment)}</span>
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => handleOpenCollect(m)}
                                    className="px-2 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded-lg transition-colors flex items-center gap-1 cursor-pointer"
                                    title="Record additional installment or advance"
                                  >
                                    <Receipt className="w-3.5 h-3.5 text-slate-500" />
                                    <span>Receipt</span>
                                  </button>
                                )}

                                <button
                                  type="button"
                                  onClick={() => handleRemoveMember(m)}
                                  className="p-1.5 text-rose-500 hover:text-rose-700 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
                                  title="Unenroll member from this chit group"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* GROUP LEDGER TAB */}
          {activeTab === 'ledger' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <h3 className="text-base sm:text-lg font-bold text-slate-900">Group Transaction Ledger</h3>
                <span className="text-xs font-bold text-slate-500">
                  Total Collected: <strong className="text-emerald-700">{formatCurrency(installmentPerMember * paidMembersCount)}</strong>
                </span>
              </div>
              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="min-w-full divide-y divide-slate-100 text-xs">
                  <thead className="bg-slate-50 text-[11px] font-bold text-slate-500 uppercase tracking-wider whitespace-nowrap">
                    <tr>
                      <th className="p-3 text-left">Receipt #</th>
                      <th className="p-3 text-left">Date</th>
                      <th className="p-3 text-left">Customer</th>
                      <th className="p-3 text-left">Type</th>
                      <th className="p-3 text-left">Mode</th>
                      <th className="p-3 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white whitespace-nowrap">
                    {ledger.filter((t: any) =>
                      t.reference?.includes(group.id) ||
                      t.reference?.includes(group.name) ||
                      t.description?.includes(group.name) ||
                      t.groupId === group.id ||
                      t.chitGroup === group.name
                    ).length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-8 text-center text-slate-400">
                          No transactions recorded for this group yet.
                        </td>
                      </tr>
                    ) : (
                      ledger.filter((t: any) =>
                        t.reference?.includes(group.id) ||
                        t.reference?.includes(group.name) ||
                        t.description?.includes(group.name) ||
                        t.groupId === group.id ||
                        t.chitGroup === group.name
                      ).map((tx: any, tIdx: number) => (
                        <tr key={tx.id || tIdx} className="hover:bg-slate-50">
                          <td className="p-3 font-mono font-bold text-blue-700">{tx.receiptNo || tx.id}</td>
                          <td className="p-3 text-slate-500">{tx.date ? new Date(tx.date).toLocaleDateString('en-IN') : '—'}</td>
                          <td className="p-3 font-bold text-slate-800">{tx.customerName || tx.customerId}</td>
                          <td className="p-3"><span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-800">{tx.type}</span></td>
                          <td className="p-3 text-slate-600">{tx.paymentMode || 'Cash'}</td>
                          <td className="p-3 text-right font-black text-emerald-700 font-mono">₹{Number(tx.amount || 0).toLocaleString('en-IN')}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeTab === 'auctions' && (
            <div className="py-12 text-center text-slate-400">
              <Gavel className="w-12 h-12 mx-auto mb-3 text-slate-300" />
              <p className="font-bold text-slate-700">Digital Chit Auction Desk</p>
              <p className="text-xs text-slate-500 mt-1">Auctions for {group.name} will be scheduled according to cycle dates.</p>
            </div>
          )}
        </div>
      </div>

      {/* ========================================================= */}
      {/* MODAL 1: MANAGE MEMBERS DIRECTORY & ENROLLMENT MODAL       */}
      {/* ========================================================= */}
      {isAddMemberModalOpen && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs animate-in fade-in duration-150">
          <div className="bg-white rounded-3xl max-w-xl w-full border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
            {/* Modal Header */}
            <div className="px-6 py-4.5 bg-[#102B63] text-white flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-blue-600/40 rounded-xl border border-white/20">
                  <Users className="w-5 h-5 text-amber-300" />
                </div>
                <div>
                  <h3 className="font-black text-base">Manage Group Members</h3>
                  <p className="text-xs text-blue-200">{group.name} • {groupMembers.length} Enrolled</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsAddMemberModalOpen(false)}
                className="p-1.5 text-blue-200 hover:text-white rounded-lg hover:bg-white/10 transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Navigation Tabs */}
            <div className="flex border-b border-slate-200 bg-slate-50/80 px-6 pt-2.5 gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setManageMembersModalTab('enrolled')}
                className={`pb-2.5 px-3 text-xs font-bold transition-all border-b-2 flex items-center gap-1.5 cursor-pointer ${
                  manageMembersModalTab === 'enrolled'
                    ? 'border-blue-600 text-blue-700'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <Users className="w-3.5 h-3.5" />
                <span>Enrolled Members ({groupMembers.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setManageMembersModalTab('enroll')}
                className={`pb-2.5 px-3 text-xs font-bold transition-all border-b-2 flex items-center gap-1.5 cursor-pointer ${
                  manageMembersModalTab === 'enroll'
                    ? 'border-blue-600 text-blue-700'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>+ Enroll New Member</span>
              </button>
            </div>

            {/* TAB 1: VIEW & MANAGE ENROLLED MEMBERS */}
            {manageMembersModalTab === 'enrolled' && (
              <div className="p-6 overflow-y-auto space-y-4 flex-1 text-xs">
                {groupMembers.length === 0 ? (
                  <div className="text-center py-10">
                    <Users className="w-10 h-10 mx-auto mb-2 text-slate-300" />
                    <p className="font-bold text-slate-700">No members enrolled in {group.name} yet</p>
                    <p className="text-slate-400 text-xs mt-1">Enroll your first customer to assign chit tickets and start collecting installments.</p>
                    <button
                      type="button"
                      onClick={() => setManageMembersModalTab('enroll')}
                      className="mt-4 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-xl shadow-xs transition cursor-pointer"
                    >
                      + Enroll First Member
                    </button>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between text-xs text-slate-500 pb-1">
                      <span>Showing {groupMembers.length} enrolled subscribers</span>
                      <button
                        type="button"
                        onClick={() => setManageMembersModalTab('enroll')}
                        className="text-blue-700 font-bold hover:underline cursor-pointer flex items-center gap-1"
                      >
                        <UserPlus className="w-3.5 h-3.5" />
                        <span>+ Enroll Another Member</span>
                      </button>
                    </div>

                    <div className="divide-y divide-slate-100 border border-slate-200 rounded-2xl overflow-hidden bg-slate-50/30 max-h-[50vh] overflow-y-auto">
                      {groupMembers.map((m, idx) => {
                        const paid = isMemberPaid(m);
                        return (
                          <div key={`${m.ticketNumber}_${idx}`} className="p-3.5 flex items-center justify-between gap-3 hover:bg-white transition bg-white/70">
                            <div className="flex items-center gap-3 min-w-0">
                              <span className="w-8 h-8 rounded-xl bg-blue-50 text-blue-800 font-black flex items-center justify-center font-mono text-xs shrink-0 border border-blue-200">
                                #{m.ticketNumber}
                              </span>
                              <div className="min-w-0">
                                <div className="font-bold text-slate-900 text-xs truncate flex items-center gap-1.5">
                                  <span>{m.customerName}</span>
                                  <span className={`text-[10px] px-1.5 py-0.2 rounded font-bold ${paid ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                                    {paid ? 'Paid' : 'Due'}
                                  </span>
                                </div>
                                <div className="text-[11px] text-slate-400 font-mono truncate">
                                  ID: {m.customerId} {m.mobile ? `• 📞 ${m.mobile}` : ''} • Scheme: {m.scheme || 'Regular'} • Value: ₹{Number(m.chitValue || chitValue || 0).toLocaleString('en-IN')} • Due: ₹{Number(m.monthlyInstallment || installmentPerMember || 0).toLocaleString('en-IN')}
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  setIsAddMemberModalOpen(false);
                                  handleOpenCollect(m);
                                }}
                                className="px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-bold text-[11px] transition shadow-2xs flex items-center gap-1 cursor-pointer"
                                title="Collect payment for this member"
                              >
                                <Target className="w-3 h-3" />
                                <span>Collect</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => handleRemoveMember(m)}
                                className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition cursor-pointer"
                                title="Unenroll / Remove member from this chit"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="pt-3 border-t border-slate-100 flex items-center justify-end">
                  <button
                    type="button"
                    onClick={() => setIsAddMemberModalOpen(false)}
                    className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl transition cursor-pointer"
                  >
                    Close Directory
                  </button>
                </div>
              </div>
            )}

            {/* TAB 2: ENROLL NEW MEMBER FORM */}
            {manageMembersModalTab === 'enroll' && (
              <form onSubmit={handleEnrollMemberSubmit} data-smart-enter="true" className="p-6 overflow-y-auto space-y-4 flex-1 text-xs sm:text-sm">
                {/* Customer Selector */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                    Select Customer to Enroll *
                  </label>
                  <div className="relative mb-2">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={memberSearchQuery}
                      onChange={(e) => setMemberSearchQuery(e.target.value)}
                      placeholder="Search customer by name, mobile, or ID..."
                      className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>

                  {/* Filtered suggestions list */}
                  <div className="max-h-40 overflow-y-auto border border-slate-200 rounded-xl divide-y divide-slate-100 bg-slate-50/50">
                    {filteredAvailableCustomers.length === 0 ? (
                      <div className="p-3 text-center text-xs text-slate-400">
                        No matching customers found.
                      </div>
                    ) : (
                      filteredAvailableCustomers.map((cust: any) => {
                        const isSelected = selectedCustomer?.id === cust.id;
                        const enrolledTickets = groupMembers.filter(m => m.customerId === cust.id);
                        const isAlreadyEnrolled = enrolledTickets.length > 0;

                        return (
                          <div
                            key={cust.id}
                            onClick={() => {
                              setSelectedCustomer(cust);
                            }}
                            className={`p-2.5 flex items-center justify-between cursor-pointer transition-colors ${
                              isSelected
                                ? 'bg-blue-50 border-l-4 border-l-blue-600'
                                : 'hover:bg-white'
                            }`}
                          >
                            <div>
                              <div className="font-bold text-slate-900 text-xs flex items-center gap-1.5">
                                <span>{cust.name || cust.fullName}</span>
                                {isAlreadyEnrolled && (
                                  <span className="text-[10px] font-bold text-blue-700 bg-blue-100 px-1.5 py-0.5 rounded">
                                    Enrolled ({enrolledTickets.length} {enrolledTickets.length === 1 ? 'Plan' : 'Plans'})
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-slate-500 font-mono">
                                ID: {cust.id} • 📞 {cust.mobile || cust.phone || 'No phone'}
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5">
                              {isAlreadyEnrolled && (
                                <span className="text-[10px] text-emerald-700 font-bold bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded">
                                  + Add Plan
                                </span>
                              )}
                              {isSelected && <Check className="w-4 h-4 text-blue-600 shrink-0" />}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>

                {selectedCustomer && (
                  <div className="p-3 bg-blue-50 border border-blue-200 rounded-xl flex items-center justify-between">
                    <div>
                      <span className="text-[11px] font-bold uppercase text-blue-700 block">Selected Customer:</span>
                      <strong className="text-slate-900 text-sm">{selectedCustomer.name || selectedCustomer.fullName}</strong>
                      <p className="text-xs text-slate-500 font-mono">ID: {selectedCustomer.id} • Phone: {selectedCustomer.mobile || selectedCustomer.phone}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedCustomer(null)}
                      className="text-xs text-rose-600 font-bold hover:underline cursor-pointer"
                    >
                      Change
                    </button>
                  </div>
                )}

                {/* Ticket Number & Scheme */}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                      Ticket Number *
                    </label>
                    <input
                      type="text"
                      value={ticketNumberInput}
                      onChange={(e) => setTicketNumberInput(e.target.value)}
                      required
                      placeholder="e.g. 1"
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                    <p className="text-[10px] text-slate-400 mt-0.5">Suggested: #{nextTicketNumber}</p>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                      Scheme Plan *
                    </label>
                    <select
                      value={schemeInput}
                      onChange={(e) => setSchemeInput(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                    >
                      <option value="Regular">Regular Chit (Monthly Dividend)</option>
                      <option value="Fixed">Fixed Chit (Standard Draw)</option>
                      <option value="Auction">Auction Chit (Variable Bidding)</option>
                    </select>
                  </div>
                </div>

                {/* Chit Value & Monthly Installment with Live Indian Comma CurrencyInput */}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                      Chit Value (₹) *
                    </label>
                    <CurrencyInput
                      value={customChitValueInput}
                      onChange={(raw) => {
                        setCustomChitValueInput(String(raw));
                        if (raw > 0 && duration > 0) {
                          setCustomInstallmentInput(String(Math.round(raw / duration)));
                        }
                      }}
                      placeholder={Number(chitValue || 100000).toLocaleString('en-IN')}
                      required
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                      Monthly Installment (₹) *
                    </label>
                    <CurrencyInput
                      value={customInstallmentInput}
                      onChange={(raw) => setCustomInstallmentInput(String(raw))}
                      placeholder={Number(installmentPerMember || 5000).toLocaleString('en-IN')}
                      required
                    />
                  </div>
                </div>

                {/* Duration & First Due Date */}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                        Duration (Months) *
                      </label>
                      <div className="flex gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setDurationInput('20');
                            const cleanChitVal = Number(String(customChitValueInput).replace(/\D/g, '')) || Number(chitValue || 100000);
                            setCustomInstallmentInput(String(Math.round(cleanChitVal / 20)));
                          }}
                          className={`text-[10px] font-bold px-1.5 py-0.5 rounded border transition-colors ${
                            durationInput === '20' ? 'bg-blue-100 text-blue-900 border-blue-300' : 'bg-slate-50 text-slate-600 border-slate-200'
                          }`}
                        >
                          20M
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setDurationInput('25');
                            const cleanChitVal = Number(String(customChitValueInput).replace(/\D/g, '')) || Number(chitValue || 100000);
                            setCustomInstallmentInput(String(Math.round(cleanChitVal / 25)));
                          }}
                          className={`text-[10px] font-bold px-1.5 py-0.5 rounded border transition-colors ${
                            durationInput === '25' ? 'bg-blue-100 text-blue-900 border-blue-300' : 'bg-slate-50 text-slate-600 border-slate-200'
                          }`}
                        >
                          25M
                        </button>
                      </div>
                    </div>
                    <input
                      type="text"
                      value={durationInput}
                      onChange={(e) => {
                        const m = e.target.value.replace(/\D/g, '');
                        setDurationInput(m);
                        const cleanChitVal = Number(String(customChitValueInput).replace(/\D/g, '')) || Number(chitValue || 100000);
                        const monthsNum = Number(m) || 20;
                        if (cleanChitVal > 0 && monthsNum > 0) {
                          setCustomInstallmentInput(String(Math.round(cleanChitVal / monthsNum)));
                        }
                      }}
                      required
                      placeholder="e.g. 20 or 25"
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                      First Due Date (DD-MM-YYYY) *
                    </label>
                    <div className="relative">
                      <input
                        type="text"
                        placeholder="DD-MM-YYYY"
                        value={firstDueDateInput}
                        onChange={(e) => setFirstDueDateInput(e.target.value)}
                        required
                        className="w-full px-3 py-2 pr-9 rounded-xl border border-slate-200 text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600 font-mono"
                      />
                      <input
                        type="date"
                        id="enrollGroupFirstDueDate"
                        value={parseDmyToIso(firstDueDateInput)}
                        onChange={(e) => setFirstDueDateInput(formatIsoToDmy(e.target.value))}
                        className="sr-only"
                        tabIndex={-1}
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const picker = document.getElementById('enrollGroupFirstDueDate') as HTMLInputElement;
                          if (picker) {
                            try { picker.showPicker(); } catch { picker.focus(); }
                          }
                        }}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-blue-600 p-0.5"
                        title="Pick Date"
                      >
                        <Calendar className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>

                {/* Joining Date */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                    Joining Date (DD-MM-YYYY) *
                  </label>
                  <div className="relative">
                    <input
                      type="text"
                      placeholder="DD-MM-YYYY"
                      value={joiningDateInput}
                      onChange={(e) => setJoiningDateInput(e.target.value)}
                      required
                      className="w-full px-3 py-2 pr-9 rounded-xl border border-slate-200 text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600 font-mono"
                    />
                    <input
                      type="date"
                      id="enrollGroupJoiningDate"
                      value={parseDmyToIso(joiningDateInput)}
                      onChange={(e) => setJoiningDateInput(formatIsoToDmy(e.target.value))}
                      className="sr-only"
                      tabIndex={-1}
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const picker = document.getElementById('enrollGroupJoiningDate') as HTMLInputElement;
                        if (picker) {
                          try { picker.showPicker(); } catch { picker.focus(); }
                        }
                      }}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-blue-600 p-0.5"
                      title="Pick Date"
                    >
                      <Calendar className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Submit Buttons */}
                <div className="pt-3 border-t border-slate-100 flex items-center justify-end gap-2.5">
                  <button
                    type="button"
                    onClick={() => setManageMembersModalTab('enrolled')}
                    className="px-4 py-2 border border-slate-200 text-slate-700 text-xs font-bold rounded-xl hover:bg-slate-50 transition-colors cursor-pointer"
                  >
                    View Members List
                  </button>
                  <button
                    type="submit"
                    disabled={!selectedCustomer}
                    className="px-5 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-black rounded-xl shadow-xs transition-all flex items-center gap-1.5 cursor-pointer"
                  >
                    <Check className="w-4 h-4" />
                    <span>Confirm Enrollment</span>
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* MODAL 2: COLLECT INSTALLMENT RECEIPT ENTRY                 */}
      {/* ========================================================= */}
      {isCollectModalOpen && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs animate-in fade-in duration-150">
          <div className="bg-white rounded-3xl max-w-lg w-full border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
            {/* Modal Header */}
            <div className="px-6 py-4.5 bg-[#102B63] text-white flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-emerald-500/20 rounded-xl border border-emerald-400/30">
                  <Target className="w-5 h-5 text-emerald-400" />
                </div>
                <div>
                  <h3 className="font-black text-base">Collect Installment Payment</h3>
                  <p className="text-xs text-blue-200">{group.name} • Month {collectMonth}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsCollectModalOpen(false)}
                className="p-1.5 text-blue-200 hover:text-white rounded-lg hover:bg-white/10 transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Check if no members enrolled in this group */}
            {groupMembers.length === 0 ? (
              <div className="p-8 text-center space-y-4">
                <div className="w-14 h-14 mx-auto rounded-full bg-amber-50 flex items-center justify-center text-amber-600 border border-amber-200">
                  <AlertCircle className="w-7 h-7" />
                </div>
                <div>
                  <h4 className="font-bold text-slate-800 text-sm">No Members Enrolled Yet</h4>
                  <p className="text-xs text-slate-500 mt-1 max-w-xs mx-auto">
                    You must enroll at least one member into {group.name} before collecting monthly installments.
                  </p>
                </div>
                <div className="pt-2 flex items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => setIsCollectModalOpen(false)}
                    className="px-4 py-2 border border-slate-200 text-slate-600 rounded-xl text-xs font-bold hover:bg-slate-50 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIsCollectModalOpen(false);
                      handleOpenManageMembers('enroll');
                    }}
                    className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold shadow-xs transition flex items-center gap-1.5 cursor-pointer"
                  >
                    <UserPlus className="w-4 h-4" />
                    <span>+ Enroll Member Now</span>
                  </button>
                </div>
              </div>
            ) : (
              /* Modal Form */
              <form 
                onSubmit={handleCollectSubmit} 
                data-smart-enter="true"
                className="p-6 overflow-y-auto space-y-4 flex-1 text-xs sm:text-sm"
              >
                {/* Member Selection */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                    Enrolled Member *
                  </label>
                  <select
                    value={collectMember?.ticketNumber || ''}
                    onChange={(e) => {
                      const found = groupMembers.find(m => String(m.ticketNumber) === e.target.value);
                      setCollectMember(found || null);
                      if (found) {
                        setCollectAmount(String(found.monthlyInstallment || installmentPerMember || 5000));
                      }
                    }}
                    required
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-200 text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600 bg-white"
                  >
                    <option value="">-- Choose Member --</option>
                    {groupMembers.map((m) => {
                      const paid = isMemberPaid(m);
                      const dueAmt = Number(m.monthlyInstallment || installmentPerMember || 5000);
                      return (
                        <option key={m.ticketNumber} value={m.ticketNumber}>
                          Ticket #{m.ticketNumber} - {m.customerName} ({paid ? 'Already Paid ✓' : `Due ₹${dueAmt.toLocaleString('en-IN')}`})
                        </option>
                      );
                    })}
                  </select>
                </div>

                {/* Selected Member Summary Card */}
                {collectMember && (
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between text-xs">
                    <div>
                      <span className="font-bold text-slate-900 block text-xs">
                        Ticket #{collectMember.ticketNumber} • {collectMember.customerName}
                      </span>
                      <span className="text-[11px] text-slate-500 font-mono">
                        ID: {collectMember.customerId} • 📞 {collectMember.mobile || 'No phone'}
                      </span>
                      <span className="text-[11px] text-blue-700 font-semibold block mt-0.5">
                        {collectMember.scheme || 'Plan'} • Installment: ₹{Number(collectMember.monthlyInstallment || installmentPerMember || 5000).toLocaleString('en-IN')}
                      </span>
                    </div>
                    <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                      isMemberPaid(collectMember) ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
                    }`}>
                      {isMemberPaid(collectMember) ? 'Month Paid ✓' : 'Payment Due'}
                    </span>
                  </div>
                )}

                {/* Amount & Month */}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                        Amount Received (₹) *
                      </label>
                      {Number(collectAmount || 0) > 0 && (
                        <span className="text-xs font-bold text-emerald-700 font-mono">
                          ₹ {Number(collectAmount).toLocaleString('en-IN')}
                        </span>
                      )}
                    </div>
                    <CurrencyInput
                      value={collectAmount}
                      onChange={(raw) => setCollectAmount(String(raw))}
                      required
                      placeholder={Number(collectMember?.monthlyInstallment || installmentPerMember || 5000).toLocaleString('en-IN')}
                    />
                    {(() => {
                      const dueAmt = Number(collectMember?.monthlyInstallment || installmentPerMember || 5000);
                      const halfAmt = Math.round(dueAmt / 2);
                      return (
                        <div className="flex gap-1.5 mt-1.5">
                          <button
                            type="button"
                            onClick={() => setCollectAmount(String(dueAmt))}
                            className="px-2 py-0.5 bg-blue-50 text-blue-700 hover:bg-blue-100 text-[10px] font-bold rounded cursor-pointer"
                          >
                            Full (₹{dueAmt.toLocaleString('en-IN')})
                          </button>
                          <button
                            type="button"
                            onClick={() => setCollectAmount(String(halfAmt))}
                            className="px-2 py-0.5 bg-slate-100 text-slate-600 hover:bg-slate-200 text-[10px] font-bold rounded cursor-pointer"
                          >
                            Half (₹{halfAmt.toLocaleString('en-IN')})
                          </button>
                        </div>
                      );
                    })()}
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                      Month Cycle
                    </label>
                    <select
                      value={collectMonth}
                      onChange={(e) => setCollectMonth(Number(e.target.value))}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                    >
                      {Array.from({ length: duration }, (_, i) => i + 1).map(m => (
                        <option key={m} value={m}>Month {m} of {duration}</option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Payment Date & Mode */}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                      Payment Date *
                    </label>
                    <input
                      type="date"
                      value={collectPaymentDate}
                      onChange={(e) => setCollectPaymentDate(e.target.value)}
                      required
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                    {collectPaymentDate && (
                      <span className="text-[10px] text-slate-500 font-mono block mt-1">
                        Selected: {formatIsoToDmy(collectPaymentDate)}
                      </span>
                    )}
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                      Payment Mode *
                    </label>
                    <select
                      value={collectMode}
                      onChange={(e) => setCollectMode(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                    >
                      <option value="Cash">Cash</option>
                      <option value="UPI">UPI (GPay / PhonePe / Paytm)</option>
                      <option value="Bank Transfer">Bank Transfer / NEFT / IMPS</option>
                      <option value="Cheque">Cheque</option>
                    </select>
                  </div>
                </div>

                {/* Ref / UTR Number */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                    Ref / UTR Number
                  </label>
                  <input
                    type="text"
                    value={collectReference}
                    onChange={(e) => setCollectReference(e.target.value)}
                    placeholder="e.g. UTR-12345678"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>

                {/* Direct Link to Full Receipts Desk */}
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between text-xs">
                  <span className="text-slate-600">Need full printer & multi-line details?</span>
                  <button
                    type="button"
                    onClick={() => {
                      setIsCollectModalOpen(false);
                      const custId = collectMember?.customerId || '';
                      navigate(`/admin/receipts?customerId=${encodeURIComponent(custId)}&chitGroup=${encodeURIComponent(group.name)}&amount=${collectAmount || installmentPerMember}`);
                    }}
                    className="font-bold text-blue-700 hover:underline flex items-center gap-1 cursor-pointer"
                  >
                    <span>Open Full Receipt Entry</span>
                    <Receipt className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* Submit Buttons */}
                <div className="pt-3 border-t border-slate-100 flex items-center justify-end gap-2.5">
                  <button
                    type="button"
                    onClick={() => setIsCollectModalOpen(false)}
                    className="px-4 py-2 border border-slate-200 text-slate-700 text-xs font-bold rounded-xl hover:bg-slate-50 transition-colors cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={!collectMember}
                    className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-black rounded-xl shadow-xs transition-all flex items-center gap-1.5 cursor-pointer"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Record & Verify Payment</span>
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
