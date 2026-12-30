/**
 * The tables of "Which spelling for which value", read from the snippet that
 * owns them (`docs/specs/snippets/core-concepts.md`). The guide page, the
 * `/e/<code>` pages and the engine test of each row all read this result, so
 * the rows are written once.
 */

/** The heading the tables stand under. */
const HEADING = '## Which spelling for which value\n';

/** One table: its column names and its rows, each a list of Markdown cells. */
export interface SpellingTable {
    columns: string[];
    rows: SpellingRow[];
}

/** One row, by the id in its first column. */
export interface SpellingRow {
    id: string;
    /** Every cell after the id, as Markdown. */
    cells: string[];
}

/** What the section holds. */
export interface SpellingGuide {
    /** The declarations the rows use, as the section prints them. */
    names: string;
    /** What to write. */
    write: SpellingTable;
    /** What leaves a class with no CSS. */
    avoid: SpellingTable;
}

/**
 * The cells of a table line. No cell of these tables holds a `|`.
 *
 * @param line - The line.
 * @returns Its cells, trimmed.
 */
function cellsOf(line: string): string[] {
    return line
        .split('|')
        .slice(1, -1)
        .map(cell => cell.trim());
}

/**
 * Reads the section. Linear in the text of the snippet.
 *
 * @param markdown - The whole snippet file.
 * @returns The declarations and both tables.
 */
export function readSpellingGuide(markdown: string): SpellingGuide {
    const start = markdown.indexOf(HEADING);
    if (start === -1) throw new Error(`no "${HEADING.trim()}" in the snippet`);
    const [section] = markdown.slice(start + HEADING.length).split(/^## /m);
    const names = /^```tsx\n([\s\S]*?)^```/m.exec(section)?.[1];
    const tables = [...section.matchAll(/^\|.*(?:\n\|.*)*/gm)].map(([block]): SpellingTable => {
        const [head, , ...body] = block.split('\n').map(cellsOf);
        return {
            columns: head,
            rows: body.map(([id, ...cells]) => ({ id: id.replaceAll('`', ''), cells })),
        };
    });
    const [write, avoid] = tables;
    if (names === undefined || tables.length !== 2) {
        throw new Error('the section holds one code block and two tables');
    }
    return { names, write, avoid };
}

/**
 * The address of a row on the guide page.
 *
 * @param id - The row.
 * @returns Its fragment, without `#`.
 */
export function spellingAnchor(id: string): string {
    return `write-${id}`;
}
