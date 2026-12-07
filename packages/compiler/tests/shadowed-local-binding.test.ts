/**
 * A same-file object is folded only where its binding is the one in scope.
 *
 * The scope tracker records `const`/`let`/`var` declarators with an
 * initializer. A parameter, a catch clause, a destructured name or a function
 * of the same name declared closer to the read shadows that declarator, and
 * the element then receives whatever the inner binding holds. Folding the
 * outer initializer there emits the classes of a value the element never
 * receives: wrong output, not missing output.
 */
import { describe, expect, it } from 'vitest';

import { captureWarnings, ENGINES } from './engine-parity-harness.js';

/** Bodies after `const card = { m: 2 };`, each reading a `card` the outer one does not stand for. */
const SHADOWED: ReadonlyArray<readonly [string, string]> = [
    ['a destructured parameter', 'export const A = ({ card }) => <div sz={card} />;'],
    ['a plain parameter', 'export function A(card) { return <div sz={card} />; }'],
    ['a parameter, spread', 'export const A = ({ card }) => <div sz={{ ...card, p: 1 }} />;'],
    ['a parameter, array element', 'export const A = ({ card }) => <div sz={[card, { p: 1 }]} />;'],
    [
        'a parameter, ternary branch',
        'export const A = ({ card, x }) => <div sz={x ? card : { p: 1 }} />;',
    ],
    ['a parameter, property value', 'export const A = ({ card }) => <div sz={{ hover: card }} />;'],
    [
        'a catch parameter',
        'export function A() { try { return null; } catch (card) { return <div sz={card} />; } }',
    ],
    [
        'a destructured const in an inner block',
        'export function A(props) { { const { card } = props; return <div sz={card} />; } }',
    ],
    [
        'a for…of binding',
        'export function A(xs) { const out = []; for (const card of xs) out.push(<div sz={card} />); return out; }',
    ],
    [
        'a function of the same name',
        'export function A() { function card() {} return <div sz={card} />; }',
    ],
];

/**
 * Blocks with a scope of their own that are not block statements: a
 * declaration in one is not visible after it, so the read there is the outer
 * binding, never the inner initializer.
 */
const INNER_ONLY: ReadonlyArray<readonly [string, string]> = [
    [
        'a switch case',
        'export function A(k) { switch (k) { case 1: const card = { p: 1 }; use(card); break; } return <div sz={card} />; }',
    ],
    [
        'a namespace',
        'namespace N { const card = { p: 1 }; use(card); }\nexport function A() { return <div sz={card} />; }',
    ],
    [
        'a class static block',
        'export function A() { class X { static { const card = { p: 1 }; use(card); } } return <div sz={card} />; }',
    ],
];

/** Bodies where the outer `card` is the binding the read sees. */
const VISIBLE: ReadonlyArray<readonly [string, string]> = [
    [
        'a sibling function parameter',
        'export const B = ({ card }) => card;\nexport const A = () => <div sz={card} />;',
    ],
    [
        'a callback parameter in the same function',
        'export const A = ({ xs }) => { xs.map((card) => card); return <div sz={card} />; };',
    ],
    [
        'a block-scoped binding the read is outside of',
        'export function A({ x }) { if (x) { const { card } = x; use(card); } return <div sz={card} />; }',
    ],
    ['a type parameter of the function', 'export function A<card>() { return <div sz={card} />; }'],
    ['a type parameter of an arrow', 'export const A = <card,>() => <div sz={card} />;'],
    ['a type parameter of a class', 'export class K<card> { r() { return <div sz={card} />; } }'],
    ['a type parameter of a method', 'export class K { r<card>() { return <div sz={card} />; } }'],
];

describe('an outer object shadowed by a closer binding', () => {
    for (const [name, engine] of ENGINES) {
        for (const [shape, body] of SHADOWED) {
            it(`${name} does not fold the outer object through ${shape}`, () => {
                const run = captureWarnings(engine, `const card = { m: 2 };\n${body}`);
                expect([...(run.result.classes ?? [])]).not.toContain('m-2');
                expect(run.result.code ?? '').not.toContain('m-2');
            });
        }
        for (const [shape, body] of INNER_ONLY) {
            it(`${name} reads the outer object past ${shape}`, () => {
                const run = captureWarnings(engine, `const card = { m: 2 };\n${body}`);
                expect(run.className).toBe('m-2');
                expect(run.result.code ?? '').not.toContain('p-1');
            });
        }
        for (const [shape, body] of VISIBLE) {
            it(`${name} still folds the outer object beside ${shape}`, () => {
                const run = captureWarnings(engine, `const card = { m: 2 };\n${body}`);
                expect(run.className).toBe('m-2');
            });
        }
    }
});
