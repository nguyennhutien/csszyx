/**
 * The CSS reader every pass that skips comments and strings shares.
 *
 * Read as CSS Syntax Level 3 tokenizes them: a comment runs from `/*` to the
 * next `*\/`, or to the end of the text when it never closes; a string runs
 * from its quote to the same quote, an unescaped line break (a bad string),
 * or the end, and a backslash carries the character after it, in a string
 * or out of one. A comment opener inside a string or after a backslash is
 * text.
 *
 * Cost: `n` is the text's length. Each helper searches forward once from
 * where it starts, and the strip visits every index once, so it is `O(n)`;
 * `cssDeclarations` adds a copy of its context per declaration.
 * The regex form (`/\/\*[\s\S]*?\*\//`) is polynomial on an unterminated `/*`
 * followed by many `a/*` (CodeQL js/polynomial-redos), which is why none is
 * used. Domain: any text; nothing throws.
 *
 * @module
 */

/**
 * Where a comment that opens at `open` ends.
 *
 * @param css - The stylesheet.
 * @param open - Index of the `/` of `/*`.
 * @returns The index just past `*\/`, or the text's length when it never closes.
 */
export function cssCommentEnd(css: string, open: number): number {
    const close = css.indexOf('*/', open + 2);
    return close === -1 ? css.length : close + 2;
}

/**
 * Where a string that opens at `open` ends.
 *
 * @param css - The stylesheet.
 * @param open - Index of the opening quote.
 * @returns The index just past its closing quote, the index of the unescaped
 *          line break that ends it, or the text's length.
 */
export function cssStringEnd(css: string, open: number): number {
    const quote = css[open];
    for (let index = open + 1; index < css.length; index++) {
        const char = css[index];
        if (char === '\\') index++;
        else if (char === quote) return index + 1;
        else if (char === '\n') return index;
    }
    return css.length;
}

/**
 * Where the text a pass skips at `index` ends: a comment, a string, or an
 * escape, whose backslash carries the character after it, so an escaped
 * quote (`.quote\'s`) opens no string.
 *
 * @param css - The stylesheet.
 * @param index - Index to read from.
 * @returns The index just past what is skipped, or -1 when nothing is.
 */
export function cssOpaqueEnd(css: string, index: number): number {
    const char = css[index];
    if (char === '/' && css[index + 1] === '*') return cssCommentEnd(css, index);
    if (char === '"' || char === "'") return cssStringEnd(css, index);
    if (char === '\\') return Math.min(index + 2, css.length);
    return -1;
}

/**
 * Where a character first stands in code at or after `from`: a comment, a
 * string or an escape that holds it is read past ({@link cssOpaqueEnd}), so
 * the `&` of `[x="a&b"]` or `.a\&b` is not found.
 *
 * @param css - The stylesheet.
 * @param char - One character to find.
 * @param from - Index to search from.
 * @returns Its index, or -1 when it stands in code nowhere past `from`.
 */
export function cssCodeIndexOf(css: string, char: string, from = 0): number {
    let index = from;
    while (index < css.length) {
        const skipped = cssOpaqueEnd(css, index);
        if (skipped !== -1) index = skipped;
        else if (css[index] === char) return index;
        else index++;
    }
    return -1;
}

/** How {@link stripCssBlockComments} reads a comment that never closes. */
export interface StripCssCommentsOptions {
    /**
     * `strip` (the default) removes it to the end of the text, as CSS does;
     * `keep` leaves it and the rest as written, for a scan that would rather
     * read a declaration it should have skipped than drop every one after a
     * stray `/*`.
     */
    unterminated?: 'strip' | 'keep';
}

/**
 * The stylesheet with every block comment removed and every string kept.
 *
 * @param code - CSS source that may contain block comments.
 * @param options - How a comment that never closes is read.
 * @returns The source without its comments.
 */
export function stripCssBlockComments(code: string, options: StripCssCommentsOptions = {}): string {
    if (!code.includes('/*')) return code;
    const keepUnterminated = options.unterminated === 'keep';
    let out = '';
    let copied = 0;
    let index = 0;
    while (index < code.length) {
        const end = cssOpaqueEnd(code, index);
        if (end === -1) {
            index++;
        } else if (code[index] !== '/') {
            index = end;
        } else {
            // A close ends the comment only past its opener: `/*/` is open.
            const closed = end >= index + 4 && code.endsWith('*/', end);
            if (keepUnterminated && !closed) break;
            out += code.slice(copied, index);
            index = end;
            copied = index;
        }
    }
    return out + code.slice(copied);
}

/** A declaration, and the prelude of each block around it, outermost first. */
export interface CssDeclaration {
    context: string[];
    text: string;
}

/**
 * Every declaration of a stylesheet with the selectors and at-rules around
 * it, each trimmed and otherwise as written. A statement at the top level
 * (`@import "x";`) comes with an empty context.
 *
 * One forward pass after the comments are stripped: a string or an escape is
 * skipped whole ({@link cssOpaqueEnd}), and inside a `(…)` or `[…]` a `;`,
 * `{` or `}` ends nothing, as CSS Syntax Level 3 reads a block's contents. A
 * stray `}` closes nothing; an unclosed block ends at the end of the text.
 *
 * Cost: `n` is the text's length, `d` the deepest nesting. `O(n + k·d)` for
 * `k` declarations, each copying its context. Domain: any text; nothing
 * throws.
 *
 * @param css - The stylesheet.
 * @returns Each declaration, in source order.
 */
export function cssDeclarations(css: string): CssDeclaration[] {
    const code = stripCssBlockComments(css);
    const out: CssDeclaration[] = [];
    const context: string[] = [];
    let depth = 0;
    let start = 0;
    let index = 0;
    while (index < code.length) {
        const skipped = cssOpaqueEnd(code, index);
        if (skipped !== -1) {
            index = skipped;
            continue;
        }
        const char = code[index];
        if (char === '(' || char === '[') depth++;
        else if ((char === ')' || char === ']') && depth > 0) depth--;
        else if (depth === 0 && (char === '{' || char === '}' || char === ';')) {
            endSegment(char, code.slice(start, index).trim(), context, out);
            start = index + 1;
        }
        index++;
    }
    endSegment(';', code.slice(start).trim(), context, out);
    return out;
}

/**
 * What a `{`, `}` or `;` at the top of a block does with the text before it:
 * `{` opens a block whose prelude it is, `}` and `;` end a declaration if the
 * text holds one, and `}` closes the innermost block.
 *
 * @param char - The `{`, `}` or `;`.
 * @param text - The trimmed text since the last of them.
 * @param context - The preludes of the open blocks, changed in place.
 * @param out - The declarations so far, added to in place.
 */
function endSegment(char: string, text: string, context: string[], out: CssDeclaration[]): void {
    if (char === '{') context.push(text);
    else if (text) out.push({ context: [...context], text });
    if (char === '}') context.pop();
}
