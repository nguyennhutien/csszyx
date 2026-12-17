/**
 * What a dead number is told to be written as.
 *
 * The sweep asks the installed Tailwind about every sz key, so a suggestion
 * that lowers to another class, to a dead one, or to a declaration the
 * browser drops fails here. `css-tree`'s grammar is the independent judge of
 * what a property takes.
 */
import path from 'node:path';
import {
    BOOLEAN_SHORTHANDS,
    KNOWN_SPECIAL_PROPERTIES,
    PROPERTY_MAP,
    type SzObject,
    transform,
} from '@csszyx/compiler';
import { createEmittedClassOracle } from '@csszyx/tailwind-oracle';
import { lexer } from 'css-tree';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { deadClassDiagnostic, findDeadSzClasses } from '../src/dead-class.js';
import { candidateDeclarationsFromCss } from '../src/merge-signature.js';
import { FRACTION_PROPERTIES, numberClassOf, numberFixes } from '../src/number-fix.js';

let cssFor: (classes: readonly string[]) => Array<string | null>;

beforeAll(async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const repo = path.resolve(import.meta.dirname, '../../..');
    const oracle = await createEmittedClassOracle({
        resolveFrom: repo,
        css: '@import "tailwindcss";',
        cssBase: repo,
    });
    if (!oracle.ok) throw new Error(`expected a ready oracle, got skip: ${oracle.reason}`);
    cssFor = classes => oracle.cssFor(classes);
});

afterAll(() => {
    vi.restoreAllMocks();
});

const fixOf = (className: string) =>
    numberFixes([className], classes => [cssFor(classes)]).get(className);

describe('numberClassOf', () => {
    it.each([
        ['grow-2.5', 'grow-', '2.5', '', ''],
        ['hover:z-1.5!', 'hover:z-', '1.5', '', '!'],
        ['to-12.5%', 'to-', '12.5', '%', ''],
        ['-z-1.5', '-z-', '1.5', '', ''],
    ])('cuts %s around its number', (className, head, text, percent, important) => {
        expect(numberClassOf(className)).toEqual({ head, text, percent, important });
    });

    it.each(['break-bogus', 'p-[1.4]', '-5', '5', '', 'w-1/2', 'p-1.', 'p-.5', 'p-', 'z-[1-2]'])(
        'finds no number at the end of %j',
        className => {
            expect(numberClassOf(className)).toBeNull();
        },
    );

    it('reads a long class in linear time', () => {
        // 2 MB; a quadratic scan of either shape runs past the test's limit.
        expect(numberClassOf(`p-${'1'.repeat(2_000_000)}x`)).toBeNull();
        expect(numberClassOf(`${'-1'.repeat(1_000_000)}x`)).toBeNull();
    });
});

describe('numberFixes', () => {
    it.each([
        ['grow-2.5', { form: 'bracket', bracket: "'[2.5]'" }],
        ['font-450', { form: 'bracket', bracket: "'[450]'" }],
        ['aspect-1.6', { form: 'bracket', bracket: "'[1.6]'" }],
        ['md:grow-2.5!', { form: 'bracket', bracket: "'[2.5]'" }],
        ['to-12.5%', { form: 'unit', exact: "'12.5%'" }],
        ['rotate-12.5', { form: 'unit', exact: "'12.5deg'" }],
        ['duration-150.5', { form: 'unit', exact: "'150.5ms'" }],
        [
            'opacity-33.3',
            { form: 'unit-or-bracket', exact: "'33.3%'", bracket: "'[33.3]'", unit: '%' },
        ],
        // `z-[1.5]` is served and dropped by the browser.
        ['z-1.5', { form: 'nearest', nearest: ['z-1', 'z-2'] }],
        ['p-1.4', { form: 'nearest', nearest: ['p-1.25', 'p-1.5'] }],
        ['hover:z-1.5', { form: 'nearest', nearest: ['hover:z-1', 'hover:z-2'] }],
        // `m-0` writes `margin: 0px`, which says nothing of the scale's unit.
        ['m-0.3', { form: 'nearest', nearest: ['m-0.25', 'm-0.5'] }],
        ['-m-0.3', { form: 'nearest', nearest: ['-m-0.25', '-m-0.5'] }],
        // A negative gets the negatives the project serves, never a spelling
        // without its sign.
        ['-rotate-2.5', { form: 'nearest', nearest: ['-rotate-2', '-rotate-3'] }],
        ['hover:-scale-1.5', { form: 'nearest', nearest: ['hover:-scale-1', 'hover:-scale-2'] }],
    ])('answers %s from the classes next to it', (className, fix) => {
        expect(fixOf(className)).toEqual(fix);
    });

    // `font-weight` runs from 1 to 1000, so `font-[0.3]` is dropped.
    it.each(['break-bogus', 'nosuch-1.5', 'grow-[x]', 'font-0.3', 'font-1001'])(
        'has no answer for %s',
        className => {
            expect(fixOf(className)).toBeUndefined();
        },
    );

    it('asks nothing when no class ends in a number, and twice at most when some do', () => {
        const ask = vi.fn((classes: readonly string[]) => [cssFor(classes)]);
        numberFixes(['break-bogus'], ask);
        expect(ask).not.toHaveBeenCalled();
        numberFixes(['opacity-33.3', 'rotate-12.5', 'z-1.5'], ask);
        expect(ask).toHaveBeenCalledTimes(2);
    });

    it('names the nearest class when its CSS cannot be read for a unit', () => {
        // postcss refuses an unclosed block, so no unit is read from `z-1`.
        const fixes = numberFixes(['z-1.5'], classes => [
            classes.map(name => (name === 'z-1' ? '.z-1 { z-index: 1' : null)),
        ]);
        expect(fixes.get('z-1.5')).toEqual({ form: 'nearest', nearest: ['z-1'] });
    });

    it('counts a class one root serves as served', () => {
        const none = (classes: readonly string[]) => classes.map(() => null);
        const fixes = numberFixes(['grow-2.5'], classes => [none(classes), cssFor(classes)]);
        expect(fixes.get('grow-2.5')).toEqual({ form: 'bracket', bracket: "'[2.5]'" });
        expect(numberFixes(['grow-2.5'], () => []).size).toBe(0);
    });

    it('names only spellings that lower to a class the browser keeps, on every sz key', () => {
        const keys = [
            ...new Set([
                ...Object.keys(PROPERTY_MAP),
                ...BOOLEAN_SHORTHANDS,
                ...KNOWN_SPECIAL_PROPERTIES,
            ]),
        ].filter(key => key !== 'css');
        const lowered = keys.flatMap(key =>
            [0.3, 1.3, 2.5, 33.3, 450, -0.3, -2.5].map(value => ({
                key,
                value,
                className: transform({ [key]: value } as SzObject).className,
            })),
        );
        const served = cssFor(lowered.map(entry => entry.className));
        const dead = lowered.filter(
            ({ className }, index) =>
                className !== '' && !className.includes(' ') && served[index] === null,
        );
        const fixes = numberFixes(
            dead.map(entry => entry.className),
            classes => [cssFor(classes)],
        );
        const wrong: string[] = [];
        let checked = 0;
        for (const { key, value, className } of dead) {
            const fix = fixes.get(className);
            if (fix === undefined) continue;
            checked++;
            if (fix.form === 'nearest') {
                if (cssFor(fix.nearest).includes(null)) wrong.push(`${className}: nearest is dead`);
                continue;
            }
            if ('exact' in fix) wrong.push(...meaningOf(key, value, fix.exact));
            const spellings = [
                'exact' in fix ? fix.exact : null,
                'bracket' in fix ? fix.bracket : null,
            ].filter(spelling => spelling !== null);
            for (const spelling of spellings) {
                const written = transform({ [key]: spelling.slice(1, -1) } as SzObject).className;
                const css = written === '' ? null : (cssFor([written])[0] as string | null);
                const declarations = candidateDeclarationsFromCss(written, css) ?? [];
                const own = declarations.filter(({ property }) => !property.startsWith('--'));
                const dropped = own.filter(
                    entry =>
                        !entry.value.includes('var(') &&
                        lexer.matchProperty(entry.property, entry.value).error !== null,
                );
                if (declarations.length === 0 || dropped.length > 0) {
                    wrong.push(`${key}: ${value} → ${spelling} → ${written || 'no class'}`);
                }
            }
        }
        expect(wrong).toEqual([]);
        expect(checked).toBeGreaterThan(100);
    });

    /**
     * What is wrong with an exact spelling's meaning: a lost sign, or a unit
     * the key's scale does not write its whole numbers with. The scale is
     * read from the served whole numbers on each side, as the author meant
     * the number on that scale.
     *
     * @param key - The sz key.
     * @param value - The number written.
     * @param exact - The spelling the help names.
     * @returns The problems, none when it means the same.
     */
    function meaningOf(key: string, value: number, exact: string): string[] {
        const problems: string[] = [];
        if (value < 0 && !exact.startsWith("'-"))
            problems.push(`${key}: ${value} → ${exact} drops the sign`);
        const unit = /^'-?\d+(?:\.\d+)?([^\d.']*)'$/.exec(exact)?.[1] ?? '';
        const parts = numberClassOf(transform({ [key]: Math.abs(value) } as SzObject).className);
        if (parts === null) return problems;
        for (const whole of [Math.floor(Math.abs(value)), Math.ceil(Math.abs(value))]) {
            if (whole === 0) continue;
            const neighbour = `${parts.head}${whole}${parts.percent}`;
            const css = cssFor([neighbour])[0];
            if (css != null && !css.includes(`${whole}${unit}`)) {
                problems.push(
                    `${key}: ${value} → ${exact}, where \`${neighbour}\` writes no ${whole}${unit}`,
                );
            }
        }
        return problems;
    }

    it('lists every property a bracketed fraction sets that takes one, and no other', () => {
        const classes = [...new Set(Object.values(PROPERTY_MAP))].map(prefix => `${prefix}-[1.5]`);
        const takes = cssFor(classes).flatMap((css, index) =>
            (candidateDeclarationsFromCss(classes[index] as string, css) ?? [])
                .filter(({ property, value }) => value === '1.5' && !property.startsWith('--'))
                .filter(({ property }) => lexer.matchProperty(property, '1.5').error === null)
                .map(({ property }) => property),
        );
        // `animation: 1.5` is a repeat count for no animation: valid, and it
        // styles nothing, so a bracket is no way out for `animate`.
        const expected = new Set(takes);
        expect(expected.delete('animation')).toBe(true);
        expect([...FRACTION_PROPERTIES].sort()).toEqual([...expected].sort());
    });
});

describe('a dead number in the report', () => {
    it('carries the fix the project shows, and the general advice when it shows none', () => {
        const model = {
            cssPerRoot: (classes: readonly string[]) => [cssFor(classes)],
            inert: () => [],
            unserved: (classes: readonly string[]) => {
                const css = cssFor(classes);
                return classes.filter((_, index) => css[index] === null);
            },
        };
        const findings = findDeadSzClasses(
            model,
            new Map([
                ['grow-2.5', 'src/A.tsx'],
                ['nosuch-1.5', 'src/A.tsx'],
                ['break-bogus', 'src/A.tsx'],
                ['p-4', 'src/A.tsx'],
            ]),
        );
        expect(findings.map(deadClassDiagnostic)).toEqual([
            { code: 'dead-class', args: { form: 'value', className: 'break-bogus' } },
            {
                code: 'dead-class',
                args: { className: 'grow-2.5', form: 'bracket', bracket: "'[2.5]'" },
            },
            { code: 'dead-class', args: { form: 'number', className: 'nosuch-1.5' } },
        ]);
    });
});
