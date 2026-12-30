/**
 * The code blocks of the pages people and assistants copy csszyx code from: the
 * guides, the README files npm shows, and the template and snippets the llms
 * files are generated from. One reader, so every test of the examples reads the
 * same pages the same way.
 */
import { globSync } from 'node:fs';
import path from 'node:path';

import ts from 'typescript';

/** The repository's root. */
export const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..');

/** Every page with examples, relative to the root, in name order. */
export const DOC_PAGES: readonly string[] = globSync(
    [
        'apps/docs/src/content/docs/**/*.mdx',
        'docs/api/*.md',
        'docs/specs/*.md',
        'docs/specs/snippets/*.md',
        'packages/*/README.md',
        'README.md',
    ],
    { cwd: REPO_ROOT },
)
    .map(file => file.replaceAll(path.sep, '/'))
    .sort();

/** One fenced code block, parsed. */
export interface Block {
    /** `<page>:<line>` of the block's first code line. */
    at: string;
    /** The page. */
    page: string;
    /** The page line of the block's first code line. */
    firstLine: number;
    lines: string[];
    tree: ts.SourceFile;
}

/**
 * The script blocks of a page. A block is parsed for reading only, so the
 * sibling JSX elements examples like to show side by side are no obstacle.
 *
 * @param page - The page's name, for the place of a finding.
 * @param text - Its text.
 * @returns Its blocks, in page order.
 */
export function blocksOf(page: string, text: string): Block[] {
    return [...text.matchAll(/^```(?:tsx|jsx|ts|js)\b[^\n]*\n([\s\S]*?)^```/gm)].map(match => {
        const firstLine = text.slice(0, match.index).split('\n').length + 1;
        return {
            at: `${page}:${firstLine}`,
            page,
            firstLine,
            lines: match[1].split('\n'),
            tree: ts.createSourceFile(
                'block.tsx',
                match[1],
                ts.ScriptTarget.Latest,
                true,
                ts.ScriptKind.TSX,
            ),
        };
    });
}

/**
 * Visit a node and everything under it.
 *
 * @param node - Where to start.
 * @param visit - Called once per node.
 */
export function walk(node: ts.Node, visit: (node: ts.Node) => void): void {
    visit(node);
    ts.forEachChild(node, child => walk(child, visit));
}
