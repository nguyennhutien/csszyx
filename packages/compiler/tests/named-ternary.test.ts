/**
 * A ternary of styles kept under a name: `const s = on ? { … } : { … }`.
 *
 * `sz={s}` compiles to a ternary of class strings by writing the test again at
 * the attribute. That is the style the source gives only when the test has the
 * same value there. The test ran once, where the name is declared; a call run
 * again can answer otherwise, a member can have changed, and a name can be
 * written to or mean another binding. Those keep the name, `_sz(s)`.
 */
import { describe, expect, it } from 'vitest';

import { ENGINES } from './engine-parity-harness.js';

/**
 * What the `sz` of one component compiles to.
 *
 * @param engine - Engine entry under test.
 * @param source - The source of the component, whose `sz` element is `<i>`.
 * @returns The expression in `className`, and the classes collected.
 */
function compiled(engine: (typeof ENGINES)[number][1], source: string): [string, string[]] {
    const result = engine(source, { filename: '/p/a.tsx', rootDir: '/p' });
    expect(result.issues ?? []).toEqual([]);
    const className = /<i className=\{(.*?)\}\s*\/?>/.exec(result.code ?? '')?.[1] ?? '';
    return [className, [...(result.classes ?? [])]];
}

const STYLE = '{ m: 1 } : { m: 2 }';

describe.each(ENGINES)('a named ternary of styles (%s)', (_name, engine) => {
    it.each([
        ['a prop', `({ on }) => { const s = on ? ${STYLE}; return <i sz={s} />; }`, 'on'],
        [
            'an operator on a prop and a const',
            `({ kind }) => { const off = false; const s = kind === 'a' && !off ? ${STYLE}; return <i sz={s} />; }`,
            "kind === 'a' && !off",
        ],
        [
            'a comparison in parentheses, with a type',
            `({ n }) => { const s = ((n as number) > 0) ? ${STYLE}; return <i sz={s} />; }`,
            '(n as number) > 0',
        ],
        [
            'a check for undefined',
            `({ x }) => { const s = typeof x !== 'string' || x === undefined ? ${STYLE}; return <i sz={s} />; }`,
            "typeof x !== 'string' || x === undefined",
        ],
        [
            'the same binding inside a callback',
            `({ on, rows }) => { const s = on ? ${STYLE}; return rows.map(row => <i sz={s} />); }`,
            'on',
        ],
        [
            'a name another component writes to',
            `({ on }) => { const s = on ? ${STYLE}; return <i sz={s} />; };\nexport const B = ({ on }) => { on = !on; return on; }`,
            'on',
        ],
    ])('compiles when the test reads %s', (_case, component, test) => {
        const [className, classes] = compiled(engine, `export const A = ${component};`);

        expect(className.replace(/^\((.*)\)( \?.*)$/, '$1$2')).toBe(`${test} ? "m-1" : "m-2"`);
        expect(classes).toEqual(['m-1', 'm-2']);
    });

    it.each([
        [
            'calls a function',
            `() => { const s = next() ? ${STYLE}; return <><i sz={s} /><b sz={s} /></>; }`,
        ],
        [
            'reads a member',
            `({ ref }) => { const s = ref.current ? ${STYLE}; return <i sz={s} />; }`,
        ],
        [
            'reads a member by key',
            `({ ref, k }) => { const s = ref[k] ? ${STYLE}; return <i sz={s} />; }`,
        ],
        [
            'asks whether an object has a member',
            `({ props }) => { const s = 'on' in props ? ${STYLE}; return <i sz={s} />; }`,
        ],
        [
            'reads a name written to later',
            `() => { let on = true; const s = on ? ${STYLE}; on = false; return <i sz={s} />; }`,
        ],
        [
            'reads a parameter written to later',
            `({ on }) => { const s = on ? ${STYLE}; on = !on; return <i sz={s} />; }`,
        ],
        [
            'reads a name another binding has where it is used',
            `({ on, rows }) => { const s = on ? ${STYLE}; return rows.map(on => <i sz={s} />); }`,
        ],
        [
            'reads a `var`, which a loop shares between its turns',
            `({ rows }) => { const out = []; for (var on of rows) { const s = on ? ${STYLE}; out.push(() => <i sz={s} />); } return out; }`,
        ],
        [
            'reads a name this file does not declare',
            `() => { const s = on ? ${STYLE}; return <i sz={s} />; }`,
        ],
        [
            'is not all safe',
            `({ on }) => { const s = on && next() ? ${STYLE}; return <i sz={s} />; }`,
        ],
        [
            'writes as it reads',
            `() => { let n = 0; const s = n++ ? ${STYLE}; return <i sz={s} />; }`,
        ],
    ])('keeps the name when the test %s', (_case, component) => {
        const [className, classes] = compiled(engine, `export const A = ${component};`);

        expect(className).toBe('_sz(s)');
        expect(classes).toEqual(['m-1', 'm-2']);
    });

    it('keeps the name when a later test of the chain is not safe', () => {
        const chain = '{ m: 1 } : next() ? { m: 2 } : { m: 3 }';
        const [className, classes] = compiled(
            engine,
            `export const A = ({ on }) => { const s = on ? ${chain}; return <i sz={s} />; };`,
        );

        expect(className).toBe('_sz(s)');
        expect(classes).toEqual(['m-1', 'm-2', 'm-3']);
    });

    it('keeps a name that can be written to', () => {
        const [className] = compiled(
            engine,
            `export const A = ({ rows }) => { const out = []; for (const on of rows) { var s = on ? ${STYLE}; out.push(() => <i sz={s} />); } return out; };`,
        );

        expect(className).toBe('_sz(s)');
    });

    it('compiles any test written in the attribute itself', () => {
        const [className] = compiled(
            engine,
            `export const A = ({ ref }) => <i sz={next(ref.current) ? ${STYLE}} />;`,
        );

        expect(className).toBe('next(ref.current) ? "m-1" : "m-2"');
    });
});
