import { defineConfig } from 'vitest/config';

/**
 * Defaults every package's test run starts from. A package's
 * `vitest.config.ts` merges its own options onto this with `mergeConfig`.
 *
 * - `testTimeout`: 30 s, not vitest's 5 s. CI runs every package's suite at
 *   once on a shared runner, so a test's wall time there is several times its
 *   time alone. On a green main run (CI 49934304845, 2026-12-16) 32 tests
 *   outside unplugin already took 2.5 to 5 s, and three that take 0.2 to
 *   0.3 s alone timed out at 5 s on other runs. unplugin had raised its own
 *   bound to 30 s for the same reason. The bound is a hang guard, not a cost
 *   check: a test that asserts a cost reads CPU time and bounds a ratio.
 */
export const base = defineConfig({
    test: {
        testTimeout: 30_000,
    },
});
