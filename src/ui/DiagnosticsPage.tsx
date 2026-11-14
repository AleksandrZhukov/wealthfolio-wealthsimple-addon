import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Checkbox,
  Input,
  Label,
  Page,
  PageContent,
  PageHeader,
  Textarea,
} from '@wealthfolio/ui';
import { useRef, useState } from 'react';
import type { AddonContext } from '@wealthfolio/addon-sdk';
import { createAnonymizer } from '../dev/anonymize';
import {
  detectCloudflare,
  gqlRaw as gql,
  loginRaw as login,
  refreshRaw as refresh,
  tokenInfo,
  type Parsed,
} from '../ws/client';
import { CLIENT_ID } from '../ws/constants';
import { FETCH_ACTIVITY_FEED_ITEMS, FETCH_ALL_ACCOUNT_FINANCIALS } from '../ws/queries';

type Ctx = { api: AddonContext['api'] };

const REFRESH_KEY = 'ws.diag.refresh';
const ACCESS_KEY = 'ws.diag.access';
const REMEMBER_KEY = 'ws.diag.otpclaim';
const API = 'api.production.wealthsimple.com';
const APP = 'my.wealthsimple.com';

const mask = (s: string) => '*'.repeat(Math.max(0, s.length - 4)) + s.slice(-4);
const histogram = (xs: string[]) =>
  Object.entries(xs.reduce<Record<string, number>>((h, x) => ({ ...h, [x]: (h[x] ?? 0) + 1 }), {}))
    .map(([k, n]) => `${k}=${n}`)
    .join(', ');

// Sandbox iframe is `allow-scripts` only (addon-iframe-manager.ts:496): no <form onSubmit>,
// no downloads. Hence plain buttons with onClick and a textarea for the fixture.
export default function DiagnosticsPage({ ctx }: { ctx: Ctx }) {
  const { secrets } = ctx.api;
  const [log, setLog] = useState<string[]>([]);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [otp, setOtp] = useState('');
  const [echoClaim, setEchoClaim] = useState(true);
  // Paste the `wssdi` cookie value from my.wealthsimple.com to test whether the
  // login challenge is tied to an unknown device id.
  const [deviceId, setDeviceId] = useState('');
  const [profileUndefined, setProfileUndefined] = useState(false);
  const [clientId, setClientId] = useState(CLIENT_ID);
  const [fixture, setFixture] = useState('');
  const identityId = useRef('');
  // Short-lived JWT from the 401 that demanded OTP; echoed on the retry, never persisted.
  const otpClaim = useRef<string | undefined>(undefined);
  const accountsBody = useRef('');
  const activitiesBody = useRef('');
  const accountIds = useRef<string[]>([]);

  const say = (line: string) =>
    setLog((l) => [...l, `${new Date().toISOString().slice(11, 19)} ${line}`]);
  // Request/response metadata only. Bodies are shown solely for responses that carry no credentials or user data.
  const rec = (step: string, method: string, host: string, p: Parsed, showBody = false) => {
    const { resp } = p;
    const type =
      Object.entries(resp.headers).find(([k]) => k.toLowerCase() === 'content-type')?.[1] ?? '-';
    say(
      `[${step}] ${method} ${host} -> ${resp.status} ${resp.durationMs}ms ${resp.body.length}B ${type}` +
        (showBody ? ` | ${resp.body.slice(0, 200).replace(/\s+/g, ' ')}` : ''),
    );
  };
  const run = (step: string, fn: () => Promise<void>) => async () => {
    try {
      await fn();
    } catch (e) {
      say(`[${step}] threw: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  const gqlErrors = (p: Parsed) =>
    Array.isArray(p.json?.errors)
      ? `errors: ${p.json.errors
          .map((e: any) => e?.message)
          .join(' / ')
          .slice(0, 200)}`
      : '';

  const stepA = run('A', async () => {
    const p = await gql(ctx, null, 'FetchAllAccountFinancials', FETCH_ALL_ACCOUNT_FINANCIALS, {
      identityId: 'x',
      pageSize: 1,
    });
    rec('A', 'POST', APP, p, true);
    say(
      `[A] ${p.json ? 'JSON' : 'NOT JSON (HTML?)'}, cloudflare=${detectCloudflare(p.resp)} -> ` +
        (p.json && !detectCloudflare(p.resp) ? 'GO' : 'NO-GO'),
    );
  });

  const stepB = run('B', async () => {
    const rememberClaim = (await secrets.get(REMEMBER_KEY)) ?? undefined;
    const p = await login(ctx, {
      email,
      password,
      otp: otp || undefined,
      otpClaim: echoClaim ? otpClaim.current : undefined,
      rememberClaim,
      clientId,
      extraHeaders: {
        ...(deviceId ? { 'x-ws-device-id': deviceId, 'x-ws-session-id': `user_${deviceId}` } : {}),
        ...(profileUndefined ? { 'x-ws-profile': 'undefined' } : {}),
      },
    });
    // Error bodies carry no tokens, only error/error_description.
    rec('B', 'POST', API, p, p.status !== 200);
    say(
      `[B] sent otp=${otp ? 'yes' : 'no'} authClaim=${otpClaim.current && echoClaim ? 'yes' : 'no'} rememberClaim=${rememberClaim ? 'yes' : 'no'} deviceOverride=${deviceId ? 'yes' : 'no'} profile=${profileUndefined ? 'undefined' : 'trade'}`,
    );
    say(
      `[B] response header names: ${
        Object.keys(p.resp.headers)
          .filter((k) => k.startsWith('x-wealthsimple'))
          .join(', ') || '-'
      }`,
    );
    const remember = p.resp.headers['x-wealthsimple-otp-claim'];
    if (remember) {
      await secrets.set(REMEMBER_KEY, remember);
      say('[B] remember-me claim received and stored');
    }
    const claim = p.resp.headers['x-wealthsimple-otp-authenticated-claim'];
    if (claim) otpClaim.current = claim;
    const otpHdr = p.resp.headers['x-wealthsimple-otp'];
    if (otpHdr) say(`[B] x-wealthsimple-otp: ${otpHdr}`);
    if (p.status === 200 && p.json?.access_token) {
      await secrets.set(REFRESH_KEY, p.json.refresh_token);
      await secrets.set(ACCESS_KEY, p.json.access_token);
      setPassword('');
      setOtp('');
      otpClaim.current = undefined;
      say(`[B] ok expires_in=${p.json.expires_in} scope=${p.json.scope}`);
    } else {
      const err = p.json?.error;
      say(
        `[B] failed error=${err ?? 'n/a'}${err === 'invalid_grant' ? ' (OTP required? enter the code and retry)' : ''}`,
      );
    }
  });

  const stepC = run('C', async () => {
    const p = await tokenInfo(ctx, ACCESS_KEY);
    rec('C', 'GET', API, p);
    const id = p.json?.identity_canonical_id;
    if (typeof id === 'string') identityId.current = id;
    say(`[C] identity_canonical_id ${id ? `present ${mask(id)}` : 'absent'}`);
  });

  const stepD = run('D', async () => {
    const old = await secrets.get(REFRESH_KEY);
    if (!old) return say('[D] no refresh token; run B first');
    const first = await refresh(ctx, old, clientId);
    rec('D', 'POST', API, first);
    if (first.status !== 200 || !first.json?.refresh_token)
      return say(`[D] first refresh failed error=${first.json?.error ?? 'n/a'}`);
    await secrets.set(REFRESH_KEY, first.json.refresh_token);
    await secrets.set(ACCESS_KEY, first.json.access_token);
    const second = await refresh(ctx, old, clientId);
    rec('D', 'POST', API, second);
    // If the old token still works, WS did not revoke it and handed out yet another token; keep the newest.
    if (second.status === 200 && second.json?.refresh_token) {
      await secrets.set(REFRESH_KEY, second.json.refresh_token);
      await secrets.set(ACCESS_KEY, second.json.access_token);
    }
    say(
      `[D] first=${first.status} replay-of-old=${second.status} error=${second.json?.error ?? 'n/a'} -> rotation ${second.status === 200 ? 'NOT enforced' : 'confirmed'}`,
    );
  });

  const stepE = run('E', async () => {
    if (!identityId.current) return say('[E] no identity; run C first');
    const p = await gql(
      ctx,
      ACCESS_KEY,
      'FetchAllAccountFinancials',
      FETCH_ALL_ACCOUNT_FINANCIALS,
      {
        identityId: identityId.current,
        pageSize: 25,
      },
    );
    rec('E', 'POST', APP, p);
    const conn = p.json?.data?.identity?.accounts;
    const nodes: any[] = conn?.edges?.map((e: any) => e.node) ?? [];
    if (!nodes.length) return say(`[E] no accounts parsed (schema guess wrong?) ${gqlErrors(p)}`);
    accountsBody.current = p.resp.body;
    accountIds.current = nodes.map((n) => n.id);
    say(
      `[E] ${nodes.length} accounts, hasNextPage=${conn.pageInfo?.hasNextPage}, ${p.resp.body.length}B`,
    );
    nodes.forEach((n) => say(`[E]   ${n.unifiedAccountType} / ${n.status} / ${n.currency}`));
  });

  const stepF = run('F', async () => {
    if (!accountIds.current.length) return say('[F] no accounts; run E first');
    const day = 86400000;
    const p = await gql(ctx, ACCESS_KEY, 'FetchActivityFeedItems', FETCH_ACTIVITY_FEED_ITEMS, {
      first: 50,
      orderBy: 'OCCURRED_AT_DESC',
      condition: {
        accountIds: accountIds.current,
        startDate: new Date(Date.now() - 90 * day).toISOString(),
        endDate: new Date(Date.now() + day).toISOString(),
      },
    });
    rec('F', 'POST', APP, p);
    const conn = p.json?.data?.activityFeedItems;
    const nodes: any[] = conn?.edges?.map((e: any) => e.node) ?? [];
    if (!conn) return say(`[F] unexpected shape (schema guess wrong?) ${gqlErrors(p)}`);
    activitiesBody.current = p.resp.body;
    say(
      `[F] ${nodes.length} rows, ${p.resp.body.length}B, hasNextPage=${conn.pageInfo?.hasNextPage}`,
    );
    say(`[F] types: ${histogram(nodes.map((n) => `${n.type}/${n.subType}`))}`);
  });

  const stepG = run('G', async () => {
    if (!accountsBody.current || !activitiesBody.current) return say('[G] run E and F first');
    const anon = createAnonymizer();
    setFixture(
      JSON.stringify(
        {
          accounts: anon(JSON.parse(accountsBody.current)),
          activities: anon(JSON.parse(activitiesBody.current)),
        },
        null,
        2,
      ),
    );
    say('[G] fixture rendered below; review it by eye, then copy it');
  });

  const wipe = run('wipe', async () => {
    await secrets.delete(REFRESH_KEY);
    await secrets.delete(ACCESS_KEY);
    await secrets.delete(REMEMBER_KEY);
    say('[wipe] ws.diag.* secrets deleted');
  });

  const input = (v: string, set: (s: string) => void, ph: string, type = 'text') => (
    <Input type={type} value={v} placeholder={ph} onChange={(e) => set(e.target.value)} />
  );
  const btn = (label: string, onClick: () => void) => (
    <Button variant="outline" size="sm" onClick={onClick}>
      {label}
    </Button>
  );
  const check = (id: string, on: boolean, set: (b: boolean) => void, label: string) => (
    <div className="flex items-center gap-2">
      <Checkbox id={id} checked={on} onCheckedChange={(b) => set(b)} />
      <Label htmlFor={id}>{label}</Label>
    </div>
  );

  return (
    <Page>
      <PageHeader heading="Wealthsimple Diagnostics (Phase 0)" />
      <PageContent>
        <Card>
          <CardHeader>
            <CardTitle>Steps</CardTitle>
            <CardDescription>
              Dev-only. Never logs request headers, request bodies, tokens, password or OTP.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-wrap gap-2">{btn('A. Unauthenticated GraphQL', stepA)}</div>
            <div className="grid gap-2 md:grid-cols-2">
              {input(email, setEmail, 'email')}
              {input(password, setPassword, 'password', 'password')}
              {input(otp, setOtp, 'OTP (optional)')}
              {input(deviceId, setDeviceId, 'x-ws-device-id override (wssdi cookie)')}
              {input(clientId, setClientId, 'client_id override')}
            </div>
            {check(
              'ws-diag-profile',
              profileUndefined,
              setProfileUndefined,
              'x-ws-profile: undefined on login (as the web app)',
            )}
            {check(
              'ws-diag-echo',
              echoClaim,
              setEchoClaim,
              'echo authenticated-claim on OTP retry',
            )}
            <div className="flex flex-wrap gap-2">
              {btn('B. Login', stepB)}
              {btn('C. Token info', stepC)}
              {btn('D. Refresh + replay', stepD)}
              {btn('E. Accounts', stepE)}
              {btn('F. Activities page', stepF)}
              {btn('G. Build fixtures', stepG)}
              {btn('Wipe secrets', wipe)}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Log</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <pre className="bg-muted min-h-80 whitespace-pre-wrap rounded-md p-3 font-mono text-xs">
              {log.join('\n')}
            </pre>
            {fixture && (
              <Textarea
                readOnly
                className="h-75 font-mono text-xs"
                value={fixture}
                onFocus={(e) => e.target.select()}
              />
            )}
          </CardContent>
        </Card>
      </PageContent>
    </Page>
  );
}
