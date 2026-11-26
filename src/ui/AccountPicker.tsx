import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Checkbox,
  DatePickerInput,
  Page,
  PageContent,
  PageHeader,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@wealthfolio/ui';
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
import { ErrorText, Field, errText, localDay, type Go, type UiCtx } from './common';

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

  const back = () => go({ name: 'list' });
  if (!conn || !rows) {
    return error ? (
      <Page>
        <PageHeader heading="Accounts" onBack={back} />
        <PageContent>
          <ErrorText>{error}</ErrorText>
        </PageContent>
      </Page>
    ) : null;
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
    if (syncFrom) await updateConnection(ctx, connId, { syncFrom });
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
  const disabled = busy || progress.size > 0;
  return (
    <Page>
      <PageHeader heading={`Accounts: ${conn.name}`} onBack={back} />
      <PageContent>
        <Card>
          <CardHeader>
            <CardTitle>Accounts to sync</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="max-w-xs">
              <Field id="ws-sync-from" label="Sync from">
                <DatePickerInput
                  id="ws-sync-from"
                  className="w-48"
                  value={syncFrom}
                  onChange={(d) => setSyncFrom(d ? localDay(d) : '')}
                />
              </Field>
            </div>
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  {['', 'Account', 'Type', 'Currency', 'Status', ''].map((h, i) => (
                    <TableHead key={i}>{h}</TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow
                    key={r.ws.id}
                    className={
                      r.disabledReason ? 'opacity-50 hover:bg-transparent' : 'hover:bg-transparent'
                    }
                  >
                    <TableCell>
                      <Checkbox
                        aria-label={r.ws.nickname || r.ws.id}
                        checked={checked.has(r.ws.id)}
                        disabled={!!r.disabledReason}
                        onCheckedChange={() => toggle(r.ws.id)}
                      />
                    </TableCell>
                    <TableCell className="font-medium">{r.ws.nickname || r.ws.id}</TableCell>
                    <TableCell>{r.ws.unifiedAccountType}</TableCell>
                    <TableCell>{r.ws.currency}</TableCell>
                    <TableCell>{r.ws.status}</TableCell>
                    <TableCell className="text-muted-foreground">{r.disabledReason}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
        <ErrorText>{error}</ErrorText>
        <div className="flex flex-wrap gap-2">
          <Button
            disabled={disabled}
            onClick={act(async () => {
              await save();
              back();
            })}
          >
            Save
          </Button>
          <Button
            variant="outline"
            disabled={disabled}
            onClick={act(async () => {
              await save();
              back();
              await runSync(ctx, connId);
            })}
          >
            Save and sync now
          </Button>
          <Button
            variant="outline"
            disabled={disabled}
            onClick={act(async () => {
              await save();
              back();
              await runSync(ctx, connId, { full: true });
            })}
          >
            Full re-sync
          </Button>
          <Button variant="ghost" onClick={back}>
            Cancel
          </Button>
        </div>
      </PageContent>
    </Page>
  );
}
