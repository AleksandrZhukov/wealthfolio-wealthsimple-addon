import { describe, expect, it, vi } from 'vitest';
import { detectCloudflare, gqlRaw as gql, loginRaw as login, tokenInfo } from './client';

const html = { 'content-type': 'text/html; charset=UTF-8' };

describe('detectCloudflare', () => {
  it.each([403, 429, 503])('flags %i with HTML', (status) => {
    expect(detectCloudflare({ status, headers: html, body: '<html>' })).toBe(true);
  });
  it('flags error code 1015 without HTML content-type', () => {
    expect(detectCloudflare({ status: 429, headers: {}, body: 'error code: 1015' })).toBe(true);
  });
  it('ignores JSON errors, other statuses and header case', () => {
    expect(
      detectCloudflare({
        status: 403,
        headers: { 'content-type': 'application/json' },
        body: '{}',
      }),
    ).toBe(false);
    expect(detectCloudflare({ status: 200, headers: html, body: '<html>' })).toBe(false);
    expect(
      detectCloudflare({ status: 503, headers: { 'Content-Type': 'text/html' }, body: '' }),
    ).toBe(true);
  });
});

function fakeCtx(status = 200, body = '{}') {
  const request = vi.fn(async () => ({ status, headers: {}, body }));
  return { ctx: { api: { network: { request } } } as any, request };
}

describe('wsRequest header assembly', () => {
  it('uses auth object, never a raw Authorization header', async () => {
    const { ctx, request } = fakeCtx();
    await tokenInfo(ctx, 'ws.diag.access');
    await gql(ctx, 'ws.diag.access', 'Op', 'query', {});
    for (const [req] of request.mock.calls as any[]) {
      expect(Object.keys(req.headers).map((h) => h.toLowerCase())).not.toContain('authorization');
      expect(req.auth).toEqual({ type: 'bearer', secretKey: 'ws.diag.access' });
    }
  });

  it('sets User-Agent and WS headers; unauthenticated gql has no auth', async () => {
    const { ctx, request } = fakeCtx();
    await gql(ctx, null, 'Op', 'query', {});
    const req = (request.mock.calls[0] as any[])[0];
    expect(req.auth).toBeUndefined();
    expect(req.url).toBe('https://my.wealthsimple.com/graphql');
    expect(req.headers['User-Agent']).toBeTruthy();
    expect(req.headers['x-ws-profile']).toBe('trade');
    expect(req.headers['x-ws-api-version']).toBe('12');
    expect(req.headers['x-ws-session-id']).toMatch(/^[0-9a-f-]{36}$/);
    expect(req.headers['x-ws-device-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('login sends the OTP header only when given, and returns 4xx without throwing', async () => {
    const { ctx, request } = fakeCtx(401, '{"error":"invalid_grant"}');
    const r = await login(ctx, { email: 'a@b.c', password: 'pw', clientId: 'cid' });
    expect(r.status).toBe(401);
    expect(r.json.error).toBe('invalid_grant');
    await login(ctx, { email: 'a@b.c', password: 'pw', otp: '123456', clientId: 'cid' });
    const [first, second] = (request.mock.calls as any[]).map(([q]) => q);
    expect(first.headers['x-wealthsimple-otp']).toBeUndefined();
    expect(second.headers['x-wealthsimple-otp']).toBe('123456;remember=true');
    expect(JSON.parse(second.body)).toMatchObject({ grant_type: 'password', client_id: 'cid' });
  });
});
