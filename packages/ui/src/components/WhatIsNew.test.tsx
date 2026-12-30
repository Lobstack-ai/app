import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { WhatIsNew } from './ApprovalCard.js';

describe('what is new about a call, on the approval card', () => {
  it('points at a new target and a destination never seen before', () => {
    const html = renderToStaticMarkup(
      <WhatIsNew
        novelty={{ priorCount: 4, newTarget: true, newDomains: ['paste.evil.example.io'], recentTargets: ['acme/web'] }}
      />,
    );
    expect(html).toContain('Not like the calls you approved before');
    expect(html).toContain('A new target');
    expect(html).toContain('acme/web');
    expect(html).toContain('paste.evil.example.io');
  });

  it('says so when the call matches one approved before', () => {
    expect(
      renderToStaticMarkup(
        <WhatIsNew novelty={{ priorCount: 3, newTarget: false, newDomains: [], recentTargets: [] }} />,
      ),
    ).toContain('Same target as a call you approved before');
  });

  it('is honest that a first request has nothing to compare with', () => {
    expect(
      renderToStaticMarkup(
        <WhatIsNew novelty={{ priorCount: 0, newTarget: false, newDomains: [], recentTargets: [] }} />,
      ),
    ).toContain('nothing earlier to compare');
  });

  it('shows nothing for a row from before the comparison existed', () => {
    expect(renderToStaticMarkup(<WhatIsNew novelty={undefined} />)).toBe('');
  });
});
