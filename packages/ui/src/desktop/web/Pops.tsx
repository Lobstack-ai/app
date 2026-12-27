import { useEffect, useState } from 'react';
import type { AgentDownload, SavedLogin, WebAsk, WebBox, WebDownload, WebPermit, WebPermitted, WebState, WebTab } from '@harness/core';
import { useActions } from '../../state/app.js';
import { formatBytes } from '../../lib/format.js';
import { BotSigil } from '../../components/Sigil.js';
import { G, p } from '../p.js';
import { Btn, Pop, Sure, stage, type MenuRow } from '../parts.js';
import { filesAt } from '../filesAt.js';
import { openFile } from '../openFile.js';
import { FACE } from './myself.js';
import { SiteTile } from './sites.js';
import { useAway } from './useAway.js';
import type { Web } from './useWeb.js';
import { downloadNote, isProgram, siteOf, whenWas } from './webText.js';

/** The small panels that open from the address bar, and the ones a page makes open. */

export const showInFiles = (d: Pick<WebDownload, 'path'>): void => {
  if (d.path) filesAt.folder(d.path.replace(/[\\/][^\\/]*$/, ''));
};

export function Downloads({ web, s, asks, nameOf, onClose }: { web: Web; s: WebState | null; asks: readonly AgentDownload[]; nameOf: (botId: string) => string; onClose: () => void }): JSX.Element {
  const box = useAway(onClose);
  const actions = useActions();
  const [menu, setMenu] = useState<{ at: { x: number; y: number }; rows: MenuRow[] } | null>(null);
  const [sure, setSure] = useState<WebDownload | null>(null);
  const answer = (a: AgentDownload, ok: boolean): void =>
    void web.ask('web.agentDownload', { id: a.id, ok }).then((r) => {
      if (r?.ok) actions.store.toast('info', ok ? `${a.name} is on its way to Downloads` : `${nameOf(a.botId)} won’t download it`);
    });
  const open = (d: WebDownload): void => {
    if (d.state !== 'done' || !d.path) return;
    if (isProgram(d.name)) return setSure(d);
    openFile(d.path);
    onClose();
  };
  return (
    <div className={p('bpop')} role="dialog" aria-label="Downloads" ref={box} onKeyDown={(e) => e.key === 'Escape' && !sure && (e.stopPropagation(), onClose())}>
      <div className={p('row')} style={{ marginBottom: 12 }}>
        <b className={p('grow')}>Downloads</b>
      </div>
      <div className="os-weblong">
        {asks.map((a) => (
          <div key={a.id} className={p('card')}>
            <div className={p('row g8')}>
              <BotSigil id={a.botId} name={nameOf(a.botId)} size={28} />
              <span className={p('two grow')}>
                <b style={{ fontWeight: 500 }}>{nameOf(a.botId)} wants to download a file</b>
                {a.job ? <small className={p('clip')}>For “{a.job}”</small> : null}
              </span>
            </div>
            <div className={p('bfile')}>
              <G i="doc" s={20} />
              <span className={p('two grow')}>
                <span className={p('clip')}>{a.name}</span>
                <small>{[a.size && formatBytes(a.size), a.from && `from ${a.from}`].filter(Boolean).join(' · ')}</small>
              </span>
            </div>
            <div className={p('row g8')}>
              <Btn onClick={() => answer(a, true)}>Download</Btn>
              <Btn kind="ghost" onClick={() => answer(a, false)}>
                Not Now
              </Btn>
              <small className={p('muted')} style={{ marginLeft: 'auto' }}>
                Saves to Downloads
              </small>
            </div>
          </div>
        ))}
        {!asks.length && !s?.downloads.length ? <p className={p('muted')}>Files you download show up here, and in your Downloads folder</p> : null}
        {s?.downloads.map((d) => (
          <div
            key={d.id}
            className={p('bfile')}
            onContextMenu={(e) => {
              e.preventDefault();
              const at = stage().getBoundingClientRect();
              setMenu({
                at: { x: e.clientX - at.left, y: e.clientY - at.top },
                rows: [
                  ...(d.state === 'done' ? ([{ label: 'Open', run: () => open(d) }, { label: 'Show in Files', run: () => showInFiles(d) }, null] as MenuRow[]) : []),
                  { label: 'Take Off This List', disabled: d.state === 'going', run: () => void web.ask('web.download', { do: 'forget', id: d.id }) },
                  { label: 'Clear List', run: () => void web.ask('web.download', { do: 'forget' }) },
                ],
              });
            }}
          >
            <G i="doc" s={20} />
            <button type="button" className={`${p('two grow')} os-webfile`} disabled={d.state !== 'done'} title={d.state === 'done' ? `Open ${d.name}` : d.name} onClick={() => open(d)}>
              <span className={p('clip')}>{d.name}</span>
              <small>{d.state === 'done' ? [d.by?.name ?? 'You', formatBytes(d.got), whenWas(d.at)].join(' · ') : downloadNote(d)}</small>
              {d.state === 'going' && d.total ? (
                <span className={p('pbar')}>
                  <i style={{ width: `${Math.round((d.got / d.total) * 100)}%` }} />
                </span>
              ) : null}
            </button>
            {d.state === 'going' ? (
              <Btn kind="ghost sm" onClick={() => void web.ask('web.download', { do: 'cancel', id: d.id })}>
                Cancel
              </Btn>
            ) : d.state === 'done' ? (
              <button type="button" className="os-webgo" aria-label={`Show ${d.name} in Files`} title="Show in Files" onClick={() => showInFiles(d)}>
                <G i="folder" s={16} />
              </button>
            ) : null}
          </div>
        ))}
      </div>
      <div className={p('bnote')}>
        <G i="key" s={16} />
        <span>Agents ask before downloading anything. Logins come from your password manager, and agents never see your passwords</span>
      </div>
      {menu ? <Pop at={menu.at} rows={menu.rows} onClose={() => setMenu(null)} /> : null}
      {sure ? (
        <Sure title={`${sure.name} Is a Program`} yes="Show in Files" onClose={() => setSure(null)} onYes={() => (setSure(null), showInFiles(sure), onClose())}>
          It came from {sure.from || 'a page you opened'}. A program can change anything on this computer, so it isn’t opened from here. Run it from its folder if you trust where it’s from
        </Sure>
      ) : null}
    </div>
  );
}

const SAYS: Record<WebPermitted, string> = { ask: 'Ask', allow: 'Allow', block: 'Block' };
const PERMITS: ReadonlyArray<readonly [WebPermit | 'location', string]> = [
  ['camera', 'Camera'],
  ['microphone', 'Microphone'],
  ['location', 'Location'],
  ['notifications', 'Notifications'],
  ['downloads', 'Downloads'],
];

export function Site({ web, url, bad, permits, tabId, agents, onClose }: { web: Web; url: string; bad: boolean; permits: WebState['permits']; /** Null in an agent's own browser, where nothing is allowed. */ tabId: string | null; agents: string; onClose: () => void }): JSX.Element {
  const box = useAway(onClose);
  const actions = useActions();
  const safe = /^https:/i.test(url) && !bad;
  const [menu, setMenu] = useState<{ at: { x: number; y: number }; rows: MenuRow[] } | null>(null);
  const pick = (e: React.MouseEvent<HTMLButtonElement>, what: WebPermit | 'location'): void => {
    if (what === 'location') return actions.store.toast('info', 'Sites can’t see where you are. This computer doesn’t share it with the Browser yet');
    if (!tabId) return actions.store.toast('info', 'An agent’s browser never gives a site any of these');
    const r = e.currentTarget.getBoundingClientRect();
    const at = stage().getBoundingClientRect();
    setMenu({
      at: { x: r.right - at.left - 200, y: r.bottom - at.top + 4 },
      rows: (['ask', 'allow', 'block'] as const).map((to) => ({ label: SAYS[to], on: (permits[what] ?? 'ask') === to, run: () => void web.ask('web.permit', { id: tabId, what, to }) })),
    });
  };
  return (
    <div className={p('bpop bsitepop')} role="dialog" aria-label="Site info" ref={box} onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), onClose())}>
      <div className={p('row g8')}>
        {safe ? (
          <span className={`${p('bsite')} os-webok`}>
            <G i="lock" s={14} />
          </span>
        ) : (
          <G i="warn" s={14} c="var(--amber)" />
        )}
        <b className={p('grow')}>{safe ? 'Connection is secure' : 'Connection isn’t secure'}</b>
      </div>
      <p className={p('muted')} style={{ margin: '4px 0 12px' }}>
        {safe ? siteOf(url) : `Anyone between you and ${siteOf(url)} could read or change this page. Don’t type a password here`}
      </p>
      {PERMITS.map(([k, name]) => (
        <div key={k} className={p('crow')}>
          <span className={p('grow')}>{name}</span>
          <button type="button" className={`${p('muted sm')} os-webpick`} aria-label={`${name}: ${k === 'location' || !tabId ? 'Block' : SAYS[permits[k] ?? 'ask']}. Change it`} onClick={(e) => pick(e, k)}>
            {k === 'location' || !tabId ? 'Block' : SAYS[permits[k] ?? 'ask']}
          </button>
        </div>
      ))}
      <div className={p('crow')}>
        <span className={p('grow')}>Cookies from other sites</span>
        <span className={p('muted sm')}>Blocked</span>
      </div>
      <div className={p('crow')}>
        <span className={p('grow')}>Agents on this site</span>
        <span className={p('muted sm')}>{agents}</span>
      </div>
      {menu ? <Pop at={menu.at} rows={menu.rows} onClose={() => setMenu(null)} /> : null}
    </div>
  );
}

/** What the site in front may do is asked here, beside its name. */
export function PermitAsk({ web, ask }: { web: Web; ask: Extract<WebAsk, { kind: 'permit' }> }): JSX.Element {
  const words = { camera: 'use your camera', microphone: 'use your microphone', notifications: 'send you notifications', downloads: 'download a file' }[ask.what];
  const answer = (ok: boolean): void => void web.ask('web.answer', { askId: ask.id, ok });
  return (
    <div className={p('bpop bsitepop')} role="alertdialog" aria-label={`${ask.from} wants to ${words}`}>
      <div className={p('row g8')}>
        <G {...(ask.what === 'camera' ? { d: CAMERA } : { i: ask.what === 'microphone' ? 'mic' : ask.what === 'notifications' ? 'bell' : 'dl' })} s={16} />
        <b className={p('grow')}>
          {ask.from} wants to {words}
        </b>
      </div>
      <p className={p('muted')} style={{ margin: '6px 0 12px' }}>
        {ask.file ? `“${ask.file}” started by itself. ` : ''}LobstackOS remembers your answer for this site. Change it any time from the lock in the address bar
      </p>
      <div className={p('row g8')}>
        <span className={p('grow')} />
        <Btn kind="ghost" onClick={() => answer(false)}>
          Block
        </Btn>
        <Btn kind="white" onClick={() => answer(true)}>
          Allow
        </Btn>
      </div>
    </div>
  );
}
const CAMERA = 'M3 7h12v10H3zM15 11l6-3.500v9L15 13';

/** The login they just used isn't saved yet. */
export function Keep({ web, keep }: { web: Web; keep: NonNullable<WebState['keep']> }): JSX.Element {
  const actions = useActions();
  const say = (what: 'save' | 'never', then: string): void => void web.ask('web.keep', { id: keep.id, do: what }).then((r) => r && actions.store.toast('info', then));
  return (
    <div className={p('bpop pwsave')} role="dialog" aria-label={keep.changed ? 'Update Password?' : 'Save Password?'} onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), void web.tell('web.keep', { id: keep.id, do: 'close' }))}>
      <div className={p('row g8')}>
        <span className={p('pw-ic')}>
          <G i="key" s={14} />
        </span>
        <b className={p('grow')}>{keep.changed ? 'Update Password?' : 'Save Password?'}</b>
      </div>
      <p className={p('muted')} style={{ margin: '6px 0 12px' }} title={keep.username}>
        For {keep.site}. It’s encrypted on this computer, and agents can’t see it
      </p>
      <div className={p('row g8')}>
        <span className={p('grow')} />
        <Btn kind="ghost" onClick={() => say('never', 'LobstackOS won’t offer to save for this site')}>
          Never for This Site
        </Btn>
        <Btn kind="white" onClick={() => say('save', 'Saved to Passwords')}>
          {keep.changed ? 'Update' : 'Save'}
        </Btn>
      </div>
    </div>
  );
}

/** Saved logins for the box the person is in, under it. */
export function Autofill({ box, room, logins, onFill }: { box: WebBox; /** How wide the page area is. */ room: number; logins: readonly SavedLogin[]; onFill: (l: SavedLogin) => void }): JSX.Element {
  const w = Math.min(room - 16, Math.max(300, box.w));
  return (
    <div className="os-webfill" style={{ left: Math.max(8, Math.min(box.x, room - w - 8)), top: box.y + box.h, width: w }} role="listbox" aria-label="Saved logins" onMouseDown={(e) => (e.preventDefault(), e.stopPropagation())}>
      {logins.slice(0, 4).map((l) => (
        <div key={l.id} className={p('wl-af')}>
          <SiteTile site={l.site} size={24} />
          <span className={p('two grow')}>
            <span className={p('clip')}>{l.username}</span>
            <small>LobstackOS Passwords</small>
          </span>
          <Btn kind="white sm" onClick={() => onFill(l)}>
            <G d={FACE} s={14} />
            <span>Fill</span>
          </Btn>
        </div>
      ))}
    </div>
  );
}

/** The saved logins of the page in a tab, read again when it moves on. */
export function useLoginsFor(web: Web, tab: WebTab, on: boolean): readonly SavedLogin[] {
  const [logins, setLogins] = useState<readonly SavedLogin[]>([]);
  useEffect(() => {
    if (!on) return setLogins([]);
    let live = true;
    void web.tell('web.logins', { id: tab.id }).then((r) => live && setLogins(r?.logins ?? []));
    return () => {
      live = false;
    };
  }, [on, tab.id, tab.url]);
  return logins;
}
