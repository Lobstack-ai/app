import { randomUUID } from 'node:crypto';

/**
 * Prefixed ids. The prefix costs nothing and makes every log line, error
 * message and database row self-describing.
 */
export type IdPrefix =
  | 'ws' | 'bot' | 'ch' | 'th' | 'msg' | 'run'
  | 'stp' | 'tc' | 'apr' | 'con' | 'rtn' | 'art' | 'skl' | 'att'
  | 'repo' | 'rms' | 'trg' | 'tev' | 'shr'
  | 'tbl' | 'col' | 'row'
  | 'mem' | 'mev' | 'job' | 'fbk' | 'cxa' | 'arv' | 'tst' | 'mc' | 'wfr' | 'pay' | 'imp' | 'skv' | 'rpl' | 'grt' | 'jdc' | 'lgn' | 'lgq' | 'sec' | 'crd' | 'bnk' | 'scq' | 'brf' | 'fgr' | 'mov' | 'spc' | 'alm';

export function newId(prefix: IdPrefix): string {
  return `${prefix}_${randomUUID().replace(/-/g, '').slice(0, 20)}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}
