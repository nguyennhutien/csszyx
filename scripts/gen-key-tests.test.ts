import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
    classTokens,
    fillPlaceholders,
    hasVariantColon,
    parseSzProp,
    snippetRows,
    szObjectLiterals,
} from './gen-key-tests.mjs';

describe('key-test generator parsing', () => {
    it('splits only top-level commas in class cells', () => {
        assert.deepEqual(classTokens('`grid-cols-[1fr,2fr]`, `p-4`'), [
            'grid-cols-[1fr,2fr]',
            'p-4',
        ]);
        assert.deepEqual(classTokens('translate-[calc(1px,2px)], m-2'), [
            'translate-[calc(1px,2px)]',
            'm-2',
        ]);
    });

    it('parses strings in either quote, and reads nothing but a literal', () => {
        assert.deepEqual(parseSzProp("{ color: 'red', content: '\"a, b: c\"' }"), {
            color: 'red',
            content: '"a, b: c"',
        });
        assert.deepEqual(parseSzProp(`{ '[&_*]': { bgImg: "url('/a.png')" } }`), {
            '[&_*]': { bgImg: "url('/a.png')" },
        });
        for (const text of ['{ ... }', '{ ...a, p: 4 }', '{ p: x }', '4']) {
            assert.equal(parseSzProp(text), null, text);
        }
    });

    it('takes one sz object literal per code span, however deep', () => {
        assert.deepEqual(
            szObjectLiterals('`{ group: { a: { hover: { p: 2 } } } }` or `{ m: 4 }`, see `sz`'),
            ['{ group: { a: { hover: { p: 2 } } } }', '{ m: 4 }'],
        );
    });

    it('writes a value for every placeholder', () => {
        assert.equal(fillPlaceholders('p-<number>/<int> <percentage>'), 'p-4/4 50%');
    });

    it('reads each table by its own header', () => {
        const rows = snippetRows(
            [
                '| CSS | Tailwind v4 Class | `sz` Prop (Canonical) | `sz` Prop (Alias) |',
                '| --- | --- | --- | --- |',
                '| x | `p-4` | `{ p: 4 }` | `{ padding: 4 }` |',
                '',
                '| y | `m-4` | `{ m: 4 }` | |',
                '',
                '| Example `sz` Prop | Output Class |',
                '| --- | --- |',
                '| `{ z: 1 }` | `z-1` |',
                '',
                '| Property | Note |',
                '| --- | --- |',
                '| `p` | `{ p: 9 }` |',
            ].join('\n'),
        );
        assert.deepEqual(rows, [
            { line: 3, classes: ['p-4'], objects: ['{ p: 4 }', '{ padding: 4 }'], unread: [] },
            { line: 5, classes: ['m-4'], objects: ['{ m: 4 }'], unread: [] },
            { line: 9, classes: ['z-1'], objects: ['{ z: 1 }'], unread: [] },
        ]);
    });

    it('names an sz cell that holds a brace it reads no object from', () => {
        const unreadOf = (cell: string) =>
            snippetRows(
                ['| Tailwind Class | `sz` Prop |', '| --- | --- |', `| \`p-4\` | ${cell} |`].join(
                    '\n',
                ),
            ).flatMap(row => row.unread);
        // A whole attribute, an object outside a code span, an array.
        for (const cell of [
            '`sz={{ p: 9 }}`',
            '{ p: 9 }',
            '`[{ p: 9 }]`',
            '`{ p: 4 }` or { p: 9 }',
            // A span that closes right before the brace does not hold it.
            '`x`{ p: 9 } `y`',
        ]) {
            assert.equal(unreadOf(cell).length, 1, cell);
        }
        // Prose beside an object, and braces inside one, are read.
        for (const cell of [
            '`{ p: 4 }`',
            '`{ p: 4 }`, `{ m: 1 }` (alias)',
            "`{ css: { color: 'red' } }`",
            // A padded span is the object the reader takes from it.
            '` { p: 9 } `',
            '',
        ]) {
            assert.deepEqual(unreadOf(cell), [], cell);
        }
    });

    it('names a table with an sz column and no class column, unless it is listed as prose', () => {
        const unknown = snippetRows(
            ['| Class | `sz` Prop |', '| --- | --- |', '| `p-4` | `{ p: 9 }` |'].join('\n'),
        );
        assert.deepEqual(unknown, [
            {
                line: 1,
                classes: [],
                objects: [],
                unread: ['a table with an `sz` column and no class column: Class | sz Prop'],
            },
        ]);
        const prose = snippetRows(
            [
                '| Component props type | `sz` typed? |',
                '| --- | --- |',
                '| `x` | `{ p: 9 }` |',
            ].join('\n'),
        );
        assert.deepEqual(prose, []);
    });

    it('reads a colon inside brackets or parens as part of the value', () => {
        for (const cls of [
            'bg-[length:8px]',
            'bg-(position:--x)',
            'shadow-(color:--v)',
            '[--brand:navy]',
        ]) {
            assert.equal(hasVariantColon(cls), false, cls);
        }
        for (const cls of ['hover:p-2', 'md:bg-[length:8px]', '[&>li]:p-1', 'group-hover/x:p-1']) {
            assert.equal(hasVariantColon(cls), true, cls);
        }
    });
});
