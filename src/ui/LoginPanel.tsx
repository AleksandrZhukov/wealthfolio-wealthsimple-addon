import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Checkbox,
  Input,
  Page,
  PageContent,
  PageHeader,
  Textarea,
} from '@wealthfolio/ui';
import { Loader2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  getConnections,
  getSecret,
  setConnections,
  updateConnection,
  type Connection,
} from '../state';
import {
  addOrRelogin,
  cancelPasskeyLogin,
  finishPasskeyLogin,
  startPasskeyLogin,
  type AddResult,
} from '../ws/session';
import { parsePasskeyAssertion, passkeySnippet, uuid } from '../ws/client';
import { ErrorText, Field, errText, type UiCtx } from './common';

export default function LoginPanel(p: {
  ctx: UiCtx;
  connId?: string;
  onDone: (connId: string, isNew: boolean) => void;
  onCancel: () => void;
}) {
  const [loaded, setLoaded] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [otp, setOtp] = useState('');
  const [needOtp, setNeedOtp] = useState(false);
  const [remember, setRemember] = useState(false);
  const [device, setDevice] = useState('');
  const [clientId, setClientId] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [awaitingApproval, setAwaitingApproval] = useState(false);
  const [mode, setMode] = useState<'passkey' | 'password'>('passkey');
  const [challenge, setChallenge] = useState<{ snippet: string; challengeKey: string }>();
  const [assertion, setAssertion] = useState('');
  const [copied, setCopied] = useState(false);
  const [newId] = useState(uuid);
  const connId = p.connId ?? newId;

  useEffect(() => {
    (async () => {
      if (p.connId) {
        const c = (await getConnections(p.ctx)).find((x) => x.id === p.connId);
        setEmail(c?.email ?? '');
        setClientId(c?.clientIdOverride ?? '');
        setDevice((await getSecret(p.ctx, p.connId, 'device')) ?? '');
      }
      setLoaded(true);
    })().catch((e) => setError(errText(e)));
    // Password and OTP live only in this component.
    return () => {
      setPassword('');
      setOtp('');
      setAssertion('');
      void cancelPasskeyLogin(p.ctx, connId);
    };
  }, []);
  if (!loaded) return null;

  const wipe = () => {
    setPassword('');
    setOtp('');
    setNeedOtp(false);
    setAssertion('');
    setChallenge(undefined);
    setCopied(false);
  };

  const saveConnection = async (identityId: string) => {
    if (p.connId) {
      await updateConnection(p.ctx, connId, {
        email: email.trim(),
        identityId,
        clientIdOverride: clientId.trim() || undefined,
      });
    } else {
      const c: Connection = {
        id: connId,
        name: name.trim() || email.trim(),
        email: email.trim(),
        identityId,
        clientIdOverride: clientId.trim() || undefined,
        syncFrom: new Date().toISOString().slice(0, 10),
        status: 'ok',
      };
      await setConnections(p.ctx, [...(await getConnections(p.ctx)), c]);
    }
    wipe();
    p.onDone(connId, !p.connId);
  };

  const showError = (r: Exclude<AddResult, { kind: 'ok' }>) => {
    switch (r.kind) {
      case 'otpRequired':
        setError('Wealthsimple asked for an authenticator code. Use password login for this.');
        break;
      case 'otpInvalid':
        setError('Invalid code');
        break;
      case 'deviceApprovalRequired':
        setError(
          'Wealthsimple asked for a login approval in its mobile app but sent no challenge id',
        );
        break;
      case 'turnstileRequired':
        setError(
          'Wealthsimple now requires a Cloudflare Turnstile check, which the addon cannot show. Login is blocked until that changes.',
        );
        break;
      case 'blocked':
        setError('Wealthsimple blocked the request (Cloudflare). Try again later.');
        break;
      default:
        setError(r.message);
    }
  };

  const getChallenge = async () => {
    setBusy(true);
    setError('');
    try {
      const r = await startPasskeyLogin(p.ctx, {
        connId,
        device: device.trim(),
        clientIdOverride: clientId.trim() || undefined,
      });
      if (r.kind === 'ok')
        setChallenge({ snippet: passkeySnippet(r.options), challengeKey: r.challengeKey });
      else showError(r);
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const copySnippet = async () => {
    try {
      await navigator.clipboard.writeText(challenge!.snippet);
      setCopied(true);
    } catch {
      setError('Copy was refused: select the snippet and copy it by hand');
    }
  };

  const submitPasskey = async () => {
    const parsed = parsePasskeyAssertion(assertion);
    if (!parsed) {
      setError('That is not a passkey assertion. Paste exactly what the snippet copied.');
      return;
    }
    setAssertion('');
    setBusy(true);
    setError('');
    try {
      const r = await finishPasskeyLogin(p.ctx, {
        connId,
        device: device.trim(),
        clientIdOverride: clientId.trim() || undefined,
        challengeKey: challenge!.challengeKey,
        assertion: parsed,
        onApprovalNeeded: () => setAwaitingApproval(true),
      });
      if (r.kind === 'ok') return await saveConnection(r.identityId);
      setChallenge(undefined);
      setCopied(false);
      showError(r);
    } catch (e) {
      setChallenge(undefined);
      setError(errText(e));
    } finally {
      setBusy(false);
      setAwaitingApproval(false);
    }
  };

  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      const r = await addOrRelogin(p.ctx, {
        connId,
        email: email.trim(),
        password,
        otp: needOtp ? otp.trim() : undefined,
        remember: needOtp && remember,
        device: device.trim(),
        clientIdOverride: clientId.trim() || undefined,
        onApprovalNeeded: () => setAwaitingApproval(true),
      });
      if (r.kind === 'ok') return await saveConnection(r.identityId);
      if (r.kind === 'otpRequired') {
        setNeedOtp(true);
        setOtp('');
      } else showError(r);
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
      setAwaitingApproval(false);
    }
  };

  const cancel = () => {
    wipe();
    void cancelPasskeyLogin(p.ctx, connId);
    p.onCancel();
  };

  const locked = needOtp || !!challenge;

  return (
    <Page>
      <PageHeader heading={p.connId ? 'Log in again' : 'Add connection'} onBack={cancel} />
      <PageContent>
        <Card className="max-w-lg">
          <CardHeader>
            <CardTitle>Wealthsimple login</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {!p.connId && (
              <Field id="ws-name" label="Name (becomes the account group, e.g. Personal)">
                <Input id="ws-name" value={name} onChange={(e) => setName(e.target.value)} />
              </Field>
            )}
            <Field id="ws-mode" label="Log in with">
              <div className="flex gap-4 text-sm">
                {(['passkey', 'password'] as const).map((m) => (
                  <label key={m} className="flex items-center gap-2">
                    <input
                      type="radio"
                      name="ws-mode"
                      checked={mode === m}
                      disabled={busy || locked}
                      onChange={() => {
                        setMode(m);
                        setError('');
                      }}
                    />
                    {m === 'passkey' ? 'Passkey (recommended)' : 'Password'}
                  </label>
                ))}
              </div>
            </Field>
            <Field id="ws-email" label="Email">
              <Input
                id="ws-email"
                value={email}
                disabled={locked}
                onChange={(e) => setEmail(e.target.value)}
              />
            </Field>
            {mode === 'password' && (
              <Field id="ws-password" label="Password">
                <Input
                  id="ws-password"
                  type="password"
                  autoComplete="off"
                  value={password}
                  disabled={locked}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </Field>
            )}
            <Field
              id="ws-device"
              label="Device id"
              hint="Copy the `wssdi` cookie value from my.wealthsimple.com (DevTools → Application → Cookies)"
            >
              <Input
                id="ws-device"
                value={device}
                disabled={locked}
                onChange={(e) => setDevice(e.target.value)}
              />
            </Field>
            <details>
              <summary className="text-muted-foreground cursor-pointer text-sm">Advanced</summary>
              <div className="mt-2">
                <Field id="ws-client-id" label="client_id override">
                  <Input
                    id="ws-client-id"
                    value={clientId}
                    disabled={locked}
                    onChange={(e) => setClientId(e.target.value)}
                  />
                </Field>
              </div>
            </details>
            {needOtp && (
              <>
                <Field id="ws-otp" label="Authenticator code">
                  <Input
                    id="ws-otp"
                    autoComplete="off"
                    value={otp}
                    onChange={(e) => setOtp(e.target.value)}
                  />
                </Field>
                <label className="flex items-start gap-2 text-sm">
                  <Checkbox
                    className="mt-0.5"
                    checked={remember}
                    onCheckedChange={(v) => setRemember(v === true)}
                  />
                  <span>
                    Remember this device for 30 days
                    <span className="text-muted-foreground block">
                      Logging in again within 30 days skips the authenticator code. The add-on saves
                      a Wealthsimple remember-me token for this.
                    </span>
                  </span>
                </label>
              </>
            )}
            {challenge && (
              <>
                <ol className="list-decimal space-y-1 pl-5 text-sm">
                  <li>
                    In Chrome, open https://my.wealthsimple.com/app/login (you don't need to log
                    in).
                  </li>
                  <li>Open DevTools → Console, paste the snippet below and press Enter.</li>
                  <li>Approve with your passkey. Chrome copies the result.</li>
                  <li>Paste it in the box below and click Log in, within a few minutes.</li>
                </ol>
                <Textarea
                  readOnly
                  rows={6}
                  className="font-mono text-xs"
                  value={challenge.snippet}
                  onFocus={(e) => e.currentTarget.select()}
                />
                <Button variant="outline" size="sm" onClick={copySnippet}>
                  {copied ? 'Copied' : 'Copy snippet'}
                </Button>
                <Field id="ws-assertion" label="Paste the result from Chrome">
                  <Textarea
                    id="ws-assertion"
                    rows={3}
                    autoComplete="off"
                    spellCheck={false}
                    className="font-mono text-xs"
                    value={assertion}
                    onChange={(e) => setAssertion(e.target.value)}
                  />
                </Field>
              </>
            )}
            {awaitingApproval && (
              <p className="text-sm">
                Approve this login in the Wealthsimple mobile app (waiting up to 2 minutes)…
              </p>
            )}
            <ErrorText>{error}</ErrorText>
            <div className="flex gap-2">
              {mode === 'passkey' ? (
                <Button
                  onClick={challenge ? submitPasskey : getChallenge}
                  disabled={busy || !email || !device || (!!challenge && !assertion.trim())}
                >
                  {busy && <Loader2 className="size-4 animate-spin" />}
                  {challenge ? 'Log in' : 'Continue'}
                </Button>
              ) : (
                <Button
                  onClick={submit}
                  disabled={busy || !email || !password || !device || (needOtp && !otp)}
                >
                  {busy && <Loader2 className="size-4 animate-spin" />}
                  {needOtp ? 'Verify' : 'Continue'}
                </Button>
              )}
              <Button variant="ghost" onClick={cancel}>
                Cancel
              </Button>
            </div>
          </CardContent>
        </Card>
      </PageContent>
    </Page>
  );
}
