import { useEffect, useRef, useState } from 'react';
import type { CatalogFilter, CatalogModel, CatalogOffer, CatalogPage, CatalogSort, PlanId } from '@harness/core';
import { useActions, useAppState } from '../../../state/app.js';
import { openUrl } from '../../../lib/openUrl.js';
import { CompanyLogo } from '../../CompanyLogo.js';
import { changeModels, modelFor, paysWith, setModels, startPlan, useModels } from '../../models.js';
import { G, p } from '../../p.js';
import { Btn, Link, Pick } from '../../parts.js';
import { Ask, Blk, Chips, Have } from './parts.js';

/** Every model there is, from models.dev: who made it, who sells it, and for how much. */

const FILTERS: ReadonlyArray<readonly [CatalogFilter, string]> = [
  ['tools', 'Uses Apps'],
  ['thinks', 'Thinks First'],
  ['sees', 'Sees Pictures'],
  ['hears', 'Hears Sound'],
  ['watches', 'Watches Video'],
  ['open', 'Open'],
  ['free', 'Free'],
  ['makes', 'Makes Pictures, Video or Sound'],
];
const SORTS: ReadonlyArray<readonly [CatalogSort, string]> = [
  ['top', 'Popular Now'],
  ['new', 'Newest'],
  ['cheap', 'Cheapest'],
  ['long', 'Reads the Most'],
  ['sold', 'Sold by the Most'],
];
/** Whose models people ask for by name, as a first look. */
const KNOWN = ['anthropic', 'openai', 'google', 'meta', 'deepseek', 'alibaba', 'mistral', 'xai', 'nvidia', 'moonshotai', 'zai', 'zhipuai', 'minimax', 'cohere', 'microsoft', 'amazon'];

export const usd = (n: number | null): string | null => (n === null ? null : n === 0 ? 'free' : `$${n < 0.01 ? n.toPrecision(1) : n < 1 ? n.toFixed(2) : n % 1 ? n.toFixed(2) : n}`);
export const price = (inUsd: number | null, outUsd: number | null): string => (inUsd === null && outUsd === null ? 'Price not listed' : inUsd === 0 && outUsd === 0 ? 'Free' : `${usd(inUsd) ?? '?'} in · ${usd(outUsd) ?? '?'} out`);
/** A list counts in tokens. Four of them are about three words. */
const reads = (ctx: number): string => {
  const w = ctx * 0.75;
  return w >= 1_000_000 ? `${+(w / 1_000_000).toFixed(1)}M` : `${Math.round(w / 1000)}K`;
};
const GIVES: Record<string, string> = { image: 'Makes pictures', audio: 'Makes sound', video: 'Makes video' };
const month = (iso: string): string => (iso ? new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { month: 'short', year: 'numeric' }) : '');

export interface Look {
  q: string;
  maker: string;
  seller: string;
  only: readonly CatalogFilter[];
  sort: CatalogSort;
}
export const FIRST: Look = { q: '', maker: '', seller: '', only: [], sort: 'top' };
/* Where the person was, so coming back from one model's page finds the list as it was left. */
let left: Look = FIRST;
export const lookFor = (l: Partial<Look>): void => void (left = { ...FIRST, ...l });

export function Catalog({ onOpen, onPlans }: { onOpen: (id: string) => void; onPlans: () => void }): JSX.Element {
  const actions = useActions();
  const v = useModels();
  const [look, setLook] = useState<Look>(left);
  const [page, setPage] = useState<CatalogPage | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const asked = useRef(0);
  const change = (to: Partial<Look>): void => setLook((l) => (left = { ...l, ...to }));
  const ask = async (from: number): Promise<CatalogPage | null> => {
    const n = ++asked.current;
    const { only, ...rest } = look;
    const r = await actions.transport.request('models.catalog', { ...Object.fromEntries(Object.entries(rest).filter(([, x]) => x)), only: [...only], from }).catch((err: unknown) => {
      if (n === asked.current) setProblem(err instanceof Error ? err.message : String(err));
      return null;
    });
    return n === asked.current ? r : null;
  };
  const keyed = v?.sellers.length ?? 0;
  useEffect(() => {
    const t = setTimeout(() => void ask(0).then((r) => r && (setPage(r), setProblem(null))), look.q ? 140 : 0);
    return () => clearTimeout(t);
  }, [look, keyed]);
  const more = async (): Promise<void> => {
    setBusy(true);
    const r = await ask(page!.models.length);
    setBusy(false);
    if (r) setPage((was) => ({ ...r, models: [...(was?.models ?? []), ...r.models] }));
  };
  const known = KNOWN.flatMap((id) => page?.makers.find((m) => m.id === id) ?? []).slice(0, 16);
  const plain = !look.q && !look.maker && !look.seller && look.only.length === 0;
  const seller = page?.sellers.find((s) => s.id === look.seller);
  return (
    <>
      <label className={p('wn-q')}>
        <G i="search" s={16} />
        <input value={look.q} placeholder={`Search ${page ? page.total.toLocaleString() : 'every'} models`} aria-label="Search every model" autoComplete="off" spellCheck={false} onChange={(e) => change({ q: e.target.value })} />
      </label>
      <div className="os-cbar">
        <div className={p('st-chips')} role="group" aria-label="Only models that">
          {FILTERS.map(([id, name]) => {
            const on = look.only.includes(id);
            return (
              <button key={id} type="button" className={p('st-chip', on && 'on')} aria-pressed={on} onClick={() => change({ only: on ? look.only.filter((x) => x !== id) : [...look.only, id] })}>
                {name}
              </button>
            );
          })}
        </div>
        <span className="os-cpicks">
          <Pick label="Made by" value={look.maker} options={[['', 'Any Maker'], ...(page?.makers ?? []).map((m) => [m.id, m.name] as const)]} onPick={(maker) => change({ maker })} />
          <Pick label="Sold by" value={look.seller} options={[['', 'Any Company'], ...(page?.sellers ?? []).map((s) => [s.id, s.on ? `${s.name} · your key` : s.name] as const)]} onPick={(x) => change({ seller: x })} />
          <Pick label="Sort by" value={look.sort} options={SORTS} onPick={(sort) => change({ sort })} />
        </span>
      </div>
      {plain && known.length > 0 ? (
        <div className="os-cmakers">
          {known.map((m) => (
            <button key={m.id} type="button" onClick={() => change({ maker: m.id })}>
              <CompanyLogo id={m.id} name={m.name} size={36} />
              <span>{m.name}</span>
              <small className={p('muted num')}>{m.count}</small>
            </button>
          ))}
        </div>
      ) : null}
      {seller ? (
        <div className={p('gl')} style={{ marginBottom: 16 }}>
          <div className={p('gl-r')}>
            <CompanyLogo id={seller.id} name={seller.name} size={36} />
            <span className={p('two grow')}>
              <span>{seller.name}</span>
              <small className={p('muted')}>{seller.on ? 'Your key is on this computer. Agents can use its models' : seller.takesKey ? 'Add a key you made there, and agents can use its models' : 'It has its own way in, so Lobstack can’t use a key there'}</small>
            </span>
            {seller.on ? <Have>Your Key</Have> : seller.takesKey ? <Btn onClick={() => setAdding(seller.id)}>Add Key</Btn> : null}
          </div>
        </div>
      ) : null}
      {problem ? (
        <div className={p('wn-e')}>
          <b>The list of models isn’t answering</b>
          <p className={p('muted')}>{problem}</p>
          <Btn onClick={() => change({})}>Try Again</Btn>
        </div>
      ) : !page ? (
        <p className={p('muted')}>Reading every model…</p>
      ) : page.found === 0 ? (
        <div className={p('wn-e')}>
          <b>No model like that</b>
          <p className={p('muted')}>Try fewer words, or take a filter off</p>
          <Btn onClick={() => change(FIRST)}>Show Every Model</Btn>
        </div>
      ) : (
        <>
          <p className={p('muted sm')} role="status">
            {page.found === page.total ? `${page.total.toLocaleString()} models, sold by ${page.sellers.length.toLocaleString()} companies` : `${page.found.toLocaleString()} of ${page.total.toLocaleString()}`}
          </p>
          <div className={p('st-grid')}>
            {page.models.map((m) => (
              <ModelCard key={m.id} m={m} onOpen={() => onOpen(`cat:${m.id}`)} />
            ))}
          </div>
          {page.models.length < page.found ? (
            <div className="os-more">
              <Btn disabled={busy} onClick={() => void more()}>
                {busy ? 'Getting More…' : `Show More of ${page.found.toLocaleString()}`}
              </Btn>
            </div>
          ) : null}
        </>
      )}
      <small className={p('muted wn-n')}>
        The list comes from models.dev and is read again each night{page?.at ? `. Last read ${new Date(page.at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}` : ''}. Prices are for a million tokens, about 750,000 words, from its maker, or from the cheapest company you may know.{' '}
        <Link onClick={onPlans}>Plans you already pay for</Link> come first
      </small>
      {adding ? <AddKey id={adding} name={seller?.name ?? adding} site={null} onClose={() => setAdding(null)} /> : null}
    </>
  );
}

function ModelCard({ m, onOpen }: { m: CatalogModel; onOpen: () => void }): JSX.Element {
  return (
    <button type="button" className={`${p('st-card')} os-mcard`} onClick={onOpen}>
      <CompanyLogo id={m.maker} name={m.makerName} size={44} />
      <span className={p('st-cb')}>
        <b className={p('clip')}>{m.name}</b>
        <small className={p('muted clip')}>{[m.makerName, month(m.released)].filter(Boolean).join(' · ')}</small>
        <small className={p('st-meta clip')}>
          <span className={p('mq-f num')}>{price(m.inUsd, m.outUsd)}</span>
          {m.gives ? <span className={p('muted clip')}>{GIVES[m.gives]}</span> : m.ctx ? <span className={p('muted clip num')}>{reads(m.ctx)} words in</span> : null}
        </small>
      </span>
    </button>
  );
}

/* ---- one model ---- */

export function CatalogItem({ id, onSeller }: { id: string; onSeller: (seller: string) => void }): JSX.Element {
  const actions = useActions();
  const v = useModels();
  const [got, setGot] = useState<{ model: CatalogModel; offers: CatalogOffer[] } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [adding, setAdding] = useState<CatalogOffer | null>(null);
  const [using, setUsing] = useState<{ pick: string; how: string } | null>(null);
  const [all, setAll] = useState(false);
  const keyed = v?.sellers.map((s) => s.id).join() ?? '';
  useEffect(() => {
    let live = true;
    actions.transport.request('models.offers', { id }).then(
      (r) => live && setGot(r),
      (err: unknown) => live && setProblem(err instanceof Error ? err.message : String(err)),
    );
    return () => {
      live = false;
    };
  }, [actions, id, keyed]);
  if (problem) return <p className={p('muted')}>{problem}</p>;
  if (!got) return <p className={p('muted')}>Reading…</p>;
  const { model: m, offers } = got;
  /* The same model on a plan the person already has comes before any key. */
  const mine = v?.models.find((x) => x.id === `pick:${m.id}` && x.pays && x.pays.way !== 'gateway');
  const works = m.tools && !m.gives;
  const first = offers.find((o) => o.on);
  /* A company whose own plan can be used: that comes before a key. */
  const planAt = (seller: string): PlanId | null => (seller === 'github-copilot' ? 'githubcopilot' : (v?.makers.find((x) => x.id === seller)?.plan ?? null));
  const offer = (o: CatalogOffer): JSX.Element => (
    <div key={`${o.seller}/${o.model}`} className={p('st-li')}>
      <CompanyLogo id={o.seller} name={o.sellerName} size={36} />
      <span className={p('two grow')}>
        <b>{o.sellerName}</b>
        <small className={p('muted num')}>{price(o.inUsd, o.outUsd)}</small>
      </span>
      {o.site ? (
        <Btn kind="ghost sm" onClick={() => void openUrl(o.site!)}>
          Its Website
        </Btn>
      ) : null}
      {!works ? null : o.on ? (
        <Btn onClick={() => setUsing({ pick: `sell:${o.seller}/${o.model}`, how: `Your ${o.sellerName} key` })}>Use It</Btn>
      ) : planAt(o.seller) ? (
        <Btn onClick={() => (startPlan(planAt(o.seller)!), actions.store.openSettings('runtime'))}>Log In</Btn>
      ) : o.takesKey ? (
        <Btn onClick={() => setAdding(o)}>Add Key</Btn>
      ) : null}
    </div>
  );
  const at = (keep: (o: CatalogOffer) => boolean): CatalogOffer[] => offers.filter(keep);
  const others = at((o) => !o.on && o.shop === 'other');
  const near = [
    ['Where you have a key', at((o) => o.on)],
    ['From its maker', at((o) => !o.on && o.shop === 'maker')],
    ['Companies you may know', at((o) => !o.on && o.shop === 'known')],
  ] as const;
  const groups = [...near, ...(all || near.every(([, l]) => l.length === 0) ? [['Resellers', others] as const] : [])].filter(([, l]) => l.length > 0);
  const cell = (small: string, b: string, under: string): JSX.Element => (
    <div className={p('st-ic')}>
      <small>{small}</small>
      <b>{b}</b>
      <small>{under}</small>
    </div>
  );
  return (
    <>
      <header className={p('st-ph2')}>
        <div className={p('st-ph2i')}>
          <CompanyLogo id={m.maker} name={m.makerName} size={112} />
        </div>
        <div className={p('st-ph2t')}>
          <div className={p('st-ttl')}>{m.name}</div>
          <div className={p('st-subt')}>{m.note || `A model from ${m.makerName}`}</div>
          <small className={p('muted')}>{[`Made by ${m.makerName}`, month(m.released)].filter(Boolean).join(' · ')}</small>
          <div className={p('row g8 st-ph2a')}>
            {!works ? null : mine ? (
              <Btn kind="white" className="st-get big" onClick={() => setUsing({ pick: mine.id, how: paysWith(mine) })}>
                Use It
              </Btn>
            ) : first ? (
              <Btn kind="white" className="st-get big" onClick={() => setUsing({ pick: `sell:${first.seller}/${first.model}`, how: `Your ${first.sellerName} key` })}>
                Use It
              </Btn>
            ) : null}
            {works && (mine || first) ? <small className={p('muted')}>{mine ? paysWith(mine) : `With your ${first!.sellerName} key`}</small> : null}
          </div>
        </div>
      </header>
      <div className={p('st-strip')}>
        {cell('Price', m.inUsd === 0 && m.outUsd === 0 ? 'Free' : (usd(m.outUsd) ?? 'Not listed'), m.outUsd === null ? 'ask its sellers' : 'a million tokens out')}
        {cell('Reads', m.ctx ? reads(m.ctx) : 'Not listed', 'words at once')}
        {cell('Uses apps', m.tools ? 'Yes' : 'No', m.tools ? 'agents can run on it' : 'agents need that')}
        {cell('Sees pictures', m.sees ? 'Yes' : 'No', m.thinks ? 'thinks before it answers' : 'answers straight away')}
        {cell('Open', m.open ? 'Yes' : 'No', m.open ? 'anybody can download it' : 'only from its sellers')}
        {cell('Sold by', String(m.sellers), m.sellers === 1 ? 'company' : 'companies')}
      </div>
      {!works ? (
        <div className={p('st-fit slow')}>
          <G i="warn" s={16} />
          <span>{m.gives ? `It ${GIVES[m.gives]?.toLowerCase() ?? 'doesn’t answer in words'}. Agents here run on models that answer in words` : 'It can’t use apps, so an agent can’t run on it'}</span>
        </div>
      ) : null}
      <Blk title="Where to Get It" note="The price is for a million tokens, about 750,000 words">
        {groups.map(([title, list]) => (
          <div key={title} className="os-shops">
            <small className={p('muted')}>{title}</small>
            <div className={p('st-list')}>{list.map(offer)}</div>
          </div>
        ))}
        {others.length > 0 && !all && groups.every(([t]) => t !== 'Resellers') ? (
          <div className="os-more">
            <Btn onClick={() => setAll(true)}>{others.length === 1 ? 'Show 1 Reseller' : `Show ${others.length} Resellers`}</Btn>
          </div>
        ) : null}
        <small className={p('muted wn-n')}>A company you add a key for sees everything agents send it. Lobstack hasn’t checked any of them, and some resellers ask less than a model’s own maker</small>
      </Blk>
      <Blk title="Information">
        <div className={p('st-ig')}>
          {(
            [
              ['Name in the catalog', m.id],
              ['Released', month(m.released) || 'Not listed'],
              ['Maker', m.makerName],
              ['Listed by', 'models.dev'],
            ] as const
          ).map(([k, x]) => (
            <div key={k}>
              <small className={p('muted')}>{k}</small>
              <span>{x}</span>
            </div>
          ))}
        </div>
      </Blk>
      {adding ? (
        <AddKey
          id={adding.seller}
          name={adding.sellerName}
          site={adding.site}
          onClose={() => setAdding(null)}
          onAdded={works ? () => setUsing({ pick: `sell:${adding.seller}/${adding.model}`, how: `Your ${adding.sellerName} key` }) : undefined}
          onSeller={() => onSeller(adding.seller)}
        />
      ) : null}
      {using ? <UseIt name={m.name} {...using} onClose={() => setUsing(null)} /> : null}
    </>
  );
}

/** Which agent gets it, or everything new. */
function UseIt({ name, pick, how, onClose }: { name: string; pick: string; how: string; onClose: () => void }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const v = useModels();
  const bots = state.bots.filter((b) => !b.archived);
  const [who, setWho] = useState('');
  const [busy, setBusy] = useState(false);
  const bot = bots.find((b) => b.id === who);
  const go = async (): Promise<void> => {
    setBusy(true);
    const ok = await changeModels(actions, 'models.set', { ...(bot ? { botId: bot.id } : {}), model: pick });
    setBusy(false);
    if (!ok) return;
    actions.store.toast('info', bot ? `${bot.name} uses ${name}` : `New jobs use ${name}`);
    onClose();
  };
  return (
    <Ask
      label={`Use ${name}`}
      onClose={onClose}
      foot={
        <>
          <Btn kind="subtle" onClick={onClose}>
            Cancel
          </Btn>
          <Btn kind="white" disabled={busy || !v} onClick={() => void go()}>
            Use It
          </Btn>
        </>
      }
    >
      <b>Who Uses {name}?</b>
      <p className={p('muted')}>{how}. You can change it any time on an agent’s page.</p>
      <div className={p('mq-pj')}>
        <span>For</span>
        <Pick label="For" value={who} options={[['', 'New jobs, and agents without their own'], ...bots.map((b) => [b.id, v && modelFor(v, b.id) === pick ? `${b.name} · uses it now` : b.name] as const)]} onPick={setWho} />
      </div>
    </Ask>
  );
}

/** A key the person made at the company. It goes to this computer's vault, and to that company. */
export function AddKey({ id, name, site, onClose, onAdded, onSeller }: { id: string; name: string; site: string | null; onClose: () => void; onAdded?: (() => void) | undefined; onSeller?: () => void }): JSX.Element {
  const actions = useActions();
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const save = async (): Promise<void> => {
    setBusy(true);
    setProblem(null);
    try {
      const view = await actions.transport.request('models.sellerKey', { seller: id, key: key.trim() });
      const added = view.sellers.find((s) => s.id === id);
      setModels(view);
      actions.store.toast('info', added && !added.checked ? `${name} is added. It lets anybody see its list, so the first job will tell if the key works` : `${name} is added, with ${added?.models ?? 0} models agents can use`, onSeller ? { label: 'See Them', run: onSeller } : undefined);
      onClose();
      onAdded?.();
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };
  return (
    <Ask
      label={`Add a key for ${name}`}
      onClose={onClose}
      foot={
        <>
          <Btn kind="subtle" onClick={onClose}>
            Cancel
          </Btn>
          <Btn kind="white" disabled={busy || !key.trim()} onClick={() => void save()}>
            {busy ? 'Checking…' : 'Add Key'}
          </Btn>
        </>
      }
    >
      <div className={p('row g12')}>
        <CompanyLogo id={id} name={name} size={44} />
        <span className={p('two')}>
          <b>Add a Key for {name}</b>
          <small className={p('muted')}>You pay {name}, not Lobstack</small>
        </span>
      </div>
      <p className={p('muted')}>Lobstack hasn’t checked this company. It sees what agents send it. The key stays in this computer’s own vault, and agents never see it.</p>
      <label className={p('fld')}>
        <span>Your key</span>
        <input type="password" autoComplete="new-password" spellCheck={false} value={key} onChange={(e) => setKey(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && key.trim() && !busy && void save()} />
      </label>
      {site ? (
        <span>
          <Link onClick={() => void openUrl(site)}>Where to make one</Link>
        </span>
      ) : null}
      {problem ? (
        <small className={p('errt')} role="alert">
          {problem}
        </small>
      ) : null}
    </Ask>
  );
}

/** Chips over the Models shelf. */
export const MODEL_TABS = ['Every Model', 'On This Computer', 'Your Plans'] as const;
export const ModelTabs = ({ on, onPick }: { on: string; onPick: (s: string) => void }): JSX.Element => <Chips all={MODEL_TABS} on={on === 'All' ? 'Every Model' : on} onPick={onPick} />;
