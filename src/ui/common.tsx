import { Label } from '@wealthfolio/ui';
import type { ReactNode } from 'react';
import type { SyncCtx } from '../sync/run-sync';

// The addon ships no CSS: every utility class in src/ui must also appear in the
// host's sources (wealthfolio apps/frontend/src or packages/ui/src), or the host
// build drops it and it silently does nothing.

export type UiCtx = SyncCtx;
export type View =
  | { name: 'list' }
  | { name: 'login'; connId?: string }
  | { name: 'accounts'; connId: string }
  | { name: 'results'; connId?: string };
export type Go = (v: View) => void;

/** A labelled form row; `id` must match the control's id so the label focuses it. */
export const Field = (p: { id: string; label: string; hint?: ReactNode; children: ReactNode }) => (
  <div className="space-y-2">
    <Label htmlFor={p.id}>{p.label}</Label>
    {p.children}
    {p.hint && <p className="text-muted-foreground text-xs">{p.hint}</p>}
  </div>
);

/** Error line in the host's destructive colour; renders nothing for an empty message. */
export const ErrorText = ({ children }: { children: ReactNode }) =>
  children ? <p className="text-destructive text-sm">{children}</p> : null;

export const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
