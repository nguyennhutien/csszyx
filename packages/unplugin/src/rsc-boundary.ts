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
import { namedSpecifiers } from './runtime-import-scan.js';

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
    /** Forbidden runtime helper that crossed into an RSC server module. */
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
    runtimeImports: Array<{ source: string; symbols: string[] }>;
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
    return imported === undefined
        ? null
        : {
              symbol: imported.symbols[0] as string,
              path: id,
              importChain: [id, imported.source],
          };
}

/**
 * The runtime imports of a module that bring in a forbidden helper.
 *
 * The text scan finds the candidates, and the engine's parse confirms each:
 * a statement spelled in a string, a template, JSX text or a regular
 * expression is in the text and not among the module's loads. The parse runs
 * only for a module with a candidate, so a module that imports no forbidden
 * helper costs the scan alone; the graph record parses every module for
 * its local edges and hands that parse in. A source the parser stops on
 * keeps the scan's answer.
 *
 * @param code - Module source.
 * @param facts - The engine's module facts for `code`, read when needed.
 * @returns Each import with its forbidden symbols, none empty.
 */
function forbiddenRuntimeImports(
    code: string,
    facts: () => ModuleLinks,
): Array<{ source: string; symbols: string[] }> {
    const candidates = findRuntimeImports(code)
        .map(({ source, symbols }) => ({
            source,
            symbols: symbols.filter(symbol => FORBIDDEN_SYMBOLS.has(symbol)),
        }))
        .filter(({ symbols }) => symbols.length > 0);
    if (candidates.length === 0) return candidates;
    const { loads, parseFailed } = facts();
    if (parseFailed) return candidates;
    return candidates
        .map(({ source, symbols }) => ({
            source,
            symbols: symbols.filter(symbol => loadsSymbol(loads, source, symbol)),
        }))
        .filter(({ symbols }) => symbols.length > 0);
}

/**
 * Whether the parsed module loads `symbol` from `source`: by that name, as
 * the default binding (the scan names a default import by its local name),
 * with every name reachable (a namespace, `import()`), or in any form from an
 * entry that is client-only as a whole.
 *
 * @param loads - What the module loads, from the engine.
 * @param source - A runtime specifier.
 * @param symbol - A forbidden helper name.
 * @returns True when a load carries it.
 */
function loadsSymbol(loads: ModuleLinks['loads'], source: string, symbol: string): boolean {
    const whole = isWholeRuntimeModuleForbidden(source);
    return loads.some(
        load =>
            load.specifier === source &&
            (whole ||
                load.name === symbol ||
                load.name === 'default' ||
                (load.name == null && !load.bare)),
    );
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
            return {
                symbol: violation.symbol,
                path: root.id,
                importChain: violation.importChain,
            };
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
        { symbol: violation.symbol, chain: violation.importChain },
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

    const runtime = current.runtimeImports[0];
    const symbol = runtime?.symbols.find(s => FORBIDDEN_SYMBOLS.has(s));
    if (runtime && symbol) {
        return {
            symbol,
            // The walk starts with the root id and only appends to its chain.
            path: chain[0] as string,
            importChain: [...chain, runtime.source],
        };
    }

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
 * Finds static and dynamic imports from csszyx runtime entrypoints.
 *
 * @param code module source
 * @returns runtime import sources and imported symbols
 */
function findRuntimeImports(code: string): Array<{ source: string; symbols: string[] }> {
    const imports: Array<{ source: string; symbols: string[] }> = [];
    const scanCode = maskJsComments(code);
    const dynamicImportRe = /import\s*\(\s*['"]([^'"]+)['"]\s*\)/g;

    for (const { clause, source } of findStaticImports(scanCode)) {
        if (!isRuntimeImportSource(source)) {
            continue;
        }
        if (clause === null) {
            imports.push({
                source,
                symbols: isWholeRuntimeModuleForbidden(source) ? Array.from(FORBIDDEN_SYMBOLS) : [],
            });
        } else {
            imports.push({ source, symbols: readRuntimeImportSymbols(source, clause) });
        }
    }

    for (const match of scanCode.matchAll(dynamicImportRe)) {
        const source = match[1];
        if (isRuntimeImportSource(source)) {
            imports.push({ source, symbols: Array.from(FORBIDDEN_SYMBOLS) });
        }
    }

    return imports;
}

/**
 * Static import clause and module source.
 */
interface StaticImport {
    clause: string | null;
    source: string;
}

/** Result of scanning one import keyword. */
interface StaticImportScanResult {
    nextCursor: number;
    value?: StaticImport;
}

/**
 * Finds static imports with a linear lexical scan that supports multiline clauses.
 *
 * @param code Module source with comments removed.
 * @returns Discovered static imports.
 */
function findStaticImports(code: string): StaticImport[] {
    const imports: StaticImport[] = [];
    let cursor = 0;
    while (cursor < code.length) {
        const importStart = code.indexOf('import', cursor);
        if (importStart === -1) break;
        const result = scanStaticImport(code, importStart);
        cursor = result.nextCursor;
        if (result.value) imports.push(result.value);
    }
    return imports;
}

/**
 * Scans one import keyword and separates static imports from dynamic calls.
 *
 * @param code - Module source with comments removed.
 * @param importStart - Offset of the import keyword.
 * @returns Next scan cursor and an optional static import.
 */
function scanStaticImport(code: string, importStart: number): StaticImportScanResult {
    const afterKeyword = importStart + 6;
    if (
        (importStart > 0 && isIdentifierPart(readCodePoint(code, importStart - 1))) ||
        isIdentifierPart(readCodePoint(code, afterKeyword))
    ) {
        return { nextCursor: afterKeyword };
    }

    const clauseStart = skipAsciiWhitespace(code, afterKeyword);
    const opener = code.charAt(clauseStart);
    if (opener === '(') return { nextCursor: afterKeyword };
    if (opener === '"' || opener === "'") {
        return scanSideEffectImport(code, clauseStart, afterKeyword);
    }
    return scanImportClause(code, clauseStart, afterKeyword);
}

/**
 * Reads a side-effect-only static import.
 *
 * @param code - Module source.
 * @param literalStart - Opening quote offset.
 * @param fallbackCursor - Cursor used for a malformed literal.
 * @returns Import scan result.
 */
function scanSideEffectImport(
    code: string,
    literalStart: number,
    fallbackCursor: number,
): StaticImportScanResult {
    const literal = readQuotedString(code, literalStart);
    return literal
        ? { nextCursor: literal.end, value: { clause: null, source: literal.value } }
        : { nextCursor: fallbackCursor };
}

/**
 * Reads a static import clause and its source literal.
 *
 * @param code - Module source.
 * @param clauseStart - First non-whitespace offset after import.
 * @param fallbackCursor - Cursor used when the clause is incomplete.
 * @returns Import scan result.
 */
function scanImportClause(
    code: string,
    clauseStart: number,
    fallbackCursor: number,
): StaticImportScanResult {
    const fromStart = findImportFromKeyword(code, clauseStart);
    if (fromStart === -1) return { nextCursor: fallbackCursor };

    const clause = code.slice(clauseStart, fromStart).trim();
    if (splitAsciiWhitespace(clause)[0] === 'type') {
        return { nextCursor: fromStart + 4 };
    }

    const literalStart = skipAsciiWhitespace(code, fromStart + 4);
    const literal = readQuotedString(code, literalStart);
    return literal
        ? { nextCursor: literal.end, value: { clause, source: literal.value } }
        : { nextCursor: fallbackCursor };
}

/**
 * Finds the standalone `from` keyword before an import terminator.
 *
 * @param code - Module source.
 * @param clauseStart - Import clause start offset.
 * @returns Keyword offset, or -1 when absent.
 */
function findImportFromKeyword(code: string, clauseStart: number): number {
    for (let position = clauseStart; position < code.length; position += 1) {
        if (code.charAt(position) === ';') return -1;
        if (
            code.startsWith('from', position) &&
            (position === clauseStart || !isIdentifierPart(readCodePoint(code, position - 1))) &&
            !isIdentifierPart(readCodePoint(code, position + 4))
        ) {
            return position;
        }
    }
    return -1;
}

/**
 * Reads a single- or double-quoted JavaScript string literal.
 *
 * @param code Module source.
 * @param start Opening quote offset.
 * @returns Decoded string and ending offset, or null when malformed.
 */
function readQuotedString(code: string, start: number): { end: number; value: string } | null {
    const quote = code.charAt(start);
    if (quote !== '"' && quote !== "'") {
        return null;
    }
    let value = '';
    for (let index = start + 1; index < code.length; index += 1) {
        const char = code.charAt(index);
        if (char === '\\') {
            if (index + 1 >= code.length) {
                return null;
            }
            value += code.charAt(index + 1);
            index += 1;
        } else if (char === quote) {
            return { end: index + 1, value };
        } else if (char === '\n' || char === '\r') {
            return null;
        } else {
            value += char;
        }
    }
    return null;
}

/**
 * Advances past JavaScript ASCII whitespace.
 *
 * @param code Module source.
 * @param start Initial offset.
 * @returns First non-whitespace offset.
 */
function skipAsciiWhitespace(code: string, start: number): number {
    let index = start;
    while (index < code.length) {
        const charCode = readCodePoint(code, index);
        if (charCode !== 9 && charCode !== 10 && charCode !== 13 && charCode !== 32) {
            break;
        }
        index += 1;
    }
    return index;
}

/**
 * Returns whether a character code can continue an ASCII identifier.
 *
 * @param code Character code.
 * @returns Whether the character can continue an identifier.
 */
function isIdentifierPart(code: number): boolean {
    return isIdentifierStart(code) || (code >= 48 && code <= 57);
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
 * Reads the symbols to enforce for a runtime import source.
 *
 * @param source import source
 * @param clause static import clause
 * @returns imported symbols relevant to the RSC guard
 */
function readRuntimeImportSymbols(source: string, clause: string): string[] {
    if (isWholeRuntimeModuleForbidden(source)) {
        return Array.from(FORBIDDEN_SYMBOLS);
    }
    return readImportedSymbols(clause);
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
 * the parser stops on it. Total on any text. Deterministic: the engine lists
 * loads in source order. Both artifacts answer through `scanModuleLinks`,
 * held to TypeScript's parser by `tests/fixtures/source-reading-cases.json`.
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

/**
 * Extract runtime source names from a named import block.
 *
 * @param clause Static import clause.
 * @returns Imported source symbols.
 */
function readNamedImportedSymbols(clause: string): string[] {
    const openBrace = clause.indexOf('{');
    const closeBrace = openBrace === -1 ? -1 : clause.indexOf('}', openBrace);
    if (openBrace === -1 || closeBrace === -1) {
        return [];
    }
    return namedSpecifiers(clause.slice(openBrace + 1, closeBrace))
        .filter(specifier => !specifier.typeOnly)
        .map(specifier => specifier.imported);
}

/**
 * Extract a forbidden default import symbol from a clause.
 *
 * @param clause Static import clause.
 * @returns Forbidden default symbol or null.
 */
function readForbiddenDefaultSymbol(clause: string): string | null {
    const braceStart = clause.indexOf('{');
    const braceEnd = clause.indexOf('}', braceStart);
    const stripped =
        braceStart !== -1 && braceEnd !== -1
            ? clause.slice(0, braceStart) + clause.slice(braceEnd + 1)
            : clause;
    const candidate = (stripped.trimStart().split(',', 1)[0] as string).trim();
    return isIdentifier(candidate) && FORBIDDEN_SYMBOLS.has(candidate) ? candidate : null;
}

/**
 * Test whether a clause contains a valid namespace import.
 *
 * @param clause Static import clause.
 * @returns Whether the clause imports a namespace.
 */
function hasNamespaceImport(clause: string): boolean {
    const parts = splitAsciiWhitespace(clause);
    return (
        parts.length >= 3 &&
        parts[0] === '*' &&
        parts[1] === 'as' &&
        isIdentifier(parts[2] as string)
    );
}

/**
 * Extracts source symbol names from an import clause.
 *
 * @param clause static import clause
 * @returns imported source symbols
 */
function readImportedSymbols(clause: string): string[] {
    const symbols = readNamedImportedSymbols(clause);
    if (hasNamespaceImport(clause)) {
        symbols.push(...FORBIDDEN_SYMBOLS);
    }
    const defaultSymbol = readForbiddenDefaultSymbol(clause);
    if (defaultSymbol) {
        symbols.push(defaultSymbol);
    }

    return symbols;
}

/**
 * Checks whether a token is a JavaScript identifier accepted in import
 * clauses. Import parsing only needs ASCII because csszyx runtime helper names
 * are ASCII.
 *
 * @param value Candidate import token.
 * @returns Whether the token is an identifier.
 */
function isIdentifier(value: string): boolean {
    if (value.length === 0 || !isIdentifierStart(readCodePoint(value, 0))) {
        return false;
    }
    for (let index = 1; index < value.length; index += 1) {
        const code = readCodePoint(value, index);
        if (!isIdentifierStart(code) && (code < 48 || code > 57)) {
            return false;
        }
    }
    return true;
}

/**
 * Returns whether a character code can start an ASCII identifier.
 *
 * @param code Character code.
 * @returns Whether the character can start an identifier.
 */
function isIdentifierStart(code: number): boolean {
    return code === 36 || code === 95 || (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

/**
 * Read a Unicode code point while preserving the scanner's UTF-16 offsets.
 *
 * @param value Source text.
 * @param index UTF-16 offset.
 * @returns The code point, or a non-identifier sentinel outside the string.
 */
function readCodePoint(value: string, index: number): number {
    return value.codePointAt(index) ?? -1;
}

/**
 * Splits import syntax on JavaScript ASCII whitespace in linear time.
 *
 * @param value Import syntax fragment.
 * @returns Non-empty tokens.
 */
function splitAsciiWhitespace(value: string): string[] {
    const parts: string[] = [];
    let start = -1;
    for (let index = 0; index <= value.length; index += 1) {
        const code = index < value.length ? readCodePoint(value, index) : 32;
        const whitespace = code === 9 || code === 10 || code === 13 || code === 32;
        if (whitespace) {
            if (start !== -1) {
                parts.push(value.slice(start, index));
                start = -1;
            }
        } else if (start === -1) {
            start = index;
        }
    }
    return parts;
}
