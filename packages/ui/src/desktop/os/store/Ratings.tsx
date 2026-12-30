import { useEffect, useState, useSyncExternalStore } from 'react';
import { starsOf, type StarCounts, type StoreListing } from '@harness/core';
import { useActions } from '../../../state/app.js';
import { p } from '../../p.js';
import { Link } from '../../parts.js';

/**
 * Star ratings, from people who use LobstackOS. A listing nobody rated shows
 * nothing at all, and while lobstack.ai has none to give the whole thing is
 * away: no number here is ever a sample.
 */

let all: { on: boolean; ratings: Record<string, StarCounts> } = { on: false, ratings: {} };
const heard = new Set<() => void>();
const useAll = (): typeof all =>
  useSyncExternalStore(
    (h) => {
      heard.add(h);
      return () => heard.delete(h);
    },
    () => all,
  );

/** Read them when the Store opens. */
export function useRatings(): () => void {
  const actions = useActions();
  const load = (): void =>
    void actions.transport.request('store.ratings', {}).then(
      (r) => {
        all = r;
        heard.forEach((h) => h());
      },
      () => undefined,
    );
  useEffect(load, [actions]);
  return load;
}

const STAR = 'M12 2.8l2.8 5.9 6.4.8-4.7 4.4 1.2 6.4L12 17.2l-5.7 3.1 1.2-6.4L2.8 9.5l6.4-.8z';
export function Stars({ value, size = 11 }: { value: number; size?: number }): JSX.Element {
  return (
    <span className={p('st-stars')} role="img" aria-label={`${value.toFixed(1)} out of 5`}>
      {[1, 2, 3, 4, 5].map((i) => {
        const part = Math.max(0, Math.min(1, value - i + 1));
        return (
          <svg key={i} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
            <path d={STAR} fill="currentColor" opacity="0.22" />
            {part > 0 ? <path d={STAR} fill="currentColor" style={{ clipPath: `inset(0 ${(1 - part) * 100}% 0 0)` }} /> : null}
          </svg>
        );
      })}
    </span>
  );
}

/** What lobstack.ai keeps stars for. A model or a package is somebody else's to rate. */
export const canRate = (id: string): id is StoreListing => /^(app|skill|agent):/.test(id);
/** Everyone's stars for it, or null while nobody has given any. */
export function useStars(id: string): ReturnType<typeof starsOf> {
  const { ratings } = useAll();
  return canRate(id) && ratings[id] ? starsOf(ratings[id]) : null;
}

/** On a card: the average and how many people that is. */
export function Rated({ listing }: { listing: string }): JSX.Element | null {
  const r = useStars(listing);
  if (!r) return null;
  return (
    <span className="os-rated" title={r.count === 1 ? '1 rating' : `${r.count.toLocaleString()} ratings`}>
      <Stars value={r.average} />
      <span className={p('num')}>
        {r.average.toFixed(1)} ({r.count.toLocaleString()})
      </span>
    </span>
  );
}

/** On the page of something you have: everyone's stars, and yours. */
export function RateIt({ listing, name, have }: { listing: StoreListing; name: string; have: boolean }): JSX.Element | null {
  const actions = useActions();
  const { on, ratings } = useAll();
  const again = useRatings();
  const [mine, setMine] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    setMine(null);
    if (on) {
      actions.transport.request('store.myRating', { listing }).then(
        (r) => live && setMine(r.stars),
        () => undefined,
      );
    }
    return () => {
      live = false;
    };
  }, [actions, listing, on]);
  if (!on) return null;
  const counts = ratings[listing];
  const r = counts ? starsOf(counts) : null;
  const most = Math.max(1, ...(counts ?? []));
  const rate = async (stars: number | null): Promise<void> => {
    setBusy(true);
    try {
      setMine((await actions.transport.request('store.rate', { listing, stars })).stars);
      again();
    } catch (err) {
      actions.store.toast('warn', err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className={p('st-blk')} data-part="rate">
      <div className={p('st-bh2')}>
        <b>Ratings</b>
      </div>
      <div className={p('st-rvtop')}>
        {r && counts ? (
          <div className={p('st-rt')}>
            <div className={p('st-rtb')}>
              <b className={p('num')}>{r.average.toFixed(1)}</b>
              <small className={p('muted')}>out of 5</small>
            </div>
            <div className={p('st-hist')}>
              {[5, 4, 3, 2, 1].map((n) => (
                <div key={n} className={p('st-hr')}>
                  <span className={p('st-hs')}>{'★'.repeat(n)}</span>
                  <span className={p('st-hb')}>
                    <i style={{ width: `${(counts[n - 1]! / most) * 100}%` }} />
                  </span>
                </div>
              ))}
              <small className={p('muted num')} style={{ textAlign: 'right' }}>
                {r.count === 1 ? '1 rating' : `${r.count.toLocaleString()} ratings`}
              </small>
            </div>
          </div>
        ) : (
          <p className={p('muted')}>No ratings yet</p>
        )}
        <div className={p('st-rva')}>
          <span className="os-rate" role="group" aria-label={`Rate ${name}`} onPointerLeave={() => setOver(null)}>
            {[1, 2, 3, 4, 5].map((n) => (
              <button key={n} type="button" aria-label={n === 1 ? '1 star' : `${n} stars`} aria-pressed={mine === n} disabled={busy || !have} onPointerEnter={() => setOver(n)} onClick={() => void rate(n)}>
                <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
                  <path d={STAR} fill="currentColor" opacity={n <= (over ?? mine ?? 0) ? 1 : 0.22} />
                </svg>
              </button>
            ))}
          </span>
          <small className={p('muted')}>{!have ? 'Only people who have it can rate it' : mine ? 'Your rating. Only the number of stars is shown to others' : `You have ${name}, so you can rate it`}</small>
          {mine ? (
            <Link disabled={busy} onClick={() => void rate(null)}>
              Take It Back
            </Link>
          ) : null}
        </div>
      </div>
    </section>
  );
}
