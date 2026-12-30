/**
 * Long deliverables, sent in pieces.
 *
 * THE LOOP THIS EXISTS FOR (2026-09-29, see runtime/wire.ts). A model wrote a
 * whole document into one tool call, the reply hit its length limit halfway
 * through the arguments, and nothing could be posted -- twelve times. Telling
 * it "make it shorter" works, and costs the person the rest of their document.
 *
 * So every `post_*` tool can be built up over several calls instead: `add_part`
 * holds a piece, keyed by who is writing it, where, for which tool and under
 * which title, and the tool's final call joins every held piece (in order)
 * with its own content and posts one file. Each call stays well under any
 * output limit, and the result is one document rather than "Part 1", "Part 2".
 *
 * Held in memory, deliberately. A draft is seconds to minutes old and belongs
 * to one conversation turn or two; if the daemon restarts in between, the
 * model is told there is nothing held and writes the pieces again. Bounded so a
 * model in a loop cannot grow it without limit: pieces per draft, characters
 * per draft, drafts per bot, and an hour's life.
 */

export const DRAFT_LIMITS = {
  parts: 40,
  chars: 1_500_000,
  draftsPerOwner: 6,
  ttlMs: 60 * 60_000,
} as const;

export type DraftPiece = { text?: string; items?: unknown[] };

interface Draft {
  pieces: DraftPiece[];
  chars: number;
  touched: number;
}

function normTitle(title: string): string {
  return title.replace(/\s+/g, ' ').trim().toLowerCase();
}

export class DraftStore {
  private readonly drafts = new Map<string, Draft>();

  constructor(private readonly now: () => number = Date.now) {}

  private key(owner: string, tool: string, title: string): string {
    return `${owner}\u0000${tool}\u0000${normTitle(title)}`;
  }

  private sweep(): void {
    const cutoff = this.now() - DRAFT_LIMITS.ttlMs;
    for (const [k, d] of this.drafts) if (d.touched < cutoff) this.drafts.delete(k);
  }

  /** Hold one more piece. Returns how many are held, or why it was refused. */
  add(owner: string, tool: string, title: string, piece: DraftPiece): { ok: true; parts: number; chars: number } | { ok: false; error: string } {
    this.sweep();
    const key = this.key(owner, tool, title);
    let draft = this.drafts.get(key);
    if (!draft) {
      const mine = [...this.drafts.keys()].filter((k) => k.startsWith(`${owner}\u0000`)).length;
      if (mine >= DRAFT_LIMITS.draftsPerOwner) {
        return { ok: false, error: `You already have ${mine} unfinished drafts. Finish one (call ${tool} with its title) before starting another.` };
      }
      draft = { pieces: [], chars: 0, touched: this.now() };
      this.drafts.set(key, draft);
    }
    const size = (piece.text?.length ?? 0) + JSON.stringify(piece.items ?? []).length;
    if (draft.pieces.length >= DRAFT_LIMITS.parts) {
      return { ok: false, error: `That draft already has ${DRAFT_LIMITS.parts} parts, the most. Call ${tool} now to finish it.` };
    }
    if (draft.chars + size > DRAFT_LIMITS.chars) {
      return { ok: false, error: 'That draft is too large to hold. Finish it now, and put the rest in a second file.' };
    }
    draft.pieces.push(piece);
    draft.chars += size;
    draft.touched = this.now();
    return { ok: true, parts: draft.pieces.length, chars: draft.chars };
  }

  /** The held pieces, without removing them: the final call may still fail validation. */
  peek(owner: string, tool: string, title: string): DraftPiece[] {
    this.sweep();
    return this.drafts.get(this.key(owner, tool, title))?.pieces ?? [];
  }

  /** Forget a draft once its file is posted. */
  clear(owner: string, tool: string, title: string): void {
    this.drafts.delete(this.key(owner, tool, title));
  }
}

/** One store per daemon: drafts outlive a session rebuild but not a restart. */
export const drafts = new DraftStore();
