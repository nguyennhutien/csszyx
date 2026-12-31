/**
 * Every `sz` object in the tables of `docs/specs/snippets`, held to its row.
 *
 * The snippets say what the right spelling of a style is and which class it
 * gives, so a row that teaches something else is a defect wherever it comes
 * from. A row holds when, on the runtime lowering and on both engine
 * artifacts, each of its objects writes only classes the row names, and every
 * class it names or writes has CSS from the pinned Tailwind.
 *
 * A failure does not say which side is wrong. Ask what the spelling should
 * mean, then change the row or the compiler. There is no list of excused rows.
 */
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
    fillPlaceholders,
    parseSzProp,
    snippetFiles,
    snippetRows,
} from '../../../scripts/gen-key-tests.mjs';
import { ENGINES } from '../../compiler/tests/engine-parity-harness.js';
import { createEmittedClassOracle } from '../src/index.js';
import {
    type CapabilityEngine,
    engineCases,
    runtimeCase,
    type SzObject,
    tokensOf,
} from './sz-capability-cases.js';

const REPO = path.resolve(import.meta.dirname, '../../..');

/**
 * Names the snippets use as a project's own. A row about one shows how the name
 * is spelled, so the project it assumes is written here.
 */
const PROJECT_CSS = `@import "tailwindcss";
@custom-variant light (&:where(.light, .light *));
@custom-variant my-variant (&:where(.mine));
@custom-variant tablet-large (@media (width >= 60rem));
@theme {
    --breakpoint-tablet: 48rem;
    --breakpoint-tablet-large: 60rem;
    --container-sidebar: 20rem;
    --color-mint-500: #3eb489;
}
@utility tab-active { color: red; }
@utility prose { max-width: 65ch; }
@utility prose-lg { font-size: 1.125rem; }
@utility prose-gray { color: gray; }
@utility prose-invert { color: white; }`;

/** One `sz` object of a snippet table and what every lane wrote for it. */
interface SnippetCase {
    /** `<file>:<line>`. */
    at: string;
    /** The object, as the row spells it. */
    text: string;
    /** Every class the row names. */
    documented: readonly string[];
    /** The classes each lane wrote; null for an object that could not be read. */
    lanes: ReadonlyArray<readonly string[]> | null;
}

/**
 * Lowers every object of some tables on the runtime and on both artifacts.
 *
 * @param files - Snippet files, by name and text.
 * @returns One case per object, in reading order.
 */
function lowerSnippets(files: ReadonlyArray<{ file: string; markdown: string }>): SnippetCase[] {
    const read = files.flatMap(({ file, markdown }) =>
        snippetRows(markdown).flatMap(({ line, classes, objects }) =>
            objects.map(text => ({
                at: `${file}:${line}`,
                text,
                documented: classes
                    .map(fillPlaceholders)
                    .flatMap(cls => cls.split(/\s+/))
                    // A row about the Tailwind prefix: the project here sets none.
                    .map(cls => cls.replace(/^tw:/, ''))
                    .filter(Boolean),
                sz: parseSzProp(fillPlaceholders(text)) as SzObject | null,
            })),
        ),
    );
    const shapes = read.map(({ at, sz }) => [at, () => sz ?? {}] as const);
    const outputs = [
        shapes.map(([, sz]) => runtimeCase(sz())),
        ...ENGINES.map(([, engine]) => engineCases(engine as CapabilityEngine, '', shapes)),
    ];
    return read.map(({ sz, ...row }, index) => ({
        ...row,
        lanes: sz && outputs.map(lane => tokensOf(lane[index]?.className ?? '')),
    }));
}

/**
 * What is wrong with one case, in words that name the class.
 *
 * @param row - The case.
 * @param dead - Classes the project's Tailwind writes nothing for.
 * @returns One line per problem; none when the row holds.
 */
function problemsOf(row: SnippetCase, dead: ReadonlySet<string>): string[] {
    if (!row.lanes) return [`${row.text} is not an object literal`];
    const written = new Set(row.lanes.flat());
    const problems = [...new Set([...row.documented, ...written])]
        .filter(cls => dead.has(cls))
        .map(cls => `${row.text} has \`${cls}\`, which gets no CSS`);
    for (const cls of written) {
        if (row.documented.includes(cls)) continue;
        problems.push(`${row.text} writes \`${cls}\`, which its row does not name`);
    }
    if (row.lanes.some(lane => lane.length === 0)) problems.push(`${row.text} writes no class`);
    // The row is held on each lane, not on what the lanes write between them.
    if (new Set(row.lanes.map(lane => lane.join(' '))).size > 1) {
        problems.push(`${row.text} is written differently by the lanes`);
    }
    return problems;
}

describe('the sz objects of the spec snippets', async () => {
    const oracle = await createEmittedClassOracle({
        resolveFrom: REPO,
        css: PROJECT_CSS,
        cssBase: REPO,
    });
    if (!oracle.ok) throw new Error(`expected a ready oracle, got: ${oracle.reason}`);

    /**
     * Judges every object of some tables.
     *
     * @param files - Snippet files, by name and text.
     * @returns Each problem, with where it is.
     */
    const judge = (files: ReadonlyArray<{ file: string; markdown: string }>) => {
        const cases = lowerSnippets(files);
        const classes = cases.flatMap(row => [...row.documented, ...(row.lanes ?? []).flat()]);
        const dead = new Set(oracle.findDead([...new Set(classes)]));
        return [
            ...cases.flatMap(row =>
                problemsOf(row, dead).map(problem => ({ at: row.at, problem })),
            ),
            // What the reader could not hold to a class is a problem too.
            ...files.flatMap(({ file, markdown }) =>
                snippetRows(markdown).flatMap(({ line, unread }) =>
                    unread.map(problem => ({ at: `${file}:${line}`, problem })),
                ),
            ),
        ];
    };

    const table = (...rows: string[]) => [
        {
            file: 'x.md',
            markdown: ['| Tailwind Class | `sz` Prop |', '| --- | --- |', ...rows].join('\n'),
        },
    ];

    it('each writes a class its row names, and every class has CSS', () => {
        const files = snippetFiles();
        const found = judge(files);
        expect(found.map(({ at, problem }) => `${at} ${problem}`)).toEqual([]);
        // A table with no sz header gives no object and no problem, and so
        // does a row dropped from a table. The count is held exactly, so an
        // object the reader stops reading changes this number.
        expect(lowerSnippets(files)).toHaveLength(1515);
    });

    it.each([
        ['a right row', '| `hover:p-4` | `{ hover: { p: 4 } }` |', []],
        [
            'a colour with no shade, under a variant',
            "| `hover:bg-red` | `{ hover: { bg: 'red' } }` |",
            ["{ hover: { bg: 'red' } } has `hover:bg-red`, which gets no CSS"],
        ],
        [
            'one wrong object among several',
            '| `p-4`, `p-8` | `{ p: 4 }`, `{ p: 9 }` |',
            ['{ p: 9 } writes `p-9`, which its row does not name'],
        ],
        [
            'an object nested three levels deep',
            '| `group-hover/a:p-4` | `{ group: { a: { hover: { p: 5 } } } }` |',
            [
                '{ group: { a: { hover: { p: 5 } } } } writes `group-hover/a:p-5`, which its row does not name',
            ],
        ],
        [
            'an alias that writes nothing',
            "| `items-start` | `{ alignItems: 'start' }` |",
            ["{ alignItems: 'start' } writes no class"],
        ],
        [
            'an object that cannot be read',
            '| `p-4` | `{ ...base, p: 4 }` |',
            ['{ ...base, p: 4 } is not an object literal'],
        ],
        [
            'an sz cell whose object stands outside a code span',
            '| `p-4` | { p: 9 } |',
            ['{ p: 9 } holds a `{` that no object literal in a code span accounts for'],
        ],
        [
            'an sz cell that holds a whole attribute',
            '| `p-4` | `sz={{ p: 9 }}` |',
            ['`sz={{ p: 9 }}` holds a `{` that no object literal in a code span accounts for'],
        ],
    ])('judges %s', (_name, row, expected) => {
        expect(judge(table(row)).map(({ problem }) => problem)).toEqual(expected);
    });

    it('names an object the lanes write differently, though each class is named', () => {
        const row: SnippetCase = {
            at: 'x.md:3',
            text: '{ p: 4, m: 1 }',
            documented: ['p-4', 'm-1'],
            lanes: [
                ['p-4', 'm-1'],
                ['p-4', 'm-1'],
                ['m-1', 'p-4'],
            ],
        };
        expect(problemsOf(row, new Set())).toEqual([
            '{ p: 4, m: 1 } is written differently by the lanes',
        ]);
        expect(problemsOf({ ...row, lanes: [row.lanes?.[0] ?? []] }, new Set())).toEqual([]);
    });

    it('names a table with an sz column and no class column', () => {
        const files = [
            {
                file: 'x.md',
                markdown: ['| Class | `sz` Prop |', '| --- | --- |', '| `p-4` | `{ p: 9 }` |'].join(
                    '\n',
                ),
            },
        ];
        expect(judge(files)).toEqual([
            {
                at: 'x.md:1',
                problem: 'a table with an `sz` column and no class column: Class | sz Prop',
            },
        ]);
    });
});
