/** Setting up LobstackOS: who uses this computer, a model that fits it, and bringing things from another one. See server/src/rpcSetup.ts. */

export interface SetupState {
  /** The computer's own account, which its system names and only it can change. */
  user: string;
  home: string;
  /** Somebody else here set LobstackOS up before you: their first name. */
  before: string | null;
  /** The recovery words were written down and checked. */
  hasWords: boolean;
  /** Setup was finished once. */
  done: boolean;
}

/** A model LobstackOS can download for this computer, and how far that has got. */
export interface LocalOffer {
  /** The best one that fits. Null: none does, and `problem` says why. */
  model: { id: string; name: string; by: string; bytes: number; needsGb: number } | null;
  memoryGb: number;
  freeBytes: number | null;
  /** It is on this computer. */
  have: boolean;
  /** Being downloaded now. */
  getting: { received: number; total: number } | null;
  problem: string | null;
}

export type MoveFrom = 'win' | 'mac' | 'los';
export const MOVE_FROM: readonly MoveFrom[] = ['win', 'mac', 'los'];
/** Moving things in from another computer, which opens a page this one serves on the same network. */
export interface MoveState {
  /** `waiting`: nobody opened the page. `code`: check that both show the same one. `choosing`: the person picks what to send, there. */
  step: 'idle' | 'waiting' | 'code' | 'choosing' | 'moving' | 'done';
  from: MoveFrom | null;
  /** What to type in the other computer's browser. */
  address: string | null;
  code: string | null;
  files: number;
  bytes: number;
  totalFiles: number;
  totalBytes: number;
  /** Files that didn't copy: open somewhere, or this computer wouldn't take their name. */
  skipped: number;
  /** Where they are on this computer. */
  folder: string | null;
  problem: string | null;
}
export const NOT_MOVING: MoveState = { step: 'idle', from: null, address: null, code: null, files: 0, bytes: 0, totalFiles: 0, totalBytes: 0, skipped: 0, folder: null, problem: null };

/** What a file saved from another browser turned out to hold. */
export interface MovedFile {
  kind: 'passwords' | 'bookmarks' | 'calendar' | 'none';
  count: number;
  /** One line for the person. */
  said: string;
}
