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

const OWN_REF = (plan: PlanId): string => `provider:plan:${plan}`;
const SELLER_REF = (seller: string): string => `provider:seller:${seller}`;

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
  async readSeller(seller: string): Promise<{ key: string; baseUrl: string } | null> {
    const kept = await this.vault.get(SELLER_REF(seller));
    const key = (kept.apiKey ?? '').trim();
    if (key) rememberSecretForRedaction(key);
    /* The app's own copy says where it goes. If an update moved it, the person says yes again by adding the key again. */
    return key && kept.baseUrl && kept.baseUrl === addressOf(seller) ? { key, baseUrl: kept.baseUrl } : null;
  }

  async writeSeller(seller: string, key: string): Promise<void> {
    const baseUrl = addressOf(seller);
    if (!baseUrl) throw new Error('Lobstack can’t use a key there.');
    if (!key) return void (await this.vault.remove(SELLER_REF(seller)));
    rememberSecretForRedaction(key);
    await this.vault.put(SELLER_REF(seller), { apiKey: key, baseUrl });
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
