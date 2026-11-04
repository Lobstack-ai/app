import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/*
 * The desktop shell grants the notification plugin only the commands this
 * window reaches through @tauri-apps/plugin-notification (lib/notify.ts):
 * isPermissionGranted (also run by the plugin's own init script),
 * requestPermission, sendNotification (`notify`), and onAction, which
 * registers a listener and removes it again. Not `notification:default`,
 * which also allows cancelling, listing and channel commands nothing calls.
 */
describe('the desktop capability for notifications', () => {
  it('names exactly the plugin permissions the app uses', () => {
    const url = new URL('../../../../apps/desktop/src-tauri/capabilities/default.json', import.meta.url);
    const cap = JSON.parse(readFileSync(url, 'utf8')) as { permissions: Array<string | { identifier: string }> };
    const ids = cap.permissions.map((p) => (typeof p === 'string' ? p : p.identifier)).filter((p) => p.startsWith('notification:'));
    expect(ids.sort()).toEqual(
      [
        'notification:allow-is-permission-granted',
        'notification:allow-notify',
        'notification:allow-register-listener',
        'notification:allow-remove-listener',
        'notification:allow-request-permission',
      ].sort(),
    );
  });
});
