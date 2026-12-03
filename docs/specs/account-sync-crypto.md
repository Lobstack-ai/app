# Account sync crypto v1: formats

The byte-level contract for end-to-end encrypted account sync ("Lobstack everywhere", Phase 1). Every device on an account sees the same agents, conversations, approvals and Library, and lobstack.ai stores only ciphertext.

This page covers formats and the checks a device makes before it trusts anything the server hands it. The project spec (`2026-12-03-phase1-e2e-sync-spec.md`) has the rest: what syncs, server tables and routes, the client engine, and rollout.

- **Shared crypto:** `packages/core/src/sync/crypto.ts`, exported from `@harness/core`. It imports only `../relay/protocol` (strict base64url, canonical JSON, P-256 key import) and `./wordlist`. It uses WebCrypto only, so it runs in Node, browsers and Tauri webviews, and it uses no `BigInt` (the website builds for ES2017).
- **Vectors:** `packages/core/src/sync/sync-vectors.json`, made by `pnpm --filter @harness/core sync:vectors` (`packages/core/scripts/sync-vectors.ts`) and replayed by `src/sync/sync-vectors.test.ts`.

Where this page and `crypto.ts` disagree, `crypto.ts` and its vectors win.

## Copied verbatim to the website

Same rule as the relay (`relay-protocol.md` §9). These files go to the lobstack repo unchanged, under `src/lib/sync/`, next to the relay copy in `src/lib/relay/`. Imports are extensionless, so the copy compiles there as it is:

| App | Website |
|---|---|
| `packages/core/src/relay/protocol.ts` | `src/lib/relay/protocol.ts` (already there) |
| `packages/core/src/sync/crypto.ts` | `src/lib/sync/crypto.ts` |
| `packages/core/src/sync/wordlist.ts` | `src/lib/sync/wordlist.ts` |
| `packages/core/src/sync/sync-vectors.json` | `src/lib/sync/sync-vectors.json` |
| `packages/core/src/sync/sync-vectors.test.ts` | the website's vector test (imports adjusted) |

The website copy is PR W2. A test (`crypto.test.ts`, "the copy rule") fails if `crypto.ts` picks up any other import, or if it exports a way to unwrap without a signature or to seal a blob under a caller's key.

Any change that alters a vector is a wire change. Regenerate the vectors and copy all four files to the website in the same release. A change to `relay/protocol.ts` can alter these vectors too, so re-run `sync:vectors` whenever the relay vectors change.

## 1. Primitives and encodings

Everything from the relay (`relay-protocol.md` §1) holds: strict unpadded base64url, raw 87-character P-256 points, canonical JSON for everything signed, MACed or digested, and integer milliseconds.

| Thing | Format |
|---|---|
| Secret | 32 bytes, base64url, 43 characters. Epoch key `EK_e`, index key `IK`, cloud key `CK`, recovery key `RK`, blob keys and enrolment nonces are all secrets |
| Public keys | Imported as real P-256 points (`checkSyncPublicKeys`) wherever they are hashed or stored, never only matched by shape |
| Ids in AAD | Account, device, approval and decision ids must pass `isRelayId` (`^[A-Za-z0-9_-]{1,64}$`), so they never contain `|`. UUIDs pass |
| Sealed value | `v1.<nonce: 16 chars>.<ciphertext‖tag>`, AES-256-GCM, 12-byte nonce, 128-bit tag (the relay's format) |
| Wrap | `w1.<ephemeral public key: 87>.<nonce: 16>.<ciphertext‖tag>` |
| Signature | ECDSA P-256 / SHA-256, IEEE P1363 `r‖s`, base64url, 86 characters. Every signed object carries its own `v` tag (decision, wrap, keyring), so one kind of signature never verifies as another |
| HKDF | SHA-256, salt `lobstack-sync-v1` for every derivation |

Errors are `SyncError` with a `code`: `bad_input`, `bad_encoding`, `bad_key`, `open_failed`, `bad_padding`, `bad_body`, `bad_signature`, `bad_keyring`, `too_large`, `bad_words` (with `index`), `bad_checksum`. Nothing else is thrown. The yes-or-no checks (`verify*`, `is*`) return `false` instead.

## 2. Constants

| Constant | Value |
|---|---|
| `SYNC_PROTOCOL_VERSION` | `1` |
| `SYNC_HKDF_SALT` | `lobstack-sync-v1` |
| `SYNC_INFO_WRAP` | `lobstack-sync-v1/wrap` (info is `…/wrap|<ephemeral public>|<recipient public>`) |
| `SYNC_INFO_ITEM` | `lobstack-sync-v1/item` (info is `…/item|<kind>|<sid>`) |
| `SYNC_INFO_RECOVERY` | `lobstack-sync-v1/recovery` |
| `SYNC_INFO_BLOB` | `lobstack-sync-v1/blob` (info is `…/blob|<salt>`) |
| `SYNC_DECISION_TAG` | `lobstack-sync-v1/decision` |
| `SYNC_WRAP_SIG_TAG` | `lobstack-sync-v1/wrap-sig` |
| `SYNC_KEYRING_SIG_TAG` | `lobstack-sync-v1/keyring-sig` |
| `SYNC_ENROL_COMMIT_TAG` | `lobstack-sync-v1/enrol-commit` |
| `SYNC_CODE_TAG` | `lobstack-sync-v1/code` |
| `SYNC_ITEM_KINDS` | `workspace agent channel thread lease message run approval decision artifact memory routine trigger inbox_message keyring` |
| `SYNC_KEY_CLASSES` | `e2e`, `cloud` (Phase 1 refuses to write `cloud`) |
| `SYNC_WRAP_KINDS` | `epoch`, `cloud` |
| `SYNC_KEYRING_SID` | `keyring` |
| `SYNC_MAX_SEALED_CHARS` | 1,048,576. A bigger item becomes a blob (`sealItem` throws `too_large`) |
| `SYNC_ENROL_TTL_MS` | 15 minutes (`RELAY_PAIRING_TTL_MS`) |
| `RECOVERY_WARNING` | The line shown with the recovery words (§3.6) |

A v2 changes the salt, every info string, the tags and the `v1.`/`w1.` prefixes, and ships new vectors.

## 3. Formats

| Step | Definition | Function |
|---|---|---|
| Device keys | ECDH P-256 (opens wraps) and ECDSA P-256 (signs decisions, wraps and keyrings), fresh for each enrolment. A phone adds a **PayKey**, another ECDSA key | `generateSyncDeviceKeys`, `exportSyncDeviceKeys`, `importSyncDeviceKeys` |
| `devices.public_key` | `canonical {ecdh, sign, pay?}`, each a checked point | `syncPublicKeyJson`, `checkSyncPublicKeys` |
| Enrolment | §3.1 | `enrolCommit`, `verifyEnrolCommit`, `syncCode` |
| Wrap | §3.2 | `createSignedWrap`, `openSignedWrap`, `openEnrolmentWrap`, `verifyWrap`, `wrapAad`, `wrapKeyInfo`, `wrapStatement` |
| Keyring | §3.3 | `sealKeyring`, `openKeyring`, `checkKeyringSuccessor`, `keyringStatement`, `keyringEpoch`, `minAcceptableEpoch`, `parseSyncKeyring`, `isSyncKeyring`, `activeRosterDevice` |
| Item key | `HKDF(EK_e or CK, info "lobstack-sync-v1/item|<kind>|<sid>")`. Derived, never stored | `deriveItemKey`, `itemKeyInfo` |
| Item | The plaintext is `canonicalJson(body)`, padded (below) and sealed under the item key with AAD `item|<accountId>|<keyClass>|<kind>|<sid>|<version>|<epoch>`. `version` is `baseVersion + 1`. The call returns `{ct, size}`, where `size` is the padded length for the envelope. Opening needs exact padding and a canonical body. `sealItem` refuses `kind: keyring` (use `sealKeyring`) | `sealItem`, `openItem`, `itemAad` |
| Padding | Content, then `0x80`, then zeros, to the smallest bucket that fits content + 1: 256 B, 1, 2, 4, 8, 16, 32, 64 KiB, then multiples of 64 KiB. Any other shape is `bad_padding` | `syncPaddedSize`, `padPlaintext`, `unpadPlaintext` |
| Blinded id | `base64url(HMAC-SHA256(IK, "id|<kind>|<localId>"))[0..22]`. A decision blinds `<approvalId>|<decisionId>`; a lease blinds the thread id | `blindId` |
| Blinded group | The same HMAC over `"grp|<threadId>"` (or the agent id, for definitions) | `blindGroup` |
| Blob | §3.4 | `sealBlob`, `openBlob`, `openChunk`, `blobId`, `isSyncBlobRef`, `chunkAad`, `chunkNonce`, `blobKeyInfo`, `blobChunkCount` |
| Recovery | §3.5 and §3.6 | `newRecoveryKey`, `encodeRecoveryWords`, `decodeRecoveryWords`, `sealRecovery`, `openRecovery`, `recoveryAad` |
| Decision | §3.7 | `createSignedSyncDecision`, `signSyncDecision`, `verifySyncDecisionSignature`, `verifyPayProof`, `isSignedSyncDecision`, `acceptSyncDecision` |

### 3.1 Enrolment: commit, reveal, compare

Each side is a party: `{keys: {ecdh, sign, pay?}, kind, label, nonce}`. The nonce is 32 fresh random bytes. Three messages go through the server (routes in W4):

1. **Newcomer → server:** only `commit = SHA-256(canonical {keys, kind, label, nN, v: "lobstack-sync-v1/enrol-commit"})`. Every active device is told about it.
2. **Approver → server**, once it holds the commitment: its party, `{keys, kind, label, nA}`.
3. **Newcomer → server**, once it holds the approver's party: its party, `{keys, kind, label, nN}`. The approver checks it with `verifyEnrolCommit(commit, party)` and refuses on a mismatch.

Both screens then show `syncCode(approver, newcomer)`: the first 30 bits of `SHA-256(canonical {approver: {keys, kind, label, nA}, newcomer: {keys, kind, label, nN}, v: "lobstack-sync-v1/code"})` (the first four bytes, shifted right by 2), as six Crockford base32 characters, `XXX-XXX`.

The person confirms on the approver that the codes match. The approver then makes a signed wrap of the current `EK` for the newcomer, adds the newcomer (with the revealed kind and label) to the keyring, and writes the keyring signed.

**Why the commitment matters.** Without it, a server in the middle can try many keys on each side until the two codes collide, which takes about 2¹⁵ attempts per side for a 30-bit code. With it, the newcomer's keys and `nN` are fixed before anyone sees `nA`, and the server must send its fake approver to the newcomer before `nN` is revealed. Neither code is known while the server can still change its inputs, so it gets one guess with a 2⁻³⁰ chance per enrolment. Enrolment is also limited to 10 attempts an hour. All keys are imported as real curve points first, so junk bytes can't be ground. Kind and label are inside the code, so the server can't relabel the device either.

The newcomer's two checks: it opens its `EK` only with `openEnrolmentWrap(…, approverSignPublic)`, using the approver's sign key from step 2 of the exchange whose code the person confirmed; and it then opens the keyring and checks that the approver and the newcomer itself are both listed and active.

### 3.2 Wraps (always signed)

- **Address:** `{accountId, deviceId (recipient), kind: epoch|cloud, epoch, by (wrapping device)}`.
- **Ciphertext:** an ephemeral ECDH key with the recipient's ECDH key, then HKDF with info `lobstack-sync-v1/wrap|<ephemeral public>|<recipient public>`, then AES-GCM over `canonical {e, k, kind}`.
  - AAD is `wrap|<accountId>|<deviceId>|<kind>|<e>|<by>`.
  - On open, the body's `e` and `kind` must match the address.
- **`wrapSig`:** made by `by`'s sign key over `canonical {accountId, by, deviceId, e, kind, v: "lobstack-sync-v1/wrap-sig", wrap}`.
- **Opening.** There is no unsigned unwrap. A device opens a wrap only through one of two calls:
  - `openSignedWrap(me, wrap, wrapSig, address, roster)`. `by` must be active in the roster of the keyring this device last accepted, and `wrapSig` must verify against that roster entry. Rotations and cloud keys use this; a device reading back its own wrap is in the roster too.
  - `openEnrolmentWrap(me, wrap, wrapSig, address, approverSignPublic)`. This is for the newcomer, with the key pinned by the enrolment code. The first device uses it with its own sign key.

  Either call verifies the signature before it decrypts anything. A wrap the server made of its own key (a fake rotation) gives `bad_signature`.

### 3.3 The keyring (signed)

- **Body:** `{epochs: {"<e>": EK_e}, ik, roster: [{deviceId, kind, label, ecdh, sign, pay?, addedAt, addedBy, revokedAt?}]}`.
  - Exactly those fields, and device ids are unique.
  - `kind` is `desktop`, `phone`, `cloud` or `browser`.
  - A label is at most 256 characters.
- **Where it is stored:** the item `kind: keyring, sid: keyring`, with keyClass `e2e`, under its **newest** epoch's key. The sealed plaintext is `canonical {by, keyring, keyringSig}`.
- **`keyringSig`:** made by `by`'s sign key over `canonical {accountId, bodyDigest: SHA-256(canonical keyring), by, epoch, kind: "keyring", v: "lobstack-sync-v1/keyring-sig", version}`.

`openKeyring(ek, ct, {accountId, version, epoch}, prev)` checks, in order:

1. It opens under `ek` at that address and has the signed shape.
2. The address epoch is the keyring's newest, and `ek` is listed as that epoch's key. This is the key confirmation: a key the server made can't open the item, and a stale key isn't the newest.
3. `by` is active in the new roster, and `keyringSig` verifies against it.
4. When `prev` is given (the last keyring this device trusted), `by` was also active in `prev` with the same sign key, and `checkKeyringSuccessor(prev, next)` holds:
   - every earlier epoch key is unchanged, and `ik` is unchanged;
   - the newest epoch is the same (a roster-only update) or exactly one more, and that is the only epoch added;
   - every earlier roster entry is still there and unchanged. The one exception is that an active device may gain `revokedAt`. A revoked device stays revoked;
   - a new revocation comes with a new epoch.

**Rollback rules (for the engine, A3/A4).**
- The engine keeps the highest epoch it has trusted and refuses any keyring, wrap, recovery wrap or write with a lower epoch. `minAcceptableEpoch(keyring, highestSeen)` gives that floor.
- A device that restores with the recovery key has no earlier keyring to compare with. It must rotate to a new epoch at once (wrapping to every active device and the recovery key) and show the full roster, including when each device was added and revoked, so the person can revoke anything they don't recognise.
- The residual risk is in the project spec §1.

### 3.4 Blobs

- `sealBlob(data, {accountId, mediaType?})` makes the blob key and a 16-byte salt itself. No API seals with a key the caller supplies, so a key can never seal two blobs and repeat a nonce.
- The chunk key is `HKDF(blobKey, info "lobstack-sync-v1/blob|<salt>")`.
- Chunks are 1 MiB. The last one holds at most 1 MiB and is padded with `0x80` and zeros to a multiple of 64 KiB.
- Each chunk uses AES-GCM with nonce = `i` as 12 bytes big-endian and AAD `blob|<accountId>|<salt>|<i>|<n>`.
- The id is `SHA-256(chunk ciphertexts concatenated)`. It is addressed by ciphertext, so two copies of the same file get different ids.
- `sealBlob` returns the chunks and `blobRef = {id, key, salt, n, bytes, sha256Plain, mediaType?}`.
- `openBlob` checks the chunk count (truncation fails), the id, the length and the plaintext hash.

### 3.5 Recovery words

`RK` (32 bytes) plus `SHA-256(RK)[0]` gives 33 bytes, or 264 bits. These are split into 24 groups of 11 bits, most significant first, and each group indexes the BIP-39 English list. The result is exactly the BIP-39 24-word mnemonic of `RK`; the official BIP-39 vectors are part of the test vectors.

On input, case and whitespace don't matter, and each word may be shortened to any start of at least 4 letters (3-letter words must be typed in full).

**Recovery wrap:** `HKDF(RK, info "lobstack-sync-v1/recovery")` seals `canonical {e, ek, ik}` with AAD `recovery|<accountId>|<e>`. Older epoch keys are in the keyring, which `ek` opens.

### 3.6 Not a wallet seed

The words use the BIP-39 word list, and that's all they share with a crypto wallet. Their 256 bits are the recovery key itself; they never go through BIP-39's seed derivation. But a wallet would accept them, and a phishing page could ask for them. The app shows `RECOVERY_WARNING` beside them, word for word:

> These 24 words unlock your synced Lobstack data. They are not a crypto wallet seed: never type them into a wallet, an exchange or any website. Lobstack will never ask you for them.

### 3.7 Decisions

```json
{ "decision": { "v": "lobstack-sync-v1/decision", "accountId": "...", "approvalId": "...", "requestId": "...",
                "decision": "approve_once" | "deny", "reason": "plain text (optional, ≤ 1,000)",
                "cardDigest": "...", "deviceId": "...", "decisionId": "...", "issuedAt": 1790000300000 },
  "signature": "<86 chars, device sign key>",
  "payProof": "<86 chars, PayKey, optional>" }
```

`signature` and `payProof` sign the same bytes, `canonicalJson(decision)`. Any field that isn't listed makes the decision malformed.

`acceptSyncDecision({signed, accountId, keyring, sent, pending, seenDecisionIds, now})` keeps the relay's `acceptDecision` checks, in the same order. It returns `{ok: true, decision, device, payment}` or `{ok: false, reason}`:

| # | Check | Rejection |
|---|---|---|
| 0 | The keyring passed in is a valid keyring (a caller error otherwise) | `bad_keyring` |
| 1 | Well-formed | `malformed` |
| 2 | The device is in the keyring roster, and not revoked | `not_enrolled`, `revoked_device` |
| 3 | The signature verifies with that roster entry's `sign` key | `bad_signature` |
| 4 | The `decisionId` is new | `replayed` |
| 5 | The approval is still pending | `not_pending` |
| 6 | It names this account, the approval and the request | `wrong_approval` |
| 7 | (Relay: sealed for this phone.) Any roster device may answer, so check 2 covers it | — |
| 8 | `cardDigest` is exactly what the approval item carries | `digest_mismatch` |
| 9 | The window is still open | `expired` |
| 10 | `issuedAt` is at most 2 minutes ahead of now | `future_dated` |
| 11 | `issuedAt` is not before the approval (2 minutes' slack) | `before_window` |
| 12 | Approving a payment needs a roster `phone` with a `pay` key and a `payProof` that verifies against it. Another desktop, a browser or the cloud can never approve one in Phase 1 | `payment_needs_pay_key`; `bad_pay_proof` when a phone's proof fails |

A deny is accepted from any roster device.
