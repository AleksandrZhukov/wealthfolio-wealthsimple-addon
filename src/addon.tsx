import type { AddonContext } from '@wealthfolio/addon-sdk';
import { startScheduler } from './scheduler';
import { SIDEBAR_ICON } from './sidebar-icon';
import { clearStaleAccessSecrets, getConnections, getSettings, updateConnection } from './state';
import { reconcile } from './sync/reconcile';
import { reconcilePending, syncAll } from './sync/run-sync';
import { syncAllLock } from './ws/session';
import DiagnosticsPage from './ui/DiagnosticsPage';
import App from './ui/App';

// Both operands are replaced by vite at build time, which lets rollup drop
// DiagnosticsPage from production bundles (a test greps dist/ for it).
const DIAG = import.meta.env.DEV || import.meta.env.VITE_WS_DIAG === '1';

const PATH = '/addons/wealthsimple-sync';

// The manifest has no `contributes.routes`, so the host boots this addon at
// startup ("pinned", apps/frontend/src/addons/addons-core.ts:238-241). Declarative
// `contributes.links.sidebar` entries must reference a route declared in
// `contributes.routes` (packages/addon-sdk/src/manifest.ts:33-42), and declaring
// routes would make the boot lazy. So the sidebar item and route are registered
// imperatively here. The path must live under /addons/<id>
// (isAddonRouteNamespaceAllowed, addons-runtime-context.ts:242).
export async function enable(ctx: AddonContext) {
  // ctx.api returns a fresh Proxy on every access; capture it once.
  const api = ctx.api;
  const sctx = { api };

  const connections = await getConnections(sctx);
  await clearStaleAccessSecrets(sctx, connections);
  // A run killed with the iframe leaves `syncing` behind.
  for (const c of connections)
    if (c.status === 'syncing') await updateConnection(sctx, c.id, { status: 'ok' });

  ctx.router.add({ id: 'main', path: PATH, component: () => <App ctx={sctx} /> });
  if (DIAG) {
    ctx.router.add({
      id: 'diagnostics',
      path: `${PATH}/diagnostics`,
      component: () => <DiagnosticsPage ctx={sctx} />,
    });
  }
  const item = ctx.sidebar.addItem({
    id: 'wealthsimple-sync',
    label: 'Wealthsimple Sync',
    icon: SIDEBAR_ICON,
    route: PATH,
    order: 150,
  });

  const stop = startScheduler({
    intervalHours: async () => (await getSettings(sctx)).syncIntervalHours,
    getLastSyncAt: async () => {
      const all = await getConnections(sctx);
      if (all.length === 0) return new Date().toISOString();
      if (all.some((c) => !c.lastSyncAt)) return undefined;
      return all.map((c) => c.lastSyncAt!).sort()[0];
    },
    onDue: () => {
      if (!syncAllLock.isLocked()) void syncAll(sctx);
    },
  });

  let unlisten: (() => void) | undefined;
  let disabled = false;
  void api.events.portfolio
    .onUpdateComplete(() => {
      for (const id of [...reconcilePending]) {
        reconcilePending.delete(id);
        reconcile(sctx, id).catch((e) =>
          api.logger.error(`Position check failed: ${e instanceof Error ? e.message : e}`),
        );
      }
    })
    .then((u) => (disabled ? u() : (unlisten = u)));

  ctx.onDisable(() => {
    disabled = true;
    stop();
    unlisten?.();
    item.remove();
  });
}

export default enable;
