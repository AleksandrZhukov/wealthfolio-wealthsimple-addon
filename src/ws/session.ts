import { AsyncLock, withLock } from '../lib/async-lock';
import {
  deleteSecret,
  getConnections,
  getSecret,
  setSecret,
  updateConnection,
  type StateCtx,
} from '../state';
import { login, refresh, tokenInfo, type Ctx, type LoginResult } from './client';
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
  },
): Promise<AddResult> {
  const r = await login(ctx, {
    email: a.email,
    password: a.password,
    otp: a.otp,
    remember: a.remember,
    device: a.device,
    rememberClaim: (await getSecret(ctx, a.connId, 'otpclaim')) ?? undefined,
    clientId: a.clientIdOverride,
  });
  if (r.kind !== 'ok') return r;

  // Secrets are written only after the identity is known, so a failed add leaves nothing behind.
  let identityId: unknown;
  await setSecret(ctx, a.connId, 'access', r.accessToken);
  try {
    identityId = (await tokenInfo(ctx, `ws.${a.connId}.access`)).json?.identity_canonical_id;
  } catch {
    identityId = undefined;
  } finally {
    await deleteSecret(ctx, a.connId, 'access');
  }
  if (typeof identityId !== 'string')
    return { kind: 'error', message: 'Could not read the Wealthsimple identity' };

  await setSecret(ctx, a.connId, 'refresh', r.refreshToken);
  await setSecret(ctx, a.connId, 'device', a.device);
  // An OTP login without the opt-in also drops a claim saved earlier.
  if (a.otp && !a.remember) await deleteSecret(ctx, a.connId, 'otpclaim');
  else if (r.rememberClaim) await setSecret(ctx, a.connId, 'otpclaim', r.rememberClaim);
  await updateConnection(ctx, a.connId, { status: 'ok', lastError: undefined });
  return { kind: 'ok', identityId };
}
