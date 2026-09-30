/**
 * lobstack.ai's shared-workspace routes, in process, for tests.
 *
 * Built to docs/specs/shared-sync-protocol.md §4, the same contract the site
 * implements (lobstack repo, src/lib/shared/handlers.ts): device keys resolve
 * to a person, a stranger gets 404, viewers receive only, a push states its
 * base version and a stale one is a 409 carrying both versions, deletes are
 * soft, history keeps 20, and a stopped workspace answers 410.
 *
 * `fetch` is what the sync engine is given. `listen()` serves the same routes
 * over HTTP, for a daemon started by hand (screenshots, `pnpm verify`).
 */

import { createServer, type Server } from 'node:http';

type Role = 'owner' | 'admin' | 'member' | 'viewer';

interface Person {
  id: string;
  name: string;
  email: string;
  key: string;
}

interface Item {
  kind: string;
  id: string;
  version: number;
  data: Record<string, unknown>;
  deleted: boolean;
  editedBy: string;
  editedAt: string;
  seq: number;
}

interface Workspace {
  id: string;
  orgId: string;
  name: string;
  createdBy: string;
  createdAt: string;
  stoppedAt: string | null;
  left: string[];
  items: Map<string, Item>;
  history: Map<string, Item[]>;
}

const FORBIDDEN = ['connectorids', 'skillids', 'repoid', 'profilemd', 'credentialref', 'secretref', 'authorization', 'token', 'apikey', 'password', 'secret'];

function forbidden(v: unknown): string | null {
  if (Array.isArray(v)) {
    for (const x of v) {
      const hit = forbidden(x);
      if (hit) return hit;
    }
    return null;
  }
  if (!v || typeof v !== 'object') return null;
  for (const [k, x] of Object.entries(v)) {
    if (FORBIDDEN.includes(k.toLowerCase())) return k;
    const hit = forbidden(x);
    if (hit) return hit;
  }
  return null;
}

export interface FakeLobstack {
  fetch: typeof fetch;
  /** Add a person to the team. Returns their device key. */
  person(name: string, role: Role, orgId?: string): string;
  setRole(name: string, role: Role, orgId?: string): void;
  /** Every request, for "a never-shared workspace makes zero requests". */
  requests: Array<{ method: string; path: string; person: string | null; body: string }>;
  /** While true, every request fails as if offline. */
  offline: boolean;
  /** The stored items of a workspace, newest version. */
  items(workspaceId: string): Item[];
  workspaces(): Array<{ id: string; name: string; stoppedAt: string | null }>;
  /** A teammate's edit, straight into the store (as another app would push it). */
  edit(workspaceId: string, id: string, as: string, change: (data: Record<string, unknown>) => Record<string, unknown>): Item;
  remove(workspaceId: string, id: string, as: string): Item;
  stop(workspaceId: string): void;
  listen(port: number): Promise<Server>;
  readonly teamId: string;
}

export function fakeLobstack(opts: { team?: string; clock?: () => number } = {}): FakeLobstack {
  const teamId = '3a9c0000-0000-4000-8000-000000000001';
  const orgs = new Map([[teamId, { id: teamId, name: opts.team ?? 'Lobstack Eng', slug: 'lobstack-eng', personal: false }]]);
  const people = new Map<string, Person>();
  const roles = new Map<string, Role>();
  const workspaces = new Map<string, Workspace>();
  const invites: Array<{ orgId: string; email: string; role: string }> = [];
  let seq = 48000;
  let n = 0;
  const now = () => new Date(opts.clock ? opts.clock() : Date.now()).toISOString();

  const byKey = (key: string | null) => [...people.values()].find((p) => p.key === key) ?? null;
  const personByName = (name: string) => [...people.values()].find((p) => p.name === name)!;

  const json = (body: unknown, status = 200) =>
    new Response(status === 204 ? null : JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  const fail = (status: number, error: string, extra: Record<string, unknown> = {}) => json({ error, ...extra }, status);

  const wire = (i: Item) => ({
    kind: i.kind,
    id: i.id,
    version: i.version,
    editedBy: i.editedBy,
    editedAt: i.editedAt,
    deleted: i.deleted,
    data: structuredClone(i.data),
  });

  function write(ws: Workspace, id: string, kind: string, base: number | null, data: Record<string, unknown> | null, deleted: boolean, who: Person): Item | null {
    const cur = ws.items.get(id);
    if (base === null) {
      if (cur || !data) return null;
    } else if (!cur || cur.kind !== kind || cur.version !== base) {
      return null;
    }
    const item: Item = {
      kind,
      id,
      version: cur ? cur.version + 1 : 1,
      data: structuredClone(data ?? cur!.data),
      deleted,
      editedBy: who.name,
      editedAt: now(),
      seq: ++seq,
    };
    ws.items.set(id, item);
    const h = [...(ws.history.get(id) ?? []), item].filter((v) => v.version > item.version - 20);
    ws.history.set(id, h);
    return item;
  }

  function label(i: Item): string {
    if (i.kind === 'knowledge') return 'the knowledge page';
    const d = i.data;
    return String(d.name ?? d.title ?? d.label ?? d.slug ?? 'this item');
  }

  function conflict(kind: 'stale' | 'exists' | 'deleted', cur: Item, yours: unknown) {
    const verb = cur.deleted ? 'deleted' : 'changed';
    return json({ error: `${cur.editedBy} ${verb} ${label(cur)} just now.`, conflict: kind, theirs: wire(cur), yours }, 409);
  }

  async function handle(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname.replace(/^\/api\/v1\/shared/, '');
    const auth = req.headers.get('authorization');
    const key = auth?.startsWith('Bearer ') ? auth.slice(7) : null;
    const who = byKey(key);
    const raw = req.method === 'GET' ? '' : await req.text();
    api.requests.push({ method: req.method, path, person: who?.name ?? null, body: raw });
    if (!who) return fail(401, 'Invalid API key');
    let body: Record<string, unknown> | null = null;
    try {
      body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    } catch {
      body = {};
    }
    const roleIn = (orgId: string) => roles.get(`${orgId}/${who.id}`) ?? null;

    if (path === '' && req.method === 'GET') {
      const list = [...workspaces.values()].filter((w) => !w.stoppedAt && !w.left.includes(who.id) && roleIn(w.orgId));
      return json({
        workspaces: list.map((w) => ({
          id: w.id,
          name: w.name,
          org: { id: w.orgId, name: orgs.get(w.orgId)!.name, slug: orgs.get(w.orgId)!.slug },
          role: roleIn(w.orgId),
          createdBy: w.createdBy,
          createdAt: w.createdAt,
          items: [...w.items.values()].filter((i) => !i.deleted).length,
          cursor: String(Math.max(0, ...[...w.items.values()].map((i) => i.seq))),
        })),
      });
    }
    if (path === '/teams') {
      return json({
        teams: [...orgs.values()]
          .filter((o) => roleIn(o.id))
          .map((o) => ({ id: o.id, name: o.name, slug: o.slug, role: roleIn(o.id), canShare: ['owner', 'admin'].includes(roleIn(o.id)!) })),
      });
    }
    if (path === '' && req.method === 'POST') {
      const orgId = String(body?.orgId ?? '');
      const role = roleIn(orgId);
      if (!role || !['owner', 'admin'].includes(role)) return fail(403, 'Only an owner or admin of that team can share with it.');
      const id = `8d1e0000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
      const ws: Workspace = { id, orgId, name: String(body?.name ?? ''), createdBy: who.name, createdAt: now(), stoppedAt: null, left: [], items: new Map(), history: new Map() };
      workspaces.set(id, ws);
      const stored: Item[] = [];
      for (const it of (body?.items as Array<Record<string, unknown>>) ?? []) {
        const bad = forbidden(it.data);
        if (bad) {
          workspaces.delete(id);
          return fail(422, `An item carried a field that never leaves a computer: ${bad}`);
        }
        if (it.deleted) continue;
        stored.push(write(ws, String(it.id), String(it.kind), null, it.data as Record<string, unknown>, false, who)!);
      }
      const org = orgs.get(orgId)!;
      const cursor = String(Math.max(0, ...stored.map((i) => i.seq)));
      return json(
        {
          workspace: { id, name: ws.name, org: { id: org.id, name: org.name, slug: org.slug }, role, createdBy: who.name, createdAt: ws.createdAt, items: stored.length, cursor },
          items: stored.map(wire),
          cursor,
        },
        201,
      );
    }

    const m = /^\/([^/]+)(\/.*)?$/.exec(path);
    if (!m) return fail(404, 'Not found');
    const ws = workspaces.get(m[1]!);
    const role = ws ? roleIn(ws.orgId) : null;
    if (!ws || !role || ws.left.includes(who.id)) return fail(404, 'No such shared workspace');
    const rest = m[2] ?? '';
    const stopped = () => fail(410, 'Sharing was stopped.', { stoppedAt: ws.stoppedAt });

    if (rest === '/changes') {
      if (ws.stoppedAt) return stopped();
      const since = Number(url.searchParams.get('since') ?? '0');
      const limit = Number(url.searchParams.get('limit') ?? '200');
      const all = [...ws.items.values()].filter((i) => i.seq > since).sort((a, b) => a.seq - b.seq);
      const page = all.slice(0, limit);
      return json({
        workspace: { id: ws.id, name: ws.name, role, stoppedAt: null },
        items: page.map(wire),
        cursor: String(page.length ? page[page.length - 1]!.seq : since),
        more: all.length > limit,
      });
    }
    if (rest === '/leave') {
      ws.left.push(who.id);
      return json(null, 204);
    }
    if (rest === '/stop') {
      if (!['owner', 'admin'].includes(role)) return fail(403, 'Only an owner or admin can stop sharing.');
      ws.stoppedAt ??= now();
      return json(null, 204);
    }
    if (rest === '/members') {
      const members = [...roles.entries()]
        .filter(([k]) => k.startsWith(`${ws.orgId}/`))
        .map(([k, r]) => {
          const p = [...people.values()].find((x) => k.endsWith(`/${x.id}`))!;
          return { name: p.name, email: p.email, role: r, you: p.id === who.id };
        });
      const admin = ['owner', 'admin'].includes(role);
      return json({
        team: { id: ws.orgId, name: orgs.get(ws.orgId)!.name, slug: orgs.get(ws.orgId)!.slug },
        role,
        canInvite: admin,
        members,
        invites: admin ? invites.filter((i) => i.orgId === ws.orgId).map((i) => ({ email: i.email, role: i.role, expiresAt: '2026-10-07T12:00:00.000Z' })) : [],
      });
    }
    if (rest === '/invites') {
      if (ws.stoppedAt) return stopped();
      if (!['owner', 'admin'].includes(role)) return fail(403, 'Only an owner or admin can invite people.');
      invites.push({ orgId: ws.orgId, email: String(body?.email), role: String(body?.role ?? 'member') });
      return json({ invite: { email: body?.email, role: body?.role ?? 'member', expiresAt: '2026-10-07T12:00:00.000Z' }, emailDelivered: true, inviteUrl: 'https://example.test/invite' }, 201);
    }

    const im = /^\/items\/([^/]+)(\/history|\/restore)?$/.exec(rest);
    if (!im) return fail(404, 'Not found');
    if (ws.stoppedAt) return stopped();
    const id = decodeURIComponent(im[1]!);
    const cur = ws.items.get(id);

    if (im[2] === '/history') {
      if (!cur) return fail(404, 'That item is not in this shared workspace.');
      return json({ versions: [...(ws.history.get(id) ?? [])].reverse().map((v) => ({ version: v.version, deleted: v.deleted, editedBy: v.editedBy, editedAt: v.editedAt, data: v.data })) });
    }
    if (role === 'viewer') return fail(403, "Viewers can't change shared items.");
    if (im[2] === '/restore') {
      if (!cur) return fail(404, 'That item is not in this shared workspace.');
      const old = (ws.history.get(id) ?? []).find((v) => v.version === body?.version);
      if (!old) return fail(404, 'That version is no longer kept.');
      if (cur.version !== body?.baseVersion) return conflict('stale', cur, body);
      return json({ item: wire(write(ws, id, cur.kind, cur.version, old.data, false, who)!), cursor: String(seq) });
    }
    if (req.method === 'DELETE') {
      if (!['owner', 'admin'].includes(role)) return fail(403, 'Only an owner or admin can delete shared items.');
      if (!cur) return fail(404, 'That item is not in this shared workspace.');
      if (cur.deleted) return conflict('deleted', cur, body);
      if (cur.version !== body?.baseVersion) return conflict('stale', cur, body);
      return json({ item: wire(write(ws, id, cur.kind, cur.version, null, true, who)!), cursor: String(seq) });
    }
    if (req.method === 'PUT') {
      const base = (body?.baseVersion ?? null) as number | null;
      const bad = forbidden(body?.data);
      if (bad) return fail(422, `An item carried a field that never leaves a computer: ${bad}`);
      if (cur && cur.kind !== body?.kind) return fail(400, 'That id belongs to a different kind of item.');
      if (cur && base === null) return conflict('exists', cur, body);
      if (!cur && base !== null) return fail(404, 'That item is not in this shared workspace.');
      if (cur?.deleted) return conflict('deleted', cur, body);
      if (cur && cur.version !== base) return conflict('stale', cur, body);
      const item = write(ws, id, String(body?.kind), base, body?.data as Record<string, unknown>, false, who)!;
      return json({ item: wire(item), cursor: String(item.seq) });
    }
    return fail(405, 'Method not allowed');
  }

  const api: FakeLobstack = {
    teamId,
    requests: [],
    offline: false,
    fetch: (async (input: string | URL | Request, init?: RequestInit) => {
      if (api.offline) throw new TypeError('fetch failed');
      return handle(new Request(input, init));
    }) as typeof fetch,
    person(name, role, orgId = teamId) {
      const p: Person = { id: `u_${name.toLowerCase()}`, name, email: `${name.toLowerCase()}@example.com`, key: `lsk_test_${name.toLowerCase()}` };
      people.set(p.id, p);
      roles.set(`${orgId}/${p.id}`, role);
      return p.key;
    },
    setRole(name, role, orgId = teamId) {
      roles.set(`${orgId}/${personByName(name).id}`, role);
    },
    items(workspaceId) {
      return [...(workspaces.get(workspaceId)?.items.values() ?? [])].map((i) => structuredClone(i));
    },
    workspaces() {
      return [...workspaces.values()].map((w) => ({ id: w.id, name: w.name, stoppedAt: w.stoppedAt }));
    },
    edit(workspaceId, id, as, change) {
      const ws = workspaces.get(workspaceId)!;
      const cur = ws.items.get(id)!;
      return write(ws, id, cur.kind, cur.version, change(structuredClone(cur.data)), false, personByName(as))!;
    },
    remove(workspaceId, id, as) {
      const ws = workspaces.get(workspaceId)!;
      const cur = ws.items.get(id)!;
      return write(ws, id, cur.kind, cur.version, null, true, personByName(as))!;
    },
    stop(workspaceId) {
      workspaces.get(workspaceId)!.stoppedAt = now();
    },
    listen(port) {
      const server = createServer((req, res) => {
        const chunks: Buffer[] = [];
        req.on('data', (c: Buffer) => chunks.push(c));
        req.on('end', () => {
          const body = chunks.length ? Buffer.concat(chunks) : undefined;
          const request = new Request(`http://127.0.0.1:${port}${req.url}`, {
            method: req.method,
            headers: req.headers as Record<string, string>,
            ...(body && req.method !== 'GET' ? { body } : {}),
          });
          void handle(request).then(async (r) => {
            res.writeHead(r.status, Object.fromEntries(r.headers));
            res.end(Buffer.from(await r.arrayBuffer()));
          });
        });
      });
      return new Promise((done) => server.listen(port, '127.0.0.1', () => done(server)));
    },
  };
  return api;
}
