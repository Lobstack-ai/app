/**
 * A stand-in Gateway, so the adapter can be tested against real bytes.
 *
 * Modelled on `lobstack/cli/test/fake-gateway.mjs` and extended with the two
 * things the CLI never needed: tool calls, and a record of every request body it
 * received. The second is what lets a test assert that a resumed session
 * replayed its history -- the only way to prove the P0 case rather than assume
 * it, because the gateway is stateless and history is entirely the adapter's
 * problem.
 *
 * Three details are deliberate and each mirrors a failure this has seen:
 *
 *   - the stream is written in two pieces, cut mid-frame, because a client that
 *     parses per chunk rather than per frame drops tokens and nobody can
 *     reproduce it;
 *   - `finish_reason: "stop"` arrives one frame *before* the receipt, because a
 *     reader that stops there loses the only thing a metered gateway is for;
 *   - a request without `Bearer lsk_` gets 401 "missing credentials", which is
 *     exactly what a redirect that stripped the Authorization header looks like.
 */
import { createServer } from 'node:http';

const RECEIPT = {
  request_id: 'req_test',
  served_model: 'claude-haiku-4-5',
  requested_model: 'claude-opus-5',
  routed: true,
  cost_usd: 0.0011,
  savings_usd: 0.0044,
  priced: true,
  // The like-for-like case: the caller asked for opus and got haiku. The only
  // one that may be labelled "saved".
  baseline_reason: 'named',
  baseline_model: 'claude-opus-5',
  baseline_cost_usd: 0.0055,
};

const textFrames = (chunks) => [
  { choices: [{ index: 0, delta: { role: 'assistant', content: '' } }] },
  ...chunks.map((content) => ({ choices: [{ index: 0, delta: { content } }] })),
  { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
];

/** An assistant turn that calls a tool, with the arguments split across frames. */
const toolFrames = (name, args) => [
  { choices: [{ index: 0, delta: { role: 'assistant', content: '' } }] },
  {
    choices: [
      {
        index: 0,
        delta: {
          tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name, arguments: '' } }],
        },
      },
    ],
  },
  // Arguments in two pieces: a client that does not concatenate them parses
  // half a JSON object and calls the tool with nothing.
  {
    choices: [
      {
        index: 0,
        delta: {
          tool_calls: [{ index: 0, function: { arguments: args.slice(0, 4) } }],
        },
      },
    ],
  },
  {
    choices: [
      {
        index: 0,
        delta: { tool_calls: [{ index: 0, function: { arguments: args.slice(4) } }] },
      },
    ],
  },
  { choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] },
];

const usageFrame = (receipt) => ({
  choices: [],
  model: 'claude-haiku-4-5',
  usage: {
    prompt_tokens: 400,
    completion_tokens: 140,
    total_tokens: 540,
    prompt_tokens_details: { cached_tokens: 120 },
  },
  ...(receipt === null ? {} : { x_lobstack: receipt }),
});

function shapeReceipt({ unpriced, ceilingBaseline, noReceipt }) {
  if (noReceipt) return null;
  if (unpriced) return { ...RECEIPT, cost_usd: null, savings_usd: null, priced: false };
  if (ceilingBaseline) {
    // Nobody asked for the baseline model here. The receipt has to say so, and
    // the client has to render it differently.
    return {
      ...RECEIPT,
      requested_model: 'auto',
      baseline_reason: 'plan_ceiling',
      baseline_model: 'claude-fable-5-1',
    };
  }
  return RECEIPT;
}

/**
 * @param {object} [o]
 * @param {boolean} [o.unpriced]        cost_usd null, priced false
 * @param {boolean} [o.ceilingBaseline] baseline_reason plan_ceiling
 * @param {boolean} [o.noReceipt]       no x_lobstack at all, like an older gateway
 * @param {string}  [o.toolName]        first turn calls this tool, second answers
 * @param {string}  [o.toolArgs]        JSON arguments for that call
 * @param {number}  [o.redirect]        answer every request with this 3xx status
 */
export function startFakeGateway(o = {}) {
  const { unpriced = false, ceilingBaseline = false, noReceipt = false } = o;
  /** Every chat request body, in order. The history assertions read this. */
  const requests = [];

  const server = createServer(async (req, res) => {
    if (o.redirect) {
      // A redirect that changes host is where Authorization goes to die.
      res.writeHead(o.redirect, { location: 'https://elsewhere.example/api/gateway/v1' });
      res.end();
      return;
    }

    const auth = req.headers.authorization;
    if (!auth || !auth.startsWith('Bearer lsk_')) {
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'missing credentials' } }));
      return;
    }

    if (req.url?.endsWith('/models')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          object: 'list',
          data: [
            { id: 'claude-haiku-4-5', label: 'Haiku', tier: 'small', price_per_mtok: { input: 1, output: 5 } },
            { id: 'claude-opus-5', label: 'Opus', tier: 'flagship', price_per_mtok: { input: 5, output: 25 } },
            { id: 'claude-fable-5-1', label: 'Fable', tier: 'frontier', price_per_mtok: { input: 9, output: 45 } },
            // No price at all. A client must render this without inventing a zero.
            { id: 'llama-4-scout-local', label: 'Scout', tier: 'open', price_per_mtok: {} },
          ],
        }),
      );
      return;
    }

    const body = await readBody(req);
    requests.push({ body, client: req.headers['x-lobstack-client'] ?? null });

    // The tool turn comes first and only once: the second request is the model
    // answering with the tool's result in front of it.
    const alreadyCalled = requests
      .slice(0, -1)
      .some((r) => JSON.stringify(r.body.messages ?? []).includes('"tool_calls"'));
    const wantsTool =
      Boolean(o.toolName) && !alreadyCalled &&
      !(body.messages ?? []).some((m) => m.role === 'tool');

    const frames = wantsTool
      ? [...toolFrames(o.toolName, o.toolArgs ?? '{}'), usageFrame(shapeReceipt({ unpriced, ceilingBaseline, noReceipt }))]
      : [
          ...textFrames(['Hello', ' there']),
          usageFrame(shapeReceipt({ unpriced, ceilingBaseline, noReceipt })),
        ];

    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const text = frames.map((f) => `data: ${JSON.stringify(f)}\n\n`).join('') + 'data: [DONE]\n\n';

    // Cut mid-frame. Whole-frame writes would never exercise the buffer.
    const cut = Math.floor(text.length * 0.37);
    res.write(text.slice(0, cut));
    await new Promise((r) => setTimeout(r, 5));
    res.write(text.slice(cut));
    res.end();
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${port}/api/gateway/v1`,
        requests,
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}

function readBody(req) {
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (c) => {
      raw += c;
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(raw));
      } catch {
        resolve({});
      }
    });
  });
}
