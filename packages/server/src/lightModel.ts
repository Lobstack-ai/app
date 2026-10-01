import type { AgentRuntime, Bot, Id } from '@harness/core';
import { log } from './logger.js';

/**
 * One question to a bot's light model, with no tools, for the small jobs the
 * daemon does on the side: routing an unclear message (router.ts), proposing
 * taste from feedback (taste.ts). Text, or null on any failure or after the
 * timeout -- these are helpers, and a helper that fails must never be why the
 * real work did not happen.
 *
 * The call closes its own session, so one that loses the race to the timeout
 * still tidies up after itself when it does finish.
 */
export async function askLightModel(
  runtime: AgentRuntime,
  input: { threadId: Id; bot: Bot; prompt: string; system: string },
  timeoutMs: number,
): Promise<string | null> {
  const model = input.bot.modelPolicy.light || input.bot.modelPolicy.primary;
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
