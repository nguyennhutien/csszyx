/**
 * @csszyx/compiler - TypeScript compiler package for csszyx.
 *
 * The `sz` types, the TypeScript lowering, the property and diagnostic
 * tables, recovery tokens and manifests. Nothing here loads the engine:
 * `@csszyx/compiler/engine` holds every function that calls it.
 *
 * @module @csszyx/compiler
 */

import { version as packageVersion } from '../package.json';

// Export transform functionality
export { AST_BUDGET } from './ast-budget.js';
export {
    SZ_DIAGNOSTIC_CODES,
    SZ_DIAGNOSTIC_DEFAULT_LEVELS,
    SZ_DIAGNOSTIC_GROUP_IDS,
    SZ_REMOVED_DIAGNOSTIC_IDS,
    SZ_SETTABLE_DIAGNOSTIC_IDS,
    type SzDiagnosticArgs,
    type SzDiagnosticArgsByCode,
    type SzDiagnosticCode,
    type SzDiagnosticGroupId,
    type SzDiagnosticId,
    type SzRemovedDiagnosticId,
    type SzSettableDiagnosticId,
} from './diagnostic-codes.generated.js';
export {
    type SzDiagnosticErrorOptions,
    szDiagnosticError,
    szDiagnosticMessage,
} from './diagnostic-error.js';
export {
    type IdentifiedDiagnostic,
    isSzDiagnosticId,
    type RenderableDiagnostic,
    SZ_DIAGNOSTIC_URL_BASE,
    type SzDiagnosticComputed,
    type SzDiagnosticParts,
    type SzTypedDiagnostic,
    szDiagnosticPositionOf,
} from './diagnostic-render.js';
export { SZ_DIAGNOSTIC_COMPUTED_VALUES } from './diagnostic-render-helpers.js';
export {
    renderSzDiagnostic,
    renderSzDiagnosticBody,
    renderSzDiagnosticParts,
} from './diagnostic-render-root.js';
export {
    diagnosticPath,
    renderEngineDiagnostics,
    renderUnplacedDiagnostic,
    szDiagnosticKey,
} from './engine-diagnostics.js';
export {
    restoreEngineSpans,
    type SourcePosition,
    type StoredEngineSpans,
    type SzDiagnosticIssue,
    type SzIssue,
    type SzMergeGroup,
    type SzMergeOverride,
    storeEngineSpans,
    szMergeGroupKeyStarts,
} from './engine-spans.js';
export type {
    GlobalVarSourceFile,
    GlobalVarUsageDiagnostic,
    GlobalVarUsageKind,
    GlobalVarUsageLocation,
    GlobalVarUsageQuery,
    ScanGlobalVarUsagesOptions,
} from './global-var-diagnostics.js';
// Export manifest generation
export {
    ManifestBuilder,
    parseManifest,
    type RecoveryManifest,
    type SerializeManifestOptions,
    serializeManifest,
    type TokenData,
    validateManifest,
} from './manifest.js';
export type {
    ModuleForward,
    ModuleLinks,
    ModuleLinksFile,
    ModuleLinksQuery,
    ModuleLoad,
} from './module-links.js';
// Export property type system (for CSS Variable Auto-Compile)
export {
    COLOR_PROPERTIES,
    getCSSVariableName,
    getPropertyCategory,
    PROPERTY_CATEGORY_MAP,
    PropertyCategory,
} from './property-types.js';
// Export recovery token system
export {
    createRecoveryToken,
    generateRecoveryToken,
    injectRecoveryToken,
    isValidRecoveryMode,
    type RecoveryMode,
    type RecoveryToken,
    type TokenMetadata,
    validateSzRecover,
} from './recovery.js';
export { compareStrings, sortStrings } from './sort.js';
/**
 * The form `unserved-variant` names an ARIA state in, for the build and
 * `csszyx check`, which ask the project's Tailwind whether it is served.
 *
 * @internal Shared by csszyx's own packages; not a stable API. Here rather
 * than in `./internal` because the table shares the lowering's chunk, which
 * the root loads already.
 */
export { type StateVariantForm, stateVariantForm } from './state-variants.js';
export {
    type SzFallbackConsequence,
    szFallbackConsequenceOf,
} from './sz-fallback-matrix.js';
// Export the diagnostic classifiers so the bundler and the CLI route
// diagnostics through the package that renders their wording.
export { nearestName, suggestSzKey } from './sz-key-suggestion.js';
// Export transform-core constants needed by MCP and CLI
export {
    BOOLEAN_SHORTHANDS,
    CLASS_LIST_SPACE,
    CSS_WIDE_KEYWORDS,
    type CssVariableMangleValue,
    type EngineMergeTable,
    type GlobalVarAliasTableInput,
    HTML_CLASS_SPACE,
    isValidSzProp,
    KNOWN_SPECIAL_PROPERTIES,
    KNOWN_VARIANTS,
    normalizeClassName,
    PROPERTY_MAP,
    REMOVED_BOOLEAN_SUGAR,
    REPLACED_KEYS,
    type SourceTransformResult,
    SPECIAL_VARIANTS,
    SPLIT_SHORTHAND_KEYS,
    SUGGESTION_MAP,
    type SzObject,
    type SzValue,
    type TransformOptions,
    type TransformSourceCodeOptions,
    type TransformSourceOptions,
    transform,
} from './transform-core.js';

// Export sz prop types (for IntelliSense and type safety)
// CustomTheme is the augmentable interface — exported so users and plugins can
// `declare module '@csszyx/compiler' { interface CustomTheme { colors: 'brand' } }`
export type {
    BackgroundProps,
    BorderProps,
    BorderRadiusValue,
    ColorName,
    ColorObjectValue,
    ColorPropValue,
    ColorShade,
    ColorValue,
    ContainerSize,
    CustomTheme,
    EffectsProps,
    FilterProps,
    FlexboxGridProps,
    FractionValue,
    InteractivityProps,
    LayoutProps,
    NegativeSpacingValue,
    ShadowValue,
    SizingProps,
    SpacingProps,
    SpacingScale,
    SpacingValue,
    SvgProps,
    SzArrayElement,
    SzProps,
    SzPropsBase,
    SzPropValue,
    Szs,
    SzsCompiled,
    SzsProps,
    TableProps,
    TransformProps,
    TransitionAnimationProps,
    TypographyProps,
    VariantModifiers,
} from './types/index.js';

/**
 * Compiler version.
 */
export const VERSION: string = packageVersion;

/**
 * Compiler configuration options.
 */
export interface CompilerOptions {
    /**
     * Build ID (git hash or timestamp)
     */
    buildId?: string;

    /**
     * Enable development mode features
     */
    development?: boolean;
}

/**
 * Default compiler options.
 */
export const DEFAULT_COMPILER_OPTIONS: Readonly<Required<CompilerOptions>> =
    /* @__PURE__ */ Object.freeze({
        buildId: Date.now().toString(),
        development: process.env.NODE_ENV !== 'production',
    });

/**
 * Merges user options with defaults.
 *
 * @param {Partial<CompilerOptions>} options - User-provided options
 * @returns {Required<CompilerOptions>} Complete options object
 *
 * @example
 * ```typescript
 * const options = mergeOptions({ development: true });
 * ```
 * @internal Used by csszyx's own packages; not a stable API.
 */
export function mergeOptions(options: Partial<CompilerOptions> = {}): Required<CompilerOptions> {
    return {
        ...DEFAULT_COMPILER_OPTIONS,
        ...options,
    };
}
