import { useEffect, useMemo, useRef, useState } from 'react';
import { CATALOG_GROUPS, CATALOG_GROUP_LABELS, SKILL_GROUP, isSkillCategory, type CatalogGroup, type Id, type Skill, type SkillLibraryEntry } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { Cross, Plus, Search, Spinner } from './Icon.js';
import './skillpicker.css';

/**
 * The skills on one bot, and a way to give it more without leaving the bot.
 *
 * It was a column of checkboxes with titles only: every skill in the
 * workspace, attached or not, in the order they were added, the "when to use
 * this" line hidden in a tooltip, and the starter library nowhere -- giving a
 * bot a skill it did not have yet meant leaving the bot for the Skills page
 * and coming back. Now:
 *
 *  - What the bot has comes first, each with its "when to use this" line and a
 *    remove button, because that is what the person is deciding about.
 *  - Add opens a search over the workspace's other skills and the library's
 *    uninstalled ones, by plain group (Writing, Research, Finance...). A
 *    library skill is installed and
 *    attached in one press.
 *  - Nothing is saved until the drawer's own Save, like every other field on
 *    the bot: this edits the draft it is given.
 */
export function SkillPicker({ selected, onChange }: { selected: Id[]; onChange: (next: Id[]) => void }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState('');
  const [shelf, setShelf] = useState<string>('all');
  const [library, setLibrary] = useState<SkillLibraryEntry[] | null>(null);
  const [installing, setInstalling] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const search = useRef<HTMLInputElement>(null);

  const byId = useMemo(() => new Map(state.skills.map((s) => [s.id, s])), [state.skills]);
  const attached = selected.map((id) => byId.get(id)).filter((s): s is Skill => Boolean(s));

  useEffect(() => {
    if (!adding) return;
    search.current?.focus();
    if (library === null) void actions.ask('skill.library', {}).then((l) => setLibrary(l ?? []));
  }, [adding, actions, library]);

  const q = query.trim().toLowerCase();
  /* The library's nineteen shelves are shown as core's few plain groups (Brandon, 2026-10-29). */
  const groupOf = (category: string): CatalogGroup | null => (isSkillCategory(category) ? SKILL_GROUP[category] : null);
  const matches = (title: string, description: string, category: string): boolean => {
    const group = groupOf(category);
    const words = `${title} ${description} ${category} ${group ? CATALOG_GROUP_LABELS[group] : ''}`.toLowerCase();
    return (shelf === 'all' || group === shelf) && (!q || words.includes(q));
  };

  const workspaceOthers = state.skills.filter((s) => !selected.includes(s.id) && matches(s.title, s.description, s.category));
  const libraryNew = (library ?? []).filter((e) => !e.installed && matches(e.title, e.description, e.category));
  const shelves = CATALOG_GROUPS.map((g) => g.id).filter(
    (g) =>
      state.skills.some((s) => groupOf(s.category) === g && !selected.includes(s.id)) ||
      (library ?? []).some((e) => !e.installed && groupOf(e.category) === g),
  );

  function add(id: Id): void {
    if (!selected.includes(id)) onChange([...selected, id]);
  }
  function remove(id: Id): void {
    onChange(selected.filter((x) => x !== id));
  }
  async function installAndAdd(entry: SkillLibraryEntry): Promise<void> {
    setInstalling(entry.slug);
    setError(null);
    try {
      const got = await actions.ask('skill.addFromLibrary', { slug: entry.slug });
      if (got) {
        add(got.skill.id);
        setLibrary((l) => (l ?? []).map((e) => (e.slug === entry.slug ? { ...e, installed: true } : e)));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setInstalling(null);
    }
  }

  const shelfLabel = (c: string): string => {
    const group = groupOf(c) ?? (CATALOG_GROUPS.some((g) => g.id === c) ? (c as CatalogGroup) : null);
    return group ? CATALOG_GROUP_LABELS[group] : c ? c[0]!.toUpperCase() + c.slice(1) : 'Other';
  };

  return (
    <div className="skp">
      {attached.length === 0 ? (
        <p className="skp__empty">No skills on this agent yet. A skill is a procedure for one kind of work; the agent follows the one that matches.</p>
      ) : (
        <ul className="skp__list" aria-label="Skills on this agent">
          {attached.map((s) => (
            <li key={s.id} className="skp__row">
              <div className="skp__text">
                <span className="skp__title">{s.title}</span>
                {s.description ? <span className="skp__desc">{s.description}</span> : null}
              </div>
              {s.category ? <span className="chip skp__shelf">{shelfLabel(s.category)}</span> : null}
              <button type="button" className="skp__icon" aria-label={`Remove ${s.title}`} title="Remove from this agent" onClick={() => remove(s.id)}>
                <Cross size={12} />
              </button>
            </li>
          ))}
        </ul>
      )}

      {!adding ? (
        <button type="button" className="btn btn--sm skp__add" onClick={() => setAdding(true)}>
          <Plus size={12} /> Add Skills
        </button>
      ) : (
        <div className="skp__panel" role="group" aria-label="Add skills">
          <div className="skp__search">
            <Search size={14} />
            <input
              ref={search}
              type="search"
              className="skp__input"
              placeholder="Search skills by name or what they are for"
              aria-label="Search skills"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setAdding(false);
              }}
            />
          </div>
          {shelves.length > 1 ? (
            <div className="skp__shelves" role="radiogroup" aria-label="Shelf">
              {['all', ...shelves].map((c) => (
                <button
                  key={c}
                  type="button"
                  role="radio"
                  aria-checked={shelf === c}
                  className={`skp__shelfbtn${shelf === c ? ' is-on' : ''}`}
                  onClick={() => setShelf(c)}
                >
                  {c === 'all' ? 'All' : shelfLabel(c)}
                </button>
              ))}
            </div>
          ) : null}

          <div className="skp__results">
            {workspaceOthers.length > 0 ? (
              <section aria-label="In this workspace">
                <h5 className="skp__group">In this workspace</h5>
                <ul className="skp__list">
                  {workspaceOthers.map((s) => (
                    <li key={s.id} className="skp__row">
                      <div className="skp__text">
                        <span className="skp__title">{s.title}</span>
                        {s.description ? <span className="skp__desc">{s.description}</span> : null}
                      </div>
                      <button type="button" className="btn btn--sm skp__go" onClick={() => add(s.id)}>
                        Add
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            {libraryNew.length > 0 ? (
              <section aria-label="From the library">
                <h5 className="skp__group">From the library</h5>
                <ul className="skp__list">
                  {libraryNew.map((e) => (
                    <li key={e.slug} className="skp__row">
                      <div className="skp__text">
                        <span className="skp__title">{e.title}</span>
                        <span className="skp__desc">{e.description}</span>
                      </div>
                      <button
                        type="button"
                        className="btn btn--sm skp__go"
                        disabled={installing !== null}
                        onClick={() => void installAndAdd(e)}
                        title="Install it in this workspace and give it to this agent"
                      >
                        {installing === e.slug ? <Spinner /> : null}
                        Install and Add
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            {library === null ? (
              <p className="skp__empty">Loading the library…</p>
            ) : workspaceOthers.length === 0 && libraryNew.length === 0 ? (
              <p className="skp__empty">{q ? `Nothing matches “${query.trim()}”.` : 'This agent already has every skill there is.'}</p>
            ) : null}
            {error ? <p className="err">{error}</p> : null}
          </div>

          <div className="skp__foot">
            <span className="hint">Saved with the agent when you press Save.</span>
            <button type="button" className="btn btn--sm btn--quiet" onClick={() => setAdding(false)}>
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
