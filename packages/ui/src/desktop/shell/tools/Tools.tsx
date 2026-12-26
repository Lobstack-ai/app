import { useEffect, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { useActions } from '../../../state/app.js';
import { askAbout } from '../../lob/askAbout.js';
import { Scan } from '../../os/settings/Scan.js';
import { p } from '../../p.js';
import { stage } from '../../parts.js';
import { easePrefs } from '../../prefs.js';
import { printableIn, printSheet, readPrinters, type ToPrint } from '../../printing.js';
import { useQuietEnds } from '../../quiet.js';
import { recording } from '../../recording.js';
import { nameOfPath } from '../../saveFile.js';
import { tell } from '../../tell.js';
import { useTool } from '../../tools.js';
import type { AppId } from '../../windows.js';
import { PrintButton, PrintSheet } from './Print.js';

/** Where the everyday tools live: whatever a menu, a key or a right-click opens by name. */
export function Tools({ front }: { front: AppId | null }): JSX.Element {
  const actions = useActions();
  const [scan, setScan] = useState<{ id: string; name: string } | null>(null);
  useQuietEnds();
  useEffect(() => void readPrinters(actions), [actions]);
  useTool('magnify', () => easePrefs.set({ zoom: easePrefs.get().zoom > 1 ? 1 : 2 }));
  useTool('record', () => (recording.now() ? recording.stop() : askAbout.open({ record: true })));
  useTool('print', (d) => {
    const what: ToPrint | null = d.what ? (d.what as ToPrint) : typeof d.path === 'string' ? { path: d.path, name: nameOfPath(d.path) } : front ? printableIn(front) : null;
    if (what) printSheet.open({ what });
    else tell(front ? 'This app has nothing to print' : 'Couldn’t find anything to print. Open it first', { warn: true });
  });
  useTool('scan', (d) => {
    if (typeof d.id === 'string') return setScan({ id: d.id, name: String(d.name ?? 'Scanner') });
    void readPrinters(actions).then((all) => {
      const first = all?.scanners[0];
      if (first) setScan(first);
      else tell('Add a printer that can scan first', { warn: true });
    });
  });
  return (
    <>
      <PrintSheet />
      {scan ? createPortal(<Scan from={scan} onClose={() => setScan(null)} />, stage()) : null}
    </>
  );
}

/** In the bar only while they have something to say. */
export function ToolButtons(): JSX.Element {
  return (
    <>
      <RecordButton />
      <PrintButton />
    </>
  );
}

function RecordButton(): JSX.Element | null {
  const on = useSyncExternalStore(recording.hear, recording.now);
  const [, tick] = useState(0);
  useEffect(() => {
    if (!on) return undefined;
    const t = setInterval(() => tick((n) => n + 1), 500);
    return () => clearInterval(t);
  }, [on]);
  if (!on) return null;
  const s = Math.floor((Date.now() - on.since) / 1000);
  return (
    <button type="button" id="tb-rec" className={p('tbtn')} aria-label="Stop recording" onClick={() => recording.stop()}>
      <i />
      <span className={p('num')}>{`${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`}</span>
      <b>Stop</b>
    </button>
  );
}
