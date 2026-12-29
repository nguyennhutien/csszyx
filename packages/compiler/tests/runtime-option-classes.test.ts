/**
 * A ternary holding a runtime value goes to one CSS variable. An option that
 * gives that variable no value (an object, or nothing at all) used to keep the
 * class that reads it, so choosing the option unset the property: `bg` lost
 * its background and `p` became 0, with no report.
 */
import { describe, expect, it, vi } from 'vitest';

import { __szColorVar } from '../src/color-var.js';
import { captureWarnings, ENGINES } from './engine-parity-harness.js';

const sourceOf = (expression: string) =>
    `export const A = ({ a, b, c, x, y }) => <div sz={${expression}} />;`;

const BLACK = "{ color: 'black', op: 50 }";

describe.each(ENGINES)('an option beside a runtime value (%s)', (_name, engine) => {
    const compile = (expression: string) =>
        captureWarnings(engine as never, sourceOf(expression), '/p/App.tsx');

    it.each([
        [
            'an object first',
            `{ bg: a ? ${BLACK} : x }`,
            'a ? "bg-black/50" : "bg-(--_sz-bg)"',
            ['bg-black/50', 'bg-(--_sz-bg)'],
        ],
        [
            'an object last',
            `{ bg: a ? x : ${BLACK} }`,
            'a ? "bg-(--_sz-bg)" : "bg-black/50"',
            ['bg-(--_sz-bg)', 'bg-black/50'],
        ],
        [
            'an object in a chain, beside a literal and nothing',
            `{ bg: a ? x : b ? ${BLACK} : c ? 'white' : undefined }`,
            'a ? "bg-(--_sz-bg)" : b ? "bg-black/50" : c ? "bg-(--_sz-bg)" : undefined',
            ['bg-(--_sz-bg)', 'bg-black/50'],
        ],
        [
            'an object under a variant',
            `{ hover: { bg: a ? ${BLACK} : x } }`,
            'a ? "hover:bg-black/50" : "hover:bg-(--_sz-hover-bg)"',
            ['hover:bg-black/50', 'hover:bg-(--_sz-hover-bg)'],
        ],
        [
            'an object beside other keys',
            `{ m: 1, color: a ? ${BLACK} : x, p: b ? 1 : 2 }`,
            '`m-1 ${a ? "text-black/50" : "text-(--_sz-color)"} ${b ? "p-1" : "p-2"}`',
            ['m-1', 'text-black/50', 'text-(--_sz-color)', 'p-1', 'p-2'],
        ],
    ])('writes the class of %s', (_shape, expression, emitted, classes) => {
        const run = compile(expression);

        expect(run.warnings).toEqual([]);
        expect(run.result.code).toContain(emitted);
        expect([...(run.result.classes ?? [])]).toEqual(expect.arrayContaining(classes));
    });

    it('reads the object of a local constant', () => {
        const run = captureWarnings(
            engine as never,
            `const DIM = ${BLACK} as const;\n${sourceOf('{ bg: a ? DIM : x }')}`,
            '/p/App.tsx',
        );

        expect(run.warnings).toEqual([]);
        expect(run.result.code).toContain('a ? "bg-black/50" : "bg-(--_sz-bg)"');
    });

    // The object has its class, so handing it to the helper as well would
    // report a style that is on the page as lost.
    it.each([
        ['first', `{ bg: a ? ${BLACK} : x }`, 'a ? undefined : x'],
        ['last', `{ bg: a ? x : (${BLACK}) }`, 'a ? x : undefined'],
        ['behind `&&`', `{ bg: a ? x : b && ${BLACK} }`, 'a ? x : b && undefined'],
        [
            'twice in a chain',
            `{ bg: a ? ${BLACK} : b ? x : c ? ${BLACK} : y }`,
            'a ? undefined : b ? x : c ? undefined : y',
        ],
    ])('keeps an object option out of the variable: %s', (_shape, expression, value) => {
        const { code } = compile(expression).result;
        expect(code).toContain(`__szColorVar(${value}, "bg")`);

        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        try {
            const read = new Function('a', 'b', 'c', 'x', 'y', `return ${value}`);
            for (const [a, b, c] of [
                [true, true, true],
                [false, true, true],
                [false, false, true],
                [false, false, false],
            ]) {
                __szColorVar(read(a, b, c, 'red-500', 'white'), 'bg');
            }
            expect(warn).not.toHaveBeenCalled();
        } finally {
            warn.mockRestore();
        }
    });

    // These helpers report an object, and its class has no rule here.
    it.each(['p', 'w', 'opacity'])('hands the object to the helper on `%s`', key => {
        const { code } = compile(`{ ${key}: a ? ${BLACK} : x }`).result;

        expect(code).toContain(`Var(a ? ${BLACK} : x, "${key}")`);
    });

    it('keeps an object option out of a variable written with no helper', () => {
        const { code, classes } = compile(`{ borderTColor: a ? ${BLACK} : x }`).result;

        expect(classes).toContain('border-t-black/50');
        expect(code).toContain('a ? undefined : x');
        expect(code).not.toContain('color:');
    });

    it('keeps an object option out of a variable set on the parent', () => {
        const option = `<i sz={{ bg: a ? ${BLACK} : x }} />`;
        const { code } = engine(`export const A = ({ a, x }) => <p>${option}${option}</p>;`, {
            filename: '/p/App.tsx',
            mangleVars: true,
        } as never);

        expect(code).toMatch(/<p style=\{\{"--\w+": __szColorVar\(a \? undefined : x, "bg"\)\}\}>/);
    });

    it.each([
        ['`&&`', 'a && 4', ['m-1', 'p-4']],
        ['a ternary', 'a ? 4 : 2', ['m-1', 'p-4', 'p-2']],
    ])(
        'leaves an array element to the runtime when a key beside %s has no class',
        (_shape, value, classes) => {
            const element = `{ textAlign: x, p: ${value} }`;
            const run = compile(`[{ m: 1 }, ${element}]`);

            expect(run.result.code).toContain(`_szPart(${element})`);
            expect([...(run.result.classes ?? [])]).toEqual(classes);
            expect((run.result.issues ?? []).map(issue => issue?.code)).toEqual(['fallback-nudge']);
        },
    );

    // The runtime writes the bare class when the value is `true`.
    it.each([
        ['truncate: a', ['m-1', 'truncate']],
        ['hover: { shadow: a }', ['hover:shadow', 'm-1']],
        ['truncate: a && b', ['m-1', 'truncate']],
        ["shadow: a ? 'md' : b", ['m-1', 'shadow', 'shadow-md']],
        ["shadow: a ? 'md' : undefined", ['m-1', 'shadow-md']],
        ["shadow: a && 'md'", ['m-1', 'shadow-md']],
    ])('collects the class of `%s` in an element left to the runtime', (member, classes) => {
        const run = compile(`[{ m: 1 }, { textAlign: x, ${member} }]`);

        expect([...(run.result.classes ?? [])].sort()).toEqual(classes);
    });

    it('checks the values of an object option', () => {
        const run = compile("{ bg: a ? { color: 'black', op: 150 } : x }");

        expect(run.warnings).toHaveLength(1);
        expect(run.warnings[0]).toContain('150');
    });

    it('keeps the variable alone when every option is a plain value', () => {
        const run = compile("{ bg: a ? 'white' : b ? x : y }");

        expect(run.warnings).toEqual([]);
        expect(run.result.code).toContain('className="bg-(--_sz-bg)"');
    });

    it.each([
        ['a runtime value', '{ p: a && x }', 'a ? "p-(--_sz-p)" : undefined', ['p-(--_sz-p)']],
        ['a literal', '{ p: a && 4 }', 'a ? "p-4" : undefined', ['p-4']],
        ['an object', `{ bg: a && ${BLACK} }`, 'a ? "bg-black/50" : undefined', ['bg-black/50']],
        [
            'the last option of a chain',
            '{ p: a ? 1 : b && x }',
            'a ? "p-(--_sz-p)" : b ? "p-(--_sz-p)" : undefined',
            ['p-(--_sz-p)'],
        ],
        [
            'a value under a variant',
            '{ hover: { bg: a && x } }',
            'a ? "hover:bg-(--_sz-hover-bg)" : undefined',
            ['hover:bg-(--_sz-hover-bg)'],
        ],
        ['two tests', '{ p: a && b && x }', 'a && b ? "p-(--_sz-p)" : undefined', ['p-(--_sz-p)']],
    ])('writes no class when `&&` gives nothing: %s', (_shape, expression, emitted, classes) => {
        const run = compile(expression);

        expect(run.warnings).toEqual([]);
        expect(run.result.code).toContain(emitted);
        expect([...(run.result.classes ?? [])]).toEqual(classes);
    });

    // Only `&&` leaves nothing behind: the left of `||` and `??` is a value.
    it.each(['a || x', 'a ?? x'])('keeps the variable alone for `%s`', value => {
        const run = compile(`{ p: ${value} }`);

        expect(run.warnings).toEqual([]);
        expect(run.result.code).toContain('className="p-(--_sz-p)"');
    });

    it('drops an opacity picked with `&&` to the runtime, colour and all', () => {
        expect(compile("{ bg: { color: 'black', op: a ? 5 : b && 10 } }").result.code).toContain(
            "_sz({ bg: { color: 'black', op: a ? 5 : b && 10 } })",
        );
    });

    it('reads a constant that holds nothing', () => {
        const run = captureWarnings(
            engine as never,
            `const NONE = undefined;\nconst OFF = NONE;\n${sourceOf('{ p: a ? OFF : x }')}`,
            '/p/App.tsx',
        );

        expect(run.warnings).toEqual([]);
        expect(run.result.code).toContain('a ? undefined : "p-(--_sz-p)"');
    });

    // The value has none yet where it reads itself. The walk through names
    // used to go round for ever on the first and overflow the stack on the
    // others.
    it.each([
        ['const D = D;', '{ bg: D }'],
        ['const D = { p: D };', 'D'],
        ['const M = { d: M.d };', '{ bg: a ? M.d : y }'],
        ['const M = { d: M.e, e: M.d };', '{ bg: a ? M.d : y }'],
        ['const D = a ? D : x;', '[{ p: 1 }, D]'],
        ['const D = `${D}`;', '{ bg: D }'],
    ])('leaves a constant that reads itself to the runtime: %s', (declared, expression) => {
        const source = `export const A = ({ a, x, y }) => { ${declared} return <div sz={${expression}} />; };`;

        expect(captureWarnings(engine as never, source, '/p/App.tsx').result.code).toContain(
            declared,
        );
    });

    it.each([
        ['beside a runtime value', '{ bg: a ? { color: x, op: 50 } : y }', ['{ color: x']],
        ['beside a literal', "{ bg: a ? 'white' : { color: x, op: 50 } }", ['{ color: x']],
        ['beside nothing', '{ bg: a ? { color: x, op: 50 } : undefined }', ['{ color: x']],
        [
            'beside another one',
            '{ bg: a ? { color: x, op: 50 } : { color: y, op: 20 } }',
            ['{ color: x', '{ color: y'],
        ],
        [
            'with a ternary inside',
            "{ bg: a ? { color: 'black', op: b ? 5 : 10 } : x }",
            ['{ color'],
        ],
    ])('reports an object it cannot read whole %s', (_shape, expression, at) => {
        const run = compile(expression);
        const source = sourceOf(expression);

        expect((run.result.issues ?? []).map(issue => [issue?.code, issue?.column])).toEqual(
            at.map(text => ['runtime-value', source.indexOf(text) + 1]),
        );
        expect(run.warnings[0]).toContain('literal or a local constant');
    });

    it.each([
        ['a constant', 'const D = { color: x, op: 50 };', 'D'],
        ['a constant naming another', 'const E = { color: x, op: 50 }, D = E;', 'D'],
        ['a member of a map', 'const M = { dim: { color: x, op: 50 } };', 'M.dim'],
    ])('reports an object it cannot read whole through %s', (_shape, declared, option) => {
        const source = `export const A = ({ a, x, y }) => { ${declared} return <div sz={{ bg: a ? ${option} : y }} />; };`;
        const run = captureWarnings(engine as never, source, '/p/App.tsx');

        expect((run.result.issues ?? []).map(issue => [issue?.code, issue?.column])).toEqual([
            ['runtime-value', source.indexOf(`${option} : y`) + 1],
        ]);
        expect(run.warnings[0]).toContain('literal or a local constant');
    });

    it('says nothing about a name that is no object', () => {
        const source =
            'export const A = ({ a, x, y }) => { const T = x; return <div sz={{ bg: a ? T : y }} />; };';

        expect(captureWarnings(engine as never, source, '/p/App.tsx').warnings).toEqual([]);
    });

    it.each([
        ['nothing', '{ p: a ? (b ? x : undefined) : y }', 'undefined'],
        ['nothing, where `&&` is an option', '{ p: a ? b && x : y }', 'b && x'],
        ['nothing, in a later option', '{ p: a ? x : b ? (c ? null : y) : 4 }', 'null'],
        ['an object', `{ bg: a ? (b ? ${BLACK} : x) : y }`, BLACK],
        [
            'nothing, past the ninth condition',
            `{ p: a ? x : ${'b ? 1 : '.repeat(9)}undefined }`,
            'undefined',
        ],
    ])('reports %s in a ternary it does not follow', (_shape, expression, at) => {
        const run = compile(expression);

        expect((run.result.issues ?? []).map(issue => [issue?.code, issue?.column])).toEqual([
            ['runtime-value', sourceOf(expression).indexOf(at) + 1],
        ]);
        expect(run.warnings[0]).toContain('!a ? 4 : b ? 2 : undefined');
    });

    it('compiles the form that report gives', () => {
        const run = compile('{ p: !a ? 4 : b ? 2 : undefined }');

        expect(run.result.code).toContain('<div className={!a ? "p-4" : b ? "p-2" : undefined} />');
        expect(run.warnings).toEqual([]);
    });

    it('compiles that form with runtime values', () => {
        const run = compile('{ p: !a ? y : b ? x : undefined }');

        expect(run.warnings).toEqual([]);
        expect(run.result.code).toContain('!a ? "p-(--_sz-p)" : b ? "p-(--_sz-p)" : undefined');
    });
});
