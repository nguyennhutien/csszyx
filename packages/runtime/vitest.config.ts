import wasm from 'vite-plugin-wasm';
import { defineConfig, mergeConfig } from 'vitest/config';

import { base } from '../../vitest.base';

export default mergeConfig(
    base,
    defineConfig({
        plugins: [wasm()],
        test: {
            environment: 'jsdom',
            globals: true,
        },
    }),
);
