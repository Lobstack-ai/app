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

The website copy is PR W2. The tests in `crypto.test.ts` under "the copy rule" fail in these cases:
- `crypto.ts` picks up any other import. The check reads single-quoted, double-quoted, template, re-export and dynamic specifiers, and ignores comments.
- An unsigned unwrap or a caller-chosen blob key becomes public.
- `__vectors` is named anywhere other than the vectors script and tests.

**`__vectors`.** No public function takes a nonce, an ephemeral key, a blob key or a signature to reuse; each is made inside. The vectors need them pinned, so `crypto.ts` exports one frozen object, `__vectors`, with the pinned-input versions of `createSignedWrap`, `sealItem`, `sealKeyring` and `sealRecovery`. `sync/index.ts` lists its exports by name and leaves `__vectors` out, so nothing importing `@harness/core` can reach it. A test checks that list against `crypto.ts`. On the website, only the vector test may use it.

Any change that alters a vector is a wire change. Regenerate the vectors and copy all four files to the website in the same release. A change to `relay/protocol.ts` can alter these vectors too, so re-run `sync:vectors` whenever the relay vectors change.

## 1. Primitives and encodings

Everything from the relay (`relay-protocol.md` §1) holds: strict unpadded base64url, raw 87-character P-256 points, canonical JSON for everything signed, MACed or digested, and integer milliseconds.

| Thing | Format |
|---|---|
| Secret | 32 bytes, base64url, 43 characters. Epoch key `EK_e`, index key `IK`, cloud key `CK`, recovery key `RK`, blob keys and enrolment nonces are all secrets |
| Public keys | Imported as real P-256 points (`checkSyncPublicKeys`) wherever they are hashed or stored, never only matched by shape |
| Ids in AAD | Account, device, approval and decision ids must pass `isRelayId` (`^[A-Za-z0-9_-]{1,64}$`), so they never contain `|`. UUIDs pass. `recovery` is reserved and is never a device id |
| Sealed value | `v1.<nonce: 16 chars>.<ciphertext‖tag>`, AES-256-GCM, 12-byte nonce, 128-bit tag (the relay's format) |
| Wrap | `w1.<ephemeral public key: 87>.<nonce: 16>.<ciphertext‖tag>` |
| Signature | ECDSA P-256 / SHA-256, IEEE P1363 `r‖s`, base64url, 86 characters. Every signed object carries its own `v` tag (decision, wrap, keyring), so one kind of signature never verifies as another |
| HKDF | SHA-256, salt `lobstack-sync-v1` for every derivation |

**Errors.** Failures are thrown as `SyncError` with a `code`. Nothing else is ever thrown. The codes:
- `bad_input`, `bad_encoding`, `bad_key`
- `open_failed`, `bad_padding`, `bad_body`
- `bad_signature`, `bad_keyring`, `stale_epoch`
- `bad_code`, `session_used`
- `too_large`
- `bad_words` (with `index`), `bad_checksum`

The yes-or-no checks (`verify*`, `is*`, `detectKeyringFork`) return a value instead of throwing.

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
| `SYNC_RECOVERY_SIGNER` | `recovery`: the signer id of the account's recovery signing key |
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
| Enrolment | §3.1 | `startNewcomerEnrolment`, `startApproverEnrolment`, `acceptEnrolment`, `enrolmentRosterEntry`, `verifyEnrolTranscript`, `syncCode`, `normalizeSyncCode`, `enrolCommit`, `verifyEnrolCommit` |
| Wrap | §3.2 | `createSignedWrap`, `openSignedWrap`, `openEnrolmentWrap`, `openOwnWrap`, `verifyWrap`, `wrapAad`, `wrapKeyInfo`, `wrapStatement` |
| Keyring | §3.3 | `sealKeyring`, `openKeyring`, `checkKeyringSuccessor`, `detectKeyringFork`, `keyringChanges`, `keyringStatement`, `keyringEpoch`, `minAcceptableEpoch`, `parseSyncKeyring`, `isSyncKeyring`, `activeRosterDevice` |
| Item key | `HKDF(EK_e or CK, info "lobstack-sync-v1/item|<kind>|<sid>")`. Derived, never stored | `deriveItemKey`, `itemKeyInfo` |
| Item | The plaintext is `canonicalJson(body)`, padded (below) and sealed under the item key with AAD `item|<accountId>|<keyClass>|<kind>|<sid>|<version>|<epoch>`. `version` is `baseVersion + 1`. The call returns `{ct, size}`, where `size` is the padded length for the envelope. Opening needs exact padding and a canonical body. `sealItem` refuses `kind: keyring` (use `sealKeyring`) | `sealItem`, `openItem`, `itemAad` |
| Padding | Content, then `0x80`, then zeros, to the smallest bucket that fits content + 1: 256 B, 1, 2, 4, 8, 16, 32, 64 KiB, then multiples of 64 KiB. Any other shape is `bad_padding` | `syncPaddedSize`, `padPlaintext`, `unpadPlaintext` |
| Blinded id | `base64url(HMAC-SHA256(IK, "id|<kind>|<localId>"))[0..22]`. A decision blinds `<approvalId>|<decisionId>`; a lease blinds the thread id | `blindId` |
| Blinded group | The same HMAC over `"grp|<threadId>"` (or the agent id, for definitions) | `blindGroup` |
| Blob | §3.4 | `sealBlob`, `openBlob`, `openChunk`, `blobId`, `isSyncBlobRef`, `chunkAad`, `chunkNonce`, `blobKeyInfo`, `blobChunkCount` |
| Recovery | §3.5 and §3.6 | `newRecoveryKey`, `encodeRecoveryWords`, `decodeRecoveryWords`, `generateRecoverySigner`, `sealRecovery`, `openRecovery`, `acceptRecovery`, `planRecoveryRotation`, `recoveryAad` |
| Decision | §3.7 | `createSignedSyncDecision`, `signSyncDecision`, `verifySyncDecisionSignature`, `verifyPayProof`, `isSignedSyncDecision`, `acceptSyncDecision` |

**`IK` never rotates.** Only a full re-encrypt changes it, because changing it changes every `sid`. So a revoked device can still blind ids it knows and follow those items in the feed: when they change, how big they are, which group they're in. That is metadata only, never content, and we accept it.

### 3.1 Enrolment: commit, reveal, both people confirm

**What each side holds.** Each side is a party: `{deviceId, keys: {ecdh, sign, pay?}, kind, label, nonce}`. The nonce is 32 random bytes that the enrolment session makes itself and uses once. Three messages go through the server (routes in W4):

1. **Newcomer → server:** `startNewcomerEnrolment(accountId, self)` makes `nN` and returns only `commit = SHA-256(canonical {accountId, deviceId, keys, kind, label, nN, v: "lobstack-sync-v1/enrol-commit"})`. Every active device is told about it.
2. **Approver → server:** `startApproverEnrolment(accountId, self, commit)` makes `nA` and returns its party.
3. **Newcomer → server:** `receiveApprover(party)` returns the newcomer's reveal and the code. The approver's `receiveReveal(reveal)` checks the reveal against the commitment (`bad_code` on a mismatch) and returns the code.

**The code.** `syncCode` is the first 30 bits of `SHA-256(canonical {accountId, approver: {deviceId, keys, kind, label, nA}, newcomer: {deviceId, keys, kind, label, nN}, v: "lobstack-sync-v1/code"})` (the first four bytes, shifted right by 2), shown as six Crockford base32 characters, `XXX-XXX`. Every key is imported as a real point first.

**Both people confirm.** Each screen shows the code, and the person taps "codes match" on **each** device. Each session's `confirm(code)` returns the transcript `{accountId, approver, newcomer, confirmedCode}`.
- **The approver** builds the newcomer's roster entry from the transcript (`enrolmentRosterEntry`, which uses the revealed kind and label). It wraps the current `EK` to the newcomer, signed with its own key, and writes the keyring, signed.
- **The newcomer opens nothing until its person has confirmed.** `acceptEnrolment(me, transcript, {wrap, wrapSig, keyringCt, keyringAddress})` checks, in order:
  - it recomputes the code from the transcript and requires it to equal the confirmed code;
  - it opens the wrap only if the signature verifies with the **approver's sign key from the transcript** (`openEnrolmentWrap` takes the transcript, never a loose key);
  - it opens the keyring and requires it to be signed by that same key (not just that device id), with the approver active;
  - it requires this device to be listed, active, with exactly its own keys, kind and label.

  A server that plays an approver of its own to the newcomer produces a code that no real device of the person shows, so the person never confirms and nothing opens.

**One shot.** Each session step runs once. A second `receiveApprover`, `receiveReveal` or `confirm` gives `session_used`. A wrong code burns the session (`bad_code`). Retrying means a new enrolment, with new nonces and a new commitment. Never build parties with nonces of your own: `syncCode` and `enrolCommit` are exported to verify and display, but the sessions are the way to make nonces.

**What the server can achieve.** Without the commitment, a server in the middle could try many keys on each side until the two codes collided: about 2¹⁵ tries per side for a 30-bit code. With it, the newcomer's keys and `nN` are fixed before anyone sees `nA`, and the server must send its fake approver to the newcomer before `nN` is revealed. No code is known while the server can still change its inputs. So each enrolment that a person confirms gives the server one guess, with a 2⁻³⁰ chance. That is the bound. Rate limits only slow the attempts down.

### 3.2 Wraps (always signed)

**The format.**
- **Address:** `{accountId, deviceId (recipient), kind: epoch|cloud, epoch, by (signer: a device id or "recovery")}`.
- **Key and ciphertext:** an ephemeral ECDH key with the recipient's key gives a shared secret. HKDF with info `lobstack-sync-v1/wrap|<ephemeral public>|<recipient public>` turns it into the key for AES-GCM over `canonical {e, k, kind}`.
- **AAD:** `wrap|<accountId>|<deviceId>|<kind>|<e>|<by>`. On open, the body's `e` and `kind` must match the address.
- **`wrapSig`:** the signer's signature over `canonical {accountId, by, deviceId, e, kind, v: "lobstack-sync-v1/wrap-sig", wrap}`.

**Opening.** There is no unsigned unwrap. Every opener checks the signature before it decrypts anything:

| Function | Who it's for | Signer must be |
|---|---|---|
| `openSignedWrap(me, wrap, wrapSig, address, trusted, minEpoch)` | Rotations, cloud keys, a restore's wraps | The epoch must be at least `minEpoch` (else `stale_epoch`). `by` must be active in `trusted`, the keyring this device last accepted, or be `recovery`, which then verifies with `trusted.recovery` |
| `openEnrolmentWrap(me, wrap, wrapSig, {kind, epoch}, transcript)` | The newcomer | The approver in a confirmed transcript |
| `openOwnWrap(me, wrap, wrapSig, address)` | A device reading back its own wrap, e.g. the first device | This device (`by` = `deviceId` = this device) |

### 3.3 The keyring (signed)

**The format.**
- **Body:** `{epochs: {"<e>": EK_e}, ik, recovery, roster: [{deviceId, kind, label, ecdh, sign, pay?, addedAt, addedBy, revokedAt?}]}`.
  - `recovery` is the public half of the recovery signing key (§3.5).
  - Exactly those fields, and device ids are unique.
  - `kind` is `desktop`, `phone`, `cloud` or `browser`.
  - A label is at most 256 characters.
- **Where it is stored:** the item `kind: keyring, sid: keyring`, with keyClass `e2e`, under its newest epoch's key. The sealed plaintext is `canonical {by, keyring, keyringSig}`.
- **`keyringSig`:** the signer's signature over `canonical {accountId, bodyDigest: SHA-256(canonical keyring), by, epoch, kind: "keyring", v: "lobstack-sync-v1/keyring-sig", version}`.

**Opening.** `openKeyring(ek, ct, address, prev)` returns `{keyring, by, signerSign, recovered}`. `prev` is required: pass the last keyring this device trusted, or an explicit `null` the first time. It checks, in order:
1. It opens under `ek` at that address and has the signed shape.
2. The address epoch is the keyring's newest, and `ek` is listed as that epoch's key.
3. `by` is active in it (or is `recovery`), and `keyringSig` verifies.
4. With `prev`:
   - `prev` trusted the same signer with the same key (an active device, or `prev.recovery`);
   - `checkKeyringSuccessor(prev, next, by)` holds.

A `null` open has no anchor: it is only as good as the key that opened it. The newcomer uses `acceptEnrolment` and a restoring device uses `acceptRecovery`; both pin the signer. Nothing else should trust a `null` open.

**`checkKeyringSuccessor(prev, next, by)`.** For every signer:
- every earlier epoch key, `ik` and `recovery` are unchanged;
- the newest epoch is the same (a roster-only update) or exactly one more, and that is the only epoch added;
- every earlier roster entry is unchanged, except that an active device may gain `revokedAt`. A revoked device stays revoked;
- a new revocation comes with a new epoch.

Beyond that, it depends on the signer:
- **A device:** it is active before and after, and every new entry names it as `addedBy`.
- **`recovery`:** the epoch goes up by one, and exactly one active device is added, with `addedBy: "recovery"`.

**Not refused: one device revoking all the others.** That is what a person does after losing their other devices. A cap wouldn't stop a hostile signer either, since it could revoke one device per step. Forks are caught another way.

**Forks.** A revoked device still knows the old epoch keys and signed while it was active. Together with the server, it can show a device that was offline during its revocation a different successor; for example, one in which it revokes the device that revoked it. Taken alone, that successor is valid.
- `detectKeyringFork(known, seen)` reports `{fork: true, reason}` when a keyring at the same or a newer epoch can't be a later state of the one this device trusts: an epoch key, `ik` or `recovery` differs, a known device is missing or changed, or a revoked device is active again.
- The engine (A3/A4) checks every keyring it sees in the feed with it. On a fork it stops syncing and alarms.
- `keyringChanges(prev, next, by)` lists who added, recovered, revoked and rotated. The app shows every revocation as a notice ("MacBook revoked iPhone") so that a hostile revocation is seen.

**Rollback.** The engine keeps the highest epoch it has trusted. It passes that floor (`minAcceptableEpoch(keyring, highestSeen)`) to `openSignedWrap` and refuses older keyrings and writes.

### 3.4 Blobs

- `sealBlob(data, {accountId, mediaType?})` makes the blob key and a 16-byte salt itself. No public API seals with a key the caller supplies, so a key can never seal two blobs and repeat a nonce.
- The chunk key is `HKDF(blobKey, info "lobstack-sync-v1/blob|<salt>")`.
- Chunks are 1 MiB. The last one holds at most 1 MiB and is padded with `0x80` and zeros to a multiple of 64 KiB.
- Each chunk uses AES-GCM with nonce = `i` as 12 bytes big-endian and AAD `blob|<accountId>|<salt>|<i>|<n>`.
- The id is `SHA-256(chunk ciphertexts concatenated)`. It is addressed by ciphertext, so two copies of the same file get different ids.
- `sealBlob` returns the chunks and `blobRef = {id, key, salt, n, bytes, sha256Plain, mediaType?}`.
- `openBlob` checks the chunk count (truncation fails), the id, the length and the plaintext hash.

### 3.5 Recovery

**Words.** `RK` (32 bytes) plus `SHA-256(RK)[0]` gives 33 bytes, or 264 bits. These are split into 24 groups of 11 bits, most significant first, and each group indexes the BIP-39 English list. The result is exactly the BIP-39 24-word mnemonic of `RK`; the official BIP-39 vectors are part of the test vectors. On input, case and whitespace don't matter, and each word may be shortened to any start of at least 4 letters (3-letter words must be typed in full).

**Recovery signing key.** The first device also makes a recovery signing key pair (`generateRecoverySigner`). Its public half is the keyring's `recovery` field. Its private half (`rsk`, a JWK) is kept only inside the recovery wrap. It lets a restored device be accepted by the devices that already exist.

**Recovery wrap.** `HKDF(RK, info "lobstack-sync-v1/recovery")` seals `canonical {e, ek, ik, rsk}` with AAD `recovery|<accountId>|<e>`. It is rewritten at every rotation. Older epoch keys are in the keyring, which `ek` opens.

**Restore, step by step:**
1. `acceptRecovery(RK, recoveryWrap, keyringCt, keyringAddress)` opens the wrap, opens the keyring at that epoch, and checks that its `recovery` key is the one inside the wrap and that its `ik` matches.
2. `planRecoveryRotation(keyring, {self, keep, newEk, now})` builds the next keyring: a new epoch, this device added with `addedBy: "recovery"`, and every active device **not** ticked in `keep` revoked. The app shows the whole roster, with added and revoked dates, and ticks nothing by default.
3. The device seals that keyring signed as `recovery` (`sealKeyring(next, addr, {deviceId: "recovery", sign: recoverySigner})`). It wraps `newEk`, signed as `recovery`, to the returned `wrapTo` (the ticked devices only) and to itself, and writes a new recovery wrap.
4. Existing devices accept it through `openKeyring(…, prev)`: the signer is `recovery` with `prev.recovery`, and the restore successor rule holds. They take `newEk` through `openSignedWrap(…, trusted = prev, …)`, which verifies against `prev.recovery`. They show "New device added with your recovery key", with Revoke (`keyringChanges` returns `{type: "recovered"}`).

**What this doesn't close.** A server can replay an old recovery wrap together with its old keyring, and the restoring device can't tell; it has nothing earlier to compare with. Two things limit the damage:
- A device revoked after that old keyring shows up there as active. It gets the new key **only if the person ticks it**, and nothing is ticked by default.
- Existing devices that saw the later keyring hold an epoch key the replay lacks, so `detectKeyringFork` alarms when they see the restore's keyring.

The project spec §1 states this limit.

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
