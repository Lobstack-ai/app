import { describe, expect, it } from 'vitest';
import { openStore } from '@harness/store';
import { EventBus } from './bus.js';
import { dispatch, type RpcDeps } from './rpc.js';

/*
 * `bot.update` takes an agent's runtime (core agentRuntime.ts): null for the
 * workspace's, or an agent program's `acp:<id>`. Anything else is refused in
 * a sentence, never stored.
 */
describe('bot.update › runtime', () => {
  function setup(): { deps: RpcDeps; botId: string; close: () => void } {
    const store = openStore({ file: ':memory:', workspaceName: 'W' });
    const bus = new EventBus();
    const bot = store.bots.create({ name: 'Ada', role: '', systemPrompt: '' });
    return { deps: { store, bus } as unknown as RpcDeps, botId: bot.id, close: () => store.close() };
  }

  it('sets an agent program as the runtime and back, leaving the models alone', async () => {
    const { deps, botId, close } = setup();
    const before = deps.store.bots.require(botId).modelPolicy;
    const on = (await dispatch('bot.update', { botId, patch: { runtime: 'acp:claude-code' } }, deps)) as { runtime: string | null; modelPolicy: unknown };
    expect(on.runtime).toBe('acp:claude-code');
    expect(on.modelPolicy).toEqual(before);
    const off = (await dispatch('bot.update', { botId, patch: { runtime: null } }, deps)) as { runtime: string | null };
    expect(off.runtime).toBeNull();
    close();
  });

  it('refuses something that is not a runtime', async () => {
    const { deps, botId, close } = setup();
    for (const runtime of ['claude-sonnet-5', 'acp:', 'acp:../../x', 'lobstack']) {
      await expect(dispatch('bot.update', { botId, patch: { runtime } }, deps)).rejects.toThrow(/isn’t a runtime/);
    }
    expect(deps.store.bots.require(botId).runtime).toBeNull();
    close();
  });
});
