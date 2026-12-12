/**
 * Linear scans for `@csszyx/runtime` helper imports.
 *
 * The import-injection passes need to answer "does this module already import
 * helper X from '@csszyx/runtime'?" and "where is its existing import clause?".
 * The previous regexes (`\{[^{}]*\bNAME\b[^{}]*\}`) had two open `[^{}]*` runs
 * around the needle, which a coverage-guided ReDoS checker (recheck) reports as
 * quadratic-by-search: on a long clause with no closing brace the match retries
 * from each position. These helpers do a single forward pass instead.
 *
 * @module
 */
import { maskJsComments, startsInCode } from './js-lexer.js';

/**
 * Matches one `import { … } from '@csszyx/runtime'` clause, or one from
 * `@csszyx/runtime/merge`, where the slim merge helpers live, with a SINGLE
 * bounded group. One `[^{}]*` between literal braces is linear (verified
 * safe by recheck); the quadratic form only appeared when a second open run sat
 * on the other side of an inner needle.
 */
const RUNTIME_IMPORT_CLAUSE_RE =
    /import\s+\{([^{}]*)\}\s*from\s*['"]@csszyx\/runtime(?:\/merge)?['"]/g;

/** One specifier of a named import or export clause. */
export interface NamedSpecifier {
    /** The name taken from the module. */
    imported: string;
    /** The name it is bound to here. */
    local: string;
    /** `type X`: a type only, which brings no value at run time. */
    typeOnly: boolean;
}

/**
 * Split the text between the `{` and `}` of an import or export clause into
 * its specifiers: `a`, `a as b`, `type a`, `type a as b`, with any whitespace,
 * line breaks included, between the words. The RSC boundary check and the
 * runtime-import scan both read a clause through this, so a helper is either
 * imported for both or for neither.
 *
 * Cost: linear in the body (one split on `,`, one on whitespace per part).
 * Domain: the body as the clause pattern captured it, comments already masked
 * by the caller; a string specifier (`"a-b" as c`) reads with its quotes,
 * which names no helper.
 *
 * @param clauseBody - The text between the braces.
 * @returns Each specifier, in order.
 */
export function namedSpecifiers(clauseBody: string): NamedSpecifier[] {
    const specifiers: NamedSpecifier[] = [];
    for (const part of clauseBody.split(',')) {
        // A single split of a short specifier is linear.
        const words = part.trim().split(/\s+/);
        const typeOnly = words.length > 1 && words[0] === 'type' && words[1] !== 'as';
        if (typeOnly) words.shift();
        const imported = words[0];
        if (!imported) continue;
        const local = words.length === 3 && words[1] === 'as' ? (words[2] as string) : imported;
        specifiers.push({ imported, local, typeOnly });
    }
    return specifiers;
}

/**
 * Whether `code` already imports `helper` from `@csszyx/runtime` or its
 * `/merge` entry. A re-export (`export { _sz } from …`) binds no name in the
 * module, so it does not count: the helper still needs an import. Exact-name equivalent of the old
 * `\bHELPER\b`-in-clause regex — `_sz` never matches inside `_szMerge` or
 * `__szColorVar` there (no word boundary), and exact comparison agrees.
 *
 * @param code - Module source.
 * @param helper - Helper name to look for.
 * @param local - The name the code calls it by, when the engine renamed it:
 *        only an import bound to that name counts.
 * @returns True when the helper is imported from `@csszyx/runtime`.
 */
export function importsRuntimeHelper(code: string, helper: string, local?: string): boolean {
    return runtimeImportsOf(code).bindings.some(
        specifier =>
            !specifier.typeOnly &&
            specifier.imported === helper &&
            (local === undefined || specifier.local === local),
    );
}

/** What a module's code imports from the runtime, read once per text. */
interface RuntimeImports {
    /** Every specifier of an in-code clause from `@csszyx/runtime` or `/merge`. */
    readonly bindings: readonly NamedSpecifier[];
    /** The first in-code `import { … } from '@csszyx/runtime'`, to append onto. */
    readonly append: RuntimeImportClause | null;
}

/**
 * Whether a name appended to `import { <body>` needs a comma first.
 *
 * @param prefix - `import { <body>` from the comment-masked text.
 * @returns False when the body is empty or ends in a comma.
 */
function needsCommaAfter(prefix: string): boolean {
    const body = prefix.slice(prefix.indexOf('{') + 1).trimEnd();
    return body.trim() !== '' && !body.endsWith(',');
}

/** The last text read and what it imports: the injector asks about one text in a row. */
let lastRead: { code: string; imports: RuntimeImports } | null = null;

/**
 * What `code` imports from the runtime. The injector asks once per helper a
 * module needs and then for the clause to append to, all on one text, and the
 * answer takes a lexer pass over the module (about 36 µs on an average module,
 * measured 2026-12-11); one remembered text makes those questions one pass.
 * A new text replaces it, so it holds one module at a time.
 *
 * Cost: linear in the module (one comment mask, one walk placing the matches).
 *
 * @param code - Module source.
 * @returns Its runtime imports.
 */
function runtimeImportsOf(code: string): RuntimeImports {
    if (lastRead?.code === code) return lastRead.imports;
    const masked = maskJsComments(code);
    const clauses = Array.from(masked.matchAll(RUNTIME_IMPORT_CLAUSE_RE));
    const appends = Array.from(masked.matchAll(RUNTIME_IMPORT_APPEND_RE));
    const starts = [...new Set([...clauses, ...appends].map(match => match.index))].sort(
        (a, b) => a - b,
    );
    const inCode = new Set(starts.length === 0 ? [] : startsInCode(code, starts));
    const append = appends.find(match => inCode.has(match.index));
    const imports: RuntimeImports = {
        bindings: clauses
            .filter(match => inCode.has(match.index))
            .flatMap(match => namedSpecifiers(match[1] as string)),
        // From the source, not the masked text: a comment in the clause stays.
        append:
            append === undefined
                ? null
                : {
                      start: append.index,
                      statement: code.slice(append.index, append.index + append[0].length),
                      prefixWithBody: code.slice(
                          append.index,
                          append.index + (append[1] as string).length,
                      ),
                      needsComma: needsCommaAfter(append[1] as string),
                  },
    };
    lastRead = { code, imports };
    return imports;
}

/**
 * The entries an author reaches the runtime's calls through, each of which
 * exports `szr`; `/merge` and `/lite` only join strings.
 */
const AUTHOR_RUNTIME_ENTRIES: ReadonlySet<string> = new Set([
    '@csszyx/runtime',
    '@csszyx/runtime/core',
    'csszyx',
    'csszyx/core',
    'csszyx/browser',
    'csszyx/browser.dev',
]);

/**
 * Whether a module loads one of `names` from an entry an author writes the
 * runtime's calls against, as the engine's parse lists what it loads: a
 * load with no name (a namespace, an `export *`, an `import()` or a
 * `require()`) reaches every one, and a bare one (`import 'csszyx'`) none.
 *
 * @param loads - What the module loads, from `scanModuleLinks`.
 * @param names - Exported names to look for.
 * @returns True when one of them is reached.
 */
export function reachesAuthorRuntimeCall(
    loads: ReadonlyArray<{ specifier: string; name?: string | null; bare?: boolean | null }>,
    names: ReadonlySet<string>,
): boolean {
    return loads.some(
        load =>
            AUTHOR_RUNTIME_ENTRIES.has(load.specifier) &&
            !load.bare &&
            (load.name == null || names.has(load.name)),
    );
}

/**
 * Import-only clause (no re-export), capturing the prefix-plus-body so the
 * append site can reconstruct byte-identically. `[^{}]*` here is the same safe
 * single-run shape; import-only because you cannot append named imports onto an
 * `export … from`.
 */
const RUNTIME_IMPORT_APPEND_RE = /(import\s+\{[^{}]*)\}\s*from\s*['"]@csszyx\/runtime['"]/g;

/** A located `import { … } from '@csszyx/runtime'` statement to append onto. */
export interface RuntimeImportClause {
    /** Where the statement starts in the module. */
    readonly start: number;
    /** The full matched statement text. */
    readonly statement: string;
    /** `import { <body>` — everything up to but not including the `}`. */
    readonly prefixWithBody: string;
    /**
     * Whether a name appended after the body needs a comma first: false for an
     * empty body and for one that already ends in a comma, comments aside.
     */
    readonly needsComma: boolean;
}

/**
 * Find the first `import { … } from '@csszyx/runtime'` statement (import only,
 * not re-export), for appending new named imports onto. Linear replacement for
 * `^(import\s*\{[^}]*)\}\s*from\s*'…'/m`, whose `[^}]*` re-scanned from each
 * line start under the `m` flag.
 *
 * @param code - Module source.
 * @returns The located clause, or null when no such import exists.
 */
export function findRuntimeImportClause(code: string): RuntimeImportClause | null {
    return runtimeImportsOf(code).append;
}
