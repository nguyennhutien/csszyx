/**
 * A variant used as a `has` argument, on every lane.
 *
 * `has: { checked: … }` asks whether the element contains a checked element.
 * Tailwind writes that as its compound variant, `has-checked:`, for each
 * variant it can test inside `:has()` (`HAS_ARGUMENT_VARIANTS`, measured from
 * the pinned Tailwind and held across `TAILWIND_VERSIONS` by
 * `scripts/check-tailwind-versions.mjs`). The lanes used to write the bare
 * pseudo-class, `has-[:checked]`, which is wrong for a camelCase key
 * (`:focusVisible`), for names that are no pseudo-class (`:first`, `:odd`),
 * and for `hover`, whose compound keeps Tailwind's `(hover: hover)` guard; and
 * `group-has-[checked]`, a `<checked>` element.
 *
 * A variant Tailwind cannot test inside `:has()` (a breakpoint, `dark`, a
 * pseudo-element) keeps its class and is reported at the site (ADR 0036). A
 * state nested under an element argument is reported as `info`: it applies
 * to the element carrying `sz` (ADR 0036 §1).
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { escapeUnsafeChars } from '../../core/tests/helpers/sz-fuzz.js';
import { __resetSzWarnDedupForTests, transform } from '../src/transform-core.js';
import { captureWarnings, ENGINES } from './engine-parity-harness.js';

/** One lane: an sz object in, its class and the diagnostic codes it reported out. */
type Lane = (sz: Record<string, unknown>) => { className: string; codes: string[] };

/**
 * The runtime lane: the class `transform()` writes and the codes of the
 * console lines it printed, in order.
 *
 * @param sz - The object to lower.
 * @returns Its class and the codes reported.
 */
function runtimeLane(sz: Record<string, unknown>): { className: string; codes: string[] } {
    const lines: string[] = [];
    const original = console.warn;
    const originalInfo = console.info;
    console.warn = (...args: unknown[]) => lines.push(args.map(String).join(' '));
    console.info = (...args: unknown[]) => lines.push(args.map(String).join(' '));
    try {
        const { className } = transform(sz as never);
        const codes = lines
            .map(line => /\[csszyx\] ([a-z-]+)/.exec(line)?.[1])
            .filter((code): code is string => code !== undefined);
        return { className, codes };
    } finally {
        console.warn = original;
        console.info = originalInfo;
    }
}

const LANES: ReadonlyArray<readonly [string, Lane]> = [
    ['runtime', runtimeLane],
    ...ENGINES.map(
        ([name, engine]) =>
            [
                name,
                (sz: Record<string, unknown>) => {
                    const run = captureWarnings(
                        engine,
                        `export const A = () => <p sz={${escapeUnsafeChars(JSON.stringify(sz))}} />;`,
                        '/p/src/Has.jsx',
                    );
                    return {
                        className: run.className ?? '',
                        codes: (run.result.issues ?? []).map(issue => issue.code),
                    };
                },
            ] as const,
    ),
];

beforeEach(() => {
    __resetSzWarnDedupForTests();
});

describe.each(LANES)('a variant as a has argument — %s', (_name, lower) => {
    it.each([
        // Tailwind's compound, from the variant name the top level writes.
        [{ has: { checked: { bg: 'blue-500' } } }, 'has-checked:bg-blue-500'],
        [{ has: { focusVisible: { p: 4 } } }, 'has-focus-visible:p-4'],
        [{ has: { readOnly: { p: 4 } } }, 'has-read-only:p-4'],
        [{ has: { first: { p: 4 } } }, 'has-first:p-4'],
        [{ has: { firstChild: { p: 4 } } }, 'has-first:p-4'],
        // A kebab spelling of a mapped key reads through its camelCase.
        [{ has: { 'first-child': { p: 4 } } }, 'has-first:p-4'],
        [{ has: { 'only-child': { p: 4 } } }, 'has-only:p-4'],
        [{ has: { odd: { p: 4 } } }, 'has-odd:p-4'],
        [{ has: { hover: { p: 4 } } }, 'has-hover:p-4'],
        [{ has: { inert: { p: 4 } } }, 'has-inert:p-4'],
        [{ has: { userInvalid: { p: 4 } } }, 'has-user-invalid:p-4'],
        [{ hover: { has: { checked: { p: 4 } } } }, 'hover:has-checked:p-4'],
        [{ group: { hover: { has: { checked: { p: 4 } } } } }, 'group-hover:has-checked:p-4'],
        [{ group: { has: { checked: { p: 4 } } } }, 'group-has-checked:p-4'],
        [{ peer: { has: { focusVisible: { p: 4 } } } }, 'peer-has-focus-visible:p-4'],
        // A named scope puts its name after the compound, as Tailwind does.
        [{ group: { card: { has: { checked: { p: 4 } } } } }, 'group-has-checked/card:p-4'],
        [
            { peer: { label: { has: { focusVisible: { p: 4 } } } } },
            'peer-has-focus-visible/label:p-4',
        ],
        [{ group: { card: { has: { img: { p: 4 } } } } }, 'group-has-[img]/card:p-4'],
        // An empty name is no name: no `/` after the compound.
        [{ group: { '': { has: { checked: { p: 4 } } } } }, 'group-has-checked:p-4'],
        [{ peer: { '': { data: { open: { p: 4 } } } } }, 'peer-data-[open]:p-4'],
        [{ peer: { '': { aria: { checked: { p: 4 } } } } }, 'peer-aria-checked:p-4'],
        // Under `not`, the compound follows `not-`.
        [{ not: { has: { checked: { p: 4 } } } }, 'not-has-checked:p-4'],
        [{ not: { has: { img: { p: 4 } } } }, 'not-has-[img]:p-4'],
        // An argument switched off writes nothing, as under `has`.
        [{ not: { has: { img: false, checked: { p: 4 } } } }, 'not-has-checked:p-4'],
        [{ not: { has: { ':checked': { p: 4 } } } }, 'not-has-[:checked]:p-4'],
        // Selectors are written as given.
        [{ has: { img: { p: 4 } } }, 'has-[img]:p-4'],
        [{ has: { ':checked': { p: 4 } } }, 'has-[:checked]:p-4'],
        [{ has: { 'input:disabled': { p: 4 } } }, 'has-[input:disabled]:p-4'],
        [{ group: { has: { a: { p: 4 } } } }, 'group-has-[a]:p-4'],
        [{ group: { has: { ':checked': { p: 4 } } } }, 'group-has-[:checked]:p-4'],
        // Only an ASCII capital starts a word: U+212A KELVIN SIGN is no `k`,
        // so the key is a selector on every lane.
        [{ has: { 'chec\u212Aed': { p: 4 } } }, 'has-[chec\u212Aed]:p-4'],
        // A doubled `-` raises no letter on either lane: no camelCase to read.
        [{ has: { 'first--child': { p: 4 } } }, 'has-[first--child]:p-4'],
    ])('%j writes %s with no report', (sz, className) => {
        const { className: written, codes } = lower(sz);
        expect(written).toBe(className);
        expect(codes).toEqual([]);
    });

    it('keeps `not` a selector and reports the state under it', () => {
        const { className, codes } = lower({ has: { not: { checked: { p: 4 } } } });
        expect(className).toBe('has-[not]:checked:p-4');
        expect(codes).toEqual(['has-nested-state']);
    });

    it.each([
        [{ has: { sm: 'p-4' } }],
        [{ group: { has: { sm: true } } }],
        [{ has: { input: 4 } }],
    ])('%j lowers to nothing and reports nothing', sz => {
        expect(lower(sz)).toEqual({ className: '', codes: [] });
    });

    it.each([
        [{ has: { sm: { p: 4 } } }, 'has-[:sm]:p-4'],
        [{ has: { dark: { p: 4 } } }, 'has-[:dark]:p-4'],
        [{ has: { before: { p: 4 } } }, 'has-[:before]:p-4'],
        [{ group: { has: { print: { p: 4 } } } }, 'group-has-[print]:p-4'],
        [{ peer: { has: { motionReduce: { p: 4 } } } }, 'peer-has-[motionReduce]:p-4'],
        [{ group: { card: { has: { print: { p: 4 } } } } }, 'group-has-[print]/card:p-4'],
        [{ not: { has: { sm: { p: 4 } } } }, 'not-has-[:sm]:p-4'],
    ])('%j keeps %s and reports it', (sz, className) => {
        const { className: written, codes } = lower(sz);
        expect(written).toBe(className);
        expect(codes).toEqual(['has-argument-variant']);
    });

    it.each([
        [{ has: { input: { disabled: { p: 4 } } } }, 'has-[input]:disabled:p-4'],
        [{ has: { input: { focusVisible: { p: 4 } } } }, 'has-[input]:focus-visible:p-4'],
        [{ group: { has: { input: { checked: { p: 4 } } } } }, 'group-has-[input]:checked:p-4'],
        [{ peer: { has: { a: { hover: { p: 4 } } } } }, 'peer-has-[a]:hover:p-4'],
        [
            { group: { card: { has: { input: { checked: { p: 4 } } } } } },
            'group-has-[input]/card:checked:p-4',
        ],
        [{ not: { has: { input: { disabled: { p: 4 } } } } }, 'not-has-[input]:disabled:p-4'],
    ])('%j keeps %s and reports the nested state', (sz, className) => {
        const { className: written, codes } = lower(sz);
        expect(written).toBe(className);
        expect(codes).toEqual(['has-nested-state']);
    });

    it.each([
        // A variant that is no state, under an element: nothing to misread.
        [{ has: { input: { md: { p: 4 } } } }, 'has-[input]:md:p-4'],
        // The state on the element itself, around the has.
        [{ disabled: { has: { input: { p: 4 } } } }, 'disabled:has-[input]:p-4'],
    ])('%j writes %s with no report', (sz, className) => {
        const { className: written, codes } = lower(sz);
        expect(written).toBe(className);
        expect(codes).toEqual([]);
    });
});

describe('the runtime reports a has argument once per process', () => {
    it('says a variant with no compound once, however often it lowers', () => {
        const first = runtimeLane({ has: { sm: { p: 4 } } });
        const again = runtimeLane({ has: { sm: { p: 2 } } });
        expect([first.codes, again.codes]).toEqual([['has-argument-variant'], []]);
        // Another scope is another finding, `not` included.
        expect(runtimeLane({ group: { has: { sm: { p: 4 } } } }).codes).toEqual([
            'has-argument-variant',
        ]);
        expect(runtimeLane({ not: { has: { sm: { p: 4 } } } }).codes).toEqual([
            'has-argument-variant',
        ]);
        expect(runtimeLane({ not: { has: { sm: { p: 2 } } } }).codes).toEqual([]);
    });

    it('says each state under one element once', () => {
        const sz = { has: { input: { disabled: { p: 4 }, checked: { p: 2 } } } };
        expect(runtimeLane(sz).codes).toEqual(['has-nested-state', 'has-nested-state']);
        expect(runtimeLane(sz).codes).toEqual([]);
    });

    it('says nothing in production', () => {
        const env = process.env.NODE_ENV;
        process.env.NODE_ENV = 'production';
        try {
            expect(runtimeLane({ has: { dark: { p: 4 } } }).codes).toEqual([]);
        } finally {
            if (env === undefined) delete process.env.NODE_ENV;
            else process.env.NODE_ENV = env;
        }
    });
});
