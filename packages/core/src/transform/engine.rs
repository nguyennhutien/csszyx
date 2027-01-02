//! Native transform engine assembly.
//!
//! This module connects parser output, class lowering, and the public transform
//! result contract without enabling source rewrite yet.

use super::{
    contract::Args,
    css_var_planner::apply_css_variable_mangling,
    diagnostics::Diagnostics,
    fast_path::{triage_source, FastPathTriage},
    generated::diagnostic_codes::{issue, DiagnosticCode},
    global_var_aliases::apply_global_var_aliases,
    lower::{collect_unknown_sz_keys, lower_source_ir_classes},
    parser::{parse_source_shell_with_registries, CrossModuleRegistries, AST_BUDGET},
    recovery::{generate_inline_recovery_token, SourceLines},
    rewrite::rewrite_static_sz_attributes,
    DroppedKeyReason, DynamicCssVarCategory, ParserPath, RecoveryToken, TransformFile,
    TransformMetadata, TransformOptions, TransformProducer, TransformResult, TransformTimings,
    UnsupportedRecoveryIr,
};
#[cfg(not(target_arch = "wasm32"))]
use std::time::Instant;

/// Clock stub for wasm32, which has no `std::time` clock source.
///
/// `Instant::now()` panics under `wasm32-unknown-unknown`; the engine only
/// uses it for the optional timings instrumentation, so a zero clock keeps
/// the transform itself intact.
#[cfg(target_arch = "wasm32")]
#[derive(Clone, Copy)]
pub struct Instant;

#[cfg(target_arch = "wasm32")]
impl Instant {
    pub const fn now() -> Self {
        Self
    }

    #[expect(
        clippy::unused_self,
        reason = "the call sites read `start.elapsed()`, as with std::time::Instant"
    )]
    pub const fn elapsed(self) -> core::time::Duration {
        core::time::Duration::ZERO
    }
}

use super::source_nesting::nesting_past_limit;

/// Transform one file through fast-path triage and parser-backed static rewrite.
#[cfg(test)]
pub(super) fn transform_file(file: &TransformFile) -> TransformResult {
    transform_file_with_options(file, TransformOptions::default())
}

/// Transform one file through fast-path triage and parser-backed static rewrite.
#[cfg(test)]
pub(super) fn transform_file_with_options(
    file: &TransformFile,
    mut options: TransformOptions,
) -> TransformResult {
    let table = BatchMergeTable::read(options.merge_table_json.take().as_deref());
    transform_file_with_table(file, options, &table)
}

/// The merge table a batch was handed, read once for all of its files.
///
/// One table serves every file of a batch, and decoding it per file cost a
/// parse of the whole project's table per module.
pub(super) struct BatchMergeTable {
    table: Option<std::sync::Arc<super::merge::MergeTable>>,
    problem: Option<super::merge::TableProblem>,
}

impl BatchMergeTable {
    /// Read the table's JSON, keeping why it was refused for each file to report.
    pub(super) fn read(json: Option<&str>) -> Self {
        match json.map(super::merge::decode) {
            Some(Ok(table)) => Self {
                table: Some(table),
                problem: None,
            },
            Some(Err(problem)) => Self {
                table: None,
                problem: Some(problem),
            },
            None => Self {
                table: None,
                problem: None,
            },
        }
    }
}

/// Transform one file, with the batch's table already read; the
/// options' own table JSON is not read.
pub(super) fn transform_file_with_table(
    file: &TransformFile,
    options: TransformOptions,
    batch_table: &BatchMergeTable,
) -> TransformResult {
    let _class_prefix = super::lower::ClassPrefixScope::enter(options.class_prefix.as_deref());
    let class_mark = super::class_mark::ClassMarkScope::enter(options.mark_classes);
    let helper_names = super::helper_names::HelperNameScope::enter(&file.source);
    let table = batch_table.table.clone();
    let table_problem = batch_table.problem.clone();
    // A pass with a table has already been told which lists cover each other.
    let groups = super::merge::MergeGroupScope::enter(table.is_none());
    let merge_table = super::merge::MergeTableScope::enter(table);
    let mut result = transform_file_in_scopes(file, options);
    // A class string marked while parsing reaches the code only when the
    // rewrite ran; a file left as written calls no helper.
    result.metadata.uses_class_mark = result.metadata.transformed && class_mark.emitted();
    if result.metadata.transformed {
        result.metadata.helper_aliases = helper_names.aliases();
    }
    let lists = groups.finish();
    let removed = merge_table.take_removed();
    // A file that emitted nothing, over the AST budget for one, merges nothing.
    if !result.classes.is_empty() {
        result.merge_groups = lists.groups;
        result.single_class_groups = lists.single_class_groups;
        result.merge_overrides = lists.overrides;
        if !removed.is_empty() {
            let mut reported: std::collections::HashSet<String> =
                result.classes.iter().cloned().collect();
            for class_name in removed {
                if reported.insert(class_name.clone()) {
                    result.classes.push(class_name);
                }
            }
        }
    }
    if let Some(problem) = table_problem {
        let issue = match problem {
            super::merge::TableProblem::Unreadable(error) => {
                issue::merge_classifier_unavailable_unreadable(Some(&error), None)
            }
            super::merge::TableProblem::Format(format) => {
                issue::merge_classifier_unavailable_format_mismatch(None, Some(u64::from(format)))
            }
        };
        result.push_issue(issue, 0);
    }
    result
}

/// [`transform_file_with_table`] once the per-file scopes are open.
fn transform_file_in_scopes(file: &TransformFile, options: TransformOptions) -> TransformResult {
    let total_start = Instant::now();
    let triage_start = Instant::now();
    // Bail before the parser on pathologically nested source: the recursive
    // parser would overflow the stack and abort the process. Leave the file
    // unchanged and surface an actionable diagnostic instead.
    if let Some(nesting_depth) = nesting_past_limit(&file.source) {
        let mut result = noop_result(file);
        result.push_issue(issue::nesting_depth(nesting_depth as u64), 0);
        result.metadata.timings.triage_ns = elapsed_ns(triage_start);
        result.metadata.timings.total_ns = elapsed_ns(total_start);
        return result;
    }
    match triage_source(file) {
        FastPathTriage::Noop(_) => {
            let mut result = noop_result(file);
            result.metadata.timings.triage_ns = elapsed_ns(triage_start);
            result.metadata.timings.total_ns = elapsed_ns(total_start);
            result
        }
        FastPathTriage::StaticIr(ir) => {
            let triage_ns = elapsed_ns(triage_start);
            transform_fast_static_ir_with_options(file, &ir, triage_ns, total_start, &options)
        }
        FastPathTriage::NeedsParser(_) => {
            let triage_ns = elapsed_ns(triage_start);
            transform_static_classes_with_options(file, triage_ns, total_start, options)
        }
    }
}

fn transform_fast_static_ir_with_options(
    file: &TransformFile,
    ir: &super::SourceIr,
    triage_ns: u64,
    total_start: Instant,
    options: &TransformOptions,
) -> TransformResult {
    let global_var_aliases = (!options.global_var_aliases.is_empty())
        .then(|| apply_global_var_aliases(ir, &options.global_var_aliases));
    let lower_ir = global_var_aliases
        .as_ref()
        .map_or(ir, |aliases| &aliases.ir);
    let lower_start = Instant::now();
    let lowered = lower_source_ir_classes(lower_ir);
    let lower_ns = elapsed_ns(lower_start);
    let rewrite_start = Instant::now();
    let rewritten_code = rewrite_reported(file, lower_ir);
    let rewrite_ns = elapsed_ns(rewrite_start);
    let transformed = rewritten_code.is_some();
    let mut diagnostics = unknown_property_diagnostics(lower_ir);
    diagnostics.extend(var_hostile_diagnostics(lower_ir));
    diagnostics.extend(szs_diagnostics(lower_ir));
    let issues = diagnostics.into_issues();

    TransformResult {
        code: rewritten_code.unwrap_or_else(|| file.source.clone()),
        map: None,
        classes: lowered.classes,
        raw_class_names: lowered.raw_class_names,
        merge_groups: Vec::new(),
        single_class_groups: Vec::new(),
        merge_overrides: Vec::new(),
        issues,
        recovery_tokens: Vec::new(),
        css_variable_map: global_var_aliases.map_or_default(|aliases| aliases.variable_map),
        metadata: TransformMetadata {
            transformed,
            uses_runtime: false,
            uses_merge: false,
            uses_szcn: false,
            uses_sz_part: false,
            uses_szv_pick: false,
            uses_szv_pick1: false,
            sz_part_args_provable: true,
            uses_color_var: false,
            uses_spacing_var: false,
            uses_unit_var: false,
            uses_factor_var: false,
            uses_bool_class: false,
            uses_class_mark: false,
            helper_aliases: Vec::new(),
            producer: TransformProducer::Rust,
            ast_budget_exceeded: false,
            timings: TransformTimings {
                triage_ns,
                lower_ns,
                rewrite_ns,
                total_ns: elapsed_ns(total_start),
                ..TransformTimings::default()
            },
        },
        parser_path: ParserPath::FastRegex,
    }
}

/// Parse and lower a file into the native transform result shape without
/// mutating source code.
#[cfg(test)]
fn transform_static_classes(
    file: &TransformFile,
    triage_ns: u64,
    total_start: Instant,
) -> TransformResult {
    transform_static_classes_with_options(file, triage_ns, total_start, TransformOptions::default())
}

#[allow(clippy::too_many_lines, clippy::needless_pass_by_value)]
fn transform_static_classes_with_options(
    file: &TransformFile,
    triage_ns: u64,
    total_start: Instant,
    options: TransformOptions,
) -> TransformResult {
    let cross_module = options
        .cross_module_statics_json
        .as_deref()
        .map_or_default(super::szv_precompile::decode_cross_module_statics);
    let cross_module_sz_objects = options
        .cross_module_sz_objects_json
        .as_deref()
        .map_or_default(super::szv_precompile::decode_cross_module_statics);
    let parsed = parse_source_shell_with_registries(
        file,
        options.ast_budget.unwrap_or(AST_BUDGET),
        CrossModuleRegistries {
            szv_factories: &cross_module,
            sz_objects: &cross_module_sz_objects,
        },
    );
    let global_var_aliases = (!options.global_var_aliases.is_empty())
        .then(|| apply_global_var_aliases(&parsed.ir, &options.global_var_aliases));
    let alias_ir = global_var_aliases
        .as_ref()
        .map_or(&parsed.ir, |aliases| &aliases.ir);
    let css_var_mangling = options.mangle_vars.then(|| {
        apply_css_variable_mangling(alias_ir, &file.source, options.mangle_var_hoist_max_depth)
    });
    let lower_ir = css_var_mangling
        .as_ref()
        .map_or(alias_ir, |mangling| &mangling.ir);
    let lower_start = Instant::now();
    let lowered = lower_source_ir_classes(lower_ir);
    let lower_ns = elapsed_ns(lower_start);
    let recovery_start = Instant::now();
    let recovery_tokens = recovery_tokens(file, &parsed.ir);
    let recovery_ns = elapsed_ns(recovery_start);
    let diagnostics_start = Instant::now();
    let mut diagnostics = parsed.diagnostics;
    // Per-element warnings about unsupported sz/szRecover shapes are soft —
    // the rewrite pass already skips those elements individually, so they
    // must not block the rest of the file from transforming. The the JavaScript pipeline
    // path has the same contract: a warning on one element keeps the
    // valid ones flowing through className/recovery-token emission.
    let has_parser_errors = !diagnostics.is_empty();
    diagnostics.extend(unsupported_sz_diagnostics(&parsed.ir));
    diagnostics.extend(runtime_fallback_diagnostics(&parsed.ir));
    diagnostics.extend(site_fallback_diagnostics(&parsed.ir));
    diagnostics.extend(deferred_variant_diagnostics(&parsed.ir));
    diagnostics.extend(style_spread_collision_diagnostics(&parsed.ir));
    diagnostics.extend(unsupported_recovery_diagnostics(&parsed.ir));
    diagnostics.extend(unknown_property_diagnostics(&parsed.ir));
    diagnostics.extend(var_hostile_diagnostics(&parsed.ir));
    diagnostics.extend(szs_diagnostics(&parsed.ir));
    if parsed.ast_budget_exceeded {
        diagnostics.push_issue(issue::ast_budget_transform(), 0);
    }
    if let Some(mangling) = &css_var_mangling {
        diagnostics.extend(mangling.diagnostics.clone());
    }
    let diagnostics_ns = elapsed_ns(diagnostics_start);
    let rewrite_start = Instant::now();
    let rewritten_code = if has_parser_errors || parsed.ast_budget_exceeded || parsed.panicked {
        None
    } else {
        rewrite_reported(file, lower_ir)
    };
    let rewrite_ns = elapsed_ns(rewrite_start);
    let transformed = rewritten_code.is_some();

    // Runtime helper flags for downstream import-injection, mirroring the
    // the JavaScript pipeline pipeline so caches built against one producer stay valid for the
    // other. sz arrays compose through `szcn` (later-wins per property group),
    // with dynamic elements resolving through `_szPart`; `_szMerge` remains
    // the className+sz merge helper and `_sz` the whole-value runtime
    // fallback.
    let uses_szcn = transformed
        && parsed
            .ir
            .sz_attributes
            .iter()
            .any(|attr| !attr.array_parts.is_empty());
    let uses_sz_part = transformed
        && parsed.ir.sz_attributes.iter().any(|attr| {
            attr.array_parts
                .iter()
                .any(|part| part.dynamic_span.is_some())
        });
    // Vacuously true with no dynamic parts; false as soon as one part could
    // be an object at runtime.
    let sz_part_args_provable = parsed.ir.sz_attributes.iter().all(|attr| {
        attr.array_parts
            .iter()
            .all(|part| part.dynamic_span.is_none() || part.dynamic_provable)
    });
    let uses_merge = transformed
        && parsed.ir.jsx_opening_elements.iter().any(|element| {
            // Per side of a spread: a class name merges only with the `sz`
            // beside it.
            element.sz_sides().any(|(index, class_index)| {
                let Some(class_index) = class_index else {
                    return false;
                };
                let class_attribute = &parsed.ir.class_attributes[class_index];
                let attribute = &parsed.ir.sz_attributes[index];
                // Arrays merge their className through szcn, not _szMerge.
                let runtime_like = (attribute.runtime_fallback || !attribute.ternaries.is_empty())
                    && attribute.array_parts.is_empty();
                let is_static = attribute.array_parts.is_empty();
                runtime_like || (class_attribute.expression_span.is_some() && is_static)
            })
        });
    let uses_runtime = transformed
        && (uses_merge
            || parsed
                .ir
                .sz_attributes
                .iter()
                .any(|attr| attr.runtime_fallback));
    let uses_color_var = transformed
        && parsed.ir.sz_attributes.iter().any(|attr| {
            attr.dynamic_css_vars
                .iter()
                .any(|prop| prop.category == DynamicCssVarCategory::Color)
        });
    let uses_spacing_var = transformed
        && parsed.ir.sz_attributes.iter().any(|attr| {
            attr.dynamic_css_vars
                .iter()
                .any(|prop| prop.category == DynamicCssVarCategory::Spacing)
        });
    let uses_unit_var = transformed
        && parsed.ir.sz_attributes.iter().any(|attr| {
            attr.dynamic_css_vars.iter().any(|prop| {
                matches!(
                    prop.category,
                    DynamicCssVarCategory::Angle | DynamicCssVarCategory::Duration
                )
            })
        });
    let uses_factor_var = transformed
        && parsed.ir.sz_attributes.iter().any(|attr| {
            attr.dynamic_css_vars
                .iter()
                .any(|prop| prop.category == DynamicCssVarCategory::Factor)
        });
    // Array elements carry their conditional on the part, so both homes count.
    let uses_bool_class = transformed
        && parsed.ir.sz_attributes.iter().any(|attr| {
            attr.ternaries
                .iter()
                .chain(
                    attr.array_parts
                        .iter()
                        .filter_map(|part| part.ternary.as_ref()),
                )
                .any(|ternary| ternary.bool_class_key.is_some())
        });

    // A budget-tripped walk produced a PARTIAL IR: whichever classes happen to
    // sit before the cut would flow into the safelist and the rest silently
    // vanish — under Tailwind `source(none)` that is wrong CSS with no signal.
    // Contribute nothing and let the diagnostic above carry the loud skip.
    let (classes, raw_class_names) = if parsed.ast_budget_exceeded {
        (Vec::new(), Vec::new())
    } else {
        (lowered.classes, lowered.raw_class_names)
    };
    let issues = diagnostics.into_issues();

    TransformResult {
        code: rewritten_code.unwrap_or_else(|| file.source.clone()),
        map: None,
        classes,
        raw_class_names,
        merge_groups: Vec::new(),
        single_class_groups: Vec::new(),
        merge_overrides: Vec::new(),
        issues,
        recovery_tokens,
        css_variable_map: merge_variable_maps(
            global_var_aliases.map(|aliases| aliases.variable_map),
            css_var_mangling.map(|mangling| mangling.variable_map),
        ),
        metadata: TransformMetadata {
            transformed,
            uses_runtime,
            uses_merge,
            uses_szcn,
            uses_sz_part,
            sz_part_args_provable,
            uses_szv_pick: parsed.ir.uses_szv_pick,
            uses_szv_pick1: parsed.ir.uses_szv_pick1,
            uses_color_var,
            uses_spacing_var,
            uses_unit_var,
            uses_factor_var,
            uses_bool_class,
            uses_class_mark: false,
            helper_aliases: Vec::new(),
            producer: TransformProducer::Rust,
            ast_budget_exceeded: parsed.ast_budget_exceeded,
            timings: TransformTimings {
                triage_ns,
                parse_ns: parsed.timings.parse_ns,
                scope_ns: parsed.timings.scope_ns,
                ir_ns: parsed.timings.ir_ns,
                lower_ns,
                recovery_ns,
                diagnostics_ns,
                rewrite_ns,
                total_ns: elapsed_ns(total_start),
            },
        },
        parser_path: ParserPath::Static,
    }
}

fn recovery_tokens(file: &TransformFile, ir: &super::SourceIr) -> Vec<RecoveryToken> {
    let mut lines = SourceLines::new(&file.source);
    ir.jsx_opening_elements
        .iter()
        .filter(|element| !element.has_recovery_token_attribute)
        .filter_map(|element| {
            let recovery_index = element.recovery_attribute_index?;
            let recovery = &ir.recovery_attributes[recovery_index];
            let (line, column) = lines.line_column(recovery.attribute_span.start);
            let token =
                generate_inline_recovery_token(&file.filename, line, column, &element.element_name);

            Some(RecoveryToken {
                token,
                mode: recovery.mode,
                component: element.element_name.clone(),
                path: format!("{}:{line}:{column}", file.filename),
            })
        })
        .collect()
}

fn merge_variable_maps(
    first: Option<Vec<super::CssVariableMapEntry>>,
    second: Option<Vec<super::CssVariableMapEntry>>,
) -> Vec<super::CssVariableMapEntry> {
    let mut merged = Vec::new();
    for entry in first
        .into_iter()
        .flatten()
        .chain(second.into_iter().flatten())
    {
        if merged.iter().any(|existing: &super::CssVariableMapEntry| {
            existing.original == entry.original && existing.mangled == entry.mangled
        }) {
            continue;
        }
        merged.push(entry);
    }
    merged
}

fn unsupported_sz_diagnostics(ir: &super::SourceIr) -> Diagnostics {
    ir.unsupported_sz_attributes
        .iter()
        .map(|&(start, reason)| {
            let issue = match reason {
                super::UnsupportedSzIr::NoValue => issue::unsupported_dynamic_sz_no_value(),
                super::UnsupportedSzIr::Nested => issue::unsupported_dynamic_sz_nested(),
            };
            (issue, start)
        })
        .collect()
}

/// The `szs` diagnostics the parser recorded, each at its attribute.
fn szs_diagnostics(ir: &super::SourceIr) -> Diagnostics {
    ir.szs_diagnostics
        .iter()
        .map(|diagnostic| {
            let issue = if diagnostic.host_element {
                issue::szs_slot_map_host_element()
            } else {
                issue::szs_slot_map_unreadable_slot()
            };
            (issue, diagnostic.start)
        })
        .collect()
}

/// Build-log diagnostics for `szr`/`szv` calls whose argument the parser could
/// not read.
fn site_fallback_diagnostics(ir: &super::SourceIr) -> Diagnostics {
    use super::SzFallbackSiteIr;

    ir.site_fallbacks
        .iter()
        .filter_map(|fallback| {
            // An unread `szr` argument or `szv` config never had its classes
            // collected, whatever the expression's kind.
            let site_name = match fallback.site {
                SzFallbackSiteIr::Szr => "szr",
                SzFallbackSiteIr::Szv => "szv",
                SzFallbackSiteIr::Sz => return None,
            };
            Some((
                issue::fallback_missing_css(
                    site_name,
                    Some(fallback_shape(fallback.kind)),
                    Some(&fallback.detail),
                    Some(&fallback.path),
                    None,
                ),
                fallback.offset,
            ))
        })
        .collect()
}

/// The span of an `sz` array element that is an object literal left whole to
/// the runtime. Its own report says why: one runtime value takes the element.
fn object_element_span(part: &super::StaticArrayPartIr) -> Option<super::TextSpan> {
    part.dynamic_span.filter(|_| part.dynamic_object_literal)
}

/// The `shape` arg of a fallback diagnostic: what the build found in place
/// of a readable value.
const fn fallback_shape(kind: super::RuntimeFallbackKindIr) -> &'static str {
    use super::RuntimeFallbackKindIr;
    match kind {
        RuntimeFallbackKindIr::Call | RuntimeFallbackKindIr::MethodCall => "call",
        RuntimeFallbackKindIr::Identifier => "identifier",
        RuntimeFallbackKindIr::Import => "import",
        RuntimeFallbackKindIr::Member => "member",
        RuntimeFallbackKindIr::Other => "other",
        RuntimeFallbackKindIr::SzvFactory => "szv-factory",
        RuntimeFallbackKindIr::LoneSurrogate => "lone-surrogate",
    }
}

/// Build-log diagnostics for variant keys left to the runtime.
///
/// `sz={{ m: 1, hover: x }}`: the build cannot see what `x` holds, so the key
/// goes to `_szPart` and nothing collects its classes — the `sz={s}` failure
/// for one key, at the key.
fn deferred_variant_diagnostics(ir: &super::SourceIr) -> Diagnostics {
    ir.deferred_variant_keys
        .iter()
        .map(|deferred| {
            (
                issue::fallback_missing_css(
                    "sz-variant-key",
                    None,
                    None,
                    None,
                    Some(&deferred.path),
                ),
                deferred.start,
            )
        })
        .collect()
}

/// The finding that stands for a whole `sz` left to the runtime: an object with
/// a spread the build cannot read, or a value whose kind always costs its
/// classes, as the shared matrix says. Any other is reported value by value.
fn attribute_fallback_issue(attr: &super::SzAttributeIr) -> Option<(DiagnosticCode, Args)> {
    use super::generated::sz_fallback_matrix::{sz_site_fallback_misses_css, SzFallbackKind};
    use super::RuntimeFallbackKindIr;

    let diagnostic = attr.runtime_fallback_diagnostic.as_ref()?;
    if attr.runtime_fallback_spread {
        return Some(issue::unresolvable_spread());
    }
    let kind = match diagnostic.kind {
        // A factory is a call here: only the report of a single value names it.
        RuntimeFallbackKindIr::Call
        | RuntimeFallbackKindIr::MethodCall
        | RuntimeFallbackKindIr::SzvFactory => SzFallbackKind::Call,
        RuntimeFallbackKindIr::Identifier => SzFallbackKind::Identifier,
        RuntimeFallbackKindIr::Import => SzFallbackKind::Import,
        RuntimeFallbackKindIr::Member => SzFallbackKind::Member,
        RuntimeFallbackKindIr::Other => SzFallbackKind::Other,
        RuntimeFallbackKindIr::LoneSurrogate => SzFallbackKind::LoneSurrogate,
    };
    sz_site_fallback_misses_css(kind).then(|| {
        issue::fallback_missing_css(
            "sz",
            Some(fallback_shape(diagnostic.kind)),
            Some(&diagnostic.detail),
            Some(&diagnostic.path),
            None,
        )
    })
}

/// The findings for `sz` props left to the runtime: one for each value the
/// build could not read, where it is written, or the one that stands for a
/// stretch of the source and every such value in it.
fn runtime_fallback_diagnostics(ir: &super::SourceIr) -> Diagnostics {
    let holds = |span: &super::TextSpan, value: &super::SiteFallbackIr| {
        (span.start..span.end).contains(&value.offset)
    };
    let mut out = Diagnostics::default();
    let mut unread: Vec<&super::SiteFallbackIr> = ir
        .site_fallbacks
        .iter()
        .filter(|fallback| fallback.site == super::SzFallbackSiteIr::Sz)
        .collect();
    unread.retain(|value| {
        !ir.deferred_variant_keys
            .iter()
            .any(|key| holds(&key.value_span, value))
    });
    for attr in &ir.sz_attributes {
        if let Some(issue) = attribute_fallback_issue(attr) {
            out.push_issue(issue, attr.value_span.start);
            unread.retain(|value| !holds(&attr.value_span, value));
        }
        for element in attr.array_parts.iter().filter_map(object_element_span) {
            let before = unread.len();
            unread.retain(|value| !holds(&element, value));
            if unread.len() < before {
                out.push_issue(
                    issue::fallback_nudge("sz-array-element", None, None, None),
                    element.start,
                );
            }
        }
    }
    for value in unread {
        out.push_issue(
            issue::fallback_nudge(
                "sz",
                Some(fallback_shape(value.kind)),
                Some(&value.detail),
                Some(&value.path),
            ),
            value.offset,
        );
    }
    out
}

/// Warn when generated style custom properties share an element with a prop
/// spread that may also provide `style`. The explicit generated attribute wins
/// in JSX source order, so the spread style can otherwise disappear silently.
fn style_spread_collision_diagnostics(ir: &super::SourceIr) -> Diagnostics {
    ir.jsx_opening_elements
        .iter()
        .filter(|element| element.has_spread_attribute)
        .filter(|element| element.safe_style_spread.is_none())
        .filter(|element| {
            !element.hoisted_dynamic_css_vars.is_empty()
                || element.sz_attribute_indices.iter().any(|index| {
                    ir.sz_attributes[*index]
                        .dynamic_css_vars
                        .iter()
                        .any(|property| !property.hoisted)
                })
        })
        .map(|element| (issue::style_override(), element.opening_span.start))
        .collect()
}

/// Matches the removed JavaScript lanes' `/^\d+(?:\.\d+)?$/` — a bare integer or decimal, the
/// shape of an array index or a spread's numeric key that reached `sz`.
fn is_numeric_key(key: &str) -> bool {
    let (int, frac) = key
        .split_once('.')
        .map_or((key, None), |(i, f)| (i, Some(f)));
    !int.is_empty()
        && int.bytes().all(|b| b.is_ascii_digit())
        && frac.is_none_or(|f| !f.is_empty() && f.bytes().all(|b| b.is_ascii_digit()))
}

/// Report every property whose runtime value had no Tailwind var form, and
/// every option that sets nothing on a key that has one.
///
/// Kept apart from the unknown/removed pass because the advice is different:
/// the key is right, the value shape is not, and the way out is to name the
/// values rather than to fix a typo. Production, not dev-only — a dropped
/// class is the csszyx→Tailwind→CSS contract failing, which is the bar this
/// project warns at in every build.
fn var_hostile_diagnostics(ir: &super::SourceIr) -> Diagnostics {
    let mut out = Diagnostics::default();
    for attribute in &ir.sz_attributes {
        for dropped in &attribute.dropped_dynamic_keys {
            let key = &dropped.key;
            let report = match dropped.reason {
                DroppedKeyReason::NoVarForm => issue::runtime_value_no_utility(key),
                DroppedKeyReason::UnreadObject => issue::runtime_value_unread_object(key),
                DroppedKeyReason::UnfollowedOption => issue::runtime_value_unfollowed_option(key),
                DroppedKeyReason::RemovedKey
                | DroppedKeyReason::RemovedSugar
                | DroppedKeyReason::OwnClass => continue,
            };
            out.push_issue(report, dropped.span.start);
        }
    }
    out
}

/// Recover diagnostic input without feeding pre-lowered objects back into
/// emission: the objects a conditional, a chain or an array element resolved,
/// grouped by the `sz` attribute they belong to.
///
/// Borrowed, not merged. These objects exist for the key and value families
/// alone, and those read one property at a time, so the findings are the same
/// whether the families run over one merged object or over each object in turn.
/// Merging meant deep-cloning every property — a second copy of what the parser
/// already kept — and measured 8% of the per-file transform on conditional-heavy
/// sources. What the merge really did was drop a repeat: a property written
/// beside a spread is resolved into every branch it reaches, so it arrives once
/// per branch. `retain_first` drops that repeat from the findings
/// instead, where an offset already names the source occurrence.
fn resolved_branch_object_groups(ir: &super::SourceIr) -> Vec<Vec<&super::StaticSzObject>> {
    ir.sz_attributes
        .iter()
        .map(|attr| {
            attr.ternaries
                .iter()
                .flat_map(|ternary| &ternary.resolved_objects)
                .chain(attr.array_parts.iter().flat_map(|part| {
                    part.resolved_objects.iter().chain(
                        part.ternary
                            .iter()
                            .flat_map(|ternary| &ternary.resolved_objects),
                    )
                }))
                .collect()
        })
        .collect()
}

/// The findings reported so far: the family, the place, and the key with its
/// value.
type Occurrences = std::collections::HashSet<(u8, u32, String)>;

/// Drop findings an attribute's branches have already reported.
///
/// Two properties on one line stay two findings, while one property reached
/// through two branches is one. The key and the value count beside the place:
/// the options of a choice stand at one place, and so does every key of an
/// imported object. The family tag keeps the families independent — a property
/// can be both an unknown key and a dead enum value, and each is reported on
/// its own terms.
fn retain_first<T>(
    findings: &mut Vec<T>,
    family: u8,
    seen: &mut Occurrences,
    name: impl Fn(&T) -> (u32, String),
) {
    findings.retain(|finding| {
        let (place, name) = name(finding);
        seen.insert((family, place, name))
    });
}

/// A spacing value Tailwind's scale has no step for.
fn push_dead_spacing_step_diagnostics(found: &[(String, f64, u32)], out: &mut Diagnostics) {
    for (key, value, offset) in found {
        out.push_issue(
            issue::off_scale_value_step(key, &value.to_string(), None),
            *offset,
        );
    }
}

/// A fraction on a spacing key with no fraction utilities (`p: '1/2'`), with
/// the percent to write instead.
fn push_spacing_fraction_diagnostics(found: &[(String, String, u32)], out: &mut Diagnostics) {
    for (key, value, offset) in found {
        let percent = super::lower::fraction_percent(value);
        out.push_issue(
            issue::off_scale_value_fraction(key, value, Some(&percent)),
            *offset,
        );
    }
}

/// A border style set on one side, which Tailwind cannot express.
fn push_border_side_style_diagnostics(found: &[(String, String, u32)], out: &mut Diagnostics) {
    for (key, value, offset) in found {
        out.push_issue(issue::per_side_border_style(key, value), *offset);
    }
}

/// An object given to a key that names a property rather than a variant.
fn push_property_object_diagnostics(found: &[(String, Vec<String>, u32)], out: &mut Diagnostics) {
    for (key, nested_keys, offset) in found {
        out.push_issue(issue::property_object(key, nested_keys.clone()), *offset);
    }
}

/// A `has` argument Tailwind cannot test inside `:has()`, or a state nested
/// under an element argument.
fn push_has_argument_diagnostics(
    found: &[super::lower::HasArgumentFinding],
    out: &mut Diagnostics,
) {
    use super::lower::HasScope;
    for finding in found {
        let argument = finding.argument.as_str();
        let reported = match (&finding.state, finding.scope) {
            (None, HasScope::Has) => issue::has_argument_variant_has(argument),
            (None, HasScope::Group) => issue::has_argument_variant_group(argument),
            (None, HasScope::Peer) => issue::has_argument_variant_peer(argument),
            (None, HasScope::Not) => issue::has_argument_variant_not(argument),
            (Some(state), HasScope::Has) => {
                issue::has_nested_state_has(argument, state, finding.under)
            }
            (Some(state), HasScope::Group) => {
                issue::has_nested_state_group(argument, state, finding.under)
            }
            (Some(state), HasScope::Peer) => {
                issue::has_nested_state_peer(argument, state, finding.under)
            }
            (Some(state), HasScope::Not) => {
                issue::has_nested_state_not(argument, state, finding.under)
            }
        };
        out.push_issue(reported, finding.at);
    }
}

/// A field a mask layer does not take.
fn push_mask_member_diagnostics(
    found: &[(String, String, Vec<String>, u32)],
    out: &mut Diagnostics,
) {
    for (owner, member, allowed_members, offset) in found {
        out.push_issue(
            issue::unknown_field(owner, member, allowed_members.clone()),
            *offset,
        );
    }
}

/// Buffers the families refill per group, so a file with many objects allocates
/// them once rather than once per object.
#[derive(Default)]
struct KeyValueFindings {
    unknown: Vec<(String, u32)>,
    dead_steps: Vec<(String, f64, u32)>,
    spacing_fractions: Vec<(String, String, u32)>,
    removed_sugar: Vec<(String, &'static str, &'static str, u32)>,
    border_side_styles: Vec<(String, String, u32)>,
    property_objects: Vec<(String, Vec<String>, u32)>,
    unknown_variants: Vec<(String, u32)>,
    dead_enums: Vec<(String, String, u32)>,
    slash_opacities: Vec<super::lower::SlashOpacityString>,
    color_slash_opacities: Vec<super::lower::ColorSlashOpacity>,
    invalid_opacities: Vec<super::lower::InvalidOpacity>,
    bracketed_values: Vec<super::lower::BracketedValue>,
    underscore_values: Vec<super::lower::UnderscoreValue>,
    mask_members: Vec<(String, String, Vec<String>, u32)>,
    moved_values: Vec<super::lower::MovedValue>,
    mask_layers: Vec<(String, &'static str, u32)>,
    globals_before_groups: Vec<super::lower::GlobalBeforeGroup>,
    runtime_aliases: Vec<(String, u32)>,
    has_arguments: Vec<super::lower::HasArgumentFinding>,
}

impl KeyValueFindings {
    /// Drop what `seen` holds, family by family, and remember the rest.
    fn drop_reported(&mut self, seen: &mut Occurrences) {
        retain_first(&mut self.unknown, 0, seen, |(key, .., at)| {
            (*at, key.clone())
        });
        retain_first(&mut self.dead_steps, 1, seen, |(key, value, at)| {
            (*at, format!("{key}{value}"))
        });
        retain_first(&mut self.removed_sugar, 3, seen, |(key, value, .., at)| {
            (*at, [key.as_str(), value].concat())
        });
        retain_first(
            &mut self.border_side_styles,
            4,
            seen,
            |(key, value, .., at)| (*at, [key.as_str(), value].concat()),
        );
        retain_first(&mut self.property_objects, 5, seen, |(key, .., at)| {
            (*at, key.clone())
        });
        retain_first(&mut self.unknown_variants, 6, seen, |(key, .., at)| {
            (*at, key.clone())
        });
        retain_first(&mut self.dead_enums, 7, seen, |(key, value, .., at)| {
            (*at, [key.as_str(), value].concat())
        });
        retain_first(&mut self.mask_members, 8, seen, |(key, value, .., at)| {
            (*at, [key.as_str(), value].concat())
        });
        retain_first(&mut self.moved_values, 9, seen, |(key, value, .., at)| {
            (*at, [key.as_str(), value].concat())
        });
        retain_first(
            &mut self.globals_before_groups,
            10,
            seen,
            |(key, value, _, group, at)| (*at, [key.as_str(), value, group].concat()),
        );
        retain_first(
            &mut self.slash_opacities,
            11,
            seen,
            |(key, _, value, .., at)| (*at, [key.as_str(), value].concat()),
        );
        retain_first(&mut self.mask_layers, 12, seen, |(key, value, .., at)| {
            (*at, [key.as_str(), value].concat())
        });
        retain_first(
            &mut self.color_slash_opacities,
            13,
            seen,
            |(key, _, value, .., at)| (*at, [key.as_str(), value].concat()),
        );
        retain_first(
            &mut self.invalid_opacities,
            14,
            seen,
            |(key, value, .., at)| (*at, [key.as_str(), value].concat()),
        );
        retain_first(&mut self.bracketed_values, 15, seen, |found| {
            (found.at, [found.key.as_str(), &found.value].concat())
        });
        retain_first(&mut self.underscore_values, 16, seen, |found| {
            (found.at, [found.key.as_str(), &found.value].concat())
        });
        retain_first(
            &mut self.spacing_fractions,
            17,
            seen,
            |(key, value, .., at)| (*at, [key.as_str(), value].concat()),
        );
        retain_first(&mut self.has_arguments, 18, seen, |found| {
            (found.at, found.argument.clone())
        });
    }

    /// Empty every family before a group refills them.
    fn clear(&mut self) {
        self.unknown.clear();
        self.dead_steps.clear();
        self.spacing_fractions.clear();
        self.removed_sugar.clear();
        self.border_side_styles.clear();
        self.property_objects.clear();
        self.unknown_variants.clear();
        self.dead_enums.clear();
        self.slash_opacities.clear();
        self.color_slash_opacities.clear();
        self.invalid_opacities.clear();
        self.bracketed_values.clear();
        self.underscore_values.clear();
        self.mask_members.clear();
        self.moved_values.clear();
        self.mask_layers.clear();
        self.globals_before_groups.clear();
        self.runtime_aliases.clear();
        self.has_arguments.clear();
    }

    /// Whether any family holds a finding a reader is told about. Facts for
    /// the build's oracle (`underscore_values`) are not findings, and nor is
    /// a bracketed value's own record, which restates the value it wraps.
    const fn has_findings(&self) -> bool {
        !(self.unknown.is_empty()
            && self.dead_steps.is_empty()
            && self.spacing_fractions.is_empty()
            && self.removed_sugar.is_empty()
            && self.border_side_styles.is_empty()
            && self.property_objects.is_empty()
            && self.unknown_variants.is_empty()
            && self.dead_enums.is_empty()
            && self.slash_opacities.is_empty()
            && self.color_slash_opacities.is_empty()
            && self.invalid_opacities.is_empty()
            && self.mask_members.is_empty()
            && self.moved_values.is_empty()
            && self.mask_layers.is_empty()
            && self.globals_before_groups.is_empty()
            && self.has_arguments.is_empty())
    }

    /// Refill every family from one group of objects, a bracketed value
    /// reported as the value it stands for wherever that value says something
    /// (ADR 0037 §2): the group is collected again with each such property
    /// written as that value, so its findings land in source order in every
    /// family, and a family added later needs nothing here. The facts for the
    /// build's oracle are the ones of the objects as written.
    ///
    /// `n` is the properties of the group: one pass, plus one per level of
    /// brackets a value is reported through, each shorter by a pair, so a
    /// group with none costs the single pass.
    ///
    /// A slice rather than an iterator: every caller shares one copy of this
    /// recursive function, which an iterator type per caller multiplied.
    fn collect_group(&mut self, objects: &[&super::StaticSzObject]) {
        self.clear();
        for object in objects {
            self.collect(object);
        }
        let swaps = self.bracket_swaps();
        if swaps.is_empty() {
            return;
        }
        let written = std::mem::take(&mut self.underscore_values);
        let swapped: Vec<super::StaticSzObject> = objects
            .iter()
            .map(|object| swap_bracketed(object, &swaps))
            .collect();
        self.collect_group(&swapped.iter().collect::<Vec<_>>());
        self.underscore_values = written;
    }

    /// [`Self::collect_group`] over the objects as their findings read them:
    /// a shadow's `{ size, op }` is reported as its size on the key would be.
    /// Its underscore fact is the size's too: `_` reads alike in `shadow-[…]`
    /// and in the `shadow-[…]/50` the object writes. An object that holds no
    /// size is read as written, uncopied.
    fn collect_viewed(&mut self, objects: &[&super::StaticSzObject]) {
        let viewed: Vec<Option<super::StaticSzObject>> = objects
            .iter()
            .map(|object| super::lower::sizes_as_values(object))
            .collect();
        let read: Vec<&super::StaticSzObject> = objects
            .iter()
            .zip(&viewed)
            .map(|(object, view)| view.as_ref().unwrap_or(object))
            .collect();
        self.collect_group(&read);
    }

    /// Each bracketed value to report as the value it stands for: one that
    /// writes nothing, always, so it says what that value says or nothing,
    /// and one whose class the key writes anyway, when that value is reported.
    fn bracket_swaps(&self) -> Vec<BracketSwap> {
        let mut swaps = Vec::new();
        for found in &self.bracketed_values {
            let Some(property) = &found.stands_for else {
                continue;
            };
            let reported = found.form == super::lower::BracketedForm::Unwrap || {
                let single = super::StaticSzObject {
                    properties: vec![property.clone()],
                };
                let mut trial = Self::default();
                trial.collect_group(&[&single]);
                trial.has_findings()
            };
            if reported {
                swaps.push((found.at, found.value.clone(), property.clone()));
            }
        }
        swaps
    }

    /// Refill every family from one static object of the group.
    fn collect(&mut self, object: &super::StaticSzObject) {
        collect_unknown_sz_keys(object, &mut self.unknown);
        super::lower::collect_dead_spacing_steps(object, &mut self.dead_steps);
        super::lower::collect_spacing_fractions(object, &mut self.spacing_fractions);
        super::lower::collect_removed_boolean_sugar(object, &mut self.removed_sugar);
        super::lower::collect_border_side_styles(object, &mut self.border_side_styles);
        super::lower::collect_property_object_values(object, &mut self.property_objects);
        super::lower::collect_owned_key_variant_objects(object, &mut self.unknown_variants);
        super::lower::collect_dead_enum_values(object, &mut self.dead_enums);
        super::lower::collect_slash_opacity_strings(object, &mut self.slash_opacities);
        super::lower::collect_color_slash_opacities(object, &mut self.color_slash_opacities);
        super::lower::collect_invalid_opacities(object, &mut self.invalid_opacities);
        super::lower::collect_bracketed_values(object, &mut self.bracketed_values);
        super::lower::collect_underscore_values(object, &mut self.underscore_values);
        super::lower::collect_moved_values(object, &mut self.moved_values);
        super::lower::collect_mask_layer_values(object, &mut self.mask_layers);
        super::lower::collect_globals_before_groups(object, &mut self.globals_before_groups);
        super::lower::collect_has_arguments(object, &mut self.has_arguments);
        super::lower::collect_unknown_mask_slot_members(object, &mut self.mask_members);
        super::lower::collect_unknown_color_object_members(object, &mut self.mask_members);
    }
}

/// A bracketed value reported as the value it stands for: where it is
/// written, the value as written, and the property it stands for.
type BracketSwap = (u32, String, super::StaticSzProperty);

/// One object with each property a swap names written as the value it stands
/// for, at any depth. A property is named by where it is written and its
/// value, so the copies of one property a spread resolved into several
/// branches all change, and nothing else can: a swap names a property
/// `collect_bracketed_values` found, and no other property shares its place.
fn swap_bracketed(object: &super::StaticSzObject, swaps: &[BracketSwap]) -> super::StaticSzObject {
    let properties = object
        .properties
        .iter()
        .map(|property| match &property.value {
            super::StaticSzValue::String(value) => swaps
                .iter()
                .find(|(at, written, _)| *at == property.span.start && written == value)
                .map_or_else(|| property.clone(), |(.., stands_for)| stands_for.clone()),
            super::StaticSzValue::Object(nested) => super::StaticSzProperty {
                key: property.key.clone(),
                span: property.span,
                value: super::StaticSzValue::Object(swap_bracketed(nested, swaps)),
            },
            super::StaticSzValue::Number(_) | super::StaticSzValue::Boolean(_) => property.clone(),
        })
        .collect();
    super::StaticSzObject { properties }
}

/// Run every key and value family over one group of static objects, reporting
/// each finding once per source occurrence.
///
/// A group is one `sz` prop, one catalog object, or the objects one attribute's
/// conditionals resolved. Findings accumulate across the group and are reported
/// family by family, so a group of several objects reads the same as the single
/// merged object this used to build.
///
/// `seen` drops a source occurrence met before. A property written beside a
/// spread is resolved into every branch it reaches, and a catalog object is
/// read once more as it was before a conditional spread, so each arrives once
/// per object.
fn push_group_key_value_diagnostics(
    out: &mut Diagnostics,
    objects: &[&super::StaticSzObject],
    dropped_dynamic_keys: &[super::DroppedSzKeyIr],
    seen: &mut Occurrences,
    found: &mut KeyValueFindings,
) {
    found.collect_viewed(objects);
    found.drop_reported(seen);
    // Only the removed-key drops belong in this pass. A key dropped for having
    // no var form is still a supported key, and reporting it as unknown would
    // send the author looking for a typo.
    for dropped in dropped_dynamic_keys
        .iter()
        .filter(|dropped| dropped.reason == DroppedKeyReason::RemovedKey)
    {
        push_dropped_removed_key(dropped, found);
    }
    found.removed_sugar.extend(
        dropped_dynamic_keys
            .iter()
            .filter(|dropped| dropped.reason == DroppedKeyReason::RemovedSugar)
            .filter_map(|dropped| {
                super::generated::tables::removed_boolean_sugar_replacement(&dropped.key).map(
                    |(canonical, value)| {
                        (dropped.key.clone(), canonical, value, dropped.span.start)
                    },
                )
            }),
    );
    push_unknown_key_diagnostics(&found.unknown, out);
    push_dead_spacing_step_diagnostics(&found.dead_steps, out);
    push_spacing_fraction_diagnostics(&found.spacing_fractions, out);
    push_removed_sugar_diagnostics(&found.removed_sugar, out);
    push_border_side_style_diagnostics(&found.border_side_styles, out);
    push_property_object_diagnostics(&found.property_objects, out);
    push_has_argument_diagnostics(&found.has_arguments, out);
    push_owned_key_variant_diagnostics(&found.unknown_variants, out);
    push_dead_enum_diagnostics(&found.dead_enums, out);
    push_slash_opacity_diagnostics(&found.slash_opacities, out);
    push_color_slash_opacity_diagnostics(&found.color_slash_opacities, out);
    for (key, text, finding, offset) in &found.invalid_opacities {
        let issue = match finding {
            super::lower::OpacityFinding::Range => issue::opacity_value_range(key, text, None),
            super::lower::OpacityFinding::Fraction(percent) => {
                issue::opacity_value_fraction(key, text, Some(percent))
            }
            super::lower::OpacityFinding::VariableShadow => {
                issue::variable_shadow_opacity(key, text)
            }
        };
        out.push_issue(issue, *offset);
    }
    for found in &found.bracketed_values {
        let issue = match found.form {
            super::lower::BracketedForm::Redundant => {
                issue::redundant_bracket(&found.key, &found.value, &found.inner)
            }
            super::lower::BracketedForm::Unwrap => {
                issue::bracketed_value_unwrap(&found.key, &found.value, &found.inner)
            }
            super::lower::BracketedForm::Escape => {
                issue::bracketed_value_escape(&found.key, &found.value, &found.inner)
            }
            super::lower::BracketedForm::TypeHint => {
                issue::bracketed_value_type_hint(&found.key, &found.value, &found.inner)
            }
        };
        out.push_issue(issue, found.at);
    }
    // A fact for the check that asks the project's Tailwind; the build does
    // not print it as it stands.
    for found in &found.underscore_values {
        let issue = issue::underscore_space(
            &found.key,
            Some(&found.value),
            &found.class_name,
            None,
            None,
            None,
        );
        out.push_issue(issue, found.at);
    }
    push_mask_member_diagnostics(&found.mask_members, out);
    push_moved_value_diagnostics(&found.moved_values, out);
    push_mask_layer_diagnostics(&found.mask_layers, out);
    push_global_before_group_diagnostics(&found.globals_before_groups, out);
    push_runtime_alias_diagnostics(&found.runtime_aliases, out);
}

/// Sort one removed key with a runtime value into the family that reports it.
///
/// An alias of a stand-alone keyword key (`touchAction` for `touch`) cannot be
/// pointed at its canonical key when some of its values moved to group keys:
/// each literal branch that moved is named as a moved value, a runtime branch
/// gets the message that names both sides, and only an alias whose every
/// literal stands alone keeps the canonical-key report.
fn push_dropped_removed_key(dropped: &super::DroppedSzKeyIr, found: &mut KeyValueFindings) {
    let offset = dropped.span.start;
    let mut moved = false;
    for literal in &dropped.literals {
        if super::lower::moved_value(&dropped.key, literal).is_some() {
            found
                .moved_values
                .push((dropped.key.clone(), literal.clone(), offset));
            moved = true;
        }
    }
    if dropped.opaque {
        found.runtime_aliases.push((dropped.key.clone(), offset));
    } else if !moved {
        found.unknown.push((dropped.key.clone(), offset));
    }
}

/// An alias of a stand-alone keyword key holding a runtime value: some of its
/// values stand alone and some moved to group keys, so the report names both.
fn push_runtime_alias_diagnostics(found: &[(String, u32)], out: &mut Diagnostics) {
    for (key, offset) in found {
        // The parser read the branches only for such an alias, so the lookup
        // answers.
        let canonical = super::generated::tables::key_suggestion(key).unwrap_or_default();
        out.push_issue(
            issue::removed_key_runtime_alias(key, Some(canonical)),
            *offset,
        );
    }
}

/// A stand-alone key a group key written after it replaces.
fn push_global_before_group_diagnostics(
    found: &[super::lower::GlobalBeforeGroup],
    out: &mut Diagnostics,
) {
    for (global, value, value_type, group, offset) in found {
        out.push_issue(
            issue::global_before_group(global, value, value_type, group),
            *offset,
        );
    }
}

/// A closed-key value that moved onto its group's own key.
fn push_moved_value_diagnostics(found: &[super::lower::MovedValue], out: &mut Diagnostics) {
    for (key, value, offset) in found {
        out.push_issue(issue::moved_value_value(key, value, None), *offset);
    }
}

/// A `mask` value naming a gradient layer, which moved to its own key.
fn push_mask_layer_diagnostics(found: &[(String, &'static str, u32)], out: &mut Diagnostics) {
    for (value, key, offset) in found {
        out.push_issue(
            issue::moved_value_mask_layer("mask", value, Some(key)),
            *offset,
        );
    }
}

fn unknown_property_diagnostics(ir: &super::SourceIr) -> Diagnostics {
    let mut out = Diagnostics::default();
    let mut found = KeyValueFindings::default();
    // sz props first, then the catalog objects (szv leaves + static szr
    // arguments) through the SAME unknown/numeric emission — a typo inside a
    // catalog must be as findable by `csszyx check` as one on an element.
    // A property can be in several of these objects (a constant two elements
    // read, a catalog object and its states), so they share what is reported.
    let mut reported = std::collections::HashSet::new();
    let attribute_objects = ir
        .sz_attributes
        .iter()
        .map(|attr| (&attr.object, attr.dropped_dynamic_keys.as_slice()));
    let catalog_objects = ir
        .catalog_sz_objects
        .iter()
        .chain(&ir.omitted_sz_objects)
        .map(|object| (object, &[][..]));
    for (object, dropped_dynamic_keys) in attribute_objects.chain(catalog_objects) {
        push_group_key_value_diagnostics(
            &mut out,
            &[object],
            dropped_dynamic_keys,
            &mut reported,
            &mut found,
        );
    }
    // Then the objects the conditionals resolved, one group per attribute, so a
    // property that reached several branches is reported once and two properties
    // on one line stay two.
    for group in resolved_branch_object_groups(ir) {
        if group.is_empty() {
            continue;
        }
        push_group_key_value_diagnostics(
            &mut out,
            &group,
            &[],
            &mut std::collections::HashSet::new(),
            &mut found,
        );
    }
    out.extend(dynamic_group_conflict_diagnostics(ir));
    out.extend(class_name_precedence_advisories(ir));
    out.extend(duplicate_sz_diagnostics(ir));
    out.extend(spread_split_class_diagnostics(ir));
    out
}

/// A family key with a runtime value beside the other side of its family.
///
/// The object's order settles a stand-alone keyword and its groups only when
/// both values are static. A runtime value lowers to a conditional class next
/// to the other side's class, so both can ship and Tailwind's stylesheet order
/// decides, which puts the stand-alone class last whatever the object says.
/// Layers in an sz array merge by their order at runtime, so that is the fix.
fn dynamic_group_conflict_diagnostics(ir: &super::SourceIr) -> Diagnostics {
    // An sz array element's object is one object; its layers are not, since
    // szcn keeps their order.
    let in_array_elements = ir
        .sz_attributes
        .iter()
        .flat_map(|attribute| &attribute.array_parts)
        .flat_map(|part| &part.group_conflicts);
    ir.dynamic_group_conflicts
        .iter()
        .chain(in_array_elements)
        .map(|conflict| {
            let issue = if conflict.key_first {
                issue::runtime_family_conflict_key_first(&conflict.key, &conflict.other)
            } else {
                issue::runtime_family_conflict_other_first(&conflict.key, &conflict.other)
            };
            (issue, conflict.span.start)
        })
        .collect()
}

/// Class names and `sz` written on more than one side of a spread.
///
/// Each side merges on its own and keeps its place, and the platform decides
/// between them as it does between any attributes: in React, Preact, Solid
/// and Qwik the last one replaces the others and what the spreads set. So the
/// earlier sides never apply, which is output lost in any build, not advice.
fn spread_split_class_diagnostics(ir: &super::SourceIr) -> Diagnostics {
    ir.spread_split_classes
        .iter()
        .map(|split| {
            let issue = issue::spread_split_class(
                &split.element_name,
                split.classes.clone(),
                split.sz_count as u64,
                split.sz_at as u64,
                split.spread.as_deref(),
                split.parts.clone(),
            );
            (issue, split.span.start)
        })
        .collect()
}

/// Advice for an element that carried more than one `sz` attribute.
///
/// The parser has already merged them as one array, so nothing is lost and
/// the build goes on. The note exists because the shape is one lint rejects,
/// and the order the merge used is worth writing down where it is read.
fn duplicate_sz_diagnostics(ir: &super::SourceIr) -> Diagnostics {
    ir.duplicate_sz_attributes
        .iter()
        .map(|duplicate| {
            (
                issue::duplicate_sz(&duplicate.element_name, duplicate.count as u64),
                duplicate.span.start,
            )
        })
        .collect()
}

/// Report each removed boolean-sugar alias found in one sz object.
///
/// The build lane is the ONLY one that sees a statically extracted prop: the
/// runtime warning for these keys never fires for source this pass compiled,
/// so silence here meant a style vanished with nothing to search for. Names the
/// canonical spelling and the codemod.
fn push_removed_sugar_diagnostics(
    found: &[(String, &'static str, &'static str, u32)],
    out: &mut Diagnostics,
) {
    // The collector proved the replacement exists by finding it, so there is
    // no lookup here that could fail and no branch that cannot run.
    for (key, canonical, value, offset) in found {
        let replaced = super::generated::tables::is_replaced_key(key);
        let replacement = format!("{canonical}: '{value}'");
        let issue = if replaced {
            issue::removed_key_sugar_replaced(key, Some(&replacement))
        } else {
            issue::removed_key_sugar(key, Some(&replacement))
        };
        out.push_issue(issue, *offset);
    }
}

/// Report one unknown, removed, aliased, or numeric sz key.
///
/// Four findings for one collector, because the remedy differs: a removed key
/// has a replacement, an alias (or a split shorthand) has the spelling to
/// write, a numeric key means an
/// array or spread leaked in, and anything else may still target a project's
/// own `@utility`.
fn push_unknown_key_diagnostics(found: &[(String, u32)], out: &mut Diagnostics) {
    for (key, offset) in found {
        if super::generated::tables::key_migration_note(key).is_some() {
            out.push_issue(issue::removed_key_removed(key, None), *offset);
        } else if let Some(suggestion) = super::generated::tables::key_suggestion(key)
            .filter(|_| super::generated::tables::is_replaced_key(key))
        {
            // A flag that joined a group under a new name: worded as the other
            // replaced keys are. Mirrors the TypeScript core's replaced-key warning.
            let replacement = format!("{suggestion}: true");
            out.push_issue(
                issue::removed_key_replaced(key, Some(&replacement)),
                *offset,
            );
        } else if super::generated::tables::key_suggestion(key).is_some() {
            out.push_issue(issue::canonical_key_alias(key), *offset);
        } else if let Some(form) = super::generated::tables::split_shorthand_form(key) {
            // A shorthand csszyx writes as two keys has no one canonical key:
            // its form's help names both.
            let issue = if form == "font" {
                issue::canonical_key_font(key)
            } else {
                issue::canonical_key_scrollbar_color(key)
            };
            out.push_issue(issue, *offset);
        } else if is_numeric_key(key) {
            out.push_issue(issue::numeric_key(key), *offset);
        } else {
            // Deliberately NOT "this will be ignored": the key is lowered as a
            // literal class exactly like a known one, so the old text sent
            // people looking for a missing class instead of a dead one.
            out.push_issue(issue::unknown_key(key, None), *offset);
        }
    }
}

/// Report a csszyx-owned key that carries an object and so becomes a prefix.
fn push_owned_key_variant_diagnostics(found: &[(String, u32)], out: &mut Diagnostics) {
    for (key, offset) in found {
        out.push_issue(issue::non_variant_object(key), *offset);
    }
}

/// Report a closed-enum key carrying a value CSS does not define for it.
///
/// The legal set is named in full, like the mask-slot diagnostic: the author has to pick a
/// replacement, and the alternative is a second trip to the docs. A value with no class that
/// no closed set holds (a CSS longhand on an alignment key, a font mode Tailwind does not
/// model) is named in the form the runtime lane names it.
fn push_dead_enum_diagnostics(found: &[(String, String, u32)], out: &mut Diagnostics) {
    use super::lower::UnclassedValue;
    for (key, value, offset) in found {
        // A key that takes only a boolean: the value is as written.
        if super::generated::tables::is_flag_only(key) {
            out.push_issue(
                issue::closed_enum_value_flag(key, value, None, None, None),
                *offset,
            );
            continue;
        }
        if let Some(unclassed) = super::lower::unclassed_value(key, value) {
            let issue = match unclassed {
                UnclassedValue::CssValue(short) => {
                    issue::closed_enum_value_css_value(key, value, Some(short), None, None)
                }
                UnclassedValue::FontStyle => {
                    issue::closed_enum_value_font_style(key, value, None, None, None)
                }
                UnclassedValue::FontSmoothing => {
                    issue::closed_enum_value_font_smoothing(key, value, None, None, None)
                }
            };
            out.push_issue(issue, *offset);
            continue;
        }
        let bare = super::lower::bare_closed_enum_class(key, value);
        if let Some((group_key, group_value)) = super::lower::sibling_group_of(key, &bare) {
            let issue = issue::closed_enum_value_sibling_group(
                key,
                value,
                None,
                Some(group_key),
                Some(group_value),
            );
            out.push_issue(issue, *offset);
            continue;
        }
        out.push_issue(
            issue::closed_enum_value_dead(key, value, None, None, None),
            *offset,
        );
    }
}

/// Report a colour key whose string carries a slash opacity; the class is
/// written as given. `op` is the opacity as the object form takes it.
fn push_slash_opacity_diagnostics(
    found: &[super::lower::SlashOpacityString],
    out: &mut Diagnostics,
) {
    for (key, member, color, opacity, important, offset) in found {
        let op = super::lower::op_literal(opacity);
        let important = important.then_some("!");
        // A colour on a shadow key belongs to its colour key: `shadow` is
        // the size and its alpha.
        let shadow_colour =
            *member == "color" && super::lower::SHADOW_SIZE_KEYS.contains(&key.as_str());
        let owner = format!("{key}Color");
        out.push_issue(
            if shadow_colour {
                issue::slash_opacity_string_colour_key(
                    key,
                    member,
                    Some(&owner),
                    color,
                    opacity,
                    &op,
                    important,
                )
            } else {
                issue::slash_opacity_string_same_key(
                    key, member, None, color, opacity, &op, important,
                )
            },
            *offset,
        );
    }
}

/// A colour object whose `color` carries a slash opacity: `color` is written
/// as given, and the finding points at `op`, the one spelling.
fn push_color_slash_opacity_diagnostics(
    found: &[super::lower::ColorSlashOpacity],
    out: &mut Diagnostics,
) {
    for (key, member, color, op, offset) in found {
        let (unmarked, important) = color
            .strip_suffix('!')
            .map_or((color.as_str(), ""), |color| (color, "!"));
        // The collector found a slash, so the split cannot miss.
        let (base, opacity) = super::lower::slash_opacity_split(unmarked).unwrap_or_default();
        let important_mark = (!important.is_empty()).then_some("!");
        let issue = op.as_deref().map_or_else(
            || {
                let op = super::lower::op_literal(opacity);
                issue::color_slash_opacity_op_absent(
                    key,
                    member,
                    base,
                    opacity,
                    important_mark,
                    &op,
                )
            },
            |op| {
                issue::color_slash_opacity_op_given(key, member, base, opacity, important_mark, op)
            },
        );
        out.push_issue(issue, *offset);
    }
}

/// Advisory for an element carrying both `sz` and a non-literal `className`.
///
/// The fusion is always `_szMerge(className, sz)` — sz last, so sz wins per
/// conflicting utility, and JSX attribute order does not change that. For a
/// wrapper forwarding a consumer's `className` the effect inverts what the
/// author expects: a consumer's `sz` demotes to `className` at the call site,
/// and the wrapper's own defaults then delete it. Nothing else reports it —
/// the class is safelisted, the CSS ships, the types are fine.
///
/// Reports the SHAPE, not a proven conflict: `props.className` is a runtime
/// value, so whether the two collide is unknowable here. That is why it is
/// advisory. What makes reporting a shape fair is that the rewrite is strictly
/// better — the array states the precedence, safelists identically, and lowers
/// through one memoised `szcn` rather than an un-memoised `_szMerge` wrapping
/// a memoised one.
///
/// Both intents are spellable, and either rewrite drops the `className`
/// attribute, so the trigger disappears once the author has said which one
/// they mean. There is no suppression flag because none is needed.
fn class_name_precedence_advisories(ir: &super::SourceIr) -> Diagnostics {
    let mut out = Diagnostics::default();
    for (index, class_index) in ir
        .jsx_opening_elements
        .iter()
        .flat_map(super::JsxOpeningElementIr::sz_sides)
    {
        let Some(class_index) = class_index else {
            continue;
        };
        // A literal className is written right there beside the sz, so the
        // author can see both orders at once and nothing is forwarded in.
        let Some(span) = ir.class_attributes[class_index].expression_span else {
            continue;
        };
        // An sz that is already an array has stated its precedence by position.
        if !ir.sz_attributes[index].array_parts.is_empty() {
            continue;
        }
        out.push_issue(issue::class_precedence(), span.start);
    }
    out
}

/// The `szRecover` diagnostics.
///
/// The two cases stay separate on purpose: a dynamic value and a misspelled
/// mode need different fixes.
fn unsupported_recovery_diagnostics(ir: &super::SourceIr) -> Diagnostics {
    ir.unsupported_recovery_attributes
        .iter()
        .map(|(start, reason)| match reason {
            UnsupportedRecoveryIr::NonLiteral => (issue::sz_recover_non_literal(None), *start),
            UnsupportedRecoveryIr::UnknownMode(mode) => {
                (issue::sz_recover_unknown_mode(Some(mode)), *start)
            }
        })
        .collect()
}

fn noop_result(file: &TransformFile) -> TransformResult {
    TransformResult {
        code: file.source.clone(),
        map: None,
        classes: Vec::new(),
        raw_class_names: Vec::new(),
        merge_groups: Vec::new(),
        single_class_groups: Vec::new(),
        merge_overrides: Vec::new(),
        issues: Vec::new(),
        recovery_tokens: Vec::new(),
        css_variable_map: Vec::new(),
        metadata: TransformMetadata {
            transformed: false,
            uses_runtime: false,
            uses_merge: false,
            uses_szcn: false,
            uses_sz_part: false,
            uses_szv_pick: false,
            uses_szv_pick1: false,
            sz_part_args_provable: true,
            uses_color_var: false,
            uses_spacing_var: false,
            uses_unit_var: false,
            uses_factor_var: false,
            uses_bool_class: false,
            uses_class_mark: false,
            helper_aliases: Vec::new(),
            producer: TransformProducer::Rust,
            ast_budget_exceeded: false,
            timings: TransformTimings::default(),
        },
        parser_path: ParserPath::FastRegex,
    }
}

/// Rewrite the `sz` attributes of an IR the class report has already lowered.
///
/// Every object the rewrite lowers, the report lowered from the same IR and
/// recorded for the merge lists, so the rewrite records no group a second
/// time. The second recording cost what the first did, about 1 ms of 6.8 in
/// the engine over 800 small modules, only for the copy to be dropped again.
fn rewrite_reported(file: &TransformFile, lower_ir: &super::SourceIr) -> Option<String> {
    let _recorded = super::merge::GroupsPaused::enter();
    rewrite_static_sz_attributes(&file.source, &file.filename, lower_ir).ok()
}

fn elapsed_ns(start: Instant) -> u64 {
    u64::try_from(start.elapsed().as_nanos()).unwrap_or(u64::MAX)
}

#[cfg(test)]
mod tests {
    use super::{
        lower_source_ir_classes, merge_variable_maps, resolved_branch_object_groups,
        rewrite_static_sz_attributes, transform_file, transform_file_with_options,
        transform_static_classes, transform_static_classes_with_options,
    };
    use crate::transform::{
        CssVariableMapEntry, GlobalVarAliasEntry, ParserPath, TransformFile, TransformOptions,
        TransformProducer, TransformResult,
    };

    /// Whether the target has a clock: the wasm stub measures zero.
    const HAS_CLOCK: bool = cfg!(not(target_arch = "wasm32"));

    /// Every lane of the rewrite, and the objects it lowers in each: a static
    /// object, one beside a class name (static and dynamic), conditionals with
    /// and without static siblings, arrays, variants, spreads, fused text and
    /// leading, one-class objects, and one object written twice.
    const REWRITE_SHAPES: &[&str] = &[
        "export const A = () => <div sz={{ p: 4, mt: 1, mb: 'x' }} />;",
        "export const A = () => <div className=\"card pb-2\" sz={{ p: 4, px: 2 }} />;",
        "export const A = ({ c }) => <div className={c} sz={{ p: 4, m: 2 }} />;",
        "export const A = ({ on }) => <div sz={on ? { bg: 'blue-500' } : { bg: 'red-500', ml: 2 }} />;",
        "const B = { m: 1 };\nexport const A = ({ on }) => <div sz={{ ...B, p: 2, bg: on ? 'red-500' : 'blue-500' }} />;",
        "export const A = ({ on }) => <b sz={[{ text: 'sm', py: 1 }, on && { py: 2 }, { m: 3 }]} />;",
        "export const A = () => <a sz={{ m: 2, hover: { bg: 'red-500', md: { p: 8 } } }} />;",
        "export const A = () => <a sz={{ text: 'lg', leading: 'tight', p: 1 }} />;",
        "export const A = () => <><i sz={{ p: 1 }} /><i sz={{ p: 1 }} /><i sz={{ p: 1, m: 1 }} /></>;",
        "export const A = ({ w }) => <div className=\"pb-2\" sz={{ p: 4, w }} />;",
        "import { useState } from 'react';\nexport const A = ({ on }) => { const [x] = useState(0); return <div sz={{ p: 4, mt: 1, hover: { bg: 'red-500' } }}><span sz={on ? { bg: 'blue-500' } : { bg: 'red-500', ml: 2 }} /><a className=\"card\" sz={{ m: 2, mr: 3 }} /></div>; };",
    ];

    /// The rewrite records no merge group: everything it lowers, the class
    /// report recorded from the same IR. Run unpaused here, each group it would
    /// record is already in the transform's lists, so pausing it changes
    /// nothing the plugin reads; the class-name pairs only it sees still are.
    #[test]
    fn the_rewrite_records_no_group_the_class_report_did_not() {
        let mut checked = 0;
        for source in REWRITE_SHAPES {
            let file = TransformFile {
                filename: "/repo/src/App.tsx".into(),
                source: (*source).into(),
            };
            let result = transform_file(&file);
            assert!(result.metadata.transformed, "{source}");
            let parsed = super::super::parser::parse_source_shell(&file);
            let scope = crate::transform::merge::MergeGroupScope::enter(true);
            let _ = rewrite_static_sz_attributes(&file.source, &file.filename, &parsed.ir);
            let rewrite = scope.finish();
            checked += rewrite.groups.len() + rewrite.single_class_groups.len();
            for group in &rewrite.groups {
                assert!(result.merge_groups.contains(group), "{source}: {group:?}");
            }
            for group in &rewrite.single_class_groups {
                assert!(
                    result.single_class_groups.contains(group),
                    "{source}: {group:?}"
                );
            }
            assert_eq!(rewrite.overrides, result.merge_overrides, "{source}");
        }
        assert!(
            checked >= REWRITE_SHAPES.len(),
            "only {checked} groups checked"
        );
    }

    /// The 1-based line and column of every issue, in order.
    fn positions(result: &TransformResult, source: &str) -> Vec<(u32, u32)> {
        let mut lines = super::SourceLines::new(source);
        result
            .issues
            .iter()
            .map(|issue| {
                let (line, column) = lines.line_column(issue.start);
                (line, column + 1)
            })
            .collect()
    }

    /// Each issue as `<code> <args JSON>`: what the engine reports, with no
    /// sentence. The compiler renders the text from the registry, so a test
    /// here pins the code and every arg the sentence would name.
    fn lines(result: &TransformResult) -> Vec<String> {
        result
            .issues
            .iter()
            .map(|issue| format!("{} {}", issue.code.as_str(), issue.args.to_json()))
            .collect()
    }

    /// Each issue whose line contains `needle`, beside the 1-based line and
    /// column it points at.
    fn located(result: &TransformResult, source: &str, needle: &str) -> Vec<(String, u32, u32)> {
        lines(result)
            .into_iter()
            .zip(&result.issues)
            .filter(|(line, _)| line.contains(needle))
            .map(|(text, issue)| {
                let (line, column) = super::SourceLines::new(source).line_column(issue.start);
                (text, line, column + 1)
            })
            .collect()
    }

    #[test]
    fn unresolved_spread_branch_retains_runtime_fallback() {
        let file = TransformFile {
            filename: "src/Branch.tsx".into(),
            source: "const App = (k, value) => <b sz={{ p: 2, ...(k ? value : {}) }} />;".into(),
        };
        let result = transform_static_classes(&file, 0, super::Instant::now());
        assert!(result.code.contains("_sz("), "{}", result.code);
        assert!(lines(&result)
            .iter()
            .any(|message| message == "unresolvable-spread {}"));
    }

    #[test]
    fn resolved_empty_guarded_array_objects_keep_diagnostics() {
        for defect in ["italic: true", "wordBreak: 'all'"] {
            let file = TransformFile {
                filename: "src/Branch.tsx".into(),
                source: format!("const App = k => <b sz={{[k && {{ {defect} }}]}} />;"),
            };
            let result = transform_static_classes(&file, 0, super::Instant::now());
            assert_eq!(lines(&result).len(), 1, "{defect}: {:?}", lines(&result));
            assert_eq!(
                super::SourceLines::new(&file.source)
                    .line_column(result.issues[0].start)
                    .0,
                1
            );
            let parsed = super::super::parser::parse_source_shell(&file);
            assert_eq!(parsed.ir.sz_attributes[0].array_parts, []);
        }
    }

    #[test]
    fn resolved_branch_diagnostics_preserve_families_locations_and_occurrences() {
        let defects = [
            ("workBreak: 'all'", r#"unknown-key {"key":"workBreak"}"#),
            (
                "wordBreak: 'all'",
                r#"canonical-key {"form":"alias","key":"wordBreak"}"#,
            ),
            ("zzzNotAKey: 'x'", r#"unknown-key {"key":"zzzNotAKey"}"#),
            (
                "display: 'bogus'",
                r#"closed-enum-value {"form":"dead","key":"display","value":"bogus"}"#,
            ),
            ("italic: true", r#""key":"italic""#),
        ];
        for (defect, message) in defects {
            for expression in [
                format!("{{ {defect}, ...(k ? {{ p: 2 }} : {{}}) }}"),
                format!("{{ p: 2, ...(k ? {{ {defect} }} : {{}}) }}"),
                format!("{{ p: 2, ...(k ? {{}} : {{ {defect} }}) }}"),
                format!("{{ hover: {{ {defect} }}, ...(k ? {{ p: 2 }} : {{}}) }}"),
            ] {
                let source = format!("const App = k => <b\n sz={{{expression}}} />;");
                let result = transform_static_classes(
                    &TransformFile {
                        filename: "src/Branch.tsx".into(),
                        source: source.clone(),
                    },
                    0,
                    super::Instant::now(),
                );
                let reports = located(&result, &source, message);
                assert_eq!(reports.len(), 1, "{expression}: {:?}", lines(&result));
                assert_eq!(reports[0].1, 2, "{}", reports[0].0);
            }
        }
        let result = transform_static_classes(
            &TransformFile {
                filename: "src/Branch.tsx".into(),
                source:
                    "const App = k => <b sz={k ? { workBreak: 'all' } : { workBreak: 'all' }} />;"
                        .into(),
            },
            0,
            super::Instant::now(),
        );
        assert_eq!(
            lines(&result)
                .iter()
                .filter(|d| *d == r#"unknown-key {"key":"workBreak"}"#)
                .count(),
            2
        );
    }

    #[test]
    fn resolved_provenance_roundtrips_without_affecting_emission() {
        let file = TransformFile {
            filename: "src/Branch.tsx".into(),
            source: "const App = k => <b sz={[{ p: 2 }, k ? { workBreak: 'all' } : { p: 4 }]} />;"
                .into(),
        };
        let parsed = super::super::parser::parse_source_shell(&file);
        let json = serde_json::to_value(&parsed.ir).unwrap();
        let roundtrip: super::super::SourceIr = serde_json::from_value(json.clone()).unwrap();
        assert_eq!(parsed.ir, roundtrip);
        let mut legacy = json;
        let parts = legacy["sz_attributes"][0]["array_parts"]
            .as_array_mut()
            .unwrap();
        for part in parts {
            part.as_object_mut().unwrap().remove("resolved_objects");
            if let Some(ternary) = part["ternary"].as_object_mut() {
                ternary.remove("resolved_objects");
            }
        }
        let legacy: super::super::SourceIr = serde_json::from_value(legacy).unwrap();
        assert_eq!(
            lower_source_ir_classes(&parsed.ir),
            lower_source_ir_classes(&legacy)
        );
        assert_eq!(
            rewrite_static_sz_attributes(&file.source, &file.filename, &parsed.ir),
            rewrite_static_sz_attributes(&file.source, &file.filename, &legacy)
        );
        assert!(resolved_branch_object_groups(&legacy)
            .iter()
            .all(Vec::is_empty));
    }

    #[test]
    fn omitted_objects_roundtrip_and_stay_optional_in_older_ir() {
        // A guarded array element that lowers to no class is dropped from the
        // rewrite but keeps its object in `omitted_sz_objects` for diagnostics.
        // IR written before that field existed must still read, and lower and
        // rewrite exactly as before.
        let file = TransformFile {
            filename: "src/Guarded.tsx".into(),
            source: "const App = k => <b sz={[{ p: 2 }, k && { truncate: false }]} />;".into(),
        };
        let parsed = super::super::parser::parse_source_shell(&file);
        assert_ne!(
            parsed.ir.omitted_sz_objects,
            [] as [crate::transform::ir::StaticSzObject; 0]
        );
        let json = serde_json::to_value(&parsed.ir).unwrap();
        let roundtrip: super::super::SourceIr = serde_json::from_value(json.clone()).unwrap();
        assert_eq!(parsed.ir, roundtrip);

        let mut legacy = json;
        legacy.as_object_mut().unwrap().remove("omitted_sz_objects");
        let legacy: super::super::SourceIr = serde_json::from_value(legacy).unwrap();
        assert_eq!(legacy.omitted_sz_objects, []);
        assert_eq!(
            lower_source_ir_classes(&parsed.ir),
            lower_source_ir_classes(&legacy)
        );
        assert_eq!(
            rewrite_static_sz_attributes(&file.source, &file.filename, &parsed.ir),
            rewrite_static_sz_attributes(&file.source, &file.filename, &legacy)
        );
    }

    #[test]
    fn a_guarded_empty_string_contributes_no_array_element() {
        // `k && ""` lowers to no class and leaves no object behind, so it drops
        // out of the composition rather than emitting an element that could
        // only ever add an empty string. A guarded object that lowers to no
        // class is the other half of the pair: it stays, because its keys are
        // still worth checking.
        let cases = [
            (
                r#"const F = k => <b sz={[{ p: 2 }, k && ""]} />;"#,
                r#"const F = k => <b className={_szcn("p-2")} />;"#,
            ),
            (
                r#"const F = k => <b sz={[{ p: 2 }, k && "  "]} />;"#,
                r#"const F = k => <b className={_szcn("p-2")} />;"#,
            ),
            (
                r#"const F = k => <b sz={[k && ""]} />;"#,
                "const F = k => <b className={undefined} />;",
            ),
        ];
        for (source, expected) in cases {
            let result = transform_static_classes(
                &TransformFile {
                    filename: "src/Guard.tsx".into(),
                    source: source.into(),
                },
                0,
                super::Instant::now(),
            );
            assert_eq!(result.code, expected, "{source}");
        }
    }

    #[test]
    fn folded_sz_attributes_keep_key_diagnostics_from_every_attribute() {
        // Several `sz` attributes fold into one before any lane runs. A defect
        // must still be named whichever attribute carries it and whichever
        // lane the fold lands on: all-static objects merge into one object,
        // any other mix becomes array parts, and an object that lowers to no
        // class emits no part at all.
        let cases = [
            (
                "const App = () => <b sz={{ p: 2 }} sz={{ workBreak: 'all' }} />;",
                r#"unknown-key {"key":"workBreak"}"#,
            ),
            (
                "const App = k => <b sz={{ workBreak: 'all' }} sz={k ? { p: 2 } : {}} />;",
                r#"unknown-key {"key":"workBreak"}"#,
            ),
            (
                "const App = k => <b sz={k ? { p: 2 } : {}} sz={{ workBreak: 'all' }} />;",
                r#"unknown-key {"key":"workBreak"}"#,
            ),
            (
                "const App = k => <b sz={{ p: 2 }} sz={k ? { workBreak: 'all' } : {}} />;",
                r#"unknown-key {"key":"workBreak"}"#,
            ),
            (
                "const App = k => <b sz={[k && { p: 2 }]} sz={{ workBreak: 'all' }} />;",
                r#"unknown-key {"key":"workBreak"}"#,
            ),
            (
                "const App = k => <b sz={k ? { p: 2 } : {}} sz={{ display: 'bogus' }} />;",
                r#"closed-enum-value {"form":"dead","key":"display","value":"bogus"}"#,
            ),
            (
                // A removed key lowers to no class, so no part is emitted for
                // this attribute and its object has to travel on its own.
                "const App = k => <b sz={k ? { p: 2 } : {}} sz={{ italic: true }} />;",
                r#""key":"italic""#,
            ),
        ];
        let mut failures = Vec::new();
        for (source, marker) in cases {
            let result = transform_static_classes(
                &TransformFile {
                    filename: "src/Folded.tsx".into(),
                    source: source.into(),
                },
                0,
                super::Instant::now(),
            );
            let reports = lines(&result)
                .iter()
                .filter(|d| !d.starts_with("duplicate-sz "))
                .filter(|d| d.contains(marker))
                .count();
            if reports != 1 {
                failures.push(format!("{source}: {:?}", lines(&result)));
            }
        }
        assert!(failures.is_empty(), "{}", failures.join("\n"));
    }

    #[test]
    fn resolved_branches_keep_source_diagnostics() {
        let cases = [
            "const App = k => <b sz={{ workBreak: 'all', ...(k ? { p: 2 } : {}) }} />;",
            "const App = k => <b sz={k ? { workBreak: 'all' } : { p: 2 }} />;",
            "const App = (k, j) => <b sz={k ? { p: 2 } : j ? { workBreak: 'all' } : { p: 4 }} />;",
            "const A = { workBreak: 'all' }; const B = { p: 2 }; const App = k => <b sz={k ? B : A} />;",
            "const App = k => <b sz={[{ workBreak: 'all' }, k && { p: 2 }]} />;",
            "const App = k => <b sz={[k ? { workBreak: 'all' } : { p: 2 }]} />;",
            "const App = k => <b sz={[k && { workBreak: 'all' }]} />;",
        ];
        let mut failures = Vec::new();
        for source in cases {
            let result = transform_static_classes(
                &TransformFile {
                    filename: "src/Branch.tsx".into(),
                    source: source.into(),
                },
                0,
                super::Instant::now(),
            );
            let reports = located(&result, source, r#"unknown-key {"key":"workBreak"}"#);
            if reports.len() == 1 {
                assert_eq!(reports[0].1, 1, "{}", reports[0].0);
            } else {
                failures.push(format!("{source}: {:?}", lines(&result)));
            }
            assert!(result.classes.contains(&"work-break-all".to_string()));
        }
        assert!(failures.is_empty(), "{}", failures.join("\n"));
    }

    /// A spacing fraction is reported once per site with its percent, under a
    /// variant too, beside the step form of the same id.
    #[test]
    fn reports_a_spacing_fraction_with_the_percent_to_write() {
        let result = transform_file(&TransformFile {
            filename: "/repo/App.tsx".to_string(),
            source: "export const A = () => <div sz={{ p: '1/2', hover: { mx: '2/3' }, w: '1/2', m: 1.4 }} />;"
                .to_string(),
        });
        let found: Vec<String> = lines(&result)
            .into_iter()
            .filter(|line| line.starts_with("off-scale-value "))
            .collect();
        assert_eq!(
            found,
            [
                r#"off-scale-value {"form":"step","key":"m","value":"1.4"}"#,
                r#"off-scale-value {"form":"fraction","key":"p","value":"1/2","percent":"50"}"#,
                r#"off-scale-value {"form":"fraction","key":"mx","value":"2/3","percent":"66.6667"}"#,
            ]
        );
    }

    /// The factor helper is imported exactly when a runtime value on a factor
    /// key calls it: not for a passthrough or spacing value in a transformed
    /// file, and not when nothing was transformed.
    #[test]
    fn flags_the_factor_helper_only_for_a_runtime_value_on_a_factor_key() {
        let uses = |source: &str| {
            let result = transform_file(&TransformFile {
                filename: "/repo/App.tsx".to_string(),
                source: source.to_string(),
            });
            (
                result.metadata.uses_factor_var,
                result.metadata.uses_spacing_var,
            )
        };
        assert_eq!(
            uses("export const A = ({ x }) => <div sz={{ opacity: x }} />;"),
            (true, false)
        );
        assert_eq!(
            uses("export const A = ({ x }) => <div sz={{ grow: x, p: x }} />;"),
            (false, true)
        );
        assert_eq!(uses("export const A = () => <div />;"), (false, false));
    }

    /// A numeric string lowers like the number it spells on every key, a
    /// factor key included (ADR 0042). Nothing is reported for any of them:
    /// whether the class has CSS is `dead-class`'s answer, outside the engine.
    #[test]
    fn a_numeric_string_lowers_like_its_number() {
        let file = TransformFile {
            filename: "/repo/App.tsx".to_string(),
            source: "export const A = () => <div sz={{ weight: \"700\", hover: { p: \".5\" }, scale: \"105\", opacity: \".5!\" }} />;"
                .to_string(),
        };
        let result = transform_file(&file);
        assert!(lines(&result).is_empty(), "{:?}", lines(&result));
        for class in ["font-700", "hover:p-0.5", "scale-105", "opacity-0.5!"] {
            assert!(
                result.classes.iter().any(|written| written == class),
                "{class}: {:?}",
                result.classes
            );
        }
    }

    /// A number or a string on a key typed `boolean` is reported once per
    /// site, and its class is still written: a project may define it.
    #[test]
    fn a_non_boolean_value_on_a_flag_only_key_is_reported_and_keeps_its_class() {
        let file = TransformFile {
            filename: "/repo/App.tsx".to_string(),
            source:
                "export const A = () => <div sz={{ truncate: 2, hover: { srOnly: \"yes\" } }} />;"
                    .to_string(),
        };
        let result = transform_file(&file);
        assert_eq!(
            lines(&result),
            [
                r#"closed-enum-value {"form":"flag","key":"truncate","value":"2"}"#,
                r#"closed-enum-value {"form":"flag","key":"srOnly","value":"'yes'"}"#,
            ],
            "code was: {}",
            result.code
        );
        assert!(result.classes.iter().any(|class| class == "truncate-2"));
        assert!(result
            .classes
            .iter()
            .any(|class| class == "hover:sr-only-yes"));
    }

    #[test]
    fn transform_file_reports_the_bool_class_helper_it_emitted() {
        // The unplugin injects the runtime import from this flag; without it the
        // emitted call is an undefined identifier at runtime.
        let attribute = transform_file(&TransformFile {
            filename: "/repo/src/App.tsx".to_string(),
            source: "export const A = ({ on }) => <div sz={{ borderB: on }} />;".to_string(),
        });
        assert!(attribute.metadata.uses_bool_class);
        assert!(attribute.code.contains("__szBoolClass"));
        assert_eq!(attribute.classes, ["border-b"]);

        let array = transform_file(&TransformFile {
            filename: "/repo/src/App.tsx".to_string(),
            source: "export const A = ({ on }) => <div sz={[{ borderB: on }]} />;".to_string(),
        });
        assert!(array.metadata.uses_bool_class);

        let unrelated = transform_file(&TransformFile {
            filename: "/repo/src/App.tsx".to_string(),
            source: "export const A = ({ v }) => <div sz={{ w: v }} />;".to_string(),
        });
        assert!(!unrelated.metadata.uses_bool_class);
        assert!(unrelated.metadata.uses_spacing_var);
    }

    #[test]
    fn transform_file_skips_parser_for_no_sz_sources() {
        let file = TransformFile {
            filename: "/repo/src/App.tsx".to_string(),
            source: "export const App = () => <div className=\"block\" />;".to_string(),
        };

        let result = transform_file(&file);

        assert_eq!(result.code, file.source);
        assert!(!result.metadata.transformed);
        assert_eq!(result.parser_path, ParserPath::FastRegex);
        assert_eq!(result.metadata.timings.total_ns > 0, HAS_CLOCK);
        assert_eq!(result.metadata.timings.triage_ns > 0, HAS_CLOCK);
        assert_eq!(result.metadata.timings.parse_ns, 0);
        assert_eq!(result.classes, [] as [String; 0]);
        assert_eq!(result.raw_class_names, [] as [String; 0]);
    }

    #[test]
    fn transform_file_rejects_pathological_source_nesting() {
        let nested =
            "{".repeat(crate::transform::generated::diagnostic_codes::MAX_SOURCE_NESTING_DEPTH + 1);
        let file = TransformFile {
            filename: "/repo/src/Generated.tsx".to_string(),
            source: format!("const generated = {nested};"),
        };

        let result = transform_file(&file);

        assert_eq!(result.code, file.source);
        assert!(!result.metadata.transformed);
        assert_eq!(lines(&result), [r#"nesting-depth {"depth":65}"#]);
        assert_eq!(result.issues[0].start, 0);
    }

    #[test]
    fn transform_options_apply_aliases_and_dynamic_var_mangling() {
        let aliased = transform_file_with_options(
            &TransformFile {
                filename: "/repo/src/Alias.tsx".to_string(),
                source: "const App=()=> <div sz={{ bg: '--brand-primary' }} />;".to_string(),
            },
            TransformOptions {
                global_var_aliases: vec![GlobalVarAliasEntry {
                    original: "--brand-primary".to_string(),
                    alias: "--g0".to_string(),
                }],
                ..TransformOptions::default()
            },
        );
        assert_eq!(aliased.classes, ["bg-(--g0)"]);
        assert!(aliased.code.contains("bg-(--g0)"));
        assert_eq!(
            aliased.css_variable_map,
            [CssVariableMapEntry {
                original: "--brand-primary".to_string(),
                mangled: "--g0".to_string(),
            }]
        );

        let mangled = transform_file_with_options(
            &TransformFile {
                filename: "/repo/src/Dynamic.tsx".to_string(),
                source: "const App=({pad}) => <section><div sz={{p:pad}}/><span sz={{p:pad}}/></section>;"
                    .to_string(),
            },
            TransformOptions {
                mangle_vars: true,
                ..TransformOptions::default()
            },
        );
        assert!(mangled.code.contains("p-(--cz)"));
        assert_eq!(mangled.classes, ["p-(--cz)", "p-(--cz)"]);
        assert_eq!(
            mangled.css_variable_map,
            [CssVariableMapEntry {
                original: "--_sz-p".to_string(),
                mangled: "--cz".to_string(),
            }]
        );
    }

    #[test]
    fn variable_map_merge_preserves_order_and_removes_exact_duplicates() {
        let entry = |original: &str, mangled: &str| CssVariableMapEntry {
            original: original.to_string(),
            mangled: mangled.to_string(),
        };
        assert_eq!(
            merge_variable_maps(
                Some(vec![entry("--a", "--x"), entry("--b", "--y")]),
                Some(vec![entry("--a", "--x"), entry("--a", "--z")]),
            ),
            [
                entry("--a", "--x"),
                entry("--b", "--y"),
                entry("--a", "--z"),
            ]
        );
        assert_eq!(merge_variable_maps(None, None), []);
    }

    /// A weight written as a numeric string emits a class Tailwind does not
    /// serve, and the build has to say so — silently emitting `font-700`,
    /// which generates no CSS, is how the defect went unseen. The wording is
    /// transform-core's, so the build log and the runtime warning agree.
    #[test]
    fn diagnostics_distinguish_numeric_dead_step_and_deferred_array_values() {
        let file = TransformFile {
            filename: "/repo/src/Diagnostics.tsx".to_string(),
            source: "const App=({pad}) => <><div sz={{ 1.5: 2, p: 1.4 }} /><span sz={[{ m: pad }]} /></>;"
                .to_string(),
        };
        let result = transform_static_classes_with_options(
            &file,
            0,
            super::Instant::now(),
            TransformOptions::default(),
        );

        let numeric = located(&result, &file.source, r#"numeric-key {"key":"1.5"}"#);
        assert_eq!(numeric.len(), 1, "{:?}", lines(&result));
        assert_eq!(numeric[0].1, 1, "{}", numeric[0].0);
        assert!(lines(&result)
            .iter()
            .any(|diagnostic| diagnostic
                == r#"off-scale-value {"form":"step","key":"p","value":"1.4"}"#));
        assert!(lines(&result)
            .iter()
            .any(|diagnostic| diagnostic == r#"fallback-nudge {"site":"sz-array-element"}"#));
    }

    #[test]
    fn a_numeric_group_typo_names_the_class_and_the_legal_values() {
        let file = TransformFile {
            filename: "/repo/src/Nums.tsx".to_string(),
            // `nums` written before its groups would be replaced by them, and a
            // value nothing lowers is not named, so it stands alone here.
            source: "export const A = () => <><p sz={{ nums: 'reset' }} /><p sz={{ numFigure: 'old', numSpacing: 'tab', numFraction: 'slash' }} /></>;".to_string(),
        };
        let diagnostics = lines(&transform_static_classes(&file, 0, super::Instant::now()));

        for expected in [
            r#"closed-enum-value {"form":"dead","key":"nums","value":"reset"}"#,
            r#"closed-enum-value {"form":"dead","key":"numFigure","value":"old"}"#,
            r#"closed-enum-value {"form":"dead","key":"numSpacing","value":"tab"}"#,
            r#"closed-enum-value {"form":"dead","key":"numFraction","value":"slash"}"#,
        ] {
            assert!(
                diagnostics.iter().any(|line| line == expected),
                "{expected} in {diagnostics:?}"
            );
        }
    }

    #[test]
    fn a_global_keyword_and_its_groups_settle_by_the_object_order() {
        let lower = |sz: &str| {
            let file = TransformFile {
                filename: "/repo/src/Keys.tsx".to_string(),
                source: format!("export const A = () => <p sz={{{{ {sz} }}}} />;"),
            };
            let result = transform_static_classes(&file, 0, super::Instant::now());
            // A stand-alone key a later group replaces is named, nothing else.
            assert!(
                lines(&result)
                    .iter()
                    .all(|diagnostic| diagnostic.starts_with("global-before-group ")),
                "{sz}: {:?}",
                lines(&result)
            );
            result.classes.join(" ")
        };

        for (sz, expected) in [
            (
                "nums: 'normal', numSpacing: 'tabular', numFigure: 'lining'",
                "tabular-nums lining-nums",
            ),
            ("numSpacing: 'tabular', nums: 'normal'", "normal-nums"),
            (
                "containLayout: true, contain: 'none', containPaint: true",
                "contain-paint",
            ),
            ("touch: 'none', touchPinchZoom: false", "touch-none"),
            (
                "touchPinchZoom: false, touch: 'auto', touchPanX: 'x'",
                "touch-pan-x",
            ),
            (
                "md: { contain: 'strict', containStyle: true }",
                "md:contain-style",
            ),
        ] {
            assert_eq!(lower(sz), expected, "{sz}");
        }
    }

    #[test]
    fn a_touch_value_that_moved_names_its_group_key_and_emits_nothing() {
        let file = TransformFile {
            filename: "/repo/src/Touch.tsx".to_string(),
            source: "export const A = () => <p sz={{ touch: 'pinch-zoom', hover: { touch: 'pan-down' }, data: { x: { touch: 'pan-x' } } }} />;".to_string(),
        };
        let result = transform_static_classes(&file, 0, super::Instant::now());

        assert!(
            result
                .classes
                .iter()
                .all(|class| !class.contains("pinch") && !class.contains("pan-down")),
            "{:?}",
            result.classes
        );
        let joined = lines(&result).join("\n");
        let pinch = located(&result, &file.source, r#""value":"pinch-zoom""#);
        assert_eq!(
            pinch
                .iter()
                .map(|(text, line, _)| (text.as_str(), *line))
                .collect::<Vec<_>>(),
            [(
                r#"moved-value {"form":"value","key":"touch","value":"pinch-zoom"}"#,
                1
            )],
            "{joined}"
        );
        assert!(
            joined.contains(r#"moved-value {"form":"value","key":"touch","value":"pan-down"}"#),
            "{joined}"
        );
        // A parametric variant's parameter names an object of sz keys, so a
        // moved value there is named too.
        assert!(
            joined.contains(r#"moved-value {"form":"value","key":"touch","value":"pan-x"}"#),
            "{joined}"
        );
        // A moved value is not also reported as a misspelling.
        assert!(!joined.contains("closed-enum-value"), "{joined}");
        assert_eq!(lines(&result).len(), 3, "{joined}");
    }

    #[test]
    fn removed_sugar_is_reported_whatever_shape_its_value_has() {
        let run = |sz: &str| {
            let file = TransformFile {
                filename: "/repo/src/Sugar.tsx".to_string(),
                source: format!("const App = ({{ c, v }}) => <div sz={{{{ {sz} }}}} />;"),
            };
            transform_static_classes_with_options(
                &file,
                0,
                super::Instant::now(),
                TransformOptions::default(),
            )
        };

        // Every branch of the ternary lowered to nothing, with no word.
        let nested = run("absolute: c ? (v ? true : false) : false");
        assert_eq!(lines(&nested).len(), 1, "{:?}", lines(&nested));
        assert_eq!(
            lines(&nested)[0],
            r#"removed-key {"form":"sugar","key":"absolute","replacement":"position: 'absolute'"}"#
        );

        // A runtime value reached the css-var lane as a dead `isolate-(--…)`.
        let runtime = run("isolate: v");
        assert!(!runtime.code.contains("--_sz-isolate"), "{}", runtime.code);
        assert_eq!(
            lines(&runtime)[0],
            r#"removed-key {"form":"sugar","key":"isolate","replacement":"isolation: 'isolate'"}"#
        );

        // `flex` is also the flex shorthand: only a `true` branch is the sugar.
        let flex_sugar = run("flex: c ? true : undefined");
        assert_eq!(
            lines(&flex_sugar)[0],
            r#"removed-key {"form":"sugar","key":"flex","replacement":"display: 'flex'"}"#
        );
        // A key that was canonical until 0.18.0 is named as replaced, not sugar.
        let replaced = run("tabularNums: true");
        assert_eq!(
            lines(&replaced)[0],
            r#"removed-key {"form":"sugar-replaced","key":"tabularNums","replacement":"numSpacing: 'tabular'"}"#,
            "{:?}",
            lines(&replaced)
        );
        assert_eq!(replaced.issues[0].start, 37, "{:?}", replaced.issues);
        let flex_values = run("flex: c ? 1 : 'none'");
        assert!(lines(&flex_values).is_empty(), "{:?}", lines(&flex_values));
        let flex_runtime = run("flex: v");
        assert!(
            flex_runtime.code.contains("flex-(--_sz-flex)"),
            "{}",
            flex_runtime.code
        );
        assert!(
            lines(&flex_runtime).is_empty(),
            "{:?}",
            lines(&flex_runtime)
        );
    }

    #[test]
    fn diagnostics_report_a_runtime_value_tailwind_cannot_lower() {
        let file = TransformFile {
            filename: "/repo/src/Align.tsx".to_string(),
            // The removed alias shares the drop list with the var-hostile key,
            // and the two must not borrow each other's message: one says the
            // key is gone, the other says only this value shape is.
            source: "const App = ({ v }) => <div sz={{ padding: v, textAlign: v }} />;".to_string(),
        };

        let result = transform_static_classes_with_options(
            &file,
            0,
            super::Instant::now(),
            TransformOptions::default(),
        );

        // `text-(--v)` is a COLOUR in Tailwind v4, so emitting the class would
        // style the wrong property with an invalid value rather than align.
        assert!(!result.code.contains("--_sz-text-align"), "{}", result.code);
        assert!(result.classes.is_empty(), "{:?}", result.classes);
        assert_eq!(lines(&result).len(), 2, "{:?}", lines(&result));
        let found = located(&result, &file.source, "textAlign");
        let [(diagnostic, line, _)] = found.as_slice() else {
            panic!("one report naming the key: {:?}", lines(&result));
        };
        // A supported key with one unsupported value shape must not read as a
        // typo, or the author goes looking for a misspelling that is not there.
        assert_eq!(
            diagnostic,
            r#"runtime-value {"form":"no-utility","key":"textAlign"}"#
        );
        assert_eq!(*line, 1, "{diagnostic}");
    }

    /// The options of one conditional share a css variable; an object writes
    /// its own class, and an option that sets nothing is reported at its place.
    #[test]
    fn each_option_beside_a_runtime_value_writes_its_own_class() {
        let run = |value: &str| {
            let file = TransformFile {
                filename: "/repo/src/Options.tsx".to_string(),
                source: format!("const NONE = undefined; const App = ({{ a, b, x, y }}) => <div sz={{{{ {value} }}}} />;"),
            };
            let result = transform_static_classes_with_options(
                &file,
                0,
                super::Instant::now(),
                TransformOptions::default(),
            );
            let reports: Vec<(String, String)> = result
                .issues
                .iter()
                .map(|issue| {
                    let at = file.source.split_at(issue.start as usize).1;
                    let form = issue.args.get("form").map(|form| format!("{form:?}"));
                    (form.unwrap_or_default(), at.to_string())
                })
                .collect();
            (result.code, reports)
        };

        let (code, reports) = run("bg: a ? { color: 'black', op: 50 } : x");
        assert!(
            code.contains(r#"a ? "bg-black/50" : "bg-(--_sz-bg)""#),
            "{code}"
        );
        assert!(reports.is_empty(), "{reports:?}");

        // One class on every option needs no condition.
        let (code, reports) = run("bg: a ? 'white' : x");
        assert!(code.contains(r#"className="bg-(--_sz-bg)""#), "{code}");
        assert!(reports.is_empty(), "{reports:?}");

        // `a && x` is `a ? x : undefined`; a key that takes a word only gets
        // its class too, and a key that takes a boolean keeps its helper.
        for (value, class) in [
            ("p: a && x", r#"{a ? "p-(--_sz-p)" : undefined}"#),
            ("p: a && 4", r#"{a ? "p-4" : undefined}"#),
            ("p: a ? NONE : x", r#"{a ? undefined : "p-(--_sz-p)"}"#),
            (
                "p: a ? 4 : b && 2",
                r#"{a ? "p-4" : b ? "p-2" : undefined}"#,
            ),
            (
                "textAlign: a && 'center'",
                r#"{a ? "text-center" : undefined}"#,
            ),
            ("truncate: a && x", "__szBoolClass(a && x"),
            // The left of `||` is a value, so the class stays.
            ("p: a || x", r#"className="p-(--_sz-p)""#),
        ] {
            let (code, reports) = run(value);
            assert!(code.contains(class), "{code}");
            assert!(reports.is_empty(), "{reports:?}");
        }

        // `flex: true` is removed sugar, wherever the `true` stands.
        for value in ["flex: a && true", "flex: a ? true : x"] {
            let (code, reports) = run(value);
            assert!(!code.contains("flex"), "{code}");
            assert_eq!(reports.len(), 1, "{value}: {reports:?}");
        }

        for (value, form, at) in [
            (
                "bg: a ? { color: x, op: 50 } : y",
                "unread-object",
                "{ color: x",
            ),
            (
                "p: a ? (b ? x : undefined) : y",
                "unfollowed-option",
                "undefined)",
            ),
            ("p: a ? b && x : y", "unfollowed-option", "b && x"),
            (
                "bg: a ? b && { color: 'black' } : x",
                "unfollowed-option",
                "{ color: 'black'",
            ),
            (
                "bg: a ? (b ? { color: 'black' } : x) : y",
                "unfollowed-option",
                "{ color: 'black'",
            ),
        ] {
            let (code, reports) = run(value);
            assert!(code.contains("(--_sz-"), "{code}");
            let [(found, place)] = reports.as_slice() else {
                panic!("one report for {value}: {reports:?}");
            };
            assert!(found.contains(form), "{value}: {found}");
            assert!(place.starts_with(at), "{value}: {place}");
        }
    }

    /// An object with a class of its own leaves `undefined` in the variable of
    /// its key, and only there: the other key has its own such object, and an
    /// object the build cannot read stays for the helper to report.
    #[test]
    fn a_variable_skips_only_the_objects_its_own_key_wrote_a_class_for() {
        let file = TransformFile {
            filename: "/repo/src/Options.tsx".to_string(),
            source: "const App = ({ a, b, x, y, z }) => <div sz={{ bg: a ? { color: 'black', op: 50 } : b ? { color: z, op: 5 } : x, fill: a ? { color: 'white', op: 20 } : y }} />;".to_string(),
        };
        let code = transform_static_classes_with_options(
            &file,
            0,
            super::Instant::now(),
            TransformOptions::default(),
        )
        .code;

        for helper in [
            r#"(a ? undefined : b ? { color: z, op: 5 } : x, "bg")"#,
            r#"(a ? undefined : y, "fill")"#,
        ] {
            assert!(code.contains(helper), "{code}");
        }
    }

    /// The runtime writes these classes for an array element left to it.
    #[test]
    fn an_array_element_left_to_the_runtime_collects_what_it_can_write() {
        for (element, classes) in [
            // The left of `&&` is falsy when it is the value.
            ("p: 8 && 4, gap: x", vec!["m-1", "p-4"]),
            ("truncate: x, gap: x", vec!["m-1", "truncate"]),
            ("truncate: undefined, gap: x", vec!["m-1"]),
        ] {
            let result = transform_static_classes_with_options(
                &TransformFile {
                    filename: "/repo/src/Element.tsx".to_string(),
                    source: format!(
                        "const App = ({{ x }}) => <div sz={{[{{ m: 1 }}, {{ {element} }}]}} />;"
                    ),
                },
                0,
                super::Instant::now(),
                TransformOptions::default(),
            );
            assert_eq!(result.classes, classes, "{element}");
        }
    }

    #[test]
    fn diagnostics_render_migration_note_and_canonical_suggestion() {
        let file = TransformFile {
            filename: "/repo/src/Diagnostics.tsx".to_string(),
            source: "const App = () => <div sz={{ maskFrom: 1, backgroundColor: \"red-500\" }} />;"
                .to_string(),
        };
        let result = transform_static_classes_with_options(
            &file,
            0,
            super::Instant::now(),
            TransformOptions::default(),
        );

        let removed = located(
            &result,
            &file.source,
            r#"removed-key {"form":"removed","key":"maskFrom"}"#,
        );
        assert_eq!(removed.len(), 1, "{:?}", lines(&result));
        assert_eq!(removed[0].1, 1, "{}", removed[0].0);
        assert_eq!(
            located(&result, &file.source, "backgroundColor"),
            [(
                r#"canonical-key {"form":"alias","key":"backgroundColor"}"#.to_string(),
                1,
                43
            )],
            "{:?}",
            lines(&result)
        );
    }

    #[test]
    fn static_engine_reports_each_has_scope_in_its_own_form() {
        let file = TransformFile {
            filename: "/repo/src/App.tsx".to_string(),
            source: "export const App = () => <div sz={{ group: { has: { print: { p: 4 }, \
                     input: { checked: { p: 4 } } } }, peer: { has: { motionReduce: { p: 4 }, \
                     a: { hover: { p: 4 } } }, label: { has: { sm: { p: 4 } } } }, \
                     not: { has: { sm: { p: 4 }, input: { disabled: { p: 4 } } } } }} />;"
                .to_string(),
        };

        let result = transform_static_classes(&file, 0, super::Instant::now());

        assert_eq!(
            lines(&result),
            [
                r#"has-argument-variant {"form":"group","key":"print"}"#,
                r#"has-nested-state {"form":"group","argument":"input","state":"checked"}"#,
                r#"has-argument-variant {"form":"peer","key":"motionReduce"}"#,
                r#"has-nested-state {"form":"peer","argument":"a","state":"hover"}"#,
                r#"has-argument-variant {"form":"peer","key":"sm"}"#,
                r#"has-argument-variant {"form":"not","key":"sm"}"#,
                r#"has-nested-state {"form":"not","argument":"input","state":"disabled"}"#,
            ]
        );
    }

    #[test]
    fn static_engine_reports_property_object_diagnostic() {
        let file = TransformFile {
            filename: "/repo/src/App.tsx".to_string(),
            source: "export const App = () => <div sz={{ p: { bg: 'red-500' } }} />;".to_string(),
        };

        let result = transform_static_classes(&file, 0, super::Instant::now());

        assert_eq!(
            lines(&result),
            [r#"property-object {"key":"p","nestedKeys":["bg"]}"#]
        );
    }

    #[test]
    fn static_engine_reports_every_site_fallback_kind_and_site() {
        let file = TransformFile {
            filename: "/repo/src/Fallbacks.tsx".to_string(),
            source: "import { szr, szv } from 'csszyx';\nexport const a = szr(cfg);\nexport const b = szr(cfg.x);\nexport const c = szr(await cfg);\nexport const d = szv(makeConfig());"
                .to_string(),
        };
        let result = transform_static_classes(&file, 0, super::Instant::now());
        let diagnostics = lines(&result).join("\n");

        let szr_lines: Vec<u32> = located(&result, &file.source, r#"{"site":"szr","#)
            .iter()
            .map(|(_, line, _)| *line)
            .collect();
        assert_eq!(szr_lines, [2, 3, 4], "{diagnostics}");
        let szv = located(&result, &file.source, r#"{"site":"szv","#);
        assert_eq!(szv.len(), 1, "{diagnostics}");
        assert_eq!(szv[0].1, 5, "{diagnostics}");
        // The shape and the expression it names: the renderer words the
        // reason and the advice from them.
        assert_eq!(
            lines(&result),
            [
                r#"fallback-missing-css {"site":"szv","shape":"call","detail":"makeConfig","path":""}"#,
                r#"fallback-missing-css {"site":"szr","shape":"identifier","detail":"cfg","path":""}"#,
                r#"fallback-missing-css {"site":"szr","shape":"member","detail":"","path":""}"#,
                r#"fallback-missing-css {"site":"szr","shape":"other","detail":"AwaitExpression","path":""}"#,
            ]
        );
    }

    #[test]
    fn static_engine_names_the_disqualifying_config_path_for_a_known_szv_factory() {
        // `szr(t({...}))` where `t` IS an szv declared lines above used to
        // render "function call `t()` result is unknown" and suggest
        // converting to szv() — circular advice that cost a field user the
        // hunt for WHY the factory did not precompile. When the parser SAW
        // the declaration and disqualified its config, the diagnostic says
        // so and names the position in the config that disqualified.
        let file = TransformFile {
            filename: "/repo/src/Tag.tsx".to_string(),
            source: [
                "import { szr, szv } from 'csszyx';",
                "const t = szv({ base: { color: 'red-500' }, variants: { c: { blue: { color: pick() } } } });",
                "export const A = () => <div className={szr(t({ c: 'blue' }))} />;",
            ]
            .join("\n"),
        };
        let result = transform_static_classes(&file, 0, super::Instant::now());
        let diagnostics = lines(&result).join("\n");

        // The `szv-factory` shape and the path that disqualified are what the
        // sentence names; a generic `call` shape would give the old, circular
        // advice to convert to szv().
        let found = located(
            &result,
            &file.source,
            r#"fallback-missing-css {"site":"szr","shape":"szv-factory","detail":"t","path":"variants.c.blue.color"}"#,
        );
        assert_eq!(found.len(), 1, "{diagnostics}");
        assert_eq!((found[0].1, found[0].2), (3, 44), "{diagnostics}");
        assert_eq!(lines(&result).len(), 1, "{diagnostics}");
    }

    #[test]
    fn static_engine_names_the_szv_factory_from_an_sz_attribute_too() {
        // Same factory, same refusal, read from the attribute position instead
        // of szr. That position used to classify the call as a generic unknown
        // function, so one cause produced two explanations and the attribute's
        // named no position at all. The attribute is written BEFORE the
        // declaration here on purpose: the substitution runs after the walk, so
        // it must not depend on which one the parser reached first.
        let file = TransformFile {
            filename: "/repo/src/Tag.tsx".to_string(),
            source: [
                "import { szv } from 'csszyx';",
                "export const A = () => <div sz={t({ c: 'blue' })} />;",
                "const t = szv({ base: { color: 'red-500' }, variants: { c: { blue: { color: pick() } } } });",
            ]
            .join("\n"),
        };
        let result = transform_static_classes(&file, 0, super::Instant::now());
        let diagnostics = lines(&result).join("\n");

        let found = located(
            &result,
            &file.source,
            r#"fallback-nudge {"site":"sz","shape":"szv-factory","detail":"t","path":"variants.c.blue.color"}"#,
        );
        assert_eq!(found.len(), 1, "{diagnostics}");
        assert_eq!((found[0].1, found[0].2), (2, 33), "{diagnostics}");
        assert_eq!(lines(&result).len(), 1, "{diagnostics}");
    }

    #[test]
    fn static_engine_keeps_the_generic_call_advice_for_an_unknown_callee() {
        // The boundary of the substitution: a function this parse never saw
        // declared as szv has no config to point at, so inventing a path would
        // be worse than the generic advice.
        let file = TransformFile {
            filename: "/repo/src/Tag.tsx".to_string(),
            source: [
                "import { szv } from 'csszyx';",
                "const t = szv({ base: { color: 'red-500' }, variants: { c: { blue: { color: 'blue-500' } } } });",
                "export const A = () => <div sz={mk()} />;",
            ]
            .join("\n"),
        };
        let result = transform_static_classes(&file, 0, super::Instant::now());
        let diagnostics = lines(&result).join("\n");

        assert_eq!(
            diagnostics,
            r#"fallback-nudge {"site":"sz","shape":"call","detail":"mk","path":""}"#
        );
    }

    #[test]
    fn static_engine_names_the_enclosing_object_when_a_nested_shape_has_no_key() {
        // A spread and a bigint key carry no name to report, so the walk names
        // the object holding them. The path has to keep the nesting: reporting
        // a bare "config" for something buried three levels down sends the
        // author back to the top of a factory they already read.
        for (source_line, expected) in [
            (
                "const t = szv({ variants: { c: { blue: { ...base } } } });",
                r#"fallback-missing-css {"site":"szr","shape":"szv-factory","detail":"t","path":"variants.c.blue"}"#,
            ),
            (
                "const t = szv({ variants: { c: { blue: { 1n: 4 } } } });",
                r#"fallback-missing-css {"site":"szr","shape":"szv-factory","detail":"t","path":"variants.c.blue"}"#,
            ),
            (
                "const t = szv({ ...spread });",
                r#"fallback-missing-css {"site":"szr","shape":"szv-factory","detail":"t","path":"config"}"#,
            ),
        ] {
            let file = TransformFile {
                filename: "/repo/src/Nested.tsx".to_string(),
                source: [
                    "import { szr, szv } from 'csszyx';",
                    source_line,
                    "export const A = () => <div className={szr(t({ c: 'blue' }))} />;",
                ]
                .join("\n"),
            };
            let result = transform_static_classes(&file, 0, super::Instant::now());
            let diagnostics = lines(&result).join("\n");
            assert_eq!(
                diagnostics, expected,
                "expected {expected} for {source_line}"
            );
        }
    }

    #[test]
    fn a_factory_the_build_read_is_not_reported_when_it_reads_no_table() {
        // Each keeps its call: an extra reference, a variant that replaces a
        // base value, a key no table can place. Every class they write was
        // collected at the declaration, so the call loses nothing.
        for (config, uses) in [
            (
                "{ variants: { c: { blue: { bg: 'blue-500' } } } }",
                "console.log(t);",
            ),
            (
                "{ base: { p: 1 }, variants: { c: { blue: { p: 2 } } } }",
                "",
            ),
            (
                "{ base: { group: 'x' }, variants: { c: { blue: { p: 2 } } } }",
                "",
            ),
        ] {
            let file = TransformFile {
                filename: "/repo/src/Ok.tsx".to_string(),
                source: format!(
                    "import {{ szr, szv }} from 'csszyx';\nconst t = szv({config});\n{uses}\n\
                     export const A = () => <div className={{szr(t({{ c: 'blue' }}))}} />;\n\
                     export const B = () => <div sz={{t({{ c: 'blue' }})}} />;"
                ),
            };
            let result = transform_static_classes(&file, 0, super::Instant::now());

            assert!(
                result.code.contains("szr(t({ c: 'blue' }))"),
                "{}",
                result.code
            );
            assert_eq!(lines(&result), Vec::<String>::new(), "{config}");
        }
    }

    #[test]
    fn a_factory_whose_branches_fuse_is_named_at_each_call() {
        // The runtime writes `bg-blue-500/50`, which no branch holds.
        let file = TransformFile {
            filename: "/repo/src/Fused.tsx".to_string(),
            source: [
                "import { szr, szv } from 'csszyx';",
                "const t = szv({ base: { bg: { color: 'red-500', op: 50 } }, variants: { c: { blue: { bg: { color: 'blue-500' } } } } });",
                "export const A = () => <div className={szr(t({ c: 'blue' }))} />;",
                "export const B = () => <div sz={t({ c: 'blue' })} />;",
            ]
            .join("\n"),
        };
        let result = transform_static_classes(&file, 0, super::Instant::now());

        assert_eq!(
            lines(&result),
            [
                r#"fallback-nudge {"site":"sz","shape":"szv-factory","detail":"t","path":"base.bg"}"#,
                r#"fallback-missing-css {"site":"szr","shape":"szv-factory","detail":"t","path":"base.bg"}"#,
            ]
        );
    }

    #[test]
    fn static_engine_names_an_imported_binding_apart_from_a_forwarded_prop() {
        // These two read alike in the AST and mean opposite things. An import
        // is a module-level value this build tried to read and could not, so
        // nothing collected its classes; a forwarded prop belongs to the
        // caller, whose literal is collected where the caller writes it. The
        // wording has to separate them, because the bundler routes production
        // reporting on exactly that difference.
        let file = TransformFile {
            filename: "/repo/src/Imports.tsx".to_string(),
            source: [
                "import { cardSz } from './styles';",
                "import fallbackSz from './fallback';",
                "import * as S from './all';",
                "export const A = () => <div sz={cardSz} />;",
                "export const B = () => <div sz={fallbackSz} />;",
                "export const C = () => <div sz={S.cardSz} />;",
                "export const D = ({ sz }) => <div sz={sz} />;",
                // Parentheses, a computed member, and an szr argument: the
                // same question asked through three more shapes, because each
                // reaches the classifier by its own arm.
                "export const E = () => <div sz={(cardSz)} />;",
                "export const F = () => <div sz={S['cardSz']} />;",
                "export const G = szr(cardSz);",
            ]
            .join("\n"),
        };
        let result = transform_static_classes(&file, 0, super::Instant::now());
        let diagnostics = lines(&result).join("\n");

        // Each import is named by its `import` shape, which is what the
        // renderer words as an imported binding with its own advice. The
        // forwarded prop keeps the `identifier` shape, and must not be
        // reported as an import just because it is also unresolved. The szr
        // site maps the same shape, so an import reaching it is named there too.
        assert_eq!(
            lines(&result),
            [
                r#"fallback-missing-css {"site":"sz","shape":"import","detail":"cardSz","path":""}"#,
                r#"fallback-missing-css {"site":"sz","shape":"import","detail":"fallbackSz","path":""}"#,
                r#"fallback-missing-css {"site":"sz","shape":"import","detail":"S","path":""}"#,
                r#"fallback-missing-css {"site":"sz","shape":"import","detail":"cardSz","path":""}"#,
                r#"fallback-missing-css {"site":"sz","shape":"import","detail":"S","path":""}"#,
                r#"fallback-nudge {"site":"sz","shape":"identifier","detail":"sz","path":""}"#,
                r#"fallback-missing-css {"site":"szr","shape":"import","detail":"cardSz","path":""}"#,
            ],
            "{diagnostics}"
        );
    }

    #[test]
    fn static_engine_reports_unknown_mask_members() {
        let file = TransformFile {
            filename: "/repo/src/Mask.tsx".to_string(),
            source: "export const A = () => <div sz={{ maskLinear: { form: '20%' } }} />;"
                .to_string(),
        };
        let result = transform_static_classes(&file, 0, super::Instant::now());
        assert_eq!(
            lines(&result),
            [
                r#"unknown-field {"owner":"maskLinear","member":"form","allowed":["angle","from","to","t","r","b","l","x","y"]}"#
            ]
        );
    }

    #[test]
    fn static_engine_names_a_value_outside_a_closed_enum() {
        // The four keys that spell their value as the class itself. An
        // unrecognised one used to ship verbatim as a bare class name, which
        // in a hybrid app can MATCH a rule the author never meant.
        for (key, value, bare) in [
            ("display", "bogus", "bogus"),
            ("position", "bogus", "bogus"),
            ("visibility", "bogus", "bogus"),
            ("isolation", "bogus", "isolation-bogus"),
        ] {
            let file = TransformFile {
                filename: "/repo/src/App.tsx".to_string(),
                source: format!("export const A = () => <div sz={{{{ {key}: '{value}' }}}} />;"),
            };
            let result = transform_static_classes(&file, 0, super::Instant::now());
            // The legal set and the class still emitted are the registry's
            // to name, from the key and the value.
            assert_eq!(
                lines(&result),
                [format!(
                    r#"closed-enum-value {{"form":"dead","key":"{key}","value":"{value}"}}"#
                )]
            );
            // Still emitted, as before the diagnostic existed: the collectors
            // do not reach every site the lowering does, and a drop where the
            // diagnostic cannot follow would be a silent loss.
            assert!(
                result.code.contains(&format!("className=\"{bare}\"")),
                "{}",
                result.code
            );
        }
    }

    #[test]
    fn a_slash_opacity_string_on_a_colour_key_is_written_and_reported() {
        // The object form is the one spelling of an opacity (ADR 0037 §8): the
        // class is written as given (ADR 0036) and the slash is reported, a
        // slash inside a colour function and a fraction aside.
        let file = TransformFile {
            filename: "/repo/src/App.tsx".to_string(),
            source: [
                "export const A = () => <div sz={{ bg: 'red-500/50!', p: 2,",
                "  hover: { from: 'blue-500/20' }, data: { x: { bg: 'red-500/5' } },",
                "  fill: '#f00/[0.3]', color: 'rgb(255_0_0/50%)', stroke: '1/2',",
                "  outlineColor: 'red-500/[50%]', focus: { bg: 'linear-to-r/oklch', color: 'red-500/40' },",
                // A key that takes no colour, and a value the bracket lane claims.
                "  p: 'red-500/50', caret: '[#f00]/[50%]',",
                // A colour on a shadow key: its help names the colour key.
                "  shadow: 'red-500/50' }} />;",
            ]
            .join("\n"),
        };
        let result = transform_static_classes(&file, 0, super::Instant::now());
        assert_eq!(
            lines(&result),
            [
                r#"slash-opacity-string {"form":"same-key","key":"bg","member":"color","color":"red-500","opacity":"50","op":"50","important":"!"}"#,
                r#"slash-opacity-string {"form":"same-key","key":"from","member":"color","color":"blue-500","opacity":"20","op":"20"}"#,
                r#"slash-opacity-string {"form":"same-key","key":"bg","member":"color","color":"red-500","opacity":"5","op":"5"}"#,
                r##"slash-opacity-string {"form":"same-key","key":"fill","member":"color","color":"#f00","opacity":"[0.3]","op":"30"}"##,
                r#"slash-opacity-string {"form":"same-key","key":"outlineColor","member":"color","color":"red-500","opacity":"[50%]","op":"'50%'"}"#,
                r#"slash-opacity-string {"form":"same-key","key":"color","member":"color","color":"red-500","opacity":"40","op":"40"}"#,
                r#"slash-opacity-string {"form":"colour-key","key":"shadow","member":"color","owner":"shadowColor","color":"red-500","opacity":"50","op":"50"}"#,
                r##"bracketed-value {"form":"escape","key":"caret","value":"[#f00]/[50%]","inner":"#f00]/[50%"}"##,
                // A fact for the build's oracle, not a finding.
                r#"underscore-space {"key":"color","value":"rgb(255_0_0/50%)","className":"text-[rgb(255_0_0/50%)]"}"#,
            ]
        );
        for class in [
            "bg-red-500/50!",
            "hover:from-blue-500/20",
            "data-[x]:bg-red-500/5",
        ] {
            assert!(result.code.contains(class), "{class}\n{}", result.code);
        }
    }

    #[test]
    fn a_shadow_size_is_reported_as_the_same_value_on_its_key() {
        // The runtime lowers `size` through the key's string lane and reports
        // it there; the engine reports it as `key: size` would be, at the
        // size, once, and nothing for a size that is fine or for a colour.
        let file = TransformFile {
            filename: "/repo/src/App.tsx".to_string(),
            source: [
                "export const A = () => <div sz={{ shadow: { size: '[a', op: 50 },",
                "  hover: { textShadow: { size: '[1/2]', op: 50 } },",
                "  dropShadow: { size: 'sm/50', op: 20 },",
                "  insetShadow: { size: 'sm', op: 25 }, bg: { color: '[a', op: 5 },",
                "  ring: { size: '[a]' }, textShadow: { size: '(--t)', op: 50 } }} />;",
            ]
            .join("\n"),
        };
        let result = transform_static_classes(&file, 0, super::Instant::now());
        assert_eq!(
            lines(&result),
            [
                r#"property-object {"key":"ring","nestedKeys":["size"]}"#,
                r#"color-slash-opacity {"form":"op-given","key":"dropShadow","member":"size","base":"sm","opacity":"50","op":"20"}"#,
                r#"bracketed-value {"form":"escape","key":"shadow","value":"[a","inner":"[a"}"#,
                r#"bracketed-value {"form":"unwrap","key":"textShadow","value":"[1/2]","inner":"1/2"}"#,
                r#"bracketed-value {"form":"unwrap","key":"textShadow","value":"(--t)","inner":"--t"}"#,
            ]
        );
        assert!(
            result.code.contains("inset-shadow-sm/25"),
            "{}",
            result.code
        );
    }

    #[test]
    fn static_engine_names_a_gradient_layer_written_on_mask() {
        // The layers moved to maskLinear / maskRadial / maskConic, so the
        // lowering emits nothing for one on `mask`. A drop with nothing said is
        // missing output; the runtime channel names it with this text.
        let file = TransformFile {
            filename: "/repo/src/App.tsx".to_string(),
            source: [
                "export const A = () => <div sz={{ mask: 'linear-45!', p: 2,",
                "  hover: { mask: 'radial' }, maskLinear: { from: '20%' } }} />;",
            ]
            .join("\n"),
        };
        let result = transform_static_classes(&file, 0, super::Instant::now());
        assert_eq!(
            lines(&result),
            [
                r#"moved-value {"form":"mask-layer","key":"mask","value":"linear-45","layerKey":"maskLinear"}"#,
                r#"moved-value {"form":"mask-layer","key":"mask","value":"radial","layerKey":"maskRadial"}"#,
            ]
        );
        assert_eq!(
            located(&result, &file.source, "mask-layer")
                .iter()
                .map(|(_, line, _)| *line)
                .collect::<Vec<_>>(),
            [1, 2]
        );
        assert_eq!(
            result
                .issues
                .iter()
                .map(|issue| issue.code)
                .collect::<Vec<_>>(),
            [crate::transform::DiagnosticCode::MovedValue; 2]
        );
    }

    #[test]
    fn a_runtime_value_takes_the_type_hint_its_key_takes() {
        // `bg-(--v)` is a background colour and `shadow-(--v)` the shadow
        // itself, so the hoisted variable carries the hint a static `--x` does.
        let file = TransformFile {
            filename: "/repo/src/App.tsx".to_string(),
            source: "export const A = ({ x }) => <div sz={{ bgPos: x, shadowColor: x, p: x }} />;"
                .to_string(),
        };
        let result = transform_static_classes(&file, 0, super::Instant::now());
        assert!(
            result.code.contains(
                "bg-(position:--_sz-bg-pos) shadow-(color:--_sz-shadow-color) p-(--_sz-p)"
            ),
            "{}",
            result.code
        );
    }

    #[test]
    fn static_engine_reads_the_important_modifier_on_a_closed_enum() {
        // `flex!` is a legal value with a legal class suffix. The lowering
        // splits the bang off before its lookup; the collector must too, or
        // it reports a class the build just emitted correctly.
        let file = TransformFile {
            filename: "/repo/src/App.tsx".to_string(),
            source:
                "export const A = () => <div sz={{ display: 'flex!', position: 'absolute!' }} />;"
                    .to_string(),
        };
        let result = transform_static_classes(&file, 0, super::Instant::now());
        assert!(result.code.contains("flex! absolute!"), "{}", result.code);
        assert!(lines(&result).is_empty(), "{:?}", lines(&result));
    }

    #[test]
    fn static_engine_names_an_owned_key_under_a_min_or_max_breakpoint() {
        // `min` / `max` hold breakpoint names the project defines, which are
        // not judged — but the object each one holds is walked, as the runtime
        // lane walks it, so the two lanes report the same site.
        let file = TransformFile {
            filename: "/repo/src/App.tsx".to_string(),
            source: "export const A = () => <div sz={{ min: { md: { '--v-y': { p: 2 } } } }} />;"
                .to_string(),
        };
        let result = transform_static_classes(&file, 0, super::Instant::now());
        assert!(result.code.contains("min-md:--v-y:p-2"), "{}", result.code);
        assert_eq!(lines(&result), [r#"non-variant-object {"key":"--v-y"}"#]);
    }

    #[test]
    fn the_closed_enum_tables_agree_on_which_keys_are_closed() {
        // The diagnostic reads the legal set with `unwrap_or_default`, on the
        // grounds that the collector has already proved the key is a closed
        // enum. If the two generated tables ever disagreed, that would print an
        // empty list instead of failing — so the agreement is the assertion.
        for key in [
            "display",
            "position",
            "visibility",
            "isolation",
            "p",
            "bg",
            "hover",
        ] {
            assert_eq!(
                super::super::generated::tables::is_closed_enum_key(key),
                super::super::generated::tables::closed_enum_values(key).is_some(),
                "{key}"
            );
        }
    }

    #[test]
    fn static_engine_keeps_quiet_for_a_value_inside_a_closed_enum() {
        let file = TransformFile {
            filename: "/repo/src/App.tsx".to_string(),
            source: "export const A = () => <div sz={{ display: 'none', position: 'sticky' }} />;"
                .to_string(),
        };
        let result = transform_static_classes(&file, 0, super::Instant::now());
        assert!(result.code.contains("hidden sticky"), "{}", result.code);
        assert!(lines(&result).is_empty(), "{:?}", lines(&result));
    }

    #[test]
    fn static_engine_names_a_csszyx_owned_key_holding_an_object() {
        for (key, source) in [
            (
                "--v-x",
                "export const A = () => <div sz={{ '--v-x': { p: 4 } }} />;",
            ),
            (
                "container",
                "export const A = () => <div sz={{ container: { sm: { p: 4 } } }} />;",
            ),
        ] {
            let file = TransformFile {
                filename: "/repo/src/App.tsx".to_string(),
                source: source.to_string(),
            };
            let result = transform_static_classes(&file, 0, super::Instant::now());
            assert_eq!(
                lines(&result),
                [format!(r#"non-variant-object {{"key":"{key}"}}"#)]
            );
            // Still emitted: dropping it would be a second behaviour change on
            // a shape the diagnostic already covers.
            assert!(result.code.contains(&format!("{key}:")), "{}", result.code);
        }
    }

    #[test]
    fn static_engine_leaves_the_open_variant_namespace_alone() {
        // A project declares its own breakpoints in `@theme` and its own
        // variants with `@custom-variant`, neither of which this engine reads,
        // so a name it does not know is not evidence of a typo. Warning on
        // these was measured in the field as worse than silence.
        for source in [
            "export const A = () => <div sz={{ tablet: { p: 4 } }} />;",
            "export const A = () => <div sz={{ 'desktop-sm': { p: 4 } }} />;",
            "export const A = () => <div sz={{ has: { img: { p: 4 } } }} />;",
            "export const A = () => <div sz={{ supports: { 'display:grid': { p: 4 } } }} />;",
            "export const A = () => <div sz={{ '--v-x': '0.18' }} />;",
            "export const A = () => <div sz={{ container: true }} />;",
        ] {
            let file = TransformFile {
                filename: "/repo/src/App.tsx".to_string(),
                source: source.to_string(),
            };
            let result = transform_static_classes(&file, 0, super::Instant::now());
            assert!(
                !lines(&result)
                    .iter()
                    .any(|diagnostic| diagnostic.starts_with("non-variant-object ")),
                "{source}: {:?}",
                lines(&result)
            );
        }
    }

    #[test]
    fn static_engine_reports_only_unsafe_style_spread_collisions() {
        for source in [
            "const A=({width,props})=><div sz={{w:width}} {...props}/>;",
            "const A=({width,cond,rest})=><div sz={{w:width}} {...(cond?{...rest}:{})}/>;",
            "const A=({width,key,value})=><div sz={{w:width}} {...{[key]:value}}/>;",
            "const A=({width,a,b})=><div sz={{w:width}} {...a} {...b}/>;",
        ] {
            let result = transform_static_classes(
                &TransformFile {
                    filename: "/repo/src/App.tsx".to_string(),
                    source: source.to_string(),
                },
                0,
                super::Instant::now(),
            );

            assert!(
                lines(&result)
                    .iter()
                    .any(|diagnostic| diagnostic == "style-override {}"),
                "{source}"
            );
        }

        for source in [
            "const A=({width})=><div sz={{w:width}} {...{}}/>;",
            "const A=({width,base})=><div sz={{w:width}} {...{style:base}}/>;",
            "const A=({width,cond})=><div sz={{w:width}} {...(cond?{}:{})}/>;",
            "const A=({width,cond,f})=><div sz={{w:width}} {...(cond&&{onClick:f})}/>;",
            "const A=({width,cond,f})=><div sz={{w:width}} {...(cond?{onClick:f}:null)}/>;",
            // An element inside the spread is rewritten on its own, beside
            // the style the spread takes.
            "const A=({width})=><div sz={{w:width}} {...{icon:<i sz={{p:2}}/>}}/>;",
            "const A=({width,c})=><div sz={{w:width}} {...(c&&{icon:<i sz={{p:2}}/>})}/>;",
            "const A=({width,c})=><div {...(c&&{icon:<i/>})} sz={{w:width}}/>;",
            // Wholly static sz beside an opaque spread. This is the single
            // most common shape in a component library, and it emits no style
            // attribute at all, so there is nothing for the spread to
            // override. Warning here would train authors to ignore the
            // message on the elements where it does mean something. The other
            // negative cases above are rejected earlier by the safe-spread
            // check, so this one is what pins the emits-no-style condition.
            "const A=({props})=><div sz={{p:4}} {...props}/>;",
        ] {
            let result = transform_static_classes(
                &TransformFile {
                    filename: "/repo/src/App.tsx".to_string(),
                    source: source.to_string(),
                },
                0,
                super::Instant::now(),
            );

            assert!(
                lines(&result)
                    .iter()
                    .all(|diagnostic| diagnostic != "style-override {}"),
                "{source}"
            );
        }
    }

    #[test]
    fn static_engine_rewrites_single_static_sz_attribute() {
        let file = TransformFile {
            filename: "/repo/src/App.tsx".to_string(),
            source: "export const App = () => <div sz={{ start: 4, hover: { bg: 'red-500' } }} />;"
                .to_string(),
        };

        let result = transform_static_classes(&file, 0, super::Instant::now());

        assert_eq!(
            result.code,
            "export const App = () => <div className=\"start-4 hover:bg-red-500\" />;"
        );
        assert!(result.metadata.transformed);
        assert_eq!(result.metadata.producer, TransformProducer::Rust);
        assert_eq!(result.parser_path, ParserPath::Static);
        assert_eq!(result.classes, ["start-4", "hover:bg-red-500"]);
        assert_eq!(result.metadata.timings.total_ns > 0, HAS_CLOCK);
        assert_eq!(result.metadata.timings.parse_ns > 0, HAS_CLOCK);
        assert_eq!(result.metadata.timings.scope_ns > 0, HAS_CLOCK);
        assert_eq!(result.metadata.timings.ir_ns > 0, HAS_CLOCK);
        assert_eq!(result.metadata.timings.lower_ns > 0, HAS_CLOCK);
        assert_eq!(result.metadata.timings.rewrite_ns > 0, HAS_CLOCK);
        assert_eq!(result.raw_class_names, [] as [String; 0]);
        assert_eq!(lines(&result), [] as [String; 0]);
        assert_eq!(result.recovery_tokens, []);
    }

    #[test]
    fn transform_file_uses_ast_free_path_for_flat_static_sz_attribute() {
        let file = TransformFile {
            filename: "/repo/src/App.tsx".to_string(),
            source: "export const App = () => <div id=\"x\" sz={{ p: 4, bg: 'red-500', fontStyle: 'italic' }} />;"
                .to_string(),
        };

        let result = transform_file(&file);

        assert_eq!(
            result.code,
            "export const App = () => <div id=\"x\" className=\"p-4 bg-red-500 italic\" />;"
        );
        assert!(result.metadata.transformed);
        assert_eq!(result.parser_path, ParserPath::FastRegex);
        assert_eq!(result.classes, ["p-4", "bg-red-500", "italic"]);
        assert_eq!(result.metadata.timings.parse_ns, 0);
        assert_eq!(result.metadata.timings.scope_ns, 0);
        assert_eq!(result.metadata.timings.ir_ns, 0);
        assert_eq!(result.metadata.timings.triage_ns > 0, HAS_CLOCK);
        assert_eq!(result.metadata.timings.total_ns > 0, HAS_CLOCK);
        assert_eq!(result.metadata.timings.lower_ns > 0, HAS_CLOCK);
        assert_eq!(result.metadata.timings.rewrite_ns > 0, HAS_CLOCK);
    }

    #[test]
    fn component_szs_rewrite_survives_a_static_sz_sibling() {
        // Field-reported: a component `szs` slot map next to a sibling element
        // carrying a static `sz` object routed the file to the AST-free lane,
        // which cannot perform the `szs` -> `szsc` rewrite — the raw `szs`
        // prop survived into the output and the slot override was silently
        // dropped. All three shapes must compile the rewrite; the sibling
        // shape must take the parser path to get it.
        let shapes = [
            "const C = () => <Popup szs={{ body: { p: 0 } }}><Box>x</Box></Popup>;",
            "const C = () => <Popup szs={{ body: { p: 0 } }}><Box sz={{ p: 4 }}>x</Box></Popup>;",
            "const C = () => <Popup sz={{ p: 4 }} szs={{ body: { p: 0 } }}><Box>x</Box></Popup>;",
        ];

        for source in shapes {
            let result = transform_file(&TransformFile {
                filename: "/repo/src/App.tsx".to_string(),
                source: source.to_string(),
            });

            assert_eq!(
                result.parser_path,
                ParserPath::Static,
                "expected the parser path for: {source}"
            );
            assert!(
                result.code.contains("szsc={{ body:"),
                "expected a compiled szsc slot prop for: {source}\ngot: {}",
                result.code
            );
            assert!(
                !result.code.contains("szs={{ body"),
                "expected the raw szs prop to be rewritten for: {source}\ngot: {}",
                result.code
            );
        }
    }

    #[test]
    fn static_engine_collects_existing_classes_without_rewriting_source() {
        let file = TransformFile {
            filename: "/repo/src/App.tsx".to_string(),
            source: "export const App = () => <div className=\"block\" sz={{ p: 4 }} />;"
                .to_string(),
        };

        let result = transform_static_classes(&file, 0, super::Instant::now());

        assert_eq!(
            result.code,
            "export const App = () => <div className=\"block p-4\" />;"
        );
        assert!(result.metadata.transformed);
        assert_eq!(result.classes, ["p-4"]);
        assert_eq!(result.raw_class_names, ["block"]);
    }

    #[test]
    fn static_engine_keeps_parse_diagnostics_in_result_contract() {
        let file = TransformFile {
            filename: "/repo/src/App.tsx".to_string(),
            source: "export const App = () => <div sz={{ p: }} />;".to_string(),
        };

        let result = transform_static_classes(&file, 0, super::Instant::now());

        let diagnostics = lines(&result);
        assert_eq!(diagnostics.len(), 1, "{diagnostics:?}");
        assert!(diagnostics[0].starts_with(r#"parse-error {"form":"syntax","message":"#));
        assert_eq!(result.classes, [] as [String; 0]);
        assert!(!result.metadata.transformed);
    }

    #[test]
    fn static_engine_emits_runtime_helper_for_dynamic_sz_identifier() {
        let file = TransformFile {
            filename: "/repo/src/App.tsx".to_string(),
            source: "export const App = ({ styles }) => <div sz={styles} />;".to_string(),
        };

        let result = transform_static_classes(&file, 0, super::Instant::now());

        assert_eq!(
            result.code,
            "export const App = ({ styles }) => <div className={_sz(styles)} />;"
        );
        assert!(result.metadata.transformed);
        assert!(result.metadata.uses_runtime);
        assert_eq!(result.classes, [] as [String; 0]);
        assert_eq!(
            lines(&result),
            [r#"fallback-nudge {"site":"sz","shape":"identifier","detail":"styles","path":""}"#]
        );
        assert_eq!(positions(&result, &file.source), [(1, 45)]);
    }

    #[test]
    fn static_engine_rewrites_static_and_runtime_fallback_elements_together() {
        let file = TransformFile {
            filename: "/repo/src/App.tsx".to_string(),
            source:
                "export const App = ({ styles }) => <><div sz={{ p: 4 }} /><span sz={styles} /></>;"
                    .to_string(),
        };

        let result = transform_static_classes(&file, 0, super::Instant::now());

        assert_eq!(
            result.code,
            "export const App = ({ styles }) => <><div className=\"p-4\" /><span className={_sz(styles)} /></>;"
        );
        assert!(result.metadata.transformed);
        assert!(result.metadata.uses_runtime);
        assert_eq!(result.classes, ["p-4"]);
        assert_eq!(
            lines(&result),
            [r#"fallback-nudge {"site":"sz","shape":"identifier","detail":"styles","path":""}"#]
        );
        assert_eq!(positions(&result, &file.source), [(1, 69)]);
    }

    #[test]
    fn static_engine_reports_ast_budget_without_rewrite() {
        let source = format!(
            "export const App = () => <>{}</>;",
            "<span />".repeat(crate::transform::parser::AST_BUDGET + 1)
        );
        let file = TransformFile {
            filename: "/repo/src/App.tsx".to_string(),
            source,
        };

        let result = transform_static_classes(&file, 0, super::Instant::now());

        assert_eq!(result.code, file.source);
        assert!(!result.metadata.transformed);
        assert!(result.metadata.ast_budget_exceeded);
        assert!(lines(&result)
            .iter()
            .any(|diagnostic| diagnostic == r#"ast-budget {"form":"transform"}"#));
    }

    #[test]
    fn budget_exceeded_file_contributes_no_partial_classes() {
        // szv catalog at the TOP so a partial walk WOULD have collected it —
        // the result must still be empty: partial safelists are silent wrong
        // CSS under `source(none)`.
        let source = format!(
            "import {{ szv }} from 'csszyx';\n\
             const controlSz = szv({{ variants: {{ layout: {{ a: {{ mx: 0, my: 4 }} }} }} }});\n\
             export const App = () => <>{}</>;",
            "<span className=\"cell\" />".repeat(crate::transform::parser::AST_BUDGET)
        );
        let file = TransformFile {
            filename: "/repo/src/Big.tsx".to_string(),
            source,
        };

        let result = transform_static_classes(&file, 0, super::Instant::now());

        assert!(result.metadata.ast_budget_exceeded);
        assert!(result.classes.is_empty(), "partial classes must be dropped");
        assert!(
            result.raw_class_names.is_empty(),
            "partial raw class names must be dropped"
        );
    }

    #[test]
    fn ast_budget_option_reaches_the_parser() {
        let source = format!(
            "import {{ szv }} from 'csszyx';\n\
             export const App = () => <>{}</>;\n\
             const controlSz = szv({{ variants: {{ layout: {{ a: {{ mx: 0, my: 4 }} }} }} }});",
            "<span />".repeat(crate::transform::parser::AST_BUDGET)
        );
        let file = TransformFile {
            filename: "/repo/src/Big.tsx".to_string(),
            source,
        };

        // Default budget: too big → no classes.
        let default_result = transform_static_classes(&file, 0, super::Instant::now());
        assert!(default_result.metadata.ast_budget_exceeded);
        assert_eq!(default_result.classes, [] as [String; 0]);

        // Raised budget (build.astBudgetLimit): full extraction, mx-0 included.
        let raised = transform_static_classes_with_options(
            &file,
            0,
            super::Instant::now(),
            TransformOptions {
                ast_budget: Some(crate::transform::parser::AST_BUDGET * 20),
                ..TransformOptions::default()
            },
        );
        assert!(!raised.metadata.ast_budget_exceeded);
        assert!(raised.classes.iter().any(|class| class == "mx-0"));
    }

    #[test]
    fn static_engine_emits_runtime_helper_for_conditional_spread() {
        let file = TransformFile {
            filename: "/repo/src/App.tsx".to_string(),
            source: "const BASE = { p: 4 } as const;\nconst X = ({ big }) => <div sz={{ ...BASE, ...(big ? { p: 8 } : {}) }} />;"
                .to_string(),
        };

        let result = transform_static_classes(&file, 0, super::Instant::now());

        assert_eq!(
            result.code,
            "const BASE = { p: 4 } as const;\nconst X = ({ big }) => <div className={_sz({ ...BASE, ...(big ? { p: 8 } : {}) })} />;"
        );
        assert!(result.metadata.transformed);
        assert!(result.metadata.uses_runtime);
        assert_eq!(result.classes, ["p-4", "p-8"]);
        // A top-level spread forces the runtime fallback, so it now surfaces the
        // build-log spread diagnostic (the dev-assert fires for the same shape).
        assert!(
            lines(&result).iter().any(|d| d == "unresolvable-spread {}"),
            "{:?}",
            lines(&result)
        );
    }

    #[test]
    fn static_engine_reads_a_value_off_a_local_constant_map() {
        // A design-token map read by member access. The bare identifier form of
        // the same constant already folds, so the value being reachable is not
        // in question — only the indexing step was.
        let file = TransformFile {
            filename: "/repo/src/App.tsx".to_string(),
            source: "const LAYER = { appChrome: 10 } as const;\nconst X = () => <div sz={{ z: LAYER.appChrome }} />;".to_string(),
        };

        let result = transform_static_classes(&file, 0, super::Instant::now());

        assert_eq!(
            result.code,
            "const LAYER = { appChrome: 10 } as const;\nconst X = () => <div className=\"z-10\" />;"
        );
        assert_eq!(result.classes, vec![String::from("z-10")]);
        assert!(!result.metadata.uses_runtime);
    }

    #[test]
    fn static_engine_reads_through_a_nested_constant_map() {
        // The read resolves its object half through the same walk, so a map of
        // maps costs no extra machinery. Pinned because token files are
        // routinely grouped one level deeper than they are consumed.
        let file = TransformFile {
            filename: "/repo/src/App.tsx".to_string(),
            source: "const T = { c: { brand: 'blue-500' } } as const;\nconst X = () => <div sz={{ bg: T.c.brand }} />;".to_string(),
        };

        let result = transform_static_classes(&file, 0, super::Instant::now());

        assert_eq!(result.classes, vec![String::from("bg-blue-500")]);
    }

    #[test]
    fn static_engine_will_not_read_a_member_off_a_scalar_constant() {
        // The name resolves, but to a string rather than a map, so there is no
        // property to read. `length` is a real value at run time and inventing
        // one here would be a different answer than the program's.
        let file = TransformFile {
            filename: "/repo/src/App.tsx".to_string(),
            source: "const S = 'abc';\nconst X = () => <div sz={{ z: S.length }} />;".to_string(),
        };

        let result = transform_static_classes(&file, 0, super::Instant::now());

        assert!(result.code.contains("style={{\"--_sz-z\": S.length}}"));
        assert!(result.classes.iter().all(|class| class != "z-3"));
    }

    #[test]
    fn a_custom_property_key_with_a_runtime_value_is_a_bracketed_declaration() {
        // The static form `{ '--ring': '4px' }` is `[--ring:4px]`; the runtime
        // form has to be the same declaration reading the hoisted variable,
        // `[--ring:var(--_sz---ring)]`. The generic `prefix-(var)` shape gave
        // `--ring-(--_sz---ring)`, which is not a Tailwind utility at all.
        let file = TransformFile {
            filename: "/repo/src/App.tsx".to_string(),
            source: "const X = ({ x }) => <div sz={{ '--ring': x, hover: { '--ring': x } }} />;"
                .to_string(),
        };

        let result = transform_static_classes(&file, 0, super::Instant::now());

        assert!(
            result.code.contains("\"--_sz---ring\": x"),
            "{}",
            result.code
        );
        assert!(
            result.code.contains("\"--_sz-hover---ring\": x"),
            "{}",
            result.code
        );
        assert_eq!(
            result.classes,
            vec![
                "[--ring:var(--_sz---ring)]".to_string(),
                "hover:[--ring:var(--_sz-hover---ring)]".to_string(),
            ]
        );
    }

    #[test]
    fn static_engine_will_not_read_a_map_declared_after_its_use() {
        // Reading it would answer with a value the reference cannot see. The
        // bare-identifier walk already refuses this, and the read inherits the
        // refusal by resolving its object half through that same walk.
        let file = TransformFile {
            filename: "/repo/src/App.tsx".to_string(),
            source: "const X = () => <div sz={{ z: LATER.appChrome }} />;\nconst LATER = { appChrome: 10 } as const;".to_string(),
        };

        let result = transform_static_classes(&file, 0, super::Instant::now());

        assert!(!result.classes.iter().any(|class| class == "z-10"));
    }

    #[test]
    fn static_engine_keeps_a_computed_member_on_the_runtime_path() {
        // The property is chosen at run time, so no build-time read of the map
        // can be right. This has to stay on the custom-property path.
        let file = TransformFile {
            filename: "/repo/src/App.tsx".to_string(),
            source: "const LAYER = { appChrome: 10 } as const;\nconst X = ({ k }) => <div sz={{ z: LAYER[k] }} />;".to_string(),
        };

        let result = transform_static_classes(&file, 0, super::Instant::now());

        assert!(result.code.contains("style={{\"--_sz-z\": LAYER[k]}}"));
        assert!(!result.classes.iter().any(|class| class == "z-10"));
    }

    #[test]
    fn static_engine_keeps_a_missing_member_on_the_runtime_path() {
        // Nothing to read: emitting a class from a key the map does not carry
        // would invent a value. The runtime path is the honest answer.
        let file = TransformFile {
            filename: "/repo/src/App.tsx".to_string(),
            source: "const LAYER = { appChrome: 10 } as const;\nconst X = () => <div sz={{ z: LAYER.missing }} />;".to_string(),
        };

        let result = transform_static_classes(&file, 0, super::Instant::now());

        assert!(result.code.contains("style={{\"--_sz-z\": LAYER.missing}}"));
        assert!(!result.classes.iter().any(|class| class == "z-10"));
    }

    #[test]
    fn static_engine_emits_runtime_helper_for_dynamic_identifier() {
        let file = TransformFile {
            filename: "/repo/src/App.tsx".to_string(),
            source: "const X = ({ styles }) => <div sz={styles} />;".to_string(),
        };

        let result = transform_static_classes(&file, 0, super::Instant::now());

        assert_eq!(
            result.code,
            "const X = ({ styles }) => <div className={_sz(styles)} />;"
        );
        assert!(result.metadata.transformed);
        assert!(result.metadata.uses_runtime);
        assert_eq!(result.classes, [] as [String; 0]);
        // The fallback matrix is a cross-artifact parity surface (ADR 0011):
        // this wording must be byte-identical across artifacts.
        assert_eq!(
            lines(&result),
            [r#"fallback-nudge {"site":"sz","shape":"identifier","detail":"styles","path":""}"#]
        );
        assert_eq!(positions(&result, &file.source), [(1, 36)]);
    }

    #[test]
    fn static_engine_emits_merge_helper_for_runtime_fallback_with_static_classname() {
        let file = TransformFile {
            filename: "/repo/src/App.tsx".to_string(),
            source: "const X = ({ styles }) => <div className=\"existing\" sz={styles} />;"
                .to_string(),
        };

        let result = transform_static_classes(&file, 0, super::Instant::now());

        assert_eq!(
            result.code,
            "const X = ({ styles }) => <div className={_szMerge(\"existing\", _sz(styles))} />;"
        );
        assert!(result.metadata.transformed);
        assert!(result.metadata.uses_runtime);
        assert!(result.metadata.uses_merge);
        assert_eq!(result.classes, [] as [String; 0]);
        assert_eq!(result.raw_class_names, ["existing"]);
        assert_eq!(
            lines(&result),
            [r#"fallback-nudge {"site":"sz","shape":"identifier","detail":"styles","path":""}"#]
        );
        assert_eq!(positions(&result, &file.source), [(1, 57)]);
    }

    #[test]
    fn static_engine_emits_merge_helper_for_runtime_fallback_with_dynamic_classname() {
        let file = TransformFile {
            filename: "/repo/src/App.tsx".to_string(),
            source: "const X = ({ styles }) => <div className={getClass()} sz={styles} />;"
                .to_string(),
        };

        let result = transform_static_classes(&file, 0, super::Instant::now());

        assert_eq!(
            result.code,
            "const X = ({ styles }) => <div className={_szMerge(getClass(), _sz(styles))} />;"
        );
        assert!(result.metadata.transformed);
        assert!(result.metadata.uses_runtime);
        assert!(result.metadata.uses_merge);
        assert_eq!(result.classes, [] as [String; 0]);
        assert_eq!(result.raw_class_names, [] as [String; 0]);
        // The className is a call result, so this is exactly the shape the
        // precedence advisory reports: `sz` is emitted last and wins, and
        // whatever `getClass()` returns is the losing side.
        assert_eq!(
            lines(&result),
            [
                r#"fallback-nudge {"site":"sz","shape":"identifier","detail":"styles","path":""}"#,
                "class-precedence {}",
            ]
        );
        assert_eq!(positions(&result, &file.source), [(1, 59), (1, 43)]);
    }

    #[test]
    fn static_engine_reports_an_element_carrying_two_sz_attributes() {
        // The shape is merged, not refused, so the note is advice: it names
        // the element, where it is, how many there were, and the array form
        // that says the same thing on purpose.
        let file = TransformFile {
            filename: "/repo/src/App.tsx".to_string(),
            source: "const X = () => <div sz={{ p: 4 }} sz={{ p: 2 }} />;\nconst Y = () => <span sz={{ m: 1 }} />;".to_string(),
        };

        let result = transform_static_classes(&file, 0, super::Instant::now());

        assert_eq!(
            result.code,
            "const X = () => <div className=\"p-2\" />;\nconst Y = () => <span className=\"m-1\" />;"
        );
        assert!(result.metadata.transformed);
        assert_eq!(result.classes, vec!["p-2".to_string(), "m-1".to_string()]);
        assert_eq!(
            lines(&result),
            [r#"duplicate-sz {"elementName":"div","count":2}"#]
        );
        assert_eq!(positions(&result, &file.source), [(1, 22)]);
    }

    #[test]
    fn static_engine_keeps_a_class_name_and_sz_a_spread_stands_between_apart() {
        // Each keeps its place; the one written first is the one the platform
        // replaces, so the note names it and what to write instead.
        let file = TransformFile {
            filename: "/repo/src/App.tsx".to_string(),
            source: "const X = (r) => <div className=\"card\" {...r} sz={{ p: 4 }} />;\nconst Y = (r) => <b sz={{ m: 1 }} {...r} className={c} />;\nconst Z = (r) => <i {...r} className=\"card\" sz={{ p: 4 }} />;".to_string(),
        };

        let result = transform_static_classes(&file, 0, super::Instant::now());

        assert_eq!(
            result.code,
            "const X = (r) => <div className=\"card\" {...r} className=\"p-4\" />;\nconst Y = (r) => <b className=\"m-1\" {...r} className={c} />;\nconst Z = (r) => <i {...r} className=\"card p-4\" />;"
        );
        assert_eq!(
            lines(&result),
            [
                r#"spread-split-class {"elementName":"div","classes":["card"],"szCount":0,"szAt":0,"spread":"r","parts":["'card'","r.className"]}"#,
                r#"spread-split-class {"elementName":"b","classes":[],"szCount":1,"szAt":0,"spread":"r","parts":["r.className","c"]}"#,
            ]
        );
        assert_eq!(positions(&result, &file.source), [(1, 23), (2, 21)]);
    }

    #[test]
    fn static_engine_names_an_expression_class_name_before_a_spread() {
        // The class name is quoted as written, expression and all; an sz array
        // beside a runtime class name has stated its order, so it gets no
        // precedence advice.
        let file = TransformFile {
            filename: "/repo/src/App.tsx".to_string(),
            source: "const X = (r) => <div className={c} {...r} sz={{ p: 4 }} />;\nconst Y = (r) => <b className={c} sz={[{ m: 1 }, r.x]} />;".to_string(),
        };

        let result = transform_static_classes(&file, 0, super::Instant::now());

        assert_eq!(
            lines(&result),
            [
                r#"spread-split-class {"elementName":"div","classes":["c"],"szCount":0,"szAt":0,"spread":"r","parts":["c","r.className"]}"#
            ]
        );
    }

    #[test]
    fn static_engine_names_a_spread_whose_name_holds_a_dollar() {
        let file = TransformFile {
            filename: "/repo/src/App.tsx".to_string(),
            source: "const X = ($rest) => <div className=\"card\" {...$rest} sz={{ p: 4 }} />;"
                .to_string(),
        };

        let result = transform_static_classes(&file, 0, super::Instant::now());

        assert_eq!(
            lines(&result),
            [
                r#"spread-split-class {"elementName":"div","classes":["card"],"szCount":0,"szAt":0,"spread":"$rest","parts":["'card'","$rest.className"]}"#
            ]
        );
    }

    #[test]
    fn static_engine_writes_the_help_from_what_the_element_holds() {
        // The attribute name the author wrote (`class` in Solid), an
        // expression on one line, a template literal quoted so its backticks
        // survive, and a spread that is not a plain name left unnamed.
        let file = TransformFile {
            filename: "/repo/src/App.tsx".to_string(),
            source: "const X = (p) => <div class=\"card\" {...p.rest} sz={{ p: 4 }} />;\nconst Y = (r) => <b className={cn(\n  'a',\n  'b'\n)} {...r} sz={{ p: 4 }} />;\nconst Z = (r) => <i className={`x ${y}`} {...(r ?? {})} sz={{ p: 4 }} />;".to_string(),
        };

        let result = transform_static_classes(&file, 0, super::Instant::now());

        assert_eq!(
            lines(&result),
            [
                r#"spread-split-class {"elementName":"div","classes":["card"],"szCount":0,"szAt":0,"spread":"p.rest","parts":["'card'","p.rest.class"]}"#,
                r#"spread-split-class {"elementName":"b","classes":["cn( 'a', 'b' )"],"szCount":0,"szAt":0,"spread":"r","parts":["cn( 'a', 'b' )","r.className"]}"#,
                r#"spread-split-class {"elementName":"i","classes":["`x ${y}`"],"szCount":0,"szAt":0,"parts":["`x ${y}`"]}"#,
            ]
        );
    }

    #[test]
    fn static_engine_writes_every_side_s_css_variables_into_the_one_style() {
        // Each side lowers on its own, but the element has one `style`: the
        // variables of every side land in it, not only the last side's.
        let file = TransformFile {
            filename: "/repo/src/App.tsx".to_string(),
            source: "const X = ({ r, n, c }) => <div style={{ color: \"red\" }} sz={{ p: n }} {...r} sz={{ m: c }} />;".to_string(),
        };

        let result = transform_static_classes(&file, 0, super::Instant::now());

        assert!(result.code.contains("\"--_sz-p\""), "{}", result.code);
        assert!(result.code.contains("\"--_sz-m\""), "{}", result.code);
        assert_eq!(result.code.matches("style=").count(), 1, "{}", result.code);

        // Many sides name the classes of earlier `sz` once, not once each.
        let many = TransformFile {
            filename: "/repo/src/App.tsx".to_string(),
            source:
                "const X = (r) => <div sz={{ p: 1 }} {...r} sz={{ p: 2 }} {...r} sz={{ p: 3 }} />;"
                    .to_string(),
        };
        let result = transform_static_classes(&many, 0, super::Instant::now());
        assert_eq!(
            lines(&result),
            [
                r#"spread-split-class {"elementName":"div","classes":[],"szCount":2,"szAt":0,"spread":"r","parts":["r.className"]}"#
            ]
        );

        // With no style to extend, the element still gets exactly one.
        let bare = TransformFile {
            filename: "/repo/src/App.tsx".to_string(),
            source: "const X = ({ r, n, c }) => <div sz={{ p: n }} {...r} sz={{ m: c }} />;"
                .to_string(),
        };
        let result = transform_static_classes(&bare, 0, super::Instant::now());
        assert!(result.code.contains("\"--_sz-p\""), "{}", result.code);
        assert!(result.code.contains("\"--_sz-m\""), "{}", result.code);
        assert_eq!(result.code.matches("style=").count(), 1, "{}", result.code);
    }

    #[test]
    fn static_engine_emits_merge_helper_for_static_sz_with_dynamic_classname() {
        let file = TransformFile {
            filename: "/repo/src/App.tsx".to_string(),
            source: "const X = () => <div className={getClass()} sz={{ p: 4 }} />;".to_string(),
        };

        let result = transform_static_classes(&file, 0, super::Instant::now());

        assert_eq!(
            result.code,
            "const X = () => <div className={_szMerge(getClass(), \"p-4\")} />;"
        );
        assert!(result.metadata.transformed);
        assert!(result.metadata.uses_runtime);
        assert!(result.metadata.uses_merge);
        assert_eq!(result.classes, ["p-4"]);
        assert_eq!(result.raw_class_names, [] as [String; 0]);
        // Same shape, static sz this time: the advisory keys on the className
        // being an expression, not on how the sz resolved. The static-className
        // twin above stays diagnostic-free, which is what keeps this precise.
        assert_eq!(lines(&result), ["class-precedence {}"]);
        assert_eq!(positions(&result, &file.source), [(1, 33)]);
    }

    /// A bracketed value whose value without brackets is reported on its own
    /// is reported as that, once per family, in source order; one that is
    /// not keeps its own record.
    #[test]
    fn a_bracketed_value_reports_what_its_value_without_brackets_reports() {
        let file = TransformFile {
            filename: "src/App.tsx".to_string(),
            source: "export const A = () => <div sz={{ mask: '[radial]', borderT: '[dashed]', w: '[10px]', text: '[color:--x]', hover: { borderB: '[dotted]' } }} />;"
                .to_string(),
        };

        let result = transform_static_classes(&file, 0, super::Instant::now());

        assert_eq!(
            lines(&result),
            [
                r#"per-side-border-style {"key":"borderT","value":"dashed"}"#,
                r#"per-side-border-style {"key":"borderB","value":"dotted"}"#,
                r#"redundant-bracket {"key":"w","value":"[10px]","inner":"10px"}"#,
                r#"bracketed-value {"form":"type-hint","key":"text","value":"[color:--x]","inner":"--x"}"#,
                r#"moved-value {"form":"mask-layer","key":"mask","value":"radial","layerKey":"maskRadial"}"#,
            ]
        );
    }

    /// A bracketed value whose class the key writes anyway is reported as
    /// the value without brackets when that value is reported:
    /// `bg: '[#fff/50]'` writes `bg-[#fff/50]`, as `bg: '#fff/50'` does, so
    /// it carries that value's `slash-opacity-string`. One whose value says
    /// nothing keeps its own `redundant-bracket`.
    #[test]
    fn a_redundant_bracket_reports_what_its_value_reports() {
        let file = TransformFile {
            filename: "src/App.tsx".to_string(),
            source: "export const A = () => <div sz={{ bg: '[#fff/50]', w: '[10px]' }} />;"
                .to_string(),
        };

        let result = transform_static_classes(&file, 0, super::Instant::now());

        assert_eq!(result.classes, ["bg-[#fff/50]", "w-[10px]"]);
        assert_eq!(
            lines(&result),
            [
                r##"slash-opacity-string {"form":"same-key","key":"bg","member":"color","color":"#fff","opacity":"50","op":"50"}"##,
                r#"redundant-bracket {"key":"w","value":"[10px]","inner":"10px"}"#,
            ]
        );
    }

    /// Each family a reader is told about counts as a finding on its own.
    #[test]
    fn a_finding_in_any_reported_family_is_a_finding() {
        assert!(!super::KeyValueFindings::default().has_findings());
        let mut found = super::KeyValueFindings::default();
        found.unknown.push(("xyzzy".into(), 0));
        assert!(found.has_findings());
        let mut found = super::KeyValueFindings::default();
        found.dead_steps.push(("p".into(), 1.3, 0));
        assert!(found.has_findings());
        let mut found = super::KeyValueFindings::default();
        found.spacing_fractions.push(("p".into(), "1/3".into(), 0));
        assert!(found.has_findings());
    }

    /// A bracketed value reported as what it stands for changes that
    /// property only: another key with the same value is not reported as it.
    #[test]
    fn a_bracketed_value_reported_as_its_value_changes_only_its_own_property() {
        let file = TransformFile {
            filename: "/repo/src/App.tsx".to_string(),
            source:
                "export const A = () => <div sz={{ mask: '[radial]', w: '[radial]', p: 4 }} />;"
                    .to_string(),
        };
        let result = transform_static_classes(&file, 0, super::Instant::now());
        assert_eq!(
            lines(&result),
            [
                r#"moved-value {"form":"mask-layer","key":"mask","value":"radial","layerKey":"maskRadial"}"#
            ]
        );
    }

    #[test]
    fn a_bracketed_value_offers_its_inner_value_only_for_one_outer_pair() {
        let file = TransformFile {
            filename: "src/App.tsx".to_string(),
            source:
                "export const A = () => <div sz={{ w: '[100px]', p: '[a]_1_[b]', gridCols: '[a]_1fr_[b]', gridRows: '[[a]_1fr]' }} />;"
                    .to_string(),
        };

        let result = transform_static_classes(&file, 0, super::Instant::now());

        // `gridCols` names two grid lines and lowers; around a whole grid
        // template, the brackets spell the class the line names write.
        assert_eq!(
            lines(&result),
            [
                r#"redundant-bracket {"key":"w","value":"[100px]","inner":"100px"}"#,
                r#"bracketed-value {"form":"escape","key":"p","value":"[a]_1_[b]","inner":"a]_1_[b"}"#,
                r#"redundant-bracket {"key":"gridRows","value":"[[a]_1fr]","inner":"[a]_1fr"}"#,
                // A fact, not a verdict: the `_` the author wrote, which the
                // build asks the project's Tailwind about.
                r#"underscore-space {"key":"gridCols","value":"[a]_1fr_[b]","className":"grid-cols-[[a]_1fr_[b]]"}"#,
                r#"underscore-space {"key":"gridRows","value":"[[a]_1fr]","className":"grid-rows-[[a]_1fr]"}"#,
            ]
        );
    }

    #[test]
    fn an_szs_slot_map_the_build_cannot_read_says_which_form() {
        let file = TransformFile {
            filename: "src/App.tsx".to_string(),
            source: "export const A = ({ v }) => <Popup szs={{ body: v }} />;".to_string(),
        };

        let result = transform_static_classes(&file, 0, super::Instant::now());

        assert_eq!(result.issues.len(), 1);
        assert_eq!(
            result.issues[0].code,
            crate::transform::DiagnosticCode::SzsSlotMap
        );
        assert_eq!(
            result.issues[0].args.to_json(),
            r#"{"form":"unreadable-slot"}"#
        );
    }

    #[test]
    fn static_engine_emits_recovery_token() {
        let file = TransformFile {
            filename: "src/App.tsx".to_string(),
            source: "export const App = () => <div szRecover=\"csr\">x</div>;".to_string(),
        };

        let result = transform_static_classes(&file, 0, super::Instant::now());

        assert!(result.metadata.transformed);
        // React warns on a camelCase attribute it does not know, so the mode
        // reaches the DOM under a data attribute, beside its token.
        assert!(
            result
                .code
                .contains("<div data-sz-recover=\"csr\" data-sz-recovery-token=\""),
            "{}",
            result.code
        );
        assert!(!result.code.contains("szRecover"), "{}", result.code);
        assert_eq!(result.recovery_tokens.len(), 1);
        assert_eq!(
            result.recovery_tokens[0].mode,
            crate::transform::RecoveryMode::Csr
        );
        assert_eq!(result.recovery_tokens[0].component, "div");
        assert_eq!(result.recovery_tokens[0].path, "src/App.tsx:1:30");
        assert_eq!(result.recovery_tokens[0].token.len(), 12);
        assert_eq!(lines(&result), [] as [String; 0]);
    }

    #[test]
    fn static_engine_reports_unsupported_recovery_without_token() {
        let file = TransformFile {
            filename: "src/App.tsx".to_string(),
            source: "export const App = ({ mode }) => <div szRecover={mode}>x</div>;".to_string(),
        };

        let result = transform_static_classes(&file, 0, super::Instant::now());

        // Renamed all the same, so React stays quiet; the diagnostic below
        // is what tells the author to fix the value.
        assert_eq!(
            result.code,
            "export const App = ({ mode }) => <div data-sz-recover={mode}>x</div>;"
        );
        assert_eq!(result.recovery_tokens, []);
        assert_eq!(lines(&result), [r#"sz-recover {"form":"non-literal"}"#]);
    }

    #[test]
    fn static_engine_names_the_unknown_recovery_mode_it_rejected() {
        // A misspelled mode and a dynamic value both disable token emission, and
        // they need different fixes — one is a typo, the other is a shape the
        // engine cannot read. A shared message would send the author looking for
        // the wrong problem, so the mode they actually wrote is quoted back.
        let file = TransformFile {
            filename: "src/App.tsx".to_string(),
            source: "export const App = () => <div szRecover=\"csrr\">x</div>;".to_string(),
        };

        let result = transform_static_classes(&file, 0, super::Instant::now());

        assert_eq!(result.recovery_tokens, []);
        assert_eq!(
            lines(&result),
            [r#"sz-recover {"form":"unknown-mode","mode":"csrr"}"#]
        );
    }

    #[test]
    fn static_engine_skips_already_tagged_recovery() {
        let file = TransformFile {
            filename: "src/App.tsx".to_string(),
            source:
                "export const App = () => <div szRecover=\"csr\" data-sz-recovery-token=\"abc\">x</div>;"
                    .to_string(),
        };

        let result = transform_static_classes(&file, 0, super::Instant::now());

        assert_eq!(
            result.code,
            "export const App = () => <div data-sz-recover=\"csr\" data-sz-recovery-token=\"abc\">x</div>;"
        );
        assert_eq!(result.recovery_tokens, []);
        assert_eq!(lines(&result), [] as [String; 0]);
    }

    /// Global custom-property aliases must reach the PARSER lane too.
    ///
    /// The rename is applied in two places, once per lane, and only the fast
    /// path was pinned. A file that bails to the parser — anything with a
    /// className expression, a ternary, or a dynamic value — would emit the
    /// original property name in its class while the emitted variable map
    /// still describes the alias, so the stylesheet and the markup would name
    /// two different custom properties and the colour would never apply.
    /// The object rule's two outputs besides the code: the lists a merge would
    /// read, from a pass without a table, and every class the table removed,
    /// kept in the reported classes for a path that resolves at run time.
    #[test]
    fn a_pass_reports_its_merge_lists_and_keeps_what_the_table_removed() {
        let file = TransformFile {
            filename: "/repo/src/Merge.tsx".to_string(),
            source: "const App = () => <div sz={{ pb: 2, p: 4 }} />;".to_string(),
        };
        let first = transform_file_with_options(&file, TransformOptions::default());
        assert_eq!(
            first.merge_groups,
            [super::super::merge::MergeGroup {
                keys: vec!["pb".to_string(), "p".to_string()],
                key_starts: vec![29, 36],
                classes: vec!["pb-2".to_string(), "p-4".to_string()],
                values: vec!["2".to_string(), "4".to_string()],
            }]
        );

        let merged = transform_file_with_options(
            &file,
            TransformOptions {
                merge_table_json: Some(
                    r#"{"format":1,"signatures":{"p-4":0,"pb-2":1},"coverage":[[1],[]]}"#
                        .to_string(),
                ),
                ..TransformOptions::default()
            },
        );
        assert!(
            merged.code.contains(r#"className="p-4""#),
            "{}",
            merged.code
        );
        assert_eq!(merged.merge_groups, []);
        assert_eq!(merged.classes, ["p-4", "pb-2"]);
    }

    /// Each class of a merge group is placed at the key it was lowered from,
    /// on both lanes, so a report names the line of the removed key and not
    /// the line the object starts on; a class under a variant is placed at
    /// its own nested key.
    #[test]
    fn a_merge_group_places_each_class_at_its_own_key() {
        let cases = [
            // Fast path: a flat static object.
            "const App = () => <div sz={{ m: 1,\n  pb: 2,\n  p: 4 }} />;",
            // Parser lane: a nested variant object.
            "const App = () => <div sz={{ m: 1,\n  hover: {\n    pb: 2 },\n  p: 4 }} />;",
            // A conditional under a variant key lowers each branch inside a
            // wrapper standing for the key; the wrapper is placed at the key.
            "const App = ({ c }) => <div sz={{ m: 1,\n  hover: c ? {\n    pb: 2, p: 4 } : { m: 2 } }} />;",
            "const App = ({ c }) => <div sz={{ m: 1,\n  md: { hover: c ? {\n    pb: 2, p: 4 } : { m: 2 } } }} />;",
            // A map read in this file keeps the places its keys are written at.
            "const M = { a: { pb: 2,\n  p: 4 } };\nconst App = () => <div sz={M.a} />;",
        ];
        for source in cases {
            let file = TransformFile {
                filename: "/repo/src/Merge.tsx".to_string(),
                source: source.to_string(),
            };
            let result = transform_file_with_options(&file, TransformOptions::default());
            let [group] = result.merge_groups.as_slice() else {
                panic!("one group for {source}: {:?}", result.merge_groups);
            };
            let placed: Vec<&str> = group
                .key_starts
                .iter()
                .map(|&start| &source[start as usize..])
                .collect();
            for ((key, at), class_name) in group.keys.iter().zip(&placed).zip(&group.classes) {
                assert!(
                    at.starts_with(&format!("{key}:")),
                    "{class_name} is placed at {at:?}, not at its key {key}"
                );
            }
            assert_eq!(group.keys.len(), group.classes.len());
            assert_eq!(group.key_starts.len(), group.classes.len());
        }
    }

    /// A class lowered under a variant key is placed at the key it was
    /// written with, not at the variant: a report on `md: { hover: { z: 1.5 } }`
    /// names `z` and its value, on its own line, through every nested arm.
    #[test]
    fn a_nested_class_is_placed_at_its_own_key_with_its_value() {
        let source = concat!(
            "const App = () => <div sz={{ m: 1,\n",
            "  data: { open: {\n    grow: 2.5, bg: 'red-500' } },\n",
            "  md: { hover: {\n    z: 1.5 } },\n",
            "  aria: { expanded: { rotate: 12.5 } } }} />;",
        );
        let file = TransformFile {
            filename: "/repo/src/Nested.tsx".to_string(),
            source: source.to_string(),
        };
        let result = transform_file_with_options(&file, TransformOptions::default());
        let [group] = result.merge_groups.as_slice() else {
            panic!("one group: {:?}", result.merge_groups);
        };
        let placed: Vec<(&str, &str, &str)> = group
            .classes
            .iter()
            .zip(&group.keys)
            .zip(&group.values)
            .map(|((class_name, key), value)| (class_name.as_str(), key.as_str(), value.as_str()))
            .collect();
        assert_eq!(
            placed,
            [
                ("m-1", "m", "1"),
                ("data-[open]:grow-2.5", "grow", "2.5"),
                ("data-[open]:bg-red-500", "bg", "'red-500'"),
                ("md:hover:z-1.5", "z", "1.5"),
                ("aria-expanded:rotate-12.5", "rotate", "12.5"),
            ]
        );
        for (key, &start) in group.keys.iter().zip(&group.key_starts) {
            assert!(
                source[start as usize..].starts_with(&format!("{key}:")),
                "{key} is placed at {:?}",
                &source[start as usize..]
            );
        }
    }

    /// A helper that lowers a stand-in property into a list of its own (a
    /// shadow's `size`, a value in brackets) leaves no mark of its own: the
    /// class stays at the key the author wrote, with that key's value, and a
    /// value is escaped so a line break cannot reach a report.
    #[test]
    fn a_class_lowered_through_a_scratch_list_keeps_its_own_key() {
        let source = concat!(
            "const App = () => <div sz={{ m: 1,\n",
            "  shadow: { size: 'bogus', op: 50 },\n",
            "  grow: '[2.5]',\n",
            "  hover: { p: '[4]' },\n",
            "  pt: 'x\\ny',\n",
            "  gap: \"it's\",\n",
            "  ml: 'a\\\\b' }} />;",
        );
        let file = TransformFile {
            filename: "/repo/src/Scratch.tsx".to_string(),
            source: source.to_string(),
        };
        let result = transform_file_with_options(&file, TransformOptions::default());
        let [group] = result.merge_groups.as_slice() else {
            panic!("one group: {:?}", result.merge_groups);
        };
        let placed: Vec<(&str, &str, &str)> = group
            .classes
            .iter()
            .zip(&group.keys)
            .zip(&group.values)
            .map(|((class_name, key), value)| (class_name.as_str(), key.as_str(), value.as_str()))
            .collect();
        assert_eq!(
            placed,
            [
                ("m-1", "m", "1"),
                ("shadow-bogus/50", "shadow", ""),
                ("grow-[2.5]", "grow", "'[2.5]'"),
                ("hover:p-[4]", "p", "'[4]'"),
                ("pt-x_y", "pt", "\"x\\ny\""),
                // A quote alone and a backslash alone are escaped too.
                ("gap-it's", "gap", "\"it's\""),
                ("ml-a\\b", "ml", "\"a\\\\b\""),
            ]
        );
        for (key, &start) in group.keys.iter().zip(&group.key_starts) {
            assert!(
                source[start as usize..].starts_with(&format!("{key}:")),
                "{key} is placed at {:?}",
                &source[start as usize..]
            );
        }
    }

    /// An object read from the bundler's registry was written in another
    /// module, so its key offsets mean nothing in this one: each class is
    /// placed where this file names the object, never at offset 0, which
    /// reads as the first line and as "the whole file".
    #[test]
    fn a_registry_object_is_placed_where_this_file_names_it() {
        let registry = r#"[["./base",[["base",[["pb",2],["p",4]]]]]]"#;
        for (source, at) in [
            (
                "import { base } from './base';\nconst App = () => (\n  <div sz={base} />);",
                "base}",
            ),
            (
                "import * as S from './base';\nconst App = () => (\n  <div sz={S.base} />);",
                "S.base}",
            ),
        ] {
            let file = TransformFile {
                filename: "/repo/src/Merge.tsx".to_string(),
                source: source.to_string(),
            };
            let result = transform_file_with_options(
                &file,
                TransformOptions {
                    cross_module_sz_objects_json: Some(registry.to_string()),
                    ..TransformOptions::default()
                },
            );
            let [group] = result.merge_groups.as_slice() else {
                panic!("one group for {source}: {:?}", result.merge_groups);
            };
            assert_eq!(group.classes, ["pb-2", "p-4"]);
            for &start in &group.key_starts {
                assert!(
                    source[start as usize..].starts_with(at),
                    "placed at {:?}, not at {at}",
                    &source[start as usize..]
                );
            }
        }
    }

    /// A registry object's nested keys arrive at offset 0 like its top-level
    /// ones, so a diagnostic on a variant's key — or the place of a class
    /// lowered from it — is placed where this file names the object too.
    #[test]
    fn a_nested_registry_key_is_placed_where_this_file_names_it() {
        let registry = r#"[["./base",[["base",[["hover",[["bogus",1],["pb",2]]],["p",4]]]]]]"#;
        let source = "import { base } from './base';\nconst App = () => (\n  <div sz={base} />);";
        let file = TransformFile {
            filename: "/repo/src/Merge.tsx".to_string(),
            source: source.to_string(),
        };
        let result = transform_file_with_options(
            &file,
            TransformOptions {
                cross_module_sz_objects_json: Some(registry.to_string()),
                ..TransformOptions::default()
            },
        );
        assert!(!result.issues.is_empty(), "{:?}", lines(&result));
        let [group] = result.merge_groups.as_slice() else {
            panic!("one group: {:?}", result.merge_groups);
        };
        let starts = result
            .issues
            .iter()
            .map(|issue| issue.start)
            .chain(group.key_starts.iter().copied());
        for start in starts {
            assert!(
                source[start as usize..].starts_with("base}"),
                "placed at {:?}, not where the object is named",
                &source[start as usize..]
            );
        }
    }

    /// A static class name beside a static `sz` loses the classes an `sz`
    /// class covers; the pass without a table reports the pair instead.
    #[test]
    fn a_static_class_name_loses_what_its_sz_covers() {
        let file = TransformFile {
            filename: "/repo/src/Merge.tsx".to_string(),
            source: r#"const App = () => <div className="card pb-2" sz={{ p: 4 }} />;"#.to_string(),
        };
        let first = transform_file_with_options(&file, TransformOptions::default());
        assert!(
            first.code.contains(r#"className="card pb-2 p-4""#),
            "{}",
            first.code
        );
        assert_eq!(
            first.merge_overrides,
            [super::super::merge::MergeOverride {
                start: 23,
                base: vec!["card".to_string(), "pb-2".to_string()],
                over: vec!["p-4".to_string()],
            }]
        );

        let merged = transform_file_with_options(
            &file,
            TransformOptions {
                merge_table_json: Some(
                    r#"{"format":1,"signatures":{"p-4":0,"pb-2":1},"coverage":[[1],[]]}"#
                        .to_string(),
                ),
                ..TransformOptions::default()
            },
        );
        assert!(
            merged.code.contains(r#"className="card p-4""#),
            "{}",
            merged.code
        );
        assert_eq!(merged.merge_overrides, []);
        // The class name is authored, so it stays out of the reported classes.
        assert_eq!(merged.classes, ["p-4"]);
    }

    /// A table this engine cannot read leaves every class in place and says
    /// why, rather than lowering as if the build had asked for no merge.
    #[test]
    fn a_table_it_cannot_read_is_refused_with_a_diagnostic() {
        let file = TransformFile {
            filename: "/repo/src/Refused.tsx".to_string(),
            source: "const App = () => <div sz={{ pb: 2, p: 4 }} />;".to_string(),
        };
        for (table, refused) in [
            (
                r#"{"format":99,"signatures":{"p-4":0,"pb-2":1},"coverage":[[1],[]]}"#,
                r#"merge-classifier-unavailable {"form":"format-mismatch","tableFormat":99}"#,
            ),
            (
                "[]",
                r#"merge-classifier-unavailable {"form":"unreadable","error":"invalid length 0, expected struct MergeTable with 3 elements at line 1 column 2"}"#,
            ),
        ] {
            let result = transform_file_with_options(
                &file,
                TransformOptions {
                    merge_table_json: Some(table.to_string()),
                    ..TransformOptions::default()
                },
            );
            assert!(
                result.code.contains(r#"className="pb-2 p-4""#),
                "{}",
                result.code
            );
            assert_eq!(lines(&result).len(), 1, "{:?}", lines(&result));
            assert_eq!(
                result.issues[0].code,
                crate::transform::DiagnosticCode::MergeClassifierUnavailable
            );
            assert_eq!(lines(&result), [refused]);
            assert_eq!(result.issues[0].start, 0);
        }
    }

    /// An element the runtime lowers keeps every class in its code, so the
    /// classes the file reports must keep them too, under the variant they are
    /// emitted with. Merging on the unprefixed name lost `hover:pb-2` from the
    /// safelist while the runtime still emitted it.
    #[test]
    fn a_runtime_element_reports_every_class_under_its_variant() {
        let file = TransformFile {
            filename: "/repo/src/Runtime.tsx".to_string(),
            source: "import { X } from './x';\nconst A = () => <div sz={{ pb: 2, p: 4, md: { hover: { pb: 2, p: 4 } }, ...X }} />;".to_string(),
        };
        let table = r#"{"format":1,"signatures":{"p-4":0,"pb-2":1,"md:hover:p-4":2,"md:hover:pb-2":3},"coverage":[[1],[],[3],[]]}"#;
        let without = transform_file_with_options(&file, TransformOptions::default());
        let merged = transform_file_with_options(
            &file,
            TransformOptions {
                merge_table_json: Some(table.to_string()),
                ..TransformOptions::default()
            },
        );
        assert_eq!(merged.code, without.code);
        let mut expected = without.classes;
        let mut reported = merged.classes;
        expected.sort();
        reported.sort();
        assert_eq!(reported, expected);
        assert!(
            reported.iter().any(|class| class == "md:hover:pb-2"),
            "{reported:?}"
        );
    }

    /// A branch the walk cannot lower as one object is prefixed after the
    /// fact, and the variant goes after the stylesheet prefix, never before.
    #[test]
    fn a_runtime_element_prefixes_a_conditional_spread_under_its_variant() {
        let file = TransformFile {
            filename: "/repo/src/Spread.tsx".to_string(),
            source: "import { X } from './x';\nconst A = ({ c }) => <div sz={{ hover: { ...(c ? { p: 4 } : { p: 8 }) }, ...X }} />;".to_string(),
        };
        let plain = transform_file_with_options(&file, TransformOptions::default());
        assert!(
            plain.classes.iter().any(|class| class == "hover:p-4")
                && plain.classes.iter().any(|class| class == "hover:p-8"),
            "{:?}",
            plain.classes
        );
        let prefixed = transform_file_with_options(
            &file,
            TransformOptions {
                class_prefix: Some("tw".to_string()),
                ..TransformOptions::default()
            },
        );
        assert!(
            prefixed.classes.iter().any(|class| class == "tw:hover:p-4"),
            "{:?}",
            prefixed.classes
        );
    }

    /// The classes the runtime can emit under a variant reach the safelist when
    /// the object is reached through a name or a type assertion, and under a
    /// project's own variant.
    #[test]
    // The fixtures are JSX sources whose `{p:4}` object literals read as
    // formatting placeholders to the lint; they are never format strings.
    #[allow(clippy::literal_string_with_formatting_args)]
    fn runtime_candidates_follow_a_name_an_assertion_and_a_project_variant() {
        for (sz, expected) in [
            ("{hover:{m:1,...(c ? base : {})},w:width}", "hover:p-4"),
            (
                "{hover:{m:1,...(c ? ({p:4} as Sz) : {})},w:width}",
                "hover:p-4",
            ),
            // A project's own variant, which no table claims.
            ("{tablet:{m:1,...(c ? base : {})},w:width}", "tablet:p-4"),
        ] {
            let file = TransformFile {
                filename: "/repo/src/Candidates.tsx".to_string(),
                source: format!("const base = {{p:4}};\nconst A=({{c,width}})=><div sz={{{sz}}}/>"),
            };
            let result = transform_file_with_options(&file, TransformOptions::default());
            assert!(
                result.classes.iter().any(|class| class == expected),
                "{sz}: {:?}",
                result.classes
            );
        }
    }

    /// Candidate collection cannot merge classes that the runtime still emits.
    #[test]
    fn runtime_spread_candidates_keep_covered_classes_under_variants() {
        let table = r#"{"format":1,"signatures":{"p-4":0,"pb-2":1,"tw:p-4":0,"tw:pb-2":1},"coverage":[[1],[]]}"#;
        for branch in ["c ? {pb:2,p:4} : {p:8}", "c && {pb:2,p:4}"] {
            let object = format!("{{md:{{hover:{{...({branch})}}}},w:width}}");
            for sz in [object.clone(), format!("[{object}]")] {
                let file = TransformFile {
                    filename: "/repo/src/RuntimeSpread.tsx".to_string(),
                    source: format!("const A=({{c,width}})=><><div sz={{{{pb:2,p:4}}}}/><div sz={{{sz}}}/><div sz={{{{pb:2,p:4}}}}/></>"),
                };
                for prefix in [None, Some("tw".to_string())] {
                    let result = transform_file_with_options(
                        &file,
                        TransformOptions {
                            class_prefix: prefix.clone(),
                            merge_table_json: Some(table.to_string()),
                            ..TransformOptions::default()
                        },
                    );
                    let expected = if prefix.is_some() {
                        "tw:md:hover:pb-2"
                    } else {
                        "md:hover:pb-2"
                    };
                    assert!(
                        result.classes.iter().any(|class| class == expected),
                        "{sz}: {:?}",
                        result.classes
                    );
                    let static_class = if prefix.is_some() {
                        "className=\"tw:p-4\""
                    } else {
                        "className=\"p-4\""
                    };
                    assert_eq!(
                        result.code.matches(static_class).count(),
                        2,
                        "{}",
                        result.code
                    );
                }
            }
        }
    }

    /// A file that emits no class reports no list, even when a lowering along
    /// the way saw one.
    #[test]
    fn a_file_with_no_classes_reports_no_merge_list() {
        let file = TransformFile {
            filename: "/repo/src/None.tsx".to_string(),
            source: "const App = () => <div className=\"a b\" />;".to_string(),
        };
        let result = transform_file_with_options(&file, TransformOptions::default());
        assert_eq!(result.classes, [] as [String; 0]);
        assert_eq!(result.merge_groups, []);
    }

    #[test]
    fn global_var_aliases_apply_on_the_parser_lane() {
        let file = TransformFile {
            filename: "/repo/src/Alias.tsx".to_string(),
            source: "const App = ({ cls, on }) => <div className={cls} sz={on ? { bg: '--brand-primary' } : { bg: '--brand-primary' }} />;"
                .to_string(),
        };
        let result = transform_file_with_options(
            &file,
            TransformOptions {
                global_var_aliases: vec![GlobalVarAliasEntry {
                    original: "--brand-primary".to_string(),
                    alias: "--g0".to_string(),
                }],
                ..TransformOptions::default()
            },
        );

        assert_eq!(
            result.parser_path,
            ParserPath::Static,
            "must bail fast path"
        );
        assert!(
            result.classes.iter().all(|class| class == "bg-(--g0)"),
            "{:?}",
            result.classes
        );
        assert!(!result.code.contains("--brand-primary"), "{}", result.code);
        assert_eq!(
            result.css_variable_map,
            [CssVariableMapEntry {
                original: "--brand-primary".to_string(),
                mangled: "--g0".to_string(),
            }]
        );
    }

    /// Every `uses_*` flag on a file that needs NO runtime helper.
    ///
    /// The bundler injects a runtime import per flag without re-scanning the
    /// emitted code, so a flag that reads true on a file needing nothing pulls
    /// `@csszyx/runtime` into a module that was zero-runtime — the promise the
    /// RSC/bundle story rests on. Every flag is asserted false here, in one
    /// place, so no single condition can degrade to a constant true without
    /// this failing. The fixture goes down the PARSER lane on purpose: a
    /// `className=` string bails the fast path, which hardcodes the flags to
    /// false and would prove nothing.
    #[test]
    fn a_purely_static_parser_lane_file_claims_no_runtime_helper() {
        let file = TransformFile {
            filename: "/repo/src/Static.tsx".to_string(),
            source:
                "export const App = () => <div className=\"card\" sz={{ p: 4, bg: 'red-500' }} />;"
                    .to_string(),
        };

        let result = transform_static_classes(&file, 0, super::Instant::now());
        let metadata = &result.metadata;

        assert!(metadata.transformed, "fixture must reach the rewrite");
        assert_eq!(result.parser_path, ParserPath::Static);
        assert!(result.classes.iter().any(|class| class == "p-4"));

        assert!(!metadata.uses_runtime, "no _sz fallback in this file");
        assert!(!metadata.uses_merge, "className is a literal, not merged");
        assert!(!metadata.uses_szcn, "no sz array to compose");
        assert!(!metadata.uses_sz_part, "no dynamic array element");
        assert!(!metadata.uses_szv_pick, "no szv catalog");
        assert!(!metadata.uses_szv_pick1, "no szv catalog");
        assert!(!metadata.uses_color_var, "colour value is a literal token");
        assert!(!metadata.uses_spacing_var, "spacing value is a literal");
        assert!(!metadata.uses_unit_var, "no angle or duration value");
        assert!(!metadata.uses_bool_class, "no conditional boolean key");
        assert!(
            metadata.sz_part_args_provable,
            "vacuously true with no dynamic parts"
        );
    }

    /// The same all-false claim on a file the parser could not read.
    ///
    /// A rejected file rewrites nothing, so importing a helper into it is both
    /// useless and a zero-runtime break — and it is the case where a flag
    /// computed from a partial IR is most likely to read true by accident.
    #[test]
    fn a_rejected_file_claims_no_runtime_helper() {
        let file = TransformFile {
            filename: "/repo/src/Broken.tsx".to_string(),
            source:
                "export const App = ({ on, cls }) => <div className={cls} sz={[{ p: on ? 4 : 8 }]} /"
                    .to_string(),
        };

        let result = transform_static_classes(&file, 0, super::Instant::now());
        let metadata = &result.metadata;

        assert!(!metadata.transformed, "a rejected file rewrites nothing");
        for (name, flag) in [
            ("uses_runtime", metadata.uses_runtime),
            ("uses_merge", metadata.uses_merge),
            ("uses_szcn", metadata.uses_szcn),
            ("uses_sz_part", metadata.uses_sz_part),
            ("uses_color_var", metadata.uses_color_var),
            ("uses_spacing_var", metadata.uses_spacing_var),
            ("uses_unit_var", metadata.uses_unit_var),
            ("uses_bool_class", metadata.uses_bool_class),
        ] {
            assert!(!flag, "{name} must stay false on an untransformed file");
        }
    }

    /// True direction for the two composition helpers.
    ///
    /// These are the false-negative half of the same contract: the rewrite has
    /// already spliced `_szcn(...)` / `_szMerge(...)` into the emitted code, so
    /// a flag that reads false leaves the call without its import and the page
    /// dies with a ReferenceError on first render.
    #[test]
    fn an_sz_array_and_a_merged_class_name_claim_their_helpers() {
        let array = transform_file(&TransformFile {
            filename: "/repo/src/Array.tsx".to_string(),
            source: "export const A = ({ extra }) => <div sz={[{ p: 4 }, extra]} />;".to_string(),
        });
        assert!(array.metadata.transformed);
        assert!(array.code.contains("_szcn("), "{}", array.code);
        assert!(array.metadata.uses_szcn, "emitted _szcn needs its import");
        assert!(!array.metadata.uses_merge, "no className on the element");

        let merged = transform_file(&TransformFile {
            filename: "/repo/src/Merge.tsx".to_string(),
            source:
                "export const A = ({ on, base }) => <div className={base} sz={on ? { p: 4 } : { p: 8 }} />;"
                    .to_string(),
        });
        assert!(merged.metadata.transformed);
        assert!(merged.code.contains("_szMerge("), "{}", merged.code);
        assert!(merged.metadata.uses_merge, "emitted _szMerge needs import");
        assert!(!merged.metadata.uses_szcn, "no sz array on the element");
    }

    /// True direction for the dynamic custom-property categories.
    ///
    /// Each category maps to a different runtime helper, so it is not enough
    /// that "some" var flag is set: the colour fixture emits `__szColorVar`
    /// only, and the spacing/unit flags must stay false or the module pays for
    /// imports it never calls. The other two fixtures assert the mirror image.
    #[test]
    fn a_dynamic_value_claims_only_its_own_var_helper() {
        let color = transform_file(&TransformFile {
            filename: "/repo/src/Color.tsx".to_string(),
            source: "export const A = ({ tone }) => <div sz={{ color: tone }} />;".to_string(),
        });
        assert!(color.code.contains("__szColorVar("), "{}", color.code);
        assert!(color.metadata.uses_color_var, "emitted helper needs import");
        assert!(!color.metadata.uses_spacing_var);
        assert!(!color.metadata.uses_unit_var);

        let spacing = transform_file(&TransformFile {
            filename: "/repo/src/Spacing.tsx".to_string(),
            source: "export const A = ({ pad }) => <div sz={{ p: pad }} />;".to_string(),
        });
        assert!(spacing.code.contains("__szSpacingVar("), "{}", spacing.code);
        assert!(spacing.metadata.uses_spacing_var);
        assert!(!spacing.metadata.uses_color_var);
        assert!(!spacing.metadata.uses_unit_var);

        let unit = transform_file(&TransformFile {
            filename: "/repo/src/Unit.tsx".to_string(),
            source: "export const A = ({ deg }) => <div sz={{ rotate: deg }} />;".to_string(),
        });
        assert!(unit.metadata.uses_unit_var);
        assert!(!unit.metadata.uses_color_var);
        assert!(!unit.metadata.uses_spacing_var);
    }

    /// A file the parser rejected must keep its ORIGINAL source.
    ///
    /// The safelist is dropped for such a file, so any className the rewrite
    /// managed to splice in would reach the HTML with no matching rule
    /// generated — invisible breakage under Tailwind `source(none)`. The
    /// fixture carries real `sz` so the assertion has something to catch; with
    /// a source that has no `sz` the rewrite is a no-op either way and the
    /// check proves nothing.
    #[test]
    fn a_parse_error_leaves_real_sz_source_untouched() {
        let file = TransformFile {
            filename: "/repo/src/Broken.tsx".to_string(),
            source: "export const App = () => <div sz={{ p: 4 }} />;\nconst broken = ;".to_string(),
        };

        let result = transform_static_classes(&file, 0, super::Instant::now());

        assert_eq!(
            result.code, file.source,
            "a rejected file must not be rewritten"
        );
        assert!(!result.metadata.transformed);
        assert!(!result.code.contains("className"));
        assert_eq!(
            lines(&result),
            [r#"parse-error {"form":"syntax","message":"Unexpected token"}"#]
        );
    }

    /// Same contract for the AST budget: partial walk, no rewrite.
    #[test]
    fn a_budget_exceeded_file_leaves_real_sz_source_untouched() {
        let source = format!(
            "export const App = () => <><div sz={{{{ p: 4 }}}} />{}</>;",
            "<span />".repeat(crate::transform::parser::AST_BUDGET + 1)
        );
        let file = TransformFile {
            filename: "/repo/src/Big.tsx".to_string(),
            source,
        };

        let result = transform_static_classes(&file, 0, super::Instant::now());

        assert!(result.metadata.ast_budget_exceeded);
        assert_eq!(
            result.code, file.source,
            "a budget-tripped file must not be rewritten"
        );
        assert!(!result.metadata.transformed);
        assert!(!result.code.contains("className"));
        assert!(result.classes.is_empty(), "partial safelists are dropped");
    }

    /// Ordinary JSX must survive the stack-overflow guard.
    ///
    /// The guard counts bracket nesting, and every real file opens and closes
    /// hundreds of brackets at shallow depth. A depth counter that only ever
    /// climbs would put every one of them over the limit, so the whole project
    /// would silently skip transformation while the existing guard test — one
    /// long run of `{` that never closes — kept passing.
    #[test]
    fn ordinary_shallow_jsx_stays_under_the_nesting_guard() {
        let rows = (0..120)
            .map(|index| format!("  <li key={{{index}}} sz={{{{ p: 2 }}}}>{{label({index})}}</li>"))
            .collect::<Vec<_>>()
            .join("\n");
        let file = TransformFile {
            filename: "/repo/src/List.tsx".to_string(),
            source: format!("export const List = () => (\n<ul>\n{rows}\n</ul>\n);"),
        };

        assert!(
            crate::transform::source_nesting::max_source_nesting_depth(&file.source)
                <= crate::transform::generated::diagnostic_codes::MAX_SOURCE_NESTING_DEPTH,
            "shallow JSX measured as deeply nested"
        );

        let result = transform_file(&file);

        assert!(result.metadata.transformed, "a normal file must transform");
        assert!(result.classes.iter().any(|class| class == "p-2"));
        assert!(
            !lines(&result)
                .iter()
                .any(|diagnostic| diagnostic.starts_with("nesting-depth ")),
            "{:?}",
            lines(&result)
        );
    }

    /// An `sz` attribute the engine cannot read must say so.
    ///
    /// The whole collector is one function; if it returns nothing, a bare `sz`
    /// or an element-valued `sz` is skipped with no class, no rewrite, and no
    /// word to the author about why their styles vanished.
    #[test]
    fn an_unreadable_sz_attribute_is_reported() {
        let file = TransformFile {
            filename: "/repo/src/Unsupported.tsx".to_string(),
            source: "export const App = () => <div sz />;".to_string(),
        };

        let result = transform_static_classes(&file, 0, super::Instant::now());

        assert_eq!(
            lines(&result),
            [r#"unsupported-dynamic-sz {"form":"no-value"}"#]
        );
        assert_eq!(positions(&result, &file.source), [(1, 31)]);
    }

    /// A variant object that HAPPENS to set a colour keeps its own checks.
    ///
    /// The descent skips a nested object holding a `color` member, because
    /// that is the documented colour-opacity spelling on a property key. A
    /// variant like `hover` is not a property key, and `hover: { color: ... }`
    /// is one of the most common shapes there is — so a guard that stops at
    /// the colour alone takes the whole variant body out of every check, and
    /// the typo and the dead spacing step sitting beside it go unmentioned.
    #[test]
    fn a_variant_object_setting_a_colour_still_gets_its_own_diagnostics() {
        let file = TransformFile {
            filename: "/repo/src/Hover.tsx".to_string(),
            source: "export const App = () => <div sz={{ hover: { color: 'white', paddng: 4, p: 1.4 } }} />;"
                .to_string(),
        };

        let result = transform_static_classes(&file, 0, super::Instant::now());
        let diagnostics = lines(&result).join("\n");

        assert!(
            diagnostics.contains(r#"unknown-key {"key":"paddng"}"#),
            "the typo must still be reported: {diagnostics}"
        );
        assert!(
            diagnostics.contains(r#"off-scale-value {"form":"step","key":"p","value":"1.4"}"#),
            "the dead step must still be reported: {diagnostics}"
        );

        // The colour-opacity form on a real PROPERTY key is the shape the
        // guard exists for, and must stay quiet.
        let opacity = transform_static_classes(
            &TransformFile {
                filename: "/repo/src/Opacity.tsx".to_string(),
                source:
                    "export const App = () => <div sz={{ bg: { color: 'red-500', op: 50 } }} />;"
                        .to_string(),
            },
            0,
            super::Instant::now(),
        );
        assert!(lines(&opacity).is_empty(), "{:?}", lines(&opacity));
    }

    /// A project-defined variant is not a mistyped property.
    ///
    /// The "this is a property, not a variant" warning is aimed at
    /// `p: { bg: ... }`, where the nested object really does generate nothing.
    /// A custom breakpoint declared through `@theme` looks the same to the
    /// checker but is entirely correct, and telling its author their working
    /// styles generate no CSS sends them to rewrite code that was already
    /// right.
    #[test]
    fn a_custom_theme_variant_is_not_reported_as_a_property() {
        let custom = transform_static_classes(
            &TransformFile {
                filename: "/repo/src/Theme.tsx".to_string(),
                source: "export const App = () => <div sz={{ tablet: { p: 4 } }} />;".to_string(),
            },
            0,
            super::Instant::now(),
        );
        assert!(
            !lines(&custom)
                .iter()
                .any(|diagnostic| diagnostic.starts_with("property-object ")),
            "{:?}",
            lines(&custom)
        );
        assert!(custom.classes.iter().any(|class| class == "tablet:p-4"));

        // The real case the warning is for still warns.
        let property = transform_static_classes(
            &TransformFile {
                filename: "/repo/src/Property.tsx".to_string(),
                source: "export const App = () => <div sz={{ bg: { foo: 1 } }} />;".to_string(),
            },
            0,
            super::Instant::now(),
        );
        assert_eq!(
            lines(&property),
            [
                r#"unknown-key {"key":"foo"}"#,
                r#"property-object {"key":"bg","nestedKeys":["foo"]}"#
            ]
        );
    }

    /// The "unknown property" branch must not borrow the numeric-key wording.
    ///
    /// The two diagnostics send the author in opposite directions: one says a
    /// key was ignored for being numeric, the other offers the spelling they
    /// probably meant. A misspelled name routed to the numeric branch reads as
    /// advice about a problem the code does not have.
    #[test]
    fn a_misspelled_key_is_reported_as_unknown_not_numeric() {
        let file = TransformFile {
            filename: "/repo/src/Typo.tsx".to_string(),
            source: "export const App = () => <div sz={{ colr: 'red-500' }} />;".to_string(),
        };

        let result = transform_static_classes(&file, 0, super::Instant::now());
        let diagnostics = lines(&result).join("\n");

        assert_eq!(diagnostics, r#"unknown-key {"key":"colr"}"#);
    }

    /// A style keyword on a per-side border key is reported, not silently kept.
    ///
    /// `borderB: 'none'` lowers to `border-b-none`, which Tailwind does not
    /// serve — the element would name a rule nothing generates. Dropping the
    /// class without saying so would leave the author looking at an unstyled
    /// border with nothing to search for, so the drop and the message ship
    /// together and are pinned together.
    #[test]
    fn a_border_style_keyword_on_one_side_is_reported_where_it_is_written() {
        let file = TransformFile {
            filename: "/repo/src/Side.tsx".to_string(),
            source: "export const App = () => <div sz={{ borderB: 'none' }} />;".to_string(),
        };

        let result = transform_static_classes(&file, 0, super::Instant::now());

        assert_eq!(
            lines(&result),
            [r#"per-side-border-style {"key":"borderB","value":"none"}"#]
        );
        assert_eq!(positions(&result, &file.source), [(1, 37)]);
        assert!(
            !result
                .classes
                .iter()
                .any(|class| class.contains("border-b-none")),
            "the dead class must not reach the safelist: {:?}",
            result.classes
        );
    }

    /// The same keyword nested under a variant is reported too.
    ///
    /// The collector walks nested objects, and a per-side border style inside
    /// `hover` is exactly as dead as one at the top level — reporting only the
    /// top level would make the diagnostic depend on where the author put it.
    #[test]
    fn a_per_side_border_style_is_found_inside_a_variant() {
        let file = TransformFile {
            filename: "/repo/src/Nested.tsx".to_string(),
            source: "export const App = () => <div sz={{ hover: { borderT: 'dashed' } }} />;"
                .to_string(),
        };

        let result = transform_static_classes(&file, 0, super::Instant::now());

        assert_eq!(
            lines(&result),
            [r#"per-side-border-style {"key":"borderT","value":"dashed"}"#]
        );
        assert!(
            !result
                .classes
                .iter()
                .any(|class| class.contains("border-t-dashed")),
            "{:?}",
            result.classes
        );
    }

    /// A per-side border WIDTH still compiles, which is the whole point.
    ///
    /// The drop keys on the value, not the key: refusing `borderB` outright
    /// would take a working utility with it.
    #[test]
    fn a_per_side_border_width_is_untouched() {
        let file = TransformFile {
            filename: "/repo/src/Width.tsx".to_string(),
            source: "export const App = () => <div sz={{ borderB: 2 }} />;".to_string(),
        };

        let result = transform_static_classes(&file, 0, super::Instant::now());

        assert!(
            lines(&result)
                .iter()
                .all(|diagnostic| !diagnostic.starts_with("per-side-border-style ")),
            "{:?}",
            lines(&result)
        );
        assert!(
            result.classes.iter().any(|class| class == "border-b-2"),
            "{:?}",
            result.classes
        );
    }

    /// The walk into a variant block does not stop at a colour.
    ///
    /// Descent is refused only for a parameter namespace — an object that
    /// belongs to a property key and carries a colour, where the inner names
    /// are that property's parameters rather than sz keys. A variant block is
    /// neither, so setting a colour beside a per-side border style must not
    /// buy the style a way past the diagnostic.
    #[test]
    fn a_colour_beside_a_per_side_border_style_does_not_hide_it() {
        let file = TransformFile {
            filename: "/repo/src/Hover.tsx".to_string(),
            source: "export const App = () => <div sz={{ hover: { color: 'red-500', borderB: 'dashed' } }} />;"
                .to_string(),
        };

        let result = transform_static_classes(&file, 0, super::Instant::now());

        assert_eq!(
            lines(&result),
            [r#"per-side-border-style {"key":"borderB","value":"dashed"}"#]
        );
    }

    /// A `/` that divides must not read as the start of a comment.
    ///
    /// The guard skips comments so a bracket inside one never counts toward
    /// depth. Loosen how a comment is recognised — match a lone `/`, or the
    /// byte after it instead of the byte itself — and an ordinary division
    /// swallows the rest of its line. Every bracket past it stops counting, so
    /// source that really is over-nested sails through the guard and reaches
    /// the parser it exists to protect.
    #[test]
    fn a_division_does_not_open_a_comment() {
        assert_eq!(
            crate::transform::source_nesting::max_source_nesting_depth("const r = a / b; ({[]})"),
            3
        );
    }

    /// Brackets inside a line comment are text, not structure.
    ///
    /// Counting them turns a commented-out block into nesting the author never
    /// wrote, and a large enough one refuses to transform a file that is fine.
    #[test]
    fn brackets_in_a_line_comment_do_not_count() {
        assert_eq!(
            crate::transform::source_nesting::max_source_nesting_depth("// {{{{{{{{"),
            0
        );
        // The comment ends at the newline; what follows is code again.
        assert_eq!(
            crate::transform::source_nesting::max_source_nesting_depth("// {{{{\nconst a = ({;"),
            2
        );
        // Starting mid-line, so the step past `//` has to land right after it
        // rather than somewhere scaled off the offset it started from.
        assert_eq!(
            crate::transform::source_nesting::max_source_nesting_depth(
                "const a = 1; // {{\n({[]})"
            ),
            3
        );
    }

    /// Same for a block comment — including one holding a lone `*` or `/`.
    ///
    /// The terminator is the PAIR `*/`. Stopping at either byte alone ends the
    /// comment early and reads the rest of it as code.
    #[test]
    fn brackets_in_a_block_comment_do_not_count() {
        assert_eq!(
            crate::transform::source_nesting::max_source_nesting_depth("/* {{{ * / {{{ */"),
            0
        );
        // Code after the terminator counts again, which is what the step past
        // `*/` is for.
        assert_eq!(
            crate::transform::source_nesting::max_source_nesting_depth("/* {{{ */ ({["),
            3
        );
        // Same again from mid-line, where a step that scales with the offset
        // lands past the terminator instead of just after `/*`.
        assert_eq!(
            crate::transform::source_nesting::max_source_nesting_depth(
                "const a = 1; /* {{ */ ({[]})"
            ),
            3
        );
    }

    /// A bracket inside a string or template literal is data.
    ///
    /// This is the case the guard was written for: a file embedding a minified
    /// blob or a JSON fixture is not deeply nested source, and refusing to
    /// transform it would silently drop every sz prop in the file.
    #[test]
    fn brackets_in_a_quoted_literal_do_not_count() {
        assert_eq!(
            crate::transform::source_nesting::max_source_nesting_depth("const a = '{{{{';"),
            0
        );
        assert_eq!(
            crate::transform::source_nesting::max_source_nesting_depth("const a = \"{{{{\";"),
            0
        );
        assert_eq!(
            crate::transform::source_nesting::max_source_nesting_depth("const a = `{{{{`;"),
            0
        );
        // The scanner has to find the real closing quote, not run to the end.
        assert_eq!(
            crate::transform::source_nesting::max_source_nesting_depth("const a = '{{{{'; ({["),
            3
        );
    }

    /// An escaped quote does not close the literal it sits in.
    ///
    /// Treating it as the end hands the literal's remaining brackets to the
    /// depth count; skipping the wrong number of bytes past it loses the real
    /// closing quote and swallows the code that follows.
    #[test]
    fn an_escaped_quote_does_not_close_a_literal() {
        assert_eq!(
            crate::transform::source_nesting::max_source_nesting_depth(r"const a = 'it\'s {{{';"),
            0
        );
        assert_eq!(
            crate::transform::source_nesting::max_source_nesting_depth(r"const a = 'it\'s'; ({["),
            3
        );
    }

    /// Depth is the deepest point reached, not the balance at the end.
    #[test]
    fn depth_is_the_deepest_point_not_the_closing_balance() {
        assert_eq!(
            crate::transform::source_nesting::max_source_nesting_depth("{}{}{}{}"),
            1
        );
        assert_eq!(
            crate::transform::source_nesting::max_source_nesting_depth("{{{}}}{}"),
            3
        );
        // More closers than openers must not wrap a usize around.
        assert_eq!(
            crate::transform::source_nesting::max_source_nesting_depth("}}}}{"),
            1
        );
    }

    /// Source that never terminates a comment or literal still terminates the
    /// scan. This runs before the parser on every file, so a hang here is a
    /// hung build.
    #[test]
    fn an_unterminated_comment_or_literal_still_terminates() {
        assert_eq!(
            crate::transform::source_nesting::max_source_nesting_depth("/* {{{ and no end"),
            0
        );
        assert_eq!(
            crate::transform::source_nesting::max_source_nesting_depth("const a = '{{{ and no end"),
            0
        );
        assert_eq!(
            crate::transform::source_nesting::max_source_nesting_depth("const a = `{{{ and no end"),
            0
        );
        // A trailing backslash must not step past the end of the source.
        assert_eq!(
            crate::transform::source_nesting::max_source_nesting_depth(r"const a = 'x\"),
            0
        );
        // A trailing `*` is the byte before the one a `*/` check would read.
        assert_eq!(
            crate::transform::source_nesting::max_source_nesting_depth("/* {{{ no end *"),
            0
        );
    }

    /// Multi-byte text is stepped over, not misread as a bracket or a quote.
    #[test]
    fn multibyte_text_carries_no_depth() {
        assert_eq!(
            crate::transform::source_nesting::max_source_nesting_depth("const nhãn = '{{'; ({"),
            2
        );
    }

    /// A typo inside a static `szr()` argument joins the typo-check surface;
    /// `dynamic()` stays exempt.
    ///
    /// Both calls have their literal classes safelisted, but only szr's object
    /// is checked like an sz prop: dynamic() owns a runtime dev-warning for
    /// the same mistake, and its static argument is often a partial base that
    /// runtime values complete. Flip that gate and both diagnostics move to
    /// the wrong side at once.
    #[test]
    fn a_typo_inside_szr_is_reported_and_dynamic_is_exempt() {
        let file = TransformFile {
            filename: "/repo/src/Calls.tsx".to_string(),
            source: [
                "import { szr } from 'csszyx';",
                "import { dynamic } from 'csszyx/dynamic';",
                "export const a = szr({ pading: 4 });",
                "export const b = dynamic({ margn: 2 });",
            ]
            .join("\n"),
        };

        let result = transform_static_classes(&file, 0, super::Instant::now());
        let diagnostics = lines(&result).join("\n");

        assert_eq!(diagnostics, r#"unknown-key {"key":"pading"}"#);
    }

    /// Every refused szv factory is named, not just the first one recorded.
    ///
    /// The disqualified list is deduplicated by name. Invert that membership
    /// test and the list caps at one entry: the second factory's call sites
    /// fall back to the generic unknown-function advice, sending the author
    /// hunting for a different cause than the first factory's identical one.
    #[test]
    fn every_refused_factory_is_named_not_just_the_first() {
        let file = TransformFile {
            filename: "/repo/src/Two.tsx".to_string(),
            source: [
                "import { szv } from 'csszyx';",
                "export const A = () => <div sz={t({ c: 'blue' })} />;",
                "export const B = () => <div sz={u({ c: 'blue' })} />;",
                "const t = szv({ base: { color: 'red-500' }, variants: { c: { blue: { color: pick() } } } });",
                "const u = szv({ base: { color: 'red-500' }, variants: { c: { blue: { color: pick() } } } });",
            ]
            .join("\n"),
        };

        let result = transform_static_classes(&file, 0, super::Instant::now());
        let diagnostics = lines(&result).join("\n");

        assert_eq!(
            lines(&result),
            [
                r#"fallback-nudge {"site":"sz","shape":"szv-factory","detail":"t","path":"variants.c.blue.color"}"#,
                r#"fallback-nudge {"site":"sz","shape":"szv-factory","detail":"u","path":"variants.c.blue.color"}"#,
            ],
            "{diagnostics}"
        );
    }

    /// A typo inside an szv base is as findable as one on an element.
    ///
    /// The catalogue's base object rides the same unknown-key pass as sz
    /// props. The push is guarded on the base being non-empty; invert that
    /// and every real base skips the check while empty ones enter it — the
    /// diagnostic disappears exactly where it had something to say.
    #[test]
    fn a_typo_inside_an_szv_base_is_reported_like_an_sz_prop() {
        let file = TransformFile {
            filename: "/repo/src/Base.tsx".to_string(),
            source: [
                "import { szv } from 'csszyx';",
                "const t = szv({ base: { pading: 4 }, variants: { pad: { sm: { p: 2 } } } });",
                "export const A = () => <div sz={t({ pad: 'sm' })} />;",
            ]
            .join("\n"),
        };

        let result = transform_static_classes(&file, 0, super::Instant::now());
        let diagnostics = lines(&result).join("\n");

        assert!(
            diagnostics.contains(r#"unknown-key {"key":"pading"}"#),
            "{diagnostics}"
        );
    }

    /// A boolean that is no flag utility keeps its config out of a table, and
    /// is reported once, at the key.
    #[test]
    fn a_boolean_in_an_szv_config_is_reported_at_the_key_alone() {
        let file = TransformFile {
            filename: "/repo/src/Bool.tsx".to_string(),
            source: [
                "import { szv } from 'csszyx';",
                "const t = szv({ base: { underline: true, rounded: 'lg' }, variants: { pad: { sm: { p: 2 }, lg: { p: 8 } } } });",
                "export const A = () => <div sz={t({ pad: 'sm' })} />;",
            ]
            .join("\n"),
        };

        let result = transform_static_classes(&file, 0, super::Instant::now());
        let diagnostics = lines(&result).join("\n");

        assert_eq!(
            lines(&result),
            [
                r#"removed-key {"form":"sugar","key":"underline","replacement":"decoration: 'underline'"}"#,
            ],
            "{diagnostics}"
        );
    }

    /// `S.card` on an imported binding is reported as the import, by name.
    ///
    /// The classifier walks a member chain to its root object. Drop the
    /// static-member hop and the same expression reads as an anonymous member
    /// access: the advice loses the one name the author can act on, and stops
    /// pointing at the export that needs to become a static literal.
    #[test]
    fn a_member_read_on_an_import_is_reported_as_the_import() {
        let file = TransformFile {
            filename: "/repo/src/Member.tsx".to_string(),
            source: [
                "import { styles } from './styles';",
                "export const A = () => <div sz={styles.card} />;",
            ]
            .join("\n"),
        };

        let result = transform_static_classes(&file, 0, super::Instant::now());
        let diagnostics = lines(&result).join("\n");

        assert_eq!(
            diagnostics,
            r#"fallback-missing-css {"site":"sz","shape":"import","detail":"styles","path":""}"#
        );
    }

    /// Same root, spelled with brackets: `S['card']` walks to the import too.
    #[test]
    fn a_computed_member_read_on_an_import_is_reported_as_the_import() {
        let file = TransformFile {
            filename: "/repo/src/Computed.tsx".to_string(),
            source: [
                "import { styles } from './styles';",
                "export const A = () => <div sz={styles['card']} />;",
            ]
            .join("\n"),
        };

        let result = transform_static_classes(&file, 0, super::Instant::now());
        let diagnostics = lines(&result).join("\n");

        assert_eq!(
            diagnostics,
            r#"fallback-missing-css {"site":"sz","shape":"import","detail":"styles","path":""}"#
        );
    }

    /// A value read from an object that holds a method stays a runtime value,
    /// whether the method is the member read or sits beside it.
    ///
    /// The parser keeps a method apart from a property. The lookup walks past
    /// one under another name and stops at one under the name read; an object
    /// that holds a function is not folded either way.
    #[test]
    fn a_member_value_read_from_an_object_with_a_method_stays_a_runtime_value() {
        for object in [
            "{ md: 4, format() {}, get max() { return 8; } }",
            "{ md() {} }",
        ] {
            let file = TransformFile {
                filename: "/repo/src/Method.tsx".to_string(),
                source: format!(
                    "const sizes = {object};\nexport const A = () => <div sz={{{{ p: sizes.md }}}} />;"
                ),
            };

            let result = transform_static_classes(&file, 0, super::Instant::now());

            assert!(
                result.code.ends_with(
                    r#"<div className="p-(--_sz-p)" style={{"--_sz-p": __szSpacingVar(sizes.md, "p")}} />;"#
                ),
                "{}",
                result.code
            );
            assert_eq!(lines(&result), Vec::<String>::new(), "{object}");
        }
    }

    /// A method inside an `sz` object leaves the whole object to the runtime.
    /// It names no class, so only the other members are reported.
    #[test]
    fn an_sz_object_holding_a_method_is_left_to_the_runtime() {
        let cases: [(&str, &[&str]); 3] = [
            ("{ p: 4, helper() {} }", &[]),
            (
                "{ p: 4, m: gap, helper() {} }",
                &[r#"fallback-nudge {"site":"sz","shape":"identifier","detail":"gap","path":""}"#],
            ),
            (
                "{ ...(on ? { p: 1 } : { p: 2 }), helper() {} }",
                &["unresolvable-spread {}"],
            ),
        ];
        for (sz, reports) in cases {
            let file = TransformFile {
                filename: "/repo/src/Holds.tsx".to_string(),
                source: format!("export const A = ({{ on, gap }}) => <div sz={{{sz}}} />;"),
            };

            let result = transform_static_classes(&file, 0, super::Instant::now());

            assert!(
                result.code.contains(&format!("className={{_sz({sz})}}")),
                "{}",
                result.code
            );
            assert_eq!(lines(&result), reports, "{sz}");
        }
    }

    /// A spread object whose `style` is a method is not merged into: the
    /// style `sz` writes stays its own attribute and the spread is reported.
    #[test]
    fn a_spread_whose_style_is_a_method_is_not_merged_into() {
        let file = TransformFile {
            filename: "/repo/src/StyleMethod.tsx".to_string(),
            source: "export const A = ({ w }) => <div sz={{ w }} {...{ style() {} }} />;"
                .to_string(),
        };

        let result = transform_static_classes(&file, 0, super::Instant::now());

        assert_eq!(
            result.code,
            r#"export const A = ({ w }) => <div className="w-(--_sz-w)" style={{"--_sz-w": __szSpacingVar(w, "w")}} {...{ style() {} }} />;"#
        );
        assert_eq!(lines(&result), ["style-override {}"]);
    }

    /// Every removed-sugar family reports its own canonical replacement.
    ///
    /// The table is generated, but the report reads it one key at a time, so a
    /// family nobody exercised would ship a message pointing at the wrong
    /// replacement and nothing would notice. One key per family, plus the
    /// branch for a key the table does not answer for.
    #[test]
    fn each_removed_sugar_family_names_its_own_replacement() {
        let report = |prop: &str| {
            let file = TransformFile {
                filename: "/repo/src/Sugar.tsx".to_string(),
                source: format!("export const A = () => <div sz={{{{ {prop} }}}} />;"),
            };
            lines(&transform_static_classes(&file, 0, super::Instant::now())).join("\n")
        };

        for (prop, canonical) in [
            ("notItalic: true", "fontStyle: 'normal'"),
            ("underline: true", "decoration: 'underline'"),
            ("overline: true", "decoration: 'overline'"),
            ("lineThrough: true", "decoration: 'line-through'"),
            ("noUnderline: true", "decoration: 'none'"),
            ("antialiased: true", "fontSmoothing: 'grayscale'"),
            ("subpixelAntialiased: true", "fontSmoothing: 'subpixel'"),
        ] {
            let diagnostics = report(prop);
            let key = prop.trim_end_matches(": true");
            assert_eq!(
                diagnostics,
                format!(
                    r#"removed-key {{"form":"sugar","key":"{key}","replacement":"{canonical}"}}"#
                ),
                "{prop} must name {canonical}"
            );
        }

        // A key the replacement table has no entry for reports nothing here —
        // the collector keys on the removed-sugar list, and the two are
        // generated from the same source, so a gap between them would be a
        // message with no replacement to offer rather than a wrong one.
        assert!(!report("p: 4").contains("removed-key"));
    }

    /// Lower one JSX module and return its classes and diagnostics.
    fn layers_run(sz: &str) -> (String, Vec<String>) {
        let file = TransformFile {
            filename: "/repo/src/Layers.jsx".to_string(),
            source: format!("export const A = ({{ c, m }}) => <p sz={{{sz}}} />;"),
        };
        let result = transform_static_classes(&file, 0, super::Instant::now());
        (result.classes.join(" "), lines(&result))
    }

    /// A value's important suffix is a class suffix, not part of the value,
    /// so a moved value written with one is still named as moved, on its key
    /// and on an alias of it, as the runtime names it.
    #[test]
    fn a_moved_value_is_named_with_its_important_suffix_split_off() {
        for (sz, line) in [
            (
                "{ touch: 'pan-x!' }",
                r#"moved-value {"form":"value","key":"touch","value":"pan-x"}"#,
            ),
            (
                "{ touchAction: 'pan-y!' }",
                r#"moved-value {"form":"value","key":"touchAction","value":"pan-y"}"#,
            ),
        ] {
            let (classes, diagnostics) = layers_run(sz);
            assert_eq!(classes, "", "{sz}");
            assert_eq!(diagnostics, [line], "{sz}");
        }
    }

    /// A parametric variant's bodies are sz objects, as the lowering and the
    /// runtime read them, so every key and value family reports inside one as
    /// it does at the top.
    #[test]
    fn every_key_value_family_reports_inside_a_parametric_variant() {
        for (sz, code) in [
            ("{ group: { hover: { dispaly: 'flex' } } }", "unknown-key"),
            ("{ data: { foo: { dispaly: 'block' } } }", "unknown-key"),
            (
                "{ group: { card: { hover: { dispaly: 'grid' } } } }",
                "unknown-key",
            ),
            (
                "{ peer: { hover: { backgroundColor: 'red-500' } } }",
                "canonical-key",
            ),
            ("{ has: { img: { fontVariant: 'x' } } }", "removed-key"),
            ("{ has: { img: { p: 1.3 } } }", "off-scale-value"),
            ("{ group: { has: { img: { p: 1.1 } } } }", "off-scale-value"),
            ("{ peer: { focus: { p: '1.3' } } }", "off-scale-value"),
            (
                "{ not: { supports: { 'display:grid': { p: '1.1' } } } }",
                "off-scale-value",
            ),
            (
                "{ aria: { checked: { display: 'flx' } } }",
                "closed-enum-value",
            ),
            (
                "{ not: { first: { borderT: 'dashed' } } }",
                "per-side-border-style",
            ),
            (
                "{ group: { focus: { p: { a: 1, b: 2 } } } }",
                "property-object",
            ),
            (
                "{ data: { open: { container: { p: 4 } } } }",
                "non-variant-object",
            ),
        ] {
            let (_, diagnostics) = layers_run(sz);
            assert!(
                diagnostics
                    .iter()
                    .any(|line| line.starts_with(&format!("{code} "))),
                "{sz}: {diagnostics:?}"
            );
        }
    }

    /// A parametric variant's parameters are names, not sz keys: a data
    /// attribute called `container` is no `container` key.
    #[test]
    fn a_parametric_variant_s_parameters_are_not_judged_as_keys() {
        for (sz, classes) in [
            (
                "{ group: { data: { container: { p: 4 } } } }",
                "group-data-[container]:p-4",
            ),
            (
                "{ peer: { name: { data: { container: { p: 4 } } } } }",
                "peer-data-[container]/name:p-4",
            ),
            ("{ data: { dispaly: { p: 4 } } }", "data-[dispaly]:p-4"),
            ("{ has: { img: { p: 4 } } }", "has-[img]:p-4"),
            ("{ group: { '.card': { p: 4 } } }", "group-[.card]:p-4"),
            (
                "{ group: { a: { '[data-open]': { p: 4 } } } }",
                "group-[[data-open]]/a:p-4",
            ),
            (
                "{ peer: { a: { '[.b:hover]': { p: 4 } } } }",
                "peer-[.b:hover]/a:p-4",
            ),
            ("{ min: { md: { p: 4 } } }", "min-md:p-4"),
            ("{ max: { '330px': { p: 4 } } }", "max-[330px]:p-4"),
            ("{ aria: { 'sort=asc': { p: 4 } } }", "aria-[sort=asc]:p-4"),
            (
                "{ group: { card: { hover: { p: 4 } } } }",
                "group-hover/card:p-4",
            ),
            (
                "{ not: { supports: { 'display:grid': { p: 4 } } } }",
                "not-supports-[display:grid]:p-4",
            ),
        ] {
            let (emitted, diagnostics) = layers_run(sz);
            assert_eq!(emitted, classes, "{sz}");
            assert!(diagnostics.is_empty(), "{sz}: {diagnostics:?}");
        }
    }

    /// Removed boolean sugar is known only in its `true` form, which its own
    /// report names. With any other value it is a key no table owns, unless a
    /// table owns it in its own right (`flex: 1`), as the runtime reads it.
    #[test]
    fn removed_sugar_holding_a_value_is_an_unknown_key() {
        let (classes, diagnostics) = layers_run("{ tabularNums: 'x' }");
        assert_eq!(classes, "tabular-nums-x");
        assert_eq!(diagnostics, [r#"unknown-key {"key":"tabularNums"}"#]);
        let (classes, diagnostics) = layers_run("{ flex: 'x' }");
        assert_eq!(classes, "flex-x");
        assert!(diagnostics.is_empty(), "{diagnostics:?}");
        let (classes, diagnostics) = layers_run("{ tabularNums: true }");
        assert_eq!(classes, "");
        assert!(
            diagnostics
                .iter()
                .all(|line| line.starts_with("removed-key ")),
            "{diagnostics:?}"
        );
    }

    /// An ARIA state name is the `aria` variant's parameter. Written as a key
    /// holding a scalar it is a key no table owns, as the runtime reads it —
    /// unless a table owns it in its own right (`checked` is a variant,
    /// `hidden: true` removed sugar).
    #[test]
    fn an_aria_state_name_holding_a_scalar_is_an_unknown_key() {
        for key in [
            "expanded", "hidden", "pressed", "readonly", "selected", "busy", "current", "live",
            "atomic", "modal",
        ] {
            for value in ["'x'", "1", "true"] {
                if key == "hidden" && value == "true" {
                    continue;
                }
                let sz = format!("{{ {key}: {value} }}");
                let (_, diagnostics) = layers_run(&sz);
                assert_eq!(
                    diagnostics,
                    [format!(r#"unknown-key {{"key":"{key}"}}"#)],
                    "{sz}"
                );
            }
        }
        for key in ["checked", "disabled", "required", "invalid"] {
            let (_, diagnostics) = layers_run(&format!("{{ {key}: 'x' }}"));
            assert!(diagnostics.is_empty(), "{key}: {diagnostics:?}");
        }
        // The documented form, the `aria` variant's parameter, reports nothing.
        for (sz, classes) in [
            (
                "{ aria: { expanded: { bg: 'red-500' } } }",
                "aria-expanded:bg-red-500",
            ),
            ("{ aria: { hidden: { p: 4 } } }", "aria-hidden:p-4"),
            ("{ aria: { sort: { p: 4 } } }", "aria-[sort]:p-4"),
            (
                "{ group: { aria: { pressed: { p: 4 } } } }",
                "group-aria-pressed:p-4",
            ),
        ] {
            let (emitted, diagnostics) = layers_run(sz);
            assert_eq!(emitted, classes, "{sz}");
            assert!(diagnostics.is_empty(), "{sz}: {diagnostics:?}");
        }
    }

    #[test]
    fn an_sz_array_layers_a_stand_alone_keyword_and_its_groups_later_wins() {
        for (sz, expected) in [
            (
                "[{ contain: 'strict', containPaint: true }, { contain: 'none' }]",
                "contain-none",
            ),
            (
                "[{ touch: 'auto' }, { touchPanX: 'x' }, { touch: 'none' }]",
                "touch-none",
            ),
            (
                "[{ contain: 'strict' }, { containPaint: true }]",
                "contain-paint",
            ),
            // An inactive group replaces nothing.
            (
                "[{ contain: 'strict' }, { containPaint: false }]",
                "contain-strict",
            ),
            // A layer settles its own keyword first; its reset still applies.
            (
                "[{ numSpacing: 'tabular' }, { nums: 'normal', numFigure: 'oldstyle' }]",
                "oldstyle-nums",
            ),
            // A key set again takes the later place, family keys too.
            ("[{ p: 2, m: 1 }, { p: 4 }]", "m-1 p-4"),
            (
                "[{ touchPanX: 'x', p: 1 }, { touchPanX: 'left' }]",
                "p-1 touch-pan-left",
            ),
            // A keyword its own layer settled away still drops the earlier one.
            (
                "[{ nums: 'normal' }, { nums: 'normal', numFigure: 'lining' }]",
                "lining-nums",
            ),
        ] {
            let (classes, diagnostics) = layers_run(sz);
            assert_eq!(classes, expected, "{sz}");
            assert!(diagnostics.is_empty(), "{sz}: {diagnostics:?}");
        }
    }

    /// A group's value written on the stand-alone key is named as that
    /// group's value even where a later group replaces it: layering it would
    /// keep the same wrong key.
    #[test]
    fn a_group_value_before_a_group_is_named_as_the_group_value() {
        let (classes, diagnostics) = layers_run("{ contain: 'size!', containPaint: true }");
        assert_eq!(classes, "contain-paint");
        assert_eq!(
            diagnostics,
            [concat!(
                r#"closed-enum-value {"form":"sibling-group","key":"contain","value":"size","#,
                r#""groupKey":"containSize","groupValue":"size"}"#
            )]
        );
        let (classes, diagnostics) = layers_run("{ containSize: 'size', containPaint: true }");
        assert_eq!(classes, "contain-size contain-paint");
        assert!(diagnostics.is_empty(), "{diagnostics:?}");
    }

    /// Only an alignment key names a CSS longhand as its short form: the same
    /// word on another key is that key's own value.
    #[test]
    fn a_css_alignment_word_on_another_key_is_not_named_as_its_short_form() {
        let (classes, diagnostics) = layers_run("{ justify: 'flex-start', p: 'flex-start' }");
        assert_eq!(classes, "justify-flex-start p-flex-start");
        assert_eq!(
            diagnostics
                .iter()
                .filter(|line| line.starts_with("closed-enum-value"))
                .count(),
            1,
            "{diagnostics:?}"
        );
    }

    #[test]
    fn a_stand_alone_keyword_before_its_group_is_named() {
        let (classes, diagnostics) =
            layers_run("{ contain: 'strict', containPaint: true, contain: 'none' }");
        assert_eq!(classes, "contain-paint");
        assert_eq!(
            diagnostics,
            [
                r#"global-before-group {"global":"contain","value":"none","valueType":"string","group":"containPaint"}"#
            ]
        );
        let (classes, diagnostics) =
            layers_run("{ containLayout: true, contain: 'none', contain: 'strict' }");
        assert_eq!(classes, "contain-strict");
        assert!(diagnostics.is_empty(), "{diagnostics:?}");
    }

    #[test]
    fn a_value_of_a_sibling_group_names_the_group_key() {
        let (classes, diagnostics) = layers_run("{ contain: 'paint', md: { nums: 'tabular' } }");
        assert_eq!(classes, "contain-paint md:tabular-nums");
        assert_eq!(
            diagnostics,
            [
                r#"closed-enum-value {"form":"sibling-group","key":"contain","value":"paint","groupKey":"containPaint","groupValue":"true"}"#,
                r#"closed-enum-value {"form":"sibling-group","key":"nums","value":"tabular","groupKey":"numSpacing","groupValue":"tabular"}"#,
            ]
        );
    }

    #[test]
    fn a_replaced_flag_and_a_moved_alias_value_name_their_replacement() {
        let (_, diagnostics) = layers_run("{ ordinal: true, touchAction: 'pan-y' }");
        assert_eq!(
            diagnostics,
            [
                r#"removed-key {"form":"replaced","key":"ordinal","replacement":"numOrdinal: true"}"#,
                r#"moved-value {"form":"value","key":"touchAction","value":"pan-y"}"#,
            ]
        );
    }

    #[test]
    fn a_moved_value_in_a_conditional_is_named() {
        let (_, diagnostics) = layers_run(
            "{ touch: m ? 'pan-x' : 'auto', md: { touch: m ? 'pan-up' : undefined }, hover: m ? { touch: 'pinch-zoom' } : {} }",
        );
        let joined = diagnostics.join("\n");
        for moved in [
            r#"moved-value {"form":"value","key":"touch","value":"pan-x"}"#,
            r#"moved-value {"form":"value","key":"touch","value":"pan-up"}"#,
            r#"moved-value {"form":"value","key":"touch","value":"pinch-zoom"}"#,
        ] {
            assert!(
                diagnostics.iter().any(|line| line == moved),
                "{moved} in {joined}"
            );
        }
    }

    #[test]
    fn a_finding_about_the_key_of_a_conditional_is_reported_once() {
        for (sz, expected) in [
            (
                "{ bgg: m ? 'red' : 'blue' }",
                r#"unknown-key {"key":"bgg"}"#,
            ),
            (
                "{ bgg: m ? 'red' : n ? 'blue' : 'white' }",
                r#"unknown-key {"key":"bgg"}"#,
            ),
            (
                "{ expanded: m ? 'x' : n ? 'y' : 'z' }",
                r#"unknown-key {"key":"expanded"}"#,
            ),
            (
                "{ p: m ? { m: 1 } : n ? { m: 2 } : { m: 3 } }",
                r#"property-object {"key":"p","nestedKeys":["m"]}"#,
            ),
        ] {
            let (_, diagnostics) = layers_run(sz);
            assert_eq!(diagnostics, [expected], "{sz}");
        }
        // A project variant is no unknown key, and what it holds is checked.
        let (_, diagnostics) = layers_run("{ tablet: m ? { p: 1 } : n ? { bgg: 'red' } : {} }");
        assert_eq!(diagnostics, [r#"unknown-key {"key":"bgg"}"#]);
    }

    #[test]
    fn a_colour_object_with_a_conditional_member_is_checked_per_branch() {
        for sz in [
            "{ bg: { color: 'black', op: m ? 0.5 : n ? 150 : 100 } }",
            "{ hover: { bg: { color: 'black', op: m ? 0.5 : n ? 150 : 100 } } }",
            "[{ m: 1 }, { bg: { color: 'black', op: m ? 0.5 : n ? 150 : 100 } }]",
        ] {
            let (_, diagnostics) = layers_run(sz);
            assert_eq!(diagnostics.len(), 2, "{sz}: {diagnostics:?}");
            assert!(
                diagnostics
                    .iter()
                    .all(|line| line.starts_with("opacity-value ")),
                "{sz}: {diagnostics:?}"
            );
        }
        // The member beside the conditional reaches every branch and is named once.
        let (_, diagnostics) =
            layers_run("{ bg: { color: m ? 'black' : n ? 'white' : 'red-500', op: 150 } }");
        assert_eq!(diagnostics.len(), 1, "{diagnostics:?}");
    }

    #[test]
    fn a_runtime_value_beside_the_other_side_of_its_family_is_named() {
        // The form says which of the two the object writes first.
        let layered = |form: &str, key: &str, other: &str| {
            format!(
                r#"runtime-family-conflict {{"form":"{form}","key":"{key}","other":"{other}"}}"#
            )
        };
        for (sz, expected) in [
            (
                "{ touch: 'none', touchPanX: c ? 'x' : undefined }",
                vec![layered("other-first", "touchPanX", "touch")],
            ),
            (
                "{ md: { contain: 'strict', containPaint: c } }",
                vec![layered("other-first", "containPaint", "contain")],
            ),
            (
                "{ contain: c ? 'strict' : 'none', containPaint: true }",
                vec![layered("key-first", "contain", "containPaint")],
            ),
            (
                "{ numSpacing: m ? 'tabular' : 'proportional', nums: c ? 'normal' : undefined }",
                vec![layered("key-first", "numSpacing", "nums")],
            ),
            (
                "{ touchPanX: c ? 'x' : undefined, touchPanY: 'up' }",
                vec![],
            ),
        ] {
            assert_eq!(layers_run(sz).1, expected, "{sz}");
        }
    }

    /// The AST-free fast path keeps a repeated key; JavaScript keeps the
    /// first place and the last value, and so does the settlement.
    #[test]
    fn a_repeated_keyword_key_reads_the_first_place_and_the_last_value() {
        let run = |sz: &str| {
            let result = transform_file(&TransformFile {
                filename: "/repo/src/Dup.jsx".to_string(),
                source: format!("export const A = () => <p sz={{{{ {sz} }}}} />;"),
            });
            (result.classes.join(" "), lines(&result))
        };
        let (classes, diagnostics) = run("contain: 'strict', containPaint: true, contain: 'none'");
        assert_eq!(classes, "contain-paint");
        assert_eq!(
            diagnostics,
            [
                r#"global-before-group {"global":"contain","value":"none","valueType":"string","group":"containPaint"}"#
            ]
        );
        let (classes, diagnostics) = run("containLayout: true, contain: 'none', contain: 'strict'");
        assert_eq!(classes, "contain-strict");
        assert!(diagnostics.is_empty(), "{diagnostics:?}");
    }

    /// Every key, not only a family's: the fast path leaves the object to the
    /// AST path, which reads it as JavaScript does.
    #[test]
    fn a_repeated_plain_key_reads_the_first_place_and_the_last_value() {
        let result = transform_file(&TransformFile {
            filename: "/repo/src/Dup.jsx".to_string(),
            source: "export const A = () => <p sz={{ p: 2, m: 1, p: 4 }} />;".to_string(),
        });
        assert_eq!(result.classes.join(" "), "p-4 m-1");
    }

    #[test]
    fn an_alias_of_a_stand_alone_key_with_a_runtime_value_names_where_values_went() {
        let (_, moved) = layers_run("{ touchAction: m ? 'pan-x' : undefined }");
        assert_eq!(
            moved,
            [r#"moved-value {"form":"value","key":"touchAction","value":"pan-x"}"#]
        );
        let (_, standing) = layers_run("{ touchAction: m ? 'none' : 'auto' }");
        assert_eq!(
            standing,
            [r#"canonical-key {"form":"alias","key":"touchAction"}"#]
        );
        let (_, runtime) = layers_run("{ touchAction: m ? c : 'pan-y' }");
        assert_eq!(
            runtime,
            [
                r#"moved-value {"form":"value","key":"touchAction","value":"pan-y"}"#,
                r#"removed-key {"form":"runtime-alias","key":"touchAction","replacement":"touch"}"#,
            ]
        );
    }

    #[test]
    fn a_family_conflict_in_an_sz_array_element_is_named() {
        let (_, diagnostics) =
            layers_run("[{ p: 1 }, { touchPanX: c ? 'x' : undefined, touch: 'none' }]");
        assert_eq!(
            diagnostics,
            [r#"runtime-family-conflict {"form":"key-first","key":"touchPanX","other":"touch"}"#]
        );
        let (_, layered) = layers_run("[{ touch: 'none' }, { touchPanX: c ? 'x' : undefined }]");
        assert!(layered.is_empty(), "{layered:?}");
    }

    #[test]
    fn a_stand_alone_key_of_any_literal_before_its_group_is_named() {
        let (_, diagnostics) =
            layers_run("{ contain: 1, containPaint: true, md: { touch: true, touchPanX: 'x', nums: { a: 1 }, numFigure: 'lining' } }");
        let named: Vec<_> = diagnostics
            .iter()
            .filter(|line| line.starts_with("global-before-group "))
            .collect();
        assert_eq!(
            named,
            [
                r#"global-before-group {"global":"contain","value":"1","valueType":"number","group":"containPaint"}"#,
                r#"global-before-group {"global":"touch","value":"true","valueType":"boolean","group":"touchPanX"}"#,
            ],
            "{diagnostics:?}"
        );
    }

    #[test]
    fn a_moved_value_a_later_group_replaced_is_named_by_the_order_only() {
        let (classes, diagnostics) = layers_run("{ touch: 'pan-x', touchPanX: 'left' }");
        assert_eq!(classes, "touch-pan-left");
        assert_eq!(
            diagnostics,
            [
                r#"global-before-group {"global":"touch","value":"pan-x","valueType":"string","group":"touchPanX"}"#
            ]
        );
    }

    #[test]
    fn a_parameter_value_is_selector_text_not_an_sz_key() {
        let (_, diagnostics) =
            layers_run("{ data: { touch: 'pan-x' }, aria: { touch: 'none', touchPanX: 'x' } }");
        assert!(diagnostics.is_empty(), "{diagnostics:?}");
    }

    #[test]
    fn a_removed_key_with_a_runtime_value_keeps_its_own_report() {
        let (_, diagnostics) = layers_run("{ backgroundColor: c }");
        assert_eq!(
            diagnostics,
            [r#"canonical-key {"form":"alias","key":"backgroundColor"}"#]
        );
    }

    /// A CSS shorthand csszyx writes as two keys is dropped like an alias,
    /// in the form whose help names both keys.
    #[test]
    fn a_split_shorthand_is_named_in_its_own_form() {
        let (classes, diagnostics) = layers_run("{ font: 'bold', scrollbarColor: c, p: 2 }");
        assert_eq!(classes, "p-2");
        assert_eq!(
            diagnostics,
            [
                r#"canonical-key {"form":"font","key":"font"}"#,
                r#"canonical-key {"form":"scrollbar-color","key":"scrollbarColor"}"#,
            ]
        );
    }

    #[test]
    fn removed_flex_sugar_is_named_on_either_branch_of_a_ternary() {
        let sugar = |sz: &str| {
            layers_run(sz)
                .1
                .iter()
                .any(|line| line == r#"removed-key {"form":"sugar","key":"flex","replacement":"display: 'flex'"}"#)
        };
        assert!(sugar("{ flex: c ? 1 : true }"));
        assert!(sugar("{ flex: c ? true : 1 }"));
        assert!(sugar("{ flex: c ? 1 : m ? 2 : true }"));
        assert!(!sugar("{ flex: c ? 1 : 2 }"));
    }

    #[test]
    fn an_array_merge_settles_each_layer_and_keeps_other_keys() {
        for (sz, expected) in [
            (
                "[{ md: { contain: 'strict', containPaint: true } }, { md: { containPaint: false } }]",
                "",
            ),
            (
                "[{ p: 1, containPaint: true }, { contain: 'none' }]",
                "p-1 contain-none",
            ),
        ] {
            let (classes, diagnostics) = layers_run(sz);
            assert_eq!(classes, expected, "{sz}");
            assert!(diagnostics.is_empty(), "{sz}: {diagnostics:?}");
        }
    }

    /// Every diagnostic carries its code, at the offset it is about, and the
    /// two lists stay index-parallel. The text is unchanged; only the code and
    /// the offset are new.
    #[test]
    #[allow(clippy::too_many_lines)]
    fn every_diagnostic_carries_its_code_at_its_offset() {
        use super::super::generated::diagnostic_codes::{DiagnosticCode, DIAGNOSTIC_CODES};
        let cases: [(DiagnosticCode, String, TransformOptions); 38] = [
            (
                DiagnosticCode::UnknownKey,
                "<div sz={{ xyzzy: 4 }} />".into(),
                TransformOptions::default(),
            ),
            (
                DiagnosticCode::CanonicalKey,
                "<div sz={{ backgroundColor: 'red-500' }} />".into(),
                TransformOptions::default(),
            ),
            (
                DiagnosticCode::RemovedKey,
                "<div sz={{ maskFrom: '10%' }} />".into(),
                TransformOptions::default(),
            ),
            (
                DiagnosticCode::NumericKey,
                "<div sz={{ 0: 'x' }} />".into(),
                TransformOptions::default(),
            ),
            (
                DiagnosticCode::ClosedEnumValue,
                "<div sz={{ display: 'bogus' }} />".into(),
                TransformOptions::default(),
            ),
            (
                DiagnosticCode::SlashOpacityString,
                "<div sz={{ bg: 'red-500/50' }} />".into(),
                TransformOptions::default(),
            ),
            (
                DiagnosticCode::ColorSlashOpacity,
                "<div sz={{ bg: { color: 'red-500/50', op: 20 } }} />".into(),
                TransformOptions::default(),
            ),
            (
                DiagnosticCode::OffScaleValue,
                "<div sz={{ p: 1.3 }} />".into(),
                TransformOptions::default(),
            ),
            (
                DiagnosticCode::PerSideBorderStyle,
                "<div sz={{ hover: { borderT: 'dashed' } }} />".into(),
                TransformOptions::default(),
            ),
            (
                DiagnosticCode::PropertyObject,
                "<div sz={{ p: { x: 4 } }} />".into(),
                TransformOptions::default(),
            ),
            (
                DiagnosticCode::HasArgumentVariant,
                "<div sz={{ has: { sm: { p: 4 } } }} />".into(),
                TransformOptions::default(),
            ),
            (
                DiagnosticCode::HasNestedState,
                "<div sz={{ has: { input: { disabled: { p: 4 } } } }} />".into(),
                TransformOptions::default(),
            ),
            (
                DiagnosticCode::NonVariantObject,
                "<div sz={{ container: { x: 1 } }} />".into(),
                TransformOptions::default(),
            ),
            (
                DiagnosticCode::UnknownField,
                "<div sz={{ maskLinear: { zzz: 1 } }} />".into(),
                TransformOptions::default(),
            ),
            (
                DiagnosticCode::RuntimeValue,
                "<div sz={{ alignContent: v }} />".into(),
                TransformOptions::default(),
            ),
            (
                DiagnosticCode::UnresolvableSpread,
                "<div sz={{ ...v.x, p: 4 }} />".into(),
                TransformOptions::default(),
            ),
            (
                DiagnosticCode::StyleOverride,
                "<div sz={{ w: v }} {...v} />".into(),
                TransformOptions::default(),
            ),
            (
                DiagnosticCode::SzsSlotMap,
                "<div szs={{ a: { p: 4 } }} />".into(),
                TransformOptions::default(),
            ),
            (
                DiagnosticCode::SzRecover,
                "<div szRecover={v} sz={{ p: 4 }} />".into(),
                TransformOptions::default(),
            ),
            (
                DiagnosticCode::ClassPrecedence,
                "<div className={v.className} sz={{ p: 4 }} />".into(),
                TransformOptions::default(),
            ),
            (
                DiagnosticCode::DuplicateSz,
                "<div sz={{ p: 4 }} sz={{ m: 2 }} />".into(),
                TransformOptions::default(),
            ),
            (
                DiagnosticCode::SpreadSplitClass,
                "<div className=\"card\" {...v} sz={{ p: 4 }} />".into(),
                TransformOptions::default(),
            ),
            (
                DiagnosticCode::MovedValue,
                "<div sz={{ touchAction: 'pan-y' }} />".into(),
                TransformOptions::default(),
            ),
            (
                DiagnosticCode::GlobalBeforeGroup,
                "<div sz={{ contain: 'strict', containPaint: true }} />".into(),
                TransformOptions::default(),
            ),
            (
                DiagnosticCode::RuntimeFamilyConflict,
                "<div sz={{ touch: 'none', touchPanX: v ? 'x' : undefined }} />".into(),
                TransformOptions::default(),
            ),
            (
                DiagnosticCode::FallbackMissingCss,
                "<div sz={s} />".into(),
                TransformOptions::default(),
            ),
            (
                DiagnosticCode::FallbackNudge,
                "<div sz={v} />".into(),
                TransformOptions::default(),
            ),
            (
                DiagnosticCode::MergeClassifierUnavailable,
                "<div sz={{ p: 4 }} />".into(),
                TransformOptions {
                    merge_table_json: Some("[]".to_string()),
                    ..TransformOptions::default()
                },
            ),
            (
                DiagnosticCode::ParseError,
                "<div sz={{ p: v ? 4 : 2 }} />;\nconst broken = ;".into(),
                TransformOptions::default(),
            ),
            (
                DiagnosticCode::NestingDepth,
                "{".repeat(70),
                TransformOptions::default(),
            ),
            (
                DiagnosticCode::UnsupportedDynamicSz,
                "<div sz />".into(),
                TransformOptions::default(),
            ),
            (
                DiagnosticCode::AstBudget,
                "<><div sz={{ p: v ? 4 : 2 }} /><span /><span /></>".into(),
                TransformOptions {
                    ast_budget: Some(3),
                    ..TransformOptions::default()
                },
            ),
            (
                DiagnosticCode::MangleVarsHoistSkipped,
                "<div sz={{ color: v }} />;\nexport const B = ({ v }) => <div sz={{ color: v }} />"
                    .into(),
                TransformOptions {
                    mangle_vars: true,
                    ..TransformOptions::default()
                },
            ),
            (
                DiagnosticCode::BracketedValue,
                "<div sz={{ w: '[1/2]' }} />".into(),
                TransformOptions::default(),
            ),
            (
                DiagnosticCode::VariableShadowOpacity,
                "<div sz={{ shadow: { size: '--s', op: 50 } }} />".into(),
                TransformOptions::default(),
            ),
            (
                DiagnosticCode::RedundantBracket,
                "<div sz={{ w: '[100px]' }} />".into(),
                TransformOptions::default(),
            ),
            (
                DiagnosticCode::OpacityValue,
                "<div sz={{ bg: { color: 'red-500', op: 150 } }} />".into(),
                TransformOptions::default(),
            ),
            (
                DiagnosticCode::UnderscoreSpace,
                "<div sz={{ content: \"'a_b'\" }} />".into(),
                TransformOptions::default(),
            ),
        ];
        // Every code the engine emits has a case; `unsigned-value`, the
        // build-time oracle's verdict (ADR 0012, 0022), is not one of them.
        assert_eq!(
            cases.iter().map(|(code, ..)| *code).collect::<Vec<_>>(),
            DIAGNOSTIC_CODES.to_vec()
        );
        for (code, jsx, options) in cases {
            let source =
                format!("import {{ s }} from './s';\nexport const A = ({{ v }}) => {jsx};");
            let result = transform_file_with_options(
                &TransformFile {
                    filename: "/repo/src/A.tsx".to_string(),
                    source,
                },
                options,
            );
            assert!(
                result.issues.iter().any(|issue| issue.code == code),
                "{code:?}: {:?}",
                result.issues
            );
        }
    }

    /// An issue points at the key it reports, not at the file.
    #[test]
    fn an_issue_points_at_its_key() {
        let source = "export const A = () => <div sz={{ p: 4, xyzzy: 4 }} />;";
        let result = transform_file(&TransformFile {
            filename: "/repo/src/A.tsx".to_string(),
            source: source.to_string(),
        });
        assert_eq!(
            result.issues,
            [super::super::Issue {
                code: super::super::DiagnosticCode::UnknownKey,
                start: u32::try_from(source.find("xyzzy").expect("the key")).expect("small"),
                args: super::super::Args::default()
                    .with("key", super::super::ArgValue::Text("xyzzy".to_string())),
            }]
        );
    }

    /// A sign goes onto the utility on every key, in Tailwind's spelling, and
    /// the engine says nothing about whether Tailwind serves it: that verdict
    /// is the build-time oracle's, read from the project's own Tailwind.
    #[test]
    fn a_sign_is_hoisted_without_a_verdict() {
        let source = "export const A = () => <div sz={{ p: -2, w: '-1/2', mt: '-1/2', colSpan: -2, hover: { p: -1 } }} />;";
        let result = transform_file(&TransformFile {
            filename: "/repo/src/A.tsx".to_string(),
            source: source.to_string(),
        });
        assert!(
            result
                .code
                .contains("className=\"-p-2 -w-1/2 -mt-1/2 -col-span-2 hover:-p-1\""),
            "{}",
            result.code
        );
        assert_eq!(lines(&result), Vec::<String>::new());
        assert_eq!(result.issues, []);
    }

    /// An array the attribute wraps twice — a parenthesised `satisfies`, a
    /// non-null assertion or a second pair of parentheses — composes as the
    /// bare array does, instead of going to the runtime whole.
    #[test]
    fn an_array_wrapped_twice_composes_like_the_bare_array() {
        for source in [
            "const A = ({ c }) => <div sz={((['p-1', c && { m: 1 }]))} />;",
            "const A = ({ c }) => <div sz={(['p-1', c && { m: 1 }] satisfies X)} />;",
            "const A = ({ c }) => <div sz={(['p-1', c && { m: 1 }]!)} />;",
        ] {
            let result = run_variant_source(source);
            assert!(
                result
                    .code
                    .contains(r#"className={_szcn("p-1", c && "m-1")}"#),
                "{source}\n{}",
                result.code
            );
            assert!(result.issues.is_empty(), "{source}: {:?}", result.issues);
        }
    }

    /// An element holding one conditional lowers both branches statically and
    /// still reports its keys; one that also holds a runtime value goes to the
    /// runtime whole, conditional and all.
    #[test]
    fn an_array_element_with_one_conditional_lowers_only_when_nothing_else_is_runtime() {
        let result = run_variant_source(
            "const A = ({ c }) => <div sz={['p-1', { workBreak: 'all', m: c ? 1 : 2 }]} />;",
        );
        assert!(
            result.code.contains(r#"c ? "m-1" : "m-2""#),
            "{}",
            result.code
        );
        assert!(
            result
                .issues
                .iter()
                .any(|issue| issue.code == crate::transform::DiagnosticCode::UnknownKey),
            "{:?}",
            result.issues
        );

        let result = run_variant_source(
            "const A = ({ c, x }) => <div sz={['p-1', { m: c ? 1 : 2, w: x }]} />;",
        );
        assert!(
            result
                .code
                .contains(r#"_szcn("p-1", _szPart({ m: c ? 1 : 2, w: x }))"#),
            "{}",
            result.code
        );
    }

    /// An `op` between 0 and 1 is the percent it is, and said, with the
    /// percent to write for the opacity 0.17 gave it.
    #[test]
    fn an_op_below_one_is_written_as_a_percent_and_said() {
        let result = run_variant_source(
            "const A = () => <div sz={{ bg: { color: 'red-500', op: 0.05 } }} />;",
        );
        assert!(
            result.code.contains(r#"className="bg-red-500/[0.05%]""#),
            "{}",
            result.code
        );
        assert_eq!(
            lines(&result),
            [r#"opacity-value {"form":"fraction","key":"bg","op":"0.05","percent":"5"}"#]
        );
    }

    /// A slash opacity in a colour object's `color` goes through as written,
    /// as in a colour string, and `op` adds its own: a slash in both is a
    /// class no Tailwind serves, which the build reports as a dead class.
    #[test]
    fn a_colour_object_with_a_slash_opacity_writes_its_color_and_points_at_op() {
        let cases: [(&str, &str, &str); 6] = [
            (
                "const A = () => <div sz={{ bg: { color: 'red-500/50' } }} />;",
                r#"className="bg-red-500/50""#,
                r#"color-slash-opacity {"form":"op-absent","key":"bg","member":"color","base":"red-500","opacity":"50","op":"50"}"#,
            ),
            (
                "const A = () => <div sz={{ bg: { color: 'red-500/50!' } }} />;",
                r#"className="bg-red-500/50!""#,
                r#"color-slash-opacity {"form":"op-absent","key":"bg","member":"color","base":"red-500","opacity":"50","important":"!","op":"50"}"#,
            ),
            (
                "const A = () => <div sz={{ bg: { color: 'red-500/50', op: 20 } }} />;",
                r#"className="bg-red-500/50/20""#,
                r#"color-slash-opacity {"form":"op-given","key":"bg","member":"color","base":"red-500","opacity":"50","op":"20"}"#,
            ),
            (
                "const A = () => <div sz={{ md: { hover: { borderColor: { color: '#f00/75' } } } }} />;",
                r#"className="md:hover:border-[#f00/75]""#,
                r##"color-slash-opacity {"form":"op-absent","key":"borderColor","member":"color","base":"#f00","opacity":"75","op":"75"}"##,
            ),
            // Every key a colour object serves; the help's `op` is the one the
            // opacity names.
            (
                "const A = () => <div sz={{ ring: { color: 'red-500/(--o)' } }} />;",
                r#"className="ring-red-500/(--o)""#,
                r#"color-slash-opacity {"form":"op-absent","key":"ring","member":"color","base":"red-500","opacity":"(--o)","op":"'--o'"}"#,
            ),
            (
                "const A = () => <div sz={{ textShadow: { color: 'red-500/[0.5]', op: 5 } }} />;",
                r#"className="text-shadow-red-500/[0.5]/5""#,
                r#"color-slash-opacity {"form":"op-given","key":"textShadow","member":"color","base":"red-500","opacity":"[0.5]","op":"5"}"#,
            ),
        ];
        for (source, class_attr, message) in cases {
            let result = run_variant_source(source);
            assert!(
                result.code.contains(class_attr),
                "{source}\n{}",
                result.code
            );
            assert_eq!(lines(&result), [message], "{source}");
        }
        // A colour without a slash, or with one inside its function, says nothing.
        for source in [
            "const A = () => <div sz={{ bg: { color: 'red-500', op: 20 } }} />;",
            "const A = () => <div sz={{ bg: { color: 'rgb(255_0_0/50%)' } }} />;",
        ] {
            let found = lines(&run_variant_source(source));
            assert!(
                !found
                    .iter()
                    .any(|line| line.starts_with("color-slash-opacity")),
                "{source}: {found:?}"
            );
        }
    }

    /// One source through the parser lane with default options.
    fn run_variant_source(source: &str) -> super::TransformResult {
        transform_static_classes_with_options(
            &TransformFile {
                filename: "/repo/src/App.tsx".to_string(),
                source: source.to_string(),
            },
            0,
            super::Instant::now(),
            TransformOptions::default(),
        )
    }

    /// Each source compiles to the expected fragment and reports its deferred
    /// key as `fallback-missing-css`, with no nudge for the value `x` under it.
    fn assert_deferred_and_reported(cases: &[(&str, &str)]) {
        for (source, expected) in cases {
            let result = run_variant_source(source);
            assert!(result.code.contains(expected), "{source}\n{}", result.code);
            let deferred = result
                .issues
                .iter()
                .filter(|issue| issue.code == crate::transform::DiagnosticCode::FallbackMissingCss)
                .count();
            assert!(deferred >= 1, "{source}: {:?}", result.issues);
            // The value under the key is reported at the key, not a second time.
            assert!(
                !lines(&result)
                    .iter()
                    .any(|line| line.starts_with("fallback-nudge")
                        && line.contains(r#""detail":"x""#)),
                "{source}: {:?}",
                result.issues
            );
        }
    }

    /// An object in a branch of a runtime conditional or logical value, in an
    /// element and as the whole attribute: the static branch is collected
    /// best-effort, the deferred key never is, so the key is reported.
    #[test]
    fn a_variant_key_in_a_runtime_branch_is_reported() {
        assert_deferred_and_reported(&[
            (
                "const A = ({ c, x }) => <div sz={[c ? { hover: x } : { p: 2 }]} />;",
                "className={_szcn(_szPart(c ? { hover: x } : { p: 2 }))}",
            ),
            (
                "const A = ({ s, x }) => <div sz={[s ?? { hover: x }]} />;",
                "className={_szcn(_szPart(s ?? { hover: x }))}",
            ),
            (
                "const A = ({ c, s, x }) => <div sz={c ? s : { m: 1, hover: x }} />;",
                "className={_sz(c ? s : { m: 1, hover: x })}",
            ),
            (
                "const A = ({ c, x }) => <div sz={({ hover: x }) || c} />;",
                "className={_sz(({ hover: x }) || c)}",
            ),
        ]);
        // No deferred key in any branch: each branch reports its own value.
        let result = run_variant_source("const A = ({ c, y }) => <div sz={c ? { p: y } : s} />;");
        assert_eq!(
            lines(&result),
            [
                r#"fallback-nudge {"site":"sz","shape":"identifier","detail":"y","path":""}"#,
                r#"fallback-nudge {"site":"sz","shape":"identifier","detail":"s","path":""}"#,
            ]
        );
    }

    /// A variant key holding a value only the runtime knows goes to `_szPart`
    /// with its keys rebuilt around it; the rest still compiles, and the key
    /// reports `fallback-missing-css` where it is written.
    #[test]
    fn a_runtime_value_under_a_variant_key_is_deferred_and_reported() {
        let run = run_variant_source;
        let cases = [
            (
                "const A = ({ x }) => <div sz={{ m: 1, hover: x }} />;",
                "className={_szcn(\"m-1\", _szPart({ hover: x }))}",
            ),
            (
                "const A = ({ c, x }) => <div sz={{ md: { hover: c ? x : null } }} />;",
                "className={_szcn(_szPart({ md: { hover: c ? x : null } }))}",
            ),
            (
                "const A = ({ x }) => <div sz={{ '[&>li]': x, '@md2': x }} />;",
                "className={_szcn(_szPart({ \"[&>li]\": x }), _szPart({ \"@md2\": x }))}",
            ),
            (
                "const A = ({ x }) => <div sz={{ maskRadial: { angle: 4 }, hover: x }} />;",
                "className={_szcn(_szPart({ hover: x }))}",
            ),
            (
                "const A = ({ x, y }) => <div sz={{ m: 1, p: y, hover: x }} />;",
                "className={_sz({ m: 1, p: y, hover: x })}",
            ),
            // A key no table claims is the project's own variant namespace
            // (`--breakpoint-tablet`, `@custom-variant`): the runtime lowers it.
            (
                "const A = ({ x }) => <div sz={{ m: 1, tablet: x }} />;",
                "className={_szcn(\"m-1\", _szPart({ tablet: x }))}",
            ),
            (
                "const A = ({ c, x }) => <div sz={{ md: { 'desktop-sm': c ? x : null } }} />;",
                "className={_szcn(_szPart({ md: { \"desktop-sm\": c ? x : null } }))}",
            ),
            // An array element splits the way a lone object does.
            (
                "const A = ({ x }) => <div sz={['p-2', { m: 1, hover: x }]} />;",
                "className={_szcn(\"p-2\", \"m-1\", _szPart({ hover: x }))}",
            ),
            (
                "const A = ({ x }) => <div sz={[{ hover: x }, { p: 2 }]} />;",
                "className={_szcn(_szPart({ hover: x }), \"p-2\")}",
            ),
            (
                "const A = ({ x, y }) => <div sz={[{ m: 1, p: y, hover: x }]} />;",
                "className={_szcn(_szPart({ m: 1, p: y, hover: x }))}",
            ),
            (
                "const A = ({ c, x }) => <div sz={[c && { m: 1, hover: x }]} />;",
                "className={_szcn(_szPart(c && { m: 1, hover: x }))}",
            ),
        ];
        assert_deferred_and_reported(&cases);

        let source = "const A = ({ x }) => <div sz={{ m: 1,\n  md: { hover: x } }} />;";
        let result = run(source);
        assert_eq!(
            result.issues,
            [crate::transform::Issue {
                code: crate::transform::DiagnosticCode::FallbackMissingCss,
                start: u32::try_from(source.find("hover").expect("the key")).expect("small"),
                args: crate::transform::Args::default()
                    .with(
                        "site",
                        crate::transform::ArgValue::Text("sz-variant-key".to_string())
                    )
                    .with(
                        "keyPath",
                        crate::transform::ArgValue::Text("md.hover".to_string())
                    ),
            }]
        );

        // An unknown slot member beside it is still reported from the rest.
        let result =
            run("const A = ({ x }) => <div sz={{ maskRadial: { angle: 4 }, hover: x }} />;");
        assert!(result
            .issues
            .iter()
            .any(|issue| issue.code == crate::transform::DiagnosticCode::UnknownField));
    }

    /// A property key keeps its css-variable lane even where a variant shares
    /// its stem, and a two-branch conditional under a variant still compiles.
    #[test]
    fn variant_deferral_leaves_property_keys_and_two_branch_conditionals() {
        for (source, expected) in [
            ("const A = ({ x }) => <div sz={{ p: x }} />;", "p-(--_sz-p)"),
            (
                "const A = ({ x }) => <div sz={{ '--brand': x }} />;",
                "[--brand:var(--_sz---brand)]",
            ),
            (
                "const A = ({ c }) => <div sz={{ hover: c ? { p: 4 } : { p: 1 } }} />;",
                "c ? \"hover:p-4\" : \"hover:p-1\"",
            ),
        ] {
            let result = transform_static_classes_with_options(
                &TransformFile {
                    filename: "/repo/src/App.tsx".to_string(),
                    source: source.to_string(),
                },
                0,
                super::Instant::now(),
                TransformOptions::default(),
            );
            assert!(result.code.contains(expected), "{}", result.code);
            assert!(result.issues.is_empty(), "{:?}", result.issues);
        }
    }

    /// A runtime family key with no variable form ships no class, so it has
    /// no stylesheet order to lose against the other side of its family.
    #[test]
    fn dropped_runtime_family_key_reports_no_conflict() {
        for source in [
            "const A = ({ c }) => <div sz={{ touch: 'auto', touchPanX: c }} />;",
            "const A = ({ c }) => <div sz={{ touch: c, touchPanX: 'x' }} />;",
        ] {
            let result = transform_static_classes(
                &TransformFile {
                    filename: "src/A.tsx".into(),
                    source: source.into(),
                },
                0,
                super::Instant::now(),
            );
            let codes: Vec<&str> = result.issues.iter().map(|i| i.code.as_str()).collect();
            assert_eq!(codes, ["runtime-value"], "{source}");
        }
    }

    /// A value with no class that no closed set holds is named in the form
    /// the runtime lane names it; a value with a class is not.
    #[test]
    fn unclassed_values_are_named_in_the_runtime_form() {
        let run = |sz: &str| {
            let result = transform_static_classes(
                &TransformFile {
                    filename: "src/A.tsx".into(),
                    source: format!("const A = () => <div sz={{{{ {sz} }}}} />;"),
                },
                0,
                super::Instant::now(),
            );
            (result.classes.join(" "), lines(&result))
        };
        assert_eq!(
            run("justify: 'flex-start!'"),
            (
                "justify-flex-start!".to_string(),
                vec![concat!(
                    r#"closed-enum-value {"form":"css-value","key":"justify","#,
                    r#""value":"flex-start","suggestion":"start"}"#
                )
                .to_string()]
            )
        );
        assert_eq!(
            run("fontStyle: 'oblique', hover: { fontSmoothing: 'auto' }"),
            (
                String::new(),
                vec![
                    r#"closed-enum-value {"form":"font-style","key":"fontStyle","value":"oblique"}"#
                        .to_string(),
                    concat!(
                        r#"closed-enum-value {"form":"font-smoothing","key":"fontSmoothing","#,
                        r#""value":"auto"}"#
                    )
                    .to_string(),
                ]
            )
        );
        let (classes, diagnostics) = run(
            "justify: 'start', items: 'center', fontStyle: 'normal', fontSmoothing: 'subpixel'",
        );
        assert_eq!(
            classes,
            "justify-start items-center not-italic subpixel-antialiased"
        );
        assert!(diagnostics.is_empty(), "{diagnostics:?}");
    }

    /// The marked output with each mark call replaced by the string it wraps,
    /// as the bundle pass does with an empty map; a call that sat alone in a
    /// template placeholder or a `className` expression gives its text back to
    /// the template or the attribute string the plain output writes.
    fn unmark(code: &str) -> (String, Vec<String>) {
        let call = "/*#__PURE__*/__szCss(";
        let mut out = String::new();
        let mut marked = Vec::new();
        let mut rest = code;
        while let Some(at) = rest.find(call) {
            out.push_str(&rest[..at]);
            let after = &rest[at + call.len()..];
            let mut stream = serde_json::Deserializer::from_str(after).into_iter::<String>();
            let classes = stream
                .next()
                .expect("a string literal")
                .expect("valid JSON");
            let end = stream.byte_offset();
            assert_eq!(&after[end..=end], ")", "one argument: {after}");
            let tail = &after[end + 1..];
            if out.ends_with("${") && tail.starts_with('}') {
                out.truncate(out.len() - 2);
                out.push_str(&classes);
                rest = &tail[1..];
            } else if out.ends_with("className={(")
                && tail.starts_with(")}")
                && !classes.contains('"')
            {
                out.truncate(out.len() - 2);
                out.push('"');
                out.push_str(&classes);
                out.push('"');
                rest = &tail[2..];
            } else {
                out.push_str(&after[..end]);
                rest = tail;
            }
            marked.push(classes);
        }
        out.push_str(rest);
        (out, marked)
    }

    /// Each class in a static `className="…"` the source writes.
    fn authored_class_names(source: &str) -> Vec<String> {
        source
            .split("className=\"")
            .skip(1)
            .filter_map(|rest| rest.split('"').next())
            .flat_map(|value| value.split(' ').map(str::to_owned))
            .collect()
    }

    fn transform_marked(source: &str, mark_classes: bool) -> TransformResult {
        transform_file_with_options(
            &TransformFile {
                filename: "/repo/src/App.tsx".into(),
                source: source.into(),
            },
            TransformOptions {
                mark_classes,
                ..TransformOptions::default()
            },
        )
    }

    /// The shapes beyond the rewrite lanes that emit a class string: a boolean
    /// key, a slot map, and a variant table picked with a static selection.
    const MARK_SHAPES: &[&str] = &[
        "export const A = ({ on }) => <div sz={{ borderB: on }} />;",
        "export const A = ({ on }) => <div sz={[{ m: 1 }, { borderB: on }]} />;",
        "export const A = ({ on }) => <div sz={[{ m: 1 }, on ? { p: 1 } : { p: 2 }]} />;",
        "export const A = ({ on }) => <div sz={{ p: 2, truncate: on }} />;",
        "export const A = ({ on }) => <div sz={on ? undefined : { p: 2 }} />;",
        "export const A = ({ a, b }) => <div sz={a ? { p: 1 } : b ? { p: 2 } : { p: 3 }} />;",
        // A class holding a backslash: each branch is written as a JS string
        // that reads back as the class, bare and beside a static key.
        "export const A = ({ on }) => <div sz={on ? { bg: 'url(a\\\\b)' } : { p: 1 }} />;",
        "export const A = ({ on }) => <div sz={{ m: 1, bg: on ? 'url(a\\\\b)' : 'red-500' }} />;",
        "const X = () => <Card sz={{ p: 4 }} szs={{ header: { bg: 'gray-100' }, raw: 'authored' }} />;",
        "import { szr, szv } from '@csszyx/runtime';\nconst cardSz = szv({ base: { rounded: 'lg' }, variants: { pad: { sm: { p: 2 }, lg: { p: 8 } } } });\nexport const x = szr(cardSz({ pad: 'sm' }));\nexport const y = (pad) => szr(cardSz({ pad }));\n",
    ];

    /// With marking on, the output is the plain output with every class string
    /// the engine emitted wrapped in the mark call — nothing else moves, and
    /// each marked string holds only classes the engine reported or the author
    /// wrote beside them.
    #[test]
    fn marking_wraps_every_emitted_class_string_and_changes_nothing_else() {
        let mut marked_count = 0;
        for source in REWRITE_SHAPES.iter().chain(MARK_SHAPES) {
            let plain = transform_marked(source, false);
            let marked = transform_marked(source, true);
            assert!(plain.metadata.transformed, "{source}");
            assert!(!plain.metadata.uses_class_mark, "{source}");
            assert!(
                !plain.code.contains("__szCss"),
                "marking is off by default: {}",
                plain.code
            );
            let (unmarked, strings) = unmark(&marked.code);
            assert_eq!(unmarked, plain.code, "{source}\n{}", marked.code);
            assert!(!strings.is_empty(), "nothing marked: {}", marked.code);
            assert!(marked.metadata.uses_class_mark, "{source}");
            assert_eq!(marked.classes, plain.classes, "{source}");
            // A static class name the author wrote is folded into the marked
            // string beside `sz`; nothing else that is not a reported class may be.
            let authored = authored_class_names(source);
            for class_name in strings.iter().flat_map(|s| s.split(' ')) {
                assert!(
                    marked.classes.iter().any(|c| c == class_name)
                        || authored.iter().any(|c| c == class_name),
                    "{class_name} is not a class: {}",
                    marked.code
                );
            }
            // A variant table keeps its names for the runtime registry, so its
            // classes are reported without a marked string of their own.
            if !source.contains("szv(") {
                // A slot the author wrote as a string stays theirs.
                for class_name in marked
                    .classes
                    .iter()
                    .filter(|c| !source.contains(&format!("'{c}'")))
                {
                    assert!(
                        strings
                            .iter()
                            .any(|s| s.split(' ').any(|c| c == class_name)),
                        "{class_name} was emitted unmarked: {}",
                        marked.code
                    );
                }
            }
            marked_count += strings.len();
        }
        assert!(marked_count > REWRITE_SHAPES.len() + MARK_SHAPES.len());
    }

    /// A boolean key names the class for the runtime to look up; it is an
    /// argument, not a class string, so the rename must never reach it.
    #[test]
    fn the_key_of_a_boolean_class_is_never_marked() {
        let marked = transform_marked(
            "export const A = ({ on }) => <div sz={{ borderB: on }} />;",
            true,
        );
        assert!(
            marked
                .code
                .contains("__szBoolClass(on, \"borderB\", /*#__PURE__*/__szCss(\"border-b\"))"),
            "{}",
            marked.code
        );
    }

    /// A slot written as a class string is the author's, and a variant table
    /// the runtime picks from keeps its names for the registry to encode.
    #[test]
    fn authored_slots_and_variant_tables_stay_unmarked() {
        let marked = transform_marked(MARK_SHAPES[MARK_SHAPES.len() - 2], true);
        assert!(marked.code.contains("raw: 'authored'"), "{}", marked.code);
        assert!(
            marked
                .code
                .contains("header: /*#__PURE__*/__szCss(\"bg-gray-100\")"),
            "{}",
            marked.code
        );
        let szv = transform_marked(MARK_SHAPES[MARK_SHAPES.len() - 1], true);
        assert!(
            szv.code
                .contains("szr(/*#__PURE__*/__szCss(\"rounded-lg p-2\"))"),
            "{}",
            szv.code
        );
        assert!(
            szv.code
                .contains("const __szvT_cardSz = {\"base\":\"rounded-lg\""),
            "{}",
            szv.code
        );
    }

    /// A mark that opens a JSX expression container is wrapped in parentheses:
    /// SWC drops an annotation in that position, and the bundle pass finds a
    /// mark by it.
    #[test]
    fn a_mark_alone_in_a_jsx_container_is_parenthesised() {
        let marked = transform_marked("export const A = () => <div sz={{ p: 4 }} />;", true);
        assert!(
            marked
                .code
                .contains("className={(/*#__PURE__*/__szCss(\"p-4\"))}"),
            "{}",
            marked.code
        );
    }

    /// A file with nothing to rewrite has no class string to mark.
    #[test]
    fn a_file_without_sz_reports_no_mark() {
        let marked = transform_marked("export const A = () => <div className=\"p-4\" />;", true);
        assert!(!marked.metadata.uses_class_mark);
        assert!(!marked.code.contains("__szCss"));
    }

    /// A file that spells a helper's name calls that helper through the first
    /// `name$k` the file does not spell, so a binding of the name never takes
    /// the call; the plugin imports the helper `as` that name. A name that
    /// only contains a helper's (`_szMergeAll`, `_sz` in `_szMerge`) is not it.
    #[test]
    fn a_helper_the_file_spells_is_called_through_a_name_it_does_not() {
        /// Source, whether the build marks, calls the code makes, calls it
        /// must not make, and the aliases the result reports.
        type Case = (
            &'static str,
            bool,
            &'static [&'static str],
            &'static [&'static str],
            &'static [&'static str],
        );
        let merge = "export const A = ({ c }) => <div className={c} sz={{ p: 4 }} />;";
        let cases: &[Case] = &[
            (
                "const _szMerge = (...v) => v.join('|');\nexport const A = ({ c }) => <div className={c} sz={{ p: 4 }} />;",
                false,
                &["_szMerge$1("],
                &["_szMerge(", "_sz$1"],
                &["_szMerge$1"],
            ),
            // The first free name is the one taken.
            (
                "const _szMerge = 1, _szMerge$1 = 2;\nexport const A = ({ c }) => <div className={c} sz={{ p: 4 }} />;",
                false,
                &["_szMerge$2("],
                &["_szMerge$1("],
                &["_szMerge$2"],
            ),
            // A parameter named like the runtime fallback.
            (
                "export const A = (_sz, s) => <div sz={s} />;",
                false,
                &["_sz$1(s)"],
                &["_sz(s)"],
                &["_sz$1"],
            ),
            // The mark of a build that mangles, on the fast path and on the
            // parser's.
            (
                "let __szCss = 1;\nexport const A = () => <i sz={{ p: 4 }} />;",
                true,
                &["/*#__PURE__*/__szCss$1(\"p-4\")"],
                &["__szCss(\""],
                &["__szCss$1"],
            ),
            (
                "let __szCss = 1;\nexport const A = ({ c }) => <i className={c} sz={{ p: 4 }} />;",
                true,
                &["__szCss$1(\"p-4\")", "_szMerge("],
                &["__szCss(\""],
                &["__szCss$1"],
            ),
            // An identifier can spell a helper through an escape.
            (
                "const \\u005fszMerge = 1;\nexport const A = ({ c }) => <div className={c} sz={{ p: 4 }} />;",
                false,
                &["_szMerge$1("],
                &["_szMerge("],
                &["_szMerge$1"],
            ),
            // An escape of anything else renames nothing.
            (
                "const t = '\\u00a0\\uD800';\nexport const A = ({ c }) => <div title={t} className={c} sz={{ p: 4 }} />;",
                false,
                &["_szMerge("],
                &["$1"],
                &[],
            ),
            // Names that only contain a helper's name.
            (
                "const _szMergeAll = 1, x_szMerge = 2, __szCssX = 3;\nexport const A = ({ c }) => <div className={c} sz={{ p: 4 }} />;",
                true,
                &["_szMerge(", "__szCss(\""],
                &["$1"],
                &[],
            ),
            (merge, false, &["_szMerge("], &["$1"], &[]),
        ];
        for (source, mark, calls, absent, aliases) in cases {
            let result = transform_marked(source, *mark);
            for call in *calls {
                assert!(result.code.contains(call), "{call} in {}", result.code);
            }
            for call in *absent {
                assert!(!result.code.contains(call), "{call} in {}", result.code);
            }
            assert_eq!(result.metadata.helper_aliases, *aliases, "{source}");
            let issues = lines(&result);
            assert!(issues.iter().all(|l| !l.contains("helper")), "{issues:?}");
        }
    }

    /// Whatever the file spells, the names its calls go through are names
    /// the file does not spell, each is its helper's name or that name and a
    /// `$` suffix, and the same file gets the same names.
    #[test]
    fn helper_aliases_never_name_what_the_file_spells_and_repeat_exactly() {
        const PIECES: &[&str] = &[
            "_sz",
            "_szMerge",
            "_szMerge$1",
            "_szMerge$2",
            "_szcn",
            "__szCss",
            "__szCss$1",
            "_szPart",
            "\\u0041",
            "$1",
            " ",
            "x",
            ".",
            "'",
            "_",
        ];
        let mut state: u64 = 0x9E37_79B9_7F4A_7C15;
        for _ in 0..300 {
            let mut prefix = String::from("const s = `");
            for _ in 0..6 {
                state ^= state << 13;
                state ^= state >> 7;
                state ^= state << 17;
                prefix.push_str(
                    PIECES[usize::try_from(state % PIECES.len() as u64).expect("below the length")],
                );
            }
            prefix.push_str("`;\n");
            let source = format!(
                "{prefix}export const A = ({{ c, on }}) => <b className={{c}} sz={{[{{ m: 1 }}, on && {{ p: 2 }}]}} />;\nexport const B = ({{ s }}) => <i sz={{s}} />;"
            );
            let first = transform_marked(&source, true);
            let again = transform_marked(&source, true);
            assert_eq!(first.code, again.code, "{source}");
            assert_eq!(first.metadata.helper_aliases, again.metadata.helper_aliases);
            for alias in &first.metadata.helper_aliases {
                let (helper, suffix) = alias.split_once('$').expect("an alias has a suffix");
                assert!(
                    super::super::helper_names::HELPERS.contains(&helper),
                    "{alias}"
                );
                assert!(suffix.bytes().all(|b| b.is_ascii_digit()), "{alias}");
                assert!(
                    !super::super::helper_names::spells(
                        &super::super::helper_names::identifier_text(&source),
                        alias
                    ),
                    "{alias} in {source}"
                );
                assert!(first.code.contains(&format!("{alias}(")), "{alias} unused");
            }
        }
    }
}
