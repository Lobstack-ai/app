import { useEffect, useRef, useState } from 'react';
import { useActions } from '../../../state/app.js';
import { prefersReducedMotion } from '../../../lib/presence.js';
import { CompanyLogo } from '../../CompanyLogo.js';
import { useWorn } from '../../custom/Customize.js';
import { CursorArt } from '../../custom/cursors.js';
import { LiveWall } from '../../custom/LiveWall.js';
import { THEMES, wearTheme } from '../../custom/themes.js';
import { useModels } from '../../models.js';
import { G, p } from '../../p.js';
import { Btn } from '../../parts.js';
import { easePrefs } from '../../prefs.js';
import { isLive, wallFile, wallInfo } from '../../wallpaper.js';
import type { Page } from './listings.js';

/** The Store's front window: one thing at a time, on its own picture. */

const EVERY = 9000;
const LOGOS = ['anthropic', 'openai', 'google', 'meta', 'deepseek', 'mistral', 'xai', 'nvidia', 'moonshotai', 'cohere', 'minimax', 'zai', 'microsoft', 'amazon', 'alibaba', 'perplexity', 'groq', 'huggingface', 'cerebras', 'ollama'];
/** A different theme each day, the same one for everybody. */
export const todays = (now = new Date()): (typeof THEMES)[number] => THEMES[1 + (Math.floor((now.getTime() - now.getTimezoneOffset() * 60_000) / 86_400_000) % (THEMES.length - 1))]!;

export function Hero({ go, onOpen }: { go: (page: Page, sub?: string) => void; onOpen: (id: string) => void }): JSX.Element {
  const actions = useActions();
  const v = useModels();
  const worn = useWorn();
  const { still } = easePrefs.use();
  const [at, setAt] = useState(0);
  const [hold, setHold] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const t = todays();
  const on = worn(t);
  const file = wallFile(t.wall);
  const slides = [
    {
      id: 'robotics',
      ink: 'light',
      back: <img src="/store/robotics.webp" alt="" />,
      small: 'New category',
      title: 'Robotics',
      line: 'An agent that watches the fleet, playbooks for faults, and the code real robots run on',
      yes: 'Look Around',
      run: () => go('robotics'),
    },
    {
      id: 'theme',
      ink: wallInfo(t.wall)?.ink ?? 'light',
      back: isLive(t.wall) ? <LiveWall id={t.wall} /> : <img src={file ?? '/desktop/drift-dark.webp'} alt="" />,
      small: 'Today’s theme',
      title: t.name,
      line: `${t.line}. Wallpaper, colors and cursors, in one press`,
      yes: on ? 'More Themes' : 'Put It On',
      run: () => (on ? go('looks') : (wearTheme(t), actions.store.toast('info', `${t.name} is on`, { label: 'More Themes', run: () => go('looks') }))),
      extra: (
        <span className="os-hero-c" style={{ color: 'inherit', ['--c' as string]: 'var(--av-0a)' }}>
          <CursorArt shape={t.cursor} size={40} />
        </span>
      ),
    },
    {
      id: 'smith',
      ink: 'light',
      back: <img src="/store/smith.webp" alt="" className="os-hero-r" />,
      small: 'Premium',
      title: 'Smith writes agents',
      line: 'Say what the job is. It writes the program, tests it, and asks before anything is installed',
      yes: 'Meet Smith',
      run: () => onOpen('premium:engineer'),
    },
    {
      id: 'models',
      ink: 'light',
      back: (
        <span className="os-hero-l">
          {LOGOS.map((id) => (
            <CompanyLogo key={id} id={id} size={64} />
          ))}
        </span>
      ),
      small: 'Models',
      title: v ? `${v.catalog.models.toLocaleString()} models, one list` : 'Every model, one list',
      line: 'Who made it, who sells it and for how much. Bring a key, or run one here for free',
      yes: 'See Every Model',
      run: () => go('models'),
    },
  ];
  useEffect(() => {
    if (hold || still || prefersReducedMotion()) return undefined;
    const timer = setTimeout(() => {
      /* Nobody is looking at it: don't turn the page. */
      if (box.current?.offsetParent && !document.hidden) setAt((n) => (n + 1) % slides.length);
    }, EVERY);
    return () => clearTimeout(timer);
  }, [at, hold, still, slides.length]);
  const s = slides[at]!;
  const step = (by: number): void => setAt((at + by + slides.length) % slides.length);
  return (
    <div ref={box} className="os-hero" data-ink={s.ink} role="group" aria-roledescription="carousel" aria-label="Featured" onPointerEnter={() => setHold(true)} onPointerLeave={() => setHold(false)} onFocus={() => setHold(true)} onBlur={() => setHold(false)}>
      <div className="os-hero-b" key={s.id} aria-hidden="true">
        {s.back}
      </div>
      <div className="os-hero-t" key={`${s.id}t`}>
        <small>{s.small}</small>
        <div className={p('st-hero-h')}>{s.title}</div>
        <p>{s.line}</p>
        <Btn kind="white" onClick={s.run}>
          {s.yes}
        </Btn>
      </div>
      {s.extra ?? null}
      <div className="os-hero-n">
        <button type="button" aria-label="The one before" onClick={() => step(-1)}>
          <G i="chev_l" s={16} />
        </button>
        {slides.map((x, i) => (
          <button key={x.id} type="button" className="os-hero-d" aria-label={x.title} aria-current={i === at || undefined} onClick={() => setAt(i)} />
        ))}
        <button type="button" aria-label="The next one" onClick={() => step(1)}>
          <G i="chev_r" s={16} />
        </button>
      </div>
    </div>
  );
}
