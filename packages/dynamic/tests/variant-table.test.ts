/**
 * `dynamic()` wraps each variant by the table the build hands it (ADR 0039).
 *
 * The table here is a small one written out, shaped as the build writes it;
 * the oracle sweep checks the table the build reads off Tailwind against
 * Tailwind itself.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
    __resetUnsupportedWarningsForTests,
    generateCSSRule,
    scopedCopyRule,
} from '../src/css-generator.js';
import { dynamic } from '../src/index.js';
import {
    __resetVariantTableForTests,
    registerVariantTable,
    type VariantTable,
} from '../src/variants.js';

/** What dems sets: important, a class dark, breakpoints of its own. */
const DEMS: VariantTable = {
    f: 1,
    i: 1,
    p: '',
    s: {
        hover: [1, '', ':hover', '@media (hover: hover)'],
        focus: [2, '', ':focus'],
        before: [0, '', '::before'],
        tablet: [5, '', '', '@media (width >= 48rem)'],
        1280: [6, '', '', '@media (width >= 80rem)'],
        dark: [7, '', ':where(.theme-dark, .theme-dark *)'],
        '*': [0, ':is(', ' > *)'],
    },
    g: {
        group: [3, 0, 1, 1, ':is(:where(.group', ')', ' *)'],
        in: [4, 1, 1, 0, ':where(', '', ') ', 'dark'],
        not: [0, 0, 0, 0, ':not(', '', ')'],
    },
};

afterEach(() => {
    __resetVariantTableForTests();
    __resetUnsupportedWarningsForTests();
    vi.restoreAllMocks();
});

describe('a variant wrapped by the table the build wrote', () => {
    it('writes dems `dark:` on its own class, and `!important` on every declaration', () => {
        registerVariantTable(DEMS);

        expect(generateCSSRule('dark:p-4')).toBe(
            '.dark\\:p-4:where(.theme-dark, .theme-dark *) { padding: calc(var(--spacing) * 4) !important }',
        );
        expect(generateCSSRule('p-4!')).toBe(
            '.p-4\\! { padding: calc(var(--spacing) * 4) !important }',
        );
    });

    it('wraps a project breakpoint, one starting with a digit escaped as Tailwind does', () => {
        registerVariantTable(DEMS);

        expect(generateCSSRule('1280:hover:p-4')).toBe(
            '@media (width >= 80rem) { @media (hover: hover) { .\\31 280\\:hover\\:p-4:hover { padding: calc(var(--spacing) * 4) !important } } }',
        );
        // A breakpoint the project took out writes no rule.
        expect(generateCSSRule('md:p-4')).toBe('');
    });

    it('puts the first variant innermost, around the class', () => {
        registerVariantTable(DEMS);

        expect(generateCSSRule('*:hover:p-4')).toContain('{ :is(.\\*\\:hover\\:p-4 > *):hover {');
        expect(generateCSSRule('hover:*:p-4')).toContain('{ :is(.hover\\:\\*\\:p-4:hover > *) {');
    });

    it('composes a family with a single variant by its one rule', () => {
        registerVariantTable(DEMS);

        expect(generateCSSRule('group-hover:p-4')).toBe(
            '@media (hover: hover) { .group-hover\\:p-4:is(:where(.group):hover *) { padding: calc(var(--spacing) * 4) !important } }',
        );
        expect(generateCSSRule('group-focus/card:p-4')).toMatch(
            /^\.group-focus\\\/card\\:p-4:is\(:where\(\.group\\\/card\):focus \*\) \{/,
        );
        expect(generateCSSRule('in-focus:p-4')).toMatch(/^:where\(:focus\) \.in-focus\\:p-4 \{/);
        expect(generateCSSRule('not-focus:p-4')).toMatch(/^\.not-focus\\:p-4:not\(:focus\) \{/);
    });

    it('writes no rule where a family rule does not hold', () => {
        registerVariantTable(DEMS);

        for (const cls of [
            // An at-rule variant under a family that negates it.
            'not-hover:p-4',
            // A variant the family lists as not composing by its rule.
            'in-dark:p-4',
            // A name on a family that takes none, and a name outside the grammar.
            'in-focus/x:p-4',
            'group-focus/a.b:p-4',
            'group-focus/:p-4',
            // A pseudo-element, a selector before the class, an at-rule alone.
            'group-before:p-4',
            'group-*:p-4',
            'group-tablet:p-4',
            // A family of a family, and a family with nothing after it.
            'group-in-focus:p-4',
            'group-:p-4',
            'peer-focus:p-4',
        ]) {
            expect(generateCSSRule(cls), cls).toBe('');
        }
    });

    it('reads no name `Object.prototype` gives (ADR 0039 5c)', () => {
        registerVariantTable(DEMS);

        for (const cls of [
            'constructor:p-4',
            '__proto__:p-4',
            'toString:p-4',
            'group-constructor:p-4',
            'constructor-hover:p-4',
            'hasOwnProperty-focus:p-4',
        ]) {
            expect(generateCSSRule(cls), cls).toBe('');
        }
    });

    it('keeps the default for a table in another format', () => {
        registerVariantTable({ ...DEMS, f: 2 } as unknown as VariantTable);

        expect(generateCSSRule('md:p-4')).toMatch(/^@media \(width >= 48rem\)/);
    });

    it.each([
        ['no singles', { f: 1, s: null, g: {} }],
        ['no families', { f: 1, s: {}, g: null }],
        ['singles as a list', { f: 1, s: [], g: {} }],
        ['no prefix', { f: 1, i: 0, s: {}, g: {} }],
        ['a number for the prefix', { f: 1, i: 0, p: 1, s: {}, g: {} }],
        ['an object for the layer', { f: 1, i: 1, p: '', l: {}, s: {}, g: {} }],
    ])('keeps the default for a table with %s', (_, table) => {
        registerVariantTable(table as unknown as VariantTable);
        expect(generateCSSRule('md:p-4')).toMatch(/^@media \(width >= 48rem\)/);
        expect(dynamic({ p: 4 })).toBe('p-4');
    });

    it.each([
        ['an empty single', { hover: null }, {}],
        ['a number for a single', { hover: 5 }, {}],
        ['an empty family', {}, { group: null }],
        ['an empty single a family composes', { hover: null }, { group: DEMS.g.group }],
        ['a string for a single a family composes', { hover: 'x' }, { group: DEMS.g.group }],
    ])('writes no rule, and does not throw, for %s', (_, s, g) => {
        registerVariantTable({ f: 1, i: 0, p: '', s, g } as unknown as VariantTable);
        expect(generateCSSRule('hover:p-4')).toBe('');
        expect(generateCSSRule('group-hover:p-4')).toBe('');
    });

    it('prefixes every class under a project prefix, and reads the prefixed class', () => {
        registerVariantTable({ ...DEMS, p: 'tw', i: 0 });

        expect(dynamic({ p: 4, hover: { m: 2 } })).toBe('tw:p-4 tw:hover:m-2');
        expect(generateCSSRule('tw:hover:m-2')).toBe(
            '@media (hover: hover) { .tw\\:hover\\:m-2:hover { margin: calc(var(--tw-spacing) * 2) } }',
        );
    });

    it('reads the theme variables a prefix renames, and a variable the class spells as it is', () => {
        registerVariantTable({ ...DEMS, p: 'tw', i: 0 });

        // What Tailwind writes for each under `prefix(tw)`.
        expect(generateCSSRule('tw:bg-red-500')).toBe(
            '.tw\\:bg-red-500 { background-color: var(--tw-color-red-500) }',
        );
        expect(generateCSSRule('tw:font-sans')).toContain('var(--tw-font-sans,');
        expect(generateCSSRule('tw:text-sm')).toContain('var(--tw-text-sm--line-height)');
        expect(generateCSSRule('tw:bg-(--color-brand)')).toContain('var(--color-brand)');
        expect(generateCSSRule('tw:p-(--spacing-x)')).toContain('padding: var(--spacing-x)');
        expect(generateCSSRule('tw:p-[calc(var(--spacing)*3)]')).toContain('var(--spacing)');
        // A variable Tailwind keeps its own name for.
        expect(generateCSSRule('tw:translate-x-4')).toContain(
            '--tw-translate-x: calc(var(--tw-spacing) * 4)',
        );
    });
});

describe('an important stylesheet that puts utilities in a layer (TASK-13.94)', () => {
    it('writes each rule, and each copy of a built class, into that layer', () => {
        registerVariantTable({ ...DEMS, l: 'utilities' });

        expect(generateCSSRule('p-4')).toBe(
            '@layer utilities { .p-4 { padding: calc(var(--spacing) * 4) !important } }',
        );
        expect(generateCSSRule('tablet:p-4')).toBe(
            '@layer utilities { @media (width >= 48rem) { .tablet\\:p-4 { padding: calc(var(--spacing) * 4) !important } } }',
        );
        expect(scopedCopyRule('tablet:p-8', 'q0', 'p-4')).toMatch(
            /^@layer utilities \{ @media \(width >= 48rem\) \{ \.q0:where\(\.p-4\) \{/,
        );
    });

    it('writes no layer for a stylesheet that is not important, or a table with none', () => {
        registerVariantTable({ ...DEMS, i: 0, l: 'utilities' });
        expect(generateCSSRule('p-4')).toBe('.p-4 { padding: calc(var(--spacing) * 4) }');

        registerVariantTable(DEMS);
        expect(generateCSSRule('p-4')).toBe(
            '.p-4 { padding: calc(var(--spacing) * 4) !important }',
        );
    });
});

describe('the default table, with no table from the build', () => {
    it("composes Tailwind's default families", () => {
        expect(generateCSSRule('group-hover:p-4')).toBe(
            '@media (hover: hover) { .group-hover\\:p-4:is(:where(.group):hover *) { padding: calc(var(--spacing) * 4) } }',
        );
        expect(generateCSSRule('peer-checked/x:p-4')).toBe(
            '.peer-checked\\/x\\:p-4:is(:where(.peer\\/x):checked ~ *) { padding: calc(var(--spacing) * 4) }',
        );
        expect(generateCSSRule('not-focus:p-4')).toMatch(/^\.not-focus\\:p-4:not\(:focus\) \{/);
        expect(generateCSSRule('has-checked:p-4')).toMatch(
            /^\.has-checked\\:p-4:has\(:checked\) \{/,
        );
        expect(generateCSSRule('in-focus:p-4')).toMatch(/^:where\(:focus\) \.in-focus\\:p-4 \{/);
    });

    it('writes no rule for before: or after:, whose Tailwind rule sets a content of its own (TASK-13.95)', () => {
        expect(generateCSSRule('before:p-4')).toBe('');
        expect(generateCSSRule('after:hover:p-4')).toBe('');
        expect(generateCSSRule('placeholder:p-4')).toMatch(/^\.placeholder\\:p-4::placeholder \{/);
    });
});

describe('a marker class (ADR 0039 item 7)', () => {
    it('is no class without a rule: nothing is written and nothing reported', () => {
        vi.stubEnv('NODE_ENV', 'development');
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

        for (const cls of ['group', 'peer', 'group/card', 'peer/x-1']) {
            expect(generateCSSRule(cls), cls).toBe('');
        }
        expect(warn).not.toHaveBeenCalled();
        // Any other class with no rule is still reported.
        generateCSSRule('groupx');
        expect(String(warn.mock.calls[0]?.[0])).toContain('`groupx`');
        vi.unstubAllEnvs();
    });
});
