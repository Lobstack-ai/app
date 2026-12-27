import { NOT_MOVING, type LocalOffer, type MoveFrom, type MoveState, type SetupState } from '@harness/core';

/**
 * Setting up, in sample mode: `?setup=new` is a computer nobody has used,
 * `?setup=person` one somebody else set up first. Nothing is downloaded and
 * nothing is moved; the numbers count up by themselves.
 */
export type FirstRun = 'new' | 'person' | null;
export function firstRunParam(search: string = globalThis.location?.search ?? ''): FirstRun {
  const v = new URLSearchParams(search).get('setup');
  return v === 'new' || v === 'person' ? v : null;
}

const run = firstRunParam();
const state: SetupState = { user: 'dana', home: 'C:\\Users\\dana', before: run === 'person' ? 'Sam' : null, hasWords: run === null, done: run === null };
const MODEL = { id: 'nemotron-3.5-lightning', name: 'Nemotron 3.5 Lightning', by: 'NVIDIA', bytes: 18_898_091_616, needsGb: 30 };
const offer: LocalOffer = { model: MODEL, memoryGb: 64, freeBytes: 612e9, have: run === null, getting: null, problem: null };
let move: MoveState = { ...NOT_MOVING };
let timer: ReturnType<typeof setInterval> | null = null;
let moving: ReturnType<typeof setTimeout>[] = [];

type Emit = (event: 'local.offered' | 'move.changed', data: never) => void;

export function demoFirstRun(method: string, p: Record<string, unknown>, emit: Emit): unknown {
  const tellMove = (change: Partial<MoveState>): void => {
    move = { ...move, ...change };
    emit('move.changed', { ...move } as never);
  };
  const refuse = (message: string): never => {
    throw new Error(message);
  };
  switch (method) {
    case 'setup.state':
      return { ...state };
    case 'setup.done':
      Object.assign(state, { done: true, hasWords: p['hasWords'] === true });
      return { ...state };
    case 'machine.switchPerson':
    case 'machine.screenOff':
      return refuse('This is a sample, so your real computer stays as it is.');
    case 'local.offer':
      return { ...offer };
    case 'local.get':
      if (!offer.have && !offer.getting) {
        offer.getting = { received: MODEL.bytes * 0.02, total: MODEL.bytes };
        timer = setInterval(() => {
          const received = offer.getting!.received + MODEL.bytes * 0.013;
          if (received >= MODEL.bytes) {
            clearInterval(timer!);
            Object.assign(offer, { have: true, getting: null });
          } else offer.getting = { received, total: MODEL.bytes };
          emit('local.offered', { ...offer } as never);
        }, 900);
      }
      return { ...offer };
    case 'local.drop':
      clearInterval(timer!);
      offer.getting = null;
      return { ...offer };
    case 'move.state':
      return { ...move };
    case 'move.start':
      moving.forEach(clearTimeout);
      move = { ...NOT_MOVING, step: 'waiting', from: p['from'] as MoveFrom, address: '192.168.1.20:8723', folder: 'C:\\Users\\dana\\Documents\\From My Old Computer' };
      moving = [setTimeout(() => move.step === 'waiting' && tellMove({ step: 'code', code: '483 921' }), 1_800)];
      return { ...move };
    case 'move.agree':
      move = { ...move, step: 'choosing' };
      moving = [
        setTimeout(() => {
          tellMove({ step: 'moving', totalFiles: 12_400, totalBytes: 48e9 });
          const t = setInterval(() => {
            if (move.step !== 'moving') return clearInterval(t);
            const files = Math.min(12_400, move.files + 620);
            tellMove({ files, bytes: (files / 12_400) * 48e9 });
            if (files === 12_400) tellMove({ step: 'done', files: 12_397, skipped: 3 });
            return undefined;
          }, 420);
        }, 2_500),
      ];
      return { ...move };
    case 'move.stop':
      moving.forEach(clearTimeout);
      move = { ...NOT_MOVING };
      return { ...move };
    case 'move.file':
      return { kind: 'none', count: 0, said: 'This is a sample, so nothing was kept' };
    default:
      return refuse(`Sample mode has no ${method}.`);
  }
}
