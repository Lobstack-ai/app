import { useEffect, useState, type RefObject } from 'react';
import { attachmentBytes, loadMediaUrl } from '../../lib/attachmentUrl.js';

export interface Loaded<T> {
  value: T | null;
  error: string | null;
}

const message = (err: unknown, fallback: string): string => (err instanceof Error ? err.message : fallback);

/**
 * Run `make` over a file's bytes, once per file. `enabled` holds the fetch
 * back until the preview is on screen, so a long thread does not pull every
 * file it has ever produced the moment it opens.
 */
export function useFileData<T>(
  sha256: string,
  make: (bytes: Uint8Array) => T | Promise<T>,
  enabled = true,
): Loaded<T> {
  const [state, setState] = useState<Loaded<T>>({ value: null, error: null });
  useEffect(() => {
    if (!enabled) return undefined;
    let live = true;
    setState({ value: null, error: null });
    attachmentBytes(sha256)
      .then((bytes) => make(bytes))
      .then(
        (value) => live && setState({ value, error: null }),
        (err: unknown) => live && setState({ value: null, error: message(err, 'It could not be read.') }),
      );
    return () => {
      live = false;
    };
    // `make` is a pure function of the bytes; the file is the identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sha256, enabled]);
  return state;
}

/** An object URL for audio, video or a raster image; revoked on unmount. */
export function useMediaUrl(sha256: string, mediaType: string, name: string, enabled = true): Loaded<string> {
  const [state, setState] = useState<Loaded<string>>({ value: null, error: null });
  useEffect(() => {
    if (!enabled) return undefined;
    let live = true;
    let made: string | null = null;
    setState({ value: null, error: null });
    loadMediaUrl(sha256, mediaType, name).then(
      (url) => {
        if (!live) {
          URL.revokeObjectURL(url);
          return;
        }
        made = url;
        setState({ value: url, error: null });
      },
      (err: unknown) => live && setState({ value: null, error: message(err, 'It could not be loaded.') }),
    );
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [sha256, mediaType, name, enabled]);
  return state;
}

/**
 * Has this element been on screen? Once true it stays true. Where there is no
 * IntersectionObserver (tests, very old engines) everything counts as seen.
 */
export function useSeen(ref: RefObject<Element>, margin = '300px'): boolean {
  const [seen, setSeen] = useState(() => typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    if (seen) return undefined;
    const el = ref.current;
    if (!el) return undefined;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setSeen(true);
          io.disconnect();
        }
      },
      { rootMargin: margin },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [ref, seen, margin]);
  return seen;
}

/** The theme showing now, so a drawn diagram can be redrawn when it flips. */
export function useThemeKey(): string {
  const read = (): string => {
    const root = globalThis.document?.documentElement;
    const explicit = root?.getAttribute('data-theme');
    if (explicit) return explicit;
    return globalThis.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  };
  const [key, setKey] = useState(read);
  useEffect(() => {
    const root = document.documentElement;
    const update = (): void => setKey(read());
    const mo = new MutationObserver(update);
    mo.observe(root, { attributes: true, attributeFilter: ['data-theme'] });
    const mq = globalThis.matchMedia?.('(prefers-color-scheme: light)');
    mq?.addEventListener?.('change', update);
    return () => {
      mo.disconnect();
      mq?.removeEventListener?.('change', update);
    };
  }, []);
  return key;
}
