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
import { renderEngineDiagnostic } from '../src/engine-diagnostics.js';
import { __resetSzWarnDedupForTests, SzDepthError, transform } from '../src/transform-core.js';
import { captureWarnings, ENGINES } from './engine-parity-harness.js';

/** One lane: an sz object in; its class, the codes it reported and their lines out. */
type Lane = (sz: Record<string, unknown>) => {
    className: string;
    codes: string[];
    lines: string[];
};

/**
 * The runtime lane: the class `transform()` writes, the console lines it
 * printed and their codes, in order.
 *
 * @param sz - The object to lower.
 * @returns Its class, the codes reported and their lines.
 */
function runtimeLane(sz: Record<string, unknown>): ReturnType<Lane> {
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
        return { className, codes, lines };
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
                        lines: (run.result.issues ?? []).map(issue =>
                            renderEngineDiagnostic(issue, ''),
                        ),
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
        // An empty name is no name: no `/` after the segment.
        [{ group: { '': { has: { checked: { p: 4 } } } } }, 'group-has-checked:p-4'],
        [{ peer: { '': { data: { open: { p: 4 } } } } }, 'peer-data-[open]:p-4'],
        [{ peer: { '': { aria: { checked: { p: 4 } } } } }, 'peer-aria-checked:p-4'],
        // Under `not`, the compound follows `not-`.
        [{ not: { has: { checked: { p: 4 } } } }, 'not-has-checked:p-4'],
        [{ not: { has: { img: { p: 4 } } } }, 'not-has-[img]:p-4'],
        // An argument switched off writes nothing, as under `has`.
        [{ not: { has: { img: false, checked: { p: 4 } } } }, 'not-has-checked:p-4'],
        // Selectors are written as given.
        [{ has: { img: { p: 4 } } }, 'has-[img]:p-4'],
        // Any other selector is custom, in the brackets the class has.
        [{ has: { '[input:disabled]': { p: 4 } } }, 'has-[input:disabled]:p-4'],
        [{ not: { has: { '[input:disabled]': { p: 4 } } } }, 'not-has-[input:disabled]:p-4'],
        [
            { group: { card: { has: { '[a[data-open]]': { p: 4 } } } } },
            'group-has-[a[data-open]]/card:p-4',
        ],
        [{ has: { '[> li:hover, > a]': { p: 4 } } }, 'has-[>_li:hover,_>_a]:p-4'],
        [{ has: { '[[data-a]:hover]': { p: 4 } } }, 'has-[[data-a]:hover]:p-4'],
        [{ group: { '[.is-open:hover]': { p: 4 } } }, 'group-[.is-open:hover]:p-4'],
        [{ peer: { '[:checked]': { p: 4 } } }, 'peer-[:checked]:p-4'],
        // The same under a name.
        [{ group: { card: { '[data-open]': { p: 4 } } } }, 'group-[[data-open]]/card:p-4'],
        [{ group: { card: { '.is-open': { p: 4 } } } }, 'group-[.is-open]/card:p-4'],
        [{ group: { card: { '#main': { p: 4 } } } }, 'group-[#main]/card:p-4'],
        [{ peer: { label: { '[.is-open:hover]': { p: 4 } } } }, 'peer-[.is-open:hover]/label:p-4'],
        // Brackets around an attribute are the attribute's own.
        [{ has: { '[data-error]': { p: 4 } } }, 'has-[[data-error]]:p-4'],
        [{ has: { '[ data-error ]': { p: 4 } } }, 'has-[[_data-error_]]:p-4'],
        [{ has: { "[type='a:b']": { p: 4 } } }, "has-[[type='a:b']]:p-4"],
        [{ has: { '[lang|=en]': { p: 4 } } }, 'has-[[lang|=en]]:p-4'],
        [{ has: { '[xlink|href]': { p: 4 } } }, 'has-[[xlink|href]]:p-4'],
        [{ has: { '[on\\:x]': { p: 4 } } }, 'has-[[on\\:x]]:p-4'],
        [{ has: { '[é]': { p: 4 } } }, 'has-[[é]]:p-4'],
        [{ has: { '[a][b]': { p: 4 } } }, 'has-[[a][b]]:p-4'],
        [{ group: { '[data-open]': { p: 4 } } }, 'group-[[data-open]]:p-4'],
        // No closing bracket of its own: as written.
        [{ has: { '[a:b': { p: 4 } } }, 'has-[[a:b]:p-4'],
        [{ has: { '[': { p: 4 } } }, 'has-[[]:p-4'],
        [{ group: { has: { a: { p: 4 } } } }, 'group-has-[a]:p-4'],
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
        expect(lower(sz)).toEqual({ className: '', codes: [], lines: [] });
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
        // Every spelling of a condition on an element reads the same way.
        [{ has: { input: { not: { checked: { p: 4 } } } } }, 'has-[input]:not-checked:p-4'],
        [{ has: { a: { data: { open: { p: 4 } } } } }, 'has-[a]:data-[open]:p-4'],
        [{ has: { a: { data: { 'state=open': { p: 4 } } } } }, 'has-[a]:data-[state=open]:p-4'],
        [{ has: { a: { aria: { expanded: { p: 4 } } } } }, 'has-[a]:aria-expanded:p-4'],
        [
            { group: { has: { a: { aria: { 'sort=none': { p: 4 } } } } } },
            'group-has-[a]:aria-[sort=none]:p-4',
        ],
        // So does the same condition written as one key.
        [{ has: { a: { 'data-[open]': { p: 4 } } } }, 'has-[a]:data-[open]:p-4'],
        [{ has: { a: { 'data-open': { p: 4 } } } }, 'has-[a]:data-open:p-4'],
        [{ has: { a: { 'aria-expanded': { p: 4 } } } }, 'has-[a]:aria-expanded:p-4'],
        [{ has: { a: { ariaExpanded: { p: 4 } } } }, 'has-[a]:aria-expanded:p-4'],
        [{ has: { input: { 'not-checked': { p: 4 } } } }, 'has-[input]:not-checked:p-4'],
        [{ has: { a: { md: { 'data-[open]': { p: 4 } } } } }, 'has-[a]:md:data-[open]:p-4'],
        // Under a breakpoint, one the project names included, at any depth.
        [{ has: { input: { md: { disabled: { p: 4 } } } } }, 'has-[input]:md:disabled:p-4'],
        [{ has: { input: { tablet: { disabled: { p: 4 } } } } }, 'has-[input]:tablet:disabled:p-4'],
        [
            { has: { input: { md: { dark: { not: { checked: { p: 4 } } } } } } },
            'has-[input]:md:dark:not-checked:p-4',
        ],
        [
            { has: { input: { min: { '600px': { disabled: { p: 4 } } } } } },
            'has-[input]:min-[600px]:disabled:p-4',
        ],
    ])('%j keeps %s and reports the nested state', (sz, className) => {
        const { className: written, codes } = lower(sz);
        expect(written).toBe(className);
        expect(codes).toEqual(['has-nested-state']);
    });

    it.each([
        // A variant that is no state, under an element: nothing to misread.
        [{ has: { input: { md: { p: 4 } } } }, 'has-[input]:md:p-4'],
        [{ has: { input: { md: { dark: { p: 4 } } } } }, 'has-[input]:md:dark:p-4'],
        // A condition that is no state of an element, and one switched off.
        [{ has: { input: { not: { md: { p: 4 } } } } }, 'has-[input]:not-md:p-4'],
        [{ has: { input: { data: { open: false }, p: 4 } } }, 'has-[input]:p-4'],
        [{ has: { input: { 'not-md': { p: 4 } } } }, 'has-[input]:not-md:p-4'],
        // A prefix with no name after it is no state.
        [{ has: { input: { 'data-': { p: 4 } } } }, 'has-[input]:data-:p-4'],
        // The state of another element: the group, or a child.
        [{ has: { input: { 'group-hover': { p: 4 } } } }, 'has-[input]:group-hover:p-4'],
        [{ has: { input: { group: { hover: { p: 4 } } } } }, 'has-[input]:group-hover:p-4'],
        [{ has: { input: { '[&>span]': { hover: { p: 4 } } } } }, 'has-[input]:[&>span]:hover:p-4'],
        [{ has: { input: { '*': { hover: { p: 4 } } } } }, 'has-[input]:*:hover:p-4'],
        // The state on the element itself, around the has.
        [{ disabled: { has: { input: { p: 4 } } } }, 'disabled:has-[input]:p-4'],
    ])('%j writes %s with no report', (sz, className) => {
        const { className: written, codes } = lower(sz);
        expect(written).toBe(className);
        expect(codes).toEqual([]);
    });
});

/** What the report of a nested state says to write, and what each lowers to. */
const NESTED_STATE_FIXES: ReadonlyArray<{
    sz: Record<string, unknown>;
    says: string;
    inner: readonly [string, Record<string, unknown>, string];
    outer: readonly [string, Record<string, unknown>, string];
}> = [
    {
        sz: { has: { input: { disabled: { p: 4 } } } },
        says: '`disabled` under `has: { input: … }` tests this element',
        inner: [
            "has: { '[input:disabled]': … }",
            { has: { '[input:disabled]': { p: 4 } } },
            'has-[input:disabled]:p-4',
        ],
        outer: [
            'disabled: { has: { input: … } }',
            { disabled: { has: { input: { p: 4 } } } },
            'disabled:has-[input]:p-4',
        ],
    },
    {
        sz: { has: { input: { not: { checked: { p: 4 } } } } },
        says: '`not: { checked: … }` under `has: { input: … }` tests this element',
        inner: [
            "has: { '[input:not(:checked)]': … }",
            { has: { '[input:not(:checked)]': { p: 4 } } },
            'has-[input:not(:checked)]:p-4',
        ],
        outer: [
            'not: { checked: { has: { input: … } } }',
            { not: { checked: { has: { input: { p: 4 } } } } },
            'not-checked:has-[input]:p-4',
        ],
    },
    {
        sz: { group: { has: { a: { data: { 'state=open': { p: 4 } } } } } },
        says: "`data: { 'state=open': … }` under `group: { has: { a: … } }` tests this element",
        inner: [
            "group: { has: { '[a[data-state=open]]': … } }",
            { group: { has: { '[a[data-state=open]]': { p: 4 } } } },
            'group-has-[a[data-state=open]]:p-4',
        ],
        outer: [
            "data: { 'state=open': { group: { has: { a: … } } } }",
            { data: { 'state=open': { group: { has: { a: { p: 4 } } } } } },
            'data-[state=open]:group-has-[a]:p-4',
        ],
    },
    {
        sz: { peer: { has: { a: { aria: { expanded: { p: 4 } } } } } },
        says: '`aria: { expanded: … }` under `peer: { has: { a: … } }` tests this element',
        inner: [
            "peer: { has: { '[a[aria-expanded=true]]': … } }",
            { peer: { has: { '[a[aria-expanded=true]]': { p: 4 } } } },
            'peer-has-[a[aria-expanded=true]]:p-4',
        ],
        outer: [
            'aria: { expanded: { peer: { has: { a: … } } } }',
            { aria: { expanded: { peer: { has: { a: { p: 4 } } } } } },
            'aria-expanded:peer-has-[a]:p-4',
        ],
    },
    {
        sz: { not: { has: { a: { aria: { sort: { p: 4 } } } } } },
        says: '`aria: { sort: … }` under `not: { has: { a: … } }` tests this element',
        inner: [
            "not: { has: { '[a[aria-sort]]': … } }",
            { not: { has: { '[a[aria-sort]]': { p: 4 } } } },
            'not-has-[a[aria-sort]]:p-4',
        ],
        outer: [
            'aria: { sort: { not: { has: { a: … } } } }',
            { aria: { sort: { not: { has: { a: { p: 4 } } } } } },
            'aria-[sort]:not-has-[a]:p-4',
        ],
    },
];

describe.each(LANES)('the report of a nested state says what to write — %s', (_name, lower) => {
    it.each(NESTED_STATE_FIXES)('$says', ({ sz, says, inner, outer }) => {
        const { lines } = lower(sz);
        expect(lines).toHaveLength(1);
        for (const words of [says, inner[0], outer[0]]) expect(lines[0]).toContain(words);
        for (const [, fix, className] of [inner, outer]) {
            expect(lower(fix)).toEqual({ className, codes: [], lines: [] });
        }
    });

    it.each([
        ['data-[state=open]', "data: { 'state=open': … }", "has: { '[a[data-state=open]]': … }"],
        ['data-open', 'data: { open: … }', "has: { '[a[data-open]]': … }"],
        // `[data-size=2]` is not a selector CSS reads, so the value is quoted.
        ['data-[size=2]', "data: { 'size=2': … }", `has: { '[a[data-size="2"]]': … }`],
        ['aria-[level=3]', "aria: { 'level=3': … }", `has: { '[a[aria-level="3"]]': … }`],
        [`data-[size="2"]`, `data: { 'size="2"': … }`, `has: { '[a[data-size="2"]]': … }`],
        ['ariaExpanded', 'aria: { expanded: … }', "has: { '[a[aria-expanded=true]]': … }"],
        ['not-checked', 'not: { checked: … }', "has: { '[a:not(:checked)]': … }"],
    ])('%s is named as `%s`', (key, says, inner) => {
        const { lines } = lower({ has: { a: { [key]: { p: 4 } } } });
        expect(lines).toHaveLength(1);
        for (const words of [says, inner]) expect(lines[0]).toContain(words);
    });

    // The key is no selector for these: `:even` and `:open` match nothing.
    it.each([
        ['focusVisible', ':focus-visible'],
        ['first', ':first-child'],
        ['firstChild', ':first-child'],
        ['last', ':last-child'],
        ['only', ':only-child'],
        ['odd', ':nth-child(odd)'],
        ['even', ':nth-child(even)'],
        ['open', '[open]'],
        ['inert', '[inert]'],
        ['rtl', ':dir(rtl)'],
        ['ltr', ':dir(ltr)'],
        ['readOnly', ':read-only'],
    ])('%s is `li%s` as a selector', (state, selector) => {
        expect(lower({ has: { li: { [state]: { p: 4 } } } }).lines[0]).toContain(
            `has: { '[li${selector}]': … }`,
        );
        expect(lower({ has: { li: { not: { [state]: { p: 4 } } } } }).lines[0]).toContain(
            `has: { '[li:not(${selector})]': … }`,
        );
    });
});

describe.each(LANES)('an argument that needs quotes gets them — %s', (_name, lower) => {
    it.each([
        ['.icon', "has: { '.icon': … }", "has: { '[.icon:hover]': … }"],
        ["[type='a']", `has: { "[type='a']": … }`, `has: { "[[type='a']:hover]": … }`],
        [`[a="'"]`, `has: { "[a=\\"'\\"]": … }`, `has: { "[[a=\\"'\\"]:hover]": … }`],
        ['.w-1\\/2', "has: { '.w-1\\\\/2': … }", "has: { '[.w-1\\\\/2:hover]': … }"],
        // A state after `a, b` would test `b` alone.
        ['a, b', "has: { 'a, b': … }", "has: { '[a:hover, b:hover]': … }"],
        // `:is(> a, > b)` matches nothing.
        ['> a, > b', "has: { '> a, > b': … }", "has: { '[> a:hover, > b:hover]': … }"],
        // A comma inside a call or a bracket separates no selector.
        // A custom selector takes the state inside its brackets.
        ['[a:focus, b]', "has: { '[a:focus, b]': … }", "has: { '[a:focus:hover, b:hover]': … }"],
        ['li:is(a, b)', "has: { 'li:is(a, b)': … }", "has: { '[li:is(a, b):hover]': … }"],
    ])('%s', (argument, path, inner) => {
        const { lines } = lower({ has: { [argument]: { hover: { p: 4 } } } });
        expect(lines[0]).toContain(`under \`${path}\``);
        expect(lines[0]).toContain(`write \`${inner}\``);
    });
});

describe('the runtime reports a has argument once per process', () => {
    it('leaves an object that holds itself to the depth limit', () => {
        const input: Record<string, unknown> = {};
        input.md = input;
        expect(() => runtimeLane({ has: { input } })).toThrow(SzDepthError);
    });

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
        // `not: { disabled }` is another condition than `disabled`.
        const negated = { has: { input: { not: { disabled: { p: 4 } } } } };
        expect(runtimeLane(negated).codes).toEqual(['has-nested-state']);
        expect(runtimeLane(negated).codes).toEqual([]);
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
