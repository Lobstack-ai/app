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
});
