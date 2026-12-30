import { useEffect, useState } from 'react';
import type { MethodResults } from '@harness/core';
import { useActions } from '../../state/app.js';

export type ComputerStatus = MethodResults['computer.status'];

/** Desktop control's state, asked for once and again whenever the daemon says it moved. */
export function useComputerStatus(): ComputerStatus | null {
  const actions = useActions();
  const [status, setStatus] = useState<ComputerStatus | null>(null);
  useEffect(() => {
    const ask = (): void => void actions.ask('computer.status', {}).then((s) => s && setStatus(s));
    ask();
    return actions.listen('computer.state', ask);
  }, [actions]);
  return status;
}

export function platformName(status: ComputerStatus | null): string {
  if (status?.platform === 'darwin') return 'macOS';
  if (status?.platform === 'win32') return 'Windows';
  return status?.platform ?? '';
}
