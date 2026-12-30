import type { Bot, MethodParams } from '@harness/core';

/**
 * Turn an edited bot back into a `bot.update` patch.
 *
 * WHY THIS IS A FUNCTION AND NOT SIX LINES INSIDE THE SAVE HANDLER
 *
 * It was six lines inside the save handler, listing the fields one at a time,
 * and `skillIds` was not among them -- so the Skills checkboxes in the profile
 * wrote to the draft, showed as ticked, and were discarded on every save. The
 * identical mistake had already been made on the other side of the wire, where
 * `bot.create` declared `skillIds`, accepted it in the repo, and dropped it in
 * the handler. A hand-maintained field list is the shape of the bug, so this
 * one is pulled out where a test can hold it against the domain type.
 *
 * What is NOT here is the whole content of the decision: identity and
 * bookkeeping. `id` and `workspaceId` are not the user's to change, `archived`
 * belongs to `bot.archive`, and the timestamps are the daemon's.
 */
export function botPatch(draft: Bot): MethodParams['bot.update']['patch'] {
  return {
    name: draft.name,
    role: draft.role,
    systemPrompt: draft.systemPrompt,
    profileMd: draft.profileMd,
    modelPolicy: draft.modelPolicy,
    connectorIds: draft.connectorIds,
    skillIds: draft.skillIds,
    approvalPolicy: draft.approvalPolicy,
    budgetUsd: draft.budgetUsd,
    // The repository this bot works in, and therefore whether it is offered
    // `shell` at all. Editable for the same reason connectors are: it is a
    // capability the user grants, not something the daemon decides.
    repoId: draft.repoId,
    // The picture. Checked by the daemon, which refuses anything but a stock
    // id or a small PNG, JPEG or WebP.
    avatar: draft.avatar,
    // Who this bot's runs are billed to, over the workspace's. Checked by the
    // daemon, which refuses a name the Gateway could not take as a tag.
    billTo: draft.billTo,
    // Where the thinking dial starts for this bot. Null is Deliberate.
    thinkingDefault: draft.thinkingDefault ?? null,
    // Bots that learn, step 2: whether it looks back and writes episodes, and
    // what it may spend doing so a day. Absent from an older daemon's bot:
    // not sent, so the daemon's defaults stand.
    ...(draft.learningEnabled !== undefined ? { learningEnabled: draft.learningEnabled } : {}),
    ...(draft.learningBudgetUsd !== undefined ? { learningBudgetUsd: draft.learningBudgetUsd } : {}),
    // Step 4: whether it may offer to stop asking for what it has earned.
    ...(draft.autonomyEnabled !== undefined ? { autonomyEnabled: draft.autonomyEnabled } : {}),
    // What runs it (agentRuntime.ts): null for the workspace's runtime. Always
    // sent, so moving an agent back to the workspace's runtime is written too.
    runtime: draft.runtime ?? null,
    // How it picks its model: a preset and its own limits (modelRouting.ts).
    // Absent from an older daemon's bot, and then not sent.
    ...(draft.routing !== undefined ? { routing: draft.routing } : {}),
    // Clearer permissions (migration 48): the agent's approval rules and the
    // connector tools turned off for it. Absent from an older daemon's bot:
    // not sent, so nothing is written that it would not read back.
    ...(draft.approvalRules !== undefined ? { approvalRules: draft.approvalRules } : {}),
    ...(draft.toolsOff !== undefined ? { toolsOff: draft.toolsOff } : {}),
  };
}

/** What the profile editor deliberately does not send. See `botPatch`. */
export const UNEDITABLE_BOT_FIELDS = [
  'id',
  'workspaceId',
  'archived',
  'createdAt',
  'updatedAt',
] as const;
