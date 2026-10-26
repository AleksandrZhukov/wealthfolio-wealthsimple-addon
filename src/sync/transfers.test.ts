import { describe, expect, it } from 'vitest';
import type { WsActivity } from '../ws/types';
import { mapActivity, type MappedRow, wsTag } from './map-activity';
import { detectPairs } from './transfers';

const ACCOUNTS = new Map([
  ['account-test0001', 'wf-1'],
  ['account-test0002', 'wf-2'],
  ['account-test0003', 'wf-3'],
]);
let n = 0;
const leg = (over: Partial<WsActivity>, security = true): MappedRow => {
  const id = `activity-test${String(++n).padStart(4, '0')}`;
  const a: WsActivity = {
    canonicalId: id,
    accountId: 'account-test0001',
    type: 'INTERNAL_TRANSFER',
    subType: 'SOURCE',
    occurredAt: '2026-10-17T15:00:00Z',
    unifiedStatus: 'COMPLETED',
    amount: '100.00',
    currency: 'CAD',
    ...over,
  };
  const r = mapActivity(a, {
    wfAccountId: ACCOUNTS.get(a.accountId) ?? 'wf-x',
    accountCurrency: 'CAD',
    security: security ? { symbol: 'VDY', mic: 'XTSE', kind: 'EQUITY' } : undefined,
  });
  if ('skip' in r) throw new Error(r.reason);
  return r[0];
};
const out = (over: Partial<WsActivity> = {}) => leg({ subType: 'SOURCE', ...over });
const inn = (over: Partial<WsActivity> = {}) =>
  leg({ subType: 'DESTINATION', accountId: 'account-test0002', ...over });
const detect = (rows: MappedRow[]) => detectPairs(rows, { accountIdByWs: ACCOUNTS });

describe('detectPairs', () => {
  it('pairs by shared groupId', () => {
    const o = out({ groupId: 'group-test0001' });
    const i = inn({ groupId: 'group-test0001' });
    const r = detect([i, o]);
    expect(r.pairs).toEqual([{ outTag: o.tag, inTag: i.tag }]);
    expect(r.unpaired).toEqual([]);
    expect(o.row.isExternal).toBeUndefined();
  });

  it('pairs by shared externalCanonicalId', () => {
    const o = out({ externalCanonicalId: 'external-test0001' });
    const i = inn({ externalCanonicalId: 'external-test0001' });
    expect(detect([o, i]).pairs).toHaveLength(1);
  });

  it('pairs by cross-matched account ids within 3 days', () => {
    const o = out({ opposingAccountId: 'account-test0002' });
    const i = inn({ opposingAccountId: 'account-test0001', occurredAt: '2026-10-19T15:00:00Z' });
    expect(detect([o, i]).pairs).toEqual([{ outTag: o.tag, inTag: i.tag }]);
  });

  it('does not pair beyond 3 days, with different amounts or currencies', () => {
    const base = { opposingAccountId: 'account-test0002' };
    const o = () => out(base);
    const i = (over: Partial<WsActivity>) =>
      inn({ opposingAccountId: 'account-test0001', ...over });
    expect(detect([o(), i({ occurredAt: '2026-10-21T16:00:00Z' })]).pairs).toHaveLength(0);
    expect(detect([o(), i({ amount: '100.01' })]).pairs).toHaveLength(0);
    expect(detect([o(), i({ currency: 'USD' })]).pairs).toHaveLength(0);
  });

  it('does not pair when opposing ids point elsewhere', () => {
    const o = out({ opposingAccountId: 'account-test0003' });
    const i = inn({ opposingAccountId: 'account-test0001' });
    expect(detect([o, i]).pairs).toHaveLength(0);
  });

  it('ambiguous same-amount legs: nearest date wins, one-to-one', () => {
    const o1 = out({ opposingAccountId: 'account-test0002', occurredAt: '2026-10-10T15:00:00Z' });
    const o2 = out({ opposingAccountId: 'account-test0002', occurredAt: '2026-10-17T15:00:00Z' });
    const i1 = inn({ opposingAccountId: 'account-test0001', occurredAt: '2026-10-10T16:00:00Z' });
    const i2 = inn({ opposingAccountId: 'account-test0001', occurredAt: '2026-10-17T16:00:00Z' });
    const r = detect([o2, i1, o1, i2]);
    expect(r.pairs).toEqual(
      expect.arrayContaining([
        { outTag: o1.tag, inTag: i1.tag },
        { outTag: o2.tag, inTag: i2.tag },
      ]),
    );
    expect(r.pairs).toHaveLength(2);
  });

  it('in-kind legs match on symbol and quantity', () => {
    const o = leg({
      type: 'ASSET_MOVEMENT',
      subType: 'SOURCE',
      amount: null,
      assetQuantity: '3.5',
      opposingAccountId: 'account-test0002',
    });
    const i = leg({
      type: 'ASSET_MOVEMENT',
      subType: 'DESTINATION',
      accountId: 'account-test0002',
      amount: null,
      assetQuantity: '3.5',
      opposingAccountId: 'account-test0001',
    });
    const bad = leg({
      type: 'ASSET_MOVEMENT',
      subType: 'DESTINATION',
      accountId: 'account-test0002',
      amount: null,
      assetQuantity: '3',
      opposingAccountId: 'account-test0001',
    });
    expect(detect([o, bad]).pairs).toHaveLength(0);
    expect(detect([o, i]).pairs).toHaveLength(1);
  });

  it('unpaired legs become external and are reported', () => {
    const o = out({ opposingAccountId: 'account-test0099' });
    const r = detect([o]);
    expect(r.pairs).toEqual([]);
    expect(r.unpaired).toEqual([o]);
    expect(o.row.isExternal).toBe(true);
  });

  it('a counterpart whose account is not synced is external', () => {
    const o = out({ opposingAccountId: 'account-test0002' });
    const i = inn({ opposingAccountId: 'account-test0001' });
    const r = detectPairs([o, i], { accountIdByWs: new Map([['account-test0001', 'wf-1']]) });
    expect(r.pairs).toEqual([]);
    expect(o.row.isExternal).toBe(true);
    expect(i.row.isExternal).toBe(true);
  });

  it('pairs the credit-card payment (no shared ids) by amount, accounts and time', () => {
    const o = leg({
      type: 'CREDIT_CARD_PAYMENT',
      subType: null,
      amount: '4346.45',
      occurredAt: '2026-09-25T21:23:12.249Z',
      externalCanonicalId: 'external-test0036',
    });
    const i = leg({
      type: 'CREDIT_CARD',
      subType: 'PAYMENT',
      accountId: 'account-test0002',
      amount: '4346.45',
      occurredAt: '2026-09-25T21:23:12.000Z',
      externalCanonicalId: 'external-test0037',
    });
    const other = leg({
      type: 'CREDIT_CARD',
      subType: 'PAYMENT',
      accountId: 'account-test0002',
      amount: '12.00',
      occurredAt: '2026-09-25T21:23:12.000Z',
    });
    expect(detect([o, other, i]).pairs).toEqual([{ outTag: o.tag, inTag: i.tag }]);
  });

  it('FUNDS_CONVERSION legs are pre-paired in the same account', () => {
    const r = mapActivity(
      {
        canonicalId: 'activity-test0900',
        accountId: 'account-test0001',
        type: 'FUNDS_CONVERSION',
        occurredAt: '2026-10-17T15:00:00Z',
        unifiedStatus: 'COMPLETED',
        amount: '100.00',
        currency: 'CAD',
        counterPartyCurrency: 'USD',
        counterPartyCurrencyAmount: '73.00',
        fxRate: '0.73',
      },
      { wfAccountId: 'wf-1', accountCurrency: 'CAD' },
    ) as MappedRow[];
    const res = detect(r);
    expect(res.pairs).toEqual([
      { outTag: wsTag('activity-test0900', '#out'), inTag: wsTag('activity-test0900', '#in') },
    ]);
    expect(res.unpaired).toEqual([]);
  });

  it('ignores non-transfer rows', () => {
    const d = leg({ type: 'DEPOSIT', subType: 'AFT' });
    expect(detect([d])).toEqual({ pairs: [], unpaired: [] });
    expect(d.row.isExternal).toBeUndefined();
  });
});
