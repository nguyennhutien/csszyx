/**
 * Two classes of one Tailwind prefix that set different CSS both survive
 * `csszyx migrate`, in either order.
 *
 * Several `sz` keys share a prefix (`border-t` is the width and the colour of
 * one side), so migrate picks the key by the value. A value it reads onto the
 * other key's name replaces the class beside it, and nothing says so. Every
 * prefix is held to this, with the classes of the migrate corpus that the
 * pinned Tailwind serves.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { transform } from '@csszyx/compiler';
import { __unstable__loadDesignSystem as loadDesignSystem } from '@tailwindcss/node';
import { beforeAll, describe, expect, it } from 'vitest';

import { migrateRustClassName } from '../../compiler/src/migrate-rust.js';

const REPO = path.resolve(import.meta.dirname, '../../..');
const CORPUS = path.join(REPO, 'packages/core/tests/fixtures/migrate-parity-corpus.json');

/** Widths and colours no corpus record names, on the keys that take both. */
const EXTRA_CLASSES = ['border', 'border-x', 'border-y', 'border-t', 'border-r', 'border-b']
    .concat(['border-l', 'border-s', 'border-e', 'border-bs', 'border-be'])
    .flatMap(prefix =>
        ['1', '3', '[3px]', '(length:--w)', 'red-500', 'red-500/50', '[#fff]', '(--c)'].map(
            value => `${prefix}-${value}`,
        ),
    )
    .concat(['decoration-3', 'decoration-[3px]', 'decoration-red-500', 'decoration-wavy'])
    .concat(['ring-3', 'ring-red-500', 'outline-3', 'outline-red-500', 'outline-dashed'])
    .concat(['bg-repeat-round', 'bg-red-500', 'ring-offset-[3px]', 'ring-offset-red-500']);

/**
 * Widths migrate's tables name in no list: a math function, a width keyword, a
 * hint and a token of the project's theme.
 */
const UNLISTED_WIDTHS = ['border', 'border-x', 'border-y', 'border-t', 'border-r', 'border-b']
    .concat(['border-l', 'border-s', 'border-e', 'border-bs', 'border-be'])
    .concat(['decoration', 'ring', 'ring-offset', 'inset-ring', 'outline', 'stroke', 'text'])
    .flatMap(prefix =>
        [
            '[calc(1px+2px)]',
            '[max(1px,0.1vw)]',
            '[thin]',
            '[--spacing(2)]',
            '(line-width:--w)',
            'hair',
        ].map(value => `${prefix}-${value}`),
    );

/** A class of the corpus whose CSS no browser takes: `font-weight: 3px`. */
const NOT_CSS: ReadonlySet<string> = new Set(['font-[3px]']);

/** The CSS each class gives without its selector, by class; none for a dead one. */
let cssOf: Map<string, string>;
let classes: string[];

beforeAll(async () => {
    const design = await loadDesignSystem(
        '@import "tailwindcss"; @theme { --border-width-hair: 0.5px; }',
        { base: REPO },
    );
    const { entries } = JSON.parse(readFileSync(CORPUS, 'utf8')) as { entries: { c: string }[] };
    classes = [
        ...new Set([...entries.map(({ c }) => c), ...EXTRA_CLASSES, ...UNLISTED_WIDTHS]),
    ].filter(
        // One utility at a time: a variant or `!` takes the same path.
        name => !/[:!\s]/.test(name.replace(/\([^()]*\)|\[[^[\]]*\]/g, '')),
    );
    cssOf = new Map(
        design.candidatesToCss(classes).flatMap((css, index) => {
            const body = css?.slice(css.indexOf('{'));
            return body === undefined ? [] : [[classes[index] ?? '', body] as const];
        }),
    );
});

/**
 * The declarations a class writes.
 *
 * @param name - The class.
 * @returns The property names, `--tw-*` included.
 */
const declared = (name: string): Set<string> =>
    new Set(
        [...(cssOf.get(name) ?? '').matchAll(/(?:^|[;{\s])([a-z][\w-]*|--tw-[\w-]+)\s*:/g)].map(
            ([, property]) => property ?? '',
        ),
    );

/**
 * The element after migrate.
 *
 * @param className - The classes to migrate.
 * @returns The classes its `sz` writes and the ones that stayed in `className`.
 */
const afterMigrate = (className: string): Set<string> => {
    const { szObject, unrecognized } = migrateRustClassName(className);
    const written = transform(szObject as never)
        .className.split(' ')
        .filter(Boolean);
    return new Set([...written, ...unrecognized]);
};

describe('two classes of one prefix keep both after migrate', () => {
    it('every pair that sets different CSS', () => {
        const byPrefix = Map.groupBy(
            classes.filter(name => cssOf.has(name) && !NOT_CSS.has(name)),
            name => /^-?[a-z]+/.exec(name)?.[0] ?? name,
        );
        const lost: string[] = [];
        let pairs = 0;
        for (const group of byPrefix.values()) {
            // One class for each set of declarations and `sz` key: a second
            // colour adds no case, and `border-t-[calc(…)]` does not hide
            // behind `border-t-2`.
            const kinds = [
                ...Map.groupBy(group, name => {
                    const keys = Object.keys(migrateRustClassName(name).szObject);
                    return [...declared(name)].sort().concat('|', keys).join();
                }).values(),
            ].map(names => names[0] ?? '');
            for (const first of kinds) {
                const firstNames = declared(first);
                for (const second of kinds) {
                    if ([...declared(second)].some(property => firstNames.has(property))) continue;
                    pairs += 1;
                    const kept = afterMigrate(`${first} ${second}`);
                    const alone = [...afterMigrate(first), ...afterMigrate(second)];
                    if (alone.some(name => !kept.has(name))) lost.push(`${first} ${second}`);
                }
            }
        }
        expect(pairs).toBeGreaterThan(500);
        expect(lost).toEqual([]);
    });

    it('and each class alone gives the CSS it gave', () => {
        const changed = classes
            .filter(
                name => cssOf.has(name) && [...EXTRA_CLASSES, ...UNLISTED_WIDTHS].includes(name),
            )
            .flatMap(name => {
                const [after = ''] = afterMigrate(name);
                return after === name ? [] : [`${name} → ${after}`];
            });
        expect(changed).toEqual([]);
    });
});
