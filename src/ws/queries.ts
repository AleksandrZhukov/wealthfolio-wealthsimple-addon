// Phase 0 validates these documents: they are guesses at the schema shape,
// selecting only the fields listed in PLAN 2.3.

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
