import type { Database } from 'better-sqlite3';
import { ALARM_REPEATS, newId, nowIso, type Alarm, type AlarmRepeat, type Id } from '@harness/core';
import type { AlarmRepo } from '../types.js';

/** Alarms, reminders and follow-ups (migration 68, core alarms.ts). One that rang and was seen is deleted. */
export function makeAlarmRepo(db: Database): AlarmRepo {
  interface Row {
    id: string;
    label: string;
    at: string;
    repeat: string;
    timezone: string;
    bot_id: string | null;
    thread_id: string | null;
    then_md: string | null;
    state: string;
    seen: number;
    created_at: string;
  }
  const toAlarm = (r: Row): Alarm => ({
    id: r.id,
    label: r.label,
    at: r.at,
    repeat: ALARM_REPEATS.includes(r.repeat as AlarmRepeat) ? (r.repeat as AlarmRepeat) : 'once',
    timezone: r.timezone,
    botId: r.bot_id,
    threadId: r.thread_id,
    then: r.then_md,
    state: r.state === 'rang' ? 'rang' : 'set',
    seen: r.seen === 1,
    createdAt: r.created_at,
  });
  const all = db.prepare("SELECT * FROM alarm ORDER BY state = 'rang', at ASC");
  const one = db.prepare('SELECT * FROM alarm WHERE id = ?');
  const insert = db.prepare(
    "INSERT INTO alarm (id, label, at, repeat, timezone, bot_id, thread_id, then_md, state, seen, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'set', 0, ?)",
  );
  const change = db.prepare('UPDATE alarm SET at = ?, state = ?, seen = ? WHERE id = ? RETURNING *');
  const remove = db.prepare('DELETE FROM alarm WHERE id = ?');
  const get = (id: Id): Alarm | undefined => {
    const r = one.get(id) as Row | undefined;
    return r ? toAlarm(r) : undefined;
  };
  return {
    list: () => (all.all() as Row[]).map(toAlarm),
    get,
    create(a) {
      const id = newId('alm');
      insert.run(id, a.label, a.at, a.repeat, a.timezone, a.botId, a.threadId, a.then, nowIso());
      return get(id)!;
    },
    set(id, patch) {
      const was = get(id);
      if (!was) return undefined;
      const now = { ...was, ...patch };
      return toAlarm(change.get(now.at, now.state, now.seen ? 1 : 0, id) as Row);
    },
    delete: (id) => remove.run(id).changes > 0,
  };
}
