import axios from 'axios';

const AUTH_KEY = 'kinmap-auth';
const PUBLIC_PATHS = ['/auth/login', '/auth/register', '/public/', '/health'];

function readStoredToken() {
  try {
    const raw = localStorage.getItem(AUTH_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed?.state?.token || parsed?.token || null;
  } catch {
    return null;
  }
}

function clearStoredAuth() {
  try {
    const raw = localStorage.getItem(AUTH_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (parsed?.state) {
      localStorage.setItem(AUTH_KEY, JSON.stringify({ ...parsed, state: { ...parsed.state, token: null, isAuthenticated: false } }));
    } else {
      localStorage.removeItem(AUTH_KEY);
    }
  } catch {
    localStorage.removeItem(AUTH_KEY);
  }
}

const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || '/api',
  timeout: 20000,
  headers: { 'Content-Type': 'application/json' },
});

api.interceptors.request.use(
  (config) => {
    const token = readStoredToken();
    if (token) config.headers.Authorization = `Bearer ${token}`;
    return config;
  },
  (error) => Promise.reject(error)
);

api.interceptors.response.use(
  (response) => response,
  (error) => {
    const status = error.response?.status;
    const url = String(error.config?.url || '');
    const isPublicRequest = PUBLIC_PATHS.some((p) => url.includes(p));

    if (status === 401 && !isPublicRequest) {
      clearStoredAuth();
      window.dispatchEvent(new CustomEvent('kinmap:unauthorized'));
      const path = window.location.pathname;
      const alreadyAuthPage = path === '/login' || path === '/register' || path.startsWith('/public/');
      if (!alreadyAuthPage) {
        const next = encodeURIComponent(path + window.location.search);
        window.location.replace(`/login?next=${next}`);
      }
    }
    return Promise.reject(error);
  }
);

export function setApiToken(token) {
  if (token) api.defaults.headers.common.Authorization = `Bearer ${token}`;
  else delete api.defaults.headers.common.Authorization;
}

export function apiErrorMessage(err, fallback = 'Something went wrong. Please try again.') {
  if (!err) return fallback;
  const data = err.response?.data;
  if (typeof data === 'string') return data;
  if (data?.message) {
    if (Array.isArray(data.message)) return data.message.join(', ');
    return data.message;
  }
  if (data?.error) return data.error;
  if (err.code === 'ECONNABORTED') return 'Request timed out. Please try again.';
  if (!err.response) return 'Cannot reach the server. Check your connection.';
  return fallback;
}

export { AUTH_KEY };
export default api;
