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
  return (
    <div className={`media-view media-view--video${compact ? ' is-compact' : ''}`}>
      <video controls preload="metadata" playsInline src={url}>
        <track kind="captions" />
      </video>
    </div>
  );
}
