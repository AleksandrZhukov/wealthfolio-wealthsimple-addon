import type { MappedRow } from './map-activity';

const PAIRABLE = new Set([
  'INTERNAL_TRANSFER',
  'LEGACY_INTERNAL_TRANSFER',
  'ASSET_MOVEMENT',
  'CREDIT_CARD',
  'CREDIT_CARD_PAYMENT',
]);
const DAY = 86_400_000;
const WINDOW = 3 * DAY;

const isCardPair = (r: MappedRow) =>
  r.ws.type === 'CREDIT_CARD_PAYMENT' ||
  (r.ws.type === 'CREDIT_CARD' && r.ws.subType === 'PAYMENT');

function sameValue(a: MappedRow, b: MappedRow): boolean {
  const x = a.row;
  const y = b.row;
  if (x.currency !== y.currency) return false;
  const inKind = x.quantity != null || y.quantity != null;
  return inKind
    ? x.symbol === y.symbol && Number(x.quantity) === Number(y.quantity)
    : Number(x.amount) === Number(y.amount);
}

/**
 * Pairs the two legs of internal transfers within one connection. Legs left
 * unpaired are marked `isExternal` and returned in `unpaired`.
 */
export function detectPairs(
  rows: MappedRow[],
  opts: { accountIdByWs: Map<string, string> },
): { pairs: Array<{ outTag: string; inTag: string }>; unpaired: MappedRow[] } {
  const pairs: Array<{ outTag: string; inTag: string }> = [];
  const used = new Set<string>();
  const link = (out: MappedRow, inn: MappedRow) => {
    pairs.push({ outTag: out.tag, inTag: inn.tag });
    used.add(out.tag).add(inn.tag);
  };

  // FUNDS_CONVERSION: both legs come from one WS row.
  const fx = new Map<string, { out?: MappedRow; inn?: MappedRow }>();
  for (const r of rows) {
    if (r.ws.type !== 'FUNDS_CONVERSION') continue;
    const e = fx.get(r.ws.canonicalId) ?? {};
    if (r.tag.endsWith('#out]')) e.out = r;
    else e.inn = r;
    fx.set(r.ws.canonicalId, e);
  }
  for (const { out, inn } of fx.values()) if (out && inn) link(out, inn);

  const cands = rows.filter(
    (r) =>
      PAIRABLE.has(r.ws.type) &&
      (r.row.activityType === 'TRANSFER_IN' || r.row.activityType === 'TRANSFER_OUT') &&
      opts.accountIdByWs.has(r.ws.accountId),
  );
  const outs = () => cands.filter((r) => r.row.activityType === 'TRANSFER_OUT' && !used.has(r.tag));
  const ins = () => cands.filter((r) => r.row.activityType === 'TRANSFER_IN' && !used.has(r.tag));

  // (a) a shared groupId / externalCanonicalId. WS reuses externalCanonicalId as the row's own id
  // in places, so a key only counts when it joins exactly one OUT and one IN in different accounts.
  const keys = (r: MappedRow) => [
    r.ws.groupId && `g:${r.ws.groupId}`,
    r.ws.externalCanonicalId && `e:${r.ws.externalCanonicalId}`,
  ];
  const byKey = new Map<string, MappedRow[]>();
  for (const r of cands) for (const k of keys(r)) if (k) byKey.set(k, [...(byKey.get(k) ?? []), r]);
  for (const group of byKey.values()) {
    const o = group.filter((r) => r.row.activityType === 'TRANSFER_OUT' && !used.has(r.tag));
    const i = group.filter((r) => r.row.activityType === 'TRANSFER_IN' && !used.has(r.tag));
    if (o.length === 1 && i.length === 1 && o[0].ws.accountId !== i[0].ws.accountId)
      link(o[0], i[0]);
  }

  // (b) cross-matched account ids, or (card payments, which carry neither id) equal value; nearest date first.
  const scored: Array<{ o: MappedRow; i: MappedRow; d: number }> = [];
  for (const o of outs()) {
    for (const i of ins()) {
      if (o.ws.accountId === i.ws.accountId) continue;
      const d = Math.abs(Date.parse(o.ws.occurredAt) - Date.parse(i.ws.occurredAt));
      if (d > WINDOW || !sameValue(o, i)) continue;
      const cross =
        (o.ws.opposingAccountId != null || i.ws.opposingAccountId != null) &&
        (o.ws.opposingAccountId == null || o.ws.opposingAccountId === i.ws.accountId) &&
        (i.ws.opposingAccountId == null || i.ws.opposingAccountId === o.ws.accountId);
      if (cross || (isCardPair(o) && isCardPair(i))) scored.push({ o, i, d });
    }
  }
  scored.sort((x, y) => x.d - y.d);
  for (const { o, i } of scored) if (!used.has(o.tag) && !used.has(i.tag)) link(o, i);

  const unpaired = rows.filter(
    (r) =>
      !used.has(r.tag) &&
      (PAIRABLE.has(r.ws.type) || r.ws.type === 'FUNDS_CONVERSION') &&
      (r.row.activityType === 'TRANSFER_IN' || r.row.activityType === 'TRANSFER_OUT'),
  );
  for (const r of unpaired) r.row.isExternal = true;
  return { pairs, unpaired };
}
