import type { AddonContext } from '@wealthfolio/addon-sdk';
import { ApiChangedError, BlockedError, UnauthenticatedError } from './errors';
import {
  CLIENT_ID,
  GRAPHQL_URL,
  SCOPE,
  TOKEN_INFO_URL,
  TOKEN_URL,
  USER_AGENT,
  WS_CLIENT_HEADER,
} from './constants';

// Only the network broker is needed; tests pass a fake.
export type Ctx = { api: Pick<AddonContext['api'], 'network'> };

export interface WsRequest {
  method: 'GET' | 'POST';
  url: string;
  headers?: Record<string, string>;
  body?: string;
  // The host rejects a raw Authorization header; it injects the bearer from this secret instead.
  auth?: { type: 'bearer'; secretKey: string };
  timeoutSecs?: number;
}

export interface WsResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
  durationMs: number;
}

// crypto.randomUUID needs a secure context, which the sandbox iframe may not have.
export function uuid(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

const sessionId = uuid();
const deviceId = uuid();

export async function wsRequest(ctx: Ctx, req: WsRequest): Promise<WsResponse> {
  const headers: Record<string, string> = {
    'User-Agent': USER_AGENT,
    Accept: 'application/json',
    'x-wealthsimple-client': WS_CLIENT_HEADER,
    'x-ws-profile': 'trade',
    'x-ws-api-version': '12',
    'x-ws-locale': 'en-CA',
    'x-platform-os': 'web',
    'x-ws-session-id': sessionId,
    'x-ws-device-id': deviceId,
    ...(req.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...req.headers,
  };
  const t0 = Date.now();
  const res = await ctx.api.network.request({
    method: req.method,
    url: req.url,
    headers,
    body: req.body,
    auth: req.auth,
    timeoutSecs: req.timeoutSecs ?? 30,
  });
  return { status: res.status, headers: res.headers, body: res.body, durationMs: Date.now() - t0 };
}

export function detectCloudflare(resp: Pick<WsResponse, 'status' | 'headers' | 'body'>): boolean {
  if (![403, 429, 503].includes(resp.status)) return false;
  const ct =
    Object.entries(resp.headers).find(([k]) => k.toLowerCase() === 'content-type')?.[1] ?? '';
  return ct.includes('text/html') || resp.body.includes('error code: 1015');
}

export interface Parsed {
  status: number;
  json: any; // null when the body is not JSON
  resp: WsResponse;
}

function parse(resp: WsResponse): Parsed {
  let json: unknown = null;
  try {
    json = JSON.parse(resp.body);
  } catch {
    /* HTML or empty body */
  }
  return { status: resp.status, json, resp };
}

function tokenGrant(
  ctx: Ctx,
  body: Record<string, string | boolean>,
  clientId: string | undefined,
  otp?: string,
  otpClaim?: string,
  rememberClaim?: string,
  extraHeaders?: Record<string, string>,
) {
  // The first password grant answers 401 with `x-wealthsimple-otp: required; method=app`
  // plus an `x-wealthsimple-otp-authenticated-claim` JWT. The OTP retry echoes that claim.
  // A successful OTP sent as `<code>;remember=true` yields a 30-day `x-wealthsimple-otp-claim`
  // (intent OtpRememberMe); the web app sends it on later logins to skip OTP.
  const headers: Record<string, string> = {};
  if (otp) headers['x-wealthsimple-otp'] = otp;
  if (otpClaim) headers['x-wealthsimple-otp-authenticated-claim'] = otpClaim;
  if (rememberClaim) headers['x-wealthsimple-otp-claim'] = rememberClaim;
  Object.assign(headers, extraHeaders);
  return wsRequest(ctx, {
    method: 'POST',
    url: TOKEN_URL,
    headers: Object.keys(headers).length ? headers : undefined,
    body: JSON.stringify({ ...body, client_id: clientId || CLIENT_ID }),
  }).then(parse);
}

export function loginRaw(
  ctx: Ctx,
  a: {
    email: string;
    password: string;
    otp?: string;
    otpClaim?: string;
    rememberClaim?: string;
    clientId?: string;
    // Diagnostics only: override x-ws-device-id / x-ws-session-id / x-ws-profile.
    extraHeaders?: Record<string, string>;
  },
) {
  return tokenGrant(
    ctx,
    // skip_provision mirrors the web app's login body; the plan's read-only scope stays.
    {
      grant_type: 'password',
      username: a.email,
      password: a.password,
      scope: SCOPE,
      skip_provision: true,
    },
    a.clientId,
    a.otp && `${a.otp};remember=true`,
    a.otpClaim,
    a.rememberClaim,
    a.extraHeaders,
  );
}

export function refreshRaw(ctx: Ctx, refreshToken: string, clientId?: string) {
  return tokenGrant(ctx, { grant_type: 'refresh_token', refresh_token: refreshToken }, clientId);
}

export function tokenInfo(ctx: Ctx, accessSecretKey: string) {
  return wsRequest(ctx, {
    method: 'GET',
    url: TOKEN_INFO_URL,
    auth: { type: 'bearer', secretKey: accessSecretKey },
  }).then(parse);
}

export function gqlRaw(
  ctx: Ctx,
  accessSecretKey: string | null,
  operationName: string,
  query: string,
  variables: Record<string, unknown>,
) {
  return wsRequest(ctx, {
    method: 'POST',
    url: GRAPHQL_URL,
    body: JSON.stringify({ operationName, query, variables }),
    auth: accessSecretKey ? { type: 'bearer', secretKey: accessSecretKey } : undefined,
  }).then(parse);
}

// ---- Typed layer used by sync code ----

export type TokenOk = {
  kind: 'ok';
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  rememberClaim?: string;
};
export type LoginResult =
  | TokenOk
  | { kind: 'otpRequired'; method: string }
  | { kind: 'otpInvalid' }
  | { kind: 'deviceApprovalRequired' }
  | { kind: 'turnstileRequired' }
  | { kind: 'blocked' }
  | { kind: 'error'; message: string; status?: number };
export type RefreshResult =
  | TokenOk
  | { kind: 'blocked' }
  | { kind: 'error'; message: string; status?: number };

const header = (h: Record<string, string>, name: string) =>
  Object.entries(h).find(([k]) => k.toLowerCase() === name)?.[1];

const deviceHeaders = (device: string, extra?: Record<string, string>) => ({
  'x-ws-device-id': device,
  'x-ws-session-id': `user_${device}`,
  ...extra,
});

// Messages are WS `error_description` or fixed text: never echo request data (password, OTP, tokens).
function classify(p: Parsed, otpSent: boolean): LoginResult {
  if (detectCloudflare(p.resp)) return { kind: 'blocked' };
  const j = p.json;
  if (
    p.status === 200 &&
    typeof j?.access_token === 'string' &&
    typeof j?.refresh_token === 'string'
  ) {
    return {
      kind: 'ok',
      accessToken: j.access_token,
      refreshToken: j.refresh_token,
      expiresIn: Number(j.expires_in),
      rememberClaim: header(p.resp.headers, 'x-wealthsimple-otp-claim'),
    };
  }
  const err = j?.error;
  if (err === 'login_challenge_required') return { kind: 'deviceApprovalRequired' };
  const otp = header(p.resp.headers, 'x-wealthsimple-otp');
  if (otp?.startsWith('required'))
    return { kind: 'otpRequired', method: /method=(\w+)/.exec(otp)?.[1] ?? 'unknown' };
  if (otp?.startsWith('invalid') || (otpSent && err === 'invalid_grant'))
    return { kind: 'otpInvalid' };
  if (typeof err === 'string' && err.includes('turnstile')) return { kind: 'turnstileRequired' };
  return {
    kind: 'error',
    status: p.status,
    message: j?.error_description ?? err ?? `HTTP ${p.status}`,
  };
}

async function grant(call: () => Promise<Parsed>, otpSent: boolean): Promise<LoginResult> {
  try {
    return classify(await call(), otpSent);
  } catch {
    return { kind: 'error', message: 'Network request failed' };
  }
}

export function login(
  ctx: Ctx,
  a: {
    email: string;
    password: string;
    device: string;
    otp?: string;
    /** Ask WS for a 30-day remember-me claim with this OTP. */
    remember?: boolean;
    rememberClaim?: string;
    clientId?: string;
  },
): Promise<LoginResult> {
  return grant(
    () =>
      tokenGrant(
        ctx,
        {
          grant_type: 'password',
          username: a.email,
          password: a.password,
          scope: SCOPE,
          skip_provision: true,
        },
        a.clientId,
        a.otp && (a.remember ? `${a.otp};remember=true` : a.otp),
        undefined,
        a.rememberClaim,
        deviceHeaders(a.device, { 'x-ws-profile': 'undefined' }),
      ),
    !!a.otp,
  );
}

export async function refresh(
  ctx: Ctx,
  refreshToken: string,
  device: string,
  clientId?: string,
): Promise<RefreshResult> {
  const r = await grant(
    () =>
      tokenGrant(
        ctx,
        { grant_type: 'refresh_token', refresh_token: refreshToken },
        clientId,
        undefined,
        undefined,
        undefined,
        deviceHeaders(device),
      ),
    false,
  );
  return r.kind === 'ok' || r.kind === 'blocked' || r.kind === 'error'
    ? r
    : { kind: 'error', message: 'Unexpected login challenge on refresh' };
}

const MIN_GAP_MS = 250;
const RETRY_STATUSES = [429, 502, 503, 504];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let lastCall = 0;
// Serialises every GraphQL call in the module, across connections.
let chain: Promise<unknown> = Promise.resolve();

async function gqlOnce(
  ctx: Ctx,
  access: string,
  op: string,
  query: string,
  vars: Record<string, unknown>,
) {
  for (let attempt = 0; ; attempt++) {
    const wait = lastCall + MIN_GAP_MS - Date.now();
    if (wait > 0) await sleep(wait);
    let p: Parsed;
    try {
      p = await gqlRaw(ctx, access, op, query, vars);
    } finally {
      lastCall = Date.now();
    }
    // Checked before the retry list: a Cloudflare 429/503 must never be retried.
    if (detectCloudflare(p.resp)) throw new BlockedError();
    if (RETRY_STATUSES.includes(p.status) && attempt < 3) {
      const ra = Number(header(p.resp.headers, 'retry-after'));
      await sleep(Number.isFinite(ra) && ra > 0 ? Math.min(ra, 120) * 1000 : 2000 * 2 ** attempt);
      continue;
    }
    const errors = p.json?.errors;
    if (Array.isArray(errors) && errors.length) {
      if (errors.some((e: any) => e?.extensions?.code === 'UNAUTHENTICATED'))
        throw new UnauthenticatedError();
      throw new ApiChangedError();
    }
    if (p.status === 401) throw new UnauthenticatedError();
    if (p.status >= 400) throw new Error(`Wealthsimple request failed (HTTP ${p.status})`);
    if (!p.json?.data) throw new ApiChangedError();
    return p.json.data;
  }
}

export function gql(
  ctx: Ctx,
  accessSecretKey: string,
  operationName: string,
  query: string,
  variables: Record<string, unknown>,
): Promise<any> {
  const run = chain.then(() => gqlOnce(ctx, accessSecretKey, operationName, query, variables));
  chain = run.catch(() => undefined);
  return run;
}
