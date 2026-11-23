import { isOutsideAgentModel, type AgentRuntime, type Bot, type Id, type ModelCallSource } from '@harness/core';
import type { Store } from '@harness/store';
import { log } from './logger.js';
import { ledgerFields } from './usageLedger.js';

/**
 * One question to a bot's light model, with no tools, for the small jobs the
 * daemon does on the side: routing an unclear message (router.ts), proposing
 * taste from feedback (taste.ts). Text, or null on any failure or after the
 * timeout -- these are helpers, and a helper that fails must never be why the
 * real work did not happen.
 *
 * The call closes its own session, so one that loses the race to the timeout
 * still tidies up after itself when it does finish.
 *
 * Every request it makes goes in the request ledger under `ledger.source`,
 * charged to the bot it was made for. It is a few hundred tokens a time, and
 * still tokens the vendor bills: leaving them out was one of the reasons
 * Spend and the vendor's dashboard disagreed.
 */
export async function askLightModel(
  runtime: AgentRuntime,
  input: { threadId: Id; bot: Bot; prompt: string; system: string },
  timeoutMs: number,
  ledger?: { store: Store; source: Exclude<ModelCallSource, 'turn'> },
): Promise<string | null> {
  const model = input.bot.modelPolicy.light || input.bot.modelPolicy.primary;
  /*
   * An outside agent (`acp:...`) is a whole agent program on the person's own
   * account, not a light model: starting one to sort a message or read
   * feedback would be slow and spend their quota on a side job. These helpers
   * are allowed to give up, so they do.
   */
  if (isOutsideAgentModel(model)) return null;
  const work = (async (): Promise<string | null> => {
    const session = await runtime.startSession({
      threadId: input.threadId,
      botId: input.bot.id,
      systemPrompt: input.system,
      model,
      mcpServers: [],
      localTools: [],
    });
    try {
      let text = '';
      const done = new Promise<void>((resolve) => {
        session.on((e) => {
          if (e.type === 'text_delta') text += e.text;
          else if (e.type === 'message') text = e.text;
          else if (e.type === 'usage' && ledger) {
            try {
              ledger.store.usage.record({ source: ledger.source, botId: input.bot.id, ...ledgerFields(e.usage) });
            } catch (err) {
              log().warn('light-model', 'could not record a side call in the ledger', { err });
            }
          }
          else if (e.type === 'idle' || e.type === 'error') resolve();
        });
      });
      await session.send(input.prompt);
      await done;
      return text;
    } finally {
      void session.close().catch(() => undefined);
    }
  })().catch((err: unknown) => {
    log().warn('light-model', 'a side call to the light model failed', { err });
    return null;
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), timeoutMs);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
