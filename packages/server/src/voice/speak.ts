import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { gunzipSync } from 'node:zlib';
import { ErrorCodes, LOBSTACK_VOICES, lobstackVoice, ProtocolError, SPEECH_MAX, type SpeechPace } from '@harness/core';
import { engineDir } from '../config.js';
import { VoiceInstallFailed } from './model.js';
import { findInTar } from './tar.js';

/**
 * Lobstack's voice, on this computer.
 *
 * Phonon 31M by Gradium (Apache-2.0, weights and voices), through its own
 * WebAssembly runtime (npm `phonon-tts`, MIT or Apache-2.0). No account and no
 * phonemizer; once it is here it works with the network off.
 *
 * Fetched the first time somebody picks a voice, like the listening model
 * beside it (model.ts). Every file is pinned to a revision and checked against
 * its sha256 before it gets its name: one of them is code this process runs.
 *
 * It runs in a worker thread. A frame of sound is a few tens of milliseconds
 * of arithmetic, and the service that is doing it is also the one streaming
 * every open conversation.
 */
const HUB = 'https://huggingface.co/gradium';
const MODEL = `${HUB}/phonon-31m-en/resolve/92741c5b07d085ff840e26fea8ce43110b87852f`;
const VOICES = `${HUB}/phonon-voices/resolve/6eb682034a8b7ddf8b0cc14664975b93f1bcb403/voices`;
const RUNTIME = { url: 'https://registry.npmjs.org/phonon-tts/-/phonon-tts-0.10.2.tgz', bytes: 7_029_249 };
const VOICE_BYTES = 256_136;
const VOICE_FILES: Record<string, readonly [id: string, sha256: string]> = {
  zoey: ['NbpkqMVS3CJeq2j8', '97c7f8c253413574406ab80dd23f49c3ebb2517163b00a9bf86b9c4cf43e7e23'],
  juniper: ['NIWIOv5vTi5eRMj8', '444378eb06b7c492b86e8fc7d13e4db1a3c0cf3e68891a960bf6f0a41a13ef35'],
  harper: ['4SZHfMpw-p46Ywgs', '6b3da6e2d796a20c51af892c482bd6509fb88267a221aff83c870843dee2a123'],
  marlowe: ['Bla6SbVMczYnOhfK', 'f739e8c4c76ee7f92e7c94a82002748c8cd22e99582ac49f7b9b94cd63786e18'],
  easton: ['LMDIYE0Oa377Qh6Z', '45c582673cb20edb04ddcca2b5a8865ddfb0a82599efadb269021e87d20fbdd4'],
  micah: ['40QrMVgAxFiUnP9f', '0de1098d1051686a138d068e83ff09deb5053328bc74ec9541a1fdb90bfc24da'],
  miles: ['d9XCyhjo4JhkHF1d', 'eab20e4f159b48cfbc01b1885804e24f681f80e7a64f909182763a4e3361bee8'],
  sterling: ['6MFfc37kq0sBjBjy', '0447c106505097813fd0101518973934e288341b187adbfb2d0bf9b4c9a0c02e'],
  maeve: ['6PWnV0Nq4wu7RVBT', '56494ee67d533ad227ff0dfd0b1c13ff5aa91f1ad6e596e66c2986ba3005e844'],
  freya: ['GgfEkEJtxZR7gnpy', 'eb3cd47418349e618408c16bea7153988b3ad04b41a6033039dd474a9a4dcd23'],
  hugh: ['YyKcxPG7iIgS3jsK', '3169d74b47a54d1eb15e4c243f56393abe9fe90c7e1c308ecf96ee67618b152a'],
  edwin: ['zUCxzrOrugTSis03', 'ff1d0735b8b45710462b1d1f846da040f970c6eb62c7c2f36dbfb8e5bde74f1e'],
};

export interface SpeechFile {
  path: string;
  bytes: number;
  sha256: string;
  url?: string;
  /** Inside the runtime's package. */
  inTar?: string;
}
export const SPEECH_FILES: readonly SpeechFile[] = [
  { path: 'phonon.mjs', inTar: 'package/wasm/phonon_tts.js', bytes: 38_374, sha256: 'eb82e51be84ef9771ccd64faf9eaf8f9546dfaab0cb21fceb2b4b85e3da2879f' },
  { path: 'phonon.wasm', inTar: 'package/wasm/phonon_tts_bg.wasm', bytes: 5_459_837, sha256: 'dc707e6d8cb749a4361dbc5c793735c4e0d59aa5285bb779744dc0c22e241b48' },
  { path: 'model.q8.gguf', url: `${MODEL}/model.q8.gguf`, bytes: 64_512_352, sha256: 'a7d9aad2cd6dc66473f24a08bc6d2939030ef4d751ef82349361fbef3272dbae' },
  { path: 'tokenizer.json', url: `${MODEL}/tokenizer.json`, bytes: 277_967, sha256: '691a00068fa7b989f2f3e5ae5daa2d1a5bb319f2d5360deafcfb19a8bb6e7936' },
  { path: 'config.json', url: `${MODEL}/config.json`, bytes: 4_634, sha256: 'b5d0f88353638370d94035b7d73d7d6577c0554d78f8d7ecfd40490aae39ae85' },
  ...LOBSTACK_VOICES.map((v): SpeechFile => ({ path: `voices/${v.id}.safetensors`, url: `${VOICES}/${VOICE_FILES[v.id]![0]}.safetensors`, bytes: VOICE_BYTES, sha256: VOICE_FILES[v.id]![1] })),
];
export const speechDir = (): string => join(engineDir(), 'phonon');

const here = (dir: string, f: SpeechFile): boolean => {
  const at = join(dir, f.path);
  return existsSync(at) && statSync(at).size === f.bytes;
};
export const speechReady = (dir = speechDir()): boolean => SPEECH_FILES.every((f) => here(dir, f));
/** What the download costs: the runtime's package is bigger than the two files kept from it. */
export const speechBytes = (): number => RUNTIME.bytes + SPEECH_FILES.filter((f) => f.url).reduce((n, f) => n + f.bytes, 0);

export interface FetchOpts {
  dir?: string;
  get?: (url: string) => Promise<Response>;
  onProgress?: (received: number, total: number) => void;
  /** Between tries when the host says it is busy. */
  wait?: (ms: number) => Promise<void>;
}
const pause = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

/** One file's bytes, reported as they come. A host that says "too many at once" is asked again, more slowly. */
async function download(url: string, opts: FetchOpts, onBytes: (n: number) => void): Promise<Buffer> {
  for (let tried = 0; ; tried += 1) {
    let res: Response;
    try {
      res = await (opts.get ?? fetch)(url);
    } catch {
      throw new VoiceInstallFailed('The voice couldn’t be downloaded. Check the internet connection, then try again');
    }
    if ((res.status === 429 || res.status === 503) && tried < 5) {
      await res.body?.cancel().catch(() => undefined);
      const said = Number(res.headers.get('retry-after'));
      await (opts.wait ?? pause)(Math.min(60_000, said > 0 ? said * 1000 : 4000 * 2 ** tried));
      continue;
    }
    if (!res.ok || !res.body) throw new VoiceInstallFailed(`The voice couldn’t be downloaded. The site answered ${res.status}. Try again in a few minutes`);
    const parts: Uint8Array[] = [];
    try {
      for await (const part of res.body as unknown as AsyncIterable<Uint8Array>) {
        parts.push(part);
        onBytes(part.byteLength);
      }
    } catch {
      throw new VoiceInstallFailed('The download stopped part of the way. Try again, and it carries on from the last whole file');
    }
    return Buffer.concat(parts);
  }
}

/** Everything that isn't here yet. What is already right is kept, so trying again is cheap. */
export async function installSpeech(opts: FetchOpts = {}): Promise<void> {
  const dir = opts.dir ?? speechDir();
  const total = speechBytes();
  let received = SPEECH_FILES.filter((f) => f.url && here(dir, f)).reduce((n, f) => n + f.bytes, 0);
  const seen = (n: number): void => {
    received += n;
    opts.onProgress?.(Math.min(received, total), total);
  };
  const keep = (f: SpeechFile, data: Buffer): void => {
    if (data.length !== f.bytes || createHash('sha256').update(data).digest('hex') !== f.sha256) throw new VoiceInstallFailed('What arrived isn’t the voice Lobstack asked for, so it was thrown away. Something between here and the internet may have changed it');
    const at = join(dir, f.path);
    mkdirSync(dirname(at), { recursive: true });
    const part = `${at}.${process.pid}.part`;
    try {
      writeFileSync(part, data);
      renameSync(part, at);
    } catch {
      rmSync(part, { force: true });
      throw new VoiceInstallFailed('The voice couldn’t be saved. This computer’s disk may be full');
    }
  };
  const packed = SPEECH_FILES.filter((f) => f.inTar && !here(dir, f));
  if (packed.length > 0) {
    const tar = gunzip(await download(RUNTIME.url, opts, seen));
    for (const f of packed) {
      const data = findInTar(tar, f.inTar!);
      if (!data) throw new VoiceInstallFailed('What arrived isn’t the voice Lobstack asked for, so it was thrown away');
      keep(f, Buffer.from(data));
    }
  } else seen(RUNTIME.bytes);
  for (const f of SPEECH_FILES) if (f.url && !here(dir, f)) keep(f, await download(f.url, opts, seen));
}
const gunzip = (data: Buffer): Buffer => {
  try {
    return gunzipSync(data);
  } catch {
    throw new VoiceInstallFailed('What arrived isn’t the voice Lobstack asked for, so it was thrown away');
  }
};

/** Slower is longer: the model's own setting for how long a sentence should take. */
const PACE: Record<SpeechPace, number> = { slow: 0.25, normal: 0, fast: -0.25 };
export const SPEECH_RATE = 24_000;
/** Said nothing for this long: let half a gigabyte of memory go. */
const IDLE_MS = 3 * 60_000;
/** A ticket nobody came for. */
const TICKET_MS = 30_000;

export interface SayJob {
  text: string;
  voice: string;
  pace: number;
}
export type ToSpeaker = { say: number; dir: string; job: SayJob } | { stop: number };
export type FromSpeaker = { id: number; pcm: ArrayBuffer } | { id: number; end: true; problem?: string };

export function voiceWorker(name: 'speakWorker' | 'hearWorker'): string {
  const at = dirname(fileURLToPath(import.meta.url));
  /* Packaged, it sits beside the daemon; from source it is the .ts beside this file. */
  for (const file of [`${name}.js`, `${name}.ts`, `voice/${name}.js`]) if (existsSync(join(at, file))) return join(at, file);
  throw new ProtocolError(ErrorCodes.INTERNAL, 'The voice is missing from this build.');
}

/** One mouth: things are said in the order they were asked for, and the newest can hush the rest. */
export class Speaker {
  #worker: Worker | null = null;
  #n = 0;
  #idle: NodeJS.Timeout | null = null;
  #on = new Map<number, { frame: (pcm: Buffer) => void; end: (problem?: string) => void }>();
  #tickets = new Map<string, { job: SayJob; at: number }>();
  constructor(private readonly dir: () => string = speechDir) {}

  /** A one-time address for these words. Unguessable, so another page on this computer can't make it talk. */
  ticket(p: { text: string; voice?: string; pace?: SpeechPace }): string {
    const text = p.text.trim().slice(0, SPEECH_MAX);
    if (!text) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'There is nothing to say.');
    if (!speechReady(this.dir())) throw new ProtocolError(ErrorCodes.CONFLICT, 'The voice isn’t on this computer yet.');
    for (const [id, t] of this.#tickets) if (Date.now() - t.at > TICKET_MS) this.#tickets.delete(id);
    const id = randomBytes(16).toString('hex');
    this.#tickets.set(id, { at: Date.now(), job: { text, voice: lobstackVoice(p.voice).id, pace: PACE[p.pace ?? 'normal'] ?? 0 } });
    return id;
  }

  /** Reads a ticket's words out. Null when it was used, is too old or never was. */
  redeem(id: string, frame: (pcm: Buffer) => void, end: (problem?: string) => void): (() => void) | null {
    const t = this.#tickets.get(id);
    this.#tickets.delete(id);
    return t && Date.now() - t.at <= TICKET_MS ? this.say(t.job, frame, end) : null;
  }

  say(job: SayJob, frame: (pcm: Buffer) => void, end: (problem?: string) => void): () => void {
    const id = (this.#n += 1);
    this.#on.set(id, { frame, end });
    if (this.#idle) clearTimeout(this.#idle);
    this.#mouth().postMessage({ say: id, dir: this.dir(), job } satisfies ToSpeaker);
    return () => {
      if (!this.#on.delete(id)) return;
      this.#worker?.postMessage({ stop: id } satisfies ToSpeaker);
      this.#rest();
    };
  }

  close(): void {
    if (this.#idle) clearTimeout(this.#idle);
    const worker = this.#worker;
    this.#worker = null;
    const waiting = [...this.#on.values()];
    this.#on.clear();
    void worker?.terminate();
    for (const w of waiting) w.end('The voice stopped');
  }

  #rest(): void {
    if (this.#on.size > 0) return;
    if (this.#idle) clearTimeout(this.#idle);
    this.#idle = setTimeout(() => this.close(), IDLE_MS);
    this.#idle.unref();
  }

  #mouth(): Worker {
    if (this.#worker) return this.#worker;
    const worker = new Worker(voiceWorker('speakWorker'));
    worker.unref();
    worker.on('message', (m: FromSpeaker) => {
      const on = this.#on.get(m.id);
      if (!on) return;
      if ('pcm' in m) return on.frame(Buffer.from(m.pcm));
      this.#on.delete(m.id);
      on.end(m.problem);
      this.#rest();
    });
    const died = (): void => {
      if (this.#worker === worker) this.close();
    };
    worker.on('error', died);
    worker.on('exit', died);
    this.#worker = worker;
    return worker;
  }
}
/** Removes the voice from this computer. Its folder holds nothing else. */
export function removeSpeech(dir = speechDir()): void {
  rmSync(dir, { recursive: true, force: true });
}
