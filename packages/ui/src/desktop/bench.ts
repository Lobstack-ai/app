import { useEffect, useRef } from 'react';
import type { RunDetail } from '@harness/core';
import { useActions, type Actions } from '../state/app.js';
import { canvasState, useCanvas, type CanvasItem } from '../lib/canvasState.js';
import { openPage } from '../lib/openUrl.js';
import { recipe } from './lob/recipeWords.js';
import { openFile, type KeptFile } from './openFile.js';
import type { AppId } from './windows.js';

/**
 * What used to open beside a conversation opens in its own window here: a
 * file in the Viewer, an agent's page in Browser, a project in Lobstack Code,
 * an automation on its sheet. Everything still asks the way it always did
 * (canvasState), so nothing that asks had to change.
 */
export function useBench(ready: boolean, open: (app: AppId) => void): void {
  const canvas = useCanvas();
  const actions = useActions();
  const seen = useRef<CanvasItem | null>(null);
  const item = canvas.hidden ? null : (canvas.items.find((i) => i.key === canvas.active) ?? null);
  useEffect(() => {
    if (!ready || !item || item === seen.current) return;
    seen.current = item;
    if (item.kind === 'code') return open('code');
    if (item.kind === 'browser') return open('browser');
    canvasState.closeItem(item.key);
    if (item.kind === 'file') openFile(item.target);
    else if (item.kind === 'link') void openPage(item.url, 'lobstack').catch(() => actions.store.toast('error', 'That page didn’t open'));
    else if (item.kind === 'routine') recipe.open({ kind: 'routine', id: item.routineId });
    else if (item.kind === 'trigger') recipe.open({ kind: 'trigger', id: item.triggerId });
    else if (item.kind === 'workflowRun') recipe.open({ kind: 'run', id: item.workflowRunId });
    else if (item.kind === 'run') void replay(actions, item.runId);
  }, [ready, item, open, actions]);
}

/** What the agent saw as it browsed, one picture a step. Next and Previous go through them. */
export const picturesOf = (d: Pick<RunDetail, 'steps'>): KeptFile[] =>
  d.steps.flatMap((s, i) => (s.screenshotSha ? [{ sha256: s.screenshotSha, name: `Step ${i + 1}.jpg`, mediaType: 'image/jpeg', bytes: 0 }] : []));

export async function replay(actions: Actions, runId: string): Promise<void> {
  const d = await actions.ask('run.get', { runId });
  const all = d ? picturesOf(d) : [];
  if (all[0]) openFile(all[0], { list: all });
  else if (d) actions.store.toast('info', 'No pictures were kept of this one');
}
