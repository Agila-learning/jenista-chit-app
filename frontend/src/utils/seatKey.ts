import { cleanDigits, isSameTicket } from './cascadeDelete';
import { fetchClient } from '../api/client';

export const normalizePhone10 = (phone: any): string => {
  const digits = String(phone || '').replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : digits;
};

/**
 * Returns true only if the candidate ID is a genuine unique Chit Subscription ID
 * rather than a customer phone number, customer code, placeholder, or legacy MEM- prefix.
 */
export const isRealChitId = (candidateId: any, customerId?: any, phone?: any): boolean => {
  const s = String(candidateId || '').trim();
  if (!s) return false;
  if (s.startsWith('MEM-')) return false;
  if (/^\+?\d{10,13}$/.test(s)) return false;
  const cId = String(customerId || '').trim();
  if (cId && s === cId) return false;
  const p10 = normalizePhone10(phone);
  const s10 = normalizePhone10(s);
  if (p10 && s10 && p10 === s10 && /^\d+$/.test(s.replace(/\D/g, '')) && s.replace(/\D/g, '').length >= 10) {
    return false;
  }
  return true;
};

export const normalizeTicketKey = (ticket: any): string => {
  const raw = String(ticket || '1').replace(/^#+/, '').trim();
  const digitsOnly = raw.replace(/[^0-9]/g, '').replace(/^0+/, '');
  return digitsOnly || raw.toLowerCase() || '1';
};

export const collectTakenTicketKeysForGroup = (
  groupId?: string,
  groupName?: string,
  extraEntries: any[] = []
): Set<string> => {
  const gId = String(groupId || '').trim().toLowerCase();
  const gName = String(groupName || '').trim().toLowerCase();
  const matchesGroup = (itemGrpId?: any, itemGrpName?: any) => {
    const a = String(itemGrpId || '').trim().toLowerCase();
    const b = String(itemGrpName || '').trim().toLowerCase();
    return Boolean(
      (gId && (a === gId || b === gId)) ||
      (gName && (b === gName || a === gName))
    );
  };

  const taken = new Set<string>();
  const recordTicket = (rawTicket: any) => {
    if (rawTicket === undefined || rawTicket === null || String(rawTicket).trim() === '') return;
    taken.add(normalizeTicketKey(rawTicket));
  };

  extraEntries.forEach((entry: any) => recordTicket(entry?.ticketNumber ?? entry));

  try {
    const groups = JSON.parse(localStorage.getItem('mockChitGroups') || '[]');
    if (Array.isArray(groups)) {
      groups.forEach((g: any) => {
        if (matchesGroup(g.id || g.code, g.name || g.groupName) && Array.isArray(g.enrolledMembers)) {
          g.enrolledMembers.forEach((m: any) => recordTicket(m?.ticketNumber));
        }
      });
    }
  } catch {}

  try {
    const memberships = JSON.parse(localStorage.getItem('chitGroupMemberships') || '[]');
    if (Array.isArray(memberships)) {
      memberships.forEach((m: any) => {
        if (matchesGroup(m.groupId, m.groupName)) {
          recordTicket(m.ticketNumber);
        }
      });
    }
  } catch {}

  try {
    const customers = JSON.parse(localStorage.getItem('mockCustomers') || '[]');
    if (Array.isArray(customers)) {
      customers.forEach((c: any) => {
        if (Array.isArray(c.chits)) {
          c.chits.forEach((ch: any) => {
            if (matchesGroup(ch.groupId, ch.groupName)) {
              recordTicket(ch.ticketNumber);
            }
          });
        }
      });
    }
  } catch {}

  return taken;
};

export const isTicketAllocatedInGroup = (
  ticketNumber: any,
  groupId?: string,
  groupName?: string,
  extraEntries: any[] = []
): boolean => {
  const key = normalizeTicketKey(ticketNumber);
  if (!key) return false;
  const taken = collectTakenTicketKeysForGroup(groupId, groupName, extraEntries);
  return taken.has(key);
};

export const getNextAvailableTicketForGroup = (
  groupId?: string,
  groupName?: string,
  extraEntries: any[] = [],
  options?: { padZero?: boolean }
): string => {
  const taken = collectTakenTicketKeysForGroup(groupId, groupName, extraEntries);
  let candidate = 1;
  while (taken.has(String(candidate))) {
    candidate++;
  }
  return options?.padZero ? `#${String(candidate).padStart(2, '0')}` : String(candidate);
};

export const buildSeatCompositeKey = (
  customerIdOrPhone: any,
  ticketNumber: any,
  scheme?: any,
  groupId?: any
): string => {
  const p10 = normalizePhone10(customerIdOrPhone);
  const custKey = (p10 && p10.length >= 10) ? p10 : String(customerIdOrPhone || 'CUST').trim().toLowerCase();
  const tKey = normalizeTicketKey(ticketNumber);
  const sKey = String(scheme || 'regular').trim().toLowerCase();
  const gKey = groupId ? `${String(groupId).trim().toLowerCase()}::` : '';
  return `${gKey}${custKey}::t${tKey}::${sKey}`;
};

export interface SeatMatchOpts {
  chitId?: string;
  customerId?: string;
  customerIds?: string[];
  phone?: string;
  groupId?: string;
  groupName?: string;
  ticketNumber?: string | number;
  scheme?: string;
}

/**
 * Strict per-chit transaction matcher used across Dashboard, Group Detail, Profile, and Schedule views.
 * Guarantees that updating or deleting a payment for one chit NEVER affects another chit of the same customer.
 */
export const doesTxnMatchSeat = (txn: any, opts: SeatMatchOpts): boolean => {
  if (!txn) return false;

  const targetPhone10 = normalizePhone10(opts.phone);
  const txnPhone10 = normalizePhone10(txn.mobileNumber || txn.mobile || txn.phone);
  const idSet = new Set(
    [opts.customerId, ...(opts.customerIds || [])]
      .filter(Boolean)
      .map((v) => String(v).trim().toLowerCase())
  );

  const txnCustId = String(txn.customerId || '').trim().toLowerCase();
  const ref = String(txn.reference || '').toLowerCase();
  const desc = String(txn.description || '').toLowerCase();

  let matchesCust = false;
  if (txnCustId && idSet.has(txnCustId)) matchesCust = true;
  if (!matchesCust && targetPhone10 && txnPhone10 && targetPhone10 === txnPhone10) matchesCust = true;
  if (!matchesCust && targetPhone10 && (ref.includes(targetPhone10) || desc.includes(targetPhone10))) matchesCust = true;
  if (!matchesCust) {
    for (const cid of idSet) {
      if (cid.length >= 4 && (ref.includes(cid) || desc.includes(cid))) {
        matchesCust = true;
        break;
      }
    }
  }
  if (!matchesCust) return false;

  // Group check
  const gId = String(opts.groupId || '').trim().toLowerCase();
  const gName = String(opts.groupName || '').trim().toLowerCase();
  const txnGId = String(txn.groupId || '').trim().toLowerCase();
  const txnGName = String(txn.chitGroup || txn.groupName || '').trim().toLowerCase();
  if (gId || gName) {
    const matchesGroup =
      (gId && (txnGId === gId || txnGName === gId || ref.includes(gId) || desc.includes(gId))) ||
      (gName && (txnGId === gName || txnGName === gName || ref.includes(gName) || desc.includes(gName)));
    if (!matchesGroup) return false;
  }

  // Primary isolation key: Real Chit ID
  const seatHasRealChitId = isRealChitId(opts.chitId, opts.customerId, opts.phone);
  const txnHasRealChitId = isRealChitId(txn.chitId, opts.customerId, opts.phone);

  if (seatHasRealChitId && txnHasRealChitId) {
    return String(txn.chitId).trim() === String(opts.chitId).trim();
  }

  // Fallback isolation for legacy transactions missing chitId: require exact ticket AND scheme match
  const seatTick = String(opts.ticketNumber || '').replace(/^#+/, '').trim();
  const txnTickRaw = txn.ticketNumber ? String(txn.ticketNumber).replace(/^#+/, '').trim() : '';
  const refTickMatch = !txnTickRaw ? ref.match(/ticket\s*#+([^\s·)]+)|#(\d+)/i) : null;
  const txnTick = txnTickRaw || (refTickMatch ? (refTickMatch[1] || refTickMatch[2] || '').trim() : '');

  if (seatTick && txnTick) {
    if (!isSameTicket(txnTick, seatTick)) return false;
  } else if (txnHasRealChitId && seatTick && !seatHasRealChitId) {
    // If txn belongs to a specific chitId but seat has none, still check embedded ticket in chitId if possible
    const idTickMatch = String(txn.chitId).match(/-T(\d+)-/i);
    if (idTickMatch && !isSameTicket(idTickMatch[1], seatTick)) return false;
  } else if (seatTick && !txnTick && !txnHasRealChitId) {
    // Un-tagged legacy payment with no ticket & no chitId should not bleed across multiple seats if ticket is known
    return false;
  }

  if (opts.scheme && txn.scheme) {
    const s1 = String(opts.scheme).trim().toLowerCase();
    const s2 = String(txn.scheme).trim().toLowerCase();
    if (s1 && s2 && s1 !== s2) return false;
  }

  return true;
};

export const normalizeCustomerDigits = (v: any): string => cleanDigits(v);

/**
 * Removes all local & backend payment transactions/receipts linked strictly to a deleted chit seat,
 * so deleted customer enrollments never leave stale paid amounts on group or KPI totals.
 */
export const purgePaymentsForSeat = (
  opts: SeatMatchOpts & { knownPaidAmount?: number }
): { removedCount: number; removedAmount: number } => {
  let removedCount = 0;
  let removedAmount = 0;
  const cancelledReceiptIds = new Set<string>();

  try {
    const ledger: any[] = JSON.parse(localStorage.getItem('ledgerTransactions') || '[]');
    if (Array.isArray(ledger)) {
      const kept = ledger.filter((t: any) => {
        if (doesTxnMatchSeat(t, opts)) {
          removedCount++;
          if (t.type === 'CREDIT' || t.category === 'INSTALLMENT') {
            removedAmount += Number(t.amount) || 0;
          }
          const recId = String(t.receiptNo || t.id || '').trim();
          if (recId) cancelledReceiptIds.add(recId);
          return false;
        }
        return true;
      });
      if (kept.length !== ledger.length) {
        localStorage.setItem('ledgerTransactions', JSON.stringify(kept));
      }
    }
  } catch {}

  try {
    const staffReceipts: any[] = JSON.parse(localStorage.getItem('staffReceipts') || '[]');
    if (Array.isArray(staffReceipts)) {
      const keptReceipts = staffReceipts.filter((r: any) => {
        const mapped = {
          ...r,
          chitGroup: r.chitGroup || r.groupName,
          customerId: r.customerId,
          mobileNumber: r.mobileNumber || r.mobile,
        };
        if (doesTxnMatchSeat(mapped, opts)) {
          const recId = String(r.receiptNo || r.id || '').trim();
          if (recId) cancelledReceiptIds.add(recId);
          return false;
        }
        return true;
      });
      if (keptReceipts.length !== staffReceipts.length) {
        localStorage.setItem('staffReceipts', JSON.stringify(keptReceipts));
      }
    }
  } catch {}

  if (cancelledReceiptIds.size > 0) {
    try {
      const existingDel: string[] = JSON.parse(localStorage.getItem('deletedReceiptIds') || '[]');
      const nextDel = Array.from(new Set([...existingDel, ...Array.from(cancelledReceiptIds)]));
      localStorage.setItem('deletedReceiptIds', JSON.stringify(nextDel));
    } catch {}

    cancelledReceiptIds.forEach((recId) => {
      fetchClient(`/receipts/${encodeURIComponent(recId)}?skipCustomerUpdate=true`, {
        method: 'DELETE',
      }).catch(() => {});
    });
  }

  // Adjust customer totalPaid by removedAmount (or knownPaidAmount if ledger was empty)
  const deductAmount = Math.max(removedAmount, Number(opts.knownPaidAmount || 0));
  if (deductAmount > 0 && (opts.customerId || opts.phone)) {
    try {
      const custs: any[] = JSON.parse(localStorage.getItem('mockCustomers') || '[]');
      const p10 = normalizePhone10(opts.phone);
      const idSet = new Set(
        [opts.customerId, ...(opts.customerIds || [])].filter(Boolean).map((x) => String(x))
      );
      let changed = false;
      const updatedCusts = custs.map((c: any) => {
        const cP10 = normalizePhone10(c.mobile || c.phone);
        const matches =
          idSet.has(String(c.id)) ||
          idSet.has(String(c.customerCode)) ||
          idSet.has(String(c.mongoId)) ||
          (p10 && cP10 === p10);
        if (matches) {
          changed = true;
          return {
            ...c,
            totalPaid: Math.max(0, (Number(c.totalPaid) || 0) - deductAmount),
          };
        }
        return c;
      });
      if (changed) {
        localStorage.setItem('mockCustomers', JSON.stringify(updatedCusts));
      }
    } catch {}
  }

  return { removedCount, removedAmount: deductAmount };
};
