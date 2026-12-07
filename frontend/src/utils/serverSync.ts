import { fetchClient } from '../api/client';
import { cleanDigits, isSameTicket, isCustomerOrLeadDeleted, isGroupDeleted } from './cascadeDelete';
import { isMockGroup, isMockCustomer, isDeletedGroup } from './cleanMockData';
import { isRealChitId, normalizePhone10 } from './seatKey';

const isSeatBlacklisted = (groupId?: string, groupName?: string, custId?: string, mobile?: string, ticketNumber?: any, scheme?: string, chitId?: string): boolean => {
  try {
    const seats: any[] = JSON.parse(localStorage.getItem('deletedMemberSeats') || '[]');
    if (!Array.isArray(seats) || seats.length === 0) return false;
    const targetGId = String(groupId || '').trim().toLowerCase();
    const targetGName = String(groupName || '').trim().toLowerCase();
    const cleanPhone = cleanDigits(mobile);
    const cleanCust = String(custId || '').trim();
    const memSch = String(scheme || '').trim().toLowerCase();
    const cleanChit = String(chitId || '').trim();
    const hasRealChit = Boolean(cleanChit && !cleanChit.startsWith('MEM-') && cleanChit !== cleanCust && !/^\+?\d{10,13}$/.test(cleanChit));
    try {
      const deletedChitIds: string[] = JSON.parse(localStorage.getItem('deletedChitIds') || '[]');
      if (hasRealChit && deletedChitIds.some((d) => String(d).trim().toLowerCase() === cleanChit.toLowerCase())) {
        return true;
      }
    } catch {}
    return seats.some((ds: any) => {
      const dsChit = String(ds.chitId || '').trim();
      const dsHasReal = Boolean(dsChit && !dsChit.startsWith('MEM-') && !/^\+?\d{10,13}$/.test(dsChit));
      if (hasRealChit && dsHasReal) return dsChit === cleanChit;
      const matchGrp = (targetGId && ds.groupId === targetGId) || (targetGName && ds.groupName === targetGName) || (targetGId && ds.groupId && ds.groupId.includes(targetGId));
      const matchTicket = isSameTicket(ds.ticketNumber, ticketNumber);
      const dsPhone = cleanDigits(ds.mobile || ds.phone);
      const matchCust = (cleanCust && ds.customerId === cleanCust) || (cleanPhone && dsPhone && dsPhone === cleanPhone);
      const matchSch = !ds.scheme || !memSch || String(ds.scheme).toLowerCase().trim() === memSch;
      return matchGrp && matchTicket && matchCust && matchSch;
    });
  } catch {
    return false;
  }
};

const isSameChitEntry = (a: any, b: any): boolean => {
  if (a.id && b.id && String(a.id) === String(b.id)) return true;
  const gA = String(a.groupId || a.groupName || '').trim().toLowerCase();
  const gB = String(b.groupId || b.groupName || '').trim().toLowerCase();
  const nA = String(a.groupName || '').trim().toLowerCase();
  const nB = String(b.groupName || '').trim().toLowerCase();
  const sameGrp = Boolean((gA && gB && gA === gB) || (nA && nB && nA === nB) || (gA && nB && gA === nB) || (nA && gB && nA === gB));
  if (!sameGrp) return false;
  const sameTick = isSameTicket(a.ticketNumber, b.ticketNumber);
  if (!sameTick) return false;
  const sA = String(a.scheme || '').trim().toLowerCase();
  const sB = String(b.scheme || '').trim().toLowerCase();
  return !sA || !sB || sA === sB;
};

/**
 * Safely merges MongoDB chits with local chits without losing unsynced local enrollments
 * and without resurrecting chits that were genuinely deleted on another browser.
 */
export const mergeCustomerChitsSafely = (
  mongoChits: any[] | undefined,
  localChits: any[] | undefined,
  customerLookupId?: string,
  customerInfo?: { id?: string; mobile?: string; phone?: string }
): any[] => {
  const mList = Array.isArray(mongoChits) ? mongoChits : [];
  const lList = Array.isArray(localChits) ? localChits : [];
  const custId = customerInfo?.id || customerLookupId;
  const custMobile = customerInfo?.mobile || customerInfo?.phone;

  const merged: any[] = mList
    .filter((ch: any) => !isMockGroup({ id: ch.groupId, name: ch.groupName }) && !isSeatBlacklisted(ch.groupId, ch.groupName, custId, custMobile, ch.ticketNumber, ch.scheme, ch.chitId || ch.id))
    .map((ch: any) => ({ ...ch, syncedToMongo: true }));

  const unsyncedToPush: any[] = [];

  lList.forEach((lCh: any) => {
    if (isMockGroup({ id: lCh.groupId, name: lCh.groupName })) return;
    if (isSeatBlacklisted(lCh.groupId, lCh.groupName, custId, custMobile, lCh.ticketNumber, lCh.scheme, lCh.chitId || lCh.id)) return;

    const existingIdx = merged.findIndex((mCh: any) => isSameChitEntry(mCh, lCh));
    if (existingIdx !== -1) {
      // Keep payment status PAID if local captured it and hasn't been overwritten
      if (lCh.paymentStatus === 'PAID' && merged[existingIdx].paymentStatus !== 'PAID' && !lCh.syncedToMongo) {
        merged[existingIdx] = {
          ...merged[existingIdx],
          paymentStatus: 'PAID',
          installmentsPaid: Math.max(Number(merged[existingIdx].installmentsPaid || 0), Number(lCh.installmentsPaid || 0))
        };
      }
      return;
    }

    // Not present in MongoDB:
    // If it came from MongoDB before (syncedToMongo: true), it was deleted on another browser -> do NOT resurrect!
    if (lCh.syncedToMongo === true) return;

    // Unsynced local chit (added offline or before backend fix) -> preserve and rescue to MongoDB!
    const rescued = { ...lCh, syncedToMongo: true };
    merged.push(rescued);
    if (lCh.groupId && lCh.groupId !== 'PENDING') {
      unsyncedToPush.push(rescued);
    }
  });

  if (customerLookupId && unsyncedToPush.length > 0) {
    unsyncedToPush.forEach((ch) => {
      fetchClient(`/customers/${encodeURIComponent(customerLookupId)}/chits`, {
        method: 'POST',
        body: JSON.stringify(ch)
      }).catch(() => {});
    });
  }

  return merged;
};

/**
 * Normalizes a group returned by MongoDB backend into the frontend ChitGroup shape
 */
export const normalizeBackendGroup = (bg: any) => {
  const startMonth = bg.startMonth || (bg.firstDueDate ? String(bg.firstDueDate).slice(0, 7) : undefined) || (bg.startDate ? new Date(bg.startDate).toISOString().slice(0, 7) : undefined);
  const val = Number(bg.chitValue ?? bg.value ?? 0);
  const dur = Number(bg.durationMonths ?? bg.duration ?? 20);
  const mems = Number(bg.memberCount ?? bg.members ?? 20);
  const enrolledList = Array.isArray(bg.enrolledMembers) ? bg.enrolledMembers : [];
  const filled = bg.filled !== undefined ? Number(bg.filled) : (bg.enrolledCount !== undefined ? Number(bg.enrolledCount) : enrolledList.length);
  const currentMonth = Number(bg.currentMonth ?? bg.currentCycle ?? 0);
  return {
    id: bg.groupCode || bg.id || bg._id,
    mongoId: bg._id || bg.mongoId,
    code: bg.groupCode || bg.code || bg.id,
    name: bg.groupName || bg.name || bg.groupCode || bg._id,
    type: bg.planType || bg.type || 'Mixed Schemes',
    scheme: bg.planType || bg.scheme || 'Mixed Schemes',
    value: val,
    chitValue: val,
    duration: dur,
    durationMonths: dur,
    currentMonth,
    members: mems,
    memberCount: mems,
    customerChitAmount: Number(bg.monthlyInstallment || (dur > 0 && val > 0 ? Math.round(val / dur) : 0)),
    startMonth,
    firstDueDate: bg.firstDueDate || (startMonth ? `${startMonth}-15` : undefined),
    startDate: bg.startDate,
    filled,
    enrolledCount: filled,
    remaining: bg.remaining !== undefined ? Number(bg.remaining) : Math.max(0, mems - filled),
    enrolledMembers: enrolledList,
    status: bg.status || 'Active',
    syncedToMongo: true
  };
};

/**
 * Syncs groups bidirectionally with MongoDB:
 * - Removes local groups that were previously synced to MongoDB (have mongoId/syncedToMongo) and are no longer on backend (deleted elsewhere)
 * - Uploads genuinely unsynced local-only groups to MongoDB so other browsers receive them
 */
export const syncGroupsWithBackend = (mongoGroupsRaw: any[], localGroupsRaw: any[]): any[] => {
  const mongoGroups = mongoGroupsRaw
    .filter((bg: any) => !isMockGroup(bg))
    .map(normalizeBackendGroup);

  const mongoKeySet = new Set<string>();
  mongoGroups.forEach((mg) => {
    if (mg.mongoId) mongoKeySet.add(String(mg.mongoId).toLowerCase().trim());
    if (mg.id) mongoKeySet.add(String(mg.id).toLowerCase().trim());
    if (mg.code) mongoKeySet.add(String(mg.code).toLowerCase().trim());
    if (mg.name) mongoKeySet.add(String(mg.name).toLowerCase().trim());
  });

  const merged: any[] = [...mongoGroups];
  const deletedOnBackendKeys = new Set<string>();

  localGroupsRaw.forEach((lg: any) => {
    if (isMockGroup(lg) || isDeletedGroup(lg)) return;
    const lgMongo = String(lg.mongoId || lg._id || '').toLowerCase().trim();
    const lgId = String(lg.id || lg.code || '').toLowerCase().trim();
    const lgName = String(lg.name || lg.groupName || '').toLowerCase().trim();

    const matchedInMongo = merged.find((mg) =>
      (lgMongo && mg.mongoId && String(mg.mongoId).toLowerCase().trim() === lgMongo) ||
      (lgId && (String(mg.id).toLowerCase().trim() === lgId || String(mg.code).toLowerCase().trim() === lgId)) ||
      (lgName && String(mg.name).toLowerCase().trim() === lgName)
    );

    if (matchedInMongo) {
      // Preserve missing schedule startMonth/firstDueDate metadata only; trust MongoDB authoritative occupancy & enrolledMembers
      if (!matchedInMongo.startMonth && lg.startMonth) matchedInMongo.startMonth = lg.startMonth;
      if (!matchedInMongo.firstDueDate && lg.firstDueDate) matchedInMongo.firstDueDate = lg.firstDueDate;
      return;
    }

    // If it was previously synced to MongoDB and is now missing from MongoDB, it was deleted on another browser!
    if (lg.mongoId || lg.syncedToMongo) {
      if (lgId) deletedOnBackendKeys.add(lgId);
      if (lgName) deletedOnBackendKeys.add(lgName);
      return;
    }

    // Otherwise it's a genuinely local-only group that failed/skipped backend save -> rescue to MongoDB
    const normalizedLocal = {
      ...lg,
      syncedToMongo: true
    };
    merged.push(normalizedLocal);

    fetchClient('/chit-groups', {
      method: 'POST',
      body: JSON.stringify({
        groupCode: lg.id || lg.code || lg.name,
        groupName: lg.name || lg.id,
        planType: lg.type || lg.scheme || 'Mixed Schemes',
        chitValue: Number(lg.chitValue ?? lg.value ?? 0),
        durationMonths: Number(lg.durationMonths ?? lg.duration ?? 20),
        memberCount: Number(lg.memberCount ?? lg.members ?? 20),
        monthlyInstallment: Number(lg.customerChitAmount || 0),
        startMonth: lg.startMonth,
        firstDueDate: lg.firstDueDate,
        status: lg.status || 'Active'
      })
    }).catch(() => {});
  });

  // Clean deleted groups from chitGroupMemberships so they don't get resurrected
  if (deletedOnBackendKeys.size > 0) {
    try {
      const mems = JSON.parse(localStorage.getItem('chitGroupMemberships') || '[]');
      if (Array.isArray(mems)) {
        const cleanMems = mems.filter((m: any) => {
          const mGId = String(m.groupId || '').toLowerCase().trim();
          const mGName = String(m.groupName || '').toLowerCase().trim();
          return !deletedOnBackendKeys.has(mGId) && !deletedOnBackendKeys.has(mGName);
        });
        if (cleanMems.length !== mems.length) {
          localStorage.setItem('chitGroupMemberships', JSON.stringify(cleanMems));
        }
      }
    } catch {}
  }

  return merged;
};

/**
 * Uploads any unsynced local-only customers to MongoDB so all browsers see them
 */
export const syncLocalCustomersToBackend = async (localOnlyCustomers: any[]): Promise<void> => {
  for (const lc of localOnlyCustomers) {
    if (isMockCustomer(lc) || isCustomerOrLeadDeleted(lc.id, lc.mobile || lc.phone, lc.name || lc.fullName)) continue;
    if (lc.mongoId || lc.syncedToMongo) continue;

    const cleanPhone = cleanDigits(lc.mobile || lc.phone);
    const fullName = String(lc.name || lc.fullName || '').trim();
    if (!/^[6-9]\d{9}$/.test(cleanPhone) || fullName.length < 3) continue;

    try {
      const res: any = await fetchClient('/customers', {
        method: 'POST',
        body: JSON.stringify({
          customerCode: lc.customerCode || lc.id || cleanPhone,
          fullName,
          name: fullName,
          phone: cleanPhone,
          mobile: cleanPhone,
          address: lc.address || 'Registered Subscriber',
          status: lc.status || 'ACTIVE',
          scheme: lc.scheme || 'Regular',
          interestedPlan: lc.interestedPlan || `${lc.scheme || 'Regular'} Scheme`,
          chits: Array.isArray(lc.chits) ? lc.chits : [],
          totalPaid: Number(lc.totalPaid || 0),
          pending: Number(lc.pending || 0),
          referredBy: lc.referredBy
        })
      });
      if (res?.data?._id) {
        const savedList = JSON.parse(localStorage.getItem('mockCustomers') || '[]');
        const updated = savedList.map((c: any) =>
          (c.id === lc.id || cleanDigits(c.mobile || c.phone) === cleanPhone)
            ? { ...c, mongoId: res.data._id, syncedToMongo: true }
            : c
        );
        localStorage.setItem('mockCustomers', JSON.stringify(updated));
      }
    } catch (err: any) {
      // If already exists in MongoDB (409), push any local chits to it
      if (String(err?.message || '').includes('Already registered') && Array.isArray(lc.chits) && lc.chits.length > 0) {
        for (const ch of lc.chits) {
          if (ch.groupId && ch.groupId !== 'PENDING') {
            await fetchClient(`/customers/${encodeURIComponent(cleanPhone)}/chits`, {
              method: 'POST',
              body: JSON.stringify(ch)
            }).catch(() => {});
          }
        }
      }
    }
  }
};

/**
 * Fetches global deletion tombstones from MongoDB so deletes made in one browser
 * immediately propagate to all other browsers and never resurrect.
 */
export const syncDeletedTombstonesFromBackend = async (): Promise<void> => {
  try {
    const [grpRes, custRes, subRes, payRes]: any[] = await Promise.all([
      fetchClient('/audit/deleted/CHIT_GROUP').catch(() => null),
      fetchClient('/audit/deleted/CUSTOMER').catch(() => null),
      fetchClient('/audit/deleted/CHIT_SUBSCRIPTION').catch(() => null),
      fetchClient('/audit/deleted/PAYMENT').catch(() => null),
    ]);

    const addUniqueToStorage = (key: string, items: any[]) => {
      if (!Array.isArray(items) || items.length === 0) return new Set<string>();
      try {
        const existing: string[] = JSON.parse(localStorage.getItem(key) || '[]');
        const merged = Array.from(new Set([...existing, ...items.map((x) => String(x).trim()).filter(Boolean)]));
        localStorage.setItem(key, JSON.stringify(merged));
        return new Set(merged.map((x) => x.toLowerCase()));
      } catch {
        return new Set(items.map((x) => String(x).trim().toLowerCase()));
      }
    };

    const deletedGrpSet = addUniqueToStorage('deletedGroupIds', grpRes?.data || []);
    const deletedCustSet = addUniqueToStorage('deletedCustomerIds', custRes?.data || []);
    const deletedSubSet = addUniqueToStorage('deletedChitIds', subRes?.data || []);
    const deletedPaySet = addUniqueToStorage('deletedReceiptIds', payRes?.data || []);

    // Purge any stale local groups/memberships/customers/receipts matching tombstones
    if (deletedGrpSet.size > 0 || deletedSubSet.size > 0) {
      try {
        const groups: any[] = JSON.parse(localStorage.getItem('mockChitGroups') || '[]');
        const nextGroups = groups
          .filter((g: any) => {
            const keys = [g.id, g.code, g.groupCode, g.name, g.groupName, g._id, g.mongoId]
              .filter(Boolean)
              .map((v) => String(v).trim().toLowerCase());
            return !keys.some((k) => deletedGrpSet.has(k)) && !isMockGroup(g);
          })
          .map((g: any) => {
            if (!Array.isArray(g.enrolledMembers) || deletedSubSet.size === 0) return g;
            const nextEnrolled = g.enrolledMembers.filter((m: any) => {
              const mChit = String(m.chitId || m.id || '').trim().toLowerCase();
              const mCust = String(m.customerId || '').trim().toLowerCase();
              const mP10 = normalizePhone10(m.mobile || m.phone);
              if (mChit && deletedSubSet.has(mChit)) return false;
              if (mCust && deletedCustSet.has(mCust)) return false;
              if (mP10 && deletedCustSet.has(mP10)) return false;
              return true;
            });
            return { ...g, enrolledMembers: nextEnrolled, filled: nextEnrolled.length };
          });
        localStorage.setItem('mockChitGroups', JSON.stringify(nextGroups));
      } catch {}

      try {
        const mems: any[] = JSON.parse(localStorage.getItem('chitGroupMemberships') || '[]');
        const nextMems = mems.filter((m: any) => {
          const gK1 = String(m.groupId || '').trim().toLowerCase();
          const gK2 = String(m.groupName || '').trim().toLowerCase();
          if ((gK1 && deletedGrpSet.has(gK1)) || (gK2 && deletedGrpSet.has(gK2))) return false;
          const cId = String(m.chitId || m.id || '').trim().toLowerCase();
          if (cId && deletedSubSet.has(cId)) return false;
          const custId = String(m.customerId || '').trim().toLowerCase();
          const p10 = normalizePhone10(m.mobile || m.phone);
          if ((custId && deletedCustSet.has(custId)) || (p10 && deletedCustSet.has(p10))) return false;
          return true;
        });
        localStorage.setItem('chitGroupMemberships', JSON.stringify(nextMems));
      } catch {}
    }

    if (deletedCustSet.size > 0 || deletedSubSet.size > 0) {
      try {
        const custs: any[] = JSON.parse(localStorage.getItem('mockCustomers') || '[]');
        const nextCusts = custs
          .filter((c: any) => {
            const ids = [c.id, c.customerCode, c.mongoId, c._id, normalizePhone10(c.mobile || c.phone)]
              .filter(Boolean)
              .map((v) => String(v).trim().toLowerCase());
            return !ids.some((k) => deletedCustSet.has(k));
          })
          .map((c: any) => {
            if (!Array.isArray(c.chits)) return c;
            const nextChits = c.chits.filter((ch: any) => {
              const chId = String(ch.chitId || ch.id || '').trim().toLowerCase();
              const g1 = String(ch.groupId || '').trim().toLowerCase();
              const g2 = String(ch.groupName || '').trim().toLowerCase();
              if (chId && deletedSubSet.has(chId)) return false;
              if ((g1 && deletedGrpSet.has(g1)) || (g2 && deletedGrpSet.has(g2))) return false;
              return true;
            });
            return { ...c, chits: nextChits, activeChits: nextChits.length };
          });
        localStorage.setItem('mockCustomers', JSON.stringify(nextCusts));
      } catch {}
    }

    if (deletedPaySet.size > 0 || deletedSubSet.size > 0 || deletedCustSet.size > 0 || deletedGrpSet.size > 0) {
      try {
        const ledger: any[] = JSON.parse(localStorage.getItem('ledgerTransactions') || '[]');
        const nextLedger = ledger.filter((t: any) => {
          const tId = String(t.id || t.receiptNo || '').trim().toLowerCase();
          if (tId && deletedPaySet.has(tId)) return false;
          const tChit = String(t.chitId || '').trim().toLowerCase();
          if (tChit && deletedSubSet.has(tChit)) return false;
          if (isCustomerOrLeadDeleted(t.customerId, t.mobileNumber, t.customerName)) return false;
          if (isGroupDeleted(t.groupId, t.chitGroup || t.groupName)) return false;
          return true;
        });
        if (nextLedger.length !== ledger.length) {
          localStorage.setItem('ledgerTransactions', JSON.stringify(nextLedger));
        }
      } catch {}
    }
  } catch {}
};

/**
 * Bidirectionally syncs active receipts/payments between MongoDB (/receipts) and localStorage.ledgerTransactions
 * so every browser displays identical collection amounts, dues, and paid statuses.
 */
export const syncReceiptsWithBackend = async (): Promise<any[]> => {
  try {
    const res: any = await fetchClient('/receipts');
    if (!res || !Array.isArray(res.data)) {
      return JSON.parse(localStorage.getItem('ledgerTransactions') || '[]');
    }

    const deletedReceipts = new Set<string>(
      (JSON.parse(localStorage.getItem('deletedReceiptIds') || '[]') as any[]).map((x) => String(x).trim().toLowerCase())
    );
    const deletedChits = new Set<string>(
      (JSON.parse(localStorage.getItem('deletedChitIds') || '[]') as any[]).map((x) => String(x).trim().toLowerCase())
    );

    const backendReceipts: any[] = res.data;
    const localLedger: any[] = JSON.parse(localStorage.getItem('ledgerTransactions') || '[]');
    const txnMap = new Map<string, any>();

    // Preserve DEBIT entries and check local unsynced CREDIT entries
    backendReceipts.forEach((r: any) => {
      const rNum = String(r.receiptNumber || r._id || '').trim();
      if (!rNum || r.status === 'CANCELLED') return;
      if (deletedReceipts.has(rNum.toLowerCase())) return;
      const rChit = String(r.chitId || '').trim();
      if (rChit && deletedChits.has(rChit.toLowerCase())) return;
      if (isCustomerOrLeadDeleted(r.customerId, '', r.customerName)) return;
      if (isGroupDeleted(r.chitGroupId, r.groupName)) return;

      const existingLocal = localLedger.find((t: any) => String(t.id || t.receiptNo || '').trim().toLowerCase() === rNum.toLowerCase());
      const mNum = Number(r.monthNumber || existingLocal?.monthNumber || existingLocal?.month || 1);
      const localMNum = Number(existingLocal?.monthNumber || existingLocal?.month || 0);
      const hasMonthChanged = Boolean(r.monthNumber && existingLocal && localMNum && localMNum !== mNum);
      const resolvedDesc = existingLocal?.description
        ? (hasMonthChanged
          ? String(existingLocal.description).replace(/Month\s+\d+/i, `Month ${mNum}`)
          : existingLocal.description)
        : `Month ${mNum} Installment Payment (${r.paymentMethod || 'Cash'})`;

      txnMap.set(rNum.toLowerCase(), {
        ...(existingLocal || {}),
        id: rNum,
        receiptNo: rNum,
        mongoId: r._id,
        syncedToMongo: true,
        date: r.receiptDate || r.createdAt || existingLocal?.date || new Date().toISOString(),
        type: 'CREDIT',
        category: 'INSTALLMENT',
        amount: Number(r.amount || 0),
        customerId: r.customerId || existingLocal?.customerId || '',
        customerName: r.customerName || existingLocal?.customerName || 'Customer',
        mobileNumber: existingLocal?.mobileNumber || r.customerId || '',
        groupId: r.chitGroupId || r.groupName || existingLocal?.groupId || '',
        chitGroup: r.groupName || r.chitGroupId || existingLocal?.chitGroup || '',
        groupName: r.groupName || r.chitGroupId || existingLocal?.groupName || '',
        chitId: r.chitId || existingLocal?.chitId,
        ticketNumber: r.ticketNumber || existingLocal?.ticketNumber || '',
        scheme: r.scheme || existingLocal?.scheme,
        month: mNum,
        monthNumber: mNum,
        paymentMode: r.paymentMethod || existingLocal?.paymentMode || 'Cash',
        referenceNo: r.referenceNo !== undefined ? r.referenceNo : (existingLocal?.referenceNo || ''),
        reference: existingLocal?.reference || `${r.customerId || ''} / ${r.groupName || r.chitGroupId || ''}${r.ticketNumber ? ` (Ticket #${String(r.ticketNumber).replace(/^#+/, '')} · Month ${mNum})` : ''}`,
        description: resolvedDesc,
        status: 'VERIFIED',
      });
    });

    const unsyncedCredits: any[] = [];
    localLedger.forEach((t: any) => {
      const tId = String(t.id || t.receiptNo || '').trim();
      const key = tId.toLowerCase();
      const tChit = String(t.chitId || '').trim().toLowerCase();
      if (tId && deletedReceipts.has(key)) return;
      if (tChit && deletedChits.has(tChit)) return;
      if (isCustomerOrLeadDeleted(t.customerId, t.mobileNumber, t.customerName)) return;
      if (isGroupDeleted(t.groupId, t.chitGroup || t.groupName)) return;

      if (t.type === 'DEBIT') {
        txnMap.set(`debit_${key || Math.random()}`, t);
        return;
      }

      if (key && txnMap.has(key)) return;
      // If previously synced to MongoDB but no longer present, it was deleted/cancelled on another browser
      if (t.syncedToMongo) return;

      if (tId) {
        const syncedCopy = { ...t, syncedToMongo: true };
        txnMap.set(key, syncedCopy);
        if (t.type === 'CREDIT' || t.category === 'INSTALLMENT') {
          unsyncedCredits.push(syncedCopy);
        }
      }
    });

    if (unsyncedCredits.length > 0) {
      unsyncedCredits.forEach((tx) => {
        fetchClient('/receipts', {
          method: 'POST',
          body: JSON.stringify({
            receiptNo: tx.id || tx.receiptNo,
            customerId: tx.customerId,
            customerName: tx.customerName,
            chitGroup: tx.groupId || tx.chitGroup || tx.groupName,
            groupName: tx.chitGroup || tx.groupName || tx.groupId,
            chitId: isRealChitId(tx.chitId, tx.customerId, tx.mobileNumber) ? tx.chitId : undefined,
            ticketNumber: tx.ticketNumber ? String(tx.ticketNumber) : undefined,
            scheme: tx.scheme,
            monthNumber: String(tx.monthNumber || tx.month || 1),
            amount: Number(tx.amount || 0),
            paymentMode: tx.paymentMode || 'Cash',
            referenceNo: tx.referenceNo || tx.id,
            receiptDate: tx.date,
            skipCustomerUpdate: true,
          }),
        }).catch(() => {});
      });
    }

    const finalLedger = Array.from(txnMap.values()).sort(
      (a: any, b: any) => new Date(b.date || 0).getTime() - new Date(a.date || 0).getTime()
    );
    localStorage.setItem('ledgerTransactions', JSON.stringify(finalLedger));
    window.dispatchEvent(new Event('ledgerSync'));
    return finalLedger;
  } catch {
    return [];
  }
};
