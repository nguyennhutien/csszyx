/**
 * The CSS reader every pass that skips comments and strings shares, read as
 * CSS Syntax Level 3 tokenizes them: a comment runs to `*\/` or the end of the
 * text, and a string to its quote, an unescaped line break, or the end.
 */
import { describe, expect, it } from 'vitest';
import { cpuMs } from '../../core/tests/helpers/cpu-time.js';
import {
    cssCodeIndexOf,
    cssCommentEnd,
    cssDeclarations,
    cssOpaqueEnd,
    cssStringEnd,
    stripCssBlockComments,
} from '../src/css-comments.js';

describe('cssCommentEnd', () => {
    it('ends after `*/`, or at the end of the text when the comment never closes', () => {
        expect(cssCommentEnd('a /* b */ c', 2)).toBe(9);
        expect(cssCommentEnd('/**/', 0)).toBe(4);
        expect(cssCommentEnd('/* open', 0)).toBe(7);
    });
});

describe('cssStringEnd', () => {
    it('ends after its quote, at an unescaped line break, or at the end', () => {
        expect(cssStringEnd('"a" b', 0)).toBe(3);
        expect(cssStringEnd(`'a\\'b' c`, 0)).toBe(6);
        expect(cssStringEnd('"a\nb"', 0)).toBe(2);
        // An escaped line break continues the string.
        expect(cssStringEnd('"a\\\nb" c', 0)).toBe(6);
        expect(cssStringEnd('"open', 0)).toBe(5);
    });
});

describe('cssOpaqueEnd', () => {
    it('skips a comment, a string or an escape, and nothing else', () => {
        expect(cssOpaqueEnd('a /* b */ c', 2)).toBe(9);
        expect(cssOpaqueEnd('a "b" c', 2)).toBe(5);
        expect(cssOpaqueEnd(".a\\'b", 2)).toBe(4);
        expect(cssOpaqueEnd('a\\', 1)).toBe(2);
        expect(cssOpaqueEnd('a / b', 2)).toBe(-1);
        expect(cssOpaqueEnd('a b', 0)).toBe(-1);
    });
});

describe('cssCodeIndexOf', () => {
    it('finds the character where it stands in code, past comments, strings and escapes', () => {
        expect(cssCodeIndexOf('&[x="a&b"] &', '&')).toBe(0);
        expect(cssCodeIndexOf('&[x="a&b"] &', '&', 1)).toBe(11);
        expect(cssCodeIndexOf(".a\\&b /* & */ '&' &", '&')).toBe(18);
        expect(cssCodeIndexOf('[x="{"] {', '{')).toBe(8);
        expect(cssCodeIndexOf('"&', '&')).toBe(-1);
        expect(cssCodeIndexOf('a', '&')).toBe(-1);
    });
});

describe('stripCssBlockComments', () => {
    it('removes every comment, the last to the end when it never closes', () => {
        expect(stripCssBlockComments('a /* x */ b /* y */c')).toBe('a  b c');
        expect(stripCssBlockComments('@utility a {} /* @utility b {}')).toBe('@utility a {} ');
        expect(stripCssBlockComments('no comment')).toBe('no comment');
    });

    it('can leave a comment that never closes, and the rest, as written', () => {
        const css = '@utility a {} /* x */ @utility b {} /* @utility c {}';
        expect(stripCssBlockComments(css, { unterminated: 'keep' })).toBe(
            '@utility a {}  @utility b {} /* @utility c {}',
        );
        // A closing `*/` that ends the text closes the comment.
        expect(stripCssBlockComments('a /* b */', { unterminated: 'keep' })).toBe('a ');
        // `/*/` opens a comment and does not close it.
        expect(stripCssBlockComments('a{} /*/', { unterminated: 'keep' })).toBe('a{} /*/');
        expect(stripCssBlockComments('/*/', { unterminated: 'keep' })).toBe('/*/');
        expect(stripCssBlockComments('a /*/ b */', { unterminated: 'keep' })).toBe('a ');
    });

    it('keeps a comment opener inside a string as text', () => {
        expect(stripCssBlockComments('a { content: "/*"; } /* x */ @utility b {}')).toBe(
            'a { content: "/*"; }  @utility b {}',
        );
        expect(stripCssBlockComments("a { content: '*/ /*' } b")).toBe("a { content: '*/ /*' } b");
    });

    it('reads an escaped quote outside a string as text, not as a string', () => {
        expect(stripCssBlockComments(".quote\\'s { color: red } /* @utility old {} */ b")).toBe(
            ".quote\\'s { color: red }  b",
        );
        expect(stripCssBlockComments('.a\\"b {} /* c */')).toBe('.a\\"b {} ');
    });

    it('stays linear on an unterminated comment opener repeated', () => {
        const hostile = `/*${'a/*'.repeat(200_000)}`;
        const start = cpuMs();
        expect(stripCssBlockComments(hostile)).toBe('');
        expect(cpuMs() - start).toBeLessThan(1000);
    });
});

describe('cssDeclarations', () => {
    it('gives each declaration with the preludes of the blocks around it', () => {
        const css = '@layer u { @media (hover: hover) { .a:hover { b: 1; c: 2 } } .d { e: 3 } }';
        expect(cssDeclarations(css)).toEqual([
            { context: ['@layer u', '@media (hover: hover)', '.a:hover'], text: 'b: 1' },
            { context: ['@layer u', '@media (hover: hover)', '.a:hover'], text: 'c: 2' },
            { context: ['@layer u', '.d'], text: 'e: 3' },
        ]);
    });

    it('ends a declaration at nothing a comment, string, escape or block holds', () => {
        const css = '.a\\{\\;b { content: ";}{"; /* x; } */ d: url("a;b"); e: f(g;h) }';
        expect(cssDeclarations(css)).toEqual([
            { context: ['.a\\{\\;b'], text: 'content: ";}{"' },
            { context: ['.a\\{\\;b'], text: 'd: url("a;b")' },
            { context: ['.a\\{\\;b'], text: 'e: f(g;h)' },
        ]);
    });

    it('reads any text without throwing: a statement, a stray close, an open block', () => {
        expect(cssDeclarations('@import "x"; } .a { b: 1')).toEqual([
            { context: [], text: '@import "x"' },
            { context: ['.a'], text: 'b: 1' },
        ]);
        expect(cssDeclarations('')).toEqual([]);
        expect(cssDeclarations('a { b: c(')).toEqual([{ context: ['a'], text: 'b: c(' }]);
    });

    it('stays linear on deep nesting and on an unclosed parenthesis', () => {
        const start = cpuMs();
        expect(cssDeclarations(`${'a{'.repeat(2_000)}b:1`)).toHaveLength(1);
        expect(cssDeclarations(`a{b:${'('.repeat(200_000)};c:1}`)).toHaveLength(1);
        expect(cssDeclarations('a{b:1;}'.repeat(50_000))).toHaveLength(50_000);
        expect(cpuMs() - start).toBeLessThan(1000);
    });
});
