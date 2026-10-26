import { describe, expect, it } from 'vitest';
import fixture from '../__fixtures__/phase0.json';
import type { WsAccount } from '../ws/types';
import { mapAccount, type AccountSpec } from './map-account';

const acct = (over: Partial<WsAccount>): WsAccount => ({
  id: 'account-test0001',
  status: 'open',
  unifiedAccountType: 'SELF_DIRECTED_TFSA',
  currency: 'CAD',
  ...over,
});
const spec = (r: ReturnType<typeof mapAccount>) => r as AccountSpec;

describe('mapAccount', () => {
  it.each([
    ['SELF_DIRECTED_TFSA', 'SECURITIES', 'TFSA'],
    ['SELF_DIRECTED_NON_REGISTERED', 'SECURITIES', 'Non-registered'],
    ['SELF_DIRECTED_SPOUSAL_RRSP', 'SECURITIES', 'Spousal RRSP'],
    ['MANAGED_TFSA', 'SECURITIES', 'Managed TFSA'],
    ['MANAGED_PORTFOLIO_NON_REGISTERED', 'SECURITIES', 'Managed Non-registered'],
    ['SELF_DIRECTED_CRYPTO', 'CRYPTOCURRENCY', 'Crypto'],
    ['HISA_TFSA', 'CASH', 'HISA TFSA'],
    ['HISA_FHSA', 'CASH', 'HISA FHSA'],
    ['CASH', 'CASH', 'Cash'],
    ['CREDIT_CARD', 'CREDIT_CARD', 'Credit card'],
  ])('%s -> %s, %s', (unified, accountType, label) => {
    const s = spec(mapAccount(acct({ unifiedAccountType: unified }), 'Alex', new Set()));
    expect(s).toEqual({
      name: `Alex - ${label}`,
      group: 'Alex',
      currency: 'CAD',
      accountType,
      trackingMode: 'TRANSACTIONS',
      accountNumber: 'account-test0001',
      isActive: true,
    });
    expect(s).not.toHaveProperty('provider');
    expect(s).not.toHaveProperty('providerAccountId');
  });

  it.each([
    'MANAGED_FIXED_INCOME_NON_REGISTERED',
    'MANAGED_PRIVATE_CREDIT',
    'PORTFOLIO_LINE_OF_CREDIT',
    'WHATEVER',
  ])('unsupported: %s', (t) =>
    expect(mapAccount(acct({ unifiedAccountType: t }), 'Alex', new Set())).toEqual({
      unsupported: t,
    }),
  );

  it('uses a real nickname, ignores generic ones', () => {
    expect(spec(mapAccount(acct({ nickname: 'Retirement' }), 'Alex', new Set())).name).toBe(
      'Alex - Retirement',
    );
    expect(spec(mapAccount(acct({ nickname: 'Account 3' }), 'Alex', new Set())).name).toBe(
      'Alex - TFSA',
    );
    expect(spec(mapAccount(acct({ nickname: 'tfsa' }), 'Alex', new Set())).name).toBe(
      'Alex - TFSA',
    );
    expect(spec(mapAccount(acct({ nickname: null }), 'Alex', new Set())).name).toBe('Alex - TFSA');
  });

  it('suffixes the last 4 chars of the id on a name collision', () => {
    const taken = new Set(['Alex - TFSA']);
    expect(spec(mapAccount(acct({ id: 'tfsa-test0002' }), 'Alex', taken)).name).toBe(
      'Alex - TFSA ·0002',
    );
  });

  it('maps closed accounts as inactive', () => {
    expect(spec(mapAccount(acct({ status: 'closed' }), 'Alex', new Set())).isActive).toBe(false);
  });

  it('uses the account currency (USD crypto)', () => {
    const s = spec(
      mapAccount(
        acct({ unifiedAccountType: 'SELF_DIRECTED_CRYPTO', currency: 'USD' }),
        'Alex',
        new Set(),
      ),
    );
    expect(s.currency).toBe('USD');
  });

  it('maps every phase0 fixture account without throwing', () => {
    const nodes = (fixture as any).accounts.data.identity.accounts.edges.map(
      (e: any) => e.node as WsAccount,
    );
    const taken = new Set<string>();
    const results = nodes.map((n: WsAccount) => {
      const r = mapAccount(n, 'Alex', taken);
      if ('name' in r) taken.add(r.name);
      return r;
    });
    expect(results.every((r: object) => 'name' in r)).toBe(true);
    expect(
      results.find((_: unknown, i: number) => nodes[i].unifiedAccountType === 'HISA_TFSA')
        .accountType,
    ).toBe('CASH');
    expect(new Set(results.map((r: AccountSpec) => r.name)).size).toBe(nodes.length);
  });
});
