import type { AddonContext } from '@wealthfolio/addon-sdk';
import { getAccounts, getConnections, setAccounts, type Connection, type SelectedAccount } from '../state';
import type { WsAccount } from '../ws/types';
import { mapAccount } from './map-account';

type AccountsCtx = { api: Pick<AddonContext['api'], 'accounts' | 'storage' | 'secrets'> };
export interface SkippedAccount {
  wsAccountId: string;
  reason: string;
}

/**
 * Finds or creates the WF account of every WS account in `withRows` and stores the id in the
 * connection's selection. Accounts that cannot be used are pushed to `skipped`.
 */
export async function ensureWfAccounts(
  ctx: AccountsCtx,
  connection: Connection,
  selected: SelectedAccount[],
  wsAccounts: WsAccount[],
  withRows: Set<string>,
  skipped: SkippedAccount[] = [],
): Promise<Map<string, string>> {
  const existing = [...(await ctx.api.accounts.getAll())];
  const taken = new Set(existing.map((a) => a.name));
  const others = await Promise.all(
    (await getConnections(ctx)).filter((c) => c.id !== connection.id).map(async (c) => ({ c, sel: await getAccounts(ctx, c.id) })),
  );
  const ownerOf = (wfId: string) => others.find((o) => o.sel.some((a) => a.wfAccountId === wfId))?.c.name;

  const ids = new Map<string, string>();
  for (const sel of selected) {
    if (!withRows.has(sel.wsAccountId)) continue;
    const ws = wsAccounts.find((a) => a.id === sel.wsAccountId);
    if (!ws) continue;

    let wf = sel.wfAccountId ? existing.find((a) => a.id === sel.wfAccountId) : undefined;
    if (!wf) {
      wf = existing.find((a) => a.accountNumber === ws.id);
      const owner = wf && ownerOf(wf.id);
      if (owner) {
        skipped.push({ wsAccountId: ws.id, reason: `Synced by ${owner}` });
        continue;
      }
    }
    if (!wf) {
      const spec = mapAccount(ws, connection.name, new Set());
      if ('unsupported' in spec) {
        skipped.push({ wsAccountId: ws.id, reason: `Not supported yet: ${spec.unsupported}` });
        continue;
      }
      // A same-named account that carries another account number belongs to a different WS account.
      wf = existing.find((a) => a.name === spec.name && !a.accountNumber);
      if (!wf) {
        const final = mapAccount(ws, connection.name, taken) as Exclude<ReturnType<typeof mapAccount>, { unsupported: string }>;
        wf = await ctx.api.accounts.create({ ...final, isDefault: false });
        taken.add(final.name);
        existing.push(wf);
      }
    }
    ids.set(ws.id, wf.id);
  }

  const changed = selected.some((s) => ids.has(s.wsAccountId) && s.wfAccountId !== ids.get(s.wsAccountId));
  if (changed) {
    await setAccounts(ctx, connection.id, selected.map((s) => ({ ...s, wfAccountId: ids.get(s.wsAccountId) ?? s.wfAccountId })));
  }
  return ids;
}
