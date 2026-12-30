import { describe, expect, it } from 'vitest';
import { matchApprovalRule, ruleSubject, sanitizeApprovalRules } from './approvalRules.js';
import { accessNote, accessRefusal, accessRefusedLine, cleanAccess, DEFAULT_ACCESS, NO_ACCESS, toolAllowed, type AccessAsk } from './agentAccess.js';

const ask = (a: Partial<AccessAsk>): AccessAsk => ({ kind: 'mcp', server: null, target: '', ...a });

describe('what an agent can use on this computer', () => {
  it('leaves agents made before it as they were, and mail and calendar shut', () => {
    expect(cleanAccess(null)).toEqual(DEFAULT_ACCESS);
    for (const a of [ask({ kind: 'shell', target: 'ls' }), ask({ kind: 'write', target: 'a.md' }), ask({ server: 'browser', target: 'browser_click' }), ask({ kind: 'payment', target: 'plan' }), ask({ server: 'slack', target: 'post_message' })]) {
      expect(accessRefusal(DEFAULT_ACCESS, a, true)).toBeNull();
    }
    expect(toolAllowed(DEFAULT_ACCESS, 'read_my_mail')).toBe(false);
  });

  it('ignores a place or a level it does not know', () => {
    expect(cleanAccess({ mail: 'everything', web: 'read', house: 'save', money: 'save' })).toEqual({ ...DEFAULT_ACCESS, web: 'read' });
  });

  it('refuses every place once it is all taken away', () => {
    const calls: AccessAsk[] = [
      ask({ kind: 'shell', target: 'ls' }), ask({ kind: 'read', target: 'a.md', readOnly: true }), ask({ kind: 'write', target: 'a.md' }), ask({ kind: 'files', target: '/home/me/x' }),
      ask({ server: 'browser', target: 'browser_read', readOnly: true }), ask({ kind: 'url', target: 'https://a.example' }), ask({ kind: 'payment', target: 'p' }),
      ask({ server: 'gmail', target: 'send_email' }), ask({ kind: 'custom_tool', server: 'harness', target: 'read_my_mail', readOnly: true }),
    ];
    for (const c of calls) expect(accessRefusal(NO_ACCESS, c, false), JSON.stringify(c)).toMatch(/not given this agent access/);
    expect(accessNote(NO_ACCESS)).toContain('sending as you');
  });

  it('lets it look and not touch', () => {
    const look = cleanAccess({ web: 'read', files: 'read', code: 'read', mail: 'read' });
    expect(accessRefusal(look, ask({ server: 'browser', target: 'browser_open', readOnly: true }), false)).toBeNull();
    expect(accessRefusal(look, ask({ server: 'browser', target: 'browser_click' }), false)).toMatch(/look at the web/);
    expect(accessRefusal(look, ask({ kind: 'write', target: 'a.md' }), false)).toMatch(/files on this computer/);
    expect(accessRefusal(look, ask({ kind: 'write', target: 'a.ts' }), true)).toMatch(/code/);
    expect(toolAllowed(look, 'read_my_mail')).toBe(true);
    expect(toolAllowed(look, 'save_mail_draft')).toBe(false);
  });

  it('does not take a connector away when only sending is', () => {
    const quiet = cleanAccess({ send: 'none' });
    expect(accessRefusal(quiet, ask({ server: 'slack', target: 'post_message' }), false)).toMatch(/sending as you/);
    expect(accessRefusal(quiet, ask({ server: 'slack', target: 'list_channels', readOnly: true }), false)).toBeNull();
  });
});

describe('an app it may only read', () => {
  const rule = sanitizeApprovalRules([{ id: 'app_gmail', kind: null, server: 'gmail', tool: null, changes: true, decision: 'deny', source: 'app' }]);
  const call = (target: string, readOnly: boolean) => ({ requestId: '', kind: 'mcp' as const, intention: '', target, detail: '', readOnly, canRememberForSession: false, server: 'gmail', args: null });
  it('refuses a change and nothing else', () => {
    expect(matchApprovalRule(rule, call('create_draft', false))?.decision).toBe('deny');
    expect(matchApprovalRule(rule, call('search', true))).toBeNull();
    expect(ruleSubject(rule[0]!, () => 'Gmail')).toBe('Changing anything on Gmail');
  });
  it('tells the person whose setting stopped it, and nothing meant for the agent', () => {
    const save = ask({ kind: 'files', target: 'save:/home/me/a.md' });
    expect(accessRefusedLine('Ledger', { ...DEFAULT_ACCESS, files: 'read' }, save, false)).toBe('Ledger may only look at files on this computer, so it changed nothing');
    expect(accessRefusedLine('Ledger', NO_ACCESS, save, false)).toBe('Ledger has no access to files on this computer, so it did nothing there');
    expect(accessRefusedLine('Ledger', DEFAULT_ACCESS, save, false)).toBeNull();
  });
});
