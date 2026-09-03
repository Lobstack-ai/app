/**
 * System prompt composition and approval policy.
 *
 * Prompt assembly is deliberately stable in ordering -- base, then identity,
 * then durable memory, then workspace knowledge -- because the prefix is what
 * the provider's cache keys on. Reshuffling it per turn quietly multiplies the
 * bill (see pricing.ts).
 */

import type { ApprovalPolicy, Bot, Workspace } from './domain.js';
import type { PermissionAsk } from './runtime.js';

export interface PromptParts {
  bot: Pick<Bot, 'name' | 'role' | 'systemPrompt' | 'profileMd'>;
  workspace: Pick<Workspace, 'name' | 'knowledgeMd'>;
  /** Other bots in the same channel, so handoff targets are addressable. */
  teammates: Array<{ name: string; role: string }>;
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
- When another bot is better suited to a part of the task, hand it off with the
  handoff_to_bot tool instead of doing it badly yourself.`;

export function composeSystemPrompt(parts: PromptParts): string {
  const sections: string[] = [BASE];

  sections.push(
    `## Who you are\n\nYour name is ${parts.bot.name}.` +
      (parts.bot.role ? ` Your job: ${parts.bot.role}.` : ''),
  );

  if (parts.bot.systemPrompt.trim()) {
    sections.push(`## Your instructions\n\n${parts.bot.systemPrompt.trim()}`);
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
      `## Your teammates\n\nYou can hand work to any of these with handoff_to_bot:\n\n${list}`,
    );
  }

  return sections.join('\n\n');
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
  if (remembered.has(ruleFor(ask))) {
    return { action: 'auto_approve', reason: 'You previously chose to always allow this.' };
  }

  if (policy === 'auto') {
    return { action: 'auto_approve', reason: 'This bot runs without approvals.' };
  }

  if (policy === 'ask_on_write' && ask.readOnly) {
    return { action: 'auto_approve', reason: 'Read-only call.' };
  }

  if (opts.unattended) {
    // A scheduled run with nobody watching. Denying is the safe default: the
    // run fails visibly instead of taking an unreviewed action at 6am.
    return {
      action: 'auto_deny',
      reason: 'No one was available to approve this during a scheduled run.',
    };
  }

  return { action: 'ask' };
}

/**
 * The stored form of "always allow this".
 *
 * Scoped to the kind and the target rather than the exact arguments, so
 * approving one `gmail/send_message` does not have to be re-approved for the
 * next recipient -- but approving a read of one file does not silently approve
 * a shell command.
 */
export function ruleFor(ask: PermissionAsk): string {
  const server = ask.server ?? 'builtin';
  return `${ask.kind}:${server}:${ask.target}`;
}
