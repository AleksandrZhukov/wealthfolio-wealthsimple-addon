import { expect, it } from 'vitest';
import { createAnonymizer } from './anonymize';

it('anonymizes ids, emails, tokens and names consistently', () => {
  const anon = createAnonymizer();
  const accounts = anon({
    data: {
      identity: {
        id: 'identity-AbC123',
        accounts: {
          edges: [
            {
              node: {
                id: 'ca-real-9',
                nickname: 'My TFSA',
                currency: 'CAD',
                accountOwners: [{ identityId: 'identity-AbC123' }],
              },
            },
          ],
        },
      },
    },
  }) as any;
  const activities = anon({
    data: {
      activityFeedItems: {
        pageInfo: { endCursor: 'cur-xyz' },
        edges: [
          {
            node: {
              canonicalId: 'act-1',
              accountId: 'ca-real-9',
              opposingAccountId: 'ca-other',
              groupId: 'grp-1',
              amount: '12.34',
              assetQuantity: '162',
              spendMerchant: 'Joe Coffee',
              eTransferName: 'a@b.co token eyJhbGciOi.abc.def',
              note: 'mail me at someone@real.com',
            },
          },
        ],
      },
    },
  }) as any;

  const text = JSON.stringify({ accounts, activities });
  expect(text).not.toMatch(/eyJ/);
  expect(text).not.toMatch(/@(?!example\.com)/);
  expect(text).not.toContain('Joe Coffee');
  expect(text).not.toContain('My TFSA');
  expect(text).not.toContain('12.34');

  const ids = [...text.matchAll(/"([a-z-]+-test\d{4})"/g)].map((m) => m[1]);
  expect(ids.length).toBeGreaterThanOrEqual(7);
  for (const id of ids) expect(id).toMatch(/^[a-z-]+-test\d{4}$/);

  const node = activities.data.activityFeedItems.edges[0].node;
  expect(node.amount).toMatch(/^\d+\.\d{2}$/);
  expect(node.assetQuantity).toMatch(/^\d+$/);
  expect(anon({ amount: '12.34' })).toEqual({ amount: node.amount });
  expect(node.accountId).toBe(accounts.data.identity.accounts.edges[0].node.id);
  expect(accounts.data.identity.accounts.edges[0].node.nickname).toBe('Account 1');
  expect(accounts.data.identity.accounts.edges[0].node.accountOwners[0].identityId).toBe(
    accounts.data.identity.id,
  );
});
