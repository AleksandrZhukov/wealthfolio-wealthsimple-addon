import { describe, expect, it, vi } from 'vitest';
import { getRun, secretKey, setRun, type Connection } from '../state';
import { fakeCtx, fakeHost, json } from '../ws/test-helpers';
import { reconcile } from './reconcile';

const ws = vi.hoisted(() => ({ fetchPositions: vi.fn() }));
vi.mock('../ws/api', () => ws);

const C = 'c0000000-0000-4000-8000-000000000001';
const conn: Connection = {
  id: C,
  name: 'Alex',
  email: 'user@example.com',
  identityId: 'identity-test0001',
  syncFrom: '2025-01-01',
  status: 'ok',
};
const pos = (symbol: string, quantity: string) => ({
  quantity,
  security: { id: `security-${symbol}`, stock: { symbol } },
});
const hold = (symbol: string, quantity: number) => ({
  holdingType: 'security',
  quantity,
  instrument: { symbol },
});

describe('reconcile', () => {
  it('stores symbols whose quantity differs by more than 1e-6', async () => {
    const f = fakeCtx(() => json({ access_token: 'at', refresh_token: 'rt2', expires_in: 1800 }));
    const h = fakeHost();
    const ctx = { api: { ...f.ctx.api, ...h.host } } as any;
    await f.storage.set('connections', JSON.stringify([conn]));
    await f.storage.set(
      `conn.${C}.accounts`,
      JSON.stringify([
        { wsAccountId: 'account-test0005', wsType: 'x', enabled: true, wfAccountId: 'wf-1' },
      ]),
    );
    await f.secrets.set(secretKey(C, 'refresh'), 'rt1');
    await f.secrets.set(secretKey(C, 'device'), 'dev-1');
    await setRun(ctx, C, {
      startedAt: '',
      finishedAt: '',
      accounts: [],
      skippedAccounts: [],
      transfersLinked: 0,
      unpaired: [],
      unpairedTotal: 0,
      changedUpstream: [],
      changedUpstreamTotal: 0,
      positionDiffs: [],
    });
    ws.fetchPositions.mockResolvedValue([pos('VDY', '10.5'), pos('XEQT', '3'), pos('SHOP', '1')]);
    h.host.portfolio.getHoldings.mockResolvedValue([
      hold('VDY', 10.5000000001),
      hold('XEQT', 2),
      hold('BTC-CAD', 1),
      { holdingType: 'cash', quantity: 5 },
    ]);

    await reconcile(ctx, C);
    expect((await getRun(ctx, C))!.positionDiffs).toEqual([
      { symbol: 'XEQT', ws: '3', wf: '2' },
      { symbol: 'SHOP', ws: '1', wf: '0' },
    ]);
    expect(f.secrets.m.has(secretKey(C, 'access'))).toBe(false);
  });
});
