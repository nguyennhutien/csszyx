/**
 * How a number and a numeric string lower, per key (ADR 0042).
 *
 * A numeric string is the number it spells on every key, and csszyx never
 * brackets a number by itself: the class is the one a Tailwind author writes
 * by hand (`opacity: '.5'` → `opacity-0.5`, `weight: 700` → `font-700`).
 * Whether that class has CSS is the project's Tailwind's answer, which
 * `dead-class` reports. A custom value is the author's bracket:
 * `opacity: '[.5]'`, `weight: '[450]'`.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { escapeUnsafeChars } from '../../core/tests/helpers/sz-fuzz.js';
import { __szFactorVar, __szSpacingVar, __szUnitVar } from '../src/spacing-var.js';
import { FACTOR_STRING_KEYS } from '../src/sz-key-tables.js';
import { __resetSzWarnDedupForTests, type SzObject, transform } from '../src/transform-core.js';
import { ENGINES } from './engine-parity-harness.js';
import { szCodeOf } from './helpers/sz-console-line.js';

/** sz object and the class every lane writes for it. */
const CASES: ReadonlyArray<readonly [Record<string, unknown>, string]> = [
    // A numeric string on a factor key is the number, on Tailwind's scale.
    [{ opacity: '.33' }, 'opacity-0.33'],
    [{ opacity: '0.33' }, 'opacity-0.33'],
    [{ opacity: '0.330' }, 'opacity-0.33'],
    [{ opacity: 33 }, 'opacity-33'],
    [{ scale: '1.25' }, 'scale-1.25'],
    [{ scale: 125 }, 'scale-125'],
    [{ scaleX: '-1' }, '-scale-x-1'],
    [{ zoom: '1.5' }, 'zoom-1.5'],
    [{ brightness: '1.25' }, 'brightness-1.25'],
    [{ grayscale: '.5' }, 'grayscale-0.5'],
    [{ backdropOpacity: '.5' }, 'backdrop-opacity-0.5'],
    [{ backdropSaturate: '1.5' }, 'backdrop-saturate-1.5'],
    [{ leading: '1.5' }, 'leading-1.5'],
    [{ leading: 6 }, 'leading-6'],
    [{ leading: 1.4 }, 'leading-1.4'],
    [{ hover: { opacity: '.5' } }, 'hover:opacity-0.5'],
    [{ opacity: '.5!' }, 'opacity-0.5!'],
    // The CSS value is the author's bracket.
    [{ opacity: '[.5]' }, 'opacity-[.5]'],
    [{ leading: '[1.5]' }, 'leading-[1.5]'],
    [{ weight: '[450]' }, 'font-[450]'],
    [{ aspect: '[1.6]' }, 'aspect-[1.6]'],
    [{ grow: '[2.5]' }, 'grow-[2.5]'],
    // A numeric string on any other key is the number too.
    [{ p: '4' }, 'p-4'],
    [{ p: '.5' }, 'p-0.5'],
    [{ mt: '-2' }, '-mt-2'],
    [{ z: '1.5' }, 'z-1.5'],
    [{ rotate: '45' }, 'rotate-45'],
    [{ animationDelay: '200' }, '[animation-delay:200ms]'],
    [{ hover: { p: '.5' } }, 'hover:p-0.5'],
    [{ p: '4!' }, 'p-4!'],
    // No key brackets a number: a decimal, and every number on `aspect` and
    // `weight`, write the bare class, served or not.
    [{ grow: 2 }, 'grow-2'],
    [{ grow: '2' }, 'grow-2'],
    [{ grow: 2.5 }, 'grow-2.5'],
    [{ shrink: '2.5' }, 'shrink-2.5'],
    [{ flex: 1.5 }, 'flex-1.5'],
    [{ strokeWidth: 1.5 }, 'stroke-1.5'],
    [{ tabSize: '2.5' }, 'tab-2.5'],
    [{ aspect: 2 }, 'aspect-2'],
    [{ aspect: '1.6' }, 'aspect-1.6'],
    [{ weight: 700 }, 'font-700'],
    [{ weight: '700' }, 'font-700'],
    // Text keys keep their string.
    [{ content: '"4"' }, "content-['4']"],
    // Every lane prints a number as JavaScript does: the exponent below 1e-6
    // and from 1e21, the shortest digits that read back, and no integer cap.
    [{ opacity: '0.0000001' }, 'opacity-1e-7'],
    [{ grow: '0.0000005' }, 'grow-5e-7'],
    [{ opacity: '12345678901234567890' }, 'opacity-12345678901234567000'],
    [{ p: '1000000000000000000000' }, 'p-1e+21'],
    [{ p: 1e-7 }, 'p-1e-7'],
    [{ opacity: `1${'0'.repeat(400)}` }, 'opacity-Infinity'],
];

describe.each(CASES)('%j', (sz, expected) => {
    beforeEach(() => {
        __resetSzWarnDedupForTests();
    });

    it('lowers in the runtime core', () => {
        const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
        try {
            expect(transform(sz as SzObject).className).toBe(expected);
        } finally {
            spy.mockRestore();
        }
    });

    it.each(ENGINES)('lowers through the %s engine', (_name, engine) => {
        const source = `export const A = () => <div sz={${escapeUnsafeChars(JSON.stringify(sz))}} />;`;
        const { code = '' } = engine(source, { filename: '/p/src/Numeric.tsx' });
        expect(code).toContain(`className="${expected}"`);
    });
});

/**
 * The codes every lane reports for one sz object.
 *
 * @param sz - The object.
 * @returns Runtime codes, then each engine's.
 */
function codesFor(sz: Record<string, unknown>): string[][] {
    __resetSzWarnDedupForTests();
    const lines: string[] = [];
    const spy = vi.spyOn(console, 'warn').mockImplementation((line: string) => {
        lines.push(line);
    });
    try {
        transform(sz as SzObject);
    } finally {
        spy.mockRestore();
    }
    const source = `export const A = () => <div sz={${escapeUnsafeChars(JSON.stringify(sz))}} />;`;
    return [
        lines.map(szCodeOf),
        ...ENGINES.map(([, engine]) =>
            (engine(source, { filename: '/p/src/W.tsx' }).issues ?? []).map(issue => issue.code),
        ),
    ];
}

describe('a numeric string above 1 on a key CSS clamps at 1', () => {
    // The string is the number on Tailwind's percent scale, as the number is
    // (ADR 0042 §3), so nothing is clamped and nothing is reported.
    it.each([
        [{ opacity: '50' }, 'opacity-50'],
        [{ grayscale: '2' }, 'grayscale-2'],
        [{ backdropInvert: '1.5' }, 'backdrop-invert-1.5'],
        [{ hover: { sepia: '100' } }, 'hover:sepia-100'],
    ])('%j is the number on every lane, with no report', (sz, expected) => {
        expect(transform(sz as SzObject).className).toBe(expected);
        const source = `export const A = () => <div sz={${escapeUnsafeChars(JSON.stringify(sz))}} />;`;
        for (const [name, engine] of ENGINES) {
            const result = engine(source, { filename: '/p/src/C.tsx' });
            expect(result.code, name).toContain(`className="${expected}"`);
            expect(result.issues ?? [], name).toEqual([]);
        }
        for (const codes of codesFor(sz)) expect(codes).toEqual([]);
    });
});

describe('a runtime value on a factor key', () => {
    it.each(ENGINES)('goes through the factor helper on the %s engine', (_name, engine) => {
        const { code = '' } = engine(
            'export const A = ({ x }) => <div sz={{ opacity: x, leading: x, grow: x }} />;',
            { filename: '/p/src/R.tsx' },
        );
        expect(code).toContain('"--_sz-opacity": __szFactorVar(x, "opacity")');
        expect(code).toContain('"--_sz-leading": __szFactorVar(x, "leading")');
        expect(code).toContain('"--_sz-grow": x');
    });

    it.each(ENGINES)(
        'flags the factor helper only when it is called, on the %s engine',
        (_name, engine) => {
            const factor = engine('export const A = ({ x }) => <div sz={{ opacity: x }} />;', {
                filename: '/p/src/F.tsx',
            });
            expect(factor.usesFactorVar).toBe(true);
            expect(factor.usesSpacingVar).toBe(false);
            const other = engine('export const A = ({ x }) => <div sz={{ grow: x, p: x }} />;', {
                filename: '/p/src/G.tsx',
            });
            expect(other.usesFactorVar).toBe(false);
            expect(other.usesSpacingVar).toBe(true);
        },
    );

    it('reads a number and a numeric string on every factor key as its static class does', () => {
        for (const key of FACTOR_STRING_KEYS) {
            const leading = key === 'leading';
            expect(__szFactorVar(50, key), key).toBe(leading ? 'calc(50 * var(--spacing))' : '50%');
            expect(__szFactorVar('.5', key), key).toBe(
                leading ? 'calc(.5 * var(--spacing))' : '.5%',
            );
            expect(__szFactorVar('[.5]', key), key).toBe('.5');
        }
    });

    it('resolves a number or numeric string on the scale, a bracket as the CSS value', () => {
        expect(__szFactorVar(50, 'opacity')).toBe('50%');
        expect(__szFactorVar('0.5', 'opacity')).toBe('0.5%');
        expect(__szFactorVar('[0.5]', 'opacity')).toBe('0.5');
        expect(__szFactorVar(150, 'scale')).toBe('150%');
        expect(__szFactorVar(6, 'leading')).toBe('calc(6 * var(--spacing))');
        expect(__szFactorVar('1.5', 'leading')).toBe('calc(1.5 * var(--spacing))');
        expect(__szFactorVar('[1.5]', 'leading')).toBe('1.5');
        expect(__szFactorVar('normal', 'leading')).toBe('normal');
        expect(__szFactorVar('[]', 'opacity')).toBeUndefined();
        // Past f64, as the static class `opacity-Infinity` is: no value.
        expect(__szFactorVar(`1${'0'.repeat(400)}`, 'opacity')).toBeUndefined();
        expect(__szFactorVar('-1', 'opacity')).toBe('-1%');
        expect(__szFactorVar(Number.NaN, 'opacity')).toBeUndefined();
        expect(__szFactorVar(undefined, 'opacity')).toBeUndefined();
    });

    it('omits an empty value silently and warns once on a value with no CSS', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        for (const empty of [null, false, '']) {
            expect(__szFactorVar(empty, 'factorvartestkey')).toBeUndefined();
        }
        expect(warn).not.toHaveBeenCalled();
        expect(__szFactorVar({ sm: 0.5 }, 'factorvartestkey')).toBeUndefined();
        expect(__szFactorVar({ md: 1 }, 'factorvartestkey')).toBeUndefined();
        expect(warn).toHaveBeenCalledTimes(1);
        expect(String(warn.mock.calls[0]?.[0])).toContain('dynamic-unresolvable');
        warn.mockRestore();
    });
});

describe('a runtime numeric string on a spacing or unit key', () => {
    it('is the number, as the static `{ p: ".5" }` → `p-0.5` reads it', () => {
        expect(transform({ p: '.5' }).className).toBe('p-0.5');
        expect(__szSpacingVar('.5', 'p')).toBe('calc(.5 * var(--spacing))');
        expect(__szSpacingVar('-.5', 'mt')).toBe('calc(-.5 * var(--spacing))');
        expect(__szUnitVar('.5', 'deg', 'rotate')).toBe('.5deg');
        expect(__szUnitVar('-.5', 'ms', 'delay')).toBe('-.5ms');
    });
});
