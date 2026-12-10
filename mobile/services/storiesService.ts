import { secureStorage } from './storage';
import { getActiveBaseUrl } from './dataSync';
import { Platform } from 'react-native';

export interface StoryViewer {
  viewerId: string;
  viewerName: string;
  viewerRole: string;
  viewerPhone?: string;
  viewedAt: string;
}

export interface ChitStory {
  id: string;
  title: string;
  caption: string;
  category: 'AUCTION_RESULT' | 'NEW_SCHEME' | 'DIVIDEND' | 'NOTICE' | 'CELEBRATION';
  imageUrl?: string;
  authorRole: 'ADMIN' | 'SUPER_ADMIN';
  authorName: string;
  createdAt: string;
  expiresAt: string;
  viewCount: number;
  viewedBy?: string[];
  viewersList?: StoryViewer[];
  gradient: string[];
}

const LEGACY_DUMMY_STORY_IDS = new Set(['STORY-001', 'STORY-002', 'STORY-003', 'STORY-004']);

type StoryListener = () => void;
const storyListeners = new Set<StoryListener>();

export const subscribeToStories = (cb: StoryListener): (() => void) => {
  storyListeners.add(cb);
  return () => {
    storyListeners.delete(cb);
  };
};

const notifyStorySubscribers = () => {
  storyListeners.forEach((cb) => {
    try {
      cb();
    } catch {}
  });
};

export const StoriesManager = {
  /**
   * Get all active stories (from backend or local storage)
   */
  async getStories(): Promise<ChitStory[]> {
    const sanitizeStories = (list: any[]): ChitStory[] => {
      const nowMs = Date.now();
      return list
        .filter((s: any) => {
          if (!s || !s.id) return false;
          if (LEGACY_DUMMY_STORY_IDS.has(String(s.id))) return false;
          if (s.expiresAt && new Date(s.expiresAt).getTime() <= nowMs) return false;
          return true;
        })
        .map((s: any) => {
          const viewersList: StoryViewer[] = Array.isArray(s.viewersList) ? s.viewersList : [];
          const viewedBy: string[] = Array.isArray(s.viewedBy)
            ? s.viewedBy
            : Array.isArray(s.viewers)
              ? s.viewers
              : [];
          const realViewCount = viewersList.length > 0 ? viewersList.length : viewedBy.length;
          return {
            ...s,
            viewersList,
            viewedBy,
            viewCount: realViewCount,
          };
        });
    };

    try {
      const baseUrl = await getActiveBaseUrl();
      let res = await fetch(`${baseUrl}/stories`).catch(() => null);
      if (!res || !res.ok) {
        res = await fetch(`${baseUrl}/chat/stories`).catch(() => null);
      }
      if (res && res.ok) {
        const json = await res.json();
        if (json && Array.isArray(json.data)) {
          const cleaned = sanitizeStories(json.data);
          await secureStorage.setItem('chit_stories', JSON.stringify(cleaned));
          return cleaned;
        }
      }
    } catch {}

    try {
      const cached = await secureStorage.getItem('chit_stories');
      if (cached) {
        const parsed: ChitStory[] = JSON.parse(cached);
        if (Array.isArray(parsed)) {
          const cleaned = sanitizeStories(parsed);
          if (cleaned.length !== parsed.length) {
            await secureStorage.setItem('chit_stories', JSON.stringify(cleaned));
          }
          return cleaned;
        }
      }
      return [];
    } catch {
      return [];
    }
  },

  /**
   * Publish a new story (by Admin)
   */
  async addStory(story: {
    title: string;
    caption: string;
    category?: ChitStory['category'];
    imageUrl?: string;
    authorName?: string;
    authorRole?: 'ADMIN' | 'SUPER_ADMIN';
  }): Promise<ChitStory> {
    const current = await this.getStories();
    const gradients = [
      ['#7952D6', '#2563EB'],
      ['#D7A928', '#102B63'],
      ['#18A875', '#059669'],
      ['#EA580C', '#E11D48'],
      ['#0284C7', '#0F172A'],
    ];
    const pickedGradient = gradients[Math.floor(Math.random() * gradients.length)];

    const newStory: ChitStory = {
      id: `STORY-${Date.now().toString().slice(-6)}`,
      title: story.title.trim(),
      caption: story.caption.trim(),
      category: story.category || 'NOTICE',
      imageUrl: story.imageUrl,
      authorRole: story.authorRole || 'ADMIN',
      authorName: story.authorName || 'Jenista Administrator',
      createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 3600000 * 24).toISOString(), // 24 hours
      viewCount: 0,
      viewedBy: [],
      viewersList: [],
      gradient: pickedGradient,
    };

    const updated = [newStory, ...current.filter((s) => s.id !== newStory.id)];
    await secureStorage.setItem('chit_stories', JSON.stringify(updated));

    // Sync to backend
    try {
      const baseUrl = await getActiveBaseUrl();
      const payload = {
        title: newStory.title,
        caption: newStory.caption,
        category: newStory.category,
        mediaUrl: newStory.imageUrl || '',
        gradient: pickedGradient,
        durationHours: 24,
      };
      let res = await fetch(`${baseUrl}/stories`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }).catch(() => null);

      if (!res || !res.ok) {
        await fetch(`${baseUrl}/chat/stories`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }).catch(() => null);
      }
    } catch {}

    notifyStorySubscribers();
    return newStory;
  },

  /**
   * Mark a story as viewed by the current user with full viewer profile
   */
  async markStoryViewed(storyId: string, user: { id: string; name?: string; role?: string; phone?: string } | string): Promise<void> {
    const userId = typeof user === 'string' ? user : user?.id;
    const userName = typeof user === 'string' ? 'Member' : user?.name || 'Member';
    const userRole = typeof user === 'string' ? 'CUSTOMER' : user?.role || 'CUSTOMER';
    const userPhone = typeof user === 'string' ? '' : user?.phone || '';

    if (!userId) return;

    const current = await this.getStories();
    let updated = false;

    const newList = current.map((s) => {
      if (s.id === storyId) {
        const viewers = new Set(s.viewedBy || []);
        if (!viewers.has(userId)) {
          viewers.add(userId);
          const viewersList = s.viewersList ? [...s.viewersList] : [];
          viewersList.unshift({
            viewerId: userId,
            viewerName: userName,
            viewerRole: userRole,
            viewerPhone: userPhone,
            viewedAt: new Date().toISOString(),
          });
          updated = true;
          return {
            ...s,
            viewCount: s.viewCount + 1,
            viewedBy: Array.from(viewers),
            viewersList,
          };
        }
      }
      return s;
    });

    if (updated) {
      await secureStorage.setItem('chit_stories', JSON.stringify(newList));
      notifyStorySubscribers();
    }

    // Record on backend
    try {
      const baseUrl = await getActiveBaseUrl();
      const viewPayload = {
        viewerId: userId,
        viewerName: userName,
        viewerRole: userRole,
        viewerPhone: userPhone,
      };
      let res = await fetch(`${baseUrl}/stories/${storyId}/view`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(viewPayload),
      }).catch(() => null);

      if (!res || !res.ok) {
        await fetch(`${baseUrl}/chat/stories/${storyId}/view`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(viewPayload),
        }).catch(() => null);
      }
    } catch {}
  },

  /**
   * Get Realtime List of Members who viewed a Story
   */
  async getViewedMembers(storyId: string): Promise<StoryViewer[]> {
    try {
      const baseUrl = await getActiveBaseUrl();
      let res = await fetch(`${baseUrl}/stories/${storyId}/viewers`).catch(() => null);
      if (!res || !res.ok) {
        res = await fetch(`${baseUrl}/chat/stories/${storyId}/viewers`).catch(() => null);
      }
      if (res && res.ok) {
        const json = await res.json();
        if (json && Array.isArray(json.viewers)) {
          return json.viewers;
        }
      }
    } catch {}

    // Fallback to locally cached viewers list
    const current = await this.getStories();
    const found = current.find((s) => s.id === storyId);
    return found?.viewersList || [];
  },

  /**
   * Delete a story
   */
  async deleteStory(storyId: string): Promise<void> {
    const current = await this.getStories();
    const filtered = current.filter((s) => s.id !== storyId);
    await secureStorage.setItem('chit_stories', JSON.stringify(filtered));

    try {
      const baseUrl = await getActiveBaseUrl();
      let res = await fetch(`${baseUrl}/stories/${storyId}`, { method: 'DELETE' }).catch(() => null);
      if (!res || !res.ok) {
        await fetch(`${baseUrl}/chat/stories/${storyId}`, { method: 'DELETE' }).catch(() => null);
      }
    } catch {}

    notifyStorySubscribers();
  },
};

