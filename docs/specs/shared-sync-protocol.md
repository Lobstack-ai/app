# Spec: Shared workspaces — the sync wire contract

Status: built 2026-09-30 (site branch claude/shared-bots, app branch claude/shared-bots-app) · 2026-09-29 · follows [shared-workspaces.md](./shared-workspaces.md) (approved)

This is what the website (lobstack repo: Next.js 16, Supabase, Vercel) and the app's sync engine (packages/server) both build against. The item format already exists in the app: `packages/core/src/packs.ts` (`packItemSchema`, format `lobstackPack: 1`). The rule that nothing shared can make a bot on your machine ask less already exists too: `planUpdate`, `planCreate` and `applyPack`. Nothing on the server applies that rule. The receiving app applies it, every time.

Out of scope here: conversations, runs, approvals, credentials, repos and a bot's notes. They never leave the machine (§4 of the parent spec).

## 1. Identity

Every route is called by the app with the key it already holds from **Sign in with Lobstack**. The daemon keeps it in the vault under the `lobstack` engine's credential (`readCredential(vault, 'lobstack')` in `server/src/providers.ts`).

```
Authorization: Bearer lsk_live_xxxxxxxx...
```

The server works out who is calling like this, with the service-role client:

1. `verifyApiKey(db, token)` (src/lib/api-keys.ts). Malformed, unknown, revoked or expired gives **401** `{ "error": "Invalid API key" }`.
2. `key.created_by` is a **`users.id`**, not an auth uid. Null gives **403** `{ "error": "This key does not belong to a person" }`.
3. `users.auth_id` for that row is the auth uid.
4. Membership is `org_members` where `user_id = users.auth_id` and `org_id = shared_workspaces.org_id`. The role column is the `org_role` enum: `owner | admin | member | viewer`.

The key's own `org_id` is **not** used. A device key is minted for whichever org the person approved it in (often their personal org). What counts is the person, and the org the shared workspace belongs to. No new scope is required: device keys carry `inference, usage:read` and keep working.

Open question for Brandon: a key minted in the Console also has `created_by`, so it would act as its creator here too. If that's unwanted, add a `sharing` scope, give it to device keys (`DEVICE_KEY_SCOPES` in src/lib/device-auth.ts), and check it in step 1.

Wherever this spec says "person", it means `users.id`. `edited_by` columns store it, and responses show `users.name` (falling back to the part of `users.email` before the @).

## 2. Tables

These go in one new migration, for example `supabase/migrations/20261001_shared_workspaces.sql`. Add it to `repo_files_pending_application` in `supabase/applied-migrations.json` so `check:migrations` passes. Brandon applies it; agents never do.

RLS is on and no policies are added. Routes use the service-role client, like every other route here (see 20260911d).

```sql
create table public.shared_workspaces (
  id             uuid primary key default gen_random_uuid(),
  org_id         uuid not null references public.orgs(id) on delete cascade,
  name           text not null check (char_length(name) between 1 and 80),
  created_by     uuid not null,                 -- users.id
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  stopped_at     timestamptz,                   -- "Stop sharing": everyone keeps a local copy
  left_user_ids  uuid[] not null default '{}'   -- users.id of people who pressed Leave
);
create index shared_workspaces_org_idx on public.shared_workspaces (org_id) where stopped_at is null;

-- One sequence for every write to every shared workspace. A client's cursor is
-- the highest seq it has seen; it only ever goes up.
create sequence public.shared_change_seq;

create table public.shared_items (
  workspace_id    uuid not null references public.shared_workspaces(id) on delete cascade,
  id              text not null check (id ~ '^[A-Za-z0-9_-]{4,64}$'),   -- the pack item id, minted by the app
  kind            text not null check (kind in ('bot','skill','template','knowledge','routine','trigger','connector')),
  version         int  not null check (version >= 1),
  data            jsonb not null,
  deleted         boolean not null default false,                      -- soft delete; data is the last version
  edited_by       uuid not null,                                       -- users.id
  edited_by_name  text,                                                -- snapshot for "Edited by Maaz"
  edited_at       timestamptz not null default now(),
  seq             bigint not null default nextval('public.shared_change_seq'),
  size_bytes      int not null,
  primary key (workspace_id, id)
);
create index shared_items_changes_idx on public.shared_items (workspace_id, seq);

create table public.shared_item_versions (
  workspace_id    uuid not null,
  item_id         text not null,
  version         int  not null,
  kind            text not null,
  data            jsonb not null,
  deleted         boolean not null,
  edited_by       uuid not null,
  edited_by_name  text,
  edited_at       timestamptz not null,
  primary key (workspace_id, item_id, version),
  foreign key (workspace_id, item_id) references public.shared_items (workspace_id, id) on delete cascade
);

alter table public.shared_workspaces    enable row level security;
alter table public.shared_items         enable row level security;
alter table public.shared_item_versions enable row level security;
```

**Writes are one database call.** A push goes through a `security definer` function, `shared_put_item(p_workspace uuid, p_id text, p_kind text, p_base int, p_data jsonb, p_deleted boolean, p_person uuid, p_name text)`. In one transaction it:

- compares and sets the item: `update … where workspace_id = p_workspace and id = p_id and version = p_base`, or `insert` when `p_base is null`;
- writes the new row to `shared_item_versions`;
- deletes versions older than the newest 20;
- sets `seq = nextval(...)` and returns the row, or no row if the base did not match.

Grant it to `service_role` only, the way `lobstack_rate_hit` is granted. Two people pushing at the same moment: one wins and the other gets 409. There's no read-then-write race in the route.

**History keeps the last 20 versions** of each item, current one included.

## 3. The item on the wire

The item is `PackItem` from `core/packs.ts`, with the server's attribution filled in:

```json
{
  "kind": "bot",
  "id": "shr_4f1c0a9e2b7d4c1e8a90",
  "version": 7,
  "editedBy": "Maaz",
  "editedAt": "2026-09-29T14:02:11.000Z",
  "deleted": false,
  "data": {
    "name": "Coder",
    "avatar": "stock:otter",
    "role": "reviews pull requests",
    "systemPrompt": "…",
    "modelPolicy": { "primary": "gpt-5", "light": "gpt-5-mini" },
    "approvalPolicy": "ask_on_write",
    "budgetUsd": 20,
    "connectorKinds": ["github", "linear"],
    "customConnectors": [],
    "skillSlugs": ["code-review"],
    "worksOnRepo": true
  }
}
```

The `data` shapes for each kind are the zod schemas in `core/packs.ts`, and that file is the source of truth. The site has no zod and doesn't need it. The server checks the envelope and treats `data` as opaque JSON, with three exceptions:

- `data` must be a JSON object.
- It must not exceed the size cap (§6).
- **As defence in depth**, it must not contain any of these keys at any depth: `connectorIds`, `skillIds`, `repoId`, `profileMd`, `credentialRef`, `secretRef`, `authorization`, `token`, `apiKey`, `password`, `secret`. Otherwise the server returns **422** `{ "error": "An item carried a field that never leaves a computer: connectorIds" }`.

The receiving app validates every item with `packItemSchema`. An item that fails is skipped and listed as skipped. It is never partly applied.

`editedBy` and `editedAt` in a request are ignored. The server sets them from the key (`edited_by_name`, `now()`). `version` in a request is ignored too: see `baseVersion`.

## 4. Routes

All routes live under `/api/v1/shared`. They take and return JSON. Errors are `{ "error": "<one plain sentence>" }` plus the extra fields listed. `{ws}` is `shared_workspaces.id`. A workspace that doesn't exist, whose org the caller isn't in, or that the caller left, answers **404** `{ "error": "No such shared workspace" }`. It never answers 403, so ids can't be probed.

Role column: **any** means owner/admin/member/viewer. **edit** means owner/admin/member. **admin** means owner/admin.

| Route | Role | What it does |
|---|---|---|
| `GET /api/v1/shared` | any | Shared workspaces for me |
| `POST /api/v1/shared` | admin of `orgId` | Share a workspace |
| `GET /api/v1/shared/{ws}/changes?since=` | any | Pull changes since a cursor |
| `PUT /api/v1/shared/{ws}/items/{id}` | edit | Push one item, stating the version it edited |
| `GET /api/v1/shared/{ws}/items/{id}/history` | any | The last 20 versions |
| `POST /api/v1/shared/{ws}/items/{id}/restore` | edit | Make an old version the newest one |
| `DELETE /api/v1/shared/{ws}/items/{id}` | admin | Soft delete |
| `POST /api/v1/shared/{ws}/leave` | any | Stop receiving this workspace |
| `POST /api/v1/shared/{ws}/stop` | admin | Stop sharing it for everyone |

Inviting people is **not** a new route. Sharing is to an org, and people join an org through the existing invites: `POST /api/user/orgs/{orgId}/invites` (admin) and `POST /api/invite` (accept). The app links to them.

### 4.1 `GET /api/v1/shared`: shared workspaces for me

Returns every workspace in every org I'm a member of, where `stopped_at is null` and I haven't left. The app compares the ids with the ones it has already added and shows the rest as "Shared with you: Lobstack Eng [Add]".

```json
200
{
  "workspaces": [
    {
      "id": "8d1e…",
      "name": "Lobstack Eng",
      "org": { "id": "3a9c…", "name": "Lobstack", "slug": "lobstack" },
      "role": "member",
      "createdBy": "Brandon",
      "createdAt": "2026-09-29T12:00:00.000Z",
      "items": 14,
      "cursor": "48213"
    }
  ]
}
```

### 4.2 `POST /api/v1/shared`: share a workspace

The caller must be owner or admin of `orgId`. `items` is the whole workspace as the app exported it (`packFromWorkspace`). It is optional, so a workspace can start empty.

```json
request
{ "orgId": "3a9c…", "name": "Lobstack Eng", "items": [ { "kind": "bot", "id": "shr_…", "version": 3, "editedBy": null, "editedAt": "…", "data": { … } } ] }

201
{ "workspace": { …same shape as a row in 4.1… }, "items": [ …as stored, each at version 1… ], "cursor": "48213" }
```

- Every item is stored at **version 1**, with `edited_by` set to the caller. The app records these as its versions.
- Ids that appear twice give **400**. Over the caps (§6) gives **413**.
- A personal org gives **400** `{ "error": "Share with a team, not your personal account." }`.

### 4.3 `GET /api/v1/shared/{ws}/changes?since=<cursor>&limit=<n>`: pull

This returns every item whose `seq > since`, ordered by `seq`, tombstones included. Leaving out `since` (or sending `since=0`) gets the whole workspace. `limit` defaults to 200 and can go up to 500.

```json
200
{
  "workspace": { "id": "8d1e…", "name": "Lobstack Eng", "role": "member", "stoppedAt": null },
  "items": [ { "kind": "routine", "id": "shr_…", "version": 4, "editedBy": "Maaz", "editedAt": "…", "deleted": false, "data": { … } } ],
  "cursor": "48240",
  "more": false
}
```

- `cursor` is the `seq` of the last item returned, or `since` itself when nothing is new. It's a decimal string, and clients treat it as opaque.
- `more: true` means call again with the new cursor straight away.
- When sharing has stopped, the server returns **410** `{ "error": "Sharing was stopped.", "stoppedAt": "…" }`. The app keeps its local copy, drops the "Shared" badge and stops pulling.

The app feeds `items` to `applyPack(deps, { lobstackPack: 1, name, exportedAt, exportedBy: null, items }, { accept })`:

- **Tightening applies.** Looser changes become suggestions ("Maaz set Coder to Never ask. [Apply here] [Keep asking]"). Deletes arrive as a choice.
- **Pressing Apply here later** calls `applyPack` again with the same item and `accept: [suggestion.id]`. It applies only that answer.

### 4.4 `PUT /api/v1/shared/{ws}/items/{id}`: push one item

The app sends this when a person saves a shared item. `baseVersion` is the version the edit started from, and `null` means a new item.

```json
request
{ "baseVersion": 6, "kind": "bot", "data": { … } }

200
{ "item": { …the stored item, version 7, editedBy "Brandon"… }, "cursor": "48241" }
```

**Conflict: 409**, with both versions so the app can show "Maaz changed Coder 5 min ago: keep theirs, keep mine, keep both":

```json
409
{
  "error": "Maaz changed Coder 5 minutes ago.",
  "conflict": "stale",
  "theirs": { …current stored item, version 8… },
  "yours": { "baseVersion": 6, "kind": "bot", "data": { … } }
}
```

- `conflict: "stale"`: `baseVersion` isn't the current version.
- `conflict: "exists"`: `baseVersion` is null but the id is taken.
- `conflict: "deleted"`: the current version is a tombstone. The person can restore it (§4.6) or keep theirs as a new item.

What the app does after a 409:

- **Keep theirs**: apply `theirs` locally through `applyPack`.
- **Keep mine**: `PUT` again with `baseVersion = theirs.version`.
- **Keep both**: mint a new id and `PUT` with `baseVersion: null` and a name such as "Coder (mine)".

Other errors:

- **403** `{ "error": "Viewers can't change shared items." }` when the caller is a viewer.
- **400** when the id or kind doesn't match the path, or the kind isn't known.
- **422** for the forbidden keys in §3.
- **413** for the size caps.

### 4.5 `GET /api/v1/shared/{ws}/items/{id}/history`

```json
200
{ "versions": [ { "version": 8, "deleted": false, "editedBy": "Maaz", "editedAt": "…", "data": { … } }, … ] }
```

Newest first, at most 20.

### 4.6 `POST /api/v1/shared/{ws}/items/{id}/restore`

```json
request  { "version": 5, "baseVersion": 8 }
200      { "item": { …version 9, data of version 5, deleted false… }, "cursor": "48250" }
```

History is append-only: restoring writes a **new** version. Conflicts work as in §4.4. A version older than the kept 20 gives **404** `{ "error": "That version is no longer kept." }`.

### 4.7 `DELETE /api/v1/shared/{ws}/items/{id}`: soft delete

```json
request  { "baseVersion": 8 }
200      { "item": { …version 9, deleted true, data of version 8… }, "cursor": "48251" }
```

- Owner or admin only. A member gets **403** `{ "error": "Only an owner or admin can delete shared items." }`.
- The row stays. On every other machine the delete arrives as a choice: "Brandon deleted Scribe. [Delete here] [Keep it]".
- Conflicts work as in §4.4.

### 4.8 `POST /api/v1/shared/{ws}/leave`

Returns **204**. It adds the caller to `left_user_ids`, so the workspace no longer appears in 4.1 and its routes return 404 for them. The workspace carries on for everyone else. Leaving doesn't remove the person from the org; that is still done through the Console.

### 4.9 `POST /api/v1/shared/{ws}/stop`

Returns **204**. Owner or admin only. It sets `stopped_at`. Every later pull gets 410, and everyone keeps their local copy. Rows are kept for 30 days, then a cron job (new, under `src/app/api/cron`) deletes them.

### 4.10 Around the sync routes: teams, members, invites

Added in the build, because the app has only its device key and the Console's org routes take a browser session:

| Route | Role | What it does |
|---|---|---|
| `GET /api/v1/shared/teams` | any | `{ teams: [{ id, name, slug, role, canShare }] }`, personal accounts left out. "Share this workspace… › pick your team". |
| `GET /api/v1/shared/{ws}/members` | any | `{ team, role, canInvite, members: [{ name, email, role, you }], invites }`, from `org_members`; `invites` only for owner/admin. |
| `POST /api/v1/shared/{ws}/invites` | admin | `{ email, role? }` → **201** `{ invite, emailDelivered, inviteUrl }`, the same `org_invites` row and email as the Console (`src/lib/org-invites.ts`). Already a member: **409**. |

Rate limits: teams and members count as reads (60 a minute); invites 30 an hour.

## 5. When the app talks to it

Only workspaces marked shared on this machine are synced, and only while a Lobstack key is present. A workspace that was never shared makes no network calls at all, which is the app's promise: no traffic without a user action.

**Pull**:

- when the app opens;
- when the person switches to a shared workspace;
- every **5 minutes** while the app runs. Each shared workspace keeps its own timer, and a random 0–30 s jitter keeps two laptops from arriving together.

On failure, back off: 1, 2, 4, 8, then 15 minutes, and reset on success. A 401 stops syncing and shows "Sign in with Lobstack again to keep Lobstack Eng in step".

**Push**:

- on save of a shared item: bot, skill, routine, trigger, custom connector, template or the knowledge page;
- one `PUT` per item, carrying the version it edited.

**Local state**:

- `shared-items.json` in the workspace folder (`fileLinkStore` in `server/src/packs.ts`) keeps item id ↔ local row, version and hash. The sync engine adds `{ sharedWorkspaceId, cursor }` to the same file.
- Suggestions not yet answered are kept there too, so the banner survives a restart.

Routines and triggers arrive **switched off**, and a pull never switches one on. That's `planCreate`/`planUpdate`, not a server rule.

## 6. Limits

**Rate limits, per person** (`users.id`). These use `lobstack_rate_hit(key, window_start)`, which already exists for the Gateway (20260928d), so the limit holds across Vercel instances:

| Route | Limit |
|---|---|
| `GET /shared`, `GET …/changes` | 60 a minute |
| `PUT`, `DELETE`, `restore` | 120 a minute |
| `POST /shared` (share) | 10 an hour |
| `GET …/history` | 30 a minute |
| `leave`, `stop` | 10 an hour |

Over the limit: **429** `{ "error": "Too many requests. Try again in a minute." }` with `Retry-After` in seconds.

**Size caps**:

| What | Cap | Error |
|---|---|---|
| One item's `data` (`size_bytes`, UTF-8 JSON) | 512 KB | 413 |
| One request body | 1 MB, or 5 MB for `POST /shared` (the app's `PACK_MAX_BYTES`) | 413 |
| Live items in one shared workspace | 500 (`PACK_MAX_ITEMS`) | 413 |
| Current data of one shared workspace | 20 MB | 413 |
| Shared workspaces per org | 50 | 409 `{ "error": "This team has 50 shared workspaces. Stop sharing one first." }` |

The caps match the app's own (`PACK_MAX_BYTES`, `PACK_MAX_ITEMS`), so anything the app can export, the site accepts.

## 7. What each side must never do

**The site** never stores or returns a credential, token, connector id, repo or conversation. §3's key check backs that up. It never decides whether a change is looser; only the receiving app knows its own settings. It never changes a submitted item's `data`.

**The app**:

- never applies an item without going through `applyPack`;
- never sends a row the pack format doesn't describe;
- never pushes an item the person didn't save;
- never pulls for a workspace that isn't shared.

The hard rules in `applyApprovalPolicy` (money asks every time, scheduled runs never run commands) aren't data, so no item can reach them.

## 8. Tests the next build owes

- **Site**:
  - route tests for every status in §4, especially 409 with both versions and 404 (not 403) for a stranger;
  - `shared_put_item` under two concurrent pushes, where exactly one wins;
  - history trimmed to 20;
  - the forbidden-key 422.
- **App**:
  - two daemons against a fake server;
  - a looser change arrives as a suggestion and a tighter one applies;
  - a routine never turns on by itself;
  - a 409 offers all three choices;
  - a stopped workspace (410) keeps its local copy;
  - a never-shared workspace makes zero requests.
