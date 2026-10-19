import { describe, expect, it } from 'vitest';
import type { ProviderView } from '@harness/core';
import { FixtureTransport } from '../client/fixtures.js';
import { Actions } from '../state/app.js';
import { Store } from '../state/store.js';
import {
  UNTOUCHED_KEY,
  draftFrom,
  engineLabel,
  isDirty,
  keyForSet,
  lockReason,
  providerSetParams,
  storedKey,
  vendorKeys,
  type ProviderDraft,
} from './provider.js';

function view(patch: Partial<ProviderView> = {}): ProviderView {
  return {
    engine: 'lobstack',
    configured: 'lobstack',
    overridden: false,
    lobstack: { baseUrl: '', hasKey: true, keyHint: '••••a1b2', orgName: '', signIn: null },
    byok: { vendor: 'openai', baseUrl: '', hasKey: false, keyHint: '' },
    ...patch,
  };
}

describe('keyForSet', () => {
  /*
   * The whole point of the form. `undefined` and `''` are opposite
   * instructions to the daemon, and both of them look like an empty box.
   */
  it('sends nothing for a field nobody touched', () => {
    expect(keyForSet(UNTOUCHED_KEY)).toBeUndefined();
  });

  it('sends the empty string when the field was cleared', () => {
    expect(keyForSet({ text: '', edited: true })).toBe('');
  });

  it('treats whitespace as cleared, not as a key', () => {
    expect(keyForSet({ text: '   ', edited: true })).toBe('');
  });

  it('sends the typed key, trimmed', () => {
    expect(keyForSet({ text: ' lsk_live_abc ', edited: true })).toBe('lsk_live_abc');
  });
});

describe('providerSetParams', () => {
  const untouched = (): ProviderDraft => draftFrom(view());

  it('omits apiKey entirely when the key field was never touched', () => {
    const params = providerSetParams('lobstack', untouched());
    expect('apiKey' in params).toBe(false);
    expect(params).toEqual({ engine: 'lobstack', baseUrl: '' });
  });

  it('sends an empty apiKey when the key was cleared on purpose', () => {
    const draft = untouched();
    draft.lobstack.key = { text: '', edited: true };
    expect(providerSetParams('lobstack', draft).apiKey).toBe('');
  });

  /*
   * Copilot's credential lives in its own CLI. Sending an empty key with the
   * switch would forget a Gateway key that the switch has nothing to do with.
   */
  it('sends no key and no base URL for Copilot', () => {
    const draft = untouched();
    draft.lobstack.key = { text: '', edited: true };
    expect(providerSetParams('copilot', draft)).toEqual({ engine: 'copilot' });
  });

  it('carries the vendor for BYOK and nothing else new', () => {
    const draft = draftFrom(view({ byok: { vendor: 'anthropic', baseUrl: '', hasKey: false, keyHint: '' } }));
    draft.byok.key = { text: 'sk-ant-x', edited: true };
    expect(providerSetParams('byok', draft)).toEqual({
      engine: 'byok',
      baseUrl: '',
      apiKey: 'sk-ant-x',
      vendor: 'anthropic',
    });
  });

  it('does not send a vendor for the Gateway', () => {
    expect('vendor' in providerSetParams('lobstack', untouched())).toBe(false);
  });
});

describe('draftFrom', () => {
  it('never carries a key, because the daemon never sends one', () => {
    const draft = draftFrom(view());
    expect(draft.lobstack.key).toEqual({ text: '', edited: false });
    expect(draft.byok.key).toEqual({ text: '', edited: false });
  });

  it('takes the base URL and vendor the daemon has stored', () => {
    const draft = draftFrom(
      view({
        lobstack: { baseUrl: 'https://eu.lobstack.ai', hasKey: true, keyHint: '••••a1b2', orgName: '', signIn: null },
        byok: { vendor: 'anthropic', baseUrl: 'http://localhost:11434/v1', hasKey: true, keyHint: '••••ffff' },
      }),
    );
    expect(draft.lobstack.baseUrl).toBe('https://eu.lobstack.ai');
    expect(draft.byok.vendor).toBe('anthropic');
    expect(draft.byok.baseUrl).toBe('http://localhost:11434/v1');
  });
});

describe('isDirty', () => {
  it('is false for the stored choice with nothing edited', () => {
    expect(isDirty(view(), 'lobstack', draftFrom(view()))).toBe(false);
  });

  it('is true for a different engine', () => {
    expect(isDirty(view(), 'copilot', draftFrom(view()))).toBe(true);
  });

  it('is true when a key is typed, and when one is cleared', () => {
    const typed = draftFrom(view());
    typed.lobstack.key = { text: 'lsk_live_new', edited: true };
    expect(isDirty(view(), 'lobstack', typed)).toBe(true);

    const cleared = draftFrom(view());
    cleared.lobstack.key = { text: '', edited: true };
    expect(isDirty(view(), 'lobstack', cleared)).toBe(true);
  });

  it('is true when the base URL changes and false when it is only re-spaced', () => {
    const changed = draftFrom(view());
    changed.lobstack.baseUrl = 'https://eu.lobstack.ai';
    expect(isDirty(view(), 'lobstack', changed)).toBe(true);

    const spaced = draftFrom(view());
    spaced.lobstack.baseUrl = '  ';
    expect(isDirty(view(), 'lobstack', spaced)).toBe(false);
  });

  it('is true when the BYOK vendor changes', () => {
    const v = view({ configured: 'byok' });
    const draft = draftFrom(v);
    draft.byok.vendor = 'anthropic';
    expect(isDirty(v, 'byok', draft)).toBe(true);
  });
});

describe('lockReason', () => {
  it('is null when nothing is pinning the engine', () => {
    expect(lockReason(view())).toBeNull();
    expect(lockReason(null)).toBeNull();
  });

  it('names the engine the flag is holding', () => {
    const reason = lockReason(view({ overridden: true, engine: 'mock' }));
    expect(reason).toContain('mock');
    expect(reason).toContain('HARNESS_ENGINE');
  });
});

describe('storedKey', () => {
  it('is null for Copilot, which stores nothing here', () => {
    expect(storedKey(view(), 'copilot')).toBeNull();
  });

  it('reports the hint the daemon gave, and only that', () => {
    expect(storedKey(view(), 'lobstack')).toEqual({ hasKey: true, keyHint: '••••a1b2' });
    expect(storedKey(view(), 'byok')).toEqual({ hasKey: false, keyHint: '' });
  });

  it('answers for the vendor on screen, with a hint only for the one in use', () => {
    const v = view({
      byok: {
        vendor: 'openai',
        baseUrl: '',
        hasKey: true,
        keyHint: '••••0000',
        stored: { openai: true, anthropic: true },
      },
    });
    expect(storedKey(v, 'byok', 'openai')).toEqual({ hasKey: true, keyHint: '••••0000' });
    expect(storedKey(v, 'byok', 'anthropic')).toEqual({ hasKey: true, keyHint: '' });
    const none = view({
      byok: { vendor: 'openai', baseUrl: '', hasKey: true, keyHint: '••••0000', stored: { openai: true, anthropic: false } },
    });
    expect(storedKey(none, 'byok', 'anthropic')).toEqual({ hasKey: false, keyHint: '' });
  });
});

describe('vendorKeys', () => {
  it('lists every vendor, which has a key, and which is in use', () => {
    const v = view({
      configured: 'byok',
      byok: { vendor: 'anthropic', baseUrl: '', hasKey: true, keyHint: '••••1111', stored: { openai: true, anthropic: true } },
    });
    expect(vendorKeys(v)).toEqual([
      { vendor: 'openai', label: 'OpenAI', hasKey: true, inUse: false },
      { vendor: 'anthropic', label: 'Anthropic', hasKey: true, inUse: true },
      { vendor: 'xai', label: 'xAI', hasKey: false, inUse: false },
      { vendor: 'gemini', label: 'Gemini', hasKey: false, inUse: false },
    ]);
  });

  it('calls nothing in use while the bots run on another engine', () => {
    const v = view({
      configured: 'lobstack',
      byok: { vendor: 'openai', baseUrl: '', hasKey: true, keyHint: '••••0000', stored: { openai: true, anthropic: false } },
    });
    expect(vendorKeys(v).some((row) => row.inUse)).toBe(false);
  });

  it('reads an older daemon, which sends no per-vendor map, as one key for the chosen vendor', () => {
    const v = view({ byok: { vendor: 'openai', baseUrl: '', hasKey: true, keyHint: '••••0000' } });
    expect(vendorKeys(v).map((row) => row.hasKey)).toEqual([true, false, false, false]);
  });
});

/**
 * The rule end to end, against the in-memory daemon.
 *
 * The unit tests above prove the form builds the right parameters. This proves
 * the consequence, which is the thing a user would notice: a key set up last
 * week survives a trip through the other engines, and only an explicit clear
 * destroys it. The fixture enforces the same undefined-vs-empty semantics the
 * vault does, so the failure here is the failure there.
 */
describe('the key rule, against the fixture daemon', () => {
  async function connected(): Promise<{ store: Store; actions: Actions }> {
    const store = new Store();
    const actions = new Actions(store, new FixtureTransport());
    await actions.refreshProvider();
    return { store, actions };
  }

  const current = (store: Store): ProviderView => store.getSnapshot().provider as ProviderView;

  it('keeps the stored key across a switch away and back', async () => {
    const { store, actions } = await connected();
    const hint = current(store).lobstack.keyHint;
    expect(current(store).lobstack.hasKey).toBe(true);

    await actions.setProvider(providerSetParams('copilot', draftFrom(current(store))));
    const back = await actions.setProvider(
      providerSetParams('lobstack', draftFrom(current(store))),
    );

    expect(back.ok).toBe(true);
    expect(current(store).lobstack.hasKey).toBe(true);
    expect(current(store).lobstack.keyHint).toBe(hint);
    expect(store.getSnapshot().auth?.authenticated).toBe(true);
  });

  it('forgets the stored key only when the field is cleared on purpose', async () => {
    const { store, actions } = await connected();
    const draft = draftFrom(current(store));
    draft.lobstack.key = { text: '', edited: true };

    await actions.setProvider(providerSetParams('lobstack', draft));

    expect(current(store).lobstack.hasKey).toBe(false);
    // And the engine says so itself, which is what the gate then quotes.
    expect(store.getSnapshot().auth?.authenticated).toBe(false);
    expect(store.getSnapshot().auth?.detail).toContain('Not signed in to Lobstack');
  });

  it('writes a typed key and reports only its hint back', async () => {
    const { store, actions } = await connected();
    const draft = draftFrom(current(store));
    draft.byok.key = { text: 'sk-ant-secret-value-9zzz', edited: true };
    draft.byok.vendor = 'anthropic';

    await actions.setProvider(providerSetParams('byok', draft));

    const view = current(store);
    expect(view.configured).toBe('byok');
    expect(view.byok.vendor).toBe('anthropic');
    expect(view.byok.hasKey).toBe(true);
    expect(view.byok.keyHint).toBe('••••9zzz');
    expect(JSON.stringify(view)).not.toContain('secret-value');
  });

  it('keeps a key per vendor: switching vendor and back needs no re-paste, and one can be removed alone', async () => {
    const { store, actions } = await connected();
    const openai = draftFrom(current(store));
    openai.byok.vendor = 'openai';
    openai.byok.key = { text: 'sk-test-openai-0000', edited: true };
    await actions.setProvider(providerSetParams('byok', openai));

    const anthropic = draftFrom(current(store));
    anthropic.byok.vendor = 'anthropic';
    anthropic.byok.key = { text: 'sk-test-anthropic-1111', edited: true };
    await actions.setProvider(providerSetParams('byok', anthropic));
    expect(current(store).byok.stored).toEqual({ openai: true, anthropic: true, xai: false, gemini: false });

    // Back to OpenAI with the key field untouched.
    const back = draftFrom(current(store));
    back.byok.vendor = 'openai';
    await actions.setProvider(providerSetParams('byok', back));
    expect(current(store).byok.hasKey).toBe(true);
    expect(current(store).byok.keyHint).toBe('••••0000');

    const removed = await actions.forgetVendorKey('anthropic');
    expect(removed.ok).toBe(true);
    expect(current(store).byok.stored).toEqual({ openai: true, anthropic: false, xai: false, gemini: false });
    expect(current(store).byok.vendor).toBe('openai');
    expect(JSON.stringify(current(store))).not.toContain('sk-test');
  });
});

describe('engineLabel', () => {
  it('names the three choices and the mock', () => {
    expect(engineLabel('copilot')).toBe('GitHub Copilot');
    expect(engineLabel('lobstack')).toBe('Lobstack Gateway');
    expect(engineLabel('byok')).toBe('Your own key');
    expect(engineLabel('mock')).toBe('the mock engine');
  });
});
