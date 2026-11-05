import { afterEach, describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ShortcutsSheet } from './ShortcutsSheet.js';
import { shortcutsSheet } from '../lib/shortcutsSheet.js';

afterEach(() => shortcutsSheet.close());

describe('the keyboard shortcuts sheet (UX 11)', () => {
  it('lists New Conversation and New Agent under File, read off the menu', () => {
    shortcutsSheet.open();
    const html = renderToStaticMarkup(<ShortcutsSheet />);
    const file = html.slice(html.indexOf('>File</h3>'), html.indexOf('</section>', html.indexOf('>File</h3>')));
    expect(file).toContain('<span>New Conversation</span><kbd class="kbd">Ctrl+N</kbd>');
    expect(file).toContain('<span>New Agent</span><kbd class="kbd">Ctrl+Shift+N</kbd>');
  });

  it('lists the moving-around keys (UX 22), which are in no menu', () => {
    shortcutsSheet.open();
    const html = renderToStaticMarkup(<ShortcutsSheet />);
    const at = html.indexOf('>Moving around</h3>');
    expect(at).toBeGreaterThan(0);
    const group = html.slice(at, html.indexOf('</section>', at));
    expect(group).toContain('<kbd class="kbd">F6</kbd>');
    expect(group).toContain('<span>Next agent</span><kbd class="kbd">Alt+↓</kbd>');
    expect(group).toContain('<span>Previous agent</span><kbd class="kbd">Alt+↑</kbd>');
    expect(group).toContain('<span>Next agent that needs you</span><kbd class="kbd">Alt+Shift+↓</kbd>');
  });
});

describe('the Approvals keys on the sheet (UX 23)', () => {
  it('lists j/k, a, d and Enter under their own heading', () => {
    shortcutsSheet.open();
    const html = renderToStaticMarkup(<ShortcutsSheet />);
    const at = html.indexOf('>On the Approvals page</h3>');
    expect(at).toBeGreaterThan(0);
    const group = html.slice(at, html.indexOf('</section>', at));
    expect(group).toContain('<kbd class="kbd">j / k</kbd>');
    expect(group).toContain('<span>Approve the selected request</span><kbd class="kbd">a</kbd>');
    expect(group).toContain('<kbd class="kbd">d</kbd>');
    expect(group).toContain('<kbd class="kbd">Enter</kbd>');
  });
});
