import { readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { baseName, isEnvFileName } from '@harness/core';
import { hideEnvValues } from './localFiles.js';
import { rememberExactSecretForRedaction, rememberSaidSecret } from './vault.js';

/**
 * What a project's `.env` files hold, kept out of what a command prints.
 *
 * Opening a `.env` file with `read_local_file` has always hidden its values.
 * `cat .env` did not, and in the local model tests of 2026-12-27 an agent read
 * a real password that way and wrote it into a guide for someone else. So the
 * files are read here, and their values are taken out of the output however
 * the command came to print them.
 *
 * What is found is also added to the values the app hides everywhere (vault.ts
 * `redact`), so a password an agent got some other way -- an outside agent
 * reads files with its own tools -- is still not written into a reply, a
 * document or the record.
 *
 * BEST EFFORT, like `scrubberFor`: a command can print a value in a shape
 * nothing recognises, or from a file it reached through a script. The person's
 * approval of the command is still the control. This keeps the ordinary,
 * accidental copy out of the transcript and away from the model.
 */

const MAX_DEPTH = 4;
const MAX_FOLDERS = 400;
const MAX_FILES = 40;
const MAX_BYTES = 64 * 1024;
const SKIP = new Set(['node_modules', '.git', 'dist', 'build', 'target', '.next', '.venv', 'venv', 'vendor']);

/** `.env.example` and its kind are made to be shared: what they hold is made up. */
const isTemplate = (name: string): boolean => /\.(example|sample|template|dist|defaults?)(\.|$)/i.test(name) || /^(example|sample|template)\./i.test(name);
const holdsKeys = (name: string): boolean => isEnvFileName(name) && !isTemplate(name);

const SECRET_WORDS = new Set(['PASS', 'PASSWORD', 'PASSWD', 'PASSPHRASE', 'PWD', 'SECRET', 'SECRETS', 'TOKEN', 'KEY', 'KEYS', 'APIKEY', 'AUTH', 'CREDENTIAL', 'CREDENTIALS', 'PRIVATE', 'SALT', 'DSN', 'PIN']);

/** A name for something secret: `DB_PASSWORD`, `stripe.key`. Not `NEXT_PUBLIC_KEY`, and not `SSH_KEY_PATH`, which says where one is. */
function secretName(name: string): boolean {
  const words = name.replace(/([a-z])([A-Z])/g, '$1_$2').toUpperCase().split(/[_.-]+/);
  if (words.includes('PUBLIC') || /^(PATH|FILE|DIR|URL|HOST|NAME|TTL|LENGTH)$/.test(words.at(-1) ?? '')) return false;
  return words.some((w) => SECRET_WORDS.has(w));
}

/** Long and odd enough to take out wherever it turns up. `postgres` or `300` as a password would blank half a build log. */
const distinct = (value: string): boolean => value.length >= 8 && !/^([a-z]+|[A-Z]+|\d+)$/.test(value);

interface Entry {
  name: string;
  /** As written in the file, quotes and all. */
  raw: string;
  value: string;
}

function parse(text: string): Entry[] {
  const out: Entry[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_.-]*)\s*[=:]\s*(.*?)\s*$/.exec(line);
    if (!m || !m[2]) continue;
    const quoted = /^(["'`])(.*?)\1/.exec(m[2]);
    out.push({ name: m[1]!, raw: m[2], value: quoted ? quoted[2]! : m[2].replace(/\s+#.*$/, '') });
  }
  return out;
}

/** The settings files in the working copy, and any that the command names somewhere else. */
function findFiles(cwd: string, command: string): string[] {
  const found = new Set<string>();
  let folders = 0;
  const walk = (dir: string, depth: number): void => {
    if ((folders += 1) > MAX_FOLDERS) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (found.size >= MAX_FILES) return;
      if (e.isDirectory()) {
        if (depth < MAX_DEPTH && !SKIP.has(e.name)) walk(join(dir, e.name), depth + 1);
      } else if (holdsKeys(e.name)) found.add(join(dir, e.name));
    }
  };
  const words = command.split(/[\s"'`;|&<>()=]+/).filter(Boolean).map((w) => w.replace(/^(~|\$HOME|\$\{HOME\})(?=[\\/]|$)/, homedir()));
  /* `cd ../api && cat .env`: every folder the command names may be where a bare name is looked up. */
  const folderNames = words.filter((w) => /[\\/]|^\.\.$/.test(w)).slice(0, 20);
  for (const w of words.filter((w) => holdsKeys(baseName(w))).slice(0, 20)) {
    for (const base of [cwd, ...folderNames.map((f) => resolve(cwd, f))]) found.add(resolve(base, w));
  }
  walk(cwd, 0);
  return [...found];
}

function readEntries(cwd: string, command: string): Entry[] {
  return findFiles(cwd, command).flatMap((file) => {
    try {
      const s = statSync(file);
      return s.isFile() && s.size <= MAX_BYTES ? parse(readFileSync(file, 'utf8')) : [];
    } catch {
      return [];
    }
  });
}

/** Adds a project's passwords and keys to what `redact` takes out of everything the app writes down or posts. */
export function rememberProjectSecrets(cwd: string): void {
  envSecretsFor(cwd, '');
}

/** A word that says a secret is next: `password: `, `--db-token=`, `"apiKey": "`, `the password is `. */
const BEFORE_A_SECRET = `(?:pass(?:word|wd|phrase)?|pwd|secret|token|key|auth|credentials?|pin)[\\w.-]*["'\`]?(?:\\s*(?:=>|[=:,(])\\s*|\\s+(?:is\\s+)?)["'\`]?`;

const escapeRe = (v: string): string => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export interface EnvSecrets {
  /** Values to take out wherever they turn up, in any of the shapes `scrubberFor` knows. */
  values: string[];
  /** Hides the value in every `NAME=value` that a settings file holds, secret or not, as opening the file does. */
  hide: (text: string) => string;
}

export function envSecretsFor(cwd: string, command: string): EnvSecrets {
  const entries = readEntries(cwd, command);
  const values = new Set<string>();
  const lines = new Map<string, RegExp>();
  /* A short or everyday password: only where the words around it say that it is one. */
  const plain = (v: string): void => {
    if (v.length < 3) return;
    const said = new RegExp(`(${BEFORE_A_SECRET})${escapeRe(v)}(?![A-Za-z0-9_])`, 'gi');
    const inUrl = new RegExp(`(:\\/\\/[^/@\\s:]*:)${escapeRe(v)}(?=@)`, 'g');
    lines.set(`\0said\0${v}`, said);
    lines.set(`\0url\0${v}`, inUrl);
    rememberSaidSecret(`said\0${v}`, said);
    rememberSaidSecret(`url\0${v}`, inUrl);
  };
  for (const { name, raw, value } of entries) {
    if (secretName(name)) {
      if (distinct(value)) values.add(value);
      else plain(value);
    }
    /* A password inside an address, whatever the setting is called: DATABASE_URL. */
    const inUrl = /:\/\/[^/@\s:]*:([^@\s]+)@/.exec(value)?.[1];
    if (inUrl) {
      values.add(value);
      if (distinct(inUrl)) values.add(inUrl);
      else plain(inUrl);
    }
    for (const v of new Set([raw, value])) {
      if (v) lines.set(`${name}\0${v}`, new RegExp(`(?<![A-Za-z0-9_])(${escapeRe(name)}\\s*[=:]\\s*)${escapeRe(v)}(?![A-Za-z0-9_])`, 'g'));
    }
  }
  for (const v of values) rememberExactSecretForRedaction(v);
  /*
   * A file this could not find, printed by a command that says `.env`. Its
   * lines are known by their shape alone, so only secret names are hidden.
   */
  const names = command.split(/[\s"'`;|&<>()=]+/).some((w) => holdsKeys(baseName(w)));
  return {
    values: [...values],
    hide: (text) => {
      let out = text;
      for (const re of lines.values()) out = out.replace(re, '$1[hidden]');
      if (!names) return out;
      return out
        .split('\n')
        .map((line) => {
          const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_.-]*)\s*=/.exec(line);
          return m && secretName(m[1]!) ? hideEnvValues(line) : line;
        })
        .join('\n');
    },
  };
}
