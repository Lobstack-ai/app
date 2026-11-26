import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const indexHtml = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

describe('the browser-served UI document', () => {
  it('declares the control-panel CSP before loading resources', () => {
    const csp = indexHtml.match(/<meta\s+\n?\s*http-equiv="Content-Security-Policy"[\s\S]*?\/>/)?.[0];
    expect(csp).toBeTruthy();
    expect(indexHtml.indexOf(csp!)).toBeLessThan(indexHtml.indexOf('<link'));
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self' 'wasm-unsafe-eval'");
    expect(csp).toContain("connect-src 'self' ws: wss:");
    expect(csp).toContain("img-src 'self' data: blob:");
    expect(csp).toContain("media-src 'self' data: blob:");
    expect(csp).toContain("object-src 'none'");
    expect(csp).not.toContain("script-src 'unsafe-inline'");
  });
});
