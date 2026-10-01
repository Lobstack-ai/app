import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { decideRoute, routeByRules, type CreateKind, type Intent } from './router.js';

/*
 * The router eval (E6.1). 200 labelled messages; the bars from the spec are
 * at least 90% right overall and at least 95% precision on delegate, because
 * a wrong delegate costs a person a plan card they did not want.
 *
 * This measures the rules alone -- the default, with the light model off.
 * The model only ever speaks where the rules said nothing, so turning it on
 * can change chat answers and nothing else.
 */

interface Labelled {
  set: 'dev' | 'held';
  text: string;
  intent: Intent;
  kind?: CreateKind;
  attachments?: number;
}

const { messages } = JSON.parse(readFileSync(new URL('./__fixtures__/router-eval.json', import.meta.url), 'utf8')) as { messages: Labelled[] };

function score(set: Labelled[]) {
  let right = 0;
  let delegated = 0;
  let delegatedRight = 0;
  const wrong: string[] = [];
  for (const m of set) {
    const d = decideRoute(routeByRules({ text: m.text, ...(m.attachments ? { attachments: m.attachments } : {}) }), null);
    const ok = d.intent === m.intent && (m.intent !== 'create' || d.kind === m.kind);
    if (ok) right += 1;
    else wrong.push(`${m.intent}${m.kind ? `/${m.kind}` : ''} → ${d.intent}${d.kind ? `/${d.kind}` : ''}: ${m.text.slice(0, 70)}`);
    if (d.intent === 'delegate') {
      delegated += 1;
      if (m.intent === 'delegate') delegatedRight += 1;
    }
  }
  return { n: set.length, accuracy: right / set.length, delegatePrecision: delegated ? delegatedRight / delegated : 1, delegated, wrong };
}

describe('router eval', () => {
  it('has 200 labelled messages', () => {
    expect(messages).toHaveLength(200);
  });

  it('adds next to nothing: the rules route all 200 in well under a millisecond each', () => {
    const t0 = performance.now();
    for (let i = 0; i < 5; i += 1) for (const m of messages) routeByRules({ text: m.text });
    const each = (performance.now() - t0) / (5 * messages.length);
    expect(each).toBeLessThan(1);
  });

  for (const which of ['dev', 'held', 'all'] as const) {
    it(`${which}: at least 90% right and at least 95% delegate precision`, () => {
      const r = score(which === 'all' ? messages : messages.filter((m) => m.set === which));
      if (process.env['ROUTER_EVAL_VERBOSE']) console.log(which, { ...r, wrong: r.wrong });
      expect(r.accuracy).toBeGreaterThanOrEqual(0.9);
      expect(r.delegatePrecision).toBeGreaterThanOrEqual(0.95);
    });
  }
});
