/**
 * Module requests read by the shared lexer, for a source the engine could not
 * parse. The RSC boundary and the stylesheet walk both fall back to it.
 *
 * @module
 */
import { maskJsComments, walkJsLiterals } from '@csszyx/tailwind-oracle/js-lexer';

/** A `require` or `import` call's callee, at the end of the text before its `(`. */
const LOADING_CALLEE_RE = /(?:^|[^\w$.])(?:require|import)$/;

/** The word before a specifier that loads it: `from`, or `import` in `import 'x'`. */
const LOADING_WORD_RE = /(?:^|[^\w$.])(?:from|import)$/;

/**
 * Whether the code that ends at `previous` loads the specifier after it:
 * `from` in an import or re-export, `import` in a side-effect import, or the
 * `(` of a `require(` or `import(` call.
 *
 * @param code - The module's code.
 * @param previous - Index of the last code character before the specifier.
 * @returns True for a load.
 */
export function loadsSpecifierAfter(code: string, previous: number): boolean {
    if (code.charAt(previous) !== '(') {
        return LOADING_WORD_RE.test(code.slice(Math.max(0, previous - 6), previous + 1));
    }
    let callee = previous;
    while (callee > 0 && /\s/.test(code.charAt(callee - 1))) callee--;
    return LOADING_CALLEE_RE.test(code.slice(Math.max(0, callee - 8), callee));
}

/**
 * `import` or `export` opening a statement that is erased with its types, in
 * the code that ends where the specifier starts. `type` is a default import's
 * name before a comma (`import type, { a } from`) and before a `from` that
 * ends the code (`import type from`).
 */
const TYPE_ONLY_STATEMENT_RE = /^(?:import|export)\s+type(?:of)?(?![\w$])(?!\s*,)(?!\s+from\s*$)/;

/**
 * `import` or `export` as a word of its own, not a part of a name or a
 * member, or a character no import or re-export clause holds.
 */
const STATEMENT_KEYWORD_RE = /[;=()]|(?<![\w$.])(?:import|export)(?![\w$])/g;

/** The code before a quoted name in a clause: `{ 'a' as b, c as 'd' }`, `* as 'ns'`. */
const CLAUSE_NAME_RE = /(?:[{,]|(?:^|[^\w$.])as)$/;

/**
 * Every specifier a text loads, as the lexer reads it: a string, or a
 * template with no placeholder, that follows `from`, `import`, `import(` or
 * `require(` in code. For a source no parser accepts.
 *
 * A specifier after `from` or `import` counts when a statement is open for
 * it: an `import` or `export` keyword stands in the code since the literal
 * before, with no `;`, `=`, `(` or `)` after it, which no clause holds. The
 * statement stays open across a quoted name in its clause
 * (`import { 'a-b' as x } from`). A type-only statement (`import type`,
 * `export type`, Flow's `import typeof`) opens none, since a bundler erases
 * it. Comments are masked first, so none is read as code. The lexer has no
 * JSX text state, so `import x from "./x"` in text still counts.
 *
 * `O(n)` time and space for `n` source bytes: one pass to mask comments and
 * one over the literals, each reading the code back to the literal before
 * it once. Total on any text. Deterministic: source order.
 *
 * @param code - Module source.
 * @returns The specifiers, in source order.
 */
export function lexedLoadSpecifiers(code: string): string[] {
    const out: string[] = [];
    const text = maskJsComments(code);
    let lastEnd = 0;
    let open = false;
    walkJsLiterals(text, ({ kind, start, end, previous }) => {
        open = opensValueStatement(text.slice(lastEnd, start), open);
        lastEnd = end;
        const called = text.charAt(previous) === '(';
        if (
            kind !== 'regex' &&
            end - start >= 2 &&
            text.charAt(end - 1) === text.charAt(start) &&
            (called || open) &&
            loadsSpecifierAfter(text, previous)
        ) {
            out.push(text.slice(start + 1, end - 1));
        }
        open &&= CLAUSE_NAME_RE.test(text.slice(Math.max(0, previous - 2), previous + 1));
        return false;
    });
    return out;
}

/**
 * Whether a statement that loads a module at run time is open where the
 * code between two literals ends.
 *
 * @param between - The code from the end of one literal to the next, comments masked.
 * @param open - Whether one was open where that code starts.
 * @returns True when the last `import` or `export` keyword after the last
 *          `;`, `=`, `(` or `)` does not open a type-only statement, or when
 *          the code holds neither and a statement was open.
 */
function opensValueStatement(between: string, open: boolean): boolean {
    let keyword = open ? 0 : -1;
    for (const { 0: word, index } of between.matchAll(STATEMENT_KEYWORD_RE)) {
        keyword = word.length > 1 ? index : -1;
    }
    return keyword !== -1 && !TYPE_ONLY_STATEMENT_RE.test(between.slice(keyword));
}
