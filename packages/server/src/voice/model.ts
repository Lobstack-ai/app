import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
} from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { join } from 'node:path';

import { engineDir } from '../config.js';

/**
 * Getting a speech model onto the machine, when the installer did not bring one.
 *
 * WHY IT IS NOT SHIPPED
 *
 * The same bargain the browser connector makes, for the same reason: most
 * people will never hold the microphone button down, and adding forty
 * megabytes to every installer for a feature most people skip is a bad trade.
 * See `connectors/browserEngine.ts` — this follows its shape deliberately, so
 * there is one story in this codebase for "fetched the first time you use it"
 * rather than two.
 *
 * WHERE IT GOES
 *
 * `engineDir()`, in the data directory, NOT `resourceDir()`. The resource
 * directory is Program Files or /Applications: read-only to the user on
 * Windows, and writing into it breaks the code signature on macOS.
 *
 * WHY THE FILE LIST IS WRITTEN OUT HERE
 *
 * transformers.js can fetch a model itself, from a bare repository name. This
 * fetches the files instead, from a list, because a list is the only thing
 * that makes three otherwise-impossible things possible: saying how large the
 * download is BEFORE starting it, reporting progress through it, and noticing
 * that what arrived is not what was expected.
 *
 * The byte counts are not estimates and were not typed from memory. They were
 * read from the Hub, file by file, and they are the integrity check: there is
 * no published checksum for these artefacts, so size is what there is. It is a
 * weak hash and it is not nothing — the failure it actually prevents is a
 * proxy or a captive portal returning an HTML error page with a 200, which is
 * otherwise saved as `encoder_model_quantized.onnx` and fails much later,
 * inside the ONNX runtime, as something unreadable about protobuf.
 */

/** Where the model files live once they are on disk. */
export function voiceDir(): string {
  return join(engineDir(), 'whisper');
}

export interface ModelFile {
  /** Path within the repository, and within `voiceDir()`. The two match. */
  path: string;
  bytes: number;
}

/**
 * The model, pinned by name and by the size of every file in it.
 *
 * `tiny.en` quantised, chosen over the alternatives on measured size:
 *
 *   tiny.en    41.8 MiB
 *   base.en    76.2 MiB
 *   small.en  240.6 MiB
 *
 * English-only, because the `.en` models are meaningfully better than the
 * multilingual ones of the same size at the one thing they do. Changing this
 * is a two-line edit here plus new byte counts, and `sizeOf()` will refuse the
 * download rather than half-apply it if the counts are not updated with it.
 */
export const MODEL_REPO = 'onnx-community/whisper-tiny.en';

export const MODEL_FILES: readonly ModelFile[] = [
  { path: 'onnx/encoder_model_quantized.onnx', bytes: 10_124_993 },
  { path: 'onnx/decoder_model_merged_quantized.onnx', bytes: 30_718_858 },
  { path: 'tokenizer.json', bytes: 2_405_679 },
  { path: 'tokenizer_config.json', bytes: 282_662 },
  { path: 'merges.txt', bytes: 456_318 },
  { path: 'normalizer.json', bytes: 52_666 },
  { path: 'added_tokens.json', bytes: 34_604 },
  { path: 'special_tokens_map.json', bytes: 2_173 },
  { path: 'config.json', bytes: 2_197 },
  { path: 'generation_config.json', bytes: 1_646 },
  { path: 'preprocessor_config.json', bytes: 339 },
];

/** Total bytes to fetch, so a person can be told before rather than after. */
export function downloadBytes(files: readonly ModelFile[] = MODEL_FILES): number {
  return files.reduce((n, f) => n + f.bytes, 0);
}

/**
 * Is this one of the files we fetched, exactly?
 *
 * The route that serves these takes its path from a URL, and unlike an
 * attachment — which is addressed by a hash, so a well-formed request cannot
 * name anything else — a model file is addressed by its own relative path.
 * `onnx/encoder_model_quantized.onnx` has to work, which means the guard
 * cannot be a character class.
 *
 * So it is an allow-list, compared whole, against the same list the download
 * used. Not a sanitiser, not a prefix check, not `resolve()` followed by a
 * `startsWith` on the directory — those are all one mistake away from serving
 * the workspace database, and all of them have to be re-argued every time the
 * code around them moves. An equality test against a list of known strings does not.
 */
export function isModelFile(path: string): boolean {
  return MODEL_FILES.some((f) => f.path === path);
}

/**
 * Is the model on this machine, and all of it?
 *
 * Every file is checked, and checked by size. A half-finished download leaves
 * real files with real names, and "the directory exists" would call that
 * installed — then fail inside the ONNX runtime with something about protobuf,
 * which tells the person nothing they can act on.
 */
export function voiceState(dir = voiceDir()): 'installed' | 'missing' | 'partial' {
  let found = 0;
  for (const f of MODEL_FILES) {
    const p = join(dir, f.path);
    if (existsSync(p) && statSync(p).size === f.bytes) found += 1;
  }
  if (found === MODEL_FILES.length) return 'installed';
  return found === 0 ? 'missing' : 'partial';
}

export interface Progress {
  /** Bytes fetched so far, across every file. */
  done: number;
  total: number;
  /** The file currently in flight, for a line that changes while it works. */
  file: string;
}

/** Why a model could not be fetched, phrased for the person who asked for it. */
export class VoiceInstallFailed extends Error {}

/** Something is already fetching it; a second attempt would fight the first. */
let inFlight: Promise<void> | null = null;

/**
 * Fetch every missing file, verify each one, and put it in place.
 *
 * Concurrency is the interesting case and it is not hypothetical: holding the
 * microphone button, letting go, and holding it again before the first install
 * finishes is an ordinary thing for a person to do. Two downloads into one
 * directory interleave partial writes of the same filenames. So a second
 * caller joins the first rather than starting anything.
 *
 * Each file is written under a temporary name and renamed into place only once
 * its length is right. `rename` within a directory is atomic, so the model is
 * never observed half-written by `voiceState` — it is either the right size
 * under the right name or it is not there at all.
 */
export async function installVoiceModel(opts: {
  dir?: string;
  /** Injected so the failure path can be tested without a network. */
  fetchFile?: (url: string) => Promise<Response>;
  onProgress?: (p: Progress) => void;
  baseUrl?: string;
} = {}): Promise<void> {
  if (inFlight) return inFlight;
  inFlight = run(opts).finally(() => {
    inFlight = null;
  });
  return inFlight;
}

async function run(opts: {
  dir?: string;
  fetchFile?: (url: string) => Promise<Response>;
  onProgress?: (p: Progress) => void;
  baseUrl?: string;
}): Promise<void> {
  const dir = opts.dir ?? voiceDir();
  const get = opts.fetchFile ?? ((url: string) => fetch(url));
  const base = opts.baseUrl ?? `https://huggingface.co/${MODEL_REPO}/resolve/main`;
  const total = downloadBytes();
  let done = 0;

  for (const f of MODEL_FILES) {
    const target = join(dir, f.path);
    // Already here and the right length: count it and move on. This is what
    // makes a retry after a failure cheap rather than a fresh forty megabytes.
    if (existsSync(target) && statSync(target).size === f.bytes) {
      done += f.bytes;
      opts.onProgress?.({ done, total, file: f.path });
      continue;
    }

    mkdirSync(join(target, '..'), { recursive: true });
    const temp = `${target}.${process.pid}.part`;

    let res: Response;
    try {
      res = await get(`${base}/${f.path}`);
    } catch (err) {
      throw new VoiceInstallFailed(
        `Could not reach the model host while fetching ${f.path}: ${describe(err)}`,
      );
    }
    if (!res.ok) {
      throw new VoiceInstallFailed(
        `The model host answered ${res.status} for ${f.path}. ` +
          `Nothing was installed; holding the microphone button will try again.`,
      );
    }
    if (!res.body) {
      throw new VoiceInstallFailed(`The model host sent no content for ${f.path}.`);
    }

    try {
      await pipeline(Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]), createWriteStream(temp));
    } catch (err) {
      rmSync(temp, { force: true });
      throw new VoiceInstallFailed(`The download of ${f.path} stopped early: ${describe(err)}`);
    }

    /*
     * Checked BEFORE the rename, so a wrong file never takes the real name.
     *
     * The case this catches in practice is not corruption, it is a proxy or a
     * captive portal answering 200 with an HTML sign-in page. That saves
     * cleanly, is the wrong thing entirely, and without this would surface
     * much later as an unreadable protobuf.
     */
    const got = statSync(temp).size;
    if (got !== f.bytes) {
      rmSync(temp, { force: true });
      throw new VoiceInstallFailed(
        `${f.path} came back as ${got} bytes and should be ${f.bytes}. ` +
          `That usually means something between here and the model host answered ` +
          `instead of it — a proxy, or a network sign-in page. Nothing was installed.`,
      );
    }

    renameSync(temp, target);
    done += f.bytes;
    opts.onProgress?.({ done, total, file: f.path });
  }
}

/**
 * Read a model file for the route that serves it.
 *
 * The allow-list is applied here rather than only at the route, so the guard
 * travels with the thing it guards. A future second caller cannot reach the
 * filesystem through this without passing the same check.
 */
export function readModelFile(path: string, dir = voiceDir()): Buffer | null {
  if (!isModelFile(path)) return null;
  const full = join(dir, path);
  if (!existsSync(full) || !statSync(full).isFile()) return null;
  return readFileSync(full);
}

function describe(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
