import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fixture from '../__fixtures__/phase0.json';
import {
  fetchAccounts,
  fetchActivities,
  fetchPositions,
  fetchSecurity,
  fetchSplitChildren,
} from './api';
import { ApiChangedError } from './errors';
import { drive, fakeCtx, json } from './test-helpers';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const edges = (...ids: string[]) => ids.map((id) => ({ node: { id } }));
const bodyOf = (req: any) => JSON.parse(req.body);

describe('fetchAccounts', () => {
  it('follows pages and passes the cursor', async () => {
    const pages = [
      {
        identity: {
          accounts: { pageInfo: { hasNextPage: true, endCursor: 'c1' }, edges: edges('a1') },
        },
      },
      { identity: { accounts: { pageInfo: { hasNextPage: false }, edges: edges('a2') } } },
    ];
    const { ctx, request } = fakeCtx(() => json({ data: pages.shift() }));
    const nodes = await drive(fetchAccounts(ctx, 'ws.c.access', 'identity-test0001'));
    expect(nodes.map((n) => n.id)).toEqual(['a1', 'a2']);
    const [first, second] = request.mock.calls.map(([r]: any[]) => bodyOf(r));
    expect(first.variables).toEqual({ identityId: 'identity-test0001', pageSize: 25 });
    expect(first.operationName).toBe('FetchAllAccountFinancials');
    expect(second.variables.cursor).toBe('c1');
  });

  it('throws ApiChangedError when the connection is missing or has no cursor', async () => {
    const a = fakeCtx(() => json({ data: { identity: null } }));
    await expect(drive(fetchAccounts(a.ctx, 'k', 'i'))).rejects.toBeInstanceOf(ApiChangedError);
    const b = fakeCtx(() =>
      json({ data: { identity: { accounts: { pageInfo: { hasNextPage: true }, edges: [] } } } }),
    );
    await expect(drive(fetchAccounts(b.ctx, 'k', 'i'))).rejects.toBeInstanceOf(ApiChangedError);
  });
});

describe('fetchActivities', () => {
  it('pages through the phase0 fixture shape with the documented variables', async () => {
    const page1 = (fixture.activities as any).data.activityFeedItems;
    expect(page1.pageInfo.hasNextPage).toBe(true);
    const pages = [
      { activityFeedItems: page1 },
      { activityFeedItems: { pageInfo: { hasNextPage: false }, edges: [page1.edges[0]] } },
    ];
    const { ctx, request } = fakeCtx(() => json({ data: pages.shift() }));
    const seen: number[] = [];
    const nodes = await drive(
      fetchActivities(ctx, 'ws.c.access', {
        accountIds: ['account-test0001'],
        startDate: '2026-01-01T00:00:00Z',
        onPage: (n) => seen.push(n),
      }),
    );
    expect(nodes).toHaveLength(page1.edges.length + 1);
    expect(nodes[0].canonicalId).toBe('activity-test0001');
    expect(seen).toEqual([1, 2]);
    const [first, second] = request.mock.calls.map(([r]: any[]) => bodyOf(r));
    expect(first.variables).toMatchObject({ first: 50, orderBy: 'OCCURRED_AT_DESC' });
    expect(first.variables.cursor).toBeUndefined();
    expect(first.variables.condition).toMatchObject({
      accountIds: ['account-test0001'],
      startDate: '2026-01-01T00:00:00Z',
    });
    expect(Date.parse(first.variables.condition.endDate)).toBeGreaterThan(Date.now());
    expect(second.variables.cursor).toBe(page1.pageInfo.endCursor);
  });
});

describe('other fetchers', () => {
  it('fetchSecurity and fetchSplitChildren return the node arrays', async () => {
    const sec = fakeCtx(() =>
      json({ data: { security: { id: 'security-test0001', stock: { symbol: 'XYZ' } } } }),
    );
    expect(await drive(fetchSecurity(sec.ctx, 'k', 'security-test0001'))).toMatchObject({
      stock: { symbol: 'XYZ' },
    });
    expect(bodyOf(sec.request.mock.calls[0][0]).variables).toEqual({ id: 'security-test0001' });
    const kids = fakeCtx(() =>
      json({ data: { corporateActionChildActivities: { nodes: [{ quantity: '2' }] } } }),
    );
    expect(await drive(fetchSplitChildren(kids.ctx, 'k', 'activity-test0001'))).toEqual([
      { quantity: '2' },
    ]);
    const none = fakeCtx(() => json({ data: { security: null } }));
    await expect(drive(fetchSecurity(none.ctx, 'k', 's'))).rejects.toBeInstanceOf(ApiChangedError);
  });

  it('fetchPositions pages and filters by accounts', async () => {
    const pos = (hasNextPage: boolean, id: string) => ({
      identity: {
        financials: {
          current: { positions: { pageInfo: { hasNextPage, endCursor: 'c' }, edges: edges(id) } },
        },
      },
    });
    const pages = [pos(true, 'p1'), pos(false, 'p2')];
    const { ctx, request } = fakeCtx(() => json({ data: pages.shift() }));
    const nodes = await drive(fetchPositions(ctx, 'k', 'identity-test0001', ['account-test0001']));
    expect(nodes).toHaveLength(2);
    expect(bodyOf(request.mock.calls[0][0]).variables).toMatchObject({
      identityId: 'identity-test0001',
      accountIds: ['account-test0001'],
      first: 50,
    });
  });
});
