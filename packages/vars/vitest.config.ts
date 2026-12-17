import { defineConfig, mergeConfig } from 'vitest/config';

import { base } from '../../vitest.base';

export default mergeConfig(
    base,
    defineConfig({
        test: {
            // applySzVars/patchSzVars touch element.style and the useSzVars hook
            // reads document.documentElement, so the suite needs a DOM.
            environment: 'jsdom',
            globals: true,
        },
    }),
);
