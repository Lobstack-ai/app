import type { ComputerDriver, Run } from './run.js';
import { linuxComputer } from './linux.js';
import { macComputer } from './mac.js';
import { windowsComputer } from './windows.js';

export { CantDo, type ComputerDriver } from './run.js';

export function computerFor(platform: NodeJS.Platform = process.platform, run?: Run): ComputerDriver | null {
  if (platform === 'win32') return windowsComputer(run);
  if (platform === 'darwin') return macComputer(run);
  if (platform === 'linux') return linuxComputer(run);
  return null;
}
