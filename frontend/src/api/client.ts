const defaultApiUrl = typeof window !== 'undefined' && window.location.hostname === 'localhost'
  ? 'http://localhost:3000/api/v1'
  : 'https://jenista-chit-app.onrender.com/api/v1';

const rawBaseUrl = (import.meta.env.VITE_API_URL || defaultApiUrl).trim().replace(/\/+$/, '');
const API_BASE_URL = rawBaseUrl.endsWith('/api/v1') ? rawBaseUrl : `${rawBaseUrl}/api/v1`;

const GET_CACHE_TTL_MS = 8000;
const getResponseCache = new Map<string, { data: any; ts: number }>();
const inFlightGets = new Map<string, Promise<any>>();

export const invalidateApiCache = (prefix?: string) => {
  if (!prefix) {
    getResponseCache.clear();
    return;
  }
  for (const k of Array.from(getResponseCache.keys())) {
    if (k.startsWith(prefix)) getResponseCache.delete(k);
  }
};

export const fetchClient = async (
  endpoint: string,
  options: RequestInit & { timeoutMs?: number; skipCache?: boolean } = {}
) => {
  const token = localStorage.getItem('token');
  const { timeoutMs = 12000, skipCache = false, ...fetchOptions } = options;
  const method = String(fetchOptions.method || 'GET').toUpperCase();
  const isGet = method === 'GET' && !fetchOptions.body;
  const cacheKey = `${token || 'anon'}::${endpoint}`;

  if (isGet && !skipCache) {
    const cached = getResponseCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < GET_CACHE_TTL_MS) {
      return cached.data;
    }
    const existingPromise = inFlightGets.get(cacheKey);
    if (existingPromise) {
      return existingPromise;
    }
  } else if (!isGet) {
    invalidateApiCache();
  }

  const headers = {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-cache, no-store, must-revalidate',
    'Pragma': 'no-cache',
    'Expires': '0',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...fetchOptions.headers,
  };

  const execute = async () => {
    const controller = !fetchOptions.signal ? new AbortController() : null;
    const timeoutId = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

    let response: Response;
    try {
      response = await fetch(`${API_BASE_URL}${endpoint}`, {
        cache: 'no-store',
        ...fetchOptions,
        signal: fetchOptions.signal || controller?.signal,
        headers,
      });
    } catch (netErr: any) {
      if (timeoutId) clearTimeout(timeoutId);
      const isTimeout = netErr?.name === 'AbortError';
      console.warn(`[API ${isTimeout ? 'Timeout' : 'Network Warning'}] Endpoint ${endpoint}:`, netErr?.message || netErr);
      throw new Error(isTimeout ? `Request timed out (${endpoint})` : `Network connection error: ${netErr?.message || 'Server unreachable'}`);
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      throw new Error(errorData.message || `API Error: ${response.status} ${response.statusText}`);
    }

    // Handle 204 No Content
    if (response.status === 204) return null;

    const data = await response.json();
    if (isGet) {
      getResponseCache.set(cacheKey, { data, ts: Date.now() });
    }
    return data;
  };

  if (isGet && !skipCache) {
    const promise = execute().finally(() => {
      inFlightGets.delete(cacheKey);
    });
    inFlightGets.set(cacheKey, promise);
    return promise;
  }

  return execute();
};
