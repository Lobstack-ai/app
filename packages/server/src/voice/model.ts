import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { availableParallelism, totalmem } from 'node:os';
import { dirname, join } from 'node:path';
import { engineDir } from '../config.js';
import { download, VoiceInstallFailed, type FetchOpts } from './download.js';

/**
 * The model that writes down what you say, fetched the first time somebody
 * presses a microphone. It isn't in the installer: most people never talk to
 * their computer, and it is bigger than the app. It goes in `engineDir()`, in
 * the data folder, because the app's own folder can't be written to.
 *
 * Two sizes of OpenAI's Whisper (Apache-2.0), and both know about a hundred
 * languages, though not all well. Tried 2026-12-30 with this engine on people
 * reading out loud (FLEURS), as the share of words that came out wrong. Few
 * clips, so only big differences mean something:
 *
 *                            English   Spanish  French   Hindi
 *   tiny.en, before          10.5%        -       -        -     23 English clips
 *   base                      7.7%      28.7%   25.2%   useless  five of the others
 *   small                       -       26.7%   10.8%    56%
 *
 * English on ten clips: tiny.en 17.0%, base 11.5%, small 7.3%. Small takes
 * three times as long, so only a computer that can keep up gets it.
 *
 * The files are named here instead of asked for by the library, so the size is
 * known before it starts, and what arrives is what was meant.
 */
export const voiceDir = (): string => join(engineDir(), 'whisper');

export interface ModelFile {
  /** In the repository, and in `voiceDir()`. */
  path: string;
  bytes: number;
  sha256: string;
}
export interface EarsModel {
  id: 'base' | 'small';
  /** Pinned to one version of it. */
  from: string;
  files: readonly ModelFile[];
}
const file = (path: string, bytes: number, sha256: string): ModelFile => ({ path, bytes, sha256 });
/* The same in both. */
const TOKENIZER = file('tokenizer.json', 2_480_466, '27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566');
const SOUND = file('preprocessor_config.json', 339, 'a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d');
export const EARS: Record<EarsModel['id'], EarsModel> = {
  base: {
    id: 'base',
    from: 'https://huggingface.co/onnx-community/whisper-base/resolve/27a07b4b52b3a4c5886134bb4320e93e1a4bbc7c',
    files: [
      file('onnx/encoder_model_quantized.onnx', 23_201_314, '5862993336bf33acd23736071aae2b32261d3b1b2f37780194460d4ef974dd46'),
      file('onnx/decoder_model_merged_quantized.onnx', 53_693_315, 'fa3ef9902734ce5ae6f9ef2bdb2ba9a6c4b5785b09f4f420ce036573dc9d090b'),
      TOKENIZER,
      SOUND,
      file('tokenizer_config.json', 282_682, '2e036e4dbacfdeb7242c7d4ec4149f4a16e86026048f94d1637e3a8ee9c6a573'),
      file('config.json', 2_243, 'f4d0608f7d918166da7edb3e188de5ef1bfe70d9802e785d271fd88111e9cf4b'),
      file('generation_config.json', 3_832, '61070cf8de25b1e9256e8e102ded49d8d24a8369ed36ef84fdf21549e68125a0'),
    ],
  },
  small: {
    id: 'small',
    from: 'https://huggingface.co/onnx-community/whisper-small/resolve/36050c46d777d46dc4b5f43f6d90574fc38f8732',
    files: [
      file('onnx/encoder_model_quantized.onnx', 92_326_160, 'a43a83f3c5361cd591cfa7c36f14b43cf7cb22f47a415cc14a8d557be800fa92'),
      file('onnx/decoder_model_merged_quantized.onnx', 156_750_845, 'ec07c3cbb64172c39791e26ee870a65ac22b458c36722bfe2776b3dbf741e0c9'),
      TOKENIZER,
      SOUND,
      file('tokenizer_config.json', 282_683, '2a4c4281cf9f51ac6ccc406fdc711a087afe6530f671fa7b80953edc498275ce'),
      file('config.json', 2_227, '457854d452f17661e197d74aee12b8e74fb75ba30ebfaa7426d0d61ea1e08a18'),
      file('generation_config.json', 3_893, 'f538b28220c6a6d6f1af1458d4141cacb4ef4963df3de98a19490440c412ddf0'),
    ],
  },
};

/** The better one takes 1.7 GB of memory while it listens, and is slow on fewer than eight threads. */
export const earsFor = (threads = availableParallelism(), memory = totalmem()): EarsModel => (threads >= 8 && memory >= 15 * 1024 ** 3 ? EARS.small : EARS.base);

const here = (dir: string, f: ModelFile): boolean => {
  const at = join(dir, f.path);
  return existsSync(at) && statSync(at).size === f.bytes;
};
/** Which one is on this computer, all of it. A download that stopped leaves some files, and some isn't enough. */
export const earsHere = (dir = voiceDir()): EarsModel | null => [EARS.small, EARS.base].find((m) => m.files.every((f) => here(dir, f))) ?? null;

export const downloadBytes = (model = earsFor()): number => model.files.reduce((n, f) => n + f.bytes, 0);

/** Pressing the microphone twice must not start two downloads into one folder. */
let inFlight: Promise<void> | null = null;
export function installVoiceModel(opts: FetchOpts & { model?: EarsModel; /** Off only in tests, whose files are the right length and nothing else. */ sums?: boolean } = {}): Promise<void> {
  return (inFlight ??= run(opts).finally(() => {
    inFlight = null;
  }));
}

/** Everything that isn't here yet. Each file gets its name only once it is whole and is the right one. */
async function run(opts: Parameters<typeof installVoiceModel>[0] = {}): Promise<void> {
  const dir = opts.dir ?? voiceDir();
  const model = opts.model ?? earsFor();
  const total = downloadBytes(model);
  let received = model.files.filter((f) => here(dir, f)).reduce((n, f) => n + f.bytes, 0);
  opts.onProgress?.(received, total);
  for (const f of model.files) {
    if (here(dir, f)) continue;
    const data = await download(`${model.from}/${f.path}`, opts, (n) => {
      received += n;
      opts.onProgress?.(Math.min(received, total), total);
    });
    /* A network's own log-in page answers 200 too, and saved under this name it would fail much later, about something else. */
    if (data.length !== f.bytes || (opts.sums !== false && createHash('sha256').update(data).digest('hex') !== f.sha256)) {
      throw new VoiceInstallFailed('What came back isn’t the listening model. If this network has a log-in page of its own, log in to it first, then try again');
    }
    const at = join(dir, f.path);
    mkdirSync(dirname(at), { recursive: true });
    const temp = `${at}.${process.pid}.part`;
    writeFileSync(temp, data);
    renameSync(temp, at);
  }
}
