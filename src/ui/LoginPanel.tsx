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
import { Btn, Field, errText, s, type UiCtx } from './common';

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

  return (
    <div style={s.page}>
      <h2>{p.connId ? 'Log in again' : 'Add connection'}</h2>
      <div style={{ ...s.card, maxWidth: 480 }}>
        {!p.connId && (
          <Field label="Name (becomes the account group, e.g. Alex)">
            <input style={s.input} value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
        )}
        <Field label="Email">
          <input
            style={s.input}
            value={email}
            disabled={needOtp}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>
        <Field label="Password">
          <input
            style={s.input}
            type="password"
            autoComplete="off"
            value={password}
            disabled={needOtp}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        <Field label="Device id">
          <input
            style={s.input}
            value={device}
            disabled={needOtp}
            onChange={(e) => setDevice(e.target.value)}
          />
          <span style={s.muted}>
            Copy the `wssdi` cookie value from my.wealthsimple.com (DevTools → Application →
            Cookies)
          </span>
        </Field>
        <details>
          <summary>Advanced</summary>
          <Field label="client_id override">
            <input
              style={s.input}
              value={clientId}
              disabled={needOtp}
              onChange={(e) => setClientId(e.target.value)}
            />
          </Field>
        </details>
        {needOtp && (
          <Field label="Authenticator code">
            <input
              style={s.input}
              autoComplete="off"
              value={otp}
              onChange={(e) => setOtp(e.target.value)}
            />
          </Field>
        )}
        {error && <div style={s.err}>{error}</div>}
        <div style={s.row}>
          <Btn
            onClick={submit}
            disabled={busy || !email || !password || !device || (needOtp && !otp)}
          >
            {needOtp ? 'Verify' : 'Continue'}
          </Btn>
          <Btn
            onClick={() => {
              wipe();
              p.onCancel();
            }}
          >
            Cancel
          </Btn>
        </div>
      </div>
    </div>
  );
}
