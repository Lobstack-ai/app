/**
 * What a shared workspace remembers between syncs, kept in the workspace's own
 * `shared-items.json` beside the item links (`packs.ts`, `fileLinkStore`).
 *
 * One small file per workspace, read and written whole, so a workspace deleted
 * with `rm` takes its sharing state with it and nothing about it lives
 * anywhere else on the computer.
 */

import type { PackSuggestion, SharedConflict, SharedRole, SharedWireItem } from '@harness/core';

export interface SharedSyncState {
  /** `shared_workspaces.id` on lobstack.ai. */
  sharedId: string;
  /** The shared workspace's name on lobstack.ai. */
  name: string;
  team: { id: string; name: string; slug: string };
  /** This person's role in that team, as the last answer said. */
  role: SharedRole;
  /** The highest change this computer has read. Opaque; only ever goes up. */
  cursor: string;
  /** Each item as lobstack.ai last had it, by item id. */
  server: Record<string, SharedWireItem>;
  /**
   * Each item as THIS computer had it right after it last synced, by item id.
   * An item whose data here differs from this is an edit waiting to be sent,
   * which is how a change made offline is never lost: it stays different from
   * this until a push succeeds.
   */
  local: Record<string, Record<string, unknown>>;
  /** Changes that did not apply because they would loosen something here. The banner. */
  suggestions: PackSuggestion[];
  /** Pushes that met a newer version. The conflict dialog. */
  conflicts: Array<SharedConflict & { theirs: SharedWireItem; mineDeleted?: boolean }>;
  lastSyncAt: string | null;
}
