// Written from scratch (never copied from a GPL source), selecting only the fields in PLAN 2.3.
// Accounts and activities are validated against real responses (Phase 0); security, split
// children and positions are not yet: confirm them in the Phase 1 e2e.

export const FETCH_ALL_ACCOUNT_FINANCIALS = `
query FetchAllAccountFinancials($identityId: ID!, $pageSize: Int = 25, $cursor: String) {
  identity(id: $identityId) {
    id
    accounts(first: $pageSize, after: $cursor) {
      pageInfo { hasNextPage endCursor }
      edges {
        node {
          id
          status
          unifiedAccountType
          type
          nickname
          currency
          supportedCurrencies
          createdAt
          accountOwnerConfiguration
          accountFeatures { name }
          accountOwners { identityId }
          custodianAccounts { id branch status }
        }
      }
    }
  }
}`;

export const FETCH_ACTIVITY_FEED_ITEMS = `
query FetchActivityFeedItems($first: Int, $cursor: Cursor, $condition: ActivityCondition, $orderBy: [ActivitiesOrderBy!] = OCCURRED_AT_DESC) {
  activityFeedItems(first: $first, after: $cursor, condition: $condition, orderBy: $orderBy) {
    pageInfo { hasNextPage endCursor }
    edges {
      node {
        canonicalId
        accountId
        type
        subType
        status
        unifiedStatus
        occurredAt
        amount
        amountSign
        currency
        assetSymbol
        assetQuantity
        securityId
        fees
        fxRate
        counterPartyCurrency
        counterPartyCurrencyAmount
        opposingAccountId
        groupId
        externalCanonicalId
        withholdingTaxAmount
        spendMerchant
        eTransferName
        aftOriginatorName
        billPayCompanyName
        institutionName
        contractType
      }
    }
  }
}`;

export const FETCH_SECURITY_MARKET_DATA = `
query FetchSecurityMarketData($id: ID!) {
  security(id: $id) {
    id
    securityType
    stock { symbol name primaryExchange primaryMic }
    fundamentals { currency }
  }
}`;

export const FETCH_CORPORATE_ACTION_CHILD_ACTIVITIES = `
query FetchCorporateActionChildActivities($activityCanonicalId: String!) {
  corporateActionChildActivities(condition: { activityCanonicalId: $activityCanonicalId }) {
    nodes {
      entitlementType
      quantity
      assetSymbol
    }
  }
}`;

export const FETCH_IDENTITY_POSITIONS = `
query FetchIdentityPositions($identityId: ID!, $currency: Currency!, $accountIds: [String!], $first: Int, $cursor: String) {
  identity(id: $identityId) {
    id
    financials(filter: { accounts: $accountIds }) {
      current(currency: $currency) {
        positions(first: $first, after: $cursor) {
          pageInfo { hasNextPage endCursor }
          edges {
            node {
              quantity
              security { id currency stock { symbol primaryMic } }
              accounts { id }
            }
          }
        }
      }
    }
  }
}`;
