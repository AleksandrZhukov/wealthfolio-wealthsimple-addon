import type { ActivityImport } from '@wealthfolio/addon-sdk';
import type { WsActivity, WsSplitChild } from '../ws/types';
import { toWfDate } from './dates';

export interface ResolvedSecurity {
  symbol: string;
  mic?: string;
  quoteCcy?: string;
  kind: 'EQUITY' | 'CRYPTO' | 'CASH' | 'UNKNOWN';
  name?: string;
}

export interface MapCtx {
  wfAccountId: string;
  accountCurrency: string;
  security?: ResolvedSecurity;
  splitChildren?: WsSplitChild[];
  /** Append the `[WS …]` tag to the comment. Needed on hosts older than 3.13, which drop `sourceRecordId`. Default true. */
  tagInComment?: boolean;
}

/**
 * The host stores this add-on's `sourceRecordId` as `addon:<manifest id>:<id>`. `checkImport` and
 * `import` strip the prefix, but `getAll` returns the stored value, so dedup has to strip it.
 */
export const STORED_ID_PREFIX = 'addon:wealthsimple-sync:';
/** `sourceRecordId` for a WS activity: the canonical id plus the `#out`/`#in` leg suffix. */
export const sourceRecordId = (canonicalId: string, suffix = '') => `${canonicalId}${suffix}`;
/** Inverse of `sourceRecordId`, as the hashed tag, so both id schemes share one dedup key. */
export function tagFromSourceRecordId(id: string): string {
  const i = id.indexOf('#');
  return i < 0 ? wsTag(id) : wsTag(id.slice(0, i), id.slice(i));
}

/** `tag` is the full bracketed marker (`[WS <id>]`, `[WS <id>#out]`) that ends `row.comment`. `ws` feeds transfer pairing. */
export interface MappedRow {
  row: ActivityImport;
  tag: string;
  ws: WsActivity;
}
export interface Skip {
  skip: true;
  reason: string;
}

/** Every (type, subType) that can produce rows; `'*'` is the fallback for any other subType. */
export const MAPPED_TYPES: ReadonlyArray<[string, string]> = [
  ['DIY_BUY', '*'],
  ['MANAGED_BUY', '*'],
  ['CRYPTO_BUY', '*'],
  ['NEW_ISSUE_BUY', '*'],
  ['DIY_SELL', '*'],
  ['MANAGED_SELL', '*'],
  ['CRYPTO_SELL', '*'],
  ['DIVIDEND', '*'],
  ['NON_RESIDENT_TAX', '*'],
  ['STOCK_DIVIDEND', '*'],
  ['INTEREST', 'FPL_INTEREST'],
  ['INTEREST', '*'],
  ['INTEREST_CHARGE', '*'],
  ['FEE', 'MANAGEMENT_FEE'],
  ['FEE', '*'],
  ['DEPOSIT', '*'],
  ['WITHDRAWAL', '*'],
  ['INTERNAL_TRANSFER', 'SOURCE'],
  ['INTERNAL_TRANSFER', 'DESTINATION'],
  ['LEGACY_INTERNAL_TRANSFER', 'SOURCE'],
  ['LEGACY_INTERNAL_TRANSFER', 'DESTINATION'],
  ['ASSET_MOVEMENT', 'SOURCE'],
  ['ASSET_MOVEMENT', 'DESTINATION'],
  ['FUNDS_CONVERSION', '*'],
  ['INSTITUTIONAL_TRANSFER_INTENT', 'TRANSFER_IN'],
  ['INSTITUTIONAL_TRANSFER_INTENT', 'TRANSFER_OUT'],
  ['CORPORATE_ACTION', 'SUBDIVISION'],
  ['CRYPTO_TRANSFER', 'TRANSFER_IN'],
  ['CRYPTO_TRANSFER', 'TRANSFER_OUT'],
  ['REFUND', '*'],
  ['REIMBURSEMENT', '*'],
  ['PROMOTION', '*'],
  ['REFERRAL', '*'],
  // Phase 2 (gated by the orchestrator)
  ['SPEND', '*'],
  ['PREPAID_CARD', 'PURCHASE'],
  ['P2P_PAYMENT', 'SEND'],
  ['P2P_PAYMENT', 'SEND_RECEIVED'],
  ['CREDIT_CARD', 'PURCHASE'],
  ['CREDIT_CARD', 'REFUND'],
  ['CREDIT_CARD', 'PAYMENT'],
  ['CREDIT_CARD_PAYMENT', '*'],
];

const skip = (reason: string): Skip => ({ skip: true, reason });

/**
 * WS canonical ids run past 80 chars (`card-activity-0000…-VI-00-…`) and Wealthfolio shows the comment
 * as the transaction name, so the tag carries a 64-bit FNV-1a hash of the id instead. Deterministic,
 * so dedup by tag still works; 13 base-36 chars give a negligible collision chance at this volume.
 */
export function wsTag(canonicalId: string, suffix = ''): string {
  let h = 0xcbf29ce484222325n;
  for (const c of new TextEncoder().encode(canonicalId))
    h = ((h ^ BigInt(c)) * 0x100000001b3n) & 0xffffffffffffffffn;
  return `[WS ${h.toString(36)}${suffix}]`;
}

const LABEL: Record<string, string> = {
  DIVIDEND: 'Dividend',
  STOCK_DIVIDEND: 'Stock dividend',
  NON_RESIDENT_TAX: 'Withholding tax',
  INTEREST: 'Interest',
  INTEREST_CHARGE: 'Interest charge',
  MARGIN_INTEREST: 'Margin interest',
  FEE: 'Fee',
  DEPOSIT: 'Deposit',
  WITHDRAWAL: 'Withdrawal',
  INTERNAL_TRANSFER: 'Transfer',
  LEGACY_INTERNAL_TRANSFER: 'Transfer',
  ASSET_MOVEMENT: 'Asset transfer',
  FUNDS_CONVERSION: 'Currency conversion',
  INSTITUTIONAL_TRANSFER_INTENT: 'Institutional transfer',
  CORPORATE_ACTION: 'Corporate action',
  CRYPTO_TRANSFER: 'Crypto transfer',
  REFUND: 'Refund',
  REIMBURSEMENT: 'Reimbursement',
  PROMOTION: 'Promotion',
  REFERRAL: 'Referral bonus',
  SPEND: 'Purchase',
  PREPAID_CARD: 'Purchase',
  P2P_PAYMENT: 'Payment',
  CREDIT_CARD: 'Card purchase',
  CREDIT_CARD_PAYMENT: 'Card payment',
};
const SUB_LABEL: Record<string, string> = {
  E_TRANSFER: 'e-Transfer',
  E_TRANSFER_FUNDING: 'e-Transfer',
  AFT: 'Bank transfer',
  EFT: 'Bank transfer',
  BILL_PAY: 'Bill payment',
  FPL_INTEREST: 'Lending interest',
  MANAGEMENT_FEE: 'Management fee',
  REFUND: 'Card refund',
  PAYMENT: 'Card payment',
  SEND: 'Payment sent',
  SEND_RECEIVED: 'Payment received',
  INCENTIVE_BONUS: 'Bonus',
  REFERRAL: 'Referral bonus',
  CASHBACK: 'Cashback',
  REWARD: 'Reward',
  ETF_REBATE: 'ETF rebate',
  SUBDIVISION: 'Split',
};
/** Short, human label from immutable WS fields: counterparty if any, else a readable type name. */
export function describe(a: WsActivity): string {
  const who =
    a.spendMerchant ??
    a.eTransferName ??
    a.aftOriginatorName ??
    a.billPayCompanyName ??
    a.institutionName;
  const sub = a.subType ?? '';
  const label = SUB_LABEL[sub] ?? LABEL[a.type] ?? `${a.type}${sub ? `/${sub}` : ''}`;
  if (BUYS.has(a.type)) return `Buy ${a.assetSymbol ?? ''}`.trim();
  if (SELLS.has(a.type)) return `Sell ${a.assetSymbol ?? ''}`.trim();
  if (a.type === 'DIVIDEND' || a.type === 'STOCK_DIVIDEND' || a.type === 'NON_RESIDENT_TAX') {
    return `${label}${a.assetSymbol ? ` ${a.assetSymbol}` : ''}`;
  }
  return who ? `${label}: ${who}` : label;
}
const has = (s?: string | null): s is string => s != null && s !== '';
// WS amounts can be signed (PREPAID_CARD/PURCHASE is "-45.00"); direction comes from the type.
const abs = (s: string) => s.replace(/^[-+]/, '');
const cashSym = (ccy: string) => `$CASH-${ccy}`;
// ponytail: Number division (double precision), formatted to 8 decimals; amounts and quantities stay strings.
const num = (n: number) => n.toFixed(8).replace(/0+$/, '').replace(/\.$/, '');

const BUYS = new Set(['DIY_BUY', 'MANAGED_BUY', 'CRYPTO_BUY', 'NEW_ISSUE_BUY']);
const SELLS = new Set(['DIY_SELL', 'MANAGED_SELL', 'CRYPTO_SELL']);
const REIMB: Record<string, string> = {
  ETF_REBATE: 'REBATE',
  ATM: 'FEE_REFUND',
  CASHBACK: 'REBATE',
  REWARD: 'BONUS',
};

export function mapActivity(a: WsActivity, ctx: MapCtx): MappedRow[] | Skip {
  if (a.unifiedStatus !== 'COMPLETED') return skip(`status:${a.unifiedStatus}`);
  if (a.contractType != null) return skip('options-unsupported');

  const sub = a.subType ?? '';
  const currency = a.currency ?? ctx.accountCurrency;
  const date = toWfDate(a.occurredAt);
  const desc = describe(a);

  const mk = (
    suffix: string,
    f: Partial<ActivityImport> & Pick<ActivityImport, 'activityType'>,
  ): MappedRow => {
    const tag = wsTag(a.canonicalId, suffix);
    const text = `${desc}${suffix ? ` ${suffix.slice(1)}` : ''}`;
    return {
      tag,
      ws: a,
      row: {
        accountId: ctx.wfAccountId,
        currency,
        date,
        isValid: true,
        isDraft: false,
        comment: ctx.tagInComment === false ? text : `${text} ${tag}`,
        sourceRecordId: sourceRecordId(a.canonicalId, suffix),
        // Both legs of a conversion share the group so the host links them on import.
        ...(suffix ? { sourceGroupId: a.canonicalId } : {}),
        ...f,
      },
    };
  };
  const one = (f: Parameters<typeof mk>[1]): MappedRow[] => [mk('', f)];

  const needAmount = (f: (amount: string) => Parameters<typeof mk>[1]): MappedRow[] | Skip =>
    has(a.amount) ? one(f(abs(a.amount))) : skip('no-amount');
  const cash = (
    activityType: ActivityImport['activityType'],
    subtype?: string,
    extra?: Partial<ActivityImport>,
  ) =>
    needAmount((amount) => ({
      activityType,
      subtype,
      symbol: cashSym(currency),
      amount,
      ...extra,
    }));

  const asset = (fallbackToAssetSymbol: boolean): Partial<ActivityImport> | Skip => {
    const s = ctx.security;
    if (a.type.startsWith('CRYPTO') || s?.kind === 'CRYPTO') {
      const sym = a.assetSymbol ?? s?.symbol;
      return sym
        ? { symbol: `${sym}-${ctx.accountCurrency}`, instrumentType: 'CRYPTO' }
        : skip(`no-symbol:${a.securityId}`);
    }
    if (s) {
      return {
        symbol: s.symbol,
        exchangeMic: s.mic,
        quoteCcy: s.quoteCcy,
        symbolName: s.name,
        instrumentType: 'EQUITY',
      };
    }
    if (fallbackToAssetSymbol && has(a.assetSymbol)) return { symbol: a.assetSymbol };
    return skip(`no-symbol:${a.securityId ?? 'none'}`);
  };

  const trade = (activityType: 'BUY' | 'SELL'): MappedRow[] | Skip => {
    if (!has(a.amount)) return skip('no-amount');
    if (!has(a.assetQuantity)) return skip('no-quantity');
    const sym = asset(false);
    if ('skip' in sym) return sym;
    const amount = abs(a.amount);
    const q = Number(a.assetQuantity);
    return one({
      activityType,
      ...sym,
      quantity: a.assetQuantity,
      unitPrice: q ? num(Number(amount) / q) : undefined,
      amount,
      fee: has(a.fees) ? abs(a.fees) : undefined,
      fxRate: has(a.fxRate) ? a.fxRate : undefined,
    });
  };

  const cashTransfer = (
    activityType: 'TRANSFER_IN' | 'TRANSFER_OUT',
    extra?: Partial<ActivityImport>,
  ) => cash(activityType, undefined, extra);

  const legOf = (): 'TRANSFER_IN' | 'TRANSFER_OUT' | null =>
    sub === 'SOURCE' ? 'TRANSFER_OUT' : sub === 'DESTINATION' ? 'TRANSFER_IN' : null;

  if (BUYS.has(a.type)) return trade('BUY');
  if (SELLS.has(a.type)) return trade('SELL');

  switch (a.type) {
    case 'DIVIDEND': {
      const sym = asset(true);
      if ('skip' in sym) return sym;
      const w = has(a.withholdingTaxAmount) ? ` (withholding ${abs(a.withholdingTaxAmount)})` : '';
      const r = needAmount((amount) => ({ activityType: 'DIVIDEND', ...sym, amount }));
      if (!('skip' in r))
        r[0].row.comment = r[0].row.comment!.replace(` ${r[0].tag}`, `${w} ${r[0].tag}`);
      return r;
    }
    case 'NON_RESIDENT_TAX': {
      const sym = asset(true);
      return needAmount((amount) => ({
        activityType: 'TAX',
        subtype: 'WITHHOLDING',
        amount,
        ...('skip' in sym ? { symbol: cashSym(currency) } : sym),
      }));
    }
    case 'STOCK_DIVIDEND': {
      const sym = asset(true);
      if ('skip' in sym) return sym;
      if (!has(a.assetQuantity)) return skip('no-quantity');
      return one({
        activityType: 'DIVIDEND',
        subtype: 'DIVIDEND_IN_KIND',
        ...sym,
        quantity: a.assetQuantity,
        amount: has(a.amount) ? abs(a.amount) : undefined,
      });
    }
    case 'INTEREST':
      return cash('INTEREST', sub === 'FPL_INTEREST' ? 'LENDING_INTEREST' : undefined);
    case 'INTEREST_CHARGE':
      return cash('FEE', 'INTEREST_CHARGE');
    case 'FEE':
      return cash('FEE', sub === 'MANAGEMENT_FEE' ? 'MANAGEMENT_FEE' : undefined);
    case 'DEPOSIT':
      return cash('DEPOSIT');
    case 'WITHDRAWAL':
    case 'SPEND':
      return cash('WITHDRAWAL');
    case 'P2P_PAYMENT':
      if (sub === 'SEND') return cash('WITHDRAWAL');
      if (sub === 'SEND_RECEIVED') return cash('DEPOSIT');
      return skip(`unsupported:${a.type}/${sub}`);
    case 'PREPAID_CARD':
      return sub === 'PURCHASE' ? cash('WITHDRAWAL') : skip(`unsupported:${a.type}/${sub}`);
    case 'INTERNAL_TRANSFER':
    case 'LEGACY_INTERNAL_TRANSFER': {
      const t = legOf();
      return t ? cashTransfer(t) : skip(`unsupported:${a.type}/${sub}`);
    }
    case 'ASSET_MOVEMENT': {
      const t = legOf();
      if (!t) return skip(`unsupported:${a.type}/${sub}`);
      if (!has(a.assetQuantity)) return skip('no-quantity');
      const sym = asset(true);
      if ('skip' in sym) return sym;
      return one({ activityType: t, ...sym, quantity: a.assetQuantity });
    }
    case 'FUNDS_CONVERSION': {
      if (!has(a.amount) || !has(a.counterPartyCurrency) || !has(a.counterPartyCurrencyAmount))
        return skip('no-amount');
      // Assumption pending a captured row: `amount`/`currency` is the source side.
      const fxRate = has(a.fxRate) ? a.fxRate : undefined;
      return [
        mk('#out', {
          activityType: 'TRANSFER_OUT',
          symbol: cashSym(currency),
          amount: abs(a.amount),
          fxRate,
        }),
        mk('#in', {
          activityType: 'TRANSFER_IN',
          currency: a.counterPartyCurrency,
          symbol: cashSym(a.counterPartyCurrency),
          amount: abs(a.counterPartyCurrencyAmount),
          fxRate,
        }),
      ];
    }
    case 'INSTITUTIONAL_TRANSFER_INTENT': {
      if (sub !== 'TRANSFER_IN' && sub !== 'TRANSFER_OUT')
        return skip(`unsupported:${a.type}/${sub}`);
      if (has(a.assetQuantity)) return skip('in-kind institutional transfer: add manually');
      return cashTransfer(sub, { isExternal: true });
    }
    case 'CRYPTO_TRANSFER': {
      if (sub !== 'TRANSFER_IN' && sub !== 'TRANSFER_OUT')
        return skip(`unsupported:${a.type}/${sub}`);
      if (!has(a.assetQuantity)) return skip('no-quantity');
      const sym = asset(true);
      if ('skip' in sym) return sym;
      return one({ activityType: sub, ...sym, quantity: a.assetQuantity, isExternal: true });
    }
    case 'CORPORATE_ACTION': {
      if (sub !== 'SUBDIVISION') return skip(`manual-review:${a.type}/${sub}`);
      const held = sumQty(ctx.splitChildren, /HELD/i);
      const received = sumQty(ctx.splitChildren, /RECEIV/i);
      if (!(held > 0) || received === 0 || Number.isNaN(received))
        return skip('split-needs-children');
      const sym = asset(true);
      if ('skip' in sym) return sym;
      const ratio = (held + received) / held;
      return one({
        activityType: 'SPLIT',
        subtype: ratio < 1 ? 'REVERSE_SPLIT' : undefined,
        ...sym,
        amount: num(ratio),
      });
    }
    case 'REFUND':
      return cash('CREDIT', 'FEE_REFUND');
    case 'REIMBURSEMENT':
      return cash('CREDIT', REIMB[sub] ?? 'REBATE');
    case 'PROMOTION':
    case 'REFERRAL': // top-level type with null subType, seen in the first real sync
      return cash('CREDIT', 'BONUS');
    case 'CREDIT_CARD':
      if (sub === 'PURCHASE') return cash('WITHDRAWAL');
      if (sub === 'REFUND') return cash('CREDIT');
      if (sub === 'PAYMENT') return cashTransfer('TRANSFER_IN');
      if (sub === 'HOLD') return skip('card-hold');
      return skip(`unsupported:${a.type}/${sub}`);
    case 'CREDIT_CARD_PAYMENT':
      return cashTransfer('TRANSFER_OUT');
    case 'CRYPTO_STAKING_ACTION':
      return skip('staking: no position change');
    case 'LEGACY_TRANSFER':
      return skip('legacy-transfer');
    default:
      return skip(`unsupported:${a.type}/${sub}`);
  }
}

function sumQty(children: WsSplitChild[] | undefined, kind: RegExp): number {
  const m = (children ?? []).filter((c) => kind.test(c.entitlementType ?? '') && has(c.quantity));
  return m.length ? m.reduce((s, c) => s + Number(c.quantity), 0) : 0;
}
