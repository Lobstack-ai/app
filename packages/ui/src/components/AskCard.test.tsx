import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { AskChoices, askOutcome } from './AskCard.js';

const choices = ['Email it to the finance team', 'Post it in #ops', 'Save it as a document'];

describe('an ask card once answered (UX 9)', () => {
  it('marks the choice the reply matches', () => {
    expect(askOutcome(choices, 'Post it in #ops')).toEqual({ picked: 1, ownWords: false });
    expect(askOutcome(choices, '  Post it in #ops \n')).toEqual({ picked: 1, ownWords: false });
  });

  it('a reply in the person’s own words is answered too, not left looking unasked', () => {
    expect(askOutcome(choices, 'Send it to Priya instead')).toEqual({ picked: null, ownWords: true });
    const html = renderToStaticMarkup(
      <AskChoices question="Where should it go?" choices={choices} open={false} ownWords onPick={() => undefined} />,
    );
    expect(html).toContain('Answered in your message');
    expect(html).toContain('class="ask is-answered"');
  });

  it('no reply yet is neither', () => {
    expect(askOutcome(choices, null)).toEqual({ picked: null, ownWords: false });
  });
});

describe('an open ask card', () => {
  it('letters each choice; with focus not on the page or card, the hint does not promise the keys', () => {
    const html = renderToStaticMarkup(<AskChoices question="Where should it go?" choices={choices} open onPick={() => undefined} />);
    expect(html).toContain('aria-keyshortcuts="A"');
    expect(html).toContain('aria-keyshortcuts="C"');
    expect(html).toContain('Or type your own answer.');
    expect(html).not.toContain('Press A');
    expect(html).not.toContain('Answered in your message');
  });

  it('an offer stays a hand up: no letters, no keys', () => {
    const html = renderToStaticMarkup(<AskChoices question="Want me to?" choices={['Yes', 'Not now']} open offer onPick={() => undefined} />);
    expect(html).toContain('ask is-offer');
    expect(html).not.toContain('aria-keyshortcuts');
    expect(html).not.toContain('Press A');
  });

  it('while an answer is on its way, every choice is disabled', () => {
    const html = renderToStaticMarkup(<AskChoices question="Where should it go?" choices={choices} open busy onPick={() => undefined} />);
    expect(html.match(/disabled=""/g)).toHaveLength(choices.length);
  });
});
