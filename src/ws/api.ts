import { gql, type Ctx } from './client';
import { ApiChangedError } from './errors';
import {
  FETCH_ACTIVITY_FEED_ITEMS,
  FETCH_ALL_ACCOUNT_FINANCIALS,
  FETCH_CORPORATE_ACTION_CHILD_ACTIVITIES,
  FETCH_IDENTITY_POSITIONS,
  FETCH_SECURITY_MARKET_DATA,
} from './queries';

// Raw GraphQL nodes; the mappers define the fields they read.
export type WsNode = Record<string, unknown>;

interface Connection {
  edges?: { node: WsNode }[];
  pageInfo?: { hasNextPage?: boolean; endCursor?: string };
}

async function pages(
  ctx: Ctx,
  access: string,
  op: string,
  query: string,
  vars: Record<string, unknown>,
  pick: (data: any) => Connection | undefined,
  onPage?: (n: number, rows: number) => void,
): Promise<WsNode[]> {
  const out: WsNode[] = [];
  let cursor: string | undefined;
  for (let n = 1; ; n++) {
    const conn = pick(await gql(ctx, access, op, query, cursor ? { ...vars, cursor } : vars));
    if (!conn || !Array.isArray(conn.edges)) throw new ApiChangedError();
    out.push(...conn.edges.map((e) => e.node));
    onPage?.(n, out.length);
    if (!conn.pageInfo?.hasNextPage) return out;
    // Without a cursor the next request would repeat this page forever.
    if (!conn.pageInfo.endCursor) throw new ApiChangedError();
    cursor = conn.pageInfo.endCursor;
  }
}

export const fetchAccounts = (ctx: Ctx, access: string, identityId: string) =>
  pages(
    ctx,
    access,
    'FetchAllAccountFinancials',
    FETCH_ALL_ACCOUNT_FINANCIALS,
    { identityId, pageSize: 25 },
    (d) => d.identity?.accounts,
  );

export function fetchActivities(
  ctx: Ctx,
  access: string,
  a: {
    accountIds: string[];
    startDate: string;
    endDate?: string;
    onPage?: (n: number, rows: number) => void;
  },
) {
  // Tomorrow, so rows from today are not cut off near a timezone boundary.
  const endDate = a.endDate ?? new Date(Date.now() + 86_400_000).toISOString();
  return pages(
    ctx,
    access,
    'FetchActivityFeedItems',
    FETCH_ACTIVITY_FEED_ITEMS,
    {
      first: 50,
      orderBy: 'OCCURRED_AT_DESC',
      condition: { accountIds: a.accountIds, startDate: a.startDate, endDate },
    },
    (d) => d.activityFeedItems,
    a.onPage,
  );
}

export async function fetchSecurity(ctx: Ctx, access: string, securityId: string): Promise<WsNode> {
  const node = (
    await gql(ctx, access, 'FetchSecurityMarketData', FETCH_SECURITY_MARKET_DATA, {
      id: securityId,
    })
  ).security;
  if (!node) throw new ApiChangedError();
  return node;
}

export async function fetchSplitChildren(
  ctx: Ctx,
  access: string,
  activityCanonicalId: string,
): Promise<WsNode[]> {
  const data = await gql(
    ctx,
    access,
    'FetchCorporateActionChildActivities',
    FETCH_CORPORATE_ACTION_CHILD_ACTIVITIES,
    {
      activityCanonicalId,
    },
  );
  const nodes = data.corporateActionChildActivities?.nodes;
  if (!Array.isArray(nodes)) throw new ApiChangedError();
  return nodes;
}

export const fetchPositions = (
  ctx: Ctx,
  access: string,
  identityId: string,
  accountIds: string[],
) =>
  pages(
    ctx,
    access,
    'FetchIdentityPositions',
    FETCH_IDENTITY_POSITIONS,
    // Quantities do not depend on the valuation currency; CAD is only required by the schema.
    { identityId, currency: 'CAD', accountIds, first: 50 },
    (d) => d.identity?.financials?.current?.positions,
  );
