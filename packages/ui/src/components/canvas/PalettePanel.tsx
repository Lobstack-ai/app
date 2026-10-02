import { useEffect, useRef, useState } from 'react';
import type { DesignInfo } from '@harness/core';
import { Check, CopyIcon, Cross, Spinner } from '../Icon.js';
import { isPaintable } from './design.js';

/**
 * A design's palette and type (D4): every swatch with its variable and value
 * (click to copy the value), the fonts it asks for, and Keep This Palette,
 * which saves it as taste so new designs start from it.
 *
 * The swatch is the one place colour comes from content, as the house rule
 * allows: it is painted from the design's own value, inline.
 */
export function PalettePanel({
  info,
  onKeep,
  onClose,
  onCopy,
}: {
  info: DesignInfo;
  /** Resolves true when it was kept; it says what went wrong itself. */
  onKeep: () => Promise<boolean>;
  onClose: () => void;
  onCopy: (value: string) => Promise<boolean>;
}): JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [kept, setKept] = useState(false);

  useEffect(() => {
    box.current?.querySelector<HTMLElement>('button')?.focus();
    const onDown = (e: MouseEvent): void => {
      const t = e.target as Element | null;
      if (box.current?.contains(t) || t?.closest?.('[data-palette-toggle]')) return;
      onClose();
    };
    globalThis.addEventListener('mousedown', onDown);
    return () => globalThis.removeEventListener('mousedown', onDown);
  }, [onClose]);

  useEffect(() => {
    if (!copied) return undefined;
    const t = setTimeout(() => setCopied(null), 1400);
    return () => clearTimeout(t);
  }, [copied]);

  return (
    <div
      className="palette-panel"
      ref={box}
      role="dialog"
      aria-label="Palette and type"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <div className="palette-panel__head">
        <span className="palette-panel__title">Palette{info.paletteName ? <span className="palette-panel__from"> · {info.paletteName}</span> : null}</span>
        <button type="button" className="palette-panel__close" aria-label="Close the palette" onClick={onClose}>
          <Cross size={12} />
        </button>
      </div>
      {info.palette.length ? (
        <ul className="palette-panel__swatches">
          {info.palette.map((p) => (
            <li key={p.name}>
              <button
                type="button"
                className="palette-panel__swatch"
                aria-label={`Copy ${p.name}, ${p.value}`}
                onClick={() =>
                  void onCopy(p.value).then((ok) => {
                    if (ok) setCopied(p.name);
                  })
                }
              >
                <span
                  className={`palette-panel__chip${isPaintable(p.value) ? '' : ' is-blank'}`}
                  style={isPaintable(p.value) ? { background: p.value } : undefined}
                  aria-hidden="true"
                />
                <span className="palette-panel__name">{p.name}</span>
                <span className="palette-panel__value">{p.value}</span>
                <span className="palette-panel__copy" aria-hidden="true">
                  {copied === p.name ? <Check size={12} /> : <CopyIcon size={12} />}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="palette-panel__none">This design declares no colours of its own.</p>
      )}
      {info.fonts.length ? (
        <>
          <p className="palette-panel__label">Type</p>
          <ul className="palette-panel__fonts">
            {info.fonts.map((f) => (
              <li key={f} className="palette-panel__font">
                <span className="palette-panel__sample" style={{ fontFamily: `"${f.replace(/"/g, '')}", var(--font)` }} aria-hidden="true">
                  Aa
                </span>
                <span className="palette-panel__fontname">{f}</span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <div className="palette-panel__foot">
        <span className="palette-panel__hint" role="status">
          {copied ? 'Copied.' : kept ? 'New designs start from it.' : 'Click a colour to copy it.'}
        </span>
        <button
          type="button"
          className="btn btn--sm"
          disabled={busy || kept || !info.palette.length}
          onClick={() => {
            setBusy(true);
            void onKeep()
              .then((ok) => setKept(ok))
              .finally(() => setBusy(false));
          }}
        >
          {busy ? <Spinner /> : kept ? <Check size={12} /> : null}
          {kept ? 'Kept' : 'Keep This Palette'}
        </button>
      </div>
    </div>
  );
}
