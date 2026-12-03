/**
 * @harness/store -- SQLite persistence for the harness.
 *
 * The interface in `types.ts` is the contract; everything else here is the
 * implementation of it.
 */

export { openStore, openUserMemory, monthStartIso, accountSyncStore } from './store.js';
export { OWNER, SYSTEM_ACTOR, replaceLine } from './repos/memory.js';
export { MIGRATIONS, migrate, applyPragmas, currentVersion, type Migration } from './schema.js';
export * from './types.js';
export { JobMoveError } from './repos/jobs.js';
export { SYNC_META_RESERVED_KEYS, syncIso, syncOutboxBackoffMs } from './repos/sync.js';
