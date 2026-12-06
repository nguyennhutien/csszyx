/**
 * Laws of the one string order build output is sorted by, for every package
 * that carries a copy of the comparator.
 *
 * The order is UTF-16 code units. A comparator that asks a collator instead
 * (`localeCompare`, `Intl.Collator`) breaks the first law below in every
 * locale: it answers 0 for strings that differ (e-acute composed and decomposed, a
 * soft hyphen, a zero-width joiner), so the laws need no second locale to fail.
 */

import { createRng, fuzzBudget } from './sz-fuzz.js';

/** A comparator over strings, as `Array.prototype.sort` takes one. */
export type StringComparator = (left: string, right: string) => number;

/**
 * Units a generated string is drawn from: where code units, code points and
 * collators part ways.
 */
const UNITS = [
    'a',
    'b',
    'B',
    'Z',
    '0',
    '9',
    '_',
    '-',
    '\u00e9', // e-acute composed
    'e\u0301', // e-acute decomposed: equal to the composed one for a collator
    '\u00ad', // soft hyphen: ignored by a collator
    '\u200d', // zero-width joiner: ignored by a collator
    '\u0000',
    '\ud800', // lone surrogates
    '\udc00',
    '\u{1f600}', // astral: below U+FFFD by code unit, above it by code point
    '\uff5e',
    '\ufffd',
    'aa', // sorts after `z` in Danish
    'y', // sorts between `i` and `j` in Lithuanian
    'z',
];

/**
 * The order by definition, written without the `<` the comparators use.
 *
 * @param left Left string.
 * @param right Right string.
 * @returns -1, 0 or 1 by the first differing code unit, then by length.
 */
export function referenceOrder(left: string, right: string): number {
    const shared = Math.min(left.length, right.length);
    for (let index = 0; index < shared; index += 1) {
        const difference = left.charCodeAt(index) - right.charCodeAt(index);
        if (difference !== 0) return Math.sign(difference);
    }
    return Math.sign(left.length - right.length);
}

/**
 * Seeded strings over {@link UNITS}, short enough that many share a prefix.
 *
 * @param count How many strings.
 * @param seed Seed for the generator.
 * @returns The strings, duplicates included.
 */
export function orderCases(count: number, seed: number): string[] {
    const rng = createRng(seed);
    return Array.from({ length: count }, () => {
        const length = Math.floor(rng() * 5);
        let text = '--';
        for (let index = 0; index < length; index += 1) {
            text += UNITS[Math.floor(rng() * UNITS.length)];
        }
        return text;
    });
}

/**
 * Drops one code unit at a time while the law still fails, so a failure is
 * reported on the shortest strings that show it.
 *
 * @param strings The failing strings.
 * @param fails Whether the law fails on a candidate.
 * @returns The shrunk strings.
 */
function shrink(strings: string[], fails: (candidate: string[]) => boolean): string[] {
    let current = strings;
    for (let changed = true; changed; ) {
        changed = false;
        for (let which = 0; which < current.length && !changed; which += 1) {
            const text = current[which] as string;
            for (let at = 0; at < text.length && !changed; at += 1) {
                const candidate = [...current];
                candidate[which] = text.slice(0, at) + text.slice(at + 1);
                if (fails(candidate)) {
                    current = candidate;
                    changed = true;
                }
            }
        }
    }
    return current;
}

/**
 * Spells a string so a lone surrogate or an invisible character can be read.
 *
 * @param text Any string.
 * @returns The JSON spelling with every non-ASCII unit escaped.
 */
function spell(text: string): string {
    return JSON.stringify(text).replace(
        /[^\x20-\x7e]/g,
        unit => `\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`,
    );
}

/**
 * Checks a comparator against the order's laws on seeded strings.
 *
 * Laws: it agrees in sign with {@link referenceOrder} on every pair (so it is
 * antisymmetric and answers 0 only for the same string), and it is transitive
 * on every triple of a smaller sample.
 *
 * @param compare The comparator under test.
 * @returns One line per broken law, each on shrunk strings; empty when all hold.
 */
export function brokenOrderLaws(compare: StringComparator): string[] {
    const { seed, cases } = fuzzBudget(400);
    const strings = orderCases(cases, seed);
    const broken: string[] = [];

    const disagrees = ([left, right]: string[]) =>
        Math.sign(compare(left as string, right as string)) !==
        referenceOrder(left as string, right as string);
    pairs: for (const left of strings) {
        for (const right of strings) {
            if (disagrees([left, right])) {
                const [a, b] = shrink([left, right], disagrees) as [string, string];
                broken.push(
                    `compare(${spell(a)}, ${spell(b)}) is ${compare(a, b)}, the order says ${referenceOrder(a, b)}`,
                );
                break pairs;
            }
        }
    }

    const sample = strings.slice(0, 60);
    const intransitive = ([a, b, c]: string[]) =>
        compare(a as string, b as string) <= 0 &&
        compare(b as string, c as string) <= 0 &&
        compare(a as string, c as string) > 0;
    triples: for (const a of sample) {
        for (const b of sample) {
            for (const c of sample) {
                if (intransitive([a, b, c])) {
                    const shrunk = shrink([a, b, c], intransitive).map(spell).join(' <= ');
                    broken.push(`not transitive: ${shrunk}`);
                    break triples;
                }
            }
        }
    }
    return broken;
}

/**
 * The same strings in another seeded order, to assert that a sorted result
 * does not depend on the order its input arrived in.
 *
 * @param values The values to reorder.
 * @param seed Seed for the shuffle.
 * @returns A shuffled copy.
 */
export function shuffled<T>(values: readonly T[], seed: number): T[] {
    const rng = createRng(seed);
    const copy = [...values];
    for (let index = copy.length - 1; index > 0; index -= 1) {
        const other = Math.floor(rng() * (index + 1));
        [copy[index], copy[other]] = [copy[other] as T, copy[index] as T];
    }
    return copy;
}
