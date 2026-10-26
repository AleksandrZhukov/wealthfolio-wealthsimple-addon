import { getSecurity, setSecurity, type StateCtx } from '../state';
import { fetchSecurity } from '../ws/api';
import type { Ctx } from '../ws/client';
import type { WsSecurity } from '../ws/types';
import type { ResolvedSecurity } from './map-activity';

const TTL_MS = 30 * 86_400_000;

const kindOf = (securityType?: string | null): ResolvedSecurity['kind'] =>
  /CRYPTO/i.test(securityType ?? '')
    ? 'CRYPTO'
    : /CURRENCY|CASH/i.test(securityType ?? '')
      ? 'CASH'
      : 'EQUITY';

/** A cached security without `stock` (symbol null) stays cached too, so GICs and bonds are not refetched on every sync. */
export async function resolveSecurity(
  ctx: Ctx & StateCtx,
  access: string,
  securityId: string,
): Promise<ResolvedSecurity | null> {
  let info = await getSecurity(ctx, securityId);
  if (!info || Date.now() - Date.parse(info.fetchedAt) >= TTL_MS) {
    const n = (await fetchSecurity(ctx, access, securityId)) as WsSecurity;
    info = {
      symbol: n.stock?.symbol ?? null,
      mic: n.stock?.primaryMic ?? null,
      ccy: n.fundamentals?.currency ?? null,
      kind: kindOf(n.securityType),
      name: n.stock?.name ?? null,
      fetchedAt: new Date().toISOString(),
    };
    await setSecurity(ctx, securityId, info);
  }
  if (!info.symbol) return null;
  return {
    symbol: info.symbol,
    mic: info.mic ?? undefined,
    quoteCcy: info.ccy ?? undefined,
    kind: info.kind as ResolvedSecurity['kind'],
    name: info.name ?? undefined,
  };
}
