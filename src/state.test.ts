import { describe, expect, it } from 'vitest';
import {
  clearStaleAccessSecrets,
  deleteConnectionState,
  getConnections,
  getCursor,
  getPending,
  getRun,
  getSecret,
  setAccounts,
  setConnections,
  setCursor,
  setPending,
  setRun,
  setSecret,
  setSecurity,
  updateConnection,
  type Connection,
} from './state';
import { memory } from './ws/test-helpers';

const A = 'a0000000-0000-4000-8000-000000000001';
const B = 'b0000000-0000-4000-8000-000000000002';
const mk = (id: string): Connection => ({
  id,
  name: id,
  email: 'user@example.com',
  identityId: 'identity-test0001',
  syncFrom: '2025-01-01',
  status: 'ok',
});
const ctx = () => {
  const storage = memory();
  const secrets = memory();
  return { ctx: { api: { storage, secrets } } as any, storage, secrets };
};

describe('state', () => {
  it('round-trips typed values under the documented keys', async () => {
    const s = ctx();
    await setConnections(s.ctx, [mk(A)]);
    await setCursor(s.ctx, A, 'account-test0001', { lastOccurredAt: '2026-01-01T00:00:00Z' });
    await setPending(s.ctx, A, [
      {
        canonicalId: 'activity-test0001',
        wsAccountId: 'account-test0001',
        occurredAt: '2026-01-01T00:00:00Z',
        reason: 'x',
      },
    ]);
    await setRun(s.ctx, A, {
      startedAt: '',
      finishedAt: '',
      accounts: [],
      transfersLinked: 0,
      skippedAccounts: [],
      unpaired: [],
      unpairedTotal: 0,
      changedUpstream: [],
      changedUpstreamTotal: 0,
      positionDiffs: [],
    });
    await setSecurity(s.ctx, 'security-test0001', {
      symbol: 'XYZ',
      mic: 'XTSE',
      ccy: 'CAD',
      kind: 'EQUITY',
      name: 'Xyz',
      fetchedAt: '',
    });
    await setSecret(s.ctx, A, 'refresh', 'rt');
    expect([...s.storage.m.keys()].sort()).toEqual([
      'connections',
      `cursor.${A}.account-test0001`,
      `pending.${A}`,
      `run.${A}.last`,
      'sec.security-test0001',
    ]);
    expect([...s.secrets.m.keys()]).toEqual([`ws.${A}.refresh`]);
    expect(await getCursor(s.ctx, A, 'account-test0001')).toEqual({
      lastOccurredAt: '2026-01-01T00:00:00Z',
    });
    expect(await getPending(s.ctx, B)).toEqual([]);
    expect(await getSecret(s.ctx, B, 'refresh')).toBeNull();
  });

  it('concurrent updateConnection calls do not lose updates', async () => {
    const s = ctx();
    await setConnections(s.ctx, [mk(A), mk(B)]);
    await Promise.all([
      updateConnection(s.ctx, A, { status: 'syncing' }),
      updateConnection(s.ctx, B, { status: 'error', lastError: 'x' }),
    ]);
    expect((await getConnections(s.ctx)).map((c) => c.status)).toEqual(['syncing', 'error']);
  });

  it('deleteConnectionState removes every key of one connection and leaves the other', async () => {
    const s = ctx();
    await setConnections(s.ctx, [mk(A), mk(B)]);
    for (const id of [A, B]) {
      await setAccounts(s.ctx, id, [
        { wsAccountId: 'account-test0001', wsType: 'x', enabled: true },
        { wsAccountId: 'account-test0002', wsType: 'x', enabled: false },
      ]);
      await setCursor(s.ctx, id, 'account-test0001', { lastOccurredAt: '' });
      await setCursor(s.ctx, id, 'account-test0002', { lastOccurredAt: '' });
      await setPending(s.ctx, id, []);
      await setRun(s.ctx, id, {
        startedAt: '',
        finishedAt: '',
        accounts: [],
        transfersLinked: 0,
        skippedAccounts: [],
        unpaired: [],
        unpairedTotal: 0,
        changedUpstream: [],
        changedUpstreamTotal: 0,
        positionDiffs: [],
      });
      for (const k of ['refresh', 'access', 'otpclaim', 'device'] as const)
        await setSecret(s.ctx, id, k, 'v');
    }
    await setSecurity(s.ctx, 'security-test0001', {
      symbol: null,
      mic: null,
      ccy: null,
      kind: 'x',
      name: null,
      fetchedAt: '',
    });
    await deleteConnectionState(s.ctx, A);
    expect(
      [...s.storage.m.keys(), ...s.secrets.m.keys()].filter(
        (k) => k.includes(A) && k !== 'connections',
      ),
    ).toEqual([]);
    expect((await getConnections(s.ctx)).map((c) => c.id)).toEqual([B]);
    expect(s.storage.m.has(`cursor.${B}.account-test0002`)).toBe(true);
    expect(s.secrets.m.size).toBe(4);
    expect(s.storage.m.has('sec.security-test0001')).toBe(true);
    expect(await getRun(s.ctx, A)).toBeNull();
  });

  it('clearStaleAccessSecrets deletes only access secrets', async () => {
    const s = ctx();
    for (const id of [A, B]) {
      await setSecret(s.ctx, id, 'access', 'stale');
      await setSecret(s.ctx, id, 'refresh', 'rt');
    }
    await clearStaleAccessSecrets(s.ctx, [mk(A), mk(B)]);
    expect([...s.secrets.m.keys()].sort()).toEqual([`ws.${A}.refresh`, `ws.${B}.refresh`]);
  });
});
