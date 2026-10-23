import { vi } from 'vitest';

export interface FakeRes {
  status?: number;
  headers?: Record<string, string>;
  body?: string;
}
export const json = (obj: unknown, status = 200, headers: Record<string, string> = {}): FakeRes => ({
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
  const request = vi.fn(async (req: any) => ({ status: 200, headers: {}, body: '{}', ...(await handler(req)) }));
  return { ctx: { api: { network: { request }, secrets, storage } } as any, request, secrets, storage };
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
