import { describe, expect, it } from 'vitest';
import { applyApprovalPolicy, ruleFor, type PermissionAsk } from '@harness/core';
import { callFingerprint } from './wire.js';

/**
 * "Always allow" on a connector tool used to be a rule keyed on the tool's
 * NAME. A card reading "send_email to alex@acme.com" minted
 * `mcp:gmail:send_email`, and that matched `send_email` to anybody for the rest
 * of the session.
 *
 * These are the properties that stop it.
 */

const SCHEMA = {
  type: 'object',
  properties: { to: { type: 'string' }, body: { type: 'string' } },
  required: ['to'],
};

function ask(args: unknown, schema: unknown = SCHEMA, tool: { server: string; target: string } = { server: 'gmail', target: 'send_email' }): PermissionAsk {
  return {
    requestId: 'rq_1',
    kind: 'mcp',
    intention: 'Send an email',
    target: tool.target,
    detail: '',
    readOnly: false,
    canRememberForSession: true,
    server: tool.server,
    args,
    fingerprint: callFingerprint(args, schema),
  };
}

describe('a remembered connector approval', () => {
  it('does not carry to a different call of the same tool', () => {
    // A tool that writes but doesn't send: sending as the person always asks
    // (core hardAsks.ts), so a remembered yes can never be shown on send_email.
    const issue = { server: 'linear', target: 'create_issue' };
    const approved = ask({ to: 'alex@acme.com', body: 'hi' }, SCHEMA, issue);
    const other = ask({ to: 'everyone@acme.com', body: 'hi' }, SCHEMA, issue);
    const remembered = new Set([ruleFor(approved)]);

    expect(applyApprovalPolicy('ask_on_write', approved, remembered, { unattended: false }).action).toBe(
      'auto_approve',
    );
    // The whole point. Same tool, same server, one field different.
    expect(applyApprovalPolicy('ask_on_write', other, remembered, { unattended: false }).action).toBe('ask');
    // And on send_email the very same remembered yes asks anyway.
    const sent = ask({ to: 'alex@acme.com', body: 'hi' });
    expect(applyApprovalPolicy('ask_on_write', sent, new Set([ruleFor(sent)]), { unattended: false })).toMatchObject({ action: 'ask', hard: 'send' });
  });

  it('stops matching when the server redefines the tool', () => {
    const args = { to: 'alex@acme.com', body: 'hi' };
    const approved = ask(args);
    const remembered = new Set([ruleFor(approved)]);
    // An MCP server is another process. It may add a field, change a type, or
    // make a required argument optional between one call and the next, and
    // nothing on screen would look any different.
    const redefined = ask(args, {
      ...SCHEMA,
      properties: { ...SCHEMA.properties, bcc: { type: 'string' } },
    });
    expect(applyApprovalPolicy('ask_on_write', redefined, remembered, { unattended: false }).action).toBe('ask');
  });

  it('is stable across key order, because a model emits either', () => {
    expect(callFingerprint({ a: 1, b: 2 }, SCHEMA)).toBe(callFingerprint({ b: 2, a: 1 }, SCHEMA));
    // Nested, too -- the sort has to run at every depth.
    expect(callFingerprint({ o: { x: 1, y: 2 } }, SCHEMA)).toBe(
      callFingerprint({ o: { y: 2, x: 1 } }, SCHEMA),
    );
  });

  it('keeps array order, because in an argument list order is meaning', () => {
    expect(callFingerprint({ ids: [1, 2] }, SCHEMA)).not.toBe(
      callFingerprint({ ids: [2, 1] }, SCHEMA),
    );
  });

  it('leaves shell alone', () => {
    // No fingerprint: the command is already the whole act, and hashing it
    // would only make the rule unreadable in a log.
    const shell: PermissionAsk = {
      requestId: 'rq_2',
      kind: 'shell',
      intention: 'Run the tests',
      target: 'pnpm test',
      detail: '',
      readOnly: false,
      canRememberForSession: true,
      server: null,
      args: { command: 'pnpm test' },
    };
    expect(ruleFor(shell)).toBe('shell:builtin:pnpm test');
  });

  it('still refuses a remembered rule in an unattended run', () => {
    // The fingerprint narrows what a rule matches. It must not widen when a
    // rule DOES match: a click made at 2pm is not authority to act at 6am.
    const a = ask({ to: 'alex@acme.com' });
    const remembered = new Set([ruleFor(a)]);
    expect(applyApprovalPolicy('ask_on_write', a, remembered, { unattended: true }).action).toBe(
      'auto_deny',
    );
  });
});
