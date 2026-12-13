import * as fs from 'node:fs';
import * as path from 'node:path';

import { type ModuleLinks, scanModuleLinks } from '@csszyx/compiler/engine';
import type { CsszyxError } from '@csszyx/compiler/errors';
import type { ParserMode } from '@csszyx/compiler/internal';
import { withPosixSeparators } from '@csszyx/compiler/posix-path';
import { diagnosticError } from './diagnostic-message.js';
import { readDirectivePrologue } from './directive-prologue.js';
import { maskJsComments, walkJsLiterals } from './js-lexer.js';
import { loadsSpecifierAfter } from './merge-registration.js';
import { moduleIdPath } from './path-normalization.js';

const SERVER_DIRECTIVE_RE = /^['"]use server['"];?$/;
const CLIENT_DIRECTIVE_RE = /^['"]use client['"];?$/;

const RUNTIME_HELPER_MODULES = new Set([
    '@csszyx/runtime',
    '@csszyx/runtime/lite',
    'csszyx',
    'csszyx/lite',
]);

const CLIENT_RUNTIME_MODULES = new Set(['csszyx/browser']);

const CLIENT_RUNTIME_MODULE_ROOTS = ['@csszyx/dynamic', 'csszyx/dynamic'];

const normalizedModuleIdCache = new Map<string, string>();
const resolvedLocalModuleCache = new Map<string, string>();

const FORBIDDEN_SYMBOLS = new Set(['_sz', '_sz2', '_sz3', '_szMerge', '__csszyx_runtime__']);

/**
 * Direct RSC boundary violation found in a transformed module.
 */
export interface RSCBoundaryViolation {
    /**
     * `helper` when a helper csszyx inserts crossed into an RSC server module,
     * `entry` when a csszyx entry that runs only on the client did, `whole`
     * when a helper entry was loaded with no name, which reaches every helper.
     */
    form: 'helper' | 'entry' | 'whole';
    /** The helper, or the entry's specifier. */
    symbol: string;
    /** Server module path where the import was found. */
    path: string;
    /** Import chain used in the fatal build error. */
    importChain: string[];
}

/**
 * RSC module metadata collected during the transform phase.
 */
export interface RSCModuleRecord {
    /** Normalized absolute module ID. */
    id: string;
    /** True when this module is an RSC server module entry or has `'use server'`. */
    isServer: boolean;
    /** True when this module declares the client boundary. */
    isClient: boolean;
    /** Local modules imported by this file after path resolution. */
    imports: string[];
    /** Forbidden runtime imports found directly in this module. */
    runtimeImports: RuntimeImport[];
}

/** One csszyx entry a module loads, with the forbidden helpers it reaches. */
export interface RuntimeImport {
    /** The entry's specifier. */
    source: string;
    /** The forbidden helpers, none empty. */
    symbols: string[];
    /**
     * True when a load reads no name from a helper entry (a namespace
     * import, `import()`, `require()`) and so reaches every helper.
     */
    whole?: true;
}

/**
 * Returns true when a module starts with the top-level `'use server'`
 * directive. Comments and blank lines before the directive are allowed, but
 * detection stops at the first real statement.
 *
 * @param code module source
 * @returns true when the module has a top-level `'use server'` directive
 */
export function hasUseServerDirective(code: string): boolean {
    for (const { statement } of readDirectivePrologue(code)) {
        if (SERVER_DIRECTIVE_RE.test(statement)) {
            return true;
        }
        if (CLIENT_DIRECTIVE_RE.test(statement)) {
            return false;
        }
    }
    return false;
}

/**
 * Returns true when a module starts with the top-level `'use client'`
 * directive.
 *
 * @param code module source
 * @returns true when the module has a top-level `'use client'` directive
 */
export function hasUseClientDirective(code: string): boolean {
    for (const { statement } of readDirectivePrologue(code)) {
        if (CLIENT_DIRECTIVE_RE.test(statement)) {
            return true;
        }
        if (SERVER_DIRECTIVE_RE.test(statement)) {
            return false;
        }
    }
    return false;
}

/**
 * Detects modules that should be treated as RSC server modules by csszyx.
 *
 * @param code module source
 * @param id module ID/path
 * @returns true when the module is server-side for RSC boundary purposes
 */
export function isRSCServerModule(code: string, id: string): boolean {
    if (hasUseServerDirective(code)) {
        return true;
    }
    if (hasUseClientDirective(code)) {
        return false;
    }
    return isNextAppRouterEntry(id);
}

/**
 * Finds the first direct forbidden runtime helper import in an RSC server
 * module.
 *
 * @param code module source
 * @param id module ID/path
 * @param parser the engine artifact the build names, if any
 * @returns violation details, or null when the module is allowed
 */
export function findRSCBoundaryViolation(
    code: string,
    id: string,
    parser?: ParserMode,
): RSCBoundaryViolation | null {
    if (!isRSCServerModule(code, id)) {
        return null;
    }

    const [imported] = forbiddenRuntimeImports(code, () =>
        moduleFacts(code, { file: moduleIdPath(id), parser }),
    );
    return imported === undefined ? null : violationOf(imported, [id]);
}

/**
 * The violation one forbidden runtime import makes: it names the entry when
 * the entry runs only on the client in any form, or when a load reads no
 * name from it, so the message names what the module loads rather than a
 * helper it never mentions.
 *
 * @param imported - A runtime import with its forbidden helpers, none empty.
 * @param chain - The modules from the server module to the one that loads it.
 * @returns The violation.
 */
function violationOf(imported: RuntimeImport, chain: string[]): RSCBoundaryViolation {
    let form: RSCBoundaryViolation['form'] = imported.whole ? 'whole' : 'helper';
    if (isWholeRuntimeModuleForbidden(imported.source)) form = 'entry';
    return {
        form,
        symbol: form === 'helper' ? (imported.symbols[0] as string) : imported.source,
        // The chain starts with the root id and only grows.
        path: chain[0] as string,
        importChain: [...chain, imported.source],
    };
}

/** Every forbidden helper, for a load that reaches them all. */
const EVERY_FORBIDDEN_SYMBOL: readonly string[] = Array.from(FORBIDDEN_SYMBOLS);

/**
 * The runtime entries a module loads a forbidden helper from, as the
 * engine's parse lists what the module loads: an import, a re-export, an
 * `import()`, a `require()`, in any spelling the parser reads. A statement
 * spelled in a comment, a string, a template, JSX text or a regular
 * expression is not among them.
 *
 * A source the parser stops on has no whole list. The lexer's reading of its
 * specifiers ({@link lexedLoadSpecifiers}) is added for the entries that are
 * client-only in any form; which names a statement reads from a helper
 * entry is a question for the parse alone, so a helper import written by
 * hand after the error is not reported.
 *
 * Cost: `O(n)` for `n` source bytes to look for a text that can name a
 * csszyx entry at all (the name itself, or a backslash, which an escaped
 * specifier needs), then `O(L)` for `L` loads, each one map operation. The
 * parse is read only past that search; the graph record parses every module
 * for its local edges and hands that parse in. The worst case is a barrel of
 * `L` re-exports, read once. Total on any text. Deterministic: entries in
 * the order the engine first lists them, helpers in the order it lists them.
 * Both artifacts answer through `scanModuleLinks`, held to TypeScript's
 * parser by `tests/rsc-runtime-loads.test.ts`.
 *
 * @param code - Module source.
 * @param facts - The engine's module facts for `code`, read when needed.
 * @returns Each entry with its forbidden helpers, none empty, marked `whole`
 *          when a load reads no name from a helper entry.
 */
function forbiddenRuntimeImports(code: string, facts: () => ModuleLinks): RuntimeImport[] {
    if (!code.includes('csszyx') && !code.includes('\\')) return [];
    const { loads, parseFailed } = facts();
    const found = new Map<string, { symbols: Set<string>; whole: boolean }>();
    const add = (source: string, symbols: readonly string[], whole: boolean): void => {
        if (symbols.length === 0) return;
        const known = found.get(source);
        if (known === undefined) found.set(source, { symbols: new Set(symbols), whole });
        else {
            for (const symbol of symbols) known.symbols.add(symbol);
            known.whole ||= whole;
        }
    };
    for (const load of loads) {
        const symbols = forbiddenSymbolsOf(load);
        add(load.specifier, symbols, load.name == null && !load.bare);
    }
    if (parseFailed) {
        for (const specifier of lexedLoadSpecifiers(code)) {
            if (isWholeRuntimeModuleForbidden(specifier)) {
                add(specifier, EVERY_FORBIDDEN_SYMBOL, false);
            }
        }
    }
    return Array.from(found, ([source, { symbols, whole }]) =>
        whole
            ? { source, symbols: Array.from(symbols), whole }
            : { source, symbols: Array.from(symbols) },
    );
}

/**
 * The forbidden helpers one load brings into a server module.
 *
 * An entry that is client-only as a whole is forbidden in any form, a
 * statement that reads no value included. From a helper entry: a forbidden
 * name read by an import or a re-export, and every helper for a namespace
 * import, an `import()` or a `require()`, which reach them all. A re-export
 * of the whole entry (`export * from 'csszyx'`) passes the names on and
 * calls none. A default import reads an export no helper entry has, which
 * the bundler reports.
 *
 * @param load - One load, from the engine.
 * @returns The helpers it brings, none for an allowed load.
 */
function forbiddenSymbolsOf(load: ModuleLinks['loads'][number]): readonly string[] {
    if (isWholeRuntimeModuleForbidden(load.specifier)) return EVERY_FORBIDDEN_SYMBOL;
    if (!isRuntimeImportSource(load.specifier) || load.bare) return [];
    if (load.name == null) return load.reexport ? [] : EVERY_FORBIDDEN_SYMBOL;
    return FORBIDDEN_SYMBOLS.has(load.name) ? [load.name] : [];
}

/**
 * The engine's module facts for one source.
 *
 * @param source - Module source.
 * @param module - Where the module comes from.
 * @param module.file - Its path, which picks the parser dialect.
 * @param module.parser - The engine artifact the build names, if any.
 * @returns What the parse lists.
 */
function moduleFacts(source: string, module: { file?: string; parser?: ParserMode }): ModuleLinks {
    return scanModuleLinks([{ filename: module.file ?? 'module.tsx', source }], {
        moduleFacts: true,
        parser: module.parser,
    })[0] as ModuleLinks;
}

/**
 * Builds module metadata for the RSC graph walker.
 *
 * @param code module source
 * @param id module ID/path
 * @param parser the engine artifact the build names, if any
 * @returns graph metadata for the module
 */
export function createRSCModuleRecord(
    code: string,
    id: string,
    parser?: ParserMode,
): RSCModuleRecord {
    const normalized = normalizeModuleId(id);
    // One parse serves both halves of the record.
    const facts = moduleFacts(code, { file: normalized, parser });
    return {
        id: normalized,
        isServer: isRSCServerModule(code, normalized),
        isClient: hasUseClientDirective(code),
        imports: localSpecifiers(facts, code)
            .map(source => resolveLocalModule(normalized, source))
            .filter((resolved): resolved is string => resolved !== null),
        runtimeImports: forbiddenRuntimeImports(code, () => facts),
    };
}

/**
 * Removes a module record after the bundler watcher reports that the file was
 * deleted.
 *
 * @param records module graph records keyed by normalized module ID
 * @param id module ID/path from the watcher event
 * @returns true when a stale record was removed
 */
export function deleteRSCModuleRecord(records: Map<string, RSCModuleRecord>, id: string): boolean {
    const normalized = normalizeModuleId(id);
    const clean = withPosixSeparators(moduleIdPath(id));
    const resolved = withPosixSeparators(path.resolve(clean));
    pruneRSCModulePathCaches(new Set([normalized, resolved, clean]));

    let deleted = records.delete(normalized);
    if (resolved !== normalized) {
        deleted = records.delete(resolved) || deleted;
    }
    if (clean !== normalized && clean !== resolved) {
        deleted = records.delete(clean) || deleted;
    }
    return deleted;
}

/**
 * Finds forbidden runtime helper imports reachable from an RSC server module.
 * Traversal stops at `'use client'` modules because they define a separate
 * client module graph.
 *
 * @param records module graph records keyed by normalized module ID
 * @returns first graph violation, or null when the graph is allowed
 */
export function findRSCGraphViolation(
    records: Map<string, RSCModuleRecord>,
): RSCBoundaryViolation | null {
    for (const root of records.values()) {
        if (!root.isServer) {
            continue;
        }
        const violation = walkRSCGraph(root, records, [root.id], new Set([root.id]));
        if (violation) {
            return { ...violation, path: root.id };
        }
    }

    return null;
}

/**
 * Throws the spec-format fatal RSC boundary error for graph-level violations.
 *
 * @param records module graph records keyed by normalized module ID
 */
export function assertNoRSCGraphViolation(records: Map<string, RSCModuleRecord>): void {
    const violation = findRSCGraphViolation(records);
    if (!violation) {
        return;
    }

    throw rscViolationError(violation);
}

/**
 * Detects Next App Router route entry files that are Server Components unless
 * they opt into `'use client'`.
 *
 * @param id module ID/path
 * @returns true for supported Next App Router route entry filenames
 */
const APP_ROUTER_ENTRIES = new Set([
    'page',
    'layout',
    'template',
    'loading',
    'error',
    'not-found',
    'global-error',
    'default',
    'route',
]);

/**
 * @param id - module ID/path
 * @returns true for supported Next App Router route entry filenames
 */
function isNextAppRouterEntry(id: string): boolean {
    const clean = withPosixSeparators(moduleIdPath(id));
    if (!clean.includes('/app/') && !clean.startsWith('app/')) return false;
    const basename = clean.split('/').pop() as string;
    const dotIdx = basename.indexOf('.');
    if (dotIdx === -1) return false;
    const stem = basename.slice(0, dotIdx);
    const ext = basename.slice(dotIdx + 1);
    return APP_ROUTER_ENTRIES.has(stem) && /^[cm]?[tj]sx?$/.test(ext);
}

/**
 * Throws the spec-format fatal RSC boundary error when a server module imports
 * a forbidden csszyx runtime helper.
 *
 * @param code module source
 * @param id module ID/path
 * @param parser the engine artifact the build names, if any
 */
export function assertNoRSCBoundaryViolation(code: string, id: string, parser?: ParserMode): void {
    const violation = findRSCBoundaryViolation(code, id, parser);
    if (!violation) {
        return;
    }

    throw rscViolationError(violation);
}

/**
 * The build error for a violation, in the registry's words
 * (`rsc-boundary-violation`), headed by the Server Component.
 *
 * @param violation violation details
 * @returns the error to throw
 */
function rscViolationError(violation: RSCBoundaryViolation): CsszyxError {
    return diagnosticError(
        'rsc-boundary-violation',
        { form: violation.form, symbol: violation.symbol, chain: violation.importChain },
        { at: violation.path },
    );
}

/**
 * Walks server-owned imports until a forbidden runtime helper is found.
 *
 * @param current current module record
 * @param records graph records keyed by module ID
 * @param chain import chain from the root server module to current
 * @param seen visited module IDs for cycle protection
 * @returns first violation discovered below current
 */
function walkRSCGraph(
    current: RSCModuleRecord,
    records: Map<string, RSCModuleRecord>,
    chain: string[],
    seen: Set<string>,
): RSCBoundaryViolation | null {
    if (current.isClient) {
        return null;
    }

    const [runtime] = current.runtimeImports;
    if (runtime) return violationOf(runtime, chain);

    for (const importedId of current.imports) {
        if (seen.has(importedId)) {
            continue;
        }
        const next = records.get(importedId);
        if (!next) {
            continue;
        }
        seen.add(importedId);
        const violation = walkRSCGraph(next, records, [...chain, importedId], seen);
        if (violation) {
            return violation;
        }
    }

    return null;
}

/**
 * Returns true for csszyx runtime entrypoints that cannot cross into an RSC
 * server module.
 *
 * @param source import source
 * @returns true when the source is a csszyx runtime module
 */
function isRuntimeImportSource(source: string): boolean {
    return (
        RUNTIME_HELPER_MODULES.has(source) ||
        source.startsWith('@csszyx/runtime/') ||
        CLIENT_RUNTIME_MODULES.has(source) ||
        CLIENT_RUNTIME_MODULE_ROOTS.some(root => source === root || source.startsWith(`${root}/`))
    );
}

/**
 * Some runtime entrypoints are client-only APIs where any import form is
 * unsafe, even when the imported name is not one of the generated helpers.
 *
 * @param source import source
 * @returns true when every import from this source is forbidden
 */
function isWholeRuntimeModuleForbidden(source: string): boolean {
    return (
        source.startsWith('@csszyx/runtime/') ||
        CLIENT_RUNTIME_MODULES.has(source) ||
        CLIENT_RUNTIME_MODULE_ROOTS.some(root => source === root || source.startsWith(`${root}/`))
    );
}

/**
 * The local (`.` or `/`) modules a source loads, as the engine's parse lists
 * them: imports and re-exports whose statement is not type-only, a statement
 * that reads no value (`import './x'`, and `import { type T } from './x'`,
 * which `verbatimModuleSyntax` keeps), `import()` and `require()` with a
 * literal specifier. A statement spelled in a comment, a string, a template
 * or JSX text is not one, and a clause may span any number of lines.
 *
 * For a source the parser stops on, the lexer's reading of the whole text is
 * added ({@link lexedLoadSpecifiers}), which skips type-only statements and
 * cannot tell JSX text from code.
 *
 * Cost: one parse, `O(n)` time and space for `n` source bytes; the worst
 * case is the largest module, read once, and once more by the lexer when
 * the parser stops on it. Total on any text. Deterministic: specifiers in
 * the order the engine lists its loads. Both artifacts answer through
 * `scanModuleLinks`, held to TypeScript's parser by
 * `tests/fixtures/source-reading-cases.json`.
 *
 * @param source - Module source.
 * @param module - Where the module comes from.
 * @param module.file - Its path, which picks the parser dialect.
 * @param module.parser - The engine artifact the build names, if any.
 * @returns Each local specifier once, in the engine's order.
 */
export function findLocalImportSources(
    source: string,
    module: { file?: string; parser?: ParserMode } = {},
): string[] {
    return localSpecifiers(moduleFacts(source, module), source);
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

/**
 * Each local (`.` or `/`) specifier a module loads, once.
 *
 * A parse that stopped lists only what stands before the error, and a
 * bundler that strips the syntax the engine does not read (Flow in a `.js`
 * file) still builds the module. The lexer's reading of the whole text is
 * added then. An edge too few hides a module from the walk and a build that
 * should stop stays green; an edge too many widens the walk, which can stop
 * a build on a module the bundle never loads, so the lexer leaves out the
 * statements a bundler erases.
 *
 * @param facts - The module's facts.
 * @param source - Its text.
 * @returns The specifiers, the engine's first.
 */
function localSpecifiers(facts: ModuleLinks, source: string): string[] {
    const out = new Set<string>();
    const lexed = facts.parseFailed ? lexedLoadSpecifiers(source) : [];
    for (const specifier of [...facts.loads.map(load => load.specifier), ...lexed]) {
        if (specifier.startsWith('.') || specifier.startsWith('/')) out.add(specifier);
    }
    return [...out];
}

/**
 * Normalizes bundler module IDs to a stable path key.
 *
 * @param id module ID/path
 * @returns normalized module ID
 */
function normalizeModuleId(id: string): string {
    const clean = moduleIdPath(id);
    const cached = normalizedModuleIdCache.get(clean);
    if (cached) {
        return cached;
    }
    let normalized: string;
    try {
        normalized = withPosixSeparators(fs.realpathSync.native(clean));
    } catch {
        normalized = withPosixSeparators(path.resolve(clean));
    }
    normalizedModuleIdCache.set(clean, normalized);
    return normalized;
}

/**
 * Resolves a relative module specifier to a normalized module ID.
 *
 * @param importer normalized importer path
 * @param source relative import source
 * @returns normalized resolved module ID, or null when unsupported/missing
 */
function resolveLocalModule(importer: string, source: string): string | null {
    const cacheKey = `${importer}\0${source}`;
    const cached = resolvedLocalModuleCache.get(cacheKey);
    if (cached) {
        // Self-heal a stale positive hit: when the resolved file is deleted,
        // pruneRSCModulePathCaches can miss this entry if the cached value and
        // the watcher-reported path normalize to different spellings (on macOS
        // a deleted file can no longer be realpath'd, so the prune key falls
        // back to the raw /var form while this value holds the /private/var
        // realpath). Verifying existence here drops the entry and re-resolves.
        if (fs.existsSync(cached)) {
            return cached;
        }
        resolvedLocalModuleCache.delete(cacheKey);
    }

    const base = source.startsWith('/') ? source : path.resolve(path.dirname(importer), source);
    const candidates = [
        base,
        `${base}.tsx`,
        `${base}.ts`,
        `${base}.jsx`,
        `${base}.js`,
        `${base}.mjs`,
        `${base}.cjs`,
        path.join(base, 'index.tsx'),
        path.join(base, 'index.ts'),
        path.join(base, 'index.jsx'),
        path.join(base, 'index.js'),
    ];

    for (const candidate of candidates) {
        try {
            if (!fs.statSync(candidate).isFile()) {
                continue;
            }
            const resolved = normalizeModuleId(candidate);
            resolvedLocalModuleCache.set(cacheKey, resolved);
            return resolved;
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
                throw error;
            }
        }
    }

    return null;
}

/**
 * Drops positive path cache entries that point at a deleted module.
 *
 * @param moduleIds normalized and raw path spellings that should be removed
 */
function pruneRSCModulePathCaches(moduleIds: Set<string>): void {
    for (const [key, value] of normalizedModuleIdCache) {
        const normalizedKey = withPosixSeparators(key);
        if (moduleIds.has(value) || moduleIds.has(normalizedKey)) {
            normalizedModuleIdCache.delete(key);
        }
    }
    for (const [key, value] of resolvedLocalModuleCache) {
        if (moduleIds.has(value)) {
            resolvedLocalModuleCache.delete(key);
        }
    }
}
