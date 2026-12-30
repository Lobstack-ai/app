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

**`__vectors`.** No public function takes a nonce, an ephemeral key, a blob key or a signature to reuse; each is made inside. The vectors need them pinned, so `crypto.ts` exports one frozen object, `__vectors`, with the pinned-input versions of `createSignedWrap`, `sealItem`, `sealKeyring` and `sealRecoveryEnvelope`. `sync/index.ts` lists its exports by name and leaves `__vectors` out, so nothing importing `@harness/core` can reach it. A test checks that list against `crypto.ts`. On the website, only the vector test may use it.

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
| `SYNC_RECOVERY_SIGNER` | `recovery`: the account's recovery identity. As a signer (`by`) it is the recovery signing key; as a wrap recipient (`deviceId`) it is the recovery ECDH key |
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
| Recovery | §3.5 and §3.6 | `newRecoverySetup`, `openRecoveryEnvelope`, `createRecoveryWrap`, `recoveryWrapAddress`, `acceptRecovery`, `planRecoveryRotation`, `acceptRestore`, `planRotation`, `needsNewRecoveryWords`, `recoveryEnvelopeAad`, `newRecoveryKey`, `encodeRecoveryWords`, `decodeRecoveryWords` |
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
- **Address:** `{accountId, deviceId (recipient: a device id, or "recovery" for a recovery wrap), kind: epoch|cloud, epoch, by (signer: a device id, or "recovery" for a restore's wraps)}`.
- **Key and ciphertext:** an ephemeral ECDH key with the recipient's key gives a shared secret. HKDF with info `lobstack-sync-v1/wrap|<ephemeral public>|<recipient public>` turns it into the key for AES-GCM over `canonical {e, k, kind}`.
- **AAD:** `wrap|<accountId>|<deviceId>|<kind>|<e>|<by>`. On open, the body's `e` and `kind` must match the address.
- **`wrapSig`:** the signer's signature over `canonical {accountId, by, deviceId, e, kind, v: "lobstack-sync-v1/wrap-sig", wrap}`.

**Opening.** There is no unsigned unwrap. Every opener checks the signature before it decrypts anything:

| Function | Who it's for | Signer must be |
|---|---|---|
| `openSignedWrap(me, wrap, wrapSig, address, trusted, minEpoch)` | Rotations and cloud keys | The epoch must be at least `minEpoch` (else `stale_epoch`). `by` must be a device active in `trusted`, the keyring this device last accepted. A wrap signed by `recovery` is **refused** here (`bad_signature`), whatever keyring is passed |
| `acceptRestore(me, {wrap, wrapSig, address, keyringCt, keyringAddress}, prev, minEpoch)` | An existing device taking a restore | `recovery`, verified with `prev.recovery`. The wrap must be addressed to this device as `prev` lists it, and the key it carries must open the restore keyring at the same epoch, which must be a recovery-signed valid successor of `prev`. The key is returned only after all of that |
| `openEnrolmentWrap(me, wrap, wrapSig, {kind, epoch}, transcript)` | The newcomer | The approver in a confirmed transcript |
| `openOwnWrap(me, wrap, wrapSig, address, minEpoch)` | A device reading back its own wrap, e.g. the first device | This device (`by` = `deviceId` = this device), at least `minEpoch` |

The recovery wrap (recipient `recovery`) is opened only inside `acceptRecovery`, with the recovery ECDH key from the envelope (§3.5).

### 3.3 The keyring (signed)

**The format.**
- **Body:** `{epochs: {"<e>": EK_e}, ik, recovery, recoveryEcdh, recoveryBy, roster: [{deviceId, kind, label, ecdh, sign, pay?, addedAt, addedBy, revokedAt?}]}`.
  - `recoveryBy` names who last held the recovery key in memory, and so could have kept it. It is either an **active** roster device (the first device, at setup, or whichever device made the current words) or `"recovery"`, right after a restore.
  - `recovery` and `recoveryEcdh` are the public halves of the recovery signing and ECDH keys (§3.5).
  - Epochs run 1, 2, 3, … with none missing.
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
- every earlier epoch key and `ik` are unchanged;
- `recovery` and `recoveryEcdh` are unchanged, except when the person makes new recovery words. Then a **device-signed** successor that also **rotates** the epoch replaces **both** together and sets `recoveryBy` to **itself**, and `keyringChanges` reports `{type: "recoveryReplaced", by, recoveryBy}` for a notice;
- otherwise `recoveryBy` stays the same (a restore sets it to `"recovery"`);
- **revoking the `recoveryBy` device requires new recovery words in the same successor.** That device held the words, so it could have kept them, and every later epoch is wrapped to them. Without this rule it would read every future epoch after its revocation and could forge a restore. A restore is exempt, because it forces new words next;
- **after a restore** (`recoveryBy: "recovery"`) the next successor must make new words;
- the newest epoch is the same (a roster-only update) or exactly one more, and that is the only epoch added;
- every earlier roster entry is unchanged, except that an active device may gain `revokedAt`. A revoked device stays revoked;
- a new revocation comes with a new epoch.

Beyond that, it depends on the signer:
- **A device:** it is active before and after, and every new entry names it as `addedBy`.
- **`recovery`:** the epoch goes up by one, exactly one active device is added, with `addedBy: "recovery"`, the recovery keys stay the same, and `recoveryBy` becomes `"recovery"`.

Why a restore doesn't make the new words itself: it is signed by the old recovery key. A device that later sees it with no earlier keyring (a later restore, an enrolment) has to verify it from the keyring alone, so the signing key listed in it must be the one that signed. So the restoring device writes the new words in the very next keyring, straight away.

**Choosing the rule.** One `recoveryBy` (the single device that could hold the current words) is enough because the words change whenever a second device might have seen them. Each of these replaces the words and resets `recoveryBy`:
- making new words;
- revoking the holder;
- the first keyring after a restore.

Two devices never hold the same live words.

**Not refused: one device revoking all the others.** That is what a person does after losing their other devices. A cap wouldn't stop a hostile signer either, since it could revoke one device per step. Forks are caught another way.

**Forks.** A revoked device still knows the old epoch keys and signed while it was active. Together with the server, it can show a device that was offline during its revocation a different successor; for example, one in which it revokes the device that revoked it. Taken alone, that successor is valid.
- `detectKeyringFork(known, seen)` reports `{fork: true, reason}` when the two can't both be true, whichever is newer:
  - any epoch they share has a different key (so a restore built on a recovery wrap replayed from any number of epochs back is caught);
  - `ik` differs, or the recovery keys differ at the same newest epoch;
  - when `seen` is at the same or a newer epoch, a known device is missing or changed, or a revoked device is active again. An older `seen` skips this roster comparison, because devices were added since.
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

**No device keeps the recovery key.** `RK` exists only on paper, and in memory for a moment during setup and during a restore. Recovery is asymmetric:
- **Setup.** `newRecoverySetup(accountId)` makes `RK`, a recovery **signing** key pair and a recovery **ECDH** key pair. It returns:
  - `recoveryKey`, shown once as 24 words and then forgotten;
  - the **static envelope**: `canonical {recoveryEcdh, rsk}` (both private keys, as JWKs) sealed under `HKDF(RK, info "lobstack-sync-v1/recovery")` with AAD `recovery|<accountId>`;
  - the two public keys, which go in the keyring as `recovery` and `recoveryEcdh`.

  No private key leaves the call except inside the envelope. The envelope is written once and replaced only when the person makes new recovery words.
- **Per-epoch recovery wraps.** At every rotation, and at setup, the device that writes the new epoch also writes `createRecoveryWrap(signKey, ek, keyring, {accountId, epoch, by})`. This is an ordinary signed wrap of the epoch key to `keyring.recoveryEcdh`, at address `{accountId, deviceId: "recovery", kind: "epoch", epoch, by: <that device>}`. Only someone with `RK` can open it.
  - It carries `{e, k, kind}` like every wrap. `ik` isn't in it: it's in the keyring, which the epoch key opens.
  - Enrolment doesn't change the epoch key, so it doesn't need a new recovery wrap.

**Restore on a fresh device.** On a fresh device only the recovery key is trusted. `acceptRecovery(RK, envelope, {wrap, wrapSig, epoch, by}, keyringCt, keyringAddress)` checks, in order:
1. `RK` opens the envelope (AEAD under `HKDF(RK)`). That makes the recovery signing and ECDH keys, and so their public halves, authentic.
2. The recovery ECDH key decrypts the latest recovery wrap, giving a candidate epoch key. Nothing is returned yet.
3. That key opens the keyring at the wrap's epoch (`openKeyring`, `prev = null`). The keyring must list the key as its newest, be signed by a device active in it, and carry exactly the envelope's `recovery` and `recoveryEcdh`.
4. The recovery wrap's signature verifies against a device active in that keyring.

What this can't establish on its own: that the keyring and the wrap are the *latest* ones. A server, together with a device revoked since, can serve an older recovery wrap with its older keyring. It can also serve a keyring that the revoked device signed while it still held that epoch's key. The rest of the flow limits the damage:
5. `planRecoveryRotation(keyring, {self, keep, newEk, now})` builds the restore keyring: a new epoch, this device added with `addedBy: "recovery"`, every active device **not** ticked in `keep` revoked, and `recoveryBy: "recovery"`.
   - The app shows the whole roster, with added and revoked dates, and ticks nothing by default.
   - **The listed devices can't be verified.** The keyring could be one that a since-revoked device signed and the server served, or an entirely forged roster built from the public recovery keys. Names, kinds and dates can all be forged.
   - The UI must say so ("We can't confirm these devices. Tick only devices you have with you and can check."). The person should tick only devices they physically hold and can confirm.
6. The device seals that keyring signed as `recovery` (`sealKeyring(next, addr, {deviceId: "recovery", sign: rec.recoverySigner})`). It wraps `newEk`, signed as `recovery`, to `wrapTo` (the ticked devices only) and to itself. It writes no recovery wrap for this epoch, because the old words are being retired.
7. **Straight away, it makes new recovery words.** `newRecoverySetup` shows the new words, and `planRotation(next, {by: self, newEk, now, newRecovery})` builds the next keyring, signed by this device: a new epoch, the new keys, and `recoveryBy` = this device. The device wraps the new epoch key to the ticked devices and to the new `recoveryEcdh`, and uploads the new envelope in the same `POST /epochs`. Then it forgets every recovery private key and both sets of words.
8. Existing devices take the restore through `acceptRestore(me, …, prev, minEpoch)` (§3.2), then the new-words keyring through `openKeyring(…, prev = restore keyring)`. They show "New device added with your recovery key", with Revoke (`keyringChanges` returns `{type: "recovered"}`). A restore built on a replayed or forged keyring fails the successor check against their `prev`, and `detectKeyringFork` alarms on it.

**New recovery words.** A device runs `newRecoverySetup` again and writes a device-signed keyring (`planRotation` with `newRecovery`) that rotates the epoch, replaces `recovery` and `recoveryEcdh` together, and sets `recoveryBy` to itself. From that epoch on, every recovery wrap goes to the new ECDH key, so the old words can't open future epochs. And because every device's `prev.recovery` has changed, a restore signed with the old key is refused. The server replaces the envelope at the same time. Every device shows the "recovery words replaced" notice.

**Revoking the device that set the words.** When the device being revoked is `recoveryBy`, revoking it **includes making new recovery words**. `needsNewRecoveryWords(keyring, [deviceId])` tells the UI this before the person confirms. The Revoke flow then shows the new words as part of revoking, and the person must write them down before the revocation is written. `planRotation` refuses that revocation without `newRecovery`. Revoking any other device needs no new words.

**What this doesn't close.** Described in project spec §1. On a fresh device, a server with a since-revoked device can present an older keyring, or a forged one built from the public recovery keys. The restoring device can't verify the roster it shows. Nothing is ticked by default, the UI says the list can't be confirmed, a device gets the new key only if ticked, and current devices flag the result as a fork.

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

## 4. Integration rules for the engine (A3/A4)

- **Enrolment uses the sessions.** Use `startNewcomerEnrolment` and `startApproverEnrolment`, never `syncCode`/`enrolCommit` with nonces of your own. The newcomer calls `acceptEnrolment` only after **its own** person has tapped "codes match" (`session.confirm`). Before that it opens nothing and stores nothing it was sent.
- **Wraps.** Pass the highest epoch you have trusted (`minAcceptableEpoch`) to every opener. Route a wrap signed by `recovery` to `acceptRestore`, never to `openSignedWrap`.
- **Keyrings.** Open every keyring with the last trusted one as `prev`. Run `detectKeyringFork` on every keyring you see, including older ones. On a fork, stop syncing and alarm. Show every `keyringChanges` entry as a notice.
- **Rotations.** Build every rotation with `planRotation`, and write a recovery wrap for the new epoch (`createRecoveryWrap`) alongside the wraps to the remaining devices.
- **Revoke.** Call `needsNewRecoveryWords` first. When it's true, the Revoke flow shows new recovery words (`newRecoverySetup`) and passes them as `newRecovery`, and the person confirms the words before the revocation is written.
- **Restore.** The restore UI says the listed devices can't be verified and ticks nothing. The restore keyring is followed at once by the new-words keyring (§3.5 step 7).
- **Recovery key.** Never store `RK`, `rsk` or the recovery ECDH private key. They live only in the paper words and the envelope.

## 5. Server storage

`recoveryBy` lives inside the sealed keyring, so it needs no server change.

**Open: keyring history.** The successor checks need every keyring version, in order. The server stores only the latest item, so a device that was offline across two keyring writes can't check the chain. A restore always writes two keyrings back to back (the restore, then the new words), so this will happen. The site has to keep the keyring's versions. The proposal is `account_keyring_versions` (`user_id`, `version` pk, `epoch`, `ct`, `size`, `written_by`, `written_at`), written alongside every `keyring` put, with `GET /sync/keyring?since=<version>` (project spec §4.1). The engine then opens each version in order with `prev`.


- **`account_recovery`:** one row per account holding the **static envelope**. It is written at `POST /enable` and replaced only when the person makes new recovery words (in the same request as the rotating keyring).
- **`account_recovery_wraps`:** one row per account and epoch, written at every rotation by the rotating device: the per-epoch recovery wrap, its signature, and the device that wrote it. `GET /recovery` returns the envelope with the latest recovery wrap. The client fetches the keyring as usual.
- The server can't check either. A bad envelope or wrap only breaks restore, which the server could do anyway by withholding them.
