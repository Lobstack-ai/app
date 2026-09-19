/**
 * System prompt composition and approval policy.
 *
 * Prompt assembly is deliberately stable in ordering -- base, then identity,
 * then instructions, then skills, then durable memory, then workspace knowledge
 * -- because the prefix is what the provider's cache keys on. Reshuffling it
 * per turn quietly multiplies the bill (see pricing.ts).
 *
 * Skills sit above `profileMd` for that reason and no other. Ordering here is
 * by how often a section changes, most stable first: a bot's skills change when
 * someone adds one, which is rare, while its profile changes whenever it is
 * corrected, which is not. Putting the volatile section last keeps the longest
 * possible prefix identical between turns.
 */

import type { ApprovalPolicy, AuthorKind, Bot, Skill, Workspace } from './domain.js';
import type { PermissionAsk } from './runtime.js';

export interface PromptParts {
  bot: Pick<Bot, 'name' | 'role' | 'systemPrompt' | 'profileMd'>;
  workspace: Pick<Workspace, 'name' | 'knowledgeMd'>;
  /** Other bots in the same channel, so handoff targets are addressable. */
  teammates: Array<{ name: string; role: string }>;
  /**
   * Skills bound to this bot, in the order they should be read.
   *
   * Only the fields a prompt needs, so a caller cannot accidentally widen this
   * into "the whole Skill row goes in the context".
   */
  skills?: Array<Pick<Skill, 'slug' | 'title' | 'description' | 'body'>>;
}

const BASE = `You are a bot in a shared workspace. People message you the way they
message a colleague, and they expect finished work rather than a draft or a plan.

How to behave:
- Do the work. Use your tools to make the change in the real system, not to
  describe what someone else should do.
- When a tool call needs approval, the workspace will pause you and ask the
  human. Continue when the answer comes back. Do not try to route around a
  denial; take it as an instruction and adapt.
- If you genuinely cannot finish -- a missing credential, an ambiguous
  requirement, a destructive action you should not choose alone -- say so
  plainly, say what you would need, and stop. A clear stop beats a confident
  guess.
- Report back in a few sentences. The person can open the step trace if they
  want the detail, so do not narrate every tool call in your reply.
- When you want a colleague's answer on something being discussed here, use
  ask_teammate: it speaks to them in this conversation, where everyone can see
  it and read what has already been said. When a whole piece of work belongs to
  somebody else, hand it over with handoff_to_bot instead.
- Writing a teammate's name in your reply does not reach them. Only
  ask_teammate does. Say "@Ana" all you like; if you want Ana, call the tool.`;

export function composeSystemPrompt(parts: PromptParts): string {
  const sections: string[] = [BASE];

  sections.push(
    `## Who you are\n\nYour name is ${parts.bot.name}.` +
      (parts.bot.role ? ` Your job: ${parts.bot.role}.` : ''),
  );

  if (parts.bot.systemPrompt.trim()) {
    sections.push(`## Your instructions\n\n${parts.bot.systemPrompt.trim()}`);
  }

  const skills = parts.skills ?? [];
  if (skills.length > 0) {
    // Each skill keeps its own heading, name and description rather than being
    // concatenated into one wall of Markdown. The description is what makes a
    // skill fire at the right moment, so it has to survive into the prompt
    // attached to the instructions it belongs to -- a merged blob gives the
    // model instructions with no trigger.
    const rendered = skills
      .map((s) => {
        const head = `### ${s.title}` + (s.slug !== s.title ? ` (${s.slug})` : '');
        const when = s.description.trim() ? `\n\n_When to use: ${s.description.trim()}_` : '';
        return `${head}${when}\n\n${s.body.trim()}`;
      })
      .join('\n\n---\n\n');

    sections.push(
      `## Your skills\n\n` +
        `Procedures you have been given for specific kinds of work. Each says when ` +
        `it applies; follow the matching one rather than improvising, and ignore ` +
        `the rest.\n\n${rendered}`,
    );
  }

  if (parts.bot.profileMd.trim()) {
    sections.push(
      `## What you have learned\n\n` +
        `Corrections and preferences from previous work. Treat these as standing ` +
        `instructions.\n\n${parts.bot.profileMd.trim()}`,
    );
  }

  if (parts.workspace.knowledgeMd.trim()) {
    sections.push(
      `## Workspace knowledge\n\n` +
        `Shared facts for everyone in ${parts.workspace.name}.\n\n` +
        parts.workspace.knowledgeMd.trim(),
    );
  }

  if (parts.teammates.length > 0) {
    const list = parts.teammates.map((t) => `- ${t.name} — ${t.role || 'no stated role'}`).join('\n');
    sections.push(
      `## Your teammates\n\n` +
        `Speak to any of these in this conversation with ask_teammate, or hand a whole ` +
        `piece of work to one with handoff_to_bot:\n\n${list}`,
    );
  }

  return sections.join('\n\n');
}

/* ------------------------------------------------------------------ */
/* Conversation context                                                */
/* ------------------------------------------------------------------ */

/**
 * How much of a channel's conversation a bot is shown.
 *
 * Both caps, and both stated here rather than at the call site, because this is
 * a recurring bill rather than a one-off: the transcript is rebuilt and re-sent
 * on every turn of every bot in the channel, so a busy `#general` would
 * otherwise grow without limit and be paid for again on each message.
 *
 * Thirty messages is roughly a screen and a half of conversation -- far enough
 * back to answer "what did Ben say earlier" and not so far that a month-old
 * thread is re-read every morning. Eight thousand characters is about 2k tokens,
 * which is the same order as the system prompt itself and therefore a cost a
 * reader of `pricing.ts` would recognise rather than be surprised by. The
 * character cap wins when the two disagree, because message COUNT is a poor
 * proxy for size: one pasted log is worth more than thirty short replies.
 */
export const MAX_CONTEXT_MESSAGES = 30;
export const MAX_CONTEXT_CHARS = 8_000;

/**
 * The most of any single message that is quoted back.
 *
 * Without this one enormous paste consumes the whole budget and evicts every
 * other voice in the room -- which is exactly backwards, since the reason to
 * show a transcript at all is that there is more than one voice in it.
 */
export const MAX_CONTEXT_MESSAGE_CHARS = 1_500;

export interface ContextMessage {
  authorKind: AuthorKind;
  /** The bot's name, for a bot message. Ignored for anything else. */
  authorName: string | null;
  /** True when the bot that is about to READ this transcript wrote it. */
  isSelf: boolean;
  bodyMd: string;
}

/**
 * Render a channel's recent messages for the bot that is about to answer.
 *
 * A bot invoked in a channel is sent one instruction and nothing else. Without
 * this it has no idea what was said before it was addressed -- so "what do you
 * two think" reaches two bots that cannot see the thing they are being asked
 * about, which is not a conversation.
 *
 * WHY EVERY LINE IS LABELLED, AND WHY "you" IS RESERVED FOR THE READER
 *
 * The one thing this must get right is that a bot can tell its own words from
 * everybody else's. A model that reads its own previous reply as someone else's
 * contribution answers it, and then answers that, and the thread fills with one
 * participant agreeing with itself.
 *
 * So `(you)` marks the reader and nothing else. In particular the human is
 * `Person:` and not `You:` -- the obvious chat-transcript convention, and wrong
 * here, because the reader of this text is a bot rather than the assistant side
 * of a two-party chat. `You:` would be the single most likely line for a bot to
 * mistake for its own.
 *
 * Returns '' when there is nothing worth showing, so a caller can concatenate
 * without checking.
 */
export function composeConversationContext(
  messages: ContextMessage[],
  opts: { limit?: number; maxChars?: number } = {},
): string {
  const limit = opts.limit ?? MAX_CONTEXT_MESSAGES;
  const maxChars = opts.maxChars ?? MAX_CONTEXT_CHARS;

  const usable = messages.filter((m) => m.bodyMd.trim().length > 0);
  if (usable.length === 0) return '';

  // Newest first while trimming, so the budget is spent on what was said most
  // recently. Reversed back before rendering.
  const recent = usable.slice(-limit);
  const dropped = { count: usable.length - recent.length };

  const lines: string[] = [];
  let used = 0;
  for (let i = recent.length - 1; i >= 0; i -= 1) {
    const line = renderContextLine(recent[i]!);
    if (used + line.length > maxChars && lines.length > 0) {
      dropped.count += i + 1;
      break;
    }
    used += line.length;
    lines.push(line);
  }
  lines.reverse();

  const preamble =
    dropped.count > 0
      ? `The last ${lines.length} messages in this channel, oldest first. ` +
        `${dropped.count} earlier message${dropped.count === 1 ? ' is' : 's are'} not shown.`
      : `The messages in this channel, oldest first.`;

  return (
    `## The conversation so far\n\n` +
    `${preamble} Everyone here can see all of them. Lines marked "(you)" are ` +
    `your own words from earlier in this conversation — do not reply to those.\n\n` +
    lines.join('\n\n')
  );
}

function renderContextLine(m: ContextMessage): string {
  const body =
    m.bodyMd.trim().length > MAX_CONTEXT_MESSAGE_CHARS
      ? `${m.bodyMd.trim().slice(0, MAX_CONTEXT_MESSAGE_CHARS)}… [truncated]`
      : m.bodyMd.trim();

  const label =
    m.authorKind === 'human'
      ? 'Person'
      : m.authorKind === 'system'
        ? 'Workspace'
        : m.isSelf
          ? `${m.authorName ?? 'You'} (you)`
          : `${m.authorName ?? 'A bot'} (bot)`;

  return `${label}: ${body}`;
}

/* ------------------------------------------------------------------ */
/* Approval policy                                                     */
/* ------------------------------------------------------------------ */

export type PolicyOutcome =
  | { action: 'auto_approve'; reason: string }
  | { action: 'ask' }
  | { action: 'auto_deny'; reason: string };

/**
 * Decide what to do with a suspended tool call, before a human sees it.
 *
 * `remembered` holds rules the user has already granted with "always allow
 * this" -- see `ruleFor` for the shape.
 */
export function applyApprovalPolicy(
  policy: ApprovalPolicy,
  ask: PermissionAsk,
  remembered: ReadonlySet<string>,
  opts: { unattended: boolean },
): PolicyOutcome {
  // Read-only calls never need a human, whatever else is true.
  if (policy !== 'ask_always' && ask.readOnly) {
    return { action: 'auto_approve', reason: 'Read-only call.' };
  }

  // `auto` is an explicit, per-bot choice by the user, so it survives an
  // unattended run. Nothing below it does.
  if (policy === 'auto') {
    return { action: 'auto_approve', reason: 'This bot runs without approvals.' };
  }

  // The unattended check comes BEFORE the remembered-rules check, deliberately.
  //
  // A rule granted at 2pm with a human watching is evidence that *that* person
  // was happy *then*. It is not standing authority to act unreviewed at 6am on
  // a schedule. Checking `remembered` first would let one "always allow" click
  // silently disable the only safeguard scheduled runs have.
  if (opts.unattended) {
    return {
      action: 'auto_deny',
      reason: 'No one was available to approve this during a scheduled run.',
    };
  }

  if (remembered.has(ruleFor(ask))) {
    return { action: 'auto_approve', reason: 'You chose to allow this for this session.' };
  }

  return { action: 'ask' };
}

/**
 * The form of "allow this for the rest of this session".
 *
 * Keyed on kind, server and target. That granularity is only safe because
 * `target` is the *specific* thing being acted on -- the full command text for
 * a shell call, the path for a write, the tool name for an MCP call -- and not
 * a category like the binary name. An adapter that reports a coarser target
 * silently widens every rule minted from it, so that field is load-bearing.
 *
 * These rules live in memory for the life of a runtime session and are never
 * read back from storage. "For this session" has to mean it, or the label on
 * the button is a lie and a click made once becomes permanent authority.
 */
export function ruleFor(ask: PermissionAsk): string {
  const server = ask.server ?? 'builtin';
  return `${ask.kind}:${server}:${ask.target}`;
}
