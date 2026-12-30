/**
 * Every row of "Which spelling for which value" gives what the row says, on
 * both engine artifacts. The rows are read from the snippet that owns them.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { readSpellingGuide } from '../../../apps/docs/src/utils/spelling-table.js';
import { ENGINES, type EngineParityResult, type ParityEngine } from './engine-parity-harness.js';
import { REPO_ROOT } from './helpers/docs-blocks.js';

const { names, write, avoid } = readSpellingGuide(
    readFileSync(path.join(REPO_ROOT, 'docs/specs/snippets/core-concepts.md'), 'utf8'),
);

/** What the build collects for each row, and what it reports. */
const EXPECTED: Readonly<Record<string, { classes: string[]; codes: string[] }>> = {
    static: { classes: ['m-2', 'm-0'], codes: [] },
    variants: { classes: [], codes: [] },
    'one-value': { classes: ['p-(--_sz-p)'], codes: [] },
    'keyword-key': { classes: ['text-right', 'text-left'], codes: [] },
    component: { classes: ['m-4'], codes: [] },
    slots: { classes: ['p-2'], codes: [] },
    data: { classes: [], codes: [] },
    'unread-object': { classes: [], codes: ['fallback-nudge'] },
    'other-prop': { classes: [], codes: [] },
    'array-value': { classes: ['p-4', 'rounded-lg'], codes: ['fallback-nudge'] },
    'keyword-value': { classes: [], codes: ['runtime-value'] },
};

/** The classes of the declarations above the tables, in every module here. */
const FACTORY_CLASSES = ['px-2', 'px-6'];

/**
 * The code of a cell that is one code span.
 *
 * @param cell - The cell.
 * @returns The text of the span.
 */
function codeOf(cell: string): string {
    return /^`([^`]+)`$/.exec(cell)?.[1] ?? expect.fail(`not one code span: ${cell}`);
}

/**
 * Compiles an example beside the names the tables use.
 *
 * @param example - The element.
 * @param transform - The engine artifact.
 * @returns The result.
 */
function compile(example: string, transform: ParityEngine): EngineParityResult {
    const imports = "import { szr, szv } from 'csszyx';\n";
    const source = `${imports}${names}export const shown = () => ${example};\n`;
    return transform(source, { filename: '/p/example.tsx' });
}

/** Each row as its id, what is written and what the build writes. */
const ROWS = [
    ...write.rows.map(({ id, cells }) => [id, codeOf(cells[1]), codeOf(cells[2])] as const),
    ...avoid.rows.map(({ id, cells }) => [id, codeOf(cells[0]), codeOf(cells[1])] as const),
];

describe.each(ENGINES)('the spelling table, %s', (_engine, transform) => {
    it.each(ROWS)('%s', (id, example, written) => {
        const result = compile(example, transform);
        expect(result.code).toContain(`shown = () => ${written};`);
        const classes = [...(result.classes ?? [])].filter(cls => !FACTORY_CLASSES.includes(cls));
        const codes = (result.issues ?? []).map(({ code }) => code);
        expect({ classes, codes }).toEqual(EXPECTED[id]);
    });

    it('collects both looks of the factory from its config', () => {
        const classes = [...(compile('null', transform).classes ?? [])];
        expect(classes).toEqual(FACTORY_CLASSES);
    });

    it('compiles the plain object `array-value` points to', () => {
        const result = compile('<div sz={{ ...card, w: size }} />', transform);
        expect([...(result.classes ?? [])]).toContain('w-(--_sz-w)');
        expect(result.issues).toEqual([]);
    });
});
