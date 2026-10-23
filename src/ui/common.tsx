import type { CSSProperties, ReactNode } from 'react';
import type { SyncCtx } from '../sync/run-sync';

export type UiCtx = SyncCtx;
export type View =
  | { name: 'list' }
  | { name: 'login'; connId?: string }
  | { name: 'accounts'; connId: string }
  | { name: 'results'; connId?: string };
export type Go = (v: View) => void;

// Plain elements with neutral colours: they read on both the light and the dark host theme.
const border = '1px solid rgba(128,128,128,.4)';
export const s = {
  page: { padding: 24, maxWidth: 960, display: 'flex', flexDirection: 'column', gap: 16 } as CSSProperties,
  row: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' } as CSSProperties,
  card: { border, borderRadius: 8, padding: 12, display: 'flex', flexDirection: 'column', gap: 8 } as CSSProperties,
  input: { padding: '6px 8px', border, borderRadius: 6, background: 'transparent', color: 'inherit' } as CSSProperties,
  btn: { padding: '6px 12px', border, borderRadius: 6, background: 'transparent', color: 'inherit', cursor: 'pointer' } as CSSProperties,
  err: { color: '#dc2626' } as CSSProperties,
  muted: { opacity: 0.65, fontSize: 13 } as CSSProperties,
  table: { borderCollapse: 'collapse', width: '100%' } as CSSProperties,
  cell: { textAlign: 'left', padding: '6px 8px', borderBottom: border } as CSSProperties,
};

export const Btn = (p: { onClick: () => void; disabled?: boolean; children: ReactNode }) => (
  <button type="button" style={{ ...s.btn, opacity: p.disabled ? 0.5 : 1 }} disabled={p.disabled} onClick={p.onClick}>
    {p.children}
  </button>
);

export const Field = (p: { label: string; children: ReactNode }) => (
  <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
    <span style={s.muted}>{p.label}</span>
    {p.children}
  </label>
);

export const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
