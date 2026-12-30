import { useEffect, useId, useRef, useState } from 'react';
import { focusFirstItem, onMenuKeyDown } from '../Menu.js';
import { Minus, Plus } from '../Icon.js';
import { Tooltip } from '../Tooltip.js';
import { usePresence } from '../../lib/presence.js';
import { isMacPlatform } from '../../lib/shortcuts.js';
import { percent } from './zoom.js';
import type { StageApi } from './Stage.js';

/**
 * − 42% +, compact. The percentage opens Fit / 50% / 100% / 200%; a
 * double-click on it is Fit. The keys (⌘0, ⌘1, ⌘+, ⌘−) are the shell's,
 * listed in the menu so they can be found.
 */
export function ZoomControl({ stage }: { stage: StageApi }): JSX.Element {
  const [open, setOpen] = useState(false);
  const presence = usePresence(open);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();
  const mod = isMacPlatform() ? '⌘' : 'Ctrl+';

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e: MouseEvent): void => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    globalThis.addEventListener('mousedown', onDown);
    focusFirstItem(box.current);
    return () => globalThis.removeEventListener('mousedown', onDown);
  }, [open]);

  const choose = (fn: () => void): void => {
    setOpen(false);
    fn();
    button.current?.focus();
  };
  const items: Array<{ label: string; key: string; on: boolean; run: () => void }> = [
    { label: 'Fit', key: `${mod}0`, on: stage.isFit, run: stage.toFit },
    { label: '50%', key: '', on: !stage.isFit && Math.abs(stage.scale - 0.5) < 0.005, run: () => stage.to(0.5) },
    { label: '100%', key: `${mod}1`, on: !stage.isFit && Math.abs(stage.scale - 1) < 0.005, run: () => stage.to(1) },
    { label: '200%', key: '', on: !stage.isFit && Math.abs(stage.scale - 2) < 0.005, run: () => stage.to(2) },
  ];

  return (
    <div className="zoomctl" role="group" aria-label="Zoom">
      <Tooltip tip="Zoom out" side="bottom">
        <button type="button" className="zoomctl__btn" aria-label="Zoom out" onClick={stage.zoomOut}>
          <Minus size={13} />
        </button>
      </Tooltip>
      <div className="menu zoomctl__menu" ref={box}>
        <button
          type="button"
          ref={button}
          className={`zoomctl__pct${stage.isFit ? ' is-fit' : ''}`}
          aria-label={`Zoom ${percent(stage.scale)}${stage.isFit ? ', fitted' : ''}. Choose a zoom`}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-controls={open ? id : undefined}
          title="Double-click to fit"
          onClick={(e) => {
            if (e.detail === 2) {
              setOpen(false);
              stage.toFit();
              return;
            }
            setOpen((v) => !v);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setOpen(true);
            }
          }}
        >
          {percent(stage.scale)}
        </button>
        {presence.mounted ? (
          <div
            className="menu__pop zoomctl__pop"
            id={id}
            role="menu"
            aria-label="Zoom"
            data-state={presence.state}
            onAnimationEnd={presence.onAnimationEnd}
            onKeyDown={(e) =>
              onMenuKeyDown(e, (why) => {
                setOpen(false);
                if (why === 'escape') button.current?.focus();
              })
            }
          >
            {items.map((item) => (
              <button
                key={item.label}
                type="button"
                role="menuitem"
                aria-label={item.on ? `${item.label}, now` : item.label}
                className={`menu__item zoomctl__item${item.on ? ' is-on' : ''}`}
                onClick={() => choose(item.run)}
              >
                <span>{item.label}</span>
                {item.key ? <span className="zoomctl__key">{item.key}</span> : null}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      <Tooltip tip="Zoom in" side="bottom">
        <button type="button" className="zoomctl__btn" aria-label="Zoom in" onClick={stage.zoomIn}>
          <Plus size={13} />
        </button>
      </Tooltip>
    </div>
  );
}
