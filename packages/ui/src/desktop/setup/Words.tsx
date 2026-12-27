import { useEffect, useMemo, useState, type MutableRefObject } from 'react';
import { useActions } from '../../state/app.js';
import { errorText } from '../os/settings/rows.js';
import { G, p } from '../p.js';
import { Btn } from '../parts.js';
import { PinPad } from './Pin.js';
import { quiz, type Quiz } from './plan.js';

/** The recovery words on their paper, then two questions to know they were written down. */
export function WordsStep({ name, pin, hasPin, known, onKnown, onPin }: { name: string; /** Typed in this setup, so it isn't asked for twice. */ pin: MutableRefObject<string | null>; hasPin: boolean; known: boolean; onKnown: (v: boolean) => void; onPin: (pin: string) => Promise<string | null> }): JSX.Element {
  const actions = useActions();
  const [words, setWords] = useState<string[] | null>(null);
  const [show, setShow] = useState(!known);
  const [asks, setAsks] = useState<[Quiz, Quiz] | null>(null);
  const [right, setRight] = useState(0);
  const [bad, setBad] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const [unlocked, setUnlocked] = useState(!hasPin || pin.current !== null);
  useEffect(() => {
    if (!show || !unlocked || words) return;
    void actions.transport.request('backup.words', pin.current ? { pin: pin.current } : {}).then((r) => setWords(r.words), (err: unknown) => setSaid(errorText(err)));
  }, [show, unlocked, words, actions, pin]);
  useEffect(() => {
    if (!bad) return undefined;
    const t = setTimeout(() => setBad(false), 1600);
    return () => clearTimeout(t);
  }, [bad]);
  const today = useMemo(() => new Date().toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' }), []);
  const again = (): void => {
    setAsks(null);
    setRight(0);
    setBad(false);
    setShow(true);
  };

  if (known && !show) {
    return (
      <div className={p('ob-wq')}>
        <span className={p('ob-bigok')}>
          <G i="check" s={28} w={1.8} />
        </span>
        <div className={p('ob-lbl2')} role="status">
          You have them
        </div>
        <p className={p('ob-exp')}>Keep the paper somewhere safe, away from this computer</p>
        <button type="button" className={p('ob-link')} onClick={again}>
          Show the Words Again
        </button>
      </div>
    );
  }
  if (!unlocked)
    return (
      <PinPad
        from="now"
        set={false}
        nowSays="Type your PIN to see them"
        onRedo={() => undefined}
        onPin={async () => null}
        onNow={async (six) => {
          const no = await onPin(six);
          if (!no) setUnlocked(true);
          return no;
        }}
      />
    );
  if (asks) {
    const q = asks[right]!;
    return (
      <div className={p('ob-wq')}>
        <div className={p('ob-lbl2')} role="status">
          {bad ? <span className={p('bad')}>Not that one. Check your paper</span> : `What’s word number ${q.at + 1}?`}
        </div>
        <div className={p('ob-wo')} data-secret>
          {q.choices.map((w) => (
            <button
              key={w}
              type="button"
              onClick={() => {
                if (w !== words![q.at]) return setBad(true);
                setBad(false);
                if (right === 0) return setRight(1);
                setShow(false);
                setAsks(null);
                setRight(0);
                onKnown(true);
              }}
            >
              {w}
            </button>
          ))}
        </div>
        <button type="button" className={p('ob-link')} onClick={again}>
          Show the Words Again
        </button>
      </div>
    );
  }
  return (
    <>
      <div className={`${p('ob-paper')} os-paper`} data-secret>
        <div className={p('ob-ph')}>
          <b>Recovery words</b>
          <span>
            {name.trim() || 'You'}, {today}
          </span>
        </div>
        <ol>
          {(words ?? Array.from({ length: 24 }, () => '')).map((w, i) => (
            <li key={i}>
              <i>{i + 1}</i>
              {w}
            </li>
          ))}
        </ol>
      </div>
      <div className={p('ob-pf')}>
        <small className={p('ob-note', said && 'ob-warn')} role={said ? 'alert' : undefined}>
          {said ?? 'Made on this computer and shown only here. Write them in this order'}
        </small>
        <Btn disabled={!words} onClick={() => setAsks(quiz(words!))}>
          I Wrote Them Down
        </Btn>
      </div>
    </>
  );
}
