import { useEffect, useRef, useState, type DragEvent } from 'react';
import { useActions, useAppState } from '../../../state/app.js';
import { handTo } from '../../ask.js';
import { filesAt, filesChanged } from '../../filesAt.js';
import { openFile } from '../../openFile.js';
import { G, p } from '../../p.js';
import { Btn, Pick, Toggle } from '../../parts.js';
import { nameOfPath, plainFileName } from '../../saveFile.js';
import { here } from '../../spaces.js';
import { tell } from '../../tell.js';
import { Seg, useDo } from './rows.js';

interface Page {
  /** The scanner's own picture, saved untouched while nobody turns it. */
  id?: string;
  src: string;
  /** Quarter turns. */
  rot: number;
}
const CAMERA = 'M4 8h3.500l1.500-2.500h6L16.500 8H20v11H4zM12 10.500a3 3 0 1 0 0 6 3 3 0 0 0 0-6z';
/** The longest side kept: 11 inches at 200 dots. */
const LONGEST = 2200;

/** The page as it will be saved: turned, and without color if that was picked. */
async function bake({ src, rot }: Page, color: boolean): Promise<string> {
  const image = new Image();
  image.src = src;
  await image.decode();
  const k = Math.min(1, LONGEST / Math.max(image.naturalWidth, image.naturalHeight));
  const [w, h] = [Math.round(image.naturalWidth * k), Math.round(image.naturalHeight * k)];
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = rot % 2 ? [h, w] : [w, h];
  const g = canvas.getContext('2d')!;
  g.translate(canvas.width / 2, canvas.height / 2);
  g.rotate((rot * Math.PI) / 2);
  g.drawImage(image, -w / 2, -h / 2, w, h);
  if (!color) {
    const all = g.getImageData(0, 0, canvas.width, canvas.height);
    for (let i = 0; i < all.data.length; i += 4) all.data[i] = all.data[i + 1] = all.data[i + 2] = all.data[i]! * 0.299 + all.data[i + 1]! * 0.587 + all.data[i + 2]! * 0.114;
    g.putImageData(all, 0, 0);
  }
  return canvas.toDataURL('image/jpeg', 0.9).split(',')[1]!;
}

/** Pages from the glass, the camera or a picture: look at them, turn them, and keep them as one file. */
export function Scan({ from, into, onClose }: { from: { id: string; name: string }; /** The folder it was asked for in. */ into?: string | undefined; onClose: () => void }): JSX.Element {
  const actions = useActions();
  const run = useDo();
  const agents = useAppState().bots.filter((b) => !b.archived);
  const [pages, setPages] = useState<Page[]>([]);
  const [sel, setSel] = useState(0);
  const [busy, setBusy] = useState<'scan' | 'save' | null>(null);
  const [camera, setCamera] = useState<MediaStream | null>(null);
  const [asking, setAsking] = useState(false);
  const [msg, setMsg] = useState('');
  const [as, setAs] = useState<'pdf' | 'photo'>('pdf');
  const [color, setColor] = useState(true);
  const [name, setName] = useState('');
  const [folders, setFolders] = useState<ReadonlyArray<readonly [path: string, name: string]>>([]);
  const [folder, setFolder] = useState('');
  const [to, setTo] = useState('');
  const video = useRef<HTMLVideoElement>(null);
  const picture = useRef<HTMLInputElement>(null);
  const dragged = useRef<number | null>(null);
  const open = useRef(true);
  useEffect(() => {
    void actions.transport.request('files.places', {}).then(
      ({ places }) => {
        const own = into ?? here().folder;
        const list = ['documents', 'downloads', 'pictures', 'desktop'].flatMap((id) => places.filter((x) => x.id === id).map((x) => [x.path, x.name] as const));
        const all = own && !list.some(([x]) => x === own) ? [[own, nameOfPath(own)] as const, ...list] : list;
        setFolders(all);
        setFolder(own ?? all[0]?.[0] ?? '');
      },
      () => undefined,
    );
  }, [actions, into]);
  useEffect(() => {
    const esc = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || document.getElementById('tbmenu')) return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    globalThis.addEventListener('keydown', esc, true);
    return () => globalThis.removeEventListener('keydown', esc, true);
  }, [onClose]);
  /* The camera's light goes out the moment nobody is looking through it. */
  useEffect(() => {
    if (camera && video.current) video.current.srcObject = camera;
    return () => camera?.getTracks().forEach((t) => t.stop());
  }, [camera]);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);
  const add = (more: Page[]): void => {
    setPages((l) => [...l, ...more]);
    setSel(pages.length + more.length - 1);
  };
  const glass = async (): Promise<void> => {
    setCamera(null);
    setMsg('');
    setBusy('scan');
    const page = await run('machine.scan', { id: from.id, color });
    setBusy(null);
    if (page) add([{ id: page.page, src: page.preview, rot: 0 }]);
  };
  const look = async (): Promise<void> => {
    if (camera) return setCamera(null);
    const no = (words: string): void => {
      setMsg(words);
      if (pages.length > 0) tell(words, { warn: true });
    };
    if (!navigator.mediaDevices?.getUserMedia) return no('There’s no camera to use here. Pick a picture instead');
    const slow = setTimeout(() => setAsking(true), 500);
    try {
      const got = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1920 } } });
      if (open.current) setCamera(got);
      else got.getTracks().forEach((t) => t.stop());
    } catch (err) {
      const why = err instanceof Error ? err.name : '';
      no(why === 'NotFoundError' ? 'No camera was found. Pick a picture instead' : /NotReadable|Abort/.test(why) ? 'Another app is using the camera. Close it, then try again' : 'The camera isn’t allowed here. Pick a picture instead');
    } finally {
      clearTimeout(slow);
      setAsking(false);
    }
  };
  const shoot = (): void => {
    const v = video.current;
    if (!v?.videoWidth) return;
    const c = document.createElement('canvas');
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    c.getContext('2d')!.drawImage(v, 0, 0);
    setCamera(null);
    add([{ src: c.toDataURL('image/jpeg', 0.92), rot: 0 }]);
  };
  const pictures = async (files: FileList | null): Promise<void> => {
    const got = await Promise.all(
      [...(files ?? [])].slice(0, 20).map(
        (f) =>
          new Promise<Page | null>((ok) => {
            const r = new FileReader();
            r.onload = () => {
              const src = String(r.result);
              const image = new Image();
              image.onload = () => ok({ src, rot: 0 });
              image.onerror = () => ok(null);
              image.src = src;
            };
            r.onerror = () => ok(null);
            r.readAsDataURL(f);
          }),
      ),
    );
    const good = got.filter((x) => x !== null);
    if (good.length < got.length) tell('One of those isn’t a picture this window can open', { warn: true });
    if (good.length > 0) add(good);
  };
  const plain = `Scan, ${new Date().toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
  const save = async (): Promise<void> => {
    setBusy('save');
    try {
      const ids: string[] = [];
      for (const x of pages) ids.push(x.id && x.rot === 0 && color ? x.id : (await actions.transport.request('machine.scanPage', { jpeg: await bake(x, color) })).page);
      const got = await actions.transport.request('machine.saveScan', { pages: ids, as, path: folder, name: plainFileName(name || plain) });
      filesChanged();
      onClose();
      const saved = nameOfPath(got.path);
      if (to) await handTo(actions, to, `I just scanned “${saved}”. It is at ${got.path}. Read it, tell me what it says, and what to call it`);
      else
        actions.store.toast('info', `${as === 'photo' && pages.length > 1 ? `${pages.length} photos` : saved} saved in ${folders.find(([x]) => x === folder)?.[1] ?? 'that folder'}`, {
          label: 'Open',
          run: () => (as === 'photo' && pages.length > 1 ? filesAt.folder(folder) : openFile(got.path)),
        });
    } catch (err) {
      setBusy(null);
      tell(err instanceof Error ? err.message : String(err), { warn: true });
    }
  };
  const drop = (e: DragEvent, i: number): void => {
    e.preventDefault();
    const at = dragged.current;
    dragged.current = null;
    if (at === null) return;
    const next = [...pages];
    const [x] = next.splice(at, 1);
    next.splice(i, 0, x!);
    setPages(next);
    setSel(i);
  };
  const n = pages.length;
  const at = pages[sel];
  const who = agents.find((a) => a.id === to);
  return (
    <div id="sc-sheet">
      <div className={p('st-scrim')} onClick={onClose} />
      <div className={p('pr-box sc-box')} role="dialog" aria-modal="true" aria-label="Scan a document">
        <div className={p('pr-prev sc sc2')}>
          {camera ? (
            <>
              <video id="sc-vid" ref={video} autoPlay muted playsInline />
              <Btn kind="white" className="sc-shot" onClick={shoot}>
                Take the Picture
              </Btn>
            </>
          ) : busy === 'scan' ? (
            <div className={p('sc-e on')}>
              <span />
            </div>
          ) : at ? (
            <>
              <div className={p('sc-one', !color && 'bw')}>
                <img src={at.src} alt={`Page ${sel + 1}`} style={{ transform: `rotate(${at.rot * 90}deg)${at.rot % 2 ? ' scale(.77)' : ''}` }} />
              </div>
              <div className={p('sc-tl')}>
                <Btn onClick={() => setPages(pages.map((x, i) => (i === sel ? { ...x, rot: (x.rot + 1) % 4 } : x)))}>
                  <G i="rot" s={15} />
                  <span>Turn</span>
                </Btn>
                <Btn
                  onClick={() => {
                    setPages(pages.filter((_, i) => i !== sel));
                    setSel(Math.max(0, sel - 1));
                  }}
                >
                  <G i="trash" s={15} />
                  <span>Remove</span>
                </Btn>
              </div>
            </>
          ) : (
            <div className={p('sc-e')}>
              <span />
              <p className={p('muted')}>{msg || 'Put the page face down on the glass, or in the feeder on top'}</p>
            </div>
          )}
          {n > 1 && !camera ? (
            <div className={p('sc-th')}>
              {pages.map((x, i) => (
                <button
                  key={i}
                  type="button"
                  className={p(i === sel && 'on')}
                  draggable
                  aria-label={`Page ${i + 1} of ${n}`}
                  onClick={() => setSel(i)}
                  onDragStart={() => (dragged.current = i)}
                  onDragOver={(e) => dragged.current !== null && e.preventDefault()}
                  onDrop={(e) => drop(e, i)}
                >
                  <img src={x.src} alt="" style={{ transform: `rotate(${x.rot * 90}deg)` }} />
                  <small className={p('num')}>{i + 1}</small>
                </button>
              ))}
            </div>
          ) : null}
        </div>
        <div className={p('pr-opt')}>
          <div className={p('row')}>
            <span className={p('two grow')}>
              <b className={p('wl-st')}>Scan</b>
              <small className={p('muted')}>{from.name}</small>
            </span>
            <Btn kind="ghost icon" aria-label="Close" onClick={onClose}>
              <G i="x" s={16} />
            </Btn>
          </div>
          <div className={p('pr-l')}>
            <div className={p('sc-src')}>
              <Btn disabled={busy !== null} onClick={() => void glass()}>
                <G i="scan" s={15} />
                <span>{n ? 'Scan Another Page' : 'Scan'}</span>
              </Btn>
              <Btn disabled={busy !== null || asking} onClick={() => void look()}>
                <G d={CAMERA} s={15} />
                <span>{camera ? 'Camera Off' : 'Your Camera'}</span>
              </Btn>
              <Btn
                disabled={busy !== null}
                onClick={() => {
                  setCamera(null);
                  picture.current?.click();
                }}
              >
                <G i="image" s={15} />
                <span>A Picture</span>
              </Btn>
              <input
                ref={picture}
                type="file"
                accept="image/*"
                multiple
                hidden
                onChange={(e) => {
                  void pictures(e.target.files);
                  e.target.value = '';
                }}
              />
            </div>
            {asking ? (
              <div className={p('sc-ask')} role="status">
                <G i="warn" s={14} />
                <span>Waiting for your camera. If your computer asks to use it, press Allow</span>
              </div>
            ) : null}
            <div className={p('pr-r')}>
              <span className={p('grow')}>Save as</span>
              <Seg className={p('pr-seg')} label="Save as" value={as} options={[['pdf', 'PDF'], ['photo', 'Photo']]} onPick={setAs} />
            </div>
            <div className={p('pr-r')}>
              <span className={p('grow')}>Color</span>
              <Seg className={p('pr-seg')} label="Color" value={color ? 1 : 0} options={[[1, 'Color'], [0, 'Black and White']]} onPick={(v) => setColor(v === 1)} />
            </div>
            <div className={p('pr-r')}>
              <span className={p('grow')}>
                <span className={p('two')}>
                  <span>Read the words</span>
                  <small className={p('muted')}>An agent reads them, and suggests a name</small>
                </span>
              </span>
              <Toggle on={to !== ''} label="Read the words" onChange={(on) => setTo(on ? (agents[0]?.id ?? '') : '')} />
            </div>
            <label className={p('fld')}>
              Name
              <input id="sc-n" value={name} placeholder={plain} autoComplete="off" onChange={(e) => setName(e.target.value)} />
            </label>
            <div className={p('fld')}>
              Folder
              <Pick label="Folder" value={folder} options={folders} onPick={setFolder} />
            </div>
            <div className={p('fld')}>
              Then give it to
              <Pick label="Then give it to" value={to} options={[['', 'Nobody'], ...agents.map((a) => [a.id, a.name] as const)]} onPick={setTo} />
            </div>
            {who ? <small className={p('muted')}>{who.name} gets a message about this scan. It asks you before it opens anything else in the folder</small> : null}
          </div>
          <div className={p('pr-f')}>
            <span className={p('grow muted sm')}>{n ? `${n} page${n === 1 ? '' : 's'}` : ''}</span>
            <Btn kind="white" disabled={n === 0 || busy !== null || !folder} onClick={() => void save()}>
              {busy === 'save' ? 'Saving…' : 'Save'}
            </Btn>
          </div>
        </div>
      </div>
    </div>
  );
}
