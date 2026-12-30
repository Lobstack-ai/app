/**
 * The keys people save for their plans. The four vendors Lobstack already
 * kept keys for stay exactly where they were (providers.ts), so a key saved
 * years ago is a connected plan here; Mistral and OpenRouter get slots of
 * their own beside them. Only the vault ever holds one.
 */

import type { PlanId } from '@harness/core';
import { BYOK_VENDOR_BASE_URL } from '@harness/runtime';
import { bindKey, boundOrigin, byokCredentialRef, keyDestination, readByokCredential, readProviderSettings, writeByokCredential, writeProviderSettings, type ByokVendor } from '../providers.js';
import { rememberSecretForRedaction, type SecretVault } from '../vault.js';
import { addressOf } from './catalog.js';
import type { PoolEngine } from './engines.js';
import { OPENROUTER } from './openrouter.js';

export const MISTRAL = 'https://api.mistral.ai';

export interface KeyPlace {
  engine: PoolEngine;
  /** A vendor Lobstack already kept a key for. */
  vendor: ByokVendor | null;
  /** The company's page a key is made on. */
  page: string;
  /** The company, as the sentence about its key says it. */
  company: string;
}

export const KEY_PLACES: Readonly<Partial<Record<PlanId, KeyPlace>>> = {
  claude: { engine: 'anthropic', vendor: 'anthropic', page: 'https://platform.claude.com/settings/keys', company: 'Anthropic' },
  openai: { engine: 'openai', vendor: 'openai', page: 'https://platform.openai.com/api-keys', company: 'OpenAI' },
  googlegemini: { engine: 'gemini', vendor: 'gemini', page: 'https://aistudio.google.com/apikey', company: 'Google' },
  x: { engine: 'xai', vendor: 'xai', page: 'https://console.x.ai', company: 'Grok' },
  mistralai: { engine: 'mistral', vendor: null, page: 'https://console.mistral.ai/api-keys', company: 'Mistral' },
  openrouter: { engine: 'openrouter', vendor: null, page: `${OPENROUTER}/keys`, company: 'OpenRouter' },
};

/** A plan that is a company in the catalog: where its key is made, and where a key can be asked about when its list answers anybody. */
export const SELLER_PLACES: Readonly<Partial<Record<PlanId, { page: string; company: string }>>> = {
  huggingface: { page: 'https://huggingface.co/settings/tokens/new?tokenType=fineGrained&ownUserPermissions=inference.serverless.write', company: 'Hugging Face' },
  deepseek: { page: 'https://platform.deepseek.com/api_keys', company: 'DeepSeek' },
  opencode: { page: 'https://opencode.ai/go', company: 'OpenCode' },
  minimax: { page: 'https://platform.minimax.io/console/plan', company: 'MiniMax' },
  ollama: { page: 'https://ollama.com/settings/keys', company: 'Ollama' },
  stepfun: { page: 'https://platform.stepfun.ai/interface-key', company: 'StepFun' },
  poe: { page: 'https://poe.com/api/keys', company: 'Poe' },
};
/** Their list of models needs no key, so this is asked instead: it says no to a wrong one (each tried with a made-up key, 2026-12-29). */
export const ASK_ABOUT: Readonly<Record<string, string>> = {
  huggingface: 'https://huggingface.co/api/whoami-v2',
  'ollama-cloud': 'https://ollama.com/api/balance',
  poe: 'https://api.poe.com/usage/current_balance',
};

const OWN_REF = (plan: PlanId): string => `provider:plan:${plan}`;
const SELLER_REF = (seller: string): string => `provider:seller:${seller}`;

export interface SellerKey {
  key: string;
  baseUrl: string;
  /** Null for a key the person pasted. A log in's runs out, and is changed for a new one before it does. */
  login: { refresh: string | null; until: number; lasts: number } | null;
}

export class PlanKeys {
  constructor(
    private readonly vault: SecretVault,
    private readonly providerFile: string,
  ) {}

  /** Is one saved? Never reads it out. */
  async has(plan: PlanId): Promise<boolean> {
    const at = KEY_PLACES[plan];
    return at ? this.vault.has(at.vendor ? byokCredentialRef(at.vendor) : OWN_REF(plan)) : false;
  }

  /** The key and where it may be sent. Null when there is none, or its address was changed since it was saved. */
  async read(plan: PlanId): Promise<{ key: string; baseUrl: string } | null> {
    const at = KEY_PLACES[plan];
    if (!at) return null;
    if (!at.vendor) {
      const key = ((await this.vault.get(OWN_REF(plan))).apiKey ?? '').trim();
      if (key) rememberSecretForRedaction(key);
      return key ? { key, baseUrl: plan === 'openrouter' ? `${OPENROUTER}/api/v1` : MISTRAL } : null;
    }
    const key = await readByokCredential(this.vault, at.vendor);
    if (!key) return null;
    const settings = readProviderSettings(this.providerFile);
    /* The one address field belongs to the vendor in use (providers.ts). */
    const own = { ...settings, byok: { ...settings.byok, baseUrl: settings.byok.vendor === at.vendor ? settings.byok.baseUrl : '' } };
    const to = keyDestination(own, 'byok', at.vendor, BYOK_VENDOR_BASE_URL);
    const bound = boundOrigin(settings, 'byok', at.vendor);
    if (bound && bound !== to) return null;
    return { key, baseUrl: own.byok.baseUrl || BYOK_VENDOR_BASE_URL[at.vendor] };
  }

  /** A key for a company in the catalog, kept with the address it was saved for. */
  async readSeller(seller: string): Promise<SellerKey | null> {
    const kept = await this.vault.get(SELLER_REF(seller));
    const key = (kept.apiKey ?? '').trim();
    if (key) rememberSecretForRedaction(key);
    /* The app's own copy says where it goes. If an update moved it, the person says yes again by adding the key again. */
    if (!key || !kept.baseUrl || kept.baseUrl !== addressOf(seller)) return null;
    const until = Number(kept.until);
    if (kept.refresh) rememberSecretForRedaction(kept.refresh);
    return { key, baseUrl: kept.baseUrl, login: kept.refresh || kept.until ? { refresh: kept.refresh || null, until: Number.isFinite(until) && until > 0 ? until : 0, lasts: Number(kept.lasts) || 0 } : null };
  }

  async writeSeller(seller: string, key: string, login: SellerKey['login'] = null): Promise<void> {
    const baseUrl = addressOf(seller);
    if (!baseUrl) throw new Error('Lobstack can’t use a key there.');
    if (!key) return void (await this.vault.remove(SELLER_REF(seller)));
    rememberSecretForRedaction(key);
    if (login?.refresh) rememberSecretForRedaction(login.refresh);
    await this.vault.put(SELLER_REF(seller), { apiKey: key, baseUrl, ...(login ? { refresh: login.refresh ?? '', until: String(login.until), lasts: String(login.lasts) } : {}) });
  }

  async write(plan: PlanId, key: string): Promise<void> {
    const at = KEY_PLACES[plan];
    if (!at) throw new Error('That plan has no key.');
    const trimmed = key.trim();
    if (!at.vendor) {
      if (!trimmed) return void (await this.vault.remove(OWN_REF(plan)));
      rememberSecretForRedaction(trimmed);
      await this.vault.put(OWN_REF(plan), { apiKey: trimmed });
      return;
    }
    await writeByokCredential(this.vault, at.vendor, trimmed);
    const settings = readProviderSettings(this.providerFile);
    const own = { ...settings, byok: { ...settings.byok, baseUrl: settings.byok.vendor === at.vendor ? settings.byok.baseUrl : '' } };
    bindKey(settings, 'byok', at.vendor, trimmed ? keyDestination(own, 'byok', at.vendor, BYOK_VENDOR_BASE_URL) : '');
    writeProviderSettings(this.providerFile, settings);
  }
}
