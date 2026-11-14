import type { AddonContext, ActivityDetails, ActivityUpdate } from '@wealthfolio/addon-sdk';
import { AsyncLock, withLock } from '../lib/async-lock';
import { importValidated } from '../lib/validated-import';
import {
  deleteCursor,
  getAccounts,
  getConnections,
  getCursor,
  getPending,
  setCursor,
  setPending,
  setRun,
  updateConnection,
  type PendingRow,
  type RunReport,
  getSettings,
  setSettings,
} from '../state';
import { fetchAccounts, fetchActivities, fetchSplitChildren } from '../ws/api';
import { ApiChangedError, BlockedError, NeedsLoginError } from '../ws/errors';
import { syncAllLock, withSession } from '../ws/session';
import type { WsAccount, WsActivity, WsSplitChild } from '../ws/types';
import { ensureWfAccounts, type SkippedAccount } from './accounts';
import {
  mapActivity,
  type MappedRow,
  type ResolvedSecurity,
  SOURCE_SYSTEM,
  tagFromSourceRecordId,
  wsTag,
} from './map-activity';
import { resolveSecurity } from './securities';
import { detectPairs } from './transfers';

export type SyncCtx = {
  api: Pick<
    AddonContext['api'],
    'network' | 'secrets' | 'storage' | 'accounts' | 'activities' | 'portfolio'
  >;
};
export interface RunOpts {
  full?: boolean;
  onProgress?: (msg: string) => void;
}

const DAY = 86_400_000;
const CAP = 50;
const TAG = /\[WS ([^\]]+)\]/g;

/** Connections whose imports still await a holdings recalculation; drained by `portfolio.onUpdateComplete`. */
export const reconcilePending = new Set<string>();
/** Latest progress line per running connection, for the UI to poll. */
export const progress = new Map<string, string>();

const locks = new Map<string, AsyncLock>();
const lockFor = (id: string) => locks.get(id) ?? (locks.set(id, new AsyncLock()), locks.get(id)!);

const cap = <T>(xs: T[]) => xs.slice(0, CAP);
// Messages come from our own errors or the host; keep them short.
const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 300);
// One dedup key per stored row: from `sourceRecordId` on a patched host, else from the comment tag.
// Rows imported by early builds carry the raw canonical id in the tag; normalise them to the hashed form.
export const tagsOf = (a: ActivityDetails) => {
  if (a.sourceSystem === SOURCE_SYSTEM && a.sourceRecordId)
    return [tagFromSourceRecordId(a.sourceRecordId)];
  return [...(a.comment ?? '').matchAll(TAG)].map((m) => {
    const [id, sfx] = m[1].split('#');
    return id.includes('-') ? wsTag(id, sfx ? `#${sfx}` : '') : `[WS ${m[1]}]`;
  });
};
const capKeys = (r: Record<string, number>): Record<string, number> => {
  const keys = Object.keys(r);
  if (keys.length <= CAP) return r;
  const out: Record<string, number> = {};
  for (const k of keys.slice(0, CAP - 1)) out[k] = r[k];
  out.other = keys.slice(CAP - 1).reduce((n, k) => n + r[k], 0);
  return out;
};

/**
 * Does this host keep `sourceRecordId` on import? `checkImport` echoes the rows it understands, and an
 * unpatched host's serializer drops the field, so one side-effect-free probe row tells. Needs an
 * existing account id; with none yet the answer stays unknown and the tag path is used.
 */
export async function probeSourceFields(ctx: SyncCtx): Promise<boolean | undefined> {
  const account = (await ctx.api.accounts.getAll())[0];
  if (!account) return undefined;
  const [echo] = await ctx.api.activities.checkImport([
    {
      accountId: account.id,
      activityType: 'DEPOSIT',
      date: '2000-01-01',
      symbol: `$CASH-${account.currency}`,
      currency: account.currency,
      amount: '1',
      isValid: true,
      isDraft: true,
      sourceSystem: SOURCE_SYSTEM,
      sourceRecordId: 'probe',
    },
  ]);
  return echo?.sourceRecordId === 'probe';
}

export function runSync(ctx: SyncCtx, connId: string, opts: RunOpts = {}): Promise<RunReport> {
  return withLock(lockFor(connId), async () => {
    const report: RunReport = {
      startedAt: new Date().toISOString(),
      finishedAt: '',
      accounts: [],
      skippedAccounts: [],
      transfersLinked: 0,
      unpaired: [],
      unpairedTotal: 0,
      changedUpstream: [],
      changedUpstreamTotal: 0,
      positionDiffs: [],
    };
    const say = (m: string) => {
      progress.set(connId, m);
      opts.onProgress?.(m);
    };
    let status: 'ok' | 'needsLogin' | 'error' = 'ok';
    await updateConnection(ctx, connId, { status: 'syncing', lastError: undefined });
    try {
      say('Refreshing session');
      await sync(ctx, connId, opts, report, say);
    } catch (e) {
      report.error = messageOf(e);
      // The session already stored needsLogin; Blocked/ApiChanged are not retried here.
      status = e instanceof NeedsLoginError ? 'needsLogin' : 'error';
      if (
        !(e instanceof NeedsLoginError || e instanceof BlockedError || e instanceof ApiChangedError)
      ) {
        report.error = `Sync failed: ${report.error}`;
      }
    } finally {
      progress.delete(connId);
    }
    report.finishedAt = new Date().toISOString();
    // lastSyncAt also marks failed attempts, so the scheduler cooldown prevents a retry storm.
    await updateConnection(ctx, connId, {
      status,
      lastSyncAt: report.finishedAt,
      lastError: report.error,
    });
    await setRun(ctx, connId, report);
    if (!report.error) reconcilePending.add(connId);
    return report;
  });
}

async function sync(
  ctx: SyncCtx,
  connId: string,
  opts: RunOpts,
  report: RunReport,
  say: (m: string) => void,
) {
  const conn = (await getConnections(ctx)).find((c) => c.id === connId);
  if (!conn) throw new Error('Unknown connection');
  const selected = (await getAccounts(ctx, connId)).filter((a) => a.enabled);
  if (selected.length === 0) return;
  const selectedIds = new Set(selected.map((a) => a.wsAccountId));

  if (opts.full) for (const a of selected) await deleteCursor(ctx, connId, a.wsAccountId);
  const pending = await getPending(ctx, connId);
  const pendingIds = new Set(pending.map((p) => p.canonicalId));
  const settings = await getSettings(ctx);
  const fromMs = Date.parse(conn.syncFrom);

  // Per account: the cursor window, widened to its oldest pending row.
  const window = new Map<string, number>();
  const start = new Map<string, number>();
  for (const a of selected) {
    const cur = await getCursor(ctx, connId, a.wsAccountId);
    const w = cur ? Math.max(fromMs, Date.parse(cur.lastOccurredAt) - 14 * DAY) : fromMs;
    const oldest = Math.min(
      ...pending
        .filter((p) => p.wsAccountId === a.wsAccountId)
        .map((p) => Date.parse(p.occurredAt)),
    );
    window.set(a.wsAccountId, w);
    start.set(a.wsAccountId, Math.min(w, oldest));
  }

  // ---- network phase: the access secret exists only inside this callback ----
  const fetched = await withSession(ctx, connId, async (access) => {
    const wsAccounts = (await fetchAccounts(
      ctx,
      access,
      conn.identityId,
    )) as unknown as WsAccount[];
    const nodes = (await fetchActivities(ctx, access, {
      accountIds: [...selectedIds],
      startDate: new Date(Math.min(...start.values())).toISOString(),
      onPage: (n, rows) => say(`Fetching activities: page ${n}, ${rows} rows`),
    })) as unknown as WsActivity[];

    const done = nodes.filter((n) => n.unifiedStatus === 'COMPLETED');
    const securities = new Map<string, ResolvedSecurity | null>();
    const secIds = [...new Set(done.map((n) => n.securityId).filter((x): x is string => !!x))];
    for (const [i, id] of secIds.entries()) {
      say(`Resolving securities ${i + 1}/${secIds.length}`);
      securities.set(id, await resolveSecurity(ctx, access, id));
    }
    const splits = new Map<string, WsSplitChild[]>();
    for (const n of done) {
      if (n.type === 'CORPORATE_ACTION' && n.subType === 'SUBDIVISION') {
        splits.set(
          n.canonicalId,
          (await fetchSplitChildren(ctx, access, n.canonicalId)) as WsSplitChild[],
        );
      }
    }
    return { wsAccounts, nodes, done, securities, splits };
  });

  // ---- map ----
  const stat = new Map(
    selected.map((a) => [
      a.wsAccountId,
      {
        wsAccountId: a.wsAccountId,
        fetched: 0,
        imported: 0,
        duplicates: 0,
        skipped: {} as Record<string, number>,
        failed: [] as { ref: string; reason: string }[],
        failedTotal: 0,
      },
    ]),
  );
  for (const n of fetched.nodes) {
    const s = stat.get(n.accountId);
    if (s) s.fetched++;
  }
  const failures: PendingRow[] = [];
  const failRow = (ws: WsActivity, ref: string, reason: string) => {
    const s = stat.get(ws.accountId)!;
    s.failedTotal++;
    if (s.failed.length < CAP) s.failed.push({ ref, reason });
    if (!failures.some((f) => f.canonicalId === ws.canonicalId)) {
      failures.push({
        canonicalId: ws.canonicalId,
        wsAccountId: ws.accountId,
        occurredAt: ws.occurredAt,
        reason,
      });
    }
  };

  const rows: MappedRow[] = [];
  const currencyOf = new Map(fetched.wsAccounts.map((a) => [a.id, a.currency]));
  for (const a of fetched.done) {
    const s = stat.get(a.accountId);
    if (!s) continue;
    if (Date.parse(a.occurredAt) < window.get(a.accountId)! && !pendingIds.has(a.canonicalId))
      continue;
    const r = mapActivity(a, {
      wfAccountId: a.accountId,
      accountCurrency: currencyOf.get(a.accountId) ?? a.currency ?? 'CAD',
      security: a.securityId ? (fetched.securities.get(a.securityId) ?? undefined) : undefined,
      splitChildren: fetched.splits.get(a.canonicalId),
    });
    if ('skip' in r) {
      s.skipped[r.reason] = (s.skipped[r.reason] ?? 0) + 1;
      if (r.reason.startsWith('no-symbol:')) failRow(a, wsTag(a.canonicalId), r.reason);
    } else rows.push(...r);
  }

  const { pairs, unpaired } = detectPairs(rows, {
    accountIdByWs: new Map([...selectedIds].map((id) => [id, id])),
  });
  // A shared group id lets a patched host link the pair at import; the link pass below still verifies.
  const byTag = new Map(rows.map((r) => [r.tag, r]));
  for (const p of pairs) {
    const group = `ws:${p.outTag}`;
    for (const t of [p.outTag, p.inTag]) {
      const r = byTag.get(t);
      if (r && !r.row.sourceGroupId) r.row.sourceGroupId = group;
    }
  }

  // ---- WF accounts ----
  const wsWithRows = new Set(rows.map((r) => r.ws.accountId));
  const skippedAccounts: SkippedAccount[] = [];
  say('Matching Wealthfolio accounts');
  const wfIds = await ensureWfAccounts(
    ctx,
    conn,
    selected,
    fetched.wsAccounts,
    wsWithRows,
    skippedAccounts,
  );
  report.skippedAccounts = skippedAccounts;
  const usable = rows.filter((r) => wfIds.has(r.ws.accountId));
  for (const r of usable) r.row.accountId = wfIds.get(r.ws.accountId)!;

  // The probe needs an existing account, so it runs here, after accounts exist. Rows are mapped with
  // the tag; on a host that keeps sourceRecordId the tag is stripped before import.
  if (settings.hostSourceFields === undefined) {
    settings.hostSourceFields = await probeSourceFields(ctx);
    if (settings.hostSourceFields !== undefined) await setSettings(ctx, settings);
  }
  if (settings.hostSourceFields)
    for (const r of usable) r.row.comment = r.row.comment!.replace(` ${r.tag}`, '');

  // ---- dedup by tag ----
  const affected = [...new Set(usable.map((r) => r.row.accountId))];
  const existing = new Map<string, ActivityDetails>();
  const load = async () => {
    existing.clear();
    for (const id of affected)
      for (const d of await ctx.api.activities.getAll(id))
        for (const t of tagsOf(d)) existing.set(t, d);
  };
  say(`Checking ${usable.length} rows for duplicates`);
  await load();
  const fresh: MappedRow[] = [];
  const redate: ActivityUpdate[] = [];
  let changed = 0;
  for (const r of usable) {
    const have = existing.get(r.tag);
    if (!have) {
      fresh.push(r);
      continue;
    }
    stat.get(r.ws.accountId)!.duplicates++;
    // Existing rows stored without the WS time sit at midnight and get patched. Bare-date rows are
    // skipped: the host pins those to midnight in the user's zone, so their instants never match.
    const date = r.row.date as string; // toWfDate output
    if (date.includes('T') && Date.parse(date) !== new Date(have.date).getTime())
      redate.push({
        id: have.id,
        accountId: have.accountId,
        activityType: have.activityType,
        activityDate: date,
        currency: have.currency,
        // The host update replaces notes, so the current comment has to travel with the patch.
        comment: have.comment ?? null,
      });
    const differs = (a: unknown, b: string | null) =>
      a != null && b != null && Number(a) !== Number(b);
    if (differs(r.row.amount, have.amount) || differs(r.row.quantity, have.quantity)) {
      changed++;
      if (report.changedUpstream.length < CAP) report.changedUpstream.push(r.tag);
    }
  }
  report.changedUpstreamTotal = changed;
  if (redate.length) {
    say(`Updating the time of ${redate.length} existing rows`);
    const res = await ctx.api.activities.saveMany({ updates: redate });
    report.redated = res.updated.length;
  }

  // ---- import ----
  say(fresh.length ? `Importing ${fresh.length} new rows` : 'Nothing new to import');
  const res = await importValidated(
    ctx.api.activities,
    fresh.map((r) => r.row),
  );
  await load();
  const reasonByTag = new Map<string, string>();
  for (const bad of res.invalidRows) {
    const t = bad.sourceRecordId
      ? tagFromSourceRecordId(bad.sourceRecordId)
      : [...(bad.comment ?? '').matchAll(TAG)].map((m) => `[WS ${m[1]}]`)[0];
    if (t)
      reasonByTag.set(
        t,
        Object.values(bad.errors ?? {})
          .flat()
          .join('; ') || 'validation failed',
      );
  }
  for (const r of fresh) {
    if (existing.has(r.tag)) {
      stat.get(r.ws.accountId)!.imported++;
    } else
      failRow(
        r.ws,
        r.tag,
        reasonByTag.get(r.tag) ?? (res.errors.slice(0, 3).join('; ') || 'not imported'),
      );
  }

  // ---- link pass ----
  let linked = 0;
  const unpairedNotes = unpaired.map((r) => `${r.tag} (counterpart not synced)`);
  for (const [k, p] of pairs.entries()) {
    say(`Linking transfers ${k + 1}/${pairs.length}`);
    const o = existing.get(p.outTag);
    const i = existing.get(p.inTag);
    if (!o || !i) continue;
    try {
      let ok = false;
      for (const id of [o.id, i.id]) {
        const cur = await ctx.api.activities.getTransferPair(id);
        if (!cur) continue;
        if (cur.transferOut.id === o.id && cur.transferIn.id === i.id) ok = true;
        else await ctx.api.activities.unlinkTransfer(cur.transferOut.id, cur.transferIn.id);
      }
      if (!ok) await ctx.api.activities.linkTransfer(o.id, i.id);
      linked++;
    } catch (e) {
      unpairedNotes.push(`${p.outTag} / ${p.inTag}: link failed: ${messageOf(e)}`);
    }
  }
  report.transfersLinked = linked;
  report.unpairedTotal = unpairedNotes.length;
  report.unpaired = cap(unpairedNotes);

  // ---- pending and cursors ----
  const allPending = [...pending.filter((p) => !selectedIds.has(p.wsAccountId)), ...failures];
  await setPending(ctx, connId, allPending);
  for (const a of selected) {
    const s = stat.get(a.wsAccountId)!;
    if (!wfIds.has(a.wsAccountId) && wsWithRows.has(a.wsAccountId)) continue; // not synced: keep the cursor
    const failedIds = new Set(
      failures.filter((f) => f.wsAccountId === a.wsAccountId).map((f) => f.canonicalId),
    );
    const times = fetched.done
      .filter(
        (n) =>
          n.accountId === a.wsAccountId &&
          !failedIds.has(n.canonicalId) &&
          Date.parse(n.occurredAt) >= window.get(a.wsAccountId)!,
      )
      .map((n) => Date.parse(n.occurredAt));
    const cur = await getCursor(ctx, connId, a.wsAccountId);
    let next = Math.max(cur ? Date.parse(cur.lastOccurredAt) : 0, ...times);
    const oldestFail = Math.min(
      ...allPending
        .filter((p) => p.wsAccountId === a.wsAccountId)
        .map((p) => Date.parse(p.occurredAt)),
    );
    next = Math.min(next, oldestFail);
    if (next > 0 && Number.isFinite(next))
      await setCursor(ctx, connId, a.wsAccountId, { lastOccurredAt: new Date(next).toISOString() });
    s.skipped = capKeys(s.skipped);
  }

  const names = new Map(fetched.wsAccounts.map((a) => [a.id, a.nickname ?? a.unifiedAccountType]));
  report.accounts = [...stat.values()].map((s) => ({
    ...s,
    name: names.get(s.wsAccountId) ?? undefined,
  }));
}

/** Runs every connection one after another; a failing connection does not stop the rest. */
export function syncAll(ctx: SyncCtx, opts: Omit<RunOpts, 'full'> = {}): Promise<void> {
  return withLock(syncAllLock, async () => {
    for (const c of await getConnections(ctx)) {
      try {
        await runSync(ctx, c.id, opts);
      } catch {
        // runSync reports failures itself; only an unknown connection or a storage error lands here.
      }
    }
  });
}
