/**
 * Asks a project's own Tailwind whether a class name produces CSS.
 *
 * Every surface that judges a class name — `csszyx check`, the repository's
 * emitted-class gate, and the editor and dev-server diagnostics — asks this
 * one oracle, so none of them carries a second copy of Tailwind's grammar.
 * The design system comes from the Tailwind the PROJECT installed, resolved
 * against the project's own `package.json`, because a table compiled by a
 * different Tailwind version answers for a vocabulary the project does not
 * have.
 *
 * @module
 */
export {
    type CandidateScanner,
    type ContentFile,
    type ContentScanner,
    filesNamedBySources,
    loadCandidateScanner,
    loadContentScanner,
    type ScanSource,
    scanSourcesOf,
} from './candidate-scanner.js';
export { stripCssBlockComments } from './css-comments.js';
export {
    createEmittedClassOracle,
    type EmittedClassOracle,
    findTailwindCssEntries,
    type OracleOptions,
    type OracleSkip,
    type OracleSkipKind,
    readStylesheetRole,
    type StylesheetFacts,
    type StylesheetRole,
    type TailwindLoader,
    type TailwindModule,
    tailwindEntriesAmong,
} from './emitted-class-oracle.js';
export {
    FILE_READ_CONCURRENCY,
    mapConcurrent,
    readTextFiles,
    STYLESHEET_COMPILE_CONCURRENCY,
} from './map-concurrent.js';
export {
    addClassHooks,
    appliedCandidatesIn,
    type ClassAttributeMatcher,
    type ClassAttributeOperator,
    type ClassHooks,
    type ClassOrigin,
    collectClassHooks,
    collectVariantHooks,
    isHook,
    noClassHooks,
    type OriginOracle,
    scriptStyleHooks,
    styleBlockHooks,
} from './origin-oracle.js';
export {
    createGitignoreQuery,
    createWalkRootRelative,
    DEPENDENCY_OUTPUT_DIRS,
    GENERATED_REPORT_DIRS,
    type GitignoreMode,
    type ProjectWalkOptions,
    type ProjectWalkResult,
    SOURCE_MODULE_EXTENSIONS,
    STYLESHEET_WALK_SKIP_DIRS,
    type StylesheetImportCandidates,
    type StylesheetWalk,
    type StylesheetWalkOptions,
    skippedDirGlobs,
    type WalkedFile,
    walkProject,
    walkProjectStylesheets,
} from './project-walk.js';
export {
    findSiblingKeywordValues,
    type KeywordOracle,
    type SiblingKeywordFinding,
    type SzValuePair,
    szValuePairs,
    type ThemeNamespace,
} from './sibling-keyword.js';
export {
    fileMayContainSafelistableSz,
    hasJsxAttribute,
    JSX_CLASS_ATTRIBUTE,
    JSX_CLASS_NAME_ATTRIBUTE,
    JSX_SZ_ATTRIBUTE,
    JSX_SZS_ATTRIBUTE,
    type JsxAttributeAt,
    jsxAttributes,
    moduleMayHoldSz,
} from './sz-marker.js';
export {
    type CollisionOracle,
    type DeclaredToken,
    findThemeCollisions,
    type ThemeCollisionFinding,
} from './theme-collision.js';
export {
    cssEscape,
    type FamilyVariantRow,
    type FlatRule,
    readFlatRule,
    readVariantTable,
    type SingleVariantRow,
    VARIANT_FAMILIES,
    VARIANT_TABLE_FORMAT,
    type VariantDesignSystem,
    type VariantTable,
    type VariantTableResult,
} from './variant-table.js';
