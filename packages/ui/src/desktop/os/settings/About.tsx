import { useState } from 'react';
import { useActions, useAppState } from '../../../state/app.js';
import { copyText } from '../../../lib/clipboard.js';
import { openInWork } from '../../machine.js';
import { G, p } from '../../p.js';
import { Btn } from '../../parts.js';
import { Scard, Sh3, Srow, Waiting, bytes, useAsk, useDo } from './rows.js';

/** System › About: what this computer is, and how big a model it can run by itself. */

const SIZES: ReadonlyArray<readonly [gb: number, models: string, short: string]> = [
  [16, '8B', '8B'],
  [32, '14B to 20B', '20B'],
  [64, '30B', '30B'],
  [128, '70B and up', '70B'],
];
const PLACE = ['first', 'second', 'third', 'last'];
/** Which of the four sizes this much memory is. A computer says a little less than it was sold with. */
export const sizeAt = (gb: number): number => Math.max(0, SIZES.findLastIndex(([g]) => gb >= g * 0.9));

export function About(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const { got, problem, put, again } = useAsk('machine.about', {});
  const screens = useAsk('machine.screens', {}).got;
  const run = useDo();
  const [name, setName] = useState<string | null>(null);
  if (!got) return <Waiting problem={problem} again={again} />;
  const at = sizeAt(got.memoryGb);
  const next = SIZES[at + 1];
  const screen = screens?.screens.find((s) => s.main);
  const V = ({ children, sub }: { children: React.ReactNode; sub?: string | null }): JSX.Element => (
    <span className={p('ab-v')}>
      {children}
      {sub ? (
        <>
          <br />
          <small className={p('muted')}>{sub}</small>
        </>
      ) : null}
    </span>
  );
  const { cpu } = got;
  const save = async (): Promise<void> => {
    const was = got.name;
    const done = name && name !== was ? await run('machine.rename', { name }) : null;
    setName(null);
    if (!done) return;
    put({ ...got, name: done.name });
    /* The same name on the phone and on lobstack.ai, when there is an account. */
    const mine = state.account?.status === 'ready' ? state.account.account?.deviceId : null;
    if (mine) void actions.renameDevice(mine, done.name);
    actions.store.toast('info', `This computer is now ${done.name}`, { label: 'Undo', run: () => void run('machine.rename', { name: was }).then((r) => r && put({ ...got, name: r.name })) });
  };
  return (
    <>
      <div className={p('ab-hero')}>
        <span className={p('ab-ic')}>
          <G i="desk" s={30} />
        </span>
        <div className={p('two grow')}>
          {name === null ? (
            <>
              <b style={{ fontSize: 18, fontWeight: 500 }}>{got.name}</b>
              <small className={p('muted')}>
                LobstackOS{state.daemonVersion ? ` ${state.daemonVersion}` : ''} · {got.os}
              </small>
            </>
          ) : (
            <>
              <form
                className={p('s-ren')}
                id="s-renf"
                onSubmit={(e) => {
                  e.preventDefault();
                  void save();
                }}
                onKeyDown={(e) => {
                  if (e.key !== 'Escape') return;
                  e.stopPropagation();
                  setName(null);
                }}
              >
                <input id="s-ren" value={name} maxLength={24} aria-label="Computer name" autoComplete="off" spellCheck={false} autoFocus onFocus={(e) => e.target.select()} onChange={(e) => setName(e.target.value)} />
                <button className={p('btn white')}>Save</button>
                <Btn kind="ghost" onClick={() => setName(null)}>
                  Cancel
                </Btn>
              </form>
              <small className={p('muted')}>Letters, numbers and dashes. Your phone picks up the new name by itself</small>
            </>
          )}
        </div>
        {name === null ? (
          <Btn kind="subtle" onClick={() => setName(got.name)}>
            Rename
          </Btn>
        ) : null}
      </div>

      <Sh3>What It Can Do</Sh3>
      <Scard className="ab-cap">
        <div className={p('ab-cap-h')}>
          <div className={p('two grow')}>
            <b>Runs {SIZES[at]![2]} models on its own, quickly</b>
            <small className={p('muted')}>{got.memoryGb} GB of memory. Memory decides how big a model can run here without the cloud</small>
          </div>
        </div>
        <div className={p('ab-meter')} role="img" aria-label={`${got.memoryGb} GB, the ${PLACE[at]} of four sizes`}>
          {SIZES.map(([g, models], i) => (
            <div key={g} className={p('ab-seg', i < at ? 'ok' : i === at && 'on')}>
              <i />
              <span className={p('ab-g num')}>{g} GB</span>
              <small className={p('muted')}>{models}</small>
            </div>
          ))}
        </div>
        <div className={p('ab-foot muted')}>{next ? `${next[2]} models fit but run slowly. ` : ''}Hard steps can go to the cloud, and every cloud step is on the receipt</div>
      </Scard>

      <Sh3>Hardware</Sh3>
      <Scard>
        <Srow end={<V sub={[`${cpu.cores} cores, ${cpu.threads} threads`, cpu.ghz ? `up to ${cpu.ghz} GHz` : ''].filter(Boolean).join(' · ')}>{cpu.name}</V>}>Processor</Srow>
        <Srow end={<V>{got.memoryGb} GB</V>}>Memory</Srow>
        {got.graphics.length > 0 ? <Srow end={<V sub={got.graphics.slice(1).join(', ')}>{got.graphics[0]}</V>}>Graphics</Srow> : null}
        {got.npu ? <Srow end={<V>{got.npu}</V>}>AI</Srow> : null}
        {got.disk ? <Srow end={<V sub={`${bytes(got.disk.free)} free`}>{bytes(got.disk.total)}</V>}>Storage</Srow> : null}
        {screen ? <Srow end={<V>{`${screen.w} × ${screen.h} · ${screen.hz} Hz`}</V>}>Display</Srow> : null}
        {got.wireless ? <Srow end={<V>{got.wireless}</V>}>Wireless</Srow> : null}
      </Scard>

      <Sh3>This Computer</Sh3>
      <Scard>
        {got.serial ? <Srow end={<V><span className={p('num')}>{got.serial}</span></V>}>Serial number</Srow> : null}
        {got.made ? <Srow end={<V>{got.made}</V>}>Built</Srow> : null}
        <Srow end={<V>{SIZES[at]![2]} models quickly{next ? `, ${next[2]} slowly` : ''}</V>}>Can run</Srow>
        <Srow end={<V>On this computer</V>}>Receipts kept</Srow>
      </Scard>
      <div className={p('row g8')} style={{ marginTop: 16 }}>
        <Btn onClick={() => openInWork(actions, 'performance')}>See Performance</Btn>
        <Btn onClick={() => openInWork(actions, 'storage')}>See Storage</Btn>
        <Btn
          kind="ghost"
          onClick={() =>
            void copyText([got.name, got.os, `${cpu.name} · ${cpu.cores} cores, ${cpu.threads} threads`, `${got.memoryGb} GB memory`, ...got.graphics, got.disk ? `${bytes(got.disk.total)} storage` : ''].filter(Boolean).join('\n')).then((ok) =>
              actions.store.toast(ok ? 'info' : 'warn', ok ? 'Specs copied' : 'The specs could not be copied'),
            )
          }
        >
          Copy Specs
        </Btn>
      </div>
    </>
  );
}
