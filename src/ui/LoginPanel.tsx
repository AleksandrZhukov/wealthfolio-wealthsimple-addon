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
import { addOrRelogin } from '../ws/session';
import { uuid } from '../ws/client';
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
    };
  }, []);
  if (!loaded) return null;

  const wipe = () => {
    setPassword('');
    setOtp('');
    setNeedOtp(false);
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
      });
      switch (r.kind) {
        case 'ok': {
          if (p.connId) {
            await updateConnection(p.ctx, connId, {
              email: email.trim(),
              identityId: r.identityId,
              clientIdOverride: clientId.trim() || undefined,
            });
          } else {
            const c: Connection = {
              id: connId,
              name: name.trim() || email.trim(),
              email: email.trim(),
              identityId: r.identityId,
              clientIdOverride: clientId.trim() || undefined,
              syncFrom: new Date().toISOString().slice(0, 10),
              status: 'ok',
            };
            await setConnections(p.ctx, [...(await getConnections(p.ctx)), c]);
          }
          wipe();
          p.onDone(connId, !p.connId);
          return;
        }
        case 'otpRequired':
          setNeedOtp(true);
          setOtp('');
          break;
        case 'otpInvalid':
          setError('Invalid code');
          break;
        case 'deviceApprovalRequired':
          setError('Device id is wrong or missing: paste the wssdi cookie');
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
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const cancel = () => {
    wipe();
    p.onCancel();
  };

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
            <Field id="ws-email" label="Email">
              <Input
                id="ws-email"
                value={email}
                disabled={needOtp}
                onChange={(e) => setEmail(e.target.value)}
              />
            </Field>
            <Field id="ws-password" label="Password">
              <Input
                id="ws-password"
                type="password"
                autoComplete="off"
                value={password}
                disabled={needOtp}
                onChange={(e) => setPassword(e.target.value)}
              />
            </Field>
            <Field
              id="ws-device"
              label="Device id"
              hint="Copy the `wssdi` cookie value from my.wealthsimple.com (DevTools → Application → Cookies)"
            >
              <Input
                id="ws-device"
                value={device}
                disabled={needOtp}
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
                    disabled={needOtp}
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
            <ErrorText>{error}</ErrorText>
            <div className="flex gap-2">
              <Button
                onClick={submit}
                disabled={busy || !email || !password || !device || (needOtp && !otp)}
              >
                {busy && <Loader2 className="size-4 animate-spin" />}
                {needOtp ? 'Verify' : 'Continue'}
              </Button>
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
