import { describe, expect, it, vi } from 'vitest';
import { ApiError, createClient } from './client.js';

const reply = (status, body) =>
  vi.fn(async () => ({
    status,
    ok: status >= 200 && status < 300,
    json: async () => {
      if (body === undefined) throw new SyntaxError('no body');
      return body;
    },
  }));

describe('createClient', () => {
  it('sends same-origin requests with the CSRF header and JSON', async () => {
    const fetch = reply(200, { ok: true });
    const api = createClient({ fetch });
    await api.post('/reports', { templateId: 't' });
    expect(fetch).toHaveBeenCalledWith('/api/reports', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'X-Requested-With': 'InspectHub', 'Content-Type': 'application/json' },
      body: '{"templateId":"t"}',
    });
  });

  it('leaves out empty query parameters', async () => {
    const fetch = reply(200, { items: [] });
    await createClient({ fetch }).get('/review-queue', {
      status: 'submitted',
      field: '',
      cursor: undefined,
    });
    expect(fetch.mock.calls[0][0]).toBe('/api/review-queue?status=submitted');
  });

  it('turns an error response into an ApiError with its code, details and request ID', async () => {
    const body = {
      error: {
        code: 'VALIDATION_FAILED',
        message: '1 field needs attention.',
        details: {
          fields: [{ field: 'storeys', code: 'INVALID_TYPE', message: 'Must be a number.' }],
        },
        requestId: 'r-1',
      },
    };
    const error = await createClient({ fetch: reply(422, body) })
      .put('/reports/1/answers', {})
      .catch((caught) => caught);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 422,
      code: 'VALIDATION_FAILED',
      message: '1 field needs attention.',
      details: body.error.details,
      requestId: 'r-1',
    });
  });

  it('reports a 401 to the app, except when signing in (EC-USR-1, EC-USR-6)', async () => {
    const onUnauthenticated = vi.fn();
    const unauthenticated = { error: { code: 'UNAUTHENTICATED', message: 'Please sign in.' } };
    const api = createClient({ fetch: reply(401, unauthenticated), onUnauthenticated });
    await expect(api.get('/auth/me')).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    expect(onUnauthenticated).toHaveBeenCalledTimes(1);

    await expect(api.post('/auth/login', {}, { signIn: true })).rejects.toMatchObject({
      status: 401,
    });
    expect(onUnauthenticated).toHaveBeenCalledTimes(1);
  });

  it('reports a 403 to the app, so it re-reads the user’s role (EC-USR-2)', async () => {
    const onForbidden = vi.fn();
    const forbidden = { error: { code: 'FORBIDDEN', message: 'No.' } };
    await expect(
      createClient({ fetch: reply(403, forbidden), onForbidden }).get('/users'),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(onForbidden).toHaveBeenCalledTimes(1);
  });

  it('turns a failed connection into NETWORK_ERROR (EC-UI-1)', async () => {
    const fetch = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(createClient({ fetch }).get('/reports/mine')).rejects.toMatchObject({
      code: 'NETWORK_ERROR',
      status: 0,
    });
  });

  it('copes with an error response that isn’t JSON', async () => {
    await expect(createClient({ fetch: reply(502) }).get('/health')).rejects.toMatchObject({
      status: 502,
      code: 'INTERNAL_ERROR',
    });
  });

  it('returns null for 204 No Content', async () => {
    expect(await createClient({ fetch: reply(204) }).post('/auth/logout')).toBeNull();
  });
});
