import { describe, expect, it } from 'vitest';

import { NOT_ABOUT_SPELLING, SPELLING_GUIDE, SPELLING_ROWS } from '../data/spelling-rows';
import { DIAGNOSTIC_DATA } from './diagnostic-page';
import { readSpellingGuide } from './spelling-table';

/** Every id the build or `csszyx check` reports. */
const REPORTED = DIAGNOSTIC_DATA.diagnostics
    .filter(({ surfaces }) => surfaces.engine || surfaces.check)
    .map(({ id }) => id);

describe('the rows a diagnostic links to', () => {
    it('hold every id about how `sz` is written', () => {
        const missing = REPORTED.filter(id => !(id in SPELLING_ROWS) && !NOT_ABOUT_SPELLING.has(id));
        expect(missing).toEqual([]);
    });

    it('name no id twice and none that is not reported', () => {
        const listed = [...Object.keys(SPELLING_ROWS), ...NOT_ABOUT_SPELLING];
        expect(listed.filter(id => !REPORTED.includes(id))).toEqual([]);
        expect(new Set(listed).size).toBe(listed.length);
    });

    it('are rows of the tables', () => {
        const rows = [...SPELLING_GUIDE.write.rows, ...SPELLING_GUIDE.avoid.rows].map(({ id }) => id);
        expect(Object.values(SPELLING_ROWS).filter(row => !rows.includes(row))).toEqual([]);
    });
});

describe('the reader of the tables', () => {
    const TABLE = '| Row | Write |\n| --- | --- |\n| `a` | `x` |\n';
    const SECTION = `# T\n\n## Which spelling for which value\n\n\`\`\`tsx\nconst x = 1;\n\`\`\`\n\n${TABLE}\n${TABLE}`;

    it('reads the names and the cells after the id', () => {
        const guide = readSpellingGuide(`${SECTION}\n## Next\n\n${TABLE}`);
        expect(guide.names).toBe('const x = 1;\n');
        expect(guide.avoid).toEqual({ columns: ['Row', 'Write'], rows: [{ id: 'a', cells: ['`x`'] }] });
    });

    it('stops on a snippet without the section, or with another shape', () => {
        expect(() => readSpellingGuide('# T\n')).toThrow('Which spelling');
        expect(() => readSpellingGuide(`${SECTION}\n${TABLE}`)).toThrow('two tables');
    });
});
