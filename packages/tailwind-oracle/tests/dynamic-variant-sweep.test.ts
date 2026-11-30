/**
 * `dynamic()` with the variant table the build reads off the pinned Tailwind
 * writes the rule Tailwind writes, in Tailwind's order (ADR 0039). The same
 * sweep runs on every version of the matrix (`check-tailwind-versions.mjs`).
 *
 * @module
 */
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { generateCSSRule, variantKey } from '../../dynamic/src/css-generator.js';
import {
    __resetVariantTableForTests,
    registerVariantTable,
    variantTable,
} from '../../dynamic/src/variants.js';
import { createEmittedClassOracle } from '../src/emitted-class-oracle.js';
import { sweepVariantTable } from './variant-table-sweep.js';

const REPO = path.resolve(import.meta.dirname, '../../..');

/** Stock, dems (important, class dark, own breakpoints) and a prefix. */
const STYLESHEETS: ReadonlyArray<readonly [string, string]> = [
    ['stock', '@import "tailwindcss";'],
    [
        'dems',
        `@import "tailwindcss/theme.css" layer(theme);
@import "tailwindcss/utilities.css" layer(utilities) important;
@custom-variant dark (&:where(.theme-dark, .theme-dark *));
@theme inline { --breakpoint-*: initial; --breakpoint-mobile: 20rem; --breakpoint-1280: 80rem; --breakpoint-4k: 160rem; }`,
    ],
    ['prefix', '@import "tailwindcss" prefix(tw);'],
];

afterEach(() => __resetVariantTableForTests());

// Each case builds a Tailwind compiler and compares about 2,000 rules: 0.4 s
// alone, past 5 s under a full parallel test run.
describe('dynamic() with the table read off Tailwind', { timeout: 60_000 }, () => {
    it.each(STYLESHEETS)(
        '%s: every rule it writes is Tailwind’s, in Tailwind’s order',
        async (_, css) => {
            const oracle = await createEmittedClassOracle({
                resolveFrom: REPO,
                css,
                cssBase: REPO,
            });
            if (!oracle.ok) throw new Error(oracle.reason);
            const { table } = oracle.variantTable();
            if (table === null) throw new Error('expected a table');
            registerVariantTable(table);

            const found = sweepVariantTable(table, oracle, { generateCSSRule, variantKey });

            expect(found.unlike).toEqual([]);
            expect(found.order).toEqual([]);
            // Singles, families and stacks: the sweep is not vacuous.
            expect(found.written).toBeGreaterThan(1000);
        },
    );

    it('stock: the default table, with no table registered, is Tailwind’s', async () => {
        const oracle = await createEmittedClassOracle({
            resolveFrom: REPO,
            css: '@import "tailwindcss";',
            cssBase: REPO,
        });
        if (!oracle.ok) throw new Error(oracle.reason);
        const { table } = oracle.variantTable();
        if (table === null) throw new Error('expected a table');

        const found = sweepVariantTable(table, oracle, { generateCSSRule, variantKey });

        // Not vacuous: a default table that wrote nothing would pass the rest.
        // 625 measured 2026-11-30; 340 without the families (TASK-13.86).
        expect(found.written).toBeGreaterThan(600);
        expect(found.unlike).toEqual([]);
        expect(found.order).toEqual([]);
        // The sweep asks only what the read holds, so the default holds no
        // more: `before` and `after`, whose rules carry a `content` of their
        // own, are in neither (TASK-13.95).
        const read = new Set(Object.keys(table.s));
        expect(Object.keys(variantTable().s).filter(name => !read.has(name))).toEqual([]);
        expect(Object.keys(variantTable().g).filter(name => !(name in table.g))).toEqual([]);
        expect(read.has('before') || read.has('after')).toBe(false);
    });
});
