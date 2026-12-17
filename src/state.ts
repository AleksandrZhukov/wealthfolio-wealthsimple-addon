import type { AddonContext } from '@wealthfolio/addon-sdk';
import { AsyncLock, withLock } from './lib/async-lock';

export type StateCtx = { api: Pick<AddonContext['api'], 'storage' | 'secrets'> };

export interface Connection {
  id: string;
  name: string;
  email: string;
  identityId: string;
  clientIdOverride?: string;
  syncFrom: string;
  status: 'ok' | 'needsLogin' | 'syncing' | 'error';
  lastSyncAt?: string;
  lastError?: string;
}

export interface SelectedAccount {
  wsAccountId: string;
  wsType: string;
  enabled: boolean;
  wfAccountId?: string;
}

export interface Cursor {
  lastOccurredAt: string;
}

export interface PendingRow {
  canonicalId: string;
  wsAccountId: string;
  occurredAt: string;
  reason: string;
}

export interface SecurityInfo {
  symbol: string | null;
  mic: string | null;
  ccy: string | null;
  kind: string;
  name: string | null;
  fetchedAt: string;
}

export interface RunReport {
  startedAt: string;
  finishedAt: string;
  error?: string;
  accounts: {
    wsAccountId: string;
    name?: string;
    fetched: number;
    imported: number;
    duplicates: number;
    skipped: Record<string, number>;
    failed: { ref: string; reason: string }[];
    failedTotal: number;
  }[];
  /** WS accounts left out of the run, with the reason (for example "Synced by <name>") */
  skippedAccounts: { wsAccountId: string; reason: string }[];
  transfersLinked: number;
  // Lists hold at most 50 examples; the totals count everything.
  unpaired: string[];
  unpairedTotal: number;
  /** Pairs left alone because one side is already linked elsewhere; absent in reports from older versions. */
  linkConflicts?: string[];
  linkConflictsTotal?: number;
  changedUpstream: string[];
  changedUpstreamTotal: number;
  /** Existing rows whose date was moved to the WS time; absent in reports from older versions. */
  redated?: number;
  positionDiffs: { symbol: string; ws: string; wf: string }[];
}

export interface Settings {
  syncIntervalHours: number;
  /** Whether the host persists `sourceRecordId` on import; learned from the first import, undefined until then. */
  hostSourceFields?: boolean;
}
export const DEFAULT_SETTINGS: Settings = { syncIntervalHours: 6 };

export type SecretKind = 'refresh' | 'access' | 'otpclaim' | 'device' | 'client';
const SECRET_KINDS: SecretKind[] = ['refresh', 'access', 'otpclaim', 'device', 'client'];

// Secret keys are lowercased by the host, so connIds must be lowercase uuids.
export const secretKey = (connId: string, kind: SecretKind) => `ws.${connId}.${kind}`;

const K = {
  schemaVersion: 'schemaVersion',
  connections: 'connections',
  accounts: (c: string) => `conn.${c}.accounts`,
  cursor: (c: string, a: string) => `cursor.${c}.${a}`,
  pending: (c: string) => `pending.${c}`,
  sec: (id: string) => `sec.${id}`,
  run: (c: string) => `run.${c}.last`,
  settings: 'settings',
};

async function load<T>(ctx: StateCtx, key: string): Promise<T | null> {
  const v = await ctx.api.storage.get(key);
  return v == null ? null : (JSON.parse(v) as T);
}
const save = (ctx: StateCtx, key: string, value: unknown) =>
  ctx.api.storage.set(key, JSON.stringify(value));

export const getSchemaVersion = (ctx: StateCtx) => load<number>(ctx, K.schemaVersion);
export const setSchemaVersion = (ctx: StateCtx, v: number) => save(ctx, K.schemaVersion, v);

export const getConnections = async (ctx: StateCtx) =>
  (await load<Connection[]>(ctx, K.connections)) ?? [];
export const setConnections = (ctx: StateCtx, v: Connection[]) => save(ctx, K.connections, v);

export const getAccounts = async (ctx: StateCtx, connId: string) =>
  (await load<SelectedAccount[]>(ctx, K.accounts(connId))) ?? [];
export const setAccounts = (ctx: StateCtx, connId: string, v: SelectedAccount[]) =>
  save(ctx, K.accounts(connId), v);

export const getCursor = (ctx: StateCtx, connId: string, wsAccountId: string) =>
  load<Cursor>(ctx, K.cursor(connId, wsAccountId));
export const setCursor = (ctx: StateCtx, connId: string, wsAccountId: string, v: Cursor) =>
  save(ctx, K.cursor(connId, wsAccountId), v);
export const deleteCursor = (ctx: StateCtx, connId: string, wsAccountId: string) =>
  ctx.api.storage.delete(K.cursor(connId, wsAccountId));

export const getPending = async (ctx: StateCtx, connId: string) =>
  (await load<PendingRow[]>(ctx, K.pending(connId))) ?? [];
export const setPending = (ctx: StateCtx, connId: string, v: PendingRow[]) =>
  save(ctx, K.pending(connId), v);

export const getSecurity = (ctx: StateCtx, securityId: string) =>
  load<SecurityInfo>(ctx, K.sec(securityId));
export const setSecurity = (ctx: StateCtx, securityId: string, v: SecurityInfo) =>
  save(ctx, K.sec(securityId), v);

export const getRun = (ctx: StateCtx, connId: string) => load<RunReport>(ctx, K.run(connId));
export const setRun = (ctx: StateCtx, connId: string, v: RunReport) => save(ctx, K.run(connId), v);

export const getSettings = async (ctx: StateCtx): Promise<Settings> => ({
  ...DEFAULT_SETTINGS,
  ...(await load<Partial<Settings>>(ctx, K.settings)),
});
export const setSettings = (ctx: StateCtx, v: Settings) => save(ctx, K.settings, v);

export const getSecret = (ctx: StateCtx, connId: string, kind: SecretKind) =>
  ctx.api.secrets.get(secretKey(connId, kind));
export const setSecret = (ctx: StateCtx, connId: string, kind: SecretKind, value: string) =>
  ctx.api.secrets.set(secretKey(connId, kind), value);
export const deleteSecret = (ctx: StateCtx, connId: string, kind: SecretKind) =>
  ctx.api.secrets.delete(secretKey(connId, kind));

// `connections` is one JSON blob, so concurrent read-modify-write would lose updates.
const connectionsLock = new AsyncLock();
export const updateConnection = (ctx: StateCtx, connId: string, patch: Partial<Connection>) =>
  withLock(connectionsLock, async () => {
    const all = await getConnections(ctx);
    if (all.some((c) => c.id === connId)) {
      await setConnections(
        ctx,
        all.map((c) => (c.id === connId ? { ...c, ...patch } : c)),
      );
    }
  });

// Removes everything of a connection except the shared `sec.*` cache. Cursors are found through
// the account list, which keeps unchecked accounts too.
export async function deleteConnectionState(ctx: StateCtx, connId: string): Promise<void> {
  for (const a of await getAccounts(ctx, connId)) await deleteCursor(ctx, connId, a.wsAccountId);
  await ctx.api.storage.delete(K.accounts(connId));
  await ctx.api.storage.delete(K.pending(connId));
  await ctx.api.storage.delete(K.run(connId));
  for (const kind of SECRET_KINDS) await deleteSecret(ctx, connId, kind);
  await withLock(connectionsLock, async () =>
    setConnections(
      ctx,
      (await getConnections(ctx)).filter((c) => c.id !== connId),
    ),
  );
}

// `finally` does not run when the host kills the iframe mid-sync, so enable() calls this first.
export async function clearStaleAccessSecrets(
  ctx: StateCtx,
  connections: Connection[],
): Promise<void> {
  for (const c of connections) await deleteSecret(ctx, c.id, 'access');
}
