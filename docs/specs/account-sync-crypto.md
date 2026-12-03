# Account sync crypto v1: formats

The byte-level contract for end-to-end encrypted account sync ("Lobstack everywhere", Phase 1). Every device on an account sees the same agents, conversations, approvals and Library, and lobstack.ai stores only ciphertext.

This page covers the formats only. The project spec (`2026-12-03-phase1-e2e-sync-spec.md`) has the rest: threat model, key lifecycle (first device, enrolment, revocation), what syncs, server tables and routes, the client engine, and rollout.

- **Shared crypto:** `packages/core/src/sync/crypto.ts`, exported from `@harness/core`. It imports only `../relay/protocol` (strict base64url, canonical JSON, P-256 key import) and `./wordlist`. It uses WebCrypto only, so it runs in Node, browsers and Tauri webviews, and it uses no `BigInt` (the website builds for ES2017).
- **Vectors:** `packages/core/src/sync/sync-vectors.json`, made by `pnpm --filter @harness/core sync:vectors` (`packages/core/scripts/sync-vectors.ts`) and replayed by `src/sync/sync-vectors.test.ts`.

Where this page and `crypto.ts` disagree, `crypto.ts` and its vectors win.

## Copied verbatim to the website

Same rule as the relay (`relay-protocol.md` §9). These files are copied to the lobstack repo unchanged, under `src/lib/sync/`, beside the relay copy in `src/lib/relay/`. Imports are extensionless so the copy compiles there as it is:

| App | Website |
|---|---|
| `packages/core/src/relay/protocol.ts` | `src/lib/relay/protocol.ts` (already there) |
| `packages/core/src/sync/crypto.ts` | `src/lib/sync/crypto.ts` |
| `packages/core/src/sync/wordlist.ts` | `src/lib/sync/wordlist.ts` |
| `packages/core/src/sync/sync-vectors.json` | `src/lib/sync/sync-vectors.json` |
| `packages/core/src/sync/sync-vectors.test.ts` | the website's vector test (imports adjusted) |

The website copy is PR W2. A test (`crypto.test.ts`, "the copy rule") fails if `crypto.ts` picks up any other import.

Any change that alters a vector is a wire change. Regenerate the vectors and copy all four files to the website in the same release. Changing `relay/protocol.ts` can change these vectors too, so re-run `sync:vectors` whenever the relay vectors change.

## 1. Primitives and encodings

Everything from the relay (`relay-protocol.md` §1) holds: unpadded strict base64url, raw 87-character P-256 points, canonical JSON for everything signed, MACed or digested, and integer milliseconds.

| Thing | Format |
|---|---|
| Secret | 32 bytes, base64url, 43 characters. Epoch key `EK_e`, index key `IK`, cloud key `CK`, recovery key `RK` and blob keys are all secrets |
| Ids in AAD | Account, device, approval and decision ids must pass `isRelayId` (`^[A-Za-z0-9_-]{1,64}$`), so they never contain `|`. UUIDs pass |
| Sealed value | `v1.<nonce: 16 chars>.<ciphertext‖tag>`, AES-256-GCM, 12-byte nonce, 128-bit tag (the relay's format) |
| Wrap | `w1.<ephemeral public key: 87>.<nonce: 16>.<ciphertext‖tag>` |
| Signature | ECDSA P-256 / SHA-256, IEEE P1363 `r‖s`, base64url, 86 characters |
| HKDF | SHA-256, salt `lobstack-sync-v1` for every derivation |

Errors are `SyncError` with a `code`: `bad_input`, `bad_encoding`, `bad_key`, `open_failed`, `bad_padding`, `bad_body`, `too_large`, `bad_words` (with `index`), `bad_checksum`. Nothing else is thrown. The yes-or-no checks (`verify*`, `is*`) return `false` instead.

## 2. Constants

| Constant | Value |
|---|---|
| `SYNC_PROTOCOL_VERSION` | `1` |
| `SYNC_HKDF_SALT` | `lobstack-sync-v1` |
| `SYNC_INFO_WRAP` | `lobstack-sync-v1/wrap` |
| `SYNC_INFO_ITEM` | `lobstack-sync-v1/item` (info is `lobstack-sync-v1/item|<kind>|<sid>`) |
| `SYNC_INFO_RECOVERY` | `lobstack-sync-v1/recovery` |
| `SYNC_DECISION_TAG` | `lobstack-sync-v1/decision` |
| `SYNC_CODE_TAG` | `lobstack-sync-v1/code` |
| `SYNC_ITEM_KINDS` | `workspace agent channel thread lease message run approval decision artifact memory routine trigger inbox_message keyring` |
| `SYNC_KEY_CLASSES` | `e2e`, `cloud` (Phase 1 refuses to write `cloud`) |
| `SYNC_WRAP_KINDS` | `epoch`, `cloud` |
| `SYNC_KEYRING_SID` | `keyring` |
| `SYNC_MAX_SEALED_CHARS` | 1,048,576. A bigger item becomes a blob (`sealItem` throws `too_large`) |
| `SYNC_ENROL_TTL_MS` | 15 minutes (`RELAY_PAIRING_TTL_MS`) |

A v2 changes the salt, every info string, the tags and the `v1.`/`w1.` prefixes, and ships new vectors.

## 3. Formats

| Step | Definition | Function |
|---|---|---|
| Device keys | ECDH P-256 (opens wraps) and ECDSA P-256 (signs decisions and wraps), fresh for each enrolment. A phone adds a **PayKey**, another ECDSA key | `generateSyncDeviceKeys`, `exportSyncDeviceKeys`, `importSyncDeviceKeys` |
| `devices.public_key` | `canonical {ecdh, sign, pay?}` | `syncPublicKeyJson`, `isSyncDevicePublicKeys` |
| Wrap | Ephemeral ECDH with the device's ECDH key → HKDF info `lobstack-sync-v1/wrap` → AES-GCM over `canonical {e, k, kind}`. AAD `wrap|<accountId>|<deviceId>|<kind>|<e>`. On open, the body's `e` and `kind` must match the address | `wrapKey`, `unwrapKey`, `wrapAad` |
| `wrapSig` | The wrapping device's ECDSA signature over `canonical {by, deviceId, e, kind, wrap}` | `signWrap`, `verifyWrap` |
| Item key | `HKDF(EK_e or CK, info "lobstack-sync-v1/item|<kind>|<sid>")`. Derived, never stored | `deriveItemKey`, `itemKeyInfo` |
| Item | Plaintext is `canonicalJson(body)` padded (below), sealed under the item key with AAD `item|<accountId>|<keyClass>|<kind>|<sid>|<version>|<epoch>`. `version` is `baseVersion + 1`. Returns `{ct, size}`, where `size` is the padded length for the envelope. Opening requires the padding to be exact and the body to be canonical JSON | `sealItem`, `openItem`, `itemAad` |
| Padding | Content, then `0x80`, then zeros, to the smallest bucket that fits content + 1: 256 B, 1, 2, 4, 8, 16, 32, 64 KiB, then multiples of 64 KiB. Any other shape is `bad_padding` | `syncPaddedSize`, `padPlaintext`, `unpadPlaintext` |
| Blinded id | `base64url(HMAC-SHA256(IK, "id|<kind>|<localId>"))[0..22]`. A decision blinds `<approvalId>|<decisionId>`; a lease blinds the thread id | `blindId` |
| Blinded group | The same over `"grp|<threadId>"` (or the agent id, for definitions) | `blindGroup` |
| Blob chunk | 1 MiB chunks; the last is at most 1 MiB, padded with `0x80` and zeros to a multiple of 64 KiB. AES-GCM under the blob key, nonce = `i` as 12 bytes big-endian, AAD `blob|<accountId>|<i>|<n>` | `sealChunk`, `openChunk`, `chunkAad`, `chunkNonce`, `blobChunkCount` |
| Blob id | `SHA-256(chunk ciphertexts concatenated)`, base64url. Addressed by ciphertext, so equal files don't share an id | `blobId`, `sealBlob`, `openBlob` |
| Recovery words | `RK` (32 bytes) plus `SHA-256(RK)[0]`, 264 bits, in 11-bit groups (most significant first), each mapped to a word of the BIP-39 English list. This is exactly the BIP-39 24-word mnemonic of `RK`; the official BIP-39 vectors are in the test vectors. On input, case and whitespace don't matter, and each word may be cut to any start of at least 4 letters (3-letter words are typed whole) | `newRecoveryKey`, `encodeRecoveryWords`, `decodeRecoveryWords` |
| Recovery wrap | `HKDF(RK, info "lobstack-sync-v1/recovery")` seals `canonical {e, ek, ik}` with AAD `recovery|<accountId>|<e>`. Older epoch keys are in the keyring, which `ek` opens | `sealRecovery`, `openRecovery`, `recoveryAad` |
| Enrolment code | `SHA-256(canonical {approver, newcomer, v: "lobstack-sync-v1/code"})`, each side its `{ecdh, sign, pay?}`. The first 30 bits become 6 Crockford base32 characters, `XXX-XXX` | `syncCode` |
| Keyring | Body `{epochs: {"<e>": EK_e}, ik, roster: [{deviceId, kind, label, ecdh, sign, pay?, addedAt, addedBy, revokedAt?}]}`, sealed as the item `kind: keyring`, `sid: keyring`. Exactly those fields; device ids unique; `kind` is `desktop`, `phone`, `cloud` or `browser`; labels at most 256 characters | `parseSyncKeyring`, `isSyncKeyring`, `activeRosterDevice` |
| Decision | Below | `createSignedSyncDecision`, `signSyncDecision`, `verifySyncDecisionSignature`, `verifyPayProof`, `isSignedSyncDecision` |
| Accept | Below | `acceptSyncDecision` |

### 3.1 Decision (`SignedSyncDecision`)

```json
{ "decision": { "v": "lobstack-sync-v1/decision", "approvalId": "...", "requestId": "...",
                "decision": "approve_once" | "deny", "reason": "plain text (optional, ≤ 1,000)",
                "cardDigest": "...", "deviceId": "...", "decisionId": "...", "issuedAt": 1790000300000 },
  "signature": "<86 chars, device sign key>",
  "payProof": "<86 chars, PayKey, optional>" }
```

`signature` and `payProof` sign the same bytes, `canonicalJson(decision)`. Any field that isn't listed makes the decision malformed.

### 3.2 What the runner accepts

`acceptSyncDecision` keeps `acceptDecision`'s checks, in the same order. It returns `{ok: true, decision, device, payment}` or `{ok: false, reason}`:

| # | Check | Rejection |
|---|---|---|
| 1 | Well-formed | `malformed` |
| 2 | The device is in the keyring roster, and not revoked | `not_enrolled`, `revoked_device` |
| 3 | The signature verifies with that roster entry's `sign` key | `bad_signature` |
| 4 | The `decisionId` is new | `replayed` |
| 5 | The approval is still pending | `not_pending` |
| 6 | It names the approval and request | `wrong_approval` |
| 7 | (Relay: sealed for this phone.) Any roster device may answer, so check 2 covers it | — |
| 8 | `cardDigest` is exactly what the approval item carries | `digest_mismatch` |
| 9 | The window is still open | `expired` |
| 10 | `issuedAt` is at most 2 minutes ahead of now | `future_dated` |
| 11 | `issuedAt` is not before the approval (2 minutes' slack) | `before_window` |
| 12 | Approving a payment needs a roster `phone` with a `pay` key and a `payProof` that verifies against it. Another desktop, a browser or the cloud can never approve one in Phase 1 | `payment_needs_desktop`; `bad_pay_proof` when a phone's proof fails |

A deny is accepted from any roster device.
