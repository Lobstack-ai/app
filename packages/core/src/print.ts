import type { Printers } from './thisComputer.js';

/**
 * Printing. A document becomes pages once, on this computer, and what is
 * shown is what goes to paper. An agent always asks, and the card shows the
 * pages it wants (server print.ts).
 */
export type PaperName = 'Letter' | 'Legal' | 'A4' | 'A5';
export const PAPERS_US: readonly PaperName[] = ['Letter', 'Legal', 'A4'];
export const PAPERS_WORLD: readonly PaperName[] = ['A4', 'A5', 'Letter'];
/** Width and height in points, upright. */
export const PAPER_SIZE: Record<PaperName, readonly [number, number]> = { Letter: [612, 792], Legal: [612, 1008], A4: [595, 842], A5: [420, 595] };

/** A document as pages: a PDF kept on this computer until it is printed, saved or an hour old. */
export interface PrintReady {
  id: string;
  name: string;
  pdf: string;
}
export interface PrintJobAsk {
  /** From `print.make`, or the pages the window laid out itself (`print.side`). */
  id?: string;
  sides?: string[];
  name: string;
  printer: string;
  copies: number;
  color: boolean;
  duplex: boolean;
  paper: PaperName;
  land: boolean;
}
export type PrintSent = Printers;

/** "1-3, 5" as page numbers from 0, in order, each once. Nothing that isn't there. */
export function pagesOf(range: string, count: number): number[] {
  const on = new Set<number>();
  for (const part of range.split(',')) {
    const m = /^(\d+)(?:\s*[-–]\s*(\d+))?$/.exec(part.trim());
    if (m) for (let i = Number(m[1]); i <= Math.min(count, Number(m[2] ?? m[1])); i += 1) if (i > 0) on.add(i - 1);
  }
  return [...on].sort((a, b) => a - b);
}
export function sheetsFor(pages: number, up: number, copies: number, duplex: boolean): number {
  const sides = Math.ceil(pages / up);
  return copies * (duplex && sides > 1 ? Math.ceil(sides / 2) : sides);
}

/** What a card for an agent's print is keyed on. */
export const printTarget = (printer: string, path: string): string => `print:${printer}|${path}`;
export function parsePrintTarget(target: string): { printer: string; path: string } | null {
  const m = /^print:([^|]*)\|(.+)$/s.exec(target);
  return m ? { printer: m[1]!, path: m[2]! } : null;
}
