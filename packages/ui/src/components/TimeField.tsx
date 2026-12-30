import { useRef } from 'react';
import { Clock } from './Icon.js';
import './select.css';

/**
 * A time input wearing our clothes.
 *
 * `<input type="time">` is worth keeping: it validates, it handles 12- and
 * 24-hour locales without us writing a parser, and it is what a screen reader
 * and a phone keyboard already understand. What is not worth keeping is the
 * chrome -- Chromium paints a grey clock button that ignores every colour in
 * this file, and it is the last thing on screen still drawn by the browser
 * rather than by us.
 *
 * So the native indicator is hidden and replaced with the icon set's own
 * clock, which opens the same picker through `showPicker()`. Where that method
 * does not exist the button simply focuses the field, and typing still works,
 * which is how most people set a time anyway.
 */
export function TimeField({
  value,
  onChange,
  id,
  ariaLabel,
}: {
  value: string;
  onChange: (value: string) => void;
  id?: string;
  ariaLabel?: string;
}): JSX.Element {
  const input = useRef<HTMLInputElement>(null);

  return (
    <div className="time-field">
      <input
        ref={input}
        id={id}
        className="time-field__input"
        type="time"
        value={value}
        aria-label={ariaLabel}
        onChange={(e) => onChange(e.target.value)}
      />
      <button
        type="button"
        className="time-field__pick"
        tabIndex={-1}
        aria-hidden="true"
        onClick={() => {
          const el = input.current;
          if (!el) return;
          // Not in every engine, and not callable without a user gesture --
          // which this click is. Focus is the fallback that always works.
          const picker = (el as HTMLInputElement & { showPicker?: () => void }).showPicker;
          if (typeof picker === 'function') {
            try {
              picker.call(el);
              return;
            } catch {
              /* fall through to focus */
            }
          }
          el.focus();
        }}
      >
        <Clock size={14} />
      </button>
    </div>
  );
}
