import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { astacProgram, type ApprovedPayee, type LocalDetectView, type LocalPull, type PaidService, type SkillLibraryEntry, type SkillUpdate } from '@harness/core';
import { useActions, useAppState } from '../../../state/app.js';
import { templateFor } from '../../../lib/appsCatalog.js';
import { useModels } from '../../models.js';
import { GALLERY } from '../../wallpaper.js';
import { CODERS, listings, LOCAL, type Listing } from './listings.js';

/** What the Store has to know about this computer. Each part is read when its shelf is first opened, and says so until then. */
export interface Here {
  all: Listing[];
  library: SkillLibraryEntry[] | null;
  updates: SkillUpdate[];
  detect: LocalDetectView | null;
  pulls: LocalPull[];
  /** Bytes, by model, as Ollama's library says. */
  sizes: Record<string, number | null>;
  /** Null: not asked yet. */
  services: PaidService[] | null;
  /** Why there are no services to show. */
  servicesOff: string | null;
  approved: ApprovedPayee[];
  readUpdates: () => Promise<void>;
  readLocal: () => Promise<void>;
  setPulls: (pulls: LocalPull[]) => void;
  setApproved: (list: ApprovedPayee[]) => void;
  /** Services by these words, from where they are listed. */
  askServices: (words: string) => void;
  /** Weigh the models. Only once somebody looks at them. */
  weigh: () => void;
}

export function useHere(): Here {
  const state = useAppState();
  const actions = useActions();
  const models = useModels();
  const [library, setLibrary] = useState<SkillLibraryEntry[] | null>(null);
  const [updates, setUpdates] = useState<SkillUpdate[]>([]);
  const [detect, setDetect] = useState<LocalDetectView | null>(null);
  const [pulls, setPulls] = useState<LocalPull[]>([]);
  const [sizes, setSizes] = useState<Record<string, number | null>>({});
  const [services, setServices] = useState<PaidService[] | null>(null);
  const [servicesOff, setOff] = useState<string | null>(null);
  const [approved, setApproved] = useState<ApprovedPayee[]>([]);
  const weighed = useRef(false);

  useEffect(() => {
    void actions.refreshCatalog(true);
    void actions.refreshConnectors();
    void actions.refreshSkills();
    void actions.skillLibrary().then((l) => setLibrary(l ?? []));
    actions.transport.request('money.approved', {}).then(
      (r) => setApproved(r.payees),
      () => undefined,
    );
  }, [actions]);
  const readUpdates = useCallback(() => actions.transport.request('skill.updates', {}).then((r) => setUpdates(r.updates), () => undefined), [actions]);
  useEffect(() => void readUpdates(), [readUpdates, state.skills]);
  const readLocal = useCallback(async (): Promise<void> => {
    const [d, l] = await Promise.all([actions.transport.request('local.detect', {}).catch(() => null), actions.transport.request('local.pulls', {}).catch(() => null)]);
    if (d) setDetect(d);
    if (l) setPulls(l.pulls);
  }, [actions]);
  useEffect(() => void readLocal(), [readLocal]);

  /* A model on its way is asked after until it is here. */
  const getting = pulls.some((x) => x.state === 'getting');
  const before = useRef(getting);
  useEffect(() => {
    if (before.current && !getting) {
      void readLocal();
      void actions.transport.request('models.refresh', {}).catch(() => undefined);
    }
    before.current = getting;
    if (!getting) return undefined;
    const t = setInterval(() => void actions.transport.request('local.pulls', {}).then((r) => setPulls(r.pulls), () => undefined), 700);
    return () => clearInterval(t);
  }, [getting, actions, readLocal]);

  const weigh = useCallback((): void => {
    if (weighed.current) return;
    weighed.current = true;
    actions.transport.request('local.pulls', { sizes: LOCAL.map((m) => m.tag) }).then(
      (r) => setSizes(r.sizes),
      () => (weighed.current = false),
    );
  }, [actions]);
  const askServices = useCallback(
    (words: string): void => {
      actions.transport.request('store.services', words ? { query: words } : {}).then(
        (r) => {
          setServices(r.services);
          setOff(null);
        },
        (err: unknown) => {
          setServices([]);
          setOff(err instanceof Error ? err.message : String(err));
        },
      );
    },
    [actions],
  );

  const made = useMemo(() => new Set(state.bots.filter((b) => !b.archived).flatMap((b) => templateFor(b)?.id ?? [])), [state.bots]);
  const coders = useMemo(() => new Set<string>(CODERS.map((c) => c.plan).filter((id) => models?.plans.some((x) => x.id === id && x.on))), [models]);
  const programs = useMemo(() => new Set(state.bots.filter((b) => !b.archived).flatMap((b) => astacProgram(b.runtime) ?? [])), [state.bots]);
  const all = useMemo(
    () => listings({ catalog: state.catalog, connectors: state.connectors, library: library ?? [], skills: state.skills, updates, made, coders, detect, services: services ?? [], approved, walls: GALLERY, programs }),
    [state.catalog, state.connectors, library, state.skills, updates, made, coders, detect, services, approved, programs],
  );
  return { all, library, updates, detect, pulls, sizes, services, servicesOff, approved, readUpdates, readLocal, setPulls, setApproved, askServices, weigh };
}
