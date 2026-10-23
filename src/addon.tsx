import type { AddonContext } from '@wealthfolio/addon-sdk';
import DiagnosticsPage from './ui/DiagnosticsPage';

// Only the Diagnostics page exists in Phase 0, so a production build registers
// nothing. Both operands are replaced by vite at build time, which lets rollup
// drop DiagnosticsPage (a test greps dist/ for it).
const DIAG = import.meta.env.DEV || import.meta.env.VITE_WS_DIAG === '1';

// The manifest has no `contributes.routes`, so the host boots this addon at
// startup ("pinned", apps/frontend/src/addons/addons-core.ts:238-241). Declarative
// `contributes.links.sidebar` entries must reference a route declared in
// `contributes.routes` (packages/addon-sdk/src/manifest.ts:33-42), and declaring
// routes would make the boot lazy. So the sidebar item and route are registered
// imperatively here. The path must live under /addons/<id>
// (isAddonRouteNamespaceAllowed, addons-runtime-context.ts:242).
export function enable(ctx: AddonContext) {
  if (!DIAG) return;
  // ctx.api returns a fresh Proxy on every access; capture it once.
  const api = ctx.api;
  const path = '/addons/wealthsimple-sync';
  ctx.router.add({
    id: 'diagnostics',
    path,
    component: () => <DiagnosticsPage ctx={{ api }} />,
  });
  const item = ctx.sidebar.addItem({
    id: 'wealthsimple-sync',
    label: 'Wealthsimple Sync',
    icon: 'wrench',
    route: path,
    order: 150,
  });
  ctx.onDisable(() => item.remove());
}

export default enable;
