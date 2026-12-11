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
 * Matches one `import|export { … } from '@csszyx/runtime'` clause, or one from
 * `@csszyx/runtime/merge`, where the slim merge helpers live, with a SINGLE
 * bounded group. One `[^{}]*` between literal braces is linear (verified
 * safe by recheck); the quadratic form only appeared when a second open run sat
 * on the other side of an inner needle.
 */
const RUNTIME_IMPORT_CLAUSE_RE =
    /(?:import|export)\s+\{([^{}]*)\}\s*from\s*['"]@csszyx\/runtime(?:\/merge)?['"]/g;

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
 * Whether `code` already imports (or re-exports) `helper` from
 * `@csszyx/runtime` or its `/merge` entry. Exact-name equivalent of the old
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
    return clausesInCode(code, RUNTIME_IMPORT_CLAUSE_RE).some(match =>
        namedSpecifiers(match[1] as string).some(
            specifier =>
                !specifier.typeOnly &&
                specifier.imported === helper &&
                (local === undefined || specifier.local === local),
        ),
    );
}

/**
 * The matches of a global clause pattern that are code. The pattern reads the
 * text with its comments masked, so a comment between two names leaves the
 * names; a match whose start sits in a comment, a string or a template (a
 * JSDoc `@example` showing the import) is dropped. Offsets are the source's,
 * since the mask keeps every one.
 *
 * @param code - Module source.
 * @param pattern - A global pattern for a clause.
 * @returns The matches, in order.
 */
function clausesInCode(code: string, pattern: RegExp): RegExpExecArray[] {
    const matches = Array.from(maskJsComments(code).matchAll(pattern));
    if (matches.length === 0) return [];
    const inCode = new Set(
        startsInCode(
            code,
            matches.map(match => match.index),
        ),
    );
    return matches.filter(match => inCode.has(match.index));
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
 * `require()`) reaches every one.
 *
 * @param loads - What the module loads, from `scanModuleLinks`.
 * @param names - Exported names to look for.
 * @returns True when one of them is reached.
 */
export function reachesAuthorRuntimeCall(
    loads: ReadonlyArray<{ specifier: string; name?: string | null }>,
    names: ReadonlySet<string>,
): boolean {
    return loads.some(
        load =>
            AUTHOR_RUNTIME_ENTRIES.has(load.specifier) &&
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
    const [match] = clausesInCode(code, RUNTIME_IMPORT_APPEND_RE);
    if (match === undefined) return null;
    // From the source, not the masked text: a comment in the clause stays.
    return {
        start: match.index,
        statement: code.slice(match.index, match.index + match[0].length),
        prefixWithBody: code.slice(match.index, match.index + (match[1] as string).length),
    };
}
