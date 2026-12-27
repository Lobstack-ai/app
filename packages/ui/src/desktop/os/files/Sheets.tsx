import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useActions } from '../../../state/app.js';
import { isPath } from './places.js';
import { onProgram, type DiskFile } from '../../openFile.js';
import { G, p } from '../../p.js';
import { Btn, stage } from '../../parts.js';
import { Sheet } from '../../sheet.js';
import { FilePick } from './Pick.js';
import { openOutside } from './work.js';

/** What files ask over the whole desktop: where to put one, and whether to start a program. */
export function FileSheets(): JSX.Element {
  const [program, setProgram] = useState<DiskFile | null>(null);
  useEffect(() => {
    onProgram(setProgram);
    return () => onProgram(null);
  }, []);
  return (
    <>
      <FilePick />
      {program ? createPortal(<Program file={program} onClose={() => setProgram(null)} />, stage()) : null}
    </>
  );
}

/** A program was double clicked. Opening it starts it, so it says what that means first. */
function Program({ file, onClose }: { file: DiskFile; onClose: () => void }): JSX.Element {
  const actions = useActions();
  const [busy, setBusy] = useState(false);
  const windows = /^[A-Za-z]:|^\\\\/.test(file.path) && isPath(file.path);
  const theirs = /\.(exe|msi|bat|cmd|com|scr|lnk)$/i.test(file.name);
  const here = windows || !theirs;
  const start = async (): Promise<void> => {
    setBusy(true);
    const ok = await openOutside(actions, file.path, true);
    setBusy(false);
    if (ok) onClose();
  };
  return (
    <div className="fv-over">
      <Sheet
        title={theirs ? 'This Is a Windows App' : 'This Is a Program'}
        className="ws-sh"
        onClose={onClose}
        foot={
          <>
            <span className={p('grow')} />
            <Btn kind="ghost" onClick={onClose}>
              {here ? 'Cancel' : 'Close'}
            </Btn>
            {here ? (
              <Btn kind="white" disabled={busy} onClick={() => void start()}>
                {busy ? 'Opening' : 'Open It'}
              </Btn>
            ) : null}
          </>
        }
      >
        <p className={p('muted')}>
          <b>{file.name}</b> {here ? 'starts when you open it, outside LobstackOS. Open it only if you know where it came from' : 'needs Windows. This computer can’t open it'}
        </p>
        {here ? (
          <div className={p('fd-k')}>
            {(
              [
                ['info', 'It can do anything you can do on this computer'],
                ['lock', 'Your agents can’t open programs this way. Only you can'],
              ] as const
            ).map(([i, words]) => (
              <div key={i}>
                <G i={i} s={15} />
                <span>{words}</span>
              </div>
            ))}
          </div>
        ) : null}
      </Sheet>
    </div>
  );
}
