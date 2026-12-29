import { useEffect, useState } from 'react';
import type { Id } from '@harness/core';
import { modelFor, modelOf, useModels } from '../models.js';
import { p } from '../p.js';

const AFTER_MS = 15_000;

/** A model on this computer reads everything before its first word, and on a small computer that takes minutes. Said once the wait has begun to look like a fault. */
export function ReadingHere({ botId, since }: { botId: Id; since: string }): JSX.Element | null {
  const v = useModels();
  const here = v !== null && modelOf(v, modelFor(v, botId)).pays?.way === 'local';
  const left = Date.parse(since) + AFTER_MS - Date.now();
  const [late, setLate] = useState(left <= 0);
  useEffect(() => {
    if (!here || late) return undefined;
    const t = setTimeout(() => setLate(true), Math.max(0, left));
    return () => clearTimeout(t);
  }, [here, late, left]);
  return here && late ? <small className={p('muted')}>The model on this computer is reading. The first answer takes the longest</small> : null;
}
