import { hear } from './speech.js';

/** Turning a recording into text. The service on this computer does it (server voice/hear.ts), so nothing you say is sent anywhere. */
export type TranscribeFailure = 'no-speech' | 'failed';
export const TRANSCRIBE_MESSAGE: Record<TranscribeFailure, string> = {
  'no-speech': 'Nothing was said that could be made out.',
  failed: 'The recording could not be turned into text.',
};
export class TranscriptionFailed extends Error {
  constructor(
    readonly reason: TranscribeFailure,
    said?: string,
  ) {
    super(said ?? TRANSCRIBE_MESSAGE[reason]);
  }
}

/** 16-bit sound, in base64: a third of the size of what the recorder holds. */
export function packed(samples: Float32Array): string {
  const pcm = new DataView(new ArrayBuffer(samples.length * 2));
  samples.forEach((x, i) => pcm.setInt16(i * 2, Math.round(Math.max(-1, Math.min(1, x)) * 32767), true));
  const bytes = new Uint8Array(pcm.buffer);
  let out = '';
  /* A few thousand at a time: a long recording is more arguments than a call takes. */
  for (let i = 0; i < bytes.length; i += 0x2000) out += String.fromCharCode(...bytes.subarray(i, i + 0x2000));
  return btoa(out);
}

/**
 * The model will make up a sentence for silence, and "you" or a bare full stop
 * are its favourites. An answer with no letter in it is nothing heard;
 * record.ts already refuses a clip too short to be speech.
 */
export async function transcribe(samples: Float32Array, ask: (audio: string) => Promise<string> = hear): Promise<string> {
  let text: string;
  try {
    text = (await ask(packed(samples))).trim();
  } catch (err) {
    throw new TranscriptionFailed('failed', err instanceof Error && err.message ? err.message : undefined);
  }
  if (!/[\p{L}\p{N}]/u.test(text)) throw new TranscriptionFailed('no-speech');
  return text;
}
