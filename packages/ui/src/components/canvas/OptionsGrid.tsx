import type { DesignOption } from '@harness/core';
import { Spinner } from '../Icon.js';
import { useMediaUrl } from '../preview/hooks.js';

/**
 * The options a bot made side by side (D3): "show me three". Each is a
 * version in one series; Use This makes the one picked the newest. Clicking
 * a picture looks at that option on its own first.
 */
export function OptionsGrid({
  options,
  current,
  latest,
  aspect,
  busy,
  onUse,
  onLook,
}: {
  options: DesignOption[];
  /** The bytes in front of the tab: that option is ringed. */
  current: string | null;
  /** The bytes of the series' newest version: that option is the one in use, so it has no Use This. */
  latest: string | null;
  /** Width over height, so every tile is the design's own shape. */
  aspect: number;
  busy: string | null;
  onUse: (o: DesignOption) => void;
  onLook: (o: DesignOption) => void;
}): JSX.Element {
  return (
    <div className="optgrid" role="list" aria-label="Options">
      {options.map((o) => {
        const front = o.sha256 === current;
        const inUse = o.sha256 === latest;
        return (
          <div key={o.artifactId} role="listitem" className={`optgrid__item${front ? ' is-front' : ''}`}>
            <button
              type="button"
              className="optgrid__shot"
              style={{ aspectRatio: String(aspect) }}
              aria-label={`Look at ${o.label}`}
              onClick={() => onLook(o)}
            >
              <Preview sha256={o.previewSha256} label={o.label} />
            </button>
            <div className="optgrid__row">
              <span className="optgrid__label">
                {o.label}
                {inUse ? <span className="optgrid__front"> · In use</span> : front ? <span className="optgrid__front"> · Looking at</span> : null}
              </span>
              {inUse ? null : (
                <button type="button" className="btn btn--sm optgrid__use" disabled={busy !== null} onClick={() => onUse(o)}>
                  {busy === o.artifactId ? <Spinner /> : null}
                  Use This
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function Preview({ sha256, label }: { sha256: string | null; label: string }): JSX.Element {
  const { value: url, error } = useMediaUrl(sha256 ?? '', 'image/png', `${label}.png`, Boolean(sha256));
  if (!sha256 || error) return <span className="optgrid__none">{sha256 ? 'No preview' : 'Drawing the preview…'}</span>;
  if (!url) return <span className="optgrid__none" aria-hidden="true" />;
  return <img className="optgrid__img" src={url} alt="" draggable={false} />;
}
