import type { AddonContext } from '@wealthfolio/addon-sdk';
import { ApiChangedError, BlockedError, UnauthenticatedError } from './errors';
import {
  CLIENT_ID,
  GRAPHQL_URL,
  LOGIN_CHALLENGE_URL,
  PASSKEY_OPTIONS_URL,
  PASSKEY_REDIRECT_URI,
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
  body: Record<string, unknown>,
  clientId: string | undefined,
  otp?: string,
  otpClaim?: string,
  rememberClaim?: string,
  extraHeaders?: Record<string, string>,
  auth?: WsRequest['auth'],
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
    auth,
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
  | { kind: 'deviceApprovalRequired'; challengeId?: string }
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
function classify(p: Parsed, otpSent: boolean, passwordGrant = false): LoginResult {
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
  if (err === 'login_challenge_required') {
    const id = j?.login_challenge_id;
    return {
      kind: 'deviceApprovalRequired',
      challengeId: typeof id === 'string' && /^[\w-]{4,200}$/.test(id) ? id : undefined,
    };
  }
  const otp = header(p.resp.headers, 'x-wealthsimple-otp');
  if (otp?.startsWith('required'))
    return { kind: 'otpRequired', method: /method=(\w+)/.exec(otp)?.[1] ?? 'unknown' };
  if (otp?.startsWith('invalid') || (otpSent && err === 'invalid_grant'))
    return { kind: 'otpInvalid' };
  if (passwordGrant && err === 'invalid_grant')
    return {
      kind: 'error',
      status: p.status,
      message: 'Wealthsimple refused the password login. Use passkey login instead.',
    };
  if (typeof err === 'string' && err.includes('turnstile')) return { kind: 'turnstileRequired' };
  return {
    kind: 'error',
    status: p.status,
    message: j?.error_description ?? err ?? `HTTP ${p.status}`,
  };
}

async function grant(
  call: () => Promise<Parsed>,
  otpSent: boolean,
  passwordGrant = false,
): Promise<LoginResult> {
  try {
    return classify(await call(), otpSent, passwordGrant);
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
    clientSecretKey?: string;
    challengeId?: string;
  },
): Promise<LoginResult> {
  const otp = a.otp?.replace(/\s+/g, '');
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
        a.challengeId ? undefined : otp && (a.remember ? `${otp};remember=true` : otp),
        undefined,
        a.rememberClaim,
        deviceHeaders(a.device, {
          'x-ws-profile': 'undefined',
          ...(a.challengeId ? { 'x-wealthsimple-login-challenge-id': a.challengeId } : {}),
        }),
        a.clientSecretKey ? { type: 'bearer', secretKey: a.clientSecretKey } : undefined,
      ),
    !!otp && !a.challengeId,
    true,
  );
}

/** Anonymous app token (scope "read") that the web app fetches before the password grant. */
export async function clientCredentials(
  ctx: Ctx,
  device: string,
  clientId?: string,
): Promise<
  | { kind: 'ok'; token: string }
  | { kind: 'blocked' }
  | { kind: 'error'; message: string; status?: number }
> {
  try {
    const p = await tokenGrant(
      ctx,
      { grant_type: 'client_credentials', scope: 'read' },
      clientId,
      undefined,
      undefined,
      undefined,
      deviceHeaders(device),
    );
    if (detectCloudflare(p.resp)) return { kind: 'blocked' };
    if (p.status === 200 && typeof p.json?.access_token === 'string')
      return { kind: 'ok', token: p.json.access_token };
    return {
      kind: 'error',
      status: p.status,
      message: `Client token refused (HTTP ${p.status}${typeof p.json?.error === 'string' ? `, ${p.json.error}` : ''})`,
    };
  } catch {
    return { kind: 'error', message: 'Network request failed' };
  }
}

export type PasskeyOptions =
  | { kind: 'ok'; options: Record<string, unknown>; challengeKey: string }
  | { kind: 'blocked' }
  | { kind: 'error'; message: string; status?: number };

export async function passkeyOptions(
  ctx: Ctx,
  clientSecretKey: string,
  device: string,
): Promise<PasskeyOptions> {
  try {
    const p = await wsRequest(ctx, {
      method: 'POST',
      url: PASSKEY_OPTIONS_URL,
      headers: deviceHeaders(device),
      auth: { type: 'bearer', secretKey: clientSecretKey },
    }).then(parse);
    if (detectCloudflare(p.resp)) return { kind: 'blocked' };
    const options = p.json?.options;
    const challengeKey = p.json?.challenge_key;
    if (
      p.status >= 200 &&
      p.status < 300 &&
      options &&
      typeof options === 'object' &&
      typeof options.challenge === 'string' &&
      options.challenge &&
      typeof challengeKey === 'string' &&
      challengeKey
    )
      return { kind: 'ok', options, challengeKey };
    return {
      kind: 'error',
      status: p.status,
      message: `Could not get a passkey challenge (HTTP ${p.status})`,
    };
  } catch {
    return { kind: 'error', message: 'Network request failed' };
  }
}

export interface PasskeyAssertion {
  type: 'public-key';
  id: string;
  rawId: string;
  response: { authenticatorData: string; clientDataJSON: string; signature: string };
  [k: string]: unknown;
}

export function parsePasskeyAssertion(text: string): PasskeyAssertion | undefined {
  let a: any;
  try {
    a = JSON.parse(text.trim());
  } catch {
    return undefined;
  }
  const r = a?.response;
  const str = (v: unknown) => typeof v === 'string' && v.length > 0;
  return a?.type === 'public-key' &&
    str(a.id) &&
    str(a.rawId) &&
    r &&
    typeof r === 'object' &&
    str(r.authenticatorData) &&
    str(r.clientDataJSON) &&
    str(r.signature)
    ? a
    : undefined;
}

export async function passkeyLogin(
  ctx: Ctx,
  a: {
    challengeKey: string;
    assertion: PasskeyAssertion;
    device: string;
    clientId?: string;
    challengeId?: string;
  },
): Promise<LoginResult> {
  try {
    const p = await tokenGrant(
      ctx,
      {
        grant_type: 'webauthn',
        challenge_key: a.challengeKey,
        webauthn_credential: a.assertion,
        skip_provision: true,
        redirect_uri: PASSKEY_REDIRECT_URI,
        scope: SCOPE,
      },
      a.clientId,
      undefined,
      undefined,
      undefined,
      deviceHeaders(a.device, {
        'x-ws-profile': 'undefined',
        ...(a.challengeId ? { 'x-wealthsimple-login-challenge-id': a.challengeId } : {}),
      }),
    );
    const r = classify(p, false);
    if (r.kind !== 'ok')
      return r.kind === 'error'
        ? { ...r, message: `${r.message}. Start again for a fresh passkey challenge.` }
        : r;
    const tokenType = p.json?.token_type;
    if (typeof tokenType !== 'string' || tokenType.toLowerCase() !== 'bearer')
      return { kind: 'error', message: 'The passkey login did not return a bearer token' };
    const scope = p.json?.scope;
    const allowed = new Set(SCOPE.split(' '));
    if (
      scope !== undefined &&
      (typeof scope !== 'string' ||
        !scope
          .split(/\s+/)
          .filter(Boolean)
          .every((x: string) => allowed.has(x)))
    )
      return { kind: 'error', message: 'The passkey login returned more than read-only access' };
    return r;
  } catch {
    return { kind: 'error', message: 'Network request failed' };
  }
}

export type ChallengeStatus = 'approved' | 'pending' | 'refused';

export async function loginChallengeStatus(
  ctx: Ctx,
  clientSecretKey: string,
  challengeId: string,
  device: string,
): Promise<ChallengeStatus> {
  const p = await wsRequest(ctx, {
    method: 'GET',
    url: LOGIN_CHALLENGE_URL,
    headers: deviceHeaders(device, { 'x-wealthsimple-login-challenge-id': challengeId }),
    auth: { type: 'bearer', secretKey: clientSecretKey },
  }).then(parse);
  const status = p.json?.status;
  return status === 'approved' || status === 'pending' ? status : 'refused';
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

export function passkeySnippet(options: Record<string, unknown>): string {
  const literal = JSON.stringify(JSON.stringify(options));
  return `(async () => {
  if (location.origin !== 'https://my.wealthsimple.com') {
    throw new Error('Open https://my.wealthsimple.com/app/login first.');
  }
  const copyAssertion = copy;
  const publicKey = PublicKeyCredential.parseRequestOptionsFromJSON(JSON.parse(${literal}));
  const credential = await navigator.credentials.get({ publicKey });
  if (!credential) throw new Error('No passkey assertion.');
  copyAssertion(JSON.stringify(credential.toJSON()));
  console.info('Copied. Paste it into Wealthfolio now.');
})();`;
}
