import type { Database } from 'better-sqlite3';
import { COUNTED_STATUSES, newId, nowIso, paymentOnCard, SPACE_HUSHES, toMicros, type Id, type Space, type SpaceHush } from '@harness/core';
import type { SpaceRepo } from '../types.js';

/** The desktop's workspaces (migration 71, core space.ts). */
export function makeSpaceRepo(db: Database): SpaceRepo {
  interface Row {
    id: string;
    name: string;
    wall: string;
    folder: string | null;
    bot_ids: string | null;
    budget_usd: number;
    keep: number;
    hush: string;
    closed_at: string | null;
    created_at: string;
  }
  const all = db.prepare("SELECT * FROM space ORDER BY id <> 'main', created_at, rowid");
  const one = db.prepare('SELECT * FROM space WHERE id = ?');
  const insert = db.prepare(
    `INSERT INTO space (id, name, wall, folder, bot_ids, budget_usd, keep, hush, created_at)
     VALUES (@id, @name, @wall, @folder, @bot_ids, @budget_usd, @keep, @hush, @created_at)`,
  );
  const write = db.prepare(
    `UPDATE space SET name = @name, wall = @wall, folder = @folder, bot_ids = @bot_ids, budget_usd = @budget_usd,
            keep = @keep, hush = @hush, closed_at = @closed_at WHERE id = @id`,
  );
  const ofThread = db.prepare('SELECT space_id AS id FROM space_thread WHERE thread_id = ?');
  const put = db.prepare('INSERT INTO space_thread (thread_id, space_id) VALUES (?, ?) ON CONFLICT (thread_id) DO NOTHING');
  const threads = db.prepare("SELECT thread_id AS threadId, space_id AS spaceId FROM space_thread WHERE space_id <> 'main'");
  /* Turns are on the run. The calls made beside it (a title, a route) are only in the ledger. */
  const work = db.prepare(
    `SELECT (SELECT COALESCE(SUM(r.cost_usd), 0) FROM run r JOIN space_thread t ON t.thread_id = r.thread_id
              WHERE t.space_id = @id AND r.synced_from IS NULL)
          + (SELECT COALESCE(SUM(m.cost_usd), 0) FROM model_call m JOIN run r ON r.id = m.run_id JOIN space_thread t ON t.thread_id = r.thread_id
              WHERE t.space_id = @id AND m.source <> 'turn') AS usd`,
  );
  const paid = db.prepare(
    `SELECT COALESCE(SUM(p.amount_usd), 0) AS usd FROM chain_payment p JOIN run r ON r.id = p.run_id JOIN space_thread t ON t.thread_id = r.thread_id
      WHERE t.space_id = ? AND p.status IN (${COUNTED_STATUSES.map(() => '?').join(', ')})`,
  );
  const checkouts = db.prepare(
    `SELECT a.kind, a.target, a.detail FROM approval a JOIN space_thread t ON t.thread_id = a.thread_id
      WHERE t.space_id = ? AND a.kind = 'payment' AND a.state = 'granted' AND a.target LIKE 'checkout:%'`,
  );

  const toSpace = (r: Row): Space => ({
    id: r.id,
    name: r.name,
    wall: r.wall,
    folder: r.folder,
    botIds: r.bot_ids === null ? null : (JSON.parse(r.bot_ids) as Id[]),
    budgetUsd: r.budget_usd,
    keep: r.keep === 1,
    hush: SPACE_HUSHES.includes(r.hush as SpaceHush) ? (r.hush as SpaceHush) : 'all',
    closedAt: r.closed_at,
    createdAt: r.created_at,
  });
  const bind = (s: Omit<Space, 'createdAt' | 'closedAt'>): Record<string, unknown> => ({
    id: s.id,
    name: s.name,
    wall: s.wall,
    folder: s.folder,
    bot_ids: s.botIds === null ? null : JSON.stringify(s.botIds),
    budget_usd: s.budgetUsd,
    keep: s.keep ? 1 : 0,
    hush: s.hush,
  });
  const get = (id: Id): Space | undefined => {
    const row = one.get(id) as Row | undefined;
    return row && toSpace(row);
  };

  return {
    list: () => (all.all() as Row[]).map(toSpace),
    get,
    create(space) {
      const id = newId('spc');
      insert.run({ ...bind({ ...space, id }), created_at: nowIso() });
      return get(id)!;
    },
    update(id, change) {
      const was = get(id);
      if (!was) throw new Error('That workspace isn’t here any more.');
      const next = { ...was, ...change };
      write.run({ ...bind(next), closed_at: next.closedAt });
      return get(id)!;
    },
    of: (threadId) => (ofThread.get(threadId) as { id: string } | undefined)?.id ?? null,
    put: (threadId, spaceId) => put.run(threadId, spaceId).changes === 1,
    threads: () => Object.fromEntries((threads.all() as Array<{ threadId: string; spaceId: string }>).map((r) => [r.threadId, r.spaceId])),
    spentUsd(id) {
      const cards = (checkouts.all(id) as Array<{ kind: 'payment'; target: string; detail: string }>).reduce((n, c) => n + (paymentOnCard(c)?.amountUsd ?? 0), 0);
      const micros = toMicros((work.get({ id }) as { usd: number }).usd) + toMicros((paid.get(id, ...COUNTED_STATUSES) as { usd: number }).usd) + toMicros(cards);
      return micros / 1_000_000;
    },
  };
}
