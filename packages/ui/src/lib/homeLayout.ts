/*
 * How long each Home list was the last time this workspace was opened (UX 1).
 *
 * Home draws its loading shape before the daemon has answered. Three grey
 * rows where five documents will land is a page that jumps by two rows the
 * moment they do. Remembering the last count per workspace makes the shape the
 * size of what is coming, so nothing moves when it arrives.
 *
 * Per-viewer convenience only: a private window, or a first launch, gets the
 * defaults and nothing breaks.
 */

export interface HomeCounts {
  /** Rows under Needs you (approvals shown, blocked agents, and the rest). */
  needs: number;
  working: number;
  recent: number;
  docs: number;
}

const KEY = 'lob.home.layout.';

/** First launch: a short list in each, the shape of a workspace in use. */
export const DEFAULT_COUNTS: HomeCounts = { needs: 3, working: 3, recent: 3, docs: 3 };

/** Never draw more grey than fits a screen; a long list is long either way. */
const CAP: HomeCounts = { needs: 8, working: 6, recent: 6, docs: 6 };

function clamp(n: unknown, cap: number, fallback: number): number {
  if (typeof n !== 'number' || !Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(cap, Math.round(n)));
}

export function readHomeCounts(workspaceId: string | null | undefined): HomeCounts {
  if (!workspaceId) return DEFAULT_COUNTS;
  try {
    const raw = globalThis.localStorage?.getItem(KEY + workspaceId);
    if (!raw) return DEFAULT_COUNTS;
    const v = JSON.parse(raw) as Partial<HomeCounts>;
    return {
      needs: clamp(v.needs, CAP.needs, DEFAULT_COUNTS.needs),
      working: clamp(v.working, CAP.working, DEFAULT_COUNTS.working),
      recent: clamp(v.recent, CAP.recent, DEFAULT_COUNTS.recent),
      docs: clamp(v.docs, CAP.docs, DEFAULT_COUNTS.docs),
    };
  } catch {
    return DEFAULT_COUNTS;
  }
}

export function writeHomeCounts(workspaceId: string | null | undefined, counts: HomeCounts): void {
  if (!workspaceId) return;
  try {
    const clamped: HomeCounts = {
      needs: clamp(counts.needs, CAP.needs, 0),
      working: clamp(counts.working, CAP.working, 0),
      recent: clamp(counts.recent, CAP.recent, 0),
      docs: clamp(counts.docs, CAP.docs, 0),
    };
    globalThis.localStorage?.setItem(KEY + workspaceId, JSON.stringify(clamped));
  } catch {
    /* blocked storage: the defaults next time */
  }
}
