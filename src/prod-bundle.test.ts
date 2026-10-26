import { execSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Distinctive literal from the page; minification renames the component, so a
// grep for the identifier alone would pass vacuously.
const MARKER = 'Wealthsimple Diagnostics (Phase 0)';

function bundle(env: Record<string, string>) {
  const out = mkdtempSync(join(tmpdir(), 'ws-addon-'));
  const base = { ...process.env };
  delete base.VITE_WS_DIAG;
  execSync(`npx vite build --outDir ${out} --emptyOutDir`, {
    env: { ...base, NODE_ENV: 'production', ...env },
    stdio: 'pipe',
  });
  return readFileSync(join(out, 'addon.js'), 'utf8');
}

describe('diagnostics gating', () => {
  it('production bundle excludes the Diagnostics page', () => {
    const js = bundle({});
    expect(js).not.toContain('DiagnosticsPage');
    expect(js).not.toContain(MARKER);
  });
  it('VITE_WS_DIAG=1 bundle includes it (guards the test above)', () => {
    expect(bundle({ VITE_WS_DIAG: '1' })).toContain(MARKER);
  });
});
