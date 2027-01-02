/**
 * Migrate, then lower: the class a user had must be the class they get back.
 *
 * A wrong migrate is silent. `block-1/2` became `{ blockSize: 1 }` and
 * `content-center-safe` became the CSS `content` property: both compile, both
 * emit a class, and neither is the class the user wrote. Lowering the migrated
 * object on both engine artifacts and comparing against the original catches
 * that shape, where a migrate-only assertion would just pin the wrong answer.
 */
import { describe, expect, it } from 'vitest';

import { escapeUnsafeChars } from '../../core/tests/helpers/sz-fuzz.js';
import { migrateRustClassName } from '../src/migrate-rust.js';
import { captureWarnings, ENGINES, expectParity } from './engine-parity-harness.js';

/**
 * Migrate one class and lower the result on both artifacts.
 *
 * @param className - One Tailwind utility class.
 * @param lowered - The class the lowering writes back, when it spells the
 *   utility another way every Tailwind v4 serves (`inset-s-4` → `start-4`).
 */
function expectRoundTrip(className: string, lowered = className): void {
    const { szObject } = migrateRustClassName(className);
    expectParity(escapeUnsafeChars(JSON.stringify(szObject)), lowered);
}

/** Every logical size key, by its Tailwind prefix. */
const LOGICAL_SIZE_PREFIXES = [
    'block',
    'inline',
    'min-block',
    'max-block',
    'min-inline',
    'max-inline',
] as const;

/**
 * Every logical inset side that takes a fraction, and the prefix the lowering
 * writes for it: `inset-s-*` / `inset-e-*` are Tailwind 4.2+'s names for
 * `start-*` / `end-*`, which every v4 serves, so migrate reads either and the
 * lowering writes the one every v4 serves.
 */
const LOGICAL_INSET_PREFIXES = [
    ['inset-s', 'start'],
    ['inset-e', 'end'],
    ['start', 'start'],
    ['end', 'end'],
    ['inset-bs', 'inset-bs'],
    ['inset-be', 'inset-be'],
] as const;

/** Every align-content keyword Tailwind 4.3 serves on `content-*`. */
const ALIGN_CONTENT_KEYWORDS = [
    'normal',
    'center',
    'center-safe',
    'start',
    'end',
    'end-safe',
    'between',
    'around',
    'evenly',
    'baseline',
    'stretch',
] as const;

/**
 * A negative of each utility the compiler writes one for, which migrate read
 * from its own hand copy of the list until that copy fell behind.
 */
const NEGATIVE_CLASSES = [
    '-scale-50',
    '-scale-x-50',
    '-scale-y-50',
    '-scale-z-50',
    '-translate-z-4',
    '-outline-offset-2',
    '-underline-offset-2',
    '-scroll-ms-4',
    '-scroll-me-4',
    '-scroll-mbs-4',
    '-scroll-mbe-4',
] as const;

describe('migrate → lower reproduces the original class', () => {
    it.each(NEGATIVE_CLASSES)('%s', className => {
        expectRoundTrip(className);
    });

    describe.each(LOGICAL_SIZE_PREFIXES)('%s', prefix => {
        it.each(['1/2', '1/3', '2/3', '3/4', '4', 'full'])(`${prefix}-%s`, value => {
            expectRoundTrip(`${prefix}-${value}`);
        });
    });

    describe.each(LOGICAL_INSET_PREFIXES)('%s', (prefix, written) => {
        it.each(['1/2', '1/4', '4'])(`${prefix}-%s`, value => {
            expectRoundTrip(`${prefix}-${value}`, `${written}-${value}`);
        });
    });

    it.each(ALIGN_CONTENT_KEYWORDS)('content-%s', keyword => {
        expectRoundTrip(`content-${keyword}`);
    });
});

/**
 * Classes whose bracket, type hint or `!` migrate read onto the wrong key or
 * spelling: each must lower back to the class written, or one Tailwind reads
 * as the same utility, with nothing reported on any lane.
 */
const BRACKETED_CLASSES = [
    // class, the class the migrated object writes
    ['text-[length:13px]', 'text-[13px]'],
    ['text-[color:red]', 'text-[red]'],
    ['font-[family-name:x]', 'font-[x]'],
    ['!p-[10px]', 'p-[10px]!'],
    ['!font-bold', 'font-bold!'],
    ['bg-[var(--v)]', 'bg-(--v)'],
    ['p-[var(--my-pad)]', 'p-(--my-pad)'],
    ['origin-[0]', 'origin-[0]'],
    ['transition-[width]', 'transition-[width]'],
    ['bg-[top]', 'bg-[top]'],
    ['font-[Inter]', 'font-[Inter]'],
    ['break-words', 'break-words'],
    ['bg-red-500/50!', 'bg-red-500/50!'],
    ['bg-linear-to-r!', 'bg-linear-to-r!'],
] as const;

describe('migrate → lower writes a bracketed class back with no report', () => {
    it.each(BRACKETED_CLASSES)('%s → %s', (className, lowered) => {
        const { szObject, unrecognized } = migrateRustClassName(className);
        expect(unrecognized).toEqual([]);
        const sz = JSON.stringify(szObject);
        expectParity(escapeUnsafeChars(sz), lowered);
        for (const [name, engine] of ENGINES) {
            const run = captureWarnings(
                engine,
                `export const A = () => <div sz={${escapeUnsafeChars(sz)}} />;`,
                '/p/src/M.tsx',
            );
            expect(run.warnings, `${name} — ${sz}`).toEqual([]);
        }
    });

    it.each(['text-[length:var(--x)]', '!p-4!'])('%s stays in className', className => {
        expect(migrateRustClassName(className).unrecognized).toEqual([className]);
    });
});

/**
 * A number alone in brackets keeps them (ADR 0042): `font-[700]` is
 * `weight: '[700]'`, since `weight: 700` writes `font-700`. The brackets are
 * the only spelling of the class, so nothing is reported.
 */
describe('migrate → lower keeps the brackets of a number alone', () => {
    it.each(['font-[700]', 'aspect-[2.5]', 'grow-[2.5]', 'scale-[1.5]', 'opacity-[0.5]'])(
        '%s',
        className => {
            const { szObject, unrecognized } = migrateRustClassName(className);
            expect(unrecognized).toEqual([]);
            const sz = JSON.stringify(szObject);
            expect(sz).toMatch(/:"\[[-.\d]+\]"/);
            expectParity(escapeUnsafeChars(sz), className);
            for (const [name, engine] of ENGINES) {
                const run = captureWarnings(
                    engine,
                    `export const A = () => <div sz={${escapeUnsafeChars(sz)}} />;`,
                    '/p/src/M.tsx',
                );
                expect(run.warnings, `${name} — ${sz}`).toEqual([]);
            }
        },
    );
});

describe('migrate → lower keeps a has under not or a named scope', () => {
    it.each([
        'not-has-checked:p-4',
        'not-has-focus-visible:p-4',
        'not-has-[img]:p-4',
        'group-has-checked/card:p-4',
        'group-has-[img]/card:p-4',
        'peer-has-focus-visible/card:p-4',
        // A custom selector keeps its brackets, and an attribute compound has
        // no sz key that reads it back.
        'not-has-[:nth-child(2)]:p-4',
        'not-has-[:not(:checked)]:p-4',
        'not-has-[:hover]:p-4',
        'has-[input:disabled]:p-4',
        'has-[>img]:p-4',
        'has-[[data-a]:hover]:p-4',
        "has-[[type='a:b']]:p-4",
        'group-[:checked]/card:p-4',
        'peer-has-[a:hover]/card:p-4',
        'not-has-aria-checked:p-4',
        'not-has-data-[x]:p-4',
        // A bracket around a compound or variant name is an element, which
        // `has: { checked }` would write as the compound.
        'not-has-[checked]:p-4',
        'not-has-[sm]:p-4',
        // A compound of another family and an empty argument are no `has`
        // argument an sz key writes back.
        'not-has-:p-4',
        'not-has-in-focus:p-4',
        'not-has-group-has-checked:p-4',
        'not-has-nth-3:p-4',
        'not-has-nth-[2n]:p-4',
        'not-has-not-checked:p-4',
        'not-has-in-[.x]:p-4',
        'not-has-in-checked:p-4',
        'not-has-group-hover:p-4',
        'not-has-peer-checked:p-4',
        'not-has-not-hover:p-4',
        'not-has-has-checked:p-4',
        'not-has-supports-[display:grid]:p-4',
    ])('%s', className => {
        expectRoundTrip(className);
    });
});

/**
 * Class strings whose classes share a prefix, or read as another key's value
 * until the rules looked at the number: the object, then what stays in
 * `className`.
 */
const SHARED_PREFIX_CLASSES: [string, object, string[]?][] = [
    ...['X', 'Y', 'T', 'R', 'B', 'L'].flatMap((side): [string, object][] => {
        const prefix = `border-${side.toLowerCase()}`;
        const both = { [`border${side}`]: 2, [`border${side}Color`]: 'red-500' };
        return [
            [`${prefix}-2 ${prefix}-red-500`, both],
            [`${prefix}-red-500 ${prefix}-2`, both],
            [`hover:${prefix}-2 hover:${prefix}-red-500`, { hover: both }],
        ];
    }),
    [
        'border-t border-t-gray-200/50',
        { borderT: true, borderTColor: { color: 'gray-200', op: 50 } },
    ],
    ['border-b-[3px] border-b-[#fff]', { borderB: '3px', borderBColor: '#fff' }],
    ['border-l-(length:--w) border-l-(--c)', { borderL: '--w', borderLColor: '--c' }],
    ['border-3 border-red-500', { border: 3, borderColor: 'red-500' }],
    ['border-s-2 border-s-red-500', { borderS: 2 }, ['border-s-red-500']],
    ['border-be-red-500 border-be-3', { borderBe: 3 }, ['border-be-red-500']],
    ['decoration-3 decoration-red-500', { decorationThickness: 3, decorationColor: 'red-500' }],
    ['decoration-from-font', { decorationThickness: 'from-font' }],
    ['transition-none transition-discrete', { transition: 'none', transitionBehavior: 'discrete' }],
    ['bg-red-500 bg-[3px]', { bg: 'red-500', bgPos: '3px' }],
    ['break-all break-words', {}, ['break-all', 'break-words']],
    ['md:break-words break-all', { md: { break: 'words' }, break: 'all' }],
];

describe('migrate keeps both classes of one prefix', () => {
    it.each(SHARED_PREFIX_CLASSES)('%s', (className, sz, kept = []) => {
        const { szObject, unrecognized } = migrateRustClassName(className);
        expect(szObject).toEqual(sz);
        expect(unrecognized).toEqual(kept);
        const rest = className.split(' ').filter(name => !kept.includes(name));
        if (rest.length === 0) return;
        const source = `export const A = () => <div sz={${escapeUnsafeChars(JSON.stringify(szObject))}} />;`;
        for (const [name, engine] of ENGINES) {
            const run = captureWarnings(engine, source, '/p/src/M.tsx');
            expect(run.className?.split(' ').sort(), name).toEqual([...rest].sort());
            expect(run.warnings, name).toEqual([]);
        }
    });
});
