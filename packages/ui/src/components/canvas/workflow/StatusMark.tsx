import type { Mark } from './history.js';

/*
 * A status as a shape, in ink only. The canvas spends no colour on state, so
 * each one is told apart by its form -- a filled disc is done, a cross is
 * failed, a pause is waiting on you -- and is always set beside the word that
 * says it (the shape is never the only carrier).
 */

const R = 6.25;

export function StatusMark({ mark, size = 14, label }: { mark: Mark; size?: number; label?: string }): JSX.Element {
  return (
    <svg
      className={`smark smark--${mark}`}
      width={size}
      height={size}
      viewBox="0 0 16 16"
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      focusable="false"
    >
      {mark === 'done' ? (
        <>
          <circle cx="8" cy="8" r={R + 0.75} className="smark__fill" />
          <path d="M5.2 8.3 7.1 10.1 10.9 6" className="smark__knock" />
        </>
      ) : (
        <circle cx="8" cy="8" r={R} className="smark__ring" />
      )}
      {mark === 'running' ? <circle cx="8" cy="8" r="2.4" className="smark__dot" /> : null}
      {mark === 'waiting' ? <path d="M6.6 5.6v4.8M9.4 5.6v4.8" className="smark__ink" /> : null}
      {mark === 'failed' ? <path d="M5.9 5.9l4.2 4.2M10.1 5.9l-4.2 4.2" className="smark__ink" /> : null}
      {mark === 'refused' ? <path d="M5.4 8h5.2" className="smark__ink" /> : null}
      {mark === 'cancelled' ? <rect x="6" y="6" width="4" height="4" rx="0.6" className="smark__solid" /> : null}
    </svg>
  );
}
