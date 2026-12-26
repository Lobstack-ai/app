/**
 * Finding the person's own files by name, and by what is in the small text
 * ones, for the search box.
 *
 * Bounded every way, because it runs as somebody types: one walk of the home
 * folder is kept for a minute and shared by every search, it stops at
 * MOST_THINGS or when its time is up, and the words of small text files are
 * read newest first until READ_MS or KEPT_CHARS is spent. What was not reached
 * is said (`partial`) rather than passed over.
 *
 * All of it is in memory and goes with the service. Nothing hidden is looked
 * at, no link is followed, and a file that usually holds keys is found by its
 * name only.
 */
import { open, opendir, stat } from 'node:fs/promises';
import { dirname, extname, join, relative } from 'node:path';
import { isEnvFileName, type FileHit, type FilesFound } from '@harness/core';

const MOST_THINGS = 60_000;
const DEEPEST = 12;
const WALK_MS = 2_500;
const FRESH_MS = 60_000;
const READ_MS = 700;
const MOST_READS = 600;
const TEXT_BYTES = 128 * 1024;
const KEPT_CHARS = 12_000_000;

/** Folders programs fill for themselves. Nobody keeps their own work there. */
const NOT_THEIRS = new Set(['node_modules', 'library', 'appdata', 'application data', '__pycache__', 'venv', '$recycle.bin', 'system volume information', 'site-packages', 'vendor']);
const WORDS = new Set(['.txt', '.md', '.markdown', '.csv', '.tsv', '.json', '.html', '.htm', '.xml', '.yaml', '.yml', '.toml', '.ini', '.log', '.rtf', '.tex', '.sql', '.astac', '.ts', '.tsx', '.js', '.jsx', '.py', '.rs', '.go', '.java', '.c', '.h', '.cpp', '.cs', '.rb', '.php', '.swift', '.kt', '.sh', '.css', '.ics', '.eml', '.srt']);
const KEYS = /(secret|credential|password|passwd|private[-_ ]?key|id_rsa|recovery|seed[-_ ]?phrase|wallet)/i;

interface Thing {
  path: string;
  name: string;
  low: string;
  folder: boolean;
}
interface Walk {
  at: number;
  things: Thing[];
  whole: boolean;
}

/** Said the way the search box says it: the words that matter, without the small ones. */
const SMALL = new Set('a an the and or of to in on for is are do we i my me you what when who how why which this that it with from find show can'.split(' '));
export const wordsOf = (query: string): string[] =>
  query
    .toLowerCase()
    .split(/[^\p{L}\p{N}.$]+/u)
    .filter((w) => w.length > 1 && !SMALL.has(w));

const holds = (text: string, whole: string, words: readonly string[]): boolean => text.includes(whole) || (words.length > 0 && words.every((w) => text.includes(w)));

export class FileFinder {
  private walk: Walk | null = null;
  private walking: Promise<Walk> | null = null;
  private readonly texts = new Map<string, { at: number; low: string; text: string }>();
  private kept = 0;

  constructor(
    private readonly root: string,
    /** Never walked: the app's own data. */
    private readonly skip: readonly string[] = [],
    private readonly now: () => number = Date.now,
  ) {}

  /** Something here made, moved or removed a file: the next search looks again. */
  changed(): void {
    this.walk = null;
  }

  async find(query: string, limit = 40): Promise<FilesFound> {
    const whole = query.trim().toLowerCase();
    if (whole.length < 2) return { hits: [], partial: false };
    const found = await this.once(whole, limit);
    /* Nothing: it may have been made since the last look. */
    if (found.hits.length > 0 || !this.walk || this.now() - this.walk.at < 5_000) return found;
    this.changed();
    return this.once(whole, limit);
  }

  private async once(whole: string, limit: number): Promise<FilesFound> {
    const words = wordsOf(whole);
    const walk = await this.look();
    const named = walk.things.filter((t) => holds(t.low, whole, words)).sort((a, b) => rank(a, whole) - rank(b, whole) || a.path.length - b.path.length);
    const taken = named.slice(0, limit);
    const inside = taken.length < limit && whole.length > 2 ? await this.inside(walk, new Set(named.map((t) => t.path)), whole, words, limit - taken.length) : { hits: [], partial: false };
    const hits = await Promise.all(taken.map((t) => this.hit(t, null)));
    return { hits: [...hits.filter((h) => h !== null), ...inside.hits], partial: !walk.whole || named.length > limit || inside.partial };
  }

  private async hit(t: Thing, line: string | null): Promise<FileHit | null> {
    try {
      const s = await stat(t.path);
      return { name: t.name, path: t.path, folder: dirname(t.path), kind: t.folder ? 'folder' : 'file', size: t.folder ? null : s.size, modifiedAt: s.mtime.toISOString(), line };
    } catch {
      return null; // gone since the walk
    }
  }

  private async look(): Promise<Walk> {
    if (this.walk && this.now() - this.walk.at < FRESH_MS) return this.walk;
    this.walking ??= this.walkAll().finally(() => {
      this.walking = null;
    });
    return this.walking;
  }

  /** Nearest folders first, so what is on the Desktop is never what the limit cut off. */
  private async walkAll(): Promise<Walk> {
    const until = this.now() + WALK_MS;
    const things: Thing[] = [];
    let whole = true;
    let level = [this.root];
    for (let deep = 0; level.length > 0; deep += 1) {
      if (deep > DEEPEST) {
        whole = false;
        break;
      }
      const next: string[] = [];
      for (const dir of level) {
        if (things.length >= MOST_THINGS || this.now() > until) {
          whole = false;
          break;
        }
        try {
          for await (const d of await opendir(dir)) {
            if (d.name.startsWith('.') || d.isSymbolicLink()) continue;
            const path = join(dir, d.name);
            const low = d.name.toLowerCase();
            if (d.isDirectory()) {
              if (NOT_THEIRS.has(low) || this.skip.some((s) => relative(s, path) === '')) continue;
              next.push(path);
            } else if (!d.isFile()) continue;
            things.push({ path, name: d.name, low, folder: d.isDirectory() });
            if (things.length >= MOST_THINGS) break;
          }
        } catch {
          /* A folder this account can't open is not somebody's work to find. */
        }
      }
      if (!whole) break;
      level = next;
    }
    this.walk = { at: this.now(), things, whole };
    return this.walk;
  }

  private async inside(walk: Walk, named: ReadonlySet<string>, whole: string, words: readonly string[], limit: number): Promise<{ hits: FileHit[]; partial: boolean }> {
    const until = this.now() + READ_MS;
    const hits: FileHit[] = [];
    let reads = 0;
    for (const t of walk.things) {
      if (t.folder || named.has(t.path) || !WORDS.has(extname(t.low)) || isEnvFileName(t.low) || KEYS.test(t.path.slice(this.root.length))) continue;
      let had = this.texts.get(t.path);
      if (!had || this.now() - had.at > FRESH_MS) {
        if (reads >= MOST_READS || this.now() > until) return { hits, partial: true };
        reads += 1;
        had = await this.read(t.path);
      }
      if (!holds(had.low, whole, words)) continue;
      const got = await this.hit(t, lineWith(had.text, had.low, whole, words));
      if (got) hits.push(got);
      if (hits.length >= limit) return { hits, partial: true };
    }
    return { hits, partial: false };
  }

  private async read(path: string): Promise<{ at: number; low: string; text: string }> {
    let text = '';
    try {
      const f = await open(path, 'r');
      try {
        const buf = Buffer.alloc(TEXT_BYTES);
        const { bytesRead } = await f.read(buf, 0, TEXT_BYTES, 0);
        const got = buf.subarray(0, bytesRead);
        if (!got.includes(0)) text = got.toString('utf8');
      } finally {
        await f.close();
      }
    } catch {
      /* Not readable: found by its name only. */
    }
    const kept = { at: this.now(), low: text.toLowerCase(), text };
    this.kept += text.length - (this.texts.get(path)?.text.length ?? 0);
    this.texts.delete(path);
    this.texts.set(path, kept);
    for (const [k, v] of this.texts) {
      if (this.kept <= KEPT_CHARS) break;
      this.texts.delete(k);
      this.kept -= v.text.length;
    }
    return kept;
  }
}

/** The name itself, then a name that starts so, then a word in it that does. */
function rank(t: Thing, whole: string): number {
  const bare = t.low.slice(0, t.low.length - (t.folder ? 0 : extname(t.low).length));
  if (bare === whole || t.low === whole) return 0;
  if (t.low.startsWith(whole)) return 1;
  if (new RegExp(`(^|[^\\p{L}\\p{N}])${whole.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'u').test(t.low)) return 2;
  return t.low.includes(whole) ? 3 : 4;
}

/** The line it was found on, for the row under the name. */
function lineWith(text: string, low: string, whole: string, words: readonly string[]): string {
  const at = [whole, ...words].map((w) => low.indexOf(w)).find((i) => i >= 0) ?? 0;
  const from = text.lastIndexOf('\n', Math.max(0, at - 1)) + 1;
  const to = text.indexOf('\n', at);
  const line = text.slice(from, to < 0 ? undefined : to).trim();
  const lead = Math.max(0, at - from - 40);
  return `${lead > 0 ? '…' : ''}${line.slice(lead, lead + 160)}`;
}

