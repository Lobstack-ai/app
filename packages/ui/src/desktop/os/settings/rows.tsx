import { createContext, useCallback, useContext, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { MethodName, MethodParams, MethodResults, SystemSettingsPage } from '@harness/core';
import { useActions, useAppState } from '../../../state/app.js';
import type { Glyph } from '../../glyphs.js';
import { openSystemSettings } from '../../machine.js';
import { G, p } from '../../p.js';

/** The design's own settings rows, for every page of Settings. */

/** Go to a page of Settings, by its name in SettingsApp's PAGES. */
export const GoContext = createContext<(page: string) => void>(() => undefined);
export const useGo = (): ((page: string) => void) => useContext(GoContext);

export const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** A label with a quieter line, and its control. */
export function Srow({ children, note, end, className }: { children: ReactNode; note?: ReactNode; end?: ReactNode; className?: string }): JSX.Element {
  return (
    <div className={`${p('crow')} ${className ?? ''}`}>
      <span className={p('two grow')}>
        <span>{children}</span>
        {note ? <small>{note}</small> : null}
      </span>
      {end}
    </div>
  );
}

/** A row that starts with an icon on its own tile. */
export function Irow({ i, d, name, note, end, lead }: { i?: Glyph; d?: string; lead?: ReactNode; name: ReactNode; note?: ReactNode; end?: ReactNode }): JSX.Element {
  return (
    <Srow end={end}>
      <span className={p('row g12')}>
        {lead ?? <Sico {...(i ? { i } : {})} {...(d ? { d } : {})} />}
        <span className={p('two')}>
          <span>{name}</span>
          {note ? <small>{note}</small> : null}
        </span>
      </span>
    </Srow>
  );
}
export const Sico = ({ i, d }: { i?: Glyph; d?: string }): JSX.Element => (
  <span className={p('sico')}>
    <G {...(i ? { i } : {})} {...(d ? { d } : {})} s={18} />
  </span>
);

export const Sh3 = ({ children, action }: { children: ReactNode; action?: ReactNode }): JSX.Element => <div className={p('sh3', action !== undefined && 'row')}>{children}{action}</div>;
/** The link at the end of a heading. */
export const Shl = ({ children, ...rest }: { children: ReactNode } & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'className'>): JSX.Element => (
  <button type="button" className={p('link sm')} style={{ marginLeft: 'auto' }} {...rest}>
    {children}
  </button>
);
export const Scard = ({ children, className, style, id }: { children: ReactNode; className?: string; style?: CSSProperties; id?: string }): JSX.Element => (
  <div className={`${p('scard')} ${className ?? ''}`} style={style} id={id}>
    {children}
  </div>
);
export const Muted = ({ children }: { children: ReactNode }): JSX.Element => <p className={p('muted')}>{children}</p>;
export const Lead = ({ children }: { children: ReactNode }): JSX.Element => <p className={p('muted s-lead')}>{children}</p>;
export const Quiet = ({ children }: { children: ReactNode }): JSX.Element => <div className={p('crow muted sm')}>{children}</div>;

export function Tog({ on, label, onChange, disabled = false }: { on: boolean; label: string; onChange: (on: boolean) => void; disabled?: boolean }): JSX.Element {
  return (
    <button type="button" className={p('toggle', on && 'on')} role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)}>
      <i />
    </button>
  );
}
/** A label, a line about it, and its switch. */
export const Trow = ({ name, note, on, onChange, disabled = false }: { name: string; note?: ReactNode; on: boolean; onChange: (on: boolean) => void; disabled?: boolean }): JSX.Element => (
  <Srow note={note} end={<Tog on={on} label={name} onChange={onChange} disabled={disabled} />}>
    {name}
  </Srow>
);

export function Seg<T extends string | number>({ value, options, onPick, className, label }: { value: T | null; options: ReadonlyArray<readonly [T, string]>; onPick: (v: T) => void; className?: string; label?: string }): JSX.Element {
  return (
    <div className={`${p('seg', options.length === 3 && 's3')} ${className ?? ''}`} role="group" aria-label={label}>
      {options.map(([v, name]) => (
        <button key={v} type="button" className={p(value === v && 'on')} aria-pressed={value === v} onClick={() => onPick(v)}>
          {name}
        </button>
      ))}
    </div>
  );
}

/** A slider, filled up to where it is. `onDone` once it is let go, for what is slow to change. */
export function Slider({ value, min = 0, max = 100, step, label, width, words, onChange, onDone }: { value: number; min?: number; max?: number; step?: number; label: string; width?: number; words?: string; onChange?: (v: number) => void; onDone?: (v: number) => void }): JSX.Element {
  const [now, setNow] = useState(value);
  const held = useRef(false);
  useEffect(() => {
    if (!held.current) setNow(value);
  }, [value]);
  const done = (): void => {
    if (held.current) onDone?.(now);
    held.current = false;
  };
  return (
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={now}
      aria-label={label}
      aria-valuetext={words}
      style={{ ...(width ? { width } : {}), '--p': `${((now - min) / (max - min)) * 100}%` } as CSSProperties}
      onChange={(e) => {
        held.current = true;
        const v = Number(e.target.value);
        setNow(v);
        onChange?.(v);
      }}
      onPointerUp={done}
      onKeyUp={done}
      onBlur={done}
    />
  );
}

/** One question under what it is about, before something that can't be put back. */
export function Ask({ title, yes, onYes, onNo, busy = false, children }: { title: string; yes: string; onYes: () => void; onNo: () => void; busy?: boolean; children?: ReactNode }): JSX.Element {
  return (
    <div className={p('pp-box in')} role="alertdialog" aria-label={title} onKeyDown={(e) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      onNo();
    }}>
      <b>{title}</b>
      {children ? <p className={p('muted')}>{children}</p> : null}
      <div className={p('pp-btns')}>
        <button type="button" className={p('btn ghost')} onClick={onNo} disabled={busy} autoFocus>
          Cancel
        </button>
        <button type="button" className={p('btn')} onClick={onYes} disabled={busy}>
          {yes}
        </button>
      </div>
    </div>
  );
}

/** A field in one of the design's boxes. */
export function Field({ label, note, ...rest }: { label: string; note?: string } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'className'>): JSX.Element {
  return (
    <label className={p('pp-f')}>
      <span>{label}</span>
      <input type="text" autoComplete="off" {...rest} />
      {note ? <small className={p('muted')}>{note}</small> : null}
    </label>
  );
}

const PLATFORM: Record<string, string> = { win32: 'Windows', darwin: 'macOS', linux: 'your system' };
export const systemName = (platform: string | undefined): string => PLATFORM[platform ?? ''] ?? 'your system';

/** Settings' pages ask this computer for one thing each, when they open. */
export function useAsk<M extends MethodName>(method: M, params: MethodParams[M]): { got: MethodResults[M] | null; problem: string | null; put: (v: MethodResults[M]) => void; again: () => Promise<void> } {
  const actions = useActions();
  const { status } = useAppState();
  const [got, put] = useState<MethodResults[M] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const key = JSON.stringify(params);
  const again = useCallback(async (): Promise<void> => {
    try {
      put(await actions.transport.request(method, JSON.parse(key) as MethodParams[M]));
      setProblem(null);
    } catch (err) {
      setProblem(errorText(err));
    }
  }, [actions, method, key]);
  useEffect(() => {
    if (status === 'open') void again();
  }, [again, status]);
  return { got, problem, put, again };
}

/** Do one thing on this computer. When it isn't ours to do, say so and open the system's own page. */
export function useDo(): <M extends MethodName>(method: M, params: MethodParams[M], page?: SystemSettingsPage) => Promise<MethodResults[M] | null> {
  const actions = useActions();
  return useCallback(
    async (method, params, page) => {
      try {
        return await actions.transport.request(method, params);
      } catch (err) {
        if (page) actions.store.toast('warn', errorText(err), { label: 'Open Settings', run: () => void openSystemSettings(actions, page) });
        else actions.store.toast('warn', errorText(err));
        return null;
      }
    },
    [actions],
  );
}

/** While a page waits for the computer, or when it said no. */
export function Waiting({ problem, again, words = 'Asking this computer…' }: { problem: string | null; again: () => unknown; words?: string }): JSX.Element {
  return (
    <Scard>
      <div className={p('crow', !problem && 'muted sm')}>
        {problem ? (
          <>
            <span className={p('grow')}>{problem}</span>
            <button type="button" className={p('btn')} onClick={() => void again()}>
              Try Again
            </button>
          </>
        ) : (
          <>
            <span className={p('spin')} />
            {words}
          </>
        )}
      </div>
    </Scard>
  );
}

const GB = 1024 ** 3;
export const bytes = (n: number): string => (n >= 1000 * GB ? `${(n / (1000 * GB)).toFixed(n >= 10_000 * GB ? 0 : 1).replace(/\.0$/, '')} TB` : n >= GB ? `${Math.round(n / GB)} GB` : n >= 1024 ** 2 ? `${Math.round(n / 1024 ** 2)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
/** "Today, 3:00 AM", "Yesterday…", "Monday…", "Dec 20…". */
export function dayAndTime(iso: string, now = new Date()): string {
  const at = new Date(iso);
  const day = (d: Date): number => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const ago = Math.round((day(now) - day(at)) / 86_400_000);
  const name = ago === 0 ? 'Today' : ago === 1 ? 'Yesterday' : ago > 1 && ago < 7 ? at.toLocaleDateString(undefined, { weekday: 'long' }) : at.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  return `${name}, ${at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`;
}
