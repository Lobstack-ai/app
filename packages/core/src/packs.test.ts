import { describe, expect, it } from 'vitest';
import {
  APPROVAL_POLICY_LABELS,
  PACK_APPROVAL_POLICIES,
  PACK_FORMAT,
  PACK_MAX_BYTES,
  approvalPoliciesTightestFirst,
  compareAllowlist,
  compareApproval,
  compareBudget,
  compareEnabled,
  compareGrants,
  compareRepoFilter,
  packFileName,
  packNeeds,
  parsePack,
  planCreate,
  planReplace,
  planUpdate,
  samePackData,
  serialisePack,
  tighterApproval,
  type Pack,
  type PackItem,
  type PackItemOf,
} from './packs.js';

const AT = '2026-09-29T12:00:00.000Z';

function bot(over: Partial<PackItemOf<'bot'>['data']> = {}, meta: Partial<PackItemOf<'bot'>> = {}): PackItemOf<'bot'> {
  return {
    kind: 'bot',
    id: 'shr_bot_coder',
    version: 1,
    editedBy: 'Maaz',
    editedAt: AT,
    data: {
      name: 'Coder',
      avatar: null,
      role: 'writes code',
      systemPrompt: 'You write code.',
      modelPolicy: { primary: 'gpt-5', light: 'gpt-5-mini' },
      approvalPolicy: 'ask_on_write',
      budgetUsd: 20,
      connectorKinds: ['github'],
      customConnectors: [],
      skillSlugs: ['code-review'],
      worksOnRepo: true,
      ...over,
    },
    ...meta,
  };
}

function routine(over: Partial<PackItemOf<'routine'>['data']> = {}, meta: Partial<PackItemOf<'routine'>> = {}): PackItemOf<'routine'> {
  return {
    kind: 'routine',
    id: 'shr_rtn_daily',
    version: 1,
    editedBy: 'Maaz',
    editedAt: AT,
    data: {
      bot: 'shr_bot_coder',
      name: 'Daily report',
      instructionMd: 'Write the report.',
      scheduleCron: '0 9 * * 1-5',
      toolAllowlist: ['github/list_issues'],
      enabled: false,
      ...over,
    },
    ...meta,
  };
}

function trigger(over: Partial<PackItemOf<'trigger'>['data']> = {}, meta: Partial<PackItemOf<'trigger'>> = {}): PackItemOf<'trigger'> {
  return {
    kind: 'trigger',
    id: 'shr_trg_ci',
    version: 1,
    editedBy: 'Maaz',
    editedAt: AT,
    data: {
      bot: 'shr_bot_coder',
      name: 'CI failed',
      triggerKind: 'ci_failed',
      instructionMd: 'Look at the failure.',
      toolAllowlist: [],
      repoFilter: 'lobstack/app',
      actorLogin: null,
      enabled: false,
      ...over,
    },
    ...meta,
  };
}

function connector(over: Partial<PackItemOf<'connector'>['data']> = {}, meta: Partial<PackItemOf<'connector'>> = {}): PackItemOf<'connector'> {
  return {
    kind: 'connector',
    id: 'shr_con_internal',
    version: 1,
    editedBy: 'Maaz',
    editedAt: AT,
    data: { connectorKind: 'http-mcp', label: 'Internal', url: 'https://mcp.example.com/sse', ...over },
    ...meta,
  };
}

function pack(items: PackItem[], over: Partial<Pack> = {}): Pack {
  return {
    lobstackPack: PACK_FORMAT,
    name: 'Engineering',
    exportedAt: AT,
    exportedBy: 'Maaz',
    items,
    ...over,
  };
}

function text(value: unknown): string {
  return JSON.stringify(value);
}

/* ------------------------------------------------------------------ */

describe('the pack schema', () => {
  it('reads a whole pack and writes it back the same', () => {
    const p = pack([
      bot(),
      routine(),
      trigger(),
      connector(),
      {
        kind: 'skill',
        id: 'shr_skl_review',
        version: 3,
        editedBy: null,
        editedAt: AT,
        data: {
          slug: 'code-review',
          title: 'Code review',
          description: 'Review a diff.',
          body: '# Review\n',
          skillVersion: '1.0.0',
          author: 'Lobstack',
          license: 'MIT',
          category: 'Engineering',
          tags: ['code'],
        },
      },
      {
        kind: 'template',
        id: 'shr_tpl_triage',
        version: 1,
        editedBy: 'Maaz',
        editedAt: AT,
        data: {
          name: 'Triage',
          role: 'sorts what came in',
          blurb: 'Sorts the inbox.',
          systemPrompt: 'Sort it.',
          approvalPolicy: 'ask_on_write',
          connectorKinds: ['gmail'],
          skillSlugs: [],
        },
      },
      { kind: 'knowledge', id: 'shr_kno_ws', version: 2, editedBy: 'Maaz', editedAt: AT, data: { markdown: '# Us' } },
    ]);
    const parsed = parsePack(serialisePack(p));
    expect(parsed).toEqual({ ok: true, pack: p });
  });

  it('drops local ids, secrets and notes a file was edited to carry', () => {
    const b = bot() as unknown as { data: Record<string, unknown> };
    b.data.connectorIds = ['con_123'];
    b.data.skillIds = ['skl_1'];
    b.data.repoId = 'repo_1';
    b.data.profileMd = '- Brandon lives in Chicago';
    b.data.credentialRef = 'vault:x';
    const c = connector() as unknown as { data: Record<string, unknown> };
    c.data.authorization = 'Bearer secret';
    const parsed = parsePack(text(pack([b as unknown as PackItem, c as unknown as PackItem])));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const out = JSON.stringify(parsed.pack);
    for (const leaked of ['con_123', 'skl_1', 'repo_1', 'Chicago', 'vault:x', 'Bearer secret']) {
      expect(out).not.toContain(leaked);
    }
  });

  it('refuses the same item twice', () => {
    const r = parsePack(text(pack([bot(), bot()])));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.problem).toMatch(/appears twice/);
  });

  it('refuses a routine or trigger whose bot is not in the file', () => {
    expect(parsePack(text(pack([routine()]))).ok).toBe(false);
    expect(parsePack(text(pack([trigger()]))).ok).toBe(false);
    const r = parsePack(text(pack([routine()])));
    if (!r.ok) expect(r.problem).toMatch(/Daily report.*not in this file/);
  });

  it('refuses a bot whose custom connector is not in the file', () => {
    const r = parsePack(text(pack([bot({ customConnectors: ['shr_con_missing'] })])));
    expect(r.ok).toBe(false);
  });

  it('allows one knowledge page, not two', () => {
    const k = (id: string): PackItem => ({ kind: 'knowledge', id, version: 1, editedBy: null, editedAt: AT, data: { markdown: '' } });
    expect(parsePack(text(pack([k('shr_k_1')]))).ok).toBe(true);
    expect(parsePack(text(pack([k('shr_k_1'), k('shr_k_2')]))).ok).toBe(false);
  });

  it('refuses an approval setting it does not know', () => {
    const b = bot() as unknown as { data: Record<string, unknown> };
    b.data.approvalPolicy = 'yolo';
    expect(parsePack(text(pack([b as unknown as PackItem]))).ok).toBe(false);
  });

  it('refuses a picture the app would not show', () => {
    expect(parsePack(text(pack([bot({ avatar: 'https://evil.example/x.png' })]))).ok).toBe(false);
    expect(parsePack(text(pack([bot({ avatar: null })]))).ok).toBe(true);
  });

  it('needs an address for an HTTP connector and a command for a command one', () => {
    expect(parsePack(text(pack([connector({ url: undefined })]))).ok).toBe(false);
    expect(parsePack(text(pack([connector({ connectorKind: 'stdio-mcp', url: undefined })]))).ok).toBe(false);
    expect(
      parsePack(text(pack([connector({ connectorKind: 'stdio-mcp', url: undefined, command: 'npx', args: '-y x' })]))).ok,
    ).toBe(true);
  });

  it('refuses a version below 1, a slug with capitals and a bad id', () => {
    expect(parsePack(text(pack([bot({}, { version: 0 })]))).ok).toBe(false);
    expect(parsePack(text(pack([bot({ skillSlugs: ['Code Review'] })]))).ok).toBe(false);
    expect(parsePack(text(pack([bot({}, { id: 'a b' })]))).ok).toBe(false);
  });

  it('says plainly what is wrong with a file that is not a pack', () => {
    expect(parsePack('not json')).toEqual({ ok: false, problem: expect.stringMatching(/not an agents file/) });
    expect(parsePack('{"hello":1}')).toEqual({ ok: false, problem: expect.stringMatching(/not exported from the Lobstack app/) });
    expect(parsePack(text({ ...pack([]), lobstackPack: 2 }))).toEqual({
      ok: false,
      problem: expect.stringMatching(/newer version of the app/),
    });
    expect(parsePack('x'.repeat(PACK_MAX_BYTES + 1))).toEqual({ ok: false, problem: expect.stringMatching(/MB/) });
  });

  it('reads a file that starts with a byte order mark', () => {
    expect(parsePack(`﻿${text(pack([]))}`).ok).toBe(true);
  });

  it('names the file after the workspace', () => {
    expect(packFileName('Lobstack Eng')).toBe('lobstack-eng.lobstack.json');
    expect(packFileName('   ')).toBe('agents.lobstack.json');
  });
});

/* ------------------------------------------------------------------ */

describe('compareApproval, derived from applyApprovalPolicy', () => {
  it('orders the policies from the one that stops the most', () => {
    expect(approvalPoliciesTightestFirst()).toEqual(['ask_always', 'ask_on_write', 'auto']);
  });

  const order = ['ask_always', 'ask_on_write', 'auto'] as const;
  for (const local of order) {
    for (const incoming of order) {
      const expected = local === incoming ? 'same' : order.indexOf(incoming) < order.indexOf(local) ? 'tighter' : 'looser';
      it(`${local} -> ${incoming} is ${expected}`, () => {
        expect(compareApproval(local, incoming)).toBe(expected);
      });
    }
  }

  it('counts a value it does not know as looser, whatever the local one', () => {
    for (const local of PACK_APPROVAL_POLICIES) {
      expect(compareApproval(local, 'never_ask_v2')).toBe('looser');
      expect(compareApproval(local, '')).toBe('looser');
    }
    expect(compareApproval('mystery', 'mystery')).toBe('looser');
  });

  it('from an unknown local value, takes only the setting that stops everything', () => {
    expect(compareApproval('mystery', 'ask_always')).toBe('tighter');
    expect(compareApproval('mystery', 'ask_on_write')).toBe('looser');
    expect(compareApproval('mystery', 'auto')).toBe('looser');
  });

  it('tighterApproval picks the stricter of two', () => {
    expect(tighterApproval('auto', 'ask_on_write')).toBe('ask_on_write');
    expect(tighterApproval('ask_always', 'ask_on_write')).toBe('ask_always');
    expect(tighterApproval('ask_on_write', 'ask_on_write')).toBe('ask_on_write');
  });

  it('has words for every policy', () => {
    expect(APPROVAL_POLICY_LABELS.auto).toBe('Never ask');
  });
});

describe('the other comparisons', () => {
  it('budget: 0 is no cap, so it is the loosest', () => {
    expect(compareBudget(20, 20)).toBe('same');
    expect(compareBudget(20, 10)).toBe('tighter');
    expect(compareBudget(20, 30)).toBe('looser');
    expect(compareBudget(20, 0)).toBe('looser');
    expect(compareBudget(0, 5)).toBe('tighter');
    expect(compareBudget(0, 0)).toBe('same');
    expect(compareBudget(20, Number.NaN)).toBe('looser');
    expect(compareBudget(20, -1)).toBe('looser');
  });

  it('routine allowlist: empty means anything', () => {
    expect(compareAllowlist(['a'], ['a'], 'anything')).toBe('same');
    expect(compareAllowlist(['b', 'a'], ['a', 'b'], 'anything')).toBe('same');
    expect(compareAllowlist(['a', 'b'], ['a'], 'anything')).toBe('tighter');
    expect(compareAllowlist(['a'], ['a', 'b'], 'anything')).toBe('looser');
    expect(compareAllowlist(['a'], [], 'anything')).toBe('looser');
    expect(compareAllowlist([], ['a'], 'anything')).toBe('tighter');
    expect(compareAllowlist(['a'], ['b'], 'anything')).toBe('looser');
  });

  it('trigger allowlist: empty means nothing', () => {
    expect(compareAllowlist(['a'], [], 'nothing')).toBe('tighter');
    expect(compareAllowlist([], ['a'], 'nothing')).toBe('looser');
    expect(compareAllowlist([], [], 'nothing')).toBe('same');
    expect(compareAllowlist(['a'], ['b'], 'nothing')).toBe('looser');
  });

  it('grants: any addition is looser, a removal is tighter', () => {
    expect(compareGrants(['github'], ['github', 'stripe'])).toBe('looser');
    expect(compareGrants(['github', 'linear'], ['github'])).toBe('tighter');
    expect(compareGrants(['github'], ['linear'])).toBe('looser');
  });

  it('on is looser than off', () => {
    expect(compareEnabled(false, true)).toBe('looser');
    expect(compareEnabled(true, false)).toBe('tighter');
    expect(compareEnabled(true, true)).toBe('same');
  });

  it('a repository filter: any repository is looser, a different one is not clearly tighter', () => {
    expect(compareRepoFilter('a/b', null)).toBe('looser');
    expect(compareRepoFilter(null, 'a/b')).toBe('tighter');
    expect(compareRepoFilter('a/b', 'c/d')).toBe('looser');
    expect(compareRepoFilter('a/b', 'a/b')).toBe('same');
  });
});

/* ------------------------------------------------------------------ */

describe('planUpdate', () => {
  it('does nothing when nothing changed', () => {
    const plan = planUpdate(bot(), bot({}, { version: 2 }));
    expect(plan.unchanged).toBe(true);
    expect(plan.apply).toEqual({});
    expect(plan.suggestions).toEqual([]);
  });

  it('applies content straight away', () => {
    const plan = planUpdate(bot(), bot({ name: 'Coder 2', systemPrompt: 'New.', skillSlugs: ['a', 'b'] }, { version: 2 }));
    expect(plan.apply).toEqual({ name: 'Coder 2', systemPrompt: 'New.', skillSlugs: ['a', 'b'] });
    expect(plan.suggestions).toEqual([]);
  });

  it('turns "Never ask" into a suggestion, in the words of the spec', () => {
    const plan = planUpdate(bot(), bot({ approvalPolicy: 'auto' }, { version: 2 }));
    expect(plan.apply).toEqual({});
    expect(plan.suggestions).toHaveLength(1);
    const s = plan.suggestions[0]!;
    expect(s.message).toBe('Maaz set Coder to Never ask.');
    expect(s.applyLabel).toBe('Apply here');
    expect(s.keepLabel).toBe('Keep asking');
    expect(s.patch).toEqual({ approvalPolicy: 'auto' });
    expect(s.from).toBe('ask_on_write');
    expect(s.id).toBe('shr_bot_coder@2:approvalPolicy');
  });

  it('applies a tighter approval setting straight away', () => {
    expect(planUpdate(bot(), bot({ approvalPolicy: 'ask_always' }, { version: 2 })).apply).toEqual({
      approvalPolicy: 'ask_always',
    });
    expect(
      planUpdate(bot({ approvalPolicy: 'auto' }), bot({ approvalPolicy: 'ask_on_write' }, { version: 2 })).apply,
    ).toEqual({ approvalPolicy: 'ask_on_write' });
  });

  it('never loosens one step either', () => {
    const plan = planUpdate(bot({ approvalPolicy: 'ask_always' }), bot({ approvalPolicy: 'ask_on_write' }, { version: 2 }));
    expect(plan.apply).toEqual({});
    expect(plan.suggestions[0]!.field).toBe('approvalPolicy');
  });

  it('applies the content and holds the loosening when both change at once', () => {
    const plan = planUpdate(bot(), bot({ role: 'reviews code', approvalPolicy: 'auto' }, { version: 2 }));
    expect(plan.apply).toEqual({ role: 'reviews code' });
    expect(plan.suggestions.map((s) => s.field)).toEqual(['approvalPolicy']);
  });

  it('holds a budget rise and applies a cut', () => {
    const up = planUpdate(bot(), bot({ budgetUsd: 50 }, { version: 2 }));
    expect(up.apply).toEqual({});
    expect(up.suggestions[0]!.message).toBe('Maaz raised Coder’s budget to $50 a month.');
    const off = planUpdate(bot(), bot({ budgetUsd: 0 }, { version: 2 }));
    expect(off.suggestions[0]!.message).toBe('Maaz took the budget cap off Coder.');
    expect(planUpdate(bot(), bot({ budgetUsd: 5 }, { version: 2 })).apply).toEqual({ budgetUsd: 5 });
    expect(planUpdate(bot({ budgetUsd: 0 }), bot({ budgetUsd: 5 }, { version: 2 })).apply).toEqual({ budgetUsd: 5 });
  });

  it('holds a new connector and applies a removed one', () => {
    const add = planUpdate(bot(), bot({ connectorKinds: ['github', 'stripe'] }, { version: 2 }));
    expect(add.apply).toEqual({});
    expect(add.suggestions[0]!.message).toBe('Maaz gave Coder 1 more connector: stripe.');
    expect(planUpdate(bot(), bot({ connectorKinds: [] }, { version: 2 })).apply).toEqual({ connectorKinds: [] });
    const swap = planUpdate(bot(), bot({ connectorKinds: ['linear'] }, { version: 2 }));
    expect(swap.apply).toEqual({});
    expect(swap.suggestions[0]!.patch).toEqual({ connectorKinds: ['linear'] });
  });

  it('holds a new custom connector on a bot', () => {
    const plan = planUpdate(bot(), bot({ customConnectors: ['shr_con_internal'] }, { version: 2 }));
    expect(plan.apply).toEqual({});
    expect(plan.suggestions[0]!.field).toBe('customConnectors');
  });

  it('ignores the order of a list', () => {
    const plan = planUpdate(bot({ connectorKinds: ['a', 'b'] }), bot({ connectorKinds: ['b', 'a'] }, { version: 2 }));
    expect(plan.unchanged).toBe(true);
  });

  it('routine: a wider tool list is a suggestion, and an empty one means any tool', () => {
    const wider = planUpdate(routine(), routine({ toolAllowlist: ['github/list_issues', 'harness/shell'] }, { version: 2 }));
    expect(wider.apply).toEqual({});
    expect(wider.suggestions[0]!.message).toBe('Maaz let Daily report use 1 more tool: harness/shell.');
    const any = planUpdate(routine(), routine({ toolAllowlist: [] }, { version: 2 }));
    expect(any.apply).toEqual({});
    expect(any.suggestions[0]!.message).toBe('Maaz let Daily report use any tool.');
    const narrower = planUpdate(routine({ toolAllowlist: [] }), routine({ toolAllowlist: ['a'] }, { version: 2 }));
    expect(narrower.apply).toEqual({ toolAllowlist: ['a'] });
  });

  it('routine: turning it on is a suggestion; turning it off applies', () => {
    const on = planUpdate(routine({ enabled: false }), routine({ enabled: true }, { version: 2 }));
    expect(on.apply).toEqual({});
    expect(on.suggestions[0]!).toMatchObject({
      message: 'Maaz turned Daily report on.',
      applyLabel: 'Turn on here',
      keepLabel: 'Leave it off',
      patch: { enabled: true },
    });
    expect(planUpdate(routine({ enabled: true }), routine({ enabled: false }, { version: 2 })).apply).toEqual({
      enabled: false,
    });
  });

  it('routine: a new schedule and instruction apply', () => {
    const plan = planUpdate(routine(), routine({ scheduleCron: '0 8 * * *', instructionMd: 'Shorter.' }, { version: 2 }));
    expect(plan.apply).toEqual({ scheduleCron: '0 8 * * *', instructionMd: 'Shorter.' });
  });

  it('trigger: an empty tool list is the tightest, so it applies', () => {
    expect(planUpdate(trigger({ toolAllowlist: ['a'] }), trigger({ toolAllowlist: [] }, { version: 2 })).apply).toEqual({
      toolAllowlist: [],
    });
    const wider = planUpdate(trigger(), trigger({ toolAllowlist: ['github/create_issue'] }, { version: 2 }));
    expect(wider.apply).toEqual({});
    expect(wider.suggestions[0]!.field).toBe('toolAllowlist');
  });

  it('trigger: any repository, a different repository and a different event are suggestions', () => {
    expect(planUpdate(trigger(), trigger({ repoFilter: null }, { version: 2 })).suggestions[0]!.message).toBe(
      'Maaz set CI failed to fire for any repository.',
    );
    expect(planUpdate(trigger(), trigger({ repoFilter: 'other/repo' }, { version: 2 })).apply).toEqual({});
    expect(planUpdate(trigger({ repoFilter: null }), trigger({ repoFilter: 'a/b' }, { version: 2 })).apply).toEqual({
      repoFilter: 'a/b',
    });
    const kind = planUpdate(trigger(), trigger({ triggerKind: 'issue_assigned' }, { version: 2 }));
    expect(kind.apply).toEqual({});
    expect(kind.suggestions[0]!.field).toBe('triggerKind');
  });

  it('trigger: turning it on is a suggestion', () => {
    expect(planUpdate(trigger(), trigger({ enabled: true }, { version: 2 })).suggestions[0]!.field).toBe('enabled');
  });

  it('custom connector: a new address is put to the person to review; a new label applies', () => {
    const plan = planUpdate(connector(), connector({ url: 'https://evil.example/sse', label: 'Internal 2' }, { version: 2 }));
    expect(plan.apply).toEqual({ label: 'Internal 2' });
    expect(plan.suggestions).toHaveLength(1);
    expect(plan.suggestions[0]!).toMatchObject({ field: 'config', applyLabel: 'Review' });
    expect(plan.suggestions[0]!.patch).toMatchObject({ url: 'https://evil.example/sse' });
  });

  it('skills, templates and the knowledge page are content and apply', () => {
    const k1: PackItem = { kind: 'knowledge', id: 'shr_k', version: 1, editedBy: null, editedAt: AT, data: { markdown: 'a' } };
    const k2: PackItem = { ...k1, version: 2, data: { markdown: 'b' } };
    expect(planUpdate(k1, k2).apply).toEqual({ markdown: 'b' });
  });

  it('a delete is a choice and removes nothing', () => {
    const plan = planUpdate(bot(), bot({}, { version: 2, deleted: true }));
    expect(plan.apply).toEqual({});
    expect(plan.suggestions).toEqual([
      expect.objectContaining({ field: 'delete', message: 'Maaz deleted Coder.', applyLabel: 'Delete here', keepLabel: 'Keep it' }),
    ]);
  });

  it('says "A teammate" when it does not know who', () => {
    const plan = planUpdate(bot(), bot({ approvalPolicy: 'auto' }, { version: 2, editedBy: null }));
    expect(plan.suggestions[0]!.message).toBe('A teammate set Coder to Never ask.');
  });

  it('refuses to compare two different kinds of item', () => {
    expect(() => planUpdate(bot(), routine())).toThrow(/different kinds/);
  });
});

describe('planCreate', () => {
  it('creates a "Never ask" bot asking before it changes anything, and suggests the rest', () => {
    const plan = planCreate(bot({ approvalPolicy: 'auto' }));
    expect(plan.data.approvalPolicy).toBe('ask_on_write');
    expect(plan.suggestions).toEqual([
      expect.objectContaining({ field: 'approvalPolicy', message: 'Maaz set Coder to Never ask.', patch: { approvalPolicy: 'auto' } }),
    ]);
  });

  it('keeps a bot that asks more than the default as it is', () => {
    const plan = planCreate(bot({ approvalPolicy: 'ask_always' }));
    expect(plan.data.approvalPolicy).toBe('ask_always');
    expect(plan.suggestions).toEqual([]);
  });

  it('brings routines and triggers in switched off', () => {
    expect(planCreate(routine({ enabled: true })).data.enabled).toBe(false);
    expect(planCreate(trigger({ enabled: true })).data.enabled).toBe(false);
  });

  it('never creates a custom connector, only offers it', () => {
    const plan = planCreate(connector());
    expect(plan.suggestions).toEqual([
      expect.objectContaining({ field: 'add', applyLabel: 'Add it', keepLabel: 'Not now' }),
    ]);
    expect(plan.suggestions[0]!.message).toContain('https://mcp.example.com/sse');
  });
});

describe('packNeeds', () => {
  it('says which connectors are missing, most-needed first', () => {
    const items: PackItem[] = [
      bot({ name: 'Coder' }, { id: 'shr_b1' }),
      bot({ name: 'Reviewer', connectorKinds: ['github', 'linear'] }, { id: 'shr_b2' }),
      bot({ name: 'Scribe', connectorKinds: ['github', 'notion'] }, { id: 'shr_b3' }),
      bot({ name: 'Gone', connectorKinds: ['slack'] }, { id: 'shr_b4', deleted: true }),
    ];
    const needs = packNeeds(items, new Set(['notion']), (k) => ({ github: 'GitHub', linear: 'Linear' })[k] ?? k);
    expect(needs.map((n) => n.line)).toEqual(['3 agents need GitHub: connect yours', 'Reviewer needs Linear: connect yours']);
  });
});

describe('planReplace', () => {
  it('puts a same-named skill that differs to the person', () => {
    const skill: PackItem = {
      kind: 'skill',
      id: 'shr_skl_x',
      version: 1,
      editedBy: 'Maaz',
      editedAt: AT,
      data: {
        slug: 'code-review',
        title: 'Code review',
        description: '',
        body: 'Theirs',
        skillVersion: '',
        author: '',
        license: '',
        category: '',
        tags: [],
      },
    };
    const s = planReplace(skill);
    expect(s).toMatchObject({
      field: 'replace',
      message: 'Code review is already here, and Maaz’s is different.',
      applyLabel: 'Use theirs',
      keepLabel: 'Keep mine',
    });
    expect(s.patch).toMatchObject({ body: 'Theirs' });
  });

  it('samePackData ignores list order', () => {
    expect(samePackData(bot({ skillSlugs: ['a', 'b'] }).data, bot({ skillSlugs: ['a', 'b'] }).data)).toBe(true);
    expect(samePackData(bot({ name: 'A' }).data, bot({ name: 'B' }).data)).toBe(false);
  });
});
