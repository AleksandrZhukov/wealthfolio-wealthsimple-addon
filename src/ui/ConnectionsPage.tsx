import { useEffect, useState } from 'react';
import {
  deleteConnectionState,
  getAccounts,
  getConnections,
  getSettings,
  setSettings,
  updateConnection,
  type Connection,
  type Settings,
} from '../state';
import { progress, runSync, syncAll } from '../sync/run-sync';
import { Btn, errText, s, type Go, type UiCtx } from './common';

const statusText = (c: Connection) =>
  c.status === 'ok'
    ? 'OK'
    : c.status === 'needsLogin'
      ? 'Needs login'
      : c.status === 'syncing'
        ? (progress.get(c.id) ?? 'Syncing')
        : `Error: ${c.lastError ?? 'unknown'}`;

export default function ConnectionsPage({ ctx, go }: { ctx: UiCtx; go: Go }) {
  const [conns, setConns] = useState<Connection[] | null>(null);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [settings, setSettingsState] = useState<Settings | null>(null);
  const [hours, setHours] = useState('');
  const [confirm, setConfirm] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [error, setError] = useState('');

  const reload = async () => {
    const all = await getConnections(ctx);
    const n: Record<string, number> = {};
    for (const c of all) n[c.id] = (await getAccounts(ctx, c.id)).filter((a) => a.enabled).length;
    setCounts(n);
    setConns(all);
  };
  const guard = (fn: () => Promise<unknown>) => async () => {
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(errText(e));
    }
    await reload();
  };

  useEffect(() => {
    reload().catch((e) => setError(errText(e)));
    getSettings(ctx).then((st) => {
      setSettingsState(st);
      setHours(String(st.syncIntervalHours));
    });
  }, []);
  // A sync may be running from the scheduler or another tab's click; follow it.
  const running = conns?.some((c) => c.status === 'syncing');
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => void reload(), 1500);
    return () => clearInterval(t);
  }, [running]);

  if (!conns || !settings) return null;

  const saveHours = guard(async () => {
    const h = Math.min(168, Math.max(1, Math.round(Number(hours)) || settings.syncIntervalHours));
    await setSettings(ctx, { ...settings, syncIntervalHours: h });
    setSettingsState({ ...settings, syncIntervalHours: h });
    setHours(String(h));
  });
  const latest = [...conns].filter((c) => c.lastSyncAt).sort((a, b) => b.lastSyncAt!.localeCompare(a.lastSyncAt!))[0];

  return (
    <div style={s.page}>
      <div style={{ ...s.row, justifyContent: 'space-between' }}>
        <h2>Wealthsimple Sync</h2>
        <div style={s.row}>
          <Btn onClick={() => go({ name: 'login' })}>Add connection</Btn>
          <Btn disabled={!conns.length || !!running} onClick={guard(() => syncAll(ctx))}>
            Sync all
          </Btn>
        </div>
      </div>
      {error && <div style={s.err}>{error}</div>}
      {conns.length === 0 && <div style={s.muted}>No connections yet.</div>}
      {conns.map((c) => (
        <div key={c.id} style={s.card}>
          <div style={{ ...s.row, justifyContent: 'space-between' }}>
            {renaming?.id === c.id ? (
              <span style={s.row}>
                <input style={s.input} value={renaming.name} onChange={(e) => setRenaming({ id: c.id, name: e.target.value })} />
                <Btn
                  onClick={guard(async () => {
                    if (renaming.name.trim()) await updateConnection(ctx, c.id, { name: renaming.name.trim() });
                    setRenaming(null);
                  })}
                >
                  Save
                </Btn>
                <Btn onClick={() => setRenaming(null)}>Cancel</Btn>
              </span>
            ) : (
              <strong>{c.name}</strong>
            )}
            <span style={c.status === 'error' ? s.err : undefined}>{statusText(c)}</span>
          </div>
          <div style={s.muted}>
            Last sync: {c.lastSyncAt ? new Date(c.lastSyncAt).toLocaleString() : 'never'} · {counts[c.id] ?? 0} synced accounts
          </div>
          <div style={s.row}>
            <Btn disabled={c.status === 'syncing'} onClick={guard(() => runSync(ctx, c.id))}>Sync now</Btn>
            <Btn onClick={() => go({ name: 'accounts', connId: c.id })}>Accounts…</Btn>
            <Btn onClick={() => setRenaming({ id: c.id, name: c.name })}>Rename</Btn>
            <Btn onClick={() => go({ name: 'login', connId: c.id })}>Log in again</Btn>
            <Btn onClick={() => go({ name: 'results', connId: c.id })}>Results</Btn>
            <Btn onClick={() => setConfirm(c.id)}>Remove</Btn>
          </div>
          {confirm === c.id && (
            <div style={s.row}>
              <span>Remove this connection? Its Wealthfolio accounts and activities are not touched.</span>
              <Btn
                onClick={guard(async () => {
                  await deleteConnectionState(ctx, c.id);
                  setConfirm(null);
                })}
              >
                Remove
              </Btn>
              <Btn onClick={() => setConfirm(null)}>Cancel</Btn>
            </div>
          )}
        </div>
      ))}
      <div style={s.row}>
        <label>
          Sync every{' '}
          <input style={{ ...s.input, width: 64 }} type="number" min={1} max={168} value={hours} onChange={(e) => setHours(e.target.value)} />{' '}
          hours
        </label>
        <Btn onClick={saveHours}>Save</Btn>
        {latest && <Btn onClick={() => go({ name: 'results', connId: latest.id })}>Last results</Btn>}
      </div>
    </div>
  );
}
