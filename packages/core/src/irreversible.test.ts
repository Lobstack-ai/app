import { describe, expect, it } from 'vitest';
import { irreversibleFor, nameSaysFinal, toolWords } from './irreversible.js';

describe('irreversibleFor: whether a yes can be taken back', () => {
  it('a payment always, a read never', () => {
    expect(irreversibleFor({ kind: 'payment', target: 'checkout', readOnly: false })).toBe(true);
    expect(irreversibleFor({ kind: 'mcp', target: 'send_email', readOnly: true })).toBe(false);
  });

  it("the tool's own word outranks its name, both ways", () => {
    // A harness tool that says nothing can be undone, whatever it is called.
    expect(irreversibleFor({ kind: 'custom_tool', target: 'post_document', readOnly: false, irreversible: false })).toBe(false);
    expect(irreversibleFor({ kind: 'setup', target: 'delete_routine:daily', readOnly: false, irreversible: true })).toBe(true);
    // A connector tool its server annotated destructive, with an innocent name.
    expect(irreversibleFor({ kind: 'mcp', target: 'wipe', readOnly: false, irreversible: true })).toBe(true);
  });

  it('a publishing connector goes out in public', () => {
    expect(irreversibleFor({ kind: 'mcp', target: 'create_thread', readOnly: false, publishes: true })).toBe(true);
  });

  it('a connector tool that said nothing: its name', () => {
    expect(irreversibleFor({ kind: 'mcp', target: 'send-email', readOnly: false })).toBe(true);
    expect(irreversibleFor({ kind: 'mcp', target: 'slack.chat.postMessage', readOnly: false })).toBe(true);
    expect(irreversibleFor({ kind: 'mcp', target: 'github__rerun_workflow', readOnly: false })).toBe(false);
    // The server's name is not read: "deploy-tools" listing nothing final.
    expect(irreversibleFor({ kind: 'mcp', target: 'deploy-tools/list_items', readOnly: false })).toBe(false);
  });

  it('never a file change, a command, a URL or a sign-in', () => {
    for (const kind of ['write', 'shell', 'url', 'login'] as const) {
      expect(irreversibleFor({ kind, target: 'rm -rf delete', readOnly: false })).toBe(false);
    }
  });

  it('whole words only', () => {
    expect(toolWords('chat.postMessage')).toEqual(['chat', 'post', 'message']);
    expect(nameSaysFinal('postgres_query')).toBe(false);
    expect(nameSaysFinal('refund_charge')).toBe(true);
  });
});
