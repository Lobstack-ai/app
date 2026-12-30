import { configDefaults, defineConfig } from 'vitest/config';

/*
 * Tests run from src only. `tsc` emits the compiled tests into dist, and
 * vitest 4 no longer leaves dist out by default, so a built core ran every
 * test twice -- and the copy of router.eval.test in dist could not find its
 * fixture (src/__fixtures__ is not emitted), failing the suite. The same for every package built with tsc.
 */
export default defineConfig({
  test: { exclude: [...configDefaults.exclude, 'dist/**'] },
});
