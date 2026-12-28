import { kept } from '../kept.js';
import type { Who } from './plan.js';

/** What setup was told and keeps on this computer. The rest lives where it is used: your name in prefs.ts, your PIN in the service. */
export const setupKept = kept('harness.setup', {
  who: 'me' as Who,
  /** The language agents answer in: its tag, and the note that tells them. */
  speak: 'en',
  speakNote: '',
  /** The note that tells agents where the person is. */
  placeNote: '',
  /** Send what a crash left behind, without asking each time. */
  crash: false,
});
