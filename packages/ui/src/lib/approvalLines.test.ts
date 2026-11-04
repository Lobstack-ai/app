import { describe, expect, it } from 'vitest';
import { cantUndo, toolWords, whyLine } from './approvalLines.js';

describe('the lines of one approval card (UX 16)', () => {
  it('why is the first line of what was asked, quoted', () => {
    expect(whyLine('Check the payout export\nand tell me')).toBe('Part of “Check the payout export”');
    expect(whyLine('   ')).toBeNull();
    expect(whyLine(null)).toBeNull();
  });

  it('says it can’t be undone for a send, a delete or a payment', () => {
    expect(cantUndo({ kind: 'mcp', target: 'resend/send-email' })).toBe(true);
    expect(cantUndo({ kind: 'mcp', target: 'slack/chat.postMessage' })).toBe(true);
    expect(cantUndo({ kind: 'custom_tool', target: 'drive/delete_file' })).toBe(true);
    expect(cantUndo({ kind: 'payment', target: 'wallet' })).toBe(true);
  });

  it('and never where a yes can be taken back, or nothing changes', () => {
    expect(cantUndo({ kind: 'mcp', target: 'github/rerun_workflow' })).toBe(false);
    expect(cantUndo({ kind: 'mcp', target: 'resend/send-email' }, true)).toBe(false);
    expect(cantUndo({ kind: 'write', target: '2 files in services/api-gateway' })).toBe(false);
    expect(cantUndo({ kind: 'shell', target: 'rm -rf build' })).toBe(false);
    // A word inside another word is not the verb: "postgres" is not "post".
    expect(cantUndo({ kind: 'mcp', target: 'postgres/query' })).toBe(false);
    expect(toolWords('chat.postMessage')).toEqual(['chat', 'post', 'message']);
  });
});
