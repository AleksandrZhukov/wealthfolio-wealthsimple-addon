import { getAccounts, getConnections, getRun, setRun } from '../state';
import { fetchPositions } from '../ws/api';
import { withSession } from '../ws/session';
import type { WsPosition } from '../ws/types';
import type { SyncCtx } from './run-sync';

const EPS = 1e-6;

/**
 * Compares WS positions with the WF holdings of the connection's accounts, summed per symbol, and
 * stores the differences in the last run report. Crypto is left out: WS has no ticker for it.
 */
export async function reconcile(ctx: SyncCtx, connId: string): Promise<void> {
  const conn = (await getConnections(ctx)).find((c) => c.id === connId);
  const report = await getRun(ctx, connId);
  if (!conn || !report) return;
  const accounts = (await getAccounts(ctx, connId)).filter((a) => a.enabled && a.wfAccountId);
  if (accounts.length === 0) return;

  const positions = (await withSession(ctx, connId, (access) =>
    fetchPositions(
      ctx,
      access,
      conn.identityId,
      accounts.map((a) => a.wsAccountId),
    ),
  )) as unknown as WsPosition[];

  const ws = new Map<string, number>();
  for (const p of positions) {
    const sym = p.security.stock?.symbol;
    if (sym) ws.set(sym, (ws.get(sym) ?? 0) + Number(p.quantity));
  }
  const wf = new Map<string, number>();
  for (const a of accounts) {
    for (const h of await ctx.api.portfolio.getHoldings(a.wfAccountId!)) {
      if (h.holdingType === 'security' && h.instrument && !h.instrument.symbol.includes('-')) {
        wf.set(h.instrument.symbol, (wf.get(h.instrument.symbol) ?? 0) + h.quantity);
      }
    }
  }
  const diffs: { symbol: string; ws: string; wf: string }[] = [];
  for (const sym of new Set([...ws.keys(), ...wf.keys()])) {
    const a = ws.get(sym) ?? 0;
    const b = wf.get(sym) ?? 0;
    if (Math.abs(a - b) > EPS) diffs.push({ symbol: sym, ws: String(a), wf: String(b) });
  }
  await setRun(ctx, connId, { ...report, positionDiffs: diffs.slice(0, 50) });
}
