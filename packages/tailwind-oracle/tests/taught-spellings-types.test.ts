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
 * One TypeScript program for all of them, so the cost is one check of the type
 * and one assignment per object.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

import {
    fillPlaceholders,
    parseSzProp,
    snippetFiles,
    snippetRows,
} from '../../../scripts/gen-key-tests.mjs';
import { type SzObject, transform } from '../../compiler/src/transform-core.js';
import { createEmittedClassOracle } from '../src/index.js';

const REPO = path.resolve(import.meta.dirname, '../../..');
const MIGRATE_CORPUS = path.join(REPO, 'packages/core/tests/fixtures/migrate-parity-corpus.json');
/** The virtual module that holds the objects, beside the type it imports. */
const PROBE = path.join(REPO, 'packages/compiler/src/__taught-spellings__.ts');

/**
 * What a project declares for the names the snippets use as its own: the
 * breakpoints and variants of its CSS, and one `@utility` it wrote.
 */
const PROJECT_TYPES = `import type { SzProps } from './types/sz-props.js';
declare module './types/sz-props.js' {
    interface VariantModifiers {
        tablet?: SzProps;
        tabletLarge?: SzProps;
        myVariant?: SzProps;
    }
    interface LayoutProps { tabActive?: boolean }
}`;

/** An `sz` object and where it comes from. */
interface Taught {
    at: string;
    sz: object;
}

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

/**
 * Type-checks each object as an `SzProps`.
 *
 * @param taught - The objects.
 * @returns One line per object the type refuses, each object once.
 */
function refusedBySzProps(taught: readonly Taught[]): string[] {
    const head = PROJECT_TYPES.split('\n').length;
    const source = [
        PROJECT_TYPES,
        ...taught.map(
            ({ sz }, index) => `export const _${index}: SzProps = ${JSON.stringify(sz)};`,
        ),
    ].join('\n');
    const options: ts.CompilerOptions = {
        strict: true,
        noEmit: true,
        skipLibCheck: true,
        module: ts.ModuleKind.ESNext,
        moduleResolution: ts.ModuleResolutionKind.Bundler,
        target: ts.ScriptTarget.ES2022,
        types: [],
    };
    const host = ts.createCompilerHost(options);
    const { fileExists, readFile, getSourceFile } = host;
    host.fileExists = name => name === PROBE || fileExists(name);
    host.readFile = name => (name === PROBE ? source : readFile(name));
    host.getSourceFile = (name, languageVersion, ...rest) =>
        name === PROBE
            ? ts.createSourceFile(name, source, languageVersion, true)
            : getSourceFile(name, languageVersion, ...rest);
    const refused = new Map<string, string>();
    for (const { file, start, messageText } of ts.getPreEmitDiagnostics(
        ts.createProgram([PROBE], options, host),
    )) {
        const line = file?.getLineAndCharacterOfPosition(start ?? 0).line ?? 0;
        const row = file?.fileName === PROBE ? taught[line - head] : undefined;
        // A report outside the objects is a broken fixture, not a refusal.
        if (!row) throw new Error(ts.flattenDiagnosticMessageText(messageText, '\n'));
        const text = JSON.stringify(row.sz);
        if (!refused.has(text)) refused.set(text, `${text} (${row.at})`);
    }
    return [...refused.values()];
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
    });
});
