import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { UnsignedNotice } from './Settings.js';

describe('the unsigned notice', () => {
  it('tells an unsigned build why, and says nothing on a signed one', () => {
    const unsigned = renderToStaticMarkup(<UnsignedNotice signing="unsigned" />);
    expect(unsigned).toContain('This build is not code-signed');
    expect(unsigned).toContain('SmartScreen');
    expect(renderToStaticMarkup(<UnsignedNotice signing="signed" />)).toBe('');
    expect(renderToStaticMarkup(<UnsignedNotice signing="not-applicable" />)).toBe('');
  });
});
