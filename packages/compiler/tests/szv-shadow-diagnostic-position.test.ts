/**
 * Where a szv config points when two of its branches fuse into one class.
 *
 * The precompiled table stores one class string per branch and a selection
 * CONCATENATES them, while the runtime merges the objects first. So a config
 * whose branches set one property gets no table, and the call stays `szr(…)`.
 * Two cases come out of that merge:
 *
 * - The later value replaces the earlier: `color: 'main'` then `color: 'sub'`
 *   writes `text-sub`, a class the build collected. Nothing is lost, so nothing
 *   is reported.
 * - The two fuse: `bg: { color, op }` then `bg: { color }` writes a class
 *   neither branch holds, which has no CSS. That is reported, and the position
 *   is what the author fixes. A base conflict names the base property: one
 *   position, one fix, however many variants meet it. Two dimensions have no
 *   shared cause, so the second in declaration order is named, down to the
 *   property.
 */
import { describe, expect, it } from 'vitest';

import { ENGINES } from './engine-parity-harness.js';

const IMPORT = "import { szv, szr } from '@csszyx/runtime';\n";

type Engine = (
    source: string,
    options?: { filename?: string },
) => { code?: string; diagnostics?: string[] };

/**
 * Compile one config behind an `szr` call.
 *
 * @param engine - Engine entry under test.
 * @param config - The szv config source, without the surrounding call.
 * @returns Whether the call reads a table, and the paths the report names.
 */
function compiled(engine: Engine, config: string): { table: boolean; at: string[] } {
    const source = `${IMPORT}const t = szv(${config});\nexport const a = szr(t({}));`;
    const { code = '', diagnostics = [] } = engine(source, { filename: '/p/t.tsx' });
    return {
        table: !code.includes('szr(t('),
        at: diagnostics.map(
            message => /config fails at `([^`]+)`/.exec(String(message))?.[1] ?? String(message),
        ),
    };
}

describe.each(ENGINES)('branches that fuse into one class (%s)', (_name, engine) => {
    it.each([
        [
            'a variant that changes one member of a base object',
            "{ base: { bg: { color: 'red-500', op: 50 } }, variants: { c: { b: { bg: { color: 'blue-500' } } } } }",
            'base.bg',
        ],
        [
            'the same base property met by two variants',
            "{ base: { bg: { color: 'red-500', op: 50 } }, variants: " +
                "{ c: { b: { bg: { color: 'blue-500' } } }, d: { g: { bg: { color: 'green-500' } } } } }",
            'base.bg',
        ],
        [
            'a pair under a variant key',
            "{ base: { hover: { bg: { color: 'red-500', op: 50 } } }, variants: { c: { b: { hover: { bg: { color: 'blue-500' } } } } } }",
            'base.hover.bg',
        ],
        [
            'two dimensions',
            "{ variants: { tone: { red: { bg: { color: 'red-500', op: 50 } } }, dim: { a: { bg: { color: 'blue-500' } } } } }",
            'variants.dim.a.bg',
        ],
        [
            'two dimensions under a custom variant',
            "{ variants: { a: { x: { 'desktop-sm': { bg: { color: 'red-500', op: 50 } } } }, " +
                "b: { y: { 'desktop-sm': { bg: { color: 'blue-500' } } } } } }",
            'variants.b.y.desktop-sm.bg',
        ],
    ])('names %s', (_case, config, at) => {
        expect(compiled(engine, config)).toEqual({ table: false, at: [at] });
    });
});

describe.each(ENGINES)('branches whose later value replaces the earlier (%s)', (_name, engine) => {
    it.each([
        "{ base: { color: 'main' }, variants: { sev: { info: { color: 'sub' } } } }",
        "{ base: { hover: { color: 'main' } }, variants: { sev: { info: { hover: { color: 'sub' } } } } }",
        "{ variants: { sev: { info: { color: 'sub' } }, size: { lg: { color: 'alt' } } } }",
        "{ base: { bg: { color: 'red-500', op: 50 } }, variants: { c: { b: { bg: 'blue-500' } } } }",
    ])('reports nothing for %s', config => {
        expect(compiled(engine, config)).toEqual({ table: false, at: [] });
    });
});

describe.each(ENGINES)('a config with no such pair (%s)', (_name, engine) => {
    it('reports a key it does not know once, at the key', () => {
        const { table, at } = compiled(
            engine,
            "{ variants: { c: { blue: { nonsenseKey: 'x' } } } }",
        );

        expect(table).toBe(false);
        expect(at).toEqual([expect.stringContaining('unknown-key')]);
    });

    it('reports nothing for a key no table can place that the project may use', () => {
        expect(compiled(engine, "{ base: { group: 'card' } }")).toEqual({ table: false, at: [] });
    });

    it('compiles to a table when nothing overlaps', () => {
        expect(
            compiled(engine, "{ base: { mt: 1 }, variants: { sev: { info: { color: 'sub' } } } }"),
        ).toEqual({ table: true, at: [] });
    });

    it('compiles to a table when `text` and `leading` are in two dimensions', () => {
        expect(
            compiled(
                engine,
                "{ base: { hover: { text: 'lg' } }, variants: { size: { lg: { text: 'lg' } }, line: { a: { leading: 7, hover: { leading: 6 } } } } }",
            ),
        ).toEqual({ table: true, at: [] });
    });
});
