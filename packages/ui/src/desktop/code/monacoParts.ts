/** Everything taken from Monaco. A release bundles this one file ahead of the rest (vite.monaco.ts), so it imports nothing else. */
import * as monaco from 'monaco-editor/editor';
import 'monaco-editor/features/register.all';
import { css, html, json, typescript } from 'monaco-editor/languages/register.all';

export { css, html, json, monaco, typescript };
