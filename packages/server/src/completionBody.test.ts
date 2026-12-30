import { describe, expect, it } from 'vitest';

import { completionBody } from './orchestrator.js';

/**
 * What a run says when the model produced no text.
 *
 * This is tested directly rather than through the harness, and that is
 * deliberate: the mock engine always emits a sentence, so the empty-body
 * branch never executes in an end-to-end test. A test driven through the mock
 * passed identically with the fix and without it — it looked like coverage and
 * was not. This exercises the decision itself.
 */
describe('what an empty run message says', () => {
  it('does not claim there was no reply when the bot asked a question', () => {
    const body = completionBody('done', null, 'How often should this run?');
    /*
     * The reported bug: "Bot asked me a question and immediately said I didn't
     * reply so stopped task." `_No reply._` printed above a question the
     * person has not been given the chance to answer reads as an accusation
     * against them, and it is not true.
     */
    expect(body).not.toMatch(/no reply/i);
    expect(body).toMatch(/waiting on your answer/i);
  });

  it('still says nothing came back when nothing did', () => {
    expect(completionBody('done', null, null)).toMatch(/no reply/i);
  });

  it('reports a cancellation as a stop, asked or not', () => {
    expect(completionBody('cancelled', null, null)).toMatch(/stopped/i);
    expect(completionBody('cancelled', null, 'a question')).toMatch(/stopped/i);
  });

  it('a failure names the error and outranks the question', () => {
    // A run that asked and then fell over failed; saying it is waiting on an
    // answer would park the thread on a turn that is never coming back.
    expect(completionBody('failed', 'the engine hung up', 'a question')).toContain(
      'the engine hung up',
    );
  });

  it('a failure with no message still says something', () => {
    expect(completionBody('failed', null, null)).toMatch(/could not finish/i);
  });
});

describe('an engine error reads as it was written', () => {
  it('escapes the underscores and stars that would end the emphasis early', () => {
    const body = completionBody(
      'failed',
      "Execution failed: 400 Invalid Value: 'tools'. Function 'browser.browser-browser_back' is not allowed in reserved namespace 'browser'.",
      null,
    );
    expect(body).toContain('browser\\_back');
    expect(body.startsWith('_Could not finish: ')).toBe(true);
    expect(body.endsWith("'browser'._")).toBe(true);
    expect(completionBody('blocked', 'Waiting on *Ana* for MY_TOKEN', null)).toBe('_Waiting on \\*Ana\\* for MY\\_TOKEN_');
  });
});
