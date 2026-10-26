import { useState } from 'react';
import AccountPicker from './AccountPicker';
import ConnectionsPage from './ConnectionsPage';
import LoginPanel from './LoginPanel';
import SyncResults from './SyncResults';
import type { UiCtx, View } from './common';

// One component route; the host gives no nested routes, so the screen is plain state.
export default function App({ ctx }: { ctx: UiCtx }) {
  const [view, go] = useState<View>({ name: 'list' });
  const home = () => go({ name: 'list' });
  switch (view.name) {
    case 'login':
      return (
        <LoginPanel
          ctx={ctx}
          connId={view.connId}
          onDone={(id, isNew) => (isNew ? go({ name: 'accounts', connId: id }) : home())}
          onCancel={home}
        />
      );
    case 'accounts':
      return <AccountPicker ctx={ctx} connId={view.connId} go={go} />;
    case 'results':
      return <SyncResults ctx={ctx} connId={view.connId} go={go} />;
    default:
      return <ConnectionsPage ctx={ctx} go={go} />;
  }
}
