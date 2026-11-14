import { vi } from 'vitest';

export interface FakeRes {
  status?: number;
  headers?: Record<string, string>;
  body?: string;
}
export const json = (
  obj: unknown,
  status = 200,
  headers: Record<string, string> = {},
): FakeRes => ({
  status,
  headers: { 'content-type': 'application/json', ...headers },
  body: JSON.stringify(obj),
});

export function memory() {
  const m = new Map<string, string>();
  return {
    m,
    get: async (k: string) => m.get(k) ?? null,
    set: async (k: string, v: string) => void m.set(k, v),
    delete: async (k: string) => void m.delete(k),
  };
}

// In-memory network/secrets/storage; `handler` answers every brokered request.
export function fakeCtx(handler: (req: any) => FakeRes | Promise<FakeRes>) {
  const secrets = memory();
  const storage = memory();
  const request = vi.fn(async (req: any) => ({
    status: 200,
    headers: {},
    body: '{}',
    ...(await handler(req)),
  }));
  return {
    ctx: { api: { network: { request }, secrets, storage } } as any,
    request,
    secrets,
    storage,
  };
}

// Runs a promise to completion under fake timers, without leaving a rejection unhandled.
export async function drive<T>(p: Promise<T>): Promise<T> {
  let out: { v: T } | { e: unknown } | undefined;
  p.then(
    (v) => (out = { v }),
    (e) => (out = { e }),
  );
  while (!out) await vi.advanceTimersByTimeAsync(500);
  if ('e' in out) throw out.e;
  return out.v;
}

// In-memory stand-ins for the host's accounts / activities / portfolio APIs.
export function fakeHost(
  opts: {
    accounts?: any[];
    invalid?: (row: any) => string | undefined;
    spendingEnabled?: boolean;
  } = {},
) {
  const accounts: any[] = [...(opts.accounts ?? [])];
  const stored: any[] = [];
  const links = new Map<string, string>(); // outId -> inId
  let n = 0;
  const pairOf = (id: string) => {
    const find = (x: string) => stored.find((a) => a.id === x);
    const out = links.has(id) ? id : [...links].find(([, i]) => i === id)?.[0];
    return out ? { transferOut: find(out), transferIn: find(links.get(out)!) } : null;
  };
  const spendingAccountIds: string[] = [];
  const host = {
    spending: {
      isEnabled: vi.fn(async () => opts.spendingEnabled ?? true),
      getSettings: vi.fn(async () => ({
        enabled: true,
        accountIds: [...spendingAccountIds],
        excludedCategoryIds: [],
      })),
      updateSettings: vi.fn(async (u: { accountIds: string[] }) => {
        spendingAccountIds.splice(0, spendingAccountIds.length, ...u.accountIds);
        return { enabled: true, accountIds: [...spendingAccountIds], excludedCategoryIds: [] };
      }),
    },
    accounts: {
      getAll: vi.fn(async () => accounts),
      create: vi.fn(async (a: any) => {
        const acc = { id: `wf-${++n}`, ...a };
        accounts.push(acc);
        return acc;
      }),
    },
    activities: {
      getAll: vi.fn(async (accountId?: string) =>
        stored.filter((a) => !accountId || a.accountId === accountId),
      ),
      checkImport: vi.fn(async (rows: any[]) =>
        rows.map((r) => {
          const e = opts.invalid?.(r);
          return e ? { ...r, isValid: false, errors: { symbol: [e] } } : r;
        }),
      ),
      import: vi.fn(async (rows: any[]) => {
        // Like the host, store the add-on's ID behind its namespace and default the source to CSV.
        for (const r of rows)
          stored.push({
            ...r,
            sourceSystem: 'CSV',
            sourceRecordId: r.sourceRecordId ? `addon:wealthsimple-sync:${r.sourceRecordId}` : null,
            id: `act-${++n}`,
            amount: r.amount ?? null,
            quantity: r.quantity ?? null,
          });
        return {
          activities: rows,
          importRunId: 'run',
          summary: {
            total: rows.length,
            imported: rows.length,
            skipped: 0,
            duplicates: 0,
            success: true,
          },
        };
      }),
      saveMany: vi.fn(async (req: { updates?: any[] }) => {
        const updated = (req.updates ?? []).map((u) => {
          const a = stored.find((x) => x.id === u.id)!;
          a.date = u.activityDate;
          a.comment = u.comment;
          return a;
        });
        return { created: [], updated, deleted: [], createdMappings: [], errors: [] };
      }),
      getTransferPair: vi.fn(async (id: string) => pairOf(id)),
      linkTransfer: vi.fn(async (a: string, b: string) => {
        const [o, i] =
          stored.find((x) => x.id === a)?.activityType === 'TRANSFER_OUT' ? [a, b] : [b, a];
        links.set(o, i);
        return [] as any;
      }),
      unlinkTransfer: vi.fn(async (a: string, b: string) => {
        links.delete(a);
        links.delete(b);
        return [] as any;
      }),
    },
    portfolio: { getHoldings: vi.fn(async (_id: string): Promise<any[]> => []) },
  };
  return { host, wfAccounts: accounts, stored, links };
}
