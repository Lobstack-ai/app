# Spec: Approve from your phone

Approved by Brandon · 2026-09-29 · being built

## The short version

A bot stops and asks before it acts. If you're away from the computer, the work just waits. Today the app can buzz your phone through a webhook (for example ntfy), but you can't answer from it, and the buzz carries the card's heading in plain text.

**The proposal**
1. **Pair once.** In Settings you press **Pair a phone** and scan a QR code.
2. **A card goes out sealed.** When a bot asks, your computer seals a copy of the card that only your paired phone can open, and hands it to lobstack.ai.
3. **Your phone buzzes.** You open it, read the command or change, and tap **Approve** or **Deny** (with a reason if you like).
4. **Your phone signs the answer.** Your computer checks the signature, then carries on exactly as if you had clicked on the desktop.

**lobstack.ai is a post office.** It carries sealed envelopes. It can't read them, and it can't write an answer your computer will accept.

**What doesn't change**
- Nothing leaves your computer until you pair a phone.
- Your computer only reaches out. Nothing connects in to it, and it only talks to lobstack.ai while a card is actually waiting.
- **Payments:** in the first version they need you at the desktop. The phone can see them but not approve them.
- **Scheduled runs:** they still never ask anyone. They refuse risky steps on their own, exactly as today.
- **"Approve for this session"** stays desktop-only.

**Effort:** about 17 working days for a first version. Four decisions for you are at the end.

## 1. What the code does today

- `applyApprovalPolicy` (`packages/core/src/prompt.ts`) decides first, in this order:
  - read-only calls go through;
  - money connectors ask every time and are refused in scheduled runs;
  - shell commands and browser clicks are refused in scheduled runs;
  - "Never ask" bots go through;
  - scheduled runs may post files;
  - other scheduled-run steps are refused;
  - session rules go through;
  - everything else asks.
- `Orchestrator.handlePermission` writes the approval row (heading, target and detail, already redacted), marks the run `awaiting_approval`, and emits `approval.requested`.
- `Orchestrator.decideApproval` is the only code path that can grant. It accepts `approve_once`, `approve_for_session` or `deny`, and refuses anything no longer pending.
- A waiting card has no time limit. It expires when its run ends or the app restarts.
- `packages/server/src/notify.ts` sends at most one alert per bot per 60 s and posts `intention` in plain text to a webhook.
- Everything the app sends to lobstack.ai is outbound: Gateway calls with the device key, the device sign-in poll, the connector sign-in relay poll, and the updater.
- The device key belongs to an org, records its approver in `created_by`, has the scopes `inference` and `usage:read`, and is unique per install.

## 2. How the messages travel

The computer can't be reached from the internet, so it has to reach out.

| Option | Speed | Fits Vercel? | Verdict |
|---|---|---|---|
| A. Direct to the computer (Tailscale / "Runs on" + `--host`) | Instant | n/a | Already possible for power users; not the product answer |
| B. Short polling while a card waits | 3–5 s | Yes | Fine fallback |
| C. Long polling (~25 s held requests backed by a table) | 1–2 s | Yes | **Recommended** |
| D. Server-sent events | 1–2 s | Capped by function duration | No gain over C |
| E. WebSocket | Instant | No (needs a new vendor) | Not now |
| F. Supabase Realtime | Instant | n/a | Needs Supabase tokens for apps; maybe later |
| G. Queue table (sealed cards and decisions in Supabase, server-only) | n/a | Yes | **Recommended as the source of truth** |

**Recommendation: G + C.** The computer long-polls `GET /api/relay/decisions?wait=25` only while at least one sealed card is out. With nothing waiting, there's no traffic. If the computer sleeps, nothing moves, and the phone shows "Your computer was last seen 14 min ago".

## 3. Privacy: what leaves the machine

A card has:
- the bot's name;
- a heading;
- a target (a command, a path or a tool);
- a detail (a diff or arguments);
- what's new;
- whether it moves money.

It's already redacted, but it's still sensitive.

**Sealed end to end.** Each card is sealed on the computer for each paired phone. The Deny reason is sealed too.

**What lobstack.ai can see:**
- that you have a paired phone, and its label;
- that a card is waiting, when, and roughly how big it is;
- when a decision came back;
- push addresses and IP addresses.

**What it can't see:** the bot's name, the heading, the command, the diff, or your reason.

**The notification** carries only an opaque card id. The phone fetches and opens the card itself, then shows "**Coder** wants to run `pnpm test`". Apple and Google see nothing readable. If opening fails, it falls back to "A bot needs a decision".

**Size:** sealed detail is capped at 64 KB. Past that, the phone says so, and Approve needs a second tap.

**Docs:** the README and THREAT-MODEL get one line: *"If you pair a phone, sealed copies of waiting approval cards pass through lobstack.ai. It can't read them."*

## 4. Security

**Keys**
- **Computer:** an ECDH P-256 key, kept in the vault.
- **Phone:** ECDH P-256 plus ECDSA P-256, created with WebCrypto as non-extractable and kept in IndexedDB.
- **Per-phone key:** HKDF(ECDH), then AES-256-GCM with a fresh nonce for every message. The associated data is `approvalId + phoneId`.

**Pairing**
1. The computer calls `POST /api/relay/pairings` with its device key and gets a `pairingId` that lasts 15 minutes (5 was too short to add the page to an iPhone's Home Screen and log in there).
2. It shows a QR code for `https://lobstack.ai/approve/pair#p=<id>&s=<secret>&k=<computer public key>`. Everything after `#` never reaches a server. Beside it, an eight-character code (`K7F2-QD9M`) a phone can type instead; this is how an iPhone's Home Screen app pairs (relay-protocol.md §5).
3. The phone signs in, and must be the account that owns the computer's key.
4. It makes its keys and posts its public keys plus `HMAC(secret, publicKeys)`.
5. The computer verifies the HMAC, so the relay can't swap in its own keys.
6. Both screens show a 6-character code from both keys.
7. The desktop asks you to confirm the pairing.
8. The secret is discarded, and the slot is single-use.

**A decision** is signed by the phone:
`{ approvalId, requestId, decision: approve_once|deny, reason?, cardDigest, phoneId, decisionId, issuedAt }`.

The computer accepts it only if **all** of these hold:
- the phone is still paired on *this computer*;
- the signature verifies;
- the approval is still pending;
- `cardDigest` matches exactly what was sealed;
- it's inside the card's window and no more than 2 minutes in the future;
- `decisionId` hasn't been seen before.

Then it calls the existing `decideApproval(..., via)`, and the trail reads "Approved from Brandon's iPhone".

**Replay:** each approval can be decided once, and a digest or id mismatch fails. Seen ids are kept in memory; a restart expires every pending card anyway.

**Removing a phone:** from the desktop, which deletes its key locally (the part that matters) and tells the relay. Or from the phone. Revoking the device key in the Console stops the relay for that computer.

**Time limits:** the phone window defaults to 1 hour (15 min, 1 h, 4 h or until the run ends). A card decided on the desktop, or whose run ended, is withdrawn. An hourly cron purges the rest.

**If lobstack.ai is compromised**

| Attacker gets | Can | Can't |
|---|---|---|
| A copy of the database | See metadata | Read cards or approve anything |
| Control of the relay API | Delay or drop messages; replay old ones, which are rejected | Forge a decision, fake a card or swap cards |
| Someone's password | Sign in | Pair a phone (needs the desktop QR code and its confirmation) |
| The ability to change the `/approve` page's code | Use a paired phone's key while the page is open | Extract the key, approve payments (view-only in v1), or hide it from the desktop trail |

**Mitigations:** a small separate bundle with a strict CSP and no third-party scripts, tight deploy rights, possibly `approve.lobstack.ai`, and payments on the desktop only. A native app closes the last row. **Sealing makes a leak harmless. It doesn't by itself make a hacked website harmless.**

**Rules that don't change:**
- Money connectors show on the phone with "Payment: approve on your computer" and no Approve button.
- Scheduled runs never create a waiting card.
- Session rules stay desktop-only.

## 5. Push notifications

| | Web Push + installable web page (v1) | Native app (later) |
|---|---|---|
| iPhone | iOS 16.4+, after **Add to Home Screen** | Works from install |
| Android | Works in Chrome | Works |
| Keys | WebCrypto, non-extractable | Secure Enclave / Keystore, biometric |
| Code integrity | Served on every visit | Signed by the store |
| Effort | Included | ~15–20 days |

- **VAPID:** one key pair; the private half lives in Vercel env as `VAPID_PRIVATE_KEY`.
- **Sending:** the `web-push` package.
- **Dead subscriptions:** a 404 or 410 marks the subscription dead, and the desktop shows "Notifications off".
- **Source of truth:** the phone's list page. Pushes can be late.
- **Rate limit:** keep one buzz per bot per 60 s.

## 6. UX

- **Desktop, Settings › Phone approvals:**
  - When empty: explains the feature, with **Pair a phone**.
  - Before pairing, if lobstack.ai has no push keys: "Your phone won't buzz yet: notifications aren't switched on for lobstack.ai", and that the page still lists what's waiting.
  - Pairing: a QR code and the code to type beside it, a 15-minute countdown, then "Pair iPhone · Safari? Code K7F-3QX".
  - A list of phones with **Remove**.
  - A window setting.
  - Cards show "Also on Brandon's iPhone". The trail labels where each decision came from.
  - Requires Sign in with Lobstack.
- **Phone, first time:** iPhone: Add to Home Screen (iOS 16.4+) → open it → log in → type the code. Others: scan → log in. Then compare the code → "Paired" → **Turn on notifications**. A started pairing survives the login. Safari-only pairing on iPhone works but never buzzes, and the page says so.
- **Phone, the list:** newest first, grouped by bot, with an offline banner.
- **Phone, a card:**
  - Shows the heading, the target, the diff or arguments, what's new, and a Payment badge where it applies.
  - **Deny** (with an optional reason) and **Approve**.
  - After a tap: "Sent…", then "Done ✓".
  - End states: "Already decided on your computer" and "Expired".

## 7. Scope and effort

**v1 (~17 days)**

| Work | Days |
|---|---|
| Crypto, pairing, signing, shared test vectors | 3 |
| Site tables `relay_phones`, `relay_pairings`, `relay_cards`, `relay_decisions`; `/api/relay/*`; the purge cron; a `relay` key scope | 2.5 |
| Daemon `packages/server/src/relay/` (mirror, withdraw, long-poll, verify, apply); store columns | 3 |
| Phone page `/approve` | 3 |
| Web Push and the iPhone guide | 2 |
| Desktop Settings, QR code, labels | 1.5 |
| Real-device testing and docs | 2 |

**Later**

| Work | Days |
|---|---|
| Approve payments with Face ID / fingerprint (WebAuthn) | 3 |
| Opt-in "scheduled runs may ask my phone" (never for shell or payments) | 4 |
| Native app | 15–20 |
| Supabase Realtime | 3 |

## 8. Decisions (approved by Brandon, 2026-09-29)

1. **Payments:** the phone shows them but can't approve them. They're approved at the computer. (Face ID / fingerprint approval may come later.)
2. **Lock screen:** shows the bot's name and one line. The phone opens the sealed card to write it; Apple and Google still only carry an opaque id. Each phone has a switch to hide it.
3. **Scheduled runs:** never ask the phone. They refuse risky steps on their own, as today.
4. **Who gets it:** free for anyone signed in with Lobstack.
