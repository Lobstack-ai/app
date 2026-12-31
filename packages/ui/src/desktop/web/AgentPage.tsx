import { useEffect, useRef, useState } from 'react';
import type { LoginRequest, MethodResults } from '@harness/core';
import { useActions } from '../../state/app.js';
import { BotSigil } from '../../components/Sigil.js';
import { browserHelp, useHelpRequest } from '../../components/canvas/browserHelp.js';
import { addressFrom, boxPercent } from '../../components/canvas/browserInput.js';
import { shortAgo } from '../../components/canvas/browserSteps.js';
import { G, p } from '../p.js';
import { Btn, Pop, stage, type MenuRow } from '../parts.js';
import { Address, Around, type BarProps } from './Bar.js';
import { useMyself } from './myself.js';
import { Autofill, Site } from './Pops.js';
import { useAgentPage } from './useAgentPage.js';
import type { Web } from './useWeb.js';
import { shortAddress } from './webText.js';
import { Coming } from './Wrong.js';

type Field = Extract<MethodResults['browser.field'], { box: unknown }>;
const LOGIN = /\b(log ?in|sign ?in|password|credentials?)\b/i;
const lower = (s: string): string => (s ? s[0]!.toLowerCase() + s.slice(1) : s);

/** An agent's tab: its page as it uses it, and the ways to stop it, take over and hand back. */
export function AgentPage({ web, bot, bar, site, onSite, onTitle, onStop, menuAt, onMenu }: {
  web: Web;
  bot: { id: string; name: string };
  bar: BarProps;
  site: boolean;
  onSite: () => void;
  onTitle: (title: string) => void;
  onStop: () => void;
  /** A right-click on its tab. */
  menuAt: { x: number; y: number } | null;
  onMenu: (at: { x: number; y: number } | null) => void;
}): JSX.Element {
  const actions = useActions();
  const live = useAgentPage(bot.id);
  const help = useHelpRequest(bot.id);
  const me = useMyself();
  const [logins, setLogins] = useState<LoginRequest[]>([]);
  const [field, setField] = useState<Field | null>(null);
  const [filled, setFilled] = useState<string | null>(null);
  const [steps, setSteps] = useState<{ x: number; y: number } | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const area = useRef<HTMLDivElement>(null);
  const { mine } = live;
  const wants = logins.find((r) => r.botId === bot.id) ?? null;

  useEffect(() => onTitle(live.title || shortAddress(live.url)), [live.title, live.url]);
  useEffect(() => {
    void actions.ask('login.requests', {}).then((r) => r && setLogins(r));
    return actions.listen('login.requests', ({ requests }) => setLogins(requests));
  }, [actions]);

  /* The saved logins for the box they are in, while they have the page. */
  useEffect(() => {
    if (!mine || live.moved === 0) return setField(null);
    const t = setTimeout(() => void actions.transport.request('browser.field', { botId: bot.id }).then((f) => setField(f.kind ? f : null), () => setField(null)), 260);
    return () => clearTimeout(t);
  }, [mine, live.moved, live.url, actions, bot.id]);

  const handBack = async (said: string): Promise<void> => {
    if (wants) await actions.ask('login.skip', { requestId: wants.id, done: true });
    await live.control('handback');
    actions.store.toast('info', said);
  };
  /* A login that was filled and worked: the page moved on, and asks for no password. The agent goes on by itself. */
  useEffect(() => {
    if (!mine || filled === null || filled === live.url) return undefined;
    const t = setTimeout(
      () =>
        void actions.transport.request('browser.field', { botId: bot.id }).then((f) => {
          if (f.kind || f.asking) return;
          setFilled(null);
          void handBack(`Logged in. ${bot.name} picked up where it left off`);
        }, () => undefined),
      900,
    );
    return () => clearTimeout(t);
  }, [mine, filled, live.url]);

  const take = (): void => {
    void live.control('takeover').then(() => area.current?.querySelector<HTMLElement>('[tabindex]')?.focus({ preventScroll: true }));
  };
  const no = (): void => {
    if (help) void actions.ask('browser.declineHelp', { botId: bot.id }).then((r) => r?.ok && browserHelp.end(bot.id, help.runId));
    else if (wants) void actions.ask('login.skip', { requestId: wants.id });
  };
  const passed = (): void => void actions.ask('browser.continueHelp', { botId: bot.id }).then((r) => r?.ok && help && browserHelp.end(bot.id, help.runId));
  const moveTo = (on: boolean): void => void actions.ask('browser.window', { botId: bot.id, on }).then((r) => r && !r.ok && r.text && actions.store.toast('warn', r.text));

  const face = <BotSigil id={bot.id} name={bot.name} size={22} />;
  const name = <b style={{ fontWeight: 500 }}>{bot.name}</b>;
  const doing = live.steps[0] ? lower(live.steps[0].action.label) : 'looking at a page';
  const check = help?.kind === 'human_check';
  const toLogIn = wants !== null || (help !== null && !check && LOGIN.test(help.reason));
  /* Passed while they had the page: there is nothing left to do in it, so the agent has it back. */
  const until = useRef(0);
  useEffect(() => {
    if (!help && mine && until.current > Date.now()) void handBack(`You’re through. ${bot.name} has the page again`);
    until.current = check && help ? Date.parse(help.expiresAt) : 0;
  }, [check, help, mine]);
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false;

  const strip = mine ? (
    <div className={p('bstrip you')} role="status">
      {face}
      <span className={p('grow clip')} title={help?.reason ?? wants?.reason}>
        You have control. <span className={p('muted')}>{bot.name} is waiting and will pick up where you leave off</span>
      </span>
      <Btn onClick={() => void handBack(`${bot.name} picked up where you left off`)}>Hand Back to {bot.name}</Btn>
    </div>
  ) : help || wants ? (
    <div className={p('bstrip need')} role="status">
      {face}
      <span className={p('grow clip')} title={help?.reason ?? wants?.reason}>
        {name} <span className={p('muted')}>{toLogIn ? 'needs you to log in. It can’t see passwords' : check ? live.windowed ? `needs you: tick the box for ${help?.host ?? 'this site'} in the window that opened. It carries on by itself` : `needs you: ${help?.host ?? 'this site'} wants to see a person. It carries on by itself when you’re through` : `needs you: ${help?.reason ?? ''}`}</span>
      </span>
      {check ? (
        <>
          <Btn kind="ghost" onClick={no}>
            Skip
          </Btn>
          {live.canWindow && !live.windowed ? (
            <Btn kind="white" onClick={() => moveTo(true)}>
              Open in a Window
            </Btn>
          ) : null}
        </>
      ) : null}
      <Btn
        kind={check && live.canWindow && !live.windowed ? '' : 'white'}
        onClick={() => {
          take();
          actions.store.toast('info', `You have control. ${bot.name} waits while you ${toLogIn ? 'log in' : 'help'}`);
        }}
      >
        {toLogIn ? `Log In for ${bot.name}` : 'Take Over'}
      </Btn>
    </div>
  ) : (
    <div className={p('bstrip')}>
      {face}
      <span className={p('grow clip')}>
        {name}{' '}
        <button
          type="button"
          className={`${p('muted')} os-webdoing`}
          title="What it did"
          disabled={!live.steps.length}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            const at = stage().getBoundingClientRect();
            setSteps({ x: r.left - at.left, y: r.bottom - at.top + 8 });
          }}
        >
          {offline ? 'is waiting for the internet' : `is using this tab · ${doing}`}
        </button>
      </span>
      <Btn kind="ghost" onClick={onStop}>
        Stop
      </Btn>
      <Btn onClick={take}>Take Over</Btn>
    </div>
  );

  const rows: MenuRow[] = [
    mine ? { label: `Hand Back to ${bot.name}`, run: () => void handBack(`${bot.name} picked up where you left off`) } : { label: 'Take Over', run: take },
    ...(check ? [{ label: 'I’ve Done the Check', run: passed }] : []),
    ...(help || wants ? [{ label: check ? 'Skip This Site' : `Tell ${bot.name} No`, run: no }] : []),
    { label: `Stop ${bot.name}`, run: onStop },
    null,
    live.windowed ? { label: 'Close Its Own Window', run: () => moveTo(false) } : { label: 'Open in a Window of Its Own', disabled: !live.canWindow, run: () => moveTo(true) },
    { label: 'Open This Page in Your Tab', disabled: !live.url, run: () => bar.onOpen(live.url) },
  ];
  const width = area.current?.clientWidth ?? 0;
  const k = live.size && live.picture.current ? live.picture.current.clientWidth / live.size.w : 1;

  return (
    <>
      <Around
        {...bar}
        back={mine}
        forward={mine}
        reload={mine}
        onStep={(how) => how !== 'stop' && live.send({ kind: 'history', action: how })}
        address={
          <Address
            url={live.url}
            value={draft ?? shortAddress(live.url)}
            readOnly={!mine}
            onSite={onSite}
            onFocus={() => mine && setDraft(live.url)}
            onBlur={() => setDraft(null)}
            onChange={setDraft}
            onGo={() => {
              const to = addressFrom(draft ?? '');
              if (!to) return actions.store.toast('warn', 'Type an address, like example.com');
              live.send({ kind: 'navigate', url: to });
              setDraft(null);
            }}
          />
        }
      />
      {strip}
      <div
        className={p('bpage', !mine && 'driven')}
        ref={area}
        onClick={() => !mine && live.src && actions.store.toast('info', `${bot.name} is using this tab. Take over first`)}
        onContextMenu={(e) => {
          e.preventDefault();
          const at = stage().getBoundingClientRect();
          if (!mine) onMenu({ x: e.clientX - at.left, y: e.clientY - at.top });
        }}
      >
        {live.src && live.size ? (
          <div className="os-webshot" tabIndex={mine ? 0 : undefined} aria-label={mine ? `${bot.name}’s page. You have it: click, type and scroll as on any page` : `${bot.name}’s page, as it uses it`} {...live.hands}>
            <img ref={live.picture} src={live.src} alt={live.title || `The page ${bot.name} is on`} draggable={false} />
            {live.rings.map((r) => (r.action.box ? <span key={r.n} className="os-webring" style={boxPercent(r.action.box, live.size!)} /> : null))}
            {field ? (
              <Autofill
                box={{ x: field.box.x * k, y: field.box.y * k, w: field.box.w * k, h: field.box.h * k }}
                room={width}
                logins={field.logins}
                onFill={(l) =>
                  me.prove('Your PIN, to Fill This In', `${l.username} on ${l.site}. ${bot.name} can’t see it`, async (pin) => {
                    const r = await actions.transport.request('browser.fill', { botId: bot.id, loginId: l.id, ...(pin ? { pin } : {}) });
                    if (!r.ok) throw new Error(r.text);
                    setField(null);
                    setFilled(live.url);
                  })
                }
              />
            ) : null}
          </div>
        ) : live.running === false ? (
          <p className="os-webidle">{bot.name}’s browser is closed. Its page shows here while it browses</p>
        ) : (
          <Coming />
        )}
      </div>
      {site ? <Site web={web} url={live.url} bad={false} permits={{}} tabId={null} agents="Reads pages, asks to log in" onClose={onSite} /> : null}
      {steps ? <Pop at={steps} onClose={() => setSteps(null)} rows={live.steps.map((x) => ({ label: x.action.label, note: shortAgo(x.action.at, Date.now()), run: () => undefined }))} /> : null}
      {menuAt ? <Pop at={menuAt} rows={rows} onClose={() => onMenu(null)} /> : null}
      {me.sheet}
      <p className="sr-only" aria-live="polite">
        {live.steps[0]?.action.label ?? ''}
      </p>
    </>
  );
}
