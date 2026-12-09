import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Page,
  PageContent,
  PageHeader,
} from '@wealthfolio/ui';
import { useEffect, useState, type ReactNode } from 'react';
import { getConnections, getRun, type Connection, type RunReport } from '../state';
import { ErrorText, errText, type Go, type UiCtx } from './common';

const List = ({ title, total, items }: { title: string; total: number; items: string[] }) =>
  total > 0 ? (
    <div className="space-y-1">
      <p className="font-medium">
        {title}: {total}
      </p>
      <ul className="text-muted-foreground list-disc ps-5">
        {items.map((x, i) => (
          <li key={i}>{x}</li>
        ))}
        {total > items.length && <li>and {total - items.length} more</li>}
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

  const back = () => go({ name: 'list' });
  const shell = (heading: string, body: ReactNode, text?: string) => (
    <Page>
      <PageHeader heading={heading} text={text} onBack={back} />
      <PageContent>{body}</PageContent>
    </Page>
  );
  if (error) return shell('Results', <ErrorText>{error}</ErrorText>);
  if (!state) return null;
  if (state === 'none' || !state.report)
    return shell('Results', <p className="text-muted-foreground text-sm">No sync has run yet.</p>);
  const { conn, report: r } = state;

  return shell(
    `Results: ${conn.name}`,
    <>
      <ErrorText>{r.error}</ErrorText>
      {r.accounts.map((a) => (
        <Card key={a.wsAccountId}>
          <CardHeader>
            <CardTitle>{a.name ?? a.wsAccountId}</CardTitle>
            <CardDescription>
              Fetched {a.fetched} · imported {a.imported} · duplicates {a.duplicates} · failed{' '}
              {a.failedTotal}
            </CardDescription>
          </CardHeader>
          {(Object.keys(a.skipped).length > 0 || a.failedTotal > 0) && (
            <CardContent className="space-y-2 text-sm">
              {Object.keys(a.skipped).length > 0 && (
                <p>
                  Skipped:{' '}
                  {Object.entries(a.skipped)
                    .map(([reason, n]) => `${reason} (${n})`)
                    .join(', ')}
                </p>
              )}
              <List
                title="Failed"
                total={a.failedTotal}
                items={a.failed.map((f) => `${f.ref}: ${f.reason}`)}
              />
            </CardContent>
          )}
        </Card>
      ))}
      <Card>
        <CardHeader>
          <CardTitle>Summary</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          <List
            title="Accounts left out"
            total={r.skippedAccounts.length}
            items={r.skippedAccounts.map((x) => `${x.wsAccountId}: ${x.reason}`)}
          />
          <p>Transfers linked: {r.transfersLinked}</p>
          {r.redated ? <p>Times updated: {r.redated}</p> : null}
          <List title="Unpaired transfers" total={r.unpairedTotal} items={r.unpaired} />
          <List
            title="Transfer link conflicts"
            total={r.linkConflictsTotal ?? 0}
            items={r.linkConflicts ?? []}
          />
          <List title="Changed upstream" total={r.changedUpstreamTotal} items={r.changedUpstream} />
          <List
            title="Position differences"
            total={r.positionDiffs.length}
            items={r.positionDiffs.map(
              (d) => `${d.symbol}: Wealthsimple ${d.ws}, Wealthfolio ${d.wf}`,
            )}
          />
        </CardContent>
      </Card>
    </>,
    `${new Date(r.startedAt).toLocaleString()} to ${new Date(r.finishedAt).toLocaleString()}`,
  );
}
