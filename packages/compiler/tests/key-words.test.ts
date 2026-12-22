import { describe, expect, it } from 'vitest';

import { joinKeyWords, keyWords } from '../src/key-words.js';

describe('keyWords', () => {
    it.each([
        ['transformGpu', ['transform', 'gpu']],
        ['transform-gpu', ['transform', 'gpu']],
        ['transform gpu', ['transform', 'gpu']],
        ['bgURL', ['bg', 'url']],
        ['gridCols2', ['grid', 'cols2']],
        ['p', ['p']],
        ['--my_var', ['my', 'var']],
    ])('splits %s at capitals and at every character outside a-z and 0-9', (text, words) => {
        expect(keyWords(text)).toEqual(words);
    });

    it.each(['', '$$', '\u001b[', 'цвет'])('has no word for %j', text => {
        expect(keyWords(text)).toEqual([]);
    });

    it('keeps only a-z and 0-9, so a word is safe in a URL and in a terminal as written', () => {
        const hostile = 'a\u001b]8;;http://x\u0007b?q=<c>&d#e%2F"f\'gKh';
        expect(keyWords(hostile).join(' ')).toMatch(/^[a-z\d]+(?: [a-z\d]+)*$/);
    });

    it('joins the words with the separator it is given, and gives an empty string for none', () => {
        expect(joinKeyWords('transformGpu', '%20')).toBe('transform%20gpu');
        expect(joinKeyWords('p', '%20')).toBe('p');
        expect(joinKeyWords('$$', '%20')).toBe('');
    });

    it('starts no word at a capital that opens the text or follows a capital', () => {
        expect(keyWords('Gpu')).toEqual(['gpu']);
        expect(keyWords('URLPath')).toEqual(['urlpath']);
        expect(keyWords('a1B')).toEqual(['a1', 'b']);
    });

    it.each([
        ['màuNền', []],
        ['bgMàu', ['bg']],
        ['màuBg', ['bg']],
        ['àBg', ['bg']],
        ['bg màu p4', ['bg', 'p4']],
        ['naïve', []],
        ['a\u{1F600}b', []],
        ['a\uD83Db\uDE00c', []],
        ['x\u{1F600} y', ['y']],
    ])('drops the whole word a character past ASCII is in: %j', (text, words) => {
        expect(keyWords(text)).toEqual(words);
    });

    it('gives every word of a key of 100,000 capitals', () => {
        // `a`, then 99,999 of `ba`, then `b`.
        expect(keyWords('aB'.repeat(100_000))).toHaveLength(100_001);
    });
});
