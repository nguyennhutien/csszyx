/**
 * What a module reads from the csszyx runtime entries: the specifiers of an
 * import clause, and whether the engine's loads reach an author-facing call.
 *
 * Nothing here answers "does this module already import helper X": the
 * injector writes its own statement, since the engine calls a helper by a
 * name the source does not spell.
 *
 * @module
 */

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
