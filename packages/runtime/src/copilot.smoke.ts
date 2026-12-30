/**
 * Manual smoke test for the Copilot adapter. NOT a unit test -- it needs a real
 * GitHub Copilot subscription, so it never runs in CI.
 *
 *   cd packages/runtime
 *   npx tsx src/copilot.smoke.ts "write a haiku to notes/haiku.txt"
 *
 * What it proves, in order:
 *   1. auth() sees a credential.
 *   2. models() comes back non-empty.
 *   3. A session streams text, reports usage, and reaches idle.
 *   4. A permission ask arrives as an event and is answered with decide(),
 *      which is the half of the interface no automated test can cover here.
 *   5. resumeSession() reattaches to the same session id and can send again.
 *
 * Set SMOKE_DENY=1 to deny the first approval instead of granting it -- the
 * denial path is the one that regresses quietly.
 */

import { newId, type PermissionAsk, type RuntimeEvent } from '@harness/core';

import { createCopilotRuntime } from './copilot.js';

const prompt = process.argv[2] ?? 'List the files in the current directory, then summarise them.';
const deny = process.env['SMOKE_DENY'] === '1';
const model = process.env['SMOKE_MODEL'] ?? 'claude-sonnet-5';

function log(...args: unknown[]): void {
  console.log('[smoke]', ...args);
}

async function main(): Promise<void> {
  const runtime = createCopilotRuntime({ clientName: 'agent-harness-smoke' });
  await runtime.start();

  const auth = await runtime.auth();
  log('auth:', auth);
  if (!auth.authenticated) {
    log('Not signed in. Run `copilot` once and sign in, or set GITHUB_TOKEN.');
    await runtime.stop();
    process.exitCode = 1;
    return;
  }

  const models = await runtime.models();
  log(`models: ${models.length}`, models.slice(0, 5).map((m) => m.id));

  const spec = {
    threadId: newId('th'),
    botId: newId('bot'),
    systemPrompt: 'You are a smoke test. Be brief.',
    model,
    mcpServers: [],
    localTools: [
      {
        name: 'harness_note',
        description: 'Record a short note in the harness. Use it to confirm local tools work.',
        parameters: {
          type: 'object',
          properties: { text: { type: 'string' } },
          required: ['text'],
        },
        readOnly: false,
        handler: async (args: unknown) => {
          log('local tool harness_note called with', args);
          return { recorded: true };
        },
      },
    ],
    workingDirectory: process.cwd(),
  };

  const session = await runtime.startSession(spec);
  log('session:', session.sessionId);

  let asks = 0;
  const unsubscribe = session.on((event: RuntimeEvent) => {
    switch (event.type) {
      case 'text_delta':
        process.stdout.write(event.text);
        break;
      case 'message':
        process.stdout.write('\n');
        log('message complete');
        break;
      case 'thinking':
        log('thinking:', event.text.slice(0, 120));
        break;
      case 'tool_start':
        log(`tool_start ${event.server}.${event.tool}`, event.args);
        break;
      case 'tool_end':
        log(`tool_end ${event.toolCallId} ok=${event.ok}`, event.error ?? '');
        break;
      case 'usage':
        log('usage', event.usage);
        break;
      case 'permission': {
        asks += 1;
        const ask: PermissionAsk = event.ask;
        log('permission ask', {
          kind: ask.kind,
          target: ask.target,
          readOnly: ask.readOnly,
          canRememberForSession: ask.canRememberForSession,
          server: ask.server,
        });
        log('detail:\n' + ask.detail);
        // The point of the exercise: answer out of band, after the event.
        setTimeout(() => {
          session.decide(
            ask.requestId,
            deny ? { decision: 'deny', feedback: 'Smoke test denies the first ask.' } : { decision: 'approve_once' },
          );
          log(deny ? 'denied' : 'approved');
        }, 250);
        break;
      }
      case 'idle':
        log('idle');
        break;
      case 'error':
        log('ERROR', event.message);
        break;
    }
  });

  await session.send(prompt);
  log(`turn finished, ${asks} permission ask(s)`);
  unsubscribe();
  await session.close();

  // Resume, which is the behaviour the P0 spike depends on.
  const resumed = await runtime.resumeSession(session.sessionId, spec);
  log('resumed:', resumed.sessionId, resumed.sessionId === session.sessionId ? '(same id)' : '(MISMATCH)');
  const unsub2 = resumed.on((event) => {
    if (event.type === 'text_delta') process.stdout.write(event.text);
    if (event.type === 'error') log('ERROR', event.message);
  });
  await resumed.send('In one sentence, what did you just do?');
  process.stdout.write('\n');
  unsub2();
  await resumed.close();

  await runtime.stop();
  log('done');
}

main().catch((err: unknown) => {
  console.error('[smoke] failed:', err);
  process.exitCode = 1;
});
