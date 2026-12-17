import type { ByokVendorId, MethodParams, ProviderView } from '@harness/core';

/**
 * The provider form, without React.
 *
 * All of this lives outside the component for one reason: the key rule below
 * is the part that breaks quietly. A picker that always sends `apiKey` wipes a
 * stored credential the moment someone switches engines to look at the other
 * option, and nothing on screen says so — the field was empty, the user typed
 * nothing, and the vault entry is gone. The rule is small enough to state and
 * too easy to get wrong to leave buried in a submit handler.
 */

export type Engine = 'copilot' | 'lobstack' | 'byok';
export type Vendor = ByokVendorId;

/** An engine that keeps a credential of its own. Copilot does not. */
export type KeyedEngine = 'lobstack' | 'byok';

/**
 * A key field, and whether a person has been in it.
 *
 * Three states, not two. Empty-and-untouched is "keep what is stored";
 * empty-and-edited is "forget it"; anything else is a new key. An `apiKey` of
 * `undefined` and an `apiKey` of `''` mean opposite things to the daemon, so
 * the form has to be able to tell those two empties apart.
 */
export interface KeyDraft {
  text: string;
  edited: boolean;
}

export const UNTOUCHED_KEY: KeyDraft = { text: '', edited: false };

export interface ProviderDraft {
  lobstack: { key: KeyDraft; baseUrl: string };
  byok: { key: KeyDraft; baseUrl: string; vendor: Vendor };
}

/** The form as the daemon currently has it: no key, because keys never come back. */
export function draftFrom(view: ProviderView | null): ProviderDraft {
  return {
    lobstack: { key: { ...UNTOUCHED_KEY }, baseUrl: view?.lobstack.baseUrl ?? '' },
    byok: {
      key: { ...UNTOUCHED_KEY },
      baseUrl: view?.byok.baseUrl ?? '',
      vendor: view?.byok.vendor ?? 'openai',
    },
  };
}

/**
 * What `provider.set` should be told about the key.
 *
 * `undefined` keeps the stored one. That is the whole point: someone who set up
 * the Gateway last week and switches back to it today must not have to find
 * their key again, and they cannot — the daemon will not give it back.
 */
export function keyForSet(key: KeyDraft): string | undefined {
  if (!key.edited) return undefined;
  return key.text.trim();
}

/**
 * The parameters for one press of Apply.
 *
 * Copilot carries neither a key nor a base URL: its credential is the CLI's,
 * held outside this app entirely, and sending an empty `apiKey` alongside it
 * would forget a Gateway key that has nothing to do with the switch.
 */
export function providerSetParams(
  engine: Engine,
  draft: ProviderDraft,
): MethodParams['provider.set'] {
  if (engine === 'copilot') return { engine };

  const side = engine === 'lobstack' ? draft.lobstack : draft.byok;
  const params: MethodParams['provider.set'] = { engine, baseUrl: side.baseUrl.trim() };
  const apiKey = keyForSet(side.key);
  if (apiKey !== undefined) params.apiKey = apiKey;
  if (engine === 'byok') params.vendor = draft.byok.vendor;
  return params;
}

/**
 * What is stored for an engine, or null for one that stores nothing here.
 *
 * BYOK keeps a key per vendor, so the answer for `byok` depends on which
 * vendor the form is showing -- pass it as `vendor`. Only the vendor in use
 * has a hint; for the others the daemon says "stored" and nothing more.
 */
export function storedKey(
  view: ProviderView | null,
  engine: Engine,
  vendor?: Vendor,
): { hasKey: boolean; keyHint: string } | null {
  if (!view || engine === 'copilot') return null;
  if (engine === 'lobstack') return { hasKey: view.lobstack.hasKey, keyHint: view.lobstack.keyHint };
  if (!vendor || vendor === view.byok.vendor) {
    return { hasKey: view.byok.hasKey, keyHint: view.byok.keyHint };
  }
  return { hasKey: view.byok.stored?.[vendor] ?? false, keyHint: '' };
}

export interface VendorKey {
  vendor: Vendor;
  label: string;
  /** A key is stored for this vendor. The key itself never reaches the window. */
  hasKey: boolean;
  /** The bots run on your own key, with this vendor. */
  inUse: boolean;
}

/**
 * One row per vendor for the "Saved keys" list: which have a key, which is in
 * use. A daemon from before per-vendor keys sends no `stored` map; for that
 * one, the vendor in use is the only one that can have a key.
 */
export function vendorKeys(view: ProviderView | null): VendorKey[] {
  return VENDORS.map(({ value, label }) => {
    const chosen = view?.byok.vendor === value;
    const hasKey = view
      ? (view.byok.stored?.[value] ?? (chosen ? view.byok.hasKey : false))
      : false;
    // "In use" only while the bots actually run on your own key.
    return { vendor: value, label, hasKey, inUse: chosen && view?.configured === 'byok' };
  });
}

/**
 * Why the picker cannot be used, or null when it can.
 *
 * Only one reason is knowable before the press. A bot mid-turn is the other,
 * and the daemon refuses that one with a sentence of its own — checking it here
 * would race the run that starts a moment later anyway.
 */
export function lockReason(view: ProviderView | null): string | null {
  if (!view?.overridden) return null;
  return (
    `A launch flag or the HARNESS_ENGINE environment variable is holding Lobstack on ` +
    `“${view.engine}”. That wins over anything chosen here, so the choice below is read-only ` +
    `until the flag is removed and Lobstack restarted.`
  );
}

/**
 * Would pressing Apply change anything?
 *
 * Guards against the switch that is not a switch: `provider.set` tears down
 * every live runtime session and drops the resume ids off every thread, so
 * pressing it on an unchanged form costs real work and buys nothing. Testing
 * the credential is the button for "is this still fine".
 */
export function isDirty(
  view: ProviderView | null,
  engine: Engine,
  draft: ProviderDraft,
): boolean {
  if (!view) return false;
  if (engine !== view.configured) return true;
  if (engine === 'copilot') return false;
  const side = engine === 'lobstack' ? draft.lobstack : draft.byok;
  if (keyForSet(side.key) !== undefined) return true;
  const stored = engine === 'lobstack' ? view.lobstack : view.byok;
  if (side.baseUrl.trim() !== stored.baseUrl) return true;
  return engine === 'byok' && draft.byok.vendor !== view.byok.vendor;
}

/** What to call an engine in a sentence. `mock` is reachable only by flag. */
export function engineLabel(engine: string): string {
  const known = ENGINES.find((e) => e.engine === engine);
  if (known) return known.name;
  if (engine === 'mock') return 'the mock engine';
  if (engine === 'local') return 'a model on this computer';
  return engine || 'an unknown engine';
}

export interface EngineChoice {
  engine: Engine;
  name: string;
  /** What it costs, and who bills it. The part people find out too late. */
  cost: string;
  /** What has to be true before it works. */
  needs: string;
}

/**
 * Three choices, each saying what it actually costs.
 *
 * Every one of these bills somebody. The Gateway is ours and is the default --
 * first, because "Log In with Lobstack" is the whole of setting it up. Copilot
 * spends an allowance the user is already paying GitHub for, and BYOK spends
 * their own vendor account; both remain real choices, which is exactly why this
 * list says who bills you rather than letting the default look free.
 */
export const ENGINES: EngineChoice[] = [
  {
    engine: 'lobstack',
    name: 'Lobstack Gateway',
    cost: 'Billed by us. Every turn is an ordinary Gateway call, metered on your org and itemised in the Console. New accounts start with free credit.',
    needs: 'Log In with Lobstack — one click in your browser. Or paste a key from the Console, starting lsk_live_.',
  },
  {
    engine: 'copilot',
    name: 'GitHub Copilot',
    cost: 'Billed by GitHub against your Copilot subscription — Individual, Business or Enterprise. Nothing here is metered by us.',
    needs: 'Sign in once in the copilot CLI. This window never sees the credential; it reads the one that CLI stored.',
  },
  {
    engine: 'byok',
    name: 'Your own key',
    cost: 'Billed by the vendor, direct. Nothing is metered by us, and nothing about these turns reaches the Console.',
    needs: 'A key from OpenAI, Anthropic, xAI or Google Gemini. Any other OpenAI-compatible host — Azure, OpenRouter, Together, Ollama, LM Studio — is the OpenAI choice with its own base URL.',
  },
];

export const VENDORS: Array<{ value: Vendor; label: string; hint: string; keyPlaceholder: string; baseUrlPlaceholder: string }> = [
  {
    value: 'openai',
    label: 'OpenAI',
    hint: 'OpenAI Chat Completions, or anything that speaks it. Leave the base URL empty for OpenAI itself.',
    keyPlaceholder: 'sk-…',
    baseUrlPlaceholder: 'https://api.openai.com/v1',
  },
  {
    value: 'anthropic',
    label: 'Anthropic',
    hint: 'The Anthropic Messages API. Leave the base URL empty for api.anthropic.com.',
    keyPlaceholder: 'sk-ant-…',
    baseUrlPlaceholder: 'https://api.anthropic.com',
  },
  {
    value: 'xai',
    label: 'xAI',
    hint: 'Grok models, with a key from console.x.ai. Leave the base URL empty for api.x.ai.',
    keyPlaceholder: 'xai-…',
    baseUrlPlaceholder: 'https://api.x.ai/v1',
  },
  {
    value: 'gemini',
    label: 'Gemini',
    hint: 'Google Gemini, with a key from aistudio.google.com. Leave the base URL empty for Google’s own endpoint.',
    keyPlaceholder: 'AIza…',
    baseUrlPlaceholder: 'https://generativelanguage.googleapis.com/v1beta/openai',
  },
];
