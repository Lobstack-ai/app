# Spec: Shared workspaces

Draft for Brandon · 2026-09-29 · nothing is built

## The short version

You and Maaz want the same bots, skills and connectors. Today everything lives in one folder on one computer.

**Recommended first version: two pieces**

1. **Shared bots (~14 days).**
   - Press **Share** on a workspace and pick your Lobstack team.
   - Its bots, skills, templates, knowledge page and routines are kept in step through lobstack.ai.
   - Maaz sees "Shared with you: Lobstack Eng", clicks **Add**, and gets the same bots.
   - **Stays private:**
     - each of you connects your own GitHub, Linear and so on; tokens never leave your computer;
     - conversations stay on each machine;
     - approvals go to whoever runs the bot.
2. **A shared server, tidied up (~4 days).**
   - "Runs on" already lets both apps use one always-on server, which gives shared conversations today.
   - v1 gives each person their own token, so the app records whether Brandon or Maaz pressed Approve.

**Not recommended: syncing every conversation between machines.** It's 4–8 weeks of work, and all chats would leave your computer.

**Safety rules built in**
- A teammate's change can never make a bot on **your** machine stop asking you. It arrives as a suggestion.
- Custom connectors (a program or address someone typed) are never installed automatically. You review and add them.
- Shared routines arrive **switched off**, so a schedule doesn't fire twice from two laptops.

## 1. What the code does today

- **A workspace:** `<dataDir>/workspaces/<id>/harness.db` (SQLite).
- **A bot row:**
  - name, avatar, role, prompt, profile, model policy, approval policy, budget;
  - `connector_ids` and `skill_ids` (local ids);
  - `repo_id`.
- **Skills:** unique `slug` per workspace; `skill.export` writes a SKILL.md and `skill.add` parses one back in.
- **Built-in templates** already use the portable shape: connector **kinds** and skill **slugs**.
- **Secrets:** in the encrypted vault, with its key in the OS keychain.
- **"Runs on":** one `HARNESS_TOKEN` for everyone, and approvals record only `person | policy`.
- **Lobstack accounts:** orgs, `org_members` (owner/admin/member/viewer) and `org_invites` already exist in Supabase.
- **The device key:** says which person a computer belongs to (`api_keys.created_by`).

## 2. Options

| | (a1) Definitions via lobstack.ai | (a2) Definitions via git | (b) One shared server | (c) Sync everything |
|---|---|---|---|---|
| Shared | Bots, skills, templates, knowledge, routines (off) | Same, as files | Everything | Everything |
| Private | Credentials, conversations, memory, approvals, repos | Same | Nothing (the server's connectors act as whoever signed them in) | Credentials |
| Vault leaves machine | Never | Never | Lives on the server | Hard to keep local |
| Cost | Pennies | None | $5–20/mo server | Grows with chats |
| Conflicts | Per-item keep theirs / mine / both | Git merges | None | Hard |
| Effort | ~14 days | ~10 days | Works today; ~4 days to be team-grade | 20–40 days |

## 3. Recommendation

**(a1)** built on a portable "pack" format that can also be exported to a file (so git works by hand), **plus (b)** made team-grade. Teams and invites already exist, every app is already signed in, and it's what a customer would pay for.

## 4. What's shared

| Item | Shared | Not shared |
|---|---|---|
| Bot | Name, avatar, role, prompt, profile, model, approval setting (as a *minimum*), budget default, connector **kinds**, skill **slugs** | Connector ids, repo, memory, browser sign-ins |
| Skill | SKILL.md body and metadata | Source thread |
| Template | Whole | none |
| Knowledge page | Yes | none |
| Routine / trigger | Schedule, prompt, allowlist | On/off: it arrives off |
| Connectors | Which kinds are used; custom ones as "review and add" | Every credential |
| Never | none | Vault, Gateway key, threads, messages, runs, approvals, files, repos |

The Readiness checklist then says what's missing: "3 bots need GitHub: connect yours", "2 routines are off on this machine", "This bot works on a repo: pick yours".

## 5. Keeping in step

- **Versions:** stable ids plus version numbers.
- **Pull** on open, on workspace switch, and every 5 minutes (shared workspaces only).
- **Push** on save, stating the version it edited.
- **Conflicts:** "Maaz changed Coder 5 min ago: keep theirs, keep mine, keep both".
- **History:** the last 20 versions, with Restore.
- **Deletes:** soft, and they arrive as a choice.

## 6. Identity and permissions

- **Membership:** a shared workspace belongs to one Lobstack org. Membership comes from `org_members`, and invites reuse `org_invites`.
- **Who's calling:** each app calls the sync routes with its device key. The server resolves the person and checks their membership.
- **Roles:**
  - owner/admin: share, invite, remove, delete;
  - member: edit;
  - viewer: receive only.
- **Attribution:** every item shows "Edited by Maaz · 2 h ago".
- **On your machine, you always approve.** A shared change that would make a bot ask *less* doesn't apply: you get "Maaz set Coder to Never ask. [Apply here] [Keep asking]". Tightening applies straight away. The hard rules (payments ask every time, scheduled runs never run commands) are in code and no shared change can touch them.
- **On the shared server:** each run records who started it. Only that person can approve its cards. Admins can deny or stop, but not approve.

## 7. Shared server, team-grade

- **Tokens:** `lobstack-server token add maaz`, `token list` and `token revoke` (stored as hashes). The old `HARNESS_TOKEN` stays as admin.
- **Attribution:** `run.started_by` and `approval.decided_by_name` are recorded, and the trail reads "Approved by Maaz".
- **Visible accounts:** the connector list shows whose account each connector signs in as.
- **Security:** rate-limit failed sign-ins on the socket.
- **Cost:** a small VPS, about $5–20 a month. The Docker image already exists.

## 8. UX

- **Workspace switcher:** **Share this workspace…** (pick a team, invite by email), a "Shared · Lobstack Eng" badge, and a "Shared with you" section with **Add**.
- **Editors:** "Shared · edited by Maaz 2 h ago · History", the conflict dialog, and the suggested-change banner.
- **Settings › Sharing:** members, roles, invites, **Leave** and **Stop sharing** (everyone keeps a local copy).
- **Settings › Runs on:** "People with access" and **Add a person**, which shows the token once.

## 9. Effort

| Piece | Days |
|---|---|
| Pack format and file export | 3 |
| lobstack.ai tables `shared_workspaces`, `shared_items`, `shared_item_versions` and routes | 3 |
| Daemon sync engine, including the "can't loosen approvals" guard | 4 |
| UI | 3 |
| Two-machine testing and docs | 1 |
| **Shared bots** | **14** |
| Shared server team-grade | 4 |
| **Total** | **~18** |

**Later:**

| Addition | Days |
|---|---|
| Seal shared prompts | 6–8 |
| Lock items | 1 |
| Team billing | 3 |
| Git/folder sync in the app | 5 |
| Full conversation sync | 20–40 (not recommended) |

## 10. Decisions for Brandon

1. **Where shared bots live.**
   - (a) lobstack.ai, under your team;
   - (b) a git repo;
   - (c) both.

   **Recommend (a)**, with file export as the escape hatch. The trade-off: prompts and skill text sit on lobstack.ai, locked to your team but not sealed.
2. **Can a teammate make your bots stop asking you?**
   - (a) no, it's a suggestion;
   - (b) yes.

   **Recommend (a).**
3. **Who approves on the shared server?**
   - (a) only the person who started the run; admins can stop but not approve;
   - (b) anyone.

   **Recommend (a).**
4. **Whose bill?**
   - (a) each person's own sign-in;
   - (b) the team org.

   **Recommend (a) for v1**, and (b) when there's a Team plan.
