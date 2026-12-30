import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { botTemplate, teamTemplate, templateAvatar } from '@harness/core';
import { useActions, useAppState } from '../../../state/app.js';
import { openInLobstack } from '../../../lib/openUrl.js';
import { paysWith, useModels } from '../../models.js';
import type { Glyph } from '../../glyphs.js';
import { G, p } from '../../p.js';
import { Btn, Link } from '../../parts.js';
import { AppAgents, AppAsks, AppTools, Connection } from './AppPart.js';
import { fits, gb, skillText, useLine, type Listing } from './listings.js';
import { ActButton, Blk, Card, Face, Sec, tintOf, type Act } from './parts.js';
import { canRate, RateIt, useStars } from './Ratings.js';
import { WallThumb } from '../../Wall.js';
import { ProgramWords } from './Programs.js';
import { SkillAgents, SkillVersions, SkillWords } from './SkillPart.js';
import type { Here } from './here.js';

/** One listing's page: what it is, what it can touch, and what you can do with it here. */
export function ItemPage({
  l,
  connectorId,
  here,
  act,
  like,
  actOf,
  onOpen,
  onConnector,
  onAnother,
  onRemove,
  onReport,
  onMaker,
}: {
  l: Listing;
  connectorId: string | null;
  here: Here;
  act: Act;
  like: readonly Listing[];
  actOf: (l: Listing) => Act;
  onOpen: (id: string) => void;
  onConnector: (id: string) => void;
  onAnother: () => void;
  onRemove: (() => void) | null;
  onReport: () => void;
  onMaker: () => void;
}): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const models = useModels();
  const top = useRef<HTMLDivElement>(null);
  const stars = useStars(l.id);
  const entry = l.app?.entry;
  const connector = l.app ? state.connectors.find((c) => c.id === (connectorId ?? l.app!.connectorId)) : undefined;
  const skill = l.skill?.skillId ? state.skills.find((s) => s.id === l.skill!.skillId) : undefined;
  const size = l.model ? here.sizes[l.model.tag] : undefined;
  const room = l.model ? fits(size, here.detect) : null;
  const asks = l.touch.filter((t) => t[0] === 'ask').length;
  const jump = (part: string): void => top.current?.parentElement?.querySelector(`[data-part="${part}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  useEffect(() => {
    top.current?.closest('[class*="st-body"]')?.scrollTo({ top: 0 });
  }, [l.id]);

  /* What decides it for most people, in a few words each. */
  const facts: Array<[icon: Glyph, says: string]> = [
    l.model ? ['monitor', size ? `${gb(size)} to download` : 'Runs on this computer'] : l.pack ? ['code', `${l.pack.lang} · ${l.pack.version}`] : l.program ? ['check', `${l.program.tests} tests of its own`] : l.app ? [entry?.transport === 'stdio' ? 'monitor' : 'globe', entry?.transport === 'stdio' ? 'Runs on this computer' : 'Online'] : ['user', l.kind],
    l.model && room ? [room.ok ? 'check' : 'warn', { true: room.tight ? 'A tight fit here' : 'Fits this computer', false: `Needs ${room.needGb} GB of memory` }[String(room.ok) as 'true' | 'false']] : asks > 0 ? ['shield', 'Asks you first'] : l.touch.some((x) => x[0] === 'yes') ? ['shield', 'Only does what it says'] : ['lock', l.model ? 'Never goes online' : 'Touches nothing'],
    ['coin', l.service ? l.kind : l.id.startsWith('coder:') ? 'Your own plan' : l.app ? 'Free here' : 'Free'],
  ];

  const warn = l.cannot ?? (connector?.status === 'error' ? `${l.name} isn’t working. ${connector.statusMessage?.split('\n')[0] ?? 'Its log-in may have run out'}` : l.update ? 'New words are ready for it. They wait for your yes' : room && !room.ok ? `Needs about ${room.needGb} GB of memory. This computer has ${room.haveGb}` : room?.tight ? 'Fits on this computer, but leaves little memory for anything else' : null);
  const about = beyond(l.about, l.line);
  const says = l.template?.systemPrompt ?? (l.skill && !skill ? skillText(l.skill.key) : null);

  const by = l.ours && l.shelf !== 'apps' ? 'Lobstack' : (l.maker ?? (l.ours ? 'Lobstack' : 'You'));
  const info: Array<[string, string] | null> = [
    ['Made by', l.app ? `Lobstack, for ${l.name}` : by],
    ['Category', l.sub],
    ['Runs on', l.model || l.program || l.shelf === 'agents' ? 'This computer' : entry?.transport === 'http' && entry.url && URL.canParse(entry.url) ? new URL(entry.url).host : l.service ? l.service.host : 'This computer'],
    ['Price', l.service ? l.service.prices.join(' or ') || 'By the call' : l.id.startsWith('coder:') ? 'Your own plan' : l.shelf === 'agents' ? 'Free. It uses the model you pick' : l.app ? 'Free here. The app itself may charge you' : 'Free'],
    l.app ? ['Agents that have it', String(state.bots.filter((b) => !b.archived && connector && b.connectorIds.includes(connector.id)).length)] : null,
    l.program ? ['Written in', `Astac · ${l.program.version}`] : skill ? ['Version', String(skill.currentVersion ?? 1)] : l.pack ? ['Version', `${l.pack.version}, pinned`] : null,
  ];

  return (
    <div className="os-it" style={{ '--item': tintOf(l) } as CSSProperties}>
      <header ref={top} className="os-it-h">
        {l.photo ? <img className="os-it-photo" src={`/store/robots/${l.photo}.webp`} alt="" /> : null}
        <div className="os-it-id">
          <Face mark={l.mark} size={l.photo ? 72 : 96} name={l.name} />
          <div className="os-it-t">
            <h1>{l.name}</h1>
            <p>{l.line}</p>
            {by !== l.name ? (
              <button type="button" className={p('link')} onClick={onMaker}>
                {by}
              </button>
            ) : null}
          </div>
          <ActButton act={act} name={l.name} big />
        </div>
        <ul className="os-it-f">
          {stars ? (
            <li>
              <G d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.9l-5.2 2.8 1-5.9L3.5 9.7l5.9-.8z" s={16} />
              {stars.average.toFixed(1)} from {stars.count === 1 ? 'one person' : `${stars.count.toLocaleString()} people`}
            </li>
          ) : null}
          {facts.map(([icon, says]) => (
            <li key={says}>
              <G i={icon} s={16} />
              {says}
            </li>
          ))}
        </ul>
      </header>
      {warn ? (
        <div className={p('st-fit slow')}>
          <G i="warn" s={16} />
          <span>{warn}</span>
          {l.update ? (
            <Btn kind="sm" onClick={() => onOpen('page:updates')}>
              Review Update
            </Btn>
          ) : connector?.status === 'error' ? (
            <Btn kind="sm" onClick={() => jump('connection')}>
              Fix It
            </Btn>
          ) : null}
        </div>
      ) : null}
      <div className="os-it-b">
      <div className="os-it-m">
      {about ? <About text={about} /> : null}
      {l.model ? (
        <Blk title="On This Computer" note={here.detect ? `${Math.round(here.detect.hardware.ramMb / 1024)} GB${here.detect.hardware.gpus[0] ? ` · ${here.detect.hardware.gpus[0].name}` : ''}` : 'Reading…'}>
          {room ? (
            <div className={p('mq-mem')}>
              <div className={p('pbar')} style={{ height: 8 }}>
                <i data-over={!room.ok || undefined} style={{ width: `${Math.min(100, (room.needGb / room.haveGb) * 100)}%` }} />
              </div>
              <small className={p('muted')}>
                Uses about {room.needGb} of {room.haveGb} GB while it works
              </small>
            </div>
          ) : (
            <p className={p('muted')}>Its size shows here once Ollama’s library answers</p>
          )}
          <div className={p('mq-hw')}>
            <b>Runs with</b>
            <span className={p('muted')}>{here.detect?.ollama.running ? `Ollama ${here.detect.ollama.version ?? ''}, which is open on this computer` : 'Ollama, a free app. It isn’t open on this computer'}</span>
          </div>
          {here.detect ? (
            <div className={p('mq-hw')}>
              <b>{here.detect.hardware.gpus.length > 0 ? 'Graphics' : 'Processor'}</b>
              <span className={p('muted')}>{here.detect.hardware.gpus[0]?.name ?? 'Works everywhere, and slowest'}</span>
            </div>
          ) : null}
        </Blk>
      ) : null}
      {l.team ? <TeamJobs id={l.team} /> : null}
      {l.id.startsWith('coder:') && models ? (
        <Blk title="Models" note="On your own plan there">
          <div className={p('mq-t')}>
            {models.models
              .filter((m) => m.maker === { 'claude-code': 'anthropic', codex: 'openai' }[l.id.slice(6)] )
              .slice(0, 8)
              .map((m) => (
                <div key={m.id} className={p('mq-r')}>
                  <span className={p('two grow')}>
                    <span>{m.name}</span>
                    <small className={p('muted')}>{m.note}</small>
                  </span>
                  <small className={p('muted')}>{paysWith(m)}</small>
                </div>
              ))}
          </div>
        </Blk>
      ) : null}
      {l.pack ? (
        <Blk title={`Use It in ${l.pack.lang}`}>
          <pre className={p('st-src mq-src')}>{useLine(l)}</pre>
        </Blk>
      ) : null}
      {l.program ? <ProgramWords x={l.program} onAgain={l.have ? onAnother : null} /> : null}
      {l.wall ? (
        <div className="os-wbig">
          <WallThumb wall={l.wall} />
        </div>
      ) : null}
      {connector ? <Connection key={`c${connector.id}`} connector={connector} entry={entry} onPick={onConnector} onAnother={entry && !l.app!.soon ? onAnother : null} /> : null}
      {connector ? <AppAgents key={connector.id} connector={connector} name={l.name} /> : null}
      <AppAsks entry={entry} />
      {l.app ? <AppTools key={`t${connector?.id ?? ''}`} connector={connector} entry={entry} /> : null}
      {skill ? (
        <>
          <SkillAgents skill={skill} />
          <SkillWords key={skill.id} skill={skill} />
          <SkillVersions skill={skill} />
        </>
      ) : null}
      <Blk id="touch" title="What It Can Touch" note={l.team ? 'All of them together. Change it any time on each agent’s page' : l.shelf === 'agents' ? 'You check this again before you make it, and change it any time on its page' : l.app ? 'Lobstack holds every agent to this' : 'Nothing more than this'}>
        <div className="os-can">
          {(
            [
              ['yes', 'check', 'Can', 'Nothing on its own'],
              ['ask', 'warn', 'Asks you first', 'Nothing. It never stops to ask'],
              ['no', 'x', 'Can’t', 'Anything not listed here'],
            ] as const
          ).map(([k, icon, title, none]) => {
            const some = l.touch.filter((t) => t[0] === k);
            return (
              <div key={k} data-k={k}>
                <b>
                  <G i={icon} s={16} />
                  {title}
                </b>
                {some.length > 0 ? some.map((t) => <span key={t[1]}>{t[1]}</span>) : <span className={p('muted')}>{none}</span>}
              </div>
            );
          })}
        </div>
      </Blk>
      {says ? (
        <Blk title={l.template ? 'What It’s Told' : 'What It Says'} note={l.template ? 'Every word, before you make it. You can change it after' : 'Every word, before you get it'}>
          <pre className={`${p('st-src')} os-says`}>{says.replace(/^---[\s\S]*?---\s*/, '')}</pre>
        </Blk>
      ) : null}
      {canRate(l.id) ? <RateIt listing={l.id} name={l.name} have={l.have} /> : null}
      </div>
      <aside className="os-it-s">
        <dl>
          {info
            .filter((x) => x !== null)
            .map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
        </dl>
        {l.have && onRemove ? (
          <div className="os-it-r">
            <small>{l.service ? 'Agents can pay it without asking, up to what you said' : l.app ? 'Everything agents do with it is in their receipts' : l.model ? `In Ollama${size ? ` · ${gb(size)}` : ''}` : 'Agents you gave it to follow it'}</small>
            <Btn kind="sm subtle" onClick={onRemove}>
              {l.service ? 'Take It Back' : l.app ? 'Disconnect' : 'Uninstall'}
            </Btn>
          </div>
        ) : null}
        <div className="os-it-l">
          {l.pack || l.model ? <Link onClick={() => void openInLobstack(pageOf(l)!)}>{l.maker} Website</Link> : null}
          <Link onClick={onReport}>Report a Problem</Link>
        </div>
        {l.maker && l.shelf !== 'lob' ? (
          <small>
            {l.app ? `Lobstack makes the part your agents use. Not made by or affiliated with ${l.maker}. ${l.maker} and its logo are trademarks of their owner.` : `Listed by Lobstack, not by ${l.maker}. Lobstack isn’t affiliated with ${l.maker}. Its name and logo are trademarks of their owner.`}
          </small>
        ) : null}
      </aside>
      </div>
      {like.length > 0 ? (
        <Sec title={l.ours && l.shelf !== 'apps' ? 'More from Lobstack' : 'You Might Also Like'}>
          <div className={p('st-grid')}>
            {like.map((x) => (
              <Card key={x.id} l={x} act={actOf(x)} onOpen={() => onOpen(x.id)} />
            ))}
          </div>
        </Sec>
      ) : null}
    </div>
  );
}

/** What it is, without saying the line at the top again. */
export const beyond = (about: string, line: string): string => {
  const head = line.trim().replace(/\.$/, '');
  return about.trim().toLowerCase().startsWith(head.toLowerCase()) ? about.trim().slice(head.length).replace(/^[\s.]+/, '') : about.trim();
};

/** Where a package or a model lives, on its own site. */
/** What a team can be asked to run from start to finish, and who has each part. */
function TeamJobs({ id }: { id: string }): JSX.Element | null {
  const team = teamTemplate(id);
  const [open, setOpen] = useState<string | null>(null);
  if (!team) return null;
  const who = (agent: string): string => botTemplate(agent)?.name ?? 'An agent';
  return (
    <>
      <Blk title="Who’s on It">
        <div className="os-tj-w">
          {team.agents.map((a) => (
            <span key={a} className="os-tj-a">
              <Face mark={{ k: 'face', id: a, name: who(a), avatar: templateAvatar(a) }} size={36} name={who(a)} />
              <span className={p('two')}>
                <b>{who(a)}</b>
                <small className={p('muted')}>{(botTemplate(a)?.role ?? '').replace(/^./, (c) => c.toUpperCase())}</small>
              </span>
            </span>
          ))}
        </div>
      </Blk>
      <Blk title="Jobs It Knows" note="Each one runs in order. You can change the steps once the team is yours">
        <div className={p('gl')}>
          {team.plays.map((play) => (
            <div key={play.id}>
              <button type="button" className={`${p('gl-r')} os-tj-r`} aria-expanded={open === play.id} onClick={() => setOpen(open === play.id ? null : play.id)}>
                <span className={p('two grow')}>
                  <span>{play.name}</span>
                  <small className={p('muted')}>{play.line.replace(/\.$/, '')}</small>
                </span>
                <small className={p('muted')}>{play.steps.length} steps</small>
                <G d="M6 9l6 6 6-6" s={16} />
              </button>
              {open === play.id ? (
                <ol className="os-tj-s">
                  {play.steps.map((s, i) => (
                    <li key={i}>
                      <b>{who(s.agent)}</b>
                      <span>
                        {s.part}
                        {s.ask ? <small className={p('amb')}>Waits for your yes</small> : null}
                      </span>
                    </li>
                  ))}
                </ol>
              ) : null}
            </div>
          ))}
        </div>
      </Blk>
    </>
  );
}

function pageOf(l: Listing): string | null {
  if (l.model) return `https://ollama.com/library/${l.model.tag.split(':')[0]}`;
  if (!l.pack) return null;
  return { Python: `https://pypi.org/project/${l.name}`, TypeScript: `https://www.npmjs.com/package/${l.name}`, Rust: `https://crates.io/crates/${l.name}`, Go: `https://pkg.go.dev/${l.pack.path ?? ''}` }[l.pack.lang];
}

function About({ text }: { text: string }): JSX.Element {
  const [more, setMore] = useState(false);
  const long = text.length > 230;
  return (
    <section className={p('st-blk st-about')}>
      <p className={p(long && !more && 'clamp')}>{text.replace(/\.?$/, '.')}</p>
      {long ? <Link onClick={() => setMore(!more)}>{more ? 'Less' : 'More'}</Link> : null}
    </section>
  );
}
