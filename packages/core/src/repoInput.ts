/**
 * Whatever a person pastes when they mean "this repository".
 *
 * The form this replaces asked for an "HTTPS address" and refused everything
 * else -- including `git@github.com:acme/app.git`, which is what GitHub's own
 * Code button copies for anybody who has ever set up a key, and `acme/app`,
 * which is how people say a repository's name out loud. Every one of those
 * names exactly one https remote, so the machine should do the translating.
 *
 * Pure and shared: the client parses as the person types, to show what it
 * understood before anything is fetched.
 */

export type RepoHost = 'github' | 'gitlab' | 'bitbucket' | 'other';

export type ParsedRepoInput =
  | { kind: 'empty' }
  | { kind: 'invalid'; message: string }
  | {
      kind: 'clone';
      host: RepoHost;
      /** The host name, e.g. `github.com`. */
      hostname: string;
      /** Owner or group path. `group/subgroup` on GitLab. */
      owner: string;
      /** The repository's own name, without `.git`. */
      name: string;
      /** The remote to clone, always https, never with a credential. */
      httpsUrl: string;
      /** A branch named in the link (`/tree/<branch>`), if there was one. */
      branch: string | null;
      /** Set when the input was translated, so the UI can say so. */
      translatedFrom: 'ssh' | 'http' | 'shorthand' | null;
    }
  | { kind: 'local'; path: string };

const SEGMENT = /^[A-Za-z0-9_.-]+$/;

function hostKind(hostname: string): RepoHost {
  const h = hostname.toLowerCase().replace(/^www\./, '');
  if (h === 'github.com') return 'github';
  if (h === 'gitlab.com' || h.startsWith('gitlab.')) return 'gitlab';
  if (h === 'bitbucket.org') return 'bitbucket';
  return 'other';
}

function looksLocal(s: string): boolean {
  return (
    s.startsWith('/') ||
    s.startsWith('~') ||
    s.startsWith('./') ||
    s.startsWith('../') ||
    /^[A-Za-z]:[\\/]/.test(s) ||
    s.startsWith('\\\\') ||
    s.startsWith('file://')
  );
}

export function parseRepoInput(raw: string): ParsedRepoInput {
  let s = raw.trim().replace(/^['"<]+|['">]+$/g, '').trim();
  if (!s) return { kind: 'empty' };

  if (looksLocal(s)) {
    const path = s.startsWith('file://') ? decodeURIComponent(s.slice('file://'.length)) : s;
    return { kind: 'local', path };
  }

  // A pasted `git clone <url>` command: take the url.
  // Options can take values (`--depth 1`), so pick the first word that looks
  // like an address rather than the first that isn't an option.
  if (/^git\s+clone\s/.test(s)) {
    const words = s.split(/\s+/).slice(2);
    const target = words.find((w) => !w.startsWith('-') && /[/:]/.test(w));
    if (target) s = target;
  }

  let translatedFrom: 'ssh' | 'http' | 'shorthand' | null = null;
  let hostname: string;
  let path: string;

  const scp = /^[\w.-]+@([\w.-]+):(.+)$/.exec(s);
  if (scp) {
    // git@github.com:acme/app.git
    hostname = scp[1]!;
    path = scp[2]!;
    translatedFrom = 'ssh';
  } else if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) {
    let url: URL;
    try {
      url = new URL(s);
    } catch {
      return { kind: 'invalid', message: 'That doesn’t look like a link to a repository.' };
    }
    const proto = url.protocol.toLowerCase();
    if (proto === 'ssh:' || proto === 'git+ssh:' || proto === 'git:') translatedFrom = 'ssh';
    else if (proto === 'http:') translatedFrom = 'http';
    else if (proto !== 'https:') {
      return { kind: 'invalid', message: `Links starting ${proto}// aren’t supported. Paste an https link.` };
    }
    if (url.username || url.password) {
      if (proto === 'https:' || proto === 'http:') {
        return {
          kind: 'invalid',
          message: 'That link has a password or token in it. Paste it without, and add the token below.',
        };
      }
    }
    hostname = url.hostname;
    path = decodeURIComponent(url.pathname);
  } else {
    const parts = s.split('/').filter(Boolean);
    if (parts.length >= 2 && parts[0]!.includes('.') && !parts[0]!.startsWith('.')) {
      // github.com/acme/app
      hostname = parts[0]!;
      path = parts.slice(1).join('/');
    } else if (parts.length === 2 && SEGMENT.test(parts[0]!) && SEGMENT.test(parts[1]!) && !parts[0]!.includes('.')) {
      // acme/app
      hostname = 'github.com';
      path = parts.join('/');
      translatedFrom = 'shorthand';
    } else {
      return {
        kind: 'invalid',
        message: 'Paste a link like github.com/owner/repo, or owner/repo, or a folder path.',
      };
    }
  }

  const host = hostKind(hostname);
  const segments = path.split('/').filter(Boolean);
  let branch: string | null = null;
  let repoSegments: string[];

  if (host === 'github' || host === 'bitbucket') {
    repoSegments = segments.slice(0, 2);
    const rest = segments.slice(2);
    const marker = host === 'github' ? ['tree', 'blob', 'commits'] : ['src', 'branch'];
    if (rest.length >= 2 && marker.includes(rest[0]!)) branch = rest[1]!;
  } else if (host === 'gitlab') {
    // Groups nest; `/-/` ends the project path.
    const dash = segments.indexOf('-');
    repoSegments = dash >= 0 ? segments.slice(0, dash) : segments;
    const rest = dash >= 0 ? segments.slice(dash + 1) : [];
    if (rest.length >= 2 && (rest[0] === 'tree' || rest[0] === 'blob')) branch = rest[1]!;
  } else {
    repoSegments = segments;
  }

  if (repoSegments.length < 2) {
    return {
      kind: 'invalid',
      message: `That points at ${hostname}${repoSegments.length ? `/${repoSegments[0]}` : ''}, not at one repository.`,
    };
  }
  const last = repoSegments[repoSegments.length - 1]!.replace(/\.git$/i, '');
  if (!last || !repoSegments.every((p) => SEGMENT.test(p))) {
    return { kind: 'invalid', message: 'That repository name has characters git won’t accept.' };
  }
  repoSegments[repoSegments.length - 1] = last;
  const owner = repoSegments.slice(0, -1).join('/');
  const normalHost = hostname.toLowerCase().replace(/^www\./, '');

  return {
    kind: 'clone',
    host,
    hostname: normalHost,
    owner,
    name: last,
    httpsUrl: `https://${normalHost}/${owner}/${last}.git`,
    branch,
    translatedFrom,
  };
}
