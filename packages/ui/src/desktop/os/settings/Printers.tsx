import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { FoundPrinter, Printer } from '@harness/core';
import { useActions } from '../../../state/app.js';
import { openSystemSettings } from '../../machine.js';
import { G, p } from '../../p.js';
import { Btn, Link, Pick, stage } from '../../parts.js';
import { Irow, Quiet, Scard, Sh3, Shl, Sico, Srow, Tog, Waiting, useAsk, useDo } from './rows.js';
import { putPrinters, usedPrinter } from '../../printing.js';
import { Scan } from './Scan.js';

/** Bluetooth and Devices › Printers and Scanners. */

export function Printers(): JSX.Element {
  const actions = useActions();
  const run = useDo();
  const { got, problem, put, again } = useAsk('machine.printers', {});
  const [open, setOpen] = useState<string | null>(null);
  const [found, setFound] = useState<FoundPrinter[] | null>(null);
  const [looking, setLooking] = useState(false);
  const [adding, setAdding] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [scan, setScan] = useState<{ id: string; name: string } | null>(null);
  const busy = got?.printers.some((x) => x.jobs.length > 0) === true;
  useEffect(() => {
    if (!busy) return undefined;
    const t = setInterval(() => void again(), 3_000);
    return () => clearInterval(t);
  }, [busy, again]);
  if (!got) return <Waiting problem={problem} again={again} />;
  const { printers, scanners } = got;
  const act = async (x: Printer, what: 'main' | 'test' | 'remove' | 'cancel' | 'agents' | 'noAgents', job?: string): Promise<void> => {
    const now = await run('machine.printer', { id: x.id, what, ...(job ? { job } : {}) }, 'printers');
    if (!now) return;
    put(now);
    putPrinters(now);
    if (what === 'test') actions.store.toast('info', `A test page is on its way to ${x.name}`);
    if (what === 'remove') {
      setRemoving(null);
      actions.store.toast('info', `${x.name} removed`);
    }
  };
  const look = async (): Promise<void> => {
    setLooking(true);
    const r = await run('machine.findPrinters', {}, 'printers');
    setLooking(false);
    if (r) setFound(r.found);
  };
  const add = async (f: FoundPrinter): Promise<void> => {
    setAdding(f.uri);
    const now = await run('machine.addPrinter', f, 'printers');
    setAdding(null);
    if (!now) return;
    put(now);
    setFound((l) => l?.filter((x) => x.uri !== f.uri) ?? null);
    setOpen(now.printers.find((x) => x.name === f.name)?.id ?? null);
  };
  const { start, last } = usedPrinter.use();
  return (
    <>
      <Scard>
        {printers.length + scanners.length === 0 ? <Quiet>No printers yet</Quiet> : null}
        {printers.map((x) => {
          const on = open === x.id;
          const eye = scanners.find((s) => s.id === x.id || s.name === x.name);
          return (
            <div key={x.id} className={p('pr-p', on && 'on')}>
              <button type="button" className={p('crow')} aria-expanded={on} onClick={() => setOpen(on ? null : x.id)}>
                <Sico i="print" />
                <span className={p('two grow')}>
                  <span>{x.name}</span>
                  <small className={p(x.bad ? 'pr-amb' : 'muted')}>
                    {x.where} · {x.status}
                  </small>
                </span>
                {start === 'last' ? x.id === last ? <small className={p('muted')}>Used last</small> : null : x.id === start ? <small className={p('muted')}>Default</small> : null}
                {on ? <G d="M6 15l6-6 6 6" s={16} /> : <G i="chevd2" s={16} />}
              </button>
              {on ? (
                <div className={p('pr-b')}>
                  {x.bad ? (
                    <div className={p('pr-warn')}>
                      <G i="warn" s={14} />
                      <span className={p('grow')}>{x.status}. Printing starts by itself when that’s fixed</span>
                    </div>
                  ) : null}
                  {x.jobs.length > 0 ? (
                    <div className={p('pr-js')}>
                      {x.jobs.map((j) => (
                        <div key={j.id} className={p('pr-j')}>
                          <span className={p('two grow')}>
                            <span className={p('clip')}>{j.name}</span>
                            <small className={p('muted num')}>{j.status}</small>
                          </span>
                          <Btn kind="ghost icon" aria-label={`Cancel ${j.name}`} title="Cancel" onClick={() => void act(x, 'cancel', j.id)}>
                            <G i="x" s={14} />
                          </Btn>
                        </div>
                      ))}
                    </div>
                  ) : null}
                  <div className={p('ws-tg')}>
                    <span className={p('two grow')}>
                      <span>Agents can use it</span>
                      <small className={p('muted')}>They ask each time, and you see the pages first</small>
                    </span>
                    <Tog on={x.agents === true} label={`Agents can use ${x.name}`} onChange={(on) => void act(x, on ? 'agents' : 'noAgents')} />
                  </div>
                  <div className={p('row g8')}>
                    {removing === x.id ? (
                      <>
                        <span className={p('grow sm')}>Remove {x.name}? You can add it again</span>
                        <Btn kind="subtle" onClick={() => setRemoving(null)}>
                          Keep
                        </Btn>
                        <Btn onClick={() => void act(x, 'remove')}>Remove</Btn>
                      </>
                    ) : (
                      <>
                        {eye ? <Btn onClick={() => setScan(eye)}>Scan a Document</Btn> : null}
                        <Btn onClick={() => void act(x, 'test')}>Print a Test Page</Btn>
                        <span className={p('grow')} />
                        <Btn kind="ghost" onClick={() => setRemoving(x.id)}>
                          Remove
                        </Btn>
                      </>
                    )}
                  </div>
                </div>
              ) : null}
            </div>
          );
        })}
        {scanners
          .filter((s) => !printers.some((x) => x.id === s.id || x.name === s.name))
          .map((s) => (
            <Irow key={s.id} i="scan" name={s.name} note="A scanner" end={<Btn onClick={() => setScan(s)}>Scan a Document</Btn>} />
          ))}
      </Scard>
      <Sh3
        action={
          <>
            {looking ? <span className={p('spin')} style={{ marginLeft: 8 }} /> : null}
            <Shl disabled={looking} onClick={() => void look()}>
              {looking ? 'Looking…' : 'Look for Printers'}
            </Shl>
          </>
        }
      >
        Add a Printer
      </Sh3>
      <Scard>
        {found?.length ? (
          found.map((f) => (
            <Irow
              key={f.uri}
              i="print"
              name={f.name}
              note="On this network"
              end={
                adding === f.uri ? (
                  <span className={p('spin')} />
                ) : (
                  <Btn disabled={adding !== null} onClick={() => void add(f)}>
                    Add
                  </Btn>
                )
              }
            />
          ))
        ) : (
          <Quiet>{looking ? 'Looking on your network and USB…' : found ? 'No other printers found' : 'Printers on your network, or plugged in, show up here'}</Quiet>
        )}
      </Scard>
      <p className={p('muted')}>
        Most newer printers work without a driver. For an older one, <Link onClick={() => void openSystemSettings(actions, 'printers')}>Get Its Driver in Your Computer’s Settings</Link>
      </p>
      {printers.length > 0 ? (
        <>
          <Sh3>When You Print</Sh3>
          <Scard>
            <Srow
              end={
                <Pick
                  label="Start with"
                  value={printers.some((x) => x.id === start) ? start : 'last'}
                  options={[['last', 'The One I Used Last'] as const, ...printers.map((x) => [x.id, x.name] as const)]}
                  onPick={(id) => {
                    usedPrinter.set({ start: id });
                    /* The computer's own default too, so other programs agree. */
                    const x = printers.find((q) => q.id === id);
                    if (x) void act(x, 'main');
                  }}
                />
              }
            >
              Start with
            </Srow>
          </Scard>
        </>
      ) : null}
      {scan ? createPortal(<Scan from={scan} onClose={() => setScan(null)} />, stage()) : null}
    </>
  );
}
