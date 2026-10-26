import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getSecurity } from '../state';
import { fakeCtx } from '../ws/test-helpers';
import { resolveSecurity } from './securities';

const ws = vi.hoisted(() => ({ fetchSecurity: vi.fn() }));
vi.mock('../ws/api', () => ws);

const node = {
  securityType: 'EXCHANGE_TRADED_FUND',
  stock: { symbol: 'VDY', primaryMic: 'XTSE', name: 'Vanguard' },
  fundamentals: { currency: 'CAD' },
};

describe('resolveSecurity', () => {
  beforeEach(() => ws.fetchSecurity.mockReset());

  it('maps the node, caches it and serves the cache', async () => {
    ws.fetchSecurity.mockResolvedValue(node);
    const { ctx } = fakeCtx(() => ({}));
    const want = { symbol: 'VDY', mic: 'XTSE', quoteCcy: 'CAD', kind: 'EQUITY', name: 'Vanguard' };
    expect(await resolveSecurity(ctx, 'k', 'security-test0001')).toEqual(want);
    expect(await resolveSecurity(ctx, 'k', 'security-test0001')).toEqual(want);
    expect(ws.fetchSecurity).toHaveBeenCalledTimes(1);
  });

  it('refetches after 30 days', async () => {
    ws.fetchSecurity.mockResolvedValue(node);
    const { ctx, storage } = fakeCtx(() => ({}));
    await resolveSecurity(ctx, 'k', 'security-test0001');
    const cached = (await getSecurity(ctx, 'security-test0001'))!;
    const stale = (days: number) =>
      storage.set(
        'sec.security-test0001',
        JSON.stringify({
          ...cached,
          fetchedAt: new Date(Date.now() - days * 86_400_000).toISOString(),
        }),
      );
    await stale(29);
    await resolveSecurity(ctx, 'k', 'security-test0001');
    expect(ws.fetchSecurity).toHaveBeenCalledTimes(1);
    await stale(31);
    await resolveSecurity(ctx, 'k', 'security-test0001');
    expect(ws.fetchSecurity).toHaveBeenCalledTimes(2);
  });

  it('returns null without a stock, and remembers that', async () => {
    ws.fetchSecurity.mockResolvedValue({ securityType: 'GIC', stock: null });
    const { ctx } = fakeCtx(() => ({}));
    expect(await resolveSecurity(ctx, 'k', 'security-test0009')).toBeNull();
    expect(await resolveSecurity(ctx, 'k', 'security-test0009')).toBeNull();
    expect(ws.fetchSecurity).toHaveBeenCalledTimes(1);
  });
});
