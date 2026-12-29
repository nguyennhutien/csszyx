import { describe, expect, it } from 'vitest';
import { transformWasm } from '../src/engine.js';

import { captureWarnings, ENGINES } from './engine-parity-harness.js';

// szv catalog extraction runs through both engine artifacts (`ENGINES`: wasm,
// plus native when the binding loads). These lock the build-time safelist
// behaviour AND assert the artifacts agree, so a regression in one surfaces
// here instead of as silent dead classes in a consumer. The matrix is
// deliberately wide: it was a wide pass that found the
// `compoundVariants`/non-static-sibling gap and a cross-lane divergence.

const IMPORT = "import { szv } from 'csszyx';";

/**
 * Sorted classes every artifact extracts from one module, after asserting the
 * artifacts agree.
 * @param source - Full module source.
 * @param filename - Filename handed to each artifact.
 * @returns The shared, sorted class list.
 */
function agreedClasses(source: string, filename?: string): string[] {
    const perEngine = ENGINES.map(
        ([name, transform]) =>
            [name, [...(transform(source, { filename: filename }).classes ?? [])].sort()] as const,
    );
    const [[, expected]] = perEngine;
    for (const [name, classes] of perEngine) {
        expect(classes, `${name} classes`).toEqual(expected);
    }
    return expected;
}

/**
 * {@link agreedClasses} for a snippet behind the szv import.
 * @param src - Snippet that calls `szv`.
 * @returns The shared, sorted class list.
 */
const extract = (src: string): string[] => agreedClasses(`${IMPORT} ${src}`);

describe('szv extraction — base, variants and const-bound configs', () => {
    it('extracts base + every variant value (no usage required)', () => {
        expect(
            extract(
                "const b = szv({ base: { rounded: 'md' }, variants: { tone: { ok: { bg: 'success' }, warn: { bg: 'warning' } } } });",
            ),
        ).toEqual(['bg-success', 'bg-warning', 'rounded-md']);
    });

    // The factory writes the class of whichever side comes back.
    it.each([
        ['base: { p: on && 4 }', ['p-4']],
        ["base: { bg: on || 'white' }", ['bg-white']],
        ["base: { bg: on ? 'black' : on ?? 'white' }", ['bg-black', 'bg-white']],
        ['variants: { s: { a: on && { gap: 3 } } }', ['gap-3']],
        ['variants: { s: { a: (on && { gap: 3 }) || { gap: 4 } } }', ['gap-3', 'gap-4']],
    ])('extracts each value a logical expression can give: %s', (config, classes) => {
        expect(extract(`export const make = on => szv({ ${config} });`)).toEqual(classes);
    });

    // The choice can spread nothing, and then the earlier value is the one the
    // factory writes. Between two objects one of them always applies.
    it.each([
        ['on && { p: 2 }', ['p-2', 'p-4']],
        ['on || { p: 2 }', ['p-2', 'p-4']],
        ['on ?? { p: 2 }', ['p-2', 'p-4']],
        ['on ? { p: 2 } : undefined', ['p-2', 'p-4']],
        ['on ? { p: 2 } : {}', ['p-2', 'p-4']],
        ['on ? { p: 2 } : { m: 1 }', ['m-1', 'p-2']],
        ['EXTRA', ['p-2', 'p-4']],
        ['on && { p: 2 }), ...(off && { p: 3 }', ['p-2', 'p-3', 'p-4']],
        ['on ? { p: 2 } : undefined), ...(off && { p: 3 }', ['p-2', 'p-3', 'p-4']],
        ['on ? { p: 2 } : { p: 3 }', ['p-2', 'p-3']],
        ['{ p: 2 }', ['p-2']],
        ['SURE', ['p-2']],
    ])('keeps the value before a spread that may set nothing: ...(%s)', (spread, classes) => {
        const object = `{ p: 4, ...(${spread}) }`;
        const factory = (config: string) =>
            extract(
                `const SURE = { p: 2 };\nexport const make = on => { const EXTRA = on && { p: 2 }; return szv({ ${config} }); };`,
            );

        expect(factory(`base: ${object}`)).toEqual(classes);
        expect(factory(`variants: { s: { a: ${object} } }`)).toEqual(classes);
        expect(factory(`base: { hover: ${object} }`)).toEqual(classes.map(name => `hover:${name}`));
    });

    it.each([
        [
            'a class two keys write together',
            "base: { text: 'sm', ...(on ? { leading: 6 } : undefined) }",
            'text-sm/6',
        ],
        [
            'the earlier class two keys write together',
            "base: { text: 'sm', leading: 6, ...(on && { leading: 4 }) }",
            'text-sm/6',
        ],
        [
            'a base spread joined with a variant',
            "base: { ...(on ? { text: 'sm' } : undefined) }, variants: { s: { a: { leading: 6 } } }",
            'text-sm/6',
        ],
        [
            'a class a conditional spread before it would join',
            "base: { ...(on && { leading: 6 }), text: 'sm' }",
            'text-sm',
        ],
        [
            'a class of one conditional spread that another would join',
            "base: { ...(on ? { text: 'sm' } : undefined), ...(off && { leading: 6 }) }",
            'text-sm',
        ],
        [
            'a variant class joined with one of two base spreads',
            "base: { text: 'base', ...(on ? { text: 'sm' } : undefined), ...(off && { text: 'xs' }) }, variants: { s: { a: { leading: 6 } } }",
            'text-sm/6',
        ],
        [
            'a variant class joined with the other side of a base choice',
            "base: { text: on ? 'sm' : 'lg' }, variants: { s: { a: { leading: 6 } } }",
            'text-lg/6',
        ],
        [
            'a variant class the base spread would join',
            "base: { ...(on && { leading: 6 }) }, variants: { s: { a: { text: 'sm' } } }",
            'text-sm',
        ],
    ])('collects %s across a conditional spread', (_shape, config, name) => {
        expect(extract(`export const make = on => szv({ ${config} });`)).toContain(name);
    });

    it('collects every one of many nested conditional spreads', () => {
        const rows = Array.from(
            { length: 60 },
            (_, i) => `a${i}: { hover: { ...(on ? { p: ${i} } : undefined) } }`,
        );
        const classes = extract(
            `export const make = on => szv({ variants: { s: { ${rows.join(', ')} } } });`,
        );

        expect(classes).toHaveLength(60);
    });

    it('collects a choice after many conditional spreads under nested variants', () => {
        const tones = Array.from(
            { length: 40 },
            (_, i) =>
                `t${i}: { dark: { hover: { bg: 'red-700', ...(on ? { bg: 'red-800' } : undefined), ...(off && { bg: 'red-900' }) } } }`,
        );
        const classes = extract(
            `export const make = (on, off) => szv({ variants: { tone: { ${tones.join(', ')} }, size: { sm: { p: on ? 1 : 2 } } } });`,
        );

        expect(classes).toEqual([
            'dark:hover:bg-red-700',
            'dark:hover:bg-red-800',
            'dark:hover:bg-red-900',
            'p-1',
            'p-2',
        ]);
    });

    it('collects both options of a hundred choices', () => {
        const members = Array.from({ length: 100 }, (_, i) => `'--v${i}': on ? 1 : 2`);

        expect(
            extract(`export const make = on => szv({ base: { ${members.join(', ')} } });`),
        ).toHaveLength(200);
    });

    it('collects through a chain of constants that spread the one before', () => {
        const lines = ['const v0 = { p: 1 };'];
        for (let i = 1; i <= 8; i++) {
            lines.push(`const v${i} = { ...(on ? v${i - 1} : undefined) };`);
        }

        expect(extract(`${lines.join('\n')}\nexport const m = szv({ base: v8 });`)).toEqual([
            'p-1',
        ]);
    });

    it.each([
        ['a base', "base: { m: 1, ...(on ? { bogusKey: 'x' } : undefined) }", ['unknown-key']],
        [
            'a variant',
            "variants: { s: { a: { bogusKey: 'x', bg: { color: 'red-500', op: 150 }, p: 4, ...(on && { p: 2 }) } } }",
            ['unknown-key', 'opacity-value'],
        ],
        [
            'a choice',
            'variants: { s: { a: { p: on ? 4.3 : 5.7 } } }',
            ['off-scale-value', 'off-scale-value'],
        ],
    ])('reports each value of %s once beside a conditional spread', (_place, config, codes) => {
        const issues = ENGINES.map(([, engine]) =>
            (
                captureWarnings(
                    engine as never,
                    `import { szv } from 'csszyx';\nexport const make = on => szv({ ${config} });`,
                    '/p/App.tsx',
                ).result.issues ?? []
            ).map(issue => issue?.code),
        );

        expect(issues).toEqual(ENGINES.map(() => codes));
    });

    // A side only the runtime knows gives no class, so it uses up none of the
    // allowance that bounds the walk over ternaries.
    it.each([
        ['a value', (i: number) => `'--v${i}': on || ${i}`],
        ['a style', (i: number) => `...(on || { '--v${i}': 1 })`],
        ['a value on the left', (i: number) => `'--v${i}': on ? ${i} : size`],
        ['a style on the left', (i: number) => `...(on ? { '--v${i}': 1 } : style)`],
    ])('extracts a ternary after many runtime values beside %s', (_shape, member) => {
        const members = Array.from({ length: 60 }, (_, i) => member(i)).join(', ');
        const classes = extract(
            `export const make = (on, size, style) => szv({ base: { ${members} }, variants: { s: { a: { bg: on ? 'black' : 'white' } } } });`,
        );

        expect(classes).toEqual(expect.arrayContaining(['bg-black', 'bg-white']));
    });

    it('extracts variants-only configs', () => {
        expect(
            extract('const b = szv({ variants: { size: { sm: { px: 2 }, lg: { px: 4 } } } });'),
        ).toEqual(['px-2', 'px-4']);
    });

    it('keeps base + variant classes when a non-static sibling key is present (the gap)', () => {
        // A `compoundVariants` array used to null the WHOLE config and drop every
        // class. base + variants must still extract; the array is ignored.
        expect(
            extract(
                "const b = szv({ base: { rounded: 'md' }, variants: { v: { a: { bg: 'red-500' } } }, compoundVariants: [{ v: 'a', sz: { p: 4 } }] });",
            ),
        ).toEqual(['bg-red-500', 'rounded-md']);
    });

    it('ignores defaultVariants without dropping the catalog', () => {
        expect(
            extract(
                "const b = szv({ variants: { s: { x: { m: 4 } } }, defaultVariants: { s: 'x' } });",
            ),
        ).toEqual(['m-4']);
    });

    it('extracts nested responsive / state variant classes', () => {
        expect(
            extract(
                "const b = szv({ variants: { c: { blue: { bg: 'blue-50', hover: { bg: 'blue-100' }, md: { p: 8 } } } } });",
            ),
        ).toEqual(['bg-blue-50', 'hover:bg-blue-100', 'md:p-8']);
    });

    it('resolves a const-bound config or inner base/variants (Option C)', () => {
        // A same-scope `const` identifier bound to an object literal is followed —
        // for the whole config and for an inner base/variants value.
        expect(
            extract('const cfg = { variants: { s: { x: { p: 2 } } } }; const b = szv(cfg);'),
        ).toEqual(['p-2']);
        expect(
            extract('const V = { s: { x: { p: 2 } } }; const b = szv({ variants: V });'),
        ).toEqual(['p-2']);
    });

    it('does NOT follow a reassigned `let` binding (unsound)', () => {
        const src =
            'let cfg = { variants: { s: { x: { p: 2 } } } }; cfg = { variants: {} }; const b = szv(cfg);';
        expect(extract(src)).toEqual([]);
    });
});

describe('szv extraction — sibling keys and export position', () => {
    it('extracts base + variants', () => {
        expect(
            extract(
                "const b = szv({ base: { rounded: 'md' }, variants: { tone: { ok: { bg: 'success' } } } });",
            ),
        ).toEqual(['bg-success', 'rounded-md']);
    });

    it('keeps the catalog when a non-static sibling key is present', () => {
        expect(
            extract(
                "const b = szv({ variants: { v: { a: { bg: 'red-500' } } }, compoundVariants: [{ v: 'a', sz: { p: 4 } }] });",
            ),
        ).toEqual(['bg-red-500']);
    });

    it('extracts an `export default szv(...)` call (visited at any position)', () => {
        expect(extract('export default szv({ variants: { s: { x: { gap: 8 } } } });')).toEqual([
            'gap-8',
        ]);
    });
});

describe('szv extraction — artifact parity', () => {
    const CASES: Array<[string, string]> = [
        [
            'base + variants + defaultVariants',
            "const b = szv({ base: { p: 2 }, variants: { s: { x: { m: 4 } } }, defaultVariants: { s: 'x' } });",
        ],
        [
            'compoundVariants (non-static sibling)',
            "const b = szv({ base: { rounded: 'md' }, variants: { v: { a: { bg: 'red-500' } } }, compoundVariants: [{ v: 'a', sz: { p: 4 } }] });",
        ],
        [
            'variants only',
            'const b = szv({ variants: { size: { sm: { px: 2 }, lg: { px: 4 } } } });',
        ],
        [
            'object color value with opacity',
            "const b = szv({ variants: { s: { x: { bg: { color: 'warning', op: 10 } } } } });",
        ],
        [
            'const-bound whole config (both resolve)',
            'const cfg = { base: { rounded: "md" }, variants: { s: { x: { p: 2 } } } }; const b = szv(cfg);',
        ],
        [
            'const-bound inner variants (both resolve)',
            'const V = { s: { x: { p: 2 } } }; const b = szv({ base: { m: 2 }, variants: V });',
        ],
        [
            'const-bound inner base (both resolve)',
            'const B = { p: 4 }; const b = szv({ base: B, variants: { s: { x: { m: 2 } } } });',
        ],
        [
            'reassigned let (both skip — unsound to follow)',
            'let cfg = { variants: { s: { x: { p: 2 } } } }; cfg = { variants: {} }; const b = szv(cfg);',
        ],
        [
            'value from const (both skip — primitive folding out of scope)',
            'const T = "red-500"; const b = szv({ variants: { s: { x: { bg: T } } } });',
        ],
    ];

    it.each(CASES)('every artifact agrees: %s', (_label, src) => {
        // `extract` asserts the artifacts agree before returning.
        expect(Array.isArray(extract(src))).toBe(true);
    });
});

describe('szv extraction — "dị" value cases lower to the right TW class', () => {
    // szv now lowers variant props / important / negative / arbitrary / css-var
    // VALUES inside the catalog directly. Lock the exact emitted classes on
    // every artifact, so the catalog matches what `sz={fn(...)}` renders.
    const C: Array<[string, string, string[]]> = [
        [
            'state variant inside a variant value',
            "const b = szv({ variants: { s: { x: { hover: { bg: 'red-500' } } } } });",
            ['hover:bg-red-500'],
        ],
        [
            'responsive variant inside a variant value',
            'const b = szv({ variants: { s: { x: { md: { p: 8 } } } } });',
            ['md:p-8'],
        ],
        [
            // A design system keeps the token beside the colour that reads it,
            // so a variant value is where a custom property is written. The
            // catalogue used to concatenate the key and lower `--a-0.18`, a
            // class no CSS is generated for, and no lane said anything.
            'custom property inside a variant value',
            "const b = szv({ variants: { t: { blue: { bg: 'tag-blue-bg', dark: { '--v-bg-alpha': '0.18' } } } } });",
            ['bg-tag-blue-bg', 'dark:[--v-bg-alpha:0.18]'],
        ],
        [
            'group-hover nested variant',
            'const b = szv({ variants: { s: { x: { group: { hover: { gap: 8 } } } } } });',
            ['group-hover:gap-8'],
        ],
        [
            'arbitrary data variant with inner =',
            "const b = szv({ variants: { s: { x: { data: { 'state=open': { gap: 8 } } } } } });",
            ['data-[state=open]:gap-8'],
        ],
        [
            'trailing-important value',
            "const b = szv({ variants: { s: { x: { p: '8!' } } } });",
            ['p-8!'],
        ],
        ['negative value', 'const b = szv({ variants: { s: { x: { mt: -2 } } } });', ['-mt-2']],
        [
            'arbitrary bracket value',
            "const b = szv({ variants: { s: { x: { w: '400px' } } } });",
            ['w-[400px]'],
        ],
        [
            'color + opacity object value',
            "const b = szv({ variants: { s: { x: { bg: { color: 'warning', op: 10 } } } } });",
            ['bg-warning/10'],
        ],
        [
            'numeric variant keys',
            'const b = szv({ variants: { idx: { 0: { opacity: 50 }, 1: { opacity: 70 } } } });',
            ['opacity-50', 'opacity-70'],
        ],
        [
            'css-variable value',
            "const b = szv({ variants: { s: { x: { color: '--ds-primary' } } } });",
            ['text-(--ds-primary)'],
        ],
    ];

    it.each(C)('every artifact emits the expected class(es): %s', (_label, src, expected) => {
        expect(extract(src)).toEqual([...expected].sort());
    });
});

describe('szv extraction — transformed flag must not gate class collection', () => {
    // A szv-only file (no `sz=` to rewrite) extracts a catalog of classes but the
    // engine reports `transformed: false` (no source edit happened), while the
    // removed Babel lane reported true. The unplugin prescan must collect the
    // classes regardless of the flag — gating on `transformed` alone silently
    // dropped every szv class from the safelist (the real "szv standalone /
    // arbitrary value does not work" bug). This locks the invariant the fix needs.
    const szvOnly = `${IMPORT} const b = szv({ variants: { s: { x: { p: 4 } } } });`;

    it('wasm reports transformed=false but still extracts the catalog', () => {
        const r = transformWasm(szvOnly);
        expect(r.transformed).toBe(false);
        expect(r.classes.size).toBeGreaterThan(0);
    });

    it('the engine collects classes from an szv-only file regardless of the flag', () => {
        // The Babel lane rewrote the szv table in place and reported
        // transformed=true; the engine leaves an szv-only file's code alone
        // (transformed=false) — the CONTRACT this suite exists for is that
        // class collection is not gated on either answer.
        for (const [name, transform] of ENGINES) {
            const r = transform(szvOnly) as ReturnType<typeof transformWasm>;
            expect(r.transformed, name).toBe(false);
            expect(r.code, name).toBe(szvOnly);
            expect(r.classes.size, name).toBeGreaterThan(0);
        }
    });
});

describe('szv extraction — TypeScript wrappers are looked through', () => {
    // `satisfies Record<Token, object>` is the natural way to keep a large
    // variant table complete against a union type; it (and `as`) used to
    // silently disable extraction (vui 0.10.10 field report item 3). The
    // wrappers are type-level only, so every engine unwraps them at every
    // position: the whole config, a variants/group value, and a leaf object.
    const wrapped: Array<[string, string]> = [
        [
            'satisfies on a variant group value',
            'import {szv} from "@csszyx/runtime"; export const t = szv({ variants: { c: { blue: { bg: "tag-blue" }, red: { bg: "tag-red" } } satisfies Record<string, object> } });',
        ],
        [
            'as on a variant group value',
            'import {szv} from "@csszyx/runtime"; export const t = szv({ variants: { c: { blue: { bg: "tag-blue" }, red: { bg: "tag-red" } } as Record<string, object> } });',
        ],
        [
            'satisfies on the whole config',
            'import {szv} from "@csszyx/runtime"; export const t = szv({ variants: { c: { blue: { bg: "tag-blue" }, red: { bg: "tag-red" } } } } satisfies object);',
        ],
        [
            'as on a leaf variant object',
            'import {szv} from "@csszyx/runtime"; export const t = szv({ variants: { c: { blue: ({ bg: "tag-blue" }) as object, red: { bg: "tag-red" } } } });',
        ],
        [
            'satisfies on a const-bound config',
            'import {szv} from "@csszyx/runtime"; const cfg = { variants: { c: { blue: { bg: "tag-blue" }, red: { bg: "tag-red" } } } } satisfies object; export const t = szv(cfg);',
        ],
    ];

    for (const [name, source] of wrapped) {
        it(`extracts through ${name} on every artifact`, () => {
            expect(agreedClasses(source, 'F.tsx')).toContain('bg-tag-blue');
        });
    }
});

describe('szr literal-arg extraction', () => {
    // A bare static `szr({...})` type-checks and resolves correctly at runtime,
    // but contributed nothing to the safelist — a silently dead class under
    // Tailwind `source(none)` (vui 0.10.10 field report item 4). Literal args
    // (and const-bound / TS-wrapped ones) now extract exactly like dynamic().
    const shapes: Array<[string, string, string[]]> = [
        [
            'bare literal',
            'import {szr} from "@csszyx/runtime"; export const c = szr({ tracking: "widest" });',
            ['tracking-widest'],
        ],
        [
            'const-bound object',
            'import {szr} from "@csszyx/runtime"; const obj = { leading: "loose" }; export const c = szr(obj);',
            ['leading-loose'],
        ],
        [
            'satisfies-wrapped literal',
            'import {szr} from "@csszyx/runtime"; export const c = szr({ indent: 8 } satisfies object);',
            ['indent-8'],
        ],
    ];

    for (const [name, source, expected] of shapes) {
        it(`extracts a ${name} on every artifact`, () => {
            expect(agreedClasses(source, 'F.tsx')).toEqual(expected);
        });
    }

    it('a runtime-dependent szr arg extracts nothing (no false candidates)', () => {
        const source =
            'import {szr} from "@csszyx/runtime"; export const f = (x) => szr({ p: x });';
        expect(agreedClasses(source, 'F.tsx')).toEqual([]);
    });
});
