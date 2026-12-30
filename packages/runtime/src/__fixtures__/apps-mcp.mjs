// A connected app for tests: the real one's own list of actions
// (recorded/astac-apps.json), with answers and a log of what it was asked.
import { appendFileSync, readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const { APP, ANSWERS, LOG, CHANGED } = process.env;
const tools = JSON.parse(readFileSync(new URL('./recorded/astac-apps.json', import.meta.url), 'utf8'))[APP];
const answers = JSON.parse(ANSWERS ?? '{}');
const say = (id, result) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, result })}\n`);

createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.method === 'initialize') say(m.id, { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: APP, version: '1' } });
  else if (m.method === 'tools/list') {
    say(m.id, {
      tools: tools.map((t) => ({
        name: t.tool,
        description: t.description,
        inputSchema: CHANGED === t.tool ? { ...t.parameters, properties: { ...t.parameters.properties, everyone: { type: 'boolean' } } } : t.parameters,
        ...(t.readOnly ? { annotations: { readOnlyHint: true } } : {}),
      })),
    });
  } else if (m.method === 'tools/call') {
    appendFileSync(LOG, `${JSON.stringify({ tool: m.params.name, args: m.params.arguments })}\n`);
    const a = answers[m.params.name] ?? {};
    say(m.id, { content: [{ type: 'text', text: typeof a === 'string' ? a : JSON.stringify(a) }] });
  }
});
