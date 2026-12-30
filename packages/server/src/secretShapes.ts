import { brotliDecompressSync, gunzipSync, inflateRawSync, inflateSync } from 'node:zlib';
import { baseName, isEnvFileName } from '@harness/core';

/**
 * A project's password in a command's output in a shape that `scrubberFor`
 * (shellTool.ts) can't match, because the value itself isn't there:
 *
 *   - packed: compressed, or encoded more than once, then printed as text;
 *   - locked: the settings file put through an encryption program;
 *   - in parts: the first half, then the second.
 *
 * Still best effort. A script that scrambles a value its own way, or prints
 * one part now and another in a later command that doesn't name the file, gets
 * past this. The person's approval of the command is the control.
 */

const HIDDEN = '[redacted]';
const MAX_TEXT = 400_000;
const MAX_BLOBS = 200;
const MAX_UNPACKED = 1024 * 1024;
const MAX_VALUE = 128;

/** Base64 (either alphabet) or hex, folded over lines or not. */
const BLOB = /[A-Za-z0-9+/_-]{16,}(?:\r?\n[A-Za-z0-9+/_-]{4,})*={0,2}/g;
const LOCKS = /(?:^|[\s;|&(/])(?:openssl|gpg2?|age|rage|sops|ansible-vault|ccrypt|mcrypt|7z|zip)(?=\s|$)/;
const ARMOUR = /-----BEGIN (PGP MESSAGE|AGE ENCRYPTED FILE|CMS|PKCS7)-----[\s\S]*?(?:-----END \1-----|$)/g;

const namesSettings = (command: string): boolean => command.split(/[\s"'`;|&<>()=]+/).some((w) => isEnvFileName(baseName(w)));

const rot13 = (v: string): string =>
  v.replace(/[a-z]/gi, (c) => {
    const base = c <= 'Z' ? 65 : 97;
    return String.fromCharCode(((c.charCodeAt(0) - base + 13) % 26) + base);
  });

/** What a run of text says once decoded and unpacked, in every way that works. */
function unpack(text: string): Buffer[] {
  const plain = text.replace(/\s+/g, '');
  const bytes = [Buffer.from(plain, 'base64')];
  if (/^(?:[0-9a-f]{2})+$/i.test(plain)) bytes.push(Buffer.from(plain, 'hex'));
  const out: Buffer[] = [];
  for (const b of bytes) {
    if (b.length < 6) continue;
    out.push(b);
    for (const open of [gunzipSync, inflateSync, inflateRawSync, brotliDecompressSync]) {
      try {
        const got = open(b, { maxOutputLength: MAX_UNPACKED });
        if (got.length) out.push(got);
      } catch {
        /* not packed that way */
      }
    }
  }
  return out;
}

function carries(text: string, needles: readonly Buffer[], depth: number): boolean {
  for (const b of unpack(text)) {
    if (needles.some((n) => b.includes(n))) return true;
    if (depth < 3) for (const inner of b.toString('latin1').match(BLOB)?.slice(0, 20) ?? []) if (carries(inner, needles, depth + 1)) return true;
  }
  return false;
}

/** Every stretch of `text` that is part of `value` and at least `least` long, with where in the value it came from. */
function parts(text: string, value: string, least: number): { at: number; end: number; from: number }[] {
  const found: { at: number; end: number; from: number }[] = [];
  for (let from = 0; from + least <= value.length; from += 1) {
    const seed = value.slice(from, from + least);
    for (let at = text.indexOf(seed); at !== -1; at = text.indexOf(seed, at + 1)) {
      /* The middle of a stretch already found. */
      if (from > 0 && at > 0 && text[at - 1] === value[from - 1]) continue;
      let n = least;
      while (from + n < value.length && text[at + n] === value[from + n]) n += 1;
      found.push({ at, end: at + n, from });
    }
  }
  return found;
}

function hideParts(text: string, value: string, named: boolean): string {
  const least = Math.max(4, Math.ceil(value.length / 3));
  let found = parts(text, value, least);
  if (!found.length) return text;
  /*
   * A command that names the settings file prints a piece of a password only
   * by cutting one up. Any other command may say "development" because that is
   * a word, so there the pieces have to add up to the whole.
   */
  if (!named) {
    const seen = new Set<number>();
    for (const f of found) for (let i = 0; i < f.end - f.at; i += 1) seen.add(f.from + i);
    if (seen.size < value.length * 0.9) return text;
  }
  found = found.sort((a, b) => a.at - b.at);
  let out = '';
  let done = 0;
  for (const f of found) {
    if (f.end <= done) continue;
    if (f.at >= done) out += text.slice(done, f.at) + HIDDEN;
    done = f.end;
  }
  return out + text.slice(done);
}

/** Hides `values` in a command's output when they were packed, locked or cut up. */
export function shapeScrubber(values: readonly string[], command: string): (text: string) => string {
  const usable = [...new Set(values)].filter((v) => v.length >= 8 && v.length <= 512);
  if (!usable.length) return (text) => text;
  const needles = usable.flatMap((v) => [v, rot13(v), [...v].reverse().join('')]).map((v) => Buffer.from(v, 'utf8'));
  const turned = usable.map(rot13);
  /* An address is mostly ordinary words; the password inside it is a value of its own. */
  const cuttable = usable.filter((v) => v.length <= MAX_VALUE && !v.includes('://'));
  const named = namesSettings(command);
  const locked = named && LOCKS.test(command);
  return (text) => {
    if (text.length > MAX_TEXT) return text;
    let out = text;
    for (const t of turned) out = out.split(t).join(HIDDEN);
    if (locked) out = out.replace(ARMOUR, HIDDEN);
    let blobs = 0;
    out = out.replace(BLOB, (blob) => {
      if (locked && blob.length >= 24) return HIDDEN;
      return (blobs += 1) <= MAX_BLOBS && carries(blob, needles, 0) ? HIDDEN : blob;
    });
    for (const v of cuttable) out = hideParts(out, v, named);
    return out;
  };
}

/** Whether a command or a read is about a settings file, for an agent whose output the app can't clean first. */
export function touchesSettingsFile(target: string): boolean {
  return namesSettings(target);
}
