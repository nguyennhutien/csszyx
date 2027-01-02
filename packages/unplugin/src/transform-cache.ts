import { createHash, randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
    type CssVariableMangleValue,
    type GlobalVarAliasTableInput,
    restoreEngineSpans,
    type SourceTransformResult,
    type StoredEngineSpans,
    storeEngineSpans,
    type TokenData,
} from '@csszyx/compiler';
import { diagnosticFileOf } from '@csszyx/compiler/internal';
import { DEFAULT_BUILD_CONFIG } from '@csszyx/types';
import { sha256Of } from './content-digest.js';
import { compareStrings } from './sort.js';

// 12: transform results carry `szPartArgsProvable` — a schema-11 entry would
// resurrect it as `undefined`, and the injection would then route a file's
// merge helpers through the wrong entry (heavy instead of slim, or worse,
// slim for a file whose parts were never proven).
// 15: the mask migration pass changed emitted classes (ring-0,
// font-features-[normal]) and added slot-member diagnostics — a schema-14
// entry would replay the old class strings and the old warning set for any
// file whose source hash did not move.
// 17: boolean-only keys now compile to a `__szBoolClass` call — a schema-16
// entry would replay the old custom-property emit AND resurrect
// `usesBoolClass` as `undefined`, so the helper import would be missing from
// a file that calls it.
// 18: entries keep the class name and `sz` pairs the pass without a table
// reported; a schema-17 entry lacks them, and a build reading it would leave
// every static class name unmerged.
// 19: entries keep each diagnostic's code and position (`issues`), each merge
// pair where it is written, and for each merge group class the key it came
// from and where that key is written; a schema-18 entry would replay
// diagnostics no rule can select and merge groups `csszyx check` cannot place.
// A position is stored as the engine's byte offset and located again against
// the source on read: a line and column per class grew an entry by ~45%.
// 20: entries keep each one-class object's key and where it is written
// (`singleClassGroups`); a schema-19 entry would name such an object's dead
// class by its file alone on every cache hit.
// 21: each stored issue keeps its named `args`; a schema-20 entry would replay
// issues with empty args, and a report reading the key from them gets none.
// 22: the build lanes cache their transform unrendered: no message text, and
// the path each issue's header names (`diagnosticFile`), so a report renders
// only what it prints; a schema-21 entry holds the text of every message.
// 23: each `_` an `sz` value carries (`underscoreValues`), which the build
// reports as `underscore-space`; a schema-22 entry has none to replay, and an
// entry with none reads as a file with no `_`.
// 24: a mangle build marks each class string the engine emits (`markClasses`
// in the key) and reports the helper it calls (`usesClassMark`); a schema-23
// entry would resurrect the flag as `undefined` and leave `__szCss` unimported.
// 25: the names the code calls a renamed helper by (`helperAliases`); a
// schema-24 entry would import the helper under its own name, which the calls
// no longer use.
// 26: a runtime value on a percent key or `leading` calls `__szFactorVar`
// (`usesFactorVar`), and numbers and numeric strings lower by key cell; a
// schema-25 entry replays the old classes and leaves the helper unimported.
// 27: a spacing fraction lowers bare (`p-1/2`) and `off-scale-value` carries a
// `form`; a schema-26 entry replays `p-[1/2]` with no report, and its form-less
// issue throws when it is rendered.
// 28: every number lowers bare (`aspect-2.5`, `font-700`, `opacity-0.5`) and
// `clamped-factor` is gone; a schema-27 entry replays the bracketed classes
// and a removed diagnostic.
// 29: a group places a nested class at its own key and carries each key's
// value; a schema-28 entry names the variant key and no value.
// 30: `text` and `leading` lower to a class each; a schema-29 entry replays
// `text-sm/6`, whose line height a size under a variant loses.
const CACHE_SCHEMA_VERSION = 30;

/** Parser implementation that produced a cache entry. */
export type TransformCacheProducer = 'rust' | 'wasm';

/** Transform result shape that can be serialized into the on-disk cache. */
export type CacheableTransformResult = SourceTransformResult;

/**
 * JSON-safe transform result stored inside a cache entry: the scalar fields
 * as the result carries them, the collections as arrays.
 */
interface SerializedTransformResult extends ScalarFields {
    classes: string[];
    rawClassNames: string[];
    /** Absent from an entry written before the field existed. */
    mergeGroups?: StoredEngineSpans['mergeGroups'];
    /** Absent from an entry written before the field existed. */
    singleClassGroups?: StoredEngineSpans['singleClassGroups'];
    /** Absent from an entry written before the field existed. */
    mergeOverrides?: StoredEngineSpans['mergeOverrides'];
    diagnostics: string[];
    /** Absent from an entry whose result carried none. */
    issues?: StoredEngineSpans['issues'];
    /** The path an unrendered issue's header names; absent for a rendered result. */
    diagnosticFile?: string;
    recoveryTokens: Array<[string, TokenData]>;
    cssVariableMap: Array<[string, CssVariableMangleValue]>;
}

/** On-disk transform cache entry schema. */
interface TransformCacheEntry {
    version: number;
    pluginVersion: string;
    compilerVersion: string;
    nativeIdentity: string | null;
    parserMode: string;
    producer: TransformCacheProducer;
    astBudget: number | null;
    mangleVars: boolean;
    mangleVarHoistMaxDepth: number | null;
    globalVarAliases: Array<[string, string]>;
    classPrefix?: string | null;
    markClasses: boolean;
    filename: string;
    inputSha256: string;
    timestamp: string;
    result: SerializedTransformResult;
}

/** Transform cache eviction settings. */
export interface TransformCacheEvictionOptions {
    /** Maximum entry age in milliseconds. */
    maxAgeMs: number;
    /** Maximum number of cache JSON entries to keep after age eviction. */
    maxEntries?: number;
    /** Current timestamp for deterministic tests. */
    now?: number;
}

/** Inputs that affect transform cache identity. */
export interface TransformCacheKeyInput {
    /** @csszyx/unplugin package version. */
    pluginVersion: string;
    /** @csszyx/compiler package version. */
    compilerVersion: string;
    /**
     * Identity of the native engine binary that produces rust-mode output
     * (version plus binary mtime/size). Package versions alone cannot
     * invalidate the cache when the same version is rebuilt from changed
     * sources in a workspace, which served stale transforms after engine
     * fixes. Unset for parsers that do not call the native engine.
     */
    nativeIdentity?: string;
    /** Active parser mode. */
    parserMode: string;
    /** Parser implementation that must have produced the cached output. */
    producer: TransformCacheProducer;
    /** Effective AST budget override, if configured. */
    astBudget?: number;
    /** Whether dynamic CSS variable names are mangled by the compiler. */
    mangleVars?: boolean;
    /** Maximum cascade depth for component-tier CSS variable hoisting. */
    mangleVarHoistMaxDepth?: number;
    /** Exact global custom-property alias table used by compiler rewrites. */
    globalVarAliases?: GlobalVarAliasTableInput | ReadonlyArray<readonly [string, string]>;
    /** Serialized cross-module registry entries fed to this file, if any. */
    crossModuleStatics?: string;
    /** Serialized cross-module sz objects fed to this file, if any. */
    crossModuleSzObjects?: string;
    /**
     * The Tailwind prefix every emitted class carries, or null for none. A
     * transform made under one prefix emits classes the other does not serve.
     */
    classPrefix?: string | null;
    /**
     * Whether each emitted class string is wrapped in `__szCss(…)`. Only a
     * mangle build marks them, and a marked entry replayed into a build that
     * does not mangle would call a helper nothing renames away.
     */
    markClasses?: boolean;
    /** Source filename; recovery tokens depend on it. */
    filename: string;
    /** Source file contents. */
    source: string;
}

/** Derived transform cache key and full source digest. */
export interface TransformCacheKey {
    /** Short cache key used as the filename. */
    key: string;
    /** Full source hash stored for read-time verification. */
    inputSha256: string;
}

/**
 * Resolve the on-disk transform cache directory.
 *
 * @param rootDir Project root.
 * @param cacheDir User configured cache dir, defaults to `.csszyx/cache`.
 * @returns Absolute directory for transform cache entries.
 */
export function resolveTransformCacheDir(rootDir: string, cacheDir?: string): string {
    return path.resolve(rootDir, cacheDir ?? DEFAULT_BUILD_CONFIG.cacheDir, 'transform');
}

/**
 * Derive a stable transform cache key.
 *
 * @param input Transform inputs that affect compiler output.
 * @returns Short key plus full content hash for read-time verification.
 */
export function createTransformCacheKey(input: TransformCacheKeyInput): TransformCacheKey {
    const inputSha256 = sha256Of(input.source).hex;
    const globalVarAliases = normalizeGlobalVarAliasesForCache(input.globalVarAliases);
    const keyMaterial = [
        `schema=${CACHE_SCHEMA_VERSION}`,
        `plugin=${input.pluginVersion}`,
        `compiler=${input.compilerVersion}`,
        `native=${input.nativeIdentity ?? 'none'}`,
        `parser=${input.parserMode}`,
        `producer=${input.producer}`,
        `astBudget=${input.astBudget ?? 'default'}`,
        `mangleVars=${input.mangleVars === true}`,
        `mangleVarHoistMaxDepth=${input.mangleVarHoistMaxDepth ?? 'default'}`,
        `globalVarAliases=${JSON.stringify(globalVarAliases)}`,
        `crossModuleStatics=${input.crossModuleStatics ?? 'none'}`,
        `crossModuleSzObjects=${input.crossModuleSzObjects ?? 'none'}`,
        `classPrefix=${input.classPrefix ?? 'none'}`,
        `markClasses=${input.markClasses === true}`,
        `filename=${input.filename}`,
        `source=${inputSha256}`,
    ].join('\n');

    return {
        key: createHash('sha256').update(keyMaterial).digest('hex').slice(0, 16),
        inputSha256,
    };
}

/**
 * Read and validate a cached transform result.
 *
 * @param cacheRoot Absolute transform cache directory.
 * @param input Inputs used to validate the cache entry.
 * @param precomputedKey Optional cache key returned by an earlier
 *        `createTransformCacheKey(input)` call. Pass it through to avoid a
 *        redundant sha256 of the same source.
 * @returns Cached transform result, or null on miss/corruption.
 */
export function readTransformCache(
    cacheRoot: string,
    input: TransformCacheKeyInput,
    precomputedKey?: TransformCacheKey,
): CacheableTransformResult | null {
    // Callers that already hashed `input` for an L1 lookup can pass the
    // resulting `TransformCacheKey` here to avoid a second sha256 of the
    // same source. Falling back to fresh derivation keeps the function
    // safe to use standalone.
    const { key, inputSha256 } = precomputedKey ?? createTransformCacheKey(input);
    const globalVarAliases = normalizeGlobalVarAliasesForCache(input.globalVarAliases);
    const file = cacheEntryPath(cacheRoot, key);
    let entry: TransformCacheEntry;
    try {
        entry = JSON.parse(fs.readFileSync(file, 'utf8')) as TransformCacheEntry;
    } catch {
        return null;
    }

    if (
        entry.version !== CACHE_SCHEMA_VERSION ||
        entry.pluginVersion !== input.pluginVersion ||
        entry.compilerVersion !== input.compilerVersion ||
        entry.nativeIdentity !== (input.nativeIdentity ?? null) ||
        entry.parserMode !== input.parserMode ||
        entry.producer !== input.producer ||
        entry.astBudget !== (input.astBudget ?? null) ||
        entry.mangleVars !== (input.mangleVars === true) ||
        entry.mangleVarHoistMaxDepth !== (input.mangleVarHoistMaxDepth ?? null) ||
        !sameGlobalVarAliases(entry.globalVarAliases, globalVarAliases) ||
        (entry.classPrefix ?? null) !== (input.classPrefix ?? null) ||
        entry.markClasses !== (input.markClasses === true) ||
        entry.filename !== input.filename ||
        entry.inputSha256 !== inputSha256
    ) {
        return null;
    }

    return deserializeResult(entry.result, input.source);
}

/**
 * Atomically write a transform result to cache.
 *
 * @param cacheRoot Absolute transform cache directory.
 * @param input Inputs that produced the result.
 * @param result Transform result to serialize.
 * @param precomputedKey Optional cache key returned by an earlier
 *        `createTransformCacheKey(input)` call. Pass it through so cold
 *        cache-miss writes do not pay for a second sha256 over the same
 *        source.
 */
export function writeTransformCache(
    cacheRoot: string,
    input: TransformCacheKeyInput,
    result: CacheableTransformResult,
    precomputedKey?: TransformCacheKey,
): void {
    // Same dedup contract as `readTransformCache`: callers that already
    // hashed `input` for cache lookup can pass the existing key here so a
    // cache-miss-then-write does not pay for two sha256 passes over the
    // same source.
    const { key, inputSha256 } = precomputedKey ?? createTransformCacheKey(input);
    const globalVarAliases = normalizeGlobalVarAliasesForCache(input.globalVarAliases);
    const file = cacheEntryPath(cacheRoot, key);
    const dir = path.dirname(file);
    const tmp = path.join(dir, `.tmp-${process.pid}-${Date.now()}-${randomUUID()}.json`);
    const entry: TransformCacheEntry = {
        version: CACHE_SCHEMA_VERSION,
        pluginVersion: input.pluginVersion,
        compilerVersion: input.compilerVersion,
        nativeIdentity: input.nativeIdentity ?? null,
        parserMode: input.parserMode,
        producer: input.producer,
        astBudget: input.astBudget ?? null,
        mangleVars: input.mangleVars === true,
        mangleVarHoistMaxDepth: input.mangleVarHoistMaxDepth ?? null,
        globalVarAliases,
        classPrefix: input.classPrefix ?? null,
        markClasses: input.markClasses === true,
        filename: input.filename,
        inputSha256,
        timestamp: new Date().toISOString(),
        result: serializeResult(result),
    };

    try {
        fs.mkdirSync(dir, { recursive: true });
        ignoreCacheRoot(cacheRoot);
        fs.writeFileSync(tmp, JSON.stringify(entry), 'utf8');
        fs.renameSync(tmp, file);
    } catch {
        try {
            fs.rmSync(tmp, { force: true });
        } catch {
            // Ignore cleanup failures: cache writes must never fail the build.
        }
    }
}

/** Cache roots that hold their ignore file, so a build writes it once. */
const ignoredCacheRoots = new Set<string>();

/**
 * Put an ignore file in the cache root, as pytest and ruff do in theirs.
 *
 * Tailwind's scan honours `.gitignore` in any directory, git repository or
 * not. Read as sources, the entries doubled the files an 800-module app
 * scans and kept a class deleted from the code in the CSS until its entry
 * aged out. The root is the `transform` directory csszyx alone writes, never
 * the configured cache directory, which a project could point anywhere.
 * An ignore file already there is left as it is.
 *
 * @param cacheRoot Absolute transform cache directory, already created.
 */
function ignoreCacheRoot(cacheRoot: string): void {
    if (ignoredCacheRoots.has(cacheRoot)) return;
    try {
        fs.writeFileSync(path.join(cacheRoot, '.gitignore'), '*\n', { flag: 'wx' });
    } catch {
        // Already there, or not writable: the entries are read the same way.
    }
    ignoredCacheRoots.add(cacheRoot);
}

/**
 * Delete transform cache entries older than a threshold and trim oldest
 * remaining entries beyond the optional max-entry cap.
 *
 * @param cacheRoot Absolute transform cache directory.
 * @param options Eviction settings.
 * @returns Number of deleted files.
 */
export function evictOldTransformCacheEntries(
    cacheRoot: string,
    options: TransformCacheEvictionOptions,
): number {
    let deleted = 0;
    const now = options.now ?? Date.now();
    const survivors: Array<{ file: string; timestamp: number }> = [];

    for (const file of listJsonFiles(cacheRoot)) {
        try {
            const entry = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<TransformCacheEntry>;
            const timestamp = typeof entry.timestamp === 'string' ? Date.parse(entry.timestamp) : 0;
            if (!Number.isFinite(timestamp) || now - timestamp > options.maxAgeMs) {
                fs.rmSync(file, { force: true });
                deleted++;
            } else {
                survivors.push({ file, timestamp });
            }
        } catch {
            fs.rmSync(file, { force: true });
            deleted++;
        }
    }

    const overflow = options.maxEntries ? survivors.length - options.maxEntries : 0;
    if (overflow > 0) {
        survivors.sort((a, b) => a.timestamp - b.timestamp);
        for (const survivor of survivors.slice(0, overflow)) {
            fs.rmSync(survivor.file, { force: true });
            deleted++;
        }
    }

    return deleted;
}

/**
 * Build the cache entry path for a key: one file in the root, no directory
 * per key prefix. The eviction cap keeps the root to 10,000 entries, which
 * every file system lists without trouble, and a cold 800-file build no
 * longer creates 256 directories (33.6 -> 17.3 ms of writes). Entries a
 * release before this one wrote in such directories are never read again
 * and age out through the eviction, which walks every directory.
 *
 * @param cacheRoot Absolute cache root.
 * @param key Short cache key.
 * @returns Absolute cache entry path.
 */
function cacheEntryPath(cacheRoot: string, key: string): string {
    return path.join(cacheRoot, `${key}.json`);
}

/** The fields of a transform result that carry over unconverted. */
export type ScalarFields = Pick<
    CacheableTransformResult,
    | 'code'
    | 'transformed'
    | 'usesRuntime'
    | 'usesMerge'
    | 'usesSzcn'
    | 'usesSzPart'
    | 'usesSzvPick'
    | 'usesSzvPick1'
    | 'szPartArgsProvable'
    | 'usesColorVar'
    | 'usesSpacingVar'
    | 'usesUnitVar'
    | 'usesFactorVar'
    | 'usesBoolClass'
    | 'usesClassMark'
    | 'helperAliases'
>;

/**
 * Copy the fields of a transform result that need no conversion, so every
 * place that carries a result along — the cache entry written and read, the
 * plugin's pre-transform state — agrees on which ones there are.
 *
 * @param result A result or a stored entry.
 * @returns Its scalar fields.
 */
export function scalarFieldsOf(result: ScalarFields): ScalarFields {
    return {
        code: result.code,
        transformed: result.transformed,
        usesRuntime: result.usesRuntime,
        usesMerge: result.usesMerge,
        usesSzcn: result.usesSzcn,
        usesSzPart: result.usesSzPart,
        usesSzvPick: result.usesSzvPick,
        usesSzvPick1: result.usesSzvPick1,
        szPartArgsProvable: result.szPartArgsProvable,
        usesColorVar: result.usesColorVar,
        usesSpacingVar: result.usesSpacingVar,
        usesUnitVar: result.usesUnitVar,
        usesFactorVar: result.usesFactorVar,
        usesBoolClass: result.usesBoolClass,
        usesClassMark: result.usesClassMark,
        helperAliases: result.helperAliases,
    };
}

/**
 * Serialize Set/Map fields into JSON arrays.
 *
 * @param result Transform result.
 * @returns JSON-safe transform result.
 */
function serializeResult(result: CacheableTransformResult): SerializedTransformResult {
    return {
        ...scalarFieldsOf(result),
        classes: [...result.classes],
        rawClassNames: [...result.rawClassNames],
        // Offsets, not positions: see schema 19.
        ...storeEngineSpans(result),
        diagnostics: [...result.diagnostics],
        ...diagnosticFileField(diagnosticFileOf(result)),
        recoveryTokens: [...result.recoveryTokens],
        cssVariableMap: [...(result.cssVariableMap ?? new Map())],
    };
}

/**
 * The `diagnosticFile` field of an entry or a result: present only when its
 * issues are unrendered.
 *
 * @param file - The path, or `undefined` for a rendered result.
 * @returns The field to spread.
 */
function diagnosticFileField(file: string | undefined): { diagnosticFile?: string } {
    return file === undefined ? {} : { diagnosticFile: file };
}

/**
 * Rehydrate JSON arrays back into Set/Map fields.
 *
 * @param result Serialized transform result.
 * @param source The source the result was transformed from, to place its spans.
 * @returns Cacheable transform result.
 */
function deserializeResult(
    result: SerializedTransformResult,
    source: string,
): CacheableTransformResult {
    return {
        ...scalarFieldsOf(result),
        classes: new Set(result.classes),
        rawClassNames: new Set(result.rawClassNames),
        // An entry from before the field reads as one list of every class.
        ...restoreCachedSpans(result, source),
        diagnostics: [...result.diagnostics],
        ...diagnosticFileField(result.diagnosticFile),
        recoveryTokens: new Map(result.recoveryTokens),
        cssVariableMap: new Map(result.cssVariableMap ?? []),
    };
}

/**
 * Place the spans a cache entry stores as offsets back against their source.
 *
 * The transform cache's reader and the jest transformer's index both read
 * entries this module wrote; both need positions, not the offsets the entry
 * keeps. A field an older entry lacks, or holds in another shape, stays absent.
 *
 * @param result - A stored result, or the part of it with spans.
 * @param result.mergeGroups - Each static object's classes, as stored.
 * @param result.singleClassGroups - Each one-class static object, as stored.
 * @param result.mergeOverrides - Each class name beside a static `sz`, as stored.
 * @param result.issues - Each diagnostic's code and offset, as stored.
 * @param result.underscoreValues - Each `_` an `sz` value carries, as stored.
 * @param source - The source the entry was transformed from.
 * @returns The spans, located lazily.
 */
export function restoreCachedSpans(
    result: {
        mergeGroups?: unknown;
        singleClassGroups?: unknown;
        mergeOverrides?: unknown;
        issues?: unknown;
        underscoreValues?: unknown;
    },
    source: string,
): ReturnType<typeof restoreEngineSpans> {
    const stored: StoredEngineSpans = {};
    if (Array.isArray(result.mergeGroups)) stored.mergeGroups = result.mergeGroups;
    if (Array.isArray(result.singleClassGroups))
        stored.singleClassGroups = result.singleClassGroups;
    if (Array.isArray(result.mergeOverrides)) stored.mergeOverrides = result.mergeOverrides;
    if (Array.isArray(result.issues)) stored.issues = result.issues;
    if (Array.isArray(result.underscoreValues)) stored.underscoreValues = result.underscoreValues;
    return restoreEngineSpans(source, stored);
}

/**
 * The alias table as the cache identifies it: the pairs the engine applies
 * (both names start with `--`), the last alias of a repeated name, in
 * code-unit order of the original name.
 *
 * One table for every order and form (`Map`, object, pairs) the option
 * arrives in, on every machine: a cache key built from it does not change
 * with insertion order or with the locale. `O(n log n)` for `n` pairs.
 *
 * @param aliases The compiler option, or stored cache-entry pairs.
 * @returns Stable original-to-alias pairs.
 */
export function normalizeGlobalVarAliasesForCache(
    aliases: TransformCacheKeyInput['globalVarAliases'],
): Array<[string, string]> {
    if (!aliases) {
        return [];
    }
    let entries: Iterable<readonly [unknown, unknown]>;
    if (aliases instanceof Map || Array.isArray(aliases)) entries = aliases;
    else entries = Object.entries(aliases);
    const normalized = new Map<string, string>();
    for (const [original, alias] of entries) {
        if (
            typeof original === 'string' &&
            typeof alias === 'string' &&
            original.startsWith('--') &&
            alias.startsWith('--')
        ) {
            normalized.set(original, alias);
        }
    }
    return [...normalized].sort(([left], [right]) => compareStrings(left, right));
}

/**
 * Compare normalized alias entries.
 *
 * @param left Cached alias entries.
 * @param right Current normalized alias entries.
 * @returns Whether both alias tables are identical.
 */
function sameGlobalVarAliases(
    left: TransformCacheEntry['globalVarAliases'] | undefined,
    right: Array<[string, string]>,
): boolean {
    if (!Array.isArray(left) || left.length !== right.length) {
        return false;
    }

    for (let index = 0; index < left.length; index++) {
        const leftEntry = left[index];
        const rightEntry = right[index];
        if (leftEntry?.[0] !== rightEntry[0] || leftEntry?.[1] !== rightEntry[1]) {
            return false;
        }
    }
    return true;
}

/**
 * Recursively list JSON files below a directory.
 *
 * @param dir Directory to scan.
 * @returns Absolute JSON file paths.
 */
function listJsonFiles(dir: string): string[] {
    let entries: fs.Dirent[];
    try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
        return [];
    }

    const files: string[] = [];
    for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            files.push(...listJsonFiles(fullPath));
        } else if (entry.isFile() && entry.name.endsWith('.json')) {
            files.push(fullPath);
        }
    }
    return files;
}

/**
 * Evicts oldest-first from an insertion-ordered in-memory result cache until it
 * fits BOTH budgets: entry count and total retained code characters. Entry
 * count alone is not a memory bound — each entry keeps the full transformed
 * code string, so a fixed 1000-entry cap could retain hundreds of MB of large
 * generated files in a long-lived dev server. Always leaves at least one entry
 * so a single oversized file still gets its cache hit.
 *
 * @param cache - Insertion-ordered cache (oldest entry first).
 * @param totalCodeChars - Current sum of `code.length` across entries.
 * @param maxEntries - Entry-count budget.
 * @param maxCodeChars - Retained-code budget in characters.
 * @returns The updated total code characters after eviction.
 */
export function evictMemoryCacheToBudget(
    cache: Map<string, { code: string }>,
    totalCodeChars: number,
    maxEntries: number,
    maxCodeChars: number,
): number {
    let total = totalCodeChars;
    while (cache.size > maxEntries || (total > maxCodeChars && cache.size > 1)) {
        const entry = cache.entries().next();
        if (entry.done) {
            break;
        }
        const [oldest, evicted] = entry.value;
        cache.delete(oldest);
        total -= evicted.code.length;
    }
    return total;
}
