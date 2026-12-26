import { useMemo, useState, type ReactNode } from 'react';
import { useActions, useAppState } from '../../state/app.js';
import { appItems, chipsFor, type AppsFilter } from '../../lib/appsCatalog.js';
import { Check, ChevronDown, Notebook, Plug, Plus, Spark } from '../../components/Icon.js';
import { Pane, Side, SideGroup, SideRow, Squares } from '../frame.js';

/** Store: everything new comes from here. Its sections are the sidebar; the shelves are the page. */
export function StoreApp({ front, page }: { front: boolean; page: ReactNode }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const open = state.apps ?? { filter: 'all' as const };
  const [more, setMore] = useState(false);
  const chips = useMemo(() => chipsFor(appItems(state.catalog, state.connectors), []), [state.catalog, state.connectors]);
  const kinds = [...chips.head, ...chips.more].filter((c) => c.id !== 'all' && c.id !== 'skills');
  const at = open.page ? open.page.kind : open.filter;
  const go = (id: AppsFilter): void => {
    actions.store.setAppsPage(null);
    actions.store.setAppsFilter(id);
  };
  const shown = more ? kinds : kinds.slice(0, 5);
  return (
    <>
      <Side label="Store">
        <SideRow icon={<Spark size={15} />} label="Discover" on={at === 'all'} onClick={() => go('all')} />
        <SideRow icon={<Notebook size={15} />} label="Skills" on={at === 'skills'} onClick={() => go('skills')} />
        <SideGroup title="Apps">
          {shown.map((c) => (
            <SideRow key={c.id} icon={<Squares size={15} />} label={c.label} on={at === c.id} onClick={() => go(c.id)} />
          ))}
          {kinds.length > 5 ? <SideRow icon={<ChevronDown size={14} />} label={more ? 'Fewer' : 'More'} onClick={() => setMore(!more)} /> : null}
        </SideGroup>
        <SideGroup title="Yours">
          <SideRow
            icon={state.connectors.length > 0 ? <Check size={15} /> : <Plug size={15} />}
            label="Connected"
            end={state.connectors.length > 0 ? <span className="os-count">{state.connectors.length}</span> : null}
            on={at === 'connected'}
            onClick={() => actions.store.setAppsPage({ kind: 'connected' })}
          />
          <SideRow icon={<Plus size={14} />} label="Add Your Own Skill" on={at === 'paste'} onClick={() => actions.store.setAppsPage({ kind: 'paste' })} />
        </SideGroup>
      </Side>
      <Pane front={front} title="Store" sub="Get apps and skills for your agents">
        <div className="os-store">{page}</div>
      </Pane>
    </>
  );
}
