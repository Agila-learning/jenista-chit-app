import { useState, useEffect, useMemo } from 'react';
import {
  Search,
  Eye,
  Trash2,
  Gavel,
  Calendar,
  Clock,
  Edit3,
  CheckCircle2,
  X,
  Plus,
  Users
} from 'lucide-react';
import { formatCurrency } from '../../../utils/format';
import { Link } from 'react-router-dom';
import { fetchClient } from '../../../api/client';
import { isMockCustomer, isMockGroup, isDeletedGroup } from '../../../utils/cleanMockData';
import { addSystemNotification } from '../../../utils/notificationsData';
import { cascadeDeleteCustomer, isCustomerOrLeadDeleted, isSameTicket } from '../../../utils/cascadeDelete';
import { mergeCustomerChitsSafely, syncLocalCustomersToBackend, syncDeletedTombstonesFromBackend } from '../../../utils/serverSync';
import { isRealChitId, normalizePhone10, purgePaymentsForSeat, getNextAvailableTicketForGroup, isTicketAllocatedInGroup, normalizeTicketKey } from '../../../utils/seatKey';

const nowIsoString = () => new Date().toISOString();

export const CustomerList = () => {
  const [searchName, setSearchName] = useState('');
  const [searchMobile, setSearchMobile] = useState('');
  const [searchAadhar, setSearchAadhar] = useState('');
  const [searchPan, setSearchPan] = useState('');
  const [schemeFilter, setSchemeFilter] = useState<'ALL' | 'AUCTION' | 'FIXED' | 'REGULAR' | 'UNASSIGNED' | 'PENDING'>('ALL');

  // Customer data loaded from MongoDB API + localStorage
  const [allCustomers, setAllCustomers] = useState<any[]>(() => {
    const saved = localStorage.getItem('mockCustomers');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        return Array.isArray(parsed) ? parsed.filter((p: any) => !isMockCustomer(p)) : [];
      } catch {
        return [];
      }
    }
    return [];
  });

  // Modal state for assigning or updating customer plan
  const [editingCustomer, setEditingCustomer] = useState<any | null>(null);
  const [editCustomerName, setEditCustomerName] = useState<string>('');
  const [assignScheme, setAssignScheme] = useState<'Auction' | 'Fixed' | 'Regular'>('Auction');
  const [assignGroup, setAssignGroup] = useState<string>('');
  const [assignChitValue, setAssignChitValue] = useState<string>('100000');
  const [assignInstallment, setAssignInstallment] = useState<string>('5000');
  const [assignMonths, setAssignMonths] = useState<string>('20');
  const [assignTicketNumber, setAssignTicketNumber] = useState<string>('#01');
  const [saveSuccessMsg, setSaveSuccessMsg] = useState<string | null>(null);

  // List of active chit groups for the modal dropdown
  const availableGroups = useMemo(() => {
    try {
      const g = localStorage.getItem('mockChitGroups');
      return g ? JSON.parse(g).filter((item: any) => !isMockGroup(item) && !isDeletedGroup(item)) : [];
    } catch {
      return [];
    }
  }, []);

  useEffect(() => {
    const loadMongoCustomers = async () => {
      try {
        await syncDeletedTombstonesFromBackend();
        const localSaved = JSON.parse(localStorage.getItem('mockCustomers') || '[]');
        const storedLeads = JSON.parse(localStorage.getItem('websiteLeads') || '[]');

        let mongoList: any[] = [];
        try {
          const res = await fetchClient('/customers');
          if (res && res.data && Array.isArray(res.data)) {
            mongoList = res.data;
          }
        } catch (e) {
          console.warn('Backend customers API offline, using local data:', e);
        }

        const mapped = mongoList.map((c: any) => {
          const cPhone = (c.phone || c.mobile || '').replace(/\D/g, '');
          const local = localSaved.find((lc: any) => {
            const lPhone = (lc.phone || lc.mobile || '').replace(/\D/g, '');
            return lc.id === (c.customerCode || c._id) ||
              lc.mongoId === c._id ||
              (cPhone && lPhone && lPhone === cPhone);
          });
          const targetSyncId = c._id || c.customerCode || c.phone;
          const chits = mergeCustomerChitsSafely(c.chits, local?.chits, targetSyncId, {
            id: c.customerCode || c._id,
            mobile: c.phone || c.mobile
          });
          const chosenScheme = c.scheme || chits?.[0]?.scheme || local?.scheme || local?.chits?.[0]?.scheme || (local?.interestedPlan?.includes('Fix') ? 'Fixed' : local?.interestedPlan?.includes('Auc') ? 'Auction' : local?.interestedPlan?.includes('Reg') ? 'Regular' : undefined) || 'Regular';

          return {
            id: c.customerCode || c._id,
            mongoId: c._id,
            syncedToMongo: true,
            name: c.fullName || c.name,
            phone: c.phone || c.mobile,
            mobile: c.phone || c.mobile,
            aadhar: c.aadhar || local?.aadhar || '—',
            pan: c.pan || local?.pan || '—',
            branch: c.branchId?.branchName || c.branch || 'Head Office',
            agent: c.assignedAgentId?.name || c.agent || 'System Admin',
            pending: c.pending ?? local?.pending ?? 0,
            totalPaid: Math.max(Number(c.totalPaid || 0), Number(local?.totalPaid || 0)),
            activeChits: chits.length,
            chits: chits,
            scheme: chosenScheme,
            interestedPlan: c.interestedPlan || local?.interestedPlan || `${chosenScheme} Scheme`,
            status: c.status || 'ACTIVE'
          };
        });

        const rawDeleted = JSON.parse(localStorage.getItem('deletedCustomerIds') || '[]');
        const deletedIds = new Set<string>(rawDeleted);
        const activeLeads = storedLeads.filter((l: any) => l.status !== 'REJECTED' && !isCustomerOrLeadDeleted(l.id, l.phone, l.fullName) && !isCustomerOrLeadDeleted(l.convertedCustomerId, l.phone, l.fullName));

        const cleanMapped = mapped.filter((c: any) => !isMockCustomer(c) && !isCustomerOrLeadDeleted(c.id, c.mobile, c.name) && !deletedIds.has(c.id) && (!c.mongoId || !deletedIds.has(c.mongoId)));

        const localOnly = localSaved.filter((lc: any) => {
          if (isMockCustomer(lc) || isCustomerOrLeadDeleted(lc.id, lc.mobile, lc.name)) return false;
          if (deletedIds.has(lc.id) || (lc.mongoId && deletedIds.has(lc.mongoId))) return false;
          // Only check missing from MongoDB IF backend actually returned records (never delete local when backend is offline/empty)
          if (mongoList.length > 0 && (lc.mongoId || lc.syncedToMongo) && (!lc.mongoId || !mongoList.some((item: any) => item._id === lc.mongoId))) return false;
          return !mongoList.some((item: any) =>
            (item._id && lc.mongoId === item._id) ||
            (item.customerCode && lc.id === item.customerCode) ||
            (item.phone && (lc.mobile === item.phone || lc.phone === item.phone))
          );
        });

        if (localOnly.length > 0 && mongoList.length > 0) {
          syncLocalCustomersToBackend(localOnly).catch(() => {});
        }

        const combined = [...cleanMapped, ...localOnly];

        // Self-heal with websiteLeads using normalized last-10 digits to prevent duplicate customer/lead rows
        const norm10 = (p: any) => {
          const d = String(p || '').replace(/\D/g, '');
          return d.length >= 10 ? d.slice(-10) : d;
        };
        activeLeads.forEach((lead: any) => {
          const leadPhone = norm10(lead.phone);
          const leadName = (lead.fullName || '').trim().toLowerCase();

          const existingCust = combined.find((c: any) => {
            const cPhone = norm10(c.mobile || c.phone);
            const cName = (c.name || c.fullName || '').trim().toLowerCase();
            return (leadPhone && cPhone && leadPhone === cPhone) || (leadName && cName && leadName === cName) || (lead.convertedCustomerId && c.id === lead.convertedCustomerId);
          });

          const rawP = lead.interestedPlan || '';
          let dScheme: 'Auction' | 'Fixed' | 'Regular' = 'Regular';
          if (rawP.toLowerCase().includes('fix')) dScheme = 'Fixed';
          else if (rawP.toLowerCase().includes('auc')) dScheme = 'Auction';

          if (existingCust) {
            existingCust.scheme = existingCust.scheme || dScheme;
            existingCust.interestedPlan = existingCust.interestedPlan || lead.interestedPlan || `${dScheme} Scheme`;
          } else {
            // Restore lead directly to Customer Records so admin can view, approve, and assign groups
            const newCode = lead.convertedCustomerId || leadPhone || `TC-${Math.floor(10000 + Math.random() * 90000)}`;
            lead.convertedCustomerId = newCode;
            combined.unshift({
              id: newCode,
              customerCode: newCode,
              name: lead.fullName,
              fullName: lead.fullName,
              phone: leadPhone || lead.phone,
              mobile: leadPhone || lead.phone,
              aadhar: '—',
              pan: '—',
              branch: lead.preferredBranch || 'Head Office',
              agent: 'System Admin',
              pending: 0,
              activeChits: 0,
              scheme: dScheme,
              interestedPlan: lead.interestedPlan || `${dScheme} Scheme`,
              status: lead.status === 'CONVERTED' ? 'ACTIVE' : 'PENDING_APPROVAL',
              chits: []
            });
          }
        });

        // Final deduplication by normalized 10-digit phone or mongoId/customerCode
        const dedupedCombinedMap = new Map<string, any>();
        combined.forEach((c: any) => {
          const cP = norm10(c.mobile || c.phone);
          const dKey = cP.length >= 10 ? `p_${cP}` : (c.mongoId ? `m_${c.mongoId}` : `id_${c.id}`);
          const prev = dedupedCombinedMap.get(dKey);
          if (!prev || (!prev.mongoId && c.mongoId) || ((c.chits?.length || 0) > (prev.chits?.length || 0))) {
            dedupedCombinedMap.set(dKey, c);
          }
        });
        const finalCombined = Array.from(dedupedCombinedMap.values());

        setAllCustomers(finalCombined);
        localStorage.setItem('mockCustomers', JSON.stringify(finalCombined));
      } catch (err) {
        console.warn('Could not fetch customers from backend:', err);
      }
    };

    loadMongoCustomers();
  }, []);

  // Filtered customers with scheme & search criteria
  const displayedCustomers = useMemo(() => {
    return allCustomers.filter((c: any) => {
      // Scheme / Status Filter
      if (schemeFilter === 'PENDING') {
        if (c.status !== 'PENDING_APPROVAL' && c.status !== 'PENDING') return false;
      } else if (schemeFilter !== 'ALL') {
        const cScheme = (c.scheme || (c.chits?.[0]?.scheme) || '').toUpperCase();
        if (schemeFilter === 'AUCTION' && !cScheme.includes('AUC')) return false;
        if (schemeFilter === 'FIXED' && !cScheme.includes('FIX')) return false;
        if (schemeFilter === 'REGULAR' && (!cScheme.includes('REG') || cScheme.includes('FIX') || cScheme.includes('AUC'))) return false;
        if (schemeFilter === 'UNASSIGNED' && cScheme && cScheme !== '—') return false;
      }

      // Search filters
      const custName = String(c.fullName || c.name || '').toLowerCase();
      if (searchName && !custName.includes(searchName.toLowerCase().trim())) return false;
      const cleanMobile = String(c.phone || c.mobile || '').replace(/\D/g, '');
      const cleanSearch = searchMobile.replace(/\D/g, '');
      if (cleanSearch && !cleanMobile.includes(cleanSearch)) return false;
      if (searchAadhar && !String(c.aadhar || '').replace(/\s/g, '').includes(searchAadhar.replace(/\s/g, ''))) return false;
      if (searchPan && !String(c.pan || '').toLowerCase().includes(searchPan.toLowerCase())) return false;

      return true;
    });
  }, [allCustomers, schemeFilter, searchName, searchMobile, searchAadhar, searchPan]);

  // Counts by scheme & approvals
  const schemeCounts = useMemo(() => {
    let auction = 0;
    let fixed = 0;
    let regular = 0;
    let unassigned = 0;
    let pending = 0;

    allCustomers.forEach((c: any) => {
      if (c.status === 'PENDING_APPROVAL' || c.status === 'PENDING') pending++;
      const s = (c.scheme || (c.chits?.[0]?.scheme) || '').toUpperCase();
      if (s.includes('AUC')) auction++;
      else if (s.includes('FIX')) fixed++;
      else if (s.includes('REG')) regular++;
      else unassigned++;
    });

    return { total: allCustomers.length, auction, fixed, regular, unassigned, pending };
  }, [allCustomers]);

  const handleDeleteCustomer = async (id: string) => {
    const cust = allCustomers.find((c: any) => c.id === id);
    if (window.confirm(`Are you sure you want to permanently delete customer ${cust?.name || id}? This will delete all of their records everywhere, including payments, receipts, claims, and enrollments.`)) {
      const updatedCustomers = allCustomers.filter((c: any) => c.id !== id);
      setAllCustomers(updatedCustomers);

      await cascadeDeleteCustomer({
        customerId: id,
        mongoId: cust?.mongoId,
        phone: cust?.phone || cust?.mobile,
        name: cust?.name || cust?.fullName
      });
    }
  };

  const handleClear = () => {
    setSearchName('');
    setSearchMobile('');
    setSearchAadhar('');
    setSearchPan('');
    setSchemeFilter('ALL');
  };

  // Open modal to assign or change plan
  const handleOpenAssignModal = (customer: any) => {
    setEditingCustomer(customer);
    setEditCustomerName(customer.name || customer.fullName || '');
    const existingScheme = customer.scheme || (customer.chits?.[0]?.scheme) || 'Regular';
    setAssignScheme(existingScheme);

    if (availableGroups.length > 0) {
      const g = availableGroups[0];
      setAssignGroup(g.name || g.id);
      const v = Number(g.value || g.chitValue || 100000);
      const d = Number(g.duration || g.months || 20);
      setAssignChitValue(String(v));
      setAssignMonths(String(d));
      setAssignInstallment(String(Math.round(v / d)));
      if (g.type || g.scheme) {
        const s = String(g.type || g.scheme).toLowerCase();
        if (s.includes('fix')) setAssignScheme('Fixed');
        else if (s.includes('auc')) setAssignScheme('Auction');
        else setAssignScheme('Regular');
      }
      setAssignTicketNumber(
        getNextAvailableTicketForGroup(g.id || g.code, g.name, g.enrolledMembers || [], { padZero: true })
      );
    } else {
      const existingChit = customer.chits?.[0];
      setAssignGroup(existingChit?.groupName || existingChit?.groupId || '');
      setAssignChitValue(existingChit?.chitValue ? String(existingChit.chitValue) : '100000');
      setAssignInstallment(existingChit?.monthlyInstallment ? String(existingChit.monthlyInstallment) : '5000');
      setAssignMonths(existingChit?.duration ? String(existingChit.duration) : '20');
      setAssignTicketNumber('#01');
    }
  };

  const handleSelectGroup = (gNameOrId: string) => {
    setAssignGroup(gNameOrId);
    const matched = availableGroups.find((g: any) => g.id === gNameOrId || g.name === gNameOrId);
    if (matched) {
      const v = Number(matched.value || matched.chitValue || 100000);
      const d = Number(matched.duration || matched.months || 20);
      setAssignChitValue(String(v));
      setAssignMonths(String(d));
      setAssignInstallment(String(Math.round(v / d)));
      if (matched.type || matched.scheme) {
        const s = String(matched.type || matched.scheme).toLowerCase();
        if (s.includes('fix')) setAssignScheme('Fixed');
        else if (s.includes('auc')) setAssignScheme('Auction');
        else setAssignScheme('Regular');
      }
      setAssignTicketNumber(
        getNextAvailableTicketForGroup(matched.id || matched.code, matched.name, matched.enrolledMembers || [], { padZero: true })
      );
    }
  };

  // Enroll customer into selected group
  const handleEnrollIntoGroup = () => {
    if (!editingCustomer || !assignGroup.trim()) {
      alert('Please select or enter a chit group to enroll.');
      return;
    }

    const chitValNum = Number(assignChitValue) || 100000;
    const monthsNum = Number(assignMonths) || 20;
    const installmentNum = Number(assignInstallment) || (monthsNum > 0 ? Math.round(chitValNum / monthsNum) : 5000);
    const groupNameStr = assignGroup.trim();
    const finalCustName = editCustomerName.trim() || editingCustomer.name || editingCustomer.fullName;
    const matchedGroup = availableGroups.find((g: any) => g.id === groupNameStr || g.name === groupNameStr);
    const effectiveGroupId = matchedGroup?.id || groupNameStr.replace(/\s+/g, '-').toUpperCase();
    const effectiveGroupName = matchedGroup?.name || groupNameStr;
    const ticketNo = assignTicketNumber.trim() || getNextAvailableTicketForGroup(effectiveGroupId, effectiveGroupName, matchedGroup?.enrolledMembers || [], { padZero: true });
    const now = new Date();

    // Prevent duplicate ticket number across ANY member in this group (or on same customer)
    const dupOnSelf = Array.isArray(editingCustomer.chits) && editingCustomer.chits.some(
      (ch: any) => (ch.groupId === effectiveGroupId || ch.groupName === effectiveGroupName) && normalizeTicketKey(ch.ticketNumber) === normalizeTicketKey(ticketNo)
    );
    const dupInGroup = isTicketAllocatedInGroup(ticketNo, effectiveGroupId, effectiveGroupName, matchedGroup?.enrolledMembers || []);
    if (dupOnSelf || dupInGroup) {
      alert(`Ticket #${normalizeTicketKey(ticketNo)} is already allocated in ${effectiveGroupName}. Duplicate ticket numbers are not allowed.`);
      return;
    }

    const uniqueChitId = `CHIT-${String(effectiveGroupId).replace(/[^a-zA-Z0-9-]/g, '').slice(0, 12)}-${String(ticketNo).replace(/[^a-zA-Z0-9]/g, '') || '1'}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`;

    const newChit = {
      id: uniqueChitId,
      chitId: uniqueChitId,
      groupId: effectiveGroupId,
      groupName: effectiveGroupName,
      scheme: assignScheme,
      chitValue: chitValNum,
      monthlyInstallment: installmentNum,
      duration: monthsNum,
      ticketNumber: ticketNo,
      paymentStatus: 'ACTIVE',
      joiningDate: now.toISOString()
    };

    const nextChits = [...(editingCustomer.chits?.filter((c: any) => c.groupId !== 'PENDING') || []), newChit];

    // 1. Update mockCustomers
    const updatedCusts = allCustomers.map((c: any) => {
      if (c.id === editingCustomer.id || (editingCustomer.mongoId && c.mongoId === editingCustomer.mongoId)) {
        return {
          ...c,
          name: finalCustName,
          fullName: finalCustName,
          scheme: assignScheme,
          status: 'ACTIVE',
          chits: nextChits,
          activeChits: nextChits.length
        };
      }
      return c;
    });
    setAllCustomers(updatedCusts);
    localStorage.setItem('mockCustomers', JSON.stringify(updatedCusts));
    setEditingCustomer((prev: any) => ({ ...prev, name: finalCustName, chits: nextChits, activeChits: nextChits.length, status: 'ACTIVE' }));

    // 2. Update mockChitGroups
    const diskGroups = JSON.parse(localStorage.getItem('mockChitGroups') || '[]');
    const updatedGroups = diskGroups.map((g: any) => {
      if (g.id === effectiveGroupId || g.name === effectiveGroupName) {
        const enrolled = Array.isArray(g.enrolledMembers) ? g.enrolledMembers : [];
        const newMember = {
          id: uniqueChitId,
          chitId: uniqueChitId,
          customerId: editingCustomer.id || editingCustomer.customerCode,
          customerName: finalCustName,
          mobile: editingCustomer.phone || editingCustomer.mobile,
          ticketNumber: ticketNo,
          scheme: assignScheme,
          chitValue: chitValNum,
          monthlyInstallment: installmentNum,
          joiningDate: now.toISOString(),
          status: 'Active'
        };
        const nextEnrolled = [...enrolled, newMember];
        return {
          ...g,
          enrolledMembers: nextEnrolled,
          filled: nextEnrolled.length
        };
      }
      return g;
    });
    localStorage.setItem('mockChitGroups', JSON.stringify(updatedGroups));

    // 3. Update chitGroupMemberships
    try {
      const diskMemberships = JSON.parse(localStorage.getItem('chitGroupMemberships') || '[]');
      const newMembership = {
        id: uniqueChitId,
        chitId: uniqueChitId,
        customerId: editingCustomer.id || editingCustomer.customerCode,
        customerName: finalCustName,
        mobile: editingCustomer.phone || editingCustomer.mobile,
        phone: editingCustomer.phone || editingCustomer.mobile,
        groupId: effectiveGroupId,
        groupName: effectiveGroupName,
        ticketNumber: ticketNo,
        scheme: assignScheme,
        chitValue: chitValNum,
        monthlyInstallment: installmentNum,
        duration: monthsNum,
        joiningDate: now.toISOString(),
        paymentStatus: 'DUE'
      };
      localStorage.setItem('chitGroupMemberships', JSON.stringify([...diskMemberships, newMembership]));
    } catch { }

    // 4. Sync enrollment to MongoDB backend (both Customer.chits & ChitSubscription with AuditLog)
    const targetLookupId = editingCustomer.mongoId || editingCustomer._id || editingCustomer.customerCode || editingCustomer.id || editingCustomer.phone || editingCustomer.mobile;
    if (targetLookupId) {
      fetchClient(`/customers/${encodeURIComponent(targetLookupId)}/chits`, {
        method: 'POST',
        body: JSON.stringify(newChit)
      }).catch(err => console.warn('Could not sync new chit subscription to MongoDB:', err));
    }

    window.dispatchEvent(new Event('storage'));
    setSaveSuccessMsg(`Enrolled in ${effectiveGroupName} (Ticket ${ticketNo}) successfully!`);
    setTimeout(() => setSaveSuccessMsg(null), 3000);
  };

  // Remove customer from a specific group ticket
  const handleRemoveGroupEnrollment = (chitToRemove: any) => {
    if (!editingCustomer) return;
    const gName = chitToRemove.groupName || chitToRemove.groupId;
    const ticketNo = chitToRemove.ticketNumber;
    const custPhone10 = normalizePhone10(editingCustomer.phone || editingCustomer.mobile);
    const rawTargetChitId = String(chitToRemove.chitId || chitToRemove.id || '').trim();
    const targetChitId = isRealChitId(rawTargetChitId, editingCustomer.id || editingCustomer.customerCode, custPhone10) ? rawTargetChitId : '';
    if (!window.confirm(`Delete Chit Subscription?\n\nCustomer: ${editingCustomer.name}\nChit ID: ${targetChitId || `${gName} Ticket #${ticketNo}`}\nGroup: ${gName} (Ticket #${ticketNo})\n\nOnly this chit will be removed. All other chits and customer profile details will remain intact.`)) {
      return;
    }

    const targetGId = String(chitToRemove.groupId || '').trim().toLowerCase();
    const targetGName = String(chitToRemove.groupName || '').trim().toLowerCase();
    const targetScheme = chitToRemove.scheme ? String(chitToRemove.scheme).trim().toLowerCase() : '';

    const isTargetSeat = (item: any, checkGroup: boolean) => {
      if (checkGroup) {
        const cGId = String(item.groupId || '').trim().toLowerCase();
        const cGName = String(item.groupName || '').trim().toLowerCase();
        if (!(cGId === targetGId || cGName === targetGName || (targetGId && cGName === targetGId) || (targetGName && cGId === targetGName))) return false;
      }
      const chId = String(item.chitId || item.id || '').trim();
      if (targetChitId && isRealChitId(chId, editingCustomer.id || editingCustomer.customerCode, custPhone10)) {
        return chId === targetChitId;
      }
      const isThisTicket = isSameTicket(item.ticketNumber, ticketNo);
      const isThisScheme = !targetScheme || !item.scheme || String(item.scheme).trim().toLowerCase() === targetScheme;
      return isThisTicket && isThisScheme;
    };

    // 1. Filter out only this chit from customer's chits (strictly match chitId first)
    const remainingChits = (editingCustomer.chits || []).filter((ch: any) => !isTargetSeat(ch, true));

    const updatedCusts = allCustomers.map((c: any) => {
      if (c.id === editingCustomer.id || (editingCustomer.mongoId && c.mongoId === editingCustomer.mongoId)) {
        return {
          ...c,
          chits: remainingChits,
          activeChits: remainingChits.length,
          scheme: remainingChits[0]?.scheme || c.scheme
        };
      }
      return c;
    });

    setAllCustomers(updatedCusts);
    localStorage.setItem('mockCustomers', JSON.stringify(updatedCusts));
    setEditingCustomer((prev: any) => ({ ...prev, chits: remainingChits, activeChits: remainingChits.length }));

    // 2. Remove from mockChitGroups
    const diskGroups = JSON.parse(localStorage.getItem('mockChitGroups') || '[]');
    const updatedGroups = diskGroups.map((g: any) => {
      const gId = String(g.id || '').trim().toLowerCase();
      const gNameStr = String(g.name || '').trim().toLowerCase();
      if (gId === targetGId || gNameStr === targetGName) {
        const enrolled = Array.isArray(g.enrolledMembers) ? g.enrolledMembers : [];
        const nextEnrolled = enrolled.filter((mem: any) => {
          const mPhone10 = normalizePhone10(mem.mobile || mem.phone);
          const isSameCust = mem.customerId === editingCustomer.id || (custPhone10 && mPhone10 === custPhone10);
          if (!isSameCust) return true;
          return !isTargetSeat(mem, false);
        });
        return {
          ...g,
          enrolledMembers: nextEnrolled,
          filled: nextEnrolled.length
        };
      }
      return g;
    });
    localStorage.setItem('mockChitGroups', JSON.stringify(updatedGroups));

    // 3. Remove from chitGroupMemberships
    try {
      const memberships = JSON.parse(localStorage.getItem('chitGroupMemberships') || '[]');
      const filtered = memberships.filter((m: any) => {
        const mPhone10 = normalizePhone10(m.phone || m.mobile);
        const isSameCust = m.customerId === editingCustomer.id || (custPhone10 && mPhone10 === custPhone10);
        if (!isSameCust) return true;
        return !isTargetSeat(m, true);
      });
      localStorage.setItem('chitGroupMemberships', JSON.stringify(filtered));
    } catch { }

    // 4. Record seat in deletedMemberSeats blacklist
    try {
      const seats = JSON.parse(localStorage.getItem('deletedMemberSeats') || '[]');
      const newSeatEntry = {
        ...(targetChitId ? { chitId: targetChitId } : {}),
        groupId: targetGId,
        groupName: targetGName,
        customerId: editingCustomer.id,
        mobile: custPhone10,
        ticketNumber: ticketNo,
        scheme: targetScheme,
        deletedAt: nowIsoString()
      };
      localStorage.setItem('deletedMemberSeats', JSON.stringify([...seats, newSeatEntry]));
    } catch {}

    // 4b. Purge linked payments & receipts for this deleted chit
    purgePaymentsForSeat({
      chitId: targetChitId,
      customerId: editingCustomer.id || editingCustomer.customerCode,
      customerIds: [editingCustomer.id, editingCustomer.customerCode, editingCustomer.mongoId].filter(Boolean),
      phone: custPhone10,
      groupId: chitToRemove.groupId,
      groupName: chitToRemove.groupName,
      ticketNumber: ticketNo,
      scheme: targetScheme,
      knownPaidAmount: Number(chitToRemove.totalPaid || 0)
    });

    // 5. Delete only this specific chit on backend MongoDB
    const custIdParam = editingCustomer.mongoId || editingCustomer.id || editingCustomer.customerCode || editingCustomer.phone;
    if (custIdParam) {
      fetchClient(`/customers/${encodeURIComponent(custIdParam)}/chits?chitId=${encodeURIComponent(targetChitId)}&groupId=${encodeURIComponent(targetGId)}&ticketNumber=${encodeURIComponent(ticketNo)}&scheme=${encodeURIComponent(targetScheme || '')}`, {
        method: 'DELETE'
      }).catch((err) => console.warn('Could not delete chit on backend:', err));
    }

    window.dispatchEvent(new Event('storage'));
    setSaveSuccessMsg(`Removed from ${gName} (Ticket ${ticketNo}) successfully.`);
    setTimeout(() => setSaveSuccessMsg(null), 3000);
  };

  const handleApproveCustomer = async (customer: any) => {
    const diskGroups = JSON.parse(localStorage.getItem('mockChitGroups') || '[]');
    const cleanGroups = diskGroups.filter((g: any) => !isMockGroup(g));

    // Find the target group: customer.requestedGroupId, customer.chits[0], or cleanGroups[0]
    const targetGroupId = customer.requestedGroupId || customer.chits?.[0]?.groupId;
    let targetGroup = cleanGroups.find((g: any) => g.id === targetGroupId || g.name === targetGroupId || g.code === targetGroupId);
    if (!targetGroup && cleanGroups.length > 0) {
      targetGroup = cleanGroups[0];
    }

    const now = new Date();
    const gStart = targetGroup?.startMonth || targetGroup?.startingMonth || targetGroup?.startDate || targetGroup?.firstDueDate;
    const effectiveDueDate = gStart ? (gStart.length === 7 ? `${gStart}-15` : gStart) : now.toISOString().split('T')[0];
    let paymentStartsMonth = customer.paymentStartsMonth;
    if (!paymentStartsMonth && gStart) {
      try {
        const p = new Date(effectiveDueDate);
        if (!isNaN(p.getTime())) {
          paymentStartsMonth = p.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
        }
      } catch { }
    }
    if (!paymentStartsMonth) {
      paymentStartsMonth = now.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
    }
    const monthJoined = customer.monthJoined || now.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });

    let assignedTicket = customer.chits?.[0]?.ticketNumber || '1';
    const baseChitId = customer.chits?.[0]?.chitId || (customer.chits?.[0]?.id && !String(customer.chits[0].id).startsWith('MEM-') ? customer.chits[0].id : '');
    let approvedChitId = baseChitId;
    if (targetGroup) {
      const existingMembers = Array.isArray(targetGroup.enrolledMembers) ? targetGroup.enrolledMembers : [];
      const cleanPhone = (customer.mobile || customer.phone || '').replace(/\D/g, '').slice(-10);
      const alreadyEnrolled = existingMembers.some((m: any) =>
        m.customerId === customer.id || (cleanPhone && (m.mobile || m.phone || '').replace(/\D/g, '').slice(-10) === cleanPhone)
      );

      if (!alreadyEnrolled) {
        assignedTicket = getNextAvailableTicketForGroup(
          targetGroup.id || targetGroup.code,
          targetGroup.name,
          existingMembers,
          { padZero: true }
        );
        approvedChitId = approvedChitId || `CHIT-${String(targetGroup.code || targetGroup.id || 'GRP').replace(/[^a-zA-Z0-9-]/g, '').slice(0, 12).toUpperCase()}-T${assignedTicket.replace(/^#+/, '')}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`;
        const newMember = {
          id: approvedChitId,
          chitId: approvedChitId,
          customerId: customer.id || customer.customerCode,
          customerName: customer.name || customer.fullName,
          mobile: customer.mobile || customer.phone,
          phone: customer.mobile || customer.phone,
          ticketNumber: assignedTicket,
          scheme: targetGroup.scheme || customer.scheme || 'Regular',
          chitValue: targetGroup.value,
          monthlyInstallment: Math.round(Number(targetGroup.value) / Number(targetGroup.duration || 20)),
          monthJoined,
          paymentStartsMonth,
          joiningDate: customer.joiningDate || now.toISOString(),
          dueDate: effectiveDueDate,
          firstDueDate: effectiveDueDate,
          paymentStatus: 'DUE',
          status: 'Active'
        };

        const updatedEnrolled = [...existingMembers, newMember];
        const updatedGroups = diskGroups.map((g: any) => {
          if (g.id === targetGroup.id || g.name === targetGroup.name) {
            return {
              ...g,
              enrolledMembers: updatedEnrolled,
              filled: updatedEnrolled.length
            };
          }
          return g;
        });

        localStorage.setItem('mockChitGroups', JSON.stringify(updatedGroups));

        // Update chitGroupMemberships
        const diskMemberships = JSON.parse(localStorage.getItem('chitGroupMemberships') || '[]');
        const updatedMemberships = [
          ...diskMemberships.filter((m: any) => !(
            (m.chitId && m.chitId === approvedChitId) ||
            ((m.customerId === customer.id || (cleanPhone && (m.mobile || m.phone || '').replace(/\D/g, '').slice(-10) === cleanPhone)) && (m.groupId === targetGroup.id || m.groupName === targetGroup.name))
          )),
          {
            id: approvedChitId,
            chitId: approvedChitId,
            customerId: customer.id || customer.customerCode,
            customerName: customer.name || customer.fullName,
            mobile: customer.mobile || customer.phone,
            phone: customer.mobile || customer.phone,
            groupId: targetGroup.id,
            groupName: targetGroup.name,
            ticketNumber: assignedTicket,
            scheme: targetGroup.scheme || customer.scheme || 'Regular',
            chitValue: targetGroup.value,
            monthlyInstallment: Math.round(Number(targetGroup.value) / Number(targetGroup.duration || 20)),
            monthJoined,
            paymentStartsMonth,
            joiningDate: customer.joiningDate || now.toISOString(),
            dueDate: effectiveDueDate,
            firstDueDate: effectiveDueDate,
            paymentStatus: 'DUE'
          }
        ];
        localStorage.setItem('chitGroupMemberships', JSON.stringify(updatedMemberships));
      }
    }

    const updatedCustomers = allCustomers.map((c: any) => {
      if (c.id === customer.id || (customer.mongoId && c.mongoId === customer.mongoId)) {
        const fallbackChitId = approvedChitId || `CHIT-${String(targetGroup?.code || targetGroup?.id || 'GRP').replace(/[^a-zA-Z0-9-]/g, '').slice(0, 12).toUpperCase()}-T${String(assignedTicket).replace(/^#+/, '')}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`;
        const chits = (Array.isArray(c.chits) && c.chits.length > 0 && c.chits[0].groupId !== 'PENDING')
          ? c.chits
          : targetGroup ? [{
            id: fallbackChitId,
            chitId: fallbackChitId,
            groupId: targetGroup.id,
            groupName: targetGroup.name,
            chitValue: Number(targetGroup.value || 100000),
            monthlyInstallment: Math.round(Number(targetGroup.value || 100000) / Number(targetGroup.duration || 20)),
            duration: Number(targetGroup.duration || 20),
            months: Number(targetGroup.duration || 20),
            ticketNumber: assignedTicket,
            scheme: targetGroup.scheme || 'Regular',
            joiningDate: c.joiningDate || now.toISOString(),
            monthJoined,
            paymentStartsMonth,
            dueDate: effectiveDueDate,
            firstDueDate: effectiveDueDate,
            paymentStatus: 'DUE',
            installmentsPaid: 0
          }] : [];

        return {
          ...c,
          status: 'ACTIVE',
          monthJoined,
          paymentStartsMonth,
          chits
        };
      }
      return c;
    });

    setAllCustomers(updatedCustomers);
    localStorage.setItem('mockCustomers', JSON.stringify(updatedCustomers));
    window.dispatchEvent(new Event('storage'));

    // Sync status and auto-enrolled chits to MongoDB backend
    const targetId = customer.mongoId || customer.id || customer.customerCode || customer.phone || customer.mobile;
    if (targetId) {
      try {
        const updatedCustObj = updatedCustomers.find((c: any) => c.id === customer.id || (customer.mongoId && c.mongoId === customer.mongoId));
        await fetchClient(`/customers/${encodeURIComponent(targetId)}`, {
          method: 'PATCH',
          body: JSON.stringify({
            status: 'ACTIVE',
            ...(Array.isArray(updatedCustObj?.chits) && updatedCustObj.chits.length > 0 ? { chits: updatedCustObj.chits } : {})
          })
        });
      } catch (err) {
        console.warn('Backend approval sync fallback:', err);
      }
    }

    // Live notification to the customer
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

    alert(`Customer ${customer.name} approved successfully!\nCredentials are now active for login.`);
  };

  const handleSavePlan = () => {
    if (!editingCustomer) return;

    const chitValNum = Number(assignChitValue) || 100000;
    const monthsNum = Number(assignMonths) || 20;
    const installmentNum = Number(assignInstallment) || (monthsNum > 0 ? Math.round(chitValNum / monthsNum) : 5000);
    const groupNameStr = assignGroup.trim() || `${assignScheme} Series Plan`;
    const finalCustName = editCustomerName.trim() || editingCustomer.name || editingCustomer.fullName;

    const updatedChit = {
      groupId: groupNameStr.replace(/\s+/g, '-').toUpperCase(),
      groupName: groupNameStr,
      scheme: assignScheme,
      chitValue: chitValNum,
      monthlyInstallment: installmentNum,
      duration: monthsNum,
      ticketNumber: editingCustomer.chits?.[0]?.ticketNumber || '1',
      paymentStatus: 'ACTIVE',
      joiningDate: editingCustomer.chits?.[0]?.joiningDate || new Date().toISOString()
    };

    const updatedCusts = allCustomers.map((c: any) => {
      if (c.id === editingCustomer.id || (editingCustomer.mongoId && c.mongoId === editingCustomer.mongoId)) {
        return {
          ...c,
          name: finalCustName,
          fullName: finalCustName,
          scheme: assignScheme,
          interestedPlan: groupNameStr,
          chits: [updatedChit, ...(c.chits?.slice(1) || [])],
          activeChits: Math.max(1, (c.chits?.length || 1))
        };
      }
      return c;
    });

    setAllCustomers(updatedCusts);
    localStorage.setItem('mockCustomers', JSON.stringify(updatedCusts));

    // Update chitGroupMemberships
    try {
      const memberships = JSON.parse(localStorage.getItem('chitGroupMemberships') || '[]');
      const cleanPhone = (editingCustomer.phone || editingCustomer.mobile || '').replace(/\D/g, '');
      const updatedMemberships = memberships.map((m: any) => {
        const mPhone = (m.phone || m.mobile || '').replace(/\D/g, '');
        if (m.customerId === editingCustomer.id || (cleanPhone && mPhone === cleanPhone)) {
          return {
            ...m,
            customerName: finalCustName,
            scheme: assignScheme,
            groupName: groupNameStr,
            chitValue: chitValNum,
            monthlyInstallment: installmentNum,
            duration: monthsNum
          };
        }
        return m;
      });
      localStorage.setItem('chitGroupMemberships', JSON.stringify(updatedMemberships));
    } catch { }

    // Update websiteLeads to prevent self-healing from restoring stale plan
    try {
      const storedLeads = JSON.parse(localStorage.getItem('websiteLeads') || '[]');
      const cleanPhone = (editingCustomer.phone || editingCustomer.mobile || '').replace(/\D/g, '');
      const cleanName = (editingCustomer.name || editingCustomer.fullName || '').trim().toLowerCase();
      const updatedLeads = storedLeads.map((l: any) => {
        const lPhone = (l.phone || '').replace(/\D/g, '');
        const lName = (l.fullName || '').trim().toLowerCase();
        if ((cleanPhone && lPhone === cleanPhone) || (cleanName && lName === cleanName) || l.convertedCustomerId === editingCustomer.id) {
          return {
            ...l,
            interestedPlan: `${assignScheme} Scheme`,
            scheme: assignScheme
          };
        }
        return l;
      });
      localStorage.setItem('websiteLeads', JSON.stringify(updatedLeads));
    } catch { }

    window.dispatchEvent(new Event('storage'));

    // Sync to MongoDB backend so it reflects across all devices
    const targetLookupId = editingCustomer.mongoId || editingCustomer._id || editingCustomer.customerCode || editingCustomer.id || editingCustomer.phone || editingCustomer.mobile;
    if (targetLookupId) {
      // 1. Update customer scheme & profile
      fetchClient(`/customers/${encodeURIComponent(targetLookupId)}`, {
        method: 'PATCH',
        body: JSON.stringify({
          scheme: assignScheme,
          interestedPlan: groupNameStr,
          chits: [updatedChit, ...(editingCustomer.chits?.slice(1) || [])]
        })
      }).catch(err => console.warn('Could not sync customer scheme to backend:', err));

      // 2. Sync chit record
      fetchClient(`/customers/${encodeURIComponent(targetLookupId)}/chits`, {
        method: 'POST',
        body: JSON.stringify(updatedChit)
      }).catch(err => console.warn('Could not sync chit to backend:', err));
    }

    // Live notification to customer
    addSystemNotification({
      type: 'SYSTEM',
      title: `Plan Allocated: ${groupNameStr}`,
      message: `Your chit allocation has been set to ${groupNameStr} (${assignScheme} Scheme). Monthly installment: ₹${installmentNum.toLocaleString('en-IN')}.`,
      targetRole: 'CUSTOMER',
      targetUserId: editingCustomer.id || editingCustomer.phone,
      metadata: {
        customerId: editingCustomer.id,
        customerName: editingCustomer.name,
        amount: installmentNum,
        groupId: updatedChit.groupId,
        groupName: groupNameStr
      }
    });

    setSaveSuccessMsg(`Successfully updated plan for ${editingCustomer.name}!`);
    setTimeout(() => {
      setSaveSuccessMsg(null);
      setEditingCustomer(null);
    }, 1500);
  };

  return (
    <div className="w-full space-y-6 pb-12 min-w-0">
      {/* Top Header & Quick Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-primary-50 text-primary-900 border border-primary-200/80 mb-2">
            <Users className="w-3.5 h-3.5 text-primary-700" />
            <span>Member Management</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">
            Customer Directory & Plans
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 font-medium mt-1">
            Search, filter, view member profiles, and allocate chit schemes & installments.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <Link
            to="/admin/customers/approvals"
            className="px-3.5 py-2 text-xs font-bold text-slate-700 bg-white hover:bg-slate-50 border border-slate-200 rounded-xl transition-all shadow-2xs hover:shadow-xs flex items-center gap-1.5"
          >
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
            <span>Enrollment Approvals</span>
          </Link>

          <Link
            to="/admin/customers/add"
            className="px-4 py-2 text-xs font-bold text-white bg-primary-900 hover:bg-primary-800 rounded-xl transition-all shadow-xs flex items-center gap-1.5 active:scale-95"
          >
            <Plus className="w-4 h-4" />
            <span>+ Add Customer</span>
          </Link>
        </div>
      </div>

      {/* Main Customers Directory Card */}
      <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm overflow-hidden">
        <div className="p-6 border-b border-neutral-200 bg-white">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-5">
            <div>
              <h3 className="text-lg font-bold text-neutral-800">Customer Records</h3>
              <p className="text-xs text-neutral-500 mt-0.5">
                View, search, filter and allocate chit schemes for all registered customers.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <span className="px-3 py-1 rounded-full text-xs font-bold bg-primary-50 text-primary-900 border border-primary-200">
                {displayedCustomers.length} Customer{displayedCustomers.length !== 1 ? 's' : ''} Displayed
              </span>
              {(searchName || searchMobile || searchAadhar || searchPan || schemeFilter !== 'ALL') && (
                <button
                  onClick={handleClear}
                  className="text-xs text-neutral-500 hover:text-neutral-800 px-2.5 py-1 rounded-lg border border-neutral-200 hover:bg-neutral-50 transition-colors"
                >
                  Clear Filters
                </button>
              )}
            </div>
          </div>

          {/* Quick Plan / Scheme Filter Pills */}
          <div className="flex flex-wrap items-center gap-2 mb-6 pt-1">
            <span className="text-xs font-bold text-neutral-500 uppercase tracking-wider mr-1">Filter Scheme:</span>

            <button
              type="button"
              onClick={() => setSchemeFilter('ALL')}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${schemeFilter === 'ALL'
                ? 'bg-slate-900 text-white shadow-xs'
                : 'bg-neutral-100 text-neutral-600 hover:bg-neutral-200'
                }`}
            >
              All Schemes ({schemeCounts.total})
            </button>

            <button
              type="button"
              onClick={() => setSchemeFilter('AUCTION')}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${schemeFilter === 'AUCTION'
                ? 'bg-purple-700 text-white shadow-xs'
                : 'bg-purple-50 text-purple-700 border border-purple-200 hover:bg-purple-100'
                }`}
            >
              <Gavel className="w-3.5 h-3.5" />
              <span>Auction Scheme ({schemeCounts.auction})</span>
            </button>

            <button
              type="button"
              onClick={() => setSchemeFilter('FIXED')}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${schemeFilter === 'FIXED'
                ? 'bg-emerald-700 text-white shadow-xs'
                : 'bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100'
                }`}
            >
              <Calendar className="w-3.5 h-3.5" />
              <span>Fixed Plan ({schemeCounts.fixed})</span>
            </button>

            <button
              type="button"
              onClick={() => setSchemeFilter('REGULAR')}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${schemeFilter === 'REGULAR'
                ? 'bg-amber-600 text-white shadow-xs'
                : 'bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100'
                }`}
            >
              <Clock className="w-3.5 h-3.5" />
              <span>Regular Scheme ({schemeCounts.regular})</span>
            </button>

            <button
              type="button"
              onClick={() => setSchemeFilter('PENDING')}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${schemeFilter === 'PENDING'
                ? 'bg-amber-600 text-white shadow-xs'
                : 'bg-amber-50 text-amber-900 border border-amber-300 hover:bg-amber-100'
                }`}
            >
              <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse"></span>
              <span>Pending Approvals ({schemeCounts.pending})</span>
            </button>

            {schemeCounts.unassigned > 0 && (
              <button
                type="button"
                onClick={() => setSchemeFilter('UNASSIGNED')}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${schemeFilter === 'UNASSIGNED'
                  ? 'bg-slate-700 text-white shadow-xs'
                  : 'bg-slate-100 text-slate-700 border border-slate-300 hover:bg-slate-200'
                  }`}
              >
                <span>Unassigned ({schemeCounts.unassigned})</span>
              </button>
            )}
          </div>

          {/* Search Inputs Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {/* Name */}
            <div className="flex border rounded-xl overflow-hidden transition-all border-neutral-300 focus-within:ring-2 focus-within:ring-primary-500">
              <div className="bg-neutral-50 px-3 py-2 flex items-center border-r border-neutral-200 text-xs font-semibold text-neutral-600 shrink-0">
                Name
              </div>
              <input
                placeholder="Search name..."
                className="flex-1 px-3 py-2 text-xs outline-none bg-white font-medium"
                value={searchName}
                onChange={(e) => setSearchName(e.target.value)}
              />
            </div>

            {/* Mobile Number */}
            <div className="flex border rounded-xl overflow-hidden transition-all border-neutral-300 focus-within:ring-2 focus-within:ring-primary-500">
              <div className="bg-neutral-50 px-3 py-2 flex items-center border-r border-neutral-200 text-xs font-semibold text-neutral-600 shrink-0">
                Mobile
              </div>
              <input
                placeholder="Search phone..."
                className="flex-1 px-3 py-2 text-xs outline-none bg-white font-medium"
                value={searchMobile}
                onChange={(e) => setSearchMobile(e.target.value)}
              />
            </div>

            {/* Aadhar Number */}
            <div className="flex border rounded-xl overflow-hidden transition-all border-neutral-300 focus-within:ring-2 focus-within:ring-primary-500">
              <div className="bg-neutral-50 px-3 py-2 flex items-center border-r border-neutral-200 text-xs font-semibold text-neutral-600 shrink-0">
                Aadhar
              </div>
              <input
                placeholder="Aadhar no..."
                className="flex-1 px-3 py-2 text-xs outline-none bg-white font-medium"
                value={searchAadhar}
                onChange={(e) => setSearchAadhar(e.target.value)}
              />
            </div>

            {/* PAN Number */}
            <div className="flex border rounded-xl overflow-hidden transition-all border-neutral-300 focus-within:ring-2 focus-within:ring-primary-500">
              <div className="bg-neutral-50 px-3 py-2 flex items-center border-r border-neutral-200 text-xs font-semibold text-neutral-600 shrink-0">
                PAN
              </div>
              <input
                placeholder="PAN card..."
                className="flex-1 px-3 py-2 text-xs outline-none bg-white font-medium"
                value={searchPan}
                onChange={(e) => setSearchPan(e.target.value)}
              />
            </div>
          </div>
        </div>

        {/* Customers Table */}
        {displayedCustomers.length > 0 ? (
          <div className="overflow-x-auto min-h-[300px] bg-white">
            <table className="min-w-full divide-y divide-neutral-200 text-xs">
              <thead className="bg-neutral-50/80">
                <tr>
                  <th className="px-4 py-3 text-left font-bold text-neutral-600 uppercase tracking-wider">Customer</th>
                  <th className="px-4 py-3 text-left font-bold text-neutral-600 uppercase tracking-wider">Contact</th>
                  <th className="px-4 py-3 text-left font-bold text-neutral-600 uppercase tracking-wider">Chosen Plan / Scheme</th>
                  <th className="px-4 py-3 text-left font-bold text-neutral-600 uppercase tracking-wider">Identity</th>
                  <th className="px-4 py-3 text-left font-bold text-neutral-600 uppercase tracking-wider">Branch / Agent</th>
                  <th className="px-4 py-3 text-right font-bold text-neutral-600 uppercase tracking-wider">Pending Dues</th>
                  <th className="px-4 py-3 text-center font-bold text-neutral-600 uppercase tracking-wider">Status</th>
                  <th className="px-4 py-3 text-center font-bold text-neutral-600 uppercase tracking-wider">Actions</th>
                </tr>
              </thead>
              <tbody className="bg-white divide-y divide-neutral-200">
                {displayedCustomers.map((c) => {
                  const rawScheme = (c.scheme || (c.chits?.[0]?.scheme) || '').toUpperCase();
                  const isAuction = rawScheme.includes('AUC');
                  const isFixed = rawScheme.includes('FIX');
                  const isRegular = !isAuction && !isFixed && (rawScheme.includes('REG') || Boolean(c.scheme));
                  const isUnassigned = !isAuction && !isFixed && !isRegular;

                  const activeChit = c.chits?.[0];
                  const planLabel = c.interestedPlan || activeChit?.groupName || (isAuction ? 'Auction Scheme' : isFixed ? 'Fixed Plan' : isRegular ? 'Regular Scheme' : 'No Plan Allocated');

                  return (
                    <tr key={c.id} className="hover:bg-neutral-50/70 transition-colors">
                      {/* Customer */}
                      <td className="px-4 py-3">
                        <Link to={`/admin/customers/${c.id}?returnTo=${encodeURIComponent('/admin/customers')}`} className="font-bold text-primary-900 hover:text-primary-600 hover:underline transition-colors block text-sm">
                          {c.name}
                        </Link>
                        <div className="text-[11px] text-neutral-400 font-mono mt-0.5">{c.id}</div>
                      </td>

                      {/* Contact */}
                      <td className="px-4 py-3 text-neutral-700 font-medium whitespace-nowrap">
                        {c.phone || c.mobile || '—'}
                      </td>

                      {/* Chosen Plan / Scheme Column */}
                      <td className="px-4 py-3">
                        <div className="flex flex-col gap-1 items-start">
                          {isAuction ? (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-purple-100 text-purple-900 border border-purple-200">
                              <Gavel className="w-3 h-3 text-purple-700" />
                              <span>Auction Scheme</span>
                            </span>
                          ) : isFixed ? (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-900 border border-emerald-200">
                              <Calendar className="w-3 h-3 text-emerald-700" />
                              <span>Fixed Plan</span>
                            </span>
                          ) : isRegular ? (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-900 border border-amber-200">
                              <Clock className="w-3 h-3 text-amber-700" />
                              <span>Regular Scheme</span>
                            </span>
                          ) : isUnassigned ? (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 text-slate-700 border border-slate-300">
                              <span>Unassigned</span>
                            </span>
                          ) : null}

                          <div className="flex items-center gap-2">
                            <span className="text-[11px] text-neutral-600 font-medium truncate max-w-[170px]" title={planLabel}>
                              {planLabel}
                            </span>
                            <button
                              onClick={() => handleOpenAssignModal(c)}
                              className="text-[10px] text-primary-700 hover:text-primary-900 font-bold underline hover:no-underline flex items-center gap-0.5"
                              title="Change or allocate scheme"
                            >
                              <Edit3 className="w-2.5 h-2.5" />
                              <span>Edit</span>
                            </button>
                          </div>

                          {activeChit?.chitValue && (
                            <span className="text-[10px] text-neutral-400 font-semibold">
                              Value: {formatCurrency(activeChit.chitValue)}
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Identity */}
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="text-[11px] text-neutral-800">Aadhar: {c.aadhar || '—'}</div>
                        <div className="text-[10px] text-neutral-400">PAN: {c.pan || '—'}</div>
                      </td>

                      {/* Branch / Agent */}
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="text-[11px] text-neutral-900 font-medium">{c.branch || 'Head Office'}</div>
                        <div className="text-[10px] text-neutral-400">{c.agent || 'System Admin'}</div>
                      </td>

                      {/* Pending Dues */}
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <span className={c.pending > 0 ? "text-danger font-bold text-xs" : "text-success font-semibold text-xs"}>
                          {formatCurrency(c.pending || 0)}
                        </span>
                      </td>

                      {/* Status */}
                      <td className="px-4 py-3 text-center whitespace-nowrap">
                        <span className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-bold ${c.status === 'ACTIVE'
                          ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                          : c.status === 'PENDING_APPROVAL'
                            ? 'bg-amber-100 text-amber-900 border border-amber-300'
                            : 'bg-rose-50 text-rose-800 border border-rose-200'
                          }`}>
                          {c.status === 'INACTIVE' ? 'DEACTIVATED' : c.status}
                        </span>
                      </td>

                      {/* Actions */}
                      <td className="px-4 py-3 text-center whitespace-nowrap">
                        <div className="flex items-center justify-center space-x-2">
                          {(c.status === 'PENDING_APPROVAL' || c.status === 'PENDING') && (
                            <button
                              onClick={() => handleApproveCustomer(c)}
                              className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[10px] font-bold transition-all flex items-center gap-1 shadow-2xs cursor-pointer active:scale-95"
                              title="Approve Customer & Activate Credentials"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Approve</span>
                            </button>
                          )}
                          <button
                            onClick={() => handleOpenAssignModal(c)}
                            className="px-2 py-1 bg-primary-50 hover:bg-primary-100 text-primary-900 border border-primary-200 rounded-lg text-[10px] font-bold flex items-center gap-1 transition-colors cursor-pointer"
                            title="Assign to Group / Remove from Group / Manage Plans"
                          >
                            <Users className="w-3 h-3 text-primary-700" />
                            <span>Groups</span>
                          </button>
                          <Link to={`/admin/customers/${c.id}?returnTo=${encodeURIComponent('/admin/customers')}`} className="p-1 text-neutral-400 hover:text-primary-900 transition-colors" title="View Profile">
                            <Eye className="w-3.5 h-3.5" />
                          </Link>
                          <button onClick={() => handleDeleteCustomer(c.id)} className="p-1 text-neutral-400 hover:text-danger transition-colors" title="Delete Customer">
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="py-16 text-center text-neutral-400 bg-white">
            <Search className="w-8 h-8 text-neutral-300 mx-auto mb-2" />
            <p className="text-sm font-semibold text-neutral-700">No customers found</p>
            <p className="text-xs text-neutral-400 mt-1 max-w-sm mx-auto">
              Try adjusting your search criteria or plan filter to find registered members.
            </p>
          </div>
        )}
      </div>

      {/* Modal: Assign / Change Plan for Customer */}
      {editingCustomer && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-50 p-4 animate-in fade-in duration-150">
          <div className="bg-white p-6 rounded-2xl shadow-2xl w-full max-w-lg border border-slate-200 animate-in zoom-in-95 duration-150">
            <div className="flex justify-between items-center mb-4 pb-3 border-b border-slate-100">
              <div>
                <h2 className="text-base font-bold text-slate-900 flex items-center gap-1.5">
                  <Users className="w-4 h-4 text-primary-600" />
                  <span>Manage Group Enrollments & Plans</span>
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Customer: <strong>{editingCustomer.name}</strong> ({editingCustomer.id})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingCustomer(null)}
                className="text-slate-400 hover:text-slate-700 p-1 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {saveSuccessMsg ? (
              <div className="py-6 text-center space-y-2">
                <CheckCircle2 className="w-10 h-10 text-emerald-500 mx-auto" />
                <p className="text-sm font-bold text-slate-800">{saveSuccessMsg}</p>
              </div>
            ) : (
              <div className="space-y-5 text-xs max-h-[75vh] overflow-y-auto pr-1">

                {/* Customer Full Name Edit */}
                <div className="bg-slate-50 p-3 rounded-xl border border-slate-200">
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-700 mb-1">
                    Customer Full Name
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      className="flex-1 border border-slate-300 rounded-lg px-3 py-1.5 text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-primary-500 bg-white"
                      value={editCustomerName}
                      onChange={(e) => setEditCustomerName(e.target.value)}
                      placeholder="Enter customer full name"
                    />
                    <button
                      type="button"
                      onClick={handleSavePlan}
                      className="px-3 py-1.5 bg-slate-800 hover:bg-slate-900 text-white font-bold rounded-lg text-xs transition-colors shrink-0"
                    >
                      Update Name
                    </button>
                  </div>
                </div>

                {/* 1. CURRENT ENROLLED GROUPS & TICKETS */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="font-extrabold text-xs uppercase tracking-wider text-slate-900 flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5 text-primary-700" />
                    Current Enrolled Chit Groups ({editingCustomer.chits?.length || 0})
                  </span>
                </div>

                {(!editingCustomer.chits || editingCustomer.chits.length === 0) ? (
                  <div className="p-4 bg-amber-50 rounded-xl border border-amber-200 text-center text-amber-900 font-semibold text-xs">
                    ⚠️ Not enrolled in any chit groups yet. Use the section below to assign a group.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {editingCustomer.chits.map((ch: any, idx: number) => {
                      const gName = ch.groupName || ch.groupId || 'Chit Plan';
                      const tNo = ch.ticketNumber || `#0${idx + 1}`;
                      const val = Number(ch.chitValue || 0);
                      const inst = Number(ch.monthlyInstallment || 0);
                      const sch = ch.scheme || 'Regular';

                      return (
                        <div
                          key={`${ch.groupId}-${tNo}-${idx}`}
                          className="p-3 bg-white border border-slate-200 rounded-xl flex items-center justify-between shadow-2xs hover:border-slate-300 transition-colors"
                        >
                          <div className="space-y-0.5">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-extrabold text-sm text-slate-900">{gName}</span>
                              {(ch.chitId || ch.id) && (
                                <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-slate-100 text-slate-700 border border-slate-200">
                                  ID: {ch.chitId || ch.id}
                                </span>
                              )}
                              <span className="px-2 py-0.5 rounded text-[10px] font-black bg-primary-100 text-primary-900 border border-primary-200">
                                Ticket {tNo}
                              </span>
                              <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${sch === 'Fixed' ? 'bg-emerald-100 text-emerald-800' : sch === 'Auction' ? 'bg-purple-100 text-purple-800' : 'bg-amber-100 text-amber-800'
                                }`}>
                                {sch} Scheme
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-500 font-medium">
                              Chit Value: <strong className="text-slate-700">{formatCurrency(val)}</strong> • Monthly Due: <strong className="text-slate-700">{formatCurrency(inst)}</strong> ({ch.duration || 20}M)
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => handleRemoveGroupEnrollment(ch)}
                            className="px-2.5 py-1 text-xs font-bold text-rose-600 hover:text-rose-800 bg-rose-50 hover:bg-rose-100 rounded-lg border border-rose-200 transition-colors shrink-0 flex items-center gap-1 cursor-pointer"
                            title="Remove from this specific group"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Remove</span>
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* 2. ENROLL IN NEW GROUP SECTION */}
              <div className="pt-3 border-t border-slate-200 space-y-3 bg-slate-50/60 p-4 rounded-xl border">
                <span className="font-extrabold text-xs uppercase tracking-wider text-primary-900 flex items-center gap-1.5">
                  <Plus className="w-3.5 h-3.5 text-primary-700" />
                  Enroll Customer in a New Chit Group
                </span>

                {/* Group Selection Dropdown */}
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-700 mb-1">
                    Select Chit Group *
                  </label>
                  <select
                    className="w-full border border-slate-300 rounded-xl px-3 py-2 text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-primary-500 bg-white"
                    value={assignGroup}
                    onChange={(e) => handleSelectGroup(e.target.value)}
                  >
                    <option value="">-- Choose Active Chit Group --</option>
                    {availableGroups.map((g: any) => (
                      <option key={g.id || g.name} value={g.name || g.id}>
                        {g.name} • {g.type || g.scheme || 'Regular'} ({formatCurrency(Number(g.value || g.chitValue || 100000))} - {g.duration || g.months || 20}M)
                      </option>
                    ))}
                  </select>
                </div>

                {/* Scheme Selector */}
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-700 mb-1">
                    Scheme Type
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => setAssignScheme('Auction')}
                      className={`py-1.5 px-2 rounded-lg border text-center font-bold text-xs transition-all ${assignScheme === 'Auction'
                        ? 'bg-purple-100 border-purple-400 text-purple-900 ring-1 ring-purple-300'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                        }`}
                    >
                      Auction Scheme
                    </button>
                    <button
                      type="button"
                      onClick={() => setAssignScheme('Fixed')}
                      className={`py-1.5 px-2 rounded-lg border text-center font-bold text-xs transition-all ${assignScheme === 'Fixed'
                        ? 'bg-emerald-100 border-emerald-400 text-emerald-900 ring-1 ring-emerald-300'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                        }`}
                    >
                      Fixed Scheme
                    </button>
                    <button
                      type="button"
                      onClick={() => setAssignScheme('Regular')}
                      className={`py-1.5 px-2 rounded-lg border text-center font-bold text-xs transition-all ${assignScheme === 'Regular'
                        ? 'bg-amber-100 border-amber-400 text-amber-900 ring-1 ring-amber-300'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                        }`}
                    >
                      Regular Scheme
                    </button>
                  </div>
                </div>

                {/* Ticket Number & Value */}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-700 mb-1">
                      Ticket Number *
                    </label>
                    <input
                      type="text"
                      className="w-full border border-slate-300 rounded-lg px-3 py-1.5 text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-primary-500 bg-white"
                      value={assignTicketNumber}
                      onChange={(e) => setAssignTicketNumber(e.target.value)}
                      placeholder="e.g. #01"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-700 mb-1">
                      Chit Value (₹) *
                    </label>
                    <input
                      type="number"
                      step="5000"
                      className="w-full border border-slate-300 rounded-lg px-3 py-1.5 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-primary-500 bg-white"
                      value={assignChitValue}
                      onChange={(e) => {
                        const val = e.target.value;
                        setAssignChitValue(val);
                        const m = Number(assignMonths) || 20;
                        if (val && m > 0) {
                          setAssignInstallment(Math.round(Number(val) / m).toString());
                        }
                      }}
                    />
                  </div>
                </div>

              {/* Installment & Duration */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-700 mb-1">
                    Monthly Installment (₹) *
                  </label>
                  <input
                    type="number"
                    className="w-full border border-slate-300 rounded-lg px-3 py-1.5 text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-primary-500 bg-white"
                    value={assignInstallment}
                    onChange={(e) => setAssignInstallment(e.target.value)}
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-700 mb-1">
                    Duration (Months)
                  </label>
                  <input
                    type="number"
                    min="1"
                    className="w-full border border-slate-300 rounded-lg px-3 py-1.5 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-primary-500 bg-white"
                    value={assignMonths}
                    onChange={(e) => {
                      const m = e.target.value;
                      setAssignMonths(m);
                      const v = Number(assignChitValue) || 0;
                      if (v > 0 && Number(m) > 0) {
                        setAssignInstallment(Math.round(v / Number(m)).toString());
                      }
                    }}
                  />
                </div>
              </div>

              <button
                type="button"
                onClick={handleEnrollIntoGroup}
                className="w-full py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl text-xs transition-colors flex items-center justify-center gap-1.5 shadow-xs cursor-pointer active:scale-98"
              >
                <Plus className="w-4 h-4" />
                <span>Enroll {editingCustomer.name} into {assignGroup || 'Group'}</span>
              </button>
            </div>

            {/* Actions */}
            <div className="flex justify-end gap-2.5 pt-3 border-t border-slate-200">
              <button
                type="button"
                className="px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100 rounded-xl border border-slate-200 transition-colors cursor-pointer"
                onClick={() => setEditingCustomer(null)}
              >
                Close
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )}
</div>
  );
};
