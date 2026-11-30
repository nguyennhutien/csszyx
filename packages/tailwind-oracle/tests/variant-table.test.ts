/**
 * The variant table the build hands `dynamic()` (ADR 0039): how the
 * project's own Tailwind wraps each variant, read off one rendered sample
 * class per variant, never off a list csszyx keeps.
 *
 * @module
 */
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
    createEmittedClassOracle,
    defaultTailwindLoader,
    type TailwindLoader,
} from '../src/emitted-class-oracle.js';
import { cssEscape, type VariantTable } from '../src/variant-table.js';

/** Repository root, whose `package.json` resolves `tailwindcss`. */
const REPO = path.resolve(import.meta.dirname, '../../..');

/** The three things dems sets that the default table does not know. */
const DEMS = `@layer theme, base, components, utilities;
@import "tailwindcss/theme.css" layer(theme);
@import "tailwindcss/utilities.css" layer(utilities) important;
@custom-variant dark (&:where(.theme-dark, .theme-dark *));
@theme inline {
  --breakpoint-*: initial;
  --breakpoint-mobile: 20rem;
  --breakpoint-tablet: 48rem;
  --breakpoint-1280: 80rem;
  --breakpoint-4k: 160rem;
}`;

/** Tailwind's theme, for a stylesheet that imports the utilities alone. */
const THEME = '@import "tailwindcss/theme.css";\n';

/**
 * The table a stylesheet gives, failing the test when there is none.
 *
 * @param css - Stylesheet content.
 * @returns The table.
 */
async function tableOf(css: string): Promise<VariantTable> {
    const oracle = await createEmittedClassOracle({ resolveFrom: REPO, css, cssBase: REPO });
    if (!oracle.ok) throw new Error(`expected a ready oracle, got skip: ${oracle.reason}`);
    const { table } = oracle.variantTable();
    if (table === null) throw new Error('expected a variant table');
    return table;
}

describe('the variant table, read off the project Tailwind', () => {
    it('reads each wrapper of the stock theme', async () => {
        const table = await tableOf('@import "tailwindcss";');

        expect(table.f).toBe(1);
        expect(table.i).toBe(0);
        expect(table.p).toBe('');
        expect(table.s.hover?.slice(1)).toEqual(['', ':hover', '@media (hover: hover)']);
        expect(table.s.md?.slice(1)).toEqual(['', '', '@media (width >= 48rem)']);
        expect(table.s['max-md']?.slice(1)).toEqual(['', '', '@media (width < 48rem)']);
        expect(table.s['@md']?.slice(1)).toEqual(['', '', '@container (width >= 28rem)']);
        expect(table.s.dark?.slice(1)).toEqual(['', '', '@media (prefers-color-scheme: dark)']);
        expect(table.s['*']?.slice(1)).toEqual([':is(', ' > *)']);
    });

    it('keeps out a variant that is more than a wrapper', async () => {
        const table = await tableOf('@import "tailwindcss";');

        // `before` adds a `content` declaration, `marker` writes four rules.
        expect(table.s.before).toBeUndefined();
        expect(table.s.marker).toBeUndefined();
        expect(table.s.selection).toBeUndefined();
    });

    it('reads what dems sets: important, its dark and its breakpoints', async () => {
        const table = await tableOf(DEMS);

        expect(table.i).toBe(1);
        expect(table.s.dark?.slice(1)).toEqual(['', ':where(.theme-dark, .theme-dark *)']);
        expect(table.s.tablet?.slice(1)).toEqual(['', '', '@media (width >= 48rem)']);
        expect(table.s['1280']?.slice(1)).toEqual(['', '', '@media (width >= 80rem)']);
        expect(table.s['max-4k']?.slice(1)).toEqual(['', '', '@media (width < 160rem)']);
        expect(table.s.md).toBeUndefined();
    });

    it('ranks the variants as Tailwind orders them', async () => {
        const table = await tableOf(DEMS);
        const rank = (name: string): number => table.s[name]?.[0] ?? Number.NaN;

        expect(rank('hover')).toBeLessThan(rank('focus'));
        expect(rank('max-tablet')).toBeLessThan(rank('mobile'));
        expect(rank('mobile')).toBeLessThan(rank('tablet'));
        expect(rank('tablet')).toBeLessThan(rank('1280'));
        expect(rank('1280')).toBeLessThan(rank('4k'));
    });

    it('reads one rule per family, and where it is named', async () => {
        const table = await tableOf('@import "tailwindcss";');

        // [rank, side, media, nameable, head, name tail, tail, ...except]
        expect(table.g.group?.slice(1, 7)).toEqual([0, 1, 1, ':is(:where(.group', ')', ' *)']);
        expect(table.g.peer?.slice(1, 7)).toEqual([0, 1, 1, ':is(:where(.peer', ')', ' ~ *)']);
        expect(table.g.has?.slice(1, 7)).toEqual([0, 1, 0, ':has(', '', ')']);
        expect(table.g.in?.slice(1, 7)).toEqual([1, 1, 0, ':where(', '', ') ']);
        // Tailwind negates the query of an at-rule variant under `not-`.
        expect(table.g.not?.slice(1, 7)).toEqual([0, 0, 0, ':not(', '', ')']);
    });

    it('lists the variants a family does not compose by its rule', async () => {
        const table = await tableOf('@import "tailwindcss";');

        // Every family composes every selector variant of the stock theme.
        for (const row of Object.values(table.g)) expect(row.slice(7)).toEqual([]);
    });

    it('leaves out a variant whose name a value can reach (ADR 0039 5a)', async () => {
        const { table, dropped } = await (async () => {
            const oracle = await createEmittedClassOracle({
                resolveFrom: REPO,
                css: '@import "tailwindcss";\n@custom-variant w-hover (&:hover);\n@theme { --breakpoint-text-big: 90rem; }',
                cssBase: REPO,
            });
            if (!oracle.ok) throw new Error(oracle.reason);
            return oracle.variantTable();
        })();

        expect(table?.s['w-hover']).toBeUndefined();
        expect(table?.s['text-big']).toBeUndefined();
        // No lowering writes a value after `max-`, so `max-text-big` stays.
        expect(table?.s['max-text-big']).toBeDefined();
        // Tailwind's own `contrast-*` too: `contrast: 'more:fixed'` spells it.
        expect(dropped).toEqual(['contrast-less', 'contrast-more', 'text-big', 'w-hover']);
    });

    it('carries the prefix and reads the prefixed class', async () => {
        const table = await tableOf('@import "tailwindcss" prefix(tw);');

        expect(table.p).toBe('tw');
        expect(table.s.hover?.slice(1)).toEqual(['', ':hover', '@media (hover: hover)']);
    });

    it.each([
        ['the stock import', '@import "tailwindcss" important;', 'utilities'],
        [
            'a layer of its own',
            `${THEME}@import "tailwindcss/utilities.css" layer(u) important;`,
            'u',
        ],
        [
            'a nested layer',
            `${THEME}@layer app { @import "tailwindcss/utilities.css" layer(u) important; }`,
            'app.u',
        ],
        ['a prefix', '@import "tailwindcss" important prefix(tw);', 'utilities'],
    ])('reads the layer an important stylesheet puts utilities in: %s', async (_, css, layer) => {
        const table = await tableOf(css);

        expect(table.i).toBe(1);
        expect(table.l).toBe(layer);
    });

    it.each([
        ['no important', '@import "tailwindcss";'],
        ['utilities outside a layer', `${THEME}@import "tailwindcss/utilities.css" important;`],
        [
            'utilities under a condition',
            `${THEME}@media screen { @import "tailwindcss/utilities.css" layer(u) important; }`,
        ],
    ])('writes no layer for %s', async (_, css) => {
        expect('l' in (await tableOf(css))).toBe(false);
    });

    it.each([
        ['a Tailwind with no compile', () => undefined],
        ['a compile that fails', () => () => Promise.reject(new Error('refused'))],
    ])('writes no layer for %s', async (_, compile) => {
        const loader: TailwindLoader = async resolveFrom => {
            const tailwind = await defaultTailwindLoader(resolveFrom);
            return tailwind && { ...tailwind, compile: compile() };
        };
        const oracle = await createEmittedClassOracle(
            { resolveFrom: REPO, css: '@import "tailwindcss" important;', cssBase: REPO },
            loader,
        );
        if (!oracle.ok) throw new Error(oracle.reason);
        const { table } = oracle.variantTable();
        expect(table?.i).toBe(1);
        expect(table && 'l' in table).toBe(false);
    });
});

describe('cssEscape, as Tailwind escapes a class', () => {
    it('escapes a leading digit by its code point', () => {
        expect(cssEscape('1280:p-4')).toBe('\\31 280\\:p-4');
        expect(cssEscape('4k:p-4')).toBe('\\34 k\\:p-4');
        expect(cssEscape('-1')).toBe('-\\31 ');
        expect(cssEscape('-')).toBe('\\-');
        expect(cssEscape('@md:w-1/2')).toBe('\\@md\\:w-1\\/2');
    });
});
