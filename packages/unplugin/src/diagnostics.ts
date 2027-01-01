/**
 * `@csszyx/unplugin/diagnostics` — the diagnostic policy and the config file
 * it is read from, for every consumer outside the bundler plugins: `csszyx
 * check` and `csszyx next prebuild`/`watch` — with the dead-class report and
 * the dedupe and cap the Next commands print it through, and the reader that
 * tells code from comments and strings, which `csszyx init` edits a
 * `tsconfig.json` with.
 *
 * @module
 */

export { maskJsComments, startsInCode } from '@csszyx/tailwind-oracle/js-lexer';
export {
    CSSZYX_CONFIG_FILE_NAMES,
    csszyxConfigFileNameFor,
    DIAGNOSTIC_POLICY_STATE_FILE,
    type DiagnosticPolicyStateFile,
    diagnosticPolicyStatePath,
    type FoundConfigFile,
    findCsszyxConfigFile,
    isCsszyxConfigFile,
    isLegacyInitTemplate,
    type LoadedDiagnosticPolicy,
    loadDiagnosticPolicy,
    type ModuleImporter,
    readDiagnosticPolicyState,
    writeDiagnosticPolicyState,
} from './csszyx-config-file.js';
export {
    type DeadClassFinding,
    type DeadClassSite,
    deadClassDiagnostic,
    deadClassMessage,
    deadClassPlace,
    emittedClassSites,
    findDeadSzClasses,
    listedDeadClass,
    reportDeadSzClasses,
    writtenByArgs,
} from './dead-class.js';
export {
    capOverflowMessage,
    createDiagnosticLimiter,
    type DiagnosticLimiter,
} from './diagnostic-limiter.js';
export {
    createDiagnosticPolicy,
    DIAGNOSTIC_POLICY_FORMAT,
    type DiagnosticConfigProblem,
    type DiagnosticPolicy,
    type DiagnosticPolicyState,
    type DiagnosticSubject,
    diagnosticConfigProblemsMessage,
    isAtLeastLevel,
    isRemovedRuleId,
    type NormalizedDiagnosticsConfig,
    type ReadFileConfig,
    readCsszyxFileConfig,
    removedRuleIdDiagnostic,
    SZ_DIAGNOSTIC_LEVELS,
    SZ_DIAGNOSTIC_PASS_IDS,
    SZ_DIAGNOSTIC_PRESETS,
    SZ_DIAGNOSTIC_RULE_IDS,
} from './diagnostic-policy.js';
export {
    type DiagnosticPolicyInput,
    diagnosticPolicyInputs,
    diagnosticPolicyInputsCurrent,
    diagnosticPolicyWatchFiles,
    isDiagnosticPolicyWatchFile,
} from './diagnostic-policy-inputs.js';
export { inertKeywordOf, inertUnderEveryRoot } from './inert-keyword.js';
export { keptSessionMessage } from './kept-session-message.js';
export { loadCurrentDiagnosticPolicy } from './sync-lane-policy.js';
export {
    type QuietMode,
    resolveQuietMode,
    shouldHoldAdvisories,
    suppressedAdvisoryMessage,
} from './transform-diagnostics.js';
export {
    bareOf,
    type UnderscoreRoot,
    underscoreReadingsPerRoot,
    underscoreSpaceVerdictsPerRoot,
} from './underscore-roots.js';
export {
    reportUnderscoreSpaces,
    type UnderscoreFact,
    type UnderscoreSite,
    type UnderscoreSpaceFinding,
    underscoreFactsOf,
    underscoreSpaceFindings,
    underscoreSpaceMessage,
    underscoreSpaceProbes,
} from './underscore-space.js';
