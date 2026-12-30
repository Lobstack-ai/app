import { joinNames, worksTogether, type AgentRuntime, type Bot, type Id, type Message, type Relay, type RelayStep, type Thread } from '@harness/core';
import type { Store } from '@harness/store';
import { askLightModel } from './lightModel.js';

/**
 * Several agents, one message: who goes first, and what each one's part is.
 *
 * WHY A RELAY AND NOT A FAN-OUT
 *
 * `@Prospecting find 50 Chicago businesses that need AI, and @Product Engineer
 * work out what we build for them` used to start both agents in the same
 * second. The engineer had no leads to work from, so it asked the prospector
 * for them (a second prospecting run), guessed, or waited -- and every one of
 * those was paid for. Most messages that name two agents describe a pipeline:
 * one produces, the next builds on it. So they now take turns, and each agent
 * after the first is handed what the one before it posted.
 *
 * WHO GOES FIRST
 *
 * The light model reads the request and the agents' roles and says in what
 * order the work has to happen ("@Product Engineer plan for the leads
 * @Prospecting finds" names the engineer first, and the prospector still has
 * to go first). It is one short call, a few hundred tokens against minutes of
 * agent work, and it has a deadline. When it says nothing usable, the order the
 * person named them in is the plan -- which is what that sentence nearly always
 * means anyway -- and each agent's part is the stretch of the message after its
 * own @mention.
 *
 * NOT EVERY PAIR IS A PIPELINE (agent channels, step 2)
 *
 * "@Ledger check the books and @Pipeline check the deals" has nothing to hand
 * on, and making Pipeline wait for Ledger only made the person wait. So the
 * plan also says whether the agents can work `together`: in a channel that is
 * a team run instead -- the first one named leads, splits the work with
 * split_work, and writes one combined answer (`teamPrompt`). The rule is
 * core's `worksTogether`: ordered wording is always a relay, then the model's
 * word, and without the model only clearly parallel wording is a team.
 */

/** Long enough for a light model to answer a short planning question; short enough not to be felt. */
export const RELAY_PLAN_TIMEOUT_MS = 6000;

export interface RelayPlan {
  steps: Array<{ botId: Id; part: string }>;
  plannedBy: 'model' | 'order';
  why: string | null;
  /** Nobody needs another's result: in a channel, a team run rather than a relay. */
  together: boolean;
  /** Who was named first: the lead when it is a team run. */
  firstNamed: Id;
}

/** The model's reading of a plan, before the wording has its say on `together`. */
export type ParsedPlan = Omit<RelayPlan, 'together' | 'firstNamed'> & { together: boolean | null };

/* ------------------------------------------------------------------ */
/* Each agent's part, from the message itself                          */
/* ------------------------------------------------------------------ */

/** Mention syntax shared with `resolveMentions`: start, whitespace or an opening bracket, then @. */
const MENTION = /(?:^|[\s(\[{])@([A-Za-z0-9_-]+(?:[ \t]+[A-Za-z0-9_-]+)*)/g;

interface Span {
  botId: Id;
  /** Index of the @. */
  start: number;
  /** Index just after the matched name. */
  end: number;
}

/** Every mention of one of `bots`, in order, with where it sits in `body`. */
export function mentionSpans(body: string, bots: Array<Pick<Bot, 'id' | 'name'>>): Span[] {
  const byName = new Map(bots.map((b) => [b.name.trim().toLowerCase(), b.id]));
  const longest = Math.max(1, ...bots.map((b) => b.name.trim().split(/\s+/).length));
  const out: Span[] = [];
  for (const match of body.matchAll(MENTION)) {
    const raw = match[1] ?? '';
    const at = (match.index ?? 0) + match[0].indexOf('@');
    const words = raw.split(/[ \t]+/).filter(Boolean);
    for (let take = Math.min(words.length, longest); take >= 1; take -= 1) {
      const id = byName.get(words.slice(0, take).join(' ').toLowerCase());
      if (id === undefined) continue;
      /* The end of exactly the words taken, not the whole greedy match. */
      let seen = 0;
      let endInRaw = 0;
      for (const w of raw.matchAll(/[A-Za-z0-9_-]+/g)) {
        seen += 1;
        if (seen === take) {
          endInRaw = (w.index ?? 0) + w[0].length;
          break;
        }
      }
      out.push({ botId: id, start: at, end: at + 1 + endInRaw });
      break;
    }
  }
  return out;
}

/** Connective words left at either edge of a cut sentence: "and", "then", commas. */
function tidy(part: string): string {
  return part
    .replace(/^[\s,;:.\-–—]+/, '')
    .replace(/^(?:(?:and|then|also|after that|afterwards|next)\b[\s,]*)+/i, '')
    .replace(/[\s,;:\-–—]+$/, '')
    .replace(/(?:[\s,]*\b(?:and|then|also)\b)+$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The message with every @mention taken out: what it asks, whoever is asked. */
export function withoutMentions(body: string, spans: Span[]): string {
  let out = '';
  let from = 0;
  for (const s of spans) {
    out += body.slice(from, s.start);
    from = s.end;
  }
  out += body.slice(from);
  return out.replace(/\s+/g, ' ').trim();
}

/**
 * The order the agents were named in, each with the words after its name.
 *
 * "@Prospecting can you source 50 businesses, and @Product Engineer determine
 * a problem for them" gives Prospecting "can you source 50 businesses" and the
 * engineer "determine a problem for them". Where an agent's stretch is empty
 * ("@Ana @Ben what do you think") its part is the whole request.
 */
export function planByOrder(body: string, bots: Array<Pick<Bot, 'id' | 'name'>>, botIds: Id[]): RelayPlan {
  const spans = mentionSpans(body, bots.filter((b) => botIds.includes(b.id)));
  const whole = withoutMentions(body, spans) || body.trim();
  const parts = new Map<Id, string>();
  for (let i = 0; i < spans.length; i += 1) {
    const s = spans[i]!;
    if (parts.has(s.botId)) continue;
    const next = spans.slice(i + 1).find((n) => n.botId !== s.botId);
    const part = tidy(withoutMentions(body.slice(s.end, next ? next.start : body.length), []));
    parts.set(s.botId, part);
  }
  /* Named first, then anyone addressed without an @ in the text (an explicit botId). */
  const order = [...spans.map((s) => s.botId).filter((id, i, all) => all.indexOf(id) === i && botIds.includes(id))];
  for (const id of botIds) if (!order.includes(id)) order.push(id);
  return {
    steps: order.map((botId) => {
      const part = parts.get(botId) ?? '';
      return { botId, part: part.length >= 8 ? clip(part, 280) : clip(whole, 280) };
    }),
    plannedBy: 'order',
    why: null,
    together: worksTogether(whole, null),
    firstNamed: order[0] ?? botIds[0]!,
  };
}

function clip(text: string, max: number): string {
  const t = text.trim();
  return t.length <= max ? t : `${t.slice(0, max - 1).trimEnd()}…`;
}

/* ------------------------------------------------------------------ */
/* The light model's reading                                           */
/* ------------------------------------------------------------------ */

function planPrompt(text: string, bots: Bot[]): string {
  const roster = bots
    .map((b) => `- ${b.name}${b.role.trim() ? `: ${clip(b.role.replace(/\s+/g, ' '), 200)}` : ''}`)
    .join('\n');
  return [
    'A person addressed several AI agents in one message. First decide whether their parts',
    'can be done AT THE SAME TIME (nobody needs another agent\'s result: "together": true) or',
    'must be done ONE AFTER ANOTHER, each agent handed what the one before it produced',
    '("together": false). When in doubt, false.',
    '',
    'Then decide the order and each agent\'s part, in under 25 words each. Put first whoever',
    'produces what the others need (finding, gathering, researching), and later whoever',
    'reviews, plans, builds on, or decides from it. When nothing depends on anything, keep',
    'the order they were named in.',
    '',
    'Agents:',
    roster,
    '',
    'Message:',
    '"""',
    clip(text, 4000),
    '"""',
    '',
    'Reply with one line of JSON and nothing else:',
    '{"together":false,"steps":[{"agent":"<exact agent name>","part":"<their part>"}],"why":"<one short sentence>"}',
    'Every agent above exactly once.',
  ].join('\n');
}

/** The model's answer as a plan, or null when it is not exactly one step per agent. */
export function parsePlan(answer: string, bots: Array<Pick<Bot, 'id' | 'name'>>): ParsedPlan | null {
  const start = answer.indexOf('{');
  const end = answer.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(answer.slice(start, end + 1));
  } catch {
    return null;
  }
  const raw = (parsed as { steps?: unknown }).steps;
  if (!Array.isArray(raw)) return null;
  const byName = new Map(bots.map((b) => [b.name.trim().toLowerCase(), b.id]));
  const steps: RelayPlan['steps'] = [];
  for (const item of raw) {
    const name = typeof (item as { agent?: unknown })?.agent === 'string' ? (item as { agent: string }).agent : '';
    const id = byName.get(name.replace(/^@/, '').trim().toLowerCase());
    if (!id || steps.some((s) => s.botId === id)) return null;
    const part = typeof (item as { part?: unknown }).part === 'string' ? (item as { part: string }).part : '';
    steps.push({ botId: id, part: clip(part.replace(/\s+/g, ' '), 280) });
  }
  if (steps.length !== bots.length) return null;
  const why = (parsed as { why?: unknown }).why;
  const together = (parsed as { together?: unknown }).together;
  return {
    steps,
    plannedBy: 'model',
    why: typeof why === 'string' && why.trim() ? clip(why, 200) : null,
    together: typeof together === 'boolean' ? together : null,
  };
}

/**
 * The plan for a message to several agents. Never throws and never returns
 * fewer steps than agents: when the model cannot help, the order they were
 * named in is the plan.
 */
export async function planRelay(
  deps: { store: Store; runtime: AgentRuntime },
  input: { thread: Thread; botIds: Id[]; text: string },
  timeoutMs = RELAY_PLAN_TIMEOUT_MS,
): Promise<RelayPlan> {
  const bots = input.botIds.map((id) => deps.store.bots.get(id)).filter((b): b is Bot => Boolean(b));
  const byOrder = planByOrder(input.text, bots, input.botIds);
  const first = bots[0];
  if (!first || bots.length < 2 || timeoutMs <= 0) return byOrder;

  const answer = await askLightModel(
    deps.runtime,
    {
      threadId: input.thread.id,
      bot: first,
      system: 'You plan the order a team of agents works in. Reply with one line of JSON and nothing else.',
      prompt: planPrompt(input.text, bots),
    },
    timeoutMs,
    { store: deps.store, source: 'router' },
  );
  const byModel = answer ? parsePlan(answer, bots) : null;
  if (!byModel) return byOrder;
  /* An empty part from the model is filled from the message rather than left blank. */
  return {
    ...byModel,
    together: worksTogether(withoutMentions(input.text, mentionSpans(input.text, bots)), byModel.together),
    firstNamed: byOrder.firstNamed,
    steps: byModel.steps.map((s) => ({
      botId: s.botId,
      part: s.part || byOrder.steps.find((o) => o.botId === s.botId)?.part || '',
    })),
  };
}

/** A new relay from a plan: nobody started yet. */
export function newRelay(
  plan: RelayPlan,
  opts: { startedBy?: string | null; effort?: Relay['effort']; ask?: string | null },
): Relay {
  return {
    steps: plan.steps.map(
      (s): RelayStep => ({ botId: s.botId, part: s.part, status: 'waiting', runId: null, messageId: null, error: null }),
    ),
    state: 'running',
    plannedBy: plan.plannedBy,
    why: plan.why,
    startedBy: opts.startedBy ?? null,
    effort: opts.effort ?? null,
    ask: opts.ask ?? null,
  };
}

/* ------------------------------------------------------------------ */
/* What each agent is told                                             */
/* ------------------------------------------------------------------ */

/** How much of the agent just before is passed on. A lead list of 50 rows fits. */
const HANDED_ON_CHARS = 14_000;
/** And of the ones before that, which the next agent mostly needs as context. */
const EARLIER_CHARS = 3_000;

/**
 * The turn as the model reads it, for step `index` of `relay`.
 *
 * The person's request first, unchanged, then where this agent stands: its
 * part, what the agents before it posted, and who takes over after it. Two
 * instructions carry the token saving: build on what was handed over rather
 * than redoing it, and do not ask the next agent to start -- it is started
 * automatically, with this agent's result.
 */
export function relayPrompt(input: {
  store: Store;
  message: Message;
  relay: Relay;
  index: number;
  person: string;
}): string {
  const { store, message, relay, index } = input;
  const name = (id: Id): string => store.bots.get(id)?.name ?? 'Another agent';
  const step = relay.steps[index]!;
  const total = relay.steps.length;
  const ask = (relay.ask ?? message.bodyMd).trim();
  if (total === 1) return step.part || ask;

  const lines: string[] = [ask, '', '---', ''];
  lines.push(
    relay.play
      ? `**This is the team's job “${relay.play.name}”.** ${input.person} started it, and it runs one step after ` +
          `another. You are step ${index + 1} of ${total}.`
      : `**This is a relay.** ${input.person} addressed ${total} agents in this message, so you work ` +
          `one after another rather than all at once. You are step ${index + 1} of ${total}.`,
    '',
    `**Your part:** ${step.part || 'the request above'}`,
  );

  const before = relay.steps.slice(0, index);
  const lastMade = before.map((s) => !s.check).lastIndexOf(true);
  for (let i = before.length - 1; i >= 0; i -= 1) {
    const prev = before[i]!;
    /* The work itself is what the next one builds on, or checks: never cut short because a check came between. */
    const nearest = i === lastMade;
    const prevName = name(prev.botId);
    if ((prev.status === 'done' || prev.status === 'asked') && prev.messageId) {
      const body = (store.messages.get(prev.messageId)?.bodyMd ?? '').trim();
      const limit = nearest ? HANDED_ON_CHARS : EARLIER_CHARS;
      const shown = body.length > limit ? `${body.slice(0, limit)}\n\n[… ${body.length - limit} more characters in their reply above]` : body;
      lines.push(
        '',
        `**${prevName} went before you** (their part: ${prev.part || 'the request above'}). What they posted:`,
        '',
        '<<<',
        shown || '(an empty reply)',
        '>>>',
      );
      if (prev.status === 'asked') {
        lines.push(
          '',
          `${prevName} ended by asking ${input.person} a question. Their answer is in the conversation; use it.`,
        );
      }
    } else {
      lines.push(
        '',
        `**${prevName} went before you but did not finish** (their part: ${prev.part || 'the request above'}). ` +
          `${input.person} chose to carry on without it, so work from the conversation and say what is missing.`,
      );
    }
  }
  if (step.fix) {
    const checker = relay.steps.slice(index + 1).find((s) => s.check);
    const mine = step.messageId ? (store.messages.get(step.messageId)?.bodyMd ?? '').trim() : '';
    lines.push(
      '',
      `**This came back to you.** ${checker ? name(checker.botId) : 'The check'} looked at what you posted and said:`,
      '',
      '<<<',
      step.fix,
      '>>>',
      ...(mine ? ['', 'What you posted:', '', '<<<', mine.length > HANDED_ON_CHARS ? `${mine.slice(0, HANDED_ON_CHARS)}\n\n[… cut here; the whole of it is above]` : mine, '>>>'] : []),
      '',
      'Fix every point, or say plainly why one is wrong. Then post the whole corrected result, not only the changes.',
    );
  }
  if (step.check) {
    const whose = lastMade >= 0 ? name(before[lastMade]!.botId) : 'the agent before you';
    lines.push(
      '',
      `**You check this work. You did not make it.** Look at what ${whose} posted as somebody who would have to answer ` +
        'for it: open the files and sources it names, redo the sums that matter, run the tests if there are any. Do not ' +
        'fix it yourself, and do not pass it to be kind.',
      '',
      'Say in a few lines what you checked and what you found. Then end with exactly one of these as the last line:',
      '`Check: Passed`',
      '`Check: Send back` and, in the lines above it, a numbered list of what has to change.',
      'Send it back only for something that is wrong or missing, never for taste.',
    );
  } else if (before.some((p) => p.status === 'done' || p.status === 'asked')) {
    lines.push(
      '',
      'Build on what was handed to you. Do not redo it, and do not ask them to do it again; ' +
        'ask_teammate is for a genuine question about their result.',
    );
  }

  const next = relay.steps[index + 1];
  if (next?.check && !step.check) {
    lines.push(
      '',
      `**${name(next.botId)} checks this after you.** It either passes or comes back to you with what to fix, so say what ` +
        'each fact and number rests on, and what you are not sure of. Do not ask them to start: they start automatically ' +
        'when you finish.',
    );
  } else if (next) {
    lines.push(
      '',
      `**${name(next.botId)} goes after you** and will be handed what you post, to: ${next.part || 'continue the request'}. ` +
        'Finish your part completely and post a result they can work from without asking you anything: ' +
        'lists as tables, with every detail the next part needs. Do not ask them to start -- they start ' +
        'automatically when you finish.',
    );
  } else if (total > 1) {
    lines.push('', 'You are last: answer the request as a whole, using what was handed to you.');
  }
  return lines.join('\n');
}

/**
 * A team run: what the lead is told, after the person's request.
 *
 * Only the lead starts. It names who is on it with it, says to split the work
 * with split_work and answer once, and why not to paste the parts back: they
 * are already shown, folded under the answer (the thread's "Worked on by").
 */
export function teamPrompt(input: { ask: string; teammates: string[]; person: string }): string {
  const names = joinNames(input.teammates);
  return [
    input.ask.trim(),
    '',
    '---',
    '',
    `**This is a team request, and you lead it.** ${input.person} wants ${names} and you on this together. ` +
      `Split the work with split_work: one task for ${input.teammates.length === 1 ? names : `each of ${names}`}, ` +
      'worded so they can do it without asking you anything. Do your own part yourself. ' +
      `When their results come back, give ${input.person} ONE combined answer.`,
    '',
    'Each teammate\'s part is shown folded under your answer, so do not paste their replies back whole: ' +
      'combine them, and say plainly which part you did not get.',
  ].join('\n');
}

/**
 * How a check ended, from its reply. The LAST line that reads as a verdict
 * counts, because a careful reply may quote the choices before it picks one.
 * Null when there is none: then a person decides, never the code.
 */
export function readVerdict(body: string): 'passed' | 'back' | null {
  const lines = body.split('\n').reverse();
  for (const raw of lines) {
    const line = raw.replace(/[*_`>#]/g, '').trim();
    if (/\bor\b/i.test(line)) continue;
    const m = /^check\s*:\s*(passed|pass|send (?:it )?back|sent back)\b/i.exec(line);
    if (m) return /^pass/i.test(m[1]!) ? 'passed' : 'back';
  }
  return null;
}

/** What a check said to fix: its reply without the verdict line. */
export function whatToFix(body: string): string {
  const said = body
    .split('\n')
    .filter((l) => !/^\W*check\s*:/i.test(l))
    .join('\n')
    .trim();
  return said.length > 6000 ? `${said.slice(0, 6000)}\n[…]` : said || 'It did not say what.';
}

/** How often one check may send the same work back before a person decides. */
export const SENT_BACK_MAX = 2;

/** The step a bot is at in a running relay, if it is waiting for its turn. */
export function waitingStepFor(relay: Relay | null | undefined, botId: Id): RelayStep | null {
  if (!relay || relay.state !== 'running') return null;
  return relay.steps.find((s) => s.botId === botId && s.status === 'waiting') ?? null;
}
