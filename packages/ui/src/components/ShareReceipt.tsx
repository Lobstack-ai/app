import { useEffect, useRef, useState } from 'react';
import type { Id, ReceiptShareView, ReceiptSnapshot } from '@harness/core';
import { useActions } from '../state/app.js';
import { copyText } from '../lib/clipboard.js';
import { linkLife, shortLink } from '../lib/receiptShare.js';

/**
 * "Copy link" on a receipt, and the "Share this receipt" popover under it
 * (approved design, 2026-12-15). Only in a workspace shared with a team: the
 * link opens on lobstack.ai for people in it, and for nobody else.
 *
 * The first press makes the link (the daemon seals the receipt with a key
 * that stays in the link, and lobstack.ai keeps only what it cannot read),
 * copies it, and opens the popover. The link is kept on this computer, so a
 * later press copies the same one; Stop sharing deletes lobstack.ai's copy.
 */
export function ShareReceipt({
  runId,
  workspace,
  snapshot,
}: {
  runId: Id;
  workspace: string;
  snapshot: () => ReceiptSnapshot;
}): JSX.Element {
  const actions = useActions();
  const [share, setShare] = useState<ReceiptShareView | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let live = true;
    setShare(null);
    setOpen(false);
    void actions.ask('receipt.link', { runId }).then((r) => {
      if (!live || !r) return;
      setShare(r.share);
    });
    return () => {
      live = false;
    };
  }, [actions, runId]);

  // Escape or a press outside closes it, and the focus goes back to the button.
  useEffect(() => {
    if (!open) return;
    const close = (): void => {
      setOpen(false);
      opener.current?.focus();
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') close();
    };
    const onDown = (e: MouseEvent): void => {
      const t = e.target as Node | null;
      if (t && !box.current?.contains(t) && !opener.current?.contains(t)) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDown);
    };
  }, [open]);

  const copy = async (link: string): Promise<void> => {
    setCopied(await copyText(link));
  };

  const press = async (): Promise<void> => {
    if (busy) return;
    if (share) {
      setOpen(true);
      await copy(share.link);
      return;
    }
    setBusy(true);
    try {
      const r = await actions.ask('receipt.share', { runId, snapshot: snapshot() });
      if (!r) return; // The reason is already on screen.
      setShare(r.share);
      setOpen(true);
      await copy(r.share.link);
    } finally {
      setBusy(false);
    }
  };

  const stop = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    try {
      const r = await actions.ask('receipt.unshare', { runId });
      if (!r) return;
      setShare(null);
      setCopied(false);
      setOpen(false);
      opener.current?.focus();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rshare">
      <button
        ref={opener}
        type="button"
        className="btn"
        aria-expanded={open}
        aria-haspopup="dialog"
        disabled={busy && !share}
        onClick={() => void press()}
      >
        {busy && !share ? 'Making the link…' : 'Copy link'}
      </button>
      {open && share ? (
        <div ref={box} className="rshare__pop" role="dialog" aria-label="Share this receipt">
          <p className="rshare__title">Share this receipt</p>
          <p className="rshare__note">
            Anyone in {workspace} with the link can read it. It&rsquo;s encrypted, so Lobstack can&rsquo;t read it either.
          </p>
          <div className="rshare__row">
            <span className="rshare__link" title="The link">
              {shortLink(share.link)}
            </span>
            <button type="button" className="btn btn--primary" onClick={() => void copy(share.link)}>
              {copied ? 'Copied' : 'Copy link'}
            </button>
          </div>
          <div className="rshare__foot">
            <span>{linkLife(share)}</span>
            <button type="button" className="btn btn--quiet" disabled={busy} onClick={() => void stop()}>
              Stop sharing
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
