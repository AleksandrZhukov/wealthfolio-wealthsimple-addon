// Source fields on ActivityImport exist only on a patched host (see docs/PLAN.md 1.3.1).
// Unpatched hosts ignore unknown fields, so sending them is always safe.
import '@wealthfolio/addon-sdk';

declare module '@wealthfolio/addon-sdk' {
  interface ActivityImport {
    sourceSystem?: string;
    sourceRecordId?: string;
    sourceGroupId?: string;
  }
}
