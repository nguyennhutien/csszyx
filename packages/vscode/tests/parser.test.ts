/**
 * Parser tests — cover both JSX (`sz={{ ... }}`) and HTML attribute
 * (`sz="{...}"`, `sz='{...}'`) forms.
 *
 * These are pure-function tests; no VS Code APIs involved.
 */

import { describe, expect, it } from 'vitest';
import { cpuMsPerCall } from '../../core/tests/helpers/cpu-time.js';
import {
    extractSzObjectAt,
    findSzExpressionAt,
    findSzExpressions,
    parseSzContext,
} from '../src/parser.js';

describe('parseSzContext — JSX form', () => {
    it.each([
        ['outside JSX', '<div className="foo">', { type: 'none' }],
        ['outside source code', 'const x = 1;', { type: 'none' }],
        ['after a closed expression', '<div sz={{ p: 4 }}>', { type: 'none' }],
        ['in an empty object', '<div sz={{ ', { type: 'key', depth: 1 }],
        ['while typing a prop', '<div sz={{ p: 4, b', { type: 'key' }],
        ['after a top-level colon', '<div sz={{ p: ', { type: 'value', currentKey: 'p' }],
        ['in a variant object', '<div sz={{ hover: { ', { type: 'variant-key', depth: 2 }],
        [
            'after a variant colon',
            '<div sz={{ hover: { bg: ',
            { type: 'variant-value', currentKey: 'bg' },
        ],
        ['after a closed variant', '<div sz={{ hover: { bg: "red" }, ', { type: 'key', depth: 1 }],
        ['after a quoted key colon', '<div sz={{ "a:b": ', { type: 'key' }],
        ['after arbitrary brackets', '<div sz={{ p: [calc(100%-2px)], ', { type: 'key' }],
        [
            'after nested arbitrary brackets',
            '<div sz={{ w: [minmax(0,arr[i]):x], ',
            { type: 'key', depth: 1 },
        ],
    ])('classifies context %s', (_label, source, expected) => {
        expect(parseSzContext(source)).toMatchObject(expected);
    });
});

describe('parseSzContext — HTML attribute form (double quote)', () => {
    it('returns key at top-level of an empty HTML attr', () => {
        const ctx = parseSzContext('<div sz="{ ');
        expect(ctx.type).toBe('key');
        expect(ctx.depth).toBe(1);
    });

    it('returns value with currentKey after a colon', () => {
        const ctx = parseSzContext('<div sz="{ bg: ');
        expect(ctx.type).toBe('value');
        expect(ctx.currentKey).toBe('bg');
    });

    it('returns variant-key inside nested variant', () => {
        const ctx = parseSzContext('<div sz="{ hover: { ');
        expect(ctx.type).toBe('variant-key');
        expect(ctx.depth).toBe(2);
    });

    it('returns variant-value after colon inside nested variant', () => {
        const ctx = parseSzContext('<div sz="{ hover: { bg: ');
        expect(ctx.type).toBe('variant-value');
        expect(ctx.currentKey).toBe('bg');
    });

    it('returns none after the closing }" of the attribute', () => {
        expect(parseSzContext('<div sz="{ p: 4 }"').type).toBe('none');
    });

    it('handles single-quoted string values inside the attribute', () => {
        const ctx = parseSzContext("<div sz=\"{ bg: 'blue-500', ");
        expect(ctx.type).toBe('key');
    });
});

describe('parseSzContext — HTML implicit form (no outer braces)', () => {
    it('returns key at start of an implicit attr', () => {
        const ctx = parseSzContext('<div sz="');
        expect(ctx.type).toBe('key');
        expect(ctx.depth).toBe(1);
    });

    it('returns key while typing a prop name', () => {
        const ctx = parseSzContext('<div sz="b');
        expect(ctx.type).toBe('key');
    });

    it('returns value with currentKey after a colon', () => {
        const ctx = parseSzContext('<div sz="bg: ');
        expect(ctx.type).toBe('value');
        expect(ctx.currentKey).toBe('bg');
    });

    it('returns key after a comma (next prop)', () => {
        const ctx = parseSzContext("<div sz=\"bg: 'red', ");
        expect(ctx.type).toBe('key');
        expect(ctx.depth).toBe(1);
    });

    it('returns variant-key inside nested variant', () => {
        const ctx = parseSzContext('<div sz="hover: { ');
        expect(ctx.type).toBe('variant-key');
        expect(ctx.depth).toBe(2);
    });

    it('returns variant-value after colon inside variant', () => {
        const ctx = parseSzContext('<div sz="hover: { bg: ');
        expect(ctx.type).toBe('variant-value');
        expect(ctx.currentKey).toBe('bg');
    });

    it('returns none after the attribute closing quote', () => {
        expect(parseSzContext('<div sz="bg: \'red\'"').type).toBe('none');
    });

    it('also works with single-quoted attribute', () => {
        const ctx = parseSzContext("<div sz='color: ");
        expect(ctx.type).toBe('value');
        expect(ctx.currentKey).toBe('color');
    });
});

describe('parseSzContext — HTML attribute form (single quote)', () => {
    it('returns key at top-level of a single-quoted attribute', () => {
        const ctx = parseSzContext("<div sz='{ ");
        expect(ctx.type).toBe('key');
    });

    it('returns value with currentKey after colon', () => {
        const ctx = parseSzContext("<div sz='{ color: ");
        expect(ctx.type).toBe('value');
        expect(ctx.currentKey).toBe('color');
    });

    it('handles double-quoted string values inside a single-quoted attribute', () => {
        const ctx = parseSzContext('<div sz=\'{ bg: "blue-500", ');
        expect(ctx.type).toBe('key');
    });
});

describe('parseSzContext — picks the rightmost open expression', () => {
    it('prefers a later HTML open over an earlier closed JSX', () => {
        const ctx = parseSzContext('<div sz={{ p: 4 }}><span sz="{ bg: ');
        expect(ctx.type).toBe('value');
        expect(ctx.currentKey).toBe('bg');
    });

    it('prefers a later JSX open over an earlier closed HTML', () => {
        const ctx = parseSzContext('<div sz="{ p: 4 }"><span sz={{ color: ');
        expect(ctx.type).toBe('value');
        expect(ctx.currentKey).toBe('color');
    });
});

describe('findSzExpressions', () => {
    it.each([
        ['JSX', '<div sz={{ p: 4 }} />', ['{ p: 4 }']],
        ['double-quoted HTML', '<div sz="{ p: 4 }">', ['{ p: 4 }']],
        ['single-quoted HTML', "<div sz='{ p: 4 }'>", ['{ p: 4 }']],
        [
            'multiple attributes',
            '<a sz={{ p: 1 }}></a><b sz="{ p: 2 }"></b>',
            ['{ p: 1 }', '{ p: 2 }'],
        ],
        [
            'nested JSX variants',
            '<div sz={{ hover: { bg: "red" } }} />',
            ['{ hover: { bg: "red" } }'],
        ],
        [
            'nested HTML variants',
            '<div sz="{ hover: { bg: \'red\' } }">',
            ["{ hover: { bg: 'red' } }"],
        ],
        ['braces inside strings', '<div sz={{ css: "a}b" }} />', ['{ css: "a}b" }']],
    ])('extracts %s expressions', (_label, source, expectedObjects) => {
        const res = findSzExpressions(source);
        expect(res.map(expression => expression.objText)).toEqual(expectedObjects);
    });

    it('records the correct startOffset for later range calculations', () => {
        const text = '   <div sz="{ p: 4 }">';
        const res = findSzExpressions(text);
        expect(res[0].startOffset).toBe(text.indexOf('{'));
    });
});

describe('findSzExpressions — implicit form', () => {
    it('extracts an implicit double-quoted attribute', () => {
        const text = '<div sz="bg: \'red\', p: 4">';
        const res = findSzExpressions(text);
        expect(res).toHaveLength(1);
        expect(res[0].objText).toBe("bg: 'red', p: 4");
        expect(res[0].needsWrap).toBe(true);
        expect(res[0].startOffset).toBe(text.indexOf('bg'));
    });

    it('extracts an implicit single-quoted attribute', () => {
        const text = '<div sz=\'bg: "red"\'>';
        const res = findSzExpressions(text);
        expect(res).toHaveLength(1);
        expect(res[0].objText).toBe('bg: "red"');
        expect(res[0].needsWrap).toBe(true);
    });

    it('marks explicit forms as not-needing-wrap', () => {
        const res = findSzExpressions('<div sz="{ p: 4 }">');
        expect(res[0].needsWrap).toBe(false);
    });

    it('treats whitespace-then-{ as explicit (runtime does too)', () => {
        const text = '<div sz="  { p: 4 }">';
        const res = findSzExpressions(text);
        expect(res[0].needsWrap).toBe(false);
        expect(res[0].objText).toBe('{ p: 4 }');
    });

    it('extracts two implicit attributes on one line', () => {
        const text = '<a sz="p: 1"></a><b sz="p: 2"></b>';
        const res = findSzExpressions(text);
        expect(res).toHaveLength(2);
        expect(res[0].objText).toBe('p: 1');
        expect(res[1].objText).toBe('p: 2');
    });
});

describe('findSzExpressionAt', () => {
    it('returns needsWrap=true for cursor inside an implicit attr', () => {
        const text = '<div sz="bg: \'red\'">';
        const cursor = text.indexOf('bg');
        const hit = findSzExpressionAt(text, cursor);
        expect(hit?.needsWrap).toBe(true);
    });

    it('returns needsWrap=false for cursor inside an explicit attr', () => {
        const text = '<div sz="{ bg: \'red\' }">';
        const cursor = text.indexOf('bg');
        const hit = findSzExpressionAt(text, cursor);
        expect(hit?.needsWrap).toBe(false);
    });
});

describe('parseSzContext — string escapes and call forms', () => {
    it('skips escaped quotes inside string values', () => {
        const ctx = parseSzContext("<div sz={{ content: 'a\\'b', ");
        expect(ctx.type).toBe('key');
        expect(ctx.depth).toBe(1);
    });

    it('recognizes szv through a member access (csszyx.szv)', () => {
        const ctx = parseSzContext('csszyx.szv({ base: { bg: ');
        expect(ctx.form).toBe('szv');
        expect(ctx.type).toBe('variant-value');
    });

    it('rejects szv-lookalike identifiers (myszv is not a csszyx call)', () => {
        expect(parseSzContext('myszv({ p: ').type).toBe('none');
    });

    it('rejects szv( not followed by an object literal', () => {
        expect(parseSzContext('szv(options, ').type).toBe('none');
    });

    it('treats whitespace-then-{ as explicit in both attribute quote styles', () => {
        const dq = parseSzContext('<div sz="  { bg: ');
        expect(dq.type).toBe('value');
        expect(dq.currentKey).toBe('bg');
        const sq = parseSzContext("<div sz='  { bg: ");
        expect(sq.type).toBe('value');
        expect(sq.currentKey).toBe('bg');
    });
});

describe('findSzExpressions — unterminated and escaped input', () => {
    it('returns nothing for an unterminated explicit object', () => {
        expect(findSzExpressions('<div sz={{ p: 4')).toEqual([]);
    });

    it('returns nothing for an unterminated implicit attribute', () => {
        expect(findSzExpressions('<div sz="p: 4')).toEqual([]);
    });

    it('continues past an unterminated expression to a later complete one', () => {
        const res = findSzExpressions('<div sz={{ p: 4 <div sz={{ m: 2 }} />');
        expect(res).toHaveLength(1);
        expect(res[0].objText).toBe('{ m: 2 }');
    });

    it('treats whitespace-then-{ as explicit in a single-quoted attribute', () => {
        const res = findSzExpressions("<div sz=' { p: 4 }'>");
        expect(res).toHaveLength(1);
        expect(res[0].objText).toBe('{ p: 4 }');
        expect(res[0].needsWrap).toBe(false);
    });

    it('skips escaped quotes inside strings of an explicit object', () => {
        // The escaped quote must not end the string early — the following
        // `}` sits inside the string and must not close the object.
        const text = "<div sz={{ content: 'a\\'}b' }} />";
        const res = findSzExpressions(text);
        expect(res).toHaveLength(1);
        expect(res[0].objText).toBe("{ content: 'a\\'}b' }");
    });

    it('skips escaped quotes inside nested strings of an implicit attribute', () => {
        const text = "<div sz=\"content: 'a\\'b', p: 4\">";
        const res = findSzExpressions(text);
        expect(res).toHaveLength(1);
        expect(res[0].objText).toBe("content: 'a\\'b', p: 4");
        expect(res[0].needsWrap).toBe(true);
    });
});

describe('extractSzObjectAt', () => {
    it('returns the object enclosing the cursor', () => {
        const text = '<div sz="{ p: 4 }">';
        const cursor = text.indexOf('p');
        expect(extractSzObjectAt(text, cursor)).toBe('{ p: 4 }');
    });

    it('returns null when cursor is outside every sz expression', () => {
        const text = '<div sz={{ p: 4 }}> outside';
        const cursor = text.indexOf('outside');
        expect(extractSzObjectAt(text, cursor)).toBeNull();
    });

    it('picks the expression containing the cursor when multiple exist', () => {
        const text = '<a sz={{ p: 1 }}></a><b sz="{ color: \'red\' }"></b>';
        const cursor = text.indexOf('color');
        expect(extractSzObjectAt(text, cursor)).toBe("{ color: 'red' }");
    });

    it('wraps implicit form with `{ ... }` for eval safety', () => {
        const text = '<div sz="bg: \'red\', p: 4">';
        const cursor = text.indexOf('bg');
        expect(extractSzObjectAt(text, cursor)).toBe("{ bg: 'red', p: 4 }");
    });
});

describe('incomplete editor input', () => {
    it.each(['szr(', 'szv(123', 'szr(   '])('ignores %s without an object argument', text => {
        expect(parseSzContext(text).type).toBe('none');
    });

    it.each([
        ['szr({ p: 1 }); szv({ base: { color:', 'szv', 'color'],
        ['szv({}); szr({ p:', 'szr', 'p'],
        ['<Card szs={{header: {p: 1}}} />; szv({base: { m:', 'szv', 'm'],
        ['szr({}); <Card szs={{header: { gap:', 'szs', 'gap'],
    ])('uses the last styling expression in %s', (text, form, currentKey) => {
        expect(parseSzContext(text)).toMatchObject({
            form,
            currentKey,
            type: expect.stringMatching(/value$/),
        });
    });

    it('has a normalized nonempty key at every value cursor position', () => {
        const samples = [
            '<div sz={{ p: 4, hover: { color: "red", gap: [1, 2] }, m: 2 }} />',
            '<div sz="p: 4, hover: { color: \'red\' }, m: 2">',
            'szv({ base: {p: 1}, variants: {size: {lg: {gap: 2}}}})',
            "szr({ '': 4, ['computed']: 2, : 3, valid: { color: 'red' } })",
        ];
        for (const text of samples) {
            for (let end = 0; end <= text.length; end++) {
                const context = parseSzContext(text.slice(0, end));
                if (context.type === 'value' || context.type === 'variant-value') {
                    expect(context.currentKey).toMatch(/^[a-z_$][\w$]*$/i);
                    expect(context.siblings).toContain(context.currentKey);
                    expect(context.depth).toBeGreaterThan(0);
                }
            }
        }
    });
});

// JSX and HTML both allow whitespace around an attribute's `=`, and the editor
// reads the attribute as the build does (the shared `jsxAttributes` reader).
describe('the sz attribute with space around its `=`', () => {
    it.each([
        ['a JSX object', '<div sz = {{ ', { type: 'key', depth: 1 }],
        ['a JSX object after a line break', '<div sz\n={{ p: ', { type: 'value', currentKey: 'p' }],
        ['an explicit HTML object', '<div sz = "{ ', { type: 'key', depth: 1 }],
        ['an implicit HTML object', "<div sz = 'p: ", { type: 'value', currentKey: 'p' }],
    ])('reads the context in %s', (_label, source, expected) => {
        expect(parseSzContext(source)).toMatchObject(expected);
    });

    it('finds every expression however each `=` is spaced', () => {
        const text = '<a sz={{ p: 4 }} /><b sz = {{ m: 2 }} /><i sz = "w: 4" />';
        expect(findSzExpressions(text).map(e => e.objText)).toEqual([
            '{ p: 4 }',
            '{ m: 2 }',
            'w: 4',
        ]);
    });

    it.each([
        ['data-sz with an object', '<a data-sz={{ p: 4 }} />'],
        ['data-sz with a string', '<a data-sz="p: 4" />'],
        ['xsz with an object', '<a xsz={{ p: 4 }} />'],
        ['xsz with a string', "<a xsz = 'p: 4' />"],
    ])('does not read %s, an attribute that only ends in `sz`', (_label, text) => {
        expect(findSzExpressions(text)).toEqual([]);
        expect(parseSzContext(text.slice(0, text.indexOf('p:') + 3)).type).toBe('none');
    });
});

describe('findSzExpressions on a long file', () => {
    /**
     * How much longer the scan of `large` takes than the scan of `small`, in
     * CPU time per scan (`cpuMsPerCall`), each kept at its fastest of several runs
     * after a warm-up.
     *
     * @param small - Source text.
     * @param large - The same shape, longer.
     * @returns The ratio of the fastest scans.
     */
    function growth(small: string, large: string): number {
        const best = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
        for (let run = 0; run < 5; run++) {
            [small, large].forEach((text, side) => {
                const ms = cpuMsPerCall(() => findSzExpressions(text));
                if (run > 0) best[side] = Math.min(best[side], ms);
            });
        }
        return best[1] / best[0];
    }

    // Each expression is looked up from where the last one ended, so eight
    // times the attributes scan in about eight times the time, where a lookup
    // from the first attribute each time scans in about sixty-four. Eight
    // times rather than sixteen keeps the smaller scan long enough that load
    // on the machine moves the ratio little.
    it('scans in linear time in the number of sz attributes', () => {
        const fill = (count: number): string => '<i sz={{ p: 4 }} />'.repeat(count);
        expect(growth(fill(5_000), fill(40_000))).toBeLessThan(24);
    });
});

// A comment is not code: an apostrophe in one opened a string to the end of
// the file, and a brace in one moved the object's end, so the object lost its
// hover and its diagnostics and the code after it was offered sz keys.
describe('a comment inside an sz object', () => {
    it.each([
        ['an apostrophe in a line comment', "{\n  // don't wrap\n  p: 4,\n}"],
        ['an apostrophe in a block comment', "{ /* it's */ p: 4 }"],
        ['a quote in a comment', '{ p: 4, // 5" wide\n m: 2 }'],
        ['a brace in a comment', '{ p: 4, /* } */ m: 2 }'],
        ['an opening brace in a comment', '{ p: 4, // {\n m: 2 }'],
        ['a comment opener in a string', "{ bg: 'url(//a.b/c)', m: 2 }"],
        ['braces in a template', '{ w: `${ { a: 1 }.a }px`, m: 2 }'],
    ])('ends the object after %s', (_label, body) => {
        const source = `<a sz={${body}}>it's</a>;\n<b sz={{ m: 1 }} />`;
        expect(findSzExpressions(source).map(expr => expr.objText)).toEqual([body, '{ m: 1 }']);
    });

    it('does not end the object at a brace in a comment still being typed', () => {
        expect(findSzExpressions('<a sz={{ p: 4 /* } />')).toEqual([]);
    });

    it.each([
        ['after an apostrophe', "<a sz={{ // don't\n p: 4, ", { type: 'key', siblings: ['p'] }],
        ['after a brace', '<a sz={{ /* } */ hover: { p: ', { type: 'variant-value' }],
        ['after a key in a comment', '<a sz={{ /* m: 1, */ p: 4, ', { siblings: ['p'] }],
        ['in the markup after it', "<a sz={{ p: 4 /* it's */ }}>{ ", { type: 'none' }],
        ['in a line comment', '<a sz={{ p: 4, // m: ', { type: 'none' }],
        ['in a block comment', '<a sz={{ p: 4, /* m: ', { type: 'none' }],
        ['after a closed call', 'const a = szv({ base: { p: 4 } }); f({ ', { type: 'none' }],
    ])('reads the cursor %s', (_label, source, expected) => {
        expect(parseSzContext(source)).toMatchObject(expected);
    });
});
