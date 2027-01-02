/**
 * What the editor suggests is what the `SzProps` type takes and Tailwind
 * serves, in both directions.
 *
 * In a typed file TypeScript completes a value from the type. The language
 * plugin and the VS Code extension answer everywhere else, from the metadata
 * package, so a key or a keyword added to the type has to reach that list, and
 * nothing in the list may be a value the type refuses or that gives no CSS.
 */
import { fileURLToPath } from 'node:url';

import { transform } from '@csszyx/compiler';
import { createEmittedClassOracle } from '@csszyx/tailwind-oracle';
import { objectValueForm, valueSuggestionsFor } from '@csszyx/tooling-metadata';
import ts from 'typescript';
import { beforeAll, describe, expect, it } from 'vitest';

import { refusedBySzProps } from '../../tailwind-oracle/tests/sz-props-check.js';
import { readSzType } from '../../tooling-metadata/scripts/sz-type.mjs';
import { buildSzKeyEntries } from '../../ts-plugin/src/completions.js';

const PACKAGE_DIR = fileURLToPath(new URL('..', import.meta.url));
const SZ_TYPE = readSzType();
/** Every key the language plugin offers, in its order. */
const OFFERED = buildSzKeyEntries({
    tsMod: ts as never,
    limit: Number.MAX_SAFE_INTEGER,
    replacementSpan: { start: 0, length: 0 },
}).map(({ name }) => name);

/** The keys whose keywords the lowering takes with a second key beside them. */
const PAIRED_KEYS: ReadonlySet<string> = new Set(['snapStrictness']);

/** Keys whose value is free text: CSS declarations, and an OpenType feature list. */
const FREE_TEXT_KEYS: ReadonlySet<string> = new Set(['css', 'fontFeatures']);

/**
 * @param value - A suggested value.
 * @returns The keyword or number as it is written in an `sz` object.
 */
const literal = (value: string): string | number =>
    value !== '' && Number.isFinite(Number(value)) ? Number(value) : value;

/** The classes of `{ [key]: value }` that give no CSS, or `null` when each gives some. */
let deadClass: (key: string, value: unknown) => string | null;

beforeAll(async () => {
    const oracle = await createEmittedClassOracle({
        resolveFrom: PACKAGE_DIR,
        css: '@import "tailwindcss";',
        cssBase: PACKAGE_DIR,
    });
    if (!oracle.ok) throw new Error(`expected a ready oracle, got: ${oracle.reason}`);
    deadClass = (key, value) => {
        const { className } = transform({ [key]: value } as never);
        if (!className) return '(no class)';
        const dead = oracle.findDead(className.split(' '));
        return dead.length > 0 ? dead.join(' ') : null;
    };
});

describe('editor suggestions follow the SzProps type', () => {
    it('offers every key the type declares, and no other', () => {
        expect([...SZ_TYPE.keys()].filter(key => !OFFERED.includes(key))).toEqual([]);
        expect(OFFERED.filter(key => !SZ_TYPE.has(key))).toEqual([]);
        expect(new Set(OFFERED).size).toBe(OFFERED.length);
    });

    it('names the spacing scale on every key that takes one', () => {
        // A bare `number` in the union takes the numbers in, and a completion
        // then has none to offer.
        const scale = SZ_TYPE.get('p')?.numbers ?? [];
        expect(scale.length).toBeGreaterThan(30);
        const bare = ['inset', 'start', 'insetBs', 'top', 'm', 'mx', 'mbe', 'spaceX'].filter(
            key => SZ_TYPE.get(key)?.numbers.length !== scale.length,
        );
        expect(bare).toEqual([]);
    });

    it('names no value in the type that gives no CSS', () => {
        const dead = [...SZ_TYPE]
            .filter(([key]) => !PAIRED_KEYS.has(key))
            .flatMap(([key, { keywords, numbers }]) =>
                [...keywords, ...numbers].flatMap(value => {
                    const className = deadClass(key, literal(value));
                    return className === null ? [] : [`${key}: ${value} → ${className}`];
                }),
            );
        expect(dead).toEqual([]);
    });

    it('names no breakpoint variant in the type that Tailwind does not serve', () => {
        const breakpoint = /^@?(?:max)?(?:sm|md|lg|\d?xl)$/i;
        const variants = [...SZ_TYPE.keys()].filter(key => breakpoint.test(key));
        expect(variants).toContain('maxXl');
        expect(variants.filter(key => deadClass(key, { p: 4 }) !== null)).toEqual([]);
    });

    it('suggests every keyword and number the type names', () => {
        const missing = [...SZ_TYPE].flatMap(([key, { keywords, numbers }]) => {
            const suggested = new Set(valueSuggestionsFor(key));
            return [...keywords, ...numbers]
                .filter(value => !suggested.has(value))
                .map(value => `${key}: '${value}'`);
        });
        expect(missing).toEqual([]);
    });

    it('suggests no value the type refuses', () => {
        const suggested = [...SZ_TYPE.keys()].flatMap(key =>
            valueSuggestionsFor(key).map(value => ({ at: key, sz: { [key]: literal(value) } })),
        );
        expect(suggested.length).toBeGreaterThan(5000);
        expect(refusedBySzProps(suggested)).toEqual([]);
    });

    it('suggests no value that gives no CSS', () => {
        const dead = [...SZ_TYPE.keys()]
            .filter(key => !PAIRED_KEYS.has(key))
            .flatMap(key =>
                valueSuggestionsFor(key).flatMap(value => {
                    const className = deadClass(key, literal(value));
                    return className === null ? [] : [`${key}: '${value}' → ${className}`];
                }),
            );
        expect(dead).toEqual([]);
    });

    it('suggests only sizes a shadow with an opacity has', () => {
        const sizes = [...SZ_TYPE.keys()].flatMap(key => {
            const [size, op, ...rest] = objectValueForm(key)?.members ?? [];
            if (size?.name !== 'size' || op?.name !== 'op' || rest.length > 0) return [];
            return size.values.map(value => ({ key, form: { size: value, op: 50 } }));
        });
        expect([...new Set(sizes.map(({ key }) => key))].sort()).toEqual([
            'dropShadow',
            'insetShadow',
            'shadow',
            'textShadow',
        ]);
        expect(sizes.filter(({ key, form }) => deadClass(key, form) !== null)).toEqual([]);
        expect(
            refusedBySzProps(sizes.map(({ key, form }) => ({ at: key, sz: { [key]: form } }))),
        ).toEqual([]);
    });

    it('has a suggestion for every key that takes a value', () => {
        const silent = [...SZ_TYPE]
            .filter(
                ([key, { holdsStyles, takesTrue }]) =>
                    !holdsStyles &&
                    !takesTrue &&
                    !FREE_TEXT_KEYS.has(key) &&
                    objectValueForm(key) === null &&
                    valueSuggestionsFor(key).length === 0,
            )
            .map(([key]) => key);
        expect(silent).toEqual([]);
    });
});
