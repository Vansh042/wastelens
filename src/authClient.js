const TOKEN_KEY = 'wastelens_token';

export function getToken() {
  return localStorage.getItem(TOKEN_KEY) || '';
}

export function setToken(token) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

export async function apiFetch(url, options = {}) {
  const token = getToken();
  const method = (options.method || 'GET').toUpperCase();
  const needsAuth = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) || url.startsWith('/api/admin');

  const headers = {
    ...(options.headers || {}),
    ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    ...(needsAuth && token ? { Authorization: `Bearer ${token}` } : {}),
  };

  const res = await fetch(url, { ...options, headers });
  if (res.status === 401) setToken('');
  return res;
}