import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const indexHtml = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const tauriConf = JSON.parse(
  readFileSync(new URL('../../../apps/desktop/src-tauri/tauri.conf.json', import.meta.url), 'utf8'),
) as { app?: { security?: { csp?: string } } };

describe('the UI document and its Content-Security-Policy', () => {
  /*
   * The same index.html runs inside the desktop shell and, served by the
   * daemon, in a browser. Each already has its own policy: Tauri's
   * `app.security.csp` in the shell, and the daemon's CONTROL_PANEL_CSP header
   * in a browser (covered in server/src/harness.test.ts). A <meta> policy is
   * enforced on top of either one, and in the shell it blocked the IPC channel
   * the window uses to talk to the app (ipc: / http://ipc.localhost).
   */
  it('carries no <meta> policy of its own', () => {
    expect(indexHtml).not.toMatch(/<meta[^>]*http-equiv=["']Content-Security-Policy["']/i);
  });

  it('leaves the desktop shell with a policy that still forbids inline script', () => {
    const csp = tauriConf.app?.security?.csp ?? '';
    expect(csp).toContain("default-src 'self'");
    expect(csp).not.toContain("'unsafe-inline'; script-src");
    expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
  });
});
