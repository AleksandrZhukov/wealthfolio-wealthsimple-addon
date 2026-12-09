import { wsTag } from './map-activity';
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getAccounts,
  getConnections,
  getCursor,
  getPending,
  getRun,
  getSettings,
  secretKey,
  type Connection,
} from '../state';
import { BlockedError } from '../ws/errors';
import { fakeCtx, fakeHost, json } from '../ws/test-helpers';
import { reconcilePending, runSync, syncAll, tagsOf } from './run-sync';

const ws = vi.hoisted(() => ({
  fetchAccounts: vi.fn(),
  fetchActivities: vi.fn(),
  fetchSecurity: vi.fn(),
  fetchSplitChildren: vi.fn(),
  fetchPositions: vi.fn(),
}));
vi.mock('../ws/api', () => ws);

const fixture = JSON.parse(
  readFileSync(new URL('../__fixtures__/phase0.json', import.meta.url), 'utf8'),
);
const accountNodes = fixture.accounts.data.identity.accounts.edges.map((e: any) => e.node);
const activityNodes: any[] = fixture.activities.data.activityFeedItems.edges.map(
  (e: any) => e.node,
);

const C = 'c0000000-0000-4000-8000-000000000001';
const conn: Connection = {
  id: C,
  name: 'Alex',
  email: 'user@example.com',
  identityId: 'identity-test0001',
  syncFrom: '2025-01-01',
  status: 'ok',
};
const OPEN = [
  'account-test0001',
  'account-test0004',
  'account-test0005',
  'account-test0006',
  'account-test0008',
  'account-test0009',
];

async function setup(hostOpts: Parameters<typeof fakeHost>[0] = {}, handler?: () => any) {
  const f = fakeCtx(
    handler ?? (() => json({ access_token: 'at', refresh_token: 'rt2', expires_in: 1800 })),
  );
  const h = fakeHost(hostOpts);
  const ctx = { api: { ...f.ctx.api, ...h.host } } as any;
  await f.storage.set('connections', JSON.stringify([conn]));
  await f.storage.set(
    `conn.${C}.accounts`,
    JSON.stringify(OPEN.map((id) => ({ wsAccountId: id, wsType: 'x', enabled: true }))),
  );
  await f.secrets.set(secretKey(C, 'refresh'), 'rt1');
  await f.secrets.set(secretKey(C, 'device'), 'dev-1');
  return { ...f, ...h, ...h.host, ctx };
}

beforeEach(() => {
  reconcilePending.clear();
  Object.values(ws).forEach((m) => m.mockReset());
  ws.fetchAccounts.mockResolvedValue(accountNodes);
  ws.fetchActivities.mockResolvedValue(activityNodes);
  ws.fetchSplitChildren.mockResolvedValue([]);
  ws.fetchSecurity.mockImplementation(async (_c: any, _a: string, id: string) =>
    id === 'security-test0002'
      ? { securityType: 'CURRENCY', stock: null }
      : {
          securityType: 'EXCHANGE_TRADED_FUND',
          stock: { symbol: 'VDY', primaryMic: 'XTSE', name: 'Vanguard' },
          fundamentals: { currency: 'CAD' },
        },
  );
});

describe('runSync', () => {
  it('imports the fixture, creates accounts, links the card payment pair and advances cursors', async () => {
    const s = await setup();
    const r = await runSync(s.ctx, C);
    expect(r.error).toBeUndefined();

    const tfsa = s.wfAccounts.find((a) => a.accountNumber === 'account-test0005');
    expect(tfsa).toMatchObject({
      name: 'Alex - TFSA',
      group: 'Alex',
      accountType: 'SECURITIES',
      trackingMode: 'TRANSACTIONS',
    });
    // Only accounts with rows are created (the HISA and crypto accounts have none).
    expect(s.wfAccounts.map((a) => a.name).sort()).toEqual([
      'Alex - Cash',
      'Alex - Cash ·0008',
      'Alex - Credit card',
      'Alex - TFSA',
    ]);

    const imported = r.accounts.reduce((n, a) => n + a.imported, 0);
    expect(imported).toBeGreaterThan(30);
    expect(s.stored).toHaveLength(imported);
    expect(r.accounts.reduce((n, a) => n + a.failedTotal, 0)).toBe(0);

    const idOf = (cid: string) =>
      s.stored.find((a) => a.sourceRecordId === `addon:wealthsimple-sync:${cid}`).id;
    expect(s.activities.linkTransfer).toHaveBeenCalledTimes(1);
    expect(s.activities.linkTransfer).toHaveBeenCalledWith(
      idOf('activity-test0037'),
      idOf('activity-test0038'),
    );
    expect(r.transfersLinked).toBe(1);

    expect((await getCursor(s.ctx, C, 'account-test0001'))?.lastOccurredAt.slice(0, 10)).toBe(
      '2026-10-21',
    );
    expect((await getAccounts(s.ctx, C)).filter((a) => a.wfAccountId)).toHaveLength(4);
    const c = (await getConnections(s.ctx))[0];
    expect(c.status).toBe('ok');
    expect(c.lastError).toBeUndefined();
    expect(c.lastSyncAt).toBeTruthy();
    expect(s.secrets.m.has(secretKey(C, 'access'))).toBe(false);
    expect(reconcilePending.has(C)).toBe(true);
    expect((await getRun(s.ctx, C))?.accounts).toHaveLength(OPEN.length);
  });

  it('dedup key comes from the host-prefixed sourceRecordId, else from the comment tag', () => {
    const id = 'activity-test0001';
    expect(
      tagsOf({
        sourceRecordId: `addon:wealthsimple-sync:${id}`,
        comment: 'Deposit: Employer',
      } as any),
    ).toEqual([wsTag(id)]);
    expect(
      tagsOf({ sourceRecordId: `addon:wealthsimple-sync:${id}#in`, comment: 'x' } as any),
    ).toEqual([wsTag(id, '#in')]);
    expect(tagsOf({ sourceRecordId: null, comment: `Deposit ${wsTag(id)}` } as any)).toEqual([
      wsTag(id),
    ]);
    // Another source's ID is not ours, even when it looks like a WS id.
    expect(tagsOf({ sourceRecordId: id, comment: 'x' } as any)).toEqual([]);
  });

  it('probes the host once: a host that echoes sourceRecordId gets tag-less comments from the first import', async () => {
    const s = await setup();
    await runSync(s.ctx, C);
    expect((await getSettings(s.ctx)).hostSourceFields).toBe(true);
    expect(s.stored.length).toBeGreaterThan(0);
    expect(s.stored.every((a) => !/\[WS /.test(a.comment ?? ''))).toBe(true);
    expect(
      s.stored.every((a) => a.sourceRecordId?.startsWith('addon:wealthsimple-sync:activity-')),
    ).toBe(true);
    // The probe row is never imported.
    expect(s.stored.some((a) => a.sourceRecordId?.endsWith(':probe'))).toBe(false);
  });

  it('a host that drops sourceRecordId keeps the comment tag and dedup still works', async () => {
    const s = await setup();
    const strip = (rows: any[]) => rows.map(({ sourceRecordId, ...r }) => r);
    s.activities.checkImport.mockImplementation(async (rows: any[]) => strip(rows));
    const orig = s.activities.import.getMockImplementation()!;
    s.activities.import.mockImplementation((rows: any[]) => orig(strip(rows)));
    await runSync(s.ctx, C);
    expect((await getSettings(s.ctx)).hostSourceFields).toBe(false);
    expect(s.stored.every((a) => /\[WS [0-9a-z]+(#out|#in)?\]$/.test(a.comment ?? ''))).toBe(true);
    const n = s.stored.length;
    const r = await runSync(s.ctx, C);
    expect(s.stored.length).toBe(n);
    expect(r.accounts.reduce((a, x) => a + x.imported, 0)).toBe(0);
  });

  it('legacy raw-id tags from early builds count as already imported', () => {
    const id = 'activity-test0001';
    expect(tagsOf({ comment: `old row [WS ${id}]` } as any)).toEqual([wsTag(id)]);
    expect(tagsOf({ comment: `old row [WS ${id}#out]` } as any)).toEqual([wsTag(id, '#out')]);
    expect(tagsOf({ comment: `new row ${wsTag(id)}` } as any)).toEqual([wsTag(id)]);
  });

  it('a second run imports nothing and counts duplicates; a full re-sync duplicates everything', async () => {
    const s = await setup();
    const first = await runSync(s.ctx, C);
    const total = first.accounts.reduce((n, a) => n + a.imported, 0);

    const second = await runSync(s.ctx, C);
    expect(second.accounts.reduce((n, a) => n + a.imported, 0)).toBe(0);
    expect(second.accounts.reduce((n, a) => n + a.duplicates, 0)).toBeGreaterThan(0);

    const full = await runSync(s.ctx, C, { full: true });
    expect(full.accounts.reduce((n, a) => n + a.imported, 0)).toBe(0);
    expect(full.accounts.reduce((n, a) => n + a.duplicates, 0)).toBe(total);
    expect(s.activities.import).toHaveBeenCalledTimes(1);
    expect(s.activities.linkTransfer).toHaveBeenCalledTimes(1);
    expect(s.stored).toHaveLength(total);
  });

  it('keeps a link made elsewhere and reports the pair as a conflict', async () => {
    const s = await setup();
    s.activities.getTransferPair.mockImplementation(async (id: string) => {
      const a = s.stored.find((x) => x.id === id);
      return a?.sourceRecordId === 'addon:wealthsimple-sync:activity-test0037'
        ? { transferOut: a, transferIn: { id: 'user-made' } }
        : null;
    });
    const r = await runSync(s.ctx, C);
    expect(s.activities.linkTransfer).not.toHaveBeenCalled();
    expect(s.activities.unlinkTransfer).not.toHaveBeenCalled();
    expect(r.transfersLinked).toBe(0);
    expect(r.linkConflictsTotal).toBe(1);
    expect(r.linkConflicts?.[0]).toMatch(/already linked to another activity/);
  });

  it('moves rows imported at midnight to the WS time, keeping comments and bare dates', async () => {
    const s = await setup();
    await runSync(s.ctx, C);
    const card = s.stored.find(
      (a) => a.sourceRecordId === 'addon:wealthsimple-sync:activity-test0038',
    );
    const dateOnly = s.stored.find((a) => !a.date.includes('T'));
    const comment = card.comment;
    const timed = s.stored.filter((a) => a.date.includes('T')).length;
    for (const a of s.stored) a.date = a.date.slice(0, 10);

    const r = await runSync(s.ctx, C, { full: true });
    expect(r.redated).toBe(timed);
    expect(card.date).toMatch(/T.*Z$/);
    expect(card.comment).toBe(comment);
    expect(dateOnly.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    const again = await runSync(s.ctx, C, { full: true });
    expect(again.redated).toBeUndefined();
  });

  it('a checkImport failure goes to pending, holds the cursor and is retried', async () => {
    let bad = true;
    const s = await setup({
      invalid: (row) =>
        bad && row.sourceRecordId === 'activity-test0006' ? 'unknown symbol' : undefined,
    });
    const r = await runSync(s.ctx, C);
    const cash = r.accounts.find((a) => a.wsAccountId === 'account-test0001')!;
    expect(cash.failed).toEqual([{ ref: wsTag('activity-test0006'), reason: 'unknown symbol' }]);

    const pending = await getPending(s.ctx, C);
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({
      canonicalId: 'activity-test0006',
      wsAccountId: 'account-test0001',
    });
    const cursor = (await getCursor(s.ctx, C, 'account-test0001'))!.lastOccurredAt;
    expect(Date.parse(cursor)).toBeLessThanOrEqual(Date.parse(pending[0].occurredAt));

    bad = false;
    const again = await runSync(s.ctx, C);
    expect(again.accounts.find((a) => a.wsAccountId === 'account-test0001')!.imported).toBe(1);
    expect(await getPending(s.ctx, C)).toEqual([]);
    expect(Date.parse(ws.fetchActivities.mock.calls[1][2].startDate)).toBeLessThanOrEqual(
      Date.parse(pending[0].occurredAt),
    );
  });

  it('login failure: status needsLogin, nothing fetched or imported', async () => {
    const s = await setup({}, () => json({ error: 'invalid_grant' }, 401));
    const r = await runSync(s.ctx, C);
    expect(r.error).toBeTruthy();
    expect((await getConnections(s.ctx))[0].status).toBe('needsLogin');
    expect(ws.fetchActivities).not.toHaveBeenCalled();
    expect(s.activities.checkImport).not.toHaveBeenCalled();
    expect(s.activities.import).not.toHaveBeenCalled();
    expect(reconcilePending.has(C)).toBe(false);
  });

  it('a Cloudflare block is an error without retry and without import', async () => {
    const s = await setup();
    ws.fetchActivities.mockRejectedValue(new BlockedError());
    const r = await runSync(s.ctx, C);
    const c = (await getConnections(s.ctx))[0];
    expect(c.status).toBe('error');
    expect(c.lastError).toMatch(/Cloudflare/);
    expect(r.error).toBe(c.lastError);
    expect(ws.fetchActivities).toHaveBeenCalledTimes(1);
    expect(s.activities.import).not.toHaveBeenCalled();
    expect(s.secrets.m.has(secretKey(C, 'access'))).toBe(false);
  });

  it('caps report lists at 50 and keeps the totals', async () => {
    const s = await setup({ invalid: () => 'rejected' });
    const extra = Array.from({ length: 120 }, (_, i) => ({
      ...activityNodes[5],
      canonicalId: `activity-extra${String(i).padStart(4, '0')}`,
      accountId: 'account-test0001',
    }));
    ws.fetchActivities.mockResolvedValue([...activityNodes, ...extra]);
    const r = await runSync(s.ctx, C);
    const a = r.accounts.find((x) => x.wsAccountId === 'account-test0001')!;
    expect(a.failed).toHaveLength(50);
    expect(a.failedTotal).toBeGreaterThan(120);
    expect(JSON.stringify(r).length).toBeLessThan(100_000);
  });

  it('syncAll isolates connections', async () => {
    const s = await setup();
    const other = { ...conn, id: 'c0000000-0000-4000-8000-000000000002', name: 'Partner' };
    await s.storage.set('connections', JSON.stringify([other, conn]));
    await s.storage.set(
      `conn.${other.id}.accounts`,
      JSON.stringify([{ wsAccountId: 'account-test0001', wsType: 'x', enabled: true }]),
    );
    await syncAll(s.ctx);
    const all = await getConnections(s.ctx);
    expect(all.find((c) => c.id === other.id)!.status).toBe('needsLogin');
    expect(all.find((c) => c.id === C)!.status).toBe('ok');
  });
});
