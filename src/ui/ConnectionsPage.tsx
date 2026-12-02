import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyPlaceholder,
  Input,
  Label,
  Page,
  PageContent,
  PageHeader,
} from '@wealthfolio/ui';
import { KeyRound, Loader2, Pencil, PiggyBank, Plus, RefreshCw, Trash2 } from 'lucide-react';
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
import { ErrorText, errText, timeAgo, type Go, type UiCtx } from './common';

const StatusBadge = ({ status }: { status: Connection['status'] }) =>
  status === 'ok' ? (
    <Badge variant="success-subtle">OK</Badge>
  ) : status === 'needsLogin' ? (
    <Badge variant="warning-subtle">Needs login</Badge>
  ) : status === 'syncing' ? (
    <Badge variant="secondary">Syncing…</Badge>
  ) : (
    <Badge variant="destructive-subtle">Error</Badge>
  );

export default function ConnectionsPage({ ctx, go }: { ctx: UiCtx; go: Go }) {
  const [conns, setConns] = useState<Connection[] | null>(null);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [settings, setSettingsState] = useState<Settings | null>(null);
  const [hours, setHours] = useState('');
  const [confirm, setConfirm] = useState<Connection | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [error, setError] = useState('');
  // Set on click so the buttons lock and the progress line shows before storage catches up.
  const [localRunning, setLocalRunning] = useState(false);
  const [, tick] = useState(0);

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
  const running = localRunning || progress.size > 0 || !!conns?.some((c) => c.status === 'syncing');
  useEffect(() => {
    if (!running) return;
    // `progress` is an in-memory map in this iframe; re-render to show the latest line.
    const t = setInterval(() => {
      tick((n) => n + 1);
      void reload();
    }, 700);
    return () => clearInterval(t);
  }, [running]);
  const sync = (fn: () => Promise<unknown>) =>
    guard(async () => {
      setLocalRunning(true);
      try {
        await fn();
      } finally {
        setLocalRunning(false);
      }
    });

  if (!conns || !settings) return null;

  const saveHours = guard(async () => {
    const h = Math.min(168, Math.max(1, Math.round(Number(hours)) || settings.syncIntervalHours));
    await setSettings(ctx, { ...settings, syncIntervalHours: h });
    setSettingsState({ ...settings, syncIntervalHours: h });
    setHours(String(h));
  });
  const latest = [...conns]
    .filter((c) => c.lastSyncAt)
    .sort((a, b) => b.lastSyncAt!.localeCompare(a.lastSyncAt!))[0];

  return (
    <Page>
      <PageHeader
        heading="Wealthsimple Sync"
        actions={
          <>
            {latest && (
              <Button variant="ghost" onClick={() => go({ name: 'results', connId: latest.id })}>
                Last results
              </Button>
            )}
            <Button
              variant="outline"
              disabled={!conns.length || running}
              onClick={sync(() => syncAll(ctx))}
            >
              <RefreshCw className="size-4" />
              Sync all
            </Button>
            <Button onClick={() => go({ name: 'login' })}>
              <Plus className="size-4" />
              Add connection
            </Button>
          </>
        }
      />
      <PageContent>
        <ErrorText>{error}</ErrorText>

        {conns.length === 0 ? (
          <EmptyPlaceholder icon={<PiggyBank />} title="No connections yet">
            <Button onClick={() => go({ name: 'login' })}>
              <Plus className="size-4" />
              Add connection
            </Button>
          </EmptyPlaceholder>
        ) : (
          <Card className="divide-y overflow-hidden">
            <CardHeader>
              <CardTitle>Connections</CardTitle>
            </CardHeader>
            {conns.map((c) => {
              const syncing = progress.has(c.id) || c.status === 'syncing';
              return (
                <div key={c.id} className="flex items-center justify-between gap-4 px-6 py-4">
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2">
                      {renaming?.id === c.id ? (
                        <>
                          <Input
                            aria-label="Connection name"
                            value={renaming.name}
                            onChange={(e) => setRenaming({ id: c.id, name: e.target.value })}
                          />
                          <Button
                            size="sm"
                            onClick={guard(async () => {
                              if (renaming.name.trim())
                                await updateConnection(ctx, c.id, { name: renaming.name.trim() });
                              setRenaming(null);
                            })}
                          >
                            Save
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => setRenaming(null)}>
                            Cancel
                          </Button>
                        </>
                      ) : (
                        <span className="font-medium">{c.name}</span>
                      )}
                      <StatusBadge status={c.status} />
                    </div>
                    {c.status === 'error' && <ErrorText>{c.lastError ?? 'unknown'}</ErrorText>}
                    {syncing && (
                      <div className="text-muted-foreground flex items-center gap-2 text-sm">
                        <Loader2 className="size-4 animate-spin" />
                        {progress.get(c.id) ?? 'Starting sync'}
                      </div>
                    )}
                    <p className="text-muted-foreground text-sm">
                      Last sync:{' '}
                      {c.lastSyncAt ? (
                        <span title={new Date(c.lastSyncAt).toLocaleString()}>
                          {timeAgo(c.lastSyncAt)}
                        </span>
                      ) : (
                        'never'
                      )}{' '}
                      · {counts[c.id] ?? 0} synced accounts
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={running}
                      onClick={sync(() => runSync(ctx, c.id))}
                    >
                      <RefreshCw className={syncing ? 'size-4 animate-spin' : 'size-4'} />
                      Sync now
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={running}
                      onClick={() => go({ name: 'accounts', connId: c.id })}
                    >
                      Accounts
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => go({ name: 'results', connId: c.id })}
                    >
                      Results
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label="Rename"
                      title="Rename"
                      onClick={() => setRenaming({ id: c.id, name: c.name })}
                    >
                      <Pencil className="size-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label="Log in again"
                      title="Log in again"
                      disabled={running}
                      onClick={() => go({ name: 'login', connId: c.id })}
                    >
                      <KeyRound className="size-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label="Remove"
                      title="Remove"
                      disabled={running}
                      onClick={() => setConfirm(c)}
                    >
                      <Trash2 className="text-destructive size-4" />
                    </Button>
                  </div>
                </div>
              );
            })}
          </Card>
        )}

        <Card>
          <CardHeader>
            <CardTitle>Schedule</CardTitle>
            <CardDescription>Sync all connections in the background.</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex items-end gap-2">
              <div className="flex flex-col gap-2">
                <Label htmlFor="ws-sync-hours">Sync every (hours)</Label>
                <Input
                  id="ws-sync-hours"
                  className="w-24"
                  type="number"
                  min={1}
                  max={168}
                  value={hours}
                  onChange={(e) => setHours(e.target.value)}
                />
              </div>
              <Button variant="outline" onClick={saveHours}>
                Save
              </Button>
            </div>
          </CardContent>
        </Card>

        <p className="text-muted-foreground text-xs">
          Host keeps source record ids:{' '}
          {settings.hostSourceFields === undefined
            ? 'unknown until the first sync'
            : settings.hostSourceFields
              ? 'yes, comments stay clean'
              : 'no, a [WS …] tag is kept in each comment'}
        </p>
      </PageContent>

      <AlertDialog open={!!confirm} onOpenChange={(open) => !open && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove connection</AlertDialogTitle>
            <AlertDialogDescription>
              Remove {confirm?.name}? Its Wealthfolio accounts and activities are not touched.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={guard(async () => {
                if (confirm) await deleteConnectionState(ctx, confirm.id);
                setConfirm(null);
              })}
            >
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Page>
  );
}
