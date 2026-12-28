/** What another browser or calendar saves when you export from it: passwords, bookmarks, events. */

/** Rows of a .csv, quotes and all. */
export function csvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const endRow = (): void => {
    row.push(cell);
    cell = '';
    if (row.some(Boolean)) rows.push(row);
    row = [];
  };
  for (let i = 0; i < text.length; i += 1) {
    const x = text[i]!;
    if (quoted) {
      if (x !== '"') cell += x;
      else if (text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else quoted = false;
    } else if (x === '"') quoted = true;
    else if (x === ',') {
      row.push(cell);
      cell = '';
    } else if (x === '\n') endRow();
    else if (x !== '\r') cell += x;
  }
  if (cell || row.length > 0) endRow();
  return rows;
}

export interface SavedPassword {
  site: string;
  username: string;
  password: string;
}
/** Null: not a list of passwords. Chrome, Edge, Firefox, Safari, Bitwarden and 1Password name their columns differently. */
export function passwordsIn(text: string): SavedPassword[] | null {
  const [head, ...rows] = csvRows(text.replace(/^\uFEFF/, ''));
  const names = (head ?? []).map((x) => x.trim().toLowerCase());
  const at = (...ks: string[]): number => names.findIndex((x) => ks.includes(x));
  const url = at('url', 'website', 'login_uri');
  const user = at('username', 'login_username', 'user', 'email');
  const pass = at('password', 'login_password');
  if (url < 0 || pass < 0) return null;
  return rows.flatMap((r) => (r[pass] && r[url] ? [{ site: r[url]!, username: (user < 0 ? '' : (r[user] ?? '')).trim(), password: r[pass]! }] : []));
}

const ENTITY: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '’', nbsp: ' ' };
const plain = (html: string): string =>
  html
    .replace(/<[^>]+>/g, '')
    .replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (all, dec?: string, hex?: string, name?: string) => {
      const code = dec ? Number(dec) : hex ? Number.parseInt(hex, 16) : null;
      if (code !== null) return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '';
      return ENTITY[name!.toLowerCase()] ?? all;
    })
    .trim();
/** The links in a browser's bookmarks file, in its own order. */
export function bookmarksIn(html: string): Array<{ url: string; name: string }> {
  return [...html.matchAll(/<a\s[^>]*?href="(https?:[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)].map((m) => {
    const url = plain(m[1]!);
    return { url, name: plain(m[2]!) || url };
  });
}
