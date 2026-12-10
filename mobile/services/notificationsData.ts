import { Platform, Vibration } from 'react-native';
import { secureStorage } from './storage';
import { getActiveBaseUrl } from './dataSync';
import { isCustomerOrLeadDeleted, cascadeDeleteLeadMobile } from './cascadeDeleteMobile';
import { PushNotificationService } from './pushNotifications';

export interface SystemNotification {
  id: string;
  type: 'PAYMENT_PENDING' | 'PAYMENT_APPROVED' | 'PRIZE_CLAIM' | 'PRIZE_DISBURSED' | 'NEW_REGISTRATION' | 'NEW_LEAD' | 'ANNOUNCEMENT' | 'SYSTEM';
  title: string;
  message: string;
  timestamp: string;
  isRead: boolean;
  targetRole?: 'ADMIN' | 'STAFF' | 'CUSTOMER' | 'ALL';
  targetUserId?: string;
  metadata?: {
    customerId?: string;
    customerName?: string;
    groupId?: string;
    amount?: number;
    referenceNo?: string;
    receiptNo?: string;
    leadId?: string;
    scheme?: string;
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
  priority?: 'NORMAL' | 'HIGH' | 'URGENT';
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
}

// Notification listeners for real-time synchronization across UI screens
type NotificationListener = () => void;
const notificationListeners = new Set<NotificationListener>();

export const subscribeToNotifications = (cb: NotificationListener): (() => void) => {
  notificationListeners.add(cb);
  return () => {
    notificationListeners.delete(cb);
  };
};

export const notifyNotificationSubscribers = (): void => {
  notificationListeners.forEach((cb) => {
    try {
      cb();
    } catch {}
  });
  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.dispatchEvent) {
    try {
      window.dispatchEvent(new Event('storage'));
      window.dispatchEvent(new CustomEvent('jenista_notification_update'));
    } catch {}
  }
};

/**
 * Plays an audible notification chime (Web Audio API on Web, Haptic on Mobile)
 */
export const playNotificationChime = (): void => {
  try {
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (AudioCtx) {
        const ctx = new AudioCtx();
        const now = ctx.currentTime;

        // Note 1 (D5 ~ 587.33 Hz)
        const osc1 = ctx.createOscillator();
        const gain1 = ctx.createGain();
        osc1.type = 'sine';
        osc1.frequency.setValueAtTime(587.33, now);
        gain1.gain.setValueAtTime(0.18, now);
        gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
        osc1.connect(gain1);
        gain1.connect(ctx.destination);
        osc1.start(now);
        osc1.stop(now + 0.3);

        // Note 2 (A5 ~ 880.00 Hz)
        const osc2 = ctx.createOscillator();
        const gain2 = ctx.createGain();
        osc2.type = 'sine';
        osc2.frequency.setValueAtTime(880.0, now + 0.1);
        gain2.gain.setValueAtTime(0.22, now + 0.1);
        gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.55);
        osc2.connect(gain2);
        gain2.connect(ctx.destination);
        osc2.start(now + 0.1);
        osc2.stop(now + 0.55);
      }
    } else {
      Vibration.vibrate([0, 150, 80, 160]);
    }
  } catch (err) {
    console.warn('Notification chime error:', err);
  }
};

const DEFAULT_ANNOUNCEMENTS: Announcement[] = [];

const DEFAULT_NOTIFICATIONS: SystemNotification[] = [];

const DUMMY_NOTIFICATION_IDS = new Set(['NOTIF-INIT-1', 'NOTIF-INIT-2', 'NOTIF-101', 'NOTIF-102']);
let lastKnownNotificationIds = new Set<string>();
let isPollerActive = false;
let hasCompletedInitialNotifSync = false;

const matchesNotificationTarget = (
  n: SystemNotification,
  userId?: string,
  role?: string
): boolean => {
  const nRole = String(n.targetRole || 'ALL').toUpperCase();
  const uRole = String(role || '').toUpperCase();
  if (nRole === 'ALL') return true;
  if (uRole === 'SUPER_ADMIN' || uRole === 'ADMIN' || uRole === 'STAFF') {
    if (nRole === 'ADMIN' || nRole === 'STAFF' || nRole === 'SUPER_ADMIN') return true;
  }
  if (uRole && nRole === uRole) return true;
  if (userId && (n.targetUserId === userId || n.metadata?.customerId === userId)) return true;
  return false;
};

export const MobileNotificationsManager = {
  async syncNotificationsFromBackend(): Promise<SystemNotification[]> {
    try {
      const baseUrl = await getActiveBaseUrl();
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), 15000);
      const res = await fetch(`${baseUrl}/notifications`, { signal: controller.signal });
      clearTimeout(t);
      if (res.ok) {
        const json = await res.json();
        if (json && Array.isArray(json.data)) {
          const backendList: SystemNotification[] = json.data.filter(
            (n: any) => n && n.id && !DUMMY_NOTIFICATION_IDS.has(String(n.id))
          );

          let storedUser: { id?: string; role?: string } | null = null;
          try {
            const rawUser = await secureStorage.getItem('auth_user');
            if (rawUser) storedUser = JSON.parse(rawUser);
          } catch {}

          const newlyIncoming: SystemNotification[] = [];
          backendList.forEach((bn) => {
            if (hasCompletedInitialNotifSync && !lastKnownNotificationIds.has(bn.id) && !bn.isRead) {
              if (matchesNotificationTarget(bn, storedUser?.id, storedUser?.role)) {
                newlyIncoming.push(bn);
              }
            }
            lastKnownNotificationIds.add(bn.id);
          });
          hasCompletedInitialNotifSync = true;

          const sorted = [...backendList].sort(
            (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
          );

          await secureStorage.setItem('mobile_system_notifications', JSON.stringify(sorted));

          if (newlyIncoming.length > 0) {
            playNotificationChime();
            newlyIncoming.slice(0, 3).forEach((bn) => {
              PushNotificationService.triggerLocalNotification(bn.title, bn.message, {
                notifId: bn.id,
                type: bn.type,
              }).catch(() => {});
            });
          }
          notifyNotificationSubscribers();
          return sorted;
        }
      }
    } catch {}
    return this.getLocalNotifications();
  },

  async getLocalNotifications(): Promise<SystemNotification[]> {
    try {
      const raw = await secureStorage.getItem('mobile_system_notifications');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          return parsed.filter((n: any) => n && n.id && !DUMMY_NOTIFICATION_IDS.has(String(n.id)));
        }
      }
      return DEFAULT_NOTIFICATIONS;
    } catch {
      return DEFAULT_NOTIFICATIONS;
    }
  },

  async getNotifications(): Promise<SystemNotification[]> {
    if (!isPollerActive) {
      this.startRealtimeSync();
    }
    const cached = await this.getLocalNotifications();
    if (cached.length === 0 || !hasCompletedInitialNotifSync) {
      return await this.syncNotificationsFromBackend();
    }
    this.syncNotificationsFromBackend().catch(() => {});
    return cached;
  },

  startRealtimeSync() {
    if (isPollerActive) return;
    isPollerActive = true;
    // Initial sync
    this.syncNotificationsFromBackend().catch(() => {});
    // Poll every 5 seconds for real-time alerts
    setInterval(() => {
      this.syncNotificationsFromBackend().catch(() => {});
    }, 5000);
  },

  async getNotificationsForUser(userId?: string, role?: string): Promise<SystemNotification[]> {
    const all = await this.getNotifications();
    return all.filter((n) => matchesNotificationTarget(n, userId, role));
  },

  async getUnreadCount(userId?: string, role?: string): Promise<number> {
    const list = await this.getNotificationsForUser(userId, role);
    return list.filter(n => !n.isRead).length;
  },

  async addNotification(notif: Omit<SystemNotification, 'id' | 'timestamp' | 'isRead'>): Promise<SystemNotification> {
    const current = await this.getLocalNotifications();
    const newNotif: SystemNotification = {
      ...notif,
      id: `NOTIF-${Date.now().toString().slice(-6)}`,
      timestamp: new Date().toISOString(),
      isRead: false
    };
    const updated = [newNotif, ...current];
    await secureStorage.setItem('mobile_system_notifications', JSON.stringify(updated));
    lastKnownNotificationIds.add(newNotif.id);

    // Sync to backend
    try {
      const baseUrl = await getActiveBaseUrl();
      fetch(`${baseUrl}/notifications`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newNotif),
      }).catch(() => {});
    } catch {}

    // Real-time sound chime and subscriber update
    playNotificationChime();
    notifyNotificationSubscribers();
    return newNotif;
  },

  async addLiveNotification(notif: Omit<SystemNotification, 'id' | 'timestamp' | 'isRead'>): Promise<SystemNotification> {
    return this.addNotification(notif);
  },

  async markAsRead(id: string): Promise<void> {
    const current = await this.getLocalNotifications();
    const updated = current.map(n => n.id === id ? { ...n, isRead: true } : n);
    await secureStorage.setItem('mobile_system_notifications', JSON.stringify(updated));

    try {
      const baseUrl = await getActiveBaseUrl();
      fetch(`${baseUrl}/notifications/${id}/read`, { method: 'PATCH' }).catch(() => {});
    } catch {}

    notifyNotificationSubscribers();
  },

  async markAllAsRead(userId?: string, role?: string): Promise<void> {
    const current = await this.getLocalNotifications();
    const updated = current.map(n => {
      const isTarget = 
        n.targetRole === 'ALL' ||
        (role && n.targetRole === role) ||
        (userId && (n.targetUserId === userId || n.metadata?.customerId === userId));
      return isTarget ? { ...n, isRead: true } : n;
    });
    await secureStorage.setItem('mobile_system_notifications', JSON.stringify(updated));

    try {
      const baseUrl = await getActiveBaseUrl();
      fetch(`${baseUrl}/notifications/read-all`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, role }),
      }).catch(() => {});
    } catch {}

    notifyNotificationSubscribers();
  },


  // Announcements
  async getAnnouncements(): Promise<Announcement[]> {
    try {
      const baseUrl = await getActiveBaseUrl();
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), 15000);
      const res = await fetch(`${baseUrl}/notifications/announcements`, { signal: controller.signal });
      clearTimeout(t);
      if (res.ok) {
        const json = await res.json();
        if (json && Array.isArray(json.data)) {
          await secureStorage.setItem('mobile_announcements', JSON.stringify(json.data));
          return json.data;
        }
      }
    } catch {}

    try {
      const raw = await secureStorage.getItem('mobile_announcements');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
      return DEFAULT_ANNOUNCEMENTS;
    } catch {
      return DEFAULT_ANNOUNCEMENTS;
    }
  },

  async addAnnouncement(ann: Omit<Announcement, 'id' | 'publishedAt'>): Promise<Announcement> {
    const current = await this.getAnnouncements();
    const newAnn: Announcement = {
      ...ann,
      id: `ANN-${Date.now().toString().slice(-6)}`,
      publishedAt: new Date().toISOString()
    };
    const updated = [newAnn, ...current];
    await secureStorage.setItem('mobile_announcements', JSON.stringify(updated));

    // Persist announcement on backend (which also dispatches background push alerts)
    try {
      const baseUrl = await getActiveBaseUrl();
      fetch(`${baseUrl}/notifications/announcements`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newAnn),
      }).catch(() => {});
    } catch {}
    
    // Also dispatch notification to everyone
    await this.addNotification({
      type: 'ANNOUNCEMENT',
      title: newAnn.title,
      message: newAnn.content,
      targetRole: 'ALL'
    });

    return newAnn;
  },

  async deleteAnnouncement(id: string): Promise<void> {
    const current = await this.getAnnouncements();
    const updated = current.filter((a) => a.id !== id);
    await secureStorage.setItem('mobile_announcements', JSON.stringify(updated));
    notifyNotificationSubscribers();
    try {
      const baseUrl = await getActiveBaseUrl();
      await fetch(`${baseUrl}/notifications/announcements/${id}`, { method: 'DELETE' });
    } catch {}
  },

  // Website Leads CRM (synced across Backend /leads + NEW_LEAD notifications + local storage)
  async getLeads(): Promise<WebsiteLead[]> {
    const mergedMap = new Map<string, WebsiteLead>();
    const normPhone10 = (p?: string) => {
      const d = String(p || '').replace(/\D/g, '');
      return d.length >= 10 ? d.slice(-10) : d;
    };
    const keyFor = (l: Partial<WebsiteLead>) => {
      const p10 = normPhone10(l.phone);
      if (p10.length >= 10) return `p_${p10}`;
      const nm = String(l.fullName || '').trim().toLowerCase();
      if (nm) return `n_${nm}`;
      return `id_${l.id || ''}`;
    };

    const upsertLead = (lead: WebsiteLead) => {
      if (!lead || lead.id === 'LEAD-101' || lead.id === 'LEAD-102' || lead.id === 'LEAD-901' || lead.id === 'LEAD-902') {
        return;
      }
      const k = keyFor(lead);
      const prev = mergedMap.get(k);
      if (!prev) {
        mergedMap.set(k, lead);
      } else {
        const statusRank: Record<string, number> = { NEW: 1, REJECTED: 2, CONVERTED: 3 };
        const winner = (statusRank[lead.status] || 0) >= (statusRank[prev.status] || 0) ? lead : prev;
        mergedMap.set(k, {
          ...prev,
          ...lead,
          status: winner.status,
          convertedCustomerId: lead.convertedCustomerId || prev.convertedCustomerId,
        });
      }
    };

    // 1. Fetch authoritative leads from MongoDB /leads
    try {
      const baseUrl = await getActiveBaseUrl();
      const res = await fetch(`${baseUrl}/leads`);
      if (res.ok) {
        const json = await res.json();
        if (json && Array.isArray(json.data)) {
          json.data.forEach((bl: any) => {
            upsertLead({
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
            });
          });
        }
      }
    } catch {}

    // 2. Fallback/enrich from live NEW_LEAD notifications if any exist
    try {
      const notifs = await this.getNotifications();
      notifs
        .filter((n) => n.type === 'NEW_LEAD')
        .forEach((n) => {
          const msg = String(n.message || '');
          const phoneMatch = msg.match(/\(([+\d\s-]{8,15})\)/);
          const phone = phoneMatch ? phoneMatch[1].replace(/\D/g, '').slice(-10) : '';
          const nameFromMeta = n.metadata?.customerName;
          const nameBeforeParen = phoneMatch ? msg.slice(0, msg.indexOf('(')).trim() : '';
          const fullName = String(nameFromMeta || nameBeforeParen || 'Website Lead').trim();
          const planMatch = msg.match(/(?:interested in|enquiry for)\s+([^.]+)/i);
          const leadId = String(n.metadata?.leadId || `LEAD-N-${n.id}`);
          const nameParts = fullName.split(/\s+/);
          if (phone || fullName !== 'Website Lead') {
            upsertLead({
              id: leadId,
              fullName,
              firstName: nameParts[0] || fullName,
              lastName: nameParts.slice(1).join(' '),
              phone,
              email: '',
              interestedPlan: planMatch ? planMatch[1].trim() : 'Chit Fund Enquiry',
              message: msg,
              submittedAt: n.timestamp || new Date().toISOString(),
              status: 'NEW',
            });
          }
        });
    } catch {}

    // 3. Merge locally cached leads
    for (const storageKey of ['mobile_website_leads', 'websiteLeads', 'website_leads']) {
      try {
        const raw = await secureStorage.getItem(storageKey);
        if (!raw) continue;
        const parsed: WebsiteLead[] = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          parsed.forEach((l) => upsertLead(l));
        }
      } catch {}
    }

    // Filter blacklisted / deleted leads
    const cleanLeads: WebsiteLead[] = [];
    for (const lead of mergedMap.values()) {
      const deleted = await isCustomerOrLeadDeleted(lead.id, lead.phone, lead.fullName);
      if (!deleted) {
        cleanLeads.push(lead);
      }
    }

    cleanLeads.sort((a, b) => new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime());
    await secureStorage.setItem('mobile_website_leads', JSON.stringify(cleanLeads));
    return cleanLeads;
  },

  async addLead(lead: {
    fullName: string;
    phone: string;
    email?: string;
    interestedPlan?: string;
    message?: string;
  }): Promise<WebsiteLead> {
    const current = await this.getLeads();
    const parts = (lead.fullName || '').trim().split(' ');
    const firstName = parts[0] || 'Lead';
    const lastName = parts.slice(1).join(' ') || '';

    const newLead: WebsiteLead = {
      id: `LEAD-${Date.now().toString().slice(-5)}`,
      fullName: lead.fullName.trim(),
      firstName,
      lastName,
      phone: lead.phone.trim(),
      email: lead.email?.trim() || '',
      interestedPlan: lead.interestedPlan?.trim() || 'Auction Chit Plan',
      message: lead.message?.trim() || 'Manual enquiry registered via Mobile App',
      submittedAt: new Date().toISOString(),
      status: 'NEW',
    };

    const updated = [newLead, ...current];
    await secureStorage.setItem('mobile_website_leads', JSON.stringify(updated));
    await secureStorage.setItem('website_leads', JSON.stringify(updated));
    await secureStorage.setItem('websiteLeads', JSON.stringify(updated));

    // Sync to backend MongoDB /leads
    try {
      const baseUrl = await getActiveBaseUrl();
      await fetch(`${baseUrl}/leads`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newLead),
      });
    } catch {}

    // Live Notification with audio chime
    await this.addNotification({
      type: 'NEW_LEAD',
      title: 'New Lead Recorded',
      message: `${newLead.fullName} (${newLead.phone}) interested in ${newLead.interestedPlan}.`,
      targetRole: 'ADMIN',
      metadata: {
        leadId: newLead.id,
        customerName: newLead.fullName,
      },
    });

    return newLead;
  },

  async deleteLead(id: string): Promise<void> {
    const current = await this.getLeads();
    const target = current.find(l => l.id === id);
    const updated = current.filter(l => l.id !== id);
    await secureStorage.setItem('mobile_website_leads', JSON.stringify(updated));
    await secureStorage.setItem('website_leads', JSON.stringify(updated));
    await secureStorage.setItem('websiteLeads', JSON.stringify(updated));

    try {
      const baseUrl = await getActiveBaseUrl();
      await fetch(`${baseUrl}/leads/${encodeURIComponent(id)}`, { method: 'DELETE' });
    } catch {}

    if (target) {
      await cascadeDeleteLeadMobile({
        id: target.id,
        phone: target.phone,
        name: target.fullName,
        convertedCustomerId: target.convertedCustomerId
      });
    } else {
      await cascadeDeleteLeadMobile({ id });
    }
    notifyNotificationSubscribers();
  },

  async updateLeadStatus(id: string, status: 'CONVERTED' | 'REJECTED', convertedCustomerId?: string): Promise<WebsiteLead[]> {
    const current = await this.getLeads();
    const updated = current.map(l => l.id === id ? { ...l, status, convertedCustomerId } : l);
    await secureStorage.setItem('mobile_website_leads', JSON.stringify(updated));
    await secureStorage.setItem('website_leads', JSON.stringify(updated));
    await secureStorage.setItem('websiteLeads', JSON.stringify(updated));
    try {
      const baseUrl = await getActiveBaseUrl();
      await fetch(`${baseUrl}/leads/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status, convertedCustomerId }),
      });
    } catch {}
    notifyNotificationSubscribers();
    return updated;
  }
};
