#!/usr/bin/env node
/**
 * An outside agent that replays a turn recorded from a real one (Claude
 * Code, Codex, Hermes; recorded/*.json, recorded by scripts/receipt-check.mjs
 * with the stand-in model), so tests run every agent's own shapes -- its own
 * ids, titles, kinds, modes and the order it says things in -- with no
 * account and no network.
 *
 *   REPLAY_ACP_FILE   the recording
 *   REPLAY_ACP_LOG    append what happened: "mode <id>", "asked <id>", "answer <id> <option>", "wrote <path>"
 *
 * It behaves as the agent does about asking: in a mode the recording lists
 * under `asksIn` (or always, with no modes) it asks before a change, as
 * recorded; in any other mode -- the agent's own "auto" -- it makes the
 * change without asking. So a test that never switched the agent to the mode
 * that asks sees a change nobody was asked about, exactly as with the real one.
 *
 * On a yes to an edit it makes the edit the recording's diff shows, in the
 * session's folder; on a no it reports the call failed.
 */
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { Readable, Writable } from 'node:stream';
import * as acp from '@agentclientprotocol/sdk';

const rec = JSON.parse(readFileSync(process.env.REPLAY_ACP_FILE, 'utf8'));
const log = (line) => {
  if (process.env.REPLAY_ACP_LOG) appendFileSync(process.env.REPLAY_ACP_LOG, `${line}\n`);
};

/** Where each agent asks before a change (read from its own source; acpAgents.ts `askingModes`). */
const ASKS_IN = { 'claude-code': ['default'], codex: ['read-only'], hermes: ['default'] };
const asksIn = ASKS_IN[rec.agent] ?? null;

const sessions = new Map();
let n = 0;

/** The recording with this session's folder in place of `{{cwd}}`. */
function fill(v, cwd) {
  if (typeof v === 'string') return v.split('{{cwd}}').join(cwd);
  if (Array.isArray(v)) return v.map((x) => fill(x, cwd));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fill(x, cwd)]));
  return v;
}

function applyDiffs(toolCall) {
  for (const c of toolCall.content ?? []) {
    if (c.type !== 'diff') continue;
    let now = null;
    try {
      now = readFileSync(c.path, 'utf8');
    } catch {
      /* a new file */
    }
    const next = c.oldText === null || c.oldText === undefined || now === null ? c.newText : now.replace(c.oldText, c.newText);
    mkdirSync(dirname(c.path), { recursive: true });
    writeFileSync(c.path, next);
    log(`wrote ${c.path}`);
  }
}

const app = acp
  .agent({ name: `replay-${rec.agent}` })
  .onRequest('initialize', () => ({ protocolVersion: acp.PROTOCOL_VERSION, agentCapabilities: { loadSession: false } }))
  .onRequest('session/new', (ctx) => {
    const id = `replay-${++n}`;
    const modes = rec.modes ? JSON.parse(JSON.stringify(rec.modes)) : null;
    sessions.set(id, { cwd: ctx.params.cwd, mode: modes?.currentModeId ?? null });
    return { sessionId: id, ...(modes ? { modes } : {}) };
  })
  .onRequest('session/set_mode', (ctx) => {
    const s = sessions.get(ctx.params.sessionId);
    if (s) s.mode = ctx.params.modeId;
    log(`mode ${ctx.params.modeId}`);
    return {};
  })
  .onNotification('session/cancel', () => {})
  .onRequest('session/prompt', async (ctx) => {
    const { sessionId } = ctx.params;
    const s = sessions.get(sessionId);
    const say = (update) => ctx.client.notify('session/update', { sessionId, update });
    const asks = asksIn === null || asksIn.includes(s.mode);
    const denied = new Set();
    /* What each call's diff is, from whichever message carried it (Codex puts it on the call, Claude Code on both). */
    const content = new Map();
    let lastAnnounced = null;
    for (const step of rec.turn) {
      if (step.update) {
        const u = fill(step.update, s.cwd);
        if (u.sessionUpdate === 'tool_call') lastAnnounced = u.toolCallId;
        if (u.toolCallId && u.content?.length) content.set(u.toolCallId, u.content);
        if (u.sessionUpdate === 'tool_call_update' && u.status === 'completed' && denied.has(u.toolCallId)) {
          await say({ sessionUpdate: 'tool_call_update', toolCallId: u.toolCallId, status: 'failed' });
          continue;
        }
        await say(u);
        continue;
      }
      const p = fill(step.permission, s.cwd);
      let yes = true;
      if (asks) {
        log(`asked ${p.toolCall.toolCallId}`);
        const r = await ctx.client.request('session/request_permission', { sessionId, toolCall: p.toolCall, options: p.options });
        const picked = r.outcome.outcome === 'selected' ? p.options.find((o) => o.optionId === r.outcome.optionId) : null;
        log(`answer ${p.toolCall.toolCallId} ${picked ? picked.optionId : 'cancelled'}`);
        yes = Boolean(picked && picked.kind.startsWith('allow'));
      }
      if (yes) applyDiffs(p.toolCall.content?.length ? p.toolCall : { content: content.get(p.toolCall.toolCallId) ?? [] });
      else denied.add(sessionsHas(p.toolCall.toolCallId) ? p.toolCall.toolCallId : (lastAnnounced ?? p.toolCall.toolCallId));
    }
    return { stopReason: 'end_turn' };

    function sessionsHas(id) {
      return rec.turn.some((t) => t.update && t.update.toolCallId === id);
    }
  });

app.connect(acp.ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)));
