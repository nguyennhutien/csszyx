/**
 * A conditional whose else-branch is another conditional.
 *
 * `a ? X : Y` compiled; `a ? X : b ? Y : Z` fell back to the `_sz()` runtime,
 * because the IR modelled a conditional as one test with two flat class lists
 * and a chain needs exactly one of THREE branches to win. The classes were still
 * safelisted, so nothing was missing from the CSS — the cost was a runtime helper
 * call on an attribute the compiler had, in fact, read completely.
 *
 * A chain is a choice, not a join. Two independent conditionals in one object
 * both contribute; a chain contributes exactly one branch, and the tests after
 * the first must only be evaluated when every test before them was falsy. The
 * emitted form keeps JavaScript's own short-circuit rather than reconstructing
 * it: `a ? "X" : b ? "Y" : "Z"`.
 */
import { describe, expect, it } from 'vitest';

import { captureWarnings, ENGINES } from './engine-parity-harness.js';

/**
 * Compile one sz expression on one engine.
 *
 * @param engine - Engine entry under test.
 * @param expression - The sz attribute value, without the braces.
 * @returns The captured run.
 */
function compile(
    engine: (source: string, options?: { filename?: string }) => unknown,
    expression: string,
) {
    return captureWarnings(
        engine as never,
        `export const A = ({ a, b, c }) => <div sz={${expression}} />;`,
        '/p/App.tsx',
    );
}

describe.each(ENGINES)('a chained conditional (%s)', (_name, engine) => {
    it('compiles instead of falling back', () => {
        const run = compile(engine, 'a ? { p: 1 } : b ? { p: 2 } : { p: 3 }');

        expect(run.warnings).toEqual([]);
        expect(run.result.code).not.toContain('_sz(');
    });

    it('emits the chain, so exactly one branch can win', () => {
        const run = compile(engine, 'a ? { p: 1 } : b ? { p: 2 } : { p: 3 }');

        expect(run.result.code).toContain('a ? "p-1" : b ? "p-2" : "p-3"');
    });

    it('keeps every branch in the safelist', () => {
        const run = compile(engine, 'a ? { p: 1 } : b ? { p: 2 } : { p: 3 }');

        expect([...(run.result.classes ?? [])]).toEqual(['p-1', 'p-2', 'p-3']);
    });

    it('folds a chain three deep', () => {
        const run = compile(engine, 'a ? { p: 1 } : b ? { p: 2 } : c ? { p: 3 } : { p: 4 }');

        expect(run.warnings).toEqual([]);
        expect([...(run.result.classes ?? [])]).toEqual(['p-1', 'p-2', 'p-3', 'p-4']);
    });

    it('treats a nothing tail like the empty style', () => {
        // `undefined` and `{}` both lower to no classes, which is what the
        // two-branch form already established.
        for (const tail of ['undefined', '{}']) {
            const run = compile(engine, `a ? { p: 1 } : b ? { p: 2 } : ${tail}`);
            expect(run.warnings, tail).toEqual([]);
            expect([...(run.result.classes ?? [])], tail).toEqual(['p-1', 'p-2']);
        }
    });

    it('lowers multi-key branches whole', () => {
        const run = compile(
            engine,
            "a ? { p: 1, bg: 'red-500' } : b ? { m: 2 } : { rounded: 'lg' }",
        );

        expect([...(run.result.classes ?? [])]).toEqual(['p-1', 'bg-red-500', 'm-2', 'rounded-lg']);
    });
});

describe.each(ENGINES)('what the chain must not change (%s)', (_name, engine) => {
    it('leaves the two-branch form byte-identical', () => {
        const run = compile(engine, 'a ? { p: 1 } : { p: 2 }');

        expect(run.result.code).toContain('a ? "p-1" : "p-2"');
    });

    it('leaves two independent conditionals joined, not chained', () => {
        // The distinction this suite exists for: these both contribute, and
        // folding them into a choice would drop one.
        const run = compile(engine, '{ p: a ? 1 : 2, m: b ? 3 : 4 }');
        const classes = [...(run.result.classes ?? [])];

        expect(classes).toContain('p-1');
        expect(classes).toContain('m-3');
    });

    it('still falls back when a branch is unreadable', () => {
        const run = compile(engine, 'a ? { p: 1 } : b ? someUnknownThing : { p: 3 }');

        expect(run.warnings.length).toBeGreaterThan(0);
    });
});

describe.each(ENGINES)('a chain as the value of a property (%s)', (_name, engine) => {
    it.each([
        [
            'three options',
            "{ position: a ? 'relative' : b ? 'sticky' : 'static' }",
            'className={a ? "relative" : b ? "sticky" : "static"}',
            ['relative', 'sticky', 'static'],
        ],
        [
            'four options',
            '{ p: a ? 1 : b ? 2 : c ? 3 : 4 }',
            'className={a ? "p-1" : b ? "p-2" : c ? "p-3" : "p-4"}',
            ['p-1', 'p-2', 'p-3', 'p-4'],
        ],
        [
            'a colour',
            "{ color: a ? 'red-500' : b ? 'blue-500' : 'black' }",
            'className={a ? "text-red-500" : b ? "text-blue-500" : "text-black"}',
            ['text-red-500', 'text-blue-500', 'text-black'],
        ],
        [
            'a parenthesised tail',
            "{ position: a ? 'relative' : (b ? 'sticky' : 'static') }",
            'className={a ? "relative" : b ? "sticky" : "static"}',
            ['relative', 'sticky', 'static'],
        ],
        [
            'a parenthesised ternary',
            "{ position: (a ? 'relative' : 'static') }",
            'className={a ? "relative" : "static"}',
            ['relative', 'static'],
        ],
        [
            'nothing as the tail',
            "{ position: a ? 'relative' : b ? 'sticky' : undefined }",
            'className={a ? "relative" : b ? "sticky" : undefined}',
            ['relative', 'sticky'],
        ],
        [
            'nothing as the first option',
            "{ position: a ? undefined : b ? 'sticky' : 'static' }",
            'className={a ? undefined : b ? "sticky" : "static"}',
            ['sticky', 'static'],
        ],
        [
            'nothing in the middle',
            "{ position: a ? 'relative' : b ? null : c ? 'fixed' : 'static' }",
            'className={a ? "relative" : b ? undefined : c ? "fixed" : "static"}',
            ['relative', 'fixed', 'static'],
        ],
        [
            'inside a variant and beside a static key',
            '{ m: 2, hover: { p: a ? 1 : b ? 2 : 4 } }',
            'className={`m-2 ${a ? "hover:p-1" : b ? "hover:p-2" : "hover:p-4"}`}',
            ['m-2', 'hover:p-1', 'hover:p-2', 'hover:p-4'],
        ],
        [
            'objects under a variant',
            '{ hover: a ? { p: 1 } : b ? { p: 2 } : { p: 3 } }',
            'className={a ? "hover:p-1" : b ? "hover:p-2" : "hover:p-3"}',
            ['hover:p-1', 'hover:p-2', 'hover:p-3'],
        ],
        [
            'objects in a spread',
            '{ ...(a ? { p: 1 } : b ? { p: 2 } : { p: 3 }), m: 1 }',
            'className={a ? "p-1 m-1" : b ? "p-2 m-1" : "p-3 m-1"}',
            ['p-1', 'm-1', 'p-2', 'p-3'],
        ],
        [
            'the opacity of a colour object',
            "{ bg: { color: 'black', op: a ? 30 : b ? 50 : 100 } }",
            'className={a ? "bg-black/30" : b ? "bg-black/50" : "bg-black/100"}',
            ['bg-black/30', 'bg-black/50', 'bg-black/100'],
        ],
        [
            'the colour of a colour object',
            "{ bg: { color: a ? 'black' : b ? 'white' : 'red-500', op: 50 } }",
            'className={a ? "bg-black/50" : b ? "bg-white/50" : "bg-red-500/50"}',
            ['bg-black/50', 'bg-white/50', 'bg-red-500/50'],
        ],
        [
            'an element of an sz array',
            '[{ m: 1 }, a ? { p: 1 } : b ? { p: 2 } : { p: 3 }]',
            '_szcn("m-1", a ? "p-1" : b ? "p-2" : "p-3")',
            ['m-1', 'p-1', 'p-2', 'p-3'],
        ],
        [
            'a value inside an element of an sz array',
            '[{ m: 1 }, { p: a ? 1 : b ? 2 : 3 }]',
            '_szcn("m-1", a ? "p-1" : b ? "p-2" : "p-3")',
            ['m-1', 'p-1', 'p-2', 'p-3'],
        ],
    ])('compiles %s to one class expression', (_shape, expression, emitted, classes) => {
        const run = compile(engine, expression);

        expect(run.warnings).toEqual([]);
        expect(run.result.code).toContain(emitted);
        expect([...(run.result.classes ?? [])]).toEqual(classes);
    });

    it('reads local constants and members of a local map in every option', () => {
        const run = captureWarnings(
            engine as never,
            "const POS = { up: 'relative' } as const;\nconst LAST = 'static';\n" +
                "export const A = ({ a, b }) => <div sz={{ position: a ? POS.up : b ? 'sticky' : LAST }} />;",
            '/p/App.tsx',
        );

        expect(run.warnings).toEqual([]);
        expect(run.result.code).toContain('a ? "relative" : b ? "sticky" : "static"');
    });

    it('writes each condition once, in source order', () => {
        const run = captureWarnings(
            engine as never,
            "import { isUp } from './up';\n" +
                'export const A = ({ id }) => <div sz={{ p: isUp() ? 1 : isUp(id) && !id ? 2 : 3 }} />;',
            '/p/App.tsx',
        );

        expect(run.result.code).toContain('isUp() ? "p-1" : isUp(id) && !id ? "p-2" : "p-3"');
        expect(run.result.code).not.toContain('style=');
    });

    it('reports an unknown value at the option that holds it', () => {
        const expression = "{ touch: a ? 'pan-q' : b ? 'pan-z' : 'auto' }";
        const run = compile(engine, expression);
        const source = `export const A = ({ a, b, c }) => <div sz={${expression}} />;`;
        const places = (run.result.issues ?? []).map(issue => issue?.column);

        expect(places).toContain(source.indexOf("'pan-q'") + 1);
        expect(places).toContain(source.indexOf("'pan-z'") + 1);
    });

    it('leaves a chain past the bound to the lane it had', () => {
        // A head, eight arms and a tail are ten options; an eleventh is one too many.
        const chain = (options: number) =>
            Array.from({ length: options - 1 }, (_, i) => `c === ${i} ? ${i} : `).join('') +
            (options - 1);

        expect(compile(engine, `{ p: ${chain(10)} }`).result.code).toContain(
            'c === 8 ? "p-8" : "p-9"',
        );
        expect(compile(engine, `{ p: ${chain(11)} }`).result.code).toContain('p-(--_sz-p)');
    });

    it('keeps the variable of a chain with a runtime option', () => {
        const run = compile(engine, '{ p: a ? 1 : b ? 2 : c }');

        expect(run.result.code).toContain('__szSpacingVar(a ? 1 : b ? 2 : c, "p")');
        expect([...(run.result.classes ?? [])]).toEqual(['p-(--_sz-p)']);
    });

    it.each([
        "a ? (b ? 'relative' : 'sticky') : 'static'",
        'a ? undefined : b ? c : 1',
        'a ? c : undefined',
        "(a && 'relative') || 'static'",
    ])('reports `position: %s` and writes no class for it', value => {
        const run = compile(engine, `{ position: ${value} }`);

        expect(run.warnings.join('\n')).toContain('runtime-value');
        expect(run.warnings.join('\n')).toContain('ternary');
        expect([...(run.result.classes ?? [])]).toEqual([]);
    });

    it('collects every option when the object around the chain stays at runtime', () => {
        for (const expression of [
            '[{ m: 1 }, c && { p: a ? 1 : b ? 2 : 3 }]',
            'c ? { p: a ? 1 : b ? 2 : 3 } : { m: 1 }',
            'c ? { p: a ? (b ? 1 : 2) : 3 } : { m: 1 }',
        ]) {
            const run = compile(engine, expression);
            const classes = [...(run.result.classes ?? [])];
            expect(classes, expression).toEqual(
                expect.arrayContaining(['m-1', 'p-1', 'p-2', 'p-3']),
            );
        }
    });

    it.each([
        ['{ p: 4, ...(a ? { p: 1 } : { m: 2 }) }', 'a ? "p-1" : "p-4 m-2"'],
        [
            '{ p: 4, ...(a ? { p: 1 } : b ? { p: 2 } : { m: 3 }) }',
            'a ? "p-1" : b ? "p-2" : "p-4 m-3"',
        ],
        ['{ ...(a ? { p: 8 } : { m: 2 }), p: 4 }', 'a ? "p-4" : "m-2 p-4"'],
        ['{ m: 1, ...(a ? { p: 1 } : {}), p: 3 }', 'a ? "m-1 p-3" : "m-1 p-3"'],
        [
            '{ hover: { p: 4, m: 1 }, ...(a ? { hover: { p: 1 } } : {}) }',
            'a ? "hover:p-1" : "hover:p-4 hover:m-1"',
        ],
    ])('lets the last key win around a conditional spread: %s', (expression, expected) => {
        const run = compile(engine, expression);

        expect(run.warnings).toEqual([]);
        expect(run.result.code).toContain(`className={${expected}}`);
    });

    it('names a key no table knows once for the whole chain', () => {
        const run = compile(engine, "{ positon: a ? 'fixed' : b ? 'sticky' : 'static' }");

        expect(run.warnings).toHaveLength(1);
        expect(run.warnings[0]).toContain('positon');
    });

    it('names each branch of a colour object whose `op` is no percent', () => {
        const run = compile(engine, "{ bg: { color: 'black', op: a ? 0.5 : b ? 150 : 100 } }");

        expect(run.warnings).toHaveLength(2);
        expect(run.warnings[0]).toContain('0.5');
        expect(run.warnings[1]).toContain('150');
    });

    it.each([
        ['{ p: a ? x : b ? y : undefined }', 'a ? "p-(--_sz-p)" : b ? "p-(--_sz-p)" : undefined'],
        ['{ p: a ? undefined : b ? 4 : y }', 'a ? undefined : b ? "p-(--_sz-p)" : "p-(--_sz-p)"'],
        [
            "{ bg: a ? undefined : b ? { color: 'black', op: x } : y }",
            'a ? undefined : b ? "bg-(--_sz-bg)" : "bg-(--_sz-bg)"',
        ],
    ])('writes no class for the absent option of a runtime chain: %s', (expression, expected) => {
        const run = compile(engine, expression);

        expect(run.result.code).toContain(`className={${expected}}`);
    });

    it('writes no class for an absent first option of a chain past the bound', () => {
        const run = compile(engine, `{ p: a ? undefined : ${'b ? 1 : '.repeat(11)}x }`);

        expect(run.result.code).toContain('className={a ? undefined : b ? "p-(--_sz-p)"');
        expect(run.result.code).toContain('"p-(--_sz-p)"} style=');
    });

    it('names each colour of a chain that carries a slash opacity', () => {
        const run = compile(
            engine,
            "{ bg: { op: 50, color: a ? 'black/20' : b ? 'white/30' : 'red-500' } }",
        );

        expect(run.warnings).toHaveLength(2);
    });

    it('names a slash opacity in each object option of a chain', () => {
        const run = compile(
            engine,
            "{ bg: a ? { color: 'black/20', op: 50 } : b ? { color: 'white/30', op: 60 } : 'white' }",
        );

        expect(run.warnings).toHaveLength(2);
    });

    it('names a slash opacity beside a conditional `op` once', () => {
        const run = compile(engine, "{ bg: { color: 'black/20', op: a ? 50 : b ? 60 : 70 } }");

        expect(run.warnings).toHaveLength(1);
    });

    // The runtime writes `p-7` when the value gives 7, so its CSS has to exist.
    it.each([
        ['c && 7', ['p-7']],
        ['x ?? 7', ['p-7']],
        ['x || 7', ['p-7']],
        ['c ? b && 7 : x || 8', ['p-7', 'p-8']],
        // The left side of `&&` is a test: when it is what comes back, it is
        // falsy and names no class.
        ['3 && 7', ['p-7']],
    ])('collects the literals of `p: %s` left to the runtime', (value, classes) => {
        const run = compile(engine, `[{ m: 1 }, { p: ${value}, gap: x }]`);

        expect(run.result.code).toContain('_szPart(');
        expect([...(run.result.classes ?? [])]).toEqual(['m-1', ...classes]);
    });

    // Each is left to the runtime, which writes the class of any side.
    it.each([
        ['(a && { p: 1 }) || { p: 2 }', ['p-1', 'p-2']],
        ['(a ? { p: 1 } : null) ?? { p: 2 }', ['p-1', 'p-2']],
        ['((a && { p: 1 }) || (b ? { p: 2 } : { p: 3 }))', ['p-1', 'p-2', 'p-3']],
        ['[{ m: 1 }, [a ? { p: 1 } : { p: 2 }]]', ['m-1', 'p-1', 'p-2']],
        [
            'c ? [a ? { p: 1 } : { p: 2 }, (b && { m: 3 }) || { m: 4 }, a && { gap: 1 }] : x',
            ['p-1', 'p-2', 'm-3', 'm-4', 'gap-1'],
        ],
        ['c ? [M.one, ONE, a && M.two] : x', ['p-7', 'p-8', 'p-9']],
    ])('collects every style of `sz={%s}`', (value, classes) => {
        const source = `const M = { one: { p: 7 }, two: { p: 9 } }, ONE = { p: 8 };\nexport const A = ({ a, b, c, x }) => <div sz={${value}} />;`;
        const run = captureWarnings(engine as never, source, '/p/App.tsx');

        expect([...new Set(run.result.classes ?? [])]).toEqual([...new Set(classes)]);
    });

    // Each constant names the one above twice, so a walk that follows a name
    // every time it is met does twice the work per line. A test cannot stop a
    // walk that is still running, so the chain is short enough to end: 2^22
    // visits take seconds, and one visit per line takes about a millisecond.
    it.each([
        ['an array', (name: string) => `[${name}, ${name}]`],
        ['a ternary', (name: string) => `a ? ${name} : ${name}`],
        ['`||`', (name: string) => `(a && ${name}) || ${name}`],
    ])(
        'follows a constant once, however often %s names it',
        (_shape, twice) => {
            const lines = ['const v0 = { p: 1 };'];
            for (let i = 1; i <= 22; i++) {
                const value = twice(`v${i - 1}`);
                lines.push(`const v${i} = ${value};`);
            }
            const source = `${lines.join('\n')}\nexport const A = ({ a, x }) => <div sz={a ? { hover: a ? v22 : x, ...v22 } : x} />;`;
            const start = performance.now();
            const run = captureWarnings(engine as never, source, '/p/App.tsx');

            expect(performance.now() - start).toBeLessThan(500);
            expect([...new Set(run.result.classes ?? [])]).toContain('p-1');
        },
        60_000,
    );

    it('compiles a style behind `&&` as the last option of a chain', () => {
        const run = compile(engine, 'a ? { p: 1 } : b && { p: 2 }');

        expect(run.result.code).toContain('className={a ? "p-1" : b ? "p-2" : undefined}');
        expect(run.warnings).toEqual([]);
    });

    it('collects a style on each side of `||` left to the runtime', () => {
        const run = compile(engine, '[{ m: 1 }, (c && { p: 2 }) || { p: 4, gap: x }]');

        expect([...(run.result.classes ?? [])]).toEqual(['m-1', 'p-2', 'p-4']);
    });

    it('collects an object behind `&&` left to the runtime whole', () => {
        const run = compile(engine, "[{ m: 1 }, { bg: c && { color: 'black', op: 50 }, gap: x }]");

        expect([...(run.result.classes ?? [])]).toEqual(['m-1', 'bg-black/50']);
    });

    it('collects an object option left to the runtime at its key', () => {
        const run = compile(
            engine,
            "[{ m: 1 }, c && { bg: a ? { color: 'black', op: b ? 50 : 20 } : 'white' }]",
        );

        expect([...(run.result.classes ?? [])]).toEqual([
            'm-1',
            'bg-black/50',
            'bg-black/20',
            'bg-white',
        ]);
    });

    it('collects an object option left to the runtime under its variant', () => {
        const run = compile(engine, '[{ m: 1 }, c && { hover: a ? { p: 1 } : { p: b ? 2 : 3 } }]');

        expect([...(run.result.classes ?? [])]).toEqual([
            'm-1',
            'hover:p-1',
            'hover:p-2',
            'hover:p-3',
        ]);
    });

    it('collects every option left to the runtime, whatever an earlier one holds', () => {
        const chain = (values: string[]) => values.map(v => `b ? ${v} : `).join('');
        const colors = ['red', 'blue', 'green', 'pink', 'lime', 'teal', 'cyan', 'sky'].map(
            name => `'${name}-500'`,
        );
        const color = `${chain(colors)}'black'`;
        const op = `${chain(['10', '20', '30', '40', '50', '60', '70', '80'])}90`;
        const long = Array.from({ length: 70 }, (_, index) => `${index + 1}`);

        const wide = compile(
            engine,
            `[{ m: 1 }, c && { bg: a ? { color: ${color}, op: ${op} } : 'yellow-500' }]`,
        );
        const deep = compile(engine, `[{ m: 1 }, c && { p: ${chain(long)}99 }]`);

        expect([...(wide.result.classes ?? [])]).toContain('bg-yellow-500');
        expect([...(deep.result.classes ?? [])]).toHaveLength(72);
    });
});
