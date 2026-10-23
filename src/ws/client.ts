import type { AddonContext } from '@wealthfolio/addon-sdk';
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
function uuid(): string {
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
  const ct = Object.entries(resp.headers).find(([k]) => k.toLowerCase() === 'content-type')?.[1] ?? '';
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
  // A successful OTP with `remember=true` yields a 30-day `x-wealthsimple-otp-claim`
  // (intent OtpRememberMe); the web app sends it on later logins to skip OTP.
  const headers: Record<string, string> = {};
  if (otp) headers['x-wealthsimple-otp'] = `${otp};remember=true`;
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

export function login(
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
    { grant_type: 'password', username: a.email, password: a.password, scope: SCOPE, skip_provision: true },
    a.clientId,
    a.otp,
    a.otpClaim,
    a.rememberClaim,
    a.extraHeaders,
  );
}

export function refresh(ctx: Ctx, refreshToken: string, clientId?: string) {
  return tokenGrant(ctx, { grant_type: 'refresh_token', refresh_token: refreshToken }, clientId);
}

export function tokenInfo(ctx: Ctx, accessSecretKey: string) {
  return wsRequest(ctx, {
    method: 'GET',
    url: TOKEN_INFO_URL,
    auth: { type: 'bearer', secretKey: accessSecretKey },
  }).then(parse);
}

export function gql(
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
