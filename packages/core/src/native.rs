//! NAPI entrypoints for the Node-native transform package.
//!
//! The module is compiled only with the `native` Cargo feature. It bridges the
//! JavaScript batch API to the Rust transform contract.

use napi_derive::napi;

use crate::migrate::{
    self, HtmlTransformOptions, InjectRuntime, ServedAnswers, SzObject, UnderscoreAnswers,
};
use crate::transform::{
    transform_batch_with_options, GlobalVarAliasEntry, ParserPath, RecoveryMode, TransformFile,
    TransformOptions, TransformProducer, TransformResult, TransformTimings,
};

/// Source file passed from JavaScript to the native transform.
#[derive(Debug)]
#[napi(object)]
pub struct NativeTransformFile {
    /// Absolute or project-relative filename used for diagnostics and cache identity.
    pub filename: String,
    /// Source module contents.
    pub source: String,
}

impl From<NativeTransformFile> for TransformFile {
    fn from(file: NativeTransformFile) -> Self {
        Self {
            filename: file.filename,
            source: file.source,
        }
    }
}

/// One name a module re-exports, as JavaScript receives it.
#[cfg(feature = "native-engine")]
#[derive(Debug)]
#[napi(object)]
pub struct NativeModuleForward {
    /// The name this module exports, and therefore the one an importer writes.
    pub export_name: String,
    /// The name the provider exports it as; `default` for the default slot.
    pub imported_name: String,
    /// The provider specifier, exactly as this module spelled it.
    pub specifier: String,
}

/// The links one module carries, as JavaScript receives them.
#[cfg(feature = "native-engine")]
#[derive(Debug)]
#[napi(object)]
pub struct NativeModuleLinks {
    /// Stylesheet specifiers, query suffix kept, in source order, each once.
    pub css_imports: Vec<String>,
    /// Re-exported names, declaration order preserved.
    pub forwards: Vec<NativeModuleForward>,
    /// The exported registry values as one JSON array; `[]` unless asked for.
    ///
    /// JSON rather than objects because the values are arbitrary nested sz
    /// objects whose key order the importer reads, and the wasm build encodes
    /// them with the same serializer.
    pub registry_entries_json: String,
    /// Whether the module is an ES module; false unless module facts were asked for.
    pub module_syntax: bool,
    /// Every module the source loads; empty unless module facts were asked for.
    pub loads: Vec<NativeModuleLoad>,
    /// The text inside `<style>` elements; empty unless asked for.
    pub style_css: Vec<String>,
    /// Other strings that build a `<style>`; empty unless asked for.
    pub style_markup: Vec<String>,
    /// Whether the parse stopped on a syntax error, so the facts above are partial.
    pub parse_failed: bool,
}

/// One module a source loads, and one name it reads from it.
#[cfg(feature = "native-engine")]
#[derive(Debug)]
#[napi(object)]
pub struct NativeModuleLoad {
    /// The specifier, exactly as the source spelled it.
    pub specifier: String,
    /// The name read, or none when every name is reachable.
    pub name: Option<String>,
    /// Whether the statement reads no name, so the module is loaded for its
    /// side effects only; absent when false.
    pub bare: Option<bool>,
    /// Whether a re-export reads the name, or every name; absent when false.
    pub reexport: Option<bool>,
}

/// Which optional answers a scan computes, as JavaScript passes them.
#[cfg(feature = "native-engine")]
#[derive(Debug, Default)]
#[napi(object)]
pub struct NativeModuleLinksQuery {
    /// Read the exported values the cross-module registry carries.
    pub registry_entries: Option<bool>,
    /// Read the module format and every module the source loads.
    pub module_facts: Option<bool>,
    /// Read the CSS `<style>` elements hold, and the strings that build one.
    pub style_texts: Option<bool>,
}

/// The mangled class name for one index, as the wasm artifact's `encode`
/// gives it.
#[napi(js_name = "encodeClassName")]
#[must_use]
pub fn encode_class_name_native(index: u32) -> String {
    crate::encoder::encode(index as usize)
}

/// One class name of a `class` attribute the HTML tokenizer reads.
#[napi(object)]
pub struct NativeHtmlClassName {
    /// Where its spelling starts, in UTF-16 units.
    pub start: u32,
    /// Where its spelling ends, in UTF-16 units.
    pub end: u32,
    /// The name it decodes to.
    pub name: String,
}

/// Every class name of every `class` attribute the HTML tokenizer reads
/// (`html_text::html_class_names`).
#[napi(js_name = "htmlClassNames")]
#[must_use]
#[allow(clippy::needless_pass_by_value)]
pub fn html_class_names_native(html: String) -> Vec<NativeHtmlClassName> {
    // A JavaScript string is shorter than 2^32 UTF-16 units.
    let unit = |at: usize| u32::try_from(at).unwrap_or(u32::MAX);
    crate::html_text::html_class_names(&html)
        .into_iter()
        .map(|found| NativeHtmlClassName {
            start: unit(found.start),
            end: unit(found.end),
            name: found.name,
        })
        .collect()
}

/// Every text a class attribute string can put in the DOM, as JSX and as
/// HTML read it (`html_text::class_attribute_readings`).
#[cfg(feature = "native-engine")]
#[napi(js_name = "classAttributeReadings")]
#[must_use]
#[allow(clippy::needless_pass_by_value)]
pub fn class_attribute_readings_native(raw: String) -> Vec<String> {
    crate::html_text::class_attribute_readings(&raw)
}

/// The mangle map's checksum, from the map's own entries: originals and
/// their mangled names in the same order (see `mangle::checksum_of_entries`).
///
/// # Errors
///
/// When the two lists differ in length.
#[napi(js_name = "computeMangleChecksum")]
pub fn compute_mangle_checksum_native(
    originals: Vec<String>,
    mangled: Vec<String>,
) -> napi::Result<String> {
    crate::mangle::checksum_of_entries(originals, mangled).ok_or_else(|| {
        napi::Error::from_reason("computeMangleChecksum: the two lists differ in length")
    })
}

/// Reads the stylesheets each module imports, the names it re-exports and,
/// when asked, the values it exports for the cross-module registry.
#[cfg(feature = "native-engine")]
#[napi(js_name = "scanModuleLinks")]
#[must_use]
#[allow(clippy::needless_pass_by_value)]
pub fn scan_module_links_native(
    files: Vec<NativeTransformFile>,
    query: Option<NativeModuleLinksQuery>,
) -> Vec<NativeModuleLinks> {
    let files: Vec<TransformFile> = files.into_iter().map(TransformFile::from).collect();
    let query = query.unwrap_or_default();
    let query = crate::transform::module_links::ModuleLinksQuery {
        registry_entries: query.registry_entries.unwrap_or_default(),
        module_facts: query.module_facts.unwrap_or_default(),
        style_texts: query.style_texts.unwrap_or_default(),
    };
    crate::transform::module_links::scan_module_links(&files, query)
        .into_iter()
        .map(|links| NativeModuleLinks {
            // Plain strings, numbers, booleans and objects with string keys:
            // nothing in an entry can fail to encode.
            registry_entries_json: serde_json::to_string(&links.registry_entries)
                .unwrap_or_default(),
            css_imports: links.css_imports,
            forwards: links
                .forwards
                .into_iter()
                .map(|forward| NativeModuleForward {
                    export_name: forward.export_name,
                    imported_name: forward.imported_name,
                    specifier: forward.specifier,
                })
                .collect(),
            module_syntax: links.module_syntax,
            loads: links
                .loads
                .into_iter()
                .map(|load| NativeModuleLoad {
                    specifier: load.specifier,
                    name: load.name,
                    bare: load.bare.then_some(true),
                    reexport: load.reexport.then_some(true),
                })
                .collect(),
            style_css: links.style_css,
            style_markup: links.style_markup,
            parse_failed: links.parse_failed,
        })
        .collect()
}

/// Where one global custom-property usage is, as JavaScript receives it.
#[cfg(feature = "native-engine")]
#[derive(Debug)]
#[napi(object)]
pub struct NativeGlobalVarUsageLocation {
    /// The filename the file was handed in with.
    pub file_path: String,
    /// 1-based line.
    pub line: u32,
    /// 1-based column, in UTF-16 code units.
    pub column: u32,
}

/// One global custom-property usage csszyx does not rewrite, or the one
/// record of a file that did not parse, as JavaScript receives it.
#[cfg(feature = "native-engine")]
#[derive(Debug)]
#[napi(object)]
pub struct NativeGlobalVarUsage {
    /// What the record reports, e.g. `style-set-property` or `parse-error`.
    pub kind: String,
    /// The custom property, leading `--` included; empty for a parse error.
    pub name: String,
    /// Where it is.
    pub location: NativeGlobalVarUsageLocation,
    /// What a build error prints for it.
    pub message: String,
}

/// Which usages a global custom-property scan reports, as JavaScript passes it.
#[cfg(feature = "native-engine")]
#[derive(Debug, Default)]
#[napi(object)]
pub struct NativeGlobalVarUsageQuery {
    /// Report only these custom properties; every one when absent.
    pub tokens: Option<Vec<String>>,
}

/// Reads the global custom-property usages csszyx does not rewrite, one list
/// per file in input order.
#[cfg(feature = "native-engine")]
#[napi(js_name = "scanGlobalVarUsages")]
#[must_use]
#[allow(clippy::needless_pass_by_value)]
pub fn scan_global_var_usages_native(
    files: Vec<NativeTransformFile>,
    query: Option<NativeGlobalVarUsageQuery>,
) -> Vec<Vec<NativeGlobalVarUsage>> {
    let files: Vec<TransformFile> = files.into_iter().map(TransformFile::from).collect();
    let query = crate::transform::global_var_usages::GlobalVarUsageQuery {
        tokens: query.and_then(|query| query.tokens),
    };
    crate::transform::global_var_usages::scan_global_var_usages(&files, &query)
        .into_iter()
        .map(|usages| {
            usages
                .into_iter()
                .map(|usage| NativeGlobalVarUsage {
                    kind: usage.kind.as_str().to_owned(),
                    name: usage.name,
                    location: NativeGlobalVarUsageLocation {
                        file_path: usage.location.file_path,
                        line: usage.location.line,
                        column: usage.location.column,
                    },
                    message: usage.message,
                })
                .collect()
        })
        .collect()
}

/// Options passed from JavaScript to the native transform.
#[derive(Debug, Default)]
#[napi(object)]
pub struct NativeTransformOptions {
    /// Whether dynamic CSS custom properties should use tiered short names.
    pub mangle_vars: Option<bool>,
    /// Maximum cascade depth for component-tier CSS variable hoisting.
    pub mangle_var_hoist_max_depth: Option<u32>,
    /// Exact app-owned global custom-property aliases for static sz values.
    pub global_var_aliases: Option<Vec<NativeGlobalVarAliasEntry>>,
    /// Per-file AST node cap override (`build.astBudgetLimit`).
    pub ast_budget: Option<u32>,
    /// Cross-module szv registry payload (ordered-pair JSON).
    pub cross_module_statics_json: Option<String>,
    /// Cross-module static sz OBJECT registry payload (ordered-pair JSON).
    pub cross_module_sz_objects_json: Option<String>,
    /// The Tailwind `prefix()` written before every class the engine emits.
    pub class_prefix: Option<String>,
    /// Which of the file's classes cover which, from the compiled stylesheet.
    pub merge_table_json: Option<String>,
    /// Wrap every emitted class string in `__szCss(…)` for a mangle build.
    pub mark_classes: Option<bool>,
}

/// One exact app-owned global custom-property alias.
#[derive(Debug)]
#[napi(object)]
pub struct NativeGlobalVarAliasEntry {
    /// Original custom-property name, including `--`.
    pub original: String,
    /// Alias custom-property name, including `--`.
    pub alias: String,
}

/// Recovery token emitted by the native transform.
#[derive(Debug)]
#[napi(object)]
pub struct NativeRecoveryToken {
    /// Public token inserted into generated code.
    pub token: String,
    /// Recovery mode encoded in the token.
    pub mode: String,
    /// Component label associated with the token.
    pub component: String,
    /// Source path associated with the token.
    pub path: String,
}

/// CSS custom property mangle mapping emitted by the native transform.
#[derive(Debug)]
#[napi(object)]
pub struct NativeCssVariableMapEntry {
    /// Original csszyx-generated custom property name.
    pub original: String,
    /// Mangled custom property name.
    pub mangled: String,
}

/// Metadata describing which runtime helpers a native transform result needs.
#[derive(Debug)]
#[allow(clippy::struct_excessive_bools)]
#[napi(object)]
pub struct NativeTransformMetadata {
    /// Whether source code changed.
    pub transformed: bool,
    /// Whether the result imports the runtime _sz helper.
    pub uses_runtime: bool,
    /// Whether the result imports the runtime _szMerge helper.
    pub uses_merge: bool,
    /// Whether the result imports the runtime szcn helper (sz array composition).
    pub uses_szcn: bool,
    /// Whether the result imports the runtime _szPart helper (dynamic array elements).
    pub uses_sz_part: bool,
    /// Whether the result imports the runtime __szvPick helper.
    pub uses_szv_pick: bool,
    /// Whether the result imports the runtime __szvPick1 helper.
    pub uses_szv_pick1: bool,
    /// True when every emitted `_szPart` argument is provably string/falsy.
    pub sz_part_args_provable: bool,
    /// Whether the result imports the runtime color-var helper.
    pub uses_color_var: bool,
    /// Whether the result imports the runtime spacing-var helper.
    pub uses_spacing_var: bool,
    /// Whether the result imports the runtime unit-var helper (angle/duration).
    pub uses_unit_var: bool,
    /// Whether the result imports the runtime factor-var helper (percent keys, `leading`).
    pub uses_factor_var: bool,
    /// Whether the result imports the runtime bool-class helper.
    pub uses_bool_class: bool,
    /// Whether the result calls the runtime class-mark helper `__szCss`.
    pub uses_class_mark: bool,
    /// The names the code calls a renamed helper by (`_szMerge$1`); absent
    /// when it renamed none, so a result carries no array it does not need.
    pub helper_aliases: Option<Vec<String>>,
    /// Producer identity for cache safety.
    pub producer: String,
    /// Whether native AST budget protection fired.
    pub ast_budget_exceeded: bool,
    /// Native timing breakdown in nanoseconds.
    pub timings: NativeTransformTimings,
}

/// Native transform timing breakdown in nanoseconds.
#[derive(Debug)]
#[napi(object)]
pub struct NativeTransformTimings {
    /// Fast pre-parser triage time.
    pub triage_ns: u32,
    /// oxc parser time.
    pub parse_ns: u32,
    /// Same-file scope collection time.
    pub scope_ns: u32,
    /// AST visitor to IR lowering time.
    pub ir_ns: u32,
    /// IR class lowering time.
    pub lower_ns: u32,
    /// Recovery token collection time.
    pub recovery_ns: u32,
    /// Safety diagnostic assembly time.
    pub diagnostics_ns: u32,
    /// Source rewrite time.
    pub rewrite_ns: u32,
    /// Total native transform time.
    pub total_ns: u32,
}

/// Transform output shape returned to JavaScript per source file.
#[derive(Debug)]
#[napi(object)]
pub struct NativeTransformResult {
    /// Rewritten source code.
    pub code: String,
    /// Source map payload, or null when the native rewrite does not emit a map.
    pub map: Option<String>,
    /// Generated csszyx/Tailwind classes.
    pub classes: Vec<String>,
    /// Static className/class strings discovered in the source.
    pub raw_class_names: Vec<String>,
    /// Each non-fatal diagnostic and each list a merge would read, as one
    /// length-prefixed text (`transform::spans`): the text the wasm build
    /// writes as the file's `spans`, decoded by `@csszyx/compiler`. A string
    /// per file costs one boundary crossing where an object per group and a
    /// string per class and key cost one each.
    pub spans: String,
    /// Recovery token metadata emitted for hydration safety.
    pub recovery_tokens: Vec<NativeRecoveryToken>,
    /// CSS custom property mangle metadata.
    pub css_variable_map: Vec<NativeCssVariableMapEntry>,
    /// Native transform metadata used by unplugin and benchmarks.
    pub metadata: NativeTransformMetadata,
    /// Native parser lane used for this file.
    pub parser_path: String,
}

/// The engine's identity, which `@csszyx/compiler` checks before its first call.
#[napi(object)]
pub struct NativeEngineIdentity {
    /// The version of `@csszyx/core` this binary ships as.
    pub version: String,
    /// The digest of the source it was built from.
    pub digest: String,
}

/// The engine's identity: the version it ships as and the digest of its source.
#[napi(js_name = "engineIdentity")]
#[must_use]
pub fn engine_identity_native() -> NativeEngineIdentity {
    NativeEngineIdentity {
        version: crate::version(),
        digest: crate::engine_digest(),
    }
}

/// Transforms a batch of files with the native Rust core.
///
/// # Errors
///
/// Returns a NAPI error when the Rust transform engine cannot run in this build.
#[napi(js_name = "transformBatch")]
pub fn transform_batch_native(
    files: Vec<NativeTransformFile>,
    options: Option<NativeTransformOptions>,
) -> napi::Result<Vec<NativeTransformResult>> {
    let files = files
        .into_iter()
        .map(TransformFile::from)
        .collect::<Vec<_>>();

    let options = options.unwrap_or_default();

    transform_batch_with_options(
        &files,
        TransformOptions {
            mangle_vars: options.mangle_vars.unwrap_or(false),
            mangle_var_hoist_max_depth: options
                .mangle_var_hoist_max_depth
                .map(|depth| depth as usize),
            global_var_aliases: options
                .global_var_aliases
                .unwrap_or_default()
                .into_iter()
                .map(|entry| GlobalVarAliasEntry {
                    original: entry.original,
                    alias: entry.alias,
                })
                .collect(),
            ast_budget: options.ast_budget.map(|budget| budget as usize),
            cross_module_statics_json: options.cross_module_statics_json,
            cross_module_sz_objects_json: options.cross_module_sz_objects_json,
            class_prefix: options.class_prefix,
            merge_table_json: options.merge_table_json,
            mark_classes: options.mark_classes.unwrap_or(false),
        },
    )
    .map(|results| {
        results
            .into_iter()
            .map(NativeTransformResult::from)
            .collect()
    })
    .map_err(|err| napi::Error::from_reason(err.to_string()))
}

impl From<TransformResult> for NativeTransformResult {
    fn from(result: TransformResult) -> Self {
        Self {
            spans: crate::transform::spans::spans_text(&result),
            code: result.code,
            map: result.map.map(|map| map.to_string()),
            classes: result.classes,
            raw_class_names: result.raw_class_names,
            recovery_tokens: result
                .recovery_tokens
                .into_iter()
                .map(|token| NativeRecoveryToken {
                    token: token.token,
                    mode: recovery_mode_to_js(token.mode).to_string(),
                    component: token.component,
                    path: token.path,
                })
                .collect(),
            css_variable_map: result
                .css_variable_map
                .into_iter()
                .map(|entry| NativeCssVariableMapEntry {
                    original: entry.original,
                    mangled: entry.mangled,
                })
                .collect(),
            metadata: NativeTransformMetadata {
                transformed: result.metadata.transformed,
                uses_runtime: result.metadata.uses_runtime,
                uses_merge: result.metadata.uses_merge,
                uses_szcn: result.metadata.uses_szcn,
                uses_sz_part: result.metadata.uses_sz_part,
                uses_szv_pick: result.metadata.uses_szv_pick,
                uses_szv_pick1: result.metadata.uses_szv_pick1,
                sz_part_args_provable: result.metadata.sz_part_args_provable,
                uses_color_var: result.metadata.uses_color_var,
                uses_spacing_var: result.metadata.uses_spacing_var,
                uses_unit_var: result.metadata.uses_unit_var,
                uses_factor_var: result.metadata.uses_factor_var,
                uses_bool_class: result.metadata.uses_bool_class,
                uses_class_mark: result.metadata.uses_class_mark,
                helper_aliases: Some(result.metadata.helper_aliases)
                    .filter(|aliases| !aliases.is_empty()),
                producer: producer_to_js(result.metadata.producer).to_string(),
                ast_budget_exceeded: result.metadata.ast_budget_exceeded,
                timings: NativeTransformTimings::from(result.metadata.timings),
            },
            parser_path: parser_path_to_js(result.parser_path).to_string(),
        }
    }
}

impl From<TransformTimings> for NativeTransformTimings {
    fn from(timings: TransformTimings) -> Self {
        Self {
            triage_ns: saturating_u32(timings.triage_ns),
            parse_ns: saturating_u32(timings.parse_ns),
            scope_ns: saturating_u32(timings.scope_ns),
            ir_ns: saturating_u32(timings.ir_ns),
            lower_ns: saturating_u32(timings.lower_ns),
            recovery_ns: saturating_u32(timings.recovery_ns),
            diagnostics_ns: saturating_u32(timings.diagnostics_ns),
            rewrite_ns: saturating_u32(timings.rewrite_ns),
            total_ns: saturating_u32(timings.total_ns),
        }
    }
}

fn saturating_u32(value: u64) -> u32 {
    u32::try_from(value).unwrap_or(u32::MAX)
}

const fn recovery_mode_to_js(mode: RecoveryMode) -> &'static str {
    match mode {
        RecoveryMode::Csr => "csr",
        RecoveryMode::DevOnly => "dev-only",
    }
}

const fn producer_to_js(producer: TransformProducer) -> &'static str {
    match producer {
        TransformProducer::Rust => "rust",
    }
}

const fn parser_path_to_js(path: ParserPath) -> &'static str {
    match path {
        ParserPath::FastRegex => "fastRegex",
        ParserPath::Static => "static",
        ParserPath::Semantic => "semantic",
    }
}

/// Source file passed from JavaScript to the native migrate.
#[derive(Debug)]
#[napi(object)]
pub struct NativeMigrateFile {
    /// Path used in warnings and to pick the parser's view of the file.
    pub filename: String,
    /// Source contents.
    pub source: String,
}

/// Options passed from JavaScript to the native migrate.
#[derive(Debug, Default)]
#[napi(object)]
pub struct NativeMigrateOptions {
    /// Insert a `@sz-todo` comment above elements with unrecognised classes.
    pub inject_todos: Option<bool>,
    /// Only normalise legacy sz keys; leave every className untouched.
    pub keys_only: Option<bool>,
    /// The migration-resolution map, as JSON text.
    pub custom_map_json: Option<String>,
    /// Utilities the project's Tailwind serves, asked where one of migrate's
    /// tables would otherwise decide.
    pub served_classes: Option<Vec<String>>,
    /// Utilities the project's Tailwind does not serve, asked the same way.
    pub unserved_classes: Option<Vec<String>>,
    /// Arbitrary values, as a class writes them, the project's Tailwind was
    /// asked about; `underscoreReadings` holds the answer for each, index for
    /// index.
    pub underscore_values: Option<Vec<String>>,
    /// Each value of `underscoreValues` as an sz object writes it.
    pub underscore_readings: Option<Vec<String>>,
    /// The project's Tailwind prefix (`prefix(tw)`), read off each class.
    pub prefix: Option<String>,
}

/// Options passed from JavaScript to the native HTML migrate.
#[derive(Debug, Default)]
#[napi(object)]
pub struct NativeMigrateHtmlOptions {
    /// Wrap the sz attribute value in outer braces.
    pub braces: Option<bool>,
    /// Inject the first-paint guard before `</head>`.
    pub inject_fouc: Option<bool>,
    /// `cdn`, `local`, or absent for no runtime script.
    pub inject_runtime: Option<String>,
    /// The script URL for `cdn`.
    pub cdn_url: Option<String>,
    /// The script path for `local`.
    pub local_path: Option<String>,
    /// Utilities the project's Tailwind serves, as for JSX.
    pub served_classes: Option<Vec<String>>,
    /// Utilities the project's Tailwind does not serve, as for JSX.
    pub unserved_classes: Option<Vec<String>>,
    /// Arbitrary values, as a class writes them, the project's Tailwind was
    /// asked about; `underscoreReadings` holds the answer for each, index for
    /// index.
    pub underscore_values: Option<Vec<String>>,
    /// Each value of `underscoreValues` as an sz object writes it.
    pub underscore_readings: Option<Vec<String>>,
    /// The project's Tailwind prefix, as for JSX.
    pub prefix: Option<String>,
    /// The page's path, which each warning starts with.
    pub file_path: Option<String>,
}

/// The counts of one migrated file.
#[derive(Debug)]
#[napi(object)]
pub struct NativeMigrateStats {
    /// className attributes rewritten.
    pub class_names_transformed: u32,
    /// className attributes left alone.
    pub class_names_skipped: u32,
    /// className kept on capitalised components.
    pub class_names_skipped_component: u32,
    /// Classes the parser did not know.
    pub classes_unrecognized: Vec<String>,
    /// Legacy sz keys rewritten; absent when the file was never parsed.
    pub sz_keys_normalized: Option<u32>,
    /// Classes one of migrate's tables decided because the project's
    /// Tailwind had not been asked about them.
    pub table_verdicts: Vec<NativeTableVerdict>,
    /// Arbitrary values with a bare `_` no answer covered.
    pub underscore_questions: Vec<NativeUnderscoreQuestion>,
}

/// An arbitrary value with a bare `_` the project's Tailwind was not asked
/// about.
#[derive(Debug)]
#[napi(object)]
pub struct NativeUnderscoreQuestion {
    /// The utility it was read from, as `servedClasses` names a class.
    pub class: String,
    /// The value as the class writes it.
    pub value: String,
    /// What was written for it, each bare `_` as a space.
    pub reading: String,
}

/// A class a table decided, with the table's verdict.
#[derive(Debug)]
#[napi(object)]
pub struct NativeTableVerdict {
    /// The utility, with its sign, without variants or `!`.
    pub class: String,
    /// Whether the table took the class as served.
    pub served: bool,
    /// `true` when no table knows the value and migrate read it as one the
    /// project added to the utility; absent otherwise.
    #[napi(ts_type = "true")]
    pub guessed: Option<bool>,
}

/// The project's answers about `_`, from the two lists JavaScript sends;
/// `None` when it sent neither.
///
/// # Errors
///
/// Returns a NAPI error when the lists are not the same length: an answer
/// paired with the wrong value would write another value.
fn underscore_answers(
    values: Option<Vec<String>>,
    readings: Option<Vec<String>>,
) -> napi::Result<Option<UnderscoreAnswers>> {
    match (values, readings) {
        (None, None) => Ok(None),
        (values, readings) => {
            let (values, readings) = (values.unwrap_or_default(), readings.unwrap_or_default());
            if values.len() != readings.len() {
                return Err(napi::Error::from_reason(format!(
                    "underscoreValues has {} entries and underscoreReadings {}",
                    values.len(),
                    readings.len()
                )));
            }
            Ok(Some(values.into_iter().zip(readings).collect()))
        }
    }
}

/// The project's answers, from the two lists JavaScript sends; `None` when
/// it sent neither.
fn served_answers(
    served: Option<Vec<String>>,
    unserved: Option<Vec<String>>,
) -> Option<ServedAnswers> {
    if served.is_none() && unserved.is_none() {
        return None;
    }
    let answers = served
        .into_iter()
        .flatten()
        .map(|class| (class, true))
        .chain(unserved.into_iter().flatten().map(|class| (class, false)))
        .collect();
    Some(answers)
}

/// What migrate did to one file.
#[derive(Debug)]
#[napi(object)]
pub struct NativeMigrateResult {
    /// The migrated source.
    pub code: String,
    /// Whether anything was written.
    pub changed: bool,
    /// Why something was left alone, each prefixed with the file path.
    pub warnings: Vec<String>,
    /// The counts.
    pub stats: NativeMigrateStats,
    /// Composition helpers imported but no longer called after migration.
    pub potentially_unused_imports: Vec<String>,
}

impl From<migrate::TransformResult> for NativeMigrateResult {
    fn from(result: migrate::TransformResult) -> Self {
        Self {
            code: result.code,
            changed: result.changed,
            warnings: result.warnings,
            stats: NativeMigrateStats {
                class_names_transformed: result.stats.class_names_transformed,
                class_names_skipped: result.stats.class_names_skipped,
                class_names_skipped_component: result.stats.class_names_skipped_component,
                classes_unrecognized: result.stats.classes_unrecognized,
                sz_keys_normalized: result.stats.sz_keys_normalized,
                table_verdicts: result
                    .stats
                    .table_verdicts
                    .into_iter()
                    .map(|verdict| NativeTableVerdict {
                        class: verdict.class,
                        served: verdict.served,
                        guessed: verdict.guessed.then_some(true),
                    })
                    .collect(),
                underscore_questions: result
                    .stats
                    .underscore_questions
                    .into_iter()
                    .map(|question| NativeUnderscoreQuestion {
                        class: question.class,
                        value: question.value,
                        reading: question.reading,
                    })
                    .collect(),
            },
            potentially_unused_imports: result.potentially_unused_imports,
        }
    }
}

/// Migrates a batch of JSX/TSX sources with the native Rust core: one call
/// for the whole job, answering in input order.
///
/// # Errors
///
/// Returns a NAPI error when `customMapJson` is not a JSON object.
#[napi(js_name = "migrateBatch")]
pub fn migrate_batch_native(
    files: Vec<NativeMigrateFile>,
    options: Option<NativeMigrateOptions>,
) -> napi::Result<Vec<NativeMigrateResult>> {
    let options = options.unwrap_or_default();
    let custom_map = options
        .custom_map_json
        .as_deref()
        .map(serde_json::from_str::<SzObject>)
        .transpose()
        .map_err(|error| {
            napi::Error::from_reason(format!("customMapJson is not a JSON object: {error}"))
        })?;
    let served = served_answers(options.served_classes, options.unserved_classes);
    let underscores = underscore_answers(options.underscore_values, options.underscore_readings)?;
    let migrate_options = migrate::TransformOptions {
        inject_todos: options.inject_todos.unwrap_or(false),
        keys_only: options.keys_only.unwrap_or(false),
        custom_map: custom_map.as_ref(),
        served: served.as_ref(),
        underscores: underscores.as_ref(),
        prefix: options.prefix.as_deref(),
    };
    Ok(files
        .into_iter()
        .map(|file| {
            migrate::transform_source(&file.source, &file.filename, &migrate_options).into()
        })
        .collect())
}

/// Options passed from JavaScript to the native `className` conversion.
#[derive(Debug, Default)]
#[napi(object)]
pub struct NativeMigrateClassNameOptions {
    /// The migration-resolution map, as JSON text.
    pub custom_map_json: Option<String>,
    /// Utilities the project's Tailwind serves, as for a file.
    pub served_classes: Option<Vec<String>>,
    /// Utilities the project's Tailwind does not serve, as for a file.
    pub unserved_classes: Option<Vec<String>>,
    /// Arbitrary values, as a class writes them, the project's Tailwind was
    /// asked about; `underscoreReadings` holds the answer for each, index for
    /// index.
    pub underscore_values: Option<Vec<String>>,
    /// Each value of `underscoreValues` as an sz object writes it.
    pub underscore_readings: Option<Vec<String>>,
    /// The project's Tailwind prefix, as for a file.
    pub prefix: Option<String>,
}

/// Converts one whole `className` attribute to an sz object, as JSON, with
/// the classes a table decided unasked in `tableVerdicts`.
///
/// The class-level question the file entry points cannot answer. The answer
/// crosses as JSON because an sz value is recursive and order-sensitive, and
/// `serde_json` already writes the shape the generators compare against.
///
/// # Errors
///
/// Returns a NAPI error when `customMapJson` is not a JSON object.
// napi hands JavaScript strings over as owned `String`s.
#[allow(clippy::needless_pass_by_value)]
#[napi(js_name = "migrateClassName")]
pub fn migrate_class_name_native(
    class_name: String,
    options: Option<NativeMigrateClassNameOptions>,
) -> napi::Result<String> {
    let options = options.unwrap_or_default();
    let served = served_answers(options.served_classes, options.unserved_classes);
    let underscores = underscore_answers(options.underscore_values, options.underscore_readings)?;
    migrate::migrate_class_name(
        &class_name,
        &migrate::ClassNameOptions {
            custom_map_json: options.custom_map_json.as_deref(),
            served: served.as_ref(),
            underscores: underscores.as_ref(),
            prefix: options.prefix.as_deref(),
        },
    )
    .map_err(napi::Error::from_reason)
}

/// Reads one Tailwind utility as an sz prop and value, as JSON, answering
/// `null` when the parser does not know the class.
///
/// # Errors
///
/// Returns a NAPI error when the answer cannot be encoded, which a parsed
/// class cannot produce.
// napi hands JavaScript strings over as owned `String`s.
#[allow(clippy::needless_pass_by_value)]
#[napi(js_name = "migrateParseClass")]
pub fn migrate_parse_class_native(class: String) -> napi::Result<String> {
    migrate::migrate_parse_class(&class).map_err(napi::Error::from_reason)
}

/// Migrates one HTML source with the native Rust core.
///
/// # Errors
///
/// Returns a NAPI error when `injectRuntime` is not `cdn`, `local` or absent.
// napi hands a JavaScript string over as an owned `String`.
#[allow(clippy::needless_pass_by_value)]
#[napi(js_name = "migrateHtml")]
pub fn migrate_html_native(
    source: String,
    options: Option<NativeMigrateHtmlOptions>,
) -> napi::Result<NativeMigrateResult> {
    let options = options.unwrap_or_default();
    let inject_runtime = match options.inject_runtime.as_deref() {
        None | Some("" | "false") => InjectRuntime::Off,
        Some("cdn") => InjectRuntime::Cdn,
        Some("local") => InjectRuntime::Local,
        Some(other) => {
            return Err(napi::Error::from_reason(format!(
                "injectRuntime must be 'cdn', 'local' or false, got {other}"
            )))
        }
    };
    let html_options = HtmlTransformOptions {
        braces: options.braces.unwrap_or(false),
        inject_fouc: options.inject_fouc.unwrap_or(true),
        inject_runtime,
        cdn_url: options.cdn_url,
        local_path: options.local_path,
        served: served_answers(options.served_classes, options.unserved_classes),
        underscores: underscore_answers(options.underscore_values, options.underscore_readings)?,
        prefix: options.prefix,
        file_path: options.file_path,
    };
    Ok(migrate::transform_html_source(&source, &html_options).into())
}
