/**
 * Simple or advanced: how much of the app a person sees.
 *
 * WHO GETS WHICH
 *
 * New people start simple; everybody who already uses the app keeps exactly
 * what they have. "New" is decided once per workspace, the first time this
 * version of the window sees it, and then written down so it never changes on
 * its own again:
 *
 *  - a workspace that has never had an agent (not even an archived one) is
 *    new, and starts simple with the welcome due;
 *  - a workspace with agents is somebody's existing work, and starts advanced
 *    with the welcome already done.
 *
 * One refinement: a person who already has a recorded workspace on this
 * device and makes another one is not a new person, so the new workspace
 * skips the welcome -- a second workspace should not greet them with "Meet
 * your agents". It still starts simple. It used to copy the mode of the
 * workspace they came from, so anyone who had turned Show advanced on got
 * every new workspace in advanced. Brandon, 2026-10-29: Advanced should be
 * off by default.
 *
 * WHERE IT LIVES
 *
 * localStorage, per device, keyed by workspace id, beside every other
 * preference of the window's own (the rail, the theme, the last tab in a
 * room). It is a way of looking at a workspace, not a fact about it -- two
 * people sharing one server can each choose their own -- so it does not belong
 * in the workspace row and needs no migration. Every read and write is in a
 * try/catch: a private window throws. Without storage the decision is kept in
 * memory for the life of the window, so it cannot flip mid-session.
 */

export type UiMode = 'simple' | 'advanced';

export interface UiModeRecord {
  mode: UiMode;
  /** The full-screen welcome: still to show, or seen (or never owed). */
  welcome: 'due' | 'done';
}

const KEY = 'harness.uiMode';

/** Used when storage is missing or throws, so one window stays consistent. */
const memory = new Map<string, UiModeRecord>();

function readAll(): Record<string, UiModeRecord> {
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    if (!raw) return {};
    const v = JSON.parse(raw) as unknown;
    return v && typeof v === 'object' ? (v as Record<string, UiModeRecord>) : {};
  } catch {
    return {};
  }
}

function writeAll(all: Record<string, UiModeRecord>): boolean {
  try {
    if (!globalThis.localStorage) return false;
    globalThis.localStorage.setItem(KEY, JSON.stringify(all));
    return true;
  } catch {
    return false;
  }
}

const valid = (r: unknown): r is UiModeRecord =>
  Boolean(r) &&
  typeof r === 'object' &&
  ((r as UiModeRecord).mode === 'simple' || (r as UiModeRecord).mode === 'advanced') &&
  ((r as UiModeRecord).welcome === 'due' || (r as UiModeRecord).welcome === 'done');

/** What is recorded for a workspace, if anything. */
export function storedUiMode(workspaceId: string): UiModeRecord | null {
  const r = readAll()[workspaceId] ?? memory.get(workspaceId);
  return valid(r) ? r : null;
}

function save(workspaceId: string, record: UiModeRecord): void {
  memory.set(workspaceId, record);
  const all = readAll();
  all[workspaceId] = record;
  writeAll(all);
}

/**
 * The mode for a workspace, deciding (and recording) it the first time.
 *
 * `isNew` is "this workspace has never had an agent". `recentId` is the
 * workspace this window was on before, if any, for the second-workspace rule
 * above.
 */
export function resolveUiMode(workspaceId: string, isNew: boolean, recentId?: string | null, demo = false): UiModeRecord {
  const known = storedUiMode(workspaceId);
  if (known) return known;
  /* The fixture workspace has agents but is nobody's existing work: simple, no welcome. */
  if (demo && !isNew) {
    const record: UiModeRecord = { mode: 'simple', welcome: 'done' };
    save(workspaceId, record);
    return record;
  }
  const all = readAll();
  const returning =
    (recentId != null && valid(all[recentId])) || Object.keys(all).some((id) => id !== workspaceId && valid(all[id]));
  const record: UiModeRecord = !isNew
    ? { mode: 'advanced', welcome: 'done' }
    : { mode: 'simple', welcome: returning ? 'done' : 'due' };
  save(workspaceId, record);
  return record;
}

/** The "Show advanced" switch. The welcome is not owed again either way. */
export function setUiMode(workspaceId: string, mode: UiMode): UiModeRecord {
  const record: UiModeRecord = { mode, welcome: storedUiMode(workspaceId)?.welcome ?? 'done' };
  save(workspaceId, record);
  return record;
}

/** The welcome was finished or skipped: never again for this workspace. */
export function markWelcomed(workspaceId: string): UiModeRecord {
  const record: UiModeRecord = { mode: storedUiMode(workspaceId)?.mode ?? 'simple', welcome: 'done' };
  save(workspaceId, record);
  return record;
}

/** For tests: forget the in-memory fallback. */
export function resetUiModeMemory(): void {
  memory.clear();
}
