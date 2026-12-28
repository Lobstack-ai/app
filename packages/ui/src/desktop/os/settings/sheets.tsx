import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { p } from '../../p.js';
import { stage } from '../../parts.js';
import { Sheet } from '../../sheet.js';

/** One of the design's sheets, over the Settings window. */
export function Over({ title, onClose, foot, children }: { title: string; onClose: () => void; foot: ReactNode; children: ReactNode }): JSX.Element {
  const inside = document.querySelector('#win-settings .p-inner') ?? stage();
  return createPortal(
    <div className="os-over">
      <Sheet title={title} className="ws-sh rx" onClose={onClose} foot={<><span className={p('grow')} />{foot}</>}>
        {children}
      </Sheet>
    </div>,
    inside,
  );
}
