/**
 * The rules of an `sz` array, held on every sz key.
 *
 * The array merge was first tested on `p`, `color` and `bg`, and three review
 * passes each found a key or a level those cases did not reach. A rule about
 * "a key" is a claim about every key, so each one is checked here over every
 * key that has two scalar cases in the generated key fixture (the snippets'
 * own rows), on both engine artifacts and on the run-time merge:
 *
 * - later wins: `[{ k: a }, { k: b }]` lowers to what `{ k: b }` lowers to;
 * - siblings stay: `[{ k: a }, { j: b }]` lowers to what `{ k: a, j: b }` does;
 * - importance: `[{ k: 'a!' }, { k: b }]` keeps both classes. The engine only:
 *   the run-time merge returns one object, which holds one value per key.
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { jsLiteral } from '../../../scripts/js-literal.mjs';
import { deepMergeSzObjects, type SzObject, transform } from '../src/transform-core.js';
import { ENGINES } from './engine-parity-harness.js';

interface KeyCases {
    keys: Record<string, { forward: Array<{ sz: SzObject; class: string }> }>;
}

const FIXTURE = JSON.parse(
    readFileSync(new URL('../../cli/tests/generated/sz-key-cases.json', import.meta.url), 'utf8'),
) as KeyCases;

/** One key with two of its documented scalar values. */
interface KeyPair {
    key: string;
    a: string | number;
    b: string | number;
}

// Every key with a scalar value that carries no `!` of its own. `b` is a
// second value where the fixture has one, and `a` again where it has not:
// the importance rule needs one value only.
const PAIRS: KeyPair[] = Object.entries(FIXTURE.keys).flatMap(([key, { forward }]) => {
    const values = forward
        .filter(entry => Object.keys(entry.sz).length === 1)
        .map(entry => entry.sz[key])
        .filter(
            (value): value is string | number =>
                (typeof value === 'string' || typeof value === 'number') &&
                !String(value).endsWith('!'),
        );
    return values.length === 0 ? [] : [{ key, a: values[0], b: values[1] ?? values[0] }];
});

// The keys with two different values: "later wins" says nothing on one value.
const TWO_VALUES = PAIRS.filter(pair => pair.a !== pair.b);

/**
 * What one engine artifact writes for each `sz` value, in one module.
 *
 * @param engine - The artifact.
 * @param values - `sz` objects and arrays.
 * @returns The class list of each, in order.
 */
function engineClasses(engine: (typeof ENGINES)[number][1], values: readonly unknown[]): string[] {
    const lines = values.map((value, index) => `<i data-i="${index}" sz={${jsLiteral(value)}} />`);
    const code = engine(`export const A = () => <>\n${lines.join('\n')}\n</>;`, {
        filename: '/p/a.tsx',
    }).code;
    const written = new Map(
        [...(code ?? '').matchAll(/^<i data-i="(\d+)"(.*)\/>$/gm)].map(match => [
            Number(match[1]),
            /className="([^"]*)"/.exec(match[2])?.[1] ?? '',
        ]),
    );
    return values.map((_, index) => written.get(index) ?? '');
}

/**
 * What the run-time merge writes for an `sz` value.
 *
 * @param value - An `sz` object, or an array of them.
 * @returns Its class list.
 */
function runtimeClasses(value: unknown): string {
    const merged = Array.isArray(value)
        ? (value as SzObject[]).reduce((a, b) => deepMergeSzObjects(a, b))
        : (value as SzObject);
    return transform(merged).className;
}

// Every lane: both artifacts, then the run-time merge.
const LANES: ReadonlyArray<readonly [string, (values: readonly unknown[]) => string[]]> = [
    ...ENGINES.map(
        ([name, engine]) => [name, (v: readonly unknown[]) => engineClasses(engine, v)] as const,
    ),
    ['runtime', values => values.map(runtimeClasses)],
];

it('covers the key space', () => {
    // A fixture that lost its rows would leave every rule below vacuous.
    expect(PAIRS.length).toBeGreaterThanOrEqual(290);
    expect(TWO_VALUES.length).toBeGreaterThanOrEqual(200);
    // A custom property is the key whose trailing `!` is not the modifier.
    expect(PAIRS.some(pair => pair.key.startsWith('--'))).toBe(true);
});

describe.each(LANES)('what every key writes alone (%s)', (_lane, lower) => {
    it('is a class for each value, and two classes for two values', () => {
        // The rules below compare class lists: a lane that wrote nothing
        // would satisfy each of them with two empty strings.
        const written = lower(PAIRS.flatMap(({ key, a, b }) => [{ [key]: a }, { [key]: b }]));
        const silent = PAIRS.filter(
            (_, i) => written[i * 2] === '' || written[i * 2 + 1] === '',
        ).map(pair => pair.key);
        expect(silent).toEqual([]);
        const same = PAIRS.filter(
            (pair, i) => pair.a !== pair.b && written[i * 2] === written[i * 2 + 1],
        ).map(pair => pair.key);
        expect(same).toEqual([]);
    });
});

describe.each(LANES)('an sz array on every key (%s)', (_lane, lower) => {
    it('lets the later value of a key win', () => {
        const written = lower(
            PAIRS.flatMap(({ key, a, b }) => [[{ [key]: a }, { [key]: b }], { [key]: b }]),
        );
        const broken = PAIRS.filter((_, i) => written[i * 2] !== written[i * 2 + 1]).map(
            p => p.key,
        );
        expect(broken).toEqual([]);
    });

    it('keeps two different keys as one object holds them', () => {
        const next = (index: number) => PAIRS[(index + 1) % PAIRS.length];
        const written = lower(
            PAIRS.flatMap(({ key, a }, index) => {
                const other = next(index);
                return [
                    [{ [key]: a }, { [other.key]: other.b }],
                    { [key]: a, [other.key]: other.b },
                ];
            }),
        );
        const broken = PAIRS.filter((_, i) => written[i * 2] !== written[i * 2 + 1]).map(
            p => p.key,
        );
        expect(broken).toEqual([]);
    });
});

describe.each(ENGINES)('a trailing `!` in an sz array, on every key (%s)', (_name, engine) => {
    it('keeps both classes where the lowering writes an important class, and replaces where it does not', () => {
        // What a trailing `!` means is the lowering's to say: the modifier on
        // most keys, a part of the value on a custom property. The merge is
        // held to whatever the single value lowers to.
        const written = engineClasses(
            engine,
            PAIRS.flatMap(({ key, a, b }) => [
                { [key]: `${a}!` },
                { [key]: b },
                [{ [key]: `${a}!` }, { [key]: b }],
            ]),
        );
        const broken = PAIRS.filter((_, i) => {
            const [marked, plain, both] = written.slice(i * 3, i * 3 + 3);
            const expected = marked.endsWith('!') ? `${marked} ${plain}` : plain;
            return both !== expected;
        }).map(p => p.key);
        // The stand-alone keyword of a family is held to one value by the
        // lowering's own settlement, which reads a key set twice as JavaScript
        // reads a repeated key of one object: the later value alone. Keeping
        // both there measured 270 gzip bytes of wasm for three keys.
        expect(broken).toEqual(['contain', 'nums', 'touch']);
        // The keys whose `!` is not the modifier are the custom properties and
        // no other: a key that stopped writing its `!` would otherwise move to
        // the "replaces" side of the rule and pass.
        const unmarked = PAIRS.filter((_, i) => !written[i * 3].endsWith('!')).map(p => p.key);
        expect(unmarked).toEqual(PAIRS.map(p => p.key).filter(key => key.startsWith('--')));
        expect(unmarked.length).toBeGreaterThan(0);
    });
});
