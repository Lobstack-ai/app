import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { RelayCard } from '../relay/protocol.js';
import { MAX_TOOL_NAME_CHARS, MAX_TOOL_PART_CHARS, MAX_TOOL_SERVER_CHARS } from '../workflows.js';
import {
  SYNC_BODY_KINDS,
  SYNC_BODY_SCHEMAS,
  SYNC_FORBIDDEN_FRAGMENTS,
  SYNC_FORBIDDEN_KEYS,
  SYNC_FRAGMENT_ALLOWED_KEYS,
  SYNC_LWW_FIELDS,
  SYNC_ROW_KINDS,
  SyncBodyError,
  assertNoForbiddenKeys,
  decodeSyncItem,
  encodeSyncItem,
  isForbiddenSyncKey,
  parseSyncBody,
  safeParseSyncBody,
  syncBlobRefBodySchema,
  type SyncSources,
} from './items.js';

/*
 * Item bodies for account sync (phase 1 spec §3.1). The store's
 * syncLeak.test.ts walks the real schema and round-trips every kind; this file
 * covers the schemas and the guard on their own.
 */

const AT = '2026-12-03T10:00:00.000Z';
const WS = 'ws_0000000000000000000a';
const DEV = '7b0c1f1e-2a3b-4c5d-8e9f-0a1b2c3d4e5f';

function agentSource(over: Partial<SyncSources['agent']> = {}): SyncSources['agent'] {
  return {
    workspaceId: WS,
    bot: {
      id: 'bot_1',
      name: 'Ada',
      avatar: 'stock:otter',
      role: 'reviews pull requests',
      system_prompt: 'Be useful.',
      model_policy: JSON.stringify({ primary: 'gpt-5', light: 'gpt-5-mini' }),
      approval_policy: 'ask_on_write',
      budget_usd: 20,
      archived: 0,
      thinking_default: 'deliberate',
      tools_off: JSON.stringify(['shell']),
      created_at: AT,
      runtime: null,
    },
    connectorKinds: ['github'],
    skillSlugs: ['code-review'],
    placement: 'computer',
    runnerDeviceId: DEV,
    fv: { name: [1_765_000_000_000, DEV] },
    ...over,
  };
}

describe('sync item kinds', () => {
  it('has a schema for every kind, and the row kinds are a subset', () => {
    expect(Object.keys(SYNC_BODY_SCHEMAS).sort()).toEqual([...SYNC_BODY_KINDS].sort());
    for (const k of SYNC_ROW_KINDS) expect(SYNC_BODY_KINDS).toContain(k);
    for (const k of Object.keys(SYNC_LWW_FIELDS)) expect(SYNC_ROW_KINDS).toContain(k);
  });

  /*
   * #309 (core/sync/crypto.ts) owns SYNC_ITEM_KINDS, because crypto.ts may
   * import nothing but the relay protocol. Until it lands this file keeps a
   * copy; this test holds the two together the moment both exist.
   */
  it('matches SYNC_ITEM_KINDS in crypto.ts whenever crypto.ts exists', async () => {
    const file = fileURLToPath(new URL('./crypto.ts', import.meta.url));
    if (!existsSync(file)) return;
    const mod = (await import(/* @vite-ignore */ file)) as { SYNC_ITEM_KINDS: readonly string[] };
    expect([...SYNC_BODY_KINDS]).toEqual([...mod.SYNC_ITEM_KINDS]);
  });
});

describe('forbidden keys', () => {
  it('matches across spellings', () => {
    for (const k of ['secret_ref', 'secretRef', 'SECRET-REF', 'args_json', 'argsJson', 'result_json', 'config_json', 'credential_ref', 'apiKey', 'api_key', 'Token', 'password']) {
      expect(isForbiddenSyncKey(k), k).toBe(true);
    }
    for (const k of ['tokensIn', 'tokens_out', 'tokensCached', 'tokens_cache_write', 'name', 'bodyMd', 'key', 'salt', 'sha256Plain', 'signature', 'payProof']) {
      expect(isForbiddenSyncKey(k), k).toBe(false);
    }
  });

  it('refuses any key that contains a secret-looking word, not only the listed spellings', () => {
    for (const k of [
      'githubToken', 'id_token', 'tokenCount', 'tokens', 'client_secret', 'secretary', 'dbPassword', 'x-api-key', 'API_KEY_ID',
      'credentialsPath', 'awsCredential', 'sshPrivateKey', 'private-key-pem', 'setCookie', 'cookieJar',
    ]) {
      expect(isForbiddenSyncKey(k), k).toBe(true);
    }
  });

  it('allows a fragment only for the exact fields on the allow-list', () => {
    for (const k of SYNC_FRAGMENT_ALLOWED_KEYS) expect(isForbiddenSyncKey(k), k).toBe(false);
    for (const k of ['tokensInSecret', 'xTokensIn', 'tokensOutToken']) expect(isForbiddenSyncKey(k), k).toBe(true);
    for (const k of SYNC_FORBIDDEN_FRAGMENTS) expect(isForbiddenSyncKey(k), k).toBe(true);
  });

  it('every key any body schema defines passes the guard', () => {
    const keys = new Set<string>();
    const walk = (t: unknown): void => {
      let x = t as { _def?: Record<string, unknown>; shape?: Record<string, unknown> };
      while (x?._def && ('innerType' in x._def || 'schema' in x._def || 'type' in x._def) && !x.shape) {
        const d = x._def as { innerType?: unknown; schema?: unknown; type?: unknown };
        const next = d.innerType ?? d.schema ?? d.type;
        if (!next || typeof next !== 'object') break;
        x = next as typeof x;
      }
      if (x?.shape) for (const [k, v] of Object.entries(x.shape)) {
        keys.add(k);
        walk(v);
      }
    };
    for (const schema of Object.values(SYNC_BODY_SCHEMAS)) walk(schema);
    expect(keys.size).toBeGreaterThan(100);
    expect([...keys].filter(isForbiddenSyncKey)).toEqual([]);
  });

  it('carries the shared-sync list verbatim', () => {
    for (const k of ['connectorIds', 'skillIds', 'repoId', 'profileMd', 'credentialRef', 'secretRef', 'authorization', 'token', 'apiKey', 'password', 'secret']) {
      expect(SYNC_FORBIDDEN_KEYS).toContain(k);
    }
  });

  it('finds one at any depth, in objects and arrays', () => {
    expect(() => assertNoForbiddenKeys({ a: [{ b: { c: [{ secret_ref: 'x' }] } }] })).toThrow(/body\.a\[0\]\.b\.c\[0\]\.secret_ref/);
    expect(() => assertNoForbiddenKeys({ a: [1, 'two', null, { ok: true }] })).not.toThrow();
  });

  it('refuses a body nested without end, and survives a cycle', () => {
    let deep: Record<string, unknown> = {};
    const root = deep;
    for (let i = 0; i < 100; i++) deep = deep.x = {} as Record<string, unknown>;
    expect(() => assertNoForbiddenKeys(root)).toThrow(SyncBodyError);
    const cyc: Record<string, unknown> = { a: 1 };
    cyc.self = cyc;
    expect(() => assertNoForbiddenKeys(cyc)).not.toThrow();
  });

  it('is checked before the schema, so the message names the field', () => {
    const r = safeParseSyncBody('trigger', { workspaceId: WS, secretRef: 'vault:hook' });
    expect(r).toMatchObject({ ok: false, code: 'forbidden_key' });
  });

  it('is checked inside placeholders too', () => {
    expect(() => parseSyncBody('decision', { approvalId: 'apr_1', payProof: { password: 'x' } })).toThrow(/password/);
    expect(parseSyncBody('keyring', { epochs: { 1: 'k' }, ik: 'k', roster: [] })).toBeTruthy();
  });
});

describe('schemas', () => {
  it('rejects unknown keys on every strict kind', () => {
    const body = encodeSyncItem('agent', agentSource());
    expect(() => parseSyncBody('agent', { ...body, repoPath: '/Users/me/src' })).toThrow(/Unrecognized key/);
    expect(() => parseSyncBody('agent', { ...body, modelPolicy: { ...body.modelPolicy, extra: 1 } })).toThrow(SyncBodyError);
  });

  it('lets fv name only the kind’s LWW fields', () => {
    const body = encodeSyncItem('agent', agentSource());
    expect(() => parseSyncBody('agent', { ...body, fv: { createdAt: [1, DEV] } })).toThrow(/fv/);
    expect(() => parseSyncBody('agent', { ...body, fv: { name: [-1, DEV] } })).toThrow(/fv/);
  });

  it('requires workspaceId on every workspace-scoped kind', () => {
    for (const k of SYNC_BODY_KINDS) {
      if (k === 'decision' || k === 'keyring') continue;
      const shape = (SYNC_BODY_SCHEMAS[k] as unknown as { shape: Record<string, unknown> }).shape;
      expect(Object.keys(shape), k).toContain('workspaceId');
    }
  });

  it('accepts a lease and an inbox message as A8 will write them', () => {
    expect(parseSyncBody('lease', { workspaceId: WS, threadId: 'thr_1', deviceId: DEV, until: 1_765_000_090_000, n: 3 })).toBeTruthy();
    expect(() => parseSyncBody('lease', { workspaceId: WS, threadId: 'thr_1', deviceId: DEV, until: -1, n: 3 })).toThrow();
    expect(
      parseSyncBody('inbox_message', { workspaceId: WS, to: DEV, threadId: 'thr_1', botId: 'bot_1', bodyMd: 'hi', attachments: [], sentAt: 1 }),
    ).toBeTruthy();
  });
});

describe('tool names', () => {
  it('encodes a routine whose tool is exactly as long as workflows.ts allows, and no longer', () => {
    const longest = 's'.repeat(MAX_TOOL_SERVER_CHARS) + '/' + 't'.repeat(MAX_TOOL_PART_CHARS);
    expect(longest).toHaveLength(MAX_TOOL_NAME_CHARS);
    const routine = {
      id: 'rtn_1', bot_id: 'bot_1', name: 'R', instruction_md: 'Go.', tool_allowlist: JSON.stringify([longest]), schedule_cron: null,
      timezone: null, enabled: 1, post_channel_id: null, catch_up: 'ask', source_thread_id: null,
      steps_json: JSON.stringify([{ id: 's1', title: 'T', instructionMd: 'Go.', botId: null, toolAllowlist: [longest], approval: null, onlyIf: null, forEach: null }]),
      created_at: AT,
    };
    expect(encodeSyncItem('routine', { workspaceId: WS, routine, fv: {} }).toolAllowlist).toEqual([longest]);
    const tooLong = JSON.stringify([longest + 't']);
    expect(() => encodeSyncItem('routine', { workspaceId: WS, routine: { ...routine, tool_allowlist: tooLong }, fv: {} })).toThrow(SyncBodyError);
  });
});

describe('blob refs', () => {
  /* The shape #309's sealBlob returns and isSyncBlobRef accepts. */
  const ref = { id: 'B'.repeat(43), key: 'K'.repeat(42) + 'A', salt: 'S'.repeat(21) + 'A', n: 2, bytes: 1024 * 1024 + 1, sha256Plain: 'P'.repeat(43) };

  it('accepts a crypto.ts blob ref, with or without a media type', () => {
    expect(syncBlobRefBodySchema.parse(ref)).toEqual(ref);
    expect(syncBlobRefBodySchema.parse({ ...ref, mediaType: 'image/png' })).toMatchObject({ mediaType: 'image/png' });
  });

  it('refuses one without a salt, with a wrong chunk count, or with keys that are not their size', () => {
    const { salt: _salt, ...noSalt } = ref;
    expect(syncBlobRefBodySchema.safeParse(noSalt).success).toBe(false);
    expect(syncBlobRefBodySchema.safeParse({ ...ref, n: 1 }).success).toBe(false);
    expect(syncBlobRefBodySchema.safeParse({ ...ref, key: 'K'.repeat(43) }).success).toBe(false); // stray bits: not 32 bytes
    expect(syncBlobRefBodySchema.safeParse({ ...ref, salt: 'S'.repeat(22) }).success).toBe(false);
    expect(syncBlobRefBodySchema.safeParse({ ...ref, sha256Plain: 'a'.repeat(64) }).success).toBe(false);
    expect(syncBlobRefBodySchema.safeParse({ ...ref, extra: 1 }).success).toBe(false);
  });

  /* Holds the two together once crypto.ts is here (#309). */
  it('agrees with isSyncBlobRef in crypto.ts whenever crypto.ts exists', async () => {
    const file = fileURLToPath(new URL('./crypto.ts', import.meta.url));
    if (!existsSync(file)) return;
    const mod = (await import(/* @vite-ignore */ file)) as { isSyncBlobRef: (x: unknown) => boolean };
    const cases = [ref, { ...ref, mediaType: 'text/plain' }, { ...ref, n: 1 }, { ...ref, key: 'K'.repeat(43) }, { ...ref, extra: 1 }];
    for (const c of cases) expect(syncBlobRefBodySchema.safeParse(c).success, JSON.stringify(c)).toBe(mod.isSyncBlobRef(c));
  });
});

describe('encode and decode', () => {
  it('round-trips an agent and swaps local ids for kinds and slugs', () => {
    const src = agentSource();
    const body = encodeSyncItem('agent', src);
    expect(body).not.toHaveProperty('connectorIds');
    expect(body).toMatchObject({ connectorKinds: ['github'], skillSlugs: ['code-review'], modelPolicy: { primary: 'gpt-5' } });
    expect(decodeSyncItem('agent', body)).toEqual(src);
  });

  it('carries an agent’s runtime in the old spelling, which every earlier Lobstack reads, and reads it back as the runtime', () => {
    const src = agentSource();
    const onClaude = { ...src, bot: { ...src.bot, model_policy: JSON.stringify({ primary: 'claude-sonnet-5', light: 'gpt-5.6-luna' }), runtime: 'acp:claude-code' } };
    const body = encodeSyncItem('agent', onClaude);
    expect(body.modelPolicy).toEqual({ primary: 'acp:claude-code', light: 'gpt-5.6-luna' });
    expect(decodeSyncItem('agent', body)).toEqual(onClaude);
    /* What an older computer sends: the agent program as the model. */
    const fromOld = decodeSyncItem('agent', { ...encodeSyncItem('agent', src), modelPolicy: { primary: 'acp:codex', light: 'gpt-5-mini' } });
    expect(fromOld.bot.runtime).toBe('acp:codex');
    expect(JSON.parse(fromOld.bot.model_policy)).toEqual({ primary: 'claude-sonnet-5', light: 'gpt-5-mini' });
  });

  it('refuses to write a cloud-placed agent, and reads one', () => {
    expect(() => encodeSyncItem('agent', agentSource({ placement: 'cloud' }))).toThrow(expect.objectContaining({ code: 'refused' }));
    const body = { ...encodeSyncItem('agent', agentSource()), placement: 'cloud' };
    expect(decodeSyncItem('agent', body).placement).toBe('cloud');
  });

  it('refuses a memory that is not an agent’s or the workspace’s', () => {
    const memory = { id: 'mem_1', scope: 'thread', scope_id: 'thr_1', kind: 'fact', text: 'x', pinned: 0, forgotten_at: null, created_at: AT };
    expect(() => encodeSyncItem('memory', { workspaceId: WS, memory, fv: {} })).toThrow(expect.objectContaining({ code: 'refused' }));
    const body = encodeSyncItem('memory', { workspaceId: WS, memory: { ...memory, scope: 'bot', scope_id: 'bot_1' }, fv: {} });
    expect(body.scope).toBe('agent');
    expect(decodeSyncItem('memory', body).memory.scope).toBe('bot');
  });

  it('turns bad JSON in a column into invalid_row, not a crash', () => {
    const src = agentSource();
    expect(() => encodeSyncItem('agent', { ...src, bot: { ...src.bot, tools_off: '[' } })).toThrow(expect.objectContaining({ code: 'invalid_row' }));
  });

  it('refuses an approval whose card is for another approval', () => {
    const card: RelayCard = {
      v: 1, approvalId: 'apr_2', requestId: 'req_1', runId: 'run_1', botName: 'Ada', kind: 'shell', heading: 'Run tests',
      target: 'pnpm test', detail: '', whatsNew: [], money: false, createdAt: 1, expiresAt: 2, truncated: false, salt: 'c2FsdA',
    };
    const approval = {
      id: 'apr_1', run_id: 'run_1', thread_id: 'thr_1', bot_id: 'bot_1', request_id: 'req_1', state: 'pending',
      decided_at: null, decided_by_name: null, decided_via: null, decided_via_label: null,
    };
    expect(() => encodeSyncItem('approval', { workspaceId: WS, approval, card, cardDigest: 'd', runnerDeviceId: DEV })).toThrow(
      expect.objectContaining({ code: 'invalid_row' }),
    );
  });

  it('never partly decodes: a bad body throws and returns nothing', () => {
    const body = encodeSyncItem('agent', agentSource());
    expect(() => decodeSyncItem('agent', { ...body, budgetUsd: 'lots' })).toThrow(SyncBodyError);
    expect(() => decodeSyncItem('agent', null)).toThrow(SyncBodyError);
    expect(() => decodeSyncItem('agent', [])).toThrow(SyncBodyError);
  });
});
