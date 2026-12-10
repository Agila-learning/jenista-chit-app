/**
 * Universal Notifications, Announcements & Leads Data Manager
 * Handles system alerts, customer broadcast announcements, and landing page leads.
 */

export interface SystemNotification {
  id: string;
  type: 'PAYMENT_PENDING' | 'PAYMENT_APPROVED' | 'PAYMENT_RECEIVED' | 'PRIZE_CLAIM' | 'PRIZE_DISBURSED' | 'NEW_REGISTRATION' | 'NEW_LEAD' | 'ANNOUNCEMENT' | 'SYSTEM' | 'OVERDUE_ALERT';
  title: string;
  message: string;
  timestamp: string;
  isRead: boolean;
  targetRole?: 'ADMIN' | 'STAFF' | 'CUSTOMER' | 'ALL';
  targetUserId?: string; // e.g. customer ID
  metadata?: {
    customerId?: string;
    customerName?: string;
    groupId?: string;
    groupName?: string;
    amount?: number;
    referenceNo?: string;
    receiptNo?: string;
    leadId?: string;
    scheme?: string;
    month?: number;
    ticketNumber?: string;
    postInstallment?: number;
    txnId?: string;
    oldAmount?: number;
    newAmount?: number;
    mode?: string;
    [key: string]: any;
  };
}

export interface Announcement {
  id: string;
  title: string;
  category: 'PRIZE_WINNER' | 'AUCTION_RESULT' | 'GENERAL' | 'FESTIVAL_OFFER';
  content: string;
  publishedAt: string;
  author: string;
  targetRole: 'ALL' | 'CUSTOMERS' | 'STAFF';
  pinned?: boolean;
  metadata?: {
    winnerName?: string;
    winnerId?: string;
    groupId?: string;
    chitValue?: number;
    prizeAmount?: number;
    discountPercent?: number;
    monthNumber?: number;
  };
}

export interface WebsiteLead {
  id: string;
  fullName: string;
  firstName: string;
  lastName: string;
  phone: string;
  email?: string;
  message?: string;
  interestedPlan?: string;
  submittedAt: string;
  status: 'NEW' | 'CONVERTED' | 'REJECTED';
  convertedCustomerId?: string;
  notes?: string;
  source?: string;
  preferredBranch?: string;
}

export const DEFAULT_NOTIFICATIONS: SystemNotification[] = [];

export const DEFAULT_ANNOUNCEMENTS: Announcement[] = [];

// --- Notifications Operations ---

export const isNotificationDeleted = (id?: string): boolean => {
  if (!id) return false;
  try {
    const list: string[] = JSON.parse(localStorage.getItem('deletedNotificationIds') || '[]');
    return Array.isArray(list) && list.includes(String(id));
  } catch {
    return false;
  }
};

export const getStoredNotifications = (): SystemNotification[] => {
  try {
    const raw = localStorage.getItem('systemNotifications');
    if (!raw) {
      return [];
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];

    // Purge mock notifications & explicitly deleted notification IDs
    const deletedNotifSet = new Set<string>(JSON.parse(localStorage.getItem('deletedNotificationIds') || '[]'));
    const cleaned = parsed.filter((n: any) => 
      !['NOTIF-101', 'NOTIF-102'].includes(n.id) &&
      !deletedNotifSet.has(String(n.id)) &&
      n.metadata?.customerName !== 'Karthik Subramanian' &&
      n.metadata?.customerName !== 'S. Murugan' &&
      !n.message?.includes('Karthik Subramanian') &&
      !n.message?.includes('S. Murugan won the October Auction')
    );
    if (cleaned.length !== parsed.length) {
      localStorage.setItem('systemNotifications', JSON.stringify(cleaned));
    }
    return cleaned;
  } catch {
    return [];
  }
};

export const getNotificationsForUser = (userId?: string, role?: string): SystemNotification[] => {
  const all = getStoredNotifications();
  const cleanId = String(userId || '').toLowerCase();
  const userRole = (role || 'CUSTOMER').toUpperCase();

  return all.filter(n => {
    if (userRole === 'ADMIN' || userRole === 'STAFF') {
      return n.targetRole === 'ADMIN' || n.targetRole === 'STAFF' || n.targetRole === 'ALL';
    }
    // Customer
    if (n.targetRole === 'ALL' || n.targetRole === 'CUSTOMER') {
      if (!n.targetUserId) return true;
      return String(n.targetUserId).toLowerCase() === cleanId;
    }
    return false;
  });
};

export const addSystemNotification = (notif: Omit<SystemNotification, 'id' | 'timestamp' | 'isRead'>): SystemNotification => {
  const current = getStoredNotifications();
  const newNotif: SystemNotification = {
    ...notif,
    id: `NOTIF-${Date.now().toString().slice(-6)}`,
    timestamp: new Date().toISOString(),
    isRead: false
  };

  const updated = [newNotif, ...current];
  localStorage.setItem('systemNotifications', JSON.stringify(updated));
  window.dispatchEvent(new Event('storage'));
  window.dispatchEvent(new CustomEvent('notificationSync', { detail: newNotif }));

  // Asynchronously sync with backend
  import('../api/client').then(({ fetchClient }) => {
    fetchClient('/notifications', {
      method: 'POST',
      body: JSON.stringify(newNotif),
    }).catch(() => {});
  }).catch(() => {});

  return newNotif;
};

export const markNotificationAsRead = (id: string): void => {
  const current = getStoredNotifications();
  const updated = current.map(n => n.id === id ? { ...n, isRead: true } : n);
  localStorage.setItem('systemNotifications', JSON.stringify(updated));
  window.dispatchEvent(new Event('storage'));
  window.dispatchEvent(new CustomEvent('notificationSync', { detail: { id, isRead: true } }));

  // Sync with backend
  import('../api/client').then(({ fetchClient }) => {
    fetchClient(`/notifications/${id}/read`, { method: 'PATCH' }).catch(() => {});
  }).catch(() => {});
};

export const markAllNotificationsAsRead = (userId?: string, role?: string): void => {
  const current = getStoredNotifications();
  const cleanId = String(userId || '').toLowerCase();
  const userRole = (role || 'CUSTOMER').toUpperCase();

  const updated = current.map(n => {
    let shouldMark = false;
    if (userRole === 'ADMIN' || userRole === 'STAFF') {
      shouldMark = n.targetRole === 'ADMIN' || n.targetRole === 'STAFF' || n.targetRole === 'ALL';
    } else {
      if (n.targetRole === 'ALL' || n.targetRole === 'CUSTOMER') {
        shouldMark = !n.targetUserId || String(n.targetUserId).toLowerCase() === cleanId;
      }
    }
    return shouldMark ? { ...n, isRead: true } : n;
  });

  localStorage.setItem('systemNotifications', JSON.stringify(updated));
  window.dispatchEvent(new Event('storage'));
  window.dispatchEvent(new CustomEvent('notificationSync', { detail: { markAll: true } }));

  // Sync with backend
  import('../api/client').then(({ fetchClient }) => {
    fetchClient('/notifications/read-all', {
      method: 'PATCH',
      body: JSON.stringify({ userId, role }),
    }).catch(() => {});
  }).catch(() => {});
};

/**
 * Deletes a single notification independently without affecting other notifications or users.
 */
export const deleteSystemNotification = async (id: string, userId?: string): Promise<void> => {
  if (!id) return;
  try {
    const delList: string[] = JSON.parse(localStorage.getItem('deletedNotificationIds') || '[]');
    if (!delList.includes(id)) {
      delList.push(id);
      localStorage.setItem('deletedNotificationIds', JSON.stringify(delList));
    }
  } catch {}

  const current = getStoredNotifications();
  const remaining = current.filter(n => n.id !== id);
  localStorage.setItem('systemNotifications', JSON.stringify(remaining));
  window.dispatchEvent(new Event('storage'));
  window.dispatchEvent(new CustomEvent('notificationSync', { detail: { deletedId: id } }));

  try {
    const { fetchClient } = await import('../api/client');
    const q = userId ? `?userId=${encodeURIComponent(userId)}` : '';
    await fetchClient(`/notifications/${encodeURIComponent(id)}${q}`, { method: 'DELETE' });
  } catch {}
};

/**
 * Optional bulk clear of notifications scoped strictly to current user/role.
 */
export const clearAllNotificationsForUser = async (userId?: string, role?: string, onlyRead = false): Promise<void> => {
  const current = getStoredNotifications();
  const cleanId = String(userId || '').toLowerCase();
  const userRole = (role || 'ADMIN').toUpperCase();

  const deletedIds: string[] = [];
  const remaining = current.filter(n => {
    if (onlyRead && !n.isRead) return true;
    const isMine = (userRole === 'ADMIN' || userRole === 'STAFF')
      ? (n.targetRole === 'ADMIN' || n.targetRole === 'STAFF' || n.targetRole === 'ALL')
      : ((n.targetRole === 'ALL' || n.targetRole === 'CUSTOMER') && (!n.targetUserId || String(n.targetUserId).toLowerCase() === cleanId));
    if (isMine) {
      deletedIds.push(n.id);
      return false;
    }
    return true;
  });

  try {
    const existingDel: string[] = JSON.parse(localStorage.getItem('deletedNotificationIds') || '[]');
    deletedIds.forEach(id => {
      if (!existingDel.includes(id)) existingDel.push(id);
    });
    localStorage.setItem('deletedNotificationIds', JSON.stringify(existingDel));
  } catch {}

  localStorage.setItem('systemNotifications', JSON.stringify(remaining));
  window.dispatchEvent(new Event('storage'));
  window.dispatchEvent(new CustomEvent('notificationSync', { detail: { bulkCleared: true } }));

  try {
    const { fetchClient } = await import('../api/client');
    await fetchClient('/notifications/bulk/clear', {
      method: 'DELETE',
      body: JSON.stringify({ userId, role, onlyRead }),
    });
  } catch {}
};

/**
 * Syncs notifications from MongoDB backend to localStorage so deletions persist across browsers & refreshes.
 */
export const syncNotificationsFromBackend = async (): Promise<void> => {
  try {
    const { fetchClient } = await import('../api/client');
    const res: any = await fetchClient('/notifications');
    if (res && res.data && Array.isArray(res.data)) {
      const deletedSet = new Set<string>(JSON.parse(localStorage.getItem('deletedNotificationIds') || '[]'));
      const serverIds = new Set<string>(res.data.map((n: any) => String(n.id)));
      const localList = getStoredNotifications();
      const merged: SystemNotification[] = [];
      const seen = new Set<string>();

      res.data.forEach((n: any) => {
        if (!deletedSet.has(String(n.id)) && !seen.has(String(n.id))) {
          seen.add(String(n.id));
          merged.push({ ...n, syncedToMongo: true });
        }
      });
      localList.forEach((ln: any) => {
        if (deletedSet.has(String(ln.id)) || seen.has(String(ln.id))) return;
        // If it was previously synced and missing from backend, it was deleted on another browser
        if (ln.syncedToMongo && !serverIds.has(String(ln.id))) return;
        seen.add(String(ln.id));
        merged.push(ln);
      });

      localStorage.setItem('systemNotifications', JSON.stringify(merged));
    }
    await syncLeadsFromBackend();
  } catch {}
};

export const syncLeadsFromBackend = async (): Promise<void> => {
  try {
    const { fetchClient } = await import('../api/client');
    const res: any = await fetchClient('/leads');
    if (!res || !Array.isArray(res.data)) return;

    const deletedSet = new Set<string>(JSON.parse(localStorage.getItem('deletedCustomerIds') || '[]'));
    const serverLeads: WebsiteLead[] = res.data.map((bl: any) => ({
      id: String(bl.id || bl.leadId || bl._id),
      fullName: String(bl.fullName || `${bl.firstName || ''} ${bl.lastName || ''}`.trim() || 'Website Lead'),
      firstName: bl.firstName || '',
      lastName: bl.lastName || '',
      phone: String(bl.phone || ''),
      email: bl.email || '',
      interestedPlan: bl.interestedPlan || 'Auction Chit Plan',
      message: bl.message || '',
      submittedAt: bl.submittedAt || bl.createdAt || new Date().toISOString(),
      status: bl.status || 'NEW',
      convertedCustomerId: bl.convertedCustomerId,
    }));

    const localRaw = localStorage.getItem('websiteLeads');
    const localLeads: WebsiteLead[] = localRaw ? JSON.parse(localRaw) : [];

    const byKey = new Map<string, WebsiteLead>();
    const keyOf = (l: WebsiteLead) => {
      const p10 = normPhone10(l.phone);
      return p10.length >= 10 ? `p_${p10}` : `id_${l.id}`;
    };

    serverLeads.forEach((sl) => {
      if (!deletedSet.has(sl.id)) byKey.set(keyOf(sl), sl);
    });

    for (const ll of localLeads) {
      if (!ll || !ll.id || deletedSet.has(ll.id) || ll.id === 'LEAD-901' || ll.id === 'LEAD-902') continue;
      const k = keyOf(ll);
      if (!byKey.has(k)) {
        byKey.set(k, ll);
        // Push local unsynced enquiry up to backend cleanly
        fetchClient('/leads', {
          method: 'POST',
          body: JSON.stringify(ll),
        }).catch(() => {});
      }
    }

    const merged = Array.from(byKey.values()).sort(
      (a, b) => new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime()
    );
    localStorage.setItem('websiteLeads', JSON.stringify(merged));
    window.dispatchEvent(new Event('storage'));
  } catch {}
};


/**
 * Synchronizes pending prize disbursement requests and overdue installment alerts
 * for Admin and Staff. Clears notifications automatically when dues are settled.
 */
export const syncOverdueAndDisbursementAlerts = (): void => {
  try {
    let notifications = getStoredNotifications();
    let hasChanged = false;

    // 1. Sync Pending Prize Disbursement Requests
    const wRaw = localStorage.getItem('withdrawalRequests');
    if (wRaw) {
      const wRequests: any[] = JSON.parse(wRaw);
      const pendingClaims = wRequests.filter((w: any) => w.status === 'PENDING_ADMIN_DISBURSAL');
      
      pendingClaims.forEach((w: any) => {
        const notifId = `NOTIF-CLAIM-${w.id}`;
        if (isNotificationDeleted(notifId)) return;
        const existing = notifications.find(n => n.id === notifId || (n.type === 'PRIZE_CLAIM' && n.metadata?.leadId === w.id));
        if (!existing) {
          notifications.unshift({
            id: notifId,
            type: 'PRIZE_CLAIM',
            title: `🏆 Prize Disbursement Requested: ${w.customerName || 'Customer'}`,
            message: `${w.customerName || 'Member'} (${w.customerId || ''}) requested prize payout of ₹${Number(w.eligibleAmount || 0).toLocaleString('en-IN')} for Group ${w.groupName || w.groupId} via ${w.payoutMethod || 'Bank Transfer'}. Approval required.`,
            timestamp: w.requestedAt || new Date().toISOString(),
            isRead: false,
            targetRole: 'ALL',
            metadata: {
              customerId: w.customerId,
              customerName: w.customerName,
              groupId: w.groupId,
              amount: Number(w.eligibleAmount || 0),
              leadId: w.id
            }
          });
          hasChanged = true;
        }
      });

      const nonPendingIds = new Set(wRequests.filter((w: any) => w.status !== 'PENDING_ADMIN_DISBURSAL').map((w: any) => w.id));
      notifications = notifications.map(n => {
        if (n.type === 'PRIZE_CLAIM' && n.metadata?.leadId && nonPendingIds.has(n.metadata.leadId) && !n.isRead) {
          hasChanged = true;
          return { ...n, isRead: true };
        }
        return n;
      });
    }

    // 2. Sync Pending Overdue Installments
    const cRaw = localStorage.getItem('mockCustomers');
    if (cRaw) {
      const customers: any[] = JSON.parse(cRaw);
      const overdueList: { customer: any; amount: number; groupName?: string; groupId?: string }[] = [];
      const clearedCustomerIds = new Set<string>();

      const today = new Date();
      customers.forEach((c: any) => {
        // Pending approval, rejected, or inactive customers should never have overdue alerts
        if (c.status !== 'ACTIVE') {
          if (c.id || c.customerCode) clearedCustomerIds.add(c.id || c.customerCode);
          return;
        }
        const custId = c.id || c.customerCode || c._id;
        if (!custId) return;

        let totalOverdue = 0;
        let groupName = '';
        let groupId = '';

        if (Array.isArray(c.chits)) {
          c.chits.forEach((ch: any) => {
            // Check if due date has actually passed
            let isPastDueDate = false;
            if (ch.dueDate) {
              const dParts = String(ch.dueDate).split('-');
              if (dParts.length >= 3) {
                const dueEnd = new Date(parseInt(dParts[0], 10), parseInt(dParts[1], 10) - 1, parseInt(dParts[2], 10), 23, 59, 59, 999);
                isPastDueDate = today.getTime() > dueEnd.getTime();
              }
            }

            // An installment is only OVERDUE if the due date has strictly passed and remains unpaid
            const chDue = Number(ch.dueAmount || ch.pendingAmount || ch.pending || 0);
            if (isPastDueDate && (chDue > 0 || ch.paymentStatus === 'OVERDUE')) {
              const amount = chDue > 0 ? chDue : Number(ch.monthlyInstallment || 5000);
              totalOverdue += amount;
              if (!groupName) groupName = ch.groupName || ch.groupId || '';
              if (!groupId) groupId = ch.groupId || '';
            }
          });
        }

        if (totalOverdue > 0) {
          overdueList.push({ customer: c, amount: totalOverdue, groupName, groupId });
        } else {
          clearedCustomerIds.add(custId);
        }
      });

      overdueList.forEach(({ customer: c, amount, groupName, groupId }) => {
        const custId = c.id || c.customerCode || c._id;
        const notifId = `NOTIF-OVERDUE-${custId}`;
        const existingIdx = notifications.findIndex(n => n.id === notifId);
        const title = `⚠️ Pending Due: ${c.name || 'Member'} - ₹${amount.toLocaleString('en-IN')}`;
        const message = `Member ${c.name || 'Customer'} (${custId}) has an overdue installment balance of ₹${amount.toLocaleString('en-IN')}${groupName ? ` in ${groupName}` : ''}. Click to collect payment or view ledger.`;

        if (existingIdx === -1) {
          notifications.unshift({
            id: notifId,
            type: 'OVERDUE_ALERT',
            title,
            message,
            timestamp: new Date().toISOString(),
            isRead: false,
            targetRole: 'ALL',
            metadata: {
              customerId: custId,
              customerName: c.name || c.fullName,
              amount: amount,
              groupId: groupId || undefined,
              groupName: groupName || undefined,
              phone: c.mobile || c.phone || undefined
            }
          });
          hasChanged = true;
        } else if (notifications[existingIdx].isRead || notifications[existingIdx].metadata?.amount !== amount) {
          notifications[existingIdx] = {
            ...notifications[existingIdx],
            isRead: false,
            title,
            message,
            metadata: {
              ...notifications[existingIdx].metadata,
              amount: amount,
              groupId: groupId || notifications[existingIdx].metadata?.groupId,
              groupName: groupName || notifications[existingIdx].metadata?.groupName,
              phone: c.mobile || c.phone || notifications[existingIdx].metadata?.phone
            }
          };
          hasChanged = true;
        }
      });

      notifications = notifications.filter(n => {
        if (n.type === 'OVERDUE_ALERT' && n.metadata?.customerId && clearedCustomerIds.has(n.metadata.customerId)) {
          hasChanged = true;
          return false;
        }
        return true;
      });
    }

    if (hasChanged) {
      localStorage.setItem('systemNotifications', JSON.stringify(notifications));
      window.dispatchEvent(new Event('storage'));
      window.dispatchEvent(new CustomEvent('notificationSync', { detail: { syncAlerts: true } }));
    }
  } catch (err) {
    console.warn('Could not sync overdue and disbursement alerts:', err);
  }
};


// --- Announcements Operations ---

export const getStoredAnnouncements = (): Announcement[] => {
  try {
    const raw = localStorage.getItem('companyAnnouncements');
    if (!raw) {
      return [];
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const cleaned = parsed.filter((a: any) =>
      !['ANN-001', 'ANN-002'].includes(a.id) &&
      !a.title?.includes('Murugan') &&
      !a.content?.includes('Murugan')
    );
    if (cleaned.length !== parsed.length) {
      localStorage.setItem('companyAnnouncements', JSON.stringify(cleaned));
    }
    return cleaned;
  } catch {
    return [];
  }
};

export const addAnnouncement = (ann: Omit<Announcement, 'id' | 'publishedAt'>): Announcement => {
  const current = getStoredAnnouncements();
  const newAnn: Announcement = {
    ...ann,
    id: `ANN-${Date.now().toString().slice(-6)}`,
    publishedAt: new Date().toISOString()
  };

  const updated = [newAnn, ...current];
  localStorage.setItem('companyAnnouncements', JSON.stringify(updated));

  // Also create a system notification broadcast
  addSystemNotification({
    type: 'ANNOUNCEMENT',
    title: newAnn.title,
    message: newAnn.content.slice(0, 160) + (newAnn.content.length > 160 ? '...' : ''),
    targetRole: newAnn.targetRole === 'CUSTOMERS' ? 'CUSTOMER' : 'ALL',
    metadata: {
      groupId: newAnn.metadata?.groupId,
      amount: newAnn.metadata?.prizeAmount,
      customerName: newAnn.metadata?.winnerName
    }
  });

  window.dispatchEvent(new Event('storage'));
  return newAnn;
};

export const deleteAnnouncement = async (id: string): Promise<void> => {
  const current = getStoredAnnouncements();
  const updated = current.filter(a => a.id !== id);
  localStorage.setItem('companyAnnouncements', JSON.stringify(updated));
  window.dispatchEvent(new Event('storage'));
  try {
    const { fetchClient } = await import('../api/client');
    await fetchClient(`/notifications/announcements/${id}`, { method: 'DELETE' });
  } catch {}
};

// --- Website Leads Operations ---

const normPhone10 = (p: any): string => {
  const digits = String(p || '').replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : digits;
};

export const getStoredLeads = (): WebsiteLead[] => {
  try {
    const raw = localStorage.getItem('websiteLeads');
    if (!raw) {
      const sampleLeads: WebsiteLead[] = [
        {
          id: 'LEAD-901',
          fullName: 'S. Rajagopalan',
          firstName: 'Rajagopalan',
          lastName: 'S',
          phone: '9840192837',
          email: 'raja.gopalan@gmail.com',
          message: 'Interested in joining a 5 Lakh Auction Chit Plan starting next month. Please share brochure.',
          interestedPlan: 'Auction 5L Gold Series',
          submittedAt: new Date(Date.now() - 3600000 * 5).toISOString(),
          status: 'NEW'
        },
        {
          id: 'LEAD-902',
          fullName: 'Meenakshi Sundaram',
          firstName: 'Meenakshi',
          lastName: 'Sundaram',
          phone: '9789012345',
          email: 'meenakshi.s@outlook.com',
          message: 'Inquiring about Fixed Term savings plan for daughter education.',
          interestedPlan: 'Fixed 2L Series B',
          submittedAt: new Date(Date.now() - 86400000).toISOString(),
          status: 'NEW'
        }
      ];
      const deletedIds = new Set<string>(JSON.parse(localStorage.getItem('deletedCustomerIds') || '[]'));
      const filtered = sampleLeads.filter(l => !deletedIds.has(l.id));
      localStorage.setItem('websiteLeads', JSON.stringify(filtered));
      return filtered;
    }
    const parsed: WebsiteLead[] = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      const deletedIds = new Set<string>(JSON.parse(localStorage.getItem('deletedCustomerIds') || '[]'));
      const dedupMap = new Map<string, WebsiteLead>();
      parsed
        .filter(l => {
          const pDigits = normPhone10(l.phone);
          if (deletedIds.has(l.id)) return false;
          if (l.convertedCustomerId && deletedIds.has(l.convertedCustomerId)) return false;
          if (pDigits && (deletedIds.has(pDigits) || deletedIds.has(`91${pDigits}`))) return false;
          return true;
        })
        .forEach(l => {
          const pDigits = normPhone10(l.phone);
          const cleanName = String(l.fullName || '').trim().toLowerCase();
          const key = pDigits.length >= 10 ? `p_${pDigits}` : (cleanName ? `n_${cleanName}` : `id_${l.id}`);
          const prev = dedupMap.get(key);
          if (!prev) {
            dedupMap.set(key, pDigits.length >= 10 ? { ...l, phone: pDigits } : l);
          } else {
            const winner = l.status === 'CONVERTED' || !prev.convertedCustomerId ? { ...prev, ...l } : { ...l, ...prev };
            if (prev.status === 'CONVERTED' || l.status === 'CONVERTED') winner.status = 'CONVERTED';
            winner.convertedCustomerId = prev.convertedCustomerId || l.convertedCustomerId;
            if (pDigits.length >= 10) winner.phone = pDigits;
            dedupMap.set(key, winner);
          }
        });
      const cleanList = Array.from(dedupMap.values());
      if (cleanList.length !== parsed.length) {
        localStorage.setItem('websiteLeads', JSON.stringify(cleanList));
      }
      return cleanList;
    }
    return [];
  } catch {
    return [];
  }
};

export const saveWebsiteLead = (lead: Omit<WebsiteLead, 'id' | 'submittedAt' | 'status'>): WebsiteLead => {
  const current = getStoredLeads();
  const cleanPhone = normPhone10(lead.phone);
  const cleanName = String(lead.fullName || '').trim().toLowerCase();

  // Strictly deduplicate by 10-digit phone or normalized name so double-entry never creates duplicate leads
  const existingIdx = current.findIndex(existing => {
    const ePhone = normPhone10(existing.phone);
    const eName = String(existing.fullName || '').trim().toLowerCase();
    if (cleanPhone.length >= 10 && ePhone.length >= 10) return ePhone === cleanPhone;
    return Boolean(cleanName && eName && cleanName === eName);
  });

  if (existingIdx !== -1) {
    const updatedLead: WebsiteLead = {
      ...current[existingIdx],
      ...lead,
      phone: cleanPhone.length >= 10 ? cleanPhone : (lead.phone || current[existingIdx].phone),
      id: current[existingIdx].id,
      status: current[existingIdx].status,
      convertedCustomerId: current[existingIdx].convertedCustomerId,
      submittedAt: current[existingIdx].submittedAt || new Date().toISOString(),
    };
    const nextList = [...current];
    nextList[existingIdx] = updatedLead;
    localStorage.setItem('websiteLeads', JSON.stringify(nextList));
    window.dispatchEvent(new Event('storage'));
    return updatedLead;
  }

  const newLead: WebsiteLead = {
    ...lead,
    phone: cleanPhone.length >= 10 ? cleanPhone : lead.phone,
    id: `LEAD-${Date.now().toString().slice(-5)}-${Math.random().toString(36).substring(2, 5).toUpperCase()}`,
    submittedAt: new Date().toISOString(),
    status: 'NEW'
  };

  const updated = [newLead, ...current];
  localStorage.setItem('websiteLeads', JSON.stringify(updated));

  // Sync to backend MongoDB /leads
  import('../api/client').then(({ fetchClient }) => {
    fetchClient('/leads', {
      method: 'POST',
      body: JSON.stringify(newLead),
    }).catch(() => {});
  }).catch(() => {});

  // Notify Admin & Staff once for genuinely new lead
  addSystemNotification({
    type: 'NEW_LEAD',
    title: 'New Website Enquiry Received',
    message: `${newLead.fullName} (${newLead.phone}) submitted an enquiry for ${newLead.interestedPlan || 'chit enrollment'}.`,
    targetRole: 'ADMIN',
    metadata: {
      leadId: newLead.id,
      customerName: newLead.fullName
    }
  });

  window.dispatchEvent(new Event('storage'));
  return newLead;
};

export const updateLeadStatus = (leadId: string, status: 'CONVERTED' | 'REJECTED', convertedCustomerId?: string): WebsiteLead[] => {
  const current = getStoredLeads();
  const updated = current.map(l => l.id === leadId ? {
    ...l,
    status,
    convertedCustomerId: convertedCustomerId || l.convertedCustomerId
  } : l);
  localStorage.setItem('websiteLeads', JSON.stringify(updated));

  import('../api/client').then(({ fetchClient }) => {
    fetchClient(`/leads/${encodeURIComponent(leadId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ status, convertedCustomerId }),
    }).catch(() => {});
  }).catch(() => {});

  window.dispatchEvent(new Event('storage'));
  return updated;
};

export const deleteWebsiteLead = (leadId: string): WebsiteLead[] => {
  const current = getStoredLeads();
  const targetLead = current.find(l => l.id === leadId);
  const updated = current.filter(l => l.id !== leadId);
  localStorage.setItem('websiteLeads', JSON.stringify(updated));

  import('../api/client').then(({ fetchClient }) => {
    fetchClient(`/leads/${encodeURIComponent(leadId)}`, {
      method: 'DELETE',
    }).catch(() => {});
  }).catch(() => {});

  try {
    const deletedList: string[] = JSON.parse(localStorage.getItem('deletedCustomerIds') || '[]');
    if (!deletedList.includes(leadId)) deletedList.push(leadId);
    if (targetLead) {
      if (targetLead.phone) {
        const d = targetLead.phone.replace(/\D/g, '');
        if (d && !deletedList.includes(d)) deletedList.push(d);
        if (!deletedList.includes(targetLead.phone)) deletedList.push(targetLead.phone);
      }
      if (targetLead.convertedCustomerId && !deletedList.includes(targetLead.convertedCustomerId)) {
        deletedList.push(targetLead.convertedCustomerId);
      }
      if (targetLead.fullName && !deletedList.includes(targetLead.fullName)) {
        deletedList.push(targetLead.fullName);
      }
    }
    localStorage.setItem('deletedCustomerIds', JSON.stringify(deletedList));
  } catch {}

  window.dispatchEvent(new Event('storage'));
  return updated;
};

export const onNotificationSync = (callback: () => void) => {
  const handler = () => callback();
  window.addEventListener('storage', handler);
  window.addEventListener('notificationSync', handler);
  return () => {
    window.removeEventListener('storage', handler);
    window.removeEventListener('notificationSync', handler);
  };
};
