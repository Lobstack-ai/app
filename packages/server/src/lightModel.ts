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
  /** `alsoFrom`: other conversations whose words are in the prompt (careful.ts). */
  input: { threadId: Id; bot: Bot; prompt: string; system: string; alsoFrom?: readonly Id[] },
  timeoutMs: number,
  ledger?: { store: Store; source: Exclude<ModelCallSource, 'turn'> },
  /**
   * Its workspace closing (workspaces/lifetime.ts). The call gives up at once,
   * as it does at the timeout, and closes its session; and nothing it hears
   * afterwards is written to a database that is about to be closed.
   */
  signal?: AbortSignal,
): Promise<string | null> {
  const model = input.bot.modelPolicy.light || input.bot.modelPolicy.primary;
  /*
   * An outside agent (`acp:...`) is a whole agent program on the person's own
   * account, not a light model: starting one to sort a message or read
   * feedback would be slow and spend their quota on a side job. These helpers
   * are allowed to give up, so they do.
   */
  if (isOutsideAgentModel(model)) return null;
  if (signal?.aborted) return null;
  const work = (async (): Promise<string | null> => {
    const session = await runtime.startSession({
      threadId: input.threadId,
      botId: input.bot.id,
      systemPrompt: input.system,
      model,
      mcpServers: [],
      localTools: [],
      side: true,
      ...(input.alsoFrom?.length ? { alsoFrom: input.alsoFrom } : {}),
    });
    /* Closing the session is how a call that has been told to stop actually stops. */
    const stop = (): void => void session.close().catch(() => undefined);
    if (signal?.aborted) {
      stop();
      return null;
    }
    let text = '';
    let finish: () => void = () => undefined;
    const onAbort = (): void => finish();
    try {
      const done = new Promise<void>((resolve) => {
        finish = resolve;
        session.on((e) => {
          if (e.type === 'text_delta') text += e.text;
          else if (e.type === 'message') text = e.text;
          else if (e.type === 'usage' && ledger && !signal?.aborted) {
            try {
              ledger.store.usage.record({ source: ledger.source, botId: input.bot.id, ...ledgerFields(e.usage) });
            } catch (err) {
              log().warn('light-model', 'could not record a side call in the ledger', { err });
            }
          }
          else if (e.type === 'idle' || e.type === 'error') resolve();
        });
      });
      signal?.addEventListener('abort', onAbort, { once: true });
      await Promise.race([session.send(input.prompt), done]);
      await done;
      return signal?.aborted ? null : text;
    } finally {
      signal?.removeEventListener('abort', onAbort);
      stop();
    }
  })().catch((err: unknown) => {
    log().warn('light-model', 'a side call to the light model failed', { err });
    return null;
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), timeoutMs);
    onAbort = () => resolve(null);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
  try {
    const text = await Promise.race([work, timeout]);
    return signal?.aborted ? null : text;
  } finally {
    clearTimeout(timer);
    if (onAbort) signal?.removeEventListener('abort', onAbort);
  }
}
