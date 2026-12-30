import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

/**
 * Settings says where the key to saved secrets is, and says it truthfully.
 *
 * The forms used to promise "your credential store" on every machine, and on
 * one whose keychain was unavailable the key was a file beside the vault.
 */
describe('where the vault key is, in words', () => {
  it('no form promises a credential store any more', () => {
    for (const file of [
      '../components/BotWallet.tsx',
      '../components/Drawer.tsx',
      '../components/RepoPanel.tsx',
      '../components/ConnectorSignIn.tsx',
      './apps/AppsWindow.tsx',
      '../components/ConnectFlow.tsx',
      '../../../server/src/connectors/catalog.ts',
    ]) {
      const text = readFileSync(new URL(file, import.meta.url), 'utf8');
      expect(text, file).not.toMatch(/(your|this computer.s|its) credential store/);
    }
  });
});
