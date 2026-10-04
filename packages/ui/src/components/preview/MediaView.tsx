import { Spinner } from '../Icon.js';
import { useMediaUrl } from './hooks.js';

/**
 * Audio or video, played by the webview from a blob typed by the format
 * table. `media-src blob:` in the CSP is there for exactly this.
 */
export function MediaView({
  sha256,
  mediaType,
  name,
  kind,
  enabled = true,
  compact = false,
}: {
  sha256: string;
  mediaType: string;
  name: string;
  kind: 'audio' | 'video' | 'image';
  enabled?: boolean;
  compact?: boolean;
}): JSX.Element {
  const { value: url, error } = useMediaUrl(sha256, mediaType, name, enabled);
  if (error) return <p className="hint err">{error}</p>;
  if (!url) {
    return compact ? (
      <span className={`media-view__wait media-view__wait--${kind}`} aria-hidden="true" />
    ) : (
      <p className="artv__waiting">
        <Spinner /> Loading…
      </p>
    );
  }
  if (kind === 'image') return <img className={compact ? 'media-view__img media-view__img--compact' : 'artv__image'} src={url} alt={name} />;
  if (kind === 'audio') {
    return (
      <div className={`media-view media-view--audio${compact ? ' is-compact' : ''}`}>
        <audio controls preload="metadata" src={url}>
          <track kind="captions" />
        </audio>
      </div>
    );
  }
  return <VideoView url={url} compact={compact} />;
}

/**
 * A video, as the canvas and the thread show it. Never autoplays, and so
 * never starts with sound. `#t=0.1` is a media fragment: the element seeks a
 * tenth of a second in and paints that frame, which is the poster -- WebKit
 * shows a black box for `preload="metadata"` alone, and a generated clip has
 * no separate poster image to show.
 */
export function VideoView({ url, compact = false }: { url: string; compact?: boolean }): JSX.Element {
  return (
    <div className={`media-view media-view--video${compact ? ' is-compact' : ''}`}>
      <video controls preload="metadata" playsInline src={`${url}#t=0.1`}>
        <track kind="captions" />
      </video>
    </div>
  );
}
