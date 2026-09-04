import {
  cronFromDraft,
  cronToEnglish,
  describeWhen,
  isValidCron,
  nextRun,
  WEEKDAY_NAMES,
  type ScheduleDraft,
  type SchedulePreset,
} from '../lib/cron.js';
import './schedule.css';

const PRESETS: Array<{ value: SchedulePreset; label: string }> = [
  { value: 'manual', label: 'Only when I run it' },
  { value: 'hourly', label: 'Every hour' },
  { value: 'daily', label: 'Every day at…' },
  { value: 'weekdays', label: 'Every weekday at…' },
  { value: 'weekly', label: 'Weekly on…' },
  { value: 'custom', label: 'Custom cron' },
];

const NEEDS_TIME = new Set<SchedulePreset>(['daily', 'weekdays', 'weekly']);

/**
 * Pick a schedule, get a cron expression.
 *
 * The result panel is the honest part: it prints the expression this produced,
 * says it back in English, and then answers the only question that actually
 * matters -- when does this next happen? A custom expression this client
 * cannot read says so instead of showing a confident next-run time it guessed.
 */
export function ScheduleBuilder({
  draft,
  onChange,
}: {
  draft: ScheduleDraft;
  onChange: (draft: ScheduleDraft) => void;
}): JSX.Element {
  const cron = cronFromDraft(draft);
  const readable = cron ? isValidCron(cron) : true;
  const next = readable ? nextRun(cron) : null;

  return (
    <div className="sched">
      <div className="sched__presets" role="radiogroup" aria-label="Schedule">
        {PRESETS.map((p) => (
          <button
            key={p.value}
            type="button"
            role="radio"
            aria-checked={draft.preset === p.value}
            className={`sched__preset${draft.preset === p.value ? ' is-on' : ''}`}
            onClick={() => onChange({ ...draft, preset: p.value })}
          >
            {p.label}
          </button>
        ))}
      </div>

      {NEEDS_TIME.has(draft.preset) || draft.preset === 'custom' ? (
        <div className="sched__row">
          {NEEDS_TIME.has(draft.preset) ? (
            <label className="stack stack--time">
              <span className="label">Time</span>
              <input
                className="field"
                type="time"
                value={draft.time}
                onChange={(e) => onChange({ ...draft, time: e.target.value || '09:00' })}
              />
            </label>
          ) : null}
          {draft.preset === 'weekly' ? (
            <label className="stack">
              <span className="label">Day</span>
              <select
                className="field"
                value={draft.weekday}
                onChange={(e) => onChange({ ...draft, weekday: Number(e.target.value) })}
              >
                {WEEKDAY_NAMES.map((name, i) => (
                  <option key={name} value={i}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {draft.preset === 'custom' ? (
            <label className="stack">
              <span className="label">Cron (5 fields, local time)</span>
              <input
                className="field field--mono"
                placeholder="30 6 * * 1-5"
                spellCheck={false}
                value={draft.custom}
                onChange={(e) => onChange({ ...draft, custom: e.target.value })}
              />
            </label>
          ) : null}
        </div>
      ) : null}

      <div className="sched__result">
        {cron ? (
          <>
            <code className="sched__cron">{cron}</code>
            <span className="sched__english">{cronToEnglish(cron)}</span>
            <span className={`sched__next${readable ? '' : ' sched__bad'}`}>
              {readable && next
                ? `Next run ${describeWhen(next)}.`
                : 'That is not a five-field cron expression this app can read, so it will not be scheduled. Check the fields: minute, hour, day of month, month, day of week.'}
            </span>
          </>
        ) : (
          <span className="sched__english">
            No schedule. This routine runs only when you press Run now.
          </span>
        )}
      </div>
    </div>
  );
}
