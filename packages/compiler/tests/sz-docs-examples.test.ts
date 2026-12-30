/**
 * Every `sz` example a person or an assistant can copy is one the engine takes
 * without a report, or one that says on the page what is wrong with it.
 *
 * An example says so with `❌`, or with the id of the report, on its own line
 * or in the comment right above it. There is no list of excused pages: a new
 * finding is fixed in the example or named beside it.
 *
 * `szv` factories and the calls that read them are `szv-docs-examples.test.ts`.
 *
 * The cost is one transform per block and engine artifact, linear in the text
 * of the pages. What it cannot see is a wrong sentence outside a block.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

import { ENGINES, type EngineParityResult, type ParityEngine } from './engine-parity-harness.js';
import { type Block, blocksOf, DOC_PAGES, REPO_ROOT, walk } from './helpers/docs-blocks.js';

/** The attributes csszyx compiles. */
const SZ_ATTRIBUTES: ReadonlySet<string> = new Set(['sz', 'szs']);

/**
 * Whether a block holds a style csszyx compiles.
 *
 * @param block - The block.
 * @returns True for an `sz` or `szs` attribute.
 */
function hasSz(block: Block): boolean {
    let found = false;
    walk(block.tree, node => {
        found ||= ts.isJsxAttribute(node) && SZ_ATTRIBUTES.has(node.name.getText());
    });
    return found;
}

/**
 * The modules a block can be, line for line: as written, with each element at
 * the start of a line as its own statement, and as the children of a fragment.
 *
 * @param block - The block.
 * @returns The sources to try, in order.
 */
function sourcesOf(block: Block): string[] {
    const text = block.lines.join('\n');
    return [text, text.replaceAll(/^(?=<[a-z])/gim, ';'), `const shown = <>${text}</>;`];
}

/**
 * Compiles a block with the first source that parses.
 *
 * @param block - The block.
 * @param transform - The engine artifact.
 * @returns The result, or null when no source parses.
 */
function compile(block: Block, transform: ParityEngine): EngineParityResult | null {
    for (const source of sourcesOf(block)) {
        const result = transform(source, { filename: '/p/example.tsx' });
        if (!result.issues?.some(({ code }) => code === 'parse-error')) return result;
    }
    return null;
}

/**
 * Whether an example says what the engine reports about it.
 *
 * @param block - The block.
 * @param line - The line of the report in the block, from 0.
 * @param code - The id of the report.
 * @returns True when the line, or the comment lines right above it, say so.
 */
function isNamed(block: Block, line: number, code: string): boolean {
    const { lines } = block;
    const names = (text: string): boolean => text.includes('❌') || text.includes(code);
    if (names(lines[line] ?? '')) return true;
    for (let above = line - 1; /^\s*(?:\/\/|\{?\/\*)/.test(lines[above] ?? ''); above--) {
        if (names(lines[above])) return true;
    }
    return false;
}

/**
 * What the engine reports about the examples of a page and the page does not.
 *
 * @param blocks - The page's blocks.
 * @param transform - The engine artifact.
 * @returns One line per finding.
 */
function unnamedFindings(blocks: Block[], transform: ParityEngine): string[] {
    return blocks.filter(hasSz).flatMap(block => {
        const result = compile(block, transform);
        if (result === null) return [`${block.at} does not parse`];
        return (result.issues ?? [])
            .map(({ code, line }) => ({ code, line: (line ?? 1) - 1 }))
            .filter(({ code, line }) => !isNamed(block, line, code))
            .map(({ code, line }) => {
                const shown = (block.lines[line] ?? '').trim();
                return `${block.page}:${block.firstLine + line} ${code}: ${shown}`;
            });
    });
}

const PAGES = DOC_PAGES.map(
    page => [page, blocksOf(page, readFileSync(path.join(REPO_ROOT, page), 'utf8'))] as const,
).filter(([, blocks]) => blocks.some(hasSz));

describe('sz examples in the docs', () => {
    it('reads the pages that teach it', () => {
        expect(PAGES.map(([page]) => page)).toEqual(
            expect.arrayContaining([
                'apps/docs/src/content/docs/docs/build-time-vs-runtime.mdx',
                'apps/docs/src/content/docs/docs/reference/warnings.mdx',
                'apps/docs/src/content/docs/docs/sz-props.mdx',
                'docs/specs/llms-template.md',
                'docs/specs/snippets/core-concepts.md',
                'packages/csszyx/README.md',
            ]),
        );
    });

    describe.each(ENGINES)('%s', (_engine, transform) => {
        it.each(PAGES)('%s shows nothing the engine reports', (_page, blocks) => {
            expect(unnamedFindings(blocks, transform)).toEqual([]);
        });
    });
});

describe.each(ENGINES)('the reader of those examples, %s', (_engine, transform) => {
    const read = (...lines: string[]): string[] =>
        unnamedFindings(blocksOf('page', ['```tsx', ...lines, '```', ''].join('\n')), transform);

    it.each([
        ['an unknown key', ['<b sz={{ textColor: "red-500" }} />;'], 'page:2 unknown-key'],
        [
            'a prop forwarded in sz',
            ['const A = ({ sz }) => <b sz={sz} />;'],
            'page:2 fallback-nudge',
        ],
        [
            'a finding in the second of two elements',
            ['<b sz={{ p: 4 }} />', '<b sz={{ textColor: "red-500" }} />'],
            'page:3 unknown-key',
        ],
        [
            'the line under a marked one',
            ['<b sz={{ nope: 1 }} />; // ❌', '<b sz={{ nope: 1 }} />;'],
            'page:3 unknown-key',
        ],
        ['an example that does not parse', ['<b sz={{ p: 4 } />;'], 'page:2 does not parse'],
    ])('finds %s', (_label, lines, expected) => {
        const found = read(...lines);
        expect(found).toHaveLength(1);
        expect(found[0]).toContain(expected);
    });

    it.each([
        ['an example with no report', ['<b sz={{ p: 4 }} />;']],
        [
            'a constant beside the elements that use it',
            ['const a = { p: 4 };', '<b sz={a} />', '<i sz={a} />'],
        ],
        ['one marked on its line', ['<b sz={{ nope: 1 }} />; // ❌']],
        [
            'one named in the comment above',
            ['// unknown-key: a key no table has', '<b sz={{ nope: 1 }} />;'],
        ],
        ['a block with no sz', ['const a = ;']],
    ])('leaves out %s', (_label, lines) => {
        expect(read(...lines)).toEqual([]);
    });
});
