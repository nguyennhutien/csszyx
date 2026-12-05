/**
 * Every number a key writes, spelled by one function per lane
 * (`numeric_utility` in `lower.rs`, `numericUtility` in `transform-core.ts`;
 * `.agent` pattern `number-spelling`). One family per way a number reaches a
 * class: the generic path, `aspect` and `grow` (which csszyx bracketed by itself
 * before ADR 0042), a gradient stop (percent), a mask stop (a `--spacing`
 * multiple), a mask angle and a `bgImg` direction. No family brackets a number:
 * a custom number is the author's `'[…]'` (ADR 0042). Each family is
 * given the numbers whose spelling differs: a sign, a fraction, zero and minus
 * zero, the exponent edges JavaScript prints (1e-6 and 1e21) and a number past
 * finite.
 *
 * The table pins the text, not whether Tailwind serves it: that is the build's
 * dead-class check. Each row runs on the runtime, wasm and native lanes, alone
 * and under a variant.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { escapeUnsafeChars } from '../../core/tests/helpers/sz-fuzz.js';
import { transform } from '../src/transform-core.js';
import { expectParity } from './engine-parity-harness.js';

/** How each family writes a number into an sz object. */
const FAMILIES: Record<string, (value: number) => Record<string, unknown>> = {
    p: value => ({ p: value }),
    aspect: value => ({ aspect: value }),
    grow: value => ({ grow: value }),
    toPos: value => ({ toPos: value }),
    'maskLinear.from': value => ({ maskLinear: { from: value } }),
    'maskLinear.angle': value => ({ maskLinear: { angle: value } }),
    'bgImg.linear': value => ({ bgImg: { gradient: 'linear', dir: value } }),
    'bgImg.conic': value => ({ bgImg: { gradient: 'conic', dir: value } }),
    'bgImg.radial': value => ({ bgImg: { gradient: 'radial', dir: value } }),
};

/** A number no row uses, replaced in the source by the number as the table spells it. */
const SLOT = 424242.125;

/**
 * The family's object as sz source, with the number written as the table
 * spells it (`-0`, `1e999`), which `JSON.stringify` alone would lose.
 *
 * @param family - A key of {@link FAMILIES}.
 * @param value - The number as the table spells it.
 * @returns The sz object as source text.
 */
function sourceOf(family: string, value: string): string {
    return escapeUnsafeChars(JSON.stringify(FAMILIES[family](SLOT))).replace(String(SLOT), value);
}

/** Number as written → the class, per family. */
const SPELLING: Record<string, ReadonlyArray<readonly [value: string, expected: string]>> = {
    p: [
        ['4', 'p-4'],
        ['-4', '-p-4'],
        ['2.5', 'p-2.5'],
        ['-2.5', '-p-2.5'],
        ['0', 'p-0'],
        ['-0', 'p-0'],
        ['1e-7', 'p-1e-7'],
        ['-1e-7', '-p-1e-7'],
        ['-0.000001', '-p-0.000001'],
        ['1e21', 'p-1e+21'],
        ['-1e21', '-p-1e+21'],
        ['1e999', 'p-Infinity'],
        ['-1e999', '-p-Infinity'],
    ],
    aspect: [
        ['4', 'aspect-4'],
        ['-4', '-aspect-4'],
        ['2.5', 'aspect-2.5'],
        ['-2.5', '-aspect-2.5'],
        ['0', 'aspect-0'],
        ['-0', 'aspect-0'],
        ['1e-7', 'aspect-1e-7'],
        ['-1e-7', '-aspect-1e-7'],
        ['-0.000001', '-aspect-0.000001'],
        ['1e21', 'aspect-1e+21'],
        ['-1e21', '-aspect-1e+21'],
        ['1e999', 'aspect-Infinity'],
        ['-1e999', '-aspect-Infinity'],
    ],
    grow: [
        ['4', 'grow-4'],
        ['-4', '-grow-4'],
        ['2.5', 'grow-2.5'],
        ['-2.5', '-grow-2.5'],
        ['0', 'grow-0'],
        ['-0', 'grow-0'],
        ['1e-7', 'grow-1e-7'],
        ['-1e-7', '-grow-1e-7'],
        ['-0.000001', '-grow-0.000001'],
        ['1e21', 'grow-1e+21'],
        ['-1e21', '-grow-1e+21'],
        ['1e999', 'grow-Infinity'],
        ['-1e999', '-grow-Infinity'],
    ],
    toPos: [
        ['4', 'to-4%'],
        ['-4', '-to-4%'],
        ['2.5', 'to-2.5%'],
        ['-2.5', '-to-2.5%'],
        ['0', 'to-0%'],
        ['-0', 'to-0%'],
        ['1e-7', 'to-1e-7%'],
        ['-1e-7', '-to-1e-7%'],
        ['-0.000001', '-to-0.000001%'],
        ['1e21', 'to-1e+21%'],
        ['-1e21', '-to-1e+21%'],
        ['1e999', 'to-Infinity%'],
        ['-1e999', '-to-Infinity%'],
    ],
    'maskLinear.from': [
        ['4', 'mask-linear-from-4'],
        ['-4', '-mask-linear-from-4'],
        ['2.5', 'mask-linear-from-2.5'],
        ['0.5', 'mask-linear-from-0.5'],
        ['0.3', 'mask-linear-from-0.3'],
        ['0.125', 'mask-linear-from-0.125'],
        ['2.75', 'mask-linear-from-2.75'],
        ['-2.5', '-mask-linear-from-2.5'],
        ['0', 'mask-linear-from-0'],
        ['-0', 'mask-linear-from-0'],
        ['1e-7', 'mask-linear-from-1e-7'],
        ['-1e-7', '-mask-linear-from-1e-7'],
        ['-0.000001', '-mask-linear-from-0.000001'],
        ['1e21', 'mask-linear-from-1e+21'],
        ['-1e21', '-mask-linear-from-1e+21'],
        ['1e999', 'mask-linear-from-Infinity'],
        ['-1e999', '-mask-linear-from-Infinity'],
    ],
    'maskLinear.angle': [
        ['4', 'mask-linear-4'],
        ['-4', '-mask-linear-4'],
        ['2.5', 'mask-linear-2.5'],
        ['0.5', 'mask-linear-0.5'],
        ['-2.5', '-mask-linear-2.5'],
        ['0', 'mask-linear-0'],
        ['-0', 'mask-linear-0'],
        ['1e-7', 'mask-linear-1e-7'],
        ['-1e-7', '-mask-linear-1e-7'],
        ['-0.000001', '-mask-linear-0.000001'],
        ['1e21', 'mask-linear-1e+21'],
        ['-1e21', '-mask-linear-1e+21'],
        ['1e999', 'mask-linear-Infinity'],
        ['-1e999', '-mask-linear-Infinity'],
    ],
    'bgImg.linear': [
        ['4', 'bg-linear-4'],
        ['-4', '-bg-linear-4'],
        ['2.5', 'bg-linear-2.5'],
        ['0.5', 'bg-linear-0.5'],
        ['-2.5', '-bg-linear-2.5'],
        ['0', 'bg-linear-0'],
        ['-0', 'bg-linear-0'],
        ['1e-7', 'bg-linear-1e-7'],
        ['-1e-7', '-bg-linear-1e-7'],
        ['-0.000001', '-bg-linear-0.000001'],
        ['1e21', 'bg-linear-1e+21'],
        ['-1e21', '-bg-linear-1e+21'],
        ['1e999', 'bg-linear-Infinity'],
        ['-1e999', '-bg-linear-Infinity'],
    ],
    'bgImg.conic': [
        ['4', 'bg-conic-4'],
        ['-4', '-bg-conic-4'],
        ['2.5', 'bg-conic-2.5'],
        ['0.5', 'bg-conic-0.5'],
        ['-2.5', '-bg-conic-2.5'],
        ['0', 'bg-conic-0'],
        ['-0', 'bg-conic-0'],
        ['1e-7', 'bg-conic-1e-7'],
        ['-1e-7', '-bg-conic-1e-7'],
        ['-0.000001', '-bg-conic-0.000001'],
        ['1e21', 'bg-conic-1e+21'],
        ['-1e21', '-bg-conic-1e+21'],
        ['1e999', 'bg-conic-Infinity'],
        ['-1e999', '-bg-conic-Infinity'],
    ],
    'bgImg.radial': [
        ['4', 'bg-radial-4'],
        ['-4', '-bg-radial-4'],
        ['2.5', 'bg-radial-2.5'],
        ['0.5', 'bg-radial-0.5'],
        ['-2.5', '-bg-radial-2.5'],
        ['0', 'bg-radial-0'],
        ['-0', 'bg-radial-0'],
        ['1e-7', 'bg-radial-1e-7'],
        ['-1e-7', '-bg-radial-1e-7'],
        ['-0.000001', '-bg-radial-0.000001'],
        ['1e21', 'bg-radial-1e+21'],
        ['-1e21', '-bg-radial-1e+21'],
        ['1e999', 'bg-radial-Infinity'],
        ['-1e999', '-bg-radial-Infinity'],
    ],
};

describe('every number a key writes is spelled by one rule', () => {
    beforeEach(() => {
        // The off-scale spacing report is not what this table is about.
        vi.spyOn(console, 'warn').mockImplementation(() => {});
    });
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('covers every family', () => {
        expect(Object.keys(SPELLING)).toEqual(Object.keys(FAMILIES));
    });

    const rows = Object.entries(SPELLING).flatMap(([family, cells]) =>
        cells.map(([value, expected]) => [family, value, expected] as const),
    );

    it.each(rows)('%s: %s → %s', (family, value, expected) => {
        const source = sourceOf(family, value);
        expectParity(source, expected);
        expectParity(`{ md: ${source} }`, `md:${expected}`);
        const sz = FAMILIES[family](Number(value));
        expect(transform(sz as never).className).toBe(expected);
        expect(transform({ md: sz } as never).className).toBe(`md:${expected}`);
    });
});

describe('a gradient angle keeps its interpolation modifier', () => {
    // An angle is written bare like every number (ADR 0042); `in` stays the
    // modifier after it.
    it.each([
        [{ gradient: 'linear', dir: 2.5, in: 'hsl' }, 'bg-linear-2.5/hsl'],
        [{ gradient: 'conic', dir: -2.5, in: 'oklch' }, '-bg-conic-2.5/oklch'],
        [{ gradient: 'linear', dir: 45, in: 'hsl' }, 'bg-linear-45/hsl'],
        [{ gradient: 'conic', dir: '2.5' }, 'bg-conic-2.5'],
        [
            { gradient: 'linear', dir: Number.POSITIVE_INFINITY, in: 'hsl' },
            'bg-linear-Infinity/hsl',
        ],
    ])('%o → %s', (bgImg, expected) => {
        // `JSON.stringify` writes Infinity as `null`; the source spells it.
        const source = escapeUnsafeChars(JSON.stringify({ bgImg })).replace('null', '1e999');
        expectParity(source, expected);
        expect(transform({ bgImg } as never).className).toBe(expected);
    });
});

describe('a numeric string in an object member lowers like its number (ADR 0037 §1)', () => {
    /** Members that take a number, each wrapped as its sz object. */
    const MEMBERS: Record<string, (value: unknown) => Record<string, unknown>> = {
        'maskLinear.from': value => ({ maskLinear: { from: value } }),
        'maskRadial.to': value => ({ maskRadial: { to: value } }),
        'maskLinear.b.from': value => ({ maskLinear: { b: { from: value } } }),
        'maskLinear.from.at': value => ({ maskLinear: { from: { at: value, color: 'red-500' } } }),
        'maskLinear.angle': value => ({ maskLinear: { angle: value } }),
        'maskConic.angle': value => ({ maskConic: { angle: value } }),
        'bgImg.linear': value => ({ bgImg: { gradient: 'linear', dir: value } }),
        'bgImg.conic': value => ({ bgImg: { gradient: 'conic', dir: value } }),
        'bgImg.radial': value => ({ bgImg: { gradient: 'radial', dir: value } }),
    };
    const TEXTS = ['4', '-4', '2.5', '-2.5', '0', '-0', '.5', '-.5', '.3'];
    const rows = Object.keys(MEMBERS).flatMap(member => TEXTS.map(text => [member, text] as const));

    it.each(rows)("%s: '%s'", (member, text) => {
        const expected = transform(MEMBERS[member](Number(text)) as never).className;
        expectParity(escapeUnsafeChars(JSON.stringify(MEMBERS[member](text))), expected);
        expect(transform(MEMBERS[member](text) as never).className).toBe(expected);
    });
});

describe("a gradient direction in the author's brackets is the arbitrary value", () => {
    // ADR 0037 §2, ADR 0042 §2: `dir: '[2.5deg]'` is `bg-linear-[2.5deg]`,
    // never a second pair around the first (`bg-linear-[[2.5deg]]`), which
    // Tailwind serves as `--tw-gradient-position: [2.5deg]` and paints nothing.
    it.each([
        [{ gradient: 'linear', dir: '[2.5deg]' }, 'bg-linear-[2.5deg]'],
        [{ gradient: 'conic', dir: '[from_2.5deg_in_oklab]' }, 'bg-conic-[from_2.5deg_in_oklab]'],
        [{ gradient: 'radial', dir: '[at_25%_25%]' }, 'bg-radial-[at_25%_25%]'],
        [{ gradient: 'linear', dir: '[2.5deg]', in: 'hsl' }, 'bg-linear-[2.5deg]/hsl'],
        // Not one pair around the whole value: written as given.
        [{ gradient: 'linear', dir: '[a]_[b]' }, 'bg-linear-[[a]_[b]]'],
    ])('%o → %s', (bgImg, expected) => {
        expectParity(escapeUnsafeChars(JSON.stringify({ bgImg })), expected);
        expect(transform({ bgImg } as never).className).toBe(expected);
    });
});

describe('a gradient direction that is neither a string nor a number', () => {
    // The engines write no class; the runtime wrote none either, without throwing.
    it.each(['linear', 'radial', 'conic'])('%s writes nothing', gradient => {
        for (const dir of [true, false, {}, [1]]) {
            expect(transform({ bgImg: { gradient, dir } } as never).className).toBe('');
        }
    });
});
