import { describe, expect, it } from 'vitest';
import { CHAT, decideRoute, parseClassifierAnswer, routeByRules, routeLabel, withoutSlash } from './router.js';

describe('router rules', () => {
  it('takes a slash command as the person choosing', () => {
    expect(routeByRules({ text: '/deck Q4 plan' })).toMatchObject({ intent: 'create', kind: 'deck', source: 'person' });
    expect(routeByRules({ text: '/delegate clean up branches' })).toMatchObject({ intent: 'delegate', source: 'person' });
    expect(routeByRules({ text: '/chat make a deck?' })).toMatchObject({ intent: 'chat', source: 'person' });
    expect(routeByRules({ text: '/nonsense hello' })).toBeNull();
    expect(withoutSlash('/deck Q4 plan')).toBe('Q4 plan');
    expect(withoutSlash('/nonsense hello')).toBe('/nonsense hello');
  });

  it('keeps short writing and questions about making things in the conversation', () => {
    expect(routeByRules({ text: 'Write a short email to Dana about the invoice' })).toBeNull();
    expect(routeByRules({ text: 'how do I make a good pitch deck?' })).toBeNull();
    expect(routeByRules({ text: 'fix the typo in the README, then push' })).toBeNull();
  });

  it('needs an attachment for "turn this into"', () => {
    expect(routeByRules({ text: 'Turn this into a presentation', attachments: 1 })).toMatchObject({ intent: 'create', kind: 'deck' });
  });
});

describe('the light model’s answer', () => {
  it('is read defensively and acted on only when sure', () => {
    expect(parseClassifierAnswer('Sure! {"intent":"create","kind":"deck","confidence":0.8}')).toMatchObject({ intent: 'create', kind: 'deck', confidence: 0.8 });
    expect(parseClassifierAnswer('{"intent":"create","confidence":0.9}')).toBeNull();
    expect(parseClassifierAnswer('{"intent":"panic"}')).toBeNull();
    expect(parseClassifierAnswer('{"intent":"delegate","confidence":7}')!.confidence).toBe(1);
    const unsure = parseClassifierAnswer('{"intent":"delegate","confidence":0.6}');
    expect(decideRoute(null, unsure)).toBe(CHAT);
    expect(decideRoute(null, parseClassifierAnswer('{"intent":"delegate","confidence":0.75}')).intent).toBe('delegate');
    // The rules win when they speak.
    expect(decideRoute(routeByRules({ text: 'make a deck about Q3' }), parseClassifierAnswer('{"intent":"chat","confidence":1}')).kind).toBe('deck');
  });

  it('labels the chip', () => {
    expect(routeLabel({ intent: 'create', kind: 'app' })).toBe('Making an app');
    expect(routeLabel({ intent: 'delegate' })).toBe('Delegated');
  });
});

describe('a date in the notes', () => {
  it('is not a hand-off, and a deadline on real work still is', () => {
    expect(routeByRules({ text: 'Notes: spoke with Dana at Oakline. She wants a quote for 40 fence panels by Friday, and I promised a sample photo tomorrow. Draft the follow-up email in under 80 words.' })?.intent).not.toBe('delegate');
    expect(routeByRules({ text: 'Audit every invoice from last quarter by Friday' })?.intent).toBe('delegate');
  });
});
