import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  gql,
  login,
  parsePasskeyAssertion,
  passkeyLogin,
  passkeyOptions,
  passkeySnippet,
  refresh,
} from './client';
import { ApiChangedError, BlockedError, UnauthenticatedError } from './errors';
import { drive, fakeCtx, json } from './test-helpers';

const ok = { access_token: 'at-secret', refresh_token: 'rt-secret', expires_in: 1800 };
const args = { email: 'user@example.com', password: 'pw-secret', device: 'dev-1' };

describe('login result kinds', () => {
  const cases: [string, any, any, Partial<typeof args & { otp: string }>?][] = [
    [
      '200 with remember-me claim',
      json(ok, 200, { 'x-wealthsimple-otp-claim': 'claim-1' }),
      {
        kind: 'ok',
        accessToken: 'at-secret',
        refreshToken: 'rt-secret',
        expiresIn: 1800,
        rememberClaim: 'claim-1',
      },
      { otp: '123456' },
    ],
    ['200 without claim', json(ok), { kind: 'ok', rememberClaim: undefined }],
    [
      'otp required',
      json({ error: 'invalid_grant' }, 401, { 'x-wealthsimple-otp': 'required; method=app' }),
      { kind: 'otpRequired', method: 'app' },
    ],
    [
      'otp invalid header',
      json({ error: 'invalid_grant' }, 401, { 'x-wealthsimple-otp': 'invalid' }),
      { kind: 'otpInvalid' },
      { otp: '000000' },
    ],
    [
      'otp invalid fallback',
      json({ error: 'invalid_grant' }, 401),
      { kind: 'otpInvalid' },
      { otp: '000000' },
    ],
    [
      'device approval',
      json({ error: 'login_challenge_required', purpose: 'login_approval' }, 401),
      { kind: 'deviceApprovalRequired' },
      { otp: '123456' },
    ],
    ['turnstile', json({ error: 'turnstile_required' }, 401), { kind: 'turnstileRequired' }],
    [
      'cloudflare',
      { status: 403, headers: { 'content-type': 'text/html' }, body: '<html>' },
      { kind: 'blocked' },
    ],
    [
      'plain error',
      json({ error: 'invalid_request', error_description: 'Bad request' }, 400),
      { kind: 'error', message: 'Bad request', status: 400 },
    ],
    [
      'bare invalid_grant points to passkey login',
      json({ error: 'invalid_grant', error_description: 'Wrong email or password' }, 401),
      { kind: 'error', status: 401, message: expect.stringMatching(/passkey/) },
    ],
  ];
  it.each(cases)('%s', async (_n, res, expected, extra) => {
    const { ctx } = fakeCtx(() => res);
    expect(await login(ctx, { ...args, ...extra })).toMatchObject(expected);
  });

  it('never throws on network failure and leaks nothing in messages', async () => {
    const { ctx } = fakeCtx(() => {
      throw new Error('boom pw-secret');
    });
    const r = await login(ctx, { ...args, otp: '123456' });
    expect(r.kind).toBe('error');
    expect(JSON.stringify(r)).not.toMatch(/pw-secret|123456/);
  });

  it('sends the web-app login headers and body', async () => {
    const { ctx, request } = fakeCtx(() => json(ok));
    await login(ctx, {
      ...args,
      otp: '123456',
      remember: true,
      rememberClaim: 'claim-1',
      clientId: 'cid',
    });
    const req = request.mock.calls[0][0];
    expect(req.headers).toMatchObject({
      'x-ws-profile': 'undefined',
      'x-ws-device-id': 'dev-1',
      'x-ws-session-id': 'user_dev-1',
      'x-wealthsimple-otp': '123456;remember=true',
      'x-wealthsimple-otp-claim': 'claim-1',
    });
    expect(JSON.parse(req.body)).toMatchObject({
      grant_type: 'password',
      skip_provision: true,
      client_id: 'cid',
    });
  });

  it('omits optional headers when not given', async () => {
    const { ctx, request } = fakeCtx(() => json(ok));
    await login(ctx, args);
    const h = request.mock.calls[0][0].headers;
    expect(h['x-wealthsimple-otp']).toBeUndefined();
    expect(h['x-wealthsimple-otp-claim']).toBeUndefined();
  });

  it('removes spaces from the code', async () => {
    const { ctx, request } = fakeCtx(() => json(ok));
    await login(ctx, { ...args, otp: ' 071 886 ' });
    expect(request.mock.calls[0][0].headers['x-wealthsimple-otp']).toBe('071886');
  });
});

describe('refresh', () => {
  it('returns ok and error shapes', async () => {
    const good = fakeCtx(() => json(ok));
    expect(await refresh(good.ctx, 'rt0', 'dev-1')).toMatchObject({
      kind: 'ok',
      refreshToken: 'rt-secret',
    });
    expect(JSON.parse(good.request.mock.calls[0][0].body)).toMatchObject({
      grant_type: 'refresh_token',
      refresh_token: 'rt0',
    });
    const bad = fakeCtx(() => json({ error: 'invalid_grant' }, 400));
    expect(await refresh(bad.ctx, 'rt0', 'dev-1')).toMatchObject({ kind: 'error', status: 400 });
  });
});

describe('gql', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const data = (d: unknown = { x: 1 }) => json({ data: d });
  const call = (ctx: any) => gql(ctx, 'ws.c.access', 'Op', 'query', {});

  it('returns data, uses a 30 s timeout and bearer auth, never a raw Authorization header', async () => {
    const { ctx, request } = fakeCtx(() => data());
    expect(await drive(call(ctx))).toEqual({ x: 1 });
    const req = request.mock.calls[0][0];
    expect(req.timeoutSecs).toBe(30);
    expect(req.auth).toEqual({ type: 'bearer', secretKey: 'ws.c.access' });
    expect(Object.keys(req.headers).map((h) => h.toLowerCase())).not.toContain('authorization');
  });

  it('spaces consecutive calls by at least 250 ms and never overlaps them', async () => {
    const times: number[] = [];
    let inflight = 0;
    let max = 0;
    const { ctx } = fakeCtx(async () => {
      times.push(Date.now());
      max = Math.max(max, ++inflight);
      await new Promise((r) => setTimeout(r, 10));
      inflight--;
      return data();
    });
    await drive(Promise.all([call(ctx), call(ctx), call(ctx)]));
    expect(times).toHaveLength(3);
    expect(times[1] - times[0]).toBeGreaterThanOrEqual(250);
    expect(times[2] - times[1]).toBeGreaterThanOrEqual(250);
    expect(max).toBe(1);
  });

  it('retries 429 with 2 s then 4 s backoff', async () => {
    const times: number[] = [];
    const res = [json({}, 429), json({}, 429), data()];
    const { ctx, request } = fakeCtx(() => {
      times.push(Date.now());
      return res.shift()!;
    });
    await drive(call(ctx));
    expect(request).toHaveBeenCalledTimes(3);
    expect(times[1] - times[0]).toBeGreaterThanOrEqual(2000);
    expect(times[2] - times[1]).toBeGreaterThanOrEqual(4000);
  });

  it('honours Retry-After and gives up after 3 retries', async () => {
    const times: number[] = [];
    const { ctx, request } = fakeCtx(() => {
      times.push(Date.now());
      return json({}, 503, { 'retry-after': '10' });
    });
    await expect(drive(call(ctx))).rejects.toThrow(/HTTP 503/);
    expect(request).toHaveBeenCalledTimes(4);
    expect(times[1] - times[0]).toBeGreaterThanOrEqual(10_000);
  });

  it.each([429, 503])('Cloudflare HTML %i throws BlockedError without retry', async (status) => {
    const { ctx, request } = fakeCtx(() => ({
      status,
      headers: { 'content-type': 'text/html' },
      body: '<html>',
    }));
    await expect(drive(call(ctx))).rejects.toBeInstanceOf(BlockedError);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('UNAUTHENTICATED (and a bare 401) throw UnauthenticatedError', async () => {
    const a = fakeCtx(() => json({ errors: [{ extensions: { code: 'UNAUTHENTICATED' } }] }, 401));
    await expect(drive(call(a.ctx))).rejects.toBeInstanceOf(UnauthenticatedError);
    const b = fakeCtx(() => ({ status: 401, body: '' }));
    await expect(drive(call(b.ctx))).rejects.toBeInstanceOf(UnauthenticatedError);
  });

  it('any other GraphQL error or a missing data object throws ApiChangedError', async () => {
    const a = fakeCtx(() => json({ errors: [{ message: 'Cannot query field "x"' }] }));
    await expect(drive(call(a.ctx))).rejects.toThrow(ApiChangedError);
    await expect(drive(call(a.ctx))).rejects.toThrow('Wealthsimple API changed — update the addon');
    const b = fakeCtx(() => json({ nothing: true }));
    await expect(drive(call(b.ctx))).rejects.toBeInstanceOf(ApiChangedError);
  });
});

describe('passkey', () => {
  const assertion = {
    type: 'public-key' as const,
    id: 'cred-1',
    rawId: 'cred-1',
    response: { authenticatorData: 'ad', clientDataJSON: 'cd', signature: 'sig' },
  };
  const tokens = { ...ok, token_type: 'Bearer', scope: 'invest.read trade.read tax.read' };

  it('asks for the challenge with the client token', async () => {
    const { ctx, request } = fakeCtx(() =>
      json({ options: { challenge: 'abc', rpId: 'wealthsimple.com' }, challenge_key: 'key-1' }),
    );
    expect(await passkeyOptions(ctx, 'ws.c.client', 'dev-1')).toEqual({
      kind: 'ok',
      options: { challenge: 'abc', rpId: 'wealthsimple.com' },
      challengeKey: 'key-1',
    });
    const req = request.mock.calls[0][0];
    expect(req.method).toBe('POST');
    expect(req.url).toBe(
      'https://api.production.wealthsimple.com/v1/webauthn/authentication/options',
    );
    expect(req.auth).toEqual({ type: 'bearer', secretKey: 'ws.c.client' });
    expect(req.headers['x-ws-device-id']).toBe('dev-1');
  });

  it('rejects a challenge without options or key', async () => {
    const { ctx } = fakeCtx(() => json({ options: {}, challenge_key: 'key-1' }));
    expect((await passkeyOptions(ctx, 'ws.c.client', 'dev-1')).kind).toBe('error');
  });

  it('accepts only a complete public-key assertion', () => {
    expect(parsePasskeyAssertion(` ${JSON.stringify(assertion)}\n`)).toEqual(assertion);
    expect(parsePasskeyAssertion('not json')).toBeUndefined();
    expect(parsePasskeyAssertion(JSON.stringify({ ...assertion, type: 'other' }))).toBeUndefined();
    expect(
      parsePasskeyAssertion(
        JSON.stringify({ ...assertion, response: { ...assertion.response, signature: '' } }),
      ),
    ).toBeUndefined();
  });

  it('sends the webauthn grant with the read-only scope and no bearer', async () => {
    const { ctx, request } = fakeCtx(() => json(tokens));
    const r = await passkeyLogin(ctx, { challengeKey: 'key-1', assertion, device: 'dev-1' });
    expect(r).toMatchObject({ kind: 'ok', accessToken: 'at-secret', refreshToken: 'rt-secret' });
    const req = request.mock.calls[0][0];
    expect(req.auth).toBeUndefined();
    expect(req.headers['x-ws-profile']).toBe('undefined');
    expect(JSON.parse(req.body)).toEqual({
      grant_type: 'webauthn',
      challenge_key: 'key-1',
      webauthn_credential: assertion,
      skip_provision: true,
      redirect_uri: 'https://my.wealthsimple.com/app/login',
      scope: 'invest.read trade.read tax.read',
      client_id: '4da53ac2b03225bed1550eba8e4611e086c7b905a3855e6ed12ea08c246758fa',
    });
  });

  it('refuses tokens with more than read-only access or no bearer type', async () => {
    const wide = fakeCtx(() => json({ ...tokens, scope: 'invest.read invest.write' }));
    expect(
      await passkeyLogin(wide.ctx, { challengeKey: 'k', assertion, device: 'dev-1' }),
    ).toMatchObject({ kind: 'error', message: expect.stringMatching(/read-only/) });
    const untyped = fakeCtx(() => json(ok));
    expect(
      (await passkeyLogin(untyped.ctx, { challengeKey: 'k', assertion, device: 'dev-1' })).kind,
    ).toBe('error');
  });

  it('builds a snippet that only runs on the Wealthsimple origin', () => {
    const s = passkeySnippet({ challenge: 'abc' });
    expect(s).toContain("location.origin !== 'https://my.wealthsimple.com'");
    expect(s).toContain(JSON.stringify(JSON.stringify({ challenge: 'abc' })));
  });
});
