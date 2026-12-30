import { describe, expect, it } from 'vitest';
import type { Message } from './domain.js';
import {
  acceptedOffer,
  declinedOffer,
  MAX_OFFER_ASKS,
  offerAsk,
  offerCandidates,
  offeredIn,
  offerPrompt,
  openOffer,
  parseOfferAnswer,
} from './channelOffer.js';
import type { PickMember } from './channelPick.js';

const members: PickMember[] = [
  { id: 'b_ledger', name: 'Ledger', role: 'Keeps the books: invoices and payouts', systemPrompt: '', apps: ['stripe'] },
  { id: 'b_pipeline', name: 'Pipeline', role: 'Follows up with customers and leads', systemPrompt: '', apps: ['gmail'] },
  { id: 'b_repo', name: 'Repo Watcher', role: 'Watches the code and the deploys', systemPrompt: '', apps: ['github'] },
];

let n = 0;
function msg(over: Partial<Message>): Message {
  n += 1;
  return {
    id: `m${n}`,
    threadId: 't',
    authorKind: 'human',
    authorId: 'user',
    bodyMd: '',
    handoffFromBotId: null,
    askedBotId: null,
    refusal: null,
    parentId: null,
    triggerDepth: 0,
    createdAt: new Date(n * 1000).toISOString(),
    ...over,
  };
}

const offer = (botId: string, line = 'I can draft follow-ups to them. Want me to?'): Message =>
  msg({ authorKind: 'bot', authorId: botId, bodyMd: line, ask: offerAsk(line) });

describe('parseOfferAnswer: only a confident, well-formed yes', () => {
  it('takes a first-person line that ends with a question', () => {
    expect(parseOfferAnswer('{"offer":true,"line":"I can draft follow-ups to the two late customers. Want me to?"}')).toBe(
      'I can draft follow-ups to the two late customers. Want me to?',
    );
    expect(parseOfferAnswer('Sure: {"offer": true, "line": "Should I email Kettle & Co about it?"}')).toBe('Should I email Kettle & Co about it?');
  });

  it('says nothing for a no, a maybe, or no JSON', () => {
    expect(parseOfferAnswer('{"offer":false}')).toBeNull();
    expect(parseOfferAnswer('{"offer":"true","line":"I can do it. Want me to?"}')).toBeNull();
    expect(parseOfferAnswer('{"offer":true}')).toBeNull();
    expect(parseOfferAnswer('I could help with that')).toBeNull();
    expect(parseOfferAnswer('{"offer":true,"line":')).toBeNull();
  });

  it('refuses a line that is not an offer the two choices answer', () => {
    // Not a question.
    expect(parseOfferAnswer('{"offer":true,"line":"I will draft the follow-ups."}')).toBeNull();
    // Not first person.
    expect(parseOfferAnswer('{"offer":true,"line":"Should the follow-ups go out today?"}')).toBeNull();
    // Too long.
    const long = `I can ${'really '.repeat(20)}help. Want me to?`;
    expect(parseOfferAnswer(JSON.stringify({ offer: true, line: long }))).toBeNull();
    // Three sentences.
    expect(parseOfferAnswer('{"offer":true,"line":"I saw this. I can help. Want me to?"}')).toBeNull();
    // A mention could start someone; markdown is not a line.
    expect(parseOfferAnswer('{"offer":true,"line":"I can ask @Ledger for it. Want me to?"}')).toBeNull();
    expect(parseOfferAnswer('{"offer":true,"line":"I can **draft** them. Want me to?"}')).toBeNull();
  });
});

describe('offerPrompt', () => {
  it('says who the member is, what was asked and answered, and the JSON shape', () => {
    const p = offerPrompt({ member: members[1]!, message: 'Who still owes us?', answeredBy: 'Ledger', answer: 'Kettle & Co and Northside Florist.' });
    expect(p).toContain('You are Pipeline');
    expect(p).toContain('Follows up with customers and leads');
    expect(p).toContain('Your apps: gmail');
    expect(p).toContain('{"offer":false}');
    expect(p).toContain("Ledger's answer:\nKettle & Co and Northside Florist.");
    expect(p).toContain('Who still owes us?');
  });
});

describe('who may offer', () => {
  it('a member whose job the message touches, not one excluded', () => {
    const text = 'Which customers are late paying their invoices? Follow up with them.';
    const c = offerCandidates({ text, members, exclude: ['b_ledger'] });
    expect(c.map((s) => s.botId)).toEqual(['b_pipeline']);
    expect(offerCandidates({ text, members, exclude: ['b_ledger', 'b_pipeline'] })).toEqual([]);
  });

  it('nobody under the floor, and no more than the cap', () => {
    expect(offerCandidates({ text: 'Thanks, that is all for today', members, exclude: [] })).toEqual([]);
    const all = offerCandidates({ text: 'invoices customers deploys', members, exclude: [] });
    expect(all.length).toBeLessThanOrEqual(MAX_OFFER_ASKS);
  });

  it('counts every offer in the conversation, whatever came of it', () => {
    const history = [msg({ bodyMd: 'hi' }), offer('b_pipeline'), msg({ bodyMd: 'Not now' }), msg({ authorKind: 'bot', authorId: 'b_ledger', bodyMd: 'ok' })];
    expect([...offeredIn(history)]).toEqual(['b_pipeline']);
  });
});

describe('answering an offer', () => {
  it('"Not now" turns down the open offer, exactly', () => {
    const o = offer('b_pipeline');
    const history = [msg({ bodyMd: 'Who owes us?' }), msg({ authorKind: 'bot', authorId: 'b_ledger', bodyMd: 'Two customers.' }), o];
    expect(openOffer(history)?.id).toBe(o.id);
    expect(declinedOffer({ body: 'Not now', history })?.id).toBe(o.id);
    expect(declinedOffer({ body: ' Not now ', history, botId: 'b_pipeline' })?.id).toBe(o.id);
    // Anything else is a message.
    expect(declinedOffer({ body: 'Not now, but send me the list', history })).toBeNull();
    expect(declinedOffer({ body: 'not now', history })).toBeNull();
    expect(declinedOffer({ body: 'Not now', history, botId: 'b_ledger' })).toBeNull();
    expect(declinedOffer({ body: 'Not now', history, attachments: 1 })).toBeNull();
  });

  it('only while the offer is the last thing said', () => {
    const history = [offer('b_pipeline'), msg({ bodyMd: 'Something else' })];
    expect(openOffer(history)).toBeNull();
    expect(declinedOffer({ body: 'Not now', history })).toBeNull();
    // A question that is not an offer is not turned down this way.
    const asked = [msg({ authorKind: 'bot', authorId: 'b_ledger', bodyMd: 'Which?', ask: { question: 'Which?', choices: ['Not now', 'Later'] } })];
    expect(declinedOffer({ body: 'Not now', history: asked })).toBeNull();
  });

  it('a typed "Yes, go ahead" takes up the open offer', () => {
    const o = offer('b_pipeline');
    expect(acceptedOffer({ body: 'Yes, go ahead', history: [o] })?.authorId).toBe('b_pipeline');
    expect(acceptedOffer({ body: 'Yes', history: [o] })).toBeNull();
  });
});
