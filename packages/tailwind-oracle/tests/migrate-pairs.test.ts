/**
 * Two utilities that set one CSS property look the same on the page after
 * `csszyx migrate`, in either order.
 *
 * In a `className` the stylesheet decides between `p-4` and `px-2`; in an `sz`
 * object the order written does, and one key holds one value. So migrate
 * orders the keys, and where no order gives the page it leaves both classes in
 * `className`. Every kind of utility the pinned Tailwind serves is paired with
 * every other that sets one of its properties, and with the classes no key
 * takes: an arbitrary property, and the colour of one logical border side.
 * Such a class stays in `className`, where an `sz` class may cover it.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import { transform } from '@csszyx/compiler';
import { beforeAll, describe, expect, it } from 'vitest';

import { migrateRustClassName } from '../../compiler/src/migrate-rust.js';
import { sortStrings } from '../../compiler/src/sort.js';
import { LONGHANDS } from '../../unplugin/src/longhand-table.generated.js';
import {
    candidateDeclarationsFromCss,
    horizontalProperty,
    type MergeSignature,
    mergeSignatureFromCss,
    removedByMerge,
    removedByOverride,
} from '../../unplugin/src/merge-signature.js';

const REPO = path.resolve(import.meta.dirname, '../../..');

/** Values of every functional utility besides the ones Tailwind suggests. */
const ARBITRARY = ['[var(--v)]', '(--v)', '[length:var(--v)]', '[color:var(--v)]'];

/**
 * Classes migrate reads by a shorter prefix, so onto a key that is not the one
 * of their property: each lowers back to itself. All but the last are v3 names
 * that v4 still serves.
 */
const ON_ANOTHER_KEY =
    /^(bg-gradient-to-|decoration-(slice|clone)$|overflow-ellipsis$|bg-position-)/;

/** Classes migrate has no key for, which lists in real projects hold. */
const WITHOUT_A_KEY = /^(border-(bs|be|s|e)-[a-z]+(-\d+)?|\[[a-z-]+:inherit\])$/;

/**
 * A key whose keyword or arbitrary value replaces the property that the keys
 * beside it build up: `touch-none` beside `touch-pan-x`.
 */
const KEYWORD_FAMILIES = {
    nums: 'numFigure numFraction numOrdinal numSlashedZero numSpacing',
    touch: 'touchPanX touchPanY touchPinchZoom',
    contain: 'containLayout containPaint containSize containStyle',
    scale: 'scaleX scaleY scaleZ',
    translate: 'translateX translateY translateZ',
    transform: 'rotateX rotateY rotateZ skewX skewY',
    filter: 'blur brightness contrast dropShadow grayscale hueRotate invert saturate sepia',
    backdropFilter:
        'backdropBlur backdropBrightness backdropContrast backdropGrayscale backdropHueRotate ' +
        'backdropInvert backdropOpacity backdropSaturate backdropSepia',
};

/** Two keys of one CSS property, neither a part of the other. */
const ONE_PROPERTY = [
    'blockSize h',
    'borderB borderBe',
    'borderBs borderT',
    'bottom insetBe',
    'col colSpan',
    'inlineSize w',
    'insetBs top',
    'maxBlockSize maxH',
    'maxInlineSize maxW',
    'mb mbe',
    'mbs mt',
    'minBlockSize minH',
    'minInlineSize minW',
    'pb pbe',
    'pbs pt',
    'row rowSpan',
    'scrollMb scrollMbe',
    'scrollMbs scrollMt',
    'scrollPb scrollPbe',
    'scrollPbs scrollPt',
];

/** What one class does: its merge signature, and a value per longhand. */
interface Style {
    signature: MergeSignature;
    values: Map<string, string>;
}

/** A utility to pair, with the sz keys migrate reads it onto: none when it stays. */
interface Sample {
    name: string;
    keys: string;
    values: Map<string, string>;
}

interface Design {
    getClassList: () => Array<[string, unknown]>;
    getClassOrder: (classes: string[]) => Array<[string, bigint | null]>;
    candidatesToCss: (classes: string[]) => Array<string | null>;
    utilities: { keys: (kind: 'static' | 'functional') => Iterable<string> };
}

let design: Design;
let samples: Sample[];
const styles = new Map<string, Style | null>();
const positions = new Map<string, bigint>();

/**
 * Reads what a class does, asking Tailwind once per class.
 *
 * @param name - The class.
 * @returns Its style, or `null` when it is none of Tailwind's.
 */
function styleOf(name: string): Style | null {
    const known = styles.get(name);
    if (known !== undefined) return known;
    const css = design.candidatesToCss([name])[0] ?? null;
    const signature = mergeSignatureFromCss(name, css);
    const declarations = candidateDeclarationsFromCss(name, css);
    const style =
        signature && declarations
            ? {
                  signature,
                  values: new Map(
                      declarations.flatMap(({ context, property, value }) =>
                          [...(LONGHANDS.get(property) ?? [property])].map(
                              longhand =>
                                  [
                                      `${context} ${horizontalProperty(longhand, 'ltr')}`,
                                      `${property}: ${value}`,
                                  ] as const,
                          ),
                      ),
                  ),
              }
            : null;
    styles.set(name, style);
    return style;
}

/**
 * Reads the signature the merge compares classes by.
 *
 * @param name - The class.
 * @returns Its signature, or `null` when it is none of Tailwind's.
 */
const signatureOf = (name: string): MergeSignature | null => styleOf(name)?.signature ?? null;

/**
 * Asks Tailwind where classes stand in its stylesheet. Each answer counts from
 * the classes of one question, so a new class asks about every one again: the
 * setup asks once for all it will need.
 *
 * @param classes - The classes the caller compares next.
 */
function order(classes: readonly string[]): void {
    const fresh = classes.filter(name => !positions.has(name));
    if (fresh.length === 0) return;
    const all = [...positions.keys(), ...fresh];
    for (const [name, at] of design.getClassOrder(all)) positions.set(name, at ?? 0n);
}

/**
 * Works out what an element with these classes shows. `--tw-leading` is left
 * out, since a joined `text-sm/6` sets the line height without it.
 *
 * @param classes - The element's classes.
 * @returns Per property, the value of the class the stylesheet puts last.
 */
function shown(classes: readonly string[]): Map<string, string> {
    order(classes);
    const values = new Map<string, string>();
    const at = (name: string) => Number(positions.get(name));
    for (const name of [...classes].sort((a, b) => at(a) - at(b))) {
        for (const [property, value] of styleOf(name)?.values ?? []) {
            if (!property.endsWith('--tw-leading')) values.set(property, value);
        }
    }
    return values;
}

/**
 * Migrates a `className` and builds what migrate wrote.
 *
 * @param className - The classes as the author wrote them.
 * @returns The classes the element has after the build.
 */
function built(className: string): string[] {
    const { szObject, unrecognized } = migrateRustClassName(className);
    const written = transform(szObject).className.split(' ').filter(Boolean);
    const dropped = new Set(removedByMerge(written, signatureOf));
    const overridden = new Set(removedByOverride(unrecognized, written, signatureOf));
    return [
        ...unrecognized.filter(name => !overridden.has(name)),
        ...written.filter(name => !dropped.has(name)),
    ];
}

/**
 * Compares what two elements show.
 *
 * @param before - Per property, the value one shows.
 * @param after - Per property, the value the other shows.
 * @returns The first property they differ in, or `null`.
 */
function difference(before: Map<string, string>, after: Map<string, string>): string | null {
    for (const property of new Set([...before.keys(), ...after.keys()])) {
        if (before.get(property) !== after.get(property)) return property.trim();
    }
    return null;
}

/**
 * Describes an sz value without the values themselves.
 *
 * @param value - The sz value.
 * @returns Its keys, and the type of each value.
 */
function shapeOf(value: unknown): string {
    if (value === null || typeof value !== 'object') return typeof value;
    const members = Object.entries(value).map(([key, inner]) => `${key}:${shapeOf(inner)}`);
    return `{${members}}`;
}

beforeAll(async () => {
    const require = createRequire(path.join(REPO, 'package.json'));
    design = await require('tailwindcss').__unstable__loadDesignSystem(
        readFileSync(require.resolve('tailwindcss/index.css'), 'utf8'),
    );
    const listed = design.getClassList().map(([name]) => name);
    // Every colour utility takes each palette colour alike, and they are most
    // of the list: two of them stand for the rest.
    const palette = new Set(
        listed.flatMap(name => (name.endsWith('-950') ? name.split('-').slice(-2, -1) : [])),
    );
    const isNeeded = (name: string) => {
        const [color = '', step] = name.split('-').slice(-2);
        return !palette.has(color) || (step === '500' && (color === 'red' || color === 'blue'));
    };
    const names = new Set([
        ...listed.filter(isNeeded),
        ...design.utilities.keys('static'),
        ...[...design.utilities.keys('functional')].flatMap(root =>
            ARBITRARY.map(value => `${root}-${value}`),
        ),
        ...new Set(
            [...LONGHANDS].flatMap(([property, parts]) =>
                [property, ...parts].map(name => `[${name}:inherit]`),
            ),
        ),
    ]);
    order([...names]);
    // Two values of each shape: one key written twice is a pair too.
    const perShape = new Map<string, number>();
    samples = [...names].flatMap(name => {
        const style = ON_ANOTHER_KEY.test(name) ? null : styleOf(name);
        if (style === null) return [];
        const { szObject, unrecognized } = migrateRustClassName(name);
        const converts = unrecognized.length === 0 && Object.keys(szObject).length > 0;
        if (!converts && !WITHOUT_A_KEY.test(name)) return [];
        const rules = JSON.stringify(style.signature.rules).replaceAll(name, '&');
        const shape = `${name.startsWith('-')} ${unrecognized.length} ${shapeOf(szObject)} ${rules}`;
        const count = perShape.get(shape) ?? 0;
        perShape.set(shape, count + 1);
        // A class whose sz writes another spelling of it is not a pair's subject.
        if (count >= 2 || difference(shown([name]), shown(built(name)))) return [];
        return [{ name, keys: Object.keys(szObject).join(), values: style.values }];
    });
}, 60_000);

/**
 * Pairs the samples that set one property, in both orders.
 *
 * @yields {[Sample, Sample]} Two samples.
 */
function* pairs(): Generator<[Sample, Sample]> {
    const byProperty = new Map<string, Sample[]>();
    for (const sample of samples) {
        for (const property of sample.values.keys()) {
            byProperty.set(property, [...(byProperty.get(property) ?? []), sample]);
        }
    }
    for (const first of samples) {
        const rivals = new Set([...first.values.keys()].flatMap(key => byProperty.get(key) ?? []));
        rivals.delete(first);
        for (const second of rivals) yield [first, second];
    }
}

describe('a pair of utilities on one property', () => {
    it('looks the same after migrate', () => {
        const changed: string[] = [];
        let count = 0;
        for (const [first, second] of pairs()) {
            count++;
            const className = `${first.name} ${second.name}`;
            const property = difference(shown([first.name, second.name]), shown(built(className)));
            if (property) changed.push(`${className} (${property})`);
        }

        expect(samples.length).toBeGreaterThan(1_300);
        expect(samples.filter(({ keys }) => !keys).length).toBeGreaterThan(250);
        expect(count).toBeGreaterThan(40_000);
        expect(`${changed.length} changed: ${changed.slice(0, 20).join(', ')}`).toBe('0 changed: ');
    }, 60_000);

    it('stays in `className` only where two keys cannot share an `sz` object', () => {
        const staying = new Set<string>();
        for (const [first, second] of pairs()) {
            if (first.keys === second.keys || !first.keys || !second.keys) continue;
            const { unrecognized } = migrateRustClassName(`${first.name} ${second.name}`);
            if (unrecognized.length > 0) {
                staying.add(sortStrings([first.keys, second.keys]).join(' '));
            }
        }

        const families = Object.entries(KEYWORD_FAMILIES).flatMap(([keyword, groups]) =>
            groups.split(' ').map(group => sortStrings([keyword, group]).join(' ')),
        );
        expect(sortStrings(staying)).toEqual(sortStrings([...families, ...ONE_PROPERTY]));
    }, 60_000);
});
