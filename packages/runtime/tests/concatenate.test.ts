/**
 * Tests for concatenate module.
 */

import { transform } from '@csszyx/compiler/browser';
import { describe, expect, it } from 'vitest';

import { _sz, _sz2, _sz3, _szMerge, _szPart, szr } from '../src/concatenate.js';

import { useTailwindMergeTable } from './helpers/tailwind-merge-table.js';

useTailwindMergeTable();

describe('_sz', () => {
    it('should concatenate multiple classes', () => {
        expect(_sz('a', 'b', 'c')).toBe('a b c');
    });

    it('should filter out null values', () => {
        expect(_sz('a', null, 'b')).toBe('a b');
    });

    it('should filter out undefined values', () => {
        expect(_sz('a', undefined, 'b')).toBe('a b');
    });

    it('should filter out false values', () => {
        expect(_sz('a', false, 'b')).toBe('a b');
    });

    it('should handle empty input', () => {
        expect(_sz()).toBe('');
    });

    it('should handle all falsy values', () => {
        expect(_sz(null, undefined, false)).toBe('');
    });

    it('should handle mixed truthy and falsy', () => {
        expect(_sz('a', null, 'b', false, 'c', undefined)).toBe('a b c');
    });

    it('should work with conditionals', () => {
        const isActive = true;
        const hasError = false;
        expect(_sz('base', isActive && 'active', hasError && 'error')).toBe('base active');
    });

    it('should handle array arguments', () => {
        expect(_sz(['a', 'b'])).toBe('a b');
        expect(_sz(['a', false, 'c'])).toBe('a c');
    });

    it('should handle nested array arguments recursively', () => {
        expect(_sz(['a', ['b', 'c']])).toBe('a b c');
    });

    it('should handle array arguments with objects', () => {
        expect(_sz([{ w: 8, h: 8 }, false])).toBe('w-8 h-8');
        expect(_sz([{ w: 8, h: 8 }, { textAlign: 'right' }])).toBe('w-8 h-8 text-right');
    });
});
describe('_sz2', () => {
    it('should concatenate two classes', () => {
        expect(_sz2('a', 'b')).toBe('a b');
    });

    it('should handle empty first argument', () => {
        expect(_sz2('', 'b')).toBe('b');
    });

    it('should handle empty second argument', () => {
        expect(_sz2('a', '')).toBe('a');
    });

    it('should handle both empty', () => {
        expect(_sz2('', '')).toBe('');
    });
});

describe('_sz3', () => {
    it('should concatenate three classes', () => {
        expect(_sz3('a', 'b', 'c')).toBe('a b c');
    });

    it('should handle empty values', () => {
        expect(_sz3('a', '', 'c')).toBe('a c');
        expect(_sz3('', 'b', 'c')).toBe('b c');
        expect(_sz3('a', 'b', '')).toBe('a b');
    });

    it('should handle all empty', () => {
        expect(_sz3('', '', '')).toBe('');
    });
});

describe('_szMerge', () => {
    it('should merge multiple className strings', () => {
        expect(_szMerge('a b', 'c d')).toBe('a b c d');
    });

    it('should remove duplicates', () => {
        expect(_szMerge('a b', 'b c', 'c d')).toBe('a b c d');
    });

    it('should handle empty strings', () => {
        expect(_szMerge('a', '', 'b')).toBe('a b');
    });

    it('should handle single input', () => {
        expect(_szMerge('a b c')).toBe('a b c');
    });

    it('should handle no inputs', () => {
        expect(_szMerge()).toBe('');
    });

    it('should preserve the order of last occurrence', () => {
        expect(_szMerge('c b a', 'a b c')).toBe('a b c');
    });

    it('should let later utility groups override earlier values', () => {
        expect(_szMerge('gap-2 p-4 text-sm', 'gap-8 text-lg')).toBe('p-4 gap-8 text-lg');
    });

    it('should apply utility-aware merging after resolving sz objects', () => {
        // Adjacent objects merge before they lower, and a key set again takes
        // the later place, after `gap`. This is the order the compiler
        // produces for the same static array, and class order fixes production
        // mangle ids — the two lanes have to agree or the same source yields
        // different tokens per build path.
        expect(_szMerge({ p: 4, gap: 2 }, { p: 8 })).toBe('gap-2 p-8');
    });

    it('should handle multiple spaces', () => {
        expect(_szMerge('a  b   c', 'd  e')).toBe('a b c d e');
    });

    it('should handle array arguments', () => {
        expect(_szMerge(['a b', 'c d'], 'e f')).toBe('a b c d e f');
    });

    it('should handle array arguments with objects and remove duplicates', () => {
        expect(_szMerge([{ p: 4 }, [{ p: 4 }, { m: 4 }]])).toBe('p-4 m-4');
    });

    describe('array separator matrix — runtime must match the compiler fold', () => {
        // Adjacency decides whether two sz objects deep-merge, and class order
        // fixes production mangle ids: if the compiler folds an array one way
        // and the runtime another, the same source mints different tokens
        // depending on which lane resolved it. Each expectation below was
        // captured from transformSourceCode on the identical static array.
        it.each([
            ['plain adjacency', [{ p: 4 }, { p: 8 }], 'p-8'],
            ['null between objects', [{ p: 4 }, null, { p: 8 }], 'p-8'],
            ['undefined between objects', [{ p: 4 }, undefined, { p: 8 }], 'p-8'],
            ['false between objects', [{ p: 4 }, false, { p: 8 }], 'p-8'],
            // biome-ignore lint/suspicious/noSparseArray: the hole IS the case
            ['hole between objects', [{ p: 4 }, , { p: 8 }], 'p-8'],
            ['partial fusion override', [{ p: 4, gap: 2 }, { p: 8 }], 'gap-2 p-8'],
            [
                'a later colour object replaces the earlier one whole',
                [{ bg: { color: 'red-500', op: 50 } }, { bg: { color: 'blue-500' } }],
                'bg-blue-500',
            ],
            [
                'a later gradient replaces the earlier one whole',
                [{ bgImg: { gradient: 'linear', dir: 45 } }, { bgImg: { gradient: 'radial' } }],
                'bg-radial',
            ],
            [
                'a variant still merges inside',
                [
                    { hover: { bg: { color: 'red-500', op: 50 }, p: 2 } },
                    { hover: { bg: 'blue-500' } },
                ],
                'hover:p-2 hover:bg-blue-500',
            ],
            ['a key set again moves to the end', [{ p: 4 }, { pt: 8 }, { p: 2 }], 'pt-8 p-2'],
            [
                'a mask stop keeps its position when its colour changes',
                [
                    { maskLinear: { from: { at: '20%', color: 'red-500' } } },
                    { maskLinear: { from: { color: 'blue-500' } } },
                ],
                'mask-linear-from-20% mask-linear-from-blue-500',
            ],
            // The build keeps both classes for these (`p-4! p-2`, ADR 0026
            // decision 3), and so does `_szcn`. This lane merges objects, which
            // hold one value per key, so the later value replaces the earlier
            // one. It is reached only by a spread or a nested array.
            [
                'an important value, then a plain one: the later replaces',
                [{ p: '4!' }, { p: 2 }],
                'p-2',
            ],
            [
                'a plain value, then an important one: the later replaces',
                [{ p: 4 }, { p: '2!' }],
                'p-2!',
            ],
            ['two important values: the later wins', [{ p: '4!' }, { p: '2!' }], 'p-2!'],
            [
                'a group name spelled like a key is a name: its states merge',
                [
                    { group: { content: { hover: { p: 4 } } } },
                    { group: { content: { hover: { m: 1 } } } },
                ],
                'group-hover/content:p-4 group-hover/content:m-1',
            ],
            [
                'a data attribute spelled like a key is a name',
                [{ data: { size: { p: 2 } } }, { data: { size: { m: 2 } } }],
                'data-[size]:p-2 data-[size]:m-2',
            ],
            ['`false` turns a key off', [{ pt: '4!', m: 1 }, { pt: false }], 'm-1'],
            [
                'a mask layer still merges inside',
                [{ maskLinear: { from: '20%' } }, { maskLinear: { to: '80%' } }],
                'mask-linear-from-20% mask-linear-to-80%',
            ],
        ])('%s', (_name, input, expected) => {
            expect(_sz(input as never)).toBe(expected);
        });

        it('a string element separates the objects instead of merging them', () => {
            // The compiler bails on this shape rather than folding it, so the
            // runtime answer IS the contract: both objects lower in place and
            // CSS order decides, exactly like hand-written classes.
            expect(_sz([{ p: 4 }, 'm-2', { p: 8 }] as never)).toBe('p-4 m-2 p-8');
        });

        it('a nested array lowers per element without cross-merging', () => {
            // Also a compiler-bail shape: elements of the inner array do not
            // join the outer adjacency run.
            expect(_sz([[{ p: 4 }], { p: 8 }] as never)).toBe('p-4 p-8');
        });
    });
});

describe('runtime class name mangling', () => {
    it('should mangle dynamically transformed objects using globalThis.__csszyx_ssr_mangle_map', () => {
        // Setup mangle map
        (globalThis as any).__csszyx_ssr_mangle_map = {
            'w-8': 'u4',
            'h-8': 'u3',
            'bg-linear-to-br': 'u2',
            'from-indigo-800': 'u1',
            'to-indigo-900': 'u0',
            'shrink-0': 'v6',
        };

        try {
            const res = _sz([
                {
                    w: 8,
                    h: 8,
                    bgImg: { gradient: 'linear', dir: 'to-br' },
                    from: 'indigo-800',
                    to: 'indigo-900',
                    shrink: 0,
                },
            ]);
            // 'w-8 h-8 bg-linear-to-br from-indigo-800 to-indigo-900 shrink-0' should be mangled to 'u4 u3 u2 u1 u0 v6'
            expect(res).toBe('u4 u3 u2 u1 u0 v6');
        } finally {
            // Cleanup
            delete (globalThis as any).__csszyx_ssr_mangle_map;
        }
    });

    it('should mangle dynamically transformed objects using window.__csszyx.mangleMap', () => {
        // Setup window object
        (globalThis as any).window = {
            __csszyx: {
                mangleMap: {
                    'p-4': 'x7',
                    'm-4': 'k2',
                },
            },
        };

        try {
            const res = _szMerge([{ p: 4 }, { m: 4 }]);
            expect(res).toBe('x7 k2');
        } finally {
            // Cleanup
            delete (globalThis as any).window;
        }
    });

    it('should not mangle already mangled string inputs', () => {
        (globalThis as any).__csszyx_ssr_mangle_map = {
            'w-8': 'u4',
        };

        try {
            // String inputs bypass transform, so they are returned as is
            const res = _sz('w-8');
            expect(res).toBe('w-8');
        } finally {
            delete (globalThis as any).__csszyx_ssr_mangle_map;
        }
    });
});

describe('_sz(object) matches the compiler transform (runtime ↔ build parity)', () => {
    // _sz lowers an sz OBJECT at runtime via the same browser transform the
    // compiler uses. The two must produce identical classes, or a static sz and
    // its runtime fallback (e.g. a forwarded prop) would render differently.
    const cases: Array<Record<string, unknown>> = [
        { p: 4, bg: 'blue-500' },
        { bg: { color: 'warning', op: 10 } }, // semantic color + opacity
        { color: 'warning' },
        { display: 'flex', md: { p: 8 } },
    ];

    it('agrees with transform() for each object', () => {
        for (const sz of cases) {
            const fromCompiler = transform(sz as Parameters<typeof transform>[0]).className;
            expect(_sz(sz as never), JSON.stringify(sz)).toBe(fromCompiler);
        }
    });
});

describe('szr — public alias for _sz (hand-written sz resolver)', () => {
    it('is the same resolver as the injected _sz', () => {
        expect(szr).toBe(_sz);
    });

    it('resolves sz objects to a className (the split-module use case)', () => {
        expect(szr({ p: 4 }, { m: 2 })).toBe('p-4 m-2');
    });

    it('skips falsy inputs (clsx-style) and concatenates', () => {
        expect(szr('base', false, null, undefined, { gap: 8 })).toBe('base gap-8');
    });
});

describe('_szPart — dynamic sz array element normalizer', () => {
    it('passes class strings through untouched (the forwarded-szsc-slot case)', () => {
        expect(_szPart('text-lg font-bold')).toBe('text-lg font-bold');
        expect(_szPart('')).toBe('');
    });

    it('compiles a runtime sz object', () => {
        expect(_szPart({ p: 4, bg: 'blue-500' })).toBe('p-4 bg-blue-500');
        expect(_szPart({ hover: { bg: 'blue-700' } })).toBe('hover:bg-blue-700');
    });

    it('lowers a variant key the build deferred as the build lowers a literal one', () => {
        // `sz={{ m: 1, md: { hover: x } }}` compiles to
        // `_szcn("m-1", _szPart({ md: { hover: x } }))`; the runtime half must
        // style `x` as the build would have styled it written in place.
        const deferred = { md: { hover: { pb: 2, p: 4 } } };
        expect(_szPart(deferred)).toBe(transform(deferred).className);
        expect(_szPart({ hover: 'p-4 m-2' })).toBe(transform({ hover: 'p-4 m-2' }).className);
    });

    it('resolves falsy guards to an empty string', () => {
        expect(_szPart(false)).toBe('');
        expect(_szPart(null)).toBe('');
        expect(_szPart(undefined)).toBe('');
        expect(_szPart(0)).toBe('');
    });

    it('joins a nested array of parts', () => {
        expect(_szPart([{ p: 4 }, 'card', false])).toBe('p-4 card');
    });
});

describe('szr — mask layer modes are exclusive when arrays merge', () => {
    // Runtime has to reach the same verdict as the compiler: the angle fields
    // and the side fields compete for --tw-mask-linear, so whichever group the
    // later element declares clears the other rather than both surviving.
    it('a later side declaration clears the angle mode', () => {
        expect(
            szr([
                { maskLinear: { angle: 45, from: '20%' } },
                { maskLinear: { b: { from: '0%' } } },
            ]),
        ).toBe('mask-b-from-0%');
    });

    it('a later angle declaration clears the sides', () => {
        expect(
            szr([{ maskLinear: { b: { from: '0%', to: '100%' } } }, { maskLinear: { angle: 45 } }]),
        ).toBe('mask-linear-45');
    });

    it('within one mode only the declared field is replaced', () => {
        expect(
            szr([
                { maskLinear: { b: { from: '20%', to: '80%' } } },
                { maskLinear: { b: { from: '40%' } } },
            ]),
        ).toBe('mask-b-from-40% mask-b-to-80%');
    });
});
