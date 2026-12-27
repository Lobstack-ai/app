/** Make one agent for a starter job and open its conversation (FirstBot's `startJobAgent`). */
export type StartJob = (jobId: string) => Promise<{ ok: true } | { ok: false; message: string }>;

/**
 * One pick of a job, at most one at a time. Pulled out of the component so
 * the rules hold without a DOM: a pick while one is going is ignored, a
 * success leaves `making` set (the welcome is closing), and a failure resets
 * it -- or, when the welcome is already gone, goes to `lost`.
 */
export async function pickTeam(
  id: string,
  deps: {
    busy: { current: boolean };
    onStartTeam?: StartJob;
    setMaking: (id: string | null) => void;
    setError: (message: string | null) => void;
    mounted: () => boolean;
    lost?: (message: string) => void;
  },
): Promise<void> {
  if (!deps.onStartTeam || deps.busy.current) return;
  deps.busy.current = true;
  deps.setMaking(id);
  deps.setError(null);
  const r = await deps.onStartTeam(id);
  // On success the welcome is gone (App), so there is nothing to reset.
  if (r.ok) return;
  deps.busy.current = false;
  if (!deps.mounted()) {
    deps.lost?.(r.message);
    return;
  }
  deps.setMaking(null);
  deps.setError(r.message);
}
