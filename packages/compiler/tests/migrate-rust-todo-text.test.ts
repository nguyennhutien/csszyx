/**
 * What a page shows is the same before and after a resolve pass takes the
 * `@sz-todo` comments out. JSX trims the blanks at a line break and shows any
 * other space, so a comment between two runs of blanks decides what both show.
 *
 * Every arrangement of the blanks below, around one comment and around two, is
 * read by TypeScript's own JSX transform on both sides of the pass.
 */
import { createContext, runInContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { isRustMigrateAvailable, migrateRustBatch } from '../src/migrate-rust.js';

const MARKER = '{/* @sz-todo: card */}';
const BEFORE = ['', 'open', '{x}', '<i />'];
/** Blanks every JSX transform reads alike. */
const BLANKS = ['', ' ', '\t', '\n  ', ' \n  ', '\n\n', '\r\n\t', ' \r\n'];
/** Spaces esbuild, Rolldown and TypeScript drop at a line break, and SWC shows. */
const WIDE = ['\u3000', '\n\u3000', '\u00A0\n ', ' \n\u00A0 '];

/**
 * Every run of blanks before, between and after a number of comments.
 *
 * @param blanks - The runs to arrange.
 * @param comments - How many comments stand in a row.
 * @returns The source of each arrangement.
 */
function around(blanks: readonly string[], comments: number): string[] {
    let rows = [...blanks];
    for (let index = 0; index < comments; index++) {
        rows = rows.flatMap(row => blanks.map(blank => row + MARKER + blank));
    }
    return rows;
}

/**
 * The elements a resolve pass leaves of the ones it is given.
 *
 * @param elements - JSX elements, as source.
 * @returns Each element after the pass.
 */
function resolved(elements: readonly string[]): string[] {
    const files = elements.map(element => ({
        filename: 'a.tsx',
        source: `export const a = ${element};`,
    }));
    return migrateRustBatch(files, { customMap: { card: 'sz:keep' } }).map(({ code }) =>
        code.slice('export const a = '.length, -1),
    );
}

/**
 * The children each element of a list renders, neighbouring texts joined.
 *
 * @param elements - JSX elements, as source.
 * @returns One list of children per element.
 */
function shown(elements: readonly string[]): string[] {
    const { outputText } = ts.transpileModule(`[${elements.join(',\n')}];`, {
        fileName: 'a.tsx',
        compilerOptions: { jsx: ts.JsxEmit.React, jsxFactory: 'h', target: ts.ScriptTarget.ESNext },
    });
    const context = createContext({
        x: 1,
        h: (type: string, _props: unknown, ...children: unknown[]) => ({ type, children }),
    });
    const rendered = runInContext(outputText, context) as { children: unknown[] }[];
    return rendered.map(({ children }) =>
        children.map(child => (typeof child === 'string' ? child : JSON.stringify(child))).join(''),
    );
}

describe.skipIf(!isRustMigrateAvailable())('the text around a marker', () => {
    const elements = (rows: string[]) =>
        BEFORE.flatMap(text => rows.map(row => `<p>${text}${row}<b className="card" /></p>`));

    it.each([1, 2])('shows as it did, with %i in a row', comments => {
        const before = elements(around(BLANKS, comments));
        const after = resolved(before);
        expect(after.filter(element => element.includes('@sz-todo'))).toEqual([]);
        const [was, is] = [shown(before), shown(after)];
        const changed = before.flatMap((element, index) =>
            was[index] === is[index] ? [] : [[element, after[index]]],
        );
        expect(changed).toEqual([]);
    });

    it('keeps each space a transform may show', () => {
        const wide = (source: string) => source.replaceAll(/[^\u3000\u00A0]/g, '');
        const before = elements(around([...WIDE, ' ', '\n'], 2));
        expect(resolved(before).map(wide)).toEqual(before.map(wide));
    });
});
