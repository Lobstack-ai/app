import { planByRules, stepSends, type Bot, type Channel, type LaidStep, type Message, type Relay, type Run, type Thread } from '@harness/core';

/** Sample mode: a job laid out on Home, moving a step at a time the way the service moves one. */
export interface LaidWorld {
  messages: Message[];
  runs: Run[];
  threads: Thread[];
  channels: Channel[];
  now: () => string;
  later: (ms: number, fn: () => void) => void;
  emit: (m: Message) => void;
}
const mine = new Set<string>();
let n = 0;

function put(w: LaidWorld, m: Message, relay: Relay): void {
  m.relay = relay;
  w.emit(m);
}
function advance(w: LaidWorld, m: Message): void {
  const r = m.relay!;
  if (r.state !== 'running') return;
  const i = r.steps.findIndex((s) => s.status === 'waiting');
  if (i < 0) return put(w, m, { ...r, state: 'done', hold: null, endedAt: w.now() });
  if (r.steps[i]!.ask) return put(w, m, { ...r, state: 'held', hold: 'yes' });
  const tick = (n += 1);
  put(w, m, { ...r, hold: null, steps: r.steps.map((s, k) => (k === i ? { ...s, status: 'working', runId: `run_laid_${tick}` } : s)) });
  w.later(2600, () => {
    const now = m.relay!;
    if (now.state !== 'running' || now.steps[i]?.runId !== `run_laid_${tick}`) return;
    const spentUsd = Math.round(((now.spentUsd ?? 0) + 0.18) * 100) / 100;
    /* A check here finds one thing the first time, and passes the second. */
    if (now.steps[i]!.check && !now.steps[i]!.sentBack) {
      let from = i - 1;
      while (from > 0 && now.steps[from]!.check) from -= 1;
      put(w, m, { ...now, spentUsd, steps: now.steps.map((s, k) => (k === from ? { ...s, status: 'waiting', runId: null, fix: 'Two totals don’t match the bank' } : k === i ? { ...s, status: 'waiting', runId: null, sentBack: 1 } : s)) });
      w.later(450, () => advance(w, m));
      return;
    }
    put(w, m, { ...now, spentUsd, steps: now.steps.map((s, k) => (k === i ? { ...s, status: 'done', ...(s.check ? { verdict: 'passed' as const } : {}) } : s)) });
    w.later(450, () => advance(w, m));
  });
}

/** Jobs in each state that needs a person, for `?jobs`. */
function sample(w: LaidWorld, id: string, title: string, relay: Relay): void {
  const at = w.now();
  const channel = w.channels.find((c) => c.id === 'ch_ops')!;
  w.threads.push({ id: `th_${id}`, channelId: channel.id, title, runtimeSessionId: null, botId: relay.steps[0]!.botId, status: 'open', createdAt: at, lastActiveAt: at, skillHintDismissedAt: null });
  w.messages.push({ ...w.messages.find((x) => x.authorKind === 'human')!, id, threadId: `th_${id}`, bodyMd: title, createdAt: at, route: null, jobId: null, decidedAt: null, relay } as Message);
  mine.add(id);
}

export const laidFixture = {
  samples(w: LaidWorld): void {
    if (mine.has('msg_job_back')) return;
    const channel = w.channels.find((c) => c.id === 'ch_ops')!;
    const steps = (n: number, more: Partial<Relay['steps'][number]>[] = []): Relay['steps'] => channel.plays[0]!.steps.map((s, i) => ({ botId: s.botId, part: s.part, status: i < n ? 'done' : 'waiting', runId: null, messageId: null, ...(s.ask ? { ask: true } : {}), ...(s.check ? { check: true } : {}), ...(more[i] ?? {}) }));
    const play = { id: 'month-end-close', name: 'Month-End Close' };
    sample(w, 'msg_job_done', 'October', { state: 'done', plannedBy: 'order', play, capUsd: 5, spentUsd: 1.42, endedAt: w.now(), steps: steps(5, [{}, {}, { verdict: 'passed', sentBack: 1 }, {}, { yesAt: w.now() }]) });
    sample(w, 'msg_job_cap', 'December', { state: 'held', hold: 'cap', plannedBy: 'order', play, capUsd: 1, spentUsd: 1.07, steps: steps(3, [{}, {}, { verdict: 'passed' }]) });
    sample(w, 'msg_job_back', 'November', { state: 'held', hold: 'back', plannedBy: 'order', play, capUsd: 5, spentUsd: 0.86, steps: steps(3, [{}, {}, { verdict: 'back', sentBack: 2 }]) });
  },
  has: (id: string): boolean => mine.has(id),
  make(text: string, bots: readonly Bot[]): { steps: LaidStep[] } {
    const members = bots.filter((b) => !b.archived).map((b) => ({ id: b.id, name: b.name, role: b.role, systemPrompt: b.systemPrompt, apps: [] }));
    return { steps: planByRules(text, members).map((s) => ({ ...s, ask: stepSends(s.part) })) };
  },
  call(method: string, p: Record<string, unknown>, w: LaidWorld): Message | { jobs: Message[] } {
    if (method === 'relay.list') return { jobs: w.messages.filter((m) => mine.has(m.id)).map((m) => ({ ...m })) };
    if (method === 'relay.start') {
      const steps = p['steps'] as LaidStep[];
      const at = w.now();
      n += 1;
      const team = w.channels.find((c) => c.id === p['channelId']);
      const play = team?.plays.find((x) => x.id === p['play']);
      const channel = team ?? w.channels.find((c) => c.kind === 'dm' && c.memberBotIds.includes(steps[0]!.botId))!;
      const thread: Thread = { id: `th_laid_${n}`, channelId: channel.id, title: String(p['text']), runtimeSessionId: null, botId: steps[0]!.botId, status: 'open', createdAt: at, lastActiveAt: at, skillHintDismissedAt: null };
      w.threads.push(thread);
      const m = { ...w.messages.find((x) => x.authorKind === 'human')!, id: `msg_laid_${n}`, threadId: thread.id, bodyMd: String(p['text']), createdAt: at, route: null, jobId: null, decidedAt: null } as Message;
      m.relay = { state: 'running', plannedBy: 'order', ...(play ? { play: { id: play.id, name: play.name }, capUsd: (p['capUsd'] as number | undefined) ?? null, spentUsd: 0 } : {}), steps: steps.map((s) => ({ botId: s.botId, part: s.part, status: 'waiting', runId: null, messageId: null, ...(s.ask ? { ask: true } : {}), ...(s.check ? { check: true } : {}) })) };
      w.messages.push(m);
      mine.add(m.id);
      advance(w, m);
      return { ...m };
    }
    const m = w.messages.find((x) => x.id === p['messageId']);
    if (!m?.relay) throw new Error('That message has no relay.');
    const r = m.relay;
    if (method === 'relay.pause') put(w, m, { ...r, state: 'held', hold: 'paused', steps: r.steps.map((s) => (s.status === 'working' ? { ...s, status: 'waiting', runId: null } : s)) });
    else if (method === 'relay.stop') put(w, m, { ...r, state: 'stopped', hold: null, endedAt: w.now(), steps: r.steps.map((s) => (s.status === 'waiting' ? { ...s, status: 'skipped' } : s)) });
    else {
      const i = r.steps.findIndex((s) => s.status === 'waiting');
      const steps =
        r.hold === 'yes'
          ? r.steps.map((s, k) => (k !== i ? s : p['skip'] ? { ...s, status: 'skipped' as const } : { ...s, ask: false, yesAt: w.now() }))
          : r.hold === 'back'
            ? r.steps.map((s) => (s.check && s.verdict === 'back' ? (p['retry'] ? { ...s, status: 'waiting' as const, verdict: undefined } : { ...s, yesAt: w.now() }) : s))
            : r.steps;
      put(w, m, { ...r, state: 'running', hold: null, steps, ...(r.hold === 'cap' ? { capUsd: (r.capUsd ?? 0) * 2 } : {}) } as Relay);
      advance(w, m);
    }
    return { ...m };
  },
};
