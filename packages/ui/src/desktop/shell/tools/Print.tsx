import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { pagesOf, PAPER_SIZE, sheetsFor, type PaperName, type Printer, type Printers } from '@harness/core';
import { useActions, type Actions } from '../../../state/app.js';
import { filesAt, filesChanged } from '../../filesAt.js';
import { kept } from '../../kept.js';
import { Seg } from '../../os/settings/rows.js';
import { G, p } from '../../p.js';
import { Btn, Pick, stage, Toggle } from '../../parts.js';
import { drawSide, lay, makeReady, papersHere, printSheet, putPrinters, readPrinters, relays, usePrinters, type Laid, type PrintAsk, type Ready } from '../../printing.js';
import { nameOfPath, placeFor, plainFileName } from '../../saveFile.js';
import { tell } from '../../tell.js';
import { goSettings } from '../goSettings.js';

/** Printing: one sheet for every app, and the small printer in the bar while something prints. */

export const usedPrinter = kept('harness.printer', { last: '' });
const PDF = 'pdf';

/** One side of paper, drawn `width` pixels wide. */
export function Side({ side, pages, color, width }: { side: Laid; pages: Ready['pages']; color: boolean; width: number }): JSX.Element {
  const z = width / side.w;
  return (
    <span className={p('pr-side')} style={{ width, height: Math.round(side.h * z) }}>
      {side.cells.map((c) => (
        <span key={c.page} className={p('pr-cell')} style={{ width: c.w * z, height: c.h * z, transform: `translate(${(c.x * z).toFixed(1)}px, ${(c.y * z).toFixed(1)}px)` }}>
          <span className={p('pr-pg', !color && 'bw')}>
            <img src={pages[c.page]!.src} alt="" style={{ display: 'block', width: '100%', height: '100%' }} />
          </span>
        </span>
      ))}
    </span>
  );
}
const Row = ({ name, children }: { name: string; children: ReactNode }): JSX.Element => (
  <div className={p('pr-r')}>
    <span className={p('two grow')}>
      <span>{name}</span>
    </span>
    {children}
  </div>
);

export function PrintSheet(): JSX.Element | null {
  const ask = useSyncExternalStore(printSheet.hear, printSheet.now);
  return ask ? <Open ask={ask} /> : null;
}

function Open({ ask }: { ask: PrintAsk }): JSX.Element {
  const actions = useActions();
  const all = usePrinters();
  const { last } = usedPrinter.use();
  const papers = papersHere();
  const [ready, setReady] = useState<Ready | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [to, setTo] = useState<string | null>(ask.printer ?? null);
  const [copies, setCopies] = useState(ask.copies ?? 1);
  const [which, setWhich] = useState<'all' | 'this' | 'range'>('all');
  const [range, setRange] = useState('');
  const [color, setColor] = useState<boolean | null>(ask.color ?? null);
  const [both, setBoth] = useState<boolean | null>(null);
  const [more, setMore] = useState(false);
  const [paper, setPaper] = useState<PaperName>(papers[0]!);
  const [turned, setTurned] = useState<boolean | null>(null);
  const [up, setUp] = useState<1 | 2 | 4>(1);
  const [seen, setSeen] = useState(0);
  const [busy, setBusy] = useState(false);
  const list = all?.printers ?? [];
  useEffect(() => void readPrinters(actions), [actions]);
  /* The one used last, else the computer's own, else a PDF. Settled once, when the printers are known. */
  useEffect(() => {
    if (to === null && all) setTo((all.printers.find((x) => x.id === last) ?? all.printers.find((x) => x.main) ?? all.printers[0])?.id ?? PDF);
  }, [all, to, last]);
  const again = relays(ask.what);
  useEffect(() => {
    let live = true;
    setProblem(null);
    void makeReady(actions, ask.what, again && turned === true).then(
      (r) => live && setReady(r),
      (err: unknown) => live && setProblem(err instanceof Error ? err.message : String(err)),
    );
    return () => {
      live = false;
    };
  }, [actions, ask, again && turned === true]);
  useEffect(() => {
    const esc = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || document.getElementById('tbmenu')) return;
      e.preventDefault();
      e.stopPropagation();
      printSheet.close();
    };
    globalThis.addEventListener('keydown', esc, true);
    return () => globalThis.removeEventListener('keydown', esc, true);
  }, []);

  const pdf = to === PDF;
  const at = list.find((x) => x.id === to);
  const pages = ready?.pages ?? [];
  const n = pages.length;
  const land = turned ?? (pages[0] ? pages[0].w > pages[0].h : false);
  const inColor = color ?? (pdf || at?.color !== false);
  const duplex = both ?? at?.duplex === true;
  const picked = which === 'all' ? pages.map((_, i) => i) : which === 'this' ? [Math.min(seen, n - 1)].filter((i) => i >= 0) : pagesOf(range, n);
  const sides = lay(pages, picked, up, PAPER_SIZE[paper], land);
  const sheets = sheetsFor(picked.length, up, copies, duplex);
  const bad = picked.length === 0;
  const name = ready?.name ?? ('name' in ask.what ? ask.what.name : '');
  /* Exactly as it was made: then the file itself goes, sharp and with its words still words. */
  const asMade = which === 'all' && up === 1 && inColor && (turned === null || again);

  const go = async (): Promise<void> => {
    if (!ready || bad || busy) return;
    setBusy(true);
    try {
      const laid = asMade ? { id: ready.id } : { sides: await drawAll(actions, sides, ready.pages, inColor) };
      if (pdf) {
        const place = await placeFor(actions, 'documents', true);
        if (!place) throw new Error('This window can’t reach your folders. Open LobstackOS on your computer to save files');
        const { path } = await actions.transport.request('print.save', { ...laid, name: plainFileName(name.replace(/\.\w{2,5}$/, '')), folder: place.path });
        filesChanged();
        printSheet.close();
        actions.store.toast('info', `${nameOfPath(path)} saved in ${place.name}`, { label: 'Show', run: () => filesAt.folder(place.path) });
        return;
      }
      putPrinters(await actions.transport.request('print.send', { ...laid, name, printer: to!, copies, color: inColor, duplex: duplex && at?.duplex !== false, paper, land: up === 2 ? !land : land }));
      usedPrinter.set({ last: to! });
      printSheet.close();
      ask.sent?.();
    } catch (err) {
      setBusy(false);
      tell(err instanceof Error ? err.message : String(err), { warn: true });
    }
  };
  return createPortal(
    <div id="pr-sheet">
      <div className={p('st-scrim')} onClick={() => printSheet.close()} />
      <div className={p('pr-box')} role="dialog" aria-modal="true" aria-label={`Print ${name}`}>
        <div
          className={p('pr-prev')}
          tabIndex={0}
          aria-label="Preview"
          onScroll={(e) => {
            const box = e.currentTarget;
            const mid = box.getBoundingClientRect().top + box.clientHeight / 2;
            const i = [...box.querySelectorAll('figure')].findIndex((f) => f.getBoundingClientRect().bottom > mid);
            if (i >= 0 && which !== 'this') setSeen(sides[i]?.cells[0]?.page ?? 0);
          }}
        >
          {problem ? (
            <p className={p('muted')}>{problem}</p>
          ) : !ready ? (
            <p className={p('muted')}>Laying out the pages…</p>
          ) : bad ? (
            <p className={p('muted')}>Type which pages to print, like 1-3, 5</p>
          ) : (
            sides.map((s, i) => (
              <figure key={i}>
                <Side side={s} pages={pages} color={inColor} width={s.w > s.h ? 330 : 280} />
                <figcaption className={p('num')}>{sides.length > 1 ? `${i + 1} of ${sides.length}` : '\u00a0'}</figcaption>
              </figure>
            ))
          )}
        </div>
        <div className={p('pr-opt')}>
          <div className={p('row')}>
            <span className={p('two grow')}>
              <b className={p('wl-st')}>Print</b>
              <small className={p('muted clip')}>{name}</small>
            </span>
            <Btn kind="ghost icon" aria-label="Close" onClick={() => printSheet.close()}>
              <G i="x" s={16} />
            </Btn>
          </div>
          <div className={p('pr-l')}>
            <div className={p('fld')}>
              Printer
              <Pick label="Printer" value={to ?? PDF} options={[...list.map((x) => [x.id, x.name] as const), [PDF, 'Save as a PDF']]} onPick={setTo} />
            </div>
            {at?.bad ? (
              <div className={p('pr-warn')}>
                <G i="warn" s={14} />
                <span>{at.status}. It prints when that’s fixed</span>
              </div>
            ) : null}
            {n > 1 ? (
              <Row name="Pages">
                <Seg className={p('pr-seg')} label="Pages" value={which} options={[['all', 'All'], ['this', 'This One'], ['range', 'Some']]} onPick={setWhich} />
              </Row>
            ) : null}
            {which === 'range' ? (
              <label className={p('fld')}>
                <input id="pr-range" autoFocus value={range} placeholder="1-3, 5" aria-label="Which pages" onChange={(e) => setRange(e.target.value)} />
              </label>
            ) : null}
            {pdf ? null : (
              <Row name="Copies">
                <span className={p('pr-st')}>
                  <button type="button" aria-label="Fewer" disabled={copies < 2} onClick={() => setCopies(copies - 1)}>
                    <G d="M6 12h12" s={14} />
                  </button>
                  <b className={p('num')} aria-live="polite">
                    {copies}
                  </b>
                  <button type="button" aria-label="More" disabled={copies > 98} onClick={() => setCopies(copies + 1)}>
                    <G i="plus" s={14} />
                  </button>
                </span>
              </Row>
            )}
            {pdf || at?.color !== false ? (
              <Row name="Color">
                <Seg className={p('pr-seg')} label="Color" value={inColor ? 1 : 0} options={[[1, 'Color'], [0, 'Black and White']]} onPick={(v) => setColor(v === 1)} />
              </Row>
            ) : null}
            {!pdf && at?.duplex !== false && (n > 1 || copies > 1) ? (
              <Row name="Print on both sides">
                <Toggle on={duplex} label="Print on both sides" onChange={setBoth} />
              </Row>
            ) : null}
            <button type="button" className={p('pr-more')} aria-expanded={more} onClick={() => setMore(!more)}>
              {more ? 'Fewer Options' : 'More Options'}
              <G d={more ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6'} s={14} />
            </button>
            {more ? (
              <>
                <Row name="Paper">
                  <Pick label="Paper" value={paper} options={papers.map((x) => [x, x] as const)} onPick={setPaper} />
                </Row>
                <Row name="Direction">
                  <Seg className={p('pr-seg')} label="Direction" value={land ? 1 : 0} options={[[0, 'Tall'], [1, 'Wide']]} onPick={(v) => setTurned(v === 1)} />
                </Row>
                {n > 1 ? (
                  <Row name="Pages on each side">
                    <Seg className={p('pr-seg')} label="Pages on each side" value={up} options={[[1, '1'], [2, '2'], [4, '4']]} onPick={setUp} />
                  </Row>
                ) : null}
              </>
            ) : null}
          </div>
          <div className={p('pr-f')}>
            <small className={p('muted num')}>{bad || !ready ? '' : pdf ? `${picked.length} ${picked.length === 1 ? 'page' : 'pages'}` : `Uses ${sheets} ${sheets === 1 ? 'sheet' : 'sheets'} of paper`}</small>
            <Btn kind="white" autoFocus disabled={bad || !ready || busy || to === null} onClick={() => void go()}>
              {busy ? (pdf ? 'Saving…' : 'Sending…') : pdf ? 'Save' : 'Print'}
            </Btn>
          </div>
        </div>
      </div>
    </div>,
    stage(),
  );
}
async function drawAll(actions: Actions, sides: readonly Laid[], pages: Ready['pages'], color: boolean): Promise<string[]> {
  const ids: string[] = [];
  for (const s of sides) ids.push((await actions.transport.request('print.side', { jpeg: await drawSide(s, pages, color) })).id);
  return ids;
}

/* ---------------- what's printing ---------------- */

const PAUSE = 'M8 5v14M16 5v14';
const PLAY = 'M8 5l11 7-11 7z';

/** The small printer in the bar. It leaves when the last page is out. */
export function PrintButton(): JSX.Element | null {
  const actions = useActions();
  const all = usePrinters();
  const [at, setAt] = useState<number | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const busy = (all?.printers ?? []).filter((x) => x.jobs.length > 0);
  const some = busy.length > 0;
  const stuck = busy.find((x) => x.bad);
  const said = useRef<string | null>(null);
  useEffect(() => {
    if (!some) return setAt(null);
    const t = setInterval(() => void readPrinters(actions), 3_000);
    return () => clearInterval(t);
  }, [some, actions]);
  /* A printer that needs somebody is worth one line. Nothing else is said. */
  const trouble = stuck ? `${stuck.id} ${stuck.status}` : null;
  useEffect(() => {
    if (trouble && trouble !== said.current && stuck) tell(`${stuck.name}: ${stuck.status.toLowerCase()}. Your pages are waiting`, { warn: true, act: 'Show', run: () => show() });
    said.current = trouble;
  }, [trouble]);
  useEffect(() => {
    if (at === null) return undefined;
    const away = (e: PointerEvent): void => {
      if (!(e.target as Element).closest('#pr-pop, #tb-print')) setAt(null);
    };
    globalThis.addEventListener('pointerdown', away, true);
    return () => globalThis.removeEventListener('pointerdown', away, true);
  }, [at]);
  const show = (): void => {
    const s = stage().getBoundingClientRect();
    const b = button.current?.getBoundingClientRect();
    setAt(Math.round(Math.max(8, Math.min((b?.right ?? s.right) - s.left - 320, s.width - 328))));
  };
  if (!some) return null;
  const count = busy.reduce((n, x) => n + x.jobs.length, 0);
  return (
    <>
      <button ref={button} type="button" id="tb-print" className={p('tbtn', stuck && 'bad')} aria-haspopup="menu" aria-expanded={at !== null} aria-label={stuck ? `${stuck.name}: ${stuck.status}` : `${count} printing`} onClick={() => (at === null ? show() : setAt(null))}>
        <G i="print" s={16} />
        <span className={p('num')}>{stuck ? stuck.status : count > 1 ? `${count} Printing` : 'Printing'}</span>
      </button>
      {at !== null
        ? createPortal(
            <div id="pr-pop" style={{ left: at } as CSSProperties} role="dialog" aria-label="What’s printing">
              {busy.map((x) => (
                <div key={x.id}>
                  <div className={p('prp-h')}>
                    <b>{x.name}</b>
                    <small className={p(x.bad ? 'pr-amb' : 'muted')}>{x.status}</small>
                  </div>
                  {x.bad ? (
                    <div className={p('pr-warn')}>
                      <G i="warn" s={14} />
                      <span className={p('grow')}>{fix(x)}. Printing starts by itself</span>
                    </div>
                  ) : null}
                  {x.jobs.map((j) => (
                    <Job key={j.id} printer={x} id={j.id} name={j.name} status={j.status} />
                  ))}
                </div>
              ))}
              <div className={p('sep')} />
              <button
                type="button"
                className={p('envrow')}
                onClick={() => {
                  setAt(null);
                  goSettings(actions, 'printers');
                }}
              >
                <G i="gear" s={18} />
                <span>Printers and Scanners</span>
              </button>
            </div>,
            stage(),
          )
        : null}
    </>
  );
}
const fix = (x: Printer): string => (/paper$/i.test(x.status) ? 'Add paper' : /stuck/i.test(x.status) ? 'Open it and pull the paper out' : /door/i.test(x.status) ? 'Close its door' : /ink/i.test(x.status) ? 'Change the ink' : 'Turn it on, and check it’s on your network');

function Job({ printer, id, name, status }: { printer: Printer; id: string; name: string; status: string }): JSX.Element {
  const actions = useActions();
  const held = /paused|held/i.test(status);
  const act = async (what: 'cancel' | 'hold' | 'resume'): Promise<void> => {
    try {
      putPrinters((await actions.transport.request('machine.printer', { id: printer.id, what, job: id })) as Printers);
    } catch (err) {
      tell(err instanceof Error ? err.message : String(err), { warn: true });
    }
  };
  return (
    <div className={p('pr-j')}>
      <span className={p('two grow')}>
        <span className={p('clip')}>{name}</span>
        <small className={p('muted num')}>{printer.bad ? 'Waiting for the printer' : status}</small>
      </span>
      <Btn kind="ghost icon" aria-label={held ? 'Resume' : 'Pause'} onClick={() => void act(held ? 'resume' : 'hold')}>
        <G d={held ? PLAY : PAUSE} s={14} />
      </Btn>
      <Btn kind="ghost icon" aria-label={`Cancel ${name}`} onClick={() => void act('cancel')}>
        <G i="x" s={14} />
      </Btn>
    </div>
  );
}
