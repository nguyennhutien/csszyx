/**
 * Every `sz` object csszyx itself hands a person is one `SzProps` takes: the
 * objects in the tables of `docs/specs/snippets`, and what `csszyx migrate`
 * writes for each class of its corpus that the pinned Tailwind serves, when
 * the build gives it a class.
 *
 * `spec-snippet-rows.test.ts` holds the same rows to the class they give. This
 * one holds them to the type, which nothing else compares with the lowering: a
 * key or a number missing from it is refused in an editor while the build
 * compiles it.
 *
 * Each test checks its objects in one TypeScript program.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
    fillPlaceholders,
    parseSzProp,
    snippetFiles,
    snippetRows,
} from '../../../scripts/gen-key-tests.mjs';
import { type SzObject, transform } from '../../compiler/src/transform-core.js';
import { readSzType } from '../../tooling-metadata/scripts/sz-type.mjs';
import { createEmittedClassOracle } from '../src/index.js';
import { refusedBySzProps, type Taught } from './sz-props-check.js';

const REPO = path.resolve(import.meta.dirname, '../../..');
const MIGRATE_CORPUS = path.join(REPO, 'packages/core/tests/fixtures/migrate-parity-corpus.json');
/** One record of the migrate corpus, as far as this test reads it. */
interface MigrateRecord {
    /** The class. */
    c: string;
    /** What migrate writes for it. */
    o: { sz: SzObject };
}

/** @returns Every object of the snippet tables, in reading order. */
function snippetObjects(): Taught[] {
    return snippetFiles().flatMap(({ file, markdown }) =>
        snippetRows(markdown).flatMap(({ line, objects }) =>
            objects.map(text => ({
                at: `${file}:${line}`,
                sz: parseSzProp(fillPlaceholders(text)) ?? {},
            })),
        ),
    );
}

/**
 * @returns What migrate writes for each class of its corpus that has CSS. An
 * object the build gives no class for is left out: a type that takes it hides
 * the lost style (`group-[/x]:p-4` is `{ group: { '/x': … } }`).
 */
async function migratedObjects(): Promise<Taught[]> {
    const { entries } = JSON.parse(readFileSync(MIGRATE_CORPUS, 'utf8')) as {
        entries: MigrateRecord[];
    };
    const oracle = await createEmittedClassOracle({
        resolveFrom: REPO,
        css: '@import "tailwindcss";',
        cssBase: REPO,
    });
    if (!oracle.ok) throw new Error(`expected a ready oracle, got: ${oracle.reason}`);
    const dead = new Set(oracle.findDead([...new Set(entries.map(({ c }) => c))]));
    return entries
        .filter(({ c, o }) => !dead.has(c) && transform(o.sz).className !== '')
        .map(({ c, o }) => ({ at: `migrate ${c}`, sz: o.sz }));
}

describe('SzProps takes what csszyx teaches', () => {
    it('every object of the spec snippets', () => {
        const taught = snippetObjects();
        expect(taught.length).toBeGreaterThan(1500);
        expect(refusedBySzProps(taught)).toEqual([]);
    });

    it('everything migrate writes for a class Tailwind serves', async () => {
        const taught = await migratedObjects();
        expect(taught.length).toBeGreaterThan(3000);
        expect(refusedBySzProps(taught)).toEqual([]);
    });

    it('every closed keyword with the `!` a class can carry', () => {
        const important = [...readSzType()].flatMap(([key, { keywords }]) =>
            keywords.map(value => ({ at: key, sz: { [key]: `${value}!` } })),
        );
        expect(important.length).toBeGreaterThan(400);
        expect(refusedBySzProps(important)).toEqual([]);
    });

    it('and still refuses a key, a keyword or a colour number it does not know', () => {
        const wrong = [
            { bordr: 1 },
            { break: 'word' },
            { borderColor: 3 },
            { hover: { textOverflow: 'elipsis' } },
            { group: { hover: { bgg: 'red-500' } } },
            // A typo of a state reads as a group's name, which holds states.
            { group: { hovr: { p: 4 } } },
            { peer: { card: { chekced: { p: 4 } } } },
            { group: { card: { p: 4 } } },
            // A name is a selector from its first character, as in the build.
            { group: { '&:hover': { p: 4 } } },
            { min: { md: { bgg: 'red-500' } } },
        ].map(sz => ({ at: 'typo', sz }));
        expect(refusedBySzProps(wrong)).toHaveLength(wrong.length);
        // Among objects it takes, the report names the refused one alone.
        const taken = { at: 'taken', sz: { p: 4, border: 1 } };
        expect(refusedBySzProps([taken, wrong[2], taken])).toEqual(['{"borderColor":3} (typo)']);
    });
});
