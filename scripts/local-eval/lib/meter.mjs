/**
 * A pass-through between the app and the model server that writes down what
 * the app cannot tell us: how fast the model wrote, how many tokens it used,
 * and whether every tool call it made was well-formed JSON.
 *
 * Nothing is changed on the way through. The app is pointed at this address
 * instead of the model server's, and every byte goes on unchanged in both
 * directions; this only reads the streamed reply as it passes.
 *
 * Speed is llama-server's own number when it sends one (`timings` on the last
 * frame: `predicted_per_second`), and otherwise output tokens over the time
 * from the first token to the last.
 */

import http from 'node:http';

export function startMeter({ target, port }) {
  const base = target.replace(/\/+$/, '');
  const records = [];
  let task = null;

  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', async () => {
      const body = Buffer.concat(chunks);
      // The app asks `<us>/v1/...`; the model server is `<base>` which already ends in /v1.
      const path = req.url.replace(/^\/v1(?=\/|$)/, '');
      const record = { task, path, startedAt: Date.now(), firstTokenAt: null, endedAt: null, status: null, tools: false, promptTokens: 0, completionTokens: 0, serverTokensPerSec: null, toolCalls: [], error: null };
      let request = null;
      if (req.method === 'POST' && body.length) {
        try {
          request = JSON.parse(body.toString('utf8'));
          record.tools = Array.isArray(request.tools) && request.tools.length > 0;
        } catch {
          // not JSON; pass it on anyway
        }
      }
      const headers = { ...req.headers };
      delete headers.host;
      delete headers['content-length'];
      let upstream;
      try {
        upstream = await fetch(base + path, {
          method: req.method,
          headers,
          body: req.method === 'GET' || req.method === 'HEAD' ? undefined : body,
          signal: AbortSignal.timeout(30 * 60_000),
        });
      } catch (err) {
        record.error = err instanceof Error ? err.message : String(err);
        record.endedAt = Date.now();
        if (path.includes('/chat/completions')) records.push(record);
        res.writeHead(502, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message: `Could not reach the model server: ${record.error}` } }));
        return;
      }
      record.status = upstream.status;
      const outHeaders = {};
      upstream.headers.forEach((v, k) => {
        if (k !== 'content-length' && k !== 'content-encoding' && k !== 'transfer-encoding') outHeaders[k] = v;
      });
      res.writeHead(upstream.status, outHeaders);

      const isChat = path.includes('/chat/completions');
      const calls = new Map();
      let buffer = '';
      const readFrame = (line) => {
        if (!line.startsWith('data:')) return;
        const data = line.slice(5).trim();
        if (!data || data === '[DONE]') return;
        let frame;
        try {
          frame = JSON.parse(data);
        } catch {
          return;
        }
        const delta = frame.choices?.[0]?.delta;
        if (delta && (delta.content || delta.reasoning_content || delta.tool_calls) && record.firstTokenAt === null) {
          record.firstTokenAt = Date.now();
        }
        for (const tc of delta?.tool_calls ?? []) {
          const c = calls.get(tc.index) ?? { name: '', args: '' };
          if (tc.function?.name) c.name = tc.function.name;
          if (tc.function?.arguments) c.args += tc.function.arguments;
          calls.set(tc.index, c);
        }
        if (frame.usage) {
          record.promptTokens = frame.usage.prompt_tokens ?? record.promptTokens;
          record.completionTokens = frame.usage.completion_tokens ?? record.completionTokens;
        }
        if (frame.timings && typeof frame.timings.predicted_per_second === 'number') {
          record.serverTokensPerSec = frame.timings.predicted_per_second;
        }
      };

      try {
        if (upstream.body) {
          for await (const chunk of upstream.body) {
            res.write(chunk);
            if (isChat) {
              buffer += Buffer.from(chunk).toString('utf8');
              let at;
              while ((at = buffer.indexOf('\n')) >= 0) {
                readFrame(buffer.slice(0, at).trim());
                buffer = buffer.slice(at + 1);
              }
            }
          }
        }
        if (isChat && buffer.trim()) {
          // Not streamed: one JSON body.
          readFrame(buffer.trim());
          try {
            const whole = JSON.parse(buffer);
            for (const tc of whole.choices?.[0]?.message?.tool_calls ?? []) {
              calls.set(calls.size, { name: tc.function?.name ?? '', args: tc.function?.arguments ?? '' });
            }
            if (whole.usage) {
              record.promptTokens = whole.usage.prompt_tokens ?? 0;
              record.completionTokens = whole.usage.completion_tokens ?? 0;
            }
            if (whole.timings?.predicted_per_second) record.serverTokensPerSec = whole.timings.predicted_per_second;
          } catch {
            // was SSE after all
          }
        }
      } catch (err) {
        record.error = err instanceof Error ? err.message : String(err);
      }
      res.end();
      record.endedAt = Date.now();
      record.toolCalls = [...calls.values()].map((c) => ({ name: c.name, wellFormed: parses(c.args) }));
      if (isChat) records.push(record);
    });
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () =>
      resolve({
        url: `http://127.0.0.1:${port}/v1`,
        setTask(id) {
          task = id;
        },
        recordsFor(id) {
          return records.filter((r) => r.task === id);
        },
        close() {
          return new Promise((r) => server.close(() => r()));
        },
      }),
    );
  });
}

function parses(text) {
  if (!text || !text.trim()) return true; // no arguments is a valid call to a tool that takes none
  try {
    const v = JSON.parse(text);
    return typeof v === 'object' && v !== null;
  } catch {
    return false;
  }
}

/** One task's model numbers, from the meter's records. */
export function summariseModelUse(records) {
  const chat = records.filter((r) => r.endedAt);
  const completion = chat.reduce((n, r) => n + (r.completionTokens || 0), 0);
  const prompt = chat.reduce((n, r) => n + (r.promptTokens || 0), 0);
  // Weighted by tokens, so one tiny reply does not swing the average.
  let speedWeight = 0;
  let speedSum = 0;
  for (const r of chat) {
    const tokens = r.completionTokens || 0;
    let tps = r.serverTokensPerSec;
    if (!tps && tokens > 0 && r.firstTokenAt && r.endedAt > r.firstTokenAt) tps = tokens / ((r.endedAt - r.firstTokenAt) / 1000);
    if (tps && tokens > 0) {
      speedSum += tps * tokens;
      speedWeight += tokens;
    }
  }
  const calls = chat.flatMap((r) => r.toolCalls);
  return {
    modelRequests: chat.length,
    promptTokens: prompt,
    outputTokens: completion,
    tokensPerSec: speedWeight ? Math.round((speedSum / speedWeight) * 10) / 10 : null,
    toolCallsWritten: calls.length,
    toolCallsMalformed: calls.filter((c) => !c.wellFormed).length,
    modelErrors: chat.filter((r) => r.error || (r.status && r.status >= 400)).map((r) => r.error ?? `HTTP ${r.status}`),
  };
}
