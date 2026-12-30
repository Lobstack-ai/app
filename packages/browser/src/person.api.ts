/** What person.ts offers, without the page's own types: the daemon is compiled with no DOM. */

import type { BrowserContext } from 'playwright-core';
import type { LaunchTarget, PersistentOptions } from './launch.js';

export type { BrowserContext, CDPSession, Dialog, Download, FileChooser, Frame, Page } from 'playwright-core';

/** What is at a point. `frame` is set, with the point inside it, when that is another frame. */
export interface AtPoint {
  frame: { x: number; y: number } | null;
  cursor: string;
  link: string | null;
  image: string | null;
  editable: boolean;
  /** A closed list: where it is, and what it offers. */
  choose: { x: number; y: number; w: number; h: number; options: Array<{ label: string; group: string | null; disabled: boolean; on: boolean }> } | null;
}

export declare function openPersonal(dir: string, options: PersistentOptions, targets?: readonly LaunchTarget[]): Promise<{ context: BrowserContext; target: LaunchTarget }>;
export declare function atPoint(at: [number, number]): AtPoint;
export declare function chooseOption(at: [number, number, number]): boolean;
export declare function selectedText(): string;
export declare function watchMenu(): void;
export declare function hadMenu(): boolean;
export declare function findWords(ask: [string, number]): number;
export declare function iconAddress(): string;

export interface LoginSpot {
  kind: 'username' | 'password' | null;
  box: { x: number; y: number; w: number; h: number } | null;
  /** A password box can be seen on the page. */
  asking: boolean;
}
export declare function loginField(): LoginSpot;
export declare function pageMarkLoginFields(nonce: string): { password: boolean; username: boolean; refusal: string | null };
export declare function parseSearchPage(html: string, pageUrl: string, count: number): Array<{ title: string; url: string; snippet: string }>;
export declare const LOGIN_EAR: string;
export declare const PERMIT_EAR: string;
