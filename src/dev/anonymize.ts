// Shared by the Diagnostics page and scripts/anonymize-fixture.mjs (Node 24 runs
// this file directly), so keep to erasable TypeScript syntax.

const NAME_KEYS = new Set([
  'spendMerchant',
  'eTransferName',
  'aftOriginatorName',
  'billPayCompanyName',
  'institutionName',
]);
const TOKEN_KEYS = new Set(['access_token', 'refresh_token']);
/** Money and quantity fields: real values would reveal balances, income and holdings. */
const AMOUNT_KEYS = new Set([
  'amount',
  'assetQuantity',
  'quantity',
  'counterPartyCurrencyAmount',
  'fees',
  'withholdingTaxAmount',
]);
const DECIMAL = /^-?\d+(\.\d+)?$/;
const EMAIL = /[^\s"'@]+@[^\s"'@]+\.[^\s"'@]+/g;
const JWT = /eyJ[\w-]*(\.[\w-]+)*/g;

// Ids keep their identity across calls (an account's `id` and an activity's
// `accountId` stay equal), so one anonymizer must see both responses.
export function createAnonymizer() {
  const ids = new Map<string, string>();
  const counters = new Map<string, number>();
  const idFor = (raw: string, kind: string) => {
    let v = ids.get(raw);
    if (!v) {
      const n = (counters.get(kind) ?? 0) + 1;
      counters.set(kind, n);
      v = `${kind}-test${String(n).padStart(4, '0')}`;
      ids.set(raw, v);
    }
    return v;
  };
  const nameFor = (raw: string, label: string) => {
    const k = `name:${label}:${raw}`;
    let v = ids.get(k);
    if (!v) {
      const n = (counters.get(label) ?? 0) + 1;
      counters.set(label, n);
      v = `${label} ${n}`;
      ids.set(k, v);
    }
    return v;
  };
  // One random factor per distinct value, so equal amounts (both legs of a transfer) stay equal.
  const amountFor = (raw: string) => {
    let v = ids.get(`amount:${raw}`);
    if (!v) {
      const decimals = raw.split('.')[1]?.length ?? 0;
      const scaled = Math.abs(Number(raw)) * (0.35 + Math.random() * 1.3);
      const min = 10 ** -decimals;
      v = `${raw.startsWith('-') ? '-' : ''}${Math.max(scaled, min).toFixed(decimals)}`;
      ids.set(`amount:${raw}`, v);
    }
    return v;
  };
  const scrub = (s: string) => s.replace(EMAIL, 'user@example.com').replace(JWT, 'redacted-token');
  // Context key for a bare `id`: nearest meaningful ancestor, singularised.
  const kindFromPath = (path: string[]) => {
    const p = [...path].reverse().find((k) => !['node', 'edges', 'data'].includes(k));
    return p ? p.toLowerCase().replace(/s$/, '') : 'id';
  };
  const kindFromKey = (key: string) => {
    if (key === 'canonicalId') return 'activity';
    if (key === 'externalCanonicalId') return 'external';
    if (key === 'opposingAccountId') return 'account';
    if (key === 'cursor' || key === 'endCursor') return 'cursor';
    return key.replace(/Id$/, '').toLowerCase() || 'id';
  };

  function walk(v: unknown, key: string, path: string[], forceName: boolean): unknown {
    if (Array.isArray(v)) return v.map((x) => walk(x, key, path, forceName));
    if (v && typeof v === 'object') {
      return Object.fromEntries(
        Object.entries(v).map(([k, x]) => [
          k,
          walk(x, k, [...path, key], forceName || NAME_KEYS.has(k)),
        ]),
      );
    }
    if (typeof v !== 'string') return v;
    if (TOKEN_KEYS.has(key)) return 'redacted-token';
    if (AMOUNT_KEYS.has(key) && DECIMAL.test(v)) return amountFor(v);
    if (key === 'nickname') return nameFor(v, 'Account');
    if (forceName || NAME_KEYS.has(key)) return nameFor(v, 'Counterparty');
    if (key === 'id') return idFor(v, kindFromPath(path));
    if (/(Id|^cursor|Cursor)$/.test(key)) return idFor(v, kindFromKey(key));
    return scrub(v);
  }

  return (data: unknown) => walk(data, '', [], false);
}
