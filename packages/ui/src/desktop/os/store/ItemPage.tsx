import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useActions, useAppState } from '../../../state/app.js';
import { openInLobstack } from '../../../lib/openUrl.js';
import { paysWith, useModels } from '../../models.js';
import { G, p } from '../../p.js';
import { Btn, Link } from '../../parts.js';
import { draftFrom } from '../agents/draft.js';
import { AppAgents, AppTools, Connection } from './AppPart.js';
import { fits, gb, locked, SHELVES, skillText, useLine, type Listing } from './listings.js';
import { ActButton, Blk, Card, Face, Sec, type Act } from './parts.js';
import { canRate, RateIt, useStars } from './Ratings.js';
import { WallThumb } from '../../Wall.js';
import { PremiumWords } from './Premium.js';
import { SkillAgents, SkillVersions, SkillWords } from './SkillPart.js';
import type { Here } from './here.js';

const SHIELD = 'M12 3l7 3v6c0 4-3 7.5-7 9-4-1.5-7-5-7-9V6z';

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

  const cell = (small: string, b: ReactNode, under: string, part?: string): JSX.Element => {
    const inside = (
      <>
        <small>{small}</small>
        <b>{b}</b>
        <small>{under}</small>
      </>
    );
    return part ? (
      <div key={small} className={p('st-ic')} role="button" tabIndex={0} onClick={() => jump(part)} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), jump(part))}>
        {inside}
      </div>
    ) : (
      <div key={small} className={p('st-ic')}>
        {inside}
      </div>
    );
  };
  const strip = [
    stars ? cell(stars.count === 1 ? '1 rating' : `${stars.count.toLocaleString()} ratings`, <span className={p('num')}>{stars.average.toFixed(1)}</span>, 'out of 5', 'rate') : null,
    l.model ? cell('Download', size ? gb(size) : 'Not known', 'free') : l.pack ? cell('Language', l.pack.lang, l.pack.from) : l.service ? cell('Price', l.kind.replace(' a call', ''), 'a call') : l.premium ? cell('Tests', <span className={p('num')}>{l.premium.tests}</span>, 'of its own') : cell('Kind', l.kind.split(' · ')[0], l.shelf === 'agents' ? 'yours to change' : entry?.transport === 'http' ? 'through its own server' : 'on this computer'),
    l.ours ? cell('Check', 'Lobstack', l.shelf === 'apps' ? 'made the connection' : 'made by us') : cell('Comes from', l.maker ?? 'You', l.model ? 'in Ollama’s library' : l.pack ? 'its own registry' : l.service ? 'not Lobstack' : 'its own maker'),
    cell('Asks first', <span className={p('num')}>{asks}</span>, asks === 1 ? 'thing' : 'things', 'touch'),
    cell('Category', l.sub, SHELVES[l.shelf].name),
    l.model ? cell('This computer', room?.words ?? 'Not known', room ? (room.tight ? 'little room left' : room.ok ? 'room to spare' : `needs ${room.needGb} GB`) : 'until it’s weighed') : l.pack ? cell('Version', <span className={p('num')}>{l.pack.version}</span>, 'pinned') : l.premium ? cell('Comes with', 'Team', 'for every computer in it') : l.app ? cell('Log-in', !entry || !locked(entry) ? 'None' : entry.auth === 'signin' ? 'Yours' : 'A key', !entry || !locked(entry) ? 'not needed' : 'agents never see it') : l.team ? cell('Agents', <span className={p('num')}>{l.kind.replace(/\D+/g, '')}</span>, 'working together') : null,
  ];

  const warn = l.cannot ?? (connector?.status === 'error' ? `${l.name} isn’t working. ${connector.statusMessage?.split('\n')[0] ?? 'Its log-in may have run out'}` : l.update ? 'New words are ready for it. They wait for your yes' : room && !room.ok ? `Needs about ${room.needGb} GB of memory. This computer has ${room.haveGb}` : room?.tight ? 'Fits on this computer, but leaves little memory for anything else' : null);
  const says = l.template?.systemPrompt ?? (l.skill && !skill ? skillText(l.skill.key) : null);

  return (
    <>
      <header ref={top} className={p('st-ph2')}>
        <div className={p('st-ph2i')}>
          <Face mark={l.mark} size={128} name={l.name} />
        </div>
        <div className={p('st-ph2t')}>
          <div className={p('st-ttl')}>{l.name}</div>
          <div className={p('st-subt')}>{l.line}</div>
          <button type="button" className={p('link st-by')} onClick={onMaker}>
            {l.ours && l.shelf !== 'apps' ? 'Lobstack' : l.maker ? 'Listed by Lobstack' : l.ours ? 'Lobstack' : 'Yours'}
          </button>
          <div className={p('row g8 st-ph2a')}>
            <ActButton act={act} name={l.name} big />
          </div>
        </div>
      </header>
      <div className={p('st-strip')}>{strip}</div>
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
      {l.maker && l.shelf !== 'lob' ? (
        <div className={p('st-own')}>
          <G d={SHIELD} s={15} />
          <span className={p('grow')}>
            {l.app ? `Lobstack makes the part your agents use. Not made by or affiliated with ${l.maker}. ${l.maker} and its logo are trademarks of their owner.` : `Listed by Lobstack, not by ${l.maker}. Lobstack isn’t affiliated with ${l.maker}. Its name and logo are trademarks of their owner.`}
          </span>
        </div>
      ) : null}
      {l.template ? <Screens l={l} /> : null}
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
      <About text={l.about} />
      {l.premium ? <PremiumWords x={l.premium} onAgain={l.have ? onAnother : null} /> : null}
      {l.wall ? (
        <div className="os-wbig">
          <WallThumb wall={l.wall} />
        </div>
      ) : null}
      {connector ? <AppAgents key={connector.id} connector={connector} name={l.name} /> : null}
      {connector ? <Connection key={`c${connector.id}`} connector={connector} entry={entry} onPick={onConnector} onAnother={entry && !l.app!.soon ? onAnother : null} /> : null}
      {l.app ? <AppTools key={`t${connector?.id ?? ''}`} connector={connector} entry={entry} /> : null}
      {skill ? (
        <>
          <SkillAgents skill={skill} />
          <SkillWords key={skill.id} skill={skill} />
          <SkillVersions skill={skill} />
        </>
      ) : null}
      <Blk id="touch" title="What It Can Touch" note={l.shelf === 'agents' ? 'You check this again before you make it, and change it any time on its page' : l.app ? 'Lobstack holds every agent to this' : 'Nothing more than this'}>
        <div className={p('st-pls')}>
          {(
            [
              ['yes', 'check', 'Can', 'Nothing on its own'],
              ['ask', 'warn', 'Asks you first', 'Nothing. It never stops to ask'],
              ['no', 'x', 'Can’t', 'Anything not listed here'],
            ] as const
          ).map(([k, icon, title, none]) => {
            const some = l.touch.filter((t) => t[0] === k);
            return (
              <div key={k} className={p('st-pl', { yes: 'st-pl-yes', ask: 'st-pl-ask', no: 'st-pl-no' }[k])}>
                <span className={p('st-pli')}>
                  <G i={icon} s={18} />
                </span>
                <b>{title}</b>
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
      <Blk id="info" title="Information">
        <div className={p('st-ig')}>
          {(
            [
              ['Provider', l.app ? `Lobstack, for ${l.name}` : l.ours ? 'Lobstack' : (l.maker ?? 'You')],
              ['Category', `${SHELVES[l.shelf].name} · ${l.sub}`],
              ['Runs on', l.model || l.premium || l.shelf === 'agents' ? 'This computer' : entry?.transport === 'http' && entry.url && URL.canParse(entry.url) ? new URL(entry.url).host : l.service ? l.service.host : 'This computer'],
              ['Price', l.service ? l.service.prices.join(' or ') || 'By the call' : l.id.startsWith('coder:') ? 'Your own plan' : l.premium ? 'Comes with Team' : l.shelf === 'agents' ? 'Free. It uses the model you pick' : l.app ? 'Free here. The app itself may charge you' : 'Free'],
              l.app ? ['Agents that have it', String(state.bots.filter((b) => !b.archived && connector && b.connectorIds.includes(connector.id)).length)] : null,
              l.premium ? ['Version', l.premium.version] : skill ? ['Version', String(skill.currentVersion ?? 1)] : null,
            ] as Array<[string, string] | null>
          )
            .filter((x) => x !== null)
            .map(([k, v]) => (
              <div key={k}>
                <small className={p('muted')}>{k}</small>
                <span>{v}</span>
              </div>
            ))}
        </div>
        <div className={p('st-links')}>
          {l.pack || l.model ? <Link onClick={() => void openInLobstack(pageOf(l)!)}>{l.maker} Website</Link> : null}
          <Link onClick={onReport}>Report a Problem</Link>
        </div>
      </Blk>
      {l.have && onRemove ? (
        <section className={p('st-blk st-here')}>
          <span className={p('grow two')}>
            <b>{l.service ? 'Your yes' : 'On this computer'}</b>
            <small className={p('muted')}>{l.service ? 'Agents can pay it without asking, up to what you said' : l.app ? 'Connected. Everything agents do with it is in their receipts' : l.model ? `In Ollama${size ? ` · ${gb(size)}` : ''}` : 'Here. Agents you gave it to follow it'}</small>
          </span>
          <Btn kind="sm subtle" onClick={onRemove}>
            {l.service ? 'Take It Back' : l.app ? 'Disconnect' : 'Uninstall'}
          </Btn>
        </section>
      ) : null}
      {like.length > 0 ? (
        <Sec title={l.ours && l.shelf !== 'apps' ? 'More from Lobstack' : 'You Might Also Like'}>
          <div className={p('st-grid')}>
            {like.map((x) => (
              <Card key={x.id} l={x} act={actOf(x)} onOpen={() => onOpen(x.id)} />
            ))}
          </div>
        </Sec>
      ) : null}
    </>
  );
}

/** Where a package or a model lives, on its own site. */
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

/** The design's three pictures of how an agent works, drawn from what this one would really do. */
function Screens({ l }: { l: Listing }): JSX.Element {
  const items = draftFrom(l.template!.blurb, [], l.template).items;
  const ask = items.find((i) => i.g === 'ask')?.t ?? 'Doing something new';
  const own = items.find((i) => i.g === 'own')?.t ?? items[0]!.t;
  const shot = (title: string, note: string, inside: ReactNode): JSX.Element => (
    <figure className={p('st-shot')}>
      <figcaption>
        <b>{title}</b>
        <span>{note}</span>
      </figcaption>
      <div className={p('st-shot-f')} aria-hidden="true">
        <div className={p('st-shot-ui')}>{inside}</div>
      </div>
    </figure>
  );
  return (
    <section className={p('st-shots')} aria-label="How it works">
      {shot(
        'It Asks Before It Acts',
        'You answer from the computer or your phone',
        <>
          <div className={p('row g8')}>
            <Face mark={l.mark} size={22} name={l.name} />
            <b>{l.name}</b>
            <small className={p('muted')}>asks you</small>
          </div>
          <div className={p('st-sq')}>{ask}?</div>
          <div className={p('row g6')}>
            <span className={p('btn gold sm')}>Approve</span>
            <span className={p('btn subtle sm')}>Decline</span>
          </div>
        </>,
      )}
      {shot(
        'Every Step Is a Receipt',
        'With the time, the file and who said yes',
        <>
          <div className={p('st-rc')}>
            <span className={p('clip grow')}>{own}</span>
            <small className={p('ok')}>Allowed</small>
          </div>
          <div className={p('st-rc')}>
            <span className={p('clip grow')}>{ask}</span>
            <small className={p('goldt')}>You approved</small>
          </div>
        </>,
      )}
      {shot(
        'It Can Only Touch What It Says',
        'And you can take any of it away',
        l.touch.slice(0, 3).map((t) => (
          <div key={t[1]} className={p('st-sr')}>
            <G i={t[0] === 'yes' ? 'check' : t[0] === 'ask' ? 'warn' : 'x'} s={13} />
            <span className={p('clip')}>{t[1]}</span>
          </div>
        )),
      )}
    </section>
  );
}
