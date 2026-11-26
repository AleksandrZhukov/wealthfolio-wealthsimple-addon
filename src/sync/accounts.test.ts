import { describe, expect, it } from 'vitest';
import { getAccounts, type Connection, type SelectedAccount } from '../state';
import type { WsAccount } from '../ws/types';
import { fakeCtx, fakeHost } from '../ws/test-helpers';
import { ensureWfAccounts } from './accounts';

const conn = (id: string, name: string): Connection => ({
  id,
  name,
  email: 'user@example.com',
  identityId: 'identity-test0001',
  syncFrom: '2025-01-01',
  status: 'ok',
});
const A = conn('c0000000-0000-4000-8000-000000000001', 'Alex');
const K = conn('c0000000-0000-4000-8000-000000000002', 'Partner');
const ws = (id: string, over: Partial<WsAccount> = {}): WsAccount => ({
  id,
  status: 'open',
  unifiedAccountType: 'SELF_DIRECTED_TFSA',
  currency: 'CAD',
  ...over,
});
const sel = (id: string, over: Partial<SelectedAccount> = {}): SelectedAccount => ({
  wsAccountId: id,
  wsType: 'x',
  enabled: true,
  ...over,
});

async function setup(existing: any[]) {
  const f = fakeCtx(() => ({}));
  const h = fakeHost({ accounts: existing });
  const ctx = {
    api: { ...f.ctx.api, accounts: h.host.accounts, spending: h.host.spending },
  } as any;
  await f.storage.set('connections', JSON.stringify([A, K]));
  await f.storage.set(`conn.${A.id}.accounts`, JSON.stringify([sel('account-test0001')]));
  return { ...h, ctx, storage: f.storage };
}
const all = (...ids: string[]) => new Set(ids);

describe('ensureWfAccounts', () => {
  it('matches by accountNumber, even when renamed', async () => {
    const s = await setup([{ id: 'wf-a', name: 'My TFSA', accountNumber: 'account-test0001' }]);
    const ids = await ensureWfAccounts(
      s.ctx,
      A,
      [sel('account-test0001')],
      [ws('account-test0001')],
      all('account-test0001'),
    );
    expect(ids.get('account-test0001')).toBe('wf-a');
    expect(s.host.accounts.create).not.toHaveBeenCalled();
    expect((await getAccounts(s.ctx, A.id))[0].wfAccountId).toBe('wf-a');
  });

  it('falls back to the name for accounts without a number', async () => {
    const s = await setup([{ id: 'wf-b', name: 'Alex - TFSA' }]);
    const ids = await ensureWfAccounts(
      s.ctx,
      A,
      [sel('account-test0001')],
      [ws('account-test0001')],
      all('account-test0001'),
    );
    expect(ids.get('account-test0001')).toBe('wf-b');
    expect(s.host.accounts.create).not.toHaveBeenCalled();
  });

  it('does not take a same-named account that belongs to another WS account', async () => {
    const s = await setup([{ id: 'wf-c', name: 'Alex - TFSA', accountNumber: 'account-test0002' }]);
    const ids = await ensureWfAccounts(
      s.ctx,
      A,
      [sel('account-test0001')],
      [ws('account-test0001')],
      all('account-test0001'),
    );
    expect(ids.get('account-test0001')).not.toBe('wf-c');
    expect(s.host.accounts.create).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Alex - TFSA ·0001', accountNumber: 'account-test0001' }),
    );
  });

  it('creates only accounts that have rows', async () => {
    const s = await setup([]);
    const ids = await ensureWfAccounts(
      s.ctx,
      A,
      [sel('account-test0001'), sel('account-test0002')],
      [ws('account-test0001'), ws('account-test0002')],
      all('account-test0001'),
    );
    expect([...ids.keys()]).toEqual(['account-test0001']);
    expect(s.host.accounts.create).toHaveBeenCalledTimes(1);
    expect(s.host.accounts.create).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Alex - TFSA',
        group: 'Alex',
        accountType: 'SECURITIES',
        trackingMode: 'TRANSACTIONS',
        accountNumber: 'account-test0001',
      }),
    );
  });

  it('skips an account another connection already syncs', async () => {
    const s = await setup([
      { id: 'wf-j', name: 'Partner - Joint', accountNumber: 'account-test0003' },
    ]);
    await s.storage.set(
      `conn.${K.id}.accounts`,
      JSON.stringify([sel('account-test0003', { wfAccountId: 'wf-j' })]),
    );
    const skipped: any[] = [];
    const ids = await ensureWfAccounts(
      s.ctx,
      A,
      [sel('account-test0003')],
      [ws('account-test0003')],
      all('account-test0003'),
      skipped,
    );
    expect(ids.size).toBe(0);
    expect(skipped).toEqual([{ wsAccountId: 'account-test0003', reason: 'Synced by Partner' }]);
    expect(s.host.accounts.create).not.toHaveBeenCalled();
  });

  it('opts newly created cash and card accounts into spending, never investment ones', async () => {
    const s = await setup([]);
    await ensureWfAccounts(
      s.ctx,
      A,
      [sel('account-test0001'), sel('account-test0002'), sel('account-test0003')],
      [
        ws('account-test0001'),
        ws('account-test0002', { unifiedAccountType: 'CASH' }),
        ws('account-test0003', { unifiedAccountType: 'CREDIT_CARD' }),
      ],
      all('account-test0001', 'account-test0002', 'account-test0003'),
    );
    const ids = (await s.host.spending.getSettings()).accountIds;
    expect(ids).toHaveLength(2);
    expect(s.host.spending.updateSettings).toHaveBeenCalledTimes(1);
  });

  it('a host without spending settings methods is not an error', async () => {
    const s = await setup([]);
    s.ctx.api.spending = {
      isEnabled: async () => true,
      getSettings: async () => {
        throw new Error('Unknown addon host API method');
      },
    };
    const ids = await ensureWfAccounts(
      s.ctx,
      A,
      [sel('account-test0002')],
      [ws('account-test0002', { unifiedAccountType: 'CASH' })],
      all('account-test0002'),
    );
    expect(ids.size).toBe(1);
  });
});
