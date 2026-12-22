/**
 * The words of an sz key, or of what someone typed in place of one, as a
 * search takes them: `transformGpu`, `transform-gpu` and `transform gpu` are
 * all `transform`, `gpu`.
 *
 * Browser-safe, and it reads no table. The `unknown-key` help puts these
 * words in a docs URL and `csszyx_lookup` matches them, so both read a key
 * the same way.
 *
 * @module key-words
 */

/**
 * Whether a code point is `a-z` or `0-9`.
 *
 * @param code - The code point.
 * @returns Whether it is.
 */
function isLowerOrDigit(code: number): boolean {
    return (code >= 97 && code <= 122) || (code >= 48 && code <= 57);
}

/**
 * Some joined words with one more.
 *
 * @param joined - The words so far, or `''`.
 * @param separator - What goes between two words.
 * @param word - The word to add.
 * @returns The joined words.
 */
function withWord(joined: string, separator: string, word: string): string {
    return joined === '' ? word : joined + separator + word;
}

/**
 * The lowercase words of some text, joined by a separator.
 *
 * A word is a run of ASCII letters and digits. It ends before a capital that
 * follows a lowercase letter or a digit, and at any other ASCII character,
 * which is dropped. A character past ASCII is no separator: the word it is in
 * is dropped whole, so `bgMàu` is `bg` and not `bg`, `m`, `u`. So a word is
 * `a-z` and `0-9` only: it needs no encoding in a URL and carries no control
 * character to a terminal.
 *
 * Cost: one pass over the text, linear in its length `n`, and one string per
 * word plus the result. It is written as a loop, with no array of words,
 * because the renderer calls it for every `unknown-key` it renders: measured
 * with `node scripts/check-diagnostic-cost.mjs` on 2026-12-22, the `eager`
 * workload ran 150 to 153 scavenges beyond `clean` this way, 163 building
 * an array and joining it, and 208 with a `replace`, a `split`, a `filter`
 * and a `map`.
 * Total on every string: text with no word left gives `''`.
 * `tests/key-words.test.ts` covers the domain.
 *
 * @param text - A key, or a query.
 * @param separator - What goes between two words.
 * @returns The joined words.
 */
export function joinKeyWords(text: string, separator: string): string {
    let joined = '';
    let start = -1;
    let pastAscii = false;
    let afterLowerOrDigit = false;
    for (let i = 0; i <= text.length; i++) {
        const code = text.codePointAt(i) ?? 0;
        const upper = code >= 65 && code <= 90;
        const foreign = code > 127;
        const lowerOrDigit = isLowerOrDigit(code);
        const inWord = upper || lowerOrDigit || foreign;
        if (start >= 0 && (!inWord || (upper && afterLowerOrDigit))) {
            if (!pastAscii) {
                joined = withWord(joined, separator, text.slice(start, i));
            }
            start = -1;
        }
        if (start < 0 && inWord) {
            start = i;
            pastAscii = false;
        }
        pastAscii ||= foreign;
        afterLowerOrDigit = lowerOrDigit || foreign;
    }
    return joined.toLowerCase();
}

/**
 * The lowercase words of some text, as {@link joinKeyWords} reads them.
 *
 * @param text - A key, or a query.
 * @returns The words, in order.
 */
export function keyWords(text: string): string[] {
    const joined = joinKeyWords(text, ' ');
    return joined === '' ? [] : joined.split(' ');
}
