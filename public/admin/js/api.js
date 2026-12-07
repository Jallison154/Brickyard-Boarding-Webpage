// Thin fetch wrapper for the admin API.

export class ApiError extends Error {
  constructor(status, data) {
    super(data?.error || `Request failed (${status})`);
    this.status = status;
    this.details = data?.details;
  }
}

let onUnauthorized = () => {};
export const setUnauthorizedHandler = (fn) => { onUnauthorized = fn; };

async function request(method, path, body, opts = {}) {
  const headers = { 'X-Requested-With': 'brickyard', ...(opts.headers || {}) };
  let payload = body;
  if (body !== undefined && !(body instanceof Blob) && !(body instanceof ArrayBuffer)) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(path, { method, headers, body: payload, credentials: 'same-origin' });
  } catch {
    throw new ApiError(0, { error: 'Can\'t reach the server. Check your connection and try again.' });
  }
  const data = res.status === 204 ? null : await res.json().catch(() => null);
  if (res.status === 401 && !path.startsWith('/api/auth/')) onUnauthorized();
  if (!res.ok) throw new ApiError(res.status, data);
  return data;
}

const A = '/api/admin';
export const api = {
  get: (p) => request('GET', A + p),
  post: (p, b = {}) => request('POST', A + p, b),
  put: (p, b = {}) => request('PUT', A + p, b),
  del: (p) => request('DELETE', A + p),
  upload: (p, file) => request('POST', A + p, file, { headers: { 'Content-Type': file.type || 'application/octet-stream', 'X-Filename': encodeURIComponent(file.name) } }),
  auth: {
    status: () => request('GET', '/api/auth/status'),
    login: (b) => request('POST', '/api/auth/login', b),
    setup: (b) => request('POST', '/api/auth/setup', b),
    logout: () => request('POST', '/api/auth/logout', {}),
    password: (b) => request('POST', '/api/auth/password', b),
  },
};
