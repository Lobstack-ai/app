/** Getting the files that speak and listen, for speak.ts, model.ts and runtime.ts. */

/** Why one could not be fetched, in words for the person who asked for it. */
export class VoiceInstallFailed extends Error {}

export interface FetchOpts {
  dir?: string;
  get?: (url: string) => Promise<Response>;
  onProgress?: (received: number, total: number) => void;
  /** Between tries when the host says it is busy. */
  wait?: (ms: number) => Promise<void>;
}
const pause = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

/** One file's bytes, reported as they come. A host that says "too many at once" is asked again, more slowly. */
export async function download(url: string, opts: FetchOpts, onBytes: (n: number) => void): Promise<Buffer> {
  for (let tried = 0; ; tried += 1) {
    let res: Response;
    try {
      res = await (opts.get ?? fetch)(url);
    } catch {
      throw new VoiceInstallFailed('It couldn’t be downloaded. Check the internet connection, then try again');
    }
    if ((res.status === 429 || res.status === 503) && tried < 5) {
      await res.body?.cancel().catch(() => undefined);
      const said = Number(res.headers.get('retry-after'));
      await (opts.wait ?? pause)(Math.min(60_000, said > 0 ? said * 1000 : 4000 * 2 ** tried));
      continue;
    }
    if (!res.ok || !res.body) throw new VoiceInstallFailed(`It couldn’t be downloaded. The site answered ${res.status}. Try again in a few minutes`);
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
