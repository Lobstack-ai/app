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
import { useSimple } from '../state/app.js';
import { Select } from './Select.js';
import { TimeField } from './TimeField.js';
import './schedule.css';

const PRESETS: Array<{ value: SchedulePreset; label: string }> = [
  { value: 'weekdays', label: 'Every weekday at…' },
  { value: 'daily', label: 'Every day at…' },
  { value: 'weekly', label: 'Weekly on…' },
  { value: 'hourly', label: 'Every hour' },
  { value: 'manual', label: 'Only when I press Run' },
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
  const simple = useSimple();
  const cron = cronFromDraft(draft);
  // Simple mode does not offer raw cron; a schedule already written that way still shows as it is.
  const presets = simple && draft.preset !== 'custom' ? PRESETS.filter((p) => p.value !== 'custom') : PRESETS;
  const readable = cron ? isValidCron(cron) : true;
  const next = readable ? nextRun(cron) : null;

  return (
    <div className="sched">
      <div className="sched__presets" role="radiogroup" aria-label="Schedule">
        {presets.map((p) => (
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
              <TimeField
                value={draft.time}
                onChange={(time) => onChange({ ...draft, time: time || '09:00' })}
              />
            </label>
          ) : null}
          {draft.preset === 'weekly' ? (
            <label className="stack">
              <span className="label">Day</span>
              <Select<number>
                value={draft.weekday}
                onChange={(weekday) => onChange({ ...draft, weekday })}
                options={WEEKDAY_NAMES.map((name, i) => ({ value: i, label: name }))}
              />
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
            {simple ? null : <code className="sched__cron">{cron}</code>}
            <span className="sched__english">{cronToEnglish(cron)}</span>
            <span className={`sched__next${readable ? '' : ' sched__bad'}`}>
              {readable && next
                ? `Next run ${describeWhen(next)}.`
                : 'That is not a five-field cron expression this app can read, so it will not be scheduled. Check the fields: minute, hour, day of month, month, day of week.'}
            </span>
          </>
        ) : (
          <span className="sched__english">
            No schedule. It runs only when you press Run now.
          </span>
        )}
      </div>
    </div>
  );
}
