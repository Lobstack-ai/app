# Relay protocol v1: approve from your phone

The wire contract for approving from your phone: a Lobstack computer sends an approval card, sealed end to end, through lobstack.ai to a paired phone, and the phone's signed answer comes back the same way. Three parts build to it:

- **Shared crypto:** `packages/core/src/relay/protocol.ts`, exported from `@harness/core`. It is one file with no imports. The website copies it verbatim, together with `vectors.json` and the vector test.
- **Website:** the lobstack repo (Next.js 16, Supabase, Vercel). It holds the tables, `/api/relay/*`, the `/approve` pages, Web Push and the purge cron.
- **Daemon:** `packages/server/src/relay/`. It seals cards, withdraws them, long-polls, and calls `acceptDecision` and then `decideApproval(..., via)`.

Where this document and `protocol.ts` disagree, `protocol.ts` and its vectors win.

---

## 1. Formats

| Thing | Format |
|---|---|
| Binary | base64url, no padding. Decoders reject padding, `+` `/` and stray bits |
| Public key | Raw uncompressed P-256 point `0x04‖X‖Y`, 65 bytes, base64url: **87 chars** |
| Private key | Never on the wire. The computer stores its ECDH key as JWK in the vault. The phone keeps non-extractable `CryptoKey`s in IndexedDB |
| Canonical JSON | Keys sorted by UTF-16 code unit, no whitespace, strings as `JSON.stringify` writes them, **safe integers only**, keys whose value is `undefined` left out. Used for everything signed, MACed or digested |
| Sealed message | `v1.<nonce: 16 chars>.<ciphertext‖tag>`, AES-256-GCM, 12-byte nonce, 128-bit tag |
| Times | Integer milliseconds since the epoch inside sealed and signed data. ISO 8601 strings in HTTP JSON and database columns |
| Ids | Approval, phone, pairing and decision ids: `^[A-Za-z0-9_-]{1,64}$`. Card ids are UUIDs |
| Pairing secret | 32 random bytes, base64url, 43 chars |
| Typed pairing code | 40 random bits as 8 Crockford base32 characters, shown `XXXX-XXXX`. Read case-blind, ignoring spaces and dashes, O as 0, I and L as 1 |
| Card digest, MAC | SHA-256 or HMAC-SHA256, base64url, 43 chars |
| Signature | ECDSA P-256 / SHA-256, IEEE P1363 `r‖s` (64 bytes), base64url, 86 chars. This is what WebCrypto emits |

## 2. Cryptography

| Step | Definition | Function |
|---|---|---|
| Computer key | ECDH P-256, one per install, created on first pairing | `generateComputerKeys`, `exportComputerKeys`, `importComputerKeys` |
| Phone keys | ECDH P-256 and ECDSA P-256, non-extractable. The phone makes **a fresh set for every pairing** | `generatePhoneKeys` |
| Pairing MAC | `HMAC-SHA256(secret, canonical {ecdh, sign})` | `pairingMac`, `verifyPairingMac` |
| Code | `SHA-256(canonical {computer, phone: {ecdh, sign}})`. The first 30 bits become 6 Crockford base32 characters, shown as `XXX-XXX` | `pairingCode` |
| Typed-code secret | `SHA-256(canonical {code, pairingId, v: "lobstack-relay-v1/short-code"})`, base64url. Takes the QR secret's place in the pairing MAC when the phone typed the code | `newPairingShortCode`, `normalizePairingShortCode`, `pairingShortCodeSecret` |
| Channel | `ECDH` gives 32 bytes, then HKDF-SHA256 with salt `lobstack-relay-v1`. Info `lobstack-relay-v1/card` gives the card key; info `lobstack-relay-v1/reason` gives the reason key. Both sides derive the same pair | `deriveRelayChannel` |
| Card | `prepareCard` caps the card and adds a salt, once per approval. `sealCard` then seals it for each phone with AAD `approvalId|phoneId` | `prepareCard`, `sealCard`, `openCard` |
| Card digest | `SHA-256(canonical card)`. It is the same for every phone | `cardDigest` (also returned by `prepareCard` and `openCard`) |
| Deny reason | Uses the reason key, AAD `reason|approvalId|phoneId`, at most 1,000 characters | `sealReason`, `openReason` |
| Decision | Signed over `canonical(decision)` | `createSignedDecision`, `signDecision`, `verifyDecisionSignature` |
| Accept | All checks in §2.3 | `acceptDecision` |
| Lock screen | `"<Bot> wants to <action>"`, at most 80 chars, never the detail | `lockScreenLine`, `LOCK_SCREEN_FALLBACK` |

### 2.1 Card plaintext (`RelayCard`)

```ts
{ v: 1, approvalId, requestId, runId, botName, kind, heading, target, detail,
  whatsNew: string[], money: boolean, createdAt, expiresAt, truncated: boolean, salt }
```

Caps are measured in bytes of each field's JSON encoding:

| Field | Cap |
|---|---|
| `detail` | 64 KiB |
| `heading`, `target`, `botName` | 4 KiB each |
| `kind` | 64 B |
| `whatsNew` | 8 lines of 512 B each |

When anything is cut, `truncated` is set to `true`. Nothing fails. A sealed card is at most about 110,000 characters, and the relay rejects anything over 131,072.

`salt` is 16 random bytes. It stops anyone who holds a digest from confirming a guessed card.

### 2.2 Decision (`SignedRelayDecision`)

```json
{ "decision": { "v": "lobstack-relay-v1/decision", "approvalId": "...", "requestId": "...",
                "decision": "approve_once" | "deny", "reasonSealed": "v1.… (optional)",
                "cardDigest": "...", "phoneId": "...", "decisionId": "...", "issuedAt": 1790000300000 },
  "signature": "<86 chars>" }
```

Any field that is not listed makes the decision malformed. `approve_for_session` does not exist on the phone.

### 2.3 What the computer accepts

`acceptDecision` checks these in order. It returns `{ ok: true, decision, phone }` or `{ ok: false, reason }`:

| # | Check | Reason on failure |
|---|---|---|
| 1 | Well-formed | `malformed` |
| 2 | The phone is paired on this computer | `unpaired_phone` |
| 3 | The signature verifies with that phone's key | `bad_signature` |
| 4 | The `decisionId` has not been seen before | `replayed` |
| 5 | The approval is still pending and this computer sent a card for it | `not_pending` |
| 6 | The approval and request ids match | `wrong_approval` |
| 7 | The card was sealed for this phone | `not_sent_to_phone` |
| 8 | `cardDigest` matches what was sealed | `digest_mismatch` |
| 9 | Now ≤ `expiresAt` and `issuedAt` ≤ `expiresAt` | `expired` |
| 10 | `issuedAt` ≤ now + 2 min | `future_dated` |
| 11 | `issuedAt` ≥ `createdAt` − 2 min | `before_window` |
| 12 | Not `approve_once` on a card with `money: true` | `payment_needs_desktop` |

A **deny** on a payment card is accepted. The daemon adds the `decisionId` to its in-memory seen set whether it accepts or refuses.

### 2.4 Windows

The phone window is one of `15m`, **`1h` (the default)**, `4h` or `run`. `relayExpiry(window, createdAt)` works out the end.

`run` means 24 hours at most. The card is withdrawn earlier when the run ends. No card may have `expiresAt − createdAt` over 24 h.

### 2.5 Rules the daemon keeps

- Scheduled runs never post a card.
- `approve_for_session` stays desktop-only.
- A card is sealed only for phones whose status is `active`.
- The daemon polls only while at least one card is out.

---

## 3. Tables (Supabase / Postgres)

Write one migration under `supabase/migrations/`, for example `2026MMDD_relay.sql`. Follow the repo's naming and `applied-migrations.json` rules. The Lobstack team applies it.

**RLS:** every table has RLS enabled, no policies, and `revoke all … from anon, authenticated`. Only the service role, meaning our API routes, touches them. The phone reads everything through `/api/relay/phone/*`.

```sql
create table public.relay_phones (
  id               text primary key check (id ~ '^ph_[A-Za-z0-9_-]{16}$'),
  key_id           uuid not null references public.api_keys(id) on delete cascade,   -- the computer
  org_id           uuid not null references public.orgs(id) on delete cascade,
  user_id          uuid not null references public.users(id) on delete cascade,      -- = api_keys.created_by
  label            text not null check (length(label) between 1 and 64),            -- "iPhone · Safari"
  ecdh_public      text not null check (ecdh_public ~ '^[A-Za-z0-9_-]{87}$'),
  sign_public      text not null check (sign_public ~ '^[A-Za-z0-9_-]{87}$'),
  pairing_mac      text not null check (pairing_mac ~ '^[A-Za-z0-9_-]{43}$'),
  status           text not null default 'pending' check (status in ('pending','active','removed')),
  created_at       timestamptz not null default now(),
  confirmed_at     timestamptz,
  removed_at       timestamptz,
  last_seen_at     timestamptz,     -- the phone's last call
  computer_seen_at timestamptz      -- the computer's last relay call, for "last seen 14 min ago"
);
create index relay_phones_key on public.relay_phones (key_id, status);
create index relay_phones_user on public.relay_phones (user_id, status);

create table public.relay_pairings (
  id          text primary key check (id ~ '^pr_[A-Za-z0-9_-]{16}$'),
  key_id      uuid not null references public.api_keys(id) on delete cascade,
  org_id      uuid not null references public.orgs(id) on delete cascade,
  user_id     uuid not null references public.users(id) on delete cascade,
  status      text not null default 'open' check (status in ('open','claimed','confirmed','cancelled')),
  phone_id    text references public.relay_phones(id) on delete set null,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null,         -- created_at + 15 minutes
  -- Added by 20261003p_relay_pairing_code.sql; both null once the slot is claimed.
  code_hash       text check (code_hash is null or code_hash ~ '^[0-9a-f]{64}$'),   -- SHA-256 hex of the typed code
  computer_public text check (computer_public is null or computer_public ~ '^[A-Za-z0-9_-]{87}$')
);
create unique index relay_pairings_code on public.relay_pairings (user_id, code_hash) where code_hash is not null;
create index relay_pairings_expiry on public.relay_pairings (expires_at);

create table public.relay_cards (
  id              uuid primary key default gen_random_uuid(),  -- the opaque id a push carries
  key_id          uuid not null references public.api_keys(id) on delete cascade,
  phone_id        text not null references public.relay_phones(id) on delete cascade,
  approval_id     text not null check (approval_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  sealed          text check (sealed is null or (length(sealed) <= 131072
                    and sealed ~ '^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22,}$')),
  size_bytes      integer not null check (size_bytes >= 0),
  state           text not null default 'waiting'
                    check (state in ('waiting','answered','decided','withdrawn','expired')),
  withdraw_reason text check (withdraw_reason in ('decided_on_computer','decided_on_other_phone','run_ended','expired','phone_removed')),
  created_at      timestamptz not null default now(),
  expires_at      timestamptz not null,
  updated_at      timestamptz not null default now(),
  unique (key_id, approval_id, phone_id)
);
create index relay_cards_phone on public.relay_cards (phone_id, state, created_at desc);
create index relay_cards_key on public.relay_cards (key_id, state);
create index relay_cards_expiry on public.relay_cards (expires_at);

create table public.relay_decisions (
  id             uuid primary key default gen_random_uuid(),
  card_id        uuid not null references public.relay_cards(id) on delete cascade,
  key_id         uuid not null references public.api_keys(id) on delete cascade,
  phone_id       text not null,
  decision_id    text not null unique check (decision_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  signed         text not null check (length(signed) <= 16384),  -- the JSON exactly as posted; text, not jsonb
  received_at    timestamptz not null default now(),
  delivered_at   timestamptz,            -- last handed out by the long-poll
  outcome        text check (outcome in ('applied','rejected')),
  outcome_reason text check (outcome_reason ~ '^[a-z_]{1,32}$'),   -- a DecisionRejection code
  acked_at       timestamptz
);
create unique index relay_decisions_one_live on public.relay_decisions (card_id)
  where outcome is distinct from 'rejected';
create index relay_decisions_undelivered on public.relay_decisions (key_id) where acked_at is null;

create table public.relay_push_subscriptions (
  id           uuid primary key default gen_random_uuid(),
  phone_id     text not null unique references public.relay_phones(id) on delete cascade,
  user_id      uuid not null references public.users(id) on delete cascade,
  endpoint     text not null check (endpoint ~ '^https://' and length(endpoint) <= 2048),
  p256dh       text not null check (p256dh ~ '^[A-Za-z0-9_-]{87}$'),
  auth         text not null check (auth ~ '^[A-Za-z0-9_-]{22}$'),
  created_at   timestamptz not null default now(),
  last_push_at timestamptz,
  last_ok_at   timestamptz,
  dead_at      timestamptz                          -- set on 404/410; the desktop shows "Notifications off"
);
create index relay_push_endpoint on public.relay_push_subscriptions (endpoint);
```

**Card states:**
- `waiting` becomes `answered` when the phone posts a decision.
- `answered` becomes `decided` when the computer acks `applied`, or goes back to `waiting` when it acks `rejected` and the card is still in its window.
- `waiting` or `answered` becomes `withdrawn` or `expired`.
- When a card enters `decided`, `withdrawn` or `expired`, **`sealed` is set to null in the same statement**.

### 3.1 Retention: hourly cron `GET /api/cron/relay-purge`

Add it to `vercel.json` at `"47 * * * *"`, behind `cronAuthorised`.

| What | When it goes |
|---|---|
| `relay_pairings` | Deleted 10 min after `expires_at`, whatever the status |
| `relay_phones` still `pending` | Deleted 30 min after `created_at` (a slot lasts 15 min and can be confirmed 5 min after) |
| `relay_phones` `removed` | Deleted 30 days after `removed_at`, or once the computer has seen the removal (§4.1 `DELETE`) |
| Phones whose `api_keys.revoked_at` is set | Deleted, and everything below cascades with them |
| `relay_cards` past `expires_at` still `waiting` or `answered` | Moved to `expired`, `sealed` set to null |
| `relay_cards` in `decided`, `withdrawn` or `expired` | Deleted 1 h after `updated_at`, so the phone can still say "Done ✓" or "Already decided" |
| Any `relay_cards` row | Deleted 25 h after `created_at`, at the latest |
| `relay_decisions` | Deleted 1 h after `acked_at` (they also cascade with their card) |
| `relay_push_subscriptions` | Deleted 30 days after `dead_at` |

Log only counts.

---

## 4. HTTP routes

All bodies are JSON. Every response carries `cache-control: no-store`. Errors look like this:

```json
{ "error": "<code>", "message": "<one plain sentence>" }
```

| Status | `error` codes |
|---|---|
| 400 | `bad_request`, `bad_signature`, `bad_sealed` |
| 401 | `unauthorized` (no key, bad key, revoked key, or no session) |
| 403 | `missing_scope`, `wrong_account`, `not_yours` |
| 404 | `not_found` |
| 409 | `already_claimed`, `already_decided`, `not_claimed`, `key_has_no_owner`, `too_many_phones` |
| 410 | `expired`, `withdrawn` |
| 413 | `too_large` |
| 429 | `rate_limited`, `too_many_cards` (with `retry-after`) |
| 503 | `unavailable` (the migration is not applied, or VAPID is not configured) |

### Auth

- **Computer:** `Authorization: Bearer lsk_…`, the existing device key, checked with `verifyApiKey`. It needs a **new scope, `relay`**.
  - Add `relay` to `API_SCOPES`, and to `DEVICE_KEY_SCOPES` so new sign-ins get it.
  - The migration backfills `relay` onto existing device-flow keys: `name like 'Lobstack app — %'`, `created_by is not null`, not revoked.
  - A key without the scope gets `403 missing_scope`, and the desktop says "Sign in with Lobstack again".
  - Console-minted Gateway keys never get `relay`.
- **Phone:** the signed-in Supabase session via `requireAuth`, same-origin cookies only (no Bearer). The person is `users.id` from the session. It must equal the computer key's `api_keys.created_by`, and that person must still be a member of `api_keys.org_id`. Otherwise the answer is `403 wrong_account`. A teammate in the same org cannot pair with or answer for your computer. Every phone route also checks that the row it touches has `user_id` equal to the session's person (`404` otherwise, so nothing leaks).

Each computer call sets `computer_seen_at = now()` on that key's phones.

### 4.1 Computer routes (Bearer, scope `relay`)

| Method and path | Request | Response |
|---|---|---|
| `POST /api/relay/pairings` | `{computerPublicKey?}` | `201 {pairingId, expiresAt, shortCode?}`. 15-minute slot. With `computerPublicKey` (87 chars) the relay also makes a typed code, keeps only its hash and the key, and answers `shortCode`; without it, or before the migration, the answer is exactly the old one. `400` for a malformed key. `409 key_has_no_owner` when `created_by` is null. `409 too_many_phones` when there are already 5 `pending` or `active` phones |
| `GET /api/relay/pairings/{id}?wait=0..25` | — | `200 {status, expiresAt, phone?}`. `status` is one of `open`, `claimed`, `confirmed`, `cancelled`, `expired`. `phone` = `{phoneId, label, publicKeys:{ecdh,sign}, mac}` once claimed. Holds while `open`, up to `wait` seconds |
| `POST /api/relay/pairings/{id}/confirm` | `{phoneId}` | `200 {phoneId}`. The phone goes `pending → active` and the pairing goes to `confirmed`. A slot claimed in time can be confirmed up to 5 min after `expiresAt`. `409 not_claimed`; `410 expired` |
| `GET /api/relay/notifications` | — | `200 {available: boolean}`: whether the site's VAPID keys are set. Nothing else. Settings asks before pairing (at most once a minute) so it can say a phone won't buzz. A site without the route answers 404, which the app reads as unknown |
| `POST /api/relay/pairings/{id}/cancel` | `{reason: "user" \| "mac_failed" \| "expired"}` | `200 {}`. Pairing `cancelled`; any pending phone is deleted |
| `GET /api/relay/phones` | — | `200 {phones:[{phoneId, label, status, createdAt, confirmedAt, lastSeenAt, push: "on" \| "off" \| "none"}]}` |
| `DELETE /api/relay/phones/{phoneId}` | — | `204`. Deletes the row; its cards, decisions and subscription cascade |
| `POST /api/relay/cards` | `{approvalId, expiresAt, buzz, copies:[{phoneId, sealed}]}` | `201 {cards:[{phoneId, cardId}]}`. `expiresAt` is ISO and must be at most now + 24 h 5 min. Every `phoneId` must be `active` on this key. **Idempotent** per `(approvalId, phoneId)`: a repeat returns the existing `cardId` and does not replace `sealed`. Body at most 1 MiB, at most 5 copies |
| `POST /api/relay/cards/withdraw` | `{approvalIds: string[≤100], reason: "decided_on_computer" \| "run_ended" \| "expired"}` | `200 {withdrawn: n}` |
| `GET /api/relay/decisions?wait=0..25` | — | `200 {decisions:[{decisionId, cardId, approvalId, phoneId, signed}], removedPhones:[phoneId], serverTime}`. `signed` is the parsed `SignedRelayDecision` |
| `POST /api/relay/decisions/ack` | `{acks:[{decisionId, outcome: "applied" \| "rejected", reason?}]}` | `200 {}` |

**Long-poll (`GET /api/relay/decisions`):**
- It answers at once when at least one decision for this key is due. A decision is due when `acked_at` is null and `delivered_at` is null or more than 30 s old.
- Otherwise it re-checks every 1 s until `wait` runs out (default 25, max 25), then answers `200` with an empty list.
- It marks the returned rows `delivered_at = now()`, so delivery is at least once. The computer dedupes by `decisionId` and acks each one.
- Use `export const maxDuration = 60`, and stop early on `req.signal.aborted`.
- `removedPhones` lists this key's phones with `status = 'removed'`. The computer drops them locally, then `DELETE`s each one.
- The computer runs this loop only while it has at least one card out.

**Ack:**
- `applied`: the card goes to `decided`. That approval's copies for other phones are withdrawn with `decided_on_other_phone`.
- `rejected`: `outcome_reason` records the code. The card goes back to `waiting` if it is still in its window, otherwise to `expired`.

**Withdraw:** the computer calls it when the approval is decided on the desktop, when its run ends, and at daemon start for every card it no longer holds (a restart expires pending approvals).

### 4.2 Phone routes (Supabase session)

| Method and path | Request | Response |
|---|---|---|
| `GET /api/relay/phone/vapid` | — | `200 {publicKey}`, the VAPID public key (base64url). `503` when it is not configured |
| `POST /api/relay/phone/pairings/lookup` | `{code}` | `200 {pairingId, computerPublicKey, expiresAt, computerLabel}`. Searches only the signed-in person's own slots by `SHA-256(code)`. `400` not a code; `404` no match (also once used, or for a revoked key); `410 expired` (also cancelled); `409 already_claimed` |
| `POST /api/relay/phone/pairings/{id}/claim` | `{label, publicKeys:{ecdh, sign}, mac}` | `201 {phoneId, computerLabel}`. The slot moves `open → claimed` atomically (`update … where status='open' and expires_at > now() returning`). `409 already_claimed`; `410 expired`; `403 wrong_account`. Creates the `pending` phone. `computerLabel` is the key name without the `Lobstack app — ` prefix |
| `GET /api/relay/phone/pairings/{id}` | — | `200 {status, phoneId}`. Only for the claimer |
| `GET /api/relay/phone/phones` | — | `200 {phones:[{phoneId, label, computerLabel, status, computerSeenAt}]}` |
| `DELETE /api/relay/phone/phones/{phoneId}` | — | `204`. Sets `status='removed'`, `removed_at`, deletes the subscription, and withdraws its cards (`phone_removed`) |
| `PUT /api/relay/phone/push` | `{phoneIds:[…], subscription:{endpoint, keys:{p256dh, auth}}}` | `200 {}`. Upserts one row per phone and clears `dead_at` |
| `DELETE /api/relay/phone/push` | `{phoneIds:[…]}` | `204` |
| `GET /api/relay/phone/cards` | — | `200 {cards:[{cardId, phoneId, approvalId, state, createdAt, expiresAt, sizeBytes, sealed}], computers:[{phoneId, computerSeenAt}]}`. Only `waiting` and `answered` cards, newest first, at most 30. Sets `last_seen_at` |
| `GET /api/relay/phone/cards/{cardId}` | — | `200 {cardId, phoneId, approvalId, state, withdrawReason, createdAt, expiresAt, sealed \| null, decision: {decisionId, outcome, reason} \| null}` |
| `POST /api/relay/phone/decisions` | `{cardId, signed}` | `202 {decisionId, state: "answered"}` |

**`POST /api/relay/phone/decisions`:**
- The relay checks, using the shared `protocol.ts`:
  - `isSignedRelayDecision(signed)`;
  - `signed.decision.phoneId` and `approvalId` equal the card row's;
  - `verifyDecisionSignature(relay_phones.sign_public, signed)`, else `400 bad_signature`;
  - the card is `waiting`, else `409 already_decided`, or `410 withdrawn` / `410 expired`;
  - the body is at most 16 KiB.
- The relay cannot judge money, digests or windows. It can't read the card, and the computer checks them anyway.
- A repeat of the same `decisionId` with the same body answers `202` again.

### 4.3 Rate limits

Use the in-memory `createRateLimiter`, per instance:

| Route | Limit | Keyed by |
|---|---|---|
| `POST pairings` | 10 / hour | key |
| `GET pairings/{id}`, `GET decisions` | 120 / min | key |
| `POST cards`, `withdraw`, `ack` | 300 / min | key |
| `POST cards` | Max 200 cards `waiting` or `answered` per key, else `429 too_many_cards` | key |
| `claim` | 10 / 10 min | user |
| `lookup` | 10 / 10 min per user, and 30 / 10 min per IP | user, IP |
| Other phone reads | 240 / min | user |
| `POST phone/decisions` | 60 / min | user |

---

## 5. Pairing, step by step

1. **Desktop, Settings › Phone approvals › Pair a phone.** The daemon loads or creates the computer key. It calls `POST /api/relay/pairings {computerPublicKey}` (and gets a typed `shortCode` back from a site that has it) and makes `secret = newPairingSecret()`, which stays in memory only.
2. **The desktop shows a QR code** for `pairingUrl('https://www.lobstack.ai', {pairingId, secret, computerPublicKey})`:
   `https://www.lobstack.ai/approve/pair#p=<id>&s=<secret>&k=<computer public key>`
   Beside it, the typed code from step 1 when the site gave one. It shows a 15-minute countdown and long-polls `GET /api/relay/pairings/{id}?wait=25`.
3. **The phone opens the link.**
   - `/approve/pair` reads `location.hash` with `parsePairingFragment`, then removes the fragment with `history.replaceState` at once.
   - Or the phone types the code: `POST /api/relay/phone/pairings/lookup` answers the slot and the computer's key, and the phone uses `pairingShortCodeSecret(pairingId, code)` as the secret. This is the iPhone path: the camera opens Safari, and only the Home Screen app gets notifications, so the QR code can't reach it.
   - The started pairing (link or code) is kept in `localStorage` (and `sessionStorage`) under `relay-pending`, for at most 15 minutes, so it survives the login round trip. The Home Screen app has its own cookies and always logs in first. After login the page claims straight away; the entry is deleted on claim.
   - The fragment never reaches a server.
4. **The phone signs in**, as the person who connected this computer.
5. **The phone makes its keys** with `generatePhoneKeys()` (non-extractable), computes `mac = pairingMac(secret, publicKeys)`, and posts the claim with a label such as "iPhone · Safari" that the person may edit. The relay checks it is the same person and single-use. The phone saves `{phoneId, computerPublicKey: k, ecdh, sign, computerLabel, hideLockScreen: false}` in IndexedDB.
6. **The phone shows** `pairingCode(k, publicKeys)` and "Confirm on your computer".
7. **The computer's poll returns `claimed`** with the phone's keys and MAC.
   - It runs `verifyPairingMac(secret, publicKeys, mac)`, and if that fails and it showed a typed code, `verifyPairingMac(pairingShortCodeSecret(pairingId, code), …)`.
   - The relay saw the typed code at lookup, so on that path the MAC alone does not keep a relay out: the code both screens show, and the person pressing Pair, do. A relay that controls the API would have to find keys whose 30-bit code matches the phone's within the slot. The QR path does not have this gap.
   - If the MAC fails: `cancel {reason:"mac_failed"}` and "Pairing didn't work. Try again."
   - If it passes, the desktop asks: "Pair iPhone · Safari? Code K7F-3QX" with **Pair** and **Cancel**.
8. **The person compares the codes and presses Pair.** The computer stores `{phoneId, label, publicKeys}` locally; this is the list `acceptDecision` trusts. Then it calls `confirm` and forgets the secret.
9. **The phone polls `GET /api/relay/phone/pairings/{id}`**, sees `confirmed` and shows "Paired". Next come **Add to Home Screen** on iPhone and **Turn on notifications** (`PUT /api/relay/phone/push`).

After 15 minutes every step answers `410 expired` (a claimed slot can still be confirmed for 5 more). A slot can be claimed once. The relay never learns `secret`. It learns `k` only when the app sends it for a typed code, and forgets it, with the code's hash, on claim.

## 6. A card's life

1. A bot asks. Scheduled runs never get this far.
2. The daemon runs `prepareCard` once. For each active phone it runs `deriveRelayChannel(computerKey, phone.ecdh)` and `sealCard`.
3. It sends `POST /api/relay/cards {approvalId, expiresAt, buzz, copies}` and keeps `SentCard {approvalId, requestId, digest, createdAt, expiresAt, money, phoneIds}` in memory.
4. The daemon starts or keeps the decisions long-poll.
5. On the phone, the page or service worker fetches the card and opens it with `openCard(channel, sealed, {approvalId, phoneId})`.
   - A **money** card shows "Payment: approve on your computer" and has no Approve button.
   - A card with **`truncated`** says so, and Approve needs a second tap.
6. On a tap, the phone runs `createSignedDecision(sign, {…, cardDigest: digest})`. For Deny it first seals the reason with `sealReason`. Then it posts `POST /api/relay/phone/decisions`. The screen shows "Sent…".
7. The daemon receives the decision and runs `acceptDecision`.
   - If it passes: `openReason` if there is one, then `decideApproval(approvalId, decision, feedback, via: "phone:<phoneId>")`. The trail reads "Approved from Sam's iPhone". Then ack `applied`.
   - If it fails: ack `rejected` with the reason code.
   - Either way the `decisionId` is marked as seen.
8. The phone polls `GET /api/relay/phone/cards/{id}` every 2 s for up to 60 s and shows "Done ✓". Otherwise it shows the plain meaning of the reason: `not_pending` means "Already decided on your computer", `expired` means "Expired", and `payment_needs_desktop` means "Payments are approved on your computer".
9. If the approval is decided on the desktop, or its run ends, the daemon withdraws the card.

## 7. Web Push

**Keys.** One VAPID pair, set in Vercel env as `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` (base64url, as `web-push generate-vapid-keys` prints them). `VAPID_SUBJECT` is optional and defaults to `https://www.lobstack.ai`. Sending uses the `web-push` package.

**When to buzz.** When `POST /api/relay/cards` has `buzz: true`, the relay pushes to each copy's subscription, deduplicated by `endpoint`. It uses `after()` so the response doesn't wait.

**Payload.** Exactly `{"v":1,"card":"<cardId>"}`, nothing else. It is encrypted to the browser by Web Push, and Apple and Google see only ciphertext.

**Options.** `TTL` is the seconds left until `expiresAt` (at least 60). `urgency: "high"`.

**Failures.** A `404` or `410` sets `dead_at` and the desktop shows "Notifications off". Other errors are logged (status code only) and the subscription is kept. A success sets `last_ok_at`.

**How often.** The rule is *one buzz per bot per 60 s*.
- The computer enforces it, because only the computer knows the bot. It sends `buzz: false` within 60 s of that bot's last buzz. The card is still posted and still listed.
- The relay adds a backstop: at most one push per subscription per 10 s and 60 per hour. Anything over is dropped. The list page is the source of truth, and a push can be late or missing.

**The service worker, on `push`:**
1. Fetch `GET /api/relay/phone/cards/{card}` (same-origin, with credentials).
2. Load that `phoneId`'s keys from IndexedDB, then `deriveRelayChannel` and `openCard`.
3. Show a notification with title "Lobstack", body `lockScreenLine(card)` and tag `cardId`.
4. Use `LOCK_SCREEN_FALLBACK` ("A bot needs a decision") when the phone's **Hide on lock screen** switch is on, when anything fails, or when step 2 takes over 3 s. iOS requires a notification for every push.
5. A tap opens `/approve/card/{cardId}`.

## 8. What lobstack.ai can and cannot see

| Can see | Cannot see |
|---|---|
| That a person has paired phones, their labels, and when they were last seen | The bot's name, the heading, the target (command, path, tool), the detail or diff, and "what's new" |
| The computer's key id and name, and when the computer was last seen | Whether a card is a payment |
| That a card is waiting, when it was sent, its window, its sealed size and its approval id | The deny reason |
| That a decision came back, and whether it was approve or deny (the signed decision is plaintext; only the reason is sealed) | The pairing secret (it stays in the QR fragment); the computer's public key on the QR path |
| The computer's verdict code on a decision (`applied`, or `rejected` with a code) | Anything that would let it make a decision the computer accepts: that needs the phone's private key |
| During a typed-code pairing: the code, and the computer's public key, until the slot is claimed | |
| Push endpoints, IP addresses and user agents | The contents of a push (Web Push encrypts the payload, which is only a card id anyway) |

A copy of the database lets someone see metadata and nothing more.

Control of the relay API lets someone delay, drop or replay messages, and replays are refused.

Changing the `/approve` page's code is the remaining risk named in the spec. Payments stay desktop-only because of it.

## 9. Versioning

- Everything carries v1: the `v1.` prefix on sealed messages, `v: 1` in cards, the decision tag `lobstack-relay-v1/decision`, and the HKDF salt and info strings.
- A v2 changes all of them and ships new vectors.
- Additive changes keep v1. The typed code (2026-10, app 0.11.5) added an optional request field, an optional response field, two routes and new vectors, and changed none of the old ones: a 0.11.4 app sends `{}` and pairs by QR as before, and a new app against an older site gets no `shortCode` and shows the QR code alone.
- Any change to `protocol.ts` that changes a vector is a wire change. Run `pnpm --filter @harness/core relay:vectors`, and copy the new `protocol.ts` and `vectors.json` to the website in the same release.
- Account sync (`sync/crypto.ts`, [account-sync-crypto.md](account-sync-crypto.md)) builds on `protocol.ts` and is copied to the website the same way. After a relay change, also run `pnpm --filter @harness/core sync:vectors`.
