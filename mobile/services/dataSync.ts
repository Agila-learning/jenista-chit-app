import { secureStorage } from './storage';
import { Customer, ChitGroup, PaymentRequest, LedgerTransaction } from '../types';
import { isMockCustomer, isMockGroup } from './cleanMockData';
import {
  cascadeDeleteCustomerMobile,
  cascadeDeleteGroupMobile,
  cascadeDeletePaymentRequestMobile,
  cascadeDeleteWithdrawalRequestMobile,
  cascadeDeleteLeadMobile,
  isGroupDeleted,
  isCustomerOrLeadDeleted,
  getDeletedCustomerIds,
  getDeletedGroupIds,
  unblacklistCustomer,
  inMemoryDeletedCustomerIds,
  inMemoryDeletedGroupIds,
} from './cascadeDeleteMobile';

/**
 * DataSyncManager:
 * Synchronizes and unifies live backend MongoDB records with persistent mobile storage,
 * reproducing the exact state used by the Web Application (Customers, Active Chits, Groups,
 * Ledger entries, Payment Requests, and Bank Accounts).
 */

import { Platform } from 'react-native';

const envPort = process.env.PORT || process.env.EXPO_PUBLIC_BACKEND_PORT || '3000';
const PROD_API_URL = 'https://jenista-chit-app.onrender.com/api/v1';
const customEnvUrl = process.env.EXPO_PUBLIC_API_URL;
const LOCAL_DEV_IP = '192.168.1.39';

let cachedBaseUrl: string | null = null;

const fetchWithTimeout = async (url: string, options: RequestInit = {}, timeoutMs = 20000): Promise<Response> => {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(id);
  }
};

/**
 * Normalizes group names (stripping punctuation, spaces, and hyphens)
 * to safely merge identical groups like "JJ F 2 T" and "JJ-F-2-T".
 */
export const normalizeGroupName = (name?: string): string => {
  if (!name) return '';
  return String(name)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .trim();
};

/**
 * Accurately detects chit scheme type ('Fixed', 'Regular', 'Auction')
 * from group/plan type and naming conventions.
 */
export const getGroupSchemeType = (group: any): 'Fixed' | 'Regular' | 'Auction' => {
  const gType = String(group?.type || group?.planType || group?.scheme || '').toUpperCase();
  const gName = String(group?.name || group?.groupName || group?.id || '').toUpperCase();

  if (gType.includes('FIX') || gName.includes('FIX') || gName.includes(' F ') || gName.includes('-F-')) {
    return 'Fixed';
  }
  if (gType.includes('AUC') || gName.includes('AUC') || gName.includes(' A ') || gName.includes('-A-')) {
    return 'Auction';
  }
  return 'Regular';
};

/**
 * Unified customer scheme matching function used across Dashboard KPI cards,
 * Customer Directory, and Chit Groups to guarantee 100% synchronized counts.
 */
export const customerBelongsToScheme = (
  c: any,
  scheme: 'ALL' | 'FIXED' | 'REGULAR' | 'AUCTION'
): boolean => {
  if (scheme === 'ALL') return true;

  // 1. Check in enrolled chits
  if (Array.isArray(c.chits) && c.chits.length > 0) {
    const hasMatch = c.chits.some((ch: any) => {
      const sch = String(ch.scheme || ch.type || ch.groupType || ch.plan || '').toUpperCase();
      const gName = String(ch.groupName || ch.groupId || '').toUpperCase();

      if (scheme === 'FIXED') {
        return sch.includes('FIX') || gName.includes('FIX') || gName.includes(' F ') || gName.includes('-F-');
      }
      if (scheme === 'AUCTION') {
        return sch.includes('AUC') || gName.includes('AUC') || gName.includes(' A ') || gName.includes('-A-');
      }
      if (scheme === 'REGULAR') {
        return (
          sch.includes('REG') ||
          gName.includes('REG') ||
          gName.includes(' R ') ||
          gName.includes('-R-') ||
          (!sch.includes('FIX') && !sch.includes('AUC') && !gName.includes('FIX') && !gName.includes('AUC'))
        );
      }
      return false;
    });
    if (hasMatch) return true;
  }

  // 2. Check direct scheme or interestedPlan on customer profile
  const direct = String(c.scheme || c.interestedPlan || c.plan || '').toUpperCase();
  if (direct) {
    if (scheme === 'FIXED') return direct.includes('FIX');
    if (scheme === 'AUCTION') return direct.includes('AUC');
    if (scheme === 'REGULAR') return direct.includes('REG') || (!direct.includes('FIX') && !direct.includes('AUC'));
  }

  return false;
};

export const getActiveBaseUrl = async (): Promise<string> => {
  const isPrivateUrl = (u?: string) => Boolean(u && /^(https?:\/\/)?(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.|127\.0\.|localhost)/i.test(u));

  // 1. User manual override (migrate away from deprecated jenista-chits.onrender.com host)
  try {
    const custom = await secureStorage.getItem('custom_api_base_url');
    if (custom && custom.trim().startsWith('http') && !custom.includes('jenista-chits.onrender.com')) {
      cachedBaseUrl = custom.trim();
      return cachedBaseUrl;
    }
  } catch {}

  // 2. If running on Web preview, match web client endpoint rules
  if (Platform.OS === 'web') {
    const isLocalHost = typeof window !== 'undefined' && window.location?.hostname === 'localhost';
    if (isLocalHost) {
      return `http://localhost:${envPort}/api/v1`;
    }
    return (!isPrivateUrl(customEnvUrl) && customEnvUrl ? customEnvUrl : PROD_API_URL).replace('jenista-chits.onrender.com', 'jenista-chit-app.onrender.com');
  }

  if (cachedBaseUrl) {
    return cachedBaseUrl;
  }

  // 3. In standalone release APKs, use the authoritative production cloud backend directly
  const isReleaseApk = typeof __DEV__ !== 'undefined' ? !__DEV__ : false;
  if (isReleaseApk) {
    const resolvedProd = !isPrivateUrl(customEnvUrl) && customEnvUrl && !customEnvUrl.includes('jenista-chits.onrender.com')
      ? customEnvUrl
      : PROD_API_URL;
    cachedBaseUrl = resolvedProd;
    return resolvedProd;
  }

  // 4. For Expo Go / development devices, prefer live production/configured URL so mobile & web share exact DB
  const candidates = [
    !isPrivateUrl(customEnvUrl) && customEnvUrl && !customEnvUrl.includes('jenista-chits.onrender.com') ? customEnvUrl : undefined,
    PROD_API_URL,
    `http://${LOCAL_DEV_IP}:${envPort}/api/v1`,
    `http://10.0.2.2:${envPort}/api/v1`,
    `http://localhost:${envPort}/api/v1`,
  ].filter(Boolean) as string[];

  const uniqueCandidates = Array.from(new Set(candidates));

  for (const candidate of uniqueCandidates) {
    try {
      const controller = new AbortController();
      const waitMs = candidate.includes('jenista-chit-app.onrender.com') ? 15000 : 1500;
      const timeout = setTimeout(() => controller.abort(), waitMs);
      const healthUrl = `${candidate.replace(/\/api\/v1\/?$/, '')}/health`;
      const res = await fetch(healthUrl, {
        signal: controller.signal,
      }).catch(() => null);
      clearTimeout(timeout);
      if (res && res.status === 200) {
        cachedBaseUrl = candidate;
        return candidate;
      }
    } catch {}
  }

  cachedBaseUrl = PROD_API_URL;
  return cachedBaseUrl;
};

// Initial Seed Data matching the Web App when backend collections are being initialized
const DEFAULT_COMPANY_BANKS = [
  {
    id: 'BANK-001',
    bankName: 'HDFC Bank',
    accountHolderName: 'Jenista Chits Pvt Ltd',
    accountNumber: '50200084729104',
    ifscCode: 'HDFC0000123',
    branch: 'Thoothukudi Branch',
    accountType: 'CURRENT',
    upiId: 'jenistachits@hdfcbank',
    isDefault: true,
    status: 'ACTIVE',
    totalReceived: 0,
    transactionsCount: 0,
  },
  {
    id: 'BANK-002',
    bankName: 'ICICI Bank',
    accountHolderName: 'Jenista Chits Pvt Ltd',
    accountNumber: '001105023948',
    ifscCode: 'ICIC0000011',
    branch: 'Hosur Branch',
    accountType: 'CURRENT',
    upiId: 'jenistachits@icici',
    isDefault: false,
    status: 'ACTIVE',
    totalReceived: 0,
    transactionsCount: 0,
  },
  {
    id: 'BANK-003',
    bankName: 'State Bank of India',
    accountHolderName: 'Jenista Chits Pvt Ltd',
    accountNumber: '39482019384',
    ifscCode: 'SBIN0001234',
    branch: 'Pudukkottai Branch',
    accountType: 'CURRENT',
    upiId: 'jenistachits@sbi',
    isDefault: false,
    status: 'ACTIVE',
    totalReceived: 0,
    transactionsCount: 0,
  },
];

const SYNC_CACHE_TTL_MS = 30000;
const syncMemoryCache: Record<string, { data: any; ts: number }> = {};
const syncInFlight: Record<string, Promise<any> | undefined> = {};

const clearDataSyncCaches = (keys?: string[]) => {
  if (!keys) {
    Object.keys(syncMemoryCache).forEach((k) => delete syncMemoryCache[k]);
    return;
  }
  keys.forEach((k) => delete syncMemoryCache[k]);
};

const withSyncCache = <T>(key: string, forceRefresh: boolean, loader: () => Promise<T>): Promise<T> => {
  const now = Date.now();
  if (!forceRefresh) {
    const cached = syncMemoryCache[key];
    if (cached && now - cached.ts < SYNC_CACHE_TTL_MS) {
      return Promise.resolve(cached.data as T);
    }
    const pending = syncInFlight[key];
    if (pending) return pending as Promise<T>;
  }
  const req = loader()
    .then((res) => {
      syncMemoryCache[key] = { data: res, ts: Date.now() };
      return res;
    })
    .finally(() => {
      delete syncInFlight[key];
    });
  syncInFlight[key] = req;
  return req;
};

export const DataSyncManager = {
  clearCache(keys?: string[]) {
    clearDataSyncCaches(keys);
  },

  /**
   * Sync all customers from MongoDB + local persistent cache
   */
  async getCustomers(forceRefresh = false): Promise<Customer[]> {
    return withSyncCache('customers', forceRefresh, async () => {
    let mongoCustomers: any[] = [];
    let mongoFetchOk = false;
    try {
      const baseUrl = await getActiveBaseUrl();
      const res = await fetchWithTimeout(
        `${baseUrl}/customers`,
        { headers: { 'Cache-Control': 'no-cache', Pragma: 'no-cache' } },
        20000
      );
      if (res.ok) {
        const json = await res.json();
        if (json && Array.isArray(json.data)) {
          mongoCustomers = json.data;
          mongoFetchOk = true;
        }
      }
    } catch (e) {
      console.warn('Backend fetch customers failed, loading from local cache:', e);
    }

    const rawSources = [
      await secureStorage.getItem('mockCustomers'),
      await secureStorage.getItem('synced_customers'),
    ];
    const localSavedMap = new Map<string, any>();
    for (const src of rawSources) {
      if (src) {
        try {
          const list = JSON.parse(src);
          if (Array.isArray(list)) {
            list.forEach((item) => {
              const k = (item.id || item.customerCode || item.mongoId || item._id || '').toLowerCase().trim();
              if (k && !localSavedMap.has(k)) {
                localSavedMap.set(k, item);
              }
            });
          }
        } catch {}
      }
    }
    const localSaved = Array.from(localSavedMap.values());

    // Map MongoDB records
    const mappedMongo: Customer[] = mongoCustomers.map((c) => {
      const cPhone = String(c.phone || c.mobile || '').replace(/\D/g, '');
      const existing = localSaved.find((l) => {
        const lPhone = String(l.phone || l.mobile || '').replace(/\D/g, '');
        return l.id === (c.customerCode || c._id) || l.mongoId === c._id || (cPhone && lPhone && cPhone === lPhone);
      });
      const mongoChits = Array.isArray(c.chits) ? c.chits.map((ch: any) => ({ ...ch, syncedToMongo: true })) : [];
      const chits = mongoFetchOk
        ? mongoChits
        : (() => {
            const localChits = Array.isArray(existing?.chits) ? existing.chits : [];
            const merged = [...mongoChits];
            localChits.forEach((lCh: any) => {
              if (lCh.syncedToMongo) return;
              const dup = merged.some((mCh: any) =>
                (lCh.id && mCh.id && String(lCh.id) === String(mCh.id)) ||
                (lCh.groupId && mCh.groupId === lCh.groupId && String(lCh.ticketNumber || '') === String(mCh.ticketNumber || ''))
              );
              if (!dup) merged.push(lCh);
            });
            return merged;
          })();

      // Calculate total paid & pending from actual chits
      const chitPendingTotal = chits.reduce((acc: number, ch: any) => {
        const p = Number(ch.pending || ch.dueAmount || 0);
        if (p > 0) return acc + p;
        if (String(ch.paymentStatus || '').toUpperCase() === 'DUE') {
          return acc + Number(ch.monthlyInstallment || ch.installmentAmount || 0);
        }
        return acc;
      }, 0);

      const chitPaidTotal = chits.reduce((acc: number, ch: any) => {
        const p = Number(ch.totalPaid || ch.paidAmount || 0);
        if (p > 0) return acc + p;
        if (String(ch.paymentStatus || '').toUpperCase() === 'PAID') {
          return acc + Number(ch.monthlyInstallment || 0);
        }
        return acc;
      }, 0);

      const totalPaid = Math.max(Number(c.totalPaid || 0), Number(existing?.totalPaid || 0), chitPaidTotal);
      const pending = Math.max(Number(c.pending || 0), Number(existing?.pending || 0), chitPendingTotal);

        const rawSch = String(c.scheme || chits[0]?.scheme || existing?.scheme || c.interestedPlan || existing?.interestedPlan || 'Regular').toUpperCase();
        const resolvedScheme: 'Regular' | 'Fixed' | 'Auction' = rawSch.includes('FIX') ? 'Fixed' : rawSch.includes('AUC') ? 'Auction' : 'Regular';
        const resolvedPlan = c.interestedPlan || chits[0]?.groupName || existing?.interestedPlan || `${resolvedScheme} Scheme`;

        return {
          id: c.customerCode || c._id,
          mongoId: c._id,
          name: c.fullName || c.name || 'Member',
          fullName: c.fullName || c.name,
          phone: c.phone || c.mobile || '',
          mobile: c.phone || c.mobile || '',
          aadhar: c.aadhar || existing?.aadhar || '—',
          pan: c.pan || existing?.pan || '—',
          address: c.address || existing?.address || '',
          branch: c.branchId?.branchName || c.branch || 'Head Office',
          pending: Number(pending),
          totalPaid: Number(totalPaid),
          activeChits: chits.length,
          scheme: resolvedScheme,
          interestedPlan: resolvedPlan,
          chits,
          status: c.status || 'ACTIVE',
        };
    });

    // When backend MongoDB responds cleanly, treat it as the authoritative customer list (mirroring web app 1:1)
    const unmergedLocal = mongoFetchOk
      ? []
      : localSaved.filter((loc) => {
          const locPhone = String(loc.phone || loc.mobile || '').replace(/\D/g, '');
          return !mappedMongo.some((m) =>
            m.id === loc.id ||
            (loc.mongoId && m.mongoId === loc.mongoId) ||
            (locPhone && String(m.phone || m.mobile || '').replace(/\D/g, '') === locPhone)
          );
        });

    const deletedCustomerIds = await getDeletedCustomerIds();
    const cleanDigits = (p?: string) => (p || '').replace(/\D/g, '');

    const isRecordDeleted = (c: any): boolean => {
      if (isMockCustomer(c)) return true;
      const cId = String(c.id || c.customerCode || '').toLowerCase().trim();
      const cMongo = String(c.mongoId || c._id || '').toLowerCase().trim();
      const cPhone = cleanDigits(c.phone || c.mobile);
      const cName = String(c.name || c.fullName || '').toLowerCase().trim();

      if (cId && deletedCustomerIds.has(cId)) return true;
      if (cMongo && deletedCustomerIds.has(cMongo)) return true;
      if (cPhone && deletedCustomerIds.has(cPhone)) return true;
      if (cName && deletedCustomerIds.has(cName)) return true;
      return false;
    };

    const merged = [...mappedMongo, ...unmergedLocal]
      .filter((c) => !isRecordDeleted(c))
      .map((c) => ({
        ...c,
        chits: Array.isArray(c.chits) ? c.chits.filter((ch: any) => !isMockGroup(ch)) : [],
      }));

    await secureStorage.setItem('synced_customers', JSON.stringify(merged));
    await secureStorage.setItem('mockCustomers', JSON.stringify(merged));
    return merged;
    });
  },

  /**
   * Save or register new customer across backend and persistent mobile cache
   */
  async saveCustomer(customerData: Partial<Customer>): Promise<Customer> {
    clearDataSyncCaches(['customers', 'groups']);
    // Un-blacklist this customer if previously deleted
    await unblacklistCustomer(
      customerData.id,
      customerData.phone || customerData.mobile,
      customerData.name || customerData.fullName
    );

    let mongoSaved: any = null;
    try {
      const baseUrl = await getActiveBaseUrl();
      const res = await fetch(`${baseUrl}/customers`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(customerData),
      });
      if (res.ok) {
        const json = await res.json();
        mongoSaved = json.data;
      }
    } catch (e) {
      console.warn('Backend save customer error:', e);
    }

    const newCustomer: Customer = {
      id: mongoSaved?.customerCode || mongoSaved?._id || `TC-${Math.floor(10000 + Math.random() * 90000)}`,
      mongoId: mongoSaved?._id,
      name: customerData.name || customerData.fullName || 'Member',
      fullName: customerData.fullName || customerData.name,
      phone: customerData.phone || customerData.mobile || '',
      mobile: customerData.mobile || customerData.phone || '',
      aadhar: customerData.aadhar || '—',
      pan: customerData.pan || '—',
      address: customerData.address || '',
      city: customerData.city || '',
      pending: 0,
      totalPaid: 0,
      scheme: (customerData as any).scheme || (customerData as any).interestedPlan,
      interestedPlan: (customerData as any).interestedPlan || (customerData as any).scheme,
      chits: customerData.chits || [],
      status: 'ACTIVE',
    };

    const existing = await this.getCustomers();
    const updated = [newCustomer, ...existing.filter((c) => c.id !== newCustomer.id)];
    await secureStorage.setItem('synced_customers', JSON.stringify(updated));
    await secureStorage.setItem('mockCustomers', JSON.stringify(updated));
    return newCustomer;
  },

  /**
   * Update existing customer details across backend and local storage
   */
  async updateCustomer(customerId: string, patchData: Partial<Customer>): Promise<Customer | null> {
    clearDataSyncCaches(['customers', 'groups']);
    const customers = await this.getCustomers(true);
    const target = customers.find((c) => c.id === customerId || c.mongoId === customerId);
    if (!target) return null;

    let updatedChits = target.chits;
    if (patchData.scheme && Array.isArray(target.chits) && target.chits.length > 0) {
      updatedChits = target.chits.map((ch: any, idx: number) => {
        if (idx === 0) {
          return {
            ...ch,
            scheme: patchData.scheme,
            groupName: patchData.interestedPlan || (ch.groupName ? ch.groupName.replace(/Regular|Fixed|Auction/i, patchData.scheme!) : `${patchData.scheme} Scheme`),
          };
        }
        return ch;
      });
    }

    const updatedCustomer: Customer = {
      ...target,
      ...patchData,
      chits: updatedChits,
    };

    // 1. Update in backend
    try {
      const baseUrl = await getActiveBaseUrl();
      const lookupId = target.mongoId || target.id;
      await fetch(`${baseUrl}/customers/${encodeURIComponent(lookupId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...patchData,
          chits: updatedChits,
        }),
      });
    } catch (e) {
      console.warn('Backend update customer error:', e);
    }

    // 2. Update local storage
    const updatedList = customers.map((c) => (c.id === customerId || c.mongoId === customerId ? updatedCustomer : c));
    await secureStorage.setItem('synced_customers', JSON.stringify(updatedList));
    await secureStorage.setItem('mockCustomers', JSON.stringify(updatedList));
    return updatedCustomer;
  },

  /**
   * Permanently delete customer with full cascade across all chits, receipts, and ledger
   */
  async deleteCustomer(target: { id: string; mongoId?: string; phone?: string; name?: string }): Promise<void> {
    clearDataSyncCaches();
    await cascadeDeleteCustomerMobile(target);
  },

  /**
   * Sync and discover Chit Groups from MongoDB (authoritative, matching Web) or offline cache
   */
  async getChitGroups(forceRefresh = false): Promise<ChitGroup[]> {
    return withSyncCache('groups', forceRefresh, async () => {
    const groupMap = new Map<string, ChitGroup>();
    const aliasToCanonical = new Map<string, string>();
    const isInvalidGroupToken = (val?: string) => {
      const s = String(val || '').trim().toLowerCase();
      return !s || s === 'pending' || s === 'chitgroup' || s === 'chit-group' || s === 'default' || s.includes('ticket #');
    };

    // Helper to register or merge into groupMap while preserving backend MongoDB truth
    const registerOrMergeGroup = (g: Partial<ChitGroup> & Record<string, any>) => {
      const gId = String(g.id || g.groupCode || g.name || '').trim();
      const gName = String(g.name || g.groupName || g.id || gId).trim();
      if (isInvalidGroupToken(gId) && isInvalidGroupToken(gName)) return;

      const normId = normalizeGroupName(gId);
      const normName = normalizeGroupName(gName);
      const normMongo = g.mongoId ? normalizeGroupName(String(g.mongoId)) : '';
      const canonicalKey =
        (normName && aliasToCanonical.get(normName)) ||
        (normId && aliasToCanonical.get(normId)) ||
        (normMongo && aliasToCanonical.get(normMongo)) ||
        normName ||
        normId;
      if (!canonicalKey) return;

      if (normId) aliasToCanonical.set(normId, canonicalKey);
      if (normName) aliasToCanonical.set(normName, canonicalKey);
      if (normMongo) aliasToCanonical.set(normMongo, canonicalKey);

      const pType = getGroupSchemeType({ type: g.type, name: gName, id: gId });
      const val = Number(g.value || 100000);
      const dur = Number(g.duration || 20);
      const membersCap = Number(g.members || 20);

      const existing = groupMap.get(canonicalKey);
      if (!existing) {
        groupMap.set(canonicalKey, {
          id: gId,
          name: gName,
          type: pType,
          value: val,
          duration: dur,
          currentMonth: Number(g.currentMonth ?? 0),
          members: membersCap,
          filled: Number(g.filled || 0),
          remaining: g.remaining !== undefined ? Number(g.remaining) : Math.max(0, membersCap - Number(g.filled || 0)),
          status: g.status || 'ACTIVE',
          ...(g.groupCode ? { groupCode: g.groupCode } : {}),
          ...(Array.isArray(g.enrolledMembers) ? { enrolledMembers: g.enrolledMembers } : {}),
          ...(g.mongoId ? { mongoId: g.mongoId } : {}),
          ...(g.syncedToMongo ? { syncedToMongo: true } : {}),
          ...(g.startMonth ? { startMonth: g.startMonth } : {}),
          ...(g.firstDueDate ? { firstDueDate: g.firstDueDate } : {}),
          ...(g.startDate ? { startDate: g.startDate } : {}),
        } as any);
      } else {
        if (existing.type === 'Regular' && pType !== 'Regular') {
          existing.type = pType;
        }
        if (val > 0) existing.value = val;
        if (dur > 0) existing.duration = dur;
        if (membersCap > 0) existing.members = membersCap;
        if (g.syncedToMongo) (existing as any).syncedToMongo = true;
        if (g.mongoId) (existing as any).mongoId = g.mongoId;
        if (g.groupCode) (existing as any).groupCode = g.groupCode;
        if (Array.isArray(g.enrolledMembers)) (existing as any).enrolledMembers = g.enrolledMembers;
        if (typeof g.filled === 'number') existing.filled = g.filled;
        if (g.remaining !== undefined) (existing as any).remaining = Number(g.remaining);
        if (g.startMonth && !(existing as any).startMonth) (existing as any).startMonth = g.startMonth;
        if (g.firstDueDate && !(existing as any).firstDueDate) (existing as any).firstDueDate = g.firstDueDate;
        if (g.startDate && !(existing as any).startDate) (existing as any).startDate = g.startDate;
      }
    };

    // Fetch customers and live MongoDB chit-groups in parallel for fast loading
    const [customers, backendJson] = await Promise.all([
      this.getCustomers(forceRefresh),
      (async () => {
        try {
          const baseUrl = await getActiveBaseUrl();
          const res = await fetchWithTimeout(
            `${baseUrl}/chit-groups`,
            { headers: { 'Cache-Control': 'no-cache', Pragma: 'no-cache' } },
            20000
          );
          if (res.ok) {
            return await res.json();
          }
        } catch (e) {
          console.warn('Backend fetch chit-groups error:', e);
        }
        return null;
      })(),
    ]);

    // 1. Register live MongoDB groups FIRST as authoritative source of truth (matching Web 1:1)
    let backendGroupsFetched = false;
    if (backendJson && Array.isArray(backendJson.data)) {
      backendGroupsFetched = true;
      backendJson.data.forEach((bg: any) => {
        const gId = String(bg.groupCode || bg._id || '').trim();
        const gName = String(bg.groupName || gId).trim();
        if (gId && !isMockGroup({ id: gId, name: gName })) {
          registerOrMergeGroup({
            id: gId,
            groupCode: bg.groupCode || gId,
            name: gName,
            type: bg.planType,
            value: Number(bg.value ?? bg.chitValue ?? 100000),
            duration: Number(bg.duration ?? bg.durationMonths ?? 20),
            currentMonth: Number(bg.currentMonth ?? bg.currentCycle ?? 0),
            members: Number(bg.members ?? bg.memberCount ?? 20),
            filled: Number(bg.filled ?? bg.enrolledCount ?? (Array.isArray(bg.enrolledMembers) ? bg.enrolledMembers.length : 0)),
            remaining: bg.remaining !== undefined ? Number(bg.remaining) : Math.max(0, Number(bg.members ?? bg.memberCount ?? 20) - Number(bg.filled ?? bg.enrolledCount ?? 0)),
            enrolledMembers: Array.isArray(bg.enrolledMembers) ? bg.enrolledMembers : [],
            status: bg.status || 'ACTIVE',
            ...(bg.startMonth ? { startMonth: bg.startMonth } : {}),
            ...(bg.firstDueDate ? { firstDueDate: bg.firstDueDate } : {}),
            ...(bg.startDate ? { startDate: bg.startDate } : {}),
            ...(bg._id ? { mongoId: bg._id, syncedToMongo: true } : {}),
          } as any);
        }
      });
    }

    // 2. Discover groups from customers/local storage ONLY when backend is unreachable (offline fallback)
    if (!backendGroupsFetched) {
      customers.forEach((c) => {
        if (Array.isArray(c.chits)) {
          c.chits.forEach((ch: any) => {
            const gId = String(ch.groupId || ch.groupName || '').trim();
            const gName = String(ch.groupName || ch.groupId || gId).trim();
            if (isInvalidGroupToken(gId) && isInvalidGroupToken(gName)) return;
            const monthly = Number(ch.monthlyInstallment || 0);
            const val = Number(ch.chitValue || (monthly > 0 ? monthly * 20 : 100000));
            const dur = Number(ch.duration || 20);
            registerOrMergeGroup({
              id: gId,
              name: gName,
              type: ch.scheme,
              value: val,
              duration: dur,
            });
          });
        }
      });
    }

    // 3. Add saved custom groups from local storage ONLY when backend is unreachable
    if (!backendGroupsFetched) {
      const groupSources = [
        await secureStorage.getItem('mockChitGroups'),
        await secureStorage.getItem('custom_chit_groups'),
      ];
      for (const src of groupSources) {
        if (src) {
          try {
            const customGroups: any[] = JSON.parse(src);
            if (Array.isArray(customGroups)) {
              customGroups.forEach((cg) => registerOrMergeGroup(cg));
            }
          } catch {}
        }
      }
    }

    // 3b. Add groups discovered from chitGroupMemberships (offline fallback only)
    let storedMemberships: any[] = [];
    try {
      const rawMem = await secureStorage.getItem('chitGroupMemberships');
      if (rawMem) {
        const mems = JSON.parse(rawMem);
        if (Array.isArray(mems)) {
          storedMemberships = mems;
          if (!backendGroupsFetched) {
            mems.forEach((m: any) => {
              const gId = String(m.groupId || m.groupName || '').trim();
              const gName = String(m.groupName || m.groupId || gId).trim();
              if (gId && !isMockGroup({ id: gId, name: gName })) {
                registerOrMergeGroup({
                  id: gId,
                  name: gName,
                  type: m.scheme,
                  value: Number(m.chitValue || 100000),
                  duration: Number(m.duration || m.months || 20),
                });
              }
            });
          }
        }
      }
    } catch {}

    // Filter all groups to ensure no mock groups exist and blacklisted groups are excluded
    const deletedGroupIds = await getDeletedGroupIds();
    const finalGroups = Array.from(groupMap.values()).filter((g) => {
      if (isMockGroup(g)) return false;
      const gId = String(g.id || '').toLowerCase().trim();
      const gName = String(g.name || '').toLowerCase().trim();
      const normKey = normalizeGroupName(g.name);
      if (gId && deletedGroupIds.has(gId)) return false;
      if (gName && deletedGroupIds.has(gName)) return false;
      if (normKey && deletedGroupIds.has(normKey)) return false;
      const gCode = String((g as any).code || (g as any).groupCode || '').toLowerCase().trim();
      if (gCode && deletedGroupIds.has(gCode)) return false;
      return true;
    });

    // Accurately compute filled count for each group using canonical seat keys (matching backend MongoDB)
    finalGroups.forEach((grp) => {
      const normGName = normalizeGroupName(grp.name);
      const normGId = normalizeGroupName(grp.id);
      const enrolledSet = new Set<string>();
      const normTick = (t: any) => String(t || '1').replace(/[^0-9]/g, '').replace(/^0+/, '') || String(t || '1').trim().toLowerCase();
      const isRealChitIdVal = (cid: any, custId: any) => {
        const cleanC = String(cid || '').trim();
        if (!cleanC || cleanC.startsWith('MEM-') || cleanC === String(custId || '').trim() || /^\+?\d{10,13}$/.test(cleanC)) return false;
        return true;
      };
      const seatKeyFor = (chitId: any, custId: any, tick: any, scheme: any) => {
        const cleanC = String(chitId || '').trim();
        if (isRealChitIdVal(cleanC, custId)) return `ID:${cleanC}`;
        return `${String(custId || 'CUST').toLowerCase()}::t${normTick(tick)}::${String(scheme || 'regular').trim().toLowerCase()}`;
      };

      const backendMembers = Array.isArray((grp as any).enrolledMembers) ? (grp as any).enrolledMembers : [];
      backendMembers.forEach((m: any) => {
        enrolledSet.add(seatKeyFor(m.chitId || m.id, m.customerId || m.mobile, m.ticketNumber, m.scheme || grp.type));
      });

      if (!(grp as any).syncedToMongo) {
        // Offline / unsynced local merge
        customers.forEach((c) => {
          const cId = c.id || c.mongoId || c.phone || 'CUST';
          if (Array.isArray(c.chits)) {
            c.chits.forEach((ch: any) => {
              const normChName = normalizeGroupName(ch.groupName);
              const normChId = normalizeGroupName(ch.groupId);
              if (
                (normGName && (normChName === normGName || normChId === normGName)) ||
                (normGId && (normChId === normGId || normChName === normGId))
              ) {
                enrolledSet.add(seatKeyFor(ch.chitId || ch.id, cId, ch.ticketNumber, ch.scheme || grp.type));
              }
            });
          }
        });

        storedMemberships.forEach((m: any) => {
          const normMName = normalizeGroupName(m.groupName);
          const normMId = normalizeGroupName(m.groupId);
          if (
            (normGName && (normMName === normGName || normMId === normGName)) ||
            (normGId && (normMId === normGId || normMName === normGId))
          ) {
            const mCustId = m.customerId || m.id || m.mobile || 'MEM';
            enrolledSet.add(seatKeyFor(m.chitId, mCustId, m.ticketNumber, m.scheme || grp.type));
          }
        });
      }

      const cap = Math.max(1, Number(grp.members || 20));
      const computed = enrolledSet.size;
      grp.filled = computed;
      (grp as any).remaining = Math.max(0, cap - computed);
    });

    return finalGroups;
    });
  },

  /**
   * Create and persist a new Chit Group
   */
  async createChitGroup(groupData: Partial<ChitGroup>): Promise<ChitGroup> {
    clearDataSyncCaches(['groups']);
    const gCode = (groupData.id || groupData.name || `CG-${Date.now().toString().slice(-4)}`).trim();
    const gName = (groupData.name || gCode).trim();
    const val = Number(groupData.value || 100000);
    const dur = Number(groupData.duration || 20);
    const members = Number(groupData.members || 20);
    const monthly = dur > 0 ? Math.round(val / dur) : 5000;
    const pType = groupData.type || 'Auction';

    const newGroup: ChitGroup = {
      id: gCode,
      name: gName,
      type: pType,
      value: val,
      duration: dur,
      currentMonth: 1,
      members,
      filled: 0,
      status: 'ACTIVE',
    };

    // 1. Persist to MongoDB backend
    try {
      const baseUrl = await getActiveBaseUrl();
      await fetch(`${baseUrl}/chit-groups`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          groupCode: gCode,
          groupName: gName,
          chitValue: val,
          durationMonths: dur,
          memberCount: members,
          monthlyInstallment: monthly,
          planType: pType,
        }),
      });
    } catch (e) {
      console.warn('Backend create chit group error:', e);
    }

    // 2. Cache in local storage
    let existingCustom: ChitGroup[] = [];
    const customStored =
      (await secureStorage.getItem('custom_chit_groups')) ||
      (await secureStorage.getItem('mockChitGroups'));
    if (customStored) {
      try {
        existingCustom = JSON.parse(customStored);
      } catch {}
    }

    const updatedCustom = [newGroup, ...existingCustom.filter((g) => g.id !== newGroup.id)];
    await secureStorage.setItem('custom_chit_groups', JSON.stringify(updatedCustom));
    await secureStorage.setItem('mockChitGroups', JSON.stringify(updatedCustom));
    return newGroup;
  },

  /**
   * Update existing Chit Group details
   */
  async updateChitGroup(groupId: string, patchData: Partial<ChitGroup>): Promise<ChitGroup | null> {
    clearDataSyncCaches(['groups']);
    const groups = await this.getChitGroups(true);
    const target = groups.find((g) => g.id === groupId);
    if (!target) return null;

    const updatedGroup: ChitGroup = {
      ...target,
      ...patchData,
    };

    try {
      const baseUrl = await getActiveBaseUrl();
      await fetch(`${baseUrl}/chit-groups/${encodeURIComponent(groupId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patchData),
      });
    } catch (e) {
      console.warn('Backend update chit group error:', e);
    }

    const customStored =
      (await secureStorage.getItem('custom_chit_groups')) ||
      (await secureStorage.getItem('mockChitGroups'));
    let existingCustom: ChitGroup[] = customStored ? JSON.parse(customStored) : [];
    existingCustom = existingCustom.map((g) => (g.id === groupId ? updatedGroup : g));
    await secureStorage.setItem('custom_chit_groups', JSON.stringify(existingCustom));
    await secureStorage.setItem('mockChitGroups', JSON.stringify(existingCustom));
    return updatedGroup;
  },

  /**
   * Permanently delete Chit Group with full cascading cleanup
   */
  async deleteChitGroup(target: { id: string; name?: string }): Promise<void> {
    clearDataSyncCaches();
    await cascadeDeleteGroupMobile(target);
  },

  /**
   * Enroll a member / customer into a Chit Group
   */
  async enrollMemberToGroup(params: {
    customerId: string;
    groupId: string;
    groupName: string;
    scheme: string;
    chitValue: number;
    duration: number;
    monthlyInstallment: number;
    dueDate?: string;
    firstDueDate?: string;
  }): Promise<void> {
    clearDataSyncCaches(['customers', 'groups']);
    const customers = await this.getCustomers(true);
    const targetCust = customers.find(
      (c) => c.id === params.customerId || c.mongoId === params.customerId
    );
    const existingChits = targetCust && Array.isArray(targetCust.chits) ? targetCust.chits : [];
    const takenTickets = new Set<number>();
    const normGrp = (v: any) => String(v || '').trim().toLowerCase();
    const targetGrpId = normGrp(params.groupId);
    const targetGrpName = normGrp(params.groupName);
    const matchesTargetGroup = (gId: any, gName: any) => {
      const a = normGrp(gId);
      const b = normGrp(gName);
      return Boolean(
        (targetGrpId && (a === targetGrpId || b === targetGrpId)) ||
        (targetGrpName && (b === targetGrpName || a === targetGrpName))
      );
    };
    const addTaken = (t: any) => {
      const n = Number(String(t || '').replace(/[^0-9]/g, ''));
      if (Number.isInteger(n) && n > 0) takenTickets.add(n);
    };
    customers.forEach((c) => {
      (Array.isArray(c.chits) ? c.chits : []).forEach((ch: any) => {
        if (matchesTargetGroup(ch.groupId, ch.groupName)) {
          addTaken(ch.ticketNumber);
        }
      });
    });
    try {
      const rawMem = await secureStorage.getItem('chitGroupMemberships');
      if (rawMem) {
        const mems = JSON.parse(rawMem);
        if (Array.isArray(mems)) {
          mems.forEach((m: any) => {
            if (matchesTargetGroup(m.groupId, m.groupName)) {
              addTaken(m.ticketNumber);
            }
          });
        }
      }
    } catch {}
    let candidateTicket = 1;
    while (takenTickets.has(candidateTicket)) {
      candidateTicket++;
    }
    const nextTicket = candidateTicket.toString();
    const grpTag = String(params.groupId || params.groupName || 'GRP').replace(/[^a-zA-Z0-9-]/g, '').slice(0, 12).toUpperCase();
    const uniqueChitId = `CHIT-${grpTag}-T${nextTicket}-${Math.random().toString(36).substring(2, 6).toUpperCase()}`;

    const rawDueInput = String(params.firstDueDate || params.dueDate || '').trim();
    const dmyMatch = rawDueInput.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
    const ymdMatch = rawDueInput.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    const resolvedIsoDue = dmyMatch
      ? `${dmyMatch[3]}-${dmyMatch[2].padStart(2, '0')}-${dmyMatch[1].padStart(2, '0')}`
      : ymdMatch
      ? `${ymdMatch[1]}-${ymdMatch[2].padStart(2, '0')}-${ymdMatch[3].padStart(2, '0')}`
      : new Date(Date.now() + 15 * 86400000).toISOString().split('T')[0];

    let newChit: any = {
      id: uniqueChitId,
      chitId: uniqueChitId,
      groupId: params.groupId,
      groupName: params.groupName,
      scheme: params.scheme,
      chitValue: params.chitValue,
      duration: params.duration,
      months: params.duration,
      monthlyInstallment: params.monthlyInstallment,
      ticketNumber: nextTicket,
      paymentStatus: 'DUE',
      joinedDate: new Date().toISOString(),
      firstDueDate: resolvedIsoDue,
      dueDate: resolvedIsoDue,
      startMonth: resolvedIsoDue.slice(0, 7),
    };

    // 1. Sync atomically via POST /customers/:id/chits so MongoDB enforces unique group tickets
    const targetLookupId = targetCust?.mongoId || targetCust?.id || params.customerId;
    try {
      const baseUrl = await getActiveBaseUrl();
      const postRes = await fetch(`${baseUrl}/customers/${encodeURIComponent(targetLookupId)}/chits`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newChit),
      });
      if (postRes.status === 409) {
        const errJson = await postRes.json().catch(() => ({}));
        throw new Error(errJson?.message || 'Ticket number is already allocated in this chit group.');
      }
      if (postRes.ok) {
        const postJson = await postRes.json().catch(() => null);
        const serverCust = postJson?.data;
        const serverChits = Array.isArray(serverCust?.chits) ? serverCust.chits : [];
        const syncedCreated =
          serverChits.find((ch: any) => String(ch.chitId || ch.id) === uniqueChitId) ||
          serverChits[serverChits.length - 1];
        if (syncedCreated) {
          newChit = { ...newChit, ...syncedCreated, syncedToMongo: true };
        }
      }
    } catch (e: any) {
      if (String(e?.message || '').toLowerCase().includes('ticket')) {
        throw e;
      }
      console.warn('Backend sync chit error:', e);
    }

    // 2. Keep other chits cleanly in local cache alongside the server-verified seat
    const otherChits = existingChits.filter((ch: any) =>
      !(matchesTargetGroup(ch.groupId, ch.groupName) && String(ch.ticketNumber) === String(newChit.ticketNumber))
    );

    // 2. Update local state
    const updatedCusts = customers.map((c) => {
      if (c.id === params.customerId || c.mongoId === params.customerId) {
        return {
          ...c,
          scheme: params.scheme as any,
          interestedPlan: params.groupName,
          pending: (Number(c.pending) || 0) + params.monthlyInstallment,
          chits: [newChit, ...otherChits],
          activeChits: otherChits.length + 1,
        };
      }
      return c;
    });

    await secureStorage.setItem('synced_customers', JSON.stringify(updatedCusts));
    await secureStorage.setItem('mockCustomers', JSON.stringify(updatedCusts));
  },

  /**
   * Removes ONLY a single chit seat for a member and purges linked receipts/payments
   */
  async removeMemberChitSeat(params: {
    customerId: string;
    mongoId?: string;
    phone?: string;
    chitId?: string;
    groupId: string;
    groupName?: string;
    ticketNumber?: string;
    scheme?: string;
    knownPaidAmount?: number;
  }): Promise<void> {
    clearDataSyncCaches(['customers', 'groups', 'ledger']);
    const cleanChit = String(params.chitId || '').trim();
    const isRealChit = Boolean(cleanChit && !cleanChit.startsWith('MEM-') && cleanChit !== params.customerId && !/^\+?\d{10,13}$/.test(cleanChit));
    const normTkt = (t: any) => String(t || '').replace(/^#+/, '').replace(/[^0-9]/g, '').replace(/^0+/, '') || String(t || '').trim().toLowerCase();
    const targetTkt = params.ticketNumber ? normTkt(params.ticketNumber) : '';
    const targetGId = String(params.groupId || '').trim().toLowerCase();
    const targetGName = String(params.groupName || '').trim().toLowerCase();
    const targetSch = String(params.scheme || '').trim().toLowerCase();

    const targetId = params.mongoId || params.customerId || params.phone || '';
    if (targetId) {
      try {
        const baseUrl = await getActiveBaseUrl();
        await fetch(
          `${baseUrl}/customers/${encodeURIComponent(targetId)}/chits?chitId=${encodeURIComponent(isRealChit ? cleanChit : '')}&groupId=${encodeURIComponent(params.groupId || params.groupName || '')}&ticketNumber=${encodeURIComponent(String(params.ticketNumber || ''))}&scheme=${encodeURIComponent(targetSch)}`,
          { method: 'DELETE' }
        );
      } catch (e) {
        console.warn('Backend single chit delete error:', e);
      }
    }

    const customers = await this.getCustomers();
    const updatedCusts = customers.map((c) => {
      if (c.id === params.customerId || c.mongoId === params.customerId || (params.phone && String(c.phone || c.mobile || '').endsWith(String(params.phone).slice(-10)))) {
        let removedPaid = 0;
        let removedLegacy = false;
        const remaining = (Array.isArray(c.chits) ? c.chits : []).filter((ch: any) => {
          const chId = String(ch.chitId || ch.id || '').trim();
          const chIsReal = Boolean(chId && !chId.startsWith('MEM-') && !/^\+?\d{10,13}$/.test(chId));
          if (isRealChit && chIsReal) {
            if (chId === cleanChit) {
              removedPaid += Number(ch.totalPaid || 0);
              return false;
            }
            return true;
          }
          const chGId = String(ch.groupId || '').trim().toLowerCase();
          const chGName = String(ch.groupName || '').trim().toLowerCase();
          const grpMatch = (targetGId && (chGId === targetGId || chGName === targetGId)) || (targetGName && (chGName === targetGName || chGId === targetGName));
          if (!grpMatch) return true;
          const tktMatch = targetTkt ? normTkt(ch.ticketNumber) === targetTkt : false;
          const schMatch = !targetSch || !ch.scheme || String(ch.scheme).trim().toLowerCase() === targetSch;
          if (tktMatch && schMatch && !removedLegacy) {
            removedLegacy = true;
            removedPaid += Number(ch.totalPaid || 0);
            return false;
          }
          return true;
        });
        const deduct = Math.max(removedPaid, Number(params.knownPaidAmount || 0));
        return {
          ...c,
          chits: remaining,
          activeChits: remaining.length,
          totalPaid: deduct > 0 ? Math.max(0, Number(c.totalPaid || 0) - deduct) : c.totalPaid,
        };
      }
      return c;
    });
    await secureStorage.setItem('synced_customers', JSON.stringify(updatedCusts));
    await secureStorage.setItem('mockCustomers', JSON.stringify(updatedCusts));

    // Clean chitGroupMemberships
    try {
      const rawMem = await secureStorage.getItem('chitGroupMemberships');
      if (rawMem) {
        const mems = JSON.parse(rawMem);
        if (Array.isArray(mems)) {
          const filtered = mems.filter((m: any) => {
            if (isRealChit && (m.chitId === cleanChit || m.id === cleanChit)) return false;
            const sameCust = m.customerId === params.customerId || (params.phone && String(m.mobile || '').endsWith(String(params.phone).slice(-10)));
            const sameGrp = (targetGId && String(m.groupId || '').toLowerCase() === targetGId) || (targetGName && String(m.groupName || '').toLowerCase() === targetGName);
            const sameTick = targetTkt && normTkt(m.ticketNumber) === targetTkt;
            return !(sameCust && sameGrp && sameTick);
          });
          await secureStorage.setItem('chitGroupMemberships', JSON.stringify(filtered));
        }
      }
    } catch {}

    // Purge linked receipts from ledgerTransactions caches
    try {
      const ledger = await this.getLedgerTransactions();
      const filteredLedger = ledger.filter((t: any) => {
        if (isRealChit && t.chitId && String(t.chitId).trim() === cleanChit) return false;
        const sameCust = t.customerId === params.customerId;
        const sameGrp = (targetGId && String(t.groupId || '').toLowerCase() === targetGId) || (targetGName && String(t.groupName || '').toLowerCase() === targetGName);
        const sameTkt = targetTkt && t.ticketNumber && normTkt(t.ticketNumber) === targetTkt;
        return !(sameCust && sameGrp && sameTkt);
      });
      await secureStorage.setItem('ledgerTransactions', JSON.stringify(filteredLedger));
      await secureStorage.setItem('synced_ledger', JSON.stringify(filteredLedger));
      await secureStorage.setItem('mockLedgerTransactions', JSON.stringify(filteredLedger));
    } catch {}
  },

  /**
   * Get and persist Ledger Transactions
   */
  async getLedgerTransactions(forceRefresh = false): Promise<LedgerTransaction[]> {
    return withSyncCache('ledger', forceRefresh, async () => {
    let mongoReceipts: any[] = [];
    let mongoReceiptsOk = false;
    try {
      const baseUrl = await getActiveBaseUrl();
      const res = await fetchWithTimeout(`${baseUrl}/receipts`, {}, 20000);
      if (res.ok) {
        const json = await res.json();
        if (json && Array.isArray(json.data)) {
          mongoReceipts = json.data;
          mongoReceiptsOk = true;
        }
      }
    } catch (e) {
      console.warn('Backend fetch receipts error:', e);
    }

    const mappedMongo: LedgerTransaction[] = mongoReceipts
      .filter((r) => r && r.status !== 'CANCELLED')
      .map((r) => ({
        id: r.receiptNumber,
        date: r.receiptDate || r.createdAt || new Date().toISOString(),
        type: 'CREDIT',
        category: 'INSTALLMENT',
        amount: Number(r.amount || 0),
        reference: r.referenceNo || `${r.customerId || 'CUST'} / ${r.groupName || r.chitGroupId || 'Chit'}${r.ticketNumber ? ` (Ticket #${String(r.ticketNumber).replace(/^#+/, '')})` : ''}`,
        description: `Collection Voucher #${r.receiptNumber} - ${r.customerName || 'Member'}`,
        collectedBy: r.executive || 'Jenista Staff',
        paymentMode: r.paymentMethod || 'Cash',
        customerName: r.customerName,
        customerId: r.customerId,
        groupId: r.chitGroupId || r.groupName,
        groupName: r.groupName || r.chitGroupId,
        chitId: r.chitId,
        ticketNumber: r.ticketNumber,
        scheme: r.scheme,
        monthNumber: r.monthNumber,
      } as any));

    // Local ledger merged across all sources
    const ledgerSources = [
      await secureStorage.getItem('ledgerTransactions'),
      await secureStorage.getItem('synced_ledger'),
      await secureStorage.getItem('mockLedgerTransactions'),
    ];
    const localLedgerMap = new Map<string, LedgerTransaction>();
    for (const src of ledgerSources) {
      if (src) {
        try {
          const list = JSON.parse(src);
          if (Array.isArray(list)) {
            list.forEach((item: any) => {
              if (item && item.id) {
                const low = String(item.id).toLowerCase().trim();
                if (!localLedgerMap.has(low)) {
                  localLedgerMap.set(low, item);
                }
              }
            });
          }
        } catch {}
      }
    }
    const localLedger = Array.from(localLedgerMap.values());

    const voidedRaw = (await secureStorage.getItem('voided_receipt_numbers')) || (await secureStorage.getItem('voidedReceiptNumbers'));
    const voidedSet = new Set<string>();
    if (voidedRaw) {
      try {
        JSON.parse(voidedRaw).forEach((v: string) => voidedSet.add(String(v).toLowerCase()));
      } catch {}
    }

    const seenIds = new Set(mappedMongo.map((m) => m.id));
    const deletedCustomerIds = await getDeletedCustomerIds();
    const deletedGroupIds = await getDeletedGroupIds();
    const cleanDigits = (p?: string) => (p || '').replace(/\D/g, '');

    const combined = [...mappedMongo, ...localLedger.filter((l: any) => !seenIds.has(l.id) && (!mongoReceiptsOk || l.syncedToMongo === false))]
      .filter((t) => {
        const tId = String(t.id || '').toLowerCase().trim();
        if (voidedSet.has(tId)) return false;
        if (inMemoryDeletedCustomerIds.has(tId)) return false;

        const cId = String(t.customerId || '').toLowerCase().trim();
        const cPhone = cleanDigits((t as any).customerMobile || (t as any).mobileNumber || (t as any).mobile);
        const cName = String(t.customerName || '').toLowerCase().trim();
        const gName = String(t.groupName || (t as any).chitGroup || (t as any).groupId || '').toLowerCase().trim();

        if (cId && (deletedCustomerIds.has(cId) || inMemoryDeletedCustomerIds.has(cId))) return false;
        if (cPhone && (deletedCustomerIds.has(cPhone) || inMemoryDeletedCustomerIds.has(cPhone))) return false;
        if (cName && (deletedCustomerIds.has(cName) || inMemoryDeletedCustomerIds.has(cName))) return false;
        if (tId && (deletedCustomerIds.has(tId) || inMemoryDeletedCustomerIds.has(tId))) return false;
        if (gName && (deletedGroupIds.has(gName) || inMemoryDeletedGroupIds.has(gName))) return false;
        return true;
      });

    // Sort by date descending
    combined.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
    return combined;
    });
  },

  /**
   * Record new receipt / installment payment into Ledger and MongoDB
   */
  async recordReceipt(receiptData: {
    receiptNo: string;
    customerId: string;
    customerName: string;
    chitGroup: string;
    chitId?: string;
    ticketNumber?: string;
    scheme?: string;
    monthNumber?: string | number;
    amount: number;
    paymentMode: string;
    referenceNo?: string;
    executive?: string;
    paymentDate?: string;
  }): Promise<void> {
    clearDataSyncCaches(['customers', 'groups', 'ledger']);
    const entryDate = receiptData.paymentDate || new Date().toISOString();
    const resolvedMonthNum = Number(receiptData.monthNumber) || 1;
    const resolvedMonthStr = String(resolvedMonthNum);

    // 1. Post to MongoDB backend /receipts (timeout-protected so slow backend doesn't freeze saving)
    let syncedOk = false;
    try {
      const baseUrl = await getActiveBaseUrl();
      const res = await fetchWithTimeout(
        `${baseUrl}/receipts`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            receiptNo: receiptData.receiptNo,
            customerId: receiptData.customerId,
            customerName: receiptData.customerName,
            chitGroup: receiptData.chitGroup,
            groupName: receiptData.chitGroup,
            chitId: receiptData.chitId,
            ticketNumber: receiptData.ticketNumber ? String(receiptData.ticketNumber) : undefined,
            scheme: receiptData.scheme,
            monthNumber: resolvedMonthStr,
            amount: Number(receiptData.amount),
            paymentMode: receiptData.paymentMode,
            referenceNo: receiptData.referenceNo || '',
            executive: receiptData.executive || 'Staff User',
            receiptDate: entryDate,
          }),
        },
        10000
      );
      if (res.ok) syncedOk = true;
    } catch (e) {
      console.warn('Backend record receipt error:', e);
    }

    // 2. Save in local ledger across all storage keys
    const ledger = await this.getLedgerTransactions();
    const entry: any = {
      id: receiptData.receiptNo,
      receiptNo: receiptData.receiptNo,
      syncedToMongo: syncedOk,
      date: entryDate,
      type: 'CREDIT',
      category: 'INSTALLMENT',
      amount: Number(receiptData.amount),
      reference: `${receiptData.customerId} / ${receiptData.chitGroup}${receiptData.ticketNumber ? ` (Ticket #${String(receiptData.ticketNumber).replace(/^#+/, '')} · Month ${resolvedMonthNum})` : ''}`,
      description: `Month ${resolvedMonthNum} Installment Payment (${receiptData.paymentMode}${receiptData.referenceNo ? ` Ref: ${receiptData.referenceNo}` : ''})`,
      collectedBy: receiptData.executive || 'Staff Executive',
      paymentMode: receiptData.paymentMode,
      referenceNo: receiptData.referenceNo || '',
      customerName: receiptData.customerName,
      customerId: receiptData.customerId,
      groupId: receiptData.chitGroup,
      groupName: receiptData.chitGroup,
      chitId: receiptData.chitId,
      ticketNumber: receiptData.ticketNumber,
      scheme: receiptData.scheme,
      month: resolvedMonthNum,
      monthNumber: resolvedMonthNum,
    };

    const updatedLedger = [entry, ...ledger.filter((l) => l.id !== entry.id)];
    await secureStorage.setItem('synced_ledger', JSON.stringify(updatedLedger));
    await secureStorage.setItem('mockLedgerTransactions', JSON.stringify(updatedLedger));
    await secureStorage.setItem('ledgerTransactions', JSON.stringify(updatedLedger));

    // 2b. Add to staffReceipts for instant reflection on Staff and Customer dashboards
    try {
      const rawStaff = await secureStorage.getItem('staffReceipts');
      const staffList = rawStaff ? JSON.parse(rawStaff) : [];
      const staffEntry = {
        receiptNo: receiptData.receiptNo,
        date: entryDate.split('T')[0],
        timestamp: entryDate,
        customerId: receiptData.customerId,
        customerName: receiptData.customerName,
        mobileNumber: '',
        chitGroup: receiptData.chitGroup,
        monthNumber: resolvedMonthStr,
        amount: Number(receiptData.amount),
        dueAmount: Number(receiptData.amount),
        remainingBalance: 0,
        isPartial: false,
        mode: receiptData.paymentMode,
        referenceNo: receiptData.referenceNo || '',
        executive: receiptData.executive || 'Jenista Staff',
        status: 'COLLECTED',
        type: 'COLLECTION',
      };
      await secureStorage.setItem(
        'staffReceipts',
        JSON.stringify([staffEntry, ...staffList.filter((s: any) => s.receiptNo !== receiptData.receiptNo)])
      );
    } catch {}

    // 3. Update customer's paid & pending balances and chits in persistent storage
    const customers = await this.getCustomers();
    const cleanCustId = String(receiptData.customerId).trim().toLowerCase();
    const cleanCustName = String(receiptData.customerName).trim().toLowerCase();
    const amt = Number(receiptData.amount || 0);

    const updatedCusts = customers.map((c) => {
      const cId = String(c.id || '').toLowerCase();
      const cMongo = String(c.mongoId || '').toLowerCase();
      const cCode = String((c as any).customerCode || '').toLowerCase();
      const cName = String(c.name || c.fullName || '').toLowerCase();
      if (cId === cleanCustId || cMongo === cleanCustId || cCode === cleanCustId || (cleanCustName && cName === cleanCustName)) {
        const curPaid = Number(c.totalPaid || 0);
        const curPending = Number(c.pending || 0);
        const targetChitId = String(receiptData.chitId || '').trim();
        const isRealTargetChit = Boolean(targetChitId && !targetChitId.startsWith('MEM-') && !/^\+?\d{10,13}$/.test(targetChitId));
        const normT = (t: any) => String(t || '').replace(/^#+/, '').replace(/[^0-9]/g, '').replace(/^0+/, '') || String(t || '').trim().toLowerCase();
        const targetTick = receiptData.ticketNumber ? normT(receiptData.ticketNumber) : '';
        const targetSch = receiptData.scheme ? String(receiptData.scheme).trim().toLowerCase() : '';

        const chits = Array.isArray(c.chits)
          ? c.chits.map((ch: any) => {
              const chId = String(ch.chitId || ch.id || '').trim();
              const chReal = Boolean(chId && !chId.startsWith('MEM-') && !/^\+?\d{10,13}$/.test(chId));
              const matchesById = isRealTargetChit && chReal ? chId === targetChitId : false;
              const grpMatch = !receiptData.chitGroup || ch.groupId === receiptData.chitGroup || ch.groupName === receiptData.chitGroup;
              const tktMatch = !targetTick || normT(ch.ticketNumber) === targetTick;
              const schMatch = !targetSch || !ch.scheme || String(ch.scheme).trim().toLowerCase() === targetSch;
              const matchesFallback = !isRealTargetChit && grpMatch && tktMatch && schMatch;

              if (matchesById || matchesFallback) {
                return {
                  ...ch,
                  paymentStatus: 'PAID',
                  totalPaid: Number(ch.totalPaid || ch.paidAmount || 0) + amt,
                  pending: Math.max(0, Number(ch.pending || ch.monthlyInstallment || 0) - amt),
                };
              }
              return ch;
            })
          : [];

        return {
          ...c,
          totalPaid: curPaid + amt,
          pending: Math.max(0, curPending - amt),
          chits,
        };
      }
      return c;
    });
    await secureStorage.setItem('synced_customers', JSON.stringify(updatedCusts));
    await secureStorage.setItem('mockCustomers', JSON.stringify(updatedCusts));

    // 4. Update Chit Group Memberships and mockChitGroups
    try {
      const rawMem = await secureStorage.getItem('chitGroupMemberships');
      if (rawMem) {
        const memberships = JSON.parse(rawMem);
        const updatedMem = memberships.map((m: any) => {
          if (
            (String(m.customerId).toLowerCase() === cleanCustId || String(m.customerName).toLowerCase() === cleanCustName) &&
            (!receiptData.chitGroup || m.groupId === receiptData.chitGroup || m.groupName === receiptData.chitGroup)
          ) {
            return { ...m, paymentStatus: 'PAID' };
          }
          return m;
        });
        await secureStorage.setItem('chitGroupMemberships', JSON.stringify(updatedMem));
      }
    } catch {}

    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      window.dispatchEvent(new Event('storage'));
    }
  },

  /**
   * Update an existing installment receipt (amount, monthNumber, date, mode, reference) across MongoDB and local storage
   */
  async updateReceipt(params: {
    receiptNo: string;
    customerId: string;
    customerName: string;
    chitGroup: string;
    chitId?: string;
    ticketNumber?: string;
    scheme?: string;
    monthNumber: number;
    amount: number;
    paymentMode: string;
    referenceNo?: string;
    paymentDate: string;
  }): Promise<void> {
    clearDataSyncCaches(['customers', 'groups', 'ledger']);
    const resolvedMonthNum = Number(params.monthNumber) || 1;
    const ledger = await this.getLedgerTransactions();
    const existing = ledger.find((l) => l.id === params.receiptNo);
    const oldAmount = Number(existing?.amount || 0);
    const diff = Number(params.amount) - oldAmount;

    if (!existing) {
      await this.recordReceipt({
        receiptNo: params.receiptNo,
        customerId: params.customerId,
        customerName: params.customerName,
        chitGroup: params.chitGroup,
        chitId: params.chitId,
        ticketNumber: params.ticketNumber,
        scheme: params.scheme,
        monthNumber: resolvedMonthNum,
        amount: params.amount,
        paymentMode: params.paymentMode,
        referenceNo: params.referenceNo,
        paymentDate: params.paymentDate,
      });
      return;
    }

    try {
      const baseUrl = await getActiveBaseUrl();
      const res = await fetchWithTimeout(
        `${baseUrl}/receipts/${encodeURIComponent(params.receiptNo)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            amount: Number(params.amount),
            paymentMethod: params.paymentMode,
            referenceNo: params.referenceNo || '',
            monthNumber: String(resolvedMonthNum),
            receiptDate: params.paymentDate,
            chitId: params.chitId,
            ticketNumber: params.ticketNumber ? String(params.ticketNumber) : undefined,
            scheme: params.scheme,
          }),
        },
        10000
      );
      if (res.status === 404) {
        await fetchWithTimeout(
          `${baseUrl}/receipts`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              receiptNo: params.receiptNo,
              customerId: params.customerId,
              customerName: params.customerName,
              chitGroup: params.chitGroup,
              groupName: params.chitGroup,
              chitId: params.chitId,
              ticketNumber: params.ticketNumber ? String(params.ticketNumber) : undefined,
              scheme: params.scheme,
              monthNumber: String(resolvedMonthNum),
              amount: Number(params.amount),
              paymentMode: params.paymentMode,
              referenceNo: params.referenceNo || '',
              receiptDate: params.paymentDate,
              skipCustomerUpdate: true,
            }),
          },
          10000
        );
      }
    } catch (e) {
      console.warn('Backend update receipt error:', e);
    }

    const updatedLedger = ledger.map((l: any) =>
      l.id === params.receiptNo
        ? {
            ...l,
            amount: Number(params.amount),
            paymentMode: params.paymentMode,
            referenceNo: params.referenceNo || '',
            date: params.paymentDate,
            month: resolvedMonthNum,
            monthNumber: resolvedMonthNum,
            description: `Month ${resolvedMonthNum} Installment Payment (${params.paymentMode}${params.referenceNo ? ` Ref: ${params.referenceNo}` : ''})`,
          }
        : l
    );
    await secureStorage.setItem('synced_ledger', JSON.stringify(updatedLedger));
    await secureStorage.setItem('mockLedgerTransactions', JSON.stringify(updatedLedger));
    await secureStorage.setItem('ledgerTransactions', JSON.stringify(updatedLedger));

    if (diff !== 0) {
      const customers = await this.getCustomers();
      const cleanCustId = String(params.customerId).trim().toLowerCase();
      const updatedCusts = customers.map((c) => {
        if (String(c.id || '').toLowerCase() === cleanCustId || String(c.mongoId || '').toLowerCase() === cleanCustId) {
          return {
            ...c,
            totalPaid: Math.max(0, Number(c.totalPaid || 0) + diff),
            pending: Math.max(0, Number(c.pending || 0) - diff),
          };
        }
        return c;
      });
      await secureStorage.setItem('synced_customers', JSON.stringify(updatedCusts));
      await secureStorage.setItem('mockCustomers', JSON.stringify(updatedCusts));
    }
  },

  /**
   * Get and manage Company Banks
   */
  async getBankAccounts() {
    const raw =
      (await secureStorage.getItem('company_banks')) ||
      (await secureStorage.getItem('companyBankAccounts'));
    if (raw) {
      try {
        return JSON.parse(raw);
      } catch {}
    }
    await secureStorage.setItem('company_banks', JSON.stringify(DEFAULT_COMPANY_BANKS));
    await secureStorage.setItem('companyBankAccounts', JSON.stringify(DEFAULT_COMPANY_BANKS));
    return DEFAULT_COMPANY_BANKS;
  },

  async saveBankAccounts(banks: any[]) {
    await secureStorage.setItem('company_banks', JSON.stringify(banks));
    await secureStorage.setItem('companyBankAccounts', JSON.stringify(banks));
  },

  /**
   * Test Server Connectivity (health & latency)
   */
  async testServerConnection(): Promise<{ connected: boolean; url: string; latencyMs: number; statusText: string }> {
    const start = Date.now();
    try {
      const baseUrl = await getActiveBaseUrl();
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15000);
      const res = await fetch(`${baseUrl.replace('/api/v1', '')}/health`, {
        signal: controller.signal,
      });
      clearTimeout(timeout);
      const latencyMs = Date.now() - start;
      if (res.ok) {
        return { connected: true, url: baseUrl, latencyMs, statusText: 'Online (MongoDB Connected)' };
      }
      return { connected: false, url: baseUrl, latencyMs, statusText: `HTTP ${res.status}` };
    } catch (e: any) {
      return { connected: false, url: 'Offline', latencyMs: Date.now() - start, statusText: e?.message || 'Connection Refused' };
    }
  },

  /**
   * Payment Requests Sync (Installment Verification Proofs)
   */
  async getPaymentRequests(forceRefresh = false): Promise<PaymentRequest[]> {
    return withSyncCache('paymentRequests', forceRefresh, async () => {
    let mongoReqs: any[] = [];
    let mongoReqsOk = false;
    try {
      const baseUrl = await getActiveBaseUrl();
      const res = await fetchWithTimeout(`${baseUrl}/payments/requests`, {}, 20000);
      if (res.ok) {
        const json = await res.json();
        if (json && Array.isArray(json.data)) {
          mongoReqs = json.data;
          mongoReqsOk = true;
        }
      }
    } catch (e) {
      console.warn('Backend fetch payment requests error:', e);
    }

    const pSources = [
      await secureStorage.getItem('paymentRequests'),
      await secureStorage.getItem('payment_requests'),
      await secureStorage.getItem('paymentVerifications'),
      await secureStorage.getItem('mockPaymentRequests'),
    ];
    const localReqsMap = new Map<string, PaymentRequest>();
    for (const src of pSources) {
      if (src) {
        try {
          const list = JSON.parse(src);
          if (Array.isArray(list)) {
            list.forEach((item: any) => {
              const key = String(item.id || item._id || item.referenceNumber || '').toLowerCase().trim();
              if (key && !localReqsMap.has(key)) {
                localReqsMap.set(key, item);
              }
            });
          }
        } catch {}
      }
    }
    const localReqs: PaymentRequest[] = Array.from(localReqsMap.values());

    const mappedMongo: PaymentRequest[] = mongoReqs.map((m) => ({
      id: m.id || m._id,
      customerId: m.customerId,
      customerName: m.customerName || 'Customer',
      customerMobile: m.customerMobile || m.mobile || '',
      groupId: m.groupId || '',
      groupName: m.groupName || m.groupId || 'Chit Group',
      chitId: m.chitId || undefined,
      planName: m.planName || m.scheme || undefined,
      scheme: m.scheme || m.planName || undefined,
      monthNumber: m.monthNumber ?? 1,
      ticketNumber: m.ticketNumber || '1',
      amount: Number(m.amount || 0),
      paymentMode: m.paymentMode || 'UPI',
      referenceNumber: m.referenceNumber || m.referenceNo || '',
      status: m.status || 'PENDING',
      requestedAt: m.requestedAt || m.submittedAt || m.createdAt || new Date().toISOString(),
      submittedAt: m.submittedAt || m.requestedAt || m.createdAt,
      paymentDate: m.paymentDate || undefined,
      approvedAt: m.approvedAt,
      verifiedAt: m.verifiedAt || m.approvedAt,
      rejectedAt: m.rejectedAt,
      adminNotes: m.adminNotes,
    }));

    const deletedIds = await getDeletedCustomerIds();
    const cleanDigits = (p?: string) => (p || '').replace(/\D/g, '');
    const seenIds = new Set(mappedMongo.map((m) => m.id));
    const merged = [...mappedMongo, ...localReqs.filter((l: any) => !seenIds.has(l.id) && (!mongoReqsOk || l.syncedToMongo === false))].filter((r) => {
      const rId = String(r.id || '').toLowerCase();
      const rCustId = String(r.customerId || '').toLowerCase();
      const rPhone = cleanDigits(r.customerMobile);
      const rName = String(r.customerName || '').toLowerCase().trim();

      if (['PAY-78201', 'PAY-78202', 'PAY-78203', 'PAY-78190'].includes(r.id)) return false;
      if (rId && deletedIds.has(rId)) return false;
      if (rCustId && deletedIds.has(rCustId)) return false;
      if (rPhone && deletedIds.has(rPhone)) return false;
      if (rName && deletedIds.has(rName)) return false;
      if (r.referenceNumber && deletedIds.has(String(r.referenceNumber).toLowerCase())) return false;
      return true;
    });

    merged.sort((a, b) => new Date(b.requestedAt).getTime() - new Date(a.requestedAt).getTime());
    await secureStorage.setItem('payment_requests', JSON.stringify(merged));
    await secureStorage.setItem('paymentRequests', JSON.stringify(merged));
    await secureStorage.setItem('paymentVerifications', JSON.stringify(merged));
    await secureStorage.setItem('mockPaymentRequests', JSON.stringify(merged));
    return merged;
    });
  },

  async submitPaymentRequest(reqData: Partial<PaymentRequest>): Promise<PaymentRequest> {
    clearDataSyncCaches(['paymentRequests']);
    const id = reqData.id || `PAY-${Date.now().toString().slice(-6)}`;
    const planName = reqData.planName || reqData.scheme || 'Regular';
    const monthNumber = reqData.monthNumber || '1';

    // Duplicate check across existing requests
    const existing = await this.getPaymentRequests();
    const isDuplicate = existing.some(r => {
      if (r.id === id) return false;
      const sameCust = (r.customerId && reqData.customerId && r.customerId === reqData.customerId) || 
                       (r.customerMobile && reqData.customerMobile && r.customerMobile.replace(/\D/g, '') === reqData.customerMobile.replace(/\D/g, ''));
      const sameGroup = String(r.groupId || r.groupName || '').toLowerCase() === String(reqData.groupId || reqData.groupName || '').toLowerCase();
      const sameMonth = String(r.monthNumber || '1') === String(monthNumber);
      const samePlan = String(r.planName || r.scheme || 'Regular').toLowerCase() === String(planName).toLowerCase();
      const reqTick = String(reqData.ticketNumber || '').replace(/^#+/, '').trim();
      const rowTick = String(r.ticketNumber || '').replace(/^#+/, '').trim();
      const sameTicket = !reqTick || !rowTick || reqTick === rowTick;
      const isActive = r.status === 'PENDING' || r.status === 'APPROVED' || (r as any).status === 'PENDING_VERIFICATION';
      return sameCust && sameGroup && sameMonth && samePlan && sameTicket && isActive;
    });

    if (isDuplicate) {
      throw new Error(`Duplicate Payment Alert: A payment request for Group ${reqData.groupName || reqData.groupId} (${planName} Plan - Month ${monthNumber}) is already submitted. Duplicate requests are not permitted.`);
    }

    const nowIso = new Date().toISOString();
    const newReq: PaymentRequest = {
      id,
      customerId: reqData.customerId || 'CUST',
      customerName: reqData.customerName || 'Customer',
      customerMobile: reqData.customerMobile || '',
      groupId: reqData.groupId || '',
      groupName: reqData.groupName || reqData.groupId || 'Chit Group',
      chitId: reqData.chitId,
      planName,
      scheme: planName,
      monthNumber,
      ticketNumber: reqData.ticketNumber || '1',
      amount: Number(reqData.amount || 0),
      paymentMode: reqData.paymentMode || 'UPI',
      referenceNumber: reqData.referenceNumber || `REF-${Date.now().toString().slice(-5)}`,
      status: 'PENDING',
      requestedAt: reqData.requestedAt || nowIso,
      submittedAt: reqData.submittedAt || nowIso,
      paymentDate: reqData.paymentDate,
      adminNotes: reqData.adminNotes,
    };

    // 1. Send to backend
    try {
      const baseUrl = await getActiveBaseUrl();
      await fetch(`${baseUrl}/payments/requests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newReq),
      });
    } catch (e) {
      console.warn('Backend submit payment request error:', e);
    }

    // 2. Save in local cache across all storage keys
    const currentList = await this.getPaymentRequests();
    const updated = [newReq, ...currentList.filter((r) => r.id !== id)];
    await secureStorage.setItem('payment_requests', JSON.stringify(updated));
    await secureStorage.setItem('paymentRequests', JSON.stringify(updated));
    await secureStorage.setItem('paymentVerifications', JSON.stringify(updated));
    await secureStorage.setItem('mockPaymentRequests', JSON.stringify(updated));

    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      window.dispatchEvent(new Event('storage'));
    }
    return newReq;
  },

  async updatePaymentRequest(id: string, updateData: Partial<PaymentRequest>): Promise<void> {
    clearDataSyncCaches(['paymentRequests', 'customers', 'groups', 'ledger']);
    try {
      const baseUrl = await getActiveBaseUrl();
      await fetch(`${baseUrl}/payments/requests/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updateData),
      });
    } catch (e) {
      console.warn('Backend update payment request error:', e);
    }

    const existing = await this.getPaymentRequests();
    const updated = existing.map((r) =>
      r.id === id || (r as any)._id === id || r.referenceNumber === id ? { ...r, ...updateData } : r
    );
    await secureStorage.setItem('payment_requests', JSON.stringify(updated));
    await secureStorage.setItem('paymentRequests', JSON.stringify(updated));
    await secureStorage.setItem('paymentVerifications', JSON.stringify(updated));
    await secureStorage.setItem('mockPaymentRequests', JSON.stringify(updated));

    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      window.dispatchEvent(new Event('storage'));
    }
  },

  /**
   * Prize Money Withdrawal Claims Sync
   */
  async getWithdrawalRequests(forceRefresh = false): Promise<any[]> {
    return withSyncCache('withdrawalRequests', forceRefresh, async () => {
    let mongoClaims: any[] = [];
    let mongoClaimsOk = false;
    try {
      const baseUrl = await getActiveBaseUrl();
      const res = await fetchWithTimeout(`${baseUrl}/payments/withdrawals`, {}, 20000);
      if (res.ok) {
        const json = await res.json();
        if (json && Array.isArray(json.data)) {
          mongoClaims = json.data;
          mongoClaimsOk = true;
        }
      }
    } catch (e) {
      console.warn('Backend fetch withdrawals error:', e);
    }

    const raw = await secureStorage.getItem('withdrawal_requests');
    let localClaims: any[] = [];
    if (raw) {
      try {
        localClaims = JSON.parse(raw);
      } catch {}
    }

    const mappedMongo = mongoClaims.map((m) => ({
      id: m.id || m._id,
      customerId: m.customerId,
      customerName: m.customerName || 'Customer',
      mobile: m.mobile || m.phone || '',
      groupId: m.groupId,
      groupName: m.groupName || m.groupId,
      ticketNumber: m.ticketNumber || '',
      chitValue: Number(m.chitValue || 0),
      eligibleAmount: Number(m.eligibleAmount || 0),
      payoutMethod: m.payoutMethod || 'Bank Transfer',
      payoutDetails: m.payoutDetails || {},
      status: m.status || 'PENDING_ADMIN_DISBURSAL',
      requestedAt: m.requestedAt || m.createdAt || new Date().toISOString(),
      disbursedAt: m.disbursedAt,
      disbursedMonth: m.disbursedMonth ?? m.monthNumber,
      monthNumber: m.monthNumber ?? m.disbursedMonth,
      transactionReference: m.transactionReference,
    }));

    const deletedIds = await getDeletedCustomerIds();
    const seenIds = new Set(mappedMongo.map((m) => m.id));
    const merged = [...mappedMongo, ...localClaims.filter((l: any) => !seenIds.has(l.id) && (!mongoClaimsOk || l.syncedToMongo === false))];
    const filtered = merged.filter((claim) => {
      const cId = String(claim.id || '').toLowerCase().trim();
      const custId = String(claim.customerId || '').toLowerCase().trim();
      const mobile = String(claim.mobile || '').replace(/\D/g, '');
      const name = String(claim.customerName || '').toLowerCase().trim();
      if (cId && deletedIds.has(cId)) return false;
      if (custId && deletedIds.has(custId)) return false;
      if (mobile && deletedIds.has(mobile)) return false;
      if (name && deletedIds.has(name)) return false;
      return true;
    });
    filtered.sort((a, b) => new Date(b.requestedAt).getTime() - new Date(a.requestedAt).getTime());
    await secureStorage.setItem('withdrawal_requests', JSON.stringify(filtered));
    return filtered;
    });
  },

  async submitWithdrawalRequest(claimData: any): Promise<any> {
    clearDataSyncCaches(['withdrawalRequests']);
    const id = claimData.id || `WDR-${Date.now().toString().slice(-6)}`;
    const newClaim = {
      ...claimData,
      id,
      requestedAt: new Date().toISOString(),
      status: 'PENDING_ADMIN_DISBURSAL',
    };

    try {
      const baseUrl = await getActiveBaseUrl();
      await fetch(`${baseUrl}/payments/withdrawals`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newClaim),
      });
    } catch (e) {
      console.warn('Backend submit withdrawal claim error:', e);
    }

    const existing = await this.getWithdrawalRequests();
    const updated = [newClaim, ...existing.filter((w) => w.id !== id)];
    await secureStorage.setItem('withdrawal_requests', JSON.stringify(updated));
    return newClaim;
  },

  async updateWithdrawalRequest(id: string, updateData: any): Promise<void> {
    clearDataSyncCaches(['withdrawalRequests', 'customers', 'groups']);
    try {
      const baseUrl = await getActiveBaseUrl();
      await fetch(`${baseUrl}/payments/withdrawals/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updateData),
      });
    } catch (e) {
      console.warn('Backend update withdrawal claim error:', e);
    }

    const existing = await this.getWithdrawalRequests();
    const updated = existing.map((w) => (w.id === id ? { ...w, ...updateData } : w));
    await secureStorage.setItem('withdrawal_requests', JSON.stringify(updated));
  },

  /**
   * Delete Payment Request with permanent cascade and blacklisting
   */
  async deletePaymentRequest(
    target: { id: string; customerId?: string; customerMobile?: string; referenceNo?: string } | string,
    referenceNo?: string
  ): Promise<void> {
    clearDataSyncCaches(['paymentRequests', 'customers', 'groups', 'ledger']);
    if (typeof target === 'string') {
      await cascadeDeletePaymentRequestMobile({ id: target, referenceNo });
    } else {
      await cascadeDeletePaymentRequestMobile({ ...target, referenceNo: target.referenceNo || referenceNo });
    }
  },

  /**
   * Delete Prize Withdrawal Claim
   */
  async deleteWithdrawalRequest(id: string): Promise<void> {
    clearDataSyncCaches(['withdrawalRequests']);
    await cascadeDeleteWithdrawalRequestMobile(id);
  },

  /**
   * Delete Lead Inquiry
   */
  async deleteLead(
    target: { id: string; phone?: string; name?: string; convertedCustomerId?: string } | string,
    phone?: string,
    name?: string
  ): Promise<void> {
    if (typeof target === 'string') {
      await cascadeDeleteLeadMobile({ id: target, phone, name });
    } else {
      await cascadeDeleteLeadMobile(target);
    }
  },

  /**
   * Add Manual Entry to General Ledger (Credit or Debit)
   */
  async addManualLedgerEntry(entryData: {
    type: 'CREDIT' | 'DEBIT';
    category: string;
    amount: number;
    description: string;
    paymentMode?: string;
    reference?: string;
    customerName?: string;
    customerId?: string;
    groupName?: string;
  }): Promise<LedgerTransaction> {
    const entryDate = new Date().toISOString();
    const id = `TXN-${Date.now().toString().slice(-6)}`;

    const newTxn: LedgerTransaction = {
      id,
      date: entryDate,
      type: entryData.type,
      category: (entryData.category || 'INSTALLMENT') as any,
      amount: Number(entryData.amount),
      reference: entryData.reference || id,
      description: entryData.description,
      collectedBy: 'Jenista Admin',
      paymentMode: entryData.paymentMode || 'Cash',
      customerName: entryData.customerName,
      customerId: entryData.customerId,
      groupName: entryData.groupName,
    };

    const ledger = await this.getLedgerTransactions();
    clearDataSyncCaches(['ledger']);
    const updatedLedger = [newTxn, ...ledger];
    await secureStorage.setItem('synced_ledger', JSON.stringify(updatedLedger));
    try {
      if (typeof window !== 'undefined' && window.dispatchEvent) {
        window.dispatchEvent(new Event('storage'));
      }
    } catch {}
    return newTxn;
  },

  /**
   * Void / Delete Receipt from Ledger
   */
  async voidReceipt(receiptNo: string): Promise<void> {
    clearDataSyncCaches(['customers', 'groups', 'ledger']);
    const lowReceipt = (receiptNo || '').toLowerCase().trim();
    if (lowReceipt) {
      inMemoryDeletedCustomerIds.add(lowReceipt);
    }

    // 1. Blacklist receiptNo
    try {
      const raw = (await secureStorage.getItem('voided_receipt_numbers')) || (await secureStorage.getItem('voidedReceiptNumbers'));
      const list: string[] = raw ? JSON.parse(raw) : [];
      if (receiptNo && !list.includes(receiptNo)) list.push(receiptNo);
      await secureStorage.setItem('voided_receipt_numbers', JSON.stringify(list));
      await secureStorage.setItem('voidedReceiptNumbers', JSON.stringify(list));

      const rawCust = await secureStorage.getItem('deleted_customer_ids');
      const custIds: string[] = rawCust ? JSON.parse(rawCust) : [];
      if (receiptNo && !custIds.includes(receiptNo)) custIds.push(receiptNo);
      await secureStorage.setItem('deleted_customer_ids', JSON.stringify(custIds));
      await secureStorage.setItem('deletedCustomerIds', JSON.stringify(custIds));
    } catch {}

    // 2. Remove from ledger stores & payment requests
    for (const key of ['synced_ledger', 'mockLedgerTransactions', 'ledgerTransactions', 'payment_requests', 'paymentRequests']) {
      try {
        const raw = await secureStorage.getItem(key);
        if (raw) {
          const list: any[] = JSON.parse(raw);
          const filtered = list.filter((l) => l.id !== receiptNo && l.reference !== receiptNo && l.referenceNumber !== receiptNo);
          await secureStorage.setItem(key, JSON.stringify(filtered));
        }
      } catch {}
    }

    // 3. Remove from staffReceipts
    try {
      const raw = await secureStorage.getItem('staffReceipts');
      if (raw) {
        const list: any[] = JSON.parse(raw);
        const filtered = list.filter((r) => r.id !== receiptNo && r.receiptNumber !== receiptNo && r.receiptNo !== receiptNo);
        await secureStorage.setItem('staffReceipts', JSON.stringify(filtered));
      }
    } catch {}

    // 4. Delete on backend MongoDB if endpoint available
    try {
      const baseUrl = await getActiveBaseUrl();
      await fetch(`${baseUrl}/receipts/${encodeURIComponent(receiptNo)}`, { method: 'DELETE' });
    } catch {}

    // 5. Trigger web storage event
    try {
      if (typeof window !== 'undefined' && window.dispatchEvent) {
        window.dispatchEvent(new Event('storage'));
      }
    } catch {}
  },

  /**
   * Authoritative unified backend financial endpoints (/api/v1/financials)
   */
  async getChitFinancials(chitId: string, query?: { customerId?: string; groupId?: string; groupName?: string; ticketNumber?: string; scheme?: string }): Promise<any | null> {
    try {
      const baseUrl = await getActiveBaseUrl();
      const qs = new URLSearchParams();
      if (query?.customerId) qs.set('customerId', query.customerId);
      if (query?.groupId) qs.set('groupId', query.groupId);
      if (query?.groupName) qs.set('groupName', query.groupName);
      if (query?.ticketNumber) qs.set('ticketNumber', query.ticketNumber);
      if (query?.scheme) qs.set('scheme', query.scheme);
      const qStr = qs.toString();
      const url = `${baseUrl}/financials/chits/${encodeURIComponent(chitId || 'resolve')}${qStr ? `?${qStr}` : ''}`;
      const res = await fetchWithTimeout(url, {}, 8000);
      if (res.ok) {
        const json = await res.json();
        return json?.data || null;
      }
    } catch (e) {
      console.warn('getChitFinancials fallback:', e);
    }
    return null;
  },

  async getOverdueReport(params?: { customerId?: string; chitId?: string; groupId?: string }): Promise<any | null> {
    try {
      const baseUrl = await getActiveBaseUrl();
      const qs = new URLSearchParams();
      if (params?.customerId) qs.set('customerId', params.customerId);
      if (params?.chitId) qs.set('chitId', params.chitId);
      if (params?.groupId) qs.set('groupId', params.groupId);
      const qStr = qs.toString();
      const res = await fetchWithTimeout(`${baseUrl}/financials/overdue${qStr ? `?${qStr}` : ''}`, {}, 8000);
      if (res.ok) {
        const json = await res.json();
        return json?.data || null;
      }
    } catch (e) {
      console.warn('getOverdueReport fallback:', e);
    }
    return null;
  },

  async updateChitWithdrawal(
    chitId: string,
    payload: {
      customerId?: string;
      groupId?: string;
      groupName?: string;
      ticketNumber?: string;
      scheme?: string;
      isWithdrawn: boolean;
      disbursedMonth?: number;
      withdrawnAmount?: number;
      withdrawnAt?: string;
      withdrawnMode?: string;
      withdrawnRef?: string;
      foremanCommissionPct?: number;
      postDrawInterestPct?: number;
    }
  ): Promise<any | null> {
    clearDataSyncCaches(['customers', 'groups']);
    // Update local persisted customers first so offline & UI stay accurate
    try {
      const customers = await this.getCustomers();
      const cleanTkt = String(payload.ticketNumber || '').replace(/^#+/, '').trim();
      const cleanGid = String(payload.groupId || '').trim().toLowerCase();
      const cleanGname = String(payload.groupName || '').trim().toLowerCase();
      let patchedCustomer: any = null;
      const nextCustomers = customers.map((c: any) => {
        const matchesCust = !payload.customerId ||
          c.id === payload.customerId ||
          c.mongoId === payload.customerId ||
          (c as any).customerCode === payload.customerId;
        if (!matchesCust || !Array.isArray(c.chits)) return c;
        const nextChits = c.chits.map((ch: any) => {
          const chId = String(ch.chitId || ch.id || '').trim();
          const matchById = chitId && chitId !== 'resolve' && chId && chId === chitId;
          const matchBySeat =
            (!cleanGid || String(ch.groupId || '').trim().toLowerCase() === cleanGid || String(ch.groupName || '').trim().toLowerCase() === cleanGname) &&
            (!cleanTkt || String(ch.ticketNumber || '').replace(/^#+/, '').trim() === cleanTkt);
          if (!matchById && !matchBySeat) return ch;
          return {
            ...ch,
            isWithdrawn: payload.isWithdrawn,
            disbursedMonth: payload.isWithdrawn ? payload.disbursedMonth : undefined,
            withdrawnMonth: payload.isWithdrawn ? payload.disbursedMonth : undefined,
            withdrawnAmount: payload.isWithdrawn ? Number(payload.withdrawnAmount || 0) : 0,
            withdrawnAt: payload.isWithdrawn ? (payload.withdrawnAt || new Date().toISOString()) : undefined,
            payoutMode: payload.isWithdrawn ? payload.withdrawnMode : undefined,
            payoutRef: payload.isWithdrawn ? payload.withdrawnRef : undefined,
            postDrawInterestPct: payload.postDrawInterestPct ?? ch.postDrawInterestPct,
            status: payload.isWithdrawn ? 'Withdrawn' : 'ACTIVE',
          };
        });
        patchedCustomer = { ...c, chits: nextChits };
        return patchedCustomer;
      });
      await secureStorage.setItem('synced_customers', JSON.stringify(nextCustomers));
      await secureStorage.setItem('mockCustomers', JSON.stringify(nextCustomers));

      if (patchedCustomer?.mongoId || patchedCustomer?.id) {
        const baseUrl = await getActiveBaseUrl();
        fetchWithTimeout(
          `${baseUrl}/customers/${encodeURIComponent(patchedCustomer.mongoId || patchedCustomer.id)}`,
          {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ chits: patchedCustomer.chits }),
          },
          8000
        ).catch(() => {});
      }
    } catch {}

    try {
      const baseUrl = await getActiveBaseUrl();
      const res = await fetchWithTimeout(
        `${baseUrl}/financials/chits/${encodeURIComponent(chitId || 'resolve')}/withdrawal`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
        10000
      );
      if (res.ok) {
        const json = await res.json();
        return json?.data || null;
      }
    } catch (e) {
      console.warn('Backend updateChitWithdrawal fallback:', e);
    }
    return null;
  },

  async deleteReceipt(receiptId: string): Promise<any | null> {
    clearDataSyncCaches(['customers', 'groups', 'ledger']);
    await this.voidReceipt(receiptId);
    try {
      const baseUrl = await getActiveBaseUrl();
      const res = await fetchWithTimeout(
        `${baseUrl}/financials/receipts/${encodeURIComponent(receiptId)}`,
        { method: 'DELETE' },
        10000
      );
      if (res.ok) {
        const json = await res.json();
        return json?.data || null;
      }
    } catch (e) {
      console.warn('Backend deleteReceipt error:', e);
    }
    return null;
  },
};
