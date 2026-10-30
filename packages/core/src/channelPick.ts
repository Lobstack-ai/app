/**
 * Who answers a message in a channel nobody was named in
 * (tasks/2026-10-29-agent-channels.md, step 1).
 *
 * A channel used to work only if you knew which agent to @: a message naming
 * nobody went to whoever the conversation was opened with, however little the
 * message had to do with them. A team does not work like that. Somebody reads
 * the message and the person whose job it is picks it up.
 *
 * The daemon decides in this order, and this file is the pure half of it:
 *
 *   1. sticky  the agent who answered last keeps a follow-up (`isFollowUp`).
 *   2. rules   a clear winner on name, role, instructions and apps
 *              (`pickByRules`).
 *   3. model   the lead's light model, when the rules are not sure
 *              (`pickPrompt`, `parsePickAnswer`).
 *   4. lead    nobody stood out: the lead takes it.
 *
 * RULES BEFORE THE MODEL for the same reason the router puts them first: "send
 * the invoices to Acme" in a channel with a Finance agent names its owner, and
 * a model call to confirm it is slower and no more right. The person can always
 * change the pick ("Switch" under their message), so a wrong guess costs one
 * click, never a lost message.
 */

import type { Id } from './domain.js';
import type { PickedAgent } from './router.js';

/** What the pick knows about one member. Built by the daemon from the bot and its connectors. */
export interface PickMember {
  id: Id;
  name: string;
  role: string;
  systemPrompt: string;
  /** Its connectors' kinds and labels: "gmail", "Stripe (billing)". */
  apps: string[];
}

/**
 * The least a winner must score. One distinctive word in its role or apps
 * clears it; a word that only appears somewhere in a long system prompt does
 * not, so a pick is never made on instructions boilerplate alone.
 */
export const PICK_FLOOR = 2;

/** The top score must be at least this many times the second's. */
export const PICK_MARGIN = 2;

/** At or under this many words, a message after an agent's reply is a follow-up. */
export const FOLLOW_UP_WORDS = 6;

/* ------------------------------------------------------------------ */
/* Words                                                               */
/* ------------------------------------------------------------------ */

const STOP = new Set(
  (
    'a an the and or but if then so of to in on at by for with from into onto about as is are was were be been being ' +
    'it its this that these those there here i me my we us our you your he she they them their what which who whom ' +
    'how why when where can could would should will shall may might must do does did done have has had not no yes ' +
    'please thanks thank hi hello hey just also too very really some any all each every more most much many other ' +
    'up out over under again once only own same than now new get got make made let lets like want need know think ' +
    'one two go going see look say tell ask give take put use used using way thing things something anything ' +
    'agent agents bot bots team someone somebody anyone today tomorrow yesterday week day time ok okay sure'
  ).split(' '),
);

/** A word reduced far enough that "invoices" meets "invoice" and "emailing" meets "email". */
export function stemWord(word: string): string {
  let w = word.toLowerCase();
  if (w.length > 5 && w.endsWith('ies')) w = `${w.slice(0, -3)}y`;
  else if (w.length > 5 && w.endsWith('ing')) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith('ed')) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) w = w.slice(0, -1);
  return w;
}

/** The words of a text that can carry a topic: lowercased, stemmed, no stopwords, no repeats. */
export function topicWords(text: string): Set<string> {
  const out = new Set<string>();
  for (const raw of text.toLowerCase().replace(/[’']/g, '').split(/[^a-z0-9]+/)) {
    if (raw.length < 3 || STOP.has(raw) || /^\d+$/.test(raw)) continue;
    const w = stemWord(raw);
    if (w.length >= 3 && !STOP.has(w)) out.add(w);
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Rules                                                               */
/* ------------------------------------------------------------------ */

/**
 * How much a word counts, by where in the member it appears. The name is the
 * strongest ("can Finance look at this"), then apps and role, which say what
 * the agent is for; its instructions are long and say a lot besides, so a
 * word there counts least.
 */
const WEIGHT = { name: 3, apps: 2.5, role: 2, prompt: 0.75 } as const;

function vocabulary(m: PickMember): Map<string, number> {
  const v = new Map<string, number>();
  const add = (text: string, weight: number): void => {
    for (const w of topicWords(text)) v.set(w, Math.max(v.get(w) ?? 0, weight));
  };
  add(m.systemPrompt, WEIGHT.prompt);
  add(m.role, WEIGHT.role);
  add(m.apps.join(' '), WEIGHT.apps);
  add(m.name, WEIGHT.name);
  return v;
}

export interface MemberScore {
  botId: Id;
  score: number;
  /** The message's words that scored for this member, best first. */
  matched: string[];
}

/**
 * Every member's score against a message, best first.
 *
 * A word counts for a member by where it appears in them, divided by how many
 * members have it: "report" in everyone's instructions tells you nothing about
 * who should answer, "invoice" in one agent's role tells you everything.
 */
export function scoreMembers(text: string, members: PickMember[]): MemberScore[] {
  const words = topicWords(text);
  const vocabs = members.map(vocabulary);
  const holders = new Map<string, number>();
  for (const w of words) holders.set(w, vocabs.filter((v) => v.has(w)).length);
  return members
    .map((m, i) => {
      const hits: Array<[string, number]> = [];
      for (const w of words) {
        const weight = vocabs[i]!.get(w);
        if (weight) hits.push([w, weight / holders.get(w)!]);
      }
      hits.sort((a, b) => b[1] - a[1]);
      return {
        botId: m.id,
        score: Math.round(hits.reduce((s, [, x]) => s + x, 0) * 100) / 100,
        matched: hits.map(([w]) => w),
      };
    })
    .sort((a, b) => b.score - a.score);
}

/**
 * A clear winner by the rules, or null when there is none: top at or over the
 * floor and at least twice the second.
 */
export function pickByRules(text: string, members: PickMember[]): { botId: Id; why: string } | null {
  if (members.length === 0) return null;
  const [top, second] = scoreMembers(text, members);
  if (!top || top.score < PICK_FLOOR) return null;
  if (second && top.score < PICK_MARGIN * second.score) return null;
  return { botId: top.botId, why: `Mentions ${top.matched.slice(0, 2).join(' and ')}` };
}

/**
 * Whether a message carries on with the agent who answered last.
 *
 * Any of three: it is short ("and the second one?"), it answers a question
 * that agent asked, or the rules find nobody else it is about. The last is
 * what keeps a conversation with one person in it from bouncing between
 * agents on a stray word, while a message that plainly belongs to a teammate
 * ("now send the invoice") still goes to them.
 */
export function isFollowUp(input: {
  text: string;
  lastBotId: Id;
  /** The agent's last message asked the person something. */
  repliesToAsk: boolean;
  members: PickMember[];
}): boolean {
  if (input.repliesToAsk) return true;
  const words = input.text.trim().split(/\s+/).filter(Boolean).length;
  if (words <= FOLLOW_UP_WORDS) return true;
  const others = scoreMembers(input.text, input.members).filter((s) => s.botId !== input.lastBotId);
  return !others.some((s) => s.score >= PICK_FLOOR);
}

/* ------------------------------------------------------------------ */
/* The light model                                                     */
/* ------------------------------------------------------------------ */

const oneLine = (s: string, max: number): string => {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

/** The fixed prompt: the members, one per line, and the message. JSON out, one line. */
export function pickPrompt(text: string, members: PickMember[], recent: string[] = []): string {
  const roster = members
    .map((m) => `- ${m.name} — ${oneLine(m.role, 140) || 'no role given'} — apps: ${m.apps.length ? oneLine(m.apps.join(', '), 160) : 'none'}`)
    .join('\n');
  const context = recent.slice(-4).map((r) => `- ${oneLine(r, 300)}`).join('\n');
  return [
    'A person wrote to a team of AI agents in a shared channel without naming anyone. Decide who should answer.',
    'Reply with one line of JSON and nothing else:',
    '{"agent":"<name>","why":"<at most 12 words>"}',
    'Only when the message clearly needs several of them working together, instead:',
    '{"agents":["<name>","<name>"],"together":true,"why":"<at most 12 words>"}',
    'Use the names exactly as listed.',
    '',
    `The team:\n${roster}`,
    context ? `\nRecent messages:\n${context}` : '',
    `\nThe message:\n${text.slice(0, 2000)}`,
  ]
    .filter((l) => l !== '')
    .join('\n');
}

/**
 * The model's line, read defensively. Null for anything that does not name a
 * member: then the lead answers. A `together` answer names its first agent as
 * the pick and keeps the rest, for the team run (step 2) to act on.
 */
export function parsePickAnswer(answer: string, members: PickMember[]): PickedAgent | null {
  const m = /\{[\s\S]*\}/.exec(answer);
  if (!m) return null;
  let v: { agent?: unknown; agents?: unknown; together?: unknown; why?: unknown };
  try {
    v = JSON.parse(m[0]) as typeof v;
  } catch {
    return null;
  }
  const byName = new Map(members.map((b) => [b.name.trim().toLowerCase(), b.id]));
  const find = (name: unknown): Id | undefined =>
    typeof name === 'string' ? byName.get(name.replace(/^@/, '').trim().toLowerCase()) : undefined;
  const why = typeof v.why === 'string' && v.why.trim() ? oneLine(v.why, 100) : 'Seemed the best fit';

  if (v.together === true && Array.isArray(v.agents)) {
    const ids = [...new Set(v.agents.map(find).filter((id): id is Id => Boolean(id)))];
    if (ids.length >= 2) return { botId: ids[0]!, source: 'model', why, together: true, agents: ids };
    if (ids.length === 1) return { botId: ids[0]!, source: 'model', why };
  }
  const id = find(v.agent);
  return id ? { botId: id, source: 'model', why } : null;
}

/**
 * The team a `together` pick makes (step 2): the channel's lead when it is one
 * of those named, else the first named, then the rest -- at most
 * `maxTeammates` besides the lead, since split_work gives out that many parts
 * (MAX_SPLIT_TASKS) and anyone past it would be told they are on the work and
 * never asked. Null when the pick is not a team.
 */
export function teamOfPick(
  picked: PickedAgent | null,
  leadBotId: Id | null,
  maxTeammates: number,
): { lead: Id; agents: Id[] } | null {
  if (!picked?.together || (picked.agents?.length ?? 0) < 2) return null;
  const named = picked.agents!;
  const lead = leadBotId && named.includes(leadBotId) ? leadBotId : named[0]!;
  return { lead, agents: [lead, ...named.filter((id) => id !== lead)].slice(0, maxTeammates + 1) };
}
