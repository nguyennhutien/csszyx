/**
 * An `sz` array merges inside every level that holds names, and replaces a
 * value whole only where the name is an sz key.
 *
 * The lowering already knows which level is which: `SzLevel` in `lower.rs`
 * drives the walk every collector uses, and the array merge asks the same
 * question. Each case here is metamorphic: two elements that differ only at a
 * leaf must lower to what one hand-merged object lowers to, on both artifacts
 * and on the run-time `_sz` merge. The names are spelled like sz keys on
 * purpose (`content`, `size`, `color`, `min`), which is where a merge that
 * judges a name by its spelling goes wrong.
 */
import { describe, expect, it } from 'vitest';

import { jsLiteral } from '../../../scripts/js-literal.mjs';
import { deepMergeSzObjects, type SzObject, transform } from '../src/transform-core.js';
import { ENGINES } from './engine-parity-harness.js';

/** A leaf to hang two different keys on. */
type Wrap = (body: SzObject) => SzObject;

// Every level that holds names, by the path that reaches it.
const LEVELS: ReadonlyArray<readonly [name: string, wrap: Wrap]> = [
    ['a variant', body => ({ hover: body })],
    ['a named group', body => ({ group: { content: { hover: body } } })],
    ['an unnamed group', body => ({ group: { hover: body } })],
    ['a named peer', body => ({ peer: { color: { checked: body } } })],
    ['a group selector', body => ({ group: { '.is-open': body } })],
    ['an attribute named `touch`', body => ({ data: { touch: body } })],
    ['a scope named `contain`', body => ({ group: { contain: { hover: body } } })],
    ['a group attribute', body => ({ group: { data: { size: body } } })],
    ['a named group attribute', body => ({ group: { content: { data: { size: body } } } })],
    ['a group has', body => ({ group: { has: { content: body } } })],
    ['a data attribute', body => ({ data: { size: body } })],
    ['a data attribute named like a breakpoint stem', body => ({ data: { min: body } })],
    ['an aria attribute', body => ({ aria: { content: body } })],
    ['a has argument', body => ({ has: { content: body } })],
    ['a supports query', body => ({ supports: { content: body } })],
    ['a min breakpoint', body => ({ min: { content: body } })],
    ['a max breakpoint', body => ({ max: { content: body } })],
    ['a not state', body => ({ not: { hover: body } })],
    ['a not has', body => ({ not: { has: { content: body } } })],
    ['a not supports', body => ({ not: { supports: { content: body } } })],
    ['a breakpoint over a named group', body => ({ md: { group: { content: { hover: body } } } })],
];

/**
 * What each lane writes for an `sz` array.
 *
 * @param elements - The array's elements.
 * @returns The class list of each artifact, then of the run-time merge.
 */
function lanes(elements: readonly SzObject[]): string[] {
    const source = `export const A = () => <i sz={${jsLiteral(elements)}} />;`;
    return [
        ...ENGINES.map(
            ([, engine]) =>
                /className="([^"]*)"/.exec(
                    engine(source, { filename: '/p/a.tsx' }).code ?? '',
                )?.[1] ?? '',
        ),
        transform(elements.reduce((a, b) => deepMergeSzObjects(a, b))).className,
    ];
}

describe.each(LEVELS)('an sz array under %s', (_name, wrap) => {
    it('merges two keys of the level', () => {
        const merged = transform(wrap({ p: 4, m: 1 })).className;
        expect(merged).not.toBe('');
        for (const written of lanes([wrap({ p: 4 }), wrap({ m: 1 })])) {
            expect(written).toBe(merged);
        }
    });

    it('replaces a value object whole', () => {
        const merged = transform(wrap({ p: 4, bg: { color: 'blue-500' } })).className;
        const elements = [
            wrap({ p: 4, bg: { color: 'red-500', op: 50 } }),
            wrap({ bg: { color: 'blue-500' } }),
        ];
        for (const written of lanes(elements)) expect(written).toBe(merged);
    });

    it('replaces a plain key beside an important one of another key', () => {
        // `color: 'red-500!'` is an important value of `color`; the object
        // that holds it is a level, never an important value itself.
        const merged = transform(wrap({ color: 'red-500!', p: 2 })).className;
        const elements = [wrap({ color: 'red-500!', p: 4 }), wrap({ p: 2 })];
        for (const written of lanes(elements)) expect(written).toBe(merged);
    });
});

describe('an sz array over names that are not sz keys', () => {
    it("keeps a mask stop's position when a later element sets its colour", () => {
        const elements = [
            { maskLinear: { from: { at: '20%', color: 'red-500' } } },
            { maskLinear: { from: { color: 'blue-500' } } },
        ];
        for (const written of lanes(elements)) {
            expect(written).toBe('mask-linear-from-20% mask-linear-from-blue-500');
        }
    });

    it.each([
        ['the family in the earlier element', 0],
        ['the family in the later element', 1],
    ])('keeps a keyword and its group as two attribute names: %s', (_name, at) => {
        // Both names in one element: settling that element as sz keys would
        // drop one of them before the merge even compares the two layers.
        const family = { data: { touch: { p: 4 }, touchPanX: { m: 1 } } };
        const other = { data: { open: { p: 1 } } };
        const elements = at === 0 ? [family, other] : [other, family];
        const merged = transform(
            at === 0
                ? { data: { touch: { p: 4 }, touchPanX: { m: 1 }, open: { p: 1 } } }
                : { data: { open: { p: 1 }, touch: { p: 4 }, touchPanX: { m: 1 } } },
        ).className;
        expect(merged.split(' ')).toHaveLength(3);
        for (const written of lanes(elements)) expect(written).toBe(merged);
    });

    it('does not settle a keyword family among attribute names', () => {
        // `touch` and `touchPanX` are a family as sz keys; under `data` they
        // are two attribute names and both bodies stay.
        const merged = transform({ data: { touch: { p: 4 }, touchPanX: { m: 1 } } }).className;
        const elements = [{ data: { touch: { p: 4 } } }, { data: { touchPanX: { m: 1 } } }];
        for (const written of lanes(elements)) expect(written).toBe(merged);
    });
});
