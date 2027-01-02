/**
 * A class under a variant keeps its selector after `csszyx migrate`.
 *
 * Migrate splits the variants of a class into `sz` keys, and the build joins
 * the keys into variants again. Where that would give another selector
 * (`has-data-open` as `has: { 'data-open': … }` asks for an element of that
 * name), migrate leaves the class in `className`. Every variant of the pinned
 * Tailwind is tried alone, and as the argument of the variants that take one.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import { transform } from '@csszyx/compiler';
import { beforeAll, describe, expect, it } from 'vitest';

import { migrateRustClassName } from '../../compiler/src/migrate-rust.js';

const REPO = path.resolve(import.meta.dirname, '../../..');

/** Variants that take a value, which Tailwind lists by their name alone. */
const WITH_A_VALUE = [
    'data-open',
    'data-[state=open]',
    'data-my_id',
    'data-side=left',
    'aria-[sort=ascending]',
    'aria-[current]',
    'supports-grid',
    'supports-[display:grid]',
    'nth-2',
    'nth-[2n+1]',
    'min-[400px]',
    'max-[400px]',
    '@min-[400px]',
    '@max-[400px]',
    '@[400px]',
    '@sm/main',
    '[&_p]',
    '[&:hover]',
    '[@media(width>=100px)]',
];

/** Selectors a variant takes in brackets. */
const SELECTORS = [
    '[.a]',
    '[a]',
    '[:hover]',
    '[:checked]',
    '[&_a]',
    '[:nth-child(2)]',
    '[>img]',
    '[[data-x=y]]',
];

/** Variants that take another as their argument. */
const SCOPES = [
    'group',
    'peer',
    'has',
    'not',
    'in',
    'group-has',
    'peer-has',
    'group-not',
    'peer-not',
    'not-has',
    'has-not',
    'not-group',
    'has-group',
    'group-in',
    'not-in',
    'in-not',
    'group-not-has',
];

interface Design {
    getVariants: () => Array<{ name: string; values?: string[]; hasDash?: boolean }>;
    candidatesToCss: (classes: string[]) => Array<string | null>;
}

let design: Design;
/** Every variant of Tailwind that takes no other as its argument. */
let alone: string[];

/**
 * Reads the rules of some classes, without the name of the class in them.
 *
 * @param names - The classes.
 * @returns A rule each, or `null` for a class Tailwind does not serve.
 */
function rulesOf(names: readonly string[]): Array<string | null> {
    return design.candidatesToCss([...names]).map((css, index) => {
        const name = names[index]?.replace(/[^\w-]/g, character => `\\${character}`);
        return css?.replaceAll(`.${name}`, '&') ?? null;
    });
}

/**
 * Migrates `p-4` under each of some variants and builds what migrate wrote.
 *
 * @param variants - The variants.
 * @returns For each variant the class the build writes, or `null` where
 *   migrate leaves the class as written.
 */
function built(variants: readonly string[]): Map<string, string | null> {
    return new Map(
        variants.map(variant => {
            const { szObject, unrecognized } = migrateRustClassName(`${variant}:p-4`);
            return [variant, unrecognized.length > 0 ? null : transform(szObject).className];
        }),
    );
}

/**
 * Lists the classes that select something else once they are built.
 *
 * @param classes - What {@link built} gave.
 * @returns Each of them, with the class the build writes.
 */
function changed(classes: ReadonlyMap<string, string | null>): string[] {
    const respelled = [...classes].flatMap(([variant, to]) =>
        to === null || to === `${variant}:p-4` ? [] : [[`${variant}:p-4`, to] as const],
    );
    const before = rulesOf(respelled.map(([name]) => name));
    const after = rulesOf(respelled.map(([, to]) => to));
    return respelled
        .filter((_, index) => before[index] !== after[index])
        .map(([name, to]) => `${name} -> ${to}`);
}

beforeAll(async () => {
    const require = createRequire(path.join(REPO, 'package.json'));
    design = await require('tailwindcss').__unstable__loadDesignSystem(
        readFileSync(require.resolve('tailwindcss/index.css'), 'utf8'),
    );
    alone = design
        .getVariants()
        .filter(({ name }) => !SCOPES.includes(name))
        .flatMap(({ name, values = [], hasDash }) =>
            values.length > 0
                ? values.map(value => `${name}${hasDash === false ? '' : '-'}${value}`)
                : [name],
        );
}, 60_000);

describe('a class under a variant', () => {
    it('keeps its selector after migrate', () => {
        const scoped = SCOPES.flatMap(scope =>
            [...alone, ...WITH_A_VALUE, ...SELECTORS].map(argument => `${scope}-${argument}`),
        );
        const named = scoped
            .filter(variant => /^(?:group|peer)-/.test(variant))
            .flatMap(variant => [`${variant}/card`, `${variant}/checked`]);
        const classes = built([...scoped, ...named]);

        expect(changed(classes)).toEqual([]);
        const converted = [...classes.values()].filter(to => to !== null);
        expect(converted.length).toBeGreaterThan(2_300);
    });

    it('converts under every variant that stands alone', () => {
        const classes = built(
            [...alone, ...WITH_A_VALUE].flatMap(variant => [
                variant,
                `hover:${variant}`,
                `${variant}:focus`,
            ]),
        );

        // `data` and `supports` need a name. In the brackets the build writes,
        // `_` is a space, and `=` turns a name Tailwind does not read into one
        // it does. `aria-current` tests for the value "true".
        const staying = ['data', 'supports', 'data-my_id', 'data-side=left', 'aria-[current]'];
        expect(classes.size).toBeGreaterThan(400);
        expect(changed(classes)).toEqual([]);
        expect([...classes.keys()].filter(variant => classes.get(variant) === null)).toEqual(
            staying.flatMap(variant => [variant, `hover:${variant}`, `${variant}:focus`]),
        );
    });
});
