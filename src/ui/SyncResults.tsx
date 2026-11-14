import { useEffect, useState } from 'react';
import { getConnections, getRun, type Connection, type RunReport } from '../state';
import { Btn, errText, s, type Go, type UiCtx } from './common';

const List = ({ title, total, items }: { title: string; total: number; items: string[] }) =>
  total > 0 ? (
    <div>
      <strong>
        {title}: {total}
      </strong>
      <ul style={{ margin: '4px 0' }}>
        {items.map((x, i) => (
          <li key={i}>{x}</li>
        ))}
        {total > items.length && <li style={s.muted}>and {total - items.length} more</li>}
      </ul>
    </div>
  ) : null;

export default function SyncResults({ ctx, connId, go }: { ctx: UiCtx; connId?: string; go: Go }) {
  const [state, setState] = useState<
    { conn: Connection; report: RunReport | null } | null | 'none'
  >(null);
  const [error, setError] = useState('');

  useEffect(() => {
    (async () => {
      const all = await getConnections(ctx);
      const conn = all.find((c) => c.id === connId) ?? all[0];
      setState(conn ? { conn, report: await getRun(ctx, conn.id) } : 'none');
    })().catch((e) => setError(errText(e)));
  }, []);

  const back = <Btn onClick={() => go({ name: 'list' })}>Back</Btn>;
  if (error)
    return (
      <div style={s.page}>
        <div style={s.err}>{error}</div>
        {back}
      </div>
    );
  if (!state) return null;
  if (state === 'none' || !state.report) {
    return (
      <div style={s.page}>
        <div style={s.muted}>No sync has run yet.</div>
        {back}
      </div>
    );
  }
  const { conn, report: r } = state;

  return (
    <div style={s.page}>
      <div style={{ ...s.row, justifyContent: 'space-between' }}>
        <h2>Results: {conn.name}</h2>
        {back}
      </div>
      <div style={s.muted}>
        {new Date(r.startedAt).toLocaleString()} to {new Date(r.finishedAt).toLocaleString()}
      </div>
      {r.error && <div style={s.err}>{r.error}</div>}
      {r.accounts.map((a) => (
        <div key={a.wsAccountId} style={s.card}>
          <strong>{a.name ?? a.wsAccountId}</strong>
          <div>
            Fetched {a.fetched} · imported {a.imported} · duplicates {a.duplicates} · failed{' '}
            {a.failedTotal}
          </div>
          {Object.keys(a.skipped).length > 0 && (
            <div>
              Skipped:{' '}
              {Object.entries(a.skipped)
                .map(([reason, n]) => `${reason} (${n})`)
                .join(', ')}
            </div>
          )}
          <List
            title="Failed"
            total={a.failedTotal}
            items={a.failed.map((f) => `${f.ref}: ${f.reason}`)}
          />
        </div>
      ))}
      <List
        title="Accounts left out"
        total={r.skippedAccounts.length}
        items={r.skippedAccounts.map((x) => `${x.wsAccountId}: ${x.reason}`)}
      />
      <div>Transfers linked: {r.transfersLinked}</div>
      {r.redated ? <div>Times updated: {r.redated}</div> : null}
      <List title="Unpaired transfers" total={r.unpairedTotal} items={r.unpaired} />
      <List title="Changed upstream" total={r.changedUpstreamTotal} items={r.changedUpstream} />
      <List
        title="Position differences"
        total={r.positionDiffs.length}
        items={r.positionDiffs.map((d) => `${d.symbol}: Wealthsimple ${d.ws}, Wealthfolio ${d.wf}`)}
      />
    </div>
  );
}
