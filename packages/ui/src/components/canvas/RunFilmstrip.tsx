import { useEffect, useMemo, useRef, useState } from 'react';
import type { Id, MethodResults } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { botById } from '../../state/store.js';
import { loadAttachmentUrl } from '../../lib/attachmentUrl.js';
import { formatClock, formatDuration } from '../../lib/format.js';
import { BotSigil } from '../Sigil.js';
import { Tooltip } from '../Tooltip.js';
import { ArrowLeft, ArrowRight, Pause, Play, Spinner } from '../Icon.js';
import { PaneBar, PaneBody, PaneEmpty, PaneTitle } from './Pane.js';
import { StepGlyphIcon } from './BrowserTab.js';
import { callDetail, glyphFor, shotsOf, stepTo, type CallDetail, type Shot } from './browserSteps.js';
import './filmstrip.css';

/*
 * What a finished run did in its browser, picture by picture (B4).
 *
 * Every acting step -- a click, some typing, a page opened -- left a picture
 * of the page just after it (Step.screenshotSha). Here they play back in
 * order: a large frame, what the step did in words, the call as it was
 * stored (redacted where the daemon redacted it), and a filmstrip along the
 * bottom to jump about. Left and right step through; Space plays.
 */

/** How long each picture stays up while playing. */
export const PLAY_MS = 1_200;

type Detail = MethodResults['run.get'];

/** Object URLs for a run's pictures, fetched once each and given back when the tab closes. */
function usePictures(shas: string[]): { urls: Record<string, string>; failed: Set<string> } {
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [failed, setFailed] = useState<Set<string>>(() => new Set());
  const key = [...new Set(shas)].join(',');
  useEffect(() => {
    let live = true;
    const made: string[] = [];
    for (const sha of key ? key.split(',') : []) {
      void loadAttachmentUrl(sha, 'image/jpeg').then(
        (url) => {
          if (!live) return URL.revokeObjectURL(url);
          made.push(url);
          setUrls((m) => ({ ...m, [sha]: url }));
        },
        () => live && setFailed((f) => new Set(f).add(sha)),
      );
    }
    return () => {
      live = false;
      for (const u of made) URL.revokeObjectURL(u);
    };
  }, [key]);
  return { urls, failed };
}

export function RunFilmstrip({ runId }: { runId: Id }): JSX.Element {
  const actions = useActions();
  const state = useAppState();
  const [detail, setDetail] = useState<Detail | null | 'missing'>(null);
  const [at, setAt] = useState(0);
  const [playing, setPlaying] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLOListElement>(null);

  useEffect(() => {
    let live = true;
    setDetail(null);
    setAt(0);
    void actions.ask('run.get', { runId }).then((d) => live && setDetail(d ?? 'missing'));
    return () => {
      live = false;
    };
  }, [actions, runId]);

  const run = detail && detail !== 'missing' ? detail.run : null;
  const shots = useMemo(() => (detail && detail !== 'missing' ? shotsOf(detail.steps, detail.toolCalls) : []), [detail]);
  const { urls, failed } = usePictures(shots.map((s) => s.sha));
  const count = shots.length;
  const shot = shots[Math.min(at, count - 1)] ?? null;
  const name = run ? (botById(state, run.botId)?.name ?? 'The agent') : '';

  /* Playing: one picture every PLAY_MS, stopping on the last. */
  useEffect(() => {
    if (!playing) return undefined;
    const t = globalThis.setInterval(() => setAt((a) => stepTo(a, 1, count)), PLAY_MS);
    return () => globalThis.clearInterval(t);
  }, [playing, count]);
  useEffect(() => {
    if (playing && at >= count - 1) setPlaying(false);
  }, [playing, at, count]);

  /* The picture in front stays in view on the strip. */
  useEffect(() => {
    strip.current?.querySelector<HTMLElement>('[aria-current="step"]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [at]);

  /* Ready to step through from the keyboard as soon as there is something to step through. */
  useEffect(() => {
    if (count > 0) root.current?.focus({ preventScroll: true });
  }, [count]);

  const togglePlay = (): void => {
    if (playing) setPlaying(false);
    else {
      /* From the end, play starts again from the first picture. */
      if (at >= count - 1) setAt(0);
      setPlaying(true);
    }
  };

  const move = (to: number): void => {
    setPlaying(false);
    setAt(to);
  };

  const onKeyDown = (e: React.KeyboardEvent): void => {
    const to =
      e.key === 'ArrowRight' ? stepTo(at, 1, count) : e.key === 'ArrowLeft' ? stepTo(at, -1, count) : e.key === 'Home' ? 0 : e.key === 'End' ? count - 1 : null;
    if (to !== null && count > 0) {
      e.preventDefault();
      move(to);
      return;
    }
    if (e.key === ' ' && count > 0 && e.target === root.current) {
      e.preventDefault();
      togglePlay();
    }
  };

  if (!run || count === 0) {
    return (
      <>
        <PaneBar label="Run">
          <PaneTitle glyph={run ? <BotSigil id={run.botId} name={name} size={18} /> : undefined} name={run ? promptLine(run.prompt) : 'A run'} meta={run ? name : undefined} />
        </PaneBar>
        <PaneBody>
          {detail === null ? (
            <PaneEmpty title="Loading the run…">
              <Spinner size={14} />
            </PaneEmpty>
          ) : detail === 'missing' ? (
            <PaneEmpty title="That run is not here">It may belong to another workspace, or it was removed.</PaneEmpty>
          ) : (
            <PaneEmpty title="Nothing to replay">
              This run kept no pictures of its browser. A picture is kept for each step where {name} clicked, typed or opened a page.
            </PaneEmpty>
          )}
        </PaneBody>
      </>
    );
  }

  const took = run.endedAt ? formatDuration(Date.parse(run.endedAt) - Date.parse(run.startedAt)) : null;
  const args = callDetail(shot?.call ?? null);

  return (
    <>
      <PaneBar label="Replay">
        <PaneTitle
          glyph={<BotSigil id={run.botId} name={name} size={18} />}
          name={promptLine(run.prompt)}
          meta={[name, took, `${count} step${count === 1 ? '' : 's'} in the browser`].filter(Boolean).join(' · ')}
        />
        <span className="film__count" aria-live="polite">
          {at + 1} of {count}
        </span>
        <Tooltip tip="Previous (←)">
          <button type="button" className="canvas__icon" aria-label="Previous" disabled={at === 0} onClick={() => move(stepTo(at, -1, count))}>
            <ArrowLeft size={15} />
          </button>
        </Tooltip>
        <Tooltip tip={playing ? 'Pause (Space)' : 'Play (Space)'}>
          <button type="button" className="canvas__icon film__play" aria-label={playing ? 'Pause' : 'Play'} aria-pressed={playing} onClick={togglePlay}>
            {playing ? <Pause size={15} /> : <Play size={15} />}
          </button>
        </Tooltip>
        <Tooltip tip="Next (→)">
          <button type="button" className="canvas__icon" aria-label="Next" disabled={at >= count - 1} onClick={() => move(stepTo(at, 1, count))}>
            <ArrowRight size={15} />
          </button>
        </Tooltip>
      </PaneBar>

      <PaneBody flush label="Replay">
        <div className="film" ref={root} tabIndex={0} onKeyDown={onKeyDown} aria-label={`What ${name} did in its browser. Left and right arrows move between steps.`}>
          <div className="film__stage">
            <div className="film__fit">
              {shot && urls[shot.sha] ? (
                <img key={shot.sha} className="film__img" src={urls[shot.sha]} alt={`The page after step ${at + 1}: ${shot.label}`} draggable={false} />
              ) : shot && failed.has(shot.sha) ? (
                <p className="film__wait">This picture could not be loaded.</p>
              ) : (
                <p className="film__wait">
                  <Spinner size={14} />
                </p>
              )}
            </div>
          </div>

          {shot ? <Caption shot={shot} index={at} args={args} /> : null}

          <ol className="film__strip" ref={strip} aria-label="Steps">
            {shots.map((s, i) => (
              <li key={s.step.id}>
                <button
                  type="button"
                  className={`film__thumb${i === at ? ' is-on' : ''}${i < at ? ' is-past' : ''}`}
                  aria-current={i === at ? 'step' : undefined}
                  aria-label={`Step ${i + 1}: ${s.label}`}
                  onClick={() => move(i)}
                >
                  <span className="film__thumb-pic">{urls[s.sha] ? <img src={urls[s.sha]} alt="" draggable={false} /> : null}</span>
                  <span className="film__thumb-label">
                    <span className="film__thumb-n">{i + 1}</span>
                    {s.label}
                  </span>
                </button>
              </li>
            ))}
          </ol>
        </div>
      </PaneBody>
    </>
  );
}

function Caption({ shot, index, args }: { shot: Shot; index: number; args: CallDetail[] }): JSX.Element {
  return (
    <div className="film__caption">
      <span className="film__caption-glyph" aria-hidden="true">
        <StepGlyphIcon glyph={glyphFor(shot.call?.tool ?? shot.step.summary)} size={14} />
      </span>
      <div className="film__caption-text">
        <p className="film__label">{shot.label}</p>
        {args.length ? (
          <dl className="film__args">
            {args.map((a) => (
              <div key={a.name} className={`film__arg${a.code ? ' is-code' : ''}`}>
                <dt>{a.name}</dt>
                <dd title={a.value}>{a.value}</dd>
              </div>
            ))}
          </dl>
        ) : null}
      </div>
      <span className="film__when">
        Step {index + 1} · {formatClock(shot.step.createdAt)}
      </span>
    </div>
  );
}

/** A prompt's first line, for a title. */
function promptLine(prompt: string): string {
  const line = prompt.split('\n').find((l) => l.trim()) ?? '';
  return line.trim() || 'A run';
}
