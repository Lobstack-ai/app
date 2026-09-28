import { describe, expect, it } from 'vitest';
import { decodeLogo, logoProblem } from './logo.js';

const PNG_3x1 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAMAAAABCAYAAAAb4BS0AAAAEElEQVR4nGNgYPj/n4GBAQAJ+gH/1i2/9gAAAABJRU5ErkJggg==';

describe('the workspace logo', () => {
  it('accepts a real PNG and reads its size', () => {
    expect(logoProblem(PNG_3x1)).toBeNull();
    expect(decodeLogo(PNG_3x1)).toMatchObject({ type: 'png', width: 3, height: 1 });
  });

  it('clears with null', () => {
    expect(logoProblem(null)).toBeNull();
    expect(decodeLogo(null)).toBeNull();
  });

  /* The value is an <img src>. SVG is a document that carries script, and a
     PNG label on SVG bytes is how it would be smuggled in. */
  it('refuses an SVG, whatever it is labelled', () => {
    const svg = btoa('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>');
    expect(logoProblem(`data:image/svg+xml;base64,${svg}`)).toMatch(/PNG or JPEG/);
    expect(logoProblem(`data:image/png;base64,${svg}`)).toMatch(/not the kind of image/);
    expect(decodeLogo(`data:image/png;base64,${svg}`)).toBeNull();
  });

  it('refuses one too large to carry in every workspace payload', () => {
    expect(logoProblem(`data:image/png;base64,${'A'.repeat(400_000)}`)).toMatch(/too large/);
  });
});
