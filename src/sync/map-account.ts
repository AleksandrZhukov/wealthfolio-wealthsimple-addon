import type { AccountType } from '@wealthfolio/addon-sdk';
import type { WsAccount } from '../ws/types';

export interface AccountSpec {
  name: string;
  group: string;
  currency: string;
  accountType: AccountType;
  trackingMode: 'TRANSACTIONS';
  accountNumber: string;
  isActive: boolean;
}

const LABELS: Record<string, string> = {
  TFSA: 'TFSA',
  RRSP: 'RRSP',
  SPOUSAL_RRSP: 'Spousal RRSP',
  FHSA: 'FHSA',
  RRIF: 'RRIF',
  SPOUSAL_RRIF: 'Spousal RRIF',
  LIRA: 'LIRA',
  NON_REGISTERED: 'Non-registered',
  JOINT_NON_REGISTERED: 'Joint non-registered',
  NON_REGISTERED_MARGIN: 'Margin',
  JOINT: 'Joint',
  PORTFOLIO_NON_REGISTERED: 'Non-registered',
  CRYPTO: 'Crypto',
  CASH: 'Cash',
  CREDIT_CARD: 'Credit card',
};

const sentence = (s: string) => {
  const t = s.toLowerCase().replace(/_/g, ' ');
  return t[0].toUpperCase() + t.slice(1);
};
const labelOf = (rest: string) => LABELS[rest] ?? sentence(rest);

function classify(t: string): { accountType: AccountType; label: string } | null {
  if (t === 'CASH' || t === 'CREDIT_CARD') {
    return { accountType: t, label: labelOf(t) };
  }
  if (t === 'SELF_DIRECTED_CRYPTO') return { accountType: 'CRYPTOCURRENCY', label: 'Crypto' };
  if (t.startsWith('SELF_DIRECTED_')) {
    return { accountType: 'SECURITIES', label: labelOf(t.slice(14)) };
  }
  if (t.startsWith('HISA_')) return { accountType: 'CASH', label: `HISA ${labelOf(t.slice(5))}` };
  if (t.startsWith('MANAGED_') && !/PRIVATE|FIXED_INCOME/.test(t)) {
    return { accountType: 'SECURITIES', label: `Managed ${labelOf(t.slice(8))}` };
  }
  return null;
}

export function mapAccount(
  ws: WsAccount,
  connectionName: string,
  takenNames: Set<string>,
): AccountSpec | { unsupported: string } {
  const c = classify(ws.unifiedAccountType);
  if (!c) return { unsupported: ws.unifiedAccountType };

  const nick = ws.nickname?.trim();
  // WS fills nicknames with "Account N" or the type name when the user set none.
  const generic =
    !nick || /^account \d+$/i.test(nick) || nick.toLowerCase() === c.label.toLowerCase();
  let name = `${connectionName} - ${generic ? c.label : nick}`;
  if (takenNames.has(name)) name += ` ·${ws.id.slice(-4)}`;

  return {
    name,
    group: connectionName,
    currency: ws.currency,
    accountType: c.accountType,
    trackingMode: 'TRANSACTIONS',
    accountNumber: ws.id,
    isActive: ws.status === 'open',
  };
}
