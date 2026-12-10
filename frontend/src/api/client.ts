const defaultApiUrl = typeof window !== 'undefined' && window.location.hostname === 'localhost'
  ? 'http://localhost:3000/api/v1'
  : 'https://jenista-chit-app.onrender.com/api/v1';

const rawBaseUrl = (import.meta.env.VITE_API_URL || defaultApiUrl).trim().replace(/\/+$/, '');
const API_BASE_URL = rawBaseUrl.endsWith('/api/v1') ? rawBaseUrl : `${rawBaseUrl}/api/v1`;

export const fetchClient = async (
  endpoint: string,
  options: RequestInit & { timeoutMs?: number } = {}
) => {
  const token = localStorage.getItem('token');
  const { timeoutMs = 12000, ...fetchOptions } = options;

  const headers = {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-cache, no-store, must-revalidate',
    'Pragma': 'no-cache',
    'Expires': '0',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...fetchOptions.headers,
  };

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

  return response.json();
};
