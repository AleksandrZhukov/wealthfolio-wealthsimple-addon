import { describe, expect, it } from 'vitest';
import fixture from '../__fixtures__/phase0.json';
import type { WsActivity, WsSplitChild } from '../ws/types';
import {
  MAPPED_TYPES,
  mapActivity,
  type MapCtx,
  type MappedRow,
  type ResolvedSecurity,
  type Skip,
  wsTag,
} from './map-activity';
import { detectPairs } from './transfers';

const SEC: ResolvedSecurity = {
  symbol: 'VDY',
  mic: 'XTSE',
  quoteCcy: 'CAD',
  kind: 'EQUITY',
  name: 'Vanguard',
};
const CTX: MapCtx = { wfAccountId: 'wf-1', accountCurrency: 'CAD', security: SEC };
const CHILDREN: WsSplitChild[] = [
  { entitlementType: 'HELD', quantity: '10', assetSymbol: 'VDY' },
  { entitlementType: 'RECEIVED', quantity: '10', assetSymbol: 'VDY' },
];

const act = (over: Partial<WsActivity>): WsActivity => ({
  canonicalId: 'activity-test0001',
  accountId: 'account-test0001',
  type: 'DEPOSIT',
  subType: null,
  occurredAt: '2026-10-17T15:00:00Z',
  unifiedStatus: 'COMPLETED',
  amount: '10.00',
  currency: 'CAD',
  ...over,
});
const rows = (r: MappedRow[] | Skip) => {
  if ('skip' in r) throw new Error(`skipped: ${r.reason}`);
  return r;
};
const skipOf = (a: WsActivity, ctx: MapCtx = CTX) => {
  const r = mapActivity(a, ctx);
  if (!('skip' in r)) throw new Error('expected skip');
  return r.reason;
};

// [type, subType, expected activityType, expected subtype]
const TABLE: Array<[string, string, string, string | undefined]> = [
  ['DIY_BUY', 'X', 'BUY', undefined],
  ['MANAGED_BUY', 'X', 'BUY', undefined],
  ['CRYPTO_BUY', 'X', 'BUY', undefined],
  ['NEW_ISSUE_BUY', 'X', 'BUY', undefined],
  ['DIY_SELL', 'X', 'SELL', undefined],
  ['MANAGED_SELL', 'X', 'SELL', undefined],
  ['CRYPTO_SELL', 'X', 'SELL', undefined],
  ['DIVIDEND', 'CASH_DIVIDEND', 'DIVIDEND', undefined],
  ['NON_RESIDENT_TAX', 'X', 'TAX', 'WITHHOLDING'],
  ['STOCK_DIVIDEND', 'X', 'DIVIDEND', 'DIVIDEND_IN_KIND'],
  ['INTEREST', 'FPL_INTEREST', 'INTEREST', 'LENDING_INTEREST'],
  ['INTEREST', 'X', 'INTEREST', undefined],
  ['INTEREST_CHARGE', 'MARGIN_INTEREST', 'FEE', 'INTEREST_CHARGE'],
  ['FEE', 'MANAGEMENT_FEE', 'FEE', 'MANAGEMENT_FEE'],
  ['FEE', 'X', 'FEE', undefined],
  ['DEPOSIT', 'E_TRANSFER', 'DEPOSIT', undefined],
  ['WITHDRAWAL', 'BILL_PAY', 'WITHDRAWAL', undefined],
  ['INTERNAL_TRANSFER', 'SOURCE', 'TRANSFER_OUT', undefined],
  ['INTERNAL_TRANSFER', 'DESTINATION', 'TRANSFER_IN', undefined],
  ['LEGACY_INTERNAL_TRANSFER', 'SOURCE', 'TRANSFER_OUT', undefined],
  ['LEGACY_INTERNAL_TRANSFER', 'DESTINATION', 'TRANSFER_IN', undefined],
  ['ASSET_MOVEMENT', 'SOURCE', 'TRANSFER_OUT', undefined],
  ['ASSET_MOVEMENT', 'DESTINATION', 'TRANSFER_IN', undefined],
  ['FUNDS_CONVERSION', 'X', 'TRANSFER_OUT', undefined],
  ['INSTITUTIONAL_TRANSFER_INTENT', 'TRANSFER_IN', 'TRANSFER_IN', undefined],
  ['INSTITUTIONAL_TRANSFER_INTENT', 'TRANSFER_OUT', 'TRANSFER_OUT', undefined],
  ['CORPORATE_ACTION', 'SUBDIVISION', 'SPLIT', undefined],
  ['CRYPTO_TRANSFER', 'TRANSFER_IN', 'TRANSFER_IN', undefined],
  ['CRYPTO_TRANSFER', 'TRANSFER_OUT', 'TRANSFER_OUT', undefined],
  ['REFUND', 'TRANSFER_FEE_REFUND', 'CREDIT', 'FEE_REFUND'],
  ['REFUND', 'X', 'CREDIT', 'FEE_REFUND'],
  ['REIMBURSEMENT', 'ETF_REBATE', 'CREDIT', 'REBATE'],
  ['REIMBURSEMENT', 'ATM', 'CREDIT', 'FEE_REFUND'],
  ['REIMBURSEMENT', 'CASHBACK', 'CREDIT', 'REBATE'],
  ['REIMBURSEMENT', 'REWARD', 'CREDIT', 'BONUS'],
  ['PROMOTION', 'INCENTIVE_BONUS', 'CREDIT', 'BONUS'],
  ['PROMOTION', 'REFERRAL', 'CREDIT', 'BONUS'],
  ['REFERRAL', '', 'CREDIT', 'BONUS'],
  ['SPEND', 'PREPAID', 'WITHDRAWAL', undefined],
  ['PREPAID_CARD', 'PURCHASE', 'WITHDRAWAL', undefined],
  ['P2P_PAYMENT', 'SEND', 'WITHDRAWAL', undefined],
  ['P2P_PAYMENT', 'SEND_RECEIVED', 'DEPOSIT', undefined],
  ['CREDIT_CARD', 'PURCHASE', 'WITHDRAWAL', undefined],
  ['CREDIT_CARD', 'REFUND', 'CREDIT', undefined],
  ['CREDIT_CARD', 'PAYMENT', 'TRANSFER_IN', undefined],
  ['CREDIT_CARD_PAYMENT', '', 'TRANSFER_OUT', undefined],
];

const input = (type: string, subType: string): WsActivity =>
  act({
    type,
    subType: subType || null,
    assetSymbol: 'VDY',
    assetQuantity: type === 'INSTITUTIONAL_TRANSFER_INTENT' ? null : '2.5',
    securityId: 'security-test0001',
    counterPartyCurrency: 'USD',
    counterPartyCurrencyAmount: '7.30',
    fxRate: '0.73',
  });

describe('mapActivity table', () => {
  it.each(TABLE)('%s/%s -> %s %s', (type, sub, expType, expSub) => {
    const out = rows(mapActivity(input(type, sub), { ...CTX, splitChildren: CHILDREN }));
    expect(out[0].row.activityType).toBe(expType);
    expect(out[0].row.subtype).toBe(expSub);
    expect(
      out[0].row.comment!.endsWith(` ${wsTag('activity-test0001')}`) ||
        out[0].row.comment!.endsWith(` ${wsTag('activity-test0001', '#out')}`),
    ).toBe(true);
    expect(out[0].row.accountId).toBe('wf-1');
    expect(out[0].row.date).toBe('2026-10-17T15:00:00.000Z');
  });

  it('covers every MAPPED_TYPES entry', () => {
    const covered = new Set(TABLE.map(([t, s]) => `${t}/${s}`));
    for (const [t, s] of MAPPED_TYPES) {
      const hit = s === '*' ? TABLE.some(([tt]) => tt === t) : covered.has(`${t}/${s}`);
      expect(hit, `${t}/${s}`).toBe(true);
    }
  });
});

describe('mapActivity rules', () => {
  it('drops non-COMPLETED rows', () => {
    expect(skipOf(act({ unifiedStatus: 'PENDING' }))).toBe('status:PENDING');
    expect(skipOf(act({ unifiedStatus: null }))).toBe('status:null');
  });

  it('skips a row with no amount', () => {
    expect(skipOf(act({ amount: null }))).toBe('no-amount');
    expect(skipOf(act({ type: 'DIY_BUY', amount: null, assetQuantity: '1' }))).toBe('no-amount');
  });

  it('skips options, staking, legacy transfers, other corporate actions, unknown types', () => {
    expect(skipOf(act({ type: 'DIY_BUY', contractType: 'OPTION', assetQuantity: '1' }))).toBe(
      'options-unsupported',
    );
    expect(skipOf(act({ type: 'CRYPTO_STAKING_ACTION', subType: 'STAKE' }))).toMatch(/^staking/);
    expect(skipOf(act({ type: 'LEGACY_TRANSFER' }))).toBe('legacy-transfer');
    expect(skipOf(act({ type: 'CORPORATE_ACTION', subType: 'MERGER' }))).toBe(
      'manual-review:CORPORATE_ACTION/MERGER',
    );
    expect(skipOf(act({ type: 'WEIRD', subType: 'THING' }))).toBe('unsupported:WEIRD/THING');
    expect(skipOf(act({ type: 'CREDIT_CARD', subType: 'HOLD' }))).toBe('card-hold');
    expect(
      skipOf(
        act({ type: 'INSTITUTIONAL_TRANSFER_INTENT', subType: 'TRANSFER_IN', assetQuantity: '3' }),
      ),
    ).toMatch(/in-kind/);
  });

  it('skips a split without children and computes the ratio with them', () => {
    const a = act({
      type: 'CORPORATE_ACTION',
      subType: 'SUBDIVISION',
      amount: null,
      assetSymbol: 'VDY',
    });
    expect(skipOf(a)).toBe('split-needs-children');
    expect(rows(mapActivity(a, { ...CTX, splitChildren: CHILDREN }))[0].row.amount).toBe('2');
    const rev = mapActivity(a, {
      ...CTX,
      splitChildren: [
        { entitlementType: 'HELD', quantity: '10' },
        { entitlementType: 'RECEIVED', quantity: '-9' },
      ],
    });
    expect(rows(rev)[0].row).toMatchObject({ subtype: 'REVERSE_SPLIT', amount: '0.1' });
  });

  it('maps by type and ignores amountSign (documented)', () => {
    const w = (amountSign: string) =>
      rows(mapActivity(act({ type: 'WITHDRAWAL', amountSign }), CTX))[0].row;
    expect(w('positive')).toMatchObject({ activityType: 'WITHDRAWAL', amount: '10.00' });
    expect(w('negative')).toMatchObject({ activityType: 'WITHDRAWAL', amount: '10.00' });
  });

  it('uses abs for signed amounts and keeps strings', () => {
    const r = rows(
      mapActivity(act({ type: 'PREPAID_CARD', subType: 'PURCHASE', amount: '-45.00' }), CTX),
    )[0].row;
    expect(r.amount).toBe('45.00');
  });

  it('preserves fractional quantities as strings and computes unitPrice to 8 decimals', () => {
    const r = rows(
      mapActivity(
        act({ type: 'DIY_BUY', amount: '100.00', assetQuantity: '0.00012345', fees: '0.10' }),
        CTX,
      ),
    )[0].row;
    expect(r.quantity).toBe('0.00012345');
    expect(r.amount).toBe('100.00');
    expect(r.fee).toBe('0.10');
    expect(r.unitPrice).toBe('810044.55245038');
    expect(r).toMatchObject({
      symbol: 'VDY',
      exchangeMic: 'XTSE',
      instrumentType: 'EQUITY',
      quoteCcy: 'CAD',
    });
  });

  it('FX settlement: US stock bought in CAD keeps the settlement currency and fxRate', () => {
    const us: ResolvedSecurity = { symbol: 'AAPL', mic: 'XNAS', quoteCcy: 'USD', kind: 'EQUITY' };
    const r = rows(
      mapActivity(
        act({
          type: 'DIY_BUY',
          amount: '1370.00',
          currency: 'CAD',
          assetQuantity: '5',
          fxRate: '1.37',
        }),
        { ...CTX, security: us },
      ),
    )[0].row;
    expect(r).toMatchObject({
      currency: 'CAD',
      fxRate: '1.37',
      quoteCcy: 'USD',
      symbol: 'AAPL',
      unitPrice: '274',
    });
  });

  it('crypto symbol is asset-accountCcy', () => {
    const r = rows(
      mapActivity(
        act({ type: 'CRYPTO_BUY', assetSymbol: 'BTC', assetQuantity: '0.5', amount: '50000' }),
        { ...CTX, security: undefined },
      ),
    )[0].row;
    expect(r).toMatchObject({ symbol: 'BTC-CAD', instrumentType: 'CRYPTO' });
    const t = rows(
      mapActivity(
        act({
          type: 'CRYPTO_TRANSFER',
          subType: 'TRANSFER_OUT',
          assetSymbol: 'BTC',
          assetQuantity: '0.5',
        }),
        CTX,
      ),
    )[0].row;
    expect(t).toMatchObject({ symbol: 'BTC-CAD', quantity: '0.5', isExternal: true });
  });

  it('trade without a resolved security is skipped; dividend falls back to assetSymbol', () => {
    const noSec = { ...CTX, security: undefined };
    expect(
      skipOf(act({ type: 'DIY_BUY', assetQuantity: '1', securityId: 'security-test0009' }), noSec),
    ).toBe('no-symbol:security-test0009');
    const d = rows(mapActivity(act({ type: 'DIVIDEND', assetSymbol: 'VDY' }), noSec))[0].row;
    expect(d.symbol).toBe('VDY');
  });

  it('cash rows use $CASH-<ccy>, own currency; withholding goes into the comment only', () => {
    const r = rows(mapActivity(act({ type: 'DEPOSIT', currency: 'USD' }), CTX))[0].row;
    expect(r).toMatchObject({ symbol: '$CASH-USD', currency: 'USD' });
    const d = rows(mapActivity(act({ type: 'DIVIDEND', withholdingTaxAmount: '1.50' }), CTX))[0]
      .row;
    expect(d.tax).toBeUndefined();
    expect(d.comment).toContain('(withholding 1.50)');
  });

  it('FUNDS_CONVERSION: two legs, same account, distinct tags, distinct currencies', () => {
    const out = rows(
      mapActivity(
        act({
          type: 'FUNDS_CONVERSION',
          amount: '100.00',
          currency: 'CAD',
          counterPartyCurrency: 'USD',
          counterPartyCurrencyAmount: '73.00',
          fxRate: '0.73',
        }),
        CTX,
      ),
    );
    expect(out.map((o) => o.tag)).toEqual([
      wsTag('activity-test0001', '#out'),
      wsTag('activity-test0001', '#in'),
    ]);
    expect(out[0].row).toMatchObject({
      activityType: 'TRANSFER_OUT',
      currency: 'CAD',
      amount: '100.00',
      fxRate: '0.73',
      accountId: 'wf-1',
    });
    expect(out[1].row).toMatchObject({
      activityType: 'TRANSFER_IN',
      currency: 'USD',
      amount: '73.00',
      fxRate: '0.73',
      accountId: 'wf-1',
    });
    expect(out[0].row.comment).not.toBe(out[1].row.comment);
    expect(skipOf(act({ type: 'FUNDS_CONVERSION' }))).toBe('no-amount');
  });

  it('external vs internal flags', () => {
    expect(
      rows(
        mapActivity(act({ type: 'INSTITUTIONAL_TRANSFER_INTENT', subType: 'TRANSFER_IN' }), CTX),
      )[0].row.isExternal,
    ).toBe(true);
    expect(
      rows(mapActivity(act({ type: 'INTERNAL_TRANSFER', subType: 'SOURCE' }), CTX))[0].row
        .isExternal,
    ).toBeUndefined();
  });

  it('in-kind ASSET_MOVEMENT carries symbol and quantity', () => {
    const r = rows(
      mapActivity(
        act({ type: 'ASSET_MOVEMENT', subType: 'SOURCE', assetQuantity: '3.5', amount: null }),
        CTX,
      ),
    )[0].row;
    expect(r).toMatchObject({ activityType: 'TRANSFER_OUT', symbol: 'VDY', quantity: '3.5' });
  });

  it('counterparty name enters the comment', () => {
    const r = rows(
      mapActivity(
        act({ type: 'DEPOSIT', subType: 'E_TRANSFER', eTransferName: 'Counterparty 6' }),
        CTX,
      ),
    )[0].row;
    expect(r.comment).toBe(`e-Transfer: Counterparty 6 ${wsTag('activity-test0001')}`);
    expect(r.sourceSystem).toBe('wealthsimple-sync');
    expect(r.sourceRecordId).toBe('activity-test0001');
    const clean = rows(
      mapActivity(
        act({ type: 'DEPOSIT', subType: 'E_TRANSFER', eTransferName: 'Counterparty 6' }),
        { ...CTX, tagInComment: false },
      ),
    )[0].row;
    expect(clean.comment).toBe('e-Transfer: Counterparty 6');
    expect(wsTag('activity-test0001')).toMatch(/^\[WS [0-9a-z]{1,13}\]$/);
    expect(wsTag('a')).not.toBe(wsTag('b'));
  });
});

describe('phase0 fixture', () => {
  const nodes: WsActivity[] = (fixture as any).activities.data.activityFeedItems.edges.map(
    (e: any) => e.node,
  );
  const mapped = nodes.map((n) => ({
    n,
    r: mapActivity(n, { ...CTX, wfAccountId: `wf-${n.accountId}` }),
  }));

  it('maps every node without throwing; only COMPLETED rows produce output', () => {
    expect(mapped).toHaveLength(nodes.length);
    for (const { n, r } of mapped) {
      if (n.unifiedStatus === 'COMPLETED')
        expect('skip' in r && r.reason.startsWith('status')).toBe(false);
      else expect(r).toEqual({ skip: true, reason: `status:${n.unifiedStatus}` });
    }
  });

  it('skips the pending dividend (no amount)', () => {
    const pending = mapped.find(({ n }) => n.type === 'DIVIDEND' && n.unifiedStatus === 'PENDING')!;
    expect(pending.r).toEqual({ skip: true, reason: 'status:PENDING' });
  });

  it('PREPAID_CARD amount is positive', () => {
    const p = mapped.filter(
      ({ n }) => n.type === 'PREPAID_CARD' && n.unifiedStatus === 'COMPLETED',
    );
    expect(p.length).toBeGreaterThan(0);
    for (const { r } of p) expect(Number(rows(r)[0].row.amount)).toBeGreaterThan(0);
  });

  it('timed rows keep their time, Toronto-midnight rows are bare dates', () => {
    const timed = mapped.find(({ n }) => n.occurredAt.startsWith('2026-10-17T03:11:36'))!;
    expect(rows(timed.r)[0].row.date).toBe('2026-10-17T03:11:36.000Z');
    const dateOnly = mapped.find(
      ({ n, r }) => n.occurredAt.startsWith('2026-10-01T04:00:00') && !('skip' in r),
    )!;
    expect(rows(dateOnly.r)[0].row.date).toBe('2026-10-01');
  });

  it('detects the credit-card payment pair', () => {
    const all = mapped.flatMap(({ r }) => ('skip' in r ? [] : r));
    const { pairs } = detectPairs(all, {
      accountIdByWs: new Map(nodes.map((n) => [n.accountId, `wf-${n.accountId}`])),
    });
    const cc = all.find((m) => m.ws.type === 'CREDIT_CARD_PAYMENT')!;
    const card = all.find((m) => m.ws.type === 'CREDIT_CARD' && m.ws.subType === 'PAYMENT')!;
    expect(pairs).toEqual([{ outTag: cc.tag, inTag: card.tag }]);
  });
});
