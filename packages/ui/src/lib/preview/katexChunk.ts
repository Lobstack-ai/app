/*
 * KaTeX and its stylesheet, as one lazy chunk. MIT. The fonts are bundled
 * (woff2 only -- vite.config.ts drops the older formats every engine this app
 * runs in has outgrown), so maths renders offline.
 */
import katex from 'katex';
import 'katex/dist/katex.min.css';

export default katex;
