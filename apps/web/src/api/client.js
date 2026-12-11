// The one way the SPA talks to the API (docs/STRUCTURE.md §5.2): same-origin cookies, the CSRF
// header on every request, JSON, and one error type the screens switch on by `code`.

/** An error from the API, in its error shape (docs/RULES.md §7), or a request that never got one. */
export class ApiError extends Error {
  constructor({ status, code, message, details, requestId }) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.requestId = requestId;
  }
}

function queryString(query = {}) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') params.set(key, value);
  }
  const text = params.toString();
  return text ? `?${text}` : '';
}

async function toError(response) {
  let body;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  const error = body?.error;
  return new ApiError({
    status: response.status,
    code: error?.code ?? 'INTERNAL_ERROR',
    message: error?.message ?? 'Something went wrong. Please try again.',
    details: error?.details,
    requestId: error?.requestId,
  });
}

/**
 * @param options.fetch the fetch to use (tests pass their own)
 * @param options.onUnauthenticated called on any 401 except from signing in (EC-USR-1, EC-USR-6)
 * @param options.onForbidden called on a 403, so the app re-reads the user's role (EC-USR-2)
 */
export function createClient({
  fetch: fetchImpl = globalThis.fetch,
  onUnauthenticated,
  onForbidden,
}) {
  async function send(method, path, { body, query, form, signIn = false } = {}) {
    const headers = { 'X-Requested-With': 'InspectHub' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    let response;
    try {
      response = await fetchImpl(`/api${path}${queryString(query)}`, {
        method,
        credentials: 'same-origin',
        headers,
        body: form ?? (body === undefined ? undefined : JSON.stringify(body)),
      });
    } catch {
      throw new ApiError({
        status: 0,
        code: 'NETWORK_ERROR',
        message: 'Can’t reach the server. Check your connection and try again.',
      });
    }
    if (response.status === 204) return null;
    if (!response.ok) {
      const error = await toError(response);
      if (response.status === 401 && !signIn) onUnauthenticated?.(error);
      if (response.status === 403) onForbidden?.(error);
      throw error;
    }
    return response.json();
  }

  return {
    get: (path, query) => send('GET', path, { query }),
    post: (path, body, options) => send('POST', path, { body: body ?? {}, ...options }),
    put: (path, body) => send('PUT', path, { body }),
    patch: (path, body) => send('PATCH', path, { body }),
    delete: (path) => send('DELETE', path),
    /** A multipart upload: the browser sets the content type and boundary. */
    upload: (path, formData) => send('POST', path, { form: formData }),
  };
}
