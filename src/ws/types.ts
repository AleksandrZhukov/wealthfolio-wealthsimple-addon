// Only the fields the addon reads. Enumerations are unions with a `string`
// fallback because WS adds values without notice.
type Open<T extends string> = T | (string & {});

export type WsAccountStatus = Open<'open' | 'closed'>;
export type WsUnifiedStatus = Open<'COMPLETED' | 'PENDING'>;

export interface WsAccount {
  id: string;
  status: WsAccountStatus;
  unifiedAccountType: string;
  type?: string | null;
  nickname?: string | null;
  currency: string;
  supportedCurrencies?: string[] | null;
  createdAt?: string | null;
  accountOwnerConfiguration?: string | null;
  accountFeatures?: Array<{ name: string }> | null;
  accountOwners?: Array<{ identityId: string }> | null;
  custodianAccounts?: Array<{ id: string; branch?: string | null; status?: string | null }> | null;
}

export interface WsActivity {
  canonicalId: string;
  accountId: string;
  type: string;
  subType?: string | null;
  occurredAt: string;
  status?: string | null;
  unifiedStatus?: WsUnifiedStatus | null;
  amount?: string | null;
  amountSign?: Open<'positive' | 'negative'> | null;
  currency?: string | null;
  assetSymbol?: string | null;
  assetQuantity?: string | null;
  securityId?: string | null;
  fees?: string | null;
  fxRate?: string | null;
  counterPartyCurrency?: string | null;
  counterPartyCurrencyAmount?: string | null;
  opposingAccountId?: string | null;
  groupId?: string | null;
  externalCanonicalId?: string | null;
  withholdingTaxAmount?: string | null;
  spendMerchant?: string | null;
  eTransferName?: string | null;
  aftOriginatorName?: string | null;
  billPayCompanyName?: string | null;
  institutionName?: string | null;
  contractType?: string | null;
}

export interface WsSecurity {
  id?: string;
  securityType?: string | null;
  stock?: {
    symbol: string;
    name?: string | null;
    primaryExchange?: string | null;
    primaryMic?: string | null;
  } | null;
  fundamentals?: { currency?: string | null } | null;
}

export interface WsSplitChild {
  entitlementType?: string | null;
  quantity?: string | null;
  assetSymbol?: string | null;
}

export interface WsPosition {
  quantity: string;
  security: {
    id: string;
    currency?: string | null;
    stock?: { symbol: string; primaryMic?: string | null } | null;
  };
  accounts?: Array<{ id: string }> | null;
}
