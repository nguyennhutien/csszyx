//! Native source rewrite helpers.
//!
//! This slice rewrites static `sz` attributes and merges static string
//! `class`/`className` attributes when parser IR proves they belong to the same
//! JSX opening element.

use string_wizard::MagicString;

use super::helper_names::local;

use super::{
    class_mark::{mark_class_literal, marking},
    css_var_planner::apply_css_variable_mangling,
    lower::{lower_static_sz_object, lower_sz_attribute_classes},
    recovery::{generate_inline_recovery_token, SourceLines},
    DynamicCssVarCategory, DynamicCssVarIr, SourceIr,
};

/// Reason a static IR cannot be rewritten by the current narrow slice.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StaticRewriteUnsupported {
    /// No static `sz` attribute was found.
    NoStaticSzAttribute,
    /// No JSX opening element group can be rewritten safely.
    NoStaticOpeningElement,
}

/// Native rewrite options.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct RewriteOptions {
    /// Whether to rewrite dynamic CSS custom properties to scoped short names.
    pub mangle_vars: bool,
}

/// Rewrite static `sz` attributes into `className="..."`.
pub fn rewrite_static_sz_attributes(
    source: &str,
    filename: &str,
    ir: &SourceIr,
) -> Result<String, StaticRewriteUnsupported> {
    rewrite_static_sz_attributes_with_options(source, filename, ir, RewriteOptions::default())
}

/// The JSX spelling of the recovery directive, and the DOM attribute it becomes.
const RECOVERY_ATTRIBUTE: &str = "szRecover";
const RECOVERY_DOM_ATTRIBUTE: &str = "data-sz-recover";

/// Rename the `szRecover` attribute whose name starts at `start`.
fn rename_recovery_attribute(magic: &mut MagicString<'_>, start: u32) {
    let start = start as usize;
    // Nothing is ever inserted inside an attribute name, so a plain update is
    // the whole edit.
    magic.update(
        start,
        start + RECOVERY_ATTRIBUTE.len(),
        RECOVERY_DOM_ATTRIBUTE,
    );
}

/// Rewrite static `sz` attributes into `className="..."` with native options.
pub fn rewrite_static_sz_attributes_with_options(
    source: &str,
    filename: &str,
    ir: &SourceIr,
    options: RewriteOptions,
) -> Result<String, StaticRewriteUnsupported> {
    let planned_ir = options
        .mangle_vars
        .then(|| apply_css_variable_mangling(ir, source, None));
    let ir = planned_ir.as_ref().map_or(ir, |mangling| &mangling.ir);
    let mut magic = MagicString::new(source);
    let mut rewrote = false;

    // React warns in development on a camelCase attribute it does not know,
    // so every `szRecover` reaches the DOM as `data-sz-recover`, a value the
    // build could not read included: its own warning says what to fix.
    for &(start, _) in &ir.unsupported_recovery_attributes {
        rename_recovery_attribute(&mut magic, start);
        rewrote = true;
    }

    // Built on the first token, as in the engine's token list: each element
    // is placed by a lookup, not by scanning the source before it.
    let mut lines = SourceLines::new(source);
    for element in &ir.jsx_opening_elements {
        if let Some(recovery_index) = element.recovery_attribute_index {
            let recovery = &ir.recovery_attributes[recovery_index];
            rename_recovery_attribute(&mut magic, recovery.attribute_span.start);
            rewrote = true;
            // An element with a recovery attribute has an attribute end.
            if let (false, Some(last_attribute_end)) = (
                element.has_recovery_token_attribute,
                element.last_attribute_end,
            ) {
                let (line, column) = lines.line_column(recovery.attribute_span.start);
                let token =
                    generate_inline_recovery_token(filename, line, column, &element.element_name);
                magic.append_right(
                    last_attribute_end as usize,
                    format!(" data-sz-recovery-token=\"{token}\""),
                );
            }
        }

        if !element.sz_attribute_indices.is_empty() {
            rewrite_element_sz_attributes(source, ir, element, &mut magic);
            rewrote = true;
        }

        if element.sz_attribute_indices.is_empty() && !element.hoisted_dynamic_css_vars.is_empty() {
            apply_dynamic_style_props(source, ir, element, &mut magic);
            rewrote = true;
        }
    }

    // szs slot-map attributes: replace the whole authoring attribute with the
    // compiled per-slot class strings on `szsc` — the read-side prop typed as
    // strings — so the component forwards `szsc?.<slot>` into a child
    // className with no cast. Renamed even when every slot was already a
    // class string (the component reads only `szsc`); idempotent because a
    // `szsc` attribute is never collected as an szs attribute.
    for szs in &ir.szs_attributes {
        let body = szs
            .entries
            .iter()
            .map(|entry| format!("{}: {}", entry.key, entry.emit_text))
            .collect::<Vec<_>>()
            .join(", ");
        let replacement = if body.is_empty() {
            "szsc={{}}".to_string()
        } else {
            format!("szsc={{{{ {body} }}}}")
        };
        magic.update(
            szs.attribute_span.start as usize,
            szs.attribute_span.end as usize,
            replacement,
        );
        rewrote = true;
    }

    rewrote |= apply_szv_precompile(&mut magic, ir);
    rewrote |= apply_szr_import_rewrite(&mut magic, ir);

    if !rewrote {
        return if ir.sz_attributes.is_empty() {
            Err(StaticRewriteUnsupported::NoStaticSzAttribute)
        } else {
            Err(StaticRewriteUnsupported::NoStaticOpeningElement)
        };
    }

    Ok(magic.to_string())
}

/// Apply the szv precompile splices: call-site replacements plus the table
/// constants appended after their factory declarations.
fn apply_szv_precompile(magic: &mut MagicString<'_>, ir: &SourceIr) -> bool {
    let mut rewrote = false;
    for replacement in &ir.szv_replacements {
        magic.update(
            replacement.span.start as usize,
            replacement.span.end as usize,
            replacement.replacement.clone(),
        );
        rewrote = true;
    }
    for insertion in &ir.szv_table_insertions {
        magic.append_right(insertion.offset as usize, insertion.text.clone());
        rewrote = true;
    }
    rewrote
}

/// Rewrite the `sz` attributes of one element, whichever lane they take.
///
/// Nothing here can refuse: the parser has folded several attributes into one,
/// and every lane handles every value shape of its kind, so one element can no
/// longer leave the rest of the file untouched.
fn rewrite_element_sz_attributes(
    source: &str,
    ir: &SourceIr,
    element: &super::JsxOpeningElementIr,
    magic: &mut MagicString<'_>,
) {
    if element.side_class_indices.is_empty() {
        rewrite_side_sz_attributes(source, ir, element, magic);
        return;
    }
    // A spread splits the element: each side is rewritten as an element of
    // its own, one `sz` and the class name beside it. One copy serves every
    // side, so an element with many sides is not copied once per side.
    let mut side = element.empty_side();
    for (sz_index, class_index) in element.sz_sides() {
        side.sz_attribute_indices.clear();
        side.sz_attribute_indices.push(sz_index);
        side.class_attribute_index = class_index;
        rewrite_side_sz_attributes(source, ir, &side, magic);
    }
    // Once, with every side's CSS variables: the element has one style.
    apply_dynamic_style_props(source, ir, element, magic);
}

/// Rewrite the one `sz` of an element, or of one side of it.
fn rewrite_side_sz_attributes(
    source: &str,
    ir: &SourceIr,
    element: &super::JsxOpeningElementIr,
    magic: &mut MagicString<'_>,
) {
    // Attributes the parser folded into the first one leave the source here,
    // so every lane below rewrites exactly one attribute.
    let attributes = element
        .sz_attribute_indices
        .iter()
        .map(|index| &ir.sz_attributes[*index]);
    for span in attributes
        .clone()
        .flat_map(|attribute| &attribute.folded_attribute_spans)
    {
        magic.remove(
            whitespace_start(source, span.start as usize),
            span.end as usize,
        );
    }

    if attributes
        .clone()
        .any(|attribute| !attribute.array_parts.is_empty())
    {
        rewrite_array_sz_attribute(source, ir, element, magic);
        // An array carries no runtime css vars of its own; a folded attribute
        // can, and their style props still have to land.
        if attributes
            .clone()
            .any(|attribute| !attribute.dynamic_css_vars.is_empty())
        {
            apply_dynamic_style_props(source, ir, element, magic);
        }
        return;
    }

    if attributes
        .clone()
        .any(|attribute| !attribute.ternaries.is_empty())
    {
        apply_dynamic_style_props(source, ir, element, magic);
        rewrite_ternary_sz_attribute(source, ir, element, magic);
        return;
    }

    if attributes
        .clone()
        .any(|attribute| attribute.runtime_fallback)
    {
        rewrite_runtime_fallback_sz_attribute(source, ir, element, magic);
        return;
    }

    rewrite_static_sz_element(source, ir, element, magic);
}

/// Retarget a proven-safe szr import at the slim core entry.
///
/// The parser finalized the whole-file proof; this only splices the pre-quoted
/// replacement over the source literal's span.
fn apply_szr_import_rewrite(magic: &mut MagicString<'_>, ir: &SourceIr) -> bool {
    let Some(szr_rewrite) = &ir.szr_import_rewrite else {
        return false;
    };
    magic.update(
        szr_rewrite.span.start as usize,
        szr_rewrite.span.end as usize,
        szr_rewrite.replacement.clone(),
    );
    true
}

fn rewrite_array_sz_attribute(
    source: &str,
    ir: &SourceIr,
    element: &super::JsxOpeningElementIr,
    magic: &mut MagicString<'_>,
) {
    debug_assert_eq!(
        element.sz_attribute_indices.len(),
        1,
        "the parser folds an element's sz attributes into one"
    );
    let attribute = &ir.sz_attributes[element.sz_attribute_indices[0]];

    let mut arguments = Vec::with_capacity(attribute.array_parts.len());
    for part in &attribute.array_parts {
        // Dynamic elements resolve at runtime through `_szPart` (string
        // passthrough / sz-object compile); static and conditional parts are
        // pre-compiled. `szcn` then applies later-wins per property group.
        if let Some(span) = part.dynamic_span {
            let expression = &source[span.start as usize..span.end as usize];
            arguments.push(format!(
                "{}({})",
                local("_szPart"),
                rebuild_variant_keys(expression, &part.dynamic_key_path)
            ));
            continue;
        }
        if !part.classes.is_empty() || part.ternary.is_none() {
            let classes = mark_class_literal(js_string_literal(&part.classes.join(" ")));
            arguments.push(part.condition_span.map_or_else(
                || classes.clone(),
                |span| {
                    let condition = &source[span.start as usize..span.end as usize];
                    format!("{condition} && {classes}")
                },
            ));
        }
        if let Some(ternary) = &part.ternary {
            arguments.push(conditional_expression_source(source, ternary, "\"\""));
        }
    }
    // `_szcn` = the unmemoized szcn twin: compiled arrays carry per-render
    // runtime parts, which would thrash (and evict) the authored-szcn memo.
    let rest = arguments.join(", ");

    if let Some(class_index) = element.class_attribute_index {
        // Authored className is the first argument so later sz array entries
        // retain the same override order as szcn. Every array part contributes
        // at least one argument, and this lane runs only for a non-empty part
        // list, so `rest` always has content.
        wrap_class_attribute(
            magic,
            &ir.class_attributes[class_index],
            &format!("className={{{}(", local("_szcn")),
            &format!(", {rest})}}"),
        );
        magic.remove(
            whitespace_start(source, attribute.attribute_span.start as usize),
            attribute.attribute_span.end as usize,
        );
    } else {
        replace_range(
            magic,
            attribute.attribute_span.start as usize,
            attribute.attribute_span.end as usize,
            format!("className={{{}({rest})}}", local("_szcn")),
        );
    }
}

/// Rebuild the variant keys a deferred value sat under around its source.
///
/// `["md", "hover"]` around `x` gives `{ md: { hover: x } }`. A key that is not
/// a plain identifier (`'[&>li]'`, `'@md'`) is written as a string literal. No
/// keys gives the expression unchanged — an sz array element.
fn rebuild_variant_keys(expression: &str, keys: &[String]) -> String {
    keys.iter()
        .rev()
        .fold(expression.to_string(), |inner, key| {
            let is_identifier = key.chars().enumerate().all(|(index, ch)| {
                ch == '_'
                    || ch == '$'
                    || ch.is_ascii_alphabetic()
                    || (index > 0 && ch.is_ascii_digit())
            });
            let key = if is_identifier && !key.is_empty() {
                key.clone()
            } else {
                js_string_literal(key)
            };
            format!("{{ {key}: {inner} }}")
        })
}

/// Rewrite every static `sz` on one element into a single `className`.
///
/// Infallible on purpose: this lane has nothing to refuse, so it cannot abort
/// the file. The three lanes that can are the ones that take exactly one
/// attribute.
fn rewrite_static_sz_element(
    source: &str,
    ir: &SourceIr,
    element: &super::JsxOpeningElementIr,
    magic: &mut MagicString<'_>,
) {
    // The parser folds an element's several `sz` into one, so there is one
    // attribute here. An object that lowers to nothing — `{ truncate: false }`,
    // `{ hover: {} }` — is rewritten like the empty literal:
    // `overwrite_attribute` emits `className={undefined}`. It used to be
    // refused here, and the refusal left the whole file untouched, sibling
    // elements included.
    debug_assert_eq!(
        element.sz_attribute_indices.len(),
        1,
        "the parser folds an element's sz attributes into one"
    );
    let attribute = &ir.sz_attributes[element.sz_attribute_indices[0]];
    let classes = lower_sz_attribute_classes(attribute);

    if let Some(class_index) = element.class_attribute_index {
        rewrite_static_sz_with_existing_class(source, ir, element, magic, class_index, &classes);
        apply_dynamic_style_props(source, ir, element, magic);
        return;
    }

    overwrite_attribute(magic, attribute.attribute_span, &classes.join(" "));
    apply_dynamic_style_props(source, ir, element, magic);
}

fn rewrite_static_sz_with_existing_class(
    source: &str,
    ir: &SourceIr,
    element: &super::JsxOpeningElementIr,
    magic: &mut MagicString<'_>,
    class_index: usize,
    classes: &[String],
) {
    let class_attribute = &ir.class_attributes[class_index];
    if class_attribute.expression_span.is_some() {
        let next = mark_class_literal(js_string_literal(&classes.join(" ")));
        wrap_class_attribute(
            magic,
            class_attribute,
            &format!("className={{{}(", local("_szMerge")),
            &format!(", {next})}}"),
        );
    } else {
        // A browser splits an authored class list at ASCII whitespace only, so
        // `x&nbsp;y` is one class and stays one.
        let existing_classes = class_attribute
            .value
            .split(crate::js_text::is_class_space)
            .filter(|class_name| !class_name.is_empty())
            .map(ToString::to_string)
            .collect::<Vec<_>>();
        // On one element `sz` wins: the class name loses what its classes cover.
        let merged = super::merge::apply_over_active(
            class_attribute.attribute_span.start,
            existing_classes,
            classes,
        )
        .iter()
        .map(String::as_str)
        .chain(classes.iter().map(String::as_str))
        .collect::<Vec<_>>()
        .join(" ");
        overwrite_attribute(magic, class_attribute.attribute_span, &merged);
    }

    for index in &element.sz_attribute_indices {
        let attribute = &ir.sz_attributes[*index];
        magic.remove(
            whitespace_start(source, attribute.attribute_span.start as usize),
            attribute.attribute_span.end as usize,
        );
    }
}

/// Emit `className={cond ? "…" : "…"}` or merge it with an existing class.
#[allow(clippy::too_many_lines)]
fn rewrite_ternary_sz_attribute(
    source: &str,
    ir: &SourceIr,
    element: &super::JsxOpeningElementIr,
    magic: &mut MagicString<'_>,
) {
    debug_assert_eq!(
        element.sz_attribute_indices.len(),
        1,
        "the parser folds an element's sz attributes into one"
    );
    let only_attribute = &ir.sz_attributes[element.sz_attribute_indices[0]];
    let ternaries = &only_attribute.ternaries;
    debug_assert!(!ternaries.is_empty(), "caller verified ternary presence");

    // Static classes accompanying the conditionals (e.g. from a `...CONST`
    // spread or sibling static props): only the conditionals stay runtime.
    // Lower just the static object so the ternaries' own branch classes are
    // not duplicated. Runtime css-var siblings (`w: width`) append their
    // `w-(--_sz-w)` class here — their style props are emitted by
    // apply_dynamic_style_props — statics first, then vars.
    let mut static_classes = lower_static_sz_object(&only_attribute.object);
    static_classes.extend(
        only_attribute
            .dynamic_css_vars
            .iter()
            .filter(|prop| !prop.skip_class)
            .map(super::lower::dynamic_css_var_class),
    );

    // One `test ? "…" : "…"` expression per conditional. Branches stay ""
    // in every interpolated position — `${undefined}` would render the text
    // "undefined". Only the bare single-ternary value position below uses
    // `undefined` for an empty branch (renders no class attribute).
    let ternary_source = |ternary| conditional_expression_source(source, ternary, "\"\"");

    // Template literal appending one `${…}` segment per conditional after the
    // static/var classes: first quasi is `"statics "` (trailing space) or
    // empty, separator is a single space.
    let template_literal = || {
        let mut out = String::from("`");
        if !static_classes.is_empty() {
            let statics = static_classes.join(" ");
            // A template quasi cannot carry a call, so a marked build gives
            // the static classes their own placeholder.
            if marking() {
                out.push_str("${");
                out.push_str(&mark_class_literal(js_string_literal(&statics)));
                out.push('}');
            } else {
                out.push_str(&statics);
            }
            out.push(' ');
        }
        for (index, ternary) in ternaries.iter().enumerate() {
            if index > 0 {
                out.push(' ');
            }
            out.push_str("${");
            out.push_str(&ternary_source(ternary));
            out.push('}');
        }
        out.push('`');
        out
    };

    if let Some(class_index) = element.class_attribute_index {
        let class_attribute = &ir.class_attributes[class_index];
        // A companion-less single ternary merges bare; anything with static/var
        // classes merges the SAME template literal the multi-ternary shape
        // emits — the old 3-arg form (existing, "statics", ternary) was
        // functionally equal but byte-different, so one element printed two
        // ways depending on how many conditionals it carried.
        let merged = match (ternaries.as_slice(), static_classes.is_empty()) {
            ([only_ternary], true) => ternary_source(only_ternary),
            _ => template_literal(),
        };
        wrap_class_attribute(
            magic,
            class_attribute,
            &format!("className={{{}(", local("_szMerge")),
            &format!(", {merged})}}"),
        );
        magic.remove(
            whitespace_start(source, only_attribute.attribute_span.start as usize),
            only_attribute.attribute_span.end as usize,
        );
    } else {
        let replacement =
            if let ([only_ternary], true) = (ternaries.as_slice(), static_classes.is_empty()) {
                // Bare value position: an empty branch becomes `undefined` so it
                // renders no class attribute.
                format!(
                    "className={{{}}}",
                    conditional_expression_source(source, only_ternary, "undefined")
                )
            } else {
                format!("className={{{}}}", template_literal())
            };
        magic.update(
            only_attribute.attribute_span.start as usize,
            only_attribute.attribute_span.end as usize,
            replacement,
        );
    }
}

/// Emit a runtime fallback for a single `sz` attribute.
///
/// When there is no companion `className`/`class`, emit
/// `className={_sz(<original-source>)}`. When a companion exists, emit
/// `className={_szMerge(existing, _sz(<original-source>))}` and remove `sz`.
fn rewrite_runtime_fallback_sz_attribute(
    source: &str,
    ir: &SourceIr,
    element: &super::JsxOpeningElementIr,
    magic: &mut MagicString<'_>,
) {
    debug_assert_eq!(
        element.sz_attribute_indices.len(),
        1,
        "the parser folds an element's sz attributes into one"
    );
    let only_attribute = &ir.sz_attributes[element.sz_attribute_indices[0]];
    debug_assert!(only_attribute.runtime_fallback);
    let expression_source =
        &source[only_attribute.value_span.start as usize..only_attribute.value_span.end as usize];

    if let Some(class_index) = element.class_attribute_index {
        let class_attribute = &ir.class_attributes[class_index];
        wrap_class_attribute(
            magic,
            class_attribute,
            &format!("className={{{}(", local("_szMerge")),
            &format!(", {}({expression_source}))}}", local("_sz")),
        );
        magic.remove(
            whitespace_start(source, only_attribute.attribute_span.start as usize),
            only_attribute.attribute_span.end as usize,
        );
    } else {
        magic.update(
            only_attribute.attribute_span.start as usize,
            only_attribute.attribute_span.end as usize,
            format!("className={{{}({expression_source})}}", local("_sz")),
        );
    }
}

fn js_string_literal(value: &str) -> String {
    serde_json::to_string(value).unwrap_or_else(|_| "\"\"".to_string())
}

/// Wrap an authored `className` attribute in a merge call, leaving the authored
/// expression's own bytes untouched.
///
/// The szv precompile splices its table picks over factory calls that can sit
/// inside that expression — `className={szr(f({ v }))}` — and the rewrite
/// buffer refuses to split a range another edit already replaced, which aborted
/// the whole process. Replacing only the text on either side of the expression
/// keeps the inner range editable, so the merge and the precompile compose.
fn wrap_class_attribute(
    magic: &mut MagicString<'_>,
    class_attribute: &super::ClassAttributeIr,
    prefix: &str,
    suffix: &str,
) {
    let span = class_attribute.attribute_span;
    let Some(expression_span) = class_attribute.expression_span else {
        let existing = js_string_literal(&class_attribute.value);
        replace_range(
            magic,
            span.start as usize,
            span.end as usize,
            format!("{prefix}{existing}{suffix}"),
        );
        return;
    };
    replace_range(
        magic,
        span.start as usize,
        expression_span.start as usize,
        prefix.to_string(),
    );
    replace_range(
        magic,
        expression_span.end as usize,
        span.end as usize,
        suffix.to_string(),
    );
}

fn replace_range(magic: &mut MagicString<'_>, start: usize, end: usize, replacement: String) {
    magic.update(start, end, replacement);
}

fn apply_dynamic_style_props(
    source: &str,
    ir: &SourceIr,
    element: &super::JsxOpeningElementIr,
    magic: &mut MagicString<'_>,
) {
    if element.rewrite_scope == super::RewriteScope::OneSide {
        return;
    }
    let dynamic_props = element
        .sz_attribute_indices
        .iter()
        .flat_map(|index| ir.sz_attributes[*index].dynamic_css_vars.iter())
        .filter(|prop| !prop.hoisted)
        .chain(element.hoisted_dynamic_css_vars.iter())
        .collect::<Vec<_>>();
    if dynamic_props.is_empty() {
        return;
    }

    let props = dynamic_props
        .iter()
        .map(|prop| style_prop_source(source, ir, prop))
        .collect::<Vec<_>>()
        .join(", ");

    if let Some(spread) = element
        .safe_style_spread
        .as_ref()
        .filter(|spread| spread_fits_source(source, &spread.expression))
    {
        put_style_into_spread(magic, source, &spread.expression, &props);
        return;
    }

    if let Some(style_index) = element.style_attribute_index {
        let style_attr = &ir.style_attributes[style_index];
        if let Some(expression_span) = style_attr.expression_span {
            // The expression stays editable, as in `wrap_class_attribute`: an
            // element or a `szr(…)` call inside it carries an edit of its own.
            replace_range(
                magic,
                style_attr.attribute_span.start as usize,
                expression_span.start as usize,
                "style={{...".to_string(),
            );
            replace_range(
                magic,
                expression_span.end as usize,
                style_attr.attribute_span.end as usize,
                format!(", {props}}}}}"),
            );
        } else {
            // A STRING style attribute has no expression to spread — and
            // leaving it alone would ship a class that references a CSS
            // variable nothing ever sets. React rejects string styles anyway,
            // so the moment anything merges into one it must become an
            // object: kebab-case declarations camelize, custom properties
            // keep their literal name as a quoted key, values become string
            // literals — the same conversion the JS lanes always applied.
            let attr_source = &source
                [style_attr.attribute_span.start as usize..style_attr.attribute_span.end as usize];
            if let Some(existing) = style_string_value(attr_source) {
                let merged = style_string_props(existing);
                let combined = if merged.is_empty() {
                    props
                } else {
                    format!("{merged}, {props}")
                };
                magic.update(
                    style_attr.attribute_span.start as usize,
                    style_attr.attribute_span.end as usize,
                    format!("style={{{{{combined}}}}}"),
                );
            }
        }
        return;
    }

    let insert_at = element.last_attribute_end.map_or_else(
        || opening_attribute_insert_offset(source, element.opening_span.end as usize),
        |offset| offset as usize,
    );
    magic.append_right(insert_at, format!(" style={{{{{props}}}}}"));
}

/// The quoted value of a string attribute: `style="color: red"` → `color: red`.
fn style_string_value(attr_source: &str) -> Option<&str> {
    let quote_at = attr_source.find(['"', '\''])?;
    let quote = attr_source.as_bytes()[quote_at] as char;
    let rest = &attr_source[quote_at + 1..];
    let end = rest.find(quote)?;
    Some(&rest[..end])
}

/// `color: red; margin-top: 10px` → `color: "red", marginTop: "10px"`.
///
/// Mirrors the conversion the JS lanes applied: split on `;`, split each
/// declaration on its first `:`, camelize `-x` runs in the key (so
/// `-webkit-line-clamp` becomes `WebkitLineClamp`), keep `--custom` names as
/// quoted keys, and quote every value. Declarations without a colon are
/// skipped, exactly as before.
fn style_string_props(css: &str) -> String {
    let mut out: Vec<String> = Vec::new();
    for decl in css.split(';') {
        let decl = decl.trim();
        if decl.is_empty() {
            continue;
        }
        let Some(idx) = decl.find(':') else { continue };
        let prop = decl[..idx].trim();
        let value = decl[idx + 1..].trim();
        if prop.is_empty() {
            continue;
        }
        let key = if prop.starts_with("--") {
            format!("\"{prop}\"")
        } else {
            let mut key = String::with_capacity(prop.len());
            let mut upper = false;
            for ch in prop.chars() {
                if ch == '-' {
                    upper = true;
                } else if upper {
                    if ch.is_ascii_lowercase() {
                        key.push(ch.to_ascii_uppercase());
                    } else {
                        key.push('-');
                        key.push(ch);
                    }
                    upper = false;
                } else {
                    key.push(ch);
                }
            }
            key
        };
        out.push(format!("{key}: \"{}\"", value.replace('"', "\\\"")));
    }
    out.join(", ")
}

/// Put the generated style into a spread by edits at the spread's own
/// punctuation and empty sides only. Text inside the spread, an element or a
/// `szr(…)` call, may carry an edit of its own, and string_wizard stops on
/// two edits that overlap.
///
/// Text going in before a span that may be edited attaches to the chunk on
/// its left, and text after one to the chunk on its right, so neither is
/// inside the span. An update keeps both.
fn put_style_into_spread(
    magic: &mut MagicString<'_>,
    source: &str,
    expression: &super::SafeStyleSpreadExpressionIr,
    props: &str,
) {
    // `{style: {…}}`; its inside, without the outer braces, is the member.
    let style = format!("{{style: {{{props}}}}}");
    match expression {
        super::SafeStyleSpreadExpressionIr::Object(object) => {
            put_style_into_object(magic, source, object, props, &style);
        }
        super::SafeStyleSpreadExpressionIr::Conditional {
            consequent,
            alternate,
        } => {
            put_style_into_branch(magic, source, consequent, props, &style);
            put_style_into_branch(magic, source, alternate, props, &style);
        }
        super::SafeStyleSpreadExpressionIr::Guarded {
            operator_span,
            consequent,
            end,
        } => {
            magic.update(
                operator_span.start as usize,
                operator_span.end as usize,
                " ? ",
            );
            put_style_into_branch(magic, source, consequent, props, &style);
            magic.append_right(*end as usize, format!(" : {style}"));
        }
    }
}

/// Whether every object literal the style goes into still closes with `}`
/// where the IR says it does. The IR comes from this source, so a mismatch is
/// an internal fault: the element then takes a `style` attribute instead.
fn spread_fits_source(source: &str, expression: &super::SafeStyleSpreadExpressionIr) -> bool {
    let closes = |span: super::TextSpan| {
        span.end > span.start && source.as_bytes().get(span.end as usize - 1) == Some(&b'}')
    };
    let object_fits = |object: &super::SafeStyleSpreadObjectIr| {
        closes(object.object_span)
            && match &object.style_value {
                Some(super::SafeStyleSpreadValueIr::Object { span, .. }) => closes(*span),
                _ => true,
            }
    };
    let branch_fits = |branch: &super::SafeStyleSpreadBranchIr| match branch {
        super::SafeStyleSpreadBranchIr::Object(object) => object_fits(object),
        super::SafeStyleSpreadBranchIr::Nothing(_) => true,
    };
    match expression {
        super::SafeStyleSpreadExpressionIr::Object(object) => object_fits(object),
        super::SafeStyleSpreadExpressionIr::Conditional {
            consequent,
            alternate,
        } => branch_fits(consequent) && branch_fits(alternate),
        super::SafeStyleSpreadExpressionIr::Guarded { consequent, .. } => branch_fits(consequent),
    }
}

/// One side of a conditional spread. A side that spreads nothing becomes an
/// object holding only the style, so the element keeps it whichever side the
/// test picks.
fn put_style_into_branch(
    magic: &mut MagicString<'_>,
    source: &str,
    branch: &super::SafeStyleSpreadBranchIr,
    props: &str,
    style: &str,
) {
    match branch {
        super::SafeStyleSpreadBranchIr::Object(object) => {
            put_style_into_object(magic, source, object, props, style);
        }
        super::SafeStyleSpreadBranchIr::Nothing(span) => {
            magic.update(span.start as usize, span.end as usize, style.to_string());
        }
    }
}

fn put_style_into_object(
    magic: &mut MagicString<'_>,
    source: &str,
    object: &super::SafeStyleSpreadObjectIr,
    props: &str,
    style: &str,
) {
    match &object.style_value {
        None => append_object_property(
            magic,
            source,
            object.object_span,
            object.has_properties,
            &style[1..style.len() - 1],
        ),
        Some(super::SafeStyleSpreadValueIr::Object {
            span,
            has_properties,
        }) => append_object_property(magic, source, *span, *has_properties, props),
        Some(super::SafeStyleSpreadValueIr::Expression(span)) => {
            magic.append_left(span.start as usize, "{...(");
            magic.append_right(span.end as usize, format!("), {props}}}"));
        }
    }
}

/// Add `property` as the last member of the object literal at `span`, before
/// its closing brace.
fn append_object_property(
    magic: &mut MagicString<'_>,
    source: &str,
    span: super::TextSpan,
    has_properties: bool,
    property: &str,
) {
    let close = span.end as usize - 1;
    let separator = if !has_properties {
        ""
    } else if source[span.start as usize..close].trim_end().ends_with(',') {
        " "
    } else {
        ", "
    };
    magic.append_right(close, format!("{separator}{property}"));
}

/// Emit one conditional as a JS expression producing its class string, with
/// `empty` for a branch that has no classes.
///
/// A boolean-only key's runtime value goes through `__szBoolClass`, which
/// returns the bare class for `true`, nothing for `false`/null/undefined/"",
/// and warns instead of styling the wrong property for anything else. Every
/// other conditional keeps its `test ? "…" : "…"` form.
fn conditional_expression_source(
    source: &str,
    ternary: &super::StaticTernaryIr,
    empty: &str,
) -> String {
    let slice = |span: super::TextSpan| &source[span.start as usize..span.end as usize];
    // A JS string that reads back as the classes: one holding `\` or `"` needs
    // escaping, or `bg-[url(a\b)]` reaches the DOM as a backspace.
    let branch = |classes: &[String]| {
        if classes.is_empty() {
            return empty.to_string();
        }
        mark_class_literal(js_string_literal(&classes.join(" ")))
    };
    let test = slice(ternary.test_span);
    let consequent = branch(&ternary.consequent_classes);
    // The key names the class for the runtime to look up; it is never marked.
    if let Some(key) = &ternary.bool_class_key {
        return format!(
            "{}({test}, {}, {consequent})",
            local("__szBoolClass"),
            js_string_literal(key)
        );
    }
    // Fold the chain from the tail back, so the emitted nesting matches the
    // authored one and JavaScript's own short-circuit keeps each arm's test
    // unevaluated until every test before it has failed.
    let mut tail = branch(&ternary.alternate_classes);
    for arm in ternary.chain_arms.iter().rev() {
        tail = format!(
            "{} ? {} : {tail}",
            slice(arm.test_span),
            branch(&arm.classes)
        );
    }
    format!("{test} ? {consequent} : {tail}")
}

fn style_prop_source(source: &str, ir: &SourceIr, prop: &DynamicCssVarIr) -> String {
    format!(
        "{}: {}",
        js_string_literal(&prop.var_name),
        dynamic_style_value_source(source, ir, prop)
    )
}

fn dynamic_style_value_source(source: &str, ir: &SourceIr, prop: &DynamicCssVarIr) -> String {
    let mut expression = String::new();
    let mut from = prop.expression_span.start;
    for option in ir
        .sz_attributes
        .iter()
        .flat_map(|attribute| &attribute.dropped_dynamic_keys)
        .filter(|dropped| {
            prop.skip_class
                && dropped.reason == super::DroppedKeyReason::OwnClass
                && dropped.span.start >= prop.expression_span.start
                && dropped.span.end <= prop.expression_span.end
        })
    {
        expression.push_str(&source[from as usize..option.span.start as usize]);
        expression.push_str("undefined");
        from = option.span.end;
    }
    expression.push_str(&source[from as usize..prop.expression_span.end as usize]);
    match prop.category {
        DynamicCssVarCategory::Spacing => {
            format!(
                "{}({expression}, {})",
                local("__szSpacingVar"),
                js_string_literal(&prop.key)
            )
        }
        DynamicCssVarCategory::Color => format!(
            "{}({expression}, {})",
            local("__szColorVar"),
            js_string_literal(&prop.key)
        ),
        DynamicCssVarCategory::Angle => {
            format!(
                "{}({expression}, \"deg\", {})",
                local("__szUnitVar"),
                js_string_literal(&prop.key)
            )
        }
        DynamicCssVarCategory::Duration => {
            format!(
                "{}({expression}, \"ms\", {})",
                local("__szUnitVar"),
                js_string_literal(&prop.key)
            )
        }
        DynamicCssVarCategory::Factor => {
            format!(
                "{}({expression}, {})",
                local("__szFactorVar"),
                js_string_literal(&prop.key)
            )
        }
        DynamicCssVarCategory::Passthrough => expression,
    }
}

fn overwrite_attribute(magic: &mut MagicString<'_>, span: super::TextSpan, class_name: &str) {
    // An sz that lowers to zero classes (with no className to merge into) emits
    // `className={undefined}` so the DOM has no `class` attribute, instead of the
    // noisy `class=""`.
    let replacement = if class_name.is_empty() {
        "className={undefined}".to_string()
    } else if marking() {
        // A JSX attribute string cannot carry a call, so a marked build writes
        // the class name as an expression, in parentheses: SWC drops an
        // annotation that opens a JSX expression container, and the bundle
        // pass finds a mark by it.
        format!(
            "className={{({})}}",
            mark_class_literal(js_string_literal(class_name))
        )
    } else if !super::jsx_text::fits_jsx_attribute_string(class_name) {
        // A `"` would end the attribute string, and a `&…;` JSX would decode
        // into another class: a JavaScript string is read as written.
        format!("className={{{}}}", js_string_literal(class_name))
    } else {
        format!("className=\"{class_name}\"")
    };
    magic.update(span.start as usize, span.end as usize, replacement);
}

const fn whitespace_start(source: &str, attr_start: usize) -> usize {
    let mut index = attr_start;
    while index > 0 && source.as_bytes()[index - 1].is_ascii_whitespace() {
        index -= 1;
    }
    index
}

fn opening_attribute_insert_offset(source: &str, opening_end: usize) -> usize {
    let mut index = opening_end.saturating_sub(1);
    while index > 0 && source.as_bytes()[index].is_ascii_whitespace() {
        index -= 1;
    }
    if source.as_bytes().get(index) == Some(&b'>') {
        index = index.saturating_sub(1);
    }
    while index > 0 && source.as_bytes()[index].is_ascii_whitespace() {
        index -= 1;
    }
    if source.as_bytes().get(index) == Some(&b'/') {
        index
    } else {
        index.saturating_add(1)
    }
}

#[cfg(test)]
mod tests {
    use super::{
        opening_attribute_insert_offset, rebuild_variant_keys, rewrite_static_sz_attributes,
        rewrite_static_sz_attributes_with_options, whitespace_start, RewriteOptions,
        StaticRewriteUnsupported,
    };

    /// Each key the value sat under wraps it again, innermost last; a key that
    /// is not an identifier is quoted, and a digit may follow a letter but not
    /// lead.
    #[test]
    fn a_deferred_value_is_wrapped_in_the_keys_it_sat_under() {
        assert_eq!(rebuild_variant_keys("x", &[]), "x");
        assert_eq!(
            rebuild_variant_keys("x", &["md".to_string(), "hover".to_string()]),
            "{ md: { hover: x } }"
        );
        assert_eq!(rebuild_variant_keys("x", &["h2".to_string()]), "{ h2: x }");
        assert_eq!(
            rebuild_variant_keys("x", &["_a$".to_string()]),
            "{ _a$: x }"
        );
        assert_eq!(
            rebuild_variant_keys("x", &["2xl".to_string()]),
            r#"{ "2xl": x }"#
        );
        assert_eq!(
            rebuild_variant_keys("x", &["[&>li]".to_string()]),
            r#"{ "[&>li]": x }"#
        );
    }
    use crate::transform::{parser::parse_source_shell, TransformFile};

    fn parse(source: &str) -> crate::transform::SourceIr {
        parse_source_shell(&TransformFile {
            filename: "/repo/src/App.tsx".to_string(),
            source: source.to_string(),
        })
        .ir
    }

    fn rewrite(source: &str) -> Result<String, StaticRewriteUnsupported> {
        rewrite_static_sz_attributes(source, "/repo/src/App.tsx", &parse(source))
    }

    /// JSX decodes an attribute string once more, so a class whose text
    /// holds `&…;` after the build read it is written as a JavaScript string.
    #[test]
    fn a_class_jsx_would_decode_again_is_written_as_a_javascript_string() {
        assert_eq!(
            rewrite("export const A = () => <div sz=\"p-4&#32;m-2\" />;").unwrap(),
            "export const A = () => <div className=\"p-4 m-2\" />;"
        );
        assert_eq!(
            rewrite("export const A = () => <div sz=\"content-['&amp;lt;']\" />;").unwrap(),
            "export const A = () => <div className={\"content-['&lt;']\"} />;"
        );
        assert_eq!(
            rewrite("export const A = () => <div sz=\"[&amp;_p]:m-2\" />;").unwrap(),
            "export const A = () => <div className=\"[&_p]:m-2\" />;"
        );
    }

    /// An authored class joined by a no-break space is one class to the
    /// browser, so merging `sz` into it keeps it one.
    #[test]
    fn an_authored_class_joined_by_a_no_break_space_stays_one_class() {
        assert_eq!(
            rewrite("export const A = () => <div className=\"x&nbsp;y\" sz={{ p: 4 }} />;")
                .unwrap(),
            "export const A = () => <div className=\"x\u{a0}y p-4\" />;"
        );
    }

    #[test]
    fn attribute_offset_helpers_handle_spaced_and_non_self_closing_tags() {
        assert_eq!(whitespace_start("<div   sz", 7), 4);
        assert_eq!(opening_attribute_insert_offset("<div   >", 8), 4);
        assert_eq!(opening_attribute_insert_offset("<div   />", 9), 7);
        assert_eq!(opening_attribute_insert_offset("<div", 4), 4);
        assert_eq!(opening_attribute_insert_offset("<div   ", 7), 4);
    }

    /// A chained conditional emits the nesting the author wrote.
    ///
    /// Two positions can receive a chain and they build the expression
    /// separately — a bare attribute value, and a value merged with an authored
    /// `className` — so a chain folded in one and dropped in the other would
    /// silently lose every arm but the first two. Each is pinned here because
    /// each builds the tail with its own quoting rule.
    #[test]
    // The fixtures are JSX sources whose `{p:2}` object literals read as
    // formatting placeholders to the lint; they are never format strings.
    #[allow(clippy::literal_string_with_formatting_args)]
    fn folds_a_chained_conditional_in_the_bare_value_position() {
        let source =
            "export const App = ({ a, b }) => <div sz={a ? { p: 1 } : b ? { p: 2 } : { p: 3 }} />;";
        let rewritten = rewrite(source).expect("rewritten");

        assert!(
            rewritten.contains(r#"a ? "p-1" : b ? "p-2" : "p-3""#),
            "{rewritten}"
        );
    }

    #[test]
    #[allow(clippy::literal_string_with_formatting_args)]
    fn folds_a_chained_conditional_merged_with_an_authored_class() {
        // An authored `className` merges through a runtime helper, so the
        // conditional is built as a helper ARGUMENT rather than as the
        // attribute value — a separate builder with its own quoting.
        let source = "export const App = ({ a, b }) => <div className=\"x\" sz={a ? { p: 1 } : b ? { p: 2 } : { p: 3 }} />;";
        let rewritten = rewrite(source).expect("rewritten");

        assert!(
            rewritten.contains(r#"a ? "p-1" : b ? "p-2" : "p-3""#),
            "{rewritten}"
        );
    }

    /// A chain inside an ARRAY element folds into the composed call, as the
    /// two-branch form of the same shape does.
    #[test]
    #[allow(clippy::literal_string_with_formatting_args)]
    fn a_chain_inside_an_array_element_folds_into_the_composed_call() {
        let two = "export const App = ({ a }) => <div sz={[{ m: 4 }, a ? { p: 1 } : { p: 2 }]} />;";
        assert!(rewrite(two)
            .expect("rewritten")
            .contains(r#"a ? "p-1" : "p-2""#));

        let chained = "export const App = ({ a, b }) => <div sz={[{ m: 4 }, a ? { p: 1 } : b ? { p: 2 } : { p: 3 }]} />;";
        let rewritten = rewrite(chained).expect("rewritten");
        assert!(
            rewritten.contains(r#"_szcn("m-4", a ? "p-1" : b ? "p-2" : "p-3")"#),
            "{rewritten}"
        );
    }

    /// A chain as a property value compiles where two branches do; past the
    /// bound, or with a branch the build cannot read, it keeps its old lane.
    #[test]
    #[allow(clippy::literal_string_with_formatting_args)]
    fn a_chain_as_a_property_value_folds_whole_or_not_at_all() {
        let long = (0..10).fold(String::new(), |chain, option| {
            format!("{chain}a === {option} ? {option} : ")
        });
        let past_the_bound = format!("{{ p: {long}10 }}");
        for (value, expected) in [
            (
                "{ position: a ? 'relative' : b ? null : 'static' }",
                r#"className={a ? "relative" : b ? undefined : "static"}"#,
            ),
            (
                "{ bg: { color: a ? 'black' : b ? 'white' : 'red-500', op: 50 } }",
                r#"a ? "bg-black/50" : b ? "bg-white/50" : "bg-red-500/50""#,
            ),
            ("{ bg: { color: a ? 'black' : 4, op: 50 } }", "_sz("),
            ("{ p: a ? 1 : b ? 2 : c }", "p-(--_sz-p)"),
            (
                "{ p: a ? undefined : c }",
                r#"a ? undefined : "p-(--_sz-p)""#,
            ),
            ("{ position: a ? c : undefined }", "className={undefined}"),
            (past_the_bound.as_str(), "p-(--_sz-p)"),
        ] {
            let source = format!("export const App = ({{ a, b, c }}) => <div sz={{{value}}} />;");
            let rewritten = rewrite(&source).expect("rewritten");
            assert!(rewritten.contains(expected), "{rewritten}");
        }
    }

    /// Every option of a chain in an object left to the runtime is collected,
    /// on either side of the `:`.
    #[test]
    fn a_chain_in_a_runtime_object_collects_every_option() {
        let result = super::super::engine::transform_file(&TransformFile {
            filename: "/repo/src/App.tsx".to_string(),
            source: "export const App = ({ a, b, c }) => <div sz={c ? { p: a ? (b ? 1 : 2) : b ? 3 : c } : { m: 1 }} />;".to_string(),
        });
        assert_eq!(result.classes, ["p-1", "p-2", "p-3", "m-1"]);
    }

    /// A boolean-only key keeps its helper call, chain or not.
    #[test]
    #[allow(clippy::literal_string_with_formatting_args)]
    fn a_boolean_only_key_still_routes_through_its_helper() {
        let source = "export const App = ({ a }) => <div sz={[{ m: 4 }, { truncate: a }]} />;";
        let rewritten = rewrite(source).expect("rewritten");

        assert!(rewritten.contains("__szBoolClass("), "{rewritten}");
    }

    /// A chain inside a conditional SPREAD hoists the keys beside it into every
    /// option, as the two-branch form of the same shape does.
    #[test]
    #[allow(clippy::literal_string_with_formatting_args)]
    fn a_chain_inside_a_conditional_spread_hoists_into_every_option() {
        let two =
            "export const App = ({ a }) => <div sz={{ ...(a ? { p: 1 } : { p: 2 }), m: 4 }} />;";
        assert!(rewrite(two).expect("rewritten").contains("p-1 m-4"));

        let chained = "export const App = ({ a, b }) => <div sz={{ ...(a ? { p: 1 } : b ? { p: 2 } : { p: 3 }), m: 4 }} />;";
        let rewritten = rewrite(chained).expect("rewritten");
        assert!(
            rewritten.contains(r#"a ? "p-1 m-4" : b ? "p-2 m-4" : "p-3 m-4""#),
            "{rewritten}"
        );
    }

    #[test]
    fn rewrites_single_static_sz_attribute() {
        let source =
            "export const App = () => <div sz={{ start: 4, hover: { bg: 'red-500' } }} />;";
        let rewritten = rewrite(source).expect("rewritten");

        assert_eq!(
            rewritten,
            "export const App = () => <div className=\"start-4 hover:bg-red-500\" />;"
        );
    }

    #[test]
    // The fixtures are JSX sources whose `{p:2}` object literals read as
    // formatting placeholders to the lint; they are never format strings.
    #[allow(clippy::literal_string_with_formatting_args)]
    fn rewrites_typescript_wrapped_static_ternaries() {
        let cases = [
            "const A=({on})=><div sz={(on?{p:2}:{p:4}) as const}/>;",
            "const A=({on})=><div sz={(on?{p:2}:{p:4}) satisfies object}/>;",
            "const A=({on})=><div sz={(on?{p:2}:{p:4})!}/>;",
            "const on=f(); const STYLE=(on?{p:2}:{p:4}) as const; const A=()=> <div sz={STYLE}/>;",
            "const on=f(); const STYLE=((on?{p:2}:{p:4}) as const)!; const A=()=> <div sz={STYLE}/>;",
        ];

        for source in cases {
            let rewritten = rewrite(source).expect("wrapped ternary should be rewritten");

            assert!(
                rewritten.contains("className={on ? \"p-2\" : \"p-4\"}"),
                "{source}: {rewritten}"
            );
            assert!(!rewritten.contains(" sz="), "{source}: {rewritten}");
        }
    }

    #[test]
    fn merges_existing_static_class_attribute() {
        let source = "export const App = () => <div className=\"block\" sz={{ p: 4 }} />;";
        let rewritten = rewrite(source).expect("rewritten");

        assert_eq!(
            rewritten,
            "export const App = () => <div className=\"block p-4\" />;"
        );
    }

    #[test]
    fn merges_existing_dynamic_class_attribute() {
        let source = "export const App = () => <div className={getClass()} sz={{ p: 4 }} />;";
        let rewritten = rewrite(source).expect("rewritten");

        assert_eq!(
            rewritten,
            "export const App = () => <div className={_szMerge(getClass(), \"p-4\")} />;"
        );
    }

    #[test]
    fn rewrites_multiple_grouped_static_sz_attributes() {
        let source = "export const App = () => <div sz={{ p: 4 }} sz={{ m: 2 }} />;";
        let rewritten = rewrite(source).expect("rewritten");

        assert_eq!(
            rewritten,
            "export const App = () => <div className=\"p-4 m-2\" />;"
        );
    }

    #[test]
    fn rewrites_multiple_opening_elements_independently() {
        let source =
            "export const App = () => <><div sz={{ p: 4 }} /><span className=\"x\" sz={{ m: 2 }} /></>;";
        let rewritten = rewrite(source).expect("rewritten");

        assert_eq!(
            rewritten,
            "export const App = () => <><div className=\"p-4\" /><span className=\"x m-2\" /></>;"
        );
    }

    #[test]
    fn rewrites_static_string_sz_attribute() {
        let source = "export const App = () => <div sz=\"p-4 bg-blue-500\" />;";
        let rewritten = rewrite(source).expect("rewritten");

        assert_eq!(
            rewritten,
            "export const App = () => <div className=\"p-4 bg-blue-500\" />;"
        );
    }

    #[test]
    fn escapes_quotes_in_static_string_sz_attribute() {
        let source = "export const App = () => <div sz='content-[\"x\"]' />;";
        let rewritten = rewrite(source).expect("rewritten");

        assert_eq!(
            rewritten,
            "export const App = () => <div className={\"content-[\\\"x\\\"]\"} />;"
        );
    }

    #[test]
    fn reports_static_ir_without_an_opening_element_group() {
        let source = "export const App = () => <div sz={{ p: 4 }} />;";
        let mut ir = parse(source);
        ir.jsx_opening_elements.clear();

        assert_eq!(
            rewrite_static_sz_attributes(source, "/repo/src/App.tsx", &ir),
            Err(StaticRewriteUnsupported::NoStaticOpeningElement)
        );
    }

    #[test]
    fn rewrites_empty_static_object_sz_attribute() {
        let source = "export const App = () => <div sz={{}} />;";
        let rewritten = rewrite(source).expect("rewritten");

        // An sz that lowers to zero classes emits `className={undefined}` so the
        // DOM has no `class` attribute, instead of the noisy `class=""`.
        assert_eq!(
            rewritten,
            "export const App = () => <div className={undefined} />;"
        );
    }

    #[test]
    fn rewrites_static_array_sz_attribute() {
        let source =
            "export const App = () => <div sz={[{ display: 'flex' }, false, null, { p: 4 }]} />;";
        let rewritten = rewrite(source).expect("rewritten");

        assert_eq!(
            rewritten,
            "export const App = () => <div className=\"flex p-4\" />;"
        );
    }

    #[test]
    fn merges_existing_class_with_conditional_array_parts() {
        let source = "const base = { p: 4 }; const App = ({ active }) => <div className=\"block\" sz={[base, active && { m: 2 }]} />;";
        let rewritten = rewrite(source).expect("rewritten");

        assert_eq!(
            rewritten,
            "const base = { p: 4 }; const App = ({ active }) => <div className={_szcn(\"block\", \"p-4\", active && \"m-2\")} />;"
        );
    }

    #[test]
    fn two_array_sz_attributes_fold_into_one_composition() {
        // `sz={a} sz={b}` reads as `sz={[a, b]}`: the parts of both arrays
        // join in source order and compose through the same `_szcn` call
        // that the single array would have produced.
        let source = "const App = ({ active }) => <div sz={[active && { p: 2 }]} sz={[active && { m: 2 }]} />;";

        assert_eq!(
            rewrite(source).expect("rewritten"),
            "const App = ({ active }) => <div className={_szcn(active && \"p-2\", active && \"m-2\")} />;"
        );
    }

    #[test]
    fn two_static_sz_attributes_merge_like_an_array() {
        // Later wins per property, the way `sz={[{ p: 4 }, { p: 2 }]}` does —
        // not the string concatenation that let `p-4` win the cascade.
        for (source, expected) in [
            (
                "export const App = () => <div sz={{ p: 4 }} sz={{ p: 2 }} />;",
                "export const App = () => <div className=\"p-2\" />;",
            ),
            (
                "export const App = () => <div sz={{ p: 4, bg: 'blue-500' }} sz={{ p: 2 }} />;",
                "export const App = () => <div className=\"bg-blue-500 p-2\" />;",
            ),
            (
                "export const App = () => <div sz={{ p: 4 }} id=\"x\" sz={{ p: 2 }} />;",
                "export const App = () => <div className=\"p-2\" id=\"x\" />;",
            ),
            (
                "export const App = () => <div className=\"block\" sz={{ p: 4 }} sz={{ p: 2 }} />;",
                "export const App = () => <div className=\"block p-2\" />;",
            ),
            (
                "const App = ({ w }) => <div sz={{ w }} sz={{ p: 4 }} />;",
                // The order `sz={{ w, p: 4 }}` itself emits: static classes,
                // then the css-var classes.
                "const App = ({ w }) => <div className=\"p-4 w-(--_sz-w)\" style={{\"--_sz-w\": __szSpacingVar(w, \"w\")}} />;",
            ),
        ] {
            assert_eq!(rewrite(source).as_deref(), Ok(expected), "{source}");
        }
    }

    #[test]
    fn mixed_sz_attributes_fold_in_source_order() {
        for (source, expected) in [
            (
                "const App = ({ c }) => <div sz={c ? { p: 4 } : { p: 2 }} sz={{ m: 2 }} />;",
                "const App = ({ c }) => <div className={_szcn(c ? \"p-4\" : \"p-2\", \"m-2\")} />;",
            ),
            (
                "const App = () => <div sz={{ p: 4 }} sz=\"flex\" />;",
                "const App = () => <div className={_szcn(\"p-4\", \"flex\")} />;",
            ),
            (
                // A runtime css var folded into the composition keeps both
                // halves: its class joins the parts, its style prop still lands.
                "const App = ({ w }) => <div sz={{ w }} sz=\"flex\" />;",
                "const App = ({ w }) => <div className={_szcn(\"w-(--_sz-w)\", \"flex\")} style={{\"--_sz-w\": __szSpacingVar(w, \"w\")}} />;",
            ),
            (
                // An all-static array is already one object by the time it is
                // folded, so this is the static merge — the same output
                // `className={a} sz={[{ p: 4 }, { p: 2 }]}` gives.
                "const App = ({ a }) => <div className={a} sz={{ p: 4 }} sz={[{ p: 2 }]} />;",
                "const App = ({ a }) => <div className={_szMerge(a, \"p-2\")} />;",
            ),
        ] {
            assert_eq!(rewrite(source).as_deref(), Ok(expected), "{source}");
        }
    }

    #[test]
    fn rewrites_empty_slot_map_to_compiled_prop() {
        let source = "const App = () => <Card szs={{}} />;";

        assert_eq!(
            rewrite(source).expect("rewritten"),
            "const App = () => <Card szsc={{}} />;"
        );
    }

    #[test]
    fn skips_null_and_undefined_static_object_values() {
        let source = "export const App = () => <div sz={{ p: 4, gap: null, m: undefined }} />;";
        let rewritten = rewrite(source).expect("rewritten");

        assert_eq!(
            rewritten,
            "export const App = () => <div className=\"p-4\" />;"
        );
    }

    #[test]
    fn rewrites_static_object_literal_spreads() {
        let source = "export const App = () => <div sz={{ ...{ p: 4 }, m: 2 }} />;";
        let rewritten = rewrite(source).expect("rewritten");

        assert_eq!(
            rewritten,
            "export const App = () => <div className=\"p-4 m-2\" />;"
        );
    }

    #[test]
    fn rewrites_dynamic_spacing_value_to_css_var_style() {
        let source = "const App = () => <div sz={{ p: padVal }} />;";
        let rewritten = rewrite(source).expect("rewritten");

        assert_eq!(
            rewritten,
            "const App = () => <div className=\"p-(--_sz-p)\" style={{\"--_sz-p\": __szSpacingVar(padVal, \"p\")}} />;"
        );
    }

    #[test]
    fn omits_nullable_dynamic_utility() {
        let source = "const App = ({ flex }) => <div sz={{ flex: typeof flex === 'number' ? flex : undefined }} />;";
        let rewritten = rewrite(source).expect("rewritten");

        assert_eq!(
            rewritten,
            "const App = ({ flex }) => <div className={typeof flex === 'number' ? \"flex-(--_sz-flex)\" : undefined} style={{\"--_sz-flex\": typeof flex === 'number' ? flex : undefined}} />;"
        );
    }

    #[test]
    fn rewrites_two_property_ternaries_as_template_segments() {
        // One `${…}` segment per conditional in source property order,
        // single-space separators.
        let source = "const A = ({ a, b }) => <div sz={{ p: a ? 2 : 4, m: b ? 1 : 3 }} />;";
        let rewritten = rewrite(source).expect("rewritten");

        assert_eq!(
            rewritten,
            "const A = ({ a, b }) => <div className={`${a ? \"p-2\" : \"p-4\"} ${b ? \"m-1\" : \"m-3\"}`} />;"
        );
    }

    #[test]
    fn rewrites_two_nullable_ternaries_beside_statics_and_a_runtime_var() {
        // The shape the single-ternary IR used to punt whole to the runtime
        // (losing the w-(--_sz-w) safelist entry). Statics and var classes
        // lead, then one template segment per conditional; empty branches stay
        // "" inside the template.
        let source = "const A = ({ w, a, b }) => <div sz={{ w: w, h: 'max', p: a ? 2 : undefined, m: b ? 4 : undefined }} />;";
        let rewritten = rewrite(source).expect("rewritten");

        assert_eq!(
            rewritten,
            "const A = ({ w, a, b }) => <div className={`h-max w-(--_sz-w) ${a ? \"p-2\" : \"\"} ${b ? \"m-4\" : \"\"}`} style={{\"--_sz-w\": __szSpacingVar(w, \"w\")}} />;"
        );
    }

    #[test]
    fn merges_a_single_ternary_with_statics_as_the_babel_template() {
        // The old 3-arg _szMerge(existing, "statics", ternary) was functionally
        // equal to the 2-arg template merge every multi-ternary shape emits,
        // but byte-different.
        let source =
            "export const A = ({ on }) => <div className=\"q\" sz={{ bg: 'white', p: on ? 2 : 4 }} />;";
        let rewritten = rewrite(source).expect("rewritten");

        assert_eq!(
            rewritten,
            "export const A = ({ on }) => <div className={_szMerge(\"q\", `bg-white ${on ? \"p-2\" : \"p-4\"}`)} />;"
        );
    }

    #[test]
    fn merges_two_property_ternaries_into_an_existing_class_name() {
        let source =
            "const A = ({ a, b }) => <div className=\"x\" sz={{ p: a ? 2 : 4, m: b ? 1 : 3 }} />;";
        let rewritten = rewrite(source).expect("rewritten");

        assert_eq!(
            rewritten,
            "const A = ({ a, b }) => <div className={_szMerge(\"x\", `${a ? \"p-2\" : \"p-4\"} ${b ? \"m-1\" : \"m-3\"}`)} />;"
        );
    }

    #[test]
    fn keeps_runtime_var_siblings_beside_a_nullable_conditional() {
        // A bare runtime identifier, a static literal, and a nullable ternary in
        // ONE object used to punt the whole attribute to the runtime fallback,
        // which never safelists the dynamic utilities — Tailwind emitted no CSS
        // for them and the styling silently never applied (field-reported).
        // Expected shape: statics, then var classes, then the ternary
        // appended in a template literal.
        let source = "const A = ({ width, flex, cond }) => <div sz={{ w: width, h: 'max', flex: cond ? flex : undefined }} />;";
        let rewritten = rewrite(source).expect("rewritten");

        assert_eq!(
            rewritten,
            "const A = ({ width, flex, cond }) => <div className={`h-max w-(--_sz-w) ${cond ? \"flex-(--_sz-flex)\" : \"\"}`} style={{\"--_sz-w\": __szSpacingVar(width, \"w\"), \"--_sz-flex\": cond ? flex : undefined}} />;"
        );
    }

    #[test]
    fn routes_a_dynamic_boolean_only_key_through_the_bool_class_helper() {
        // React discards booleans in `style`, so `--_sz-border-b` is never set;
        // and `border-b-(--var)` is a border COLOR while the bare `border-b` is
        // a WIDTH. The only correct lowering is a conditional bare class.
        let source = "const A = ({ on }) => <div sz={{ borderB: on }} />;";
        let rewritten = rewrite(source).expect("rewritten");

        assert_eq!(
            rewritten,
            "const A = ({ on }) => <div className={__szBoolClass(on, \"borderB\", \"border-b\")} />;"
        );
    }

    #[test]
    fn appends_a_bool_class_helper_after_static_classes() {
        let source =
            "const A = ({ on }) => <div sz={{ py: 2, borderB: on, borderColor: 'border' }} />;";
        let rewritten = rewrite(source).expect("rewritten");

        assert_eq!(
            rewritten,
            "const A = ({ on }) => <div className={`py-2 border-border ${__szBoolClass(on, \"borderB\", \"border-b\")}`} />;"
        );
    }

    #[test]
    fn gives_the_bool_class_helper_its_variant_prefixed_class() {
        let source = "const A = ({ on }) => <div sz={{ hover: { ring: on } }} />;";
        let rewritten = rewrite(source).expect("rewritten");

        assert_eq!(
            rewritten,
            "const A = ({ on }) => <div className={__szBoolClass(on, \"ring\", \"hover:ring\")} />;"
        );
    }

    #[test]
    fn routes_a_nullable_boolean_only_conditional_through_the_helper() {
        // The whole conditional rides into the helper: `undefined` resolves to
        // no class there, so the nullable shape needs no separate lowering.
        let source =
            "const A = ({ on, flag }) => <div sz={{ truncate: flag ? on : undefined }} />;";
        let rewritten = rewrite(source).expect("rewritten");

        assert_eq!(
            rewritten,
            "const A = ({ on, flag }) => <div className={__szBoolClass(flag ? on : undefined, \"truncate\", \"truncate\")} />;"
        );
    }

    #[test]
    fn merges_a_bool_class_helper_into_an_existing_class_name() {
        let source = "const A = ({ on }) => <div className=\"q\" sz={{ borderB: on }} />;";
        let rewritten = rewrite(source).expect("rewritten");

        assert_eq!(
            rewritten,
            "const A = ({ on }) => <div className={_szMerge(\"q\", __szBoolClass(on, \"borderB\", \"border-b\"))} />;"
        );
    }

    #[test]
    fn compiles_a_bool_class_array_element_instead_of_deferring_it() {
        // The css-var lowering forced this element onto the `_szPart` runtime
        // lane, which never safelists; as a conditional it precompiles and
        // `border-b` reaches the class list.
        let source = "const A = ({ on }) => <div sz={[{ borderB: on }]} />;";
        let rewritten = rewrite(source).expect("rewritten");

        assert_eq!(
            rewritten,
            "const A = ({ on }) => <div className={_szcn(__szBoolClass(on, \"borderB\", \"border-b\"))} />;"
        );
    }

    #[test]
    fn keeps_a_literal_boolean_ternary_on_the_plain_conditional_lane() {
        // Already correct before the helper existed: both branches are literals,
        // so no runtime value needs validating and the bytes must not move.
        let source = "const A = ({ on }) => <div sz={{ borderB: on ? true : false }} />;";
        let rewritten = rewrite(source).expect("rewritten");

        assert_eq!(
            rewritten,
            "const A = ({ on }) => <div className={on ? \"border-b\" : undefined} />;"
        );
    }

    #[test]
    fn keeps_value_typed_keys_on_the_css_var_lane() {
        // The custom-property strategy stays correct wherever the valued
        // utility means the same thing as the bare one — regression cover so
        // the boolean-only routing cannot widen past its family.
        let source = "const A = ({ v }) => <div sz={{ z: v, w: v, bg: v, p: v }} />;";
        let rewritten = rewrite(source).expect("rewritten");

        assert_eq!(
            rewritten,
            "const A = ({ v }) => <div className=\"z-(--_sz-z) w-(--_sz-w) bg-(--_sz-bg) p-(--_sz-p)\" style={{\"--_sz-z\": v, \"--_sz-w\": __szSpacingVar(v, \"w\"), \"--_sz-bg\": __szColorVar(v, \"bg\"), \"--_sz-p\": __szSpacingVar(v, \"p\")}} />;"
        );
    }

    #[test]
    fn rewrites_dynamic_spacing_value_with_scoped_mangled_var() {
        let source = "const App = () => <div sz={{ p: padVal }} />;";
        let rewritten = rewrite_static_sz_attributes_with_options(
            source,
            "/repo/src/App.tsx",
            &parse(source),
            RewriteOptions { mangle_vars: true },
        )
        .expect("rewritten");

        assert_eq!(
            rewritten,
            "const App = () => <div className=\"p-(--sz)\" style={{\"--sz\": __szSpacingVar(padVal, \"p\")}} />;"
        );
    }

    #[test]
    fn hoists_repeated_dynamic_spacing_value_to_common_ancestor() {
        let source =
            "const App = () => <section><div sz={{ p: pad }} /><span sz={{ p: pad }} /></section>;";
        let rewritten = rewrite_static_sz_attributes_with_options(
            source,
            "/repo/src/App.tsx",
            &parse(source),
            RewriteOptions { mangle_vars: true },
        )
        .expect("rewritten");

        assert_eq!(
            rewritten,
            "const App = () => <section style={{\"--cz\": __szSpacingVar(pad, \"p\")}}><div className=\"p-(--cz)\" /><span className=\"p-(--cz)\" /></section>;"
        );
    }

    #[test]
    fn merges_dynamic_spacing_value_with_static_class() {
        let source = "const App = () => <div className=\"base\" sz={{ p: padVal }} />;";
        let rewritten = rewrite(source).expect("rewritten");

        assert_eq!(
            rewritten,
            "const App = () => <div className=\"base p-(--_sz-p)\" style={{\"--_sz-p\": __szSpacingVar(padVal, \"p\")}} />;"
        );
    }

    #[test]
    fn merges_dynamic_spacing_value_with_dynamic_class() {
        let source = "const App = () => <div className={getClasses()} sz={{ p: padVal }} />;";
        let rewritten = rewrite(source).expect("rewritten");

        assert_eq!(
            rewritten,
            "const App = () => <div className={_szMerge(getClasses(), \"p-(--_sz-p)\")} style={{\"--_sz-p\": __szSpacingVar(padVal, \"p\")}} />;"
        );
    }

    #[test]
    fn merges_dynamic_spacing_value_into_existing_style_expression() {
        let source = "const App = () => <div style={{ color: \"red\" }} sz={{ p: padVal }} />;";
        let rewritten = rewrite(source).expect("rewritten");

        assert_eq!(
            rewritten,
            "const App = () => <div style={{...{ color: \"red\" }, \"--_sz-p\": __szSpacingVar(padVal, \"p\")}} className=\"p-(--_sz-p)\" />;"
        );
    }

    #[test]
    fn merges_dynamic_style_vars_into_existing_string_style_attribute() {
        // Kebab-case declarations camelize, `--custom` names stay quoted,
        // values become string literals — the conversion the JS lanes applied
        // when a string `style` attribute met an injected css variable.
        let cases = [
            (
                "const A=({pad})=><div style=\"color: red; margin-top: 10px\" sz={{p:pad}}/>;",
                "const A=({pad})=><div style={{color: \"red\", marginTop: \"10px\", \"--_sz-p\": __szSpacingVar(pad, \"p\")}} className=\"p-(--_sz-p)\"/>;",
            ),
            (
                "const A=({pad})=><div style=\"--brand: teal; -webkit-line-clamp: 2\" sz={{p:pad}}/>;",
                "const A=({pad})=><div style={{\"--brand\": \"teal\", WebkitLineClamp: \"2\", \"--_sz-p\": __szSpacingVar(pad, \"p\")}} className=\"p-(--_sz-p)\"/>;",
            ),
            // An empty string style contributes nothing; the injected vars
            // stand alone instead of trailing a dangling comma.
            (
                "const A=({pad})=><div style=\"\" sz={{p:pad}}/>;",
                "const A=({pad})=><div style={{\"--_sz-p\": __szSpacingVar(pad, \"p\")}} className=\"p-(--_sz-p)\"/>;",
            ),
            // Declarations without a colon or without a property name are
            // skipped; a quote inside a value is escaped, not truncated.
            (
                "const A=({pad})=><div style='oops; : red; content: \"x\"' sz={{p:pad}}/>;",
                "const A=({pad})=><div style={{content: \"\\\"x\\\"\", \"--_sz-p\": __szSpacingVar(pad, \"p\")}} className=\"p-(--_sz-p)\"/>;",
            ),
            // A dash followed by a non-letter cannot camelize, so the dash
            // survives in the key exactly as the JS conversion kept it.
            (
                "const A=({pad})=><div style=\"grid-2col: a\" sz={{p:pad}}/>;",
                "const A=({pad})=><div style={{grid-2col: \"a\", \"--_sz-p\": __szSpacingVar(pad, \"p\")}} className=\"p-(--_sz-p)\"/>;",
            ),
        ];

        for (source, expected) in cases {
            let rewritten = rewrite(source).expect("rewritten");
            assert_eq!(rewritten, expected, "{source}");
        }
    }

    #[test]
    fn leaves_a_bare_style_attribute_alone() {
        // `style` with no value has no string to merge into; the attribute
        // survives untouched rather than being rewritten into garbage.
        let source = "const A=({pad})=><div style sz={{p:pad}}/>;";
        let rewritten = rewrite(source).expect("rewritten");
        assert!(rewritten.contains("style"), "{rewritten}");
        assert!(!rewritten.contains("style={{"), "{rewritten}");
    }

    #[test]
    fn merges_dynamic_style_vars_into_safe_object_spreads() {
        let cases = [
            (
                "const A=({width})=><div sz={{w:width}} {...{}}/>;",
                "const A=({width})=><div className=\"w-(--_sz-w)\" {...{style: {\"--_sz-w\": __szSpacingVar(width, \"w\")}}}/>;",
            ),
            (
                "const A=({width})=><div sz={{w:width}} {...{id:'x'}}/>;",
                "const A=({width})=><div className=\"w-(--_sz-w)\" {...{id:'x', style: {\"--_sz-w\": __szSpacingVar(width, \"w\")}}}/>;",
            ),
            (
                "const A=({width,flex})=><div sz={{w:width}} {...{style:{flex,},}}/>;",
                "const A=({width,flex})=><div className=\"w-(--_sz-w)\" {...{style:{flex, \"--_sz-w\": __szSpacingVar(width, \"w\")},}}/>;",
            ),
            (
                "const A=({width,base})=><div sz={{w:width}} {...{style:base,id:'x'}}/>;",
                "const A=({width,base})=><div className=\"w-(--_sz-w)\" {...{style:{...(base), \"--_sz-w\": __szSpacingVar(width, \"w\")},id:'x'}}/>;",
            ),
        ];

        for (source, expected) in cases {
            let rewritten = rewrite(source).expect("rewritten");
            assert_eq!(rewritten, expected, "{source}");
            assert!(!rewritten.contains(" style={{"), "{source}");
        }
    }

    #[test]
    fn falls_back_when_a_safe_spread_ir_no_longer_matches_source() {
        use crate::transform::{
            SafeStyleSpreadBranchIr as Branch, SafeStyleSpreadExpressionIr as Shape,
            SafeStyleSpreadValueIr as Value,
        };
        // Each case moves one object span the style would go into off the
        // `}` that closes it; the element then takes a style attribute.
        type Corrupt = fn(&mut Shape);
        let cases: [(&str, &str, Corrupt); 4] = [
            ("{...{}}", "{...{}}", |shape| {
                let Shape::Object(object) = shape else {
                    panic!("object")
                };
                object.object_span.end -= 1;
            }),
            ("{...{}}", "{...{}}", |shape| {
                let Shape::Object(object) = shape else {
                    panic!("object")
                };
                object.object_span.start = object.object_span.end;
            }),
            ("{...{style:{}}}", "{...{style:{}}}", |shape| {
                let Shape::Object(object) = shape else {
                    panic!("object")
                };
                let Some(Value::Object { span, .. }) = &mut object.style_value else {
                    panic!("style object")
                };
                span.end -= 1;
            }),
            ("{...(c?{}:{})}", "{...(c?{}:{})}", |shape| {
                let Shape::Conditional {
                    alternate: Branch::Object(object),
                    ..
                } = shape
                else {
                    panic!("conditional")
                };
                object.object_span.end -= 1;
            }),
        ];
        for (spread, kept, corrupt) in cases {
            let source = format!("const A=({{width,c}})=><div sz={{{{w:width}}}} {spread}/>;");
            let mut ir = parse(&source);
            let safe = ir.jsx_opening_elements[0]
                .safe_style_spread
                .as_mut()
                .expect("safe spread");
            corrupt(&mut safe.expression);

            let rewritten = rewrite_static_sz_attributes(&source, "/repo/src/App.tsx", &ir)
                .expect("fallback rewrite");

            assert!(
                rewritten.contains(" style={{\"--_sz-w\":"),
                "{spread}\n{rewritten}"
            );
            assert!(rewritten.contains(kept), "{spread}\n{rewritten}");
        }
    }

    #[test]
    fn merges_dynamic_style_vars_into_each_conditional_spread_branch() {
        let source =
            "const A=({width,cond,flex})=><div sz={{w:width}} {...(cond?{style:{flex,},}:{})}/>;";
        let rewritten = rewrite(source).expect("rewritten");

        assert_eq!(
            rewritten,
            "const A=({width,cond,flex})=><div className=\"w-(--_sz-w)\" {...(cond?{style:{flex, \"--_sz-w\": __szSpacingVar(width, \"w\")},}:{style: {\"--_sz-w\": __szSpacingVar(width, \"w\")}})}/>;"
        );
        assert_eq!(rewritten.matches("__szSpacingVar").count(), 2);
        assert!(!rewritten.contains(" style={{"));
    }

    #[test]
    fn gives_a_spread_side_that_spreads_nothing_the_style_alone() {
        let style = "{style: {\"--_sz-w\": __szSpacingVar(width, \"w\")}}";
        let cases = [
            (
                "const A=({width,cond,onClick})=><div sz={{w:width}} {...(cond && {onClick})}/>;",
                format!("{{...(cond ? {{onClick, style: {{\"--_sz-w\": __szSpacingVar(width, \"w\")}}}} : {style})}}"),
            ),
            (
                "const A=({width,cond,onClick})=><div sz={{w:width}} {...(cond ? null : {onClick})}/>;",
                format!("{{...(cond ? {style} : {{onClick, style: {{\"--_sz-w\": __szSpacingVar(width, \"w\")}}}})}}"),
            ),
        ];
        for (source, spread) in cases {
            let rewritten = rewrite(source).expect("rewritten");
            assert!(rewritten.contains(&spread), "{source}\n{rewritten}");
            assert!(!rewritten.contains(" style={{"), "{source}");
        }
    }

    #[test]
    fn puts_the_style_beside_edits_inside_the_spread() {
        // An element's own rewrite and a collapsed `szr(…)` call both edit
        // text inside the spread; the style goes in around them.
        let factory =
            "import { szr, szv } from '@csszyx/runtime';const t=szv({base:{rounded:'lg'}});";
        let style = "\"--_sz-w\": __szSpacingVar(width, \"w\")";
        let cases = [
            (
                "const A=({width,c})=><div sz={{w:width}} {...(c && {icon: <i sz={{p:2}}/>})}/>;".to_string(),
                format!("{{...(c ? {{icon: <i className=\"p-2\"/>, style: {{{style}}}}} : {{style: {{{style}}}}})}}"),
            ),
            (
                format!("{factory}const A=({{width,c}})=><div sz={{{{w:width}}}} {{...(c && {{title: szr(t())}})}}/>;"),
                format!("{{...(c ? {{title: szr(\"rounded-lg\"), style: {{{style}}}}} : {{style: {{{style}}}}})}}"),
            ),
            (
                format!("{factory}const A=({{width}})=><div sz={{{{w:width}}}} {{...{{style: szr(t())}}}}/>;"),
                format!("{{...{{style: {{...(szr(\"rounded-lg\")), {style}}}}}}}"),
            ),
            (
                format!("{factory}const A=({{width,c}})=><div sz={{{{w:width}}}} {{...(szr(t()) /* on */ && false)}}/>;"),
                format!("{{...(szr(\"rounded-lg\") ? {{style: {{{style}}}}} : {{style: {{{style}}}}})}}"),
            ),
            // The falsy side goes after `a`'s parentheses and before a
            // comment that follows them.
            (
                "const A=({width,c})=><div sz={{w:width}} {...(c && ({icon: <i sz={{p:2}}/>}) /* end */)}/>;".to_string(),
                format!("{{...(c ? ({{icon: <i className=\"p-2\"/>, style: {{{style}}}}}) : {{style: {{{style}}}}} /* end */)}}"),
            ),
        ];
        for (source, spread) in cases {
            let rewritten = rewrite(&source).expect("rewritten");
            assert!(rewritten.contains(&spread), "{source}\n{rewritten}");
            assert!(!rewritten.contains(" style={{"), "{source}");
        }
    }

    #[test]
    fn rewrites_identifier_backed_spread() {
        // `{ ...BASE, m: 2 }` resolves BASE through the declarator scope
        // and flattens its initializer's properties in source order before
        // the trailing literal property. This locks in the contract that
        // identifier-backed spreads do not need a runtime helper as long
        // as every referenced binding resolves to a fully static object.
        let source = "const BASE = { p: 4 } as const;\nexport const App = () => <div sz={{ ...BASE, m: 2 }} />;";
        let rewritten = rewrite(source).expect("rewritten");

        assert_eq!(
            rewritten,
            "const BASE = { p: 4 } as const;\nexport const App = () => <div className=\"p-4 m-2\" />;"
        );
    }

    #[test]
    fn rewrites_identifier_spread_only() {
        let source = "const BASE = { p: 4, m: 2 } as const;\nexport const App = () => <div sz={{ ...BASE }} />;";
        let rewritten = rewrite(source).expect("rewritten");

        assert_eq!(
            rewritten,
            "const BASE = { p: 4, m: 2 } as const;\nexport const App = () => <div className=\"p-4 m-2\" />;"
        );
    }

    #[test]
    fn rewrites_static_object_with_last_property_wins_semantics() {
        let source = "const App = () => <div sz={{ p: 2, m: 1, p: 4 }} />;";
        let rewritten = rewrite(source).expect("rewritten");

        assert_eq!(
            rewritten,
            "const App = () => <div className=\"p-4 m-1\" />;"
        );
    }

    #[test]
    fn rewrites_identifier_spread_with_trailing_override() {
        let source = "const ITEM = { p: 2, rounded: 'md' } as const;\nconst App = () => <div sz={{ ...ITEM, p: 8 }} />;";
        let rewritten = rewrite(source).expect("rewritten");

        assert_eq!(
            rewritten,
            "const ITEM = { p: 2, rounded: 'md' } as const;\nconst App = () => <div className=\"p-8 rounded-md\" />;"
        );
    }

    #[test]
    fn rewrites_nested_variant_override_as_replacement() {
        let source = "const BASE = { hover: { p: 2, m: 1 } } as const;\nconst App = () => <div sz={{ ...BASE, hover: { p: 4 } }} />;";
        let rewritten = rewrite(source).expect("rewritten");

        assert_eq!(
            rewritten,
            "const BASE = { hover: { p: 2, m: 1 } } as const;\nconst App = () => <div className=\"hover:p-4\" />;"
        );
    }

    #[test]
    fn keeps_array_entries_as_composed_style_objects() {
        // Later wins: the later element's `p: 4` replaces `p: 2` and takes
        // the later place; `m: 1` survives.
        let source = "const App = () => <div sz={[{ p: 2, m: 1 }, { p: 4 }]} />;";
        let rewritten = rewrite(source).expect("rewritten");

        assert_eq!(
            rewritten,
            "const App = () => <div className=\"m-1 p-4\" />;"
        );
    }

    #[test]
    fn rewrites_empty_static_array_sz_attribute() {
        let source = "export const App = () => <div sz={[false, null, undefined]} />;";
        let rewritten = rewrite(source).expect("rewritten");

        // Zero classes → `className={undefined}` (no class attribute), not `class=""`.
        assert_eq!(
            rewritten,
            "export const App = () => <div className={undefined} />;"
        );
    }

    #[test]
    fn rewrites_typescript_wrapped_static_sz_attribute() {
        let source = "export const App = () => <div sz={{ p: 4 } as const} />;";
        let rewritten = rewrite(source).expect("rewritten");

        assert_eq!(
            rewritten,
            "export const App = () => <div className=\"p-4\" />;"
        );
    }

    #[test]
    fn rewrites_typescript_wrapped_static_property_values() {
        let source =
            "export const App = () => <div sz={{ p: (4 as const), m: (2 satisfies number) }} />;";
        let rewritten = rewrite(source).expect("rewritten");

        assert_eq!(
            rewritten,
            "export const App = () => <div className=\"p-4 m-2\" />;"
        );
    }

    #[test]
    fn appends_static_recovery_token_attribute() {
        let source = "export const App = () => <div szRecover=\"csr\">x</div>;";
        let rewritten = rewrite(source).expect("rewritten");

        assert!(rewritten.contains("data-sz-recover=\"csr\" data-sz-recovery-token=\""));
        assert_eq!(rewritten.matches("data-sz-recovery-token").count(), 1);
    }

    #[test]
    fn appends_recovery_token_after_last_attribute_before_sz_rewrite() {
        let source = "export const App = () => <div szRecover=\"csr\" sz={{ p: 4 }} />;";
        let rewritten = rewrite(source).expect("rewritten");

        assert!(rewritten
            .contains("data-sz-recover=\"csr\" className=\"p-4\" data-sz-recovery-token=\""));
        assert_eq!(rewritten.matches("data-sz-recovery-token").count(), 1);
    }

    #[test]
    fn skips_recovery_token_when_already_tagged() {
        let source =
            "export const App = () => <div szRecover=\"csr\" data-sz-recovery-token=\"abc\">x</div>;";

        assert_eq!(
            rewrite(source).as_deref(),
            Ok("export const App = () => <div data-sz-recover=\"csr\" data-sz-recovery-token=\"abc\">x</div>;")
        );
    }

    #[test]
    fn rewrites_static_ternary_sz_attribute() {
        let source = "const X = ({ active }) => <div sz={active ? { p: 4 } : { p: 8 }} />;";
        let rewritten = rewrite(source).expect("rewritten");

        assert_eq!(
            rewritten,
            "const X = ({ active }) => <div className={active ? \"p-4\" : \"p-8\"} />;"
        );
    }

    #[test]
    fn rewrites_identifier_static_ternary_sz_attribute() {
        let source = "const X = ({ active }) => { const styles = active ? { p: 4 } : { p: 8 }; return <div sz={styles} />; };";
        let rewritten = rewrite(source).expect("rewritten");

        assert_eq!(
            rewritten,
            "const X = ({ active }) => { const styles = active ? { p: 4 } : { p: 8 }; return <div className={active ? \"p-4\" : \"p-8\"} />; };"
        );
    }

    #[test]
    fn rewrites_static_property_ternary_sz_attribute() {
        let source = "const X = ({ big }) => <div sz={{ p: big ? 8 : 4 }} />;";
        let rewritten = rewrite(source).expect("rewritten");

        assert_eq!(
            rewritten,
            "const X = ({ big }) => <div className={big ? \"p-8\" : \"p-4\"} />;"
        );
    }

    #[test]
    fn rewrites_color_opacity_sub_property_ternary() {
        // A ternary on the `op` sub-field must lower to complete color-opacity
        // classes per branch, not the dead `bg:op-30` form.
        let source =
            "const X = ({ dim }) => <div sz={{ bg: { color: 'black', op: dim ? 30 : 100 } }} />;";
        let rewritten = rewrite(source).expect("rewritten");

        assert_eq!(
            rewritten,
            "const X = ({ dim }) => <div className={dim ? \"bg-black/30\" : \"bg-black/100\"} />;"
        );
    }

    #[test]
    fn rewrites_palette_color_opacity_sub_property_ternary() {
        let source =
            "const X = ({ dim }) => <div sz={{ bg: { color: 'red-500', op: dim ? 30 : 100 } }} />;";
        let rewritten = rewrite(source).expect("rewritten");

        assert_eq!(
            rewritten,
            "const X = ({ dim }) => <div className={dim ? \"bg-red-500/30\" : \"bg-red-500/100\"} />;"
        );
    }

    #[test]
    fn rewrites_color_opacity_color_ternary() {
        // A ternary on `color` (with a static `op` sibling) lowers to complete
        // color-opacity classes per branch, not the dead `bg:op-50` / `bg:text-*`
        // pair that a bare sub-property ternary emits.
        let source =
            "const X = ({ c }) => <div sz={{ bg: { color: c ? 'red-500' : 'blue-500', op: 50 } }} />;";
        assert_eq!(
            rewrite(source).expect("rewritten"),
            "const X = ({ c }) => <div className={c ? \"bg-red-500/50\" : \"bg-blue-500/50\"} />;"
        );
    }

    #[test]
    fn rewrites_color_opacity_op_ternary_non_bg_sides() {
        // The op-ternary lowering applies to every color-capable side, not just bg.
        let text =
            "const X = ({ c }) => <div sz={{ text: { color: 'black', op: c ? 30 : 100 } }} />;";
        assert_eq!(
            rewrite(text).expect("rewritten"),
            "const X = ({ c }) => <div className={c ? \"text-black/30\" : \"text-black/100\"} />;"
        );
        let border =
            "const X = ({ c }) => <div sz={{ border: { color: 'red-500', op: c ? 30 : 100 } }} />;";
        assert_eq!(
            rewrite(border).expect("rewritten"),
            "const X = ({ c }) => <div className={c ? \"border-red-500/30\" : \"border-red-500/100\"} />;"
        );
    }

    #[test]
    fn rewrites_color_opacity_ternary_under_deep_variants() {
        // The lowering composes the right variant prefix at any nesting depth.
        let source =
            "const X = ({ c }) => <div sz={{ md: { hover: { bg: { color: 'black', op: c ? 30 : 100 } } } }} />;";
        assert_eq!(
            rewrite(source).expect("rewritten"),
            "const X = ({ c }) => <div className={c ? \"md:hover:bg-black/30\" : \"md:hover:bg-black/100\"} />;"
        );
    }

    #[test]
    fn rewrites_color_opacity_ternary_with_static_sibling_prop() {
        // A static sibling prop stays in the base class; only the color-opacity
        // ternary becomes the conditional segment.
        let source =
            "const X = ({ c }) => <div sz={{ p: 4, bg: { color: 'black', op: c ? 30 : 100 } }} />;";
        assert_eq!(
            rewrite(source).expect("rewritten"),
            "const X = ({ c }) => <div className={`p-4 ${c ? \"bg-black/30\" : \"bg-black/100\"}`} />;"
        );
    }

    #[test]
    fn rewrites_conditional_spread_ternary_sz_attribute() {
        let source = "const active = { bg: 'blue-500', color: 'white' }; const inactive = { bg: 'gray-100', color: 'gray-600' }; const X = ({ on }) => <div sz={{ ...(on ? active : inactive), p: 4 }} />;";
        let rewritten = rewrite(source).expect("rewritten");

        assert_eq!(
            rewritten,
            "const active = { bg: 'blue-500', color: 'white' }; const inactive = { bg: 'gray-100', color: 'gray-600' }; const X = ({ on }) => <div className={on ? \"bg-blue-500 text-white p-4\" : \"bg-gray-100 text-gray-600 p-4\"} />;"
        );
    }

    #[test]
    fn rewrites_function_body_local_static_ternary() {
        let source = "const X = ({ active }) => {\n  const ON = { p: 4 } as const;\n  const OFF = { p: 8 } as const;\n  return <div sz={active ? ON : OFF} />;\n};";
        let rewritten = rewrite(source).expect("rewritten");

        assert_eq!(
            rewritten,
            "const X = ({ active }) => {\n  const ON = { p: 4 } as const;\n  const OFF = { p: 8 } as const;\n  return <div className={active ? \"p-4\" : \"p-8\"} />;\n};"
        );
    }

    #[test]
    fn the_last_key_wins_around_a_conditional_spread() {
        for (sz, expected) in [
            (
                "p: 4, ...(a ? { p: 1 } : { m: 2 })",
                "a ? \"p-1\" : \"p-4 m-2\"",
            ),
            (
                "p: 4, ...(a ? { p: 1 } : b ? { p: 2 } : { m: 3 })",
                "a ? \"p-1\" : b ? \"p-2\" : \"p-4 m-3\"",
            ),
            (
                "...(a ? { p: 8 } : { m: 2 }), p: 4",
                "a ? \"p-4\" : \"m-2 p-4\"",
            ),
        ] {
            let source = format!("const App = ({{ a, b }}) => <div sz={{{{ {sz} }}}} />;");
            assert_eq!(
                rewrite(&source).expect("rewritten"),
                format!("const App = ({{ a, b }}) => <div className={{{expected}}} />;"),
            );
        }
    }

    #[test]
    fn rewrites_conditional_spread_to_runtime_helper() {
        // Mixing an identifier-backed spread with a conditional spread
        // cannot be fully resolved at compile time without enumerating
        // every reachable class set, so the rewriter punts to the runtime
        // `_sz(...)` helper with the user's exact source preserved.
        let source = "const BASE = { p: 4 } as const;\nconst X = ({ big }) => <div sz={{ ...BASE, ...(big ? { p: 8 } : {}) }} />;";
        let rewritten = rewrite(source).expect("rewritten");

        assert_eq!(
            rewritten,
            "const BASE = { p: 4 } as const;\nconst X = ({ big }) => <div className={_sz({ ...BASE, ...(big ? { p: 8 } : {}) })} />;"
        );
    }

    #[test]
    fn rewrites_dynamic_identifier_to_runtime_helper() {
        let source = "const X = ({ styles }) => <div sz={styles} />;";
        let rewritten = rewrite(source).expect("rewritten");

        assert_eq!(
            rewritten,
            "const X = ({ styles }) => <div className={_sz(styles)} />;"
        );
    }

    #[test]
    fn rewrites_conditional_spread_ternary_with_static_classname_to_merge_helper() {
        let source = "const X = ({ big }) => <div className=\"existing\" sz={{ ...(big ? { p: 8 } : {}) }} />;";
        let rewritten = rewrite(source).expect("rewritten");

        assert_eq!(
            rewritten,
            "const X = ({ big }) => <div className={_szMerge(\"existing\", big ? \"p-8\" : \"\")} />;"
        );
    }

    #[test]
    fn rewrites_runtime_fallback_with_static_class_to_merge_helper() {
        let source = "const X = ({ styles }) => <div class=\"existing\" sz={styles} />;";
        let rewritten = rewrite(source).expect("rewritten");

        assert_eq!(
            rewritten,
            "const X = ({ styles }) => <div className={_szMerge(\"existing\", _sz(styles))} />;"
        );
    }

    #[test]
    fn rewrites_conditional_array_objects_to_static_merge_arguments() {
        let source =
            "const base = { p: 4 }; const App = ({ active }) => <div sz={[base, active && { m: 2 }]} />;";
        let file = TransformFile {
            filename: "/repo/src/App.tsx".to_string(),
            source: source.to_string(),
        };
        let parsed = parse_source_shell(&file);

        let rewritten =
            rewrite_static_sz_attributes(source, &file.filename, &parsed.ir).expect("rewrite");

        assert_eq!(
            rewritten,
            "const base = { p: 4 }; const App = ({ active }) => <div className={_szcn(\"p-4\", active && \"m-2\")} />;"
        );
    }

    #[test]
    fn rewrites_array_ternary_to_one_merge_argument() {
        let source =
            "const App = ({ active }) => <div sz={[active ? { p: 2 } : { p: 4 }, { m: 1 }]} />;";
        let rewritten = rewrite(source).expect("rewritten");

        assert_eq!(
            rewritten,
            "const App = ({ active }) => <div className={_szcn(active ? \"p-2\" : \"p-4\", \"m-1\")} />;"
        );
    }

    /// One array element holding BOTH fixed classes and a conditional one.
    ///
    /// Every other array fixture is a part that is entirely static or entirely
    /// conditional, so the two contributions are never emitted from the same
    /// part and nothing catches the fixed half being dropped. The author sees
    /// their conditional colour work perfectly while the padding beside it
    /// never appears, which reads as a Tailwind problem rather than a compiler
    /// one.
    #[test]
    fn an_array_part_emits_its_fixed_classes_next_to_its_conditional_one() {
        let source =
            "const App = ({ active }) => <div sz={[{ p: 2, color: active ? 'red-500' : 'blue-500' }]} />;";
        let rewritten = rewrite(source).expect("rewritten");

        assert_eq!(
            rewritten,
            "const App = ({ active }) => <div className={_szcn(\"p-2\", active ? \"text-red-500\" : \"text-blue-500\")} />;"
        );
    }

    #[test]
    fn rewrites_each_dynamic_css_var_category() {
        let source = "const App = ({ color, angle, milliseconds, value, factor }) => <div sz={{ bg: color, rotate: angle, duration: milliseconds, opacity: factor, grow: value }} />;";
        let rewritten = rewrite(source).expect("rewritten");

        assert!(rewritten.contains("\"--_sz-bg\": __szColorVar(color, \"bg\")"));
        assert!(rewritten.contains("\"--_sz-rotate\": __szUnitVar(angle, \"deg\", \"rotate\")"));
        assert!(rewritten
            .contains("\"--_sz-duration\": __szUnitVar(milliseconds, \"ms\", \"duration\")"));
        assert!(rewritten.contains("\"--_sz-opacity\": __szFactorVar(factor, \"opacity\")"));
        assert!(rewritten.contains("\"--_sz-grow\": value"));
    }

    #[test]
    fn two_runtime_sz_attributes_fold_into_one_composition() {
        for (source, expected) in [
            (
                "const App = ({ a, b }) => <div sz={a ? { p: 2 } : { p: 4 }} sz={b ? { m: 2 } : { m: 4 }} />;",
                "const App = ({ a, b }) => <div className={_szcn(a ? \"p-2\" : \"p-4\", b ? \"m-2\" : \"m-4\")} />;",
            ),
            (
                "const App = ({ a, b }) => <div sz={a} sz={b} />;",
                "const App = ({ a, b }) => <div className={_szcn(_szPart(a), _szPart(b))} />;",
            ),
        ] {
            assert_eq!(rewrite(source).as_deref(), Ok(expected), "{source}");
        }
    }

    #[test]
    fn rewrites_runtime_fallback_with_dynamic_classname_to_merge_helper() {
        let source = "const X = ({ styles }) => <div className={getClass()} sz={styles} />;";
        let rewritten = rewrite(source).expect("rewritten");

        assert_eq!(
            rewritten,
            "const X = ({ styles }) => <div className={_szMerge(getClass(), _sz(styles))} />;"
        );
    }

    #[test]
    fn rewrites_static_ternary_with_classname_to_merge_helper() {
        let source = "const X = ({ active }) => <div className=\"existing\" sz={active ? { p: 4 } : { p: 8 }} />;";
        let rewritten = rewrite(source).expect("rewritten");

        assert_eq!(
            rewritten,
            "const X = ({ active }) => <div className={_szMerge(\"existing\", active ? \"p-4\" : \"p-8\")} />;"
        );
    }

    #[test]
    fn zero_class_lowering_emits_undefined_classname() {
        // Not an empty literal: the object has a key, and the key lowers to
        // nothing. Same emit as `sz={{}}` — the DOM gets no `class` attribute.
        for (source, expected) in [
            (
                "export const App = () => <div sz={{ truncate: false }} />;",
                "export const App = () => <div className={undefined} />;",
            ),
            (
                "export const App = () => <div sz={{ hover: {} }} />;",
                "export const App = () => <div className={undefined} />;",
            ),
            (
                "export const App = () => <div sz={{ w: '[1/2]' }} />;",
                "export const App = () => <div className={undefined} />;",
            ),
        ] {
            assert_eq!(rewrite(source).as_deref(), Ok(expected), "{source}");
        }
    }

    #[test]
    fn zero_class_lowering_keeps_an_authored_classname() {
        let source =
            "export const App = () => <div className=\"block\" sz={{ truncate: false }} />;";

        assert_eq!(
            rewrite(source).expect("rewritten"),
            "export const App = () => <div className=\"block\" />;"
        );
    }

    #[test]
    fn zero_class_lowering_does_not_abort_the_rest_of_the_file() {
        // The per-element contract: one element that lowers to nothing must
        // not leave its siblings' `sz` in the output. Before this was fixed the
        // whole file came back untouched, and the sibling's raw `sz` reached the
        // DOM as `sz="[object Object]"`.
        let source = "export const A = () => <div sz={{ truncate: false }} />;\nexport const B = () => <div sz={{ p: 4 }} />;";

        assert_eq!(
            rewrite(source).expect("rewritten"),
            "export const A = () => <div className={undefined} />;\nexport const B = () => <div className=\"p-4\" />;"
        );
    }
}
