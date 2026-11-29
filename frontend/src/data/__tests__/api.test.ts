import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, OfflineError, api } from '../api';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('api CSRF & offline recovery', () => {
  it('turns an offline CSRF failure into OfflineError and recovers once back online', async () => {
    const doc = { cookie: '' };
    vi.stubGlobal('document', doc);

    let phase: 'offline' | 'csrf-500' | 'online' = 'offline';
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (String(url).endsWith('/auth/csrf/')) {
          if (phase === 'offline') throw new TypeError('Failed to fetch');
          if (phase === 'csrf-500') return new Response('{}', { status: 500 });
          doc.cookie = 'csrftoken=fresh-token';
          return new Response('{}', { status: 200 });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }),
    );

    await expect(api('/auth/login/', { method: 'POST', body: {} })).rejects.toBeInstanceOf(OfflineError);

    phase = 'csrf-500';
    await expect(api('/auth/login/', { method: 'POST', body: {} })).rejects.toBeInstanceOf(ApiError);

    phase = 'online';
    await expect(api<{ ok: boolean }>('/auth/login/', { method: 'POST', body: {} })).resolves.toEqual({ ok: true });
  });
});
