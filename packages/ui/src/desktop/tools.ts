import { useEffect, useRef } from 'react';

/**
 * How a menu, a shortcut or a right-click opens one of the desktop's tools
 * without knowing who draws it. The tool listens; whoever asks only names it.
 */
export type ToolName = 'clipboard' | 'emoji' | 'record' | 'magnify' | 'ask' | 'print' | 'scan' | 'showonce' | 'voice';

/** What the tool is asked about: a window, a file, a picked piece of text. Each tool reads the parts it knows. */
export type ToolDetail = Readonly<Record<string, unknown>>;

const EVENT = 'lobstack:tool';

/** False when nothing on this screen answers to that name, so a menu can say so. */
export function openTool(name: ToolName, detail: ToolDetail = {}): boolean {
  const asked = new CustomEvent(EVENT, { cancelable: true, detail: { name, detail } });
  return !globalThis.dispatchEvent(asked);
}

export function useTool(name: ToolName, handler: (detail: ToolDetail) => void): void {
  const now = useRef(handler);
  now.current = handler;
  useEffect(() => {
    const heard = (e: Event): void => {
      const asked = (e as CustomEvent<{ name: ToolName; detail: ToolDetail }>).detail;
      if (asked.name !== name) return;
      e.preventDefault();
      now.current(asked.detail);
    };
    globalThis.addEventListener(EVENT, heard);
    return () => globalThis.removeEventListener(EVENT, heard);
  }, [name]);
}
