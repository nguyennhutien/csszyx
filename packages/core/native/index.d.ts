/** Optional native package names supported by the Node-native transform. */
export type NativePlatformPackage =
    | '@csszyx/core-linux-x64-gnu'
    | '@csszyx/core-linux-x64-musl'
    | '@csszyx/core-linux-arm64-gnu'
    | '@csszyx/core-linux-arm64-musl'
    | '@csszyx/core-darwin-x64'
    | '@csszyx/core-darwin-arm64'
    | '@csszyx/core-win32-x64-msvc'
    | '@csszyx/core-win32-arm64-msvc';

/** Source file passed to the native batch transform. */
export interface NativeTransformFile {
    /** Absolute or project-relative filename used for diagnostics and cache identity. */
    filename: string;
    /** Source module contents. */
    source: string;
}

/** One name a module re-exports without declaring it. */
export interface NativeModuleForward {
    /** The name this module exports, and therefore the one an importer writes. */
    exportName: string;
    /** The name the provider exports it as; `default` for the default slot. */
    importedName: string;
    /** The provider specifier, exactly as this module spelled it. */
    specifier: string;
}

/** The links one module carries. */
export interface NativeModuleLinks {
    /** Stylesheet specifiers, query suffix kept, in source order, each once. */
    cssImports: string[];
    /** Re-exported names, declaration order preserved. */
    forwards: NativeModuleForward[];
    /**
     * The exported registry values as one JSON array, `[]` unless the query
     * asked for them: nested sz objects whose key order the importer reads.
     */
    registryEntriesJson: string;
    /** Whether the module is an ES module; false unless module facts were asked for. */
    moduleSyntax: boolean;
    /** Every module the source loads; empty unless module facts were asked for. */
    loads: NativeModuleLoad[];
    /** The text inside `<style>` elements; empty unless asked for. */
    styleCss: string[];
    /** Other strings that build a `<style>`; empty unless asked for. */
    styleMarkup: string[];
    /** Whether the parse stopped on a syntax error, so the facts above are partial. */
    parseFailed: boolean;
}

/** One module a source loads, and one name it reads from it. */
export interface NativeModuleLoad {
    /** The specifier, exactly as the source spelled it. */
    specifier: string;
    /** The name read, or none when every name is reachable. */
    name?: string | null;
    /** True when the statement reads no name: loaded for its side effects only. */
    bare?: boolean | null;
    /** Whether a re-export reads the name, or every name; absent when false. */
    reexport?: boolean | null;
}

/** Where one global custom-property usage is. */
export interface NativeGlobalVarUsageLocation {
    /** The filename the module was handed in with. */
    filePath: string;
    /** 1-based line. */
    line: number;
    /** 1-based column, in UTF-16 code units. */
    column: number;
}

/** One global custom-property usage csszyx does not rewrite, or a parse failure. */
export interface NativeGlobalVarUsage {
    /** What the record reports, e.g. `style-set-property` or `parse-error`. */
    kind: string;
    /** The custom property, leading `--` included; empty for a parse error. */
    name: string;
    /** Where it is. */
    location: NativeGlobalVarUsageLocation;
    /** What a build error prints for it. */
    message: string;
}

/** Which usages a global custom-property scan reports. */
export interface NativeGlobalVarUsageQuery {
    /** Report only these custom properties; every one when absent. */
    tokens?: string[];
}

/** Which optional answers a module-link scan computes. */
export interface NativeModuleLinksQuery {
    /** Read the values each module exports for the cross-module registry. */
    registryEntries?: boolean;
    /** Read the module format and every module the source loads. */
    moduleFacts?: boolean;
    /** Read the CSS `<style>` elements hold, and the strings that build one. */
    styleTexts?: boolean;
}

/** Options passed to the native transform. */
export interface NativeTransformOptions {
    /** Whether dynamic CSS custom properties should use tiered short names. */
    mangleVars?: boolean;
    /** Maximum cascade depth for component-tier CSS variable hoisting. */
    mangleVarHoistMaxDepth?: number;
    /** Exact app-owned global custom-property aliases for static sz values. */
    globalVarAliases?: Array<{
        /** Original custom-property name, including `--`. */
        original: string;
        /** Alias custom-property name, including `--`. */
        alias: string;
    }>;
    /** Per-file AST node cap override (`build.astBudgetLimit`). */
    astBudget?: number;
    /** Cross-module szv registry payload (ordered-pair JSON). */
    crossModuleStaticsJson?: string;
    /** Cross-module static sz OBJECT registry payload (ordered-pair JSON). */
    crossModuleSzObjectsJson?: string;
    /** The Tailwind `prefix()` written before every class the engine emits. */
    classPrefix?: string;
    /** Which of the file's classes cover which, from the compiled stylesheet. */
    mergeTableJson?: string;
    /** Wrap every emitted class string in `__szCss(…)` for a mangle build. */
    markClasses?: boolean;
}

/** Native transform output shape returned per source file. */
export interface NativeTransformResult {
    /** Rewritten source code. */
    code: string;
    /** Source map payload, or null when the native rewrite does not emit a map. */
    map: unknown;
    /** Generated csszyx/Tailwind classes. */
    classes: string[];
    /** Static className/class strings discovered in the source. */
    rawClassNames: string[];
    /**
     * The file's spans as one length-prefixed text, the text the wasm build
     * writes as its result's `spans`: each non-fatal diagnostic (code, byte
     * offset, args), each static object a merge would read and each
     * one-class object (the key behind each class, that key's byte offset,
     * the class), and each static class name beside a static `sz`.
     * `@csszyx/compiler` decodes it; the engine writes no sentence, the
     * compiler renders one from the diagnostic registry.
     *
     * Every number is decimal; a string is its length in UTF-16 units, `:`,
     * then the string, never escaped:
     *
     * ```text
     * spans     = format "," issues groups groups overrides
     * issues    = count "," { str(code) num(start) } [ str(args) ]   (args when count > 0)
     * groups    = count "," { count "," { str(key) num(keyStart) str(class) } }
     * overrides = count "," { num(start) count "," { str(base) } count "," { str(over) } }
     * num(n)    = digits ","          str(s) = length ":" s
     * ```
     *
     * `format` is 1. `args` is one JSON list, an object per issue, keys in
     * the diagnostic registry's order. The first `groups` are the objects a
     * merge reads, the second the one-class objects.
     */
    spans: string;
    /** Recovery token metadata emitted for hydration safety. */
    recoveryTokens: Array<{
        /** Public token inserted into generated code. */
        token: string;
        /** Recovery mode encoded in the token. */
        mode: 'csr' | 'dev-only';
        /** Component label associated with the token. */
        component: string;
        /** Source path associated with the token. */
        path: string;
    }>;
    /** CSS custom property mangle metadata. */
    cssVariableMap: Array<{
        /** Original csszyx-generated custom property name. */
        original: string;
        /** Mangled custom property name. */
        mangled: string;
    }>;
    /** Native transform metadata used by unplugin and benchmarks. */
    metadata: {
        /** Whether source code changed. */
        transformed: boolean;
        /** Whether the result imports the runtime _sz helper. */
        usesRuntime: boolean;
        /** Whether the result imports the runtime _szMerge helper. */
        usesMerge: boolean;
        /** Whether the result imports the runtime szcn helper (sz array composition). */
        usesSzcn: boolean;
        /** Whether the result imports the runtime _szPart helper (dynamic array elements). */
        usesSzPart: boolean;
        /** Whether the result imports the runtime __szvPick helper. */
        usesSzvPick: boolean;
        /** Whether the result imports the runtime __szvPick1 single-dimension helper. */
        usesSzvPick1: boolean;
        /** True when every emitted _szPart argument is provably string/falsy. */
        szPartArgsProvable: boolean;
        /** Whether the result imports the runtime color-var helper. */
        usesColorVar: boolean;
        /** Whether the emitted code calls the __szSpacingVar runtime helper. */
        usesSpacingVar?: boolean;
        /** Whether the emitted code calls the __szUnitVar runtime helper. */
        usesUnitVar?: boolean;
        /** Whether the emitted code calls the __szFactorVar runtime helper. */
        usesFactorVar?: boolean;
        /** Whether the emitted code calls the __szBoolClass runtime helper. */
        usesBoolClass?: boolean;
        /** Whether the emitted code calls the __szCss class-mark helper. */
        usesClassMark?: boolean;
        /** The names the emitted code calls a renamed helper by (`_szMerge$1`). */
        helperAliases?: string[];
        /** Producer identity for cache safety. */
        producer: 'rust';
        /** Whether native AST budget protection fired. */
        astBudgetExceeded: boolean;
        /** Native timing breakdown in nanoseconds. */
        timings: {
            /** Fast pre-parser triage time. */
            triageNs: number;
            /** oxc parser time. */
            parseNs: number;
            /** Same-file scope collection time. */
            scopeNs: number;
            /** AST visitor to IR lowering time. */
            irNs: number;
            /** IR class lowering time. */
            lowerNs: number;
            /** Recovery token collection time. */
            recoveryNs: number;
            /** Safety diagnostic assembly time. */
            diagnosticsNs: number;
            /** Source rewrite time. */
            rewriteNs: number;
            /** Total native transform time. */
            totalNs: number;
        };
    };
    /** Native parser lane used for this file. */
    parserPath: 'fastRegex' | 'static' | 'semantic';
}

/** What a {@link CsszyxNativeUnavailableError} names, by the registry's arg names. */
export type NativeUnavailableArgs =
    | { readonly form: 'no-platform-package'; readonly platform: string }
    | { readonly form: 'not-installed' | 'stale-binding'; readonly packageName: string }
    | {
          readonly form: 'stale-binding-versions';
          readonly packageName: string;
          /** The platform package's version. */
          readonly nativeVersion: string;
          /** The installed `@csszyx/core`'s version. */
          readonly coreVersion: string;
      }
    | {
          readonly form: 'missing-export';
          readonly packageName: string;
          readonly exportName: string;
      };

/**
 * Error thrown when the native engine cannot run here: no prebuilt package
 * covers the platform, its package is not installed, or it predates the
 * installed `@csszyx/core`. Its message is the registry's words for
 * `native-engine-unavailable`.
 */
export class CsszyxNativeUnavailableError extends Error {
    /** The registry id; `https://csszyx.com/e/native-engine-unavailable` explains it. */
    readonly code: 'native-engine-unavailable';
    /** The values the message names, by the registry's arg names. */
    readonly args: NativeUnavailableArgs;
    /** The platform package the loader looked for, or null when none covers the platform. */
    readonly packageName: NativePlatformPackage | null;

    /**
     * Creates a native-unavailable error.
     * @param args - What is missing; by default the host's platform package,
     *   or the platform (`linux-x64`) no prebuilt package covers.
     */
    constructor(args?: NativeUnavailableArgs);
}

/** Native binding shape exported by optional platform packages. */
/** Source file passed to the native migrate. */
export interface NativeMigrateFile {
    /** Path used in warnings; every file is parsed as TSX. */
    filename: string;
    /** Source contents. */
    source: string;
}

/** Options for the native migrate of JSX/TSX sources. */
export interface NativeMigrateOptions {
    /** Insert a `@sz-todo` comment above elements with unrecognized classes. */
    injectTodos?: boolean;
    /** Only normalize legacy sz keys; leave every className untouched. */
    keysOnly?: boolean;
    /** The migration-resolution map, as JSON text. */
    customMapJson?: string;
    /** Utilities the project's Tailwind serves, where a migrate table would decide. */
    servedClasses?: string[];
    /** Utilities the project's Tailwind does not serve, asked the same way. */
    unservedClasses?: string[];
    /**
     * Arbitrary values, as a class writes them, the project's Tailwind was
     * asked about; `underscoreReadings` holds the answer for each.
     */
    underscoreValues?: string[];
    /** Each value of `underscoreValues` as an sz object writes it. */
    underscoreReadings?: string[];
    /** The project's Tailwind prefix (`prefix(tw)`), read off each class. */
    prefix?: string;
}

/** Options for the native `className` conversion. */
export interface NativeMigrateClassNameOptions {
    /** The migration-resolution map, as JSON text. */
    customMapJson?: string;
    /** Utilities the project's Tailwind serves, as for JSX. */
    servedClasses?: string[];
    /** Utilities the project's Tailwind does not serve, as for JSX. */
    unservedClasses?: string[];
    /**
     * Arbitrary values, as a class writes them, the project's Tailwind was
     * asked about; `underscoreReadings` holds the answer for each.
     */
    underscoreValues?: string[];
    /** Each value of `underscoreValues` as an sz object writes it. */
    underscoreReadings?: string[];
    /** The project's Tailwind prefix, as for JSX. */
    prefix?: string;
}

/** Options for the native migrate of an HTML source. */
export interface NativeMigrateHtmlOptions {
    /** Wrap the sz attribute value in outer braces. */
    braces?: boolean;
    /** Inject the first-paint guard before `</head>` (default true). */
    injectFouc?: boolean;
    /** `cdn`, `local`, or absent for no runtime script. */
    injectRuntime?: 'cdn' | 'local';
    /** The script URL for `cdn`. */
    cdnUrl?: string;
    /** The script path for `local`. */
    localPath?: string;
    /** Utilities the project's Tailwind serves, as for JSX. */
    servedClasses?: string[];
    /** Utilities the project's Tailwind does not serve, as for JSX. */
    unservedClasses?: string[];
    /**
     * Arbitrary values, as a class writes them, the project's Tailwind was
     * asked about; `underscoreReadings` holds the answer for each.
     */
    underscoreValues?: string[];
    /** Each value of `underscoreValues` as an sz object writes it. */
    underscoreReadings?: string[];
    /** The project's Tailwind prefix, as for JSX. */
    prefix?: string;
    /** The page's path, which each warning starts with. */
    filePath?: string;
}

/** The counts of one migrated file. */
export interface NativeMigrateStats {
    classNamesTransformed: number;
    classNamesSkipped: number;
    classNamesSkippedComponent: number;
    classesUnrecognized: string[];
    /** Legacy sz keys rewritten; null when the file was never parsed. */
    szKeysNormalized: number | null;
    /**
     * Classes a migrate table decided because the project's Tailwind had not
     * been asked about them, with the table's verdict. Absent on platform
     * packages that predate the field.
     */
    tableVerdicts?: NativeTableVerdict[];
    /** Arbitrary values with a bare `_` no answer covered. */
    underscoreQuestions?: NativeUnderscoreQuestion[];
}

/** An arbitrary value with a bare `_` the project's Tailwind was not asked about. */
export interface NativeUnderscoreQuestion {
    /** The utility it was read from, as `servedClasses` names a class. */
    class: string;
    /** The value as the class writes it. */
    value: string;
    /** What was written for it, each bare `_` as a space. */
    reading: string;
}

/** A class a migrate table decided, with the table's verdict. */
export interface NativeTableVerdict {
    /** The utility, with its sign, without variants or `!`. */
    class: string;
    /** Whether the table took the class as served. */
    served: boolean;
    /** Present when no table knows the value and migrate read it as one the project added to the utility. */
    guessed?: true;
}

/** What migrate did to one file. */
export interface NativeMigrateResult {
    code: string;
    changed: boolean;
    warnings: string[];
    stats: NativeMigrateStats;
    potentiallyUnusedImports: string[];
}

/** The engine's identity, which `@csszyx/compiler` checks before its first call. */
export interface NativeEngineIdentity {
    /** The version of `@csszyx/core` the binary ships as. */
    version: string;
    /** The digest of the source it was built from: 16 hex characters. */
    digest: string;
}

/** The functions a platform package's binary exports. */
export interface NativeBinding {
    /** The engine's identity. Absent on platform packages before 0.18. */
    engineIdentity?(): NativeEngineIdentity;
    /**
     * Migrates JSX/TSX sources with the native Rust core, one call for the
     * whole job. Absent on platform packages that predate migrate.
     */
    migrateBatch?(
        files: NativeMigrateFile[],
        options?: NativeMigrateOptions,
    ): NativeMigrateResult[];
    /** Migrates one HTML source with the native Rust core. */
    migrateHtml?(source: string, options?: NativeMigrateHtmlOptions): NativeMigrateResult;
    /**
     * Converts one whole `className` attribute to an sz object, as JSON, with
     * the classes a table decided unasked in `tableVerdicts`.
     * Absent on platform packages that predate migrate.
     */
    migrateClassName?(className: string, options?: NativeMigrateClassNameOptions): string;
    /**
     * Reads one Tailwind utility as an sz prop and value, as JSON, answering
     * `null` when the parser does not know the class.
     */
    migrateParseClass?(className: string): string;

    /**
     * Reads the stylesheets each module imports, the names it re-exports and,
     * when asked, the values it exports for the cross-module registry.
     * Absent on platform packages that predate the module-link scan.
     */
    scanModuleLinks?(
        files: NativeTransformFile[],
        query?: NativeModuleLinksQuery,
    ): NativeModuleLinks[];

    /**
     * Reads the global custom-property usages csszyx does not rewrite.
     * Absent on platform packages that predate the global-var usage scan.
     */
    scanGlobalVarUsages?(
        files: NativeTransformFile[],
        query?: NativeGlobalVarUsageQuery,
    ): NativeGlobalVarUsage[][];

    /**
     * Transforms source files with the native Rust core.
     *
     * @param files Source files to transform.
     * @param options Native transform options.
     * @returns Native transform results in input order.
     */
    transformBatch(
        files: NativeTransformFile[],
        options?: NativeTransformOptions,
    ): NativeTransformResult[];
}

/**
 * Returns the optional native package name for the current platform.
 *
 * @returns Platform package name, or null when the platform is unsupported.
 */
export function getNativePackageName(): NativePlatformPackage | null;

/**
 * Loads the native binding from the current or provided platform package.
 *
 * @param packageName Optional package name override for tests and platform probes.
 * @returns Native binding after platform packages are available.
 */
export function loadNativeBinding(
    packageName?: NativePlatformPackage | string | null,
): NativeBinding;

/**
 * Transforms a batch of files with the native Rust core.
 *
 * @param files Source files to transform.
 * @param options Native transform options.
 * @returns Native transform results in input order.
 */
export function transformBatch(
    files: NativeTransformFile[],
    options?: NativeTransformOptions,
): NativeTransformResult[];

/**
 * Migrates JSX/TSX sources with the native Rust core, one call for the whole job.
 *
 * @param files Sources to migrate.
 * @param options Migrate options.
 * @returns Results in input order.
 * @throws CsszyxNativeUnavailableError when the platform package is missing or predates migrate.
 */
export function migrateBatch(
    files: NativeMigrateFile[],
    options?: NativeMigrateOptions,
): NativeMigrateResult[];

/**
 * Migrates one HTML source with the native Rust core.
 *
 * @param source HTML source.
 * @param options HTML migrate options.
 * @returns The migrated source and its counts.
 * @throws CsszyxNativeUnavailableError when the platform package is missing or predates migrate.
 */
export function migrateHtml(
    source: string,
    options?: NativeMigrateHtmlOptions,
): NativeMigrateResult;

/**
 * Converts one whole `className` attribute to an sz object, as JSON.
 *
 * The answer crosses as JSON because an sz value is recursive and
 * order-sensitive, and the JSON is the shape the generators compare against.
 *
 * @param className The whole class attribute value.
 * @param options The migration-resolution map and the project's answers.
 * @returns The conversion, as JSON.
 * @throws CsszyxNativeUnavailableError when the platform package is missing or predates migrate.
 */
export function migrateClassName(
    className: string,
    options?: NativeMigrateClassNameOptions,
): string;

/**
 * Reads one Tailwind utility as an sz prop and value, as JSON.
 *
 * @param className One Tailwind utility class.
 * @returns The parsed class as JSON, or `"null"` when the parser does not know it.
 * @throws CsszyxNativeUnavailableError when the platform package is missing or predates migrate.
 */
export function migrateParseClass(className: string): string;

/**
 * Reads the stylesheets each module imports, the names it re-exports and,
 * when asked, the values it exports for the cross-module registry.
 *
 * @param files Modules to read.
 * @param query Which optional answers to compute.
 * @returns One answer per module, in input order.
 * @throws CsszyxNativeUnavailableError when the platform package is missing or predates the scan.
 */
export function scanModuleLinks(
    files: NativeTransformFile[],
    query?: NativeModuleLinksQuery,
): NativeModuleLinks[];

/**
 * The engine's identity: the version of `@csszyx/core` the binary ships as and
 * the digest of the source it was built from.
 *
 * @returns The identity, or null for a binary that predates it.
 * @throws CsszyxNativeUnavailableError when the platform package is missing.
 */
export function engineIdentity(): NativeEngineIdentity | null;

/**
 * The mangled class name for one index.
 *
 * @param index The class's position in the mangle order.
 * @returns Its name.
 * @throws CsszyxNativeUnavailableError when the platform package is missing or predates it.
 */
export function encodeClassName(index: number): string;

/** One class name of a `class` attribute the HTML tokenizer reads. */
export interface NativeHtmlClassName {
    /** Where its spelling starts, in UTF-16 units. */
    start: number;
    /** Where its spelling ends, in UTF-16 units. */
    end: number;
    /** The name it decodes to. */
    name: string;
}

/**
 * Every class name of every `class` attribute the HTML tokenizer reads.
 *
 * @param html HTML text.
 * @returns Each name's spelling and the name it decodes to.
 * @throws CsszyxNativeUnavailableError when the platform package is missing or predates it.
 */
export function htmlClassNames(html: string): NativeHtmlClassName[];

/**
 * Every text a class attribute string can put in the DOM: as JSX reads it,
 * then as HTML does, each once.
 *
 * @param raw The attribute string as written.
 * @returns The texts.
 * @throws CsszyxNativeUnavailableError when the platform package is missing or predates it.
 */
export function classAttributeReadings(raw: string): string[];

/**
 * The mangle map's checksum, from the map's own entries. Two lists rather
 * than the object: reading an object's keys natively walks its prototype too.
 *
 * @param originals The original class names.
 * @param mangled Their mangled names, in the same order.
 * @returns The checksum the browser recomputes.
 * @throws CsszyxNativeUnavailableError when the platform package is missing or predates it.
 */
export function computeMangleChecksum(originals: string[], mangled: string[]): string;

/**
 * Reads the global custom-property usages csszyx does not rewrite.
 *
 * @param files Modules to read.
 * @param query Which custom properties to report; every one when absent.
 * @returns One list per module, in input order.
 * @throws CsszyxNativeUnavailableError when the platform package is missing or predates the scan.
 */
export function scanGlobalVarUsages(
    files: NativeTransformFile[],
    query?: NativeGlobalVarUsageQuery,
): NativeGlobalVarUsage[][];
