/**
 * Where the engine's own settings live, and why each one lives there.
 *
 * Three settings, three homes, and the split is the point:
 *
 *   the engine        the workspace database, because it is a choice a person
 *                     made and a command-line flag cannot remember one
 *   the base URL      the same, for the same reason
 *   the API key       the vault, because it is a credential
 *
 * The vault is how every other secret in this workspace is stored: encrypted at
 * rest under a key the desktop shell reads from the OS credential store --
 * Keychain, Credential Manager, libsecret -- and hands over in
 * `HARNESS_VAULT_KEY`. A copied, synced or backed-up data directory then carries
 * the ciphertext and not the key. Putting an `lsk_live_` key in a settings row
 * would undo that for the one credential that can spend money.
 *
 * `LOBSTACK_API_KEY` still wins when it is set, because a container has no
 * credential store worth writing to, and because that is the variable every
 * other Lobstack client already reads.
 */

import type { EngineSettings, RuntimeEngine } from '@harness/core';
import { RUNTIME_ENGINES, isRuntimeEngine, resolveGatewayBase } from '@harness/runtime';
import type { Store } from '@harness/store';

import { GATEWAY_CREDENTIAL_REF, GATEWAY_KEY_FIELD, type ServerConfig } from './config.js';
import type { SecretVault } from './vault.js';

export const ENGINE_SETTING_KEY = 'engine';
export const GATEWAY_BASE_URL_SETTING_KEY = 'gateway.baseUrl';

/** The environment variable every Lobstack client reads. */
const ENV_KEY = 'LOBSTACK_API_KEY';

export interface EngineSettingsDeps {
  store: Store;
  vault: SecretVault;
  config: ServerConfig;
  runtime: { readonly engine: RuntimeEngine };
}

/** The engine this workspace has chosen, or null when nobody has chosen one. */
export function chosenEngine(store: Store): RuntimeEngine | null {
  const stored = store.settings.get(ENGINE_SETTING_KEY);
  return stored && isRuntimeEngine(stored) ? stored : null;
}

/**
 * Which engine to start.
 *
 * The stored choice wins over the default, and an explicit `--engine` wins over
 * both -- otherwise a workspace that once chose the gateway could never be
 * booted back onto the mock to debug it, which is the one thing an operator
 * needs the flag for.
 */
export function engineToStart(store: Store, config: ServerConfig, argv: string[]): RuntimeEngine {
  const explicit = argv.some((a) => a.startsWith('--engine=')) || Boolean(process.env['HARNESS_ENGINE']);
  if (explicit) return config.engine;
  return chosenEngine(store) ?? config.engine;
}

export function gatewayBaseUrl(store: Store, config: ServerConfig): string {
  const stored = store.settings.get(GATEWAY_BASE_URL_SETTING_KEY);
  return resolveGatewayBase(stored ?? config.gatewayBaseUrl).baseUrl;
}

export function readGatewayKey(vault: SecretVault): {
  key: string | null;
  source: 'vault' | 'environment' | 'none';
} {
  const fromEnv = process.env[ENV_KEY]?.trim();
  if (fromEnv) return { key: fromEnv, source: 'environment' };
  const stored = vault.get(GATEWAY_CREDENTIAL_REF)[GATEWAY_KEY_FIELD]?.trim();
  if (stored) return { key: stored, source: 'vault' };
  return { key: null, source: 'none' };
}

/** An empty string forgets the key. Omitting the field leaves it alone. */
export function storeGatewayKey(vault: SecretVault, key: string): void {
  const trimmed = key.trim();
  if (!trimmed) {
    vault.remove(GATEWAY_CREDENTIAL_REF);
    return;
  }
  vault.put(GATEWAY_CREDENTIAL_REF, { [GATEWAY_KEY_FIELD]: trimmed });
}

/** What the client is told. Never the key itself. */
export function engineSettings(deps: EngineSettingsDeps): EngineSettings {
  const { key, source } = readGatewayKey(deps.vault);
  return {
    engine: deps.runtime.engine,
    chosenEngine: chosenEngine(deps.store),
    available: RUNTIME_ENGINES,
    gatewayBaseUrl: gatewayBaseUrl(deps.store, deps.config),
    gatewayKeySet: key !== null,
    gatewayKeySource: source,
  };
}
