import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Bot, ModelChoice, ModelsView } from '@harness/core';
import { useActions } from '../state/app.js';
import { BrandTile, hasBrand } from './Brand.js';
import { CompanyLogo } from './CompanyLogo.js';
import { changeModels, makerOf, modelFor, modelOf, paysWith, planWords, remember, startPlan, useModels } from './models.js';
import { G, p } from './p.js';
import { stage } from './parts.js';

/** The model picker: one button everywhere a model is chosen, and one list. */

const CHECK = 'M5 12l5 5L20 7';
const BOX = 'M12 2l9 5v10l-9 5-9-5V7zM12 12l9-5M12 12v10M12 12L3 7';
const SLIDERS = 'M4 8h9M17 8h3M4 16h3M11 16h9M15 6v4M9 14v4';

export const LobstackTile = ({ size }: { size: number }): JSX.Element => <span className={p('mp-ls')} style={{ width: size, height: size, borderRadius: Math.round(size * 0.24) }} aria-hidden="true" />;

const BRAND_OF: Record<string, string> = { anthropic: 'claude', openai: 'openai', google: 'googlegemini', xai: 'spacexsi', mistral: 'mistralai', openrouter: 'openrouter' };
/** Who made a model that runs here, from its name. */
const LOCAL_BRANDS: ReadonlyArray<readonly [RegExp, string]> = [
  [/nemo/i, 'nvidia'],
  [/qwen|qwq/i, 'qwen'],
  [/gemma/i, 'googlegemini'],
  [/llama/i, 'meta'],
  [/mistral|devstral|codestral/i, 'mistralai'],
  [/gpt-?oss/i, 'openai'],
  [/deepseek/i, 'deepseek'],
];

export function MakerLogo({ maker, name = '', size = 18 }: { maker: string; name?: string; size?: number }): JSX.Element {
  if (maker === 'lobstack') return <LobstackTile size={size} />;
  if (maker === 'local')
    return (
      <span className={p('st-tile')} style={{ width: size, height: size, borderRadius: Math.round(size * 0.24), background: '#2B3040' }} aria-hidden="true">
        <G i="monitor" s={Math.round(size * 0.54)} c="#fff" />
      </span>
    );
  const k = BRAND_OF[maker] ?? maker;
  if (hasBrand(k)) return <BrandTile k={k} size={size} />;
  return <CompanyLogo id={maker} name={name} size={size} />;
}
export function ModelLogo({ model, size = 18 }: { model: ModelChoice; size?: number }): JSX.Element {
  const here = model.maker === 'local' ? LOCAL_BRANDS.find(([re]) => re.test(model.name))?.[1] : undefined;
  return here ? <BrandTile k={here} size={size} /> : <MakerLogo maker={model.maker} size={size} />;
}

interface Place {
  left: number;
  top: number;
  bottom: number;
}

export function ModelButton({
  value,
  onPick,
  who,
  kind = '',
  allow,
  bar = false,
}: {
  /** A model's id. Empty: the default. */
  value: string;
  onPick: (id: string) => void | Promise<unknown>;
  /** Whose model it is, for what is said after. `default` for new jobs. */
  who?: string;
  /** More of the design's classes, like `sm`. */
  kind?: string;
  /** Only these makers, for a coding agent that runs no other. */
  allow?: readonly string[];
  /** In the bar at the top of the screen. */
  bar?: boolean;
}): JSX.Element | null {
  const v = useModels();
  const actions = useActions();
  const button = useRef<HTMLButtonElement>(null);
  const [at, setAt] = useState<Place | null>(null);
  if (!v) return null;
  const id = value || v.default;
  const now = modelOf(v, id);
  const close = (back = false): void => {
    setAt(null);
    if (back) button.current?.focus();
  };
  const press = (): void => {
    if (at) return close();
    const r = button.current!.getBoundingClientRect();
    const s = stage().getBoundingClientRect();
    setAt({ left: r.left - s.left, top: r.top - s.top, bottom: r.bottom - s.top });
  };
  const pick = (m: ModelChoice): void => {
    close(true);
    if (m.id === id) return;
    void Promise.resolve(onPick(m.id)).then((ok) => {
      if (ok === false || !who) return;
      actions.store.toast('info', who === 'default' ? `New jobs use ${m.name}` : `${who} uses ${m.name}`);
    });
  };
  return (
    <>
      {bar ? (
        <button ref={button} type="button" id="tb-model" className={p('tb-mp')} aria-haspopup="listbox" aria-expanded={at !== null} title="Model for new jobs" onClick={press}>
          <ModelLogo model={now} size={14} />
          <span>{now.name}</span>
        </button>
      ) : (
        <button ref={button} type="button" className={p('mp-btn', kind)} aria-haspopup="listbox" aria-expanded={at !== null} aria-label={`Model: ${now.name}`} onClick={press}>
          <ModelLogo model={now} size={20} />
          <span className={p('clip')}>{now.name}</span>
          <G d="M6 9l6 6 6-6" s={12} />
        </button>
      )}
      {at ? <List v={v} current={id} at={at} from={button} {...(allow ? { allow } : {})} onPick={pick} onClose={close} /> : null}
    </>
  );
}

/** What new agents use, and anything that doesn't pick its own. */
export const DefaultModel = ({ bar = false }: { bar?: boolean }): JSX.Element | null => {
  const actions = useActions();
  return <ModelButton value="" who="default" bar={bar} onPick={(model) => changeModels(actions, 'models.set', { model })} />;
};
export function AgentModel({ bot, kind }: { bot: Pick<Bot, 'id' | 'name'>; kind?: string }): JSX.Element | null {
  const v = useModels();
  const actions = useActions();
  return v ? <ModelButton value={modelFor(v, bot.id)} who={bot.name} {...(kind ? { kind } : {})} onPick={(model) => changeModels(actions, 'models.set', { botId: bot.id, model })} /> : null;
}

const WIDTH = 320;
const HEIGHT = 480;

/** A box on the stage beside its button: under it, or over it when there is no room. */
export function useBeside(at: Place, onClose: (back?: boolean) => void, from: React.RefObject<HTMLElement>): { box: React.RefObject<HTMLDivElement>; up: boolean; style: React.CSSProperties } {
  const box = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ up: boolean; top: number }>({ up: false, top: at.bottom + 6 });
  useLayoutEffect(() => {
    const h = Math.min(HEIGHT, box.current!.offsetHeight);
    const below = stage().clientHeight - at.bottom - 12;
    setPlace(below < h && at.top > below ? { up: true, top: Math.max(8, at.top - h - 6) } : { up: false, top: at.bottom + 6 });
  }, [at]);
  useEffect(() => {
    const away = (e: PointerEvent): void => {
      const t = e.target as Node;
      if (!box.current?.contains(t) && !from.current?.contains(t)) onClose();
    };
    globalThis.addEventListener('pointerdown', away, true);
    return () => globalThis.removeEventListener('pointerdown', away, true);
  });
  return { box, up: place.up, style: { left: Math.max(8, Math.min(at.left, stage().clientWidth - WIDTH - 8)), top: place.top } };
}

/** Arrow keys walk the rows, Escape goes back to the button. */
function onKeys(e: React.KeyboardEvent, box: HTMLElement, onClose: (back?: boolean) => void): void {
  const rows = [...box.querySelectorAll<HTMLButtonElement>(`.${p('mp-r')}`)];
  const k = rows.indexOf(document.activeElement as HTMLButtonElement);
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    onClose(true);
  } else if (e.key === 'ArrowDown') {
    e.preventDefault();
    (rows[k + 1] ?? rows[0])?.focus();
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    (k < 0 ? rows.at(-1) : (rows[k - 1] ?? rows.at(-1)))?.focus();
  }
}

export interface Group {
  id: string;
  name: string;
  note: string | null;
  models: ModelChoice[];
  tip: string | null;
}
/** The list, by maker, in the order the makers come. `found`: OpenRouter's answer to what was typed. */
export function groupsOf(v: ModelsView, typed: string, current: string, allow?: readonly string[], found?: { models: readonly ModelChoice[]; found: number } | null): Group[] {
  const q = typed.trim().toLowerCase();
  const out: Group[] = [];
  for (const maker of v.makers) {
    if (allow && !allow.includes(maker.id) && !(allow.includes('openrouter') && v.sellers.some((x) => x.id === maker.id))) continue;
    const all = v.models.filter((m) => m.maker === maker.id);
    if (maker.id === 'openrouter') {
      if (v.openrouterCount === null) continue;
      const mine = current.startsWith('or:') && !q ? [modelOf(v, current)] : [];
      const models = q ? (found?.models ?? []).filter((m) => m.maker === 'openrouter') : [...mine, ...all.filter((m) => m.id !== current).slice(0, 4)];
      if (models.length) out.push({ id: maker.id, name: maker.name, note: q ? `${v.sellers.length ? models.length : (found?.found ?? models.length)} found` : 'Your credits', models, tip: q ? null : `Type a name to search all ${v.openrouterCount}` });
      continue;
    }
    /* A company you added a key for can have hundreds: a few here, and all of them when you type. */
    const added = v.sellers.find((x) => x.id === maker.id);
    if (added && q && found) {
      const hits = found.models.filter((m) => m.maker === maker.id);
      if (hits.length) out.push({ id: maker.id, name: maker.name, note: maker.plan && maker.plan !== 'deepseek' ? 'Your plan' : 'Your key', models: hits, tip: null });
      continue;
    }
    const models = all.filter((m) => !q || `${m.name} ${maker.name}`.toLowerCase().includes(q));
    if (!models.length) continue;
    if (added) {
      out.push({ id: maker.id, name: maker.name, note: maker.plan && maker.plan !== 'deepseek' ? 'Your plan' : 'Your key', models, tip: !q && added.models > models.length ? `Type a name to search all ${added.models}` : null });
      continue;
    }
    const way = models[0]!.pays;
    out.push({ id: maker.id, name: maker.name, note: way === null ? 'Not connected' : way.way === 'gateway' ? 'Pay per use' : null, models, tip: null });
  }
  return out;
}

function List({ v, current, at, from, allow, onPick, onClose }: { v: ModelsView; current: string; at: Place; from: React.RefObject<HTMLElement>; allow?: readonly string[]; onPick: (m: ModelChoice) => void; onClose: (back?: boolean) => void }): JSX.Element {
  const actions = useActions();
  const [typed, setTyped] = useState('');
  const [found, setFound] = useState<{ q: string; models: ModelChoice[]; found: number } | null>(null);
  const { box, up, style } = useBeside(at, onClose, from);
  const q = typed.trim();
  const asks = q !== '' && (v.openrouterCount !== null || v.sellers.length > 0) && (!allow || allow.includes('openrouter'));
  useEffect(() => {
    if (!asks) return undefined;
    let live = true;
    const t = setTimeout(() => {
      actions.transport.request('models.search', { q }).then(
        (r) => {
          remember(r.models);
          if (live) setFound({ q, ...r });
        },
        () => undefined,
      );
    }, 120);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [actions, asks, q]);
  const groups = useMemo(() => groupsOf(v, typed, current, allow, found?.q === q ? found : null), [v, typed, current, allow, found, q]);
  return createPortal(
    <div id="mp" ref={box} className={up ? p('up') : undefined} role="dialog" aria-label="Choose a model" style={style} onKeyDown={(e) => onKeys(e, box.current!, onClose)}>
      <div className={p('mp-top')}>
        <span className={p('mp-q')}>
          <G i="search" s={13} />
          <input
            id="mp-q"
            autoFocus
            value={typed}
            placeholder="Search models"
            autoComplete="off"
            spellCheck={false}
            aria-label="Search models"
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => {
              const first = groups[0]?.models[0];
              if (e.key === 'Enter' && first) {
                e.preventDefault();
                onPick(first);
              }
            }}
          />
        </span>
      </div>
      <div className={p('mp-l')} role="listbox" aria-label="Models">
        {groups.map((g) => (
          <div key={g.id} className={p('mp-g')} role="group" aria-label={g.name}>
            <div className={p('mp-gh')}>
              <MakerLogo maker={g.id} name={g.name} size={28} />
              <b>{g.name}</b>
              {g.note ? <small>{g.note}</small> : null}
            </div>
            {g.models.map((m) => (
              <button key={m.id} type="button" className={p('mp-r', m.id === current && 'on')} role="option" aria-selected={m.id === current} title={paysWith(m)} onClick={() => (m.pays ? onPick(m) : connect(m))}>
                <span className={p('two grow')}>
                  <span className={p('mp-n')}>{m.name}</span>
                  <small>{m.note}</small>
                </span>
                {m.id === current ? <G d={CHECK} s={16} w={2} /> : null}
              </button>
            ))}
            {g.tip ? <p className={p('mp-tip muted')}>{g.tip}</p> : null}
          </div>
        ))}
        {groups.length === 0 ? <p className={p('mp-none muted')}>No model by that name here. The Store has {v.catalog.models.toLocaleString()} more</p> : null}
      </div>
      <div className={p('mp-f')}>
        <button
          type="button"
          onClick={() => {
            onClose();
            actions.store.openSettings('runtime');
          }}
        >
          <G d={SLIDERS} s={16} />
          Manage Models and Plans
        </button>
        <button
          type="button"
          onClick={() => {
            onClose();
            actions.store.set({ apps: { filter: 'all', shelf: 'models', ...(typed.trim() ? { item: `find:${typed.trim()}` } : {}) } });
          }}
        >
          <G d={BOX} s={16} />
          Find More in the Store
        </button>
      </div>
    </div>,
    stage(),
  );

  /** Nothing you have can run it: straight to connecting what does. */
  function connect(m: ModelChoice): void {
    onClose();
    const plan = makerOf(v, m.maker).plan;
    if (plan) actions.store.toast('info', `Connect ${planWords(plan).name} to use ${m.name}`);
    actions.store.openSettings('runtime');
    if (plan) startPlan(plan);
  }
}

/** Coding agents, and whose models each can run. */
export interface CodingAgent {
  id: string;
  name: string;
  brand: string | null;
  by: string;
  makers: readonly string[];
}
export const CODING_AGENTS: readonly CodingAgent[] = [
  { id: 'claude-code', name: 'Claude Code', brand: 'claude', by: 'Anthropic', makers: ['anthropic'] },
  { id: 'codex', name: 'Codex', brand: 'openai', by: 'OpenAI', makers: ['openai'] },
  { id: 'copilot', name: 'Copilot', brand: 'githubcopilot', by: 'GitHub', makers: ['anthropic', 'openai', 'google', 'xai'] },
  { id: 'lobstack', name: 'Lobstack', brand: null, by: 'Lobstack', makers: ['lobstack', 'anthropic', 'openai', 'google', 'xai', 'kimi', 'mistral', 'openrouter', 'local'] },
];
export const CodingLogo = ({ agent, size }: { agent: CodingAgent; size: number }): JSX.Element => (agent.brand ? <BrandTile k={agent.brand} size={size} /> : <LobstackTile size={size} />);

/** Which coding agent works in a project. */
export function CodingAgentButton({ value, onPick }: { value: string; onPick: (id: string) => void }): JSX.Element {
  const actions = useActions();
  const button = useRef<HTMLButtonElement>(null);
  const [at, setAt] = useState<Place | null>(null);
  const now = CODING_AGENTS.find((x) => x.id === value) ?? CODING_AGENTS.at(-1)!;
  return (
    <>
      <button
        ref={button}
        type="button"
        className={p('mp-btn hp')}
        aria-haspopup="listbox"
        aria-expanded={at !== null}
        aria-label={`Coding agent: ${now.name}`}
        onClick={() => {
          const r = button.current!.getBoundingClientRect();
          const s = stage().getBoundingClientRect();
          setAt(at ? null : { left: r.left - s.left, top: r.top - s.top, bottom: r.bottom - s.top });
        }}
      >
        <CodingLogo agent={now} size={20} />
        <span className={p('clip')}>{now.name}</span>
        <G d="M6 9l6 6 6-6" s={12} />
      </button>
      {at ? (
        <CodingList
          at={at}
          current={now.id}
          from={button}
          onClose={(back) => {
            setAt(null);
            if (back) button.current?.focus();
          }}
          onPick={(x) => {
            setAt(null);
            button.current?.focus();
            onPick(x.id);
            actions.store.toast('info', `${x.name} works in this project now`);
          }}
        />
      ) : null}
    </>
  );
}
const MAKER_NAMES: Record<string, string> = { anthropic: 'Anthropic', openai: 'OpenAI', google: 'Google', xai: 'SpaceXSI' };
function CodingList({ at, current, from, onPick, onClose }: { at: Place; current: string; from: React.RefObject<HTMLElement>; onPick: (x: CodingAgent) => void; onClose: (back?: boolean) => void }): JSX.Element {
  const { box, up, style } = useBeside(at, onClose, from);
  useEffect(() => box.current?.querySelector<HTMLElement>(`.${p('on')}`)?.focus(), [box]);
  return createPortal(
    <div id="mp" ref={box} className={up ? p('up') : undefined} role="dialog" aria-label="Choose a coding agent" style={style} onKeyDown={(e) => onKeys(e, box.current!, onClose)}>
      <div className={p('mp-l hp-l')} role="listbox" aria-label="Coding agents">
        {CODING_AGENTS.map((x) => (
          <button key={x.id} type="button" className={p('mp-r', x.id === current && 'on')} role="option" aria-selected={x.id === current} onClick={() => onPick(x)}>
            <CodingLogo agent={x} size={32} />
            <span className={p('two grow')}>
              <span className={p('mp-n')}>{x.name}</span>
              <small>Runs {x.makers.length > 3 ? 'any model' : `${x.makers.map((m) => MAKER_NAMES[m]).join(', ')} models`}</small>
            </span>
            {x.id === current ? <G d={CHECK} s={16} w={2} /> : null}
          </button>
        ))}
      </div>
    </div>,
    stage(),
  );
}
