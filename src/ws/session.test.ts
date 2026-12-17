import { describe, expect, it } from 'vitest';
import { getConnections, secretKey, type Connection } from '../state';
import { UnauthenticatedError, NeedsLoginError } from './errors';
import { addOrRelogin, finishPasskeyLogin, startPasskeyLogin, withSession } from './session';
import { fakeCtx, json, type FakeRes } from './test-helpers';

const C = 'c0000000-0000-4000-8000-000000000001';
const conn: Connection = {
  id: C,
  name: 'Alex',
  email: 'user@example.com',
  identityId: 'identity-test0001',
  syncFrom: '2025-01-01',
  status: 'ok',
};
const tokens = (n: number) =>
  json({ access_token: `at${n}`, refresh_token: `rt${n}`, expires_in: 1800 });

async function setup(handler: (req: any, n: number) => FakeRes | Promise<FakeRes>) {
  let n = 0;
  const f = fakeCtx((req) => handler(req, req.url.endsWith('/token') && ++n));
  await f.storage.set('connections', JSON.stringify([conn]));
  await f.secrets.set(secretKey(C, 'refresh'), 'rt0');
  await f.secrets.set(secretKey(C, 'device'), 'dev-1');
  await f.secrets.set(secretKey(C, 'otpclaim'), 'claim-1');
  const status = async () => (await getConnections(f.ctx))[0].status;
  const refreshes = () => f.request.mock.calls.length;
  return { ...f, status, refreshes };
}

describe('withSession', () => {
  it('persists the rotated refresh token before fn runs and deletes the access secret after', async () => {
    const s = await setup((_r, n) => tokens(n));
    const seen = await withSession(s.ctx, C, async (key) => ({
      key,
      refresh: s.secrets.m.get(secretKey(C, 'refresh')),
      access: s.secrets.m.get(key),
    }));
    expect(seen).toEqual({ key: secretKey(C, 'access'), refresh: 'rt1', access: 'at1' });
    expect(s.secrets.m.has(secretKey(C, 'access'))).toBe(false);
    expect(s.secrets.m.get(secretKey(C, 'refresh'))).toBe('rt1');
  });

  it('deletes the access secret even when fn throws, and rethrows', async () => {
    const s = await setup((_r, n) => tokens(n));
    await expect(
      withSession(s.ctx, C, async () => Promise.reject(new Error('sync failed'))),
    ).rejects.toThrow('sync failed');
    expect(s.secrets.m.has(secretKey(C, 'access'))).toBe(false);
    expect(await s.status()).toBe('ok');
  });

  it('UNAUTHENTICATED triggers exactly one more refresh and one retry', async () => {
    const s = await setup((_r, n) => tokens(n));
    let calls = 0;
    const r = await withSession(s.ctx, C, async () => {
      if (++calls === 1) throw new UnauthenticatedError();
      return 'done';
    });
    expect(r).toBe('done');
    expect(calls).toBe(2);
    expect(s.refreshes()).toBe(2);
  });

  it('a second UNAUTHENTICATED ends in needsLogin without a third attempt', async () => {
    const s = await setup((_r, n) => tokens(n));
    let calls = 0;
    await expect(
      withSession(s.ctx, C, async () => {
        calls++;
        throw new UnauthenticatedError();
      }),
    ).rejects.toBeInstanceOf(NeedsLoginError);
    expect(calls).toBe(2);
    expect(s.refreshes()).toBe(2);
    expect(await s.status()).toBe('needsLogin');
    expect([...s.secrets.m.keys()].sort()).toEqual([
      secretKey(C, 'device'),
      secretKey(C, 'otpclaim'),
    ]);
  });

  it('refresh invalid_grant: needsLogin, refresh+access deleted, device and claim kept, fn not run', async () => {
    const s = await setup(() =>
      json({ error: 'invalid_grant', error_description: 'expired' }, 401),
    );
    let ran = false;
    await expect(withSession(s.ctx, C, async () => (ran = true))).rejects.toBeInstanceOf(
      NeedsLoginError,
    );
    expect(ran).toBe(false);
    expect(await s.status()).toBe('needsLogin');
    expect([...s.secrets.m.keys()].sort()).toEqual([
      secretKey(C, 'device'),
      secretKey(C, 'otpclaim'),
    ]);
  });

  it('a transient refresh failure keeps the secrets and the status', async () => {
    const s = await setup(() => json({}, 500));
    await expect(withSession(s.ctx, C, async () => 1)).rejects.not.toBeInstanceOf(NeedsLoginError);
    expect(s.secrets.m.get(secretKey(C, 'refresh'))).toBe('rt0');
    expect(await s.status()).toBe('ok');
  });

  it('secrets.set failing after a successful refresh goes to needsLogin', async () => {
    const s = await setup((_r, n) => tokens(n));
    const realSet = s.secrets.set;
    s.secrets.set = async (k, v) => {
      if (k === secretKey(C, 'refresh')) throw new Error('keyring locked');
      return realSet(k, v);
    };
    await expect(withSession(s.ctx, C, async () => 1)).rejects.toThrow('keyring locked');
    expect(await s.status()).toBe('needsLogin');
    expect(s.secrets.m.has(secretKey(C, 'refresh'))).toBe(false);
    expect(s.secrets.m.has(secretKey(C, 'access'))).toBe(false);
  });

  it('two concurrent syncs run one after the other, so refreshes never overlap', async () => {
    let inflight = 0;
    let max = 0;
    const s = await setup(async (_r, n) => {
      max = Math.max(max, ++inflight);
      await new Promise((r) => setTimeout(r, 5));
      inflight--;
      return tokens(n);
    });
    const order: string[] = [];
    const run = (id: string) =>
      withSession(s.ctx, C, async () => {
        order.push(`${id}+`);
        await new Promise((r) => setTimeout(r, 5));
        order.push(`${id}-`);
      });
    await Promise.all([run('a'), run('b')]);
    expect(order).toEqual(['a+', 'a-', 'b+', 'b-']);
    expect(max).toBe(1);
  });
});

describe('addOrRelogin', () => {
  const args = { connId: C, email: 'user@example.com', password: 'pw-secret', device: 'dev-1' };
  const isClientGrant = (req: any) =>
    req.url.endsWith('/token') && JSON.parse(req.body).grant_type === 'client_credentials';
  const router =
    (login: FakeRes) =>
    (req: any): FakeRes =>
      isClientGrant(req)
        ? json({ access_token: 'client-token' })
        : req.url.endsWith('/token/info')
          ? json({ identity_canonical_id: 'identity-test0001' })
          : login;
  const passwordGrants = (s: { request: { mock: { calls: any[][] } } }) =>
    s.request.mock.calls
      .map((c) => c[0])
      .filter((r) => r.url.endsWith('/token') && JSON.parse(r.body).grant_type === 'password');

  it('stores refresh, device and claim, returns the identity, and never stores the password', async () => {
    const s = fakeCtx(
      router(
        json({ access_token: 'at1', refresh_token: 'rt1', expires_in: 1800 }, 200, {
          'x-wealthsimple-otp-claim': 'claim-2',
        }),
      ),
    );
    const r = await addOrRelogin(s.ctx, { ...args, otp: '123456', remember: true });
    expect(r).toEqual({ kind: 'ok', identityId: 'identity-test0001' });
    expect(passwordGrants(s)[0].headers['x-wealthsimple-otp']).toBe('123456;remember=true');
    expect(s.secrets.m.get(secretKey(C, 'refresh'))).toBe('rt1');
    expect(s.secrets.m.get(secretKey(C, 'device'))).toBe('dev-1');
    expect(s.secrets.m.get(secretKey(C, 'otpclaim'))).toBe('claim-2');
    expect(s.secrets.m.has(secretKey(C, 'access'))).toBe(false);
    const all = JSON.stringify([...s.secrets.m, ...s.storage.m]);
    expect(all).not.toMatch(/pw-secret|123456/);
  });

  it('without the opt-in, does not ask for a remember-me claim and drops a saved one', async () => {
    const s = fakeCtx(
      router(
        json({ access_token: 'at1', refresh_token: 'rt1', expires_in: 1800 }, 200, {
          'x-wealthsimple-otp-claim': 'claim-2',
        }),
      ),
    );
    await s.secrets.set(secretKey(C, 'otpclaim'), 'claim-1');
    expect((await addOrRelogin(s.ctx, { ...args, otp: '123456' })).kind).toBe('ok');
    expect(passwordGrants(s)[0].headers['x-wealthsimple-otp']).toBe('123456');
    expect(s.secrets.m.has(secretKey(C, 'otpclaim'))).toBe(false);
  });

  it('sends the stored remember-me claim and returns otpRequired without storing anything', async () => {
    const s = fakeCtx(
      router(
        json({ error: 'invalid_grant' }, 401, { 'x-wealthsimple-otp': 'required; method=app' }),
      ),
    );
    await s.secrets.set(secretKey(C, 'otpclaim'), 'claim-1');
    expect(await addOrRelogin(s.ctx, args)).toEqual({ kind: 'otpRequired', method: 'app' });
    expect(passwordGrants(s)[0].headers['x-wealthsimple-otp-claim']).toBe('claim-1');
    expect([...s.secrets.m.keys()]).toEqual([secretKey(C, 'otpclaim')]);
  });

  it('relogin resets a needsLogin connection to ok', async () => {
    const s = fakeCtx(
      router(json({ access_token: 'at1', refresh_token: 'rt1', expires_in: 1800 })),
    );
    await s.storage.set(
      'connections',
      JSON.stringify([{ ...conn, status: 'needsLogin', lastError: 'expired' }]),
    );
    await addOrRelogin(s.ctx, args);
    const c = (await getConnections(s.ctx))[0];
    expect(c.status).toBe('ok');
    expect(c.lastError).toBeUndefined();
  });

  it('a failed token/info leaves no secrets behind', async () => {
    const s = fakeCtx((req) =>
      isClientGrant(req)
        ? json({ access_token: 'client-token' })
        : req.url.endsWith('/token/info')
          ? json({}, 500)
          : json({ access_token: 'at1', refresh_token: 'rt1', expires_in: 1 }),
    );
    expect((await addOrRelogin(s.ctx, args)).kind).toBe('error');
    expect(s.secrets.m.size).toBe(0);
  });
  it('gets a client token first and sends it as the bearer of the password grant', async () => {
    const s = fakeCtx(
      router(json({ access_token: 'at1', refresh_token: 'rt1', expires_in: 1800 })),
    );
    let clientSecretDuringGrant: string | null = null;
    const realRequest = s.request.getMockImplementation()!;
    s.request.mockImplementation(async (req: any) => {
      if (req.url.endsWith('/token') && JSON.parse(req.body).grant_type === 'password')
        clientSecretDuringGrant = await s.secrets.get(secretKey(C, 'client'));
      return realRequest(req);
    });
    expect((await addOrRelogin(s.ctx, args)).kind).toBe('ok');
    const first = s.request.mock.calls[0][0];
    expect(JSON.parse(first.body)).toMatchObject({
      grant_type: 'client_credentials',
      scope: 'read',
    });
    expect(first.auth).toBeUndefined();
    expect(passwordGrants(s)[0].auth).toEqual({
      type: 'bearer',
      secretKey: secretKey(C, 'client'),
    });
    expect(clientSecretDuringGrant).toBe('client-token');
    expect(s.secrets.m.has(secretKey(C, 'client'))).toBe(false);
  });

  it('a bare invalid_grant points to passkey login without an OTP, and is otpInvalid with one', async () => {
    const s = fakeCtx(router(json({ error: 'invalid_grant' }, 401)));
    expect(await addOrRelogin(s.ctx, args)).toMatchObject({
      kind: 'error',
      status: 401,
      message: expect.stringMatching(/passkey/),
    });
    expect(await addOrRelogin(s.ctx, { ...args, otp: '123456' })).toEqual({ kind: 'otpInvalid' });
    expect(s.secrets.m.size).toBe(0);
  });

  it('a refused client token stops before the password is sent', async () => {
    const s = fakeCtx(() => json({ error: 'invalid_client' }, 401));
    const r = await addOrRelogin(s.ctx, args);
    expect(r).toMatchObject({ kind: 'error', status: 401 });
    expect(passwordGrants(s)).toHaveLength(0);
    expect(s.secrets.m.size).toBe(0);
  });

  it('login_challenge_required: polls the mobile approval, then retries with the challenge id', async () => {
    let polls = 0;
    let grants = 0;
    const s = fakeCtx((req: any) => {
      if (isClientGrant(req)) return json({ access_token: 'client-token' });
      if (req.url.endsWith('/login_challenge'))
        return json({ status: ++polls < 3 ? 'pending' : 'approved' });
      if (req.url.endsWith('/token/info'))
        return json({ identity_canonical_id: 'identity-test0001' });
      return ++grants === 1
        ? json({ error: 'login_challenge_required', login_challenge_id: 'chal-123' }, 401)
        : json({ access_token: 'at1', refresh_token: 'rt1', expires_in: 1800 });
    });
    let notified = false;
    const r = await addOrRelogin(s.ctx, {
      ...args,
      otp: '123456',
      onApprovalNeeded: () => (notified = true),
      sleep: async () => {},
    });
    expect(r).toEqual({ kind: 'ok', identityId: 'identity-test0001' });
    expect(notified).toBe(true);
    expect(polls).toBe(3);
    const poll = s.request.mock.calls
      .map((c) => c[0])
      .find((q) => q.url.endsWith('/login_challenge'));
    expect(poll.method).toBe('GET');
    expect(poll.headers['x-wealthsimple-login-challenge-id']).toBe('chal-123');
    expect(poll.auth).toEqual({ type: 'bearer', secretKey: secretKey(C, 'client') });
    const [firstGrant, retry] = passwordGrants(s);
    expect(firstGrant.headers['x-wealthsimple-login-challenge-id']).toBeUndefined();
    expect(retry.headers['x-wealthsimple-login-challenge-id']).toBe('chal-123');
    expect(retry.headers['x-wealthsimple-otp']).toBeUndefined();
    expect(retry.auth).toEqual({ type: 'bearer', secretKey: secretKey(C, 'client') });
    expect(s.secrets.m.has(secretKey(C, 'client'))).toBe(false);
    expect(s.secrets.m.get(secretKey(C, 'refresh'))).toBe('rt1');
  });

  it('a login approval that never comes times out and leaves no secrets', async () => {
    const s = fakeCtx((req: any) => {
      if (isClientGrant(req)) return json({ access_token: 'client-token' });
      if (req.url.endsWith('/login_challenge')) return json({ status: 'pending' });
      return json({ error: 'login_challenge_required', login_challenge_id: 'chal-123' }, 401);
    });
    const r = await addOrRelogin(s.ctx, { ...args, sleep: async () => {} });
    expect(r).toMatchObject({ kind: 'error', message: expect.stringMatching(/timed out/) });
    expect(passwordGrants(s)).toHaveLength(1);
    expect(s.secrets.m.size).toBe(0);
  });

  it('a refused login approval is reported without a retry', async () => {
    const s = fakeCtx((req: any) => {
      if (isClientGrant(req)) return json({ access_token: 'client-token' });
      if (req.url.endsWith('/login_challenge')) return json({ status: 'denied' });
      return json({ error: 'login_challenge_required', login_challenge_id: 'chal-123' }, 401);
    });
    const r = await addOrRelogin(s.ctx, { ...args, sleep: async () => {} });
    expect(r).toMatchObject({ kind: 'error', message: expect.stringMatching(/not approved/) });
    expect(passwordGrants(s)).toHaveLength(1);
    expect(s.secrets.m.size).toBe(0);
  });
});

describe('passkey login', () => {
  const assertion = {
    type: 'public-key' as const,
    id: 'cred-1',
    rawId: 'cred-1',
    response: { authenticatorData: 'ad', clientDataJSON: 'cd', signature: 'sig' },
  };
  const base = { connId: C, device: 'dev-1' };
  const isGrant = (req: any, type: string) =>
    req.url.endsWith('/token') && JSON.parse(req.body).grant_type === type;

  it('gets a challenge, then logs in after mobile approval and keeps no client token', async () => {
    let webauthn = 0;
    const s = fakeCtx((req: any) => {
      if (isGrant(req, 'client_credentials')) return json({ access_token: 'client-token' });
      if (req.url.endsWith('/authentication/options'))
        return json({ options: { challenge: 'abc' }, challenge_key: 'key-1' });
      if (req.url.endsWith('/login_challenge')) return json({ status: 'approved' });
      if (req.url.endsWith('/token/info'))
        return json({ identity_canonical_id: 'identity-test0001' });
      return ++webauthn === 1
        ? json({ error: 'login_challenge_required', login_challenge_id: 'chal-1' }, 401)
        : json({
            access_token: 'at1',
            refresh_token: 'rt1',
            expires_in: 1800,
            token_type: 'bearer',
          });
    });
    const start = await startPasskeyLogin(s.ctx, base);
    expect(start).toEqual({ kind: 'ok', options: { challenge: 'abc' }, challengeKey: 'key-1' });
    expect(s.secrets.m.get(secretKey(C, 'client'))).toBe('client-token');
    const r = await finishPasskeyLogin(s.ctx, {
      ...base,
      challengeKey: 'key-1',
      assertion,
      sleep: async () => {},
    });
    expect(r).toEqual({ kind: 'ok', identityId: 'identity-test0001' });
    const grants = s.request.mock.calls.map((c) => c[0]).filter((q) => isGrant(q, 'webauthn'));
    expect(grants).toHaveLength(2);
    expect(grants[1].headers['x-wealthsimple-login-challenge-id']).toBe('chal-1');
    expect(s.secrets.m.has(secretKey(C, 'client'))).toBe(false);
    expect(s.secrets.m.get(secretKey(C, 'refresh'))).toBe('rt1');
    expect(JSON.stringify([...s.secrets.m])).not.toMatch(/sig|cred-1/);
  });

  it('a refused challenge leaves no secrets', async () => {
    const s = fakeCtx((req: any) =>
      isGrant(req, 'client_credentials') ? json({ access_token: 'client-token' }) : json({}, 403),
    );
    expect((await startPasskeyLogin(s.ctx, base)).kind).toBe('error');
    expect(s.secrets.m.size).toBe(0);
  });

  it('a refused passkey exchange stores nothing and asks for a fresh challenge', async () => {
    const s = fakeCtx(() => json({ error: 'invalid_grant' }, 401));
    await s.secrets.set(secretKey(C, 'client'), 'client-token');
    const r = await finishPasskeyLogin(s.ctx, { ...base, challengeKey: 'k', assertion });
    expect(r).toMatchObject({ kind: 'error', message: expect.stringMatching(/fresh passkey/) });
    expect(s.secrets.m.size).toBe(0);
  });
});
