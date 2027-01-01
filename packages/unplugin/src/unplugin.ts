import * as fs from 'node:fs';
import { createRequire } from 'node:module';
import * as path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import {
    type CssVariableMangleValue,
    diagnosticPath,
    HTML_CLASS_SPACE,
    type SourceTransformResult,
    type SzDiagnosticArgs,
    type TokenData,
    type TransformSourceCodeOptions,
} from '@csszyx/compiler';
import {
    classNameEncoder,
    computeMangleChecksum,
    ensureRustTransformAvailable,
    htmlClassNames,
    isRustTransformAvailable,
    isWasmTransformAvailable,
    type MangleEngineOptions,
} from '@csszyx/compiler/engine';
import type { CsszyxError } from '@csszyx/compiler/errors';
import {
    compareStrings,
    diagnosticFileOf,
    type ParserMode,
    resolveParserMode,
    sortStrings,
    transformRustBatchUnrendered,
    transformRustUnrendered,
    transformWasmUnrendered,
} from '@csszyx/compiler/internal';
import { withPosixSeparators } from '@csszyx/compiler/posix-path';
import type {
    TemplateClassNames,
    TemplateClassReading,
    TemplatePreprocess,
} from '@csszyx/compiler/template';
import { getNativePackageName } from '@csszyx/core/native';
import {
    createGitignoreQuery,
    createWalkRootRelative,
    DEPENDENCY_OUTPUT_DIRS,
    fileMayContainSafelistableSz,
    filesNamedBySources,
    GENERATED_REPORT_DIRS,
    loadContentScanner,
    moduleMayHoldSz,
    SOURCE_MODULE_EXTENSIONS,
    stripCssBlockComments,
    walkProject,
} from '@csszyx/tailwind-oracle';
import { escapeSingleQuotedString } from '@csszyx/tailwind-oracle/string-escape';
import {
    CSSZYX_GLOBAL_ALIAS_PREFIX,
    DEFAULT_BUILD_CONFIG,
    DEFAULT_IMPORTED_STATIC_SZ,
    type GlobalVarMangleConfig,
    type PartialCsszyxConfig,
    validateGlobalVarMangleConfig,
} from '@csszyx/types';
import type { Plugin as EsbuildPlugin, PluginBuild } from 'esbuild';
import type { InputPluginOption } from 'rollup';
import { createUnplugin, type UnpluginInstance, type WebpackPluginInstance } from 'unplugin';
import type { EnvironmentModuleNode, FSWatcher, PluginOption, ViteDevServer } from 'vite';
import type { Compilation as WebpackCompilation, Compiler as WebpackCompiler } from 'webpack';
import { atomicWriteFileSync } from './atomic-write.js';
import {
    collectAuthoredClassNames,
    collectClassExpressionNames,
    collectMergeCallClassNames,
} from './authored-class-scanner.js';
import { collectUnmarkedNames, inlineClassMarks } from './class-mark-inline.js';
import {
    classNameAuthorConflictMessage,
    findClassNameAuthorConflicts,
} from './class-name-authors.js';
import { findUnknownConfigKeys, unknownConfigKeysMessage } from './config-keys.js';
import { sha256Of } from './content-digest.js';
import {
    type CrossModuleForwardIndex,
    importedSpecifiersIn,
    mayExportSzvFactories,
    recordModuleLinksOf,
    recordSzObjectProvider,
    refreshModuleLinksOf,
    resolveCrossModuleStaticsFor,
    resolveProviderPath,
    resolveProviderPathWith,
    type SzvCrossModuleRegistry,
    specifierBases,
} from './cross-module-registry.js';
import {
    type ClassAttributeSelector,
    classAttributeSelectorKey,
    mangleCSSSync,
} from './css-mangler.js';
import { csszyxConfigFileNameFor } from './csszyx-config-file.js';
import {
    type DeadClassSite,
    findDeadSzClasses,
    reportDeadSzClasses,
    szClassSites,
} from './dead-class.js';
import { createCapFlush, createDiagnosticLimiter } from './diagnostic-limiter.js';
import { diagnosticError, diagnosticMessage } from './diagnostic-message.js';
import {
    createDiagnosticPolicy,
    type DiagnosticPolicy,
    diagnosticConfigProblemsMessage,
} from './diagnostic-policy.js';
import {
    type DiagnosticPolicyInput,
    diagnosticPolicyInputs,
    diagnosticPolicyInputsCurrent,
    diagnosticPolicyWatchFiles,
} from './diagnostic-policy-inputs.js';
import { insertAfterUseDirective } from './directive-prologue.js';
import { expandFilePatterns, matchesAnyPattern } from './file-patterns.js';
import {
    createGlobalVarAliasValidationOptions,
    type GlobalVarAliasValidationResult,
    type GlobalVarCodeSource,
    type GlobalVarCssAssetSource,
    resolveGlobalVarScanCacheDir,
    rewriteGlobalVarCssAliases,
    validateGlobalVarAliasInputs,
} from './global-var-scanner.js';
import {
    buildRecoveryManifest,
    createHydrationMangleMap,
    transformIndexHtml as injectHydrationData,
    injectRecoveryManifest,
    safeJsonForScriptTag,
} from './html-transformer.js';
import { importedStaticSzConflictMessage, projectImportedStaticSz } from './imported-static-sz.js';
import {
    escapeForDoubleQuotedString,
    escapeJsonForInlineScript,
    escapeJsonForStringLiteral,
} from './inline-script-escape.js';
import {
    mayImportStylesheet,
    type ScannedSource,
    stylesheetsImportedBy,
} from './js-stylesheet-imports.js';
import { keptSessionMessage } from './kept-session-message.js';
import { createLazyAggregate, type LazyAggregate } from './lazy-aggregate.js';
import {
    needsRuntimeMangleRegistration,
    removedInjectChecksumMessage,
    removedMangleMapDeliveryMessage,
} from './mangle-delivery.js';
import {
    compileManglePreserve,
    mangleExcludeNeverTokenEntries,
    mangleExcludeNeverTokenMessage,
    manglePreserveNoMatchMessage,
    utilityStart,
} from './mangle-preserve.js';
import {
    applyMangleRuntimeEntry,
    ensureMangleRuntimeFile,
    ensureUnservedRuntimeFile,
} from './mangle-runtime-file.js';
import {
    computeMangleSizeVerdict,
    createMangleSizeAccount,
    type MangleSizeAccount,
    mangleSizeMessage,
    recordCodePair,
    recordCssPair,
    resetMangleSizeAccount,
} from './mangle-size-report.js';
import {
    helperSpecifier,
    registerRuntimeClassPrefix,
    runtimeHelperGroupsFromUsage,
} from './next-runtime-injection.js';
import { projectRelative as relativeToRoot, samePath } from './path-case.js';
import { moduleIdPath } from './path-normalization.js';
import { isReadableProviderFile } from './provider-file.js';
import {
    assertNoRSCBoundaryViolation,
    assertNoRSCGraphViolation,
    createRSCModuleRecord,
    deleteRSCModuleRecord,
    isRSCServerModule,
    type RSCModuleRecord,
} from './rsc-boundary.js';
import { assertRuntimeMatchesPlugin } from './runtime-version.js';
import { renderSafelistFile } from './safelist-format.js';
import {
    appendTailwindSourceDirective,
    computeSafelistRelPath,
    cssImportsTailwind,
    findLegacySourceDirective,
    legacySourceError,
    removeLegacySafelists,
    SAFELIST_FILE,
} from './safelist-source.js';

export {
    appendTailwindSourceDirective,
    computeSafelistRelPath,
    cssImportsTailwind,
    SAFELIST_FILE,
} from './safelist-source.js';

import {
    type MergeAuditFinding,
    type MergeAuditKind,
    mergeFindingsOf,
    mergeRemovalLine,
    mergeRemovalSummaryMessage,
} from './merge-audit.js';
import { loadsCsszyxRuntime, writeMergeRegistrationModule } from './merge-registration.js';
import {
    createMergeSignatureTable,
    ENGINE_MERGE_TABLE_FORMAT,
    MERGE_TABLE_FORMAT,
    type MergeSignature,
    type MergeSignatureTable,
    mergeGroupsOf,
    mergeOverridesOf,
    mergeRemovesFrom,
    overrideRemovesFrom,
    removedByMerge,
    removedByOverride,
} from './merge-signature.js';
import { isMonorepoPackage } from './monorepo.js';
import { recordStylesheetFacts } from './next-stylesheet-facts.js';
import { collectRuntimeStaticClasses } from './next-transform-metadata.js';
import {
    missingTailwindStylesheetError,
    openProjectStyleModel,
    originWarning,
    type ProjectStyleModel,
    realPath,
    rootStylesheetNames,
    styleModelError,
    styleModelWarning,
    unresolvedImportWarning,
} from './project-style-model.js';
import { MARKUP_EXTENSIONS, SourceHookRegistry, type SourceText } from './source-hooks.js';
import { collectSpecifierAliases, parseJsonc, type SpecifierAlias } from './specifier-aliases.js';
import { readStableTextFileSnapshotSync } from './stable-file-snapshot.js';
import { loadCurrentDiagnosticPolicy } from './sync-lane-policy.js';
import { discoverProjectTheme } from './theme-discovery.js';
import {
    ensureThemeGroupsFile,
    sideEffectImport,
    THEME_GROUPS_FILE_MARKER,
} from './theme-groups-file.js';
import {
    hasTokens,
    mergeThemes,
    type ParsedTheme,
    parseThemeBlocks,
    parseUtilityBlocks,
} from './theme-scanner.js';
import {
    DEFAULT_THEME_TYPES,
    holdsGeneratedThemeTypes,
    saveThemeTypes,
    type ThemeTypesInput,
    type ThemeTypesProblem,
} from './theme-type-writer.js';
import {
    createTransformCacheKey,
    evictMemoryCacheToBudget,
    evictOldTransformCacheEntries,
    readTransformCache,
    resolveTransformCacheDir,
    type ScalarFields,
    scalarFieldsOf,
    type TransformCacheKey,
    type TransformCacheKeyInput,
    writeTransformCache,
} from './transform-cache.js';
import {
    channelOfLevel,
    codedWarning,
    errorsNotStoppedMessage,
    hasFindings,
    type QuietMode,
    resolveQuietMode,
    routeTransformDiagnostics,
    shouldHoldAdvisories,
    suppressedAdvisoryMessage,
} from './transform-diagnostics.js';
import {
    reportUnderscoreSpaces,
    type UnderscoreSite,
    underscoreFactsOf,
    underscoreSpaceFindings,
} from './underscore-space.js';
import { unservedAuthoredClasses } from './unserved-classes.js';
import { withoutUrlFragment } from './url-fragment.js';
import {
    createVariantTableModule,
    disputedVariantTableWarning,
    droppedVariantWarning,
    importVariantTableFile,
    importVariantTableModule,
    loadsCsszyxDynamic,
    projectVariantNames,
    registerSpecifier,
    unresolvedDynamicWarning,
    variantTableWriteWarning,
    writeVariantTableFile,
} from './variant-table-file.js';
import {
    CENSUS_PLACEHOLDER,
    CHECKSUM_PLACEHOLDER,
    createChecksumModule,
    createMangleMapModule,
    createMangleRuntimeModule,
    createThemeGroupsModule,
    createUnservedRuntimeModule,
    isVirtualModule,
    MANGLE_MAP_PLACEHOLDER,
    MANGLE_RUNTIME_VIRTUAL_ID,
    MERGE_SIGNATURES_PLACEHOLDER,
    MERGE_TABLE_UPDATE_EVENT,
    RESOLVED_MANGLE_RUNTIME_VIRTUAL_ID,
    RESOLVED_THEME_GROUPS_VIRTUAL_ID,
    RESOLVED_UNSERVED_VIRTUAL_ID,
    RESOLVED_VARIANT_TABLE_VIRTUAL_ID,
    RESOLVED_VIRTUAL_CHECKSUM_ID,
    RESOLVED_VIRTUAL_MODULE_ID,
    resolveVirtualModule,
    serializeMergeSignatures,
    THEME_GROUPS_VIRTUAL_ID,
    type ThemeGroupTokens,
    UNSERVED_PLACEHOLDER,
    UNSERVED_VIRTUAL_ID,
    VAR_MANGLE_MAP_PLACEHOLDER,
} from './virtual-modules.js';
import {
    hasViteResolver,
    type StylesheetImportCandidates,
    settledRead,
    type ViteStylesheetResolver,
    viteStylesheetResolver,
} from './vite-stylesheet-candidates.js';
import { csszyxCacheDependencies, csszyxCacheVersion } from './webpack-cache-dependencies.js';

// The diagnostic gates moved to their own module so the Next Turbopack loader
// shares them; they stay importable from here.
export {
    type QuietMode,
    resolveQuietMode,
    shouldHoldAdvisories,
    suppressedAdvisoryMessage,
} from './transform-diagnostics.js';

/**
 * Plugin state for mangle map management.
 */
interface PluginState {
    /**
     * Every class csszyx wants Tailwind to generate CSS for — sz-generated
     * classes plus raw author `className` values seen during the fallback scan.
     * Drives the `@source` safelist; NOT the mangle map.
     */
    classes: Set<string>;
    /**
     * Merged @theme scan result — the ONLY consumer is the theme-groups virtual
     * module, so this is a merge-correctness input, not a typing one.
     */
    parsedTheme: import('./theme-scanner.js').ParsedTheme | null;
    /**
     * Tokens from the files `build.scanCss` lists, kept apart from the
     * project-wide discovery so a token deleted from either source disappears
     * from the merged result instead of lingering across a re-scan.
     */
    scanCssTheme: import('./theme-scanner.js').ParsedTheme | null;
    /**
     * CSS files the project-wide @theme scan found tokens in. Dev HMR re-scans
     * when one of these — or any other .css file — changes, mirroring the
     * explicit scanCss reload path.
     */
    autoThemeCssFiles: string[];
    /**
     * True once any processed CSS file was seen importing `tailwindcss`. Used to
     * warn at build end when csszyx generated classes but nothing makes Tailwind
     * emit their CSS (no entry → the classes resolve to no styles, silently).
     */
    sawTailwindEntry: boolean;
    /**
     * Absolute paths of every CSS file seen importing `tailwindcss`, without
     * their query. These are the modules whose generated CSS changes when the
     * safelist does, which is what lets a dev server hot-update instead of
     * reloading — see the `hotUpdate` safelist branch.
     */
    tailwindEntryFiles: Set<string>;
    /**
     * True once ANY CSS file passed through the transform hook. The missing-entry
     * warning only fires when csszyx actually observed the CSS pipeline but found
     * no `tailwindcss` entry — otherwise it false-positives in setups where CSS is
     * handled outside this hook or not yet processed at build end (`astro check`,
     * an early Astro build phase), where the build in fact emits valid CSS.
     */
    sawAnyCss: boolean;
    /** Guards the missing-Tailwind-entry warning so it fires at most once. */
    tailwindWarningEmitted: boolean;
    /** Whether this build said it stripped `szRecover="dev-only"` tokens. */
    recoveryStripWarned: boolean;
    /** Whether a Tailwind entry scoped content detection (source()/@source not). */
    tailwindEntryScoped: boolean;
    /** Guards the unscoped-monorepo warning so it fires at most once. */
    contentScopeWarningEmitted: boolean;
    /** Memoized `isMonorepoPackage(rootDir)` result; `undefined` until computed. */
    inMonorepo?: boolean;
    /**
     * Classes csszyx generated by lowering `sz` props. Final map eligibility
     * subtracts authoredClasses because a class can be both generated and used
     * by a raw selector consumer.
     */
    ownedClasses: Set<string>;
    /**
     * Owned classes that a mangle map WOULD carry: `ownedClasses` minus the
     * authored ones and minus `manglePreserve`. Recorded whether or not
     * mangling runs, because the bundle manifest lists them either way and used
     * to read them off the map's keys — which is why the map had to be
     * allocated on a build that never mangles.
     */
    mangleEligible: string[];
    /**
     * Classes written through author-facing class/className attributes. Any
     * overlap with ownedClasses must keep its original name because bundled
     * helper calls may not preserve enough context for safe string rewriting.
     */
    authoredClasses: Set<string>;
    /** Unresolvable-spread warnings surfaced to the build log in every mode. */
    spreadWarnings: Set<string>;
    /**
     * Advisory sz fallbacks this build declined to list.
     *
     * Counted so the build can say the list is partial. Printing nothing is not
     * the same as printing "nothing happened", and a log that names five
     * fallbacks while holding three back reads as a total.
     */
    suppressedAdvisories: number;
    /**
     * Workspace-package files under `/packages/` that use csszyx but were
     * skipped by the hard-ignore (not under any `compileSources` dir). Surfaced at
     * build end so the silent no-op (skipped `sz` → no CSS) becomes visible.
     */
    skippedSzFiles: Set<string>;
    /**
     * The subset of {@link skippedSzFiles} that may export szv factories.
     *
     * Skipping one of these does more than lose a file's own CSS: it keeps the
     * module out of the cross-module registry, so every importer — compiled or
     * not — silently falls back to the runtime path. That is dropped csszyx
     * output rather than a usage nudge, so its presence promotes the warning
     * out of dev-only.
     */
    skippedSzvExportFiles: Set<string>;
    /** Guards the skipped-sz-files warning so it fires at most once. */
    skipWarningEmitted: boolean;
    /**
     * Modules with `sz` the bundler lowered that `.gitignore` covers and no
     * stylesheet names with `@source`, so the safelist scan never read them
     * (ADR 0033). Named once, at the build's end: `gitignored-sz`.
     */
    gitignoredSzFiles: Set<string>;
    /**
     * Set once the safelist class set hits {@link MAX_SAFELIST_CLASSES} and extra
     * classes are dropped — bounds memory/output growth from pathological input.
     */
    classesCapped: boolean;
    mangleMap: Record<string, string>;
    /** CSS variable mangle entries per file; `varMangleMap` is merged from them on read. */
    varMangleEntriesByFile: LazyAggregate<
        Array<[string, string]>,
        Record<string, CssVariableMangleValue>
    >;
    readonly varMangleMap: Record<string, CssVariableMangleValue>;
    /** CSS variable hoisting metrics per file; `cssVarMetrics` is totalled from them on read. */
    cssVarMetricsByFile: LazyAggregate<CSSVariableMetrics, CSSVariableMetrics>;
    readonly cssVarMetrics: CSSVariableMetrics;
    checksum: string;
    finalized: boolean;
    rootDir: string;
    /**
     * Recovery tokens collected from szRecover JSX attributes across all
     * transformed files. Aggregated by the `transform` hook (compiler emits
     * the data-sz-recovery-token attribute and returns the per-file map),
     * then serialised into the manifest script tag injected into SSR HTML.
     */
    recoveryTokens: Map<string, TokenData>;
    /** RSC graph records collected from transformed TS/JS modules. */
    rscModules: Map<string, RSCModuleRecord>;
    /** Source files observed by the transform hook for global-var diagnostics. */
    globalVarSourceFilesByFile: Map<string, string>;
    /** Last validated global-var alias result for the current output hook. */
    globalVarValidationResult: GlobalVarAliasValidationResult | null;
}

/** CSS variable mangling and hoisting metrics emitted for debugging. */
interface CSSVariableMetrics {
    componentClassUses: number;
    componentStyleDeclarations: number;
    estimatedHoistedDeclarationsSaved: number;
    scopedClassUses: number;
    scopedStyleDeclarations: number;
}

/** Manifest emitted beside final Vite/Webpack assets. */
interface CSSzyxBundleManifest {
    version: string;
    buildId: string;
    classes: string[];
    mangleMap?: Record<string, string>;
    varMangleMap?: Record<string, CssVariableMangleValue>;
    globalVarAliases?: Record<string, string>;
    cssVarMetrics?: CSSVariableMetrics;
}

/** Final Webpack asset processor registered outside adapter callback nesting. */
type WebpackAssetProcessor = (
    assets: WebpackCompilation['assets'],
    compilation: WebpackCompilation,
    compiler: WebpackCompiler,
) => void;

/**
 * Register the Webpack process-assets stage without nesting it inside plugin factories.
 *
 * The pass taps `PROCESS_ASSETS_STAGE_OPTIMIZE` (100), ahead of every
 * minimizer (`OPTIMIZE_SIZE`, 400): it inlines the `__szCss(…)` calls the
 * compiler marked, and a minimizer renames the callee and drops the
 * annotation they are found by. Next puts its own minimizer at 400 ahead of
 * the plugin's, so sharing that stage ran after it (ADR 0034). Content hashes
 * are recomputed later still, at `OPTIMIZE_HASH`.
 *
 * A file can arrive after that stage: html-webpack-plugin generates its page
 * at `OPTIMIZE_INLINE` (700), and other plugins add stylesheets, scripts and
 * manifests later still. `additionalAssets` hands `processLaterAssets` each
 * file name a later stage adds, once; a file renamed by its content hash at
 * `OPTIMIZE_HASH` comes back under its new name, which the processors know
 * by the asset info they set. `finishAssets` runs once every stage has run,
 * so what it reports covers the late files too.
 *
 * @param compiler Webpack compiler instance.
 * @param processAssets Final asset processor.
 * @param processLaterAssets Processor for the files a later stage adds.
 * @param finishAssets Called once the compilation's assets are final.
 */
function registerWebpackAssetProcessor(
    compiler: WebpackCompiler,
    processAssets: WebpackAssetProcessor,
    processLaterAssets: WebpackAssetProcessor,
    finishAssets: (compilation: WebpackCompilation) => void,
): void {
    compiler.hooks.compilation.tap('csszyx:post', compilation => {
        const stage =
            compiler.webpack?.Compilation.PROCESS_ASSETS_STAGE_OPTIMIZE ||
            (compilation.constructor as { PROCESS_ASSETS_STAGE_OPTIMIZE?: number })
                .PROCESS_ASSETS_STAGE_OPTIMIZE;
        compilation.hooks.processAssets.tap(
            {
                name: 'csszyx:post',
                stage: stage || 100,
                additionalAssets: (assets: WebpackCompilation['assets']) =>
                    processLaterAssets(assets, compilation, compiler),
            },
            assets => processAssets(assets, compilation, compiler),
        );
        compilation.hooks.afterProcessAssets.tap('csszyx:post', () => finishAssets(compilation));
    });
}

/**
 * The asset-info key csszyx sets on each file it has read: a file renamed by
 * its content hash keeps its info, so it is not read a second time, where a
 * stylesheet's tokens would read as classes some other CSS styles.
 */
const REWRITTEN_ASSET = 'csszyxRewritten';

/** Source file queued by the prescan walker. */
interface PrescanSourceFile {
    /** Absolute source path. */
    filePath: string;
    /** Source contents. */
    content: string;
}

/** A template queued by the prescan walker for its framework's adapter. */
interface PrescanTemplateFile extends PrescanSourceFile {
    /** The framework whose adapter reads and lowers it. */
    framework: TemplateFramework;
    /** Whether its text may hold `sz`, which the adapter lowers. */
    sz: boolean;
}

/** Prescan source file plus transform result. */
interface PrescanTransformResult {
    /** Absolute source path. */
    filePath: string;
    /** Compiler result for the file. */
    result: SourceTransformResult;
}

/** A merge the prescan asked for, run once every file's hooks are read. */
interface HeldMerge {
    source: string;
    effectiveFilename: string;
    compilerOptions: TransformSourceCodeOptions;
    first: SourceTransformResult;
}

/** One Rust prescan input not satisfied by the transform cache. */
interface RustPrescanMiss {
    filePath: string;
    effectiveFilename: string;
    content: string;
    cacheInput: TransformCacheKeyInput;
    cacheKey: TransformCacheKey | null;
}

// Mangle placeholders (injected during transform, replaced in
// processAssets/generateBundle) live in virtual-modules.ts so the
// mangle-runtime virtual module can embed the same markers.
const UNKNOWN_PACKAGE_VERSION = '0.0.0';
const TRANSFORM_CACHE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const TRANSFORM_CACHE_MAX_ENTRIES = 10_000;
/**
 * How long a dev server waits after an event on the config, or a module it
 * imports, for the next one of the same save: an atomic save is a delete and
 * a create a few milliseconds apart.
 */
const CONFIG_EDIT_SETTLE_MS = 50;
const TRANSFORM_MEMORY_CACHE_MAX_ENTRIES = 1_000;
// Entry count alone is not a memory bound: each entry retains the FULL
// transformed code string, so 1000 large generated files could hold ~hundreds
// of MB in a long-lived dev server. Cap the total retained code size too
// (~32M chars ≈ 64MB of JS string memory) and evict oldest-first past either
// limit.
const TRANSFORM_MEMORY_CACHE_MAX_CODE_CHARS = 32_000_000;
// Upper bound on the safelist class set. Far above any real project (a large app
// emits a few thousand unique utilities); the cap only trips on pathological /
// hostile input — e.g. unbounded unique arbitrary values — and bounds the memory
// and generated-file growth those would otherwise cause.
const MAX_SAFELIST_CLASSES = 100_000;
const DEFAULT_VAR_MANGLE_MAP_MAX_BYTES = 100 * 1024;
const GLOBAL_VAR_ALIAS_MAP_OWNER = '\0csszyx:global-var-aliases';

/** Byte span of an opening tag `<name …>` inside a source string. */
interface OpeningTagSpan {
    /** Index of the `<`. */
    readonly start: number;
    /** Index of the `>`. */
    readonly close: number;
}

/**
 * Locate the FIRST `<tag …>` opening (case-insensitive), or null when absent.
 * Linear indexOf scan replacing `/<tag([^>]*)>/i`, whose `[^>]*` re-scanned
 * from each `<tag` position when no `>` followed.
 *
 * @param source - Source to scan.
 * @param tag - Lowercase tag name.
 * @returns The `<`…`>` span, or null when the tag is absent.
 */
function findOpeningTag(source: string, tag: string): OpeningTagSpan | null {
    const lower = source.toLowerCase();
    const marker = `<${tag}`;
    let from = 0;
    for (;;) {
        const start = lower.indexOf(marker, from);
        if (start === -1) {
            return null;
        }
        // The char after `<tag` must end the tag name so `<body` does not match
        // `<bodyguard` — the regex `<body[^>]*>` required a `>` or attribute
        // char (whitespace/`/`) next, never a name character.
        const after = source[start + marker.length];
        if (after === undefined || after === '>' || after === '/' || /\s/.test(after)) {
            const close = source.indexOf('>', start + marker.length);
            if (close !== -1) {
                return { start, close };
            }
            return null;
        }
        from = start + marker.length;
    }
}

const _warnedClassNameAuthors = new Set<string>();
// One unwritable directory is one problem, and a dev server retries the write
// on every edit. Keyed by path so a project with a custom output file still
// hears about each one.
const _warnedSafelistWriteFailures = new Set<string>();
let _hasWarnedTsConfig = false;
/** The `build.themeTypes` files already reported, so an edit of the theme does not repeat it. */
const _warnedThemeTypes = new Set<string>();
let _hasWarnedTransformCacheVersion = false;
let _hasWarnedNativeFallback = false;
// Keyed by resolved parser mode, not a single boolean: one process can hold
// several plugin instances (client + SSR configs, or a tool that loads the
// config twice), and when the first instance resolved a different mode the log
// used to claim an engine the real build never used — which cost a field user
// an investigation. Each distinct mode announces itself once.
const _loggedActiveParsers = new Set<string>();
const requireFromHere: NodeJS.Require = createRequire(import.meta.url);

/** What the plugin calls of a loaded template adapter. */
interface TemplateAdapter {
    /** Lowers the file's `sz`. */
    preprocess: TemplatePreprocess;
    /** Reads the class names the file's text puts in the DOM. */
    templateClassNames: TemplateClassNames;
}

/**
 * Load a template adapter module and take what the plugin calls of it.
 *
 * @param adapter - The module, once imported.
 * @returns Its `preprocess` and `templateClassNames`.
 */
async function adapterOf(adapter: Promise<TemplateAdapter>): Promise<TemplateAdapter> {
    const { preprocess, templateClassNames } = await adapter;
    return { preprocess, templateClassNames };
}

/**
 * A template's classes as its framework reads them, or null when that
 * read fails, its framework not installed being the usual reason.
 *
 * @param adapter - The template's adapter.
 * @param text - The template's text.
 * @returns The reading, or null.
 */
function readWithFramework(adapter: TemplateAdapter, text: string): TemplateClassReading | null {
    try {
        return adapter.templateClassNames(text);
    } catch {
        return null;
    }
}

/**
 * The template adapters, by framework: the extension of the files each lowers
 * and how to load it. A new adapter is one entry here, and the `satisfies`
 * below checks it against the kit's {@link TemplatePreprocess} and
 * {@link TemplateClassNames}.
 * Nothing in this table is imported until a build meets a file of that
 * extension, so each row repeats the extension its adapter exports;
 * {@link templateAdapterExtensions} lets a test hold the two equal.
 */
const TEMPLATE_ADAPTERS = {
    vue: { extension: '.vue', load: () => adapterOf(import('@csszyx/vue-adapter')) },
    svelte: { extension: '.svelte', load: () => adapterOf(import('@csszyx/svelte-adapter')) },
} as const satisfies Record<string, { extension: string; load: () => Promise<TemplateAdapter> }>;

/** A framework whose templates an adapter lowers. */
type TemplateFramework = keyof typeof TEMPLATE_ADAPTERS;

/**
 * The extension the plugin routes to each framework's adapter.
 *
 * @internal Read by a test against each adapter's own `extension`; the
 *   package index does not re-export it.
 * @returns Framework to extension.
 */
export function templateAdapterExtensions(): Record<string, string> {
    return Object.fromEntries(
        Object.entries(TEMPLATE_ADAPTERS).map(([framework, adapter]) => [
            framework,
            adapter.extension,
        ]),
    );
}

/** How the template lane hands a file's diagnostics to the bundler. */
type TemplateReport = typeof import('@csszyx/compiler/template').reportTemplateSzDiagnostics;

/**
 * Each adapter, once loaded, and the kit's reporter, which loads with the
 * first adapter: a build with no template file loads neither, and a build of
 * one framework never loads another's adapter.
 */
const templateAdapters: Partial<Record<TemplateFramework, TemplateAdapter>> = {};
let reportTemplateSzDiagnostics: TemplateReport | undefined;

/**
 * The framework whose adapter lowers a module, if any.
 *
 * @param id - Bundler module identifier.
 * @returns The framework, or null for a module the compiler lowers.
 */
function templateFrameworkOf(id: string): TemplateFramework | null {
    for (const [framework, adapter] of Object.entries(TEMPLATE_ADAPTERS)) {
        if (id.endsWith(adapter.extension)) return framework as TemplateFramework;
    }
    return null;
}

/**
 * Each framework's load while it runs: the files that arrive before the first
 * load ends wait on it instead of starting their own.
 */
const templateAdapterLoads: Partial<Record<TemplateFramework, Promise<void>>> = {};

/**
 * Loads a framework's adapter and the kit's reporter, once each. A load that
 * fails is forgotten, so the next file of that framework tries again.
 *
 * @param framework - The framework.
 * @returns When both are loaded.
 */
function loadTemplateAdapter(framework: TemplateFramework): Promise<void> {
    templateAdapterLoads[framework] ??= Promise.all([
        templateAdapters[framework] ?? TEMPLATE_ADAPTERS[framework].load(),
        reportTemplateSzDiagnostics ?? loadTemplateReport(),
    ]).then(
        ([adapter, report]) => {
            templateAdapters[framework] = adapter;
            reportTemplateSzDiagnostics = report;
        },
        (error: unknown) => {
            delete templateAdapterLoads[framework];
            throw error;
        },
    );
    return templateAdapterLoads[framework];
}

/**
 * The kit's reporter, from `@csszyx/compiler/template`.
 *
 * @returns The reporter.
 */
async function loadTemplateReport(): Promise<TemplateReport> {
    return (await import('@csszyx/compiler/template')).reportTemplateSzDiagnostics;
}

const PLUGIN_VERSION = findPackageVersionFromFile(
    fileURLToPath(import.meta.url),
    UNKNOWN_PACKAGE_VERSION,
);
const COMPILER_VERSION = findPackageVersionFromModule('@csszyx/compiler', UNKNOWN_PACKAGE_VERSION);

let cachedNativeCacheIdentity: string | null = null;

/**
 * Identity of the installed native engine binary for transform-cache keys.
 *
 * Rust-mode output depends on the `.node` binary, and its package version is
 * not enough: rebuilding the same version from changed sources (workspace
 * development) previously kept serving stale cached transforms. Combine the
 * native package version with the resolved binary's mtime and size so an
 * engine rebuild invalidates the cache; a re-install can only cause an extra
 * miss, never a stale hit.
 *
 * @returns A stable identity string, or a sentinel when unresolvable.
 */
export function resolveNativeCacheIdentity(): string {
    if (cachedNativeCacheIdentity !== null) {
        return cachedNativeCacheIdentity;
    }
    try {
        const packageName = getNativePackageName();
        if (!packageName) {
            cachedNativeCacheIdentity = 'unavailable';
            return cachedNativeCacheIdentity;
        }
        const version = (requireFromHere(`${packageName}/package.json`) as { version?: string })
            .version;
        const binaryPath = requireFromHere.resolve(packageName);
        const stats = fs.statSync(binaryPath);
        cachedNativeCacheIdentity = `${packageName}@${version ?? '0'}:${Math.floor(
            stats.mtimeMs,
        )}:${stats.size}`;
    } catch {
        cachedNativeCacheIdentity = 'unresolved';
    }
    return cachedNativeCacheIdentity;
}
const BENCH_TRACE_ENABLED = process.env.CSSZYX_BENCH_TRACE === '1';
const BENCH_TRACE_FILE = process.env.CSSZYX_BENCH_TRACE_FILE;

/**
 * Whether the discovered class set contains at least one real Tailwind
 * candidate worth injecting an `@source` for — at least two characters and
 * starting with a letter, which excludes pure mangled symbols.
 *
 * @param classes - the discovered class set.
 * @returns true if any class is an injectable candidate.
 */
export function hasInjectableTailwindCandidate(classes: Iterable<string>): boolean {
    for (const c of classes) {
        if (c.length >= 2 && /^[a-z]/.test(c)) {
            return true;
        }
    }
    return false;
}

/**
 * Whether to warn that csszyx generated classes Tailwind will not emit CSS for.
 * Fires only when csszyx owns at least one generated class AND no processed CSS
 * imported tailwindcss — i.e. nothing makes Tailwind scan the generated classes.
 *
 * @param ownedClassCount - number of csszyx-generated classes this build produced.
 * @param sawTailwindEntry - whether any processed CSS imported tailwindcss.
 * @param sawAnyCss - whether ANY CSS file passed through the transform hook. When
 *   false, csszyx never observed the CSS pipeline (e.g. `astro check`, an early
 *   Astro build phase, or CSS handled outside this hook) and cannot conclude the
 *   entry is missing — so it stays silent rather than false-positive on a build
 *   that does emit valid CSS.
 * @returns true when the missing-entry warning should fire.
 */
export function shouldWarnMissingTailwindEntry(
    ownedClassCount: number,
    sawTailwindEntry: boolean,
    sawAnyCss: boolean,
): boolean {
    return ownedClassCount > 0 && sawAnyCss && !sawTailwindEntry;
}

/**
 * The missing-Tailwind-entry warning: the registry's `tailwind-stylesheet-absent`.
 *
 * @param ownedClassCount - number of csszyx-generated classes this build produced.
 * @returns the warning string.
 */
export function missingTailwindEntryMessage(ownedClassCount: number): string {
    return diagnosticMessage('tailwind-stylesheet-absent', { count: ownedClassCount });
}

/**
 * Hazards that make production mangling unsafe in a hybrid build (a separate
 * Tailwind plugin owns the utility CSS and/or hand-written CSS uses literal class
 * names). Computed from data `mangleCSSSync` already returns across every CSS
 * asset, so it is free to surface.
 */
export interface MangleHybridHazards {
    /**
     * Mangled tokens that ALSO appear as a class name in non-csszyx CSS. The
     * short token (e.g. `y` for `w-full`) then matches external `.y` elements and
     * cross-contaminates their styles — the core hybrid-mangle failure.
     */
    collisions: string[];
    /**
     * Map sources csszyx mangled but whose class never appeared in any emitted
     * CSS (e.g. a utility Tailwind never generated, or a malformed key). Their
     * DOM class is rewritten to a token with no rule → the element loses styling.
     */
    orphans: string[];
    /**
     * Attribute selectors on `class` whose match depends on a name the map
     * renamed. `[class*="bg-tag"]` matched `bg-tag-blue-bg` by text; after
     * the rename the element carries `y4`, the rule stops applying, and
     * nothing in the build says so — the CSS is intact and the page renders.
     * Absent when the caller has no selector census.
     */
    selectorMatches?: MangleSelectorHazard[];
}

/** One attribute selector the mangle map breaks or newly satisfies. */
export interface MangleSelectorHazard {
    /** The selector as written: `[class*="bg-tag"]`, with ` i` when case-insensitive. */
    selector: string;
    /** The attribute value the selector compares against, unescaped. */
    value: string;
    /** Map keys the selector was matching by name, sorted; renamed, so it no longer does. */
    renamed: string[];
    /** Tokens the selector would start matching that no class name did before, sorted. */
    matchedTokens: string[];
}

/** A test one class name either passes or fails. */
type NamePredicate = (name: string) => boolean;

/**
 * Lower-case the ASCII letters only, as the `i` flag on an attribute
 * selector is defined to.
 *
 * @param text - Any string.
 * @returns The string with `A`–`Z` folded.
 */
function asciiLower(text: string): string {
    return text.replace(/[A-Z]/g, letter => letter.toLowerCase());
}

/**
 * The per-class tests an attribute selector implies, per Selectors Level 4.
 *
 * The class attribute is a space-separated list, so a value with spaces
 * spans several classes: for `*=` the first segment must END some class and
 * the last must START the next, with any middle segment a whole class. `~=`
 * is word equality and can match nothing when the value has a space; `|=`
 * is `v` or `v-…`. A selector passes when ANY class satisfies ANY test — an
 * over-approximation, because the build cannot know which class an element
 * carries first, and the answer is a warning rather than a rewrite.
 *
 * @param operator - The attribute operator.
 * @param value - The attribute value, unescaped.
 * @returns The tests; empty when the selector cannot match a class name.
 */
function attributeSelectorPredicates(operator: string, value: string): NamePredicate[] {
    const eq =
        (v: string): NamePredicate =>
        name =>
            name === v;
    const startsWith =
        (v: string): NamePredicate =>
        name =>
            name.startsWith(v);
    const endsWith =
        (v: string): NamePredicate =>
        name =>
            name.endsWith(v);
    const includes =
        (v: string): NamePredicate =>
        name =>
            name.includes(v);
    const dashPrefix =
        (v: string): NamePredicate =>
        name =>
            name === v || name.startsWith(`${v}-`);
    const segments = value.split(/[\t\n\f\r ]+/);
    if (segments.length === 1) {
        switch (operator) {
            case '=':
            case '~=':
                return [eq(value)];
            case '|=':
                return [dashPrefix(value)];
            case '^=':
                return [startsWith(value)];
            case '$=':
                return [endsWith(value)];
            case '*=':
                return [includes(value)];
            default:
                return [];
        }
    }
    if (operator === '~=') return [];
    const first = segments[0] as string;
    const last = segments[segments.length - 1] as string;
    const predicates: NamePredicate[] = [];
    // An empty first or last segment means the value began or ended with a
    // space; that edge constrains nothing about a class name.
    if (first.length > 0) {
        predicates.push(operator === '$=' || operator === '*=' ? endsWith(first) : eq(first));
    }
    // A middle segment is never empty: the split collapses runs of spaces.
    for (const middle of segments.slice(1, -1)) predicates.push(eq(middle));
    if (last.length > 0) {
        if (operator === '^=' || operator === '*=') predicates.push(startsWith(last));
        else if (operator === '|=') predicates.push(dashPrefix(last));
        else predicates.push(eq(last));
    }
    return predicates;
}

/**
 * Render an attribute selector back to its source form for a message.
 *
 * @param selector - The collected selector.
 * @returns `[class<op>"<value>"]`, with ` i` when case-insensitive.
 */
function renderClassAttributeSelector(selector: ClassAttributeSelector): string {
    const flag = selector.insensitive ? ' i' : '';
    return `[class${selector.operator}"${selector.value}"${flag}]`;
}

/**
 * Which map keys and which tokens an attribute selector's match depends on.
 *
 * @param mangleMap - The original→token map.
 * @param selector - One collected selector.
 * @returns The hazard, or null when neither a key nor a token is affected.
 */
function selectorHazardFor(
    mangleMap: Record<string, string>,
    selector: ClassAttributeSelector,
): MangleSelectorHazard | null {
    const value = selector.insensitive ? asciiLower(selector.value) : selector.value;
    const predicates = attributeSelectorPredicates(selector.operator, value);
    if (predicates.length === 0) return null;
    const fold = selector.insensitive ? asciiLower : (name: string): string => name;
    const matches = (name: string): boolean => {
        const folded = fold(name);
        return predicates.some(predicate => predicate(folded));
    };
    const renamed = sortStrings(Object.keys(mangleMap).filter(matches));
    const matchedTokens = sortStrings(Object.values(mangleMap).filter(matches));
    if (renamed.length === 0 && matchedTokens.length === 0) return null;
    return {
        selector: renderClassAttributeSelector(selector),
        value: selector.value,
        renamed,
        matchedTokens,
    };
}

/**
 * Detect hybrid-mangle hazards from the accumulated per-asset mangle results.
 *
 * @param mangleMap - the full original→token map injected into the runtime.
 * @param mangledSources - map keys that were actually found and renamed in some CSS asset.
 * @param externalClasses - class names found in CSS that are NOT in the mangle map (non-csszyx).
 * @param attributeSelectors - every `[class …]` selector the emitted CSS contains.
 * @returns the colliding tokens, orphan sources and selector hazards (each sorted, deduped).
 */
export function collectMangleHybridHazards(
    mangleMap: Record<string, string>,
    mangledSources: ReadonlySet<string>,
    externalClasses: ReadonlySet<string>,
    attributeSelectors: readonly ClassAttributeSelector[] = [],
): MangleHybridHazards {
    const tokenValues = new Set(Object.values(mangleMap));
    const collisions = sortStrings([...tokenValues].filter(token => externalClasses.has(token)));
    const orphans = sortStrings(
        Object.keys(mangleMap).filter(source => !mangledSources.has(source)),
    );
    const hazards = new Map<string, MangleSelectorHazard>();
    for (const selector of attributeSelectors) {
        const hazard = selectorHazardFor(mangleMap, selector);
        if (hazard !== null) hazards.set(hazard.selector, hazard);
    }
    // Byte order, so the message reads the same on every machine.
    const selectorMatches = sortStrings([...hazards.keys()]).map(
        key => hazards.get(key) as MangleSelectorHazard,
    );
    return { collisions, orphans, selectorMatches };
}

/** Built from its code point: see {@link quoteForConfig}. */
const SINGLE_QUOTE = String.fromCodePoint(39);

/**
 * Quote a class name as a single-quoted JavaScript string for a config file.
 *
 * The quote is a character constant rather than a literal on purpose. The
 * repository's warning-docs scanner pairs quote characters across a source
 * file and cannot tell that a quote inside a regex or a template expression
 * is data; one literal quote here desynchronised every message after it and
 * the reference page lost five anchors at once.
 *
 * @param entry - A class name or prefix.
 * @returns The entry between single quotes, escaped as every generated string is.
 */
function quoteForConfig(entry: string): string {
    return SINGLE_QUOTE + escapeSingleQuotedString(entry) + SINGLE_QUOTE;
}

/**
 * The `manglePreserve` entry that keeps every class one selector renamed.
 *
 * A prefix entry when every class starts with the selector's value (the
 * substring case, which is what field reports look like); the exact names
 * otherwise. Quoted for pasting into a config file.
 *
 * @param hazard - One selector hazard with at least one renamed class.
 * @returns The entries, quoted.
 */
function preserveEntriesFor(hazard: MangleSelectorHazard): string[] {
    const quote = quoteForConfig;
    const { value } = hazard;
    // A variant prefix is not part of the answer: `manglePreserve` matches a
    // pattern against the class AND against its utility, so `bg-tag*` already
    // keeps `dark:bg-tag-blue-bg`. Comparing whole names instead enumerated
    // every class in the group the moment one of them carried a variant, and
    // recommended work the prefix form had already done.
    const utilities = hazard.renamed.map(name => name.slice(utilityStart(name)));
    if (utilities.every(name => name === value)) return [quote(value)];
    if (utilities.every(name => name.startsWith(value))) return [quote(`${value}*`)];
    return hazard.renamed.map(quote);
}

/** Classes a hazard record names; the count covers the rest. */
const HAZARD_NAME_SAMPLE = 8;

/** Selectors a hazard record names; the count covers the rest. */
const HAZARD_SELECTOR_SAMPLE = 3;

/**
 * A selector hazard as a record names it: the selector and the first classes
 * or tokens it matches.
 *
 * @param hazard - The selector hazard.
 * @param names - The classes it stops matching, or the tokens it starts to.
 * @returns `selector → a, b`.
 */
function selectorSample(hazard: MangleSelectorHazard, names: readonly string[]): string {
    return `${hazard.selector} → ${names.slice(0, 4).join(', ')}`;
}

/**
 * The hybrid-mangle hazard warnings: one `mangle-hybrid-hazard` record per
 * kind found, each with its own fix, in the order collision, orphan, renamed
 * selector, matched selector.
 *
 * @param hazards - the detected collisions, orphans and selector matches.
 * @returns the records; none when every list is empty.
 */
export function mangleHybridHazardMessage(hazards: MangleHybridHazards): string[] {
    const { collisions, orphans, selectorMatches = [] } = hazards;
    const broken = selectorMatches.filter(hazard => hazard.renamed.length > 0);
    const newlyMatched = selectorMatches.filter(hazard => hazard.matchedTokens.length > 0);
    const records: SzDiagnosticArgs['mangle-hybrid-hazard'][] = [];
    for (const [form, names] of [
        ['collision', collisions],
        ['orphan', orphans],
    ] as const) {
        if (names.length === 0) continue;
        records.push({ form, count: names.length, names: names.slice(0, HAZARD_NAME_SAMPLE) });
    }
    if (broken.length > 0) {
        records.push({
            form: 'selector-renamed',
            count: broken.length,
            selectors: broken
                .slice(0, HAZARD_SELECTOR_SAMPLE)
                .map(hazard => selectorSample(hazard, hazard.renamed)),
            entries: [...new Set(broken.flatMap(preserveEntriesFor))],
        });
    }
    if (newlyMatched.length > 0) {
        records.push({
            form: 'selector-matched',
            count: newlyMatched.length,
            selectors: newlyMatched
                .slice(0, HAZARD_SELECTOR_SAMPLE)
                .map(hazard => selectorSample(hazard, hazard.matchedTokens)),
            entries: [...new Set(newlyMatched.flatMap(hazard => hazard.matchedTokens))].map(
                quoteForConfig,
            ),
        });
    }
    return records.map(args => diagnosticMessage('mangle-hybrid-hazard', args));
}

/**
 * A `@import "tailwindcss"` / `@import "tailwindcss/<layer>.css"` specifier.
 *
 * Global because the modifier scan below inspects every Tailwind import in the
 * file, not only the first: a split setup imports the layers separately and any
 * one of them may carry the scoping modifier.
 */
const TAILWIND_IMPORT_SPECIFIER = /@import\s+["']tailwindcss(?:\/[^"']*)?["']/g;

/** A `source()` modifier, as a whole word so `nosource(` cannot match. */
const SOURCE_MODIFIER = /\bsource\(/;

/**
 * Whether any Tailwind import carries a `source()` modifier.
 *
 * Tailwind v4 accepts the import modifiers — `layer()`, `important`, `theme()`,
 * `prefix()`, `source()` — in any order, so matching one arrangement recognises
 * only the projects that happen to write it that way. Reading the modifier list
 * up to the statement terminator is order-independent by construction, and
 * bounding it at the `;` stops an unscoped import from borrowing the scoping of
 * an unrelated import further down the file.
 *
 * @param css - CSS module source, block comments already stripped.
 * @returns true when a Tailwind import scopes content detection.
 */
function tailwindImportScopesContent(css: string): boolean {
    for (const match of css.matchAll(TAILWIND_IMPORT_SPECIFIER)) {
        const modifiersStart = match.index + match[0].length;
        const terminator = css.indexOf(';', modifiersStart);
        const modifiers =
            terminator === -1 ? css.slice(modifiersStart) : css.slice(modifiersStart, terminator);
        if (SOURCE_MODIFIER.test(modifiers)) return true;
    }
    return false;
}

/**
 * Whether a CSS module scopes Tailwind's content detection — `source(none)` or
 * `source("…")` on a `@import "tailwindcss"`, or any `@source not` exclusion.
 * A plain additive `@source "…"` does NOT count: it only adds a path, it does
 * not stop the automatic scan. Block comments are stripped first so a
 * commented-out directive does not count.
 *
 * @param code - CSS module source.
 * @returns true when the entry scopes (or excludes from) content detection.
 */
export function cssHasContentScope(code: string): boolean {
    const s = stripCssBlockComments(code);
    return tailwindImportScopesContent(s) || /@source\s+not\b/.test(s);
}

export { isMonorepoPackage };

/**
 * Whether to warn that Tailwind content detection is unscoped in a monorepo.
 * Fires only when a Tailwind entry exists, it is NOT scoped, and this package
 * sits inside a workspace — the exact condition that makes Tailwind scan the
 * whole repo and emit phantom/broken classes.
 *
 * @param sawTailwindEntry - whether any processed CSS imported tailwindcss.
 * @param tailwindEntryScoped - whether a Tailwind entry scoped its detection.
 * @param inMonorepo - whether this package sits inside a workspace.
 * @returns true when the unscoped-monorepo warning should fire.
 */
export function shouldWarnUnscopedMonorepo(
    sawTailwindEntry: boolean,
    tailwindEntryScoped: boolean,
    inMonorepo: boolean,
): boolean {
    return sawTailwindEntry && !tailwindEntryScoped && inMonorepo;
}

/**
 * Build the unscoped-monorepo warning message: what is wrong, why it matters,
 * the exact two-line fix, the guide link, and how to silence it.
 *
 * Describes the detection BASE rather than promising a climb to the workspace
 * root. Measured on a workspace package built through the Vite plugin, the scan
 * was rooted at the Vite root: files beside the entry were scanned, the sibling
 * package and the workspace root were not. Naming a worse failure than the one
 * that is happening is how an advisory gets discounted — a reader who checks
 * for phantom classes from sibling packages finds none and stops believing the
 * rest of the message.
 *
 * The suggested snippet carries no CSS comment on purpose. A block comment ends
 * at the first `*` followed by `/`, which any recursive glob contains, so
 * inviting the reader to annotate `@source` lines invites a stylesheet that
 * stops parsing where they documented it.
 *
 * @returns the warning string.
 */
export function unscopedMonorepoMessage(): string {
    return (
        '[csszyx] Tailwind content detection is UNSCOPED in a monorepo. Tailwind v4 ' +
        'scans every file under its detection base — .md/.mdx/.txt included — so a doc ' +
        'or fixture holding class-shaped strings becomes CSS, which can generate ' +
        'phantom or broken url() classes and fail the build. That base is as wide as ' +
        'the build makes it: a Vite build roots it at the Vite root, other setups at ' +
        'the workspace root. Scope it in your Tailwind CSS entry:\n' +
        '    @import "tailwindcss" source(none);\n' +
        '    @source ".";\n' +
        'That @source is your package, relative to the CSS file; csszyx auto-injects ' +
        'one for the classes it generates, so only your own templates need listing. ' +
        'Guide: https://csszyx.com/docs/monorepo-content-scope/\n' +
        'Silence (if a broad scan is intentional): csszyx({ contentScopeCheck: false }).'
    );
}

/**
 * Whether a csszyx build warning should be emitted.
 *
 * `devOnly` is already this plugin's marker for "usage nudge": it suppresses
 * the warning in a production build so it cannot noise a host app's output.
 * `'nudges'` mutes exactly that same set, which keeps one axis instead of
 * inventing a second classification for the same distinction. `true` mutes
 * everything. Pure so the gating policy is unit-tested without the
 * worker-based buildEnd wiring.
 *
 * @param quiet - Resolved quiet mode.
 * @param devOnly - This warning is a usage nudge.
 * @param isProduction - Whether this is a production build.
 * @returns true when the warning should be printed.
 */
export function shouldEmitWarning(
    quiet: QuietMode,
    devOnly: boolean,
    isProduction: boolean,
): boolean {
    // Normalized again despite the narrowed type: these gates are exported from
    // the package entry, and an untyped JavaScript caller passing `true` would
    // otherwise fall through to the `off` branch — quiet set, warnings still
    // printed. `resolveQuietMode` is idempotent, so this costs nothing.
    const mode = resolveQuietMode(quiet);
    if (mode === 'all') {
        return false;
    }
    if (devOnly && (isProduction || mode === 'nudges')) {
        return false;
    }
    return true;
}

/**
 * Normalize a filesystem path / bundler id for prefix comparison: forward
 * slashes, and no trailing slash (so `dir` and `dir/` compare equal).
 *
 * @param p - A path or bundler id.
 * @returns The normalized path.
 */
function normalizeForMatch(p: string): string {
    const n = withPosixSeparators(p);
    return n.length > 1 && n.endsWith('/') ? n.slice(0, -1) : n;
}

/** A folder the prescan reads, as it spells it and as the disk does. */
interface FolderSpelling {
    /** Normalized, as the walk spells it. */
    readonly given: string;
    /** Normalized native real path. */
    readonly real: string;
}

/**
 * Each folder with its native real path beside it.
 *
 * @param folders - Normalized folders the prescan reads.
 * @returns The pairs, in order.
 */
function folderSpellings(folders: readonly string[]): FolderSpelling[] {
    return folders.map(given => ({
        given,
        real: normalizeForMatch(realPath(given, fs.realpathSync.native)),
    }));
}

/**
 * A file under one of the folders, in the folder's spelling.
 *
 * The Scanner keeps the link a rule's path goes through and writes a Windows
 * short name (`RUNNER~1`) in full, while the walk spells a `compileSources`
 * folder by its JavaScript real path. So a file is matched as reported, or
 * else by its native real path against each folder's, and is then written
 * under the folder as the walk spells it, which is how `seen` holds it.
 *
 * @param file - The path the Scanner reports.
 * @param folders - The folders the prescan reads.
 * @returns The file in a folder's spelling, or null when it is under none.
 */
function spelledInside(file: string, folders: readonly FolderSpelling[]): string | null {
    const reported = withPosixSeparators(file);
    if (folders.some(folder => reported.startsWith(`${folder.given}/`))) return file;
    const real = withPosixSeparators(realPath(file, fs.realpathSync.native));
    const folder = folders.find(candidate => real.startsWith(`${candidate.real}/`));
    return folder ? folder.given + real.slice(folder.real.length) : null;
}

/**
 * A path as an `@source` in a stylesheet's folder writes it.
 *
 * @param from - The stylesheet's folder.
 * @param target - The folder or file to name.
 * @returns `./` or `../` and forward slashes; the absolute path when there is
 *          no relative one, as from another drive on Windows.
 */
function sourcePathFrom(from: string, target: string): string {
    const relative = path.relative(from, target);
    const posix = withPosixSeparators(relative);
    // Another drive on Windows: `relative` is the target's absolute path.
    const bare = path.isAbsolute(relative) || posix === '..' || posix.startsWith('../');
    return bare ? posix : `./${posix}`;
}

/**
 * Resolve `compileSources` entries to absolute, realpath-resolved directories.
 * Each entry resolves like a Vite config path: relative to the project `root`
 * (`config.root`), absolute passes through. The result is realpath-resolved so a
 * pnpm-symlinked workspace package matches Vite's (realpath'd, since
 * `resolve.preserveSymlinks` defaults to false) module ids. Done ONCE at
 * config-resolved time; the per-module matcher then does pure prefix tests.
 *
 * @param root - the resolved project root (Vite `config.root` / build cwd).
 * @param sources - the configured `compileSources` paths (relative or absolute).
 * @param realpathDir - injectable resolver → realpath if it is an existing
 *   directory, else `null` (defaults to a real fs realpath + stat).
 * @returns `dirs` (existing, deduped, normalized) and `missing` (entries that did
 *   not resolve to a directory) for a build warning.
 */
export function resolveCompileSourceDirs(
    root: string,
    sources: readonly string[],
    realpathDir: (p: string) => string | null = p => {
        try {
            const real = fs.realpathSync(p);
            return fs.statSync(real).isDirectory() ? real : null;
        } catch {
            return null;
        }
    },
): { dirs: string[]; missing: string[] } {
    const dirs: string[] = [];
    const missing: string[] = [];
    const seen = new Set<string>();
    for (const entry of sources) {
        const abs = path.resolve(root, entry);
        const real = realpathDir(abs);
        if (!real) {
            missing.push(entry);
            continue;
        }
        const key = normalizeForMatch(real);
        if (!seen.has(key)) {
            seen.add(key);
            dirs.push(key);
        }
    }
    return { dirs, missing };
}

/**
 * Whether `id` lives under one of the resolved `compileSources` directories.
 * Pure prefix match on normalized absolute paths — no fs (the fs work was done
 * once in {@link resolveCompileSourceDirs}).
 *
 * @param id - bundler file id or filesystem path.
 * @param sourceDirs - resolved, normalized `compileSources` directories.
 * @returns true when the file is in an opted-in source directory.
 */
export function isCompileSourceOptedIn(id: string, sourceDirs: readonly string[]): boolean {
    const p = normalizeForMatch(id);
    return sourceDirs.some(dir => p === dir || p.startsWith(`${dir}/`));
}

/**
 * Whether a graph node is a module the app imports, rather than the node a
 * watched file leaves: an `asset` node on Vite 6 and later, and on Vite 5 a
 * file-only entry, which has no id.
 *
 * @param module - A node from the calling hook's graph.
 * @returns True for a module Vite can hot-update.
 */
function isImportedModule(module: unknown): boolean {
    const node = module as { type?: string; id?: string | null };
    return node.type !== 'asset' && node.id != null;
}

/**
 * Whether a file lives in a directory csszyx never transforms.
 *
 * An explicitly opted-in `compileSources` path wins over every default ignore —
 * the developer named the exact directory and takes responsibility for it. Then
 * `node_modules`, `.next` (non-static), and `/packages/` are ignored by default
 * (published libraries ship pre-extracted CSS). Pure so the precedence
 * (opt-in > the default ignores) is unit-tested.
 *
 * @param id - bundler file id or filesystem path.
 * @param sourceDirs - resolved, normalized `compileSources` directories.
 * @returns true when the file should be skipped regardless of user filters.
 */
export function isHardIgnoredPath(id: string, sourceDirs: readonly string[] = []): boolean {
    const p = normalizeForMatch(id);
    if (isCompileSourceOptedIn(p, sourceDirs)) {
        return false;
    }
    if (p.includes('node_modules')) {
        return true;
    }
    if (p.includes('.next') && !p.includes('static')) {
        return true;
    }
    if (p.includes('/packages/')) {
        return true;
    }
    return false;
}

/**
 * Return csszyx-owned classes that are safe to rename.
 *
 * @param ownedClasses Classes emitted from sz transforms.
 * @param authoredClasses Classes also written in class/className source positions.
 * @returns Owned classes with hybrid raw consumers removed.
 */
export function mangleEligibleClasses(
    ownedClasses: ReadonlySet<string>,
    authoredClasses: ReadonlySet<string>,
): string[] {
    return sortStrings([...ownedClasses].filter(className => !authoredClasses.has(className)));
}

/**
 * Allocate a short token per eligible class, skipping forbidden names.
 *
 * The forbidden set carries `mangleExclude`, every authored class, AND every
 * owned class name. Reserving the owned names keeps the map's key space and
 * token space disjoint, which is what lets a runtime consumer resolve a token
 * with one map lookup: a string that is a map key is always an original class,
 * never a token some other class was mangled to.
 *
 * @param eligibleClasses Classes to mangle, in stable sorted order.
 * @param forbiddenTokens Names the allocator must never emit as a token.
 * @returns The class → token map.
 */
/**
 * Token strings by encoder index. `encode` is a pure deterministic Base62
 * encoder behind the WASM boundary, and the boundary is ~95% of its cost
 * (~223ns/call measured vs ~ns of native work). The map finalizes several
 * times per build (buildEnd, each HTML page, output processing), re-encoding
 * the same indices each time — cache once, forever valid.
 */
const tokenByIndex: string[] = [];

/**
 * Deterministic token for one encoder index, crossing the engine boundary at
 * most once per index per process.
 *
 * @param index Encoder sequence index.
 * @param encode The encoder on the build's engine artifact; every artifact
 *        gives the same token for an index, so one cache serves them all.
 * @returns The Base62 token.
 */
function tokenAt(index: number, encode: (index: number) => string): string {
    const cached = tokenByIndex[index];
    if (cached !== undefined) {
        return cached;
    }
    const fresh = encode(index);
    tokenByIndex[index] = fresh;
    return fresh;
}

/**
 * Allocate a short token per eligible class, skipping forbidden names.
 *
 * The forbidden set carries `mangleExclude`, every authored class, AND every
 * owned class name. Reserving the owned names keeps the map's key space and
 * token space disjoint, which is what lets a runtime consumer resolve a token
 * with one map lookup: a string that is a map key is always an original class,
 * never a token some other class was mangled to.
 *
 * @param eligibleClasses Classes to mangle, in stable sorted order.
 * @param forbiddenTokens Names the allocator must never emit as a token.
 * @param parser The engine artifact the build names, if any.
 * @returns The class → token map.
 */
export function allocateMangleTokens(
    eligibleClasses: readonly string[],
    forbiddenTokens: ReadonlySet<string>,
    parser?: ParserMode,
): Record<string, string> {
    const encode = classNameEncoder({ parser });
    const map: Record<string, string> = {};
    // `tokenIndex` advances independently of the class index whenever a token
    // is skipped, and never rewinds — total encoder calls stay linear in
    // census + skips even when the forbidden set blocks long runs.
    let tokenIndex = 0;
    for (const className of eligibleClasses) {
        let token = tokenAt(tokenIndex, encode);
        while (forbiddenTokens.has(token)) {
            tokenIndex++;
            token = tokenAt(tokenIndex, encode);
        }
        map[className] = token;
        tokenIndex++;
    }
    return map;
}

/**
 * Whether a file is workspace-package source that csszyx skipped only because it
 * lives under `/packages/` and is not under any opted-in `compileSources`
 * directory. Used to surface the silent no-op (skipped `sz` produces no CSS).
 * `node_modules` and `.next` are excluded — those are never workspace source the
 * developer authors, and scanning `node_modules` for `sz` would be slow and
 * false-positive-prone.
 *
 * @param id - filesystem path of the skipped file.
 * @param sourceDirs - resolved, normalized `compileSources` directories.
 * @returns true when the skip is a workspace-package `sz` skip worth warning on.
 */
export function isPackagesSkippedSource(id: string, sourceDirs: readonly string[] = []): boolean {
    const p = normalizeForMatch(id);
    if (p.includes('node_modules')) {
        return false;
    }
    if (p.includes('.next') && !p.includes('static')) {
        return false;
    }
    if (!p.includes('/packages/')) {
        return false;
    }
    return !isCompileSourceOptedIn(p, sourceDirs);
}

/**
 * The workspace-package skip warning, `compile-sources-skipped`: it lists the
 * skipped files that use csszyx, so the developer can add the package
 * directory to `compileSources` instead of silently shipping no CSS for them.
 *
 * @param files - skipped `/packages/` files that use csszyx, project-relative.
 * @param szvExportFiles - the subset that may export `szv` factories, whose
 *   skip also costs every importer its cross-module precompile.
 * @returns the warning string.
 */
export function skippedSzFilesMessage(
    files: readonly string[],
    szvExportFiles: readonly string[] = [],
): string {
    return diagnosticMessage('compile-sources-skipped', {
        form: szvExportFiles.length === 0 ? 'sz' : 'szv-exports',
        count: files.length,
        files,
        szvCount: szvExportFiles.length,
    });
}

/**
 * The error for a class census that grew after the mangle map was already frozen.
 *
 * The map is settled right after the prescan because the CSS a build ships is
 * hashed while it is still being transformed. A class discovered later would be
 * mangled in one artifact and not in another, so the build stops here rather
 * than emitting output whose CSS, JS and HTML disagree.
 *
 * @param lateOwned csszyx-owned classes first seen after the freeze.
 * @param lateAuthored raw author classes first seen after the freeze.
 * @returns the `mangle-census-late` error.
 */
export function lateMangleCensusError(
    lateOwned: readonly string[],
    lateAuthored: readonly string[],
): CsszyxError {
    const classes = sortStrings(new Set([...lateOwned, ...lateAuthored]));
    return diagnosticError(
        'mangle-census-late',
        classes.length > 0 ? { form: 'classes', classes } : { form: 'census-changed' },
    );
}

/**
 * Explains why a watch build does not mangle.
 *
 * @returns the warning text.
 */
export function watchModeMangleMessage(): string {
    return (
        '[csszyx] production.mangle is disabled for this watch build. Mangling ' +
        'needs the whole-project prescan that only runs once per process, and a ' +
        'watch rebuild cannot repeat it — the map would go stale against the ' +
        'files you edit. Run a one-shot build to get mangled output.'
    );
}

/**
 * Explains why webpack must keep recomputing content hashes.
 *
 * csszyx rewrites webpack assets in `processAssets`, which is only safe
 * because `optimization.realContentHash` runs later and recomputes each hash
 * from the final bytes. Turning it off puts webpack back in the state this
 * release fixed for Vite: same filename, different bytes.
 *
 * @returns the warning text.
 */
export function realContentHashDisabledMessage(): string {
    return (
        '[csszyx] optimization.realContentHash is off while production.mangle is ' +
        'on. csszyx mangles assets after webpack computes their content hashes, ' +
        'and realContentHash is what recomputes those hashes from the final ' +
        'bytes. Without it, two builds that differ only by mangling emit the same ' +
        'filenames with different contents and caches keep serving the old file.'
    );
}

/**
 * Reads CSS variable mangle metadata from compiler results. Older compiled
 * compiler artifacts and pre-v4 cache entries do not have this field, so the
 * unplugin treats it as empty instead of failing during dev/test transitions.
 *
 * @param result Compiler transform result.
 * @returns CSS variable mangle metadata.
 */
function cssVariableEntries(result: SourceTransformResult): Array<[string, string]> {
    const entries: Array<[string, string]> = [];
    for (const [original, value] of result.cssVariableMap) {
        if (Array.isArray(value)) {
            for (const mangled of value) {
                entries.push([original, mangled]);
            }
        } else {
            entries.push([original, value]);
        }
    }
    return entries;
}

/**
 * Records the complete CSS variable mangle output owned by one source file.
 *
 * Rebuilding the public map from per-file entries prevents stale mappings when
 * a dev-server transform reruns after a file changes or removes dynamic `sz`.
 *
 * @param state Plugin state to update.
 * @param filename Source filename that owns the entries.
 * @param entries Complete CSS variable entries emitted by this file.
 */
function recordFileVarMangleEntries(
    state: Pick<PluginState, 'varMangleEntriesByFile'>,
    filename: string,
    entries: Array<[string, string]>,
): void {
    const normalizedFilename = normalizeSourceFilename(filename);
    if (entries.length === 0) {
        state.varMangleEntriesByFile.delete(normalizedFilename);
    } else {
        state.varMangleEntriesByFile.set(normalizedFilename, entries);
    }
}

/**
 * Whether transformed source text must be retained for global-var alias
 * validation. Retention is only consumed when `production.mangleGlobalVars`
 * is explicitly enabled; recording without that consumer keeps the full text
 * of every transformed JS/TS module alive for the plugin lifetime.
 *
 * @param config The `production.mangleGlobalVars` option value.
 * @param config.enabled Whether global-var mangling is turned on.
 * @returns True only when the feature is explicitly enabled.
 */
export function shouldTrackGlobalVarSources(config?: { enabled?: boolean }): boolean {
    return config?.enabled === true;
}

/**
 * Records source text available before bundling/minification for global-var
 * diagnostics.
 *
 * @param state Plugin state to update.
 * @param filename Source filename that owns the text.
 * @param code Source text, or null to clear this file.
 */
export function recordGlobalVarSourceFile(
    state: Pick<PluginState, 'globalVarSourceFilesByFile'>,
    filename: string,
    code: string | null,
): void {
    const normalizedFilename = normalizeSourceFilename(filename);
    if (!matchesScriptExtension(normalizedFilename, SOURCE_MODULE_EXTENSIONS)) {
        return;
    }
    if (code === null) {
        state.globalVarSourceFilesByFile.delete(normalizedFilename);
    } else {
        state.globalVarSourceFilesByFile.set(normalizedFilename, code);
    }
}

/**
 * Builds stable source-file diagnostics input in filename order.
 *
 * @param state Plugin state to read.
 * @returns Source files for global-var validation.
 */
function buildGlobalVarSourceFiles(
    state: Pick<PluginState, 'globalVarSourceFilesByFile'>,
): GlobalVarCodeSource[] {
    return [...state.globalVarSourceFilesByFile.entries()]
        .sort(([left], [right]) => compareStrings(left, right))
        .map(([filePath, code]) => ({ filePath, code }));
}

/**
 *
 */
interface RollupBundleAssetLike {
    type: string;
    fileName?: string;
    source?: unknown;
}

/** Mutable output entry shape shared by Rollup and Vite's Rolldown adapter. */
interface ViteBundleEntryLike {
    type: string;
    fileName: string;
    source?: string | Uint8Array;
    code?: string;
}

/** Bundle surface used by the post-processing stages across Rollup engines. */
type ViteOutputBundleLike = Record<string, ViteBundleEntryLike>;

/**
 *
 */
interface WebpackAssetLike {
    source(): unknown;
}

/**
 * Extracts CSS assets from a Rollup/Vite output bundle for pure global-var
 * validation before output mutation.
 *
 * @param bundle Rollup output bundle.
 * @returns CSS assets in stable file-name order.
 */
function collectRollupGlobalVarCssAssets(
    bundle: Record<string, RollupBundleAssetLike>,
): GlobalVarCssAssetSource[] {
    return Object.values(bundle)
        .filter(
            (
                chunk,
            ): chunk is RollupBundleAssetLike & {
                fileName: string;
                source: string | Uint8Array;
            } =>
                chunk.type === 'asset' &&
                typeof chunk.fileName === 'string' &&
                /\.css(?:$|\?)/.test(chunk.fileName) &&
                (typeof chunk.source === 'string' || chunk.source instanceof Uint8Array),
        )
        .sort((left, right) => compareStrings(left.fileName, right.fileName))
        .map(asset => ({
            fileName: asset.fileName,
            source: asset.source,
        }));
}

/**
 * Reads configured source CSS files for global-variable validation.
 *
 * Some framework pipelines, notably Astro prerender builds, can invoke an
 * output hook before all user CSS is visible as a Rollup/Webpack asset. The
 * source CSS inventory keeps explicit-token validation tied to real files
 * while the later output rewrite still mutates only emitted assets.
 *
 * @param rootDir Project root used to resolve scan patterns.
 * @param scanCss User configured CSS scan patterns.
 * @returns CSS sources in stable file-name order.
 */
function collectConfiguredGlobalVarCssSources(
    rootDir: string,
    scanCss: string | string[] | undefined,
): GlobalVarCssAssetSource[] {
    if (!scanCss) {
        return [];
    }
    return expandFilePatterns(rootDir, scanCss)
        .filter(file => file.endsWith('.css'))
        .sort(compareStrings)
        .flatMap(file => {
            try {
                const snapshot = readStableTextFileSnapshotSync(file);
                return [
                    {
                        fileName: file,
                        source: snapshot.source,
                        mtimeMs: snapshot.mtimeMs,
                    },
                ];
            } catch {
                return [];
            }
        });
}

/** Module ids Vite treats as stylesheets, matching its own CSS language set. */
const MANGLEABLE_CSS_ID_RE = /\.(?:css|less|sass|scss|styl|stylus|pcss|postcss|sss)(?:$|\?)/;

/**
 * Ids that are read as bytes or a URL rather than compiled as a stylesheet.
 *
 * `?raw` hands the file's text to the importing module verbatim and `?url`
 * copies it as an asset — rewriting either would change something the author
 * asked for unaltered. Worker queries name a different pipeline entirely.
 */
const NON_STYLESHEET_CSS_QUERY_RE = /[?&](?:worker|sharedworker|raw|url)(?:&|=|$)/;

/** Rollup's CommonJS interop proxies, which carry no stylesheet text. */
const COMMONJS_PROXY_RE = /\?commonjs-proxy/;

/**
 * Decides whether a module id is a stylesheet csszyx should rewrite.
 *
 * @param id Bundler module identifier.
 * @returns True for a stylesheet whose text is destined for emitted CSS.
 */
export function isMangleableCssId(id: string): boolean {
    return (
        MANGLEABLE_CSS_ID_RE.test(id) &&
        !NON_STYLESHEET_CSS_QUERY_RE.test(id) &&
        !COMMONJS_PROXY_RE.test(id)
    );
}

/**
 * Keeps one entry per CSS file name, first occurrence wins.
 *
 * The same stylesheet can arrive from more than one inventory — a `scanCss`
 * pattern and the project walk both name it — and scanning it twice would
 * report every custom property as declared twice.
 *
 * @param assets CSS sources, possibly with repeats.
 * @returns CSS sources with duplicate file names removed.
 */
function dedupeCssAssetsByName(assets: GlobalVarCssAssetSource[]): GlobalVarCssAssetSource[] {
    const seen = new Set<string>();
    return assets.filter(asset => {
        if (seen.has(asset.fileName)) return false;
        seen.add(asset.fileName);
        return true;
    });
}

/**
 * Extracts CSS assets from a Webpack asset map for pure global-var validation
 * before output mutation.
 *
 * @param assets Webpack compilation assets.
 * @returns CSS assets in stable file-name order.
 */
function collectWebpackGlobalVarCssAssets(
    assets: Record<string, WebpackAssetLike>,
): GlobalVarCssAssetSource[] {
    return Object.entries(assets)
        .flatMap(([fileName, asset]) => {
            if (!/\.css(?:$|\?)/.test(fileName)) {
                return [];
            }
            const source = asset.source();
            if (typeof source !== 'string' && !(source instanceof Uint8Array)) {
                return [];
            }
            return [{ fileName, source }];
        })
        .sort((left, right) => compareStrings(left.fileName, right.fileName))
        .map(({ fileName, source }) => ({ fileName, source }));
}

/**
 * Fails closed when the pure global-var validation pipeline reports unresolved
 * CSS planning diagnostics or out-of-band source usages.
 *
 * @param result Global-var validation result.
 */
function assertNoGlobalVarAliasValidationErrors(result: GlobalVarAliasValidationResult): void {
    const messages = [
        ...result.plan.diagnostics.map(diagnostic => {
            const location = diagnostic.location
                ? ` (${diagnostic.location.filePath}:${diagnostic.location.line}:${diagnostic.location.column})`
                : '';
            return `[${diagnostic.code}] ${diagnostic.name}${location}: ${diagnostic.message}`;
        }),
        ...result.usageDiagnostics.map(diagnostic => {
            const location = diagnostic.location;
            return `[${diagnostic.kind}] ${diagnostic.name} (${location.filePath}:${location.line}:${location.column}): ${diagnostic.message}`;
        }),
    ];

    if (messages.length > 0) {
        throw diagnosticError('mangle-global-vars-plan-invalid', { findings: messages });
    }
}

/**
 * Rewrites a CSS asset with the already validated global-var alias plan.
 *
 * @param css CSS asset source.
 * @param filePath CSS asset path for diagnostics.
 * @param result Validated global-var result for this output hook.
 * @returns Rewritten CSS, or the original source when no plan is active.
 */
function rewriteCssWithValidatedGlobalVarPlan(
    css: string,
    filePath: string,
    result: GlobalVarAliasValidationResult | null,
): string {
    if (result === null || result.plan.entries.length === 0) {
        return css;
    }
    const rewrite = rewriteGlobalVarCssAliases({
        css,
        plan: result.plan,
        filePath,
    });
    assertNoGlobalVarAliasValidationErrors({
        scans: result.scans,
        plan: {
            ...result.plan,
            diagnostics: rewrite.diagnostics,
        },
        usageDiagnostics: [],
    });
    return rewrite.css;
}

/**
 * Identifies PostCSS syntax failures that should leave third-party CSS untouched.
 *
 * @param error CSS mangler failure.
 * @returns True for a PostCSS syntax error.
 */
function isCssSyntaxError(error: unknown): boolean {
    return (
        !!error &&
        typeof error === 'object' &&
        'name' in error &&
        (error as { name: string }).name === 'CssSyntaxError'
    );
}

/**
 * Ensures the CSS-derived validation plan matches the early source-transform
 * alias table exactly.
 *
 * @param result Validated CSS/source result.
 * @param expectedEntries Early original-to-alias entries.
 */
export function assertGlobalVarPlanMatchesEarlyAliases(
    result: GlobalVarAliasValidationResult,
    expectedEntries: ReadonlyArray<readonly [string, string]>,
): void {
    const actualEntries = [...result.plan.aliases.entries()].sort(([left], [right]) =>
        compareStrings(left, right),
    );
    const expected = expectedEntries
        .map(([original, alias]) => [original, alias])
        .sort(([left], [right]) => compareStrings(left, right));
    const expectedJson = JSON.stringify(expected);
    const actualJson = JSON.stringify(actualEntries);
    if (expectedJson !== actualJson) {
        throw diagnosticError('internal-error', {
            where: 'assertGlobalVarPlanMatchesEarlyAliases',
            detail: `the CSS alias plan ${actualJson} does not match the source alias table ${expectedJson}`,
        });
    }
}

/**
 * Builds a stable one-to-many CSS variable mangle map from per-file ownership.
 *
 * @param entriesByFile Per-file CSS variable metadata.
 * @returns Public original-to-mangled map.
 */
function buildVarMangleMap(
    entriesByFile: ReadonlyMap<string, Array<[string, string]>>,
): Record<string, CssVariableMangleValue> {
    const next: Record<string, CssVariableMangleValue> = {};
    const files = sortStrings(entriesByFile.keys());
    for (const file of files) {
        for (const [original, mangled] of entriesByFile.get(file) as Array<[string, string]>) {
            addVarMangleMapping(next, original, mangled);
        }
    }
    return next;
}

/**
 * Extracts global custom-property aliases for manifest/debug tooling.
 *
 * The legacy `varMangleMap` also carries dynamic s/c-tier CSS variables. This
 * helper keeps manifest consumers from guessing tiers by exposing only aliases
 * that use the active generated prefix.
 *
 * @param varMangleMap CSS variable mangle metadata.
 * @param aliasPrefix Active generated alias prefix.
 * @param validationResult Validated CSS alias plan to include CSS-only aliases.
 * @returns Original global variable names mapped to their generated aliases.
 */
export function extractGlobalVarAliasesForManifest(
    varMangleMap: Record<string, CssVariableMangleValue>,
    aliasPrefix: string = CSSZYX_GLOBAL_ALIAS_PREFIX,
    validationResult: GlobalVarAliasValidationResult | null = null,
): Record<string, string> {
    const aliases: Record<string, string> = {};
    for (const [original, value] of Object.entries(varMangleMap).sort(([left], [right]) =>
        compareStrings(left, right),
    )) {
        const values = Array.isArray(value) ? value : [value];
        const alias = values.find(candidate => candidate.startsWith(aliasPrefix));
        if (alias) {
            aliases[original] = alias;
        }
    }
    for (const entry of validationResult?.plan.entries ?? []) {
        if (entry.alias.startsWith(aliasPrefix)) {
            aliases[entry.original] = entry.alias;
        }
    }
    return Object.fromEntries(
        Object.entries(aliases).sort(([left], [right]) => compareStrings(left, right)),
    );
}

/**
 * Version of `.csszyx/global-var-map.json`'s shape, written beside the
 * aliases. Tools outside csszyx read the file, so a key may be added without
 * raising it, and it rises only when an existing key changes what it means.
 */
export const GLOBAL_VAR_MAP_FORMAT = 1;

/**
 * Serializes the standalone global-var map asset when g-tier aliases exist,
 * as `{ format, aliases }`.
 *
 * @param varMangleMap CSS variable mangle metadata.
 * @param aliasPrefix Active generated alias prefix.
 * @param validationResult Validated CSS alias plan to include CSS-only aliases.
 * @returns JSON asset contents, or null when there are no global aliases.
 */
export function createGlobalVarMapAssetSource(
    varMangleMap: Record<string, CssVariableMangleValue>,
    aliasPrefix: string = CSSZYX_GLOBAL_ALIAS_PREFIX,
    validationResult: GlobalVarAliasValidationResult | null = null,
): string | null {
    const aliases = extractGlobalVarAliasesForManifest(varMangleMap, aliasPrefix, validationResult);
    return Object.keys(aliases).length > 0
        ? JSON.stringify({ format: GLOBAL_VAR_MAP_FORMAT, aliases })
        : null;
}

/**
 * Builds the early alias table used by source transforms before CSS assets
 * exist. Only explicit tokens are safe here; prefix discovery still requires
 * CSS scanning in the output hook.
 *
 * @param config User global-var mangle config.
 * @param aliasPrefix Active generated alias prefix.
 * @param parser The engine artifact the build names, if any.
 * @returns Deterministic original-to-alias entries.
 */
function createEarlyGlobalVarAliasEntries(
    config: GlobalVarMangleConfig | undefined,
    aliasPrefix: string,
    parser: ParserMode | undefined,
): Array<[string, string]> {
    if (config?.enabled !== true || !config.tokens || config.tokens.length === 0) {
        return [];
    }
    const tokens = sortStrings(new Set(config.tokens));
    const encode = classNameEncoder({ parser });
    return tokens.map((original, index) => [original, `${aliasPrefix}${encode(index)}`]);
}

/**
 * Checks whether csszyx should emit the standalone global-var map asset.
 *
 * `csszyx-manifest.json` still carries `globalVarAliases`; this controls only
 * the dedicated `.csszyx/global-var-map.json` tooling file.
 *
 * @param config User global-var mangle config.
 * @returns true when the standalone map should be emitted.
 */
function shouldEmitGlobalVarMapAsset(config: GlobalVarMangleConfig | undefined): boolean {
    return config?.emitMap !== false;
}

/**
 * Validates the CSS variable mangle map before it is emitted into HTML/assets.
 *
 * @param varMangleMap CSS variable mangle map.
 * @param maxBytes Maximum serialized UTF-8 bytes.
 */
function assertVarMangleMapSize(
    varMangleMap: Record<string, CssVariableMangleValue>,
    maxBytes: number,
): void {
    const size = Buffer.byteLength(JSON.stringify(varMangleMap), 'utf8');
    if (size <= maxBytes) {
        return;
    }
    throw diagnosticError('mangle-map-too-large', { size, maxBytes });
}

/**
 * Reads the CSS variable mangle-map size cap from the environment.
 *
 * @returns Maximum serialized var-map bytes.
 */
function resolveVarMangleMapMaxBytes(): number {
    const raw = process.env.CSSZYX_VAR_MANGLE_MAP_MAX_BYTES;
    if (!raw) {
        return DEFAULT_VAR_MANGLE_MAP_MAX_BYTES;
    }
    const value = Number.parseInt(raw, 10);
    return Number.isFinite(value) && value > 0 ? value : DEFAULT_VAR_MANGLE_MAP_MAX_BYTES;
}

/**
 * Adds one CSS variable mapping to a metadata map.
 *
 * @param map Plugin metadata map to update.
 * @param original Original generated CSS custom-property name.
 * @param mangled Scoped or hoisted custom-property name.
 */
function addVarMangleMapping(
    map: Record<string, CssVariableMangleValue>,
    original: string,
    mangled: string,
): void {
    const existing = map[original];
    if (!existing) {
        map[original] = mangled;
        return;
    }
    const values = Array.isArray(existing) ? existing : [existing];
    if (!values.includes(mangled)) {
        map[original] = [...values, mangled];
    }
}

/**
 * Empty CSS variable metric counters.
 *
 * @returns Zeroed CSS variable metrics.
 */
function emptyCSSVariableMetrics(): CSSVariableMetrics {
    return {
        componentClassUses: 0,
        componentStyleDeclarations: 0,
        estimatedHoistedDeclarationsSaved: 0,
        scopedClassUses: 0,
        scopedStyleDeclarations: 0,
    };
}

/**
 * Records CSS variable hoisting metrics owned by one source file.
 *
 * @param state Plugin state to update.
 * @param filename Source filename that owns the metrics.
 * @param code Transformed source code, or null to clear this file.
 */
function recordFileCSSVariableMetrics(
    state: Pick<PluginState, 'cssVarMetricsByFile'>,
    filename: string,
    code: string | null,
): void {
    const normalizedFilename = normalizeSourceFilename(filename);
    if (!code) {
        state.cssVarMetricsByFile.delete(normalizedFilename);
    } else {
        const metrics = collectCSSVariableMetrics(code);
        if (hasCSSVariableMetrics(metrics)) {
            state.cssVarMetricsByFile.set(normalizedFilename, metrics);
        } else {
            state.cssVarMetricsByFile.delete(normalizedFilename);
        }
    }
}

/**
 * Collects CSS variable hoisting metrics from one transformed module.
 *
 * @param code Transformed source code.
 * @returns Metrics for component/scoped tier class uses and style declarations.
 */
function collectCSSVariableMetrics(code: string): CSSVariableMetrics {
    const componentUses = new Map<string, number>();
    const componentDeclarations = new Map<string, number>();
    const metrics = emptyCSSVariableMetrics();

    for (const match of code.matchAll(/\(--([cs][A-Za-z0-9]+)\)/g)) {
        const name = `--${match[1]}`;
        if (name.startsWith('--c')) {
            metrics.componentClassUses++;
            incrementCount(componentUses, name);
        } else {
            metrics.scopedClassUses++;
        }
    }
    for (const match of code.matchAll(/["'](--([cs][A-Za-z0-9]+))["']\s*:/g)) {
        const name = match[1];
        if (name.startsWith('--c')) {
            metrics.componentStyleDeclarations++;
            incrementCount(componentDeclarations, name);
        } else {
            metrics.scopedStyleDeclarations++;
        }
    }
    for (const [name, uses] of componentUses) {
        const declarations = componentDeclarations.get(name) ?? 0;
        metrics.estimatedHoistedDeclarationsSaved += Math.max(0, uses - declarations);
    }
    return metrics;
}

/**
 * Aggregates CSS variable metrics in stable filename order.
 *
 * @param metricsByFile Per-file metrics.
 * @returns Aggregated metrics.
 */
function buildCSSVariableMetrics(
    metricsByFile: ReadonlyMap<string, CSSVariableMetrics>,
): CSSVariableMetrics {
    const total = emptyCSSVariableMetrics();
    for (const file of sortStrings(metricsByFile.keys())) {
        const metrics = metricsByFile.get(file) as CSSVariableMetrics;
        total.componentClassUses += metrics.componentClassUses;
        total.componentStyleDeclarations += metrics.componentStyleDeclarations;
        total.estimatedHoistedDeclarationsSaved += metrics.estimatedHoistedDeclarationsSaved;
        total.scopedClassUses += metrics.scopedClassUses;
        total.scopedStyleDeclarations += metrics.scopedStyleDeclarations;
    }
    return total;
}

/**
 * Checks whether any CSS variable metrics were collected.
 *
 * @param metrics Metrics to inspect.
 * @returns True when at least one counter is non-zero.
 */
function hasCSSVariableMetrics(metrics: CSSVariableMetrics): boolean {
    return Object.values(metrics).some(value => value > 0);
}

/**
 * Increments one counter in a map.
 *
 * @param map Counter map.
 * @param key Counter key.
 */
function incrementCount(map: Map<string, number>, key: string): void {
    map.set(key, (map.get(key) ?? 0) + 1);
}

/**
 * Emits opt-in benchmark timing logs for local profiling harnesses.
 *
 * @param label Timing label.
 * @param filename Source filename.
 * @param elapsedMs Elapsed milliseconds.
 */
function traceBenchTiming(label: string, filename: string, elapsedMs: number): void {
    if (!BENCH_TRACE_ENABLED) {
        return;
    }
    if (BENCH_TRACE_FILE && !filename.includes(BENCH_TRACE_FILE)) {
        return;
    }
    console.log(
        `[csszyx:bench] ${label} ${elapsedMs.toFixed(3)}ms ${normalizeSourceFilename(filename)}`,
    );
}

/** A tsconfig as read, its references and `extends` not followed. */
interface TsconfigText {
    /** Its absolute path. */
    file: string;
    /** Its text, without a byte order mark. */
    text: string;
}

/**
 * Read a tsconfig.
 *
 * @param file - Its path.
 * @returns The config, or null when it is not there or cannot be read.
 */
function readTsconfig(file: string): TsconfigText | null {
    try {
        return { file, text: fs.readFileSync(file, 'utf-8').replace(/^\uFEFF/, '') };
    } catch {
        return null;
    }
}

/** A tsconfig that does not include the theme types, and the line it needs. */
export interface ThemeTypesTsconfigGap {
    /** The config's path, relative to the root. */
    tsconfig: string;
    /** The file the types go to, relative to the root. */
    path: string;
    /** That file as the config's `include` reads it: from its own directory. */
    includePath: string;
}

/**
 * Directories a framework writes its tsconfig into and rewrites on every
 * run, so a line added to a config there is lost.
 */
const GENERATED_TSCONFIG_DIRS: ReadonlySet<string> = new Set(['.nuxt', '.svelte-kit', '.astro']);

/** TypeScript's name for the directory of the config it was started with. */
const CONFIG_DIR_VARIABLE = '$' + '{configDir}';

/**
 * Whether one `include` or `files` entry takes in a file, as far as the text
 * before its first wildcard says. What follows a wildcard is not matched, so
 * the answer errs towards yes: a report about a file TypeScript does read
 * would be worse than none. A wildcard never stands for a folder whose name
 * starts with a dot, as in TypeScript.
 *
 * @param configDir - The config's directory.
 * @param entry - The entry, as the config writes it.
 * @param file - Absolute path of the file.
 * @returns Whether the entry may take it in.
 */
function tsconfigEntryTakesIn(configDir: string, entry: string, file: string): boolean {
    // `${configDir}` in an `extends`ed config is the directory of the one read.
    const spelled = entry.replace(CONFIG_DIR_VARIABLE, '.');
    const wildcard = spelled.search(/[*?]/);
    const fixed =
        wildcard === -1 ? spelled : spelled.slice(0, spelled.lastIndexOf('/', wildcard) + 1);
    const inside = withPosixSeparators(path.relative(path.resolve(configDir, fixed), file));
    // `..` starts with a dot too, so a file outside is refused by the same test.
    return !path.isAbsolute(inside) && !/(?:^|\/)\./.test(inside);
}

/**
 * Whether a config takes in the theme types: an `include` or `files` entry
 * reaches the file, or `compilerOptions.types` names it. One that cannot be
 * parsed does, and so does one that only extends another, unless the file sits
 * in a folder such as `.csszyx`, which an `include` has to spell.
 *
 * @param tsconfig - The config, as read.
 * @param file - Absolute path of the theme types.
 * @returns Whether TypeScript may read the file through it.
 */
function tsconfigTakesIn(tsconfig: TsconfigText, file: string): boolean {
    let config: Record<string, unknown>;
    try {
        config = parseJsonc(tsconfig.text);
    } catch {
        return true;
    }
    const { include, files } = config;
    const configDir = path.dirname(tsconfig.file);
    const { types } = (config.compilerOptions ?? {}) as { types?: unknown };
    const spellings = new Set([file, file.slice(0, -'.d.ts'.length)]);
    if ([types].flat().some(name => spellings.has(path.resolve(configDir, String(name))))) {
        return true;
    }
    // A root that references others includes nothing of its own.
    const solution = Array.isArray(files) && Array.isArray(config.references);
    if (config.extends !== undefined && include === undefined && !solution) {
        return !/(?:^|\/)\.(?!\.\/)/.test(withPosixSeparators(path.relative(configDir, file)));
    }
    const entries = [include, files].flat().filter(entry => typeof entry === 'string');
    // With neither list TypeScript reads every file under the config.
    const all = include === undefined && files === undefined ? ['**/*'] : entries;
    // A dot folder spelled behind a wildcard, as in `**/.csszyx/*.d.ts`.
    const folder = path.basename(path.dirname(file));
    return all.some(
        entry =>
            tsconfigEntryTakesIn(configDir, entry, file) ||
            (folder.startsWith('.') && entry.split('/').includes(folder)),
    );
}

/**
 * The tsconfig a project's files belong to: the nearest `tsconfig.json` (or a
 * Vite/Vue `tsconfig.app.json` without one) in the root or a folder above it,
 * up to the one with the `package.json`. A Vite `root` of `client` often has
 * its config in the package, one folder up.
 *
 * @param rootDir - The project root.
 * @returns The config, or null when the package has none.
 */
function nearestTsconfig(rootDir: string): TsconfigText | null {
    for (let dir = rootDir; ; dir = path.dirname(dir)) {
        const found =
            readTsconfig(path.join(dir, 'tsconfig.json')) ??
            readTsconfig(path.join(dir, 'tsconfig.app.json'));
        if (found !== null) return found;
        if (fs.existsSync(path.join(dir, 'package.json')) || path.dirname(dir) === dir) return null;
    }
}

/**
 * The tsconfig that should include the theme types and does not: the one
 * {@link nearestTsconfig} finds. A
 * solution-style root, as Vite's template writes it (`files: []` and
 * `references`), includes nothing itself, so the configs it references are
 * read, and the first of them is named when none takes the file in, unless a
 * framework generates that one: then the root is named.
 *
 * O(e) over the entries of those configs; each is read once.
 *
 * @param rootDir - The project root.
 * @param themeTypes - The file the types go to, relative to the root.
 * @returns The config and the `include` entry it needs, or null when one
 *          takes the file in or the project has no tsconfig.
 */
export function themeTypesTsconfigGap(
    rootDir: string,
    themeTypes: string = DEFAULT_THEME_TYPES,
): ThemeTypesTsconfigGap | null {
    const root = nearestTsconfig(rootDir);
    if (root === null) return null;
    const file = path.resolve(rootDir, themeTypes);
    if (tsconfigTakesIn(root, file)) return null;
    // The gap of one config, `include` being read from its own directory.
    const gapOf = (config: TsconfigText): ThemeTypesTsconfigGap => {
        // Named from the root by the file system's own rule: on one that folds
        // case, a reference in another spelling of the root is still under it.
        const tsconfig = relativeToRoot(rootDir, config.file);
        const configDir = path.dirname(path.resolve(rootDir, tsconfig));
        const includePath = withPosixSeparators(path.relative(configDir, file));
        return {
            tsconfig,
            path: path.posix.normalize(withPosixSeparators(themeTypes)),
            includePath: includePath.startsWith('../') ? includePath : `./${includePath}`,
        };
    };
    const atRoot = gapOf(root);
    const { references } = parseJsonc(root.text);
    if (!Array.isArray(references)) return atRoot;
    const read = references
        .map((reference: { path?: unknown } | null) => {
            const target = path.resolve(path.dirname(root.file), String(reference?.path));
            return readTsconfig(
                target.endsWith('.json') ? target : path.join(target, 'tsconfig.json'),
            );
        })
        .filter(config => config !== null);
    if (read.some(config => tsconfigTakesIn(config, file))) return null;
    const first = read[0];
    if (first === undefined) return atRoot;
    const gap = gapOf(first);
    const generated = gap.tsconfig.split('/').some(segment => GENERATED_TSCONFIG_DIRS.has(segment));
    return generated ? atRoot : gap;
}

/**
 * Write the theme's types, and say what keeps TypeScript from reading them:
 * a file that was not written, once per file, or a tsconfig that does not
 * include it, once per process.
 *
 * A theme with no token writes nothing to the file a project named while a
 * server or a watch runs: an edit passes through such states, and the file is
 * committed. A build that runs once reads what the project is, so it empties
 * the types an earlier build wrote.
 *
 * @param input - The tokens and where they go.
 * @param input.runsOnce - Whether no later edit reaches this process.
 * @param warn - Prints a report, unless `quiet` is set.
 */
function publishThemeTypes(
    input: ThemeTypesInput & { runsOnce: boolean },
    warn: (message: string) => void,
): void {
    const { rootDir, theme, themeTypes, runsOnce } = input;
    if (themeTypes !== undefined && !hasTokens(theme)) {
        if (!runsOnce || !holdsGeneratedThemeTypes(rootDir, themeTypes)) return;
    }
    const problem = saveThemeTypes(input);
    if (problem !== null) {
        reportThemeTypesProblem(input.rootDir, problem, warn);
        return;
    }
    if (_hasWarnedTsConfig) return;
    _hasWarnedTsConfig = true;
    const gap = themeTypesTsconfigGap(input.rootDir, input.themeTypes);
    if (gap !== null) warn(diagnosticMessage('theme-scan-without-typescript', { ...gap }));
}

/**
 * Say why the theme's types were not written, once per file and case.
 *
 * @param rootDir - The project root.
 * @param problem - The case.
 * @param warn - Prints a report, unless `quiet` is set.
 */
function reportThemeTypesProblem(
    rootDir: string,
    problem: ThemeTypesProblem,
    warn: (message: string) => void,
): void {
    const key = `${rootDir}\u0000${problem.path}\u0000${problem.form}`;
    if (_warnedThemeTypes.has(key)) return;
    _warnedThemeTypes.add(key);
    warn(diagnosticMessage('theme-types-not-written', { ...problem }));
}

/**
 * Scans CSS files for Tailwind v4 @theme blocks and writes .csszyx/theme.d.ts,
 * or the file `build.themeTypes` names.
 * Called once at startup and again on HMR when a watched CSS file changes.
 * No-ops silently if scanCss is not configured or if files can't be read, and
 * reports a `scanCss` that matches no stylesheet.
 * @param rootDir - project root directory (used to resolve relative paths and output dir)
 * @param scanCss - path or glob patterns to CSS files (from BuildConfig.scanCss)
 * @param output - where the types go
 * @param output.themeTypes - the file to write (from BuildConfig.themeTypes)
 * @param output.runsOnce - whether no later edit reaches this process
 * @param warn - prints a report about that file, unless `quiet` is set
 * @returns the merged parsed theme (feeds the szcn theme-groups virtual
 *   module), or null when nothing was scanned.
 */
function runThemeScan(
    rootDir: string,
    scanCss: string | string[] | undefined,
    { themeTypes, runsOnce }: { themeTypes: string | undefined; runsOnce: boolean },
    warn: (message: string) => void,
): ParsedTheme | null {
    if (!scanCss) {
        return null;
    }
    /**
     * Report class names this project gives more than one author.
     *
     * At the DECLARATION, not the uses. A declaration is one place a person can
     * fix; the uses are many and mostly innocent — including the `sz` props csszyx
     * itself lowers onto the contaminated class. Warning at every use would blame
     * the wrong author and bury the one line that can be changed.
     *
     * @param rootDir - Project root, for readable paths.
     * @param sourceFiles - The stylesheets that were scanned.
     * @param theme - The merged theme those stylesheets declare.
     */
    function reportClassNameAuthorConflicts(
        rootDir: string,
        sourceFiles: string[],
        theme: ParsedTheme,
    ): void {
        const utilityStatics: string[] = [];
        for (const file of sourceFiles) {
            try {
                utilityStatics.push(
                    ...parseUtilityBlocks(readStableTextFileSnapshotSync(file).source).statics,
                );
            } catch {
                // A stylesheet that cannot be read contributes no declarations; the
                // theme scan above already tolerates the same failure.
            }
        }
        const conflicts = findClassNameAuthorConflicts({
            themeColors: theme.colors,
            utilityStatics,
        });
        for (const conflict of conflicts) {
            const key = `${rootDir}\u0000${conflict.name}`;
            if (_warnedClassNameAuthors.has(key)) continue;
            _warnedClassNameAuthors.add(key);
            console.warn(classNameAuthorConflictMessage(conflict));
        }
    }

    const sourceFiles = expandFilePatterns(rootDir, scanCss).filter(file => file.endsWith('.css'));
    if (sourceFiles.length === 0) {
        reportThemeTypesProblem(
            rootDir,
            { form: 'no-stylesheet', path: themeTypes ?? DEFAULT_THEME_TYPES },
            warn,
        );
        return null;
    }
    const themes = sourceFiles
        .map(f => {
            try {
                return parseThemeBlocks(readStableTextFileSnapshotSync(f).source);
            } catch {
                return null;
            }
        })
        .filter((t): t is NonNullable<typeof t> => t !== null);
    const merged = mergeThemes(themes);
    reportClassNameAuthorConflicts(rootDir, sourceFiles, merged);
    // Without `themeTypes` the file is the build's own, written even when empty.
    if (themeTypes !== undefined && !hasTokens(merged)) {
        reportThemeTypesProblem(rootDir, { form: 'no-token', path: themeTypes }, warn);
    }
    publishThemeTypes({ rootDir, theme: merged, sourceFiles, themeTypes, runsOnce }, warn);
    return merged;
}

/**
 * Resolve a package entry and read the nearest package.json version.
 *
 * @param specifier Package specifier to resolve.
 * @param fallback Version used when package metadata is unavailable.
 * @returns Package version string.
 */
function findPackageVersionFromModule(specifier: string, fallback: string): string {
    try {
        return findPackageVersionFromFile(requireFromHere.resolve(specifier), fallback);
    } catch {
        return fallback;
    }
}

/**
 * Walk upward from a file until a package.json version is found.
 *
 * @param file File path inside a package.
 * @param fallback Version used when no package.json can be read.
 * @returns Package version string.
 */
function findPackageVersionFromFile(file: string, fallback: string): string {
    let dir = path.dirname(file);
    while (true) {
        const packageJson = path.join(dir, 'package.json');
        try {
            const parsed = JSON.parse(fs.readFileSync(packageJson, 'utf8')) as {
                version?: unknown;
            };
            if (typeof parsed.version === 'string') {
                return parsed.version;
            }
            return fallback;
        } catch {
            // Keep walking up until the filesystem root.
        }
        const parent = path.dirname(dir);
        if (parent === dir) {
            return fallback;
        }
        dir = parent;
    }
}

/**
 * Normalizes source filenames before compiler calls and cache-key derivation.
 * Recovery tokens include the filename in their hash input, so cache identity
 * and compiler token generation must see the same path spelling.
 *
 * @param filename Source filename from the bundler.
 * @returns Filename with POSIX separators.
 */
function normalizeSourceFilename(filename: string): string {
    return withPosixSeparators(filename);
}

/**
 * Extensions a FILE must carry to count as a stylesheet of its own.
 *
 * Read after the query is stripped from a module id, which is where a
 * component's style block stops looking like a stylesheet: the id
 * `App.vue?vue&type=style&index=0&lang.css` ends in `.css`, the file `App.vue`
 * does not.
 */
const STYLESHEET_FILE_EXTENSIONS = [
    '.css',
    '.pcss',
    '.postcss',
    '.scss',
    '.sass',
    '.less',
    '.styl',
    '.stylus',
    '.sss',
] as const;

/**
 * Whether a path names a file on disk, for {@link withoutUrlFragment}.
 *
 * Any id may reach it, so every failure answers `false`: a virtual id holds a
 * NUL byte (`ERR_INVALID_ARG_VALUE`) and a long name gives `ENAMETOOLONG`,
 * where a missing file gives no error at all.
 *
 * @param file - The id's path part.
 * @returns True for a regular file.
 */
function isFilePath(file: string): boolean {
    try {
        return fs.statSync(file, { throwIfNoEntry: false })?.isFile() === true;
    } catch {
        return false;
    }
}

/**
 * Whether a bundler id names a script file: an extension at the end of the id,
 * or an extension immediately followed by a `?` query (Vite-style resource
 * queries, including vue-SFC sub-request ids ending in `&lang.ts`).
 *
 * Exactly equivalent to the previous `/\.ext(\?.*)?$/`-shaped regexes, but in
 * two linear string scans — the regex form backtracked polynomially on
 * adversarial ids built from repeated `.js?` segments (CodeQL
 * js/polynomial-redos), and ids reach this check from outside the plugin.
 *
 * @param id Bundler module id (possibly carrying a query).
 * @param extensions Extensions to accept.
 * @returns True when the id names a script file with one of the extensions.
 */
function matchesScriptExtension(id: string, extensions: readonly string[]): boolean {
    return extensions.some(ext => id.endsWith(ext) || id.includes(`${ext}?`));
}

/**
 * Make webpack's persistent cache depend on the csszyx code that transforms
 * a module ({@link csszyxCacheDependencies}, {@link csszyxCacheVersion}). A
 * memory cache lives for one process and needs none of this.
 *
 * @param compiler - The webpack compiler, before its cache is set up.
 */
function addCsszyxCacheDependencies(compiler: WebpackCompiler): void {
    const cache = compiler.options?.cache;
    if (typeof cache !== 'object' || cache.type !== 'filesystem') return;
    const require = createRequire(import.meta.url);
    cache.buildDependencies = {
        ...cache.buildDependencies,
        // Beside a list of the project's own under the same name, not over it.
        csszyx: [
            ...(cache.buildDependencies?.csszyx ?? []),
            ...csszyxCacheDependencies(fileURLToPath(import.meta.url), require.resolve),
        ],
    };
    // webpack checks only the dependencies a stored cache recorded, so a cache
    // written by a csszyx without the list above would still be read once.
    // The version is compared whatever the cache holds.
    cache.version = csszyxCacheVersion(cache.version, {
        plugin: PLUGIN_VERSION,
        compiler: COMPILER_VERSION,
    });
}

/**
 * The folders a Vite build writes to: the top-level `build.outDir` and each
 * environment's own (`environments.ssr.build.outDir`, Vite 6+), resolved
 * against the root. The prescan never reads them: a previous bundle holds
 * every class unmarked.
 *
 * @param root - The project root.
 * @param config - The resolved config's build and environments.
 * @param config.build - Its top-level build options.
 * @param config.build.outDir - Its top-level output folder.
 * @param config.environments - Its environments, by name.
 * @returns Each folder once, the top-level one first.
 */
function viteBuildOutputDirs(
    root: string,
    config: {
        build?: { outDir?: string };
        environments?: Record<string, { build?: { outDir?: string } }>;
    },
): string[] {
    const dirs = new Set([path.resolve(root, config.build?.outDir ?? 'dist')]);
    for (const environment of Object.values(config.environments ?? {})) {
        const outDir = environment.build?.outDir;
        if (outDir) dirs.add(path.resolve(root, outDir));
    }
    return [...dirs];
}

/**
 * Inserts a runtime import after a top-level client/server directive, preserving
 * leading comments and blank lines. Keeping `'use server'` before generated
 * imports is required for the RSC boundary guard to classify the module
 * correctly.
 *
 * @param code transformed module code
 * @param importStmt import statement to insert
 * @returns code with the import inserted
 */
function insertRuntimeImport(code: string, importStmt: string): string {
    return insertAfterUseDirective(code, importStmt);
}

/**
 * Scan a class-value expression until its first depth-zero terminator.
 *
 * @param source Code being scanned.
 * @param from Index of the first expression character.
 * @returns Index one past the last expression character.
 */
function scanClassExpression(source: string, from: number): number {
    let depth = 0;
    let index = from;
    while (index < source.length) {
        const char = source[index];
        if (char === '(' || char === '[') {
            depth++;
        } else if (char === ')' || char === ']') {
            if (depth === 0) {
                break;
            }
            depth--;
        } else if (depth === 0 && (char === ',' || char === ';' || char === '\n' || char === '}')) {
            break;
        }
        index++;
    }
    return index;
}

/**
 * Finds the offset after a balanced template interpolation.
 *
 * @param templateContent Template contents without backticks.
 * @param bodyStart Offset after the opening interpolation delimiter.
 * @returns Offset after the closing brace, or content length when unterminated.
 */
function findTemplateInterpolationEnd(templateContent: string, bodyStart: number): number {
    let depth = 0;
    for (let cursor = bodyStart; cursor < templateContent.length; cursor++) {
        if (templateContent[cursor] === '{') depth++;
        else if (templateContent[cursor] === '}' && depth-- === 0) return cursor + 1;
    }
    return templateContent.length;
}

/**
 * An own-key test for a class map: `constructor` is a class name, not an
 * entry. `Object.hasOwn` is past the library level this package compiles
 * against.
 */
const ownKey = Object.prototype.hasOwnProperty;

/**
 * A method that reads a string as data, `a.includes("flex")`: its first
 * argument is what it looks for, not a class it applies.
 */
const DATA_METHOD =
    /\.\s*(?:includes|startsWith|endsWith|indexOf|lastIndexOf|has|get|test|match|search|localeCompare)\s*\($/;

/**
 * Whether a quoted string inside a class-position expression is an operand
 * rather than a value the expression can produce: compared (`kind === "flex"`,
 * `"flex" !== kind`), tested with `in`, indexed (`a["flex"]`), assigned, or the
 * first argument of a method that reads it (`a.includes("flex")`). Such a
 * string is data; renaming it changes what the code decides, not which class
 * it applies. A string an arrow returns (`() => "p-4"`) is a value.
 *
 * @param expr - The expression the string sits in.
 * @param start - Index of the opening quote.
 * @param end - Index after the closing quote.
 * @returns True when the string must be left as written.
 */
function isOperandString(expr: string, start: number, end: number): boolean {
    let before = start - 1;
    while (before >= 0 && /\s/.test(expr.charAt(before))) before--;
    let after = end;
    while (after < expr.length && /\s/.test(expr.charAt(after))) after++;
    const previous = expr[before];
    if (previous === '>' && expr[before - 1] === '=') return false;
    if (previous === '[' || previous === '=' || previous === '<' || previous === '>') return true;
    if (previous === '(' && DATA_METHOD.test(expr.slice(Math.max(0, before - 24), before + 1))) {
        return true;
    }
    const rest = expr.slice(after, after + 11);
    return /^(?:[=!]=|[<>]|in\b|instanceof\b)/.test(rest);
}

/**
 * Whether the string that ends at `end` begins a longer expression — an
 * operator follows it — rather than being a class value on its own. `>` and
 * `/` are left out: in an HTML asset they close the tag the attribute sits in.
 *
 * @param code - The code the string sits in.
 * @param end - Index after the closing quote.
 * @returns True when an operator follows the string.
 */
function startsExpression(code: string, end: number): boolean {
    let at = end;
    while (at < code.length && (code[at] === ' ' || code[at] === '\t')) at++;
    return /^(?:[=!<?.[+&|*%]|in\b|instanceof\b)/.test(code.slice(at, at + 11));
}

/**
 * Mangles class strings in bundled code (JS/HTML assets) using the given mangle map.
 *
 * Exported for unit testing; the plugin calls this via the thin private wrapper that
 * supplies state.mangleMap.
 *
 * Pass 1:   Direct `className="..."` / `class="..."` static strings
 * Pass 1.5: Template literal quasi (static) segments in `className:\`...\``
 * Pass 2:   `className:EXPR` patterns with ternary operators containing quoted strings
 * Pass 2.5: The value after a `"class"` / `"className"` attribute-name string
 * Pass 4:   Compiled `szsc` slot maps
 *
 * Each pass reads a string in a class position only. A string anywhere else
 * — a helper argument, an array, a data value — is renamed only when the
 * compiler marked it, by `inlineClassMarks` before this runs (ADR 0034); the
 * argument heuristic that once renamed any string whose every token was a
 * key also renamed data and vendor strings, and is gone.
 *
 * @param code     bundled source code
 * @param mangleMap class-name → mangled-token mapping
 * @returns code with mangled class names
 */
export function mangleCodeClassesSync(code: string, mangleMap: Record<string, string>): string {
    /**
     * Replaces each space-separated token in a class string with its mangled form.
     * @param classString - space-separated CSS class names
     * @returns mangled class string (unknown classes left unchanged)
     */
    function mangleClassString(classString: string): string {
        return classString.split(HTML_CLASS_SPACE).filter(Boolean).map(mangleToken).join(' ');
    }

    /**
     * One class token renamed through the map, or as written.
     *
     * Class names inside a double-quoted JS string may have \" (and other
     * sequences) escaped. Unescape before map lookup so that e.g.
     * before:content-['\"\"'] resolves to its mangle map entry, which is keyed
     * by the actual class name before:content-['""']. Only the map's own keys
     * count: `constructor` is a class name, not a map entry.
     *
     * @param token - A token as the code writes it.
     * @returns Its token, or the token unchanged.
     */
    function mangleToken(token: string): string {
        const name = token.replace(/\\(.)/g, '$1');
        return ownKey.call(mangleMap, name) ? mangleMap[name] : token;
    }

    /**
     * Rename each class in a string where it stands, keeping every space: a
     * branch's leading space is what separates it from the string before it,
     * as in `"p-4"+(a?" flex":"")`.
     *
     * @param classString - The string's text.
     * @returns The text with each known class renamed.
     */
    function mangleClassesInPlace(classString: string): string {
        return classString.replace(/[^\t\n\f\r ]+/g, mangleToken);
    }

    /**
     * Mangles static quasis and quoted branches in one className template.
     *
     * @param fullMatch Complete className property match.
     * @param templateContent Template contents without backticks.
     * @returns Mangled property or the original match when unchanged.
     */
    function mangleClassTemplate(fullMatch: string, templateContent: string): string {
        let changed = false;
        let output = '';
        let cursor = 0;
        while (cursor < templateContent.length) {
            const interpolationStart = templateContent.indexOf('${', cursor);
            const quasiEnd =
                interpolationStart === -1 ? templateContent.length : interpolationStart;
            const quasi = mangleTemplateQuasi(templateContent.slice(cursor, quasiEnd));
            output += quasi.value;
            changed ||= quasi.changed;
            if (interpolationStart === -1) break;

            const interpolationEnd = findTemplateInterpolationEnd(
                templateContent,
                interpolationStart + 2,
            );
            const inner = templateContent.slice(interpolationStart + 2, interpolationEnd - 1);
            const interpolation = mangleTemplateInterpolation(inner);
            output += `\${${interpolation.value}}`;
            changed ||= interpolation.changed;
            cursor = interpolationEnd;
        }
        return changed ? `className:\`${output}\`` : fullMatch;
    }

    /** Mangled text fragment and whether a replacement occurred. */
    interface MangledTemplateFragment {
        value: string;
        changed: boolean;
    }

    /**
     * Mangles the non-whitespace content of one template quasi.
     *
     * @param quasi Static template fragment.
     * @returns Mangled fragment and change marker.
     */
    function mangleTemplateQuasi(quasi: string): MangledTemplateFragment {
        const trimmed = quasi.trim();
        if (!trimmed) return { value: quasi, changed: false };
        const mangled = mangleClassString(trimmed);
        return {
            value: mangled === trimmed ? quasi : quasi.replace(trimmed, mangled),
            changed: mangled !== trimmed,
        };
    }

    /**
     * Mangles double-quoted class strings within an interpolation.
     *
     * @param inner Interpolation body.
     * @returns Mangled body and change marker.
     */
    function mangleTemplateInterpolation(inner: string): MangledTemplateFragment {
        let changed = false;
        const value = inner.replace(
            /"([^"]*)"/g,
            (quoted: string, classString: string, at: number) => {
                if (isOperandString(inner, at, at + quoted.length)) return quoted;
                const mangled = mangleClassesInPlace(classString);
                if (mangled === classString) return quoted;
                changed = true;
                return `"${mangled}"`;
            },
        );
        return { value, changed };
    }

    // Pass 1: Direct className="..." / class="..." / className:"..."
    // Use separate patterns for double-quoted and single-quoted strings so that
    // class names containing single quotes (e.g. before:content-['']) are mangled
    // correctly from double-quoted strings, and vice versa.
    // (?:[^"\\]|\\.)*  — proper JS string literal matcher: accepts any char except
    // `"` and `\`, OR a backslash followed by any char (handles \" \\  \n etc.).
    // Naive [^"]* broke on class names with embedded escaped quotes such as
    // before:content-['""'] which the pre-plugin emits as "before:content-['\"\"']".
    // A string an operator follows starts an expression (`className:"a"===k?…`)
    // and is an operand, not the value: Pass 2 reads that expression.
    /**
     * Rename one `class=` / `className:` string that is the whole value.
     * @param match - The attribute or property with its string.
     * @param classes - The string's text.
     * @param offset - Where the match starts.
     * @param whole - The text being rewritten.
     * @returns The renamed match, or the match as written.
     */
    const renameWholeValue = (
        match: string,
        classes: string,
        offset: number,
        whole: string,
    ): string => {
        if (startsExpression(whole, offset + match.length)) return match;
        const mangled = mangleClassString(classes);
        return mangled === classes ? match : match.replace(classes, mangled);
    };
    let result = code
        .replace(/(?:class(?:Name)?|sz)[:=]\s*"((?:[^"\\]|\\.)*)"/g, renameWholeValue)
        .replace(/(?:class(?:Name)?|sz)[:=]\s*'((?:[^'\\]|\\.)*)'/g, renameWholeValue);

    // Pass 1.5: Template literal quasi (static) segments in className:`...`
    // Generated by the pre-plugin for sz objects with ternary property values, e.g.:
    //   sz={{ display: 'flex', flexDir: isRow ? 'row' : 'col' }}
    //   → className={`flex items-center ${isRow ? "flex-row" : "flex-col"}`}
    // In minified client bundles:    className:`flex items-center ${isRow?"flex-row":"flex-col"}`
    // In unminified SSR bundles:     className: `flex items-center ${isRow?"flex-row":"flex-col"}`
    // The \s* allows the optional space after the colon that appears in unminified SSR output.
    // Pass 1 skips template literals (only targets "..." strings).
    // Pass 2 mangles the quoted parts of the ternary but leaves the quasi text unmangled.
    result = result.replace(/className:\s*`([^`]+)`/g, mangleClassTemplate);

    // Pass 2: className:EXPR with ternary operators containing quoted strings.
    // Handles all forms produced by the compiler:
    //   - Simple ternary:          className:cond?"class-a":"class-b"
    //   - Ternary in call arg:     className:r(cond?"class-a":"class-b")
    //   - Leading static + ternary:className:r("static",cond?"class-a":"class-b")
    //   - Multi-arg combos:        className:r("z",pe&&"p-4",cond?"rounded-xl":"scale-75")
    //
    // Uses character-level balanced-paren scanning to extract the full expression so
    // that commas inside nested call args do NOT prematurely stop extraction (the old
    // regex `[^,;}\])\n]+` stopped at the first `,`, missing ternaries after a leading
    // static argument).
    //
    // Skip `className:"..."`, `className:'...'`, `className:\`...\`` — Pass 1/1.5
    // handle those; re-mangling would corrupt already-mangled tokens.

    /**
     * Mangles every double-quoted class string inside a ternary expression.
     * @param expr - expression known to sit in a class-attribute position
     * @returns mangled expression, or null when nothing changed
     */
    function mangleTernaryClassStrings(expr: string): string | null {
        // Only process if there is a ternary operator — otherwise leave untouched
        // (e.g. className:someVar has no quoted strings to mangle anyway).
        const qIdx = expr.indexOf('?');
        if (qIdx === -1 || !expr.slice(qIdx).includes(':')) {
            return null;
        }
        let changed = false;
        const mangled = expr.replace(/"([^"]*)"/g, (qm: string, inner: string, at: number) => {
            if (isOperandString(expr, at, at + qm.length)) return qm;
            const mangledStr = mangleClassesInPlace(inner);
            if (mangledStr !== inner) {
                changed = true;
                return `"${mangledStr}"`;
            }
            return qm;
        });
        return changed ? mangled : null;
    }

    const staticString = /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/y;

    /**
     * Whether the string literal at `start` is followed by an operator.
     * @param text - The code being rewritten.
     * @param start - Index of the opening quote.
     * @returns True when the string begins a longer expression.
     */
    function leadsExpression(text: string, start: number): boolean {
        staticString.lastIndex = start;
        return staticString.test(text) && startsExpression(text, staticString.lastIndex);
    }

    /**
     * Pass 2: each `className:EXPR` with a ternary. A lone static string or a
     * template is Pass 1/1.5 territory; a string an operator follows starts an
     * expression Pass 1 skipped, so it is read here.
     *
     * @param text - The code being rewritten.
     * @returns The code with each such expression's branches renamed.
     */
    function manglePropertyExpressions(text: string): string {
        const marker = 'className:';
        let searchFrom = 0;
        let out = '';
        while (searchFrom < text.length) {
            const idx = text.indexOf(marker, searchFrom);
            if (idx === -1) return out + text.slice(searchFrom);
            const afterColon = idx + marker.length;
            out += text.slice(searchFrom, afterColon);
            // Skip optional space (unminified SSR form: "className: `...")
            let exprStart = afterColon;
            while (text[exprStart] === ' ') exprStart++;
            if (isPass1Value(text, exprStart)) {
                searchFrom = afterColon;
                continue;
            }
            const j = scanClassExpression(text, afterColon);
            const expr = text.slice(afterColon, j);
            out += mangleTernaryClassStrings(expr) ?? expr;
            searchFrom = j;
        }
        return out;
    }

    /**
     * Whether the value at `at` is one Pass 1/1.5 already read: a template, or
     * a string no operator follows.
     *
     * @param text - The code being rewritten.
     * @param at - Index of the value's first character.
     * @returns True when Pass 2 leaves it alone.
     */
    function isPass1Value(text: string, at: number): boolean {
        const firstChar = text[at];
        if (firstChar === '`') return true;
        return (firstChar === '"' || firstChar === "'") && !leadsExpression(text, at);
    }

    // Pass 2.5: class values passed as the argument AFTER a quoted "class" /
    // "className" attribute-name string. Produced by SolidJS compilation of
    // dynamic class expressions, on both lanes:
    //   SSR:    ssrAttribute("class", cond?"class-a":"class-b", false)
    //   client: l(el, "className", cond?"class-a":"class-b")
    // Pass 1/2 miss these because the attribute name is itself a string
    // literal (`"class",`), not a `class=`/`className:` prefix. The marker
    // requires the trailing comma so quoted object KEYS (`"className": x`)
    // never match, and the ternary requirement plus class-position context
    // keep rewrites scoped exactly like Pass 2.
    const staticClassString = /"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'/y;

    /**
     * The lone static string at `at`, renamed per token as Pass 1 does, with
     * the index after it; null when there is none, or an operator follows it
     * and it is an operand of a longer expression.
     *
     * @param text - The code being rewritten.
     * @param at - Index of the argument's first character.
     * @returns The renamed literal and its end, or null.
     */
    function renameLoneString(text: string, at: number): { literal: string; end: number } | null {
        const quote = text[at];
        if (quote !== '"' && quote !== "'") return null;
        staticClassString.lastIndex = at;
        const match = staticClassString.exec(text);
        if (match === null || startsExpression(text, staticClassString.lastIndex)) return null;
        const classes = match[1] ?? String(match[2]);
        return {
            literal: `${quote}${mangleClassString(classes)}${quote}`,
            end: staticClassString.lastIndex,
        };
    }

    /**
     * Pass 2.5: the class value after a quoted `"class"` / `"className"`
     * attribute-name argument.
     *
     * @param text - The code being rewritten.
     * @returns The code with each such value renamed.
     */
    function mangleAttributeArguments(text: string): string {
        const markerRe = /"class(?:Name)?"\s*,\s*/g;
        let out = '';
        let copiedTo = 0;
        for (let m = markerRe.exec(text); m !== null; m = markerRe.exec(text)) {
            const exprStart = m.index + m[0].length;
            const lone = renameLoneString(text, exprStart);
            if (lone !== null) {
                out += text.slice(copiedTo, exprStart) + lone.literal;
                copiedTo = lone.end;
                markerRe.lastIndex = lone.end;
                continue;
            }
            // A template is left as written.
            if (text[exprStart] === '`') continue;
            const j = scanClassExpression(text, exprStart);
            const mangled = mangleTernaryClassStrings(text.slice(exprStart, j));
            if (mangled !== null) {
                out += text.slice(copiedTo, exprStart) + mangled;
                copiedTo = j;
            }
            markerRe.lastIndex = j;
        }
        return copiedTo > 0 ? out + text.slice(copiedTo) : text;
    }

    result = manglePropertyExpressions(result);
    result = mangleAttributeArguments(result);

    // Pass 4: compiled szs slot maps. The compiler replaces `szs={{...}}` with
    // `szsc={{ header: "bg-gray-100" }}`, which bundles to
    // `szsc: { header: "bg-gray-100", ... }` (a flat map of class strings) —
    // none of the passes above match it: the values sit after a `:`, not a
    // className= prefix or a helper-argument separator. The `szsc:` key makes
    // the context unambiguous, so each quoted value is mangled per-token like
    // Pass 1 (known classes swapped, unknown left, already-mangled tokens are
    // not map keys so double-mangling cannot happen).
    result = result.replace(/\bszsc:\s*\{([^{}]*)\}/g, (whole: string, body: string) => {
        const mangledBody = mangleQuotedStringLiterals(body, mangleClassString);
        return whole.replace(body, mangledBody);
    });

    return result;
}

/**
 * Mangle the inner text of every `"…"` / `'…'` string literal in `body`,
 * leaving everything else verbatim. Linear single forward pass replacing the
 * two `/("|')((?:[^\1\\]|\\.)*)\1/g` replaces — those "unrolled" string regexes
 * are linear WITHIN a match but quadratic ACROSS search positions (the `/g`
 * scan retries from every quote when a literal is unterminated), which a ReDoS
 * checker flags. A backslash escapes the next character inside a literal, as in
 * the `\\.` alternative it replaces.
 *
 * @param body - The `szs` map body (already brace-bounded by the caller).
 * @param mangle - Per-literal transform applied to each string's inner text.
 * @returns `body` with every literal's inner text mangled.
 */
function mangleQuotedStringLiterals(body: string, mangle: (inner: string) => string): string {
    let out = '';
    let i = 0;
    while (i < body.length) {
        const quote = body[i];
        if (quote !== '"' && quote !== "'") {
            out += quote;
            i++;
            continue;
        }
        let inner = '';
        let j = i + 1;
        let closed = false;
        while (j < body.length) {
            const ch = body[j];
            if (ch === '\\') {
                // Escape: consume the backslash and the character it escapes.
                inner += ch + body.charAt(j + 1);
                j += 2;
                continue;
            }
            if (ch === quote) {
                closed = true;
                break;
            }
            inner += ch;
            j++;
        }
        if (!closed) {
            // Unterminated — the regex would not have matched here; emit the
            // opening quote and resume scanning after it.
            out += quote;
            i++;
            continue;
        }
        out += `${quote}${mangle(inner)}${quote}`;
        i = j + 1;
    }
    return out;
}

/**
 * Validates the planned global-variable alias config before plugin
 * state is created.
 *
 * @param options User plugin options.
 */
function assertGlobalVarMangleConfig(options: PartialCsszyxConfig): void {
    const config = options.production?.mangleGlobalVars;
    const errors = validateGlobalVarMangleConfig(config);
    if (errors.length > 0) {
        throw diagnosticError('mangle-global-vars-options-invalid', { form: 'schema', errors });
    }
    if (config?.enabled === true) {
        // Aliasing a property csszyx was not told about would rename
        // references it cannot see.
        if (!config.tokens || config.tokens.length === 0) {
            throw diagnosticError('mangle-global-vars-options-invalid', {
                form: 'tokens-required',
            });
        }
        // Choosing tokens by prefix needs a CSS pre-scan that does not exist yet.
        if (config.autoPrefix !== undefined && config.autoPrefix !== '') {
            throw diagnosticError('mangle-global-vars-options-invalid', { form: 'auto-prefix' });
        }
    }
}

/**
 * The error for a lane that asked a question the style model answers before
 * it read the project's stylesheets.
 *
 * Only a lane csszyx forgot to wire can get here, so the message says so
 * rather than guessing a prefix and shipping classes that style nothing.
 *
 * @param where - The function that asked, as the report names it.
 * @returns The error to throw.
 */
function unreadStylesheetsError(where: string): Error {
    return diagnosticError('internal-error', {
        where,
        detail: "the build asked for the Tailwind prefix before it read the project's stylesheets",
    });
}

/**
 * A prefix as a message names it.
 *
 * @param prefix - A prefix, or null.
 * @returns `no prefix`, or the prefix in backticks.
 */
function describePrefix(prefix: string | null): string {
    return prefix === null ? 'no prefix' : `\`${prefix}\``;
}

/**
 * How a prefix changed, by the args a prefix change's forms take: set where
 * there was none, removed, or changed from one to another.
 *
 * @param before - The prefix the modules were compiled with, or null.
 * @param after - The prefix the stylesheets set now, or null; not `before`.
 * @returns The change and the prefixes it names.
 */
function prefixChange(
    before: string | null,
    after: string | null,
): { change: 'added' | 'removed' | 'changed'; before?: string; after?: string } {
    if (before === null) return { change: 'added', after: after as string };
    if (after === null) return { change: 'removed', before };
    return { change: 'changed', before, after };
}

/**
 * Whether a file the project walk found sits in a folder of generated
 * output: a coverage report, a built Storybook, a Rust `target/`. Their
 * pages are not the app, and their `<style>` blocks select on nothing it
 * renders. Read below the walked folder, so a project that itself lives
 * under a folder named `target` is not skipped whole.
 *
 * Asked of walk-found files only: a module a bundler transforms is the
 * app's wherever it lives.
 *
 * @param file - Its path.
 * @param base - The folder the walk started from.
 * @returns True when a folder below the base is one of those.
 */
function inGeneratedOutput(file: string, base: string): boolean {
    return belowGeneratedOutput(path.relative(base, file));
}

/**
 * Whether a path relative to a walked folder sits in generated output; see
 * {@link inGeneratedOutput}.
 *
 * @param relative - The path below the walked folder.
 * @returns True when one of its folders is generated output.
 */
function belowGeneratedOutput(relative: string): boolean {
    const below = relative.split(/[\\/]/).slice(0, -1);
    return below.some(directory => GENERATED_REPORT_DIRS.has(directory));
}

/**
 * Core factory that creates the shared state and both pre/post plugins.
 * @param options configuration options
 * @returns pre and post plugins
 */
function createCsszyxPlugins(options: PartialCsszyxConfig = {}): {
    prePlugin: UnpluginInstance<PartialCsszyxConfig, boolean>;
    postPlugin: UnpluginInstance<PartialCsszyxConfig, boolean>;
    cssPlugin: UnpluginInstance<PartialCsszyxConfig, boolean>;
} {
    assertGlobalVarMangleConfig(options);

    // Mangling is opt-IN: it obfuscates class names and, over a compressed
    // response, costs bytes rather than saving them (utility names compress far
    // better than the map that has to ship alongside them), so a build only pays
    // for it when it asks. It also has no value in a dev server: the dev CSS
    // pipeline (e.g. a separate @tailwindcss/vite) serves UN-mangled class names,
    // so applying a mangle map at runtime via `szr` would emit class names that
    // have no matching CSS — silently collapsing szv-driven layouts in
    // `vite serve` only. Forced off for `command === 'serve'` below
    // (configResolved), so dev always uses readable class names that match the
    // dev CSS. `let` because the command is only known at configResolved, and
    // decided again at each one from `mangleRequested`: a host can resolve one
    // instance for two commands (`astro build` serves for its content sync,
    // then builds), and a flag latched by the first would decide the second.
    const mangleRequested = options.production?.mangle === true;
    let manglingEnabled = mangleRequested;
    // The census maps original names to tokens, so a build that renames nothing
    // has nothing to map. It follows the RENAMING, not one feature: class
    // mangling and variable mangling are separate switches, and a dev server
    // keeps the second while turning the first off — a page whose variables
    // were renamed still needs the map that decodes them.
    const censusRequested = options.production?.hydrationCensus !== false;
    /**
     * Whether this build renamed anything the census would carry.
     *
     * Both renamings count, and they are separate switches: a dev server turns
     * class mangling off — dev CSS keeps readable class names, so a class map
     * would encode to tokens no dev rule matches — while it still rewrites CSS
     * variables. A page whose variables were renamed needs the map that
     * decodes them, whatever happened to its class names.
     *
     * @returns `true` when a class or a variable map has entries.
     */
    const censusHasContent = (): boolean =>
        (manglingEnabled && Object.keys(state.mangleMap).length > 0) ||
        Object.keys(state.varMangleMap).length > 0;
    // A dev server has no end, so anything it holds back is held back for
    // good: `closeBundle` is where the count of unlisted advisories prints,
    // and a server never reaches it. Knowing we are serving is what keeps the
    // advisory list from being suppressed with nothing said in its place.
    // Set by each resolution, like `manglingEnabled`.
    let serving = false;
    // Whether this process builds once and ends, so what it reads is the
    // project as it is and no edit follows. Set by each resolution too.
    let runsOnce = false;
    // Marked class calls the bundle pass could not read, so they run at
    // runtime instead; reported once the build has rendered every chunk.
    let classMarksMissed = 0;
    // Cross-module szv registry: filled by the prescan, refreshed per edit by
    // `refreshSzvRegistryEntry`, resolved per file. Watch lanes used to switch
    // this off because a one-shot prescan left an edited factory serving its
    // startup table; refreshing the entry removes that staleness at the source,
    // so the precompile now runs in a dev server too.
    const crossModuleRegistryEnabled = true;
    // Resolved in one place: the shared default is not merged into plugin
    // options, so every read site would otherwise have to remember the
    // fallback, and one that forgot would run a different feature than the
    // rest of the plugin. `csszyx.config` sets it over the plugin option once
    // the file is read (`applyProjectOptions`), so every lane and `csszyx
    // check` run with one value.
    let importedStaticSzEnabled = options.build?.importedStaticSz ?? DEFAULT_IMPORTED_STATIC_SZ;
    // What the last prescan collected demand under: a prescan with the setting
    // off recorded no plain object, so turning it on needs another.
    let prescannedImportedStaticSz: boolean | undefined;
    /** absPath (separator-normalized) → exported factory configs. */
    const szvCrossModuleRegistry: SzvCrossModuleRegistry = new Map();
    // absPath → the names that module re-exports from somewhere else. A barrel
    // declares nothing, so it contributes no registry entry at all; without this
    // it looked identical to a module with nothing to offer, and every consumer
    // importing through it lost the precompile.
    const szvCrossModuleForwards: CrossModuleForwardIndex = new Map();
    // Provider paths already read for sz objects this session. A module that
    // exports nothing usable is absent from the registry, so the registry alone
    // cannot answer "have I looked at this?" — without the set, every edit of a
    // file would re-read and re-parse each of its relative imports.
    const szObjectProvidersExamined = new Set<string>();
    // What a non-relative specifier stands for, read from the bundler's own
    // resolve config and the project's tsconfig. Assigned before the prescan
    // runs on each lane that has one: the prescan decides which modules to read
    // using this table, and the transform looks them up using the same table,
    // so a late assignment would collect a demand nothing later resolves.
    let specifierAliases: SpecifierAlias[] = [];
    // How the Vite lane's Tailwind resolves an `@import` that is not a path,
    // through Vite's resolver; unset on every lane whose Tailwind fails on one.
    let stylesheetImportResolver: ViteStylesheetResolver | undefined;
    let stylesheetImportCandidates: StylesheetImportCandidates | undefined;
    // Class names the mangler must never produce as a token, so a short alias
    // can't collide with a literal class in non-csszyx CSS (hybrid builds). Comes
    // from config, so it is available identically at every finalizeMangleMap call
    // site (buildEnd / transformIndexHtml / generateBundle / processAssets) — the
    // reason a config exclude-list is consistent where a bundle-CSS scan would not.
    const mangleReserved = new Set(options.production?.mangleExclude ?? []);
    // Classes that keep their name. Compiled here so a bad entry fails when
    // the plugin is created, not on the first production build that reads it.
    const manglePreserve = compileManglePreserve(options.production?.manglePreserve);
    // The no-match report fires once per build: the map is computed several
    // times (freeze, census check, finalize) from the same census.
    let manglePreserveNoMatchWarned = false;
    // True once the class map is settled and every later consumer must read it
    // rather than rebuild it. Set on the Vite build lane only, because that is
    // the lane where CSS bytes are hashed during the transform phase and so
    // have to be mangled there. See freezeMangleMap.
    let mangleMapFrozen = false;
    // Whether the prescan walk met a module the RSC boundary check would
    // start from: a `'use server'` directive or an App Router entry.
    let prescanSawServerModule = false;
    // Set for a one-shot production build whose walk saw no server module.
    // The records exist only to walk imports from server modules at build
    // end, so with none there is nothing to walk from; building them was a
    // regex import scan of every module (1.7 s of an 18 000-file build). A
    // watch build keeps them: an edit can turn a module into a server module
    // after the walk. The lanes with no walk never set this.
    let skipRscRecords = false;
    // Files of the last prescan the transform cache did not answer; printed
    // with the `prescan:batch` trace so a cache that stopped hitting is visible.
    let lastPrescanCacheMisses = 0;
    // The census the frozen map was built from, kept to name what arrived late
    // if the `buildEnd` check finds the map would come out different now.
    let frozenOwnedClasses: ReadonlySet<string> = new Set<string>();
    let frozenAuthoredClasses: ReadonlySet<string> = new Set<string>();
    let frozenUnmarkedClasses: ReadonlySet<string> = new Set<string>();
    /**
     * Per module, every name its text could hand a class list outside the
     * strings the compiler marked. The chunk pass renames only marked strings,
     * so a class one of these names leaves the map, and its CSS keeps the name
     * the unmarked code writes (ADR 0034).
     */
    const unmarkedNamesByFile = new Map<string, { digest: string; names: ReadonlySet<string> }>();
    // True while the CSS rewrite runs in the transform phase (Vite build lane).
    // The output hook then leaves CSS assets alone: rewriting them a second
    // time would re-measure every asset and report every class as externally
    // owned, because the first pass already renamed them.
    let cssRewrittenInTransform = false;
    // Every stylesheet the project walk read, used to plan global-var aliases
    // before the first CSS module is transformed.
    let projectCssFiles: readonly string[] = [];
    // The `.gitignore` files the walk that found them applied.
    let projectGitignoreFiles: readonly string[] = [];
    /**
     * Stylesheets the prescan found imported from JavaScript, which the `.css`
     * walk cannot see when an app keeps no stylesheet of its own.
     */
    let jsImportedCssFiles: readonly string[] = [];
    /**
     * What the project's stylesheets say, read once before anything reaches the
     * engine. Undefined until a lane has read them: `createCompilerOptions`
     * refuses to run without it, because an unread prefix lowers every class
     * to a name the project serves no CSS for.
     */
    let styleModel: ProjectStyleModel | undefined;
    /**
     * What sources select on outside stylesheets: arbitrary variants and
     * `<style>` blocks. `styleModel` always carries their union.
     */
    const sourceHooks = new SourceHookRegistry(
        () => loadContentScanner(state.rootDir),
        () => activeParser().parser,
    );
    /** The registry key of Tailwind's own scan; no file path starts with a NUL. */
    const TAILWIND_SCAN_HOOKS = '\0tailwind-scan';
    /**
     * Merges the prescan asked for while it lowered every file. They wait
     * until every file's hooks are read: a hook in the last file can keep a
     * class in the first.
     */
    let heldMerges: HeldMerge[] | null = null;
    /**
     * Classes each file's merge removed. A build that meets a rule selecting on
     * one of them after the merge has already shipped the loss, so it stops.
     */
    const mergeRemovedClasses = new Map<string, string[]>();
    /** The Vite dev server, to send every module through again. */
    let devServer: ViteDevServer | undefined;
    // The stylesheets the last opened model read, and those its roots import.
    // A webpack build depends on them, so an edit to one rebuilds even when no
    // module imports it.
    let styleModelFiles: readonly string[] = [];
    // The size and time of each of those files when they were last read, so a
    // rebuild on a lane with no watcher of its own can tell one changed.
    let styleModelStamps = new Map<string, string>();
    // Set when a watch rebuild finds the prefix changed under modules it
    // keeps; reported on every rebuild until the prefix is back.
    let styleModelRebuildError: CsszyxError | null = null;
    // Ownership evidence gathered while CSS modules were rewritten, reported
    // once from the output hook where the whole picture exists.
    const transformMangledSources = new Set<string>();
    const transformExternalClasses = new Set<string>();
    const transformAttributeSelectors = new Map<string, ClassAttributeSelector>();
    // The runtime mangle map has ONE delivery: a registration module inside
    // the JS bundle. It needs no CSP exception, and it reaches pages the build
    // does not own — which the inline installer it replaced could not. A
    // config still setting the removed delivery option hears about it once,
    // rather than having it silently ignored.
    // Read through a record view: the key is gone from `ProductionConfig`, so
    // a typed config cannot set it — but a `vite.config.js`, a JSON-built
    // config, or an object widened through `as any` still can, and those are
    // exactly the authors who would never hear that it stopped doing anything.
    if (
        (options.production as Record<string, unknown> | undefined)?.mangleMapDelivery !== undefined
    ) {
        console.warn(removedMangleMapDeliveryMessage());
    }
    // Same shape, same reason: the key is gone from `ProductionConfig`, but
    // `csszyx init` wrote it into configs for four releases, so the ones still
    // carrying it are exactly the ones that never hear anything.
    if ((options.production as Record<string, unknown> | undefined)?.injectChecksum !== undefined) {
        console.warn(removedInjectChecksumMessage());
    }
    // Weighs the map against the CSS it bought. Counts channels that actually
    // shipped rather than the ones a build could have used: a library build
    // emits no HTML, so charging for a channel the build did not use would
    // overstate the cost.
    const sizeAccount: MangleSizeAccount = createMangleSizeAccount();
    // User can raise/lower the AST node budget per build via the existing
    // `BuildConfig.astBudgetLimit` field in @csszyx/types. Undefined here =
    // compiler falls back to the default 50 000 in @csszyx/compiler.
    const astBudgetOverride = options.build?.astBudgetLimit;
    // The prescan is the build's ONLY safelist source under Tailwind
    // `source(none)`: a file the budget bails contributes zero classes and its
    // CSS silently never exists. Engines also count AST nodes differently, so a
    // real page file can trip the 50k default under one engine and pass under
    // another (a parser-flip safelist divergence, field-reported). The prescan
    // is a one-shot batch over sz-bearing files where correctness outranks the
    // per-file latency the default cap protects, so it runs with a 10× budget;
    // an explicit `build.astBudgetLimit` still wins in both lanes.
    const prescanAstBudget = astBudgetOverride ?? 500_000;
    const cacheRequested = (options.build?.cache ?? DEFAULT_BUILD_CONFIG.cache) !== false;
    const cacheVersionsKnown =
        PLUGIN_VERSION !== UNKNOWN_PACKAGE_VERSION && COMPILER_VERSION !== UNKNOWN_PACKAGE_VERSION;
    const cacheEnabled = cacheRequested && cacheVersionsKnown;
    const varMangleMapMaxBytes = resolveVarMangleMapMaxBytes();
    const globalVarMangleConfig = options.production?.mangleGlobalVars;
    const globalVarSourceTrackingEnabled = shouldTrackGlobalVarSources(globalVarMangleConfig);
    const globalVarAliasPrefix = globalVarMangleConfig?.aliasPrefix ?? CSSZYX_GLOBAL_ALIAS_PREFIX;
    const earlyGlobalVarAliasEntries = createEarlyGlobalVarAliasEntries(
        globalVarMangleConfig,
        globalVarAliasPrefix,
        options.build?.parser,
    );
    if (cacheRequested && !cacheVersionsKnown && !_hasWarnedTransformCacheVersion) {
        _hasWarnedTransformCacheVersion = true;
        console.warn(diagnosticMessage('transform-cache-disabled', {}));
    }
    // Source locations opted into compilation by path (relaxes the /packages/
    // hard-ignore + adds prescan roots). Resolved to absolute realpath'd dirs
    // lazily once the project root is known (configResolved / beforeCompile),
    // because the entries resolve relative to that root.
    const compileSources = options.compileSources ?? [];
    // The stylesheets this build loads, when the author named them. Resolved
    // against the project root once it is known, like `compileSources`.
    const tailwindStylesheets = [options.tailwindStylesheet ?? []].flat();
    // `quiet` mutes csszyx build warnings (e.g. to focus on another tool's
    // output). Errors that throw are unaffected — only warnings are silenced.
    // `'nudges'` keeps the reports that say output is missing.
    const quiet = resolveQuietMode(options.quiet);
    // An option the plugin does not read is silent, so whatever it was set for
    // simply does not happen — the renamed `compilePackages` cost a field user
    // an afternoon exactly that way. Reported at the top, before any build
    // output, because it explains everything that follows. NOT `devOnly`: a
    // production build is where the missing behaviour actually costs something.
    const unknownConfigKeys = findUnknownConfigKeys(options);
    if (unknownConfigKeys.length > 0) {
        emitWarning(unknownConfigKeysMessage(unknownConfigKeys));
    }
    // A `mangleExclude` name with a `-` in it was meant as "keep this class"
    // by everyone who ever wrote one; it reserves a token that is never
    // allocated and does nothing. Say so, and name the option that does it.
    const excludeNeverTokens = mangleExcludeNeverTokenEntries(mangleReserved);
    if (excludeNeverTokens.length > 0) {
        emitWarning(mangleExcludeNeverTokenMessage(excludeNeverTokens));
    }
    /**
     * Emit a csszyx build warning, unless `quiet` mutes all of them. `devOnly`
     * additionally suppresses it in production — for usage nudges that should not
     * noise a host app's production build (a csszyx-output defect is NOT devOnly).
     *
     * @param message - The warning text (already `[csszyx]`-prefixed).
     * @param opts - Emission options.
     * @param opts.devOnly - Suppress this warning in a production build.
     */
    function emitWarning(message: string, opts: { devOnly?: boolean } = {}): void {
        if (
            shouldEmitWarning(quiet, opts.devOnly ?? false, process.env.NODE_ENV === 'production')
        ) {
            console.warn(message);
        }
    }
    /** What the latest project-wide `@theme` walk found, for `build.themeTypes`. */
    let discoveredTheme: { theme: ParsedTheme | null; files: readonly string[] } = {
        theme: null,
        files: [],
    };
    /**
     * The policy of the project last loaded, by root, so every hook shares one
     * read, and the files it was read from, taken before the load.
     */
    let diagnosticPolicyLoad:
        | { root: string; policy: Promise<DiagnosticPolicy>; inputs: DiagnosticPolicyInput[] }
        | undefined;
    /**
     * The policy every report of this instance reads, once its load settled.
     * Each lane awaits the load in its first hook, before any transform.
     */
    let diagnosticPolicy: DiagnosticPolicy = createDiagnosticPolicy();
    /** The config file a message tells the user to edit: theirs, or the one init would write. */
    let diagnosticConfigName = 'csszyx.config';
    /** What this instance listed, per file version, and the cap per id. */
    const diagnosticLimiter = createDiagnosticLimiter();
    /** Prints what the cap held back: at a build's end, or after a dev server's burst. */
    const capFlush = createCapFlush(diagnosticLimiter);
    /**
     * The classes `sz` emitted, per project-relative file, as of each file's
     * latest transform, each with where its key is written when the engine
     * recorded it. A build asks the design system about them for the
     * `dead-class` report, and names the first file that emits each one.
     */
    const szClassesByFile = new Map<string, ReadonlyMap<string, DeadClassSite>>();

    /**
     * The `_` the author wrote in an `sz` value, per project-relative file, as
     * of each file's latest transform: the `underscore-space` facts, which the
     * build asks the project's Tailwind about with the dead classes.
     */
    const underscoreSitesByFile = new Map<string, UnderscoreSite[]>();

    /**
     * Record what one transform of a file emitted, replacing its last answer.
     *
     * The engine places a class at its key only in a first pass, and only for
     * an object a merge reads (two classes or more); any other class is named
     * by its file alone.
     *
     * @param file - The file or bundler id.
     * @param result - The transform, merged or not.
     */
    function recordSzClasses(file: string, result: SourceTransformResult): void {
        const relative = projectRelative(moduleIdPath(file));
        const first = objectRuleOutputs.get(result) ?? result;
        szClassesByFile.set(relative, szClassSites(relative, result.classes, first));
        // Few values carry an `_`, so their positions are resolved here
        // rather than when a site is named.
        const facts = underscoreFactsOf({
            underscoreValues: result.underscoreValues ?? first.underscoreValues,
        });
        if (facts.length === 0) underscoreSitesByFile.delete(relative);
        else
            underscoreSitesByFile.set(
                relative,
                facts.map(fact => ({ ...fact, file: relative })),
            );
    }

    /**
     * Print the sites whose `_` every root that serves the class reads as a
     * space, at the level the project's policy gives `underscore-space`.
     *
     * @param model - The opened style model.
     * @returns How many were held back.
     */
    function reportUnderscoreSites(model: ProjectStyleModel): number {
        const sites = sortStrings(underscoreSitesByFile.keys()).flatMap(
            file => underscoreSitesByFile.get(file) as UnderscoreSite[],
        );
        const findings =
            sites.length === 0
                ? []
                : underscoreSpaceFindings(sites, classes => model.cssPerRoot(classes));
        const { lines, held } = reportUnderscoreSpaces(findings, {
            policy: diagnosticPolicy,
            quiet,
            holdInfo: shouldHoldAdvisories(quiet, serving, process.env.NODE_ENV),
            limiter: diagnosticLimiter,
        });
        for (const line of lines) console.warn(line);
        return held;
    }

    /**
     * Each emitted class and every site, in path order, that emits it.
     *
     * @returns Class to sites.
     */
    function szClassOrigins(): Map<string, DeadClassSite[]> {
        const origins = new Map<string, DeadClassSite[]>();
        for (const file of sortStrings(szClassesByFile.keys())) {
            // Every key read here was set with a map.
            for (const [className, site] of szClassesByFile.get(file) as ReadonlyMap<
                string,
                DeadClassSite
            >) {
                const sites = origins.get(className);
                if (sites === undefined) origins.set(className, [site]);
                else sites.push(site);
            }
        }
        return origins;
    }

    /**
     * Print the `sz` classes the design system serves no CSS for, at the level
     * the project's policy gives `dead-class`. Never fails the build.
     *
     * @param model - The opened style model.
     */
    function reportDeadClasses(model: ProjectStyleModel): void {
        const findings = findDeadSzClasses(model, szClassOrigins());
        const { lines, held } = reportDeadSzClasses(findings, {
            policy: diagnosticPolicy,
            quiet,
            holdInfo: shouldHoldAdvisories(quiet, serving, process.env.NODE_ENV),
            limiter: diagnosticLimiter,
        });
        for (const line of lines) console.warn(line);
        state.suppressedAdvisories += held + reportUnderscoreSites(model);
        if (serving) capFlush.schedule();
    }

    /**
     * Read the project's `csszyx.config` once per root and per version of the
     * files it is read from, printing what is wrong with it.
     *
     * Called from the first hook on each lane that knows the root — Vite
     * `configResolved`, webpack `beforeCompile`, the shared `buildStart` — so
     * a misspelt id is reported before any build output, once. A problem is a
     * config warning, muted by `quiet: true` like the others; the build never
     * fails on it.
     *
     * webpack's `beforeCompile` and the `buildStart` of `rollup -w`,
     * `vite build --watch` and an esbuild context run again for each rebuild,
     * so this is where those sessions see an edit: once the config, or a
     * module it imports, is not what the policy was read from, it is read
     * again, and every finding already listed is said again at its new level.
     *
     * @param root - The project root.
     * @returns The policy; the defaults when the project has no config.
     */
    function loadProjectDiagnosticPolicy(root: string): Promise<DiagnosticPolicy> {
        const known = diagnosticPolicyLoad;
        const stale = known?.root === root && !diagnosticPolicyInputsCurrent(root, known.inputs);
        if (stale) diagnosticLimiter.reset();
        if (known?.root !== root || stale) {
            // Before the load, so an edit made while it runs reads as a change.
            const inputs = diagnosticPolicyInputs(root);
            const policy = loadCurrentDiagnosticPolicy(root, inputs).then(loaded => {
                if (loaded.file !== null && loaded.problems.length > 0) {
                    emitWarning(
                        diagnosticConfigProblemsMessage(
                            path.basename(loaded.file),
                            loaded.problems,
                        ),
                    );
                }
                diagnosticPolicy = loaded.policy;
                applyProjectOptions(loaded.policy);
                diagnosticConfigName =
                    loaded.file === null
                        ? csszyxConfigFileNameFor(root, {
                              typescript: fs.existsSync(path.join(root, 'tsconfig.json')),
                          })
                        : path.basename(loaded.file);
                return loaded.policy;
            });
            diagnosticPolicyLoad = { root, policy, inputs };
        }
        return (diagnosticPolicyLoad as { policy: Promise<DiagnosticPolicy> }).policy;
    }

    /**
     * Take the keys `csszyx.config` sets beside `diagnostics` over the plugin
     * options of the same name, and say when the two disagree.
     *
     * @param policy - The policy just loaded.
     */
    function applyProjectOptions(policy: DiagnosticPolicy): void {
        const fromConfig = policy.options.importedStaticSz;
        const fromPlugin = options.build?.importedStaticSz;
        importedStaticSzEnabled = projectImportedStaticSz(fromConfig, fromPlugin);
        const conflict = importedStaticSzConflictMessage(
            fromConfig,
            fromPlugin,
            'the plugin options (`build.importedStaticSz`)',
        );
        if (conflict !== null) emitWarning(conflict);
    }

    /**
     * Read the project's `csszyx.config` again, after a session saw it change.
     *
     * Its problems are said again, and so is every finding already listed:
     * the edit gave each one a new level.
     *
     * @param root - The project root.
     * @returns The new policy.
     */
    function reloadProjectDiagnosticPolicy(root: string): Promise<DiagnosticPolicy> {
        diagnosticPolicyLoad = undefined;
        diagnosticLimiter.reset();
        return loadProjectDiagnosticPolicy(root);
    }

    /**
     * The files the current policy goes out of date with: every name the
     * config can have and each module the config imports.
     *
     * @returns Absolute paths.
     */
    function diagnosticPolicyFiles(): string[] {
        return diagnosticPolicyWatchFiles(state.rootDir, diagnosticPolicyLoad?.inputs ?? []);
    }

    /**
     * Follow edits to `csszyx.config`, and to each module it imports, on a
     * dev server: read it again, settle the dead-class report under it, and
     * send every module through again so each finding is listed at its new
     * level.
     *
     * Every name the file can have is watched, so creating or deleting one
     * counts as well as editing it; after each read, the modules it imports
     * now are watched too, wherever they are.
     *
     * Events that arrive together are one edit: an editor that saves by
     * replacing the file reports a delete and a create, and reading each
     * printed two lines and reloaded the page twice. A read waits until the
     * events stop for {@link CONFIG_EDIT_SETTLE_MS}, and reads run one after
     * another, so each line is said in the order the edits were made.
     *
     * @param server - The dev server.
     */
    function followConfigFileEdits(server: ViteDevServer): void {
        // Vite resolves the config, and with it the root, before it creates
        // the server; the root is still read per event, as every hook reads it.
        server.watcher.add(diagnosticPolicyFiles());
        const read = async (file: string): Promise<void> => {
            const removalLevels = mergeRemovalLevels();
            await reloadProjectDiagnosticPolicy(state.rootDir);
            server.watcher.add(diagnosticPolicyFiles());
            // The registry holds plain objects only when the prescan ran with
            // the setting on, so a change to it reads the project again.
            if (prescannedImportedStaticSz !== importedStaticSzEnabled) {
                await prescanAndWriteClasses();
            }
            if (mergeTableSettled) await computeUnservedClasses();
            recompileEveryModule(server);
            // Ungated, like the prefix line: a reload that drops the
            // page's state with no explanation would be its own surprise.
            console.warn(
                diagnosticMessage('project-reload', { form: 'config' }, projectRelative(file)),
            );
            // Said at start only, so said again when the edit moved it.
            if (mergeRemovalLevels() !== removalLevels) reportMergeRemovals(false);
        };
        let reads: Promise<void> = Promise.resolve();
        let settling: NodeJS.Timeout | undefined;
        const follow = (file: string): void => {
            // In any spelling the file system reads as the same file.
            const resolved = path.resolve(file);
            if (!diagnosticPolicyFiles().some(name => samePath(state.rootDir, name, resolved))) {
                return;
            }
            clearTimeout(settling);
            settling = setTimeout(() => {
                reads = reads.then(() => read(file));
            }, CONFIG_EDIT_SETTLE_MS);
            settling.unref();
        };
        for (const event of ['add', 'change', 'unlink'] as const) server.watcher.on(event, follow);
    }
    // Graceful degradation: when `rust` is only the DEFAULT (not opted into) and no
    // prebuilt native binary is installed for this platform (unsupported arch,
    // optional deps omitted, or a cross-platform frozen lockfile), fall back to
    // the wasm build of the same engine — same output, only parse speed
    // differs — with a one-time warning,
    // instead of hard-failing a build the user never asked to run on `rust`. An
    // EXPLICIT `rust` (env or config) keeps its loud-failure contract.
    //
    // Resolved on first use, not when the factory runs: the module builds a
    // default instance with no options when it is imported, and probing the
    // native engine there threw a stale native binary's `engine-version-skew`
    // before the config that picks the wasm build was read.
    const parserInput: Parameters<typeof resolveParserMode>[0] = {
        configParser: options.build?.parser,
        envParser: process.env.CSSZYX_PARSER,
        defaultParser: DEFAULT_BUILD_CONFIG.parser,
        isRustAvailable: isRustTransformAvailable,
        isWasmAvailable: isWasmTransformAvailable,
    };
    let parserChoice: ReturnType<typeof resolveParserMode> | undefined;
    const activeParser = (): ReturnType<typeof resolveParserMode> =>
        (parserChoice ??= resolveParserMode(parserInput));
    /**
     * The artifact the mangle helpers and the class scanner run on.
     *
     * @returns The transform's own.
     */
    const engineOptions = (): MangleEngineOptions => ({ parser: activeParser().parser });
    /**
     * Announce the engine actually in effect (and the native-binary degrade, if
     * any). Called from build-lifecycle hooks, NOT from the factory body: the
     * module exports a default plugin instance for compatibility, so the factory
     * runs at import time with default options — announcing there printed
     * `active parser: rust (native engine)` in processes whose real build was
     * configured for another engine, which cost a field user an investigation.
     * Once per resolved mode per process.
     */
    function announceActiveParser(): void {
        const { parser: parserMode, degraded: parserDegraded } = activeParser();
        if (parserDegraded && !_hasWarnedNativeFallback) {
            _hasWarnedNativeFallback = true;
            // `resolveParserMode` degrades only to the wasm build, so a
            // degraded mode is always wasm here.
            console.warn(diagnosticMessage('native-engine-unavailable', { form: 'wasm-fallback' }));
        }
        if (!_loggedActiveParsers.has(parserMode)) {
            _loggedActiveParsers.add(parserMode);
            let form: 'native' | 'wasm' | 'degraded' = 'wasm';
            if (parserDegraded) form = 'degraded';
            else if (parserMode === 'rust') form = 'native';
            // stderr (console.warn), not stdout: a consumer like @csszyx/mcp-server
            // runs a stdio JSON-RPC protocol where any stray stdout corrupts the stream.
            console.warn(diagnosticMessage('active-parser', { form }));
        }
    }
    let evictedCacheRoot: string | null = null;
    const transformMemoryCache = new Map<string, SourceTransformResult>();
    let transformMemoryCacheCodeChars = 0;
    // One-shot handoff of prescan transform results to the transform hook.
    // The two lanes intentionally never share the transform CACHE (the prescan
    // runs a larger AST budget, and a cache entry must not be served to a lane
    // whose budget could not have produced it) — but within ONE process, for
    // UNCHANGED content, the prescan result IS the hook result, so re-deriving
    // it made every cold build/dev start transform each sz-file twice.
    // Entries are keyed by normalized filename, guarded by the full source
    // sha256, and deleted on first probe (hit or miss) so the map drains as
    // the module graph loads; buildEnd and the first HMR update clear any
    // residue for files the bundler never requested.
    const prescanResultHandoff = new Map<
        string,
        { inputSha256: string; result: SourceTransformResult }
    >();

    // Merged on read: every module records its entries during the prescan and
    // again in the transform hook, and rebuilding the whole map on each of those
    // writes made the cost per module grow with the modules before it.
    const varMangleEntries = createLazyAggregate(
        buildVarMangleMap,
        Object.fromEntries(earlyGlobalVarAliasEntries) as Record<string, CssVariableMangleValue>,
    );
    const cssVarMetricTotals = createLazyAggregate(
        buildCSSVariableMetrics,
        emptyCSSVariableMetrics(),
    );
    const state: PluginState = {
        classes: new Set<string>(),
        parsedTheme: null,
        scanCssTheme: null,
        autoThemeCssFiles: [],
        sawTailwindEntry: false,
        tailwindEntryFiles: new Set<string>(),
        sawAnyCss: false,
        tailwindWarningEmitted: false,
        recoveryStripWarned: false,
        tailwindEntryScoped: false,
        contentScopeWarningEmitted: false,
        spreadWarnings: new Set<string>(),
        suppressedAdvisories: 0,
        skippedSzFiles: new Set<string>(),
        skippedSzvExportFiles: new Set<string>(),
        skipWarningEmitted: false,
        gitignoredSzFiles: new Set<string>(),
        classesCapped: false,
        ownedClasses: new Set<string>(),
        mangleEligible: [],
        authoredClasses: new Set<string>(),
        mangleMap: {},
        varMangleEntriesByFile: varMangleEntries,
        get varMangleMap() {
            return varMangleEntries.get();
        },
        cssVarMetricsByFile: cssVarMetricTotals,
        get cssVarMetrics() {
            return cssVarMetricTotals.get();
        },
        checksum: '',
        finalized: false,
        rootDir: process.cwd(),
        recoveryTokens: new Map<string, TokenData>(),
        rscModules: new Map<string, RSCModuleRecord>(),
        globalVarSourceFilesByFile: new Map<string, string>(),
        globalVarValidationResult: null,
    };
    if (earlyGlobalVarAliasEntries.length > 0) {
        state.varMangleEntriesByFile.set(GLOBAL_VAR_ALIAS_MAP_OWNER, earlyGlobalVarAliasEntries);
    }

    const SAFELIST_FILENAME = SAFELIST_FILE;
    // Module flavours included: the engine-parity harness caught the prescan
    // walk skipping `.mjs` entirely — every class in such a file was silently
    // dead under Tailwind `source(none)` on ALL engines.
    const SOURCE_EXTENSIONS: ReadonlySet<string> = new Set(SOURCE_MODULE_EXTENSIONS);

    /**
     * User exclude filters must run before any parser call. This is the escape
     * hatch for large generated source files that contain an incidental `sz`
     * marker and would otherwise trip the AST budget guard.
     *
     * @param id - Bundler file id or filesystem path.
     * @returns True when user config excludes this file.
     */
    function isUserExcluded(id: string): boolean {
        return matchesAnyPattern(id, options.exclude, state.rootDir);
    }

    /**
     * Checks the optional user include filter for source transforms.
     *
     * @param id - Bundler file id or filesystem path.
     * @returns True when the file is allowed by include config.
     */
    function isUserIncluded(id: string): boolean {
        return !options.include || matchesAnyPattern(id, options.include, state.rootDir);
    }

    /**
     * Resolves the scan cache directory for pure global-var validation.
     *
     * @returns Cache directory when build cache is enabled.
     */
    function resolveGlobalVarValidationCacheDir(): string | undefined {
        if (!cacheEnabled) {
            return undefined;
        }
        const cacheRoot = path.resolve(
            state.rootDir,
            options.build?.cacheDir ?? DEFAULT_BUILD_CONFIG.cacheDir,
        );
        return resolveGlobalVarScanCacheDir(cacheRoot);
    }

    /**
     * Validates CSS assets and observed source files before global-var output
     * rewriting is allowed to mutate a production bundle.
     *
     * @param cssAssets Bundler CSS assets.
     * @returns Validated global-var result when the feature is enabled.
     */
    function validateGlobalVarBundleInputs(
        cssAssets: GlobalVarCssAssetSource[],
    ): GlobalVarAliasValidationResult | null {
        if (globalVarMangleConfig?.enabled !== true) {
            return null;
        }
        const configuredCssAssets = collectConfiguredGlobalVarCssSources(
            state.rootDir,
            options.build?.scanCss,
        );
        const result = validateGlobalVarAliasInputs(
            createGlobalVarAliasValidationOptions({
                rootDir: state.rootDir,
                cssAssets: dedupeCssAssetsByName([...configuredCssAssets, ...cssAssets]),
                sourceFiles: buildGlobalVarSourceFiles(state),
                tokens: globalVarMangleConfig.tokens,
                autoPrefix: globalVarMangleConfig.autoPrefix,
                aliasPrefix: globalVarAliasPrefix,
                reserved: globalVarMangleConfig.reserved,
                cacheDir: resolveGlobalVarValidationCacheDir(),
                parser: activeParser().parser,
            }),
        );
        assertNoGlobalVarAliasValidationErrors(result);
        assertGlobalVarPlanMatchesEarlyAliases(result, earlyGlobalVarAliasEntries);
        return result;
    }

    /**
     * Re-checks the frozen alias plan once every source module has been seen.
     *
     * The plan is settled before the first stylesheet is rewritten, at a point
     * where no source module has been transformed — so the out-of-band usage
     * diagnostics, which read JS/JSX for references an alias cannot follow, had
     * nothing to look at. Running the same validation again here, with every
     * observed source file in hand, is what keeps that fail-closed check. Both
     * runs are held to the same config-derived alias table, so a plan that
     * changed underneath the build fails inside the validation itself.
     */
    function revalidateFrozenGlobalVarPlan(): void {
        if (!cssRewrittenInTransform) return;
        validateGlobalVarBundleInputs(collectProjectGlobalVarCssSources());
    }

    /**
     * Reads the stylesheets the project walk found, for early alias planning.
     *
     * The Vite lane cannot wait for the output bundle: by then the CSS
     * filename hash is already fixed. The same files the theme discovery
     * already walked answer the only question the planner asks of CSS — where
     * each custom property is declared.
     *
     * @returns CSS sources in stable file-name order.
     */
    function collectProjectGlobalVarCssSources(): GlobalVarCssAssetSource[] {
        const sources: GlobalVarCssAssetSource[] = [];
        for (const file of sortStrings(projectCssFiles)) {
            try {
                const snapshot = readStableTextFileSnapshotSync(file);
                sources.push({
                    fileName: file,
                    source: snapshot.source,
                    mtimeMs: snapshot.mtimeMs,
                });
            } catch {
                // A stylesheet that vanished between the walk and this read
                // contributes nothing; the planner fails closed on a token it
                // then cannot find a definition for.
            }
        }
        return sources;
    }

    /**
     * Records source text for global-var diagnostics, but only while the
     * feature that consumes it (`production.mangleGlobalVars`) is enabled.
     * The delete path (`watchChange`) stays on `recordGlobalVarSourceFile`
     * directly — clearing is always safe.
     *
     * @param filename Source filename that owns the text.
     * @param code Source text to retain.
     */
    function trackGlobalVarSourceFile(filename: string, code: string): void {
        if (!globalVarSourceTrackingEnabled) {
            return;
        }
        recordGlobalVarSourceFile(state, filename, code);
    }

    // Resolved compileSources directories (absolute, realpath'd). Filled once the
    // project root is known; recomputed if the root changes (e.g. webpack reuse).
    let compileSourceDirs: string[] = [];
    let compileSourceDirsRoot: string | null = null;

    /**
     * Resolve `compileSources` against the current project root (memoized per
     * root) and warn once about entries that did not resolve to a directory.
     */
    function refreshCompileSourceDirs(): void {
        if (compileSources.length === 0 || compileSourceDirsRoot === state.rootDir) {
            return;
        }
        compileSourceDirsRoot = state.rootDir;
        const { dirs, missing } = resolveCompileSourceDirs(state.rootDir, compileSources);
        compileSourceDirs = dirs;
        if (missing.length > 0) {
            emitWarning(
                diagnosticMessage('compile-sources-unresolved', {
                    paths: missing,
                    root: state.rootDir,
                }),
            );
        }
    }

    /**
     * Project-wide @theme discovery. Walks the project root (plus opted-in
     * compileSources dirs outside it) for .css files carrying an @theme block
     * and merges their tokens into `state.parsedTheme`, so szcn's custom-token
     * groups work without wiring.
     *
     * Runs whether or not `build.scanCss` is set. That option says which CSS
     * drives the theme's types, and this scan writes none of them. Letting it
     * also narrow the merge groups meant a project that listed one stylesheet
     * silently lost last-wins for every token declared in
     * another: both classes survive and the STYLESHEET order picks the winner
     * instead of the author's. A missing type is an autocomplete gap; a missing
     * merge group is wrong output.
     *
     * @param rootDir - project root directory to walk.
     */
    function runAutoThemeScan(rootDir: string): void {
        refreshCompileSourceDirs();
        const discovered = discoverProjectTheme(rootDir, [...compileSourceDirs], [], {
            importCandidates: stylesheetImportCandidates,
        });
        state.autoThemeCssFiles = discovered.files;
        // Every stylesheet, not only the ones with `@theme`: the global-var
        // planner needs to see each custom-property declaration in the project
        // before the first CSS module is rewritten.
        projectCssFiles = discovered.scanned;
        projectGitignoreFiles = discovered.gitignoreFiles;
        // Recomputed from both sources every time rather than merged into the
        // previous value: a token deleted from a stylesheet must disappear, and
        // accumulating into `state.parsedTheme` would keep it registered.
        discoveredTheme = { theme: discovered.theme, files: discovered.files };
        const sources = [state.scanCssTheme, discovered.theme].filter(
            (theme): theme is ParsedTheme => theme !== null,
        );
        if (sources.length > 0) {
            state.parsedTheme = mergeThemes(sources);
        }
    }

    /**
     * Write the file `build.themeTypes` names from the stylesheets the walk
     * found, unless `build.scanCss` lists the ones that count: that scan wrote
     * it. Called once the walk is settled, so a theme behind an aliased
     * `@import` is never written by halves.
     *
     * A project with no `@theme` at all keeps its file while a server or a
     * watch runs: a rename reaches them as a delete first.
     *
     * @param rootDir - project root directory.
     */
    function writeDiscoveredThemeTypes(rootDir: string): void {
        const themeTypes = options.build?.themeTypes;
        const { theme, files } = discoveredTheme;
        if (!themeTypes || options.build?.scanCss) return;
        publishThemeTypes(
            { rootDir, theme: theme ?? mergeThemes([]), sourceFiles: files, themeTypes, runsOnce },
            emitWarning,
        );
    }

    /**
     * Checks built-in directories that csszyx never transforms.
     *
     * @param id - Bundler file id or filesystem path.
     * @returns True when the file should be skipped regardless of user filters.
     */
    function isHardIgnored(id: string): boolean {
        refreshCompileSourceDirs();
        return isHardIgnoredPath(id, compileSourceDirs);
    }

    /**
     * Checks whether a source module should enter the csszyx AST transform.
     *
     * @param id - Bundler file id or filesystem path.
     * @returns True when csszyx should parse and transform the source file.
     */
    function shouldProcessSource(id: string): boolean {
        // `[cm]?` admits the ESM/CJS module flavours (.mjs/.cjs/.mts/.cts): the
        // engine-parity harness caught `.mjs` files being neither transformed
        // nor scanned — their sz props reached the bundle untouched and every
        // class was silently dead under Tailwind `source(none)`.
        return (
            !isHardIgnored(id) &&
            !isUserExcluded(id) &&
            isUserIncluded(id) &&
            (matchesScriptExtension(id, SOURCE_MODULE_EXTENSIONS) ||
                templateFrameworkOf(id) !== null)
        );
    }

    /**
     * Checks whether a CSS module should receive Tailwind safelist injection.
     *
     * @param id - Bundler file id or filesystem path.
     * @returns True when csszyx should process the CSS file.
     */
    function shouldProcessCss(id: string): boolean {
        return !isHardIgnored(id) && !isUserExcluded(id) && matchesScriptExtension(id, ['.css']);
    }

    /**
     * Runs the configured source transform. Rust is the default parser after
     * the max-speed pass and routes through the native engine; the wasm build
     * of the same engine covers machines the native addon cannot load on.
     *
     * @param source Source module contents.
     * @param filename Source filename for parser diagnostics.
     * @param astBudget Effective AST node cap for this lane; defaults to the
     *        transform-hook budget (`build.astBudgetLimit` or the compiler's
     *        50 000 default), while the prescan passes its larger cap.
     * @returns Compiler transform result.
     */
    function transformConfiguredSource(
        source: string,
        filename: string,
        astBudget?: number,
    ): SourceTransformResult {
        const compilerOptions = createCompilerOptions(astBudget);
        const effectiveFilename = normalizeSourceFilename(filename);
        const crossModuleStatics = resolveCrossModuleStaticsFor(
            szvCrossModuleRegistry,
            filename,
            source,
            specifierAliases,
            szvCrossModuleForwards,
        );
        // The registry is filled in every mode; only the REWRITE is gated, so
        // an edited factory can never serve importers a stale table.
        if (crossModuleRegistryEnabled && crossModuleStatics.szvConfigs !== undefined) {
            compilerOptions.crossModuleStatics = crossModuleStatics.szvConfigs;
        }
        if (crossModuleStatics.szObjects !== undefined) {
            compilerOptions.crossModuleSzObjects = crossModuleStatics.szObjects;
        }
        const cacheRoot = resolveTransformCacheDir(state.rootDir, options.build?.cacheDir);

        if (cacheEnabled) {
            evictTransformCacheOnce();
        }

        const cacheInput = createConfiguredTransformCacheInput(
            source,
            effectiveFilename,
            compilerOptions,
        );

        if (activeParser().parser === 'rust') {
            ensureRustTransformAvailable();
        }

        // Hoist the cache key once per transform call. The previous version
        // computed it inside the lookup block AND again inside
        // `readTransformCache` / `writeTransformCache` (each call sha256s
        // the full source), so a cold cache miss could pay three or four
        // identical hashes per file. Computing it here lets every cache
        // operation reuse the same digest.
        const cacheKey = cacheEnabled ? createTransformCacheKey(cacheInput) : null;

        if (cacheEnabled && cacheKey) {
            const cached = findConfiguredTransformCacheEntry(
                cacheRoot,
                cacheInput,
                cacheKey,
                effectiveFilename,
                astBudget,
            );
            if (cached) return withObjectRule(source, effectiveFilename, compilerOptions, cached);
        }

        lastPrescanCacheMisses++;
        const execution = runConfiguredParser(source, effectiveFilename, compilerOptions);
        if (cacheEnabled && cacheKey && execution.cacheable) {
            writeTransformCache(cacheRoot, cacheInput, execution.result, cacheKey);
            rememberTransformCacheEntry(cacheKey.key, execution.result);
        }
        return withObjectRule(source, effectiveFilename, compilerOptions, execution.result);
    }

    /**
     * The merged result of each first-pass result, and the style model it was
     * merged under. A new model — a stylesheet edit in dev — merges again.
     */
    const objectRuleMerged = new WeakMap<
        SourceTransformResult,
        { model: ProjectStyleModel; merged: SourceTransformResult }
    >();

    /**
     * Results a second pass produced, which no path should merge again, and
     * the first pass each came from: only a first pass records where each
     * class's key is written.
     */
    const objectRuleOutputs = new WeakMap<SourceTransformResult, SourceTransformResult>();

    /**
     * Every class a first pass handed the object rule. The classes it removed
     * reach no census, so a stylesheet edit is checked against these.
     *
     * Grows for the life of a dev server and is never pruned: a class an edit
     * took out of a file stays, and every stylesheet edit rebuilds the table
     * from all of them. Bounded by the classes the project ever wrote, and not
     * measured as a cost; prune by file here if a long session ever shows the
     * rebuild in a profile.
     */
    const objectRuleClasses = new Set<string>();
    /**
     * Classes the merge removed, per file, for what a build says about them.
     *
     * SET per file, not added to: it is right only because `withObjectRule`
     * runs once per first-pass result of a whole file (the `objectRuleMerged`
     * guard). A caller that merges one file in parts, or twice under different
     * results, must append here instead. A file that stops removing anything
     * keeps its old findings, which is harmless while they print only at start.
     */
    const mergeRemovals = new Map<string, MergeAuditFinding[]>();

    /**
     * Say, once at start, what the merge removed, at the level the project's
     * policy gives `merge-covered-key` and `merge-covered-class`.
     *
     * Nothing marks a removed class in the output, so an upgrade would change
     * rendering with no sign of it. At `info` (the recommended preset) one
     * line on a dev server points at the audit that lists them — per-class
     * lines would repeat on every intentional override — and a production
     * build says nothing. At `warn` or `error` (the atomic preset) each site is
     * listed with its file, line and key, in every mode.
     *
     * @param production - Whether this start is a production build.
     */
    function reportMergeRemovals(production: boolean): void {
        const held = new Map<MergeAuditKind, number>();
        const files = new Set<string>();
        for (const [file, findings] of mergeRemovals) {
            for (const finding of findings) {
                const level = diagnosticPolicy.levelOf({ rule: finding.kind, file });
                const channel = channelOfLevel(level, quiet, production || quiet !== 'off');
                if (channel === 'list' && level === 'info') {
                    held.set(finding.kind, (held.get(finding.kind) ?? 0) + 1);
                    files.add(file);
                    continue;
                }
                if (channel !== 'list') continue;
                const admitted = diagnosticLimiter.admit({
                    id: finding.kind,
                    file,
                    line: finding.line,
                    key: finding.className,
                    level,
                });
                if (!admitted) continue;
                console.warn(mergeRemovalLine(finding));
            }
        }
        if (serving) capFlush.schedule();
        if (held.size === 0) return;
        console.warn(mergeRemovalSummaryMessage(held, files.size, diagnosticConfigName));
    }

    /**
     * The level the current policy gives each class the merge removed, so a
     * session that reads the config again can tell whether the start-up
     * report would now say something else.
     *
     * @returns One token per removal, in a stable order.
     */
    function mergeRemovalLevels(): string {
        const levels: string[] = [];
        for (const [file, findings] of mergeRemovals) {
            for (const finding of findings) {
                levels.push(diagnosticPolicy.levelOf({ rule: finding.kind, file }));
            }
        }
        return levels.join(',');
    }

    /**
     * Merge a later sz key over an earlier one it covers, from the compiled CSS.
     *
     * The first pass lowers the file as it always did and reports the class
     * list of each static object in it. Each list is asked, in order, whether a
     * later class covers an earlier one, from the style model; only a file
     * where one does is lowered again with a table. The rule only ever removes
     * classes, so one more pass is enough.
     *
     * The first pass is what the transform cache keeps: it depends on the
     * source and the options, not on the CSS, so a stylesheet edit that
     * changes a signature changes the merge without invalidating the cache.
     *
     * The lists, not the file: on the docs app two classes of one file covered
     * each other in 25 of 26 files and two of one object in none of them, so
     * asking per file paid for a second pass that changed nothing.
     *
     * @param source Source module contents.
     * @param effectiveFilename Normalized source filename.
     * @param compilerOptions The options the first pass ran with.
     * @param first The first pass's result.
     * @returns The merged result, or the first pass when nothing covers.
     */
    function withObjectRule(
        source: string,
        effectiveFilename: string,
        compilerOptions: TransformSourceCodeOptions,
        first: SourceTransformResult,
    ): SourceTransformResult {
        // Off by configuration is the way back when a project's stylesheet
        // is read wrong: the first pass is what every build emitted before.
        if (options.build?.mergeCoveredClasses === false) return first;
        if (objectRuleOutputs.has(first)) return first;
        // A class this file's sz lowered to can select on another class, in
        // this file or in any other: `group: { '.shadow-md': … }`.
        if (sourceHooks.readLowered(effectiveFilename, first.classes)) followSourceHooks();
        if (heldMerges !== null) {
            heldMerges.push({ source, effectiveFilename, compilerOptions, first });
            return first;
        }
        const model = styleModel;
        const groups = mergeGroupsOf(first);
        const overrides = mergeOverridesOf(first);
        if (model === undefined || (groups.length === 0 && overrides.length === 0)) {
            return first;
        }
        const grouped = new Set([
            ...groups.flat(),
            ...overrides.flatMap(pair => [...pair.base, ...pair.over]),
        ]);
        for (const className of grouped) objectRuleClasses.add(className);
        const known = objectRuleMerged.get(first);
        if (known?.model === model) return known.merged;
        const signatureOf = (candidate: string): MergeSignature | null =>
            model.mergeSignature(candidate);
        let merged = first;
        // Asked per list before any table is built: most files hold no list a
        // merge would shorten, and they pay only these checks.
        if (
            groups.some(group => mergeRemovesFrom(group, signatureOf)) ||
            overrides.some(pair => overrideRemovesFrom(pair.base, pair.over, signatureOf))
        ) {
            mergeRemovals.set(
                projectRelative(effectiveFilename),
                mergeFindingsOf(first, projectRelative(effectiveFilename), signatureOf),
            );
            const [signatures, coverage] = createMergeSignatureTable([...grouped], signatureOf);
            merged = runConfiguredParser(source, effectiveFilename, {
                ...compilerOptions,
                mergeTable: { format: ENGINE_MERGE_TABLE_FORMAT, signatures, coverage },
            }).result;
            // A repeat the merge dropped is still on the element; only a class
            // that left its list is lost if a rule selects on it.
            mergeRemovedClasses.set(effectiveFilename, [
                ...groups.flatMap(group =>
                    removedByMerge(group, signatureOf).filter(
                        className => group.indexOf(className) === group.lastIndexOf(className),
                    ),
                ),
                ...overrides.flatMap(pair =>
                    removedByOverride(pair.base, pair.over, signatureOf).filter(
                        className => !pair.over.includes(className),
                    ),
                ),
            ]);
        }
        if (merged === first) mergeRemovedClasses.delete(effectiveFilename);
        objectRuleMerged.set(first, { model, merged });
        if (merged !== first) objectRuleOutputs.set(merged, first);
        return merged;
    }

    /**
     * Run the merges the prescan held, now that every file's hooks are read.
     *
     * @param held - The merges it held.
     * @returns Each first pass's merged result.
     */
    function releaseHeldMerges(
        held: readonly HeldMerge[],
    ): Map<SourceTransformResult, SourceTransformResult> {
        heldMerges = null;
        applySourceHooks();
        const merged = new Map<SourceTransformResult, SourceTransformResult>();
        for (const merge of held) {
            merged.set(
                merge.first,
                withObjectRule(
                    merge.source,
                    merge.effectiveFilename,
                    merge.compilerOptions,
                    merge.first,
                ),
            );
        }
        return merged;
    }

    /**
     * Hand the style model what the sources select on now.
     *
     * @returns True when that changes what the merge removes from a list it
     *          has already seen.
     */
    function applySourceHooks(): boolean {
        const model = styleModel;
        if (model === undefined) return false;
        const next = model.withSourceHooks(sourceHooks.hooksFor(model));
        const changed = objectRuleTable(model) !== objectRuleTable(next);
        styleModel = next;
        return changed;
    }

    /**
     * Follow a change in what the sources select on.
     *
     * The prescan applies once, after every file. A dev server sends every
     * module through again when the change keeps a class a module already
     * dropped; a build checks its removals once every module is read.
     */
    function followSourceHooks(): void {
        if (heldMerges !== null) return;
        if (!applySourceHooks() || !serving || devServer === undefined) return;
        const server = devServer;
        // Not from inside the transform that found the hook: invalidating the
        // graph mid-transform would drop the module being served.
        setTimeout(() => {
            void (async () => {
                if (mergeTableSettled) await computeUnservedClasses();
                recompileEveryModule(server);
            })();
        }, 0);
    }

    /**
     * Read one source's text for what it selects on.
     *
     * @param file - Its path or bundler id; a query means a part of a file,
     *        which the whole file's read already covers.
     * @param text - Its text.
     */
    function readSourceHooks(file: string, text: string): void {
        const entry = sourceHookText(file, text);
        if (entry !== null && sourceHooks.readText(entry.file, entry.text, entry.extension)) {
            followSourceHooks();
        }
    }

    /**
     * Read many sources' text for what they select on, with one scan: a walk
     * over the project, where asking Tailwind's extractor file by file cost
     * 27x the time.
     *
     * @param texts - Their texts, from `sourceHookText`.
     */
    function readSourceHooksOf(texts: readonly SourceText[]): void {
        if (sourceHooks.readTexts(texts)) followSourceHooks();
    }

    /**
     * One source's text as the hook registry reads it.
     *
     * @param file - Its path or bundler id; a query means a part of a file,
     *        which the whole file's read already covers.
     * @param text - Its text.
     * @returns The entry, or null when the source is not read for hooks.
     */
    function sourceHookText(file: string, text: string): SourceText | null {
        if (file.includes('?') || options.build?.mergeCoveredClasses === false) return null;
        return {
            file: normalizeSourceFilename(file),
            text,
            extension: path.extname(file).slice(1),
        };
    }

    // The folders the bundler writes this build to, as resolved paths. The
    // walk never reads them: a previous bundle holds every class unmarked,
    // so its census would keep each owned class out of the map. A folder
    // named `dist` or `build`, or one `.gitignore` covers, is skipped anyway.
    let buildOutputDirs: readonly string[] = [];
    const isBuildOutputDir = (folder: string): boolean =>
        buildOutputDirs.includes(path.resolve(folder));
    // Whether a file a watcher reported is one the project walk would read
    // hooks from: outside generated output and not gitignored. Rebuilt with
    // each walk, so an edit to a `.gitignore` counts from the next prescan.
    let walkReadsHooksFrom: (file: string) => boolean = () => true;
    // What the last prescan read, `@source` names included, and whether
    // `.gitignore` covers a path under a folder it walked; null on a lane
    // that has run none, which then reports no `gitignored-sz`.
    let prescanScope: {
        read: ReadonlySet<string>;
        gitignored: (file: string, directory?: boolean) => boolean;
    } | null = null;

    /**
     * What a build stops with when it removed a class a rule it read later
     * selects on: `merge-hook-late`.
     *
     * @returns The error, or null when every removal still holds.
     */
    function lateHookError(): CsszyxError | null {
        const model = styleModel;
        if (model === undefined) return null;
        for (const [file, classes] of mergeRemovedClasses) {
            const hooked = classes.find(candidate => model.mergeSignature(candidate) === null);
            if (hooked === undefined) continue;
            return diagnosticError(
                'merge-hook-late',
                { className: hooked },
                { at: projectRelative(file) },
            );
        }
        return null;
    }

    /**
     * Finds an in-memory, disk, or prescan-handoff transform result.
     * @param cacheRoot Transform cache directory.
     * @param cacheInput Full transform cache identity.
     * @param cacheKey Precomputed cache key.
     * @param effectiveFilename Normalized source filename.
     * @param astBudget Explicit prescan budget, when this is a prescan lane.
     * @returns A reusable result, or null on a cold miss.
     */
    function findConfiguredTransformCacheEntry(
        cacheRoot: string,
        cacheInput: TransformCacheKeyInput,
        cacheKey: TransformCacheKey,
        effectiveFilename: string,
        astBudget: number | undefined,
    ): SourceTransformResult | null {
        const memoryCached = transformMemoryCache.get(cacheKey.key);
        if (memoryCached) {
            transformMemoryCache.delete(cacheKey.key);
            transformMemoryCache.set(cacheKey.key, memoryCached);
            return memoryCached;
        }

        const diskCached = readTransformCache(cacheRoot, cacheInput, cacheKey);
        if (diskCached) {
            rememberTransformCacheEntry(cacheKey.key, diskCached);
            return diskCached;
        }

        if (astBudget !== undefined) return null;
        const handoff = prescanResultHandoff.get(effectiveFilename);
        if (!handoff) return null;
        prescanResultHandoff.delete(effectiveFilename);
        return handoff.inputSha256 === cacheKey.inputSha256 ? handoff.result : null;
    }

    /**
     * Runs the selected parser and marks fallback output as non-cacheable.
     * @param source Source module contents.
     * @param effectiveFilename Normalized source filename.
     * @param compilerOptions Compiler options.
     * @returns Transform result plus whether it is safe under the configured cache key.
     */
    function runConfiguredParser(
        source: string,
        effectiveFilename: string,
        compilerOptions: TransformSourceCodeOptions,
    ): { result: SourceTransformResult; cacheable: boolean } {
        if (activeParser().parser === 'rust') {
            // Honour the documented contract: `rust` is opt-in and never
            // silently falls back to another lane. Any failure here surfaces
            // to the caller with the same compatibility error the compiler
            // wrapper raises when the native addon is missing for the current
            // host, so misconfigured environments fail loudly instead of
            // producing output from a lane users were not expecting.
            return {
                result: transformRustUnrendered(source, {
                    ...compilerOptions,
                    filename: effectiveFilename,
                }),
                cacheable: true,
            };
        }
        // `wasm` — same engine as `rust`, so the same fail-loud contract: a
        // wasm load failure mid-build is a broken installation, not a reason
        // to switch engines silently.
        return {
            result: transformWasmUnrendered(source, {
                ...compilerOptions,
                filename: effectiveFilename,
            }),
            cacheable: true,
        };
    }

    /**
     * Builds compiler options shared by single-file and prescan-batch transforms.
     *
     * @param astBudget Effective AST node cap for this lane (transform hook
     *        default vs the larger prescan budget).
     * @returns Compiler options.
     */
    function createCompilerOptions(
        astBudget: number | undefined = astBudgetOverride,
    ): TransformSourceCodeOptions {
        if (styleModel === undefined) throw unreadStylesheetsError('createCompilerOptions');
        return {
            // Null, not undefined, when no stylesheet sets one: the engine
            // then emits exactly what it emitted before prefixes existed.
            classPrefix: prefixOf(styleModel),
            astBudget,
            mangleVars: options.production?.mangleVars === true,
            mangleVarHoistMaxDepth: options.production?.mangleVarHoistMaxDepth,
            // Only a build that renames classes marks the strings to rename
            // (ADR 0034); every lane decides that before its first transform.
            markClasses: manglingEnabled,
            globalVarAliases:
                earlyGlobalVarAliasEntries.length > 0 ? earlyGlobalVarAliasEntries : undefined,
            // Render dev-mode unknown-property warnings relative to the project root.
            rootDir: state.rootDir,
        };
    }

    /**
     * Builds cache identity for the configured parser/compiler options.
     *
     * @param source Source module contents.
     * @param effectiveFilename Normalized source filename.
     * @param compilerOptions Compiler options.
     * @returns Transform cache input.
     */
    function createConfiguredTransformCacheInput(
        source: string,
        effectiveFilename: string,
        compilerOptions: TransformSourceCodeOptions,
    ): TransformCacheKeyInput {
        return {
            pluginVersion: PLUGIN_VERSION,
            compilerVersion: COMPILER_VERSION,
            nativeIdentity:
                activeParser().parser === 'rust' ? resolveNativeCacheIdentity() : undefined,
            parserMode: activeParser().parser,
            producer: activeParser().parser,
            // The EFFECTIVE budget, not the raw override: prescan-lane results
            // (larger budget) must not be served to the transform hook, whose
            // smaller budget could not have produced them (and vice versa).
            astBudget: compilerOptions.astBudget,
            mangleVars: compilerOptions.mangleVars,
            mangleVarHoistMaxDepth: compilerOptions.mangleVarHoistMaxDepth,
            globalVarAliases: compilerOptions.globalVarAliases,
            // A transform made under one Tailwind prefix emits classes a build
            // under another does not serve.
            classPrefix: compilerOptions.classPrefix,
            // A marked transform calls `__szCss`, which only a mangle build
            // renames away.
            markClasses: compilerOptions.markClasses,
            // The registry entries fed to this file are part of its identity:
            // module A's config change must miss B's cached transform, or the
            // cache serves a stale table.
            crossModuleStatics:
                compilerOptions.crossModuleStatics === undefined
                    ? undefined
                    : JSON.stringify(compilerOptions.crossModuleStatics),
            crossModuleSzObjects:
                compilerOptions.crossModuleSzObjects === undefined
                    ? undefined
                    : JSON.stringify(compilerOptions.crossModuleSzObjects),
            filename: effectiveFilename,
            source,
        };
    }

    /**
     * Transforms prescan files, batching Rust cache misses in one native call.
     *
     * The batch carries ONE options object for every file in it, so a file
     * whose imports resolve to registry entries cannot ride in it — its
     * `crossModuleStatics` are its own. Those files take the per-file path and
     * the rest still batch, which keeps the native round-trip saving where it
     * came from: in a real project almost nothing imports a style module.
     *
     * @param files Source files discovered during prescan.
     * @returns Transform results for files that compiled successfully.
     */
    function transformPrescanSources(files: PrescanSourceFile[]): PrescanTransformResult[] {
        if (activeParser().parser !== 'rust' || files.length <= 1) {
            return transformPrescanSourcesIndividually(files);
        }

        const perFile: PrescanSourceFile[] = [];
        const batchable: PrescanSourceFile[] = [];
        for (const file of files) {
            (hasCrossModuleStatics(file) ? perFile : batchable).push(file);
        }
        const individual = transformPrescanSourcesIndividually(perFile);

        const compilerOptions = createCompilerOptions(prescanAstBudget);
        const cacheRoot = resolveTransformCacheDir(state.rootDir, options.build?.cacheDir);
        const results = new Map<string, SourceTransformResult>();

        if (cacheEnabled) evictTransformCacheOnce();
        ensureRustTransformAvailable();
        const misses = collectRustPrescanMisses(batchable, compilerOptions, cacheRoot, results);
        lastPrescanCacheMisses += misses.length;
        if (misses.length > 0) {
            try {
                runRustPrescanBatch(misses, compilerOptions, cacheRoot, results);
            } catch {
                runRustPrescanFallback(misses, results);
            }
        }
        return [...individual, ...orderPrescanResults(batchable, results, compilerOptions)];
    }

    /**
     * Whether one prescan file's imports resolve to anything in the registry.
     *
     * Asked with the same function the transform uses, so a file routed to the
     * batch is one the transform would also have given no statics.
     *
     * @param file - Source file discovered during prescan.
     * @returns True when the file has per-file cross-module options.
     */
    function hasCrossModuleStatics(file: PrescanSourceFile): boolean {
        const resolved = resolveCrossModuleStaticsFor(
            szvCrossModuleRegistry,
            file.filePath,
            file.content,
            specifierAliases,
            szvCrossModuleForwards,
        );
        return resolved.szvConfigs !== undefined || resolved.szObjects !== undefined;
    }

    /**
     * Resolves cached Rust prescan inputs and returns the remaining misses.
     *
     * @param files Source files discovered during prescan.
     * @param compilerOptions Effective compiler options.
     * @param cacheRoot Transform cache directory.
     * @param results Result sink keyed by authored file path.
     * @returns Inputs requiring a native batch transform.
     */
    function collectRustPrescanMisses(
        files: PrescanSourceFile[],
        compilerOptions: TransformSourceCodeOptions,
        cacheRoot: string,
        results: Map<string, SourceTransformResult>,
    ): RustPrescanMiss[] {
        const misses: RustPrescanMiss[] = [];
        for (const file of files) {
            const effectiveFilename = normalizeSourceFilename(file.filePath);
            const cacheInput = createConfiguredTransformCacheInput(
                file.content,
                effectiveFilename,
                compilerOptions,
            );
            const cacheKey = cacheEnabled ? createTransformCacheKey(cacheInput) : null;
            const cached = cacheKey
                ? findConfiguredTransformCacheEntry(
                      cacheRoot,
                      cacheInput,
                      cacheKey,
                      effectiveFilename,
                      prescanAstBudget,
                  )
                : null;
            if (cached) results.set(file.filePath, cached);
            else misses.push({ ...file, effectiveFilename, cacheInput, cacheKey });
        }
        return misses;
    }

    /**
     * Executes and stores one native Rust prescan batch.
     *
     * @param misses Inputs requiring transformation.
     * @param compilerOptions Effective compiler options.
     * @param cacheRoot Transform cache directory.
     * @param results Result sink keyed by authored file path.
     */
    function runRustPrescanBatch(
        misses: RustPrescanMiss[],
        compilerOptions: TransformSourceCodeOptions,
        cacheRoot: string,
        results: Map<string, SourceTransformResult>,
    ): void {
        const batchResults = transformRustBatchUnrendered(
            misses.map(file => ({ filename: file.effectiveFilename, source: file.content })),
            compilerOptions,
        );
        // One result per input, in input order.
        for (const [index, miss] of misses.entries()) {
            const result = batchResults[index] as SourceTransformResult;
            cacheRustPrescanResult(miss, result, cacheRoot);
            results.set(miss.filePath, result);
        }
    }

    /**
     * Caches one successful Rust prescan result when caching is enabled.
     *
     * @param miss Original cache miss metadata.
     * @param result Transform result.
     * @param cacheRoot Transform cache directory.
     */
    function cacheRustPrescanResult(
        miss: RustPrescanMiss,
        result: SourceTransformResult,
        cacheRoot: string,
    ): void {
        if (!cacheEnabled || !miss.cacheKey) return;
        writeTransformCache(cacheRoot, miss.cacheInput, result, miss.cacheKey);
        rememberTransformCacheEntry(miss.cacheKey.key, result);
    }

    /**
     * Retries failed native batches one file at a time.
     *
     * @param misses Inputs from the failed batch.
     * @param results Result sink keyed by authored file path.
     */
    function runRustPrescanFallback(
        misses: RustPrescanMiss[],
        results: Map<string, SourceTransformResult>,
    ): void {
        for (const miss of misses) {
            try {
                const result = transformConfiguredSource(
                    miss.content,
                    miss.effectiveFilename,
                    prescanAstBudget,
                );
                results.set(miss.filePath, result);
            } catch {
                // Safelist discovery intentionally skips files that cannot transform.
            }
        }
    }

    /**
     * Restores source discovery order while omitting failed transforms.
     *
     * @param files Source files in discovery order.
     * @param results Results keyed by authored file path.
     * @param compilerOptions The options the results were produced with, which
     *        the object rule's second pass runs with.
     * @returns Successful transforms in discovery order.
     */
    function orderPrescanResults(
        files: PrescanSourceFile[],
        results: Map<string, SourceTransformResult>,
        compilerOptions: TransformSourceCodeOptions,
    ): PrescanTransformResult[] {
        return files.flatMap(file => {
            const result = results.get(file.filePath);
            if (result === undefined) return [];
            const filePath = normalizeSourceFilename(file.filePath);
            return [
                {
                    filePath: file.filePath,
                    result: withObjectRule(file.content, filePath, compilerOptions, result),
                },
            ];
        });
    }

    /**
     * Name a file the prescan skipped. The build goes on, but the skip must be
     * visible: every class in the file is dead under Tailwind `source(none)`.
     *
     * @param filePath - The skipped file.
     * @param err - Why it was skipped.
     */
    function warnPrescanSkipped(filePath: string, err: unknown): void {
        console.warn(
            diagnosticMessage('engine-call-failed', {
                file: projectRelative(filePath),
                detail: err instanceof Error ? err.message : String(err),
            }),
        );
    }

    /**
     * Transforms prescan files one by one.
     *
     * @param files Source files discovered during prescan.
     * @returns Transform results for files that compiled successfully.
     */
    function transformPrescanSourcesIndividually(
        files: PrescanSourceFile[],
    ): PrescanTransformResult[] {
        const results: PrescanTransformResult[] = [];
        for (const file of files) {
            try {
                results.push({
                    filePath: file.filePath,
                    result: transformConfiguredSource(
                        file.content,
                        file.filePath,
                        prescanAstBudget,
                    ),
                });
            } catch (err) {
                warnPrescanSkipped(file.filePath, err);
            }
        }
        return results;
    }

    /**
     * Stores one transform result in the in-process L1 cache with a small LRU cap.
     *
     * @param key Transform cache key.
     * @param result Transform result.
     */
    function rememberTransformCacheEntry(key: string, result: SourceTransformResult): void {
        const existing = transformMemoryCache.get(key);
        if (existing) {
            transformMemoryCacheCodeChars -= existing.code.length;
            transformMemoryCache.delete(key);
        }
        transformMemoryCache.set(key, result);
        transformMemoryCacheCodeChars += result.code.length;
        transformMemoryCacheCodeChars = evictMemoryCacheToBudget(
            transformMemoryCache,
            transformMemoryCacheCodeChars,
            TRANSFORM_MEMORY_CACHE_MAX_ENTRIES,
            TRANSFORM_MEMORY_CACHE_MAX_CODE_CHARS,
        );
    }

    /** Runs transform-cache eviction once per resolved project cache root. */
    function evictTransformCacheOnce(): void {
        if (!cacheEnabled) {
            return;
        }
        const cacheRoot = resolveTransformCacheDir(state.rootDir, options.build?.cacheDir);
        if (evictedCacheRoot === cacheRoot) {
            return;
        }
        evictedCacheRoot = cacheRoot;
        evictOldTransformCacheEntries(cacheRoot, {
            maxAgeMs: TRANSFORM_CACHE_MAX_AGE_MS,
            maxEntries: TRANSFORM_CACHE_MAX_ENTRIES,
        });
    }

    /**
     * Adds a class to the safelist set, enforcing {@link MAX_SAFELIST_CLASSES}.
     * Past the cap, extra classes are dropped and {@link PluginState.classesCapped}
     * is set so a single warning can be surfaced at build end — this bounds the
     * memory and generated-file growth that pathological/hostile input (e.g.
     * unbounded unique arbitrary values) would otherwise cause.
     *
     * @param cls - the class name to record.
     */
    function addSafelistClass(cls: string): void {
        if (state.classes.size >= MAX_SAFELIST_CLASSES) {
            state.classesCapped = true;
            return;
        }
        state.classes.add(cls);
    }

    /**
     * Writes the safelist file from the given class set.
     * No-ops if the file content is already up to date.
     *
     * The file is plain text, one candidate per line; see safelist-format.ts
     * for why no markup is involved.
     * @param classes - the full set of discovered classes to write
     */
    function writeSafelistFile(classes: Set<string>): void {
        const safelistPath = path.join(state.rootDir, SAFELIST_FILENAME);
        // No classes and no file: nothing to say, and no file to create. A file
        // already there is rewritten, so a prescan that finds none left, as
        // after an edit turning `importedStaticSz` off, does not keep the last
        // one's classes.
        if (classes.size === 0 && !fs.existsSync(safelistPath)) {
            return;
        }
        const content = renderSafelistFile(Array.from(classes));
        try {
            let existing = '';
            try {
                existing = fs.readFileSync(safelistPath, 'utf-8');
            } catch (err) {
                if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
                    throw err;
                }
            }
            if (existing !== content) {
                // Written the way the Next lane writes: a temporary file in the
                // same directory, renamed over the path. `writeFileSync` opens
                // the path and overwrites whatever it finds, which for a
                // symlink is the file at the far end — anything able to leave a
                // link here redirects the next dev run into a file nobody
                // offered. A rename replaces the link itself.
                //
                // The reason that matters most is not that one, though: a
                // rename is a single step, so a dev server killed mid-write
                // leaves the old file rather than a truncated class list that
                // Tailwind reads as the whole set and silently generates less
                // CSS from.
                atomicWriteFileSync(safelistPath, content);
                removeLegacySafelists(state.rootDir, console.warn);
            }
        } catch (error) {
            // Not fatal — the build goes on without the classes — but silence
            // here reads as "csszyx does not work": the page renders with `sz`
            // props that produce no CSS, and nothing in the output says the
            // safelist could not be written. A read-only `.csszyx`, a full
            // disk, or a directory owned by another user all land here.
            if (_warnedSafelistWriteFailures.has(safelistPath)) {
                return;
            }
            _warnedSafelistWriteFailures.add(safelistPath);
            const reason = error instanceof Error ? error.message : String(error);
            // Tailwind scans that file for the classes csszyx found.
            console.warn(
                diagnosticMessage('safelist-unwritable', { reason }, projectRelative(safelistPath)),
            );
        }
    }

    /**
     * Records a skipped file when it is workspace-package source under
     * `/packages/` (not under any `compileSources` directory) that carries
     * csszyx authoring surface. These are the silent no-op cases — the file is
     * never prescanned, so its classes never reach the safelist and any szv
     * factory it exports never reaches the cross-module registry — surfaced
     * once at build end. node_modules/.next are never scanned (handled by
     * {@link isPackagesSkippedSource}).
     *
     * The marker set is the prescan's own, not a subset: a module holding only
     * `szv` factories carries no `sz=` or `sz:` at all, and that is exactly the
     * module whose skip costs every importer its precompile.
     *
     * @param filePath - filesystem path of the file the prescan skipped.
     */
    function recordPackagesSkipIfSz(filePath: string): void {
        // Called per module from `transformInclude` as well as from the prescan
        // walk, and a build with several environments resolves the same file
        // more than once — never read it twice.
        if (
            state.skippedSzFiles.has(filePath) ||
            !isPackagesSkippedSource(filePath, compileSourceDirs)
        ) {
            return;
        }
        let content: string;
        try {
            content = fs.readFileSync(filePath, 'utf-8');
        } catch {
            return;
        }
        if (!fileMayContainSafelistableSz(content)) {
            return;
        }
        state.skippedSzFiles.add(filePath);
        if (mayExportSzvFactories(content)) {
            state.skippedSzvExportFiles.add(filePath);
        }
    }

    /**
     * Say that the prescan dropped a whole file, at the level the project's
     * policy gives the engine id it read: the file's classes never reach the
     * safelist, so under Tailwind `source(none)` none of them produces CSS.
     *
     * @param code - What dropped it: its size, or a syntax error.
     * @param filePath - The file the prescan skipped.
     */
    function reportPrescanSkip(code: 'ast-budget' | 'parse-error', filePath: string): void {
        const file = projectRelative(filePath);
        const level = diagnosticPolicy.levelOf({ rule: code, file });
        const channel = channelOfLevel(
            level,
            quiet,
            shouldHoldAdvisories(quiet, serving, process.env.NODE_ENV),
        );
        if (channel === 'held') state.suppressedAdvisories += 1;
        if (channel !== 'list') return;
        // Through the limiter like every other finding: it is deduped, capped,
        // and counted in the build's closing line when it is at `error`.
        if (!diagnosticLimiter.admit({ id: code, file, key: 'prescan', level })) return;
        console.warn(diagnosticMessage(code, { form: 'prescan' }, file));
    }

    /**
     * Process one compiler result produced by the prescan batch.
     *
     * @param filePath Source file path.
     * @param content Original source content.
     * @param result Compiler result.
     * @param discoveredClasses sz-generated class sink.
     * @param rawDiscoveredClasses Raw class-name sink.
     */
    function processPrescanTransform(
        filePath: string,
        content: string,
        result: SourceTransformResult,
        discoveredClasses: Set<string>,
        rawDiscoveredClasses: Set<string>,
    ): void {
        // Read by code: the engine's wording is not a contract.
        const codes = new Set(result.issues?.map(issue => issue.code));
        const budgetExceeded = codes.has('ast-budget');
        const inputSha256 = sha256Of(content).hex;
        // The version the transform hook will see again, so a table settled
        // between the prescan and that transform is not said twice.
        diagnosticLimiter.version(projectRelative(filePath), inputSha256);
        if (cacheEnabled && !budgetExceeded) {
            prescanResultHandoff.set(normalizeSourceFilename(filePath), { inputSha256, result });
        }
        if (budgetExceeded) {
            reportPrescanSkip('ast-budget', filePath);
            return;
        }
        const parseFailed = codes.has('parse-error');
        if (result.classes.size === 0 && result.rawClassNames.size === 0 && parseFailed) {
            reportPrescanSkip('parse-error', filePath);
            return;
        }
        if (!result.transformed && result.classes.size === 0) {
            return;
        }
        collectPrescanResult(result, filePath, discoveredClasses, rawDiscoveredClasses);
    }

    /**
     * Refresh one file's registry entry after a watch-mode edit.
     *
     * The prescan fills the registry once, so without this an edited factory
     * keeps serving importers the table it had at startup. That is why the
     * cross-module precompile used to be switched off entirely outside a
     * one-shot production build.
     *
     * Invalidating the importers is the bundler's job and it already does it:
     * the rewrite replaces the factory CALL but leaves the `import` statement
     * standing, so the module graph keeps the edge and every importer
     * re-transforms on its own. The transform cache keys on the resolved
     * statics, so a changed table cannot be served from cache either. Refreshing
     * the entry before those re-transforms run is the whole fix.
     *
     * @param filePath - Absolute path of the changed or deleted file.
     * @param content - New source text, or null when the file was deleted.
     */
    function refreshSzvRegistryEntry(filePath: string, content: string | null): void {
        if (!shouldProcessSource(filePath)) return;
        if (content === null) {
            szvCrossModuleRegistry.delete(withPosixSeparators(filePath));
            szvCrossModuleForwards.delete(withPosixSeparators(filePath));
            return;
        }
        // A re-export edited during a watch has to lose its stale link the same
        // way an edited value does: a barrel that starts pointing at a different
        // module would otherwise keep answering with the old one's value. A
        // provider edited during a watch has to lose its stale value the same
        // way an edited factory does. Re-reading the changed file for every
        // kind costs one parse of one file; deciding whether it is still
        // demanded would cost the import graph, and a recorded export nothing
        // imports resolves for nobody anyway.
        refreshModuleLinksOf(szvCrossModuleRegistry, szvCrossModuleForwards, {
            filePath,
            content,
            szObjects: importedStaticSzEnabled,
            parser: activeParser().parser,
        });
        if (importedStaticSzEnabled) {
            szObjectProvidersExamined.add(withPosixSeparators(filePath));
            recordProvidersDemandedBy(filePath, content);
        }
    }

    /**
     * Read the providers one changed file newly imports from.
     *
     * The prescan collects demand from a whole-project walk, so it only knows
     * the imports that existed when the server started. Adding a cross-file
     * style import mid-session named a module nothing had demanded: it was
     * absent from the registry, the importer fell back, and only touching the
     * provider afterwards brought it in — a recovery step nothing tells the
     * author about, at the moment they have just opted in and are least able
     * to tell a limitation from a bug.
     *
     * Resolution goes through the same probe list the prescan uses, against
     * the same disk predicate the Turbopack loader uses, so a specifier lands
     * on one file whichever lane resolved it.
     *
     * @param filePath - Absolute path of the changed file.
     * @param content - Its new source text.
     */
    function recordProvidersDemandedBy(filePath: string, content: string): void {
        // Demand comes from files that author sz, matching the prescan's gate:
        // an edited module that styles nothing imports nothing worth reading.
        if (!fileMayContainSafelistableSz(content)) return;
        const queue: string[] = [];
        const queued = new Set<string>();
        for (const specifier of importedSpecifiersIn(content)) {
            for (const base of specifierBases(
                specifier,
                path.dirname(filePath),
                specifierAliases,
            )) {
                if (!queued.has(base)) {
                    queued.add(base);
                    queue.push(base);
                }
            }
        }
        // `enqueueForwardedProviders` appends to `queue` inside this body, so
        // the walk covers a chain of barrels in one pass. An array iterator
        // re-reads `length` at every step, so a path queued during the walk is
        // still visited by this same loop rather than needing a second one.
        for (const specifier of queue) {
            const providerPath = resolveProviderPathWith(specifier, isReadableProviderFile);
            if (providerPath === undefined) continue;
            const key = withPosixSeparators(providerPath);
            // Already-seen providers are kept current by their own refresh, so
            // re-reading here would buy nothing — but a barrel read earlier may
            // still have links this walk has not queued, so following comes
            // first and unconditionally.
            if (!szObjectProvidersExamined.has(key)) {
                szObjectProvidersExamined.add(key);
                readAndRecordSzObjectProvider(providerPath);
            }
            enqueueForwardedProviders(providerPath, queue, queued);
        }
    }

    // The text the walk already read, by path with forward slashes, while the
    // demand pass runs right after it: a provider inside the walked roots is
    // not read twice, however the resolver spelled its path.
    let walkedContent: Map<string, string> | undefined;
    /**
     * Record one provider's exported sz objects and forwards, from one parse,
     * ignoring a file that cannot be read.
     *
     * A provider reached only through demand may itself be a barrel, and it is
     * not necessarily inside the walked roots — an opted-in package's entry
     * point is the common case. Recording its links here means every module
     * the build reads at all contributes them.
     *
     * @param providerPath - Absolute provider path.
     */
    function readAndRecordSzObjectProvider(providerPath: string): void {
        let content = walkedContent?.get(withPosixSeparators(providerPath));
        if (content === undefined) {
            try {
                content = fs.readFileSync(providerPath, 'utf-8');
            } catch {
                return;
            }
        }
        recordSzObjectProvider(
            szvCrossModuleRegistry,
            szvCrossModuleForwards,
            providerPath,
            content,
            activeParser().parser,
        );
    }

    /**
     * Read every module an sz-authoring file imports from, and record what it
     * exports.
     *
     * Runs after the walk because the demand is only complete once every
     * sz-authoring file has been seen. Reading from disk rather than keeping
     * every file's text in memory: the demanded set is small, and holding the
     * project's sources to serve it would not be.
     *
     * @param seenSourcePaths - Paths the prescan walked.
     * @param demand - Specifier bases imported by files that author sz.
     */
    function recordDemandedSzObjectProviders(
        seenSourcePaths: ReadonlySet<string>,
        demand: ReadonlySet<string>,
    ): void {
        const queue = [...demand];
        const queued = new Set(queue);
        // `enqueueForwardedProviders` appends to `queue` inside this body, so
        // the walk covers a chain of barrels in one pass. An array iterator
        // re-reads `length` at every step, so a path queued during the walk is
        // still visited by this same loop rather than needing a second one.
        for (const specifier of queue) {
            const providerPath = resolveProviderPath(seenSourcePaths, specifier);
            // A specifier resolving to nothing the walk saw is ordinary — a
            // package, a tsconfig alias, a file outside the compiled roots. It
            // costs the optimization and the importer keeps the runtime path,
            // which is exactly what v1 promises for those.
            if (providerPath === undefined) continue;
            // Marked seen so a later watch edit does not re-read what the walk
            // already answered; the entry stays current through its own refresh.
            szObjectProvidersExamined.add(withPosixSeparators(providerPath));
            readAndRecordSzObjectProvider(providerPath);
            enqueueForwardedProviders(providerPath, queue, queued);
        }
    }

    /**
     * Extend the demand to the modules a provider re-exports from.
     *
     * Demand is collected from files that AUTHOR sz, and a barrel authors none:
     * the module it forwards to is imported by nobody the walk counted, so it
     * would never be read for its values and the barrel would resolve to
     * nothing. Following the links transitively is what makes an importer's
     * route through the barrel reach the same value a direct import does.
     *
     * The queue grows while it is walked, so a chain of barrels is covered by
     * the same pass; `queued` keeps a cycle from growing it forever.
     *
     * @param providerPath - Provider just read.
     * @param queue - Specifier bases still to resolve, appended to in place.
     * @param queued - Bases already queued, to stop repeats and cycles.
     */
    function enqueueForwardedProviders(
        providerPath: string,
        queue: string[],
        queued: Set<string>,
    ): void {
        const directory = path.dirname(providerPath);
        for (const forward of szvCrossModuleForwards.get(withPosixSeparators(providerPath)) ?? []) {
            for (const base of specifierBases(forward.specifier, directory, specifierAliases)) {
                if (queued.has(base)) continue;
                queued.add(base);
                queue.push(base);
            }
        }
    }

    /**
     * Read a changed file and refresh its registry entry.
     *
     * @param filePath - Absolute path of the changed file.
     */
    function refreshSzvRegistryEntryFromDisk(filePath: string): void {
        if (!shouldProcessSource(filePath)) return;
        let content: string;
        try {
            content = fs.readFileSync(filePath, 'utf-8');
        } catch {
            // Read failures are the delete race; drop the entry rather than
            // keep one nothing can refresh.
            refreshSzvRegistryEntry(filePath, null);
            return;
        }
        refreshSzvRegistryEntry(filePath, content);
    }

    /**
     * Note a module the bundler lowers that the prescan never read because
     * `.gitignore` covers it and no stylesheet names it (ADR 0033). Its
     * classes reach the CSS only through the transform, on a lane that adds a
     * class found that late, and a module that only declares `szv` not even
     * then, so the build names it once at its end. Only a file the prescan
     * reads counts: a script, or a template its framework's adapter lowers.
     *
     * @param id - The module's bundler id.
     */
    function recordGitignoredSz(id: string): void {
        if (prescanScope === null) return;
        const file = moduleIdPath(id);
        if (!isPrescanned(file)) return;
        if (prescanScope.read.has(withPosixSeparators(file))) return;
        if (state.gitignoredSzFiles.has(file) || !prescanScope.gitignored(file)) return;
        state.gitignoredSzFiles.add(file);
    }

    /**
     * The `gitignored-sz` warning for the modules {@link recordGitignoredSz}
     * noted and no stylesheet names now, or null when none is left: a file a
     * generator wrote after the prescan, into a folder a rule names, or a
     * rule added during a watch session, is named by the time the build ends.
     *
     * Each module gets an `@source` for its folder when `.gitignore` covers
     * the folder, and for itself when a pattern covers only the file, since a
     * folder rule does not take such a file back. The paths are written from
     * the first root stylesheet, as Tailwind reads them.
     *
     * Cost: a Scanner listing when a stylesheet has an explicit rule, paid
     * only by a build that noted a module.
     *
     * @returns The warning, or null.
     */
    function gitignoredSzMessage(): string | null {
        // Opened before the prescan that set the scope a module was noted in.
        const model = styleModel as ProjectStyleModel;
        const named = filesNamedBySources(state.rootDir, state.rootDir, model.sourceRules);
        const now = new Set((named ?? []).map(file => withPosixSeparators(file)));
        const files = sortStrings(state.gitignoredSzFiles).filter(
            file => !now.has(withPosixSeparators(file)),
        );
        if (files.length === 0) return null;
        const listed = files.map(projectRelative);
        if (named === null) {
            return diagnosticMessage('gitignored-sz', {
                form: 'no-scanner',
                count: files.length,
                files: listed,
            });
        }
        const sheet = model.entries.find(entry => entry.role === 'root')?.file;
        const from =
            sheet === undefined ? state.rootDir : path.dirname(path.resolve(state.rootDir, sheet));
        const targets = new Set(
            files.map(file => {
                const folder = path.dirname(file);
                return prescanScope?.gitignored(folder, true) === true ? folder : file;
            }),
        );
        const sources = sortStrings(
            [...targets].map(target => `@source "${sourcePathFrom(from, target)}";`),
        );
        return diagnosticMessage('gitignored-sz', {
            form: sheet === undefined ? 'project-root' : 'stylesheet',
            count: files.length,
            files: listed,
            sources,
            stylesheet:
                sheet === undefined
                    ? undefined
                    : projectRelative(path.resolve(state.rootDir, sheet)),
        });
    }

    /**
     * Whether the prescan reads a file of this name: a script, or a template
     * its framework's adapter lowers.
     *
     * @param file - A path or bundler id, without a query.
     * @returns True when the prescan reads it.
     */
    function isPrescanned(file: string): boolean {
        return SOURCE_EXTENSIONS.has(path.extname(file)) || templateFrameworkOf(file) !== null;
    }

    /**
     * Take back the files a stylesheet's `@source` names that the walk left
     * out, as the project's own Scanner lists them (`filesNamedBySources`):
     * a gitignored folder Tailwind is pointed at, so the sz it holds reaches
     * the safelist. Read for the safelist only; what `.gitignore` covers adds
     * no merge hooks. Called once the model is open, since the rules come
     * from compiling the stylesheets the walk found. A named file outside
     * the project root and its `compileSources` folders is left out, as
     * `csszyx check` and the Next prebuild leave it out: a package elsewhere
     * is opted in through `compileSources`.
     *
     * Cost: nothing when no stylesheet has an explicit rule, else the
     * Scanner listings `filesNamedBySources` makes.
     *
     * @param model - The opened style model.
     * @param seen - Paths the walk already read, separators normalized.
     * @param collect - Reads one file into the prescan.
     */
    function admitNamedSources(
        model: ProjectStyleModel,
        seen: ReadonlySet<string>,
        collect: (filePath: string, readsHooks: boolean) => void,
    ): void {
        const named = filesNamedBySources(state.rootDir, state.rootDir, model.sourceRules) ?? [];
        const folders = folderSpellings([normalizeForMatch(state.rootDir), ...compileSourceDirs]);
        for (const reported of named) {
            if (!isPrescanned(reported)) continue;
            const file = spelledInside(reported, folders);
            if (file === null || seen.has(withPosixSeparators(file))) continue;
            collect(file, false);
        }
    }

    /**
     * Visit every file of the project walk: the root, and opted-in
     * compileSources directories that live OUTSIDE it (a sibling design-system
     * package), so their sz/szv classes reach the safelist. Directories inside
     * the root are already covered; `shouldProcessSource` relaxes the ignore for
     * these, since they are opted in.
     *
     * Dependencies, framework output and whatever `.gitignore` covers are
     * skipped, as Tailwind's automatic detection skips them (ADR 0033); a
     * gitignored file a stylesheet's `@source` names is taken back after the
     * style model opens (`admitNamedSources`). A folder named `target` or
     * `coverage` among the sources is still read, but adds no merge hooks.
     *
     * @param visit - Called with each file, its extension, and whether its
     *        hooks are read.
     * @returns Whether `.gitignore` covers a path under a walked folder, given
     *          whether the path names a folder.
     */
    function walkProjectFiles(
        visit: (filePath: string, extension: string, readsHooks: boolean) => void,
    ): (file: string, directory?: boolean) => boolean {
        // Each walked folder, asked under either spelling of its path: a Vite
        // root given as a link names its modules by their real path.
        const queries: Array<
            [(file: string) => string | null, (file: string, directory?: boolean) => boolean]
        > = [];
        const scanDir = (dir: string): void => {
            walkProject(
                dir,
                {
                    skipDirs: DEPENDENCY_OUTPUT_DIRS,
                    gitignore: 'skip',
                    prune: isBuildOutputDir,
                },
                file => {
                    visit(file.path, file.extension, !inGeneratedOutput(file.path, dir));
                },
            );
            queries.push([createWalkRootRelative(dir), createGitignoreQuery(dir)]);
        };
        scanDir(state.rootDir);
        const normRoot = normalizeForMatch(state.rootDir);
        for (const sourceDir of compileSourceDirs) {
            if (sourceDir === normRoot || sourceDir.startsWith(`${normRoot}/`)) continue;
            scanDir(sourceDir);
        }
        walkReadsHooksFrom = file => {
            for (const [below, gitignored] of queries) {
                const relative = below(file);
                if (relative !== null) return !belowGeneratedOutput(relative) && !gitignored(file);
            }
            return true;
        };
        return (file, directory) => {
            for (const [below, gitignored] of queries) {
                if (below(file) !== null) return gitignored(file, directory);
            }
            return false;
        };
    }

    /**
     * A component or page csszyx does not lower here, as the hook registry
     * reads it for what its markup and `<style>` blocks select on.
     *
     * @param filePath - Markup file path.
     * @returns Its entry, or null when it is excluded or gone.
     */
    function markupHookText(filePath: string): SourceText | null {
        if (isHardIgnored(filePath) || isUserExcluded(filePath)) return null;
        return walkedHookText(filePath);
    }

    /**
     * A file the project walk listed, as the hook registry reads it.
     *
     * @param filePath - Its path.
     * @returns Its entry, or null when it is gone since the walk: a file
     *          that is gone selects on nothing.
     */
    function walkedHookText(filePath: string): SourceText | null {
        try {
            return sourceHookText(filePath, fs.readFileSync(filePath, 'utf-8'));
        } catch {
            return null;
        }
    }

    /**
     * Read every source of the project walk for what it selects on, on a lane
     * with no prescan: its merges start at the first transform, and a hook in
     * a later module keeps a class in an earlier one.
     */
    function readProjectSourceHooks(): void {
        if (options.build?.mergeCoveredClasses === false) return;
        const texts: SourceText[] = [];
        walkProjectFiles((filePath, extension, readsHooks) => {
            if (!readsHooks) return;
            let entry: SourceText | null = null;
            if (MARKUP_EXTENSIONS.has(extension)) entry = markupHookText(filePath);
            else if (SOURCE_EXTENSIONS.has(extension) && shouldProcessSource(filePath)) {
                entry = walkedHookText(filePath);
            }
            if (entry !== null) texts.push(entry);
        });
        readSourceHooksOf(texts);
    }

    /**
     * Pre-scans source files to discover class names before Tailwind CSS runs.
     * Tailwind v4 reads source files from disk and can't detect classes generated
     * by the csszyx transform (e.g. `sz={{ hover: { bg: 'gray-700' } }}` → `hover:bg-gray-700`).
     * This writes a manifest file with all discovered class names so Tailwind can scan it.
     */
    async function prescanAndWriteClasses(): Promise<void> {
        refreshCompileSourceDirs();
        prescannedImportedStaticSz = importedStaticSzEnabled;
        // A registry entry outlives its file otherwise: a module that stops
        // exporting a qualifying factory would keep its old table through any
        // later prescan in the same process.
        szvCrossModuleRegistry.clear();
        szvCrossModuleForwards.clear();
        // Cleared with the registry it describes: a provider "already examined"
        // against entries that no longer exist would never be read again.
        szObjectProvidersExamined.clear();
        prescanSawServerModule = false;
        // Every merge below waits for every file's hooks; see `heldMerges`.
        const held: HeldMerge[] = [];
        heldMerges = held;
        try {
            await prescanUnderHeldMerges(held);
        } finally {
            heldMerges = null;
        }
    }

    /**
     * The prescan, with merges held until every file is read.
     *
     * @param held - Where the held merges collect.
     * @returns Nothing once the classes are written.
     */
    async function prescanUnderHeldMerges(held: HeldMerge[]): Promise<void> {
        const prescanStarted = performance.now();
        const discoveredClasses = new Set<string>();
        // Raw className values feed both Tailwind safelisting and the authored
        // ownership set, but never become csszyx-owned by themselves.
        const rawDiscoveredClasses = new Set<string>();
        const prescanSources: PrescanSourceFile[] = [];
        // Paths the walk saw, so the second pass can turn a specifier into the
        // file a consumer meant without going back to the filesystem to guess.
        const seenSourcePaths = new Set<string>();
        // Specifier bases imported by files that author sz, filled during the
        // walk and read once it finishes.
        const szObjectDemand = new Set<string>();
        // Modules whose text names a stylesheet, read once the walk finishes.
        const cssImportingSources: ScannedSource[] = [];
        // What the walk reads for merge hooks, read in one scan once it finishes.
        const hookTexts: SourceText[] = [];
        const linkSources: { filePath: string; content: string }[] = [];
        // Templates that may hold `sz`, lowered once the prefix is known, and
        // every template the walk read, so a named one is read once.
        const templateSources: PrescanTemplateFile[] = [];
        const seenTemplatePaths = new Set<string>();

        /**
         * Read one template, once: its merge hooks, as any markup file's,
         * and, when the build processes it and it may hold `sz`, into the
         * prescan's template queue. One read serves both.
         *
         * @param filePath Template file path.
         * @param framework The framework its extension names.
         * @param readsHooks Whether its merge hooks are read.
         */
        function collectTemplateSource(
            filePath: string,
            framework: TemplateFramework,
            readsHooks: boolean,
        ): void {
            const key = withPosixSeparators(filePath);
            if (seenTemplatePaths.has(key)) return;
            seenTemplatePaths.add(key);
            const hooks = readsHooks && !isHardIgnored(filePath) && !isUserExcluded(filePath);
            const lowers = shouldProcessSource(filePath);
            if (!hooks && !lowers) return;
            let content: string;
            try {
                content = fs.readFileSync(filePath, 'utf-8');
            } catch {
                // Gone since the walk listed it, as the delete race leaves it.
                return;
            }
            const hookText = hooks ? sourceHookText(filePath, content) : null;
            if (hookText !== null) hookTexts.push(hookText);
            if (lowers) {
                templateSources.push({
                    filePath,
                    content,
                    framework,
                    sz: moduleMayHoldSz(content),
                });
            }
        }

        /**
         * Read one processable source into the prescan queue.
         *
         * @param filePath Source file path.
         * @param readsHooks Whether its merge hooks are read too.
         */
        function collectPrescanSource(filePath: string, readsHooks: boolean): void {
            if (!shouldProcessSource(filePath)) {
                recordPackagesSkipIfSz(filePath);
                return;
            }
            let content: string;
            try {
                content = fs.readFileSync(filePath, 'utf-8');
            } catch {
                return;
            }
            if (mayImportStylesheet(content)) cssImportingSources.push({ filePath, content });
            const hookText = readsHooks ? sourceHookText(filePath, content) : null;
            if (hookText !== null) hookTexts.push(hookText);
            // Ownership must be complete before a virtual mangle-map module can
            // load. Raw-only modules therefore participate even when they do not
            // need the expensive sz parser pass.
            recordAuthoredClassesOf(filePath, content);
            recordUnmarkedNames(filePath, content);
            if (!prescanSawServerModule && isRSCServerModule(content, filePath)) {
                prescanSawServerModule = true;
            }
            // Recorded for every walked file, not only sz-authoring ones: a
            // barrel styles nothing itself, and it is exactly the module an
            // importer names. Read in one engine call once the walk ends.
            linkSources.push({ filePath, content });
            seenSourcePaths.add(withPosixSeparators(filePath));
            if (fileMayContainSafelistableSz(content)) {
                prescanSources.push({ filePath, content });
                recordSzObjectDemand(filePath, content);
            }
        }

        /**
         * Note every module an sz-authoring file imports from.
         *
         * This is what keeps the sz-object pass demand-driven. `szv(` is a
         * cheap marker a provider carries in its own text; a plain exported
         * object has none, and `export const` is far too common to gate on —
         * asking every module in a project would parse code with nothing to do
         * with styling, on every build. What a file that USES sz imports is a
         * small set, and it is the only set that can matter.
         *
         * @param filePath Importing file path.
         * @param content Importing file text.
         */
        function recordSzObjectDemand(filePath: string, content: string): void {
            if (!importedStaticSzEnabled) return;
            const directory = path.dirname(filePath);
            for (const specifier of importedSpecifiersIn(content)) {
                for (const base of specifierBases(specifier, directory, specifierAliases)) {
                    szObjectDemand.add(base);
                }
            }
        }

        const walkStarted = performance.now();
        const gitignored = walkProjectFiles((filePath, extension, readsHooks) => {
            if (SOURCE_EXTENSIONS.has(extension)) {
                collectPrescanSource(filePath, readsHooks);
                return;
            }
            const framework = templateFrameworkOf(filePath);
            if (framework !== null) {
                collectTemplateSource(filePath, framework, readsHooks);
                return;
            }
            if (readsHooks && MARKUP_EXTENSIONS.has(extension)) {
                const hookText = markupHookText(filePath);
                if (hookText !== null) hookTexts.push(hookText);
            }
        });
        readSourceHooksOf(hookTexts);

        jsImportedCssFiles = stylesheetsImportedBy(
            cssImportingSources,
            specifierAliases,
            activeParser().parser,
        );
        // The walk has now met every stylesheet the app reaches, and the prefix
        // they set must be known before the first file below is lowered.
        const modelStarted = performance.now();
        const model = await openStyleModel();
        // Left out of the walk's timing below: the model is not the walk.
        const modelElapsed = performance.now() - modelStarted;
        traceBenchTiming('prescan:model', state.rootDir, modelElapsed);
        const walked = seenSourcePaths.size;
        const namedStarted = performance.now();
        admitNamedSources(model, seenSourcePaths, (filePath, readsHooks) => {
            const framework = templateFrameworkOf(filePath);
            if (framework === null) collectPrescanSource(filePath, readsHooks);
            else collectTemplateSource(filePath, framework, readsHooks);
        });
        const namedElapsed = performance.now() - namedStarted;
        traceBenchTiming(
            `prescan:named files=${seenSourcePaths.size - walked}`,
            state.rootDir,
            namedElapsed,
        );
        prescanScope = { read: new Set([...seenSourcePaths, ...seenTemplatePaths]), gitignored };

        // Every walked file's szv factories and forwards, read in one engine
        // call per question. The factories are recorded even when the registry
        // is disabled for rewriting: only `transformConfiguredSource` gates on
        // that flag, and here the entries are what lets the diagnostics tell
        // "this factory would have been precompiled, csszyx just turned the
        // feature off for this build" apart from a genuine authoring problem.
        recordModuleLinksOf(
            szvCrossModuleRegistry,
            szvCrossModuleForwards,
            linkSources,
            activeParser().parser,
        );
        traceBenchTiming(
            `prescan:walk files=${seenSourcePaths.size} sz=${prescanSources.length}`,
            state.rootDir,
            performance.now() - walkStarted - modelElapsed - namedElapsed,
        );

        const demandStarted = performance.now();
        walkedContent = new Map(
            linkSources.map(file => [withPosixSeparators(file.filePath), file.content]),
        );
        try {
            recordDemandedSzObjectProviders(seenSourcePaths, szObjectDemand);
        } finally {
            walkedContent = undefined;
        }
        traceBenchTiming(
            `prescan:demand providers=${szObjectProvidersExamined.size}`,
            state.rootDir,
            performance.now() - demandStarted,
        );

        const batchStarted = performance.now();
        lastPrescanCacheMisses = 0;
        const prescanContentByPath = new Map(
            prescanSources.map(file => [file.filePath, file.content]),
        );
        const firstPasses = transformPrescanSources(prescanSources);
        const merged = releaseHeldMerges(held);
        for (const { filePath, result } of firstPasses) {
            processPrescanTransform(
                filePath,
                // Every first pass came from one of these sources.
                prescanContentByPath.get(filePath) as string,
                merged.get(result) ?? result,
                discoveredClasses,
                rawDiscoveredClasses,
            );
        }

        traceBenchTiming(
            `prescan:batch files=${prescanSources.length} misses=${lastPrescanCacheMisses}`,
            state.rootDir,
            performance.now() - batchStarted,
        );

        const templatesStarted = performance.now();
        await lowerPrescanTemplates(templateSources, rawDiscoveredClasses);
        traceBenchTiming(
            `prescan:templates files=${templateSources.length}`,
            state.rootDir,
            performance.now() - templatesStarted,
        );

        // sz-generated classes are csszyx-owned: safe to both safelist and mangle.
        // Raw className values are added to the safelist below but never to
        // ownedClasses. Shared raw/sz names are subtracted when the map finalizes.
        for (const cls of discoveredClasses) {
            addSafelistClass(cls);
            state.ownedClasses.add(cls);
        }

        // Write manifest file for Tailwind to scan — includes both sz-generated AND raw class names
        // so Tailwind JIT can detect any custom utilities that happen to shadow TW class names.
        const safelistClasses = new Set([...discoveredClasses, ...rawDiscoveredClasses]);
        const safelistStarted = performance.now();
        writeSafelistFile(safelistClasses);
        traceBenchTiming(
            `prescan:safelist classes=${safelistClasses.size}`,
            state.rootDir,
            performance.now() - safelistStarted,
        );
        traceBenchTiming('prescan', state.rootDir, performance.now() - prescanStarted);
    }

    /**
     * Read each template the prescan found, as the transform hook does for the
     * same file: its authored classes for the census, as its framework reads
     * them, and, for one that may hold `sz`, the classes the adapter's output
     * writes into the safelist, which is written before any module is
     * transformed and is all a `source(none)` stylesheet reads. Each
     * framework's adapter loads once, all at once, so the transform hook
     * finds it loaded. Without it a template's classes are read as markup; a
     * file whose adapter fails to load or to lower its `sz` is named and
     * skipped, and the transform hook reports why when it lowers the file.
     *
     * Cost: one framework parse per template, and one adapter call per
     * template that may hold `sz`.
     *
     * @param files - The templates, in walk order.
     * @param sink - The raw safelist classes of this prescan.
     */
    async function lowerPrescanTemplates(
        files: readonly PrescanTemplateFile[],
        sink: Set<string>,
    ): Promise<void> {
        const frameworks = [...new Set(files.map(file => file.framework))];
        const loads = await Promise.allSettled(frameworks.map(loadTemplateAdapter));
        const loadFailures = new Map<TemplateFramework, unknown>();
        loads.forEach((load, index) => {
            if (load.status === 'rejected') {
                loadFailures.set(frameworks[index] as TemplateFramework, load.reason);
            }
        });
        for (const file of files) {
            recordAuthoredClassesOf(file.filePath, file.content);
            if (!file.sz) continue;
            if (loadFailures.has(file.framework)) {
                warnPrescanSkipped(file.filePath, loadFailures.get(file.framework));
                continue;
            }
            try {
                const result = lowerTemplate(file.framework, file.content, file.filePath);
                for (const className of recordTemplateOutput(
                    file.framework,
                    file.filePath,
                    result.code,
                )) {
                    addSafelistClass(className);
                    sink.add(className);
                }
            } catch (error) {
                warnPrescanSkipped(file.filePath, error);
            }
        }
    }

    /**
     * Collects class and metadata side effects from one prescan transform.
     *
     * @param result Compiler result.
     * @param filePath Source file path.
     * @param discoveredClasses sz-generated class sink.
     * @param rawDiscoveredClasses raw className sink.
     */
    function collectPrescanResult(
        result: SourceTransformResult,
        filePath: string,
        discoveredClasses: Set<string>,
        rawDiscoveredClasses: Set<string>,
    ): void {
        // Piggyback: use classes collected inside the JSXAttribute visitor.
        // Risk-free: only JSXAttribute nodes are visited, so text content,
        // JSDoc, comments, and string literals in other positions never
        // produce false positives.
        for (const cls of result.classes) {
            discoveredClasses.add(cls);
        }
        for (const cls of result.rawClassNames) {
            rawDiscoveredClasses.add(cls);
        }
        recordSzClasses(filePath, result);
        if (result.transformed) recordUnmarkedNames(filePath, result.code);
        for (const [token, data] of result.recoveryTokens) {
            state.recoveryTokens.set(token, data);
        }
        recordFileVarMangleEntries(state, filePath, cssVariableEntries(result));
        recordFileCSSVariableMetrics(state, filePath, result.code);
        collectRuntimeStaticClasses(result, discoveredClasses);
    }

    /**
     * Collect literal class strings passed directly to the merge helpers.
     * Dynamic values deliberately stay absent: without a build-time spelling
     * they cannot have a trustworthy signature and runtime must keep them.
     *
     * @param code Source code before transforms.
     */
    function collectMergeCallClasses(code: string): void {
        for (const name of collectMergeCallClassNames(code)) addSafelistClass(name);
    }

    /**
     * Record raw author classes for safelisting and mangle ownership. A
     * template's are read as its framework reads it
     * ({@link templateClassNamesOf}); a script's by the class scanner.
     *
     * @param code Source text before csszyx transforms it.
     * @param file Its path or bundler id.
     */
    function recordAuthoredClasses(code: string, file: string): void {
        collectMergeCallClasses(code);
        const framework = templateFrameworkOf(file);
        const names =
            framework === null
                ? collectAuthoredClassNames(code, engineOptions())
                : templateClassNamesOf({
                      framework,
                      id: file,
                      text: code,
                      kind: 'source',
                  });
        for (const className of names) {
            addSafelistClass(className);
            state.authoredClasses.add(className);
        }
    }

    /** Per file, a digest of the text its authored classes were last read from. */
    const authoredRead = new Map<string, string>();

    /**
     * {@link recordAuthoredClasses} for one file, once per text: the transform
     * reads the text the prescan already read, and every set it adds to only
     * grows, so reading it again adds nothing. 11 us a file to read, against
     * a hash.
     *
     * @param file - Its path or bundler id.
     * @param code - Its text.
     */
    function recordAuthoredClassesOf(file: string, code: string): void {
        const key = normalizeSourceFilename(file);
        const digest = sha256Of(code).base64;
        if (authoredRead.get(key) === digest) return;
        authoredRead.set(key, digest);
        recordAuthoredClasses(code, file);
    }

    /**
     * Read the names a module leaves unmarked: its transformed text when the
     * compiler rewrote it, its own text otherwise. Only a build that mangles
     * reads them; the later text of a module replaces the earlier.
     *
     * @param file - Its path or bundler id.
     * @param code - Its text.
     */
    function recordUnmarkedNames(file: string, code: string): void {
        if (!manglingEnabled) return;
        const key = normalizeSourceFilename(file);
        // The transform hook reads the text the prescan read: a hash is a
        // fraction of a read.
        const digest = sha256Of(code).base64;
        if (unmarkedNamesByFile.get(key)?.digest === digest) return;
        unmarkedNamesByFile.set(key, { digest, names: collectUnmarkedNames(code) });
    }

    /**
     * Owned classes some module writes outside a marked string.
     *
     * @returns The classes the map must leave as they are.
     */
    function unmarkedOwnedClasses(): Set<string> {
        // One pass over every name read: linear in the names, where asking each
        // owned class of each file was owned × files (11 s at 10,000 × 5,000).
        const found = new Set<string>();
        for (const { names } of unmarkedNamesByFile.values()) {
            for (const name of names) {
                if (state.ownedClasses.has(name)) found.add(name);
            }
        }
        return found;
    }

    /**
     * Class names the project's Tailwind serves nothing for.
     *
     * Empty until `renderStart` computes it, and empty forever when the project
     * has no design system to ask -- an empty list registers nothing and every
     * token keeps the placement it has today.
     */
    let unservedClasses: string[] = [];
    let mergeSignatureTable: MergeSignatureTable = [{}, []];
    /** Whether a page can hold the table: it has been settled at least once. */
    let mergeTableSettled = false;

    /** The variant warnings the model's last opening gave, each said once. */
    let saidVariantWarnings = new Set<string>();
    /**
     * Whether this build wrote the variant table file: webpack and esbuild
     * import it only then, never a file an earlier build left (TASK-13.87).
     */
    let variantTableFileWritten = false;
    /**
     * Whether a module that loads `dynamic()`, or the page through
     * `virtual:csszyx/variants`, has asked for the table. Until then it is
     * not read: reading it costs about 27 ms against 4 ms for the rest of the
     * model, on every stylesheet edit of a dev server (TASK-13.84).
     */
    let variantTableWanted = false;
    /** The model last opened, whose table is read once a module wants it. */
    let variantTableModel: ProjectStyleModel | undefined;

    /**
     * Keep the model just opened, and hand its table on when a module has
     * loaded `dynamic()`.
     *
     * @param model - The model just opened.
     */
    function deliverVariantTable(model: ProjectStyleModel): void {
        variantTableModel = model;
        if (variantTableWanted) handVariantTable(model);
    }

    /** The first module that loads `dynamic()`, or the page, asks for the table. */
    function wantVariantTable(): void {
        if (variantTableWanted) return;
        variantTableWanted = true;
        if (variantTableModel !== undefined) handVariantTable(variantTableModel);
    }

    /**
     * Hand `dynamic()` the variant table the model read (ADR 0039): webpack
     * and esbuild import it from a file under `.csszyx/`, written here; Vite
     * and rollup load it as a virtual module. A variant of the project's own
     * that a value could spell is left out, and said (5a).
     *
     * A dev server opens the model on every stylesheet edit, so each warning
     * is said when it first holds, and again only after it stopped holding.
     *
     * @param model - The model to read the table of.
     */
    function handVariantTable(model: ProjectStyleModel): void {
        const { table, dropped, disputed } = model.variantTable();
        const warnings: string[] = [];
        const own = projectVariantNames(model, dropped);
        if (own.length > 0) warnings.push(droppedVariantWarning(own));
        if (disputed) {
            warnings.push(disputedVariantTableWarning(rootStylesheetNames(model, state.rootDir)));
        }
        // webpack and esbuild import a file; the rollup lanes a virtual module.
        if (activeFramework === 'webpack' || activeFramework === 'esbuild') {
            try {
                writeVariantTableFile(state.rootDir, table);
                variantTableFileWritten = true;
            } catch (error) {
                variantTableFileWritten = false;
                // Node's fs throws `Error`s, and nothing else runs in between.
                warnings.push(variantTableWriteWarning((error as Error).message, false));
            }
        }
        for (const warning of warnings) {
            if (!saidVariantWarnings.has(warning)) emitWarning(warning);
        }
        saidVariantWarnings = new Set(warnings);
    }

    /**
     * Read the project's stylesheets into the style model.
     *
     * Every lane calls this before its first transform: the model carries the
     * prefix the engine writes, and reading it is asynchronous where the
     * transforms that need it are not.
     *
     * @returns The model, which also lands in `styleModel`.
     */
    async function openStyleModel(): Promise<ProjectStyleModel> {
        // The walk this reads is settled with Vite's answers already: every
        // walk on a lane with a resolver runs through `settledRead`, a dev
        // server's stylesheet edit in `followThemeTokenEdit`.
        const listed = tailwindStylesheets.map(file => ({
            file,
            absolute: path.resolve(state.rootDir, file),
        }));
        const missing = listed
            .filter(entry => !fs.existsSync(entry.absolute))
            .map(entry => entry.file);
        if (missing.length > 0) {
            throw missingTailwindStylesheetError(missing, state.rootDir);
        }
        // A named list is the whole answer. The walk also meets fixtures and
        // old copies, which is exactly why an author names the real ones.
        const walked = [...new Set([...projectCssFiles, ...jsImportedCssFiles])];
        const candidates = listed.length > 0 ? listed.map(entry => entry.absolute) : walked;
        // A named list decides the prefix and the table; a component's own
        // stylesheet still selects on its elements.
        const hookStylesheets = listed.length > 0 ? walked : [];
        // Only the Vite lane has a resolver of its own: every other one runs
        // Tailwind's `compile()`, whose `@import` follows no alias.
        const opened = await openProjectStyleModel(state.rootDir, candidates, {
            importCandidates: stylesheetImportCandidates,
            hookStylesheets,
        });
        const problem = styleModelError(opened, state.rootDir);
        // Thrown before the model is kept: a build started again after this
        // error has to read the stylesheets again, not lower with this model.
        if (problem !== null) throw problem;
        // What the sources select on is read against the new design system:
        // a variant's rule can change with a stylesheet edit.
        const withSources = opened.withSourceHooks(sourceHooks.hooksFor(opened));
        styleModel = withSources;
        deliverVariantTable(opened);
        styleModelFiles = [
            ...new Set([
                ...opened.entries.map(entry => entry.file),
                ...opened.imports,
                ...hookStylesheets,
            ]),
        ];
        styleModelStamps = stylesheetStamps(styleModelFiles);
        const skipped = styleModelWarning(opened, state.rootDir);
        if (skipped !== null) emitWarning(skipped);
        // An environment warning, so `quiet` alone decides (ADR 0011): the
        // build goes on, and the prefix and the merge read nothing from it.
        const unresolved = unresolvedImportWarning(opened, state.rootDir);
        if (unresolved !== null) emitWarning(unresolved);
        const unmerged = originWarning(opened, state.rootDir);
        if (unmerged !== null) emitWarning(unmerged);
        try {
            recordStylesheetFacts(
                opened,
                state.rootDir,
                path.dirname(resolveTransformCacheDir(state.rootDir, options.build?.cacheDir)),
                candidates,
                { gitignoreFiles: projectGitignoreFiles },
            );
        } catch {
            // The file is for lanes with no bundler; a project where it cannot
            // be written still builds, and those lanes read the stylesheets.
        }
        return withSources;
    }

    /**
     * The size and time of each file, or `gone` for one that is not there.
     *
     * @param files - Absolute paths.
     * @returns A stamp per file.
     */
    function stylesheetStamps(files: readonly string[]): Map<string, string> {
        return new Map(
            files.map(file => {
                try {
                    const stat = fs.statSync(file);
                    return [file, `${stat.mtimeMs}:${stat.size}`];
                } catch {
                    return [file, 'gone'];
                }
            }),
        );
    }

    /**
     * The stylesheets the model read that changed since it read them.
     *
     * @returns Their absolute paths.
     */
    function changedStyleModelFiles(): string[] {
        const now = stylesheetStamps([...styleModelStamps.keys()]);
        return [...styleModelStamps]
            .filter(([file, stamp]) => now.get(file) !== stamp)
            .map(([file]) => file);
    }

    /**
     * Read the stylesheets on a lane with no prescan of its own, and follow
     * them on every rebuild after.
     *
     * Those lanes never walk the project for its theme, so the walk that lists
     * the stylesheets runs here, without merging a theme those lanes have never
     * used. A lane whose own hook already opened the model is not walked again.
     *
     * `rollup -w`, `vite build --watch`, an esbuild context and rspack call
     * this again for every rebuild and keep the modules that did not change,
     * so a changed prefix fails the rebuild the way a webpack watch rebuild
     * fails. webpack follows from its own compile hook, which runs first.
     *
     * @returns Nothing; the model lands in `styleModel`.
     */
    async function openStyleModelAtBuildStart(): Promise<void> {
        await loadProjectDiagnosticPolicy(state.rootDir);
        // `vite build --watch` prescans once and reads the config again for
        // each rebuild; an edit that turned `importedStaticSz` on or off left
        // the registry collected under the other value. A lane that never
        // prescanned (rollup, esbuild) has none to collect again.
        if (
            prescannedImportedStaticSz !== undefined &&
            prescannedImportedStaticSz !== importedStaticSzEnabled
        ) {
            await prescanAndWriteClasses();
        }
        if (styleModel === undefined) {
            refreshCompileSourceDirs();
            const discovered = discoverProjectTheme(state.rootDir, [...compileSourceDirs], [], {
                importCandidates: stylesheetImportCandidates,
            });
            projectCssFiles = discovered.scanned;
            projectGitignoreFiles = discovered.gitignoreFiles;
            readProjectSourceHooks();
            await openStyleModel();
            return;
        }
        if (activeFramework === 'webpack') return;
        const changed = changedStyleModelFiles();
        if (changed.length > 0) await followStyleModelRebuild(styleModel, changed);
        if (styleModelRebuildError !== null) throw styleModelRebuildError;
    }

    /**
     * Ask the project's design systems which authored names produce no CSS.
     *
     * Runs once, at `renderStart`: every module has been transformed by then, so
     * `state.authoredClasses` is complete, and nothing has been written yet.
     * The stylesheets come from the walk the theme scan already did.
     *
     * @returns Nothing once the result lands in `unservedClasses`; a promise
     *          because every caller sequences on it, so a late hook or an
     *          unread stylesheet rejects it rather than throwing at the call.
     */
    function computeUnservedClasses(): Promise<void> {
        return Promise.resolve().then(settleUnservedFromScan);
    }

    /** The body of `computeUnservedClasses`, run once the call has returned. */
    function settleUnservedFromScan(): void {
        // Tailwind's own scan, taken once here: the table needs it, and it
        // reaches files the project walk does not (an `@source`d package, a
        // Markdown page), whose hooks are read now. On a monorepo root it can
        // cost more than the whole build, so the prescan does not ask for it.
        const model = styleModel;
        const scanned = model?.facts == null ? [] : model.candidates();
        if (
            options.build?.mergeCoveredClasses !== false &&
            sourceHooks.readCandidates(TAILWIND_SCAN_HOOKS, scanned)
        ) {
            followSourceHooks();
        }
        // A dev server sends every module through again instead; see
        // `followSourceHooks`.
        const late = serving ? null : lateHookError();
        if (late !== null) throw late;
        settleUnservedClasses(scanned);
        mergeTableSettled = true;
        // The same module the chunk embeds, as a file: jest has no bundler to
        // settle the table under and imports what the last build settled. An
        // unwritable directory must not fail the build; without the file the
        // suite keeps every class, the answer it had before this existed.
        try {
            writeMergeRegistrationModule(state.rootDir, unservedClasses, mergeSignatureTable);
        } catch {
            // Nothing to do: the build's own delivery is unaffected.
        }
    }

    /**
     * Settle the unserved list and the merge table from the census.
     *
     * @param scanned - Tailwind's own scan of the project's sources.
     * @returns Nothing; the results land in `unservedClasses` and
     *          `mergeSignatureTable`.
     */
    function settleUnservedClasses(scanned: readonly string[]): void {
        // Every lane opened the model before its first transform. Without it
        // the list would come back empty, which reads as "Tailwind serves every
        // class" and places each name wrong without a word.
        const model = styleModel;
        if (model === undefined) throw unreadStylesheetsError('settleUnservedClasses');
        // Settled from scratch every time: a rebuild or a stylesheet edit that
        // leaves no design system must not keep serving the last good answer.
        mergeSignatureTable = [{}, []];
        unservedClasses = [];
        // No design system is no answer. Reporting nothing is right: every
        // token then keeps the placement it has today.
        if (model.facts === null) return;
        reportDeadClasses(model);
        // Tailwind's own scan as well as what the build saw: a map of variants
        // reaches `szcn` through a variable, and a package the plugin never
        // transforms still has its classes generated.
        mergeSignatureTable = createMergeSignatureTable(
            [...state.classes, ...state.authoredClasses, ...state.ownedClasses, ...scanned],
            candidate => model.mergeSignature(candidate),
        );
        if (state.authoredClasses.size === 0) return;
        unservedClasses = unservedAuthoredClasses(
            state.authoredClasses,
            classes => model.unserved(classes),
            model.facts.prefix,
        );
    }

    /**
     * Allocate the class → token map from the census collected so far.
     *
     * @returns The class → token map for the current owned/authored sets.
     */
    function computeMangleMap(): Record<string, string> {
        // Mangle only csszyx-owned classes with no raw author consumer. A shared
        // name can enter both sets, so ownership must be resolved explicitly
        // rather than inferred from its presence in ownedClasses.
        //
        // Forbid as tokens: reserved (external) class names so no mangled alias
        // collides with one, plus every authored AND owned class name so the
        // map's key and token spaces stay disjoint (see allocateMangleTokens).
        const forbiddenTokens = new Set([
            ...mangleReserved,
            ...state.authoredClasses,
            ...state.ownedClasses,
        ]);
        // A preserved class leaves the eligible list but stays in the census,
        // so it remains forbidden as a token: the key and token spaces stay
        // disjoint, and the runtime's one-lookup contract holds.
        const unmarked = unmarkedOwnedClasses();
        const eligible = mangleEligibleClasses(state.ownedClasses, state.authoredClasses).filter(
            className => !manglePreserve.test(className) && !unmarked.has(className),
        );
        if (!manglePreserveNoMatchWarned && manglingEnabled && state.ownedClasses.size > 0) {
            manglePreserveNoMatchWarned = true;
            const unmatched = manglePreserve.unmatched(state.ownedClasses);
            if (unmatched.length > 0) emitWarning(manglePreserveNoMatchMessage(unmatched));
        }
        state.mangleEligible = eligible;
        // Nothing reads a map the build does not apply, and the checksum is a
        // hash of this map: allocating one with mangling off spent an encoder
        // call per class to attest a census the page never carried.
        if (!manglingEnabled) return {};
        return allocateMangleTokens(eligible, forbiddenTokens, activeParser().parser);
    }

    /**
     * Settle the class map before anything that gets hashed is produced.
     *
     * Vite fixes a CSS asset's filename hash while the module is still in the
     * transform phase, so the mangled bytes have to exist by then — which means
     * the map has to be final BEFORE the first CSS module is transformed. The
     * prescan is what makes that possible: it is already the build's only
     * safelist source, so a class it did not see has no CSS generated for it
     * either. Freezing here turns that standing assumption into a contract the
     * `buildEnd` census check enforces.
     */
    function freezeMangleMap(): void {
        state.mangleMap = computeMangleMap();
        frozenOwnedClasses = new Set(state.ownedClasses);
        frozenAuthoredClasses = new Set(state.authoredClasses);
        frozenUnmarkedClasses = unmarkedOwnedClasses();
        mangleMapFrozen = true;
    }

    /**
     * Fail the build when the class census moved after the map was frozen.
     *
     * A late class means the emitted CSS, JS and HTML were produced from a map
     * that does not describe this build. That is exactly the silent-wrong-output
     * failure the whole freeze exists to prevent, so it stops the build instead
     * of shipping something that mostly works.
     */
    function assertMangleCensusUnchanged(): void {
        if (!mangleMapFrozen) return;
        const current = computeMangleMap();
        if (JSON.stringify(current) === JSON.stringify(state.mangleMap)) return;
        const lateOwned = sortStrings(
            [...state.ownedClasses].filter(className => !frozenOwnedClasses.has(className)),
        );
        const lateAuthored = sortStrings([
            ...[...state.authoredClasses].filter(
                className => !frozenAuthoredClasses.has(className),
            ),
            // A module first read after the freeze writes an owned class outside
            // a marked string: the map renamed it, and that module keeps it.
            ...[...unmarkedOwnedClasses()].filter(
                className => !frozenUnmarkedClasses.has(className),
            ),
        ]);
        throw lateMangleCensusError(lateOwned, lateAuthored);
    }

    /**
     * Finalizes the mangle map from all collected classes.
     * Always rebuilds to ensure completeness (called after all files
     * processed). The one repeated WASM cost — `encode` per token — is memoized
     * inside `allocateMangleTokens`; the checksum is a single call whose input
     * (the var map) is rebuilt wholesale per CSS file, so it is not safely
     * skippable on a size heuristic and is left to run each time.
     */
    function finalizeMangleMap(): void {
        // A frozen map is the build's single answer: the CSS was already
        // rewritten with it during transform, and the bytes Rollup hashed are
        // those. Reallocating here would silently produce a second map that
        // only the JS and the HTML would carry.
        if (!mangleMapFrozen) {
            state.mangleMap = computeMangleMap();
        }
        assertVarMangleMapSize(state.varMangleMap, varMangleMapMaxBytes);
        state.checksum = computeMangleChecksum(
            createHydrationMangleMap(state.mangleMap, state.varMangleMap),
            engineOptions(),
        );
        state.finalized = true;
    }

    /**
     * Thin wrapper: supplies state.mangleMap to the exported pure function.
     * @param code - bundled source code to mangle
     * @returns code with mangled class names
     */
    function mangleCodeClasses(code: string): string {
        return mangleCodeClassesSync(code, state.mangleMap);
    }

    /**
     * Mangle the class names of one HTML asset: each name of each `class`
     * attribute the tokenizer reads (`htmlClassNames`, on the build's
     * engine artifact), its spelling replaced so every other byte of the
     * page stays as written.
     * @param source - HTML source.
     * @returns HTML with known class names mangled.
     */
    function mangleHtmlClasses(source: string): string {
        let output = '';
        let cursor = 0;
        for (const { start, end, name } of htmlClassNames(source, engineOptions())) {
            // Own keys only: `constructor` is a class name, not a map entry.
            if (!ownKey.call(state.mangleMap, name)) continue;
            output += source.slice(cursor, start) + state.mangleMap[name];
            cursor = end;
        }
        return cursor === 0 ? source : output + source.slice(cursor);
    }

    /**
     * Replaces checksum and mangle map placeholders with actual values.
     * @param code code containing placeholders
     * @returns code with placeholders replaced
     */
    function replacePlaceholders(code: string): string {
        let result = code;
        if (result.includes(CHECKSUM_PLACEHOLDER)) {
            result = result.split(CHECKSUM_PLACEHOLDER).join(state.checksum);
        }
        // Webpack's eval devtool wraps each module in eval("…"), so a
        // placeholder there is parsed twice and needs its quotes escaped for
        // the outer string. `eval(` ALONE is not that signal: any production
        // chunk can carry a user eval call, and double-escaping a placeholder
        // that sits in plain code (the bundled mangle-runtime module holds the
        // map in identifier position) is a syntax error in the emitted chunk.
        // The eval devtool always stamps `//# sourceURL=webpack…` inside its
        // wrappers, so require both markers.
        const isEvalWrapped = result.includes('eval(') && result.includes('sourceURL=webpack');
        if (result.includes(CENSUS_PLACEHOLDER)) {
            // Two layers, and both are load-bearing. `safeJsonForScriptTag`
            // works on the JSON the BROWSER will parse out of the DOM, so a
            // class name carrying `</script` cannot close the element.
            // `escapeJsonForStringLiteral` works on the JS string literal that
            // carries it through the chunk — quote-agnostic, because a
            // minifier re-quotes freely (Next turned the template literal into
            // a double-quoted string and the payload's own quotes broke it).
            const census = safeJsonForScriptTag(
                createHydrationMangleMap(state.mangleMap, state.varMangleMap),
            );
            result = result.split(CENSUS_PLACEHOLDER).join(escapeJsonForStringLiteral(census));
        }
        if (result.includes(UNSERVED_PLACEHOLDER)) {
            // Escaped like the table below: inside a webpack `eval` wrapper the
            // list's quotes would otherwise end the string it sits in.
            const list = JSON.stringify(unservedClasses);
            result = result
                .split(UNSERVED_PLACEHOLDER)
                .join(isEvalWrapped ? escapeForDoubleQuotedString(list) : list);
        }
        if (result.includes(MERGE_SIGNATURES_PLACEHOLDER)) {
            const expression = serializeMergeSignatures(mergeSignatureTable);
            result = result
                .split(MERGE_SIGNATURES_PLACEHOLDER)
                .join(isEvalWrapped ? escapeForDoubleQuotedString(expression) : expression);
        }
        if (result.includes(MANGLE_MAP_PLACEHOLDER)) {
            // Map keys are class names, and arbitrary-value classes can carry
            // backticks, ${ or </script — escape so the JSON cannot break out
            // of the template literal / script tag it gets pasted into.
            const jsonMap = escapeJsonForInlineScript(JSON.stringify(state.mangleMap));
            const escapedMap = isEvalWrapped ? escapeForDoubleQuotedString(jsonMap) : jsonMap;
            result = result.split(MANGLE_MAP_PLACEHOLDER).join(escapedMap);
        }
        if (result.includes(VAR_MANGLE_MAP_PLACEHOLDER)) {
            const jsonMap = escapeJsonForInlineScript(JSON.stringify(state.varMangleMap));
            const escapedMap = isEvalWrapped ? escapeForDoubleQuotedString(jsonMap) : jsonMap;
            result = result.split(VAR_MANGLE_MAP_PLACEHOLDER).join(escapedMap);
        }
        return result;
    }

    /**
     * Per-module output accumulated before final class discovery: the
     * transform result's scalar fields, and the classes its `sz` lowered to.
     */
    interface PreTransformOutput extends ScalarFields {
        szClasses?: Set<string>;
    }

    /**
     * Create the unchanged transform state used by adapter and compiler lanes.
     *
     * @param code Original module source.
     * @returns Transform state with every helper flag disabled.
     */
    function unchangedPreTransform(code: string): PreTransformOutput {
        return {
            code,
            transformed: false,
            usesRuntime: false,
            usesMerge: false,
            usesSzcn: false,
            usesSzPart: false,
            usesSzvPick: false,
            usesSzvPick1: false,
            szPartArgsProvable: true,
            usesColorVar: false,
            usesSpacingVar: false,
            usesUnitVar: false,
            usesFactorVar: false,
            usesBoolClass: false,
            usesClassMark: false,
        };
    }

    /**
     * Fold one injector's result into the module output.
     *
     * Five injectors run in sequence in `transform`, each reading the source the
     * previous one produced, and each owing the same two-field update when it
     * rewrote anything. Repeating the fold inline made the branch count of
     * `transform` grow with every injector added rather than with what the hook
     * decides.
     *
     * @param output - Module output being assembled; mutated in place.
     * @param rewritten - Injector result: new source, or null when unchanged.
     */
    function applyInjection(output: PreTransformOutput, rewritten: string | null): void {
        if (rewritten === null) return;
        output.code = rewritten;
        output.transformed = true;
    }

    /**
     * Record a hot-updated file that produced no classes, and bail.
     *
     * Three paths reach it — a file with no `sz` at all, one the parser
     * refused, and one the transform left alone — and all three owe the same
     * bookkeeping: the file's global-var usage and its now-empty CSS-variable
     * contribution have to be written down, or a class it used to own stays in
     * the build after the edit removed it.
     *
     * @param file - The changed file.
     * @param content - Its current contents.
     */
    function recordUntransformedHotFile(file: string, content: string): void {
        // Plain merge calls need a fresh registration even without sz props.
        recordAuthoredClasses(content, file);
        trackGlobalVarSourceFile(file, content);
        recordFileVarMangleEntries(state, file, []);
        recordFileCSSVariableMetrics(state, file, null);
    }

    /**
     * Incremental `sz` class discovery for a hot-updated source file.
     *
     * `hotUpdate` fires before the module is re-transformed, so the
     * file is read and transformed here to learn the classes it holds now,
     * which is what lets Tailwind generate CSS for a new `sz` prop without
     * a dev-server restart.
     *
     * @param file - The changed file.
     * @param watcher - The dev server's watcher, told about a safelist write.
     */
    function discoverHotFileClasses(file: string, watcher: Pick<FSWatcher, 'emit'>): void {
        if (!shouldProcessSource(file)) {
            return;
        }

        let fileContent: string, result: SourceTransformResult;
        try {
            fileContent = fs.readFileSync(file, 'utf-8');
        } catch {
            refreshSzvRegistryEntry(file, null);
            return;
        }

        // Before the importers re-transform: an edited factory must
        // not serve them the table it had at server start. Reuses
        // the read above, and runs ahead of the `sz` marker gate
        // below because a module of pure `szv` factories carries
        // none of those markers.
        //
        // Vite also calls `watchChange` in dev, so in THIS version
        // either path alone would do — verified by disabling each
        // in turn. They are kept because their lane coverage
        // differs, not for redundancy: `hotUpdate` never
        // fires for `vite build --watch` or `rollup -w`, and a
        // bundler version that stops calling one must not silently
        // bring the staleness back.
        refreshSzvRegistryEntry(file, fileContent);

        // The transform's own gate, so a hot update lowers what a build would.
        if (!moduleMayHoldSz(fileContent)) {
            recordUntransformedHotFile(file, fileContent);
            return;
        }

        try {
            const hmrTransformStarted = performance.now();
            result = transformConfiguredSource(fileContent, file);
            traceBenchTiming('handle-hot-update', file, performance.now() - hmrTransformStarted);
        } catch {
            recordUntransformedHotFile(file, fileContent);
            return;
        }

        if (!result.transformed) {
            recordUntransformedHotFile(file, fileContent);
            return;
        }

        recordHotTransformResult(file, fileContent, result, watcher);
    }

    /**
     * Write what a hot-updated file's transform found into plugin state, and
     * grow the safelist when the file brought a class it did not hold.
     *
     * @param file - The changed file.
     * @param fileContent - Its current contents.
     * @param result - The transform of those contents.
     * @param watcher - The dev server's watcher, told about a safelist write.
     */
    function recordHotTransformResult(
        file: string,
        fileContent: string,
        result: SourceTransformResult,
        watcher: Pick<FSWatcher, 'emit'>,
    ): void {
        const sizeBefore = state.classes.size;
        // Capture the previous size first: authored and lowered classes can
        // overlap, but discovering either must still grow the safelist.
        recordAuthoredClasses(fileContent, file);
        trackGlobalVarSourceFile(file, fileContent);
        recordSzClasses(file, result);
        for (const cls of result.classes) {
            addSafelistClass(cls);
            state.ownedClasses.add(cls);
        }
        recordFileVarMangleEntries(state, file, cssVariableEntries(result));
        recordFileCSSVariableMetrics(state, file, result.code);
        for (const [token, data] of result.recoveryTokens) {
            state.recoveryTokens.set(token, data);
        }

        if (state.classes.size > sizeBefore) {
            // New classes found — update manifest so Tailwind regenerates CSS
            writeSafelistFile(state.classes);
            // Emit a synthetic watcher event on the manifest file so Tailwind's
            // internal file scanner (which listens on ctx.server.watcher) picks up
            // the change immediately, even if the OS fs event arrives with a delay.
            const safelistPath = path.join(state.rootDir, SAFELIST_FILENAME);
            watcher.emit('change', safelistPath);
        }
    }

    /**
     * The dev-server modules whose CSS a safelist write changes.
     *
     * One project can have several Tailwind entries — a monorepo package and
     * an app shell each importing `tailwindcss` — and the `@source` directive
     * goes into every one of them, so every one regenerates.
     *
     * A module graph is asked by FILE rather than by id: one stylesheet can
     * hold several module ids at once, since Vite appends `?direct`, `?used`
     * and friends depending on how the page reached it, and a reload avoided
     * for one of them is a reload taken for another.
     *
     * Generic over the node type because the two graphs Vite exposes hold
     * different ones: the environment graph yields `EnvironmentModuleNode`,
     * the backward-compatible `server.moduleGraph` yields `ModuleNode`, and
     * only the caller knows which list its answer has to join.
     *
     * @param moduleGraph - The dev server's module graph.
     * @param moduleGraph.getModulesByFile - Lookup by file path. An entry the
     *   graph has not loaded yet contributes nothing, and an empty result is
     *   what the caller wants — see the safelist branch for why silence would
     *   be worse.
     * @returns Every module the entries currently occupy, possibly empty.
     */
    function tailwindEntryModules<TModule>(moduleGraph: {
        getModulesByFile: (file: string) => Iterable<TModule> | undefined;
    }): TModule[] {
        const modules: TModule[] = [];
        for (const file of state.tailwindEntryFiles) {
            const found = moduleGraph.getModulesByFile(file);
            if (found) modules.push(...found);
        }
        return modules;
    }

    /**
     * The prefix a model settled, or null when no stylesheet set one.
     *
     * @param model - An opened style model.
     * @returns The prefix the engine writes.
     */
    function prefixOf(model: ProjectStyleModel): string | null {
        return model.facts?.prefix ?? null;
    }

    /** The root `relativeOf` was computed under; a new root starts it again. */
    let relativeRoot = '';
    /** Each file's relative name under `relativeRoot`: asked several times per file a build. */
    const relativeOf = new Map<string, string>();

    /**
     * A file path the way the author writes it: relative to the project root,
     * with forward slashes, a root spelled in another case included where the
     * file system folds case.
     *
     * @param file - Absolute path.
     * @returns The relative name.
     */
    function projectRelative(file: string): string {
        if (relativeRoot !== state.rootDir) {
            relativeRoot = state.rootDir;
            relativeOf.clear();
        }
        let relative = relativeOf.get(file);
        if (relative === undefined) {
            relative = relativeToRoot(state.rootDir, file);
            relativeOf.set(file, relative);
        }
        return relative;
    }

    /**
     * What a running session says when an edit leaves the stylesheets
     * unreadable, and it keeps the prefix it had.
     *
     * @param error - What opening the model threw.
     * @param previous - The model the session keeps.
     * @param session - Who keeps it, as the message names it.
     * @returns The warning.
     */
    function keptPrefixWarning(
        error: unknown,
        previous: ProjectStyleModel,
        session: string,
    ): string {
        return keptSessionMessage(
            error,
            `${session} keeps the prefix it last read (${describePrefix(prefixOf(previous))}) until the stylesheets agree again.`,
        );
    }

    /**
     * Ask Vite again about every `@import` target it named no file for once
     * the dev server's watcher reports a stylesheet created: Vite's resolver
     * keeps a miss for its life, so the new file would stay unfollowed until a
     * restart. Registered before the hot update reads it (Vite's own `add`
     * handler awaits before it calls the hook), and cheap when nothing missed.
     *
     * @param server - The dev server.
     */
    function followStylesheetCreates(server: ViteDevServer): void {
        server.watcher.on('add', file => {
            if (file.endsWith('.css')) stylesheetImportResolver?.forgetMisses();
        });
    }

    /**
     * Read the stylesheets again after one changed on a dev server, and follow
     * a prefix that changed with them.
     *
     * Every module compiled before the edit carries classes under the old
     * prefix, and the page holds them, so swapping the stylesheet alone leaves
     * each of those classes unstyled. A changed prefix therefore lowers every
     * source again, invalidates every module and reloads the page.
     *
     * An edit that leaves the stylesheets unreadable keeps the model the
     * server had: the author is mid-edit, and a dev server that exits over it
     * loses every open page.
     *
     * @param ctx - The changed file and the dev server.
     * @param ctx.file - Absolute path of the changed stylesheet.
     * @param ctx.server - The dev server.
     * @returns Nothing once the page has been told.
     */
    async function followStyleModelEdit(ctx: {
        file: string;
        server: ViteDevServer;
    }): Promise<void> {
        const previous = styleModel;
        // A hook that ran before the build read anything has nothing to follow.
        if (previous === undefined) return;
        let current: ProjectStyleModel;
        try {
            current = await openStyleModel();
        } catch (error) {
            emitWarning(keptPrefixWarning(error, previous, 'the dev server'));
            return;
        }
        const before = prefixOf(previous);
        const after = prefixOf(current);
        if (after === before) {
            if (objectRuleTable(previous) === objectRuleTable(current)) {
                const told = await followMergeTableEdit({ server: ctx.server, sourceEdit: false });
                // No page loaded the table while no module wants it.
                if (
                    !told &&
                    variantTableWanted &&
                    variantModuleOf(previous) !== variantModuleOf(current)
                ) {
                    // A stylesheet edit is a CSS hot update, which re-runs no
                    // JS module: the page keeps the table it loaded until a
                    // reload, so a changed breakpoint would stay the old one.
                    invalidateVirtualModules(ctx.server, [RESOLVED_VARIANT_TABLE_VIRTUAL_ID]);
                    ctx.server.ws.send({ type: 'full-reload' });
                }
                return;
            }
            // Recompiling every module reloads the table module with them.
            if (mergeTableSettled) await computeUnservedClasses();
            recompileEveryModule(ctx.server);
            // Ungated, like the prefix line below: a reload that drops the
            // page's state with no explanation would be its own surprise.
            console.warn(
                diagnosticMessage(
                    'project-reload',
                    { form: 'merge-groups' },
                    projectRelative(ctx.file),
                ),
            );
            return;
        }
        await prescanAndWriteClasses();
        recompileEveryModule(ctx.server);
        // Ungated, like the active-parser line: a reload that drops the page's
        // state with no explanation would be its own surprise.
        const { change, ...prefixes } = prefixChange(before, after);
        console.warn(
            diagnosticMessage(
                'project-reload',
                { form: change === 'changed' ? 'prefix' : `prefix-${change}`, ...prefixes },
                projectRelative(ctx.file),
            ),
        );
    }

    /**
     * Which classes the object rule merged, under one style model.
     *
     * Each module merged its static `sz` objects under the model open when it
     * was transformed, and Vite serves it until it is invalidated. A
     * stylesheet edit that changes this answer changes those merges, which a
     * reload alone would not redo.
     *
     * @param model - The style model to read signatures from.
     * @returns The table, serialized for comparison.
     */
    function objectRuleTable(model: ProjectStyleModel): string {
        return JSON.stringify(
            createMergeSignatureTable([...objectRuleClasses], candidate =>
                model.mergeSignature(candidate),
            ),
        );
    }

    /**
     * Send every module through the transform again and reload the page.
     *
     * @param server - The dev server.
     */
    function recompileEveryModule(server: ViteDevServer): void {
        server.moduleGraph.invalidateAll();
        // Vite 5 has no per-environment graphs; Vite 6 and later answer each
        // environment from its own.
        const { environments } = server as {
            environments?: Record<string, { moduleGraph: { invalidateAll(): void } }>;
        };
        for (const environment of Object.values(environments ?? {})) {
            environment.moduleGraph.invalidateAll();
        }
        server.ws.send({ type: 'full-reload' });
    }

    /**
     * Settle the merge table again after a source or stylesheet edit on a dev server,
     * and hand the page the new one when it changed.
     *
     * A stylesheet edit is a CSS hot update: Vite swaps the styles and
     * re-executes no JavaScript, so replacing the table alone cannot recompute
     * class names already rendered from it. Invalidate registration and reload
     * when the table changes to recompute those names; an ordinary CSS edit
     * that leaves it unchanged keeps the hot update it should. Source
     * edits can add candidates before their next transform; the cached module
     * must register those as well, before the framework runs its hot update,
     * without dropping the page's state. A synchronous custom-event listener
     * replaces the registry before Vite delivers the following JS update.
     * The dev server pays one census scan and the existing table construction
     * per eligible edit, not per environment.
     *
     * @param options - Dev server and the kind of edit being delivered.
     * @param options.server - The dev server.
     * @param options.sourceEdit - Preserve page state for ordinary source HMR.
     * @returns Whether the page was told.
     */
    async function followMergeTableEdit({
        server,
        sourceEdit,
    }: {
        server: ViteDevServer;
        sourceEdit: boolean;
    }): Promise<boolean> {
        // No page has loaded the module yet; the first load settles it fresh.
        if (!mergeTableSettled) return false;
        const before = createUnservedRuntimeModule(unservedClasses, mergeSignatureTable);
        await computeUnservedClasses();
        if (createUnservedRuntimeModule(unservedClasses, mergeSignatureTable) === before) {
            return false;
        }
        invalidateVirtualModules(server, [
            RESOLVED_UNSERVED_VIRTUAL_ID,
            RESOLVED_VARIANT_TABLE_VIRTUAL_ID,
        ]);
        if (sourceEdit) {
            server.ws.send({
                type: 'custom',
                event: MERGE_TABLE_UPDATE_EVENT,
                data: {
                    classes: unservedClasses,
                    table: mergeSignatureTable,
                    format: MERGE_TABLE_FORMAT,
                },
            });
        } else {
            server.ws.send({ type: 'full-reload' });
        }
        return true;
    }

    /**
     * The variant table module a style model gives the page.
     *
     * @param model - The style model.
     * @returns The module's text.
     */
    function variantModuleOf(model: ProjectStyleModel): string {
        return createVariantTableModule(model.variantTable().table, state.rootDir);
    }

    /**
     * Invalidate virtual modules in every module graph of a dev server.
     *
     * Vite 5 has no per-environment graphs; Vite 6 and later answer each
     * environment from its own, under a different nominal type.
     *
     * @param server - The dev server.
     * @param ids - The resolved ids.
     */
    function invalidateVirtualModules(server: ViteDevServer, ids: readonly string[]): void {
        /** The two calls every Vite module graph shares. */
        interface ModuleGraphLike {
            getModuleById(id: string): object | undefined | null;
            invalidateModule(module_: never): void;
        }
        const { environments } = server as unknown as {
            environments?: Record<string, { moduleGraph: ModuleGraphLike }>;
        };
        const graphs: ModuleGraphLike[] = [
            server.moduleGraph as unknown as ModuleGraphLike,
            ...Object.values(environments ?? {}).map(environment => environment.moduleGraph),
        ];
        for (const graph of graphs) {
            for (const id of ids) {
                const module_ = graph.getModuleById(id);
                if (module_) graph.invalidateModule(module_ as never);
            }
        }
    }

    /**
     * Read the stylesheets again on a watch rebuild whose changes include a
     * stylesheet.
     *
     * A watching bundler keeps the modules it compiled, and a plugin cannot
     * make it recompile them all. A changed prefix therefore keeps the model the
     * session had, so a rebuilt module still matches the ones webpack kept,
     * and fails every rebuild with an error that says to restart until the
     * prefix is back.
     *
     * @param previous - The model the session compiled its modules with.
     * @param changed - The stylesheets the watcher reported.
     * @returns Nothing once the rebuild knows what to report.
     */
    async function followStyleModelRebuild(
        previous: ProjectStyleModel,
        changed: readonly string[],
    ): Promise<void> {
        let current: ProjectStyleModel;
        try {
            current = await openStyleModel();
        } catch (error) {
            // Stamped as read, so the broken stylesheet warns once, not on
            // every rebuild until it is fixed.
            styleModelStamps = stylesheetStamps(styleModelFiles);
            emitWarning(keptPrefixWarning(error, previous, 'this watch session'));
            return;
        }
        const before = prefixOf(previous);
        const after = prefixOf(current);
        if (after === before) {
            styleModelRebuildError = null;
            // Warned, not failed: only the objects whose keys changed cover
            // are stale, where a changed prefix leaves every class unstyled.
            if (objectRuleTable(previous) !== objectRuleTable(current)) {
                emitWarning(
                    diagnosticMessage('watch-merge-groups-changed', {
                        changed: changed.map(projectRelative),
                    }),
                );
            }
            return;
        }
        styleModel = previous;
        const { change, ...prefixes } = prefixChange(before, after);
        styleModelRebuildError = diagnosticError('watch-prefix-changed', {
            form: change,
            changed: changed.map(projectRelative),
            ...prefixes,
        });
    }

    /**
     * Re-run the theme scan after a CSS file changed, and write the theme's
     * types again.
     *
     * ANY css edit may add or remove @theme tokens, including in a file
     * `scanCss` does not list and one the scan has not seen yet — so the scan
     * re-discovers project-wide either way. A file that IS listed additionally
     * refreshes the typing scan, which is what rewrites `.csszyx/theme.d.ts`.
     *
     * @param file - Absolute path of the changed stylesheet.
     * @returns Nothing once the theme is settled.
     */
    async function rereadTheme(file: string): Promise<void> {
        const scanCss = options.build?.scanCss;
        // The root `configResolved` settled; the dev server's is the same
        // value, resolved once.
        const root = state.rootDir;
        if (scanCss && matchesAnyPattern(file, scanCss, root)) {
            state.scanCssTheme =
                runThemeScan(
                    root,
                    scanCss,
                    { themeTypes: options.build?.themeTypes, runsOnce },
                    emitWarning,
                ) ?? state.scanCssTheme;
        }
        await settledRead(stylesheetImportResolver, () => runAutoThemeScan(root));
        writeDiscoveredThemeTypes(root);
    }

    /**
     * Read the theme again after a CSS file changed on a dev server, and
     * reload the page when its tokens changed.
     *
     * The walk is settled with Vite's answers before the tokens are compared:
     * an edit that adds an aliased `@import` meets a target Vite has not
     * answered yet, and comparing on that first walk missed the tokens the
     * import brings, so the page kept the registration it booted with.
     *
     * @param ctx - The changed file and the dev server.
     * @param ctx.file - Absolute path of the changed stylesheet.
     * @param ctx.server - The dev server.
     * @returns Nothing once the page has been told.
     */
    async function followThemeTokenEdit(ctx: {
        file: string;
        server: ViteDevServer;
    }): Promise<void> {
        const before = createThemeGroupsModule(themeGroupTokens());
        await rereadTheme(ctx.file);
        // Adding or removing theme tokens changes the szcn merge groups, so
        // the generated registration module is read again.
        const themeGroupsModule = ctx.server.moduleGraph.getModuleById(
            RESOLVED_THEME_GROUPS_VIRTUAL_ID,
        );
        if (themeGroupsModule) ctx.server.moduleGraph.invalidateModule(themeGroupsModule);
        // Invalidating is not enough. A stylesheet edit is a CSS hot update:
        // Vite swaps the styles and never re-executes a JS module, so the
        // registration the page booted with stays in memory and a DELETED
        // token keeps grouping classes the stylesheet no longer defines. Only
        // a reload re-runs it — and only when the tokens actually changed, so
        // ordinary CSS edits keep the hot update they should.
        if (createThemeGroupsModule(themeGroupTokens()) !== before) {
            ctx.server.ws.send({ type: 'full-reload' });
        }
    }

    /**
     * Answer a hot update, following changed stylesheet facts or source candidates.
     *
     * @param pass - Which pass this is and the graph its answer belongs to.
     * @param pass.isClientPass - True for the pass that owns the page.
     * @param pass.moduleGraph - Returns the graph this hook's answer belongs to.
     * @param ctx - The changed file and the dev server.
     * @param ctx.file - Absolute path of the file the watcher reported.
     * @param ctx.server - The dev server.
     * @returns The same answer as `handleHotFile`, once any prefix change is followed.
     */
    function handleHotFileFollowingPrefix<TModule>(
        pass: {
            isClientPass: boolean;
            moduleGraph: () => {
                getModulesByFile: (file: string) => Iterable<TModule> | undefined;
            };
        },
        ctx: { file: string; server: ViteDevServer },
    ): TModule[] | undefined | Promise<TModule[] | undefined> {
        const answer = handleHotFile(pass, ctx);
        if (!pass.isClientPass) return answer;
        if (
            (shouldProcessSource(ctx.file) || MARKUP_EXTENSIONS.has(path.extname(ctx.file))) &&
            walkReadsHooksFrom(ctx.file)
        ) {
            // Before the module is transformed again: a hook it gained keeps a
            // class in the modules already served. A file the walk would not
            // read hooks from is read when the bundler transforms it.
            try {
                readSourceHooks(ctx.file, fs.readFileSync(ctx.file, 'utf8'));
            } catch {
                // A file gone since the event selects on nothing new.
            }
        }
        if (ctx.file.endsWith('.css')) {
            return followThemeTokenEdit(ctx)
                .then(() => followStyleModelEdit(ctx))
                .then(() => answer);
        }
        if (shouldProcessSource(ctx.file)) {
            return followMergeTableEdit({ server: ctx.server, sourceEdit: true }).then(
                () => answer,
            );
        }
        return answer;
    }

    /**
     * The one HMR handler behind both Vite hooks: updates the safelist when a
     * source file gains new `sz` classes. A CSS file's theme scan follows it,
     * in {@link followThemeTokenEdit}.
     *
     * Two hooks share it because Vite generations differ in which one they
     * call. Vite 6 and later run `hotUpdate` once per environment and ignore
     * a `handleHotUpdate` declared beside it; Vite 5 knows only
     * `handleHotUpdate`. A plugin that declared the new hook alone was never
     * told about a file change on Vite 5, so an `sz` edit that introduced a
     * class the prescan had not seen produced no CSS — the page stayed open,
     * the element lost its padding, and nothing said why.
     *
     * @param pass - Which pass this is and the graph its answer belongs to.
     * @param pass.isClientPass - True for the pass that owns the page. State
     * mutation and re-transforming the file happen there alone, so a server
     * with several environments pays for them once.
     * @param pass.moduleGraph - Returns the graph Vite replaces with this
     * hook's answer; read only when the changed file is the safelist.
     * @param ctx - The changed file and the dev server.
     * @param ctx.file - Absolute path of the file the watcher reported.
     * @param ctx.server - The dev server: its graph, config, watcher and socket.
     * @returns The modules a safelist write affects, so Vite hot-updates the
     * stylesheet instead of reloading the page; undefined otherwise, which
     * leaves Vite's own handling in place.
     */
    function handleHotFile<TModule>(
        pass: {
            isClientPass: boolean;
            moduleGraph: () => {
                getModulesByFile: (file: string) => Iterable<TModule> | undefined;
            };
        },
        ctx: { file: string; server: ViteDevServer },
    ): TModule[] | undefined {
        const { isClientPass } = pass;
        if (isClientPass) {
            // First edit = the initial module-load wave is over; any
            // handoff entries left belong to files the dev server
            // never imported, and each retains a transformed-code
            // string for nothing.
            prescanResultHandoff.clear();
        }
        // A safelist write is not a file the dev server can match
        // to a module, and `@tailwindcss/vite` answers such a
        // change with an unaddressed full-reload when the file is
        // one it scanned and its only modules are the asset nodes
        // `addWatchFile` made. Growing the class set therefore
        // threw away React state, scroll position and open dialogs
        // on the first use of each new utility per server
        // lifetime, while the stylesheet had already been
        // hot-updated correctly in the same tick (field-reported;
        // the file was `.html` then, so Vite's own `.html` reload
        // fired as well).
        //
        // Naming the Tailwind entries as the modules this change
        // affects is simply true: they `@source` the safelist, so
        // their generated CSS is what a safelist write changes.
        // Vite then takes its ordinary CSS-update path.
        //
        // Compared with the separators Vite uses: it normalizes
        // every watcher path to forward slashes before the hook
        // sees it, while `path.join` answers with backslashes on
        // Windows, and a byte-for-byte comparison of the two
        // never matches there.
        if (
            withPosixSeparators(ctx.file) ===
            withPosixSeparators(path.join(state.rootDir, SAFELIST_FILENAME))
        ) {
            // Answered even when the lookup finds nothing, because
            // an EMPTY set is the safe answer here and silence is
            // not: `@tailwindcss/vite` returns early from its hot
            // update on an empty module list, while silence leaves
            // it looking at the asset nodes for a file it scanned
            // and sending its unaddressed reload. Vite's own
            // empty-set branch only reloads for `.html`, which the
            // safelist no longer is.
            // From the graph the calling hook owns: `hotUpdate`'s
            // answer replaces THAT environment's module list
            // verbatim, and `handleHotUpdate`'s the server-wide one.
            // Mixing them hands Vite foreign node objects.
            return tailwindEntryModules(pass.moduleGraph());
        }

        // Every other file csszyx writes under `.csszyx/` — the merge
        // registration for jest and Next, the merge table, the theme types —
        // meets the same Tailwind: its automatic source scan reaches the
        // directory, so each is a watched asset, and a write to one with only
        // asset modules drew the unaddressed reload the safelist answer above
        // prevents. A source edit rewrites the registration whenever it adds a
        // class, so the page reloaded on the first use of each one. Nothing is
        // lost by leaving the asset nodes out: the stylesheet follows the
        // safelist, and a module the app really imports from here keeps its
        // own hot update.
        if (isStateFile(ctx.file)) {
            return [...(pass.moduleGraph().getModulesByFile(ctx.file) ?? [])].filter(
                isImportedModule,
            );
        }

        if (isClientPass) discoverHotFileClasses(ctx.file, ctx.server.watcher);
        return undefined;
    }

    /**
     * Whether csszyx wrote this file into the project's `.csszyx` directory.
     *
     * @param file - Absolute path the watcher reported.
     * @returns True for a file under `<root>/.csszyx/`.
     */
    function isStateFile(file: string): boolean {
        const stateDir = withPosixSeparators(path.join(state.rootDir, '.csszyx'));
        return withPosixSeparators(file).startsWith(`${stateDir}/`);
    }

    /**
     * Process a Tailwind CSS entry and inject the generated-class source.
     *
     * @param code CSS source.
     * @param id Bundler module identifier.
     * @returns Rewritten CSS result when a directive was added, otherwise null.
     */
    function transformTailwindCssEntry(
        code: string,
        id: string,
    ): { code: string; map: null } | null {
        state.sawAnyCss = true;
        // A stylesheet still pointing at the pre-0.15.0 safelist would scan
        // nothing and lose every csszyx class in silence; stop the build and
        // say what replaced it.
        const cssFile = moduleIdPath(id);
        const legacy = findLegacySourceDirective(code, cssFile);
        if (legacy !== null) {
            throw legacySourceError(projectRelative(cssFile), legacy.target);
        }
        if (!cssImportsTailwind(code)) return null;
        state.sawTailwindEntry = true;
        // Recorded before the candidate check below returns: an entry with
        // nothing to inject yet is still the entry a later safelist write has
        // to hot-update, and the first write is exactly the one that used to
        // reload the page.
        const entryFile = moduleIdPath(id);
        // A component's style block reaches this transform because its id ends
        // in `.css` — `App.vue?vue&type=style&index=0&lang.css` — while the
        // file behind it is the whole component. Recording that file as an
        // entry makes every later safelist write answer with everything the
        // SFC compiled to, template and script included, and Vite turns that
        // into a `js-update` that re-runs the component and drops its state.
        // The `@source` directive below still goes in, so the block's own
        // Tailwind build sees the safelist; only the hot-update address is
        // withheld, and a stylesheet importing Tailwind from a `.vue` file is
        // rare enough that losing it costs a reload rather than correctness.
        if (STYLESHEET_FILE_EXTENSIONS.some(ext => entryFile.endsWith(ext))) {
            state.tailwindEntryFiles.add(entryFile);
        }
        if (cssHasContentScope(code)) state.tailwindEntryScoped = true;
        if (!hasInjectableTailwindCandidate(state.classes)) return null;

        const relPath = computeSafelistRelPath(state.rootDir, SAFELIST_FILENAME, id);
        const transformed = appendTailwindSourceDirective(code, relPath);
        return transformed === null ? null : { code: transformed, map: null };
    }

    /**
     * Surface compiler diagnostics at the level the project's policy gives
     * each one.
     *
     * @param result Compiler transform result.
     * @param id Bundler module identifier.
     * @param warn Bundler warning callback.
     * @param source The module source, whose version decides what was already said.
     * @param watch The bundler's `addWatchFile`, on a lane that keeps an
     *        unchanged module across rebuilds; absent on a dev server, which
     *        sends every module through again itself.
     */
    function reportTransformDiagnostics(
        result: SourceTransformResult,
        id: string,
        warn: (message: string) => void,
        source: string,
        watch?: (file: string) => void,
    ): void {
        const file = moduleIdPath(id);
        const relative = projectRelative(file);
        // Every version, clean ones too: an undo back to a version that had
        // findings must read as an edit, not as the version already said.
        diagnosticLimiter.version(relative, sha256Of(source).hex);
        if (!hasFindings(result.diagnostics, result.issues)) return;
        // A watch rebuild keeps this module, and with it the levels it was
        // reported at, unless it depends on the files the levels come from:
        // an edit to one lowers it again, and its findings are said again.
        // Only a module with findings: no level makes a clean one say anything.
        if (watch !== undefined) for (const file of diagnosticPolicyFiles()) watch(file);
        const routed = routeTransformDiagnostics({
            diagnostics: result.diagnostics,
            issues: result.issues,
            diagnosticFile: diagnosticFileOf(result),
            id,
            file: relative,
            quiet,
            holdInfo: shouldHoldAdvisories(quiet, serving, process.env.NODE_ENV),
            policy: diagnosticPolicy,
            limiter: diagnosticLimiter,
        });
        for (const warning of routed.spread) state.spreadWarnings.add(warning);
        for (const line of routed.immediate) console.warn(line);
        // Held back, but counted. These are `info` by the policy — the runtime
        // path works and the classes are collected — so a production build is
        // right not to list them. It is not right to leave the reader
        // believing the fallbacks it DID list are all of them, which is how a
        // site that only ever falls back at an sz prop stays invisible to
        // anyone reading the log.
        state.suppressedAdvisories += routed.heldAdvisories;
        for (const line of routed.advisories) warn(line);
        if (serving) capFlush.schedule();
    }

    /**
     * Read what a transformed module tells the build before it is lowered:
     * the merge hooks its markup selects on, and for a source the authored
     * classes and global variables it uses.
     *
     * @param id - The module id.
     * @param code - Its source.
     * @returns False when the module is neither a stylesheet nor a source
     *          this plugin transforms.
     */
    function readTransformedSourceFacts(id: string, code: string): boolean {
        const markup = MARKUP_EXTENSIONS.has(path.extname(id));
        if (markup && !isHardIgnored(id) && !isUserExcluded(id)) {
            readSourceHooks(id, code);
        }
        if (!shouldProcessCss(id) && !shouldProcessSource(id)) return false;
        if (shouldProcessSource(id)) {
            trackGlobalVarSourceFile(id, code);
            recordAuthoredClassesOf(id, code);
            // A module that may hold `sz` goes through `transformSzSource`,
            // which reads the text it ships; reading the source too was a
            // second read the first one replaced.
            if (!moduleMayHoldSz(code)) recordUnmarkedNames(id, code);
            if (!markup) readSourceHooks(id, code);
        }
        return true;
    }

    /**
     * Convert a compiler result into the shared pre-transform state.
     *
     * @param result Compiler transform result.
     * @returns Transform output carrying compiler helper usage and classes.
     */
    function compilerPreTransformOutput(result: SourceTransformResult): PreTransformOutput {
        return { ...scalarFieldsOf(result), szClasses: result.classes };
    }

    /**
     * Lower a template's `sz` with its framework's adapter, loaded already.
     * The transform hook and the prescan lower a file alike.
     *
     * @param framework - The framework whose adapter lowers it.
     * @param code - The template's text.
     * @param id - Its path or bundler id.
     * @returns The adapter's result.
     */
    function lowerTemplate(
        framework: TemplateFramework,
        code: string,
        id: string,
    ): ReturnType<TemplatePreprocess> {
        const { preprocess } = templateAdapters[framework] as TemplateAdapter;
        return preprocess(code, {
            // Every line names the file as the project reads it.
            filename: diagnosticPath(id, state.rootDir),
            parser: activeParser().parser,
            classPrefix: createCompilerOptions().classPrefix,
        });
    }

    /**
     * Read what a template's lowered text writes: an adapter marks nothing, so
     * every class it writes stays unrenamed, and the source holds only `sz`,
     * so those classes are in its output alone, where Tailwind's own scan of
     * the source never looks.
     *
     * The output is still a component of its framework, read as any
     * template's text is ({@link templateClassNamesOf}).
     *
     * @param framework - The framework whose adapter lowered it.
     * @param id - Its path or bundler id.
     * @param lowered - The adapter's output.
     * @returns The classes the output writes, for the safelist.
     */
    function recordTemplateOutput(
        framework: TemplateFramework,
        id: string,
        lowered: string,
    ): Set<string> {
        recordUnmarkedNames(id, lowered);
        return templateClassNamesOf({ framework, id, text: lowered, kind: 'output' });
    }

    /**
     * Per template and text kind, the digest of the text last read and what
     * {@link templateClassNamesOf} read from it: one entry a file and kind,
     * as `unmarkedNamesByFile` keeps.
     */
    const templateClassReads = new Map<string, { digest: string; names: ReadonlySet<string> }>();

    /**
     * The class names a template's text puts in the DOM. With its adapter
     * loaded, its framework's own parser reads them (`templateClassNames`):
     * static `class` words, `class:` directives, and the class binding
     * expressions, Vue's through the class scanner's expression reader. A
     * text is read once per process; the prescan and the transform hook read
     * the same text.
     *
     * Without the adapter, for a file its framework cannot parse, or when the
     * framework itself is missing (`vue` and `svelte` are optional peers, so a
     * React project with one stray `.vue` file has the adapter and no Vue),
     * the text is read as markup ({@link markupClassNames}).
     *
     * Cost: one parse a text (about 0.01 ms a Vue file, 0.1 ms a Svelte
     * component), then a hash.
     *
     * @param template - The text to read.
     * @param template.framework - Its framework.
     * @param template.id - Its path or bundler id.
     * @param template.text - Its text.
     * @param template.kind - Whether it is the source or the adapter's output.
     * @returns The names; a set the caller may add to.
     */
    function templateClassNamesOf(template: {
        framework: TemplateFramework;
        id: string;
        text: string;
        kind: 'source' | 'output';
    }): Set<string> {
        const { framework, id, text, kind } = template;
        const adapter = templateAdapters[framework];
        const key = `${kind}:${normalizeSourceFilename(id)}`;
        const digest = sha256Of(text).base64;
        const known = templateClassReads.get(key);
        if (known?.digest === digest) return new Set(known.names);
        const reading = adapter === undefined ? null : readWithFramework(adapter, text);
        const names = reading === null ? markupClassNames(text) : new Set(reading.names);
        for (const expression of reading?.expressions ?? []) {
            collectClassExpressionNames(names, expression);
        }
        // Only the adapter's reading is the file's for good.
        if (adapter !== undefined) templateClassReads.set(key, { digest, names });
        return new Set(names);
    }

    /**
     * The class names of markup read without its framework: each `class`
     * attribute as the HTML tokenizer reads it (`htmlClassNames`), so text
     * such as `Don't` is text, and the class scanner's reading for a binding
     * such as Vue's `:class="'p-4'"`, which only adds names.
     *
     * @param text - The markup.
     * @returns The names.
     */
    function markupClassNames(text: string): Set<string> {
        const names = collectAuthoredClassNames(text, engineOptions());
        for (const { name } of htmlClassNames(text, engineOptions())) names.add(name);
        return names;
    }

    /**
     * Dispatch one sz-bearing source module to its framework/compiler lane.
     *
     * @param code Source module contents.
     * @param id Bundler module identifier.
     * @param warn Bundler warning callback.
     * @param watch The bundler's `addWatchFile`, for {@link reportTransformDiagnostics}.
     * @returns Adapter or compiler output with runtime-helper usage.
     */
    function transformSzSource(
        code: string,
        id: string,
        warn: (message: string) => void,
        watch?: (file: string) => void,
    ): PreTransformOutput {
        const framework = templateFrameworkOf(id);
        if (framework !== null) {
            // A template has no csszyx runtime: a value the engine cannot
            // resolve at build time is an error, and the build stops on it.
            const result = lowerTemplate(framework, code, id);
            (reportTemplateSzDiagnostics as TemplateReport)(
                {
                    warn,
                    error: error => {
                        throw error;
                    },
                },
                result.diagnostics,
            );
            for (const className of recordTemplateOutput(framework, id, result.code)) {
                addSafelistClass(className);
            }
            return { ...unchangedPreTransform(result.code), transformed: result.code !== code };
        }

        const transformStarted = performance.now();
        const result = transformConfiguredSource(code, id);
        traceBenchTiming('transform-hook', id, performance.now() - transformStarted);
        recordFileVarMangleEntries(state, id, cssVariableEntries(result));
        recordFileCSSVariableMetrics(state, id, result.code);
        recordSzClasses(id, result);
        recordUnmarkedNames(id, result.code);
        reportTransformDiagnostics(result, id, warn, code, watch);
        for (const [token, data] of result.recoveryTokens) state.recoveryTokens.set(token, data);
        return compilerPreTransformOutput(result);
    }

    /**
     * Stamp the hydration checksum onto an SSR document module's `<html>`.
     *
     * Only the attribute: the mangle map travels through the bundled
     * registration module on every lane, so no document carries executable
     * inline script for it.
     *
     * @param code Transformed source module.
     * @param id Bundler module identifier.
     * @returns Rewritten source for a layout document, otherwise null.
     */
    function injectLayoutHydration(code: string, id: string): string | null {
        if (!code.includes('<html') || !/(?:layout|Root|Document|app)\.tsx?$/i.test(id)) {
            return null;
        }
        const attrName = options.production?.minify ? 'data-sz-cs' : 'data-sz-checksum';
        const htmlTag = findOpeningTag(code, 'html');
        if (!htmlTag) {
            return code;
        }
        let transformedCode = `${code.slice(0, htmlTag.close)} ${attrName}="${CHECKSUM_PLACEHOLDER}"${code.slice(htmlTag.close)}`;

        // The census: inert `application/json`, never evaluated, so a strict
        // `script-src` does not apply to it. It is the payload
        // `verifyMangleChecksumAsync()` reads from the DOM — which this lane
        // never carried, so hydration verification had nothing to read here —
        // and it is what makes a mangled class traceable back to its original
        // name in devtools without rebuilding.
        const censusTag = `<script id="__CSSZYX_MANGLE_MAP__" type="application/json" dangerouslySetInnerHTML={{__html: \`${CENSUS_PLACEHOLDER}\`}} />`;
        const bodyTag =
            censusRequested && censusHasContent() ? findOpeningTag(transformedCode, 'body') : null;
        if (bodyTag) {
            transformedCode = `${transformedCode.slice(0, bodyTag.close + 1)}${censusTag}${transformedCode.slice(bodyTag.close + 1)}`;
        }
        return transformedCode;
    }

    /**
     * Collect runtime helpers required by one compiler transform.
     *
     * @param output Pre-transform helper usage.
     * @returns Runtime export names in stable import order.
     */
    function requiredRuntimeHelpers(output: PreTransformOutput): {
        barrel: string[];
        merge: string[];
    } {
        // A file whose only object-capable emissions are _szPart calls with
        // provably string-or-falsy arguments never lowers at runtime: its
        // merge helpers come from the compiler-free entry, saving the whole
        // browser transform. Any _sz or _szMerge emission keeps the barrel,
        // whose helpers self-register the lowerer.
        return runtimeHelperGroupsFromUsage(output);
    }

    /**
     * Inject the compiler runtime helpers a module's compiled code calls.
     *
     * @param code Transformed source module.
     * @param output Pre-transform helper usage.
     * @param id The module id, whose path settles the format a registration
     *        is written in.
     * @returns Rewritten source when imports were added, otherwise null.
     */
    function injectRuntimeHelpers(
        code: string,
        output: PreTransformOutput,
        id: string,
    ): string | null {
        const injected = injectRuntimeHelperImports(code, output);
        const current = injected ?? code;
        // A module no stylesheet was read for lowers nothing through the engine,
        // so it has no prefix to register. Vite serves and builds every source
        // as an ES module, whatever its extension or package type; the id still
        // names the dialect the engine parses, such as TypeScript.
        const registered = registerRuntimeClassPrefix(
            current,
            requiredRuntimeHelpers(output),
            styleModel === undefined ? null : prefixOf(styleModel),
            {
                file: id,
                format: activeFramework === 'vite' ? 'esm' : undefined,
                parser: activeParser().parser,
            },
        );
        return registered === current ? injected : registered;
    }

    /**
     * Write the import of each compiler runtime helper a module calls.
     *
     * Each is a statement of its own and no import the module already has is
     * read or appended to: the engine calls a helper by a name the source
     * does not spell (`helper_names.rs`), so nothing in its output binds that
     * name, and a clause found by reading text may stand in JSX text.
     *
     * @param code Transformed source module.
     * @param output Pre-transform helper usage.
     * @returns Rewritten source when imports were added, otherwise null.
     */
    function injectRuntimeHelperImports(code: string, output: PreTransformOutput): string | null {
        const groups = requiredRuntimeHelpers(output);
        const aliases = output.helperAliases;
        const statement = (names: readonly string[], entry: string): string =>
            `import { ${names.map(name => helperSpecifier(name, aliases)).join(', ')} } from '${entry}';\n`;
        let result: string | null = null;
        if (groups.merge.length > 0) {
            result = insertRuntimeImport(code, statement(groups.merge, '@csszyx/runtime/merge'));
        }
        if (groups.barrel.length > 0) {
            result = insertRuntimeImport(
                result ?? code,
                statement(groups.barrel, '@csszyx/runtime'),
            );
        }
        return result;
    }

    /**
     * The theme token names the registration module carries.
     *
     * One source for the module's payload and for the hot-update comparison
     * that decides whether a stylesheet edit changed anything — building the
     * shape twice is how the two would drift and the reload stop firing.
     *
     * @returns Token names per szcn merge-group category.
     */
    function themeGroupTokens(): ThemeGroupTokens {
        const theme = state.parsedTheme;
        return {
            colors: theme?.colors ?? [],
            textSizes: theme?.textSizes ?? [],
            fontFamilies: theme?.fonts ?? [],
            fontWeights: theme?.fontWeights ?? [],
        };
    }

    /**
     * Inject theme-group registration into modules that can call szcn.
     *
     * @param code Original source used for authored szcn detection.
     * @param transformedCode Current transformed source.
     * @param id Bundler module identifier.
     * @param usesSzcn Whether the compiler emitted szcn usage.
     * @returns Rewritten source when registration is needed, otherwise null.
     */
    function injectThemeGroups(
        code: string,
        transformedCode: string,
        id: string,
        usesSzcn: boolean,
    ): string | null {
        if (
            (!usesSzcn && !/\bszcn\s*\(/.test(code)) ||
            transformedCode.includes(THEME_GROUPS_VIRTUAL_ID) ||
            transformedCode.includes(THEME_GROUPS_FILE_MARKER) ||
            !shouldProcessSource(id)
        ) {
            return null;
        }
        collectMergeCallClasses(code);
        // webpack reads the colon in `virtual:` as a URI scheme and fails the
        // build before any resolve plugin runs — the same reason the
        // mangle-runtime injection is lane-gated. Gating this one off instead
        // would silently cost the lane its theme merge groups, so it gets the
        // registration as a real file, exactly like the Turbopack loader does.
        if (activeFramework === 'webpack') {
            const groups = ensureThemeGroupsFile(
                state.rootDir,
                path.join(state.rootDir, '.csszyx'),
            );
            if (groups.file === null) return null;
            const from = moduleIdPath(id);
            // After any directive prologue: Next rejects a module whose
            // `'use client'` is not its first statement.
            return insertRuntimeImport(transformedCode, sideEffectImport(from, groups.file));
        }
        return insertRuntimeImport(transformedCode, `import '${THEME_GROUPS_VIRTUAL_ID}';\n`);
    }

    /**
     * Bundler lane this instance is running under, recorded by each lane's
     * entry hook. Gates the mangle-runtime injection: `virtual:`-prefixed
     * imports resolve through rollup-convention hooks, but webpack parses the
     * colon as a URI scheme and fails the build with an UnhandledSchemeError
     * before any resolve plugin runs.
     */
    let activeFramework: 'vite' | 'rollup' | 'webpack' | 'esbuild' | undefined;

    /**
     * Inject the self-installing mangle map into modules that call runtime
     * helpers. The map otherwise reaches the page only through the transformed
     * HTML document — a delivery path embedded builds and inline-script CSP
     * policies do not have — and without it `szr`/`szv` resolve classes to
     * their original names while the CSS ships mangled (field-reported as
     * silently dropped styles). Importing the module from every helper
     * consumer keeps the map inside the JS bundle, ahead of first helper use
     * in module order; the module itself is checksum-guarded so the HTML
     * script and multiple importers cannot fight.
     *
     * @param transformedCode Current transformed source.
     * @param id Bundler module identifier.
     * @returns Rewritten source when the module needs the map, otherwise null.
     */
    function injectMangleRuntime(transformedCode: string, id: string): string | null {
        // Rollup-convention lanes only. webpack registers the map as an entry
        // of its own (see `applyWebpackMangleRuntimeEntry`), which reaches
        // consumers no per-module scan can: a `require()` call, a dynamic
        // import, or a pre-compiled package under `node_modules` the plugin
        // never processes. esbuild receives no csszyx virtual imports today
        // and is left out until exercised.
        if (activeFramework !== 'vite' && activeFramework !== 'rollup') {
            return null;
        }
        // Guard order is cost order: flag, then the short id, and only then
        // the two scans over module code (this runs for every module of a
        // production build).
        if (
            !manglingEnabled ||
            !shouldProcessSource(id) ||
            // Any runtime entry, not only the main one: `/split` decodes a
            // token through the registry too, and a module that loads before
            // any other installs it read the original names
            // (`pick('z', 'padding')` gave '' while the module loaded).
            !loadsCsszyxRuntime(transformedCode) ||
            transformedCode.includes(MANGLE_RUNTIME_VIRTUAL_ID)
        ) {
            return null;
        }
        // After any use directive, not prepended: an import ahead of
        // `'use server'` would demote the directive to a plain string and the
        // RSC boundary guard would misclassify the module.
        return insertRuntimeImport(transformedCode, `import '${MANGLE_RUNTIME_VIRTUAL_ID}';\n`);
    }

    /**
     * Pull in the module that registers what the project's Tailwind does not serve.
     *
     * Anywhere `splitBox` can be reached, the registration has to have run
     * first, so this rides the same test the mangle runtime uses: a module that
     * imports the csszyx runtime. The bundler folds the repeated import into
     * one instance.
     *
     * Vite and Rollup only, exactly like the mangle runtime -- webpack reads
     * the colon in `virtual:` as a URI scheme and fails before any resolve
     * plugin runs.
     *
     * The generated module reads the runtime's main entry. It is injected into
     * modules importing any entry, `/merge` included, and still costs a
     * `/merge`-only app nothing to speak of: the main entry tree-shakes, and
     * the registration plus the merge entry measured 713 B gzip.
     *
     * @param transformedCode - Current transformed source.
     * @param id - Bundler module identifier.
     * @returns Rewritten source when the import is needed, otherwise null.
     */
    function injectUnservedRuntime(transformedCode: string, id: string): string | null {
        // Any entry, not only the main one: a module the compiler routed to
        // `/merge` merges through `_szcn` and needs the table as much.
        if (!shouldProcessSource(id) || !loadsCsszyxRuntime(transformedCode)) return null;
        if (activeFramework === 'webpack') {
            // Next compiles a page in several layers, each with its own copy of
            // the runtime, and adds its entries itself, so the registration
            // prepended to the configured entries reaches none of them. Imported
            // here it lands in the layer of the module importing it, and
            // `processAssets` fills it in every chunk.
            if (webpackUnservedFile === null) return null;
            const from = moduleIdPath(id);
            const statement = sideEffectImport(from, webpackUnservedFile);
            if (transformedCode.includes(statement)) return null;
            return insertRuntimeImport(transformedCode, statement);
        }
        if (activeFramework !== 'vite' && activeFramework !== 'rollup') return null;
        if (transformedCode.includes(UNSERVED_VIRTUAL_ID)) return null;
        return insertRuntimeImport(transformedCode, `import '${UNSERVED_VIRTUAL_ID}';\n`);
    }

    /**
     * Import the variant table `dynamic()` reads from a module that loads
     * `@csszyx/dynamic` (ADR 0039): the virtual module on Vite and rollup,
     * the file under `.csszyx/` on webpack and esbuild.
     *
     * @param transformedCode - Current transformed source.
     * @param id - Bundler module identifier.
     * @returns Rewritten source when the import is needed, otherwise null.
     */
    function injectVariantTable(transformedCode: string, id: string): string | null {
        // Only a source module reaches here: the transform returns earlier for
        // a stylesheet and for what it does not process.
        if (!loadsCsszyxDynamic(transformedCode)) return null;
        // Read and written before the import below, which needs the file.
        wantVariantTable();
        let imported: string | null = null;
        if (activeFramework === 'webpack' || activeFramework === 'esbuild') {
            if (!variantTableFileWritten) return null;
            const from = moduleIdPath(id);
            imported = importVariantTableFile(transformedCode, from, state.rootDir);
        } else if (activeFramework === 'vite' || activeFramework === 'rollup') {
            imported = importVariantTableModule(transformedCode);
        }
        if (imported !== null) warnUnresolvedDynamicOnce();
        return imported;
    }

    /** Whether the unresolved-dynamic warning was given (once per plugin). */
    let unresolvedDynamicWarned = false;

    /**
     * Say once when a module loads `dynamic()` but the root resolves neither
     * package, where the table module registers nothing.
     */
    function warnUnresolvedDynamicOnce(): void {
        if (unresolvedDynamicWarned) return;
        unresolvedDynamicWarned = true;
        if (registerSpecifier(state.rootDir) === null) {
            emitWarning(unresolvedDynamicWarning(state.rootDir));
        }
    }

    /** The webpack lane's registration file, once its compiler has written it. */
    let webpackUnservedFile: string | null = null;

    /**
     * Prepend the unserved-class registration to every webpack entrypoint.
     *
     * Unlike the mangle runtime this is not gated on a feature flag: the list
     * decides where a class lands, so a build that skipped it would route
     * differently from one that did not.
     *
     * @param compiler - The webpack compiler this plugin instance runs under.
     */
    function applyWebpackUnservedEntry(compiler: WebpackCompiler): void {
        const root = compiler.context;
        // An entry is prepended to EVERY entrypoint, so unlike the Vite lane --
        // which only reaches modules that already import the runtime -- nothing
        // guarantees the import resolves. A project without it would fail to
        // build over a registration it never asked for, so check first.
        try {
            createRequire(path.join(root, 'package.json')).resolve('@csszyx/runtime');
        } catch {
            return;
        }
        const file = ensureUnservedRuntimeFile(path.join(root, '.csszyx'));
        // An unwritable output directory must not fail the build: without the
        // file every token keeps the placement it had before this existed.
        if (file === null) return;
        webpackUnservedFile = file;
        applyMangleRuntimeEntry(compiler, root, file, () => {});
        // `renderStart` is a Rollup hook and webpack never calls it, so the
        // list would stay empty on this lane and the file would register
        // nothing. `finishModules` is the webpack moment with the same
        // property: every module is built, and no asset has been written.
        compiler.hooks?.thisCompilation?.tap?.('csszyx:unserved', compilation => {
            compilation.hooks?.finishModules?.tapPromise?.('csszyx:unserved', async () => {
                await computeUnservedClasses();
            });
        });
    }

    /**
     * Register the mangle map as an entry of the webpack build.
     *
     * webpack parses the colon in `virtual:` as a URI scheme and fails the
     * build before any resolve plugin runs, so this lane registers from a real
     * generated file — the same answer `theme-groups-file.ts` gives to the
     * same constraint. What differs is how the file is reached.
     *
     * Importing it from each transformed consumer is not enough here, because
     * this lane has no HTML entry to fall back on the way vite does. Anything
     * the transform never sees — a `require()` call, a dynamic import, a
     * pre-compiled kit under `node_modules` — would use runtime helpers with
     * no map registered, and its classes would reach the DOM under names the
     * mangled CSS has no rule for. A global entry is prepended to every
     * entrypoint by webpack itself, so registration is a property of the build
     * rather than of which modules happened to be transformed.
     *
     * Written and applied once per compiler, at plugin-apply time: webpack
     * caches transformed modules across builds, so a rebuild can replay an
     * injected import without running the transform that created the file.
     *
     * @param compiler - The webpack compiler this plugin instance runs under.
     */
    function applyWebpackMangleRuntimeEntry(compiler: WebpackCompiler): void {
        // `compiler.context` is a constructor argument in webpack 5, so it is
        // always a string by the time a plugin applies.
        const root = compiler.context;
        const file = ensureMangleRuntimeFile(
            path.join(root, '.csszyx'),
            globalVarAliasPrefix,
            options.production?.mangleDebugGlobal === true,
        );
        // An unwritable output directory must not fail the build; without the
        // file the runtime helpers fall back to original class names, which is
        // visible in the page rather than wrong at the byte level.
        if (file === null) return;
        // The channel is charged from the callback rather than from a load
        // hook: this lane resolves the module through webpack's own graph, so
        // nothing else observes that it shipped, and an uncharged channel
        // understates what the map cost.
        applyMangleRuntimeEntry(compiler, root, file, () => sizeAccount.channels.add('bundle'));
    }

    /**
     * Register class candidates and decide whether the hook returns source.
     *
     * @param output Completed pre-transform state.
     * @returns Bundler transform output when class discovery ran, otherwise null.
     */
    function collectPreTransformClasses(
        output: PreTransformOutput,
    ): { code: string; map: null } | null {
        if (
            !output.transformed &&
            !output.code.includes('class=') &&
            !output.code.includes('className=')
        ) {
            return null;
        }
        // The classes a module writes itself are already in the safelist:
        // `readTransformedSourceFacts` read its text, and `transformSzSource`
        // the output of a template adapter.
        for (const className of output.szClasses ?? []) {
            addSafelistClass(className);
            state.ownedClasses.add(className);
        }
        return { code: output.code, map: null };
    }

    const prePlugin = createUnplugin<PartialCsszyxConfig, boolean>(
        (_pluginOptions: PartialCsszyxConfig) => ({
            name: 'csszyx:pre',
            enforce: 'pre',

            /**
             * Resolves virtual module IDs for csszyx mangle-map and checksum modules.
             * @param id - the module ID to resolve
             * @returns resolved ID if virtual, null otherwise
             */
            resolveId(id) {
                if (isVirtualModule(id)) {
                    return resolveVirtualModule(id);
                }
                return null;
            },

            /**
             * Restricts the load hook to csszyx's own virtual modules.
             *
             * Without this, unplugin's webpack adapter registers its load
             * loader with `type: 'javascript/auto'` for every module (its
             * include defaults to all ids when no loadInclude exists). That
             * corrupts binary asset modules (images, fonts) in webpack apps —
             * Next.js builds fail with "not a valid image file" / "Module
             * parse failed" on assets that build fine without csszyx.
             * @param id - the module ID webpack is about to load
             * @returns true only for csszyx virtual modules
             */
            loadInclude(id) {
                return (
                    id === RESOLVED_VIRTUAL_MODULE_ID ||
                    id === RESOLVED_VIRTUAL_CHECKSUM_ID ||
                    id === RESOLVED_THEME_GROUPS_VIRTUAL_ID ||
                    id === RESOLVED_MANGLE_RUNTIME_VIRTUAL_ID ||
                    id === RESOLVED_UNSERVED_VIRTUAL_ID ||
                    id === RESOLVED_VARIANT_TABLE_VIRTUAL_ID
                );
            },

            /**
             * Loads virtual module content — generates mangle map or checksum module code.
             * @param id - the resolved module ID to load
             * @returns generated module source if virtual, null otherwise
             */
            load(id) {
                if (id === RESOLVED_VIRTUAL_MODULE_ID) {
                    finalizeMangleMap();
                    return createMangleMapModule(
                        state.mangleMap,
                        state.checksum,
                        state.varMangleMap,
                        state.cssVarMetrics,
                    );
                }
                if (id === RESOLVED_VIRTUAL_CHECKSUM_ID) {
                    finalizeMangleMap();
                    return createChecksumModule(state.checksum);
                }
                if (id === RESOLVED_MANGLE_RUNTIME_VIRTUAL_ID) {
                    // No finalize here: the module carries placeholders that
                    // output processing fills from the FINAL map, after the
                    // mangle passes have run over the chunk.
                    sizeAccount.channels.add('bundle');
                    return createMangleRuntimeModule(
                        globalVarAliasPrefix,
                        options.production?.mangleDebugGlobal === true,
                    );
                }
                if (id === RESOLVED_UNSERVED_VIRTUAL_ID) {
                    // A build leaves a hole here and fills it in `renderChunk`,
                    // where every module has been transformed. A dev server
                    // never renders a chunk, so that hole would reach the
                    // browser as an undefined identifier and throw on
                    // evaluation. It does not need the hole: the prescan walked
                    // every source at `configResolved`, so the answer is already
                    // available and only this branch waits for it.
                    if (!serving) return createUnservedRuntimeModule();
                    return computeUnservedClasses().then(() =>
                        createUnservedRuntimeModule(unservedClasses, mergeSignatureTable, 'vite'),
                    );
                }
                if (id === RESOLVED_THEME_GROUPS_VIRTUAL_ID) {
                    return createThemeGroupsModule(themeGroupTokens());
                }
                if (id === RESOLVED_VARIANT_TABLE_VIRTUAL_ID) {
                    wantVariantTable();
                    return createVariantTableModule(
                        styleModel?.variantTable().table ?? null,
                        state.rootDir,
                    );
                }
                return null;
            },

            /**
             * Filters files for the pre-transform phase — source files plus CSS files.
             * CSS files need special handling to append an @source directive for Tailwind class discovery.
             * @param resource - the bundler id to check; a request's `#fragment`
             *        is cut before anything reads it
             * @returns true if the file should be transformed, false otherwise
             */
            transformInclude(resource) {
                const id = withoutUrlFragment(resource, isFilePath);
                // Handle CSS files to point Tailwind at the discovered-class safelist via @source
                if (shouldProcessCss(id)) {
                    return true;
                }
                // Only handle source files in PRE phase
                if (shouldProcessSource(id)) {
                    return true;
                }
                // The bundler resolved this module, so it is genuinely part of
                // the build even when the prescan never walked its directory —
                // which is the case for a package tree OUTSIDE the project
                // root. Recording the skip here is the only way that layout can
                // ever be reported; the prescan walk alone sees nothing.
                recordPackagesSkipIfSz(moduleIdPath(id));
                return false;
            },

            /**
             * Core transform: detects sz prop, compiles to className, injects runtime, collects classes.
             * For CSS files: appends an @source directive so Tailwind generates CSS for sz-derived classes.
             * @param code - the source code to transform
             * @param resource - the bundler id of the module being transformed;
             *        a request's `#fragment` is cut before anything reads it
             * @returns transformed code with source map, or null if no changes were made
             */
            transform(code, resource) {
                const id = withoutUrlFragment(resource, isFilePath);
                // Bundlers without the vite/webpack lifecycle hooks (rollup,
                // esbuild) still announce on the first real transform.
                announceActiveParser();
                if (!readTransformedSourceFacts(id, code)) return null;

                if (matchesScriptExtension(id, SOURCE_MODULE_EXTENSIONS)) {
                    assertNoRSCBoundaryViolation(code, id, activeParser().parser);
                }

                if (matchesScriptExtension(id, ['.css'])) {
                    return transformTailwindCssEntry(code, id);
                }

                const hasSzProp = moduleMayHoldSz(code);
                // What the prescan would have read from it, `szv` included,
                // which the transform does not lower.
                if (hasSzProp || fileMayContainSafelistableSz(code)) recordGitignoredSz(id);
                const lower = (): ReturnType<typeof collectPreTransformClasses> => {
                    // Every bundler's context has it; a caller that drives the
                    // hook by hand may not.
                    const watch =
                        serving || typeof this.addWatchFile !== 'function'
                            ? undefined
                            : (file: string) => this.addWatchFile(file);
                    const output = hasSzProp
                        ? transformSzSource(
                              code,
                              id,
                              message => this.warn(codedWarning(message)),
                              watch,
                          )
                        : unchangedPreTransform(code);
                    if (!hasSzProp && shouldProcessSource(id)) {
                        recordFileVarMangleEntries(state, id, []);
                        recordFileCSSVariableMetrics(state, id, null);
                    }

                    // Sequential, and order matters: each injector reads the source
                    // the previous one produced.
                    applyInjection(output, injectLayoutHydration(output.code, id));
                    applyInjection(output, injectRuntimeHelpers(output.code, output, id));
                    applyInjection(
                        output,
                        injectThemeGroups(code, output.code, id, output.usesSzcn),
                    );
                    applyInjection(output, injectMangleRuntime(output.code, id));
                    applyInjection(output, injectUnservedRuntime(output.code, id));
                    applyInjection(output, injectVariantTable(output.code, id));

                    if (matchesScriptExtension(id, SOURCE_MODULE_EXTENSIONS)) {
                        assertNoRSCBoundaryViolation(output.code, id, activeParser().parser);
                        if (!skipRscRecords) {
                            const record = createRSCModuleRecord(
                                output.code,
                                id,
                                activeParser().parser,
                            );
                            state.rscModules.set(record.id, record);
                        }
                    }
                    return collectPreTransformClasses(output);
                };
                const framework = hasSzProp ? templateFrameworkOf(id) : null;
                // The first file of a framework loads its adapter, so a build of
                // another framework never does.
                if (framework !== null && templateAdapters[framework] === undefined) {
                    return loadTemplateAdapter(framework).then(lower);
                }
                return lower();
            },

            /**
             * Read the project's stylesheets before the first transform, on the
             * lanes whose own hooks do not.
             *
             * @returns Nothing once the style model is open.
             */
            async buildStart() {
                assertRuntimeMatchesPlugin({ root: state.rootDir, pluginVersion: PLUGIN_VERSION });
                await openStyleModelAtBuildStart();
            },

            /** Finalizes the mangle map after all source modules have been processed. */
            buildEnd() {
                // Before the census check: a gitignored module is the usual way
                // a class arrives after the map froze, and the stop that follows
                // reads as a mystery without the file named first.
                if (state.gitignoredSzFiles.size > 0) {
                    const message = gitignoredSzMessage();
                    if (message !== null) emitWarning(message);
                    state.gitignoredSzFiles.clear();
                }
                finalizeMangleMap();
                // Both checks run here because this is the last moment before
                // any output exists: the transform phase is over, so the census
                // and the source-usage evidence are complete, and nothing has
                // been written yet.
                assertMangleCensusUnchanged();
                revalidateFrozenGlobalVarPlan();
                assertNoRSCGraphViolation(state.rscModules);
                // csszyx rewrites sz props into Tailwind class names, but Tailwind
                // only emits CSS for classes a source/@source covers. The generated
                // classes live in the safelist file, which nothing imports — so
                // without a CSS entry importing "tailwindcss" (where csszyx injects
                // the @source), the rewritten classes silently resolve to no styles.
                if (
                    !state.tailwindWarningEmitted &&
                    shouldWarnMissingTailwindEntry(
                        state.ownedClasses.size,
                        state.sawTailwindEntry,
                        state.sawAnyCss,
                    )
                ) {
                    state.tailwindWarningEmitted = true;
                    emitWarning(missingTailwindEntryMessage(state.ownedClasses.size));
                }
                // A Tailwind entry exists but does not scope content detection.
                // In a monorepo that silently scans the whole repo (docs included)
                // and can emit phantom/broken url() classes — warn once with the
                // exact fix. The monorepo stat-walk runs only after the cheap
                // conditions pass, and is memoized.
                if (
                    !state.contentScopeWarningEmitted &&
                    options.contentScopeCheck !== false &&
                    state.sawTailwindEntry &&
                    !state.tailwindEntryScoped
                ) {
                    state.inMonorepo ??= isMonorepoPackage(state.rootDir);
                    if (
                        shouldWarnUnscopedMonorepo(
                            state.sawTailwindEntry,
                            state.tailwindEntryScoped,
                            state.inMonorepo,
                        )
                    ) {
                        state.contentScopeWarningEmitted = true;
                        emitWarning(unscopedMonorepoMessage());
                    }
                }
                // Workspace-package source under /packages/ is hard-ignored, so its
                // sz silently produces no CSS unless its dir is in compileSources.
                // Surface the skipped files once so the no-op is visible.
                if (!state.skipWarningEmitted && state.skippedSzFiles.size > 0) {
                    state.skipWarningEmitted = true;
                    // Gated by consequence. A skipped file that only carries its
                    // own `sz` is a usage nudge — dev-only, so it never noises a
                    // host app's production build. A skipped file that may EXPORT
                    // szv factories also drops every importer's precompile, which
                    // is missing csszyx output rather than a nudge, and a field
                    // report cost an afternoon of bisecting because the
                    // production build said nothing.
                    emitWarning(
                        skippedSzFilesMessage(
                            sortStrings(state.skippedSzFiles).map(projectRelative),
                            sortStrings(state.skippedSzvExportFiles).map(projectRelative),
                        ),
                        { devOnly: state.skippedSzvExportFiles.size === 0 },
                    );
                }
                // The safelist hit its hard cap; extra classes were dropped. This
                // only happens on pathological/hostile class cardinality — surface
                // it so the (otherwise silent) truncation is visible.
                if (state.classesCapped) {
                    emitWarning(
                        diagnosticMessage('safelist-capped', { max: MAX_SAFELIST_CLASSES }),
                    );
                }
                // Surface unresolvable-spread warnings to the build log in every
                // mode (collected during transform). The build log is not the
                // shipped bundle, so this never leaks paths to end users.
                for (const warning of state.spreadWarnings) emitWarning(warning);
                state.spreadWarnings.clear();
                // Drop prescan results the bundler never asked to transform
                // (unimported files) — each retains a full transformed-code
                // string, and the handoff's job ended with this build.
                prescanResultHandoff.clear();
                // Expose the mangle map as a Node.js global so that dynamic() SSR calls
                // (which run in the same process during Astro/Next.js SSG) can resolve
                // original class names to their mangled equivalents. Without this, dynamic()
                // in SSR returns unmangled names (e.g. "p-4") while the built CSS only has
                // mangled selectors (e.g. ".q0"), causing styles to silently not apply.
                if (manglingEnabled && Object.keys(state.mangleMap).length > 0) {
                    (globalThis as Record<string, unknown>).__csszyx_ssr_mangle_map =
                        state.mangleMap;
                }
            },

            async watchChange(id, change) {
                // `vite build --watch`: a dev server follows the edit in
                // `hotUpdate`, which a build never calls.
                if (!serving && id.endsWith('.css')) await rereadTheme(id);
                if (change.event === 'delete') {
                    deleteRSCModuleRecord(state.rscModules, id);
                    recordGlobalVarSourceFile(state, id, null);
                    recordFileVarMangleEntries(state, id, []);
                    recordFileCSSVariableMetrics(state, id, null);
                    refreshSzvRegistryEntry(id, null);
                    return;
                }
                // The rollup-family lanes: `vite build --watch` and `rollup -w`,
                // where `hotUpdate` never fires. Runs before the rebuild,
                // so importers re-transform against the refreshed table rather
                // than the one from startup.
                refreshSzvRegistryEntryFromDisk(id);
            },

            esbuild: {
                /**
                 * Runs after unplugin registered the shared hooks, before the
                 * build starts: names the lane, so the variant table goes to
                 * a file the transformed modules import.
                 */
                setup() {
                    activeFramework = 'esbuild';
                },
            },

            /**
             * Webpack hook: pre-scans source files before compilation for Tailwind class discovery.
             * @param compiler - the Webpack compiler instance
             */
            webpack(compiler: WebpackCompiler) {
                activeFramework = 'webpack';
                addCsszyxCacheDependencies(compiler);
                // Write the szcn theme-group registration now, not when the
                // first module that imports it is transformed. webpack caches
                // transformed modules across builds, so a rebuild can replay an
                // already-injected import WITHOUT running the transform that
                // creates the file — and if anything removed the generated
                // directory in between (a clean script that spares webpack's own
                // cache is enough), the build fails on a module nobody touched.
                // Producing it at lane entry makes its existence a property of
                // the build rather than of what happened to be recompiled.
                compiler.hooks?.beforeCompile?.tap?.('csszyx:theme-groups', () => {
                    // The compiler's own context, not `state.rootDir`: that is
                    // assigned by another hook on this same event, and tap order
                    // follows registration order, so reading it here would
                    // depend on which of the two was wired first.
                    const root = compiler.context || process.cwd();
                    ensureThemeGroupsFile(root, path.join(root, '.csszyx'));
                });
                // Never mangle in a development-mode webpack build — the same
                // reason as the `vite serve` guard: dev CSS is unmangled, so a
                // delivered runtime map would encode classes to tokens no dev
                // rule matches. Asset mangling was already mode-gated, but the
                // bundled mangle-runtime module now DELIVERS the map through
                // the JS bundle, which the HTML lane's absence in webpack dev
                // used to prevent by accident.
                manglingEnabled = mangleRequested && compiler.options?.mode !== 'development';
                if (manglingEnabled) {
                    applyWebpackMangleRuntimeEntry(compiler);
                }
                applyWebpackUnservedEntry(compiler);
                compiler.hooks.beforeCompile.tapPromise('csszyx:prescan', async () => {
                    announceActiveParser();
                    const root = compiler.context || process.cwd();
                    state.rootDir = root;
                    runsOnce = !compiler.watchMode;
                    const output = compiler.options?.output?.path;
                    buildOutputDirs = output ? [path.resolve(root, output)] : [];
                    // A rebuild an edit to the config, or to a module it
                    // imports, started reads it again; the dead-class report
                    // of this compile then follows it.
                    const removalLevels = mergeRemovalLevels();
                    await loadProjectDiagnosticPolicy(root);
                    // Next.js maps `@/*` with a resolver plugin rather than an
                    // alias table, so webpack's own alias object is empty on the
                    // framework that needs this most; `collectSpecifierAliases`
                    // reads tsconfig for exactly that case.
                    specifierAliases = collectSpecifierAliases(
                        root,
                        compiler.options?.resolve?.alias,
                    );
                    evictTransformCacheOnce();
                    // Generate theme type augmentation from @theme CSS blocks
                    state.scanCssTheme =
                        runThemeScan(
                            root,
                            options.build?.scanCss,
                            { themeTypes: options.build?.themeTypes, runsOnce },
                            emitWarning,
                        ) ?? state.scanCssTheme;
                    // Always: project-wide @theme discovery feeds merge groups.
                    // Before the prescan: its stylesheet list is what the style
                    // model reads the prefix from.
                    runAutoThemeScan(root);
                    writeDiscoveredThemeTypes(root);
                    const changedStylesheets = [
                        ...(compiler.modifiedFiles ?? []),
                        ...(compiler.removedFiles ?? []),
                    ].filter(file => file.endsWith('.css'));
                    const production = compiler.options?.mode === 'production';
                    if (state.classes.size === 0) {
                        await prescanAndWriteClasses();
                        reportMergeRemovals(production);
                    } else {
                        // A config edit that turned the setting on or off:
                        // the registry was collected under the other value.
                        // Only the modules this rebuild lowers read it.
                        if (prescannedImportedStaticSz !== importedStaticSzEnabled) {
                            await prescanAndWriteClasses();
                        }
                        // The start-up report, said again at the level a config
                        // edit read just now gives it.
                        if (mergeRemovalLevels() !== removalLevels) reportMergeRemovals(production);
                        // A rebuild skips the prescan, so a stylesheet edit is
                        // the one moment the prefix can have changed under it.
                        if (styleModel !== undefined && changedStylesheets.length > 0) {
                            await followStyleModelRebuild(styleModel, changedStylesheets);
                        }
                    }
                    // A rebuild skips the prescan above, so an edited factory
                    // would keep serving importers its startup table. webpack
                    // hands the watcher's changed set straight to this hook;
                    // refresh those entries before any module re-transforms.
                    for (const changed of compiler.modifiedFiles ?? []) {
                        refreshSzvRegistryEntryFromDisk(changed);
                    }
                    for (const removed of compiler.removedFiles ?? []) {
                        refreshSzvRegistryEntry(removed, null);
                    }
                });
                compiler.hooks.thisCompilation.tap('csszyx:style-model', compilation => {
                    for (const file of styleModelFiles) compilation.fileDependencies.add(file);
                    // Every name the config can have and each module it
                    // imports, so a watch rebuilds when one is created, edited
                    // or deleted, and reads it again. The root and the policy
                    // are set by `beforeCompile`, which runs first.
                    for (const file of diagnosticPolicyFiles()) {
                        (fs.existsSync(file)
                            ? compilation.fileDependencies
                            : compilation.missingDependencies
                        ).add(file);
                    }
                    if (styleModelRebuildError !== null) {
                        compilation.errors.push(
                            new compiler.webpack.WebpackError(styleModelRebuildError.message),
                        );
                    }
                });
                // Register scanned CSS files as Webpack file dependencies so HMR triggers on changes
                const scanCss = options.build?.scanCss;
                if (scanCss) {
                    compiler.hooks.thisCompilation.tap('csszyx:theme-deps', compilation => {
                        for (const file of expandFilePatterns(compiler.context, scanCss)) {
                            compilation.fileDependencies.add(file);
                        }
                    });
                }
            },

            rollup: {
                /**
                 * Records the rollup lane for the mangle-runtime gate, and reads
                 * the project's stylesheets before the first transform.
                 *
                 * @returns Nothing once the style model is open.
                 */
                async buildStart() {
                    // A watch rebuild reuses the one prescan registry forever:
                    // an edited factory module would keep serving its OLD
                    // variant table to every importer, and the transform cache
                    // would key on the stale value. The v1 cut (no
                    // registry-dependency invalidation) therefore extends to
                    // watch mode — `rollup -w` here, and vite build --watch
                    // through the same rollup context.
                    activeFramework = 'rollup';
                    assertRuntimeMatchesPlugin({
                        root: state.rootDir,
                        pluginVersion: PLUGIN_VERSION,
                    });
                    await openStyleModelAtBuildStart();
                },
            },

            vite: {
                /**
                 * Keep the dev server, to send every module through again when
                 * a source gains a rule that keeps a class they dropped.
                 *
                 * @param server - The dev server.
                 */
                configureServer(server) {
                    followStylesheetCreates(server);
                    devServer = server;
                    followConfigFileEdits(server);
                },

                /**
                 * Vite hook: pre-scans source files when config is resolved.
                 * Also writes the theme's types, when `build.scanCss` or `build.themeTypes` asks for them.
                 * @param config - the resolved Vite configuration object
                 * @returns Nothing once the prescan has lowered every source.
                 */

                async configResolved(config) {
                    activeFramework = 'vite';
                    announceActiveParser();
                    const root = config.root || process.cwd();
                    state.rootDir = root;
                    buildOutputDirs = viteBuildOutputDirs(root, config);
                    await loadProjectDiagnosticPolicy(root);
                    // Vite has already normalized `resolve.alias` into its array
                    // form here, which is also the form this reads — taking it
                    // from the RESOLVED config means an alias another plugin
                    // added is honoured exactly as the build will resolve it.
                    specifierAliases = collectSpecifierAliases(root, config.resolve?.alias);
                    // Vite's own resolver, asked the way `@tailwindcss/vite`
                    // or, in front of `@tailwindcss/postcss`, Vite's CSS
                    // `@import` inlining asks it; the plugin list says which.
                    // A host config without the resolver follows no alias.
                    stylesheetImportResolver = hasViteResolver(config)
                        ? viteStylesheetResolver(config)
                        : undefined;
                    stylesheetImportCandidates = stylesheetImportResolver?.candidates;
                    // Never mangle in a dev server — the runtime mangle map would
                    // not match the un-mangled dev CSS. Decided from this
                    // resolution alone; see `manglingEnabled` above.
                    serving = config.command === 'serve';
                    runsOnce = !serving && !config.build?.watch;
                    manglingEnabled = mangleRequested && !serving;
                    // `vite build --watch` is out of scope for mangling: the map
                    // is settled from a prescan that runs once per process, and a
                    // rebuild triggered by an edit cannot repeat it, so the second
                    // build onwards would mangle against a map that no longer
                    // matches the sources. Say so once instead of shipping that.
                    if (manglingEnabled && config.build?.watch) {
                        manglingEnabled = false;
                        emitWarning(watchModeMangleMessage());
                    }
                    evictTransformCacheOnce();
                    // Generate theme type augmentation from @theme CSS blocks
                    state.scanCssTheme =
                        runThemeScan(
                            root,
                            options.build?.scanCss,
                            { themeTypes: options.build?.themeTypes, runsOnce },
                            emitWarning,
                        ) ?? state.scanCssTheme;
                    // Always: project-wide @theme discovery feeds merge groups.
                    // Before the prescan: its stylesheet list is what the style
                    // model reads the prefix from. Walked until Vite has
                    // answered every aliased `@import` it meets.
                    await settledRead(stylesheetImportResolver, () => runAutoThemeScan(root));
                    writeDiscoveredThemeTypes(root);
                    // Pre-scan source files so Tailwind can discover classes
                    await prescanAndWriteClasses();
                    reportMergeRemovals(config.command !== 'serve');
                    skipRscRecords =
                        config.command === 'build' &&
                        !config.build?.watch &&
                        !prescanSawServerModule;
                    // Everything the CSS rewrite reads has to be settled before
                    // the first stylesheet is transformed, because that is where
                    // its bytes are hashed. Both halves come from the same walk
                    // the prescan just did.
                    if (config.command === 'build') {
                        state.globalVarValidationResult = validateGlobalVarBundleInputs(
                            collectProjectGlobalVarCssSources(),
                        );
                    }
                    if (manglingEnabled && config.command === 'build') {
                        freezeMangleMap();
                    }
                },

                /**
                 * Vite HMR hook: re-runs theme scan when a watched CSS file changes,
                 * and incrementally updates the safelist when a source file gains new sz classes.
                 *
                 * `hotUpdate` rather than `handleHotUpdate` because the safelist
                 * can arrive as a CREATE. `writeSafelistFile` returns early on an
                 * empty class set, so a project with no `sz` at prescan has no
                 * safelist file, and the first `sz` edit makes one. Vite routes a
                 * create to `hotUpdate` only — its `handleHotUpdate` branch runs
                 * for `type === 'update'` and nothing else — so the legacy hook
                 * left that one event to `@tailwindcss/vite`, which answers a
                 * scanned file whose only modules are asset nodes with an
                 * unaddressed `full-reload`.
                 *
                 * @param this - Vite's plugin context for the pass being run.
                 * @param this.environment - The environment this pass belongs to,
                 * absent when a host calls the hook without one.
                 * @param this.environment.name - `client` for the pass that owns
                 * the page; `ssr` and any custom environment follow it.
                 * @param this.environment.moduleGraph - That environment's own
                 * graph, the one Vite replaces with this hook's answer.
                 * @param ctx - HMR context: the changed file, why it changed, and
                 * the dev server.
                 * @returns The modules a safelist write affects, so Vite hot-updates
                 * the stylesheet instead of reloading the page; undefined otherwise,
                 * which leaves Vite's own handling in place.
                 */
                hotUpdate(this: { environment?: { name?: string; moduleGraph?: unknown } }, ctx) {
                    // Vite calls this hook ONCE PER ENVIRONMENT — client, then
                    // ssr and any custom one — where the legacy hook ran once
                    // and had its answer copied into every environment's list.
                    // Two consequences, and they pull in opposite directions:
                    // work that mutates plugin state or re-transforms a file
                    // must run on the client pass alone, or every hot update
                    // pays for it twice; the ANSWER is owed to each pass from
                    // its own graph, because leaving one environment unanswered
                    // is what lets `@tailwindcss/vite` reload from there.
                    //
                    // A host that calls the hook without an environment (a test
                    // double) reads as the client pass.
                    return handleHotFileFollowingPrefix(
                        {
                            isClientPass: (this.environment?.name ?? 'client') === 'client',
                            // `server.moduleGraph` holds the backward-compatible
                            // nodes Vite mapped back for the legacy hook only,
                            // so they are the wrong objects to hand this one —
                            // TypeScript says so too.
                            moduleGraph: () =>
                                (this.environment?.moduleGraph ??
                                    ctx.server.environments.client.moduleGraph) as {
                                    getModulesByFile: (
                                        file: string,
                                    ) => Iterable<EnvironmentModuleNode> | undefined;
                                },
                        },
                        ctx,
                    );
                },

                /**
                 * The hook Vite 5 calls. Vite 6 and later never run it while
                 * `hotUpdate` is declared, so declaring both costs nothing
                 * there and keeps a Vite 5 dev server compiling `sz` live.
                 *
                 * Vite 5 routes only a file CHANGE here, never a create, so a
                 * project with no `sz` at prescan still sees its first `sz`
                 * edit answered by `@tailwindcss/vite`'s full reload on that
                 * generation — the behaviour it always had there. The hook
                 * runs once, with no environment, so it is the client pass
                 * and answers from the server-wide graph.
                 *
                 * @param ctx - HMR context: the changed file and the dev server.
                 * @returns The modules a safelist write affects; undefined
                 * otherwise.
                 */
                handleHotUpdate(ctx) {
                    return handleHotFileFollowingPrefix(
                        { isClientPass: true, moduleGraph: () => ctx.server.moduleGraph },
                        ctx,
                    );
                },
                transformIndexHtml: {
                    order: 'pre',
                    /**
                     * Injects hydration data (mangle map + checksum) into the HTML document.
                     * Also mangles class attributes in SSR-rendered HTML so they match mangled CSS selectors.
                     * @param html - the raw HTML string to transform
                     * @returns transformed HTML with injected hydration data
                     */
                    handler(html) {
                        finalizeMangleMap();
                        // Empty the CLASS mangle map when mangling is off (explicitly,
                        // or forced off in a dev server) so `szr`/`decode` are identity
                        // and the runtime class names match the un-mangled Tailwind CSS.
                        // The CSS-VARIABLE mangle map is left intact: csszyx owns both
                        // the runtime var name and the CSS it emits for it (Tailwind
                        // never touches `--_sz-*`), so it is self-consistent in dev and
                        // needs no fallback.
                        const injectedMangleMap = manglingEnabled ? state.mangleMap : {};
                        let result = injectHydrationData(html, injectedMangleMap, state.checksum, {
                            census: censusRequested && censusHasContent(),
                            minify: process.env.NODE_ENV === 'production',
                            varMangleMap: state.varMangleMap,
                        });
                        // The hydration-verify contract reads the census from
                        // the DOM, so the map's bytes ship in the HTML too even
                        // though the runtime reads the bundled copy. Charge the
                        // channel, or the advisory understates what shipped.
                        if (manglingEnabled) {
                            sizeAccount.channels.add('html');
                        }
                        // Recovery manifest is a no-op when zero szRecover tokens were
                        // emitted across the build, so pages without recovery sites get
                        // no extra script tag. In production, dev-only tokens are stripped
                        // and a single rolled-up warning lists the affected paths.
                        if (state.recoveryTokens.size > 0) {
                            const isProduction = process.env.NODE_ENV === 'production';
                            const { manifest, strippedDevOnlyPaths } = buildRecoveryManifest(
                                state.recoveryTokens,
                                {
                                    production: isProduction,
                                    mangleChecksum: state.checksum,
                                },
                            );
                            // Vite runs this once per HTML entry, and the tokens
                            // are the build's: said once, not once per page.
                            if (strippedDevOnlyPaths.length > 0 && !state.recoveryStripWarned) {
                                state.recoveryStripWarned = true;
                                console.warn(
                                    diagnosticMessage('csr-recovery-dev-only', {
                                        form: 'stripped',
                                        count: strippedDevOnlyPaths.length,
                                        sites: strippedDevOnlyPaths.map(projectRelative),
                                    }),
                                );
                            }
                            result = injectRecoveryManifest(result, manifest);
                        }
                        // Bundle delivery: attach the registration module to
                        // the HTML entry itself. Per-consumer injection only
                        // reaches modules the plugin processes — a pre-compiled
                        // wrapper package under node_modules that imports the
                        // runtime gets none — and at the source level such a
                        // consumer is indistinguishable from no consumer. The
                        // HTML is the one guaranteed ancestor of every module
                        // in the page: vite turns a module `src` into the first
                        // import of the entry, evaluated before the app and
                        // everything it imports, and drops the tag from the
                        // built HTML. Nothing to attach when nothing needs a map.
                        if (needsRuntimeMangleRegistration(manglingEnabled, injectedMangleMap)) {
                            return {
                                html: result,
                                tags: [
                                    {
                                        tag: 'script',
                                        attrs: { type: 'module', src: MANGLE_RUNTIME_VIRTUAL_ID },
                                        injectTo: 'head-prepend',
                                    },
                                ],
                            };
                        }
                        return result;
                    },
                },
            },
        }),
    );

    /**
     * Build the manifest shared by Vite and Webpack output hooks.
     *
     * @param includeMangleMap Whether class mangling applies to this output.
     * @returns Complete dynamic-runtime manifest for the current plugin state.
     */
    function createBundleManifest(includeMangleMap: boolean): CSSzyxBundleManifest {
        const manifest: CSSzyxBundleManifest = {
            version: '0.4.0',
            buildId: state.checksum,
            classes: [...state.mangleEligible],
        };
        if (includeMangleMap && Object.keys(state.mangleMap).length > 0) {
            manifest.mangleMap = state.mangleMap;
        }
        if (Object.keys(state.varMangleMap).length > 0) {
            manifest.varMangleMap = state.varMangleMap;
        }
        const globalVarAliases = extractGlobalVarAliasesForManifest(
            state.varMangleMap,
            globalVarAliasPrefix,
            state.globalVarValidationResult,
        );
        if (Object.keys(globalVarAliases).length > 0) {
            manifest.globalVarAliases = globalVarAliases;
        }
        if (hasCSSVariableMetrics(state.cssVarMetrics)) {
            manifest.cssVarMetrics = state.cssVarMetrics;
        }
        return manifest;
    }

    /**
     * Rewrite one code asset's class strings, weighing what the shortening saved.
     *
     * Shared by both output lanes because they do the same thing to the same
     * kind of asset — a rollup chunk and a webpack `.js` asset — and the
     * measurement has to agree between them or the advisory's figure depends on
     * the bundler.
     *
     * The map substitution runs on BOTH sides of the comparison. Its bytes are
     * charged once as `mapCost`, so letting them appear on only the "after"
     * side would bill the same payload twice and report a cost that is mostly
     * the map counted again.
     *
     * A build that mangles marked each class string the compiler emitted as
     * an `__szCss(…)` call, and the calls are inlined here even when the map
     * is empty, so none reaches the browser it does not need to (ADR 0034).
     * The "before" side inlines them unrenamed: the comparison weighs the
     * renaming, not the calls.
     *
     * @param source - Asset source as the bundler produced it.
     * @param shouldMangle - Whether class mangling applies to this output.
     * @returns The rewritten source.
     */
    function rewriteCodeAsset(source: string, shouldMangle: boolean): string {
        if (!manglingEnabled) return replacePlaceholders(source);
        const marked = inlineClassMarks(source, shouldMangle ? state.mangleMap : {});
        classMarksMissed += marked.missed;
        if (!shouldMangle) return replacePlaceholders(marked.code);
        const before = replacePlaceholders(inlineClassMarks(source, {}).code);
        const after = replacePlaceholders(mangleCodeClasses(marked.code));
        recordCodePair(sizeAccount, before, after);
        return after;
    }

    /**
     * Rewrite one emitted CSS asset and collect hybrid-mangle ownership evidence.
     *
     * @param source Original CSS source.
     * @param file Output filename.
     * @param shouldMangle Whether class mangling applies to this output.
     * @param mangledSources Classes rewritten by csszyx.
     * @param externalClasses Classes left under external ownership.
     * @param attributeSelectors `[class …]` selectors seen, keyed for dedup.
     * @returns Rewritten CSS, or the original source after an ignorable syntax error.
     */
    function rewriteOutputCss(
        source: string,
        file: string,
        shouldMangle: boolean,
        mangledSources: Set<string>,
        externalClasses: Set<string>,
        attributeSelectors: Map<string, ClassAttributeSelector>,
    ): string {
        const css = rewriteCssWithValidatedGlobalVarPlan(
            source,
            file,
            state.globalVarValidationResult,
        );
        if (!shouldMangle) return css;
        try {
            const result = mangleCSSSync(css, state.mangleMap, {
                debug: options.development?.debug,
                from: file,
            });
            for (const className of result.mangledClasses) mangledSources.add(className);
            for (const className of result.unmangledClasses) externalClasses.add(className);
            for (const selector of result.classAttributeSelectors) {
                attributeSelectors.set(classAttributeSelectorKey(selector), selector);
            }
            const mangled = result.transformedCount > 0 ? result.css : css;
            recordCssPair(sizeAccount, css, mangled);
            return mangled;
        } catch (error) {
            if (isCssSyntaxError(error)) return css;
            throw error;
        }
    }

    /**
     * Emit the hybrid ownership warning after every CSS asset is observed.
     *
     * @param shouldMangle Whether class mangling applies to this output.
     * @param mangledSources Classes rewritten by csszyx.
     * @param externalClasses Classes left under external ownership.
     * @param attributeSelectors `[class …]` selectors seen across the assets.
     */
    function reportOutputMangleHazards(
        shouldMangle: boolean,
        mangledSources: Set<string>,
        externalClasses: Set<string>,
        attributeSelectors: Map<string, ClassAttributeSelector>,
    ): void {
        if (!shouldMangle) return;
        const records = mangleHybridHazardMessage(
            collectMangleHybridHazards(state.mangleMap, mangledSources, externalClasses, [
                ...attributeSelectors.values(),
            ]),
        );
        for (const record of records) console.warn(record);
    }

    /**
     * Say what the build did, once, where a reader is looking.
     *
     * Called from each lane's last moment rather than from the passes that
     * produce the numbers, because WHERE these land decides whether anyone
     * reads them. On the Vite lane the rewrite happens in `generateBundle`,
     * which prints ahead of the asset table — so the one figure that answers
     * "did mangling help" arrived before the table a reader compares to answer
     * that question, wedged between other `[csszyx]` lines. `closeBundle` runs
     * after the table.
     *
     * Every line stays quiet when there is nothing to disclose: a build that
     * got what it paid for, held nothing back and reported nothing at `error`
     * prints none of them. The `error` count closes the build, last: it is
     * read before the cap flush, which starts the next count.
     */
    function reportBuildSummary(): void {
        reportMangleSize();
        if (classMarksMissed > 0) {
            console.warn(diagnosticMessage('mangle-mark-missed', { count: classMarksMissed }));
            classMarksMissed = 0;
        }
        const errors = diagnosticLimiter.errors;
        capFlush.now();
        // Blunt mode asked for silence and gets it; `'nudges'` asked for a
        // calmer log, and one line saying how much was left out is the opposite
        // of noise — it is what stops the calm log from reading as a clean one.
        if (resolveQuietMode(quiet) !== 'all') {
            const message = suppressedAdvisoryMessage(state.suppressedAdvisories);
            if (message) console.warn(message);
        }
        state.suppressedAdvisories = 0;
        // A dev server has no build end: closing it within the cap's window
        // still lands here, with the count of what it listed.
        const closing = serving ? null : errorsNotStoppedMessage(errors);
        if (closing) console.warn(closing);
    }

    /**
     * Tell the build what mangling actually cost, once every asset is weighed.
     *
     * @see reportBuildSummary for where this lands and why.
     */
    function reportMangleSize(): void {
        const verdict = computeMangleSizeVerdict(
            sizeAccount,
            JSON.stringify(createHydrationMangleMap(state.mangleMap, state.varMangleMap)),
        );
        const message = mangleSizeMessage(verdict);
        if (message) console.warn(message);
        // Each output pass weighs its own assets; see resetMangleSizeAccount.
        resetMangleSizeAccount(sizeAccount);
    }

    /**
     * Rewrite one non-CSS Webpack asset in its final output phase.
     *
     * @param file Output filename.
     * @param source Original asset source.
     * @param shouldMangle Whether class mangling applies to this output.
     * @param compilation Active Webpack compilation.
     * @param compiler Active Webpack compiler.
     */
    function rewriteWebpackCodeAsset(
        file: string,
        source: string,
        shouldMangle: boolean,
        compilation: WebpackCompilation,
        compiler: WebpackCompiler,
    ): void {
        if (shouldMangle && file.endsWith('.html')) {
            const mangledHtml = mangleHtmlClasses(source);
            if (mangledHtml !== source) {
                compilation.updateAsset(file, new compiler.webpack.sources.RawSource(mangledHtml));
            }
            return;
        }
        if (!file.endsWith('.js')) return;

        const rewritten = rewriteCodeAsset(source, shouldMangle);
        if (rewritten !== source) {
            compilation.updateAsset(file, new compiler.webpack.sources.RawSource(rewritten));
        }
    }

    /**
     * Whether this Webpack build mangles class names: on, outside development,
     * with a map to apply.
     *
     * @param compiler Active Webpack compiler.
     * @returns True when it does.
     */
    function webpackShouldMangle(compiler: WebpackCompiler): boolean {
        return (
            manglingEnabled &&
            compiler.options.mode !== 'development' &&
            Object.keys(state.mangleMap).length > 0
        );
    }

    /** What one compilation's output pass collects for the warnings it ends with. */
    interface WebpackOutputPass {
        shouldMangle: boolean;
        /** Whether this is the parent compilation, which owns the build's files. */
        ownsBuildFiles: boolean;
        mangledSources: Set<string>;
        externalClasses: Set<string>;
        attributeSelectors: Map<string, ClassAttributeSelector>;
    }
    const webpackOutputPasses = new WeakMap<WebpackCompilation, WebpackOutputPass>();

    /**
     * Rewrite one stylesheet, script or page of a Webpack compilation, as it
     * stands now, and mark it read ({@link REWRITTEN_ASSET}).
     *
     * @param file Output filename.
     * @param pass The compilation's output pass.
     * @param compilation Active Webpack compilation.
     * @param compiler Active Webpack compiler.
     */
    function rewriteWebpackAsset(
        file: string,
        pass: WebpackOutputPass,
        compilation: WebpackCompilation,
        compiler: WebpackCompiler,
    ): void {
        const source = compilation.assets[file].source().toString();
        if (file.endsWith('.css')) {
            const css = rewriteOutputCss(
                source,
                file,
                pass.shouldMangle,
                pass.mangledSources,
                pass.externalClasses,
                pass.attributeSelectors,
            );
            if (css !== source) {
                compilation.updateAsset(file, new compiler.webpack.sources.RawSource(css));
            }
        } else {
            rewriteWebpackCodeAsset(file, source, pass.shouldMangle, compilation, compiler);
        }
        compilation.updateAsset(file, current => current, { [REWRITTEN_ASSET]: true });
    }

    /**
     * The files a stage after csszyx's own adds: each stylesheet, script and
     * page among them is rewritten as the ones the pass saw were
     * (`registerWebpackAssetProcessor`); a file it has read already, renamed
     * by its content hash, is not read again.
     *
     * @param assets The files added since the last call, by name.
     * @param compilation Active Webpack compilation.
     * @param compiler Active Webpack compiler.
     */
    function processLaterWebpackAssets(
        assets: WebpackCompilation['assets'],
        compilation: WebpackCompilation,
        compiler: WebpackCompiler,
    ): void {
        const pass = webpackOutputPasses.get(compilation);
        if (!pass?.shouldMangle) return;
        for (const file in assets) {
            if (!/\.(?:css|js|html)$/.test(file)) continue;
            if (compilation.assetsInfo.get(file)?.[REWRITTEN_ASSET]) continue;
            rewriteWebpackAsset(file, pass, compilation, compiler);
        }
    }

    /**
     * Report what the compilation's output pass found, once every stage that
     * adds files has run.
     *
     * @param compilation Active Webpack compilation.
     */
    function finishWebpackAssets(compilation: WebpackCompilation): void {
        // Webpack runs every `processAssets` tap, csszyx's included, before
        // `afterProcessAssets`, so the pass is there.
        const pass = webpackOutputPasses.get(compilation) as WebpackOutputPass;
        webpackOutputPasses.delete(compilation);
        reportOutputMangleHazards(
            pass.shouldMangle,
            pass.mangledSources,
            pass.externalClasses,
            pass.attributeSelectors,
        );
        // Webpack has no post-write hook in this plugin and prints no asset
        // table of its own, so the reason the Vite lane defers does not apply:
        // here the end of the parent's asset processing IS the end of the
        // build's output.
        if (pass.ownsBuildFiles) reportBuildSummary();
    }

    /**
     * Process all Webpack assets after the full class map is available.
     *
     * @param assets Webpack output assets.
     * @param compilation Active Webpack compilation.
     * @param compiler Active Webpack compiler.
     */
    function processWebpackAssets(
        assets: WebpackCompilation['assets'],
        compilation: WebpackCompilation,
        compiler: WebpackCompiler,
    ): void {
        finalizeMangleMap();
        state.globalVarValidationResult = validateGlobalVarBundleInputs(
            collectWebpackGlobalVarCssAssets(assets),
        );
        const shouldMangle = webpackShouldMangle(compiler);
        // The stage is tapped on `hooks.compilation`, which webpack copies onto
        // every child compiler (html-webpack-plugin's template compile). A
        // child reaches it while the parent is still transforming, so a file
        // the prescan did not read has not joined the census yet: its copy of
        // a whole-build file would differ from the parent's, and webpack fails
        // the build on two assets of one name with different content. The
        // child still rewrites its own assets; the build files are the
        // parent's alone.
        const ownsBuildFiles = !compilation.compiler.isChild();
        if (ownsBuildFiles) {
            emitWebpackBuildFiles(compilation, compiler, shouldMangle);
        }

        const pass: WebpackOutputPass = {
            shouldMangle,
            ownsBuildFiles,
            mangledSources: new Set(),
            externalClasses: new Set(),
            attributeSelectors: new Map(),
        };
        webpackOutputPasses.set(compilation, pass);
        for (const file in assets) {
            if (/\.(?:css|js|html)$/.test(file))
                rewriteWebpackAsset(file, pass, compilation, compiler);
        }
    }

    /**
     * Emit the files that describe the whole build: the manifest when
     * `build.emitManifest` asks for it, as the Vite lane does, and the global
     * variable map when configured.
     *
     * @param compilation The parent compilation.
     * @param compiler Active Webpack compiler.
     * @param shouldMangle Whether class mangling applies to this output.
     */
    function emitWebpackBuildFiles(
        compilation: WebpackCompilation,
        compiler: WebpackCompiler,
        shouldMangle: boolean,
    ): void {
        const { RawSource } = compiler.webpack.sources;
        if (options.build?.emitManifest === true) {
            compilation.emitAsset(
                'csszyx-manifest.json',
                new RawSource(JSON.stringify(createBundleManifest(shouldMangle))),
            );
        }
        if (!shouldEmitGlobalVarMapAsset(globalVarMangleConfig)) return;
        const globalVarMap = createGlobalVarMapAssetSource(
            state.varMangleMap,
            globalVarAliasPrefix,
            state.globalVarValidationResult,
        );
        if (globalVarMap)
            compilation.emitAsset('.csszyx/global-var-map.json', new RawSource(globalVarMap));
    }

    /**
     * Rewrite one Vite CSS bundle asset after the mangle map is complete.
     *
     * JS chunks are NOT handled here: Rollup fixes a chunk's filename hash from
     * whatever `renderChunk` returned, so rewriting a chunk in `generateBundle`
     * changes bytes the name no longer describes. See the post plugin's
     * `renderChunk`.
     *
     * @param chunk Rollup output entry.
     * @param file Output filename.
     * @param shouldMangle Whether class mangling applies to this output.
     * @param mangledSources Classes rewritten by csszyx.
     * @param externalClasses Classes left under external ownership.
     * @param attributeSelectors `[class …]` selectors seen, keyed for dedup.
     */
    function rewriteViteBundleEntry(
        chunk: ViteBundleEntryLike,
        file: string,
        shouldMangle: boolean,
        mangledSources: Set<string>,
        externalClasses: Set<string>,
        attributeSelectors: Map<string, ClassAttributeSelector>,
    ): void {
        if (
            chunk.type !== 'asset' ||
            !chunk.fileName.endsWith('.css') ||
            chunk.source === undefined
        ) {
            return;
        }
        const originalCss = chunk.source.toString();
        const css = rewriteOutputCss(
            originalCss,
            file,
            shouldMangle,
            mangledSources,
            externalClasses,
            attributeSelectors,
        );
        if (css !== originalCss) chunk.source = css;
    }

    /**
     * Rewrite one CSS module while its bytes still decide its filename hash.
     *
     * Vite's `vite:css-post` emits the CSS asset — and takes its content hash —
     * during the render phase, from the text it collected in ITS transform
     * hook. A plugin in the default (normal) enforce bucket runs after every
     * `enforce: 'pre'` plugin, so Tailwind has already generated its CSS, and
     * before `vite:css-post`, so this is the last moment the mangled bytes are
     * still what the hash will cover.
     *
     * @param code CSS module source.
     * @param id Bundler module identifier.
     * @returns Rewritten CSS, or null when nothing changed.
     */
    function mangleCssModule(code: string, id: string): { code: string; map: null } | null {
        const shouldMangle =
            manglingEnabled && mangleMapFrozen && Object.keys(state.mangleMap).length > 0;
        const css = rewriteOutputCss(
            code,
            id,
            shouldMangle,
            transformMangledSources,
            transformExternalClasses,
            transformAttributeSelectors,
        );
        return css === code ? null : { code: css, map: null };
    }

    /**
     * Process a complete Vite bundle after all source modules were observed.
     *
     * @param bundle Rollup output bundle.
     * @param emitAsset Asset emitter supplied by the Rollup-compatible hook context.
     */
    function processRollupBundle(
        bundle: ViteOutputBundleLike,
        emitAsset: (fileName: string, source: string) => void,
    ): void {
        finalizeMangleMap();
        // The Vite lane planned and applied its aliases before the CSS was
        // hashed, so the bundle's CSS is already rewritten — re-planning from
        // it would read the aliases back as undeclared tokens.
        if (!cssRewrittenInTransform) {
            state.globalVarValidationResult = validateGlobalVarBundleInputs(
                collectRollupGlobalVarCssAssets(bundle),
            );
        }
        const shouldMangle = manglingEnabled && Object.keys(state.mangleMap).length > 0;
        // Opt-in: only `@csszyx/dynamic` reads this, and only to skip injecting
        // rules the built CSS already has. The file carries the whole class
        // census to answer questions about the few classes `dynamic()` renders,
        // so on a measured 668-class census it costs ~2 kB gz to spare a few
        // hundred bytes of injection. A missing manifest is not a failure —
        // `dynamic()` injects instead, and the styles are identical.
        if (options.build?.emitManifest === true) {
            emitAsset('csszyx-manifest.json', JSON.stringify(createBundleManifest(shouldMangle)));
        }
        if (shouldEmitGlobalVarMapAsset(globalVarMangleConfig)) {
            const globalVarMap = createGlobalVarMapAssetSource(
                state.varMangleMap,
                globalVarAliasPrefix,
                state.globalVarValidationResult,
            );
            if (globalVarMap) emitAsset('.csszyx/global-var-map.json', globalVarMap);
        }

        // On the Vite lane the CSS evidence was gathered in the transform pass
        // that rewrote it; the bundle carries the same, already-renamed assets.
        const mangledSources = new Set(transformMangledSources);
        const externalClasses = new Set(transformExternalClasses);
        const attributeSelectors = new Map(transformAttributeSelectors);
        if (!cssRewrittenInTransform) {
            for (const file in bundle) {
                rewriteViteBundleEntry(
                    bundle[file],
                    file,
                    shouldMangle,
                    mangledSources,
                    externalClasses,
                    attributeSelectors,
                );
            }
        }
        reportOutputMangleHazards(
            shouldMangle,
            mangledSources,
            externalClasses,
            attributeSelectors,
        );
    }

    const postPlugin = createUnplugin<PartialCsszyxConfig, boolean>(() => ({
        name: 'csszyx:post',
        enforce: 'post',

        // No transform hook — all mangling is deferred to asset processing
        // where the complete mangle map is available.

        /**
         * Webpack hook: mangles CSS/JS class names in processAssets after compilation.
         * @param compiler - the Webpack compiler instance
         */
        webpack(compiler: WebpackCompiler) {
            // csszyx rewrites webpack assets in `processAssets`, after webpack
            // has hashed them. That is only correct because `realContentHash`
            // runs later and recomputes each hash from the final bytes — so a
            // build that switches it off silently reintroduces stale caching.
            if (manglingEnabled && compiler.options?.optimization?.realContentHash === false) {
                emitWarning(realContentHashDisabledMessage());
            }
            registerWebpackAssetProcessor(
                compiler,
                processWebpackAssets,
                processLaterWebpackAssets,
                finishWebpackAssets,
            );
        },

        /**
         * Settle the map once, before the first chunk is rendered.
         *
         * `renderChunk` is where the class rewrite has to happen, and Rollup
         * offers no ordering guarantee among chunks — so the map is completed
         * here rather than from whichever chunk arrives first.
         */
        async renderStart() {
            finalizeMangleMap();
            // After every module is transformed and before any chunk is
            // rendered: `state.authoredClasses` is complete, and the
            // placeholder this fills has not been substituted yet.
            await computeUnservedClasses();
        },

        /**
         * Rewrite a JS chunk while its bytes still decide its filename hash.
         *
         * Rollup renders every chunk, hashes the result, substitutes the
         * filename placeholders and only then calls `generateBundle` — so the
         * rewrite this used to do there produced a file whose name described
         * the un-mangled bytes. The map is complete by `buildEnd`, which is
         * before the render phase, so nothing forces the later hook.
         *
         * @param code Rendered chunk source.
         * @returns Rewritten chunk, or null when nothing changed.
         */
        renderChunk: {
            // Ahead of every other plugin's `renderChunk`: a minifier that ran
            // first would drop the annotations and rename the helper, so no
            // mark could be inlined or counted as missed.
            order: 'pre',
            handler(code: string) {
                const shouldMangle = manglingEnabled && Object.keys(state.mangleMap).length > 0;
                const rewritten = rewriteCodeAsset(code, shouldMangle);
                // `map: null` declares that csszyx produced no mapping for this
                // pass, which is honest: the rewrite is a plain text substitution
                // and the previous hook chain never described it either.
                return rewritten === code ? null : { code: rewritten, map: null };
            },
        },

        /**
         * Rollup-compatible hook used by both pure Rollup and Vite adapters.
         *
         * @param this Rollup-compatible output hook context.
         * @param this.emitFile Output asset emitter.
         * @param _options Output options (unused).
         * @param bundle Complete Rollup output bundle.
         */
        generateBundle(
            this: {
                emitFile(file: { type: 'asset'; fileName: string; source: string }): string;
            },
            _options: unknown,
            bundle: ViteOutputBundleLike,
        ) {
            processRollupBundle(bundle, (fileName, source) => {
                this.emitFile({ type: 'asset', fileName, source });
            });
        },

        /**
         * Report what mangling cost, after the bundler has printed its assets.
         *
         * Vite's reporter prints the asset table from `writeBundle`, which runs
         * before this hook — so the size verdict lands where a reader is
         * already looking at sizes, instead of scrolling past mid-build among
         * the other diagnostics.
         */
        closeBundle() {
            reportBuildSummary();
        },
    }));

    /**
     * The CSS rewrite, in the one enforce bucket that sits between Tailwind and
     * Vite's CSS emitter.
     *
     * It is a separate plugin because the bucket is the mechanism: `csszyx:pre`
     * has to run before Tailwind reads the safelist, `csszyx:post` runs after
     * `vite:css-post` has already taken the asset's hash, and only a plugin
     * with no `enforce` lands in between. Vite guarantees that ordering itself,
     * so this needs no knowledge of how the user ordered their plugin array.
     */
    const cssPlugin = createUnplugin<PartialCsszyxConfig, boolean>(() => ({
        name: 'csszyx:css-mangle',

        transformInclude(id: string) {
            return cssRewrittenInTransform && isMangleableCssId(id);
        },

        transform(code: string, id: string) {
            return mangleCssModule(code, id);
        },

        vite: {
            /**
             * Claim the CSS rewrite for the transform phase on this lane.
             *
             * A dev server never reaches an output hook, and mangling is off
             * there anyway; claiming it only for `build` keeps `vite serve`
             * exactly as it was.
             *
             * @param config - the resolved Vite configuration object
             * @param config.command - `'build'` or `'serve'`
             */
            configResolved(config: { command?: string }) {
                cssRewrittenInTransform = config.command === 'build';
            },
        },
    }));

    return { prePlugin, postPlugin, cssPlugin };
}

// Export a single instance for default use (compatibility)
const defaultInstance = createCsszyxPlugins();
export const unplugin: UnpluginInstance<PartialCsszyxConfig, boolean> = defaultInstance.prePlugin; // Fallback

/**
 * Creates a Vite plugin array with both pre-transform and post-mangle plugins.
 * @param options - csszyx configuration options
 * @returns array of Vite plugins for pre-transform and post-mangle phases
 */
export const vitePlugin = (options: PartialCsszyxConfig = {}): PluginOption[] => {
    const { prePlugin, postPlugin, cssPlugin } = createCsszyxPlugins(options);
    // Vite can handle arrays directly in plugins config. The CSS plugin's
    // position in this array does not matter — Vite sorts by `enforce`, and
    // its absent `enforce` is what puts it after Tailwind and before
    // `vite:css-post`.
    return [
        prePlugin.vite(options),
        cssPlugin.vite(options),
        postPlugin.vite(options),
    ] as unknown as PluginOption[];
};

/**
 * Creates a combined Webpack plugin that applies both pre-transform and post-mangle phases.
 * @param options - csszyx configuration options
 * @returns a Webpack plugin instance combining both phases
 */
export const webpackPlugin = (options: PartialCsszyxConfig = {}): WebpackPluginInstance => {
    const { prePlugin, postPlugin } = createCsszyxPlugins(options);
    return {
        /**
         * Applies both pre and post plugins to the Webpack compiler.
         * @param compiler - the Webpack compiler instance to apply plugins to
         */
        apply(compiler: WebpackCompiler) {
            prePlugin.webpack(options).apply(compiler);
            postPlugin.webpack(options).apply(compiler);
        },
    };
};

/**
 * Creates a Rollup plugin array with both pre-transform and post-mangle plugins.
 * @param options - csszyx configuration options
 * @returns array of Rollup plugins for pre-transform and post-mangle phases
 */
export const rollupPlugin = (options: PartialCsszyxConfig = {}): InputPluginOption[] => {
    const { prePlugin, postPlugin } = createCsszyxPlugins(options);
    return [
        prePlugin.rollup(options),
        postPlugin.rollup(options),
    ] as unknown as InputPluginOption[];
};

/**
 * Creates an esbuild plugin that delegates setup to both pre-transform and post-mangle plugins.
 * @param options - csszyx configuration options
 * @returns an esbuild plugin combining both pre-transform and post-mangle phases
 */
export const esbuildPlugin = (options: PartialCsszyxConfig = {}): EsbuildPlugin => {
    if (options.production?.mangle === true) {
        console.warn(diagnosticMessage('esbuild-mangle-unsupported', {}));
    }
    const safeOptions: PartialCsszyxConfig = {
        ...options,
        production: { ...options.production, mangle: false },
    };
    const { prePlugin, postPlugin } = createCsszyxPlugins(safeOptions);
    return {
        name: 'csszyx',
        /**
         * Registers both pre and post plugin setup hooks with the esbuild build.
         * unplugin registers each phase's `onLoad` after an `await`, so the
         * promise goes back to esbuild, which waits on it before building and
         * fails the build when it rejects.
         * @param build - the esbuild plugin build context
         */
        async setup(build: PluginBuild) {
            // `unplugin` resolves esbuild via vite's hoisted esbuild@0.21.x while our
            // local peer is esbuild@0.27.x — type-incompatible but identical at runtime.
            const b = build as unknown as Parameters<
                ReturnType<typeof prePlugin.esbuild>['setup']
            >[0];
            await prePlugin.esbuild(safeOptions).setup(b);
            await postPlugin.esbuild(safeOptions).setup(b);
        },
    };
};
