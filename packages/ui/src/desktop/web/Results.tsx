import type { WebTab } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { BotSigil } from '../../components/Sigil.js';
import { agentFor, handTo } from '../ask.js';
import { p } from '../p.js';
import type { Web } from './useWeb.js';
import { siteOf } from './webText.js';

/** What a search found, on the design's own page. The search site's page is behind it, for Back and Forward. */
export function Results({ web, tab }: { web: Web; tab: WebTab }): JSX.Element {
  const actions = useActions();
  const bots = useAppState().bots.filter((b) => !b.archived);
  const r = tab.results!;
  const who = agentFor(`research and compare ${r.q}`, bots);
  const n = r.found.length;
  return (
    <div className={p('bpage')}>
      <div className={p('wp ws-r')} aria-busy={r.state === 'looking'}>
        <small>{r.state === 'looking' ? 'Searching the web for' : r.state === 'ok' ? `${n} result${n === 1 ? '' : 's'} for` : 'Search for'}</small>
        <h1>{r.q}</h1>
        {r.state === 'looking' && !n
          ? [0, 1, 2].map((k) => (
              <div key={k} className={p('lv-sk')}>
                <i />
                <i />
                <i />
              </div>
            ))
          : null}
        {r.found.map((x) => (
          <button
            key={x.url}
            type="button"
            className={p('wsr')}
            title={x.url}
            onClick={(e) => void (e.ctrlKey || e.metaKey ? web.ask('web.open', { url: x.url, behind: true }) : web.ask('web.go', { id: tab.id, to: x.url }))}
            onAuxClick={(e) => e.button === 1 && void web.ask('web.open', { url: x.url, behind: true })}
          >
            <small>{siteOf(x.url)}</small>
            <b>{x.title}</b>
            <span>{x.about}</span>
          </button>
        ))}
        {r.state === 'none' ? <p>Nothing came back for that. Try other words</p> : null}
        {who ? (
          <button type="button" className={p('wsr wsr-a')} onClick={() => void handTo(actions, who.id, `Look into “${r.q}”, compare what you find and tell me what you’d pick`)}>
            <BotSigil id={who.id} name={who.name} size={28} />
            <span className={p('two')}>
              <b>Ask {who.name} to look into it</b>
              <span>It reads the pages, compares them and comes back with sources</span>
            </span>
          </button>
        ) : null}
      </div>
    </div>
  );
}
