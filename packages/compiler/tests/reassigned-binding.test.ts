/**
 * A binding that is written to again is not a compile-time constant.
 *
 * The compiler folds a bound object into classes by reading its INITIALIZER.
 * That is sound only while the initializer is still the value at render time.
 * Reassign the binding and it is not: the emitted class describes the first
 * value while the runtime holds the second, so the element is styled wrong —
 * not unstyled, wrong. `szv` already refuses these (ADR 0005 added the guard
 * after finding the same unsoundness there); the general `sz` path did not.
 *
 * `let` itself stays supported. The question a fold may ask is whether the
 * binding is ever written to again, not which keyword declared it.
 */
import { describe, expect, it } from 'vitest';

import { captureWarnings, ENGINES, normalizeEmit } from './engine-parity-harness.js';

/**
 * Emitted className for one module, or undefined when none was emitted.
 *
 * @param source - Full module source to transform.
 * @param engine - One lane from the tri-engine table.
 * @returns The first emitted className value, or undefined on a fallback.
 */
function emittedClassName(source: string, engine: (typeof ENGINES)[number][1]): string | undefined {
    return captureWarnings(engine, source).className;
}

describe('a reassigned binding is not folded', () => {
    for (const [name, engine] of ENGINES) {
        it(`${name} leaves a reassigned let to the runtime`, () => {
            const tsx = 'let s = { p: 4 };\ns = { p: 8 };\nexport const A = () => <div sz={s} />;';
            // `p-4` is the value the binding no longer holds. Emitting it is the
            // defect; falling back is the fix, and the fallback is reported.
            expect(emittedClassName(tsx, engine)).toBeUndefined();
            expect(normalizeEmit(captureWarnings(engine, tsx).result.code ?? '')).toContain('_sz(');
        });

        it(`${name} leaves a reassigned spread source to the runtime`, () => {
            const tsx =
                'let base = { p: 4 };\nbase = { p: 8 };\nexport const A = () => <div sz={{ ...base }} />;';
            expect(emittedClassName(tsx, engine)).toBeUndefined();
        });

        it(`${name} still folds a let that is never written to again`, () => {
            // The existing contract, pinned so the guard cannot overreach into
            // "let is unsupported" — which is a different, larger claim.
            const tsx = 'let s = { p: 4 };\nexport const A = () => <div sz={s} />;';
            expect(emittedClassName(tsx, engine)).toBe('p-4');
        });

        it(`${name} still folds a const`, () => {
            const tsx = 'const s = { p: 4 };\nexport const A = () => <div sz={s} />;';
            expect(emittedClassName(tsx, engine)).toBe('p-4');
        });
    }
});

/**
 * Every write that replaces what a binding holds, not only `name = …`.
 *
 * A destructuring assignment, an update expression and a `for…of`/`for…in`
 * head all rebind the name; reading the `let` initializer after any of them
 * emits the class of a value the runtime has already replaced.
 */
const WRITES: ReadonlyArray<readonly [string, string]> = [
    ['an array destructuring assignment', '[s] = pick();'],
    ['an object destructuring assignment', '({ s } = pick());'],
    ['a renamed destructuring assignment', '({ t: s } = pick());'],
    ['a nested destructuring default', '[{ s = 1 }] = pick();'],
    ['an update expression', 's++;'],
    ['a for…of head', 'for (s of pick()) {}'],
    ['a for…in head', 'for (s in pick()) {}'],
    ['a logical assignment', 's ||= pick();'],
    ['a write through `as`', '(s as any) = pick();'],
    ['a write through `!`', 's! = pick();'],
    ['a write through `satisfies`', '(s satisfies object) = pick();'],
    ['a write through `as` in a destructuring', '[(s as any)] = pick();'],
    ['a write right after an inner block that binds the name', '{ let s = 1; }s = pick();'],
    ['a write right after a function whose parameter is the name', 'function f(s) {}s = pick();'],
];

describe('every write rebinds the name', () => {
    for (const [name, engine] of ENGINES) {
        for (const [shape, write] of WRITES) {
            it(`${name} leaves a let written through ${shape} to the runtime`, () => {
                const tsx = `let s = { p: 4 };\n${write}\nexport const A = () => <div sz={s} />;`;
                expect(emittedClassName(tsx, engine)).toBeUndefined();
            });
        }
    }
});

/**
 * A write rebinds the binding it reaches, not every binding of that name: a
 * `let` of the same name written in another function leaves this one holding
 * its initializer.
 */
describe('a write to another binding of the same name', () => {
    for (const [name, engine] of ENGINES) {
        it(`${name} still folds a let when a same-named local elsewhere is written`, () => {
            const tsx =
                'let s = { p: 4 };\nexport function h() { let s = 1; s = 2; return s; }\nexport const A = () => <div sz={s} />;';
            expect(emittedClassName(tsx, engine)).toBe('p-4');
        });

        it(`${name} still folds a let when a hoisted var of the same name is written first`, () => {
            const tsx =
                'let s = { p: 4 };\nexport function h() { s = 2; var s; return s; }\nexport const A = () => <div sz={s} />;';
            expect(emittedClassName(tsx, engine)).toBe('p-4');
        });

        it(`${name} leaves the let to the runtime when an inner function writes it`, () => {
            const tsx =
                'let s = { p: 4 };\nexport function h() { s = { p: 8 }; }\nexport const A = () => <div sz={s} />;';
            expect(emittedClassName(tsx, engine)).toBeUndefined();
        });
    }
});
