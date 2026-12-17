import { AsyncLock, withLock } from '../lib/async-lock';
import {
  deleteSecret,
  getConnections,
  getSecret,
  secretKey,
  setSecret,
  updateConnection,
  type StateCtx,
} from '../state';
import {
  clientCredentials,
  login,
  loginChallengeStatus,
  passkeyLogin,
  passkeyOptions,
  refresh,
  tokenInfo,
  type Ctx,
  type LoginResult,
  type PasskeyAssertion,
  type TokenOk,
} from './client';
import { BlockedError, NeedsLoginError, UnauthenticatedError } from './errors';

type SessionCtx = Ctx & StateCtx;

export const syncAllLock = new AsyncLock();

const locks = new Map<string, AsyncLock>();
const lockFor = (connId: string) => {
  let l = locks.get(connId);
  if (!l) locks.set(connId, (l = new AsyncLock()));
  return l;
};

async function needsLogin(ctx: SessionCtx, connId: string, message?: string): Promise<never> {
  // Device and remember-me claim stay: re-login needs them.
  await deleteSecret(ctx, connId, 'refresh');
  await deleteSecret(ctx, connId, 'access');
  await updateConnection(ctx, connId, { status: 'needsLogin', lastError: message });
  throw new NeedsLoginError(message);
}

// Refreshes and leaves a fresh access secret in place. The new refresh token is persisted
// before anything else uses it.
async function openSession(ctx: SessionCtx, connId: string): Promise<void> {
  const [tok, device, conn] = await Promise.all([
    getSecret(ctx, connId, 'refresh'),
    getSecret(ctx, connId, 'device'),
    getConnections(ctx).then((all) => all.find((c) => c.id === connId)),
  ]);
  if (!tok || !device) return needsLogin(ctx, connId);
  const r = await refresh(ctx, tok, device, conn?.clientIdOverride);
  if (r.kind === 'blocked') throw new BlockedError();
  if (r.kind === 'error') {
    if (r.status === 400 || r.status === 401) return needsLogin(ctx, connId, r.message);
    throw new Error(r.message);
  }
  try {
    await setSecret(ctx, connId, 'refresh', r.refreshToken);
    await setSecret(ctx, connId, 'access', r.accessToken);
  } catch (e) {
    // WS may already have retired the old token, so a lost new one cannot be recovered.
    return needsLogin(
      ctx,
      connId,
      e instanceof Error ? e.message : 'Could not store the refresh token',
    );
  }
}

export function withSession<T>(
  ctx: SessionCtx,
  connId: string,
  fn: (accessSecretKey: string) => Promise<T>,
): Promise<T> {
  return withLock(lockFor(connId), async () => {
    const accessKey = `ws.${connId}.access`;
    try {
      await openSession(ctx, connId);
      try {
        return await fn(accessKey);
      } catch (e) {
        if (!(e instanceof UnauthenticatedError)) throw e;
      }
      await openSession(ctx, connId);
      try {
        return await fn(accessKey);
      } catch (e) {
        return e instanceof UnauthenticatedError ? needsLogin(ctx, connId) : Promise.reject(e);
      }
    } finally {
      await deleteSecret(ctx, connId, 'access');
    }
  });
}

export type AddResult = Exclude<LoginResult, { kind: 'ok' }> | { kind: 'ok'; identityId: string };

export async function addOrRelogin(
  ctx: SessionCtx,
  a: {
    connId: string;
    email: string;
    password: string;
    otp?: string;
    /** Keep a 30-day remember-me claim so later logins skip the OTP. Opt-in. */
    remember?: boolean;
    device: string;
    clientIdOverride?: string;
    onApprovalNeeded?: () => void;
    sleep?: (ms: number) => Promise<void>;
  },
): Promise<AddResult> {
  const client = await clientCredentials(ctx, a.device, a.clientIdOverride);
  if (client.kind !== 'ok') return client;
  const clientSecretKey = secretKey(a.connId, 'client');
  await setSecret(ctx, a.connId, 'client', client.token);
  try {
    return await passwordLogin(ctx, a, clientSecretKey);
  } finally {
    await deleteSecret(ctx, a.connId, 'client');
  }
}

const APPROVAL_POLL_MS = 5_000;
const APPROVAL_TIMEOUT_MS = 120_000;

type ApprovalOpts = {
  onApprovalNeeded?: () => void;
  sleep?: (ms: number) => Promise<void>;
};

async function withApproval(
  ctx: SessionCtx,
  a: ApprovalOpts & { device: string },
  clientSecretKey: string,
  attempt: (challengeId?: string) => Promise<LoginResult>,
): Promise<LoginResult> {
  const r = await attempt();
  if (r.kind !== 'deviceApprovalRequired' || !r.challengeId) return r;
  const challengeId = r.challengeId;
  const sleep = a.sleep ?? ((ms: number) => new Promise<void>((res) => setTimeout(res, ms)));
  a.onApprovalNeeded?.();
  let status: 'approved' | 'pending' | 'refused' = 'pending';
  for (
    let waited = 0;
    status === 'pending' && waited < APPROVAL_TIMEOUT_MS;
    waited += APPROVAL_POLL_MS
  ) {
    await sleep(APPROVAL_POLL_MS);
    status = await loginChallengeStatus(ctx, clientSecretKey, challengeId, a.device).catch(
      () => 'pending' as const,
    );
  }
  if (status !== 'approved')
    return {
      kind: 'error',
      message:
        status === 'pending'
          ? 'Login approval timed out: approve it in the Wealthsimple app within 2 minutes'
          : 'Login was not approved in the Wealthsimple app',
    };
  return attempt(challengeId);
}

async function passwordLogin(
  ctx: SessionCtx,
  a: Parameters<typeof addOrRelogin>[1],
  clientSecretKey: string,
): Promise<AddResult> {
  const base = {
    email: a.email,
    password: a.password,
    otp: a.otp,
    remember: a.remember,
    device: a.device,
    rememberClaim: (await getSecret(ctx, a.connId, 'otpclaim')) ?? undefined,
    clientId: a.clientIdOverride,
    clientSecretKey,
  };
  const r = await withApproval(ctx, a, clientSecretKey, (challengeId) =>
    login(ctx, challengeId ? { ...base, otp: undefined, challengeId } : base),
  );
  if (r.kind !== 'ok') return r;
  return storeSession(ctx, a.connId, a.device, r, (rememberClaim) =>
    a.otp && !a.remember
      ? deleteSecret(ctx, a.connId, 'otpclaim')
      : rememberClaim
        ? setSecret(ctx, a.connId, 'otpclaim', rememberClaim)
        : undefined,
  );
}

// Secrets are written only after the identity is known, so a failed add leaves nothing behind.
async function storeSession(
  ctx: SessionCtx,
  connId: string,
  device: string,
  r: TokenOk,
  after?: (rememberClaim?: string) => Promise<void> | undefined,
): Promise<AddResult> {
  let identityId: unknown;
  await setSecret(ctx, connId, 'access', r.accessToken);
  try {
    identityId = (await tokenInfo(ctx, secretKey(connId, 'access'))).json?.identity_canonical_id;
  } catch {
    identityId = undefined;
  } finally {
    await deleteSecret(ctx, connId, 'access');
  }
  if (typeof identityId !== 'string')
    return { kind: 'error', message: 'Could not read the Wealthsimple identity' };

  await setSecret(ctx, connId, 'refresh', r.refreshToken);
  await setSecret(ctx, connId, 'device', device);
  await after?.(r.rememberClaim);
  await updateConnection(ctx, connId, { status: 'ok', lastError: undefined });
  return { kind: 'ok', identityId };
}

type PasskeyBase = { connId: string; device: string; clientIdOverride?: string };

export type PasskeyStart =
  | { kind: 'ok'; options: Record<string, unknown>; challengeKey: string }
  | { kind: 'blocked' }
  | { kind: 'error'; message: string; status?: number };

export async function startPasskeyLogin(ctx: SessionCtx, a: PasskeyBase): Promise<PasskeyStart> {
  const client = await clientCredentials(ctx, a.device, a.clientIdOverride);
  if (client.kind !== 'ok') return client;
  await setSecret(ctx, a.connId, 'client', client.token);
  const r = await passkeyOptions(ctx, secretKey(a.connId, 'client'), a.device);
  if (r.kind !== 'ok') await deleteSecret(ctx, a.connId, 'client');
  return r;
}

export async function finishPasskeyLogin(
  ctx: SessionCtx,
  a: PasskeyBase & ApprovalOpts & { challengeKey: string; assertion: PasskeyAssertion },
): Promise<AddResult> {
  const clientSecretKey = secretKey(a.connId, 'client');
  try {
    const r = await withApproval(ctx, a, clientSecretKey, (challengeId) =>
      passkeyLogin(ctx, {
        challengeKey: a.challengeKey,
        assertion: a.assertion,
        device: a.device,
        clientId: a.clientIdOverride,
        challengeId,
      }),
    );
    if (r.kind !== 'ok') return r;
    return await storeSession(ctx, a.connId, a.device, r);
  } finally {
    await deleteSecret(ctx, a.connId, 'client');
  }
}

export const cancelPasskeyLogin = (ctx: SessionCtx, connId: string) =>
  deleteSecret(ctx, connId, 'client');
