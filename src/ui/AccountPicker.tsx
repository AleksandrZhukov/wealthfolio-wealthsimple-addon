import { useEffect, useState } from 'react';
import {
  getAccounts,
  getConnections,
  setAccounts,
  updateConnection,
  type Connection,
  type SelectedAccount,
} from '../state';
import { mapAccount } from '../sync/map-account';
import { progress, runSync } from '../sync/run-sync';
import { fetchAccounts } from '../ws/api';
import { withSession } from '../ws/session';
import type { WsAccount } from '../ws/types';
import { Btn, errText, s, type Go, type UiCtx } from './common';

interface Row {
  ws: WsAccount;
  disabledReason?: string;
}

const oldest = (rows: WsAccount[]) =>
  rows
    .map((a) => a.createdAt?.slice(0, 10))
    .filter((d): d is string => !!d)
    .sort()[0];

export default function AccountPicker({ ctx, connId, go }: { ctx: UiCtx; connId: string; go: Go }) {
  const [conn, setConn] = useState<Connection | null>(null);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [syncFrom, setSyncFrom] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    (async () => {
      const all = await getConnections(ctx);
      const c = all.find((x) => x.id === connId);
      if (!c) throw new Error('Unknown connection');
      const saved = await getAccounts(ctx, connId);
      const ws = (await withSession(ctx, connId, (access) =>
        fetchAccounts(ctx, access, c.identityId),
      )) as unknown as WsAccount[];

      // Joint accounts: another connection already maps this WS account.
      const owner = new Map<string, string>();
      for (const o of all.filter((x) => x.id !== connId)) {
        for (const a of await getAccounts(ctx, o.id))
          if (a.enabled) owner.set(a.wsAccountId, o.name);
      }
      const rs: Row[] = ws.map((a) => ({
        ws: a,
        disabledReason:
          'unsupported' in mapAccount(a, c.name, new Set())
            ? 'Not supported yet'
            : owner.has(a.id)
              ? `Synced by ${owner.get(a.id)}`
              : undefined,
      }));
      const on = new Set(
        saved.length
          ? saved.filter((a) => a.enabled).map((a) => a.wsAccountId)
          : rs.filter((r) => !r.disabledReason && r.ws.status === 'open').map((r) => r.ws.id),
      );
      setConn(c);
      setRows(rs);
      setChecked(on);
      setSyncFrom(
        saved.length
          ? c.syncFrom
          : (oldest(rs.filter((r) => on.has(r.ws.id)).map((r) => r.ws)) ?? c.syncFrom),
      );
    })().catch((e) => setError(errText(e)));
  }, []);

  if (!conn || !rows) {
    return (
      <div style={s.page}>
        {error && <div style={s.err}>{error}</div>}
        {error && <Btn onClick={() => go({ name: 'list' })}>Back</Btn>}
      </div>
    );
  }

  const toggle = (id: string) =>
    setChecked((prev) => {
      const n = new Set(prev);
      if (!n.delete(id)) n.add(id);
      return n;
    });

  const save = async () => {
    const prev = await getAccounts(ctx, connId);
    const next: SelectedAccount[] = rows.map((r) => ({
      wsAccountId: r.ws.id,
      wsType: r.ws.unifiedAccountType,
      enabled: checked.has(r.ws.id),
      wfAccountId: prev.find((p) => p.wsAccountId === r.ws.id)?.wfAccountId,
    }));
    await setAccounts(ctx, connId, next);
    await updateConnection(ctx, connId, { syncFrom });
  };
  const act = (fn: () => Promise<void>) => async () => {
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div style={s.page}>
      <h2>Accounts: {conn.name}</h2>
      <label>
        Sync from{' '}
        <input
          style={s.input}
          type="date"
          value={syncFrom}
          onChange={(e) => setSyncFrom(e.target.value)}
        />
      </label>
      <table style={s.table}>
        <thead>
          <tr>
            {['', 'Account', 'Type', 'Currency', 'Status', ''].map((h, i) => (
              <th key={i} style={s.cell}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.ws.id} style={{ opacity: r.disabledReason ? 0.55 : 1 }}>
              <td style={s.cell}>
                <input
                  type="checkbox"
                  checked={checked.has(r.ws.id)}
                  disabled={!!r.disabledReason}
                  onChange={() => toggle(r.ws.id)}
                />
              </td>
              <td style={s.cell}>{r.ws.nickname || r.ws.id}</td>
              <td style={s.cell}>{r.ws.unifiedAccountType}</td>
              <td style={s.cell}>{r.ws.currency}</td>
              <td style={s.cell}>{r.ws.status}</td>
              <td style={s.cell}>{r.disabledReason}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {error && <div style={s.err}>{error}</div>}
      <div style={s.row}>
        <Btn
          disabled={busy || progress.size > 0}
          onClick={act(async () => {
            await save();
            go({ name: 'list' });
          })}
        >
          Save
        </Btn>
        <Btn
          disabled={busy || progress.size > 0}
          onClick={act(async () => {
            await save();
            go({ name: 'list' });
            await runSync(ctx, connId);
          })}
        >
          Save and sync now
        </Btn>
        <Btn
          disabled={busy || progress.size > 0}
          onClick={act(async () => {
            await save();
            go({ name: 'list' });
            await runSync(ctx, connId, { full: true });
          })}
        >
          Full re-sync
        </Btn>
        <Btn onClick={() => go({ name: 'list' })}>Cancel</Btn>
      </div>
    </div>
  );
}
