/*
 * Regenerate packages/core/src/relay/vectors.json.
 *
 *   pnpm --filter @harness/core relay:vectors             recompute every output from the pinned inputs
 *   pnpm --filter @harness/core relay:vectors --new-keys  also mint fresh keys (breaks the website's copy
 *                                                         until it takes the new file)
 *
 * The inputs -- keys, ids, nonces, salt, times, texts -- are pinned in the
 * file, so running this twice changes nothing. Every output is deterministic
 * except the ECDSA signature (ECDSA signs with a random k): an existing
 * signature is kept while it still verifies, and replaced only when the
 * decision it signs has changed.
 *
 * The website copies protocol.ts and this JSON and runs the same checks
 * (src/relay/vectors.test.ts on this side). Sealed bytes, digests, the MAC and
 * the code must match exactly; the signature must verify.
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  base64urlDecode,
  base64urlEncode,
  canonicalJson,
  cardAad,
  cardDigest,
  deriveRelayChannel,
  exportComputerKeys,
  generateComputerKeys,
  generatePhoneKeys,
  importComputerKeys,
  importPhoneKeys,
  lockScreenLine,
  pairingCode,
  pairingMac,
  pairingShortCodeSecret,
  pairingUrl,
  prepareCard,
  reasonAad,
  RELAY_DECISION_TAG,
  RELAY_HKDF_SALT,
  RELAY_INFO_CARD,
  RELAY_INFO_REASON,
  sealCard,
  sealReason,
  signDecision,
  utf8,
  verifyDecisionSignature,
  type RelayDecision,
  type RelayPrivateJwk,
} from '../src/relay/protocol.js';

const FILE = join(dirname(fileURLToPath(import.meta.url)), '../src/relay/vectors.json');
const NEW_KEYS = process.argv.includes('--new-keys');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const old: any = existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : null;

async function freshPhoneJwks(): Promise<{ ecdh: RelayPrivateJwk; sign: RelayPrivateJwk }> {
  const k = await generatePhoneKeys({ extractable: true });
  const pick = async (key: typeof k.ecdh): Promise<RelayPrivateJwk> => {
    const j = await crypto.subtle.exportKey('jwk', key);
    return { kty: 'EC', crv: 'P-256', x: j.x!, y: j.y!, d: j.d! };
  };
  return { ecdh: await pick(k.ecdh), sign: await pick(k.sign) };
}

/** HKDF output as bytes, for the debugging intermediates. Same parameters as deriveRelayChannel. */
export async function hkdfBytes(shared: Uint8Array<ArrayBuffer>, info: string): Promise<string> {
  const ikm = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: utf8(RELAY_HKDF_SALT), info: utf8(info) }, ikm, 256);
  return base64urlEncode(new Uint8Array(bits));
}

async function main(): Promise<void> {
  const computerJwk: RelayPrivateJwk = !NEW_KEYS && old ? old.keys.computer.jwk : await exportComputerKeys(await generateComputerKeys());
  const phoneJwks: { ecdh: RelayPrivateJwk; sign: RelayPrivateJwk } = !NEW_KEYS && old
    ? { ecdh: old.keys.phone.ecdhJwk, sign: old.keys.phone.signJwk }
    : await freshPhoneJwks();

  const computer = await importComputerKeys(computerJwk);
  const phone = await importPhoneKeys(phoneJwks);
  const phoneId = 'ph_7Kq2mX9vR4tB8nW3';
  const approvalId = 'apr_3f9c2a7b1e5d4c8a9b0e';

  // ── Shared secret and derived keys (intermediates, for debugging a mismatch) ──
  const pubKey = await crypto.subtle.importKey('raw', base64urlDecode(phone.publicKeys.ecdh), { name: 'ECDH', namedCurve: 'P-256' }, true, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: pubKey }, computer.ecdh, 256));

  // ── Canonical JSON ──
  const canonicalInputs: unknown[] = [
    { b: 2, a: 1, c: { z: null, y: [true, false, 'x'] } },
    { skipped: undefined, emoji: 'café \u{1F600}', quote: 'say "hi"\n', ctrl: '\u0001' },
    [],
    {},
  ];

  // ── Pairing ──
  const secret = 'q8pL1v0cX4mZ7rT2wN9bK6hJ3gF5dS0aQ1eR8tY4uI0';
  const pairingId = 'pr_9dF2kL7mQ4xV1zB6';
  const mac = await pairingMac(secret, phone.publicKeys);
  const code = await pairingCode(computer.publicKey, phone.publicKeys);
  const shortCode = 'K7F2-QD9M';
  const shortCodeSecret = await pairingShortCodeSecret(pairingId, shortCode);
  const shortCodeMac = await pairingMac(shortCodeSecret, phone.publicKeys);

  // ── Card ──
  const createdAt = 1_790_000_000_000;
  const cardInput = {
    approvalId,
    requestId: 'req-42:toolu_01ABC',
    runId: 'run_8c1d2e3f4a5b6c7d8e9f',
    botName: 'Coder',
    kind: 'shell',
    heading: 'Run a shell command',
    target: 'pnpm test --filter @harness/core',
    detail: '$ pnpm test --filter @harness/core\n# cwd: ~/code/lob-bot\n',
    whatsNew: ['New command: never approved for this bot before'],
    money: false,
    createdAt,
    expiresAt: createdAt + 60 * 60_000,
    salt: 'c2FsdC1mb3ItdmVjdG9ycw',
  };
  const prepared = await prepareCard(cardInput);
  const cardNonce = 'AAECAwQFBgcICQoL';
  const channel = await deriveRelayChannel(computer.ecdh, phone.publicKeys.ecdh);
  const sealed = await sealCard(channel, prepared.card, phoneId, base64urlDecode(cardNonce));

  // ── A card that has to be cut ──
  const bigSpec = { unit: 'diff\u0001é\u{1F600}\n', count: 12_000 };
  const big = await prepareCard({ ...cardInput, detail: bigSpec.unit.repeat(bigSpec.count), money: true });

  // ── Deny reason ──
  const reasonText = 'Not on a Friday — wait for Monday.';
  const reasonNonce = 'DA0ODxAREhMUFRYX';
  const reasonSealed = await sealReason(channel, reasonText, { approvalId, phoneId }, base64urlDecode(reasonNonce));

  // ── Decision ──
  const decision: RelayDecision = {
    v: RELAY_DECISION_TAG,
    approvalId,
    requestId: cardInput.requestId,
    decision: 'deny',
    reasonSealed,
    cardDigest: prepared.digest,
    phoneId,
    decisionId: 'dc_Zm9yLXZlY3RvcnMtb25s',
    issuedAt: createdAt + 5 * 60_000,
  };
  const oldSig: string | undefined = !NEW_KEYS ? old?.decision?.signature : undefined;
  const keep = oldSig ? await verifyDecisionSignature(phone.publicKeys.sign, { decision, signature: oldSig }) : false;
  const signature = keep && oldSig ? oldSig : (await signDecision(phone.sign, decision)).signature;

  const lockCases = [
    { botName: 'Coder', kind: 'shell', heading: 'Run a shell command', target: 'pnpm test' },
    { botName: 'Mailer', kind: 'mcp', heading: 'Send an email to 3 recipients', target: 'gmail.send' },
    { botName: 'Writer', kind: 'write', heading: 'GitHub: open a pull request.', target: 'github.create_pull_request' },
    { botName: 'Very Long Bot Name That Keeps Going', kind: 'shell', heading: '', target: 'rm -rf ./build && pnpm build && pnpm test --filter everything-in-the-repo' },
    { botName: '', kind: 'mcp', heading: '', target: '' },
  ].map((c) => ({ ...c, line: lockScreenLine(c) }));

  const out = {
    _about: 'Test vectors for the phone-approval relay, protocol v1. Generated by packages/core/scripts/relay-vectors.ts; checked by src/relay/vectors.test.ts here and by the copy on lobstack.ai. Every output must match byte for byte, except decision.signature, which must verify. These keys are public test keys: never use them for anything real.',
    version: 1,
    constants: { hkdfSalt: RELAY_HKDF_SALT, infoCard: RELAY_INFO_CARD, infoReason: RELAY_INFO_REASON, decisionTag: RELAY_DECISION_TAG },
    keys: {
      computer: { jwk: computerJwk, publicKey: computer.publicKey },
      phone: { phoneId, ecdhJwk: phoneJwks.ecdh, signJwk: phoneJwks.sign, publicKeys: phone.publicKeys },
    },
    channel: {
      sharedSecret: base64urlEncode(shared),
      cardKey: await hkdfBytes(shared, RELAY_INFO_CARD),
      reasonKey: await hkdfBytes(shared, RELAY_INFO_REASON),
    },
    canonical: canonicalInputs.map((input) => ({ input, output: canonicalJson(input) })),
    pairing: {
      pairingId,
      secret,
      url: pairingUrl('https://www.lobstack.ai', { pairingId, secret, computerPublicKey: computer.publicKey }),
      macInput: canonicalJson({ ecdh: phone.publicKeys.ecdh, sign: phone.publicKeys.sign }),
      mac,
      codeInput: canonicalJson({ computer: computer.publicKey, phone: phone.publicKeys }),
      code,
      shortCode,
      shortCodeInput: canonicalJson({ code: shortCode.replace('-', ''), pairingId, v: 'lobstack-relay-v1/short-code' }),
      shortCodeSecret,
      shortCodeMac,
    },
    card: {
      input: cardInput,
      card: prepared.card,
      canonical: canonicalJson(prepared.card),
      digest: prepared.digest,
      nonce: cardNonce,
      aad: cardAad(approvalId, phoneId),
      sealed,
    },
    truncation: {
      detail: bigSpec,
      money: true,
      truncated: big.card.truncated,
      detailLength: big.card.detail.length,
      digest: big.digest,
    },
    reason: { text: reasonText, nonce: reasonNonce, aad: reasonAad(approvalId, phoneId), sealed: reasonSealed },
    decision: { decision, canonical: canonicalJson(decision), signature },
    lockScreen: lockCases,
  };
  // Consistency check before writing.
  if ((await cardDigest(prepared.card)) !== prepared.digest) throw new Error('digest drift');
  writeFileSync(FILE, `${JSON.stringify(out, null, 2)}\n`);
  console.log(`wrote ${FILE}${keep ? ' (signature kept)' : ' (new signature)'}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
