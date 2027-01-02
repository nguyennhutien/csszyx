//! A JSX or TSX source file with its `className` attributes migrated to
//! `sz`.
//!
//! The file is parsed once, as TSX whatever its extension, the way the
//! TypeScript parses every file. The walk notes which composition helpers
//! are imported, whether any is called outside a className, and migrates
//! each `className` attribute it can: a string through the class parser, a
//! supported expression through the dynamic handlers, and a legacy
//! `sz={{ … }}` through the key normaliser. Edits are collected as spans and
//! applied from the end of the file backwards, each in the file's own
//! line-ending convention.

use std::collections::BTreeMap;

use oxc_allocator::Allocator;
use oxc_ast::ast::{
    CallExpression, Expression, ImportDeclaration, ImportDeclarationSpecifier, JSXAttribute,
    JSXAttributeItem, JSXAttributeName, JSXAttributeValue, JSXChild, JSXElementName, JSXExpression,
    JSXOpeningElement, LogicalOperator,
};
use oxc_ast_visit::{walk, Visit};
use oxc_parser::{ParseOptions, Parser, ParserReturn};
use oxc_span::SourceType;
use serde::Serialize;

use crate::transform::generated::diagnostic_codes::MAX_SOURCE_NESTING_DEPTH;
use crate::transform::source_nesting::nesting_past_limit;

use super::dynamic::{
    handle_clsx_call, handle_logical_and, handle_template_literal, handle_ternary,
    is_clsx_like_name, PatternResult,
};
use super::line_endings::{detect_line_ending, with_line_ending};
use super::normalize::{
    may_set_a_size_alone, normalize_sz_expression, properties_left, LeftProperty,
};
use super::stylesheet_order::position_among;
use super::sz_codegen::{sz_expression, sz_html_value, sz_object_literal};
use super::todo_comments::{without_margin_todo_lines, without_todo_comments};
use super::value::{is_class_space, is_js_whitespace, SzObject};
use super::variant_parser::{class_name_to_sz_object_with, tokenize, Lookup};
use super::verdict::{
    Judge, ServedAnswers, TableVerdict, TableVerdicts, UnderscoreAnswers, UnderscoreQuestion,
    UnderscoreQuestions,
};
use crate::js_text::has_jsx_attribute;
use crate::transform::jsx_text::{decode_jsx_attribute_text, fits_jsx_attribute_string};

/// Options for the source transformation.
#[derive(Clone, Copy, Debug, Default)]
pub struct TransformOptions<'a> {
    /// Insert a `@sz-todo` comment above elements with unrecognised classes.
    pub inject_todos: bool,
    /// Only normalise legacy sz keys; leave every className untouched.
    pub keys_only: bool,
    /// The migration-resolution map, which answers for a class before the
    /// parser is asked.
    pub custom_map: Option<&'a SzObject>,
    /// What the project's Tailwind answered for classes one of migrate's
    /// tables would otherwise decide.
    pub served: Option<&'a ServedAnswers>,
    /// What the project's Tailwind answered about the `_` of arbitrary values.
    pub underscores: Option<&'a UnderscoreAnswers>,
    /// The project's Tailwind prefix, read off the front of each class.
    pub prefix: Option<&'a str>,
}

/// What the transformation did to one file.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TransformResult {
    /// The migrated source.
    pub code: String,
    /// Whether anything was written.
    pub changed: bool,
    /// Why something was left alone, each prefixed with the file path.
    pub warnings: Vec<String>,
    /// The counts.
    pub stats: TransformStats,
    /// Composition helpers imported but no longer called after migration.
    pub potentially_unused_imports: Vec<String>,
}

/// The counts of one transformation.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TransformStats {
    /// className attributes rewritten.
    pub class_names_transformed: u32,
    /// className attributes left alone.
    pub class_names_skipped: u32,
    /// className kept on capitalised components, which do not take sz.
    pub class_names_skipped_component: u32,
    /// Classes the parser did not know.
    pub classes_unrecognized: Vec<String>,
    /// Legacy sz keys rewritten; absent when the file was never parsed.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sz_keys_normalized: Option<u32>,
    /// Classes one of migrate's tables decided because the project's
    /// Tailwind had not been asked about them, with the table's verdict.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub table_verdicts: Vec<TableVerdict>,
    /// Arbitrary values with a bare `_` no answer covered, written with each
    /// such `_` as a space.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub underscore_questions: Vec<UnderscoreQuestion>,
}

/// One edit: the bytes `start..end` replaced by `text`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Replacement {
    pub(crate) start: usize,
    pub(crate) end: usize,
    pub(crate) text: String,
}

/// Migrate a JSX/TSX source, replacing `className` with `sz`.
///
/// With a resolution map, the `@sz-todo` comments of an earlier run go first,
/// and come back for the classes the map leaves undecided. A file that cannot
/// be read is left as it is, comments included.
#[must_use]
pub fn transform_source(
    source: &str,
    file_path: &str,
    options: &TransformOptions<'_>,
) -> TransformResult {
    let bare = (options.custom_map.is_some() && !options.keys_only)
        .then(|| without_earlier_todos(source))
        .flatten();
    let Some(bare) = bare else {
        return transform_as_written(source, file_path, options);
    };
    let mut result = transform_as_written(&bare, file_path, options);
    result.changed = result.code != source;
    result
}

/// The source without the `@sz-todo` comments of an earlier run, or `None`
/// when there is none to take out or the file cannot be read.
fn without_earlier_todos(source: &str) -> Option<String> {
    if !source.contains("@sz-todo:") || nesting_past_limit(source).is_some() {
        return None;
    }
    let allocator = Allocator::default();
    let parsed = parse(&allocator, source);
    let bare = if parse_error(&parsed).is_none() {
        without_todo_comments(source, &parsed.program.comments)
    } else {
        without_margin_todo_lines(source)
    };
    bare.filter(|bare| parse_error(&parse(&Allocator::default(), bare)).is_none())
}

/// Parse a file the way every file is parsed, as TSX.
fn parse<'a>(allocator: &'a Allocator, source: &'a str) -> ParserReturn<'a> {
    Parser::new(allocator, source, SourceType::tsx())
        .with_options(ParseOptions {
            preserve_parens: false,
            ..ParseOptions::default()
        })
        .parse()
}

/// Why a file did not parse, or `None` when it did.
///
/// oxc folds warnings into `diagnostics`; only error-severity entries are
/// parse failures, which is what the removed TypeScript migrate's Babel parse
/// threw on.
fn parse_error(parsed: &ParserReturn<'_>) -> Option<String> {
    let first_error = parsed.diagnostics.errors().next();
    (parsed.fatal_error || first_error.is_some())
        .then(|| first_error.map_or(String::new(), |error| error.message.to_string()))
}

/// Migrate a source as it is written.
fn transform_as_written(
    source: &str,
    file_path: &str,
    options: &TransformOptions<'_>,
) -> TransformResult {
    if let Some(unchanged) = fast_path_result(source, options.keys_only) {
        return unchanged;
    }
    // Nested past the transform's limit, the parser would overflow the stack
    // and kill the process, so the file is left as it is.
    if let Some(depth) = nesting_past_limit(source) {
        let mut result = unchanged_result(source);
        result.warnings.push(format!(
            "Nesting too deep in {file_path}: {depth} levels, past the limit of {MAX_SOURCE_NESTING_DEPTH}; the file is left unchanged."
        ));
        return result;
    }

    let allocator = Allocator::default();
    let parsed = parse(&allocator, source);
    if let Some(message) = parse_error(&parsed) {
        let mut result = unchanged_result(source);
        result
            .warnings
            .push(format!("Parse error in {file_path}: {message}"));
        return result;
    }

    let asked = TableVerdicts::default();
    let asked_underscores = UnderscoreQuestions::default();
    let mut visitor = Migration {
        source,
        file_path,
        options,
        lookup: Lookup {
            custom_map: options.custom_map,
            judge: Judge::new(options.served, Some(&asked))
                .with_underscores(options.underscores, Some(&asked_underscores)),
            prefix: options.prefix,
            ..Lookup::default()
        },
        replacements: Vec::new(),
        warnings: Vec::new(),
        classes_unrecognized: Vec::new(),
        stats: TransformStats::default(),
        clsx_import_names: Vec::new(),
        clsx_used_outside_class_name: false,
        has_cva_import: false,
        class_name_depth: 0,
        elements: Vec::new(),
        child_start: None,
    };
    visitor.visit_program(&parsed.program);

    if visitor.has_cva_import {
        visitor.warnings.push(format!(
            "[{file_path}] File uses cva() — consider migrating to szv() from @csszyx/runtime for type-safe variant-based styling."
        ));
    }

    let eol = detect_line_ending(source);
    let mut output = source.to_string();
    let mut sorted = visitor.replacements.clone();
    // At one offset the replaced range goes first, or it would take in what an
    // insertion put there. Stable, so two insertions land in the order they
    // were made.
    sorted.sort_by_key(|edit| (std::cmp::Reverse(edit.start), edit.start == edit.end));
    for replacement in &sorted {
        let text = with_line_ending(&replacement.text, eol);
        output.replace_range(replacement.start..replacement.end, &text);
    }

    let mut potentially_unused_imports = Vec::new();
    if !visitor.clsx_import_names.is_empty()
        && !visitor.clsx_used_outside_class_name
        && !visitor.replacements.is_empty()
    {
        for name in &visitor.clsx_import_names {
            if !is_called(&output, name) {
                potentially_unused_imports.push(name.clone());
            }
        }
    }

    let changed = !visitor.replacements.is_empty();
    let mut stats = visitor.stats;
    stats.classes_unrecognized = visitor.classes_unrecognized;
    stats.sz_keys_normalized = Some(stats.sz_keys_normalized.unwrap_or(0));
    let warnings = visitor.warnings;
    stats.table_verdicts = asked.into_sorted();
    stats.underscore_questions = asked_underscores.into_sorted();
    TransformResult {
        code: output,
        changed,
        warnings,
        stats,
        potentially_unused_imports,
    }
}

/// The unchanged result a file that holds nothing to migrate gets without
/// being parsed.
fn unchanged_result(source: &str) -> TransformResult {
    TransformResult {
        code: source.to_string(),
        changed: false,
        warnings: Vec::new(),
        stats: TransformStats::default(),
        potentially_unused_imports: Vec::new(),
    }
}

/// A file with no `className`, `sz` attribute or `cva` in it cannot need
/// anything, so it is not parsed. In keys-only mode only `sz` matters.
fn fast_path_result(source: &str, keys_only: bool) -> Option<TransformResult> {
    let has_sz = has_jsx_attribute(source, "sz");
    if (keys_only && !has_sz)
        || (!has_sz && !source.contains("className") && !source.contains("cva"))
    {
        return Some(unchanged_result(source));
    }
    None
}

/// `\b{name}\s*\(`: whether the helper is still called anywhere in the
/// migrated output.
fn is_called(output: &str, name: &str) -> bool {
    let name_is_word = name.chars().next().is_some_and(is_word_char);
    let mut from = 0;
    while let Some(found) = output[from..].find(name) {
        let start = from + found;
        let before_is_word = output[..start]
            .chars()
            .next_back()
            .is_some_and(is_word_char);
        // `\b` holds where word and non-word meet.
        if before_is_word != name_is_word {
            let rest = output[start + name.len()..].trim_start_matches(is_js_whitespace);
            if rest.starts_with('(') {
                return true;
            }
        }
        from = start + 1;
    }
    false
}

const fn is_word_char(character: char) -> bool {
    character.is_ascii_alphanumeric() || character == '_'
}

/// The sz attribute beside a className, as far as merging cares.
enum SiblingSz {
    /// No sz attribute on the element.
    None,
    /// An sz attribute whose value is not a static object literal.
    Dynamic,
    /// A static `sz={{ … }}`.
    Static(StaticSz),
}

/// A static sz object.
#[derive(Clone)]
struct StaticSz {
    start: usize,
    end: usize,
    /// What its top level holds once its legacy keys are renamed.
    properties: Vec<LeftProperty>,
    /// Whether a variant in it may set a font size and no line height.
    size_alone: bool,
}

/// What the walk needs to know about the element an attribute sits on.
struct ElementContext {
    start: usize,
    /// Whether it stands between the children of another element.
    child: bool,
    name: String,
    custom_component: bool,
    sibling_sz: SiblingSz,
}

struct Migration<'s, 'o> {
    source: &'s str,
    file_path: &'s str,
    options: &'o TransformOptions<'o>,
    /// The resolution map and the judge every class conversion consults.
    lookup: Lookup<'o>,
    replacements: Vec<Replacement>,
    warnings: Vec<String>,
    classes_unrecognized: Vec<String>,
    stats: TransformStats,
    /// Composition helpers imported, in import order.
    clsx_import_names: Vec<String>,
    clsx_used_outside_class_name: bool,
    has_cva_import: bool,
    /// How many className attributes the walk is currently inside.
    class_name_depth: u32,
    elements: Vec<ElementContext>,
    /// Where the child element visited last starts.
    child_start: Option<u32>,
}

/// The packages whose default and named imports are composition helpers.
const CLSX_PACKAGES: &[&str] = &["clsx", "clsx/lite", "classnames", "tailwind-merge"];
/// The packages whose import means the file builds variants with cva.
const CVA_PACKAGES: &[&str] = &["cva", "class-variance-authority"];

fn imports_from(source: &str, packages: &[&str]) -> bool {
    packages
        .iter()
        .any(|package| source == *package || source.starts_with(&format!("{package}/")))
}

impl<'a> Visit<'a> for Migration<'_, '_> {
    fn visit_import_declaration(&mut self, declaration: &ImportDeclaration<'a>) {
        // A specifier with a lone surrogate names no package csszyx knows.
        let module = declaration.source.value.as_str().unwrap_or_default();
        let is_clsx_package = imports_from(module, CLSX_PACKAGES);
        if imports_from(module, CVA_PACKAGES) {
            self.has_cva_import = true;
        }
        for specifier in declaration.specifiers.iter().flatten() {
            let local = match specifier {
                ImportDeclarationSpecifier::ImportSpecifier(specifier) => &specifier.local.name,
                ImportDeclarationSpecifier::ImportDefaultSpecifier(specifier) => {
                    &specifier.local.name
                }
                ImportDeclarationSpecifier::ImportNamespaceSpecifier(specifier) => {
                    &specifier.local.name
                }
            };
            if (is_clsx_package || is_clsx_like_name(local))
                && !self
                    .clsx_import_names
                    .iter()
                    .any(|name| name == local.as_str())
            {
                self.clsx_import_names.push(local.to_string());
            }
        }
    }

    fn visit_call_expression(&mut self, call: &CallExpression<'a>) {
        if let Expression::Identifier(callee) = &call.callee {
            if self.class_name_depth == 0
                && self
                    .clsx_import_names
                    .iter()
                    .any(|name| name == callee.name.as_str())
            {
                self.clsx_used_outside_class_name = true;
            }
        }
        walk::walk_call_expression(self, call);
    }

    fn visit_jsx_child(&mut self, child: &JSXChild<'a>) {
        if let JSXChild::Element(element) = child {
            self.child_start = Some(element.span.start);
        }
        walk::walk_jsx_child(self, child);
    }

    fn visit_jsx_opening_element(&mut self, element: &JSXOpeningElement<'a>) {
        let child = self.child_start == Some(element.span.start);
        self.elements
            .push(element_context(self.source, element, child));
        walk::walk_jsx_opening_element(self, element);
        self.elements.pop();
    }

    fn visit_jsx_attribute(&mut self, attribute: &JSXAttribute<'a>) {
        self.handle_jsx_attribute(attribute);
        let is_class_name = attribute_name(attribute) == Some("className");
        if is_class_name {
            self.class_name_depth += 1;
        }
        walk::walk_jsx_attribute(self, attribute);
        if is_class_name {
            self.class_name_depth -= 1;
        }
    }
}

/// An attribute's plain name; a namespaced name is never sz or className.
fn attribute_name<'a>(attribute: &'a JSXAttribute<'a>) -> Option<&'a str> {
    match &attribute.name {
        JSXAttributeName::Identifier(identifier) => Some(identifier.name.as_str()),
        JSXAttributeName::NamespacedName(_) => None,
    }
}

const fn span_range(span: oxc_span::Span) -> (usize, usize) {
    (span.start as usize, span.end as usize)
}

/// What the walk needs to know about an element before its attributes.
fn element_context(source: &str, element: &JSXOpeningElement<'_>, child: bool) -> ElementContext {
    let (name, custom_component) = match &element.name {
        JSXElementName::Identifier(identifier) => (
            identifier.name.to_string(),
            identifier
                .name
                .chars()
                .next()
                .is_some_and(char::is_uppercase),
        ),
        JSXElementName::IdentifierReference(identifier) => (
            identifier.name.to_string(),
            identifier
                .name
                .chars()
                .next()
                .is_some_and(char::is_uppercase),
        ),
        JSXElementName::MemberExpression(_) | JSXElementName::ThisExpression(_) => {
            ("element".to_string(), true)
        }
        JSXElementName::NamespacedName(_) => ("element".to_string(), false),
    };
    let mut sibling_sz = SiblingSz::None;
    for item in &element.attributes {
        let JSXAttributeItem::Attribute(attribute) = item else {
            continue;
        };
        if attribute_name(attribute) != Some("sz") {
            continue;
        }
        sibling_sz = match &attribute.value {
            Some(JSXAttributeValue::ExpressionContainer(container)) => {
                match &container.expression {
                    JSXExpression::ObjectExpression(object) => SiblingSz::Static(StaticSz {
                        start: object.span.start as usize,
                        end: object.span.end as usize,
                        properties: properties_left(source, object),
                        size_alone: may_set_a_size_alone(source, object),
                    }),
                    _ => SiblingSz::Dynamic,
                }
            }
            _ => SiblingSz::Dynamic,
        };
        break;
    }
    ElementContext {
        start: element.span.start as usize,
        child,
        name,
        custom_component,
        sibling_sz,
    }
}

impl<'a> Migration<'_, '_> {
    fn handle_jsx_attribute(&mut self, attribute: &JSXAttribute<'a>) {
        let Some(name) = attribute_name(attribute) else {
            return;
        };
        if name == "sz" {
            // A string `sz` has no keys to normalize; neither has `sz={}`,
            // which does not parse.
            let expression = match &attribute.value {
                Some(JSXAttributeValue::ExpressionContainer(container)) => {
                    container.expression.as_expression()
                }
                _ => None,
            };
            if let Some(expression) = expression {
                let count =
                    normalize_sz_expression(self.source, expression, &mut self.replacements);
                self.stats.sz_keys_normalized =
                    Some(self.stats.sz_keys_normalized.unwrap_or(0) + count);
            }
            return;
        }
        if self.options.keys_only || name != "className" {
            return;
        }
        let element = self
            .elements
            .last()
            .expect("an attribute is always inside an opening element");
        if element.custom_component {
            self.stats.class_names_skipped_component += 1;
            return;
        }
        if !matches!(element.sibling_sz, SiblingSz::None) {
            if !self.merge_into_sibling_sz(attribute) {
                self.stats.class_names_skipped += 1;
            }
            return;
        }

        let range = span_range(attribute.span);
        match &attribute.value {
            Some(JSXAttributeValue::StringLiteral(literal)) => {
                // oxc keeps an attribute string as written; JSX decodes it.
                let text = literal.value.as_str().unwrap_or_default();
                self.apply_static_class_migration(&decode_jsx_attribute_text(text), range);
            }
            Some(JSXAttributeValue::ExpressionContainer(container)) => {
                self.migrate_class_expression(&container.expression, range);
            }
            _ => self.stats.class_names_skipped += 1,
        }
    }

    /// A `@sz-todo` comment before the element, when asked for and there is
    /// something to list. One an earlier run left there is not written again.
    ///
    /// Between children JSX takes a comment in braces alone, and everywhere
    /// else braces are an object or a function body. An element that starts
    /// its line gets the comment on a line of its own. Within a line no space
    /// goes beside a comment in braces, since JSX would print it.
    fn inject_todo_comment(&mut self, unrecognized: &[String]) {
        if !self.options.inject_todos || unrecognized.is_empty() {
            return;
        }
        let element = self
            .elements
            .last()
            .expect("an attribute is always inside an opening element");
        let (start, child) = (element.start, element.child);
        // A class may hold the two characters that end a comment.
        let classes = unrecognized.join(", ").replace("*/", "*\\/");
        let mut comment = format!("/* @sz-todo: {classes} */");
        if child {
            comment = format!("{{{comment}}}");
        }
        let before = &self.source[..start];
        if before.trim_end().ends_with(&comment) {
            return;
        }
        let line = before.trim_end_matches([' ', '\t']);
        if line.is_empty() || line.ends_with('\n') {
            comment.push('\n');
            comment.push_str(&before[line.len()..]);
        } else if !child {
            comment.push(' ');
        }
        self.replacements.push(Replacement {
            start,
            end: start,
            text: comment,
        });
    }

    /// List the classes an element keeps for want of a reading, and mark the
    /// element when asked to.
    fn list_unrecognized(&mut self, unrecognized: Vec<String>) {
        self.inject_todo_comment(&unrecognized);
        self.classes_unrecognized.extend(unrecognized);
    }

    /// The classes csszyx does not know in a `className` that stays as written.
    fn unrecognized_in(&self, value: Option<&JSXAttributeValue<'a>>) -> Vec<String> {
        let text = match value {
            Some(JSXAttributeValue::StringLiteral(literal)) => {
                decode_jsx_attribute_text(literal.value.as_str().unwrap_or_default())
            }
            Some(JSXAttributeValue::ExpressionContainer(container)) => {
                let JSXExpression::StringLiteral(literal) = &container.expression else {
                    return self
                        .dynamic_pattern_result(&container.expression)
                        .map_or_else(Vec::new, |result| result.unrecognized);
                };
                literal.value.as_str().unwrap_or_default().into()
            }
            _ => return Vec::new(),
        };
        class_name_to_sz_object_with(text.trim_matches(is_class_space), self.lookup).unrecognized
    }

    fn apply_static_class_migration(&mut self, value: &str, range: (usize, usize)) {
        let class_name = value.trim_matches(is_class_space);
        let converted = class_name_to_sz_object_with(class_name, self.lookup);
        let remaining = converted.class_name.join(" ");
        let as_written =
            converted.sz_object.is_empty() && remaining == tokenize(class_name).join(" ");
        if as_written || !fits_jsx_attribute_string(&remaining) {
            // Static text is no dynamic pattern: every class of it is listed.
            self.stats.class_names_skipped += u32::from(converted.unrecognized.is_empty());
            self.list_unrecognized(converted.unrecognized);
            return;
        }
        if converted.sz_object.is_empty() {
            self.write_class_name(&remaining, range);
        } else {
            let kept = if remaining.is_empty() {
                String::new()
            } else {
                format!("className=\"{remaining}\" ")
            };
            self.replacements.push(Replacement {
                start: range.0,
                end: range.1,
                text: format!("{kept}sz={}", sz_expression(&converted.sz_object)),
            });
        }
        self.stats.class_names_transformed += 1;
        self.list_unrecognized(converted.unrecognized);
    }

    /// Write the classes that stay into a `className` attribute, or take the
    /// attribute out when none do.
    fn write_class_name(&mut self, remaining: &str, (start, end): (usize, usize)) {
        let (start, text) = if remaining.is_empty() {
            // The space before the attribute goes with it, or two attributes
            // end up separated by two.
            let before = &self.source[..start];
            let kept = before.strip_suffix(' ').unwrap_or(before);
            (kept.len(), String::new())
        } else {
            (start, format!("className=\"{remaining}\""))
        };
        self.replacements.push(Replacement { start, end, text });
    }

    fn migrate_class_expression(&mut self, expression: &JSXExpression<'a>, range: (usize, usize)) {
        if let JSXExpression::StringLiteral(literal) = expression {
            if let Some(text) = literal.value.as_str() {
                self.apply_static_class_migration(text, range);
            }
            return;
        }
        let Some(result) = self.dynamic_pattern_result(expression) else {
            self.stats.class_names_skipped += 1;
            return;
        };
        if result.migrated {
            self.replacements.push(Replacement {
                start: range.0,
                end: range.1,
                text: result.replacement,
            });
            self.stats.class_names_transformed += result.converted;
        } else {
            self.stats.class_names_skipped += 1;
            let file_path = self.file_path;
            self.warnings.extend(
                result
                    .warnings
                    .iter()
                    .map(|warning| format!("[{file_path}] {warning}")),
            );
        }
        self.list_unrecognized(result.unrecognized);
    }

    fn dynamic_pattern_result(&self, expression: &JSXExpression<'a>) -> Option<PatternResult> {
        let lookup = self.lookup;
        let source = self.source;
        match expression {
            JSXExpression::TemplateLiteral(template) => {
                Some(handle_template_literal(template, source, lookup))
            }
            JSXExpression::CallExpression(call) => match &call.callee {
                Expression::Identifier(callee) if is_clsx_like_name(&callee.name) => {
                    Some(handle_clsx_call(call, source, lookup))
                }
                _ => None,
            },
            JSXExpression::ConditionalExpression(conditional) => {
                Some(handle_ternary(conditional, source, lookup))
            }
            JSXExpression::LogicalExpression(logical)
                if logical.operator == LogicalOperator::And =>
            {
                Some(handle_logical_and(logical, source, lookup))
            }
            _ => None,
        }
    }

    /// The resolve pass meeting an element an earlier pass migrated: with a
    /// map in play, the classes the map decides join the existing sz object.
    /// See the TypeScript for the full rationale.
    fn merge_into_sibling_sz(&mut self, attribute: &JSXAttribute<'a>) -> bool {
        let element = self
            .elements
            .last()
            .expect("an attribute is always inside an opening element");
        let (Some(_), Some(JSXAttributeValue::StringLiteral(literal)), SiblingSz::Static(sz)) = (
            self.lookup.custom_map,
            &attribute.value,
            &element.sibling_sz,
        ) else {
            let unrecognized = self.unrecognized_in(attribute.value.as_ref());
            self.list_unrecognized(unrecognized);
            return false;
        };
        let sz = sz.clone();
        let element_name = element.name.clone();
        let existing_keys: Vec<String> = sz
            .properties
            .iter()
            .flat_map(|property| property.keys.iter().cloned())
            .collect();
        let range = span_range(attribute.span);

        // JSX reads no escape in an attribute string, so the value is source
        // text and never holds a lone surrogate; it decodes its references.
        let text = decode_jsx_attribute_text(literal.value.as_str().unwrap_or_default());
        let trimmed = text.trim_matches(is_class_space);
        let converted = class_name_to_sz_object_with(
            trimmed,
            Lookup {
                sz_keys: &existing_keys,
                size_alone: sz.size_alone,
                ..self.lookup
            },
        );
        let remaining = converted.class_name.join(" ");
        let class_name_changed = remaining != tokenize(trimmed).join(" ");
        let unrecognized = converted.unrecognized;
        if !fits_jsx_attribute_string(&remaining) {
            self.list_unrecognized(unrecognized);
            return false;
        }

        if converted.sz_object.is_empty() && !class_name_changed {
            self.list_unrecognized(unrecognized);
            return false;
        }
        let clashes: Vec<&String> = converted
            .sz_object
            .keys()
            .filter(|key| existing_keys.contains(key))
            .collect();
        if !clashes.is_empty() {
            let verb = if clashes.len() == 1 { "is" } else { "are" };
            self.warnings.push(format!(
                "[{}] Cannot merge resolved classes into the existing sz prop on <{element_name}>: {} {verb} already set. Resolve by hand.",
                self.file_path,
                clashes.iter().map(|key| key.as_str()).collect::<Vec<_>>().join(", ")
            ));
            self.list_unrecognized(unrecognized);
            return false;
        }

        self.add_keys(&converted.sz_object, &sz);
        // Reaching here at all means the map decided something, and a class it
        // resolved is a class that left `remaining`, so the attribute changed.
        self.write_class_name(&remaining, range);
        self.stats.class_names_transformed += 1;
        self.list_unrecognized(unrecognized);
        true
    }

    /// Write keys into the sz object an element has, each where one pass over
    /// all the element's classes would have put it: a key before the ones it
    /// covers, and any other at the end.
    fn add_keys(&mut self, keys: &SzObject, sz: &StaticSz) {
        if sz.properties.is_empty() {
            if !keys.is_empty() {
                self.replacements.push(Replacement {
                    start: sz.start,
                    end: sz.end,
                    text: sz_object_literal(keys),
                });
            }
            return;
        }
        let written: Vec<&[String]> = sz
            .properties
            .iter()
            .map(|property| property.keys.as_slice())
            .collect();
        let mut groups: BTreeMap<usize, SzObject> = BTreeMap::new();
        for (key, value) in keys.js_ordered() {
            groups
                .entry(position_among(key, &written))
                .or_default()
                .insert(key.clone(), value.clone());
        }
        for (position, group) in groups {
            let text = sz_html_value(&group, false);
            // Keys on lines of their own end in a comma, and the object writes
            // the one that follows them.
            let text = text.strip_suffix(',').unwrap_or(&text);
            let (at, text) = if position == 0 {
                let at = sz.start + 1;
                let rest = &self.source[at..];
                let space = rest.len() - rest.trim_start_matches(is_js_whitespace).len();
                (at, format!("{}{text},", &rest[..space]))
            } else {
                (sz.properties[position - 1].end, format!(", {text}"))
            };
            self.replacements.push(Replacement {
                start: at,
                end: at,
                text,
            });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::stylesheet_order::COVERED_KEYS;
    use super::super::value::SzValue;
    use super::*;

    /// What replaces the attribute holds `sz` alone, so an expression with a
    /// class the object cannot carry stays as written, and names the class.
    #[test]
    fn leaves_an_expression_with_a_class_it_cannot_write() {
        let migrate = |class_name: &str| {
            let source = format!("const A = () => <div className={{{class_name}}} />;");
            let result = transform_source(&source, "A.tsx", &TransformOptions::default());
            (result.changed, result.stats.classes_unrecognized.join(" "))
        };
        for (class_name, named) in [
            ("cn('p-4 my-class', on && 'm-2')", "my-class"),
            (
                "cn('p-4 text-gray-900 text-brand', on && 'm-2')",
                "text-gray-900 text-brand",
            ),
            (
                "cn('p-4 transition transition-all')",
                "transition transition-all",
            ),
            ("cn('p-4', on && 'm-2 my-class')", "my-class"),
            ("`p-4 my-class ${on ? 'm-2' : 'm-4'}`", "my-class"),
            ("`my-class ${on && 'm-2'}`", "my-class"),
            ("`p-4 ${'my-class'} ${on && 'm-2'}`", "my-class"),
            (
                "`text-gray-900 ${'text-brand'}`",
                "text-gray-900 text-brand",
            ),
            ("on ? 'p-4 my-a' : 'm-2 my-b'", "my-a my-b"),
            ("on && 'p-4 my-class'", "my-class"),
            // Each part names its classes, also past the one that stopped it.
            (
                "cn('my-a', on && 'my-b', name, on ? 'm-2' : 'my-c')",
                "my-a my-b my-c",
            ),
            (
                "`my-a ${on && 'my-b'} ${name} ${on ? 'my-c' : 'm-2'}`",
                "my-a my-b my-c",
            ),
            ("on ? name : 'p-4 my-class'", "my-class"),
            ("on ? 'my-class' : name", "my-class"),
            ("`p-4 ${'\\ud800'}`", ""),
            ("`p-4 ${size}`", ""),
            // A piece that touches `${…}` is no class: the page joins the two.
            ("`my-a my-a-${kind} my-b`", "my-a my-b"),
            ("`my-a ${kind}-my-b my-c`", "my-a my-c"),
            ("`my-a-${kind}-my-b`", ""),
            ("`my-a-${on ? 'up' : 'down my-b'} my-c`", "my-c my-b"),
            ("`${on ? 'my-b up' : 'down'}-my-a my-c`", "my-c my-b"),
            ("`my-a-${on && 'up'}`", ""),
            ("`my-a${kind || ' my-b'}`", ""),
            ("`my-a${on && ' my-b'}`", "my-a my-b"),
            ("`my-a-${on ? 'up' : kind}`", ""),
            ("`w-1${on ? '2' : ''}`", ""),
            ("`p-4 w-${on ? 'full' : 'auto'}`", ""),
            // One that starts with a blank leaves the class before it whole.
            ("`my-a${on ? ' my-b' : ''}`", "my-a my-b"),
            ("`my-a\\n${on ? 'my-b' : kind}\\tmy-c`", "my-a my-c my-b"),
            ("`${on ? 'my-b ' : ''}my-a`", "my-a my-b"),
            ("`my-${'a'} ${on && 'm-2'}`", "my-a"),
        ] {
            assert_eq!(
                migrate(class_name),
                (false, named.to_string()),
                "{class_name}"
            );
        }
    }

    /// The reason such an expression stays is the class that has to stay in
    /// className, so the warning names it.
    #[test]
    fn names_the_class_that_keeps_an_expression_as_written() {
        let mut map = SzObject::new();
        map.insert("keepme".to_string(), SzValue::from("sz:keep"));
        let options = TransformOptions {
            custom_map: Some(&map),
            ..TransformOptions::default()
        };
        for (class_name, named, part) in [
            (
                "cn('group group-hover:p-4', on && 'm-2')",
                "group",
                "'group group-hover:p-4'",
            ),
            (
                "on ? 'm-2' : 'group/a group-hover:p-4 peer peer-checked:m-1'",
                "group/a peer",
                "on ? 'm-2' : 'group/a group-hover:p-4 peer peer-checked:m-1'",
            ),
            // The first part that has to stay is the reason, whatever follows.
            (
                "cn('p-4 keepme', on && 'group group-hover:p-4')",
                "keepme",
                "'p-4 keepme'",
            ),
            (
                "`p-4 keepme ${on && 'group group-hover:p-4'}`",
                "keepme",
                "`p-4 keepme ${on && 'group group-hover:p-4'}`",
            ),
            ("on && 'p-4 keepme'", "keepme", "on && 'p-4 keepme'"),
            (
                "`p-4 keepme ${on && 'm-2'}`",
                "keepme",
                "`p-4 keepme ${on && 'm-2'}`",
            ),
            (
                "`p-4 ${on && 'keepme m-2'}`",
                "keepme",
                "on && 'keepme m-2'",
            ),
        ] {
            let source = format!("const A = () => <div className={{{class_name}}} />;");
            let result = transform_source(&source, "A.tsx", &options);
            assert_eq!(result.code, source);
            assert_eq!(result.stats.classes_unrecognized, [] as [&str; 0]);
            assert_eq!(
                result.warnings,
                [format!(
                    "[A.tsx] `{named}` has to stay in className, so the expression is left as written: {part}"
                )]
            );
        }
    }

    /// A marker that stays is in its place, so there is nothing to do.
    #[test]
    fn a_marker_that_stays_in_class_name_gets_no_todo() {
        let options = TransformOptions {
            inject_todos: true,
            ..TransformOptions::default()
        };
        let source =
            "const A = () => <i className=\"group/list flex group-data-open/tabs:h-9\" />;";
        let result = transform_source(source, "A.tsx", &options);
        assert!(
            result
                .code
                .starts_with("const A = () => <i className=\"group/list\" sz={{"),
            "{}",
            result.code
        );
        assert!(result.code.contains("open: { h: 9 }"), "{}", result.code);
    }

    /// The classes that stay keep the order they were written in.
    #[test]
    fn the_classes_that_stay_keep_their_order() {
        let source = "const A = () => <i className=\"foo group m-1 group-hover:p-4 bar\" />;";
        let result = transform_source(source, "A.tsx", &TransformOptions::default());
        assert!(
            result.code.contains("className=\"foo group bar\" sz="),
            "{}",
            result.code
        );
    }

    /// The parser drops the author's parentheses, and each place a condition
    /// goes to needs its own.
    #[test]
    fn a_condition_keeps_its_meaning() {
        for (class_name, sz) in [
            ("a || b ? 'p-4' : ''", "(a || b) && { p: 4 }"),
            ("a && b ? 'p-4' : ''", "a && b && { p: 4 }"),
            ("(a ? b : c) && 'p-4'", "(a ? b : c) && { p: 4 }"),
            ("(a = b) ? 'p-4' : 'p-2'", "(a = b) ? { p: 4 } : { p: 2 }"),
            ("a || b ? 'p-4' : 'p-2'", "a || b ? { p: 4 } : { p: 2 }"),
            ("a===b ? '' : 'p-4'", "!(a===b) && { p: 4 }"),
            ("a ? '' : 'p-4'", "!a && { p: 4 }"),
        ] {
            let source = format!("const A = () => <div className={{{class_name}}} />;");
            let result = transform_source(&source, "A.tsx", &TransformOptions::default());
            let expected = format!("const A = () => <div sz={{{sz}}} />;");
            assert_eq!(result.code, expected, "{class_name}");
        }
    }

    /// Between the children of an element JSX takes a comment in braces, and
    /// everywhere else braces would be an object or a function body. On an
    /// element that starts its line the comment gets a line of its own, and no
    /// space beside one within a line, where JSX would print it.
    #[test]
    fn writes_the_todo_where_a_comment_is_allowed() {
        let options = TransformOptions {
            inject_todos: true,
            ..TransformOptions::default()
        };
        for (source, expected) in [
            (
                "const A = () => <i className=\"p-4 card\" />;",
                "const A = () => /* @sz-todo: card */ <i className=\"card\" sz={{ p: 4 }} />;",
            ),
            (
                "const A = () => on && <i className={on && 'p-4 card'} />;",
                "const A = () => on && /* @sz-todo: card */ <i className={on && 'p-4 card'} />;",
            ),
            (
                "const A = () => <p>a <i className=\"card\" /></p>;",
                "const A = () => <p>a {/* @sz-todo: card */}<i className=\"card\" /></p>;",
            ),
            (
                "const A = () => <>{<i className=\"card\" />}</>;",
                "const A = () => <>{/* @sz-todo: card */ <i className=\"card\" />}</>;",
            ),
            (
                "const A = () => <B c=<i className=\"card\" /> />;",
                "const A = () => <B c=/* @sz-todo: card */ <i className=\"card\" /> />;",
            ),
            (
                "const A = () => (\n  <p>\n    <i className=\"card\" />\n  </p>\n);",
                "const A = () => (\n  <p>\n    {/* @sz-todo: card */}\n    <i className=\"card\" />\n  </p>\n);",
            ),
            (
                "const A = () => (\n\t<p className=\"card p-4 p-2\" />\n);",
                "const A = () => (\n\t/* @sz-todo: card, p-4, p-2 */\n\t<p className=\"card p-4 p-2\" />\n);",
            ),
            (
                "<i className=\"card\" />;",
                "/* @sz-todo: card */\n<i className=\"card\" />;",
            ),
            (
                "const A = () => <i className=\"a*/b\" />;",
                "const A = () => /* @sz-todo: a*\\/b */ <i className=\"a*/b\" />;",
            ),
        ] {
            let once = transform_source(source, "A.tsx", &options);
            assert_eq!(once.code, expected);
            let again = transform_source(&once.code, "A.tsx", &options);
            assert_eq!(again.code, expected);
            assert!(!again.changed, "{expected}");
            assert!(!again.warnings.iter().any(|warning| warning.starts_with("Parse error")));
        }
    }

    #[test]
    fn lists_the_classes_of_a_static_class_name_it_leaves() {
        let source = "const A = () => <div className=\"foo p-4 p-2\" />;";
        let result = transform_source(source, "A.tsx", &TransformOptions::default());
        assert_eq!(result.code, source);
        assert_eq!(result.stats.classes_unrecognized, ["foo", "p-4", "p-2"]);
        assert_eq!(result.stats.class_names_skipped, 0);
    }

    /// A class name with nothing to convert and nothing to list is counted.
    #[test]
    fn counts_an_empty_class_name_as_skipped() {
        let source = "const A = () => <div className=\" \" />;";
        let result = transform_source(source, "A.tsx", &TransformOptions::default());
        assert_eq!(result.code, source);
        assert_eq!(result.stats.class_names_skipped, 1);
    }

    #[test]
    fn reads_a_string_in_a_template_as_its_static_text() {
        let source =
            "const A = () => <div className={`p-${'4'} ${'flex'} ${on && 'm-2'} ${'gap-2'}`} />;";
        let result = transform_source(source, "A.tsx", &TransformOptions::default());
        assert!(
            result
                .code
                .contains("sz={[{\n  p: 4,\n  display: 'flex',\n  gap: 2,\n}, on && { m: 2 }]}"),
            "{}",
            result.code
        );
    }

    /// A file nested past the transform's limit is left unchanged without a
    /// parse, so the recursive parser cannot overflow the stack.
    #[test]
    fn leaves_a_file_nested_past_the_limit_unparsed() {
        let options = TransformOptions::default();
        for depth in [65_usize, 20_000] {
            let source = format!(
                "export const d = {}1{};\nexport const A = () => <div className=\"p-4\" />;",
                "[".repeat(depth),
                "]".repeat(depth)
            );
            let result = transform_source(&source, "A.tsx", &options);
            assert!(!result.changed, "depth {depth}");
            assert_eq!(result.code, source);
            assert_eq!(
                result.warnings,
                [format!(
                    "Nesting too deep in A.tsx: {depth} levels, past the limit of 64; the file is left unchanged."
                )]
            );
        }
    }

    /// A string `sz` holds no keys to normalize, and a class string with a
    /// lone surrogate names no class; both leave the file as it was.
    #[test]
    fn leaves_a_string_sz_and_a_lone_surrogate_class_string_alone() {
        let options = TransformOptions::default();
        for jsx in [
            "export const A = () => <div sz=\"p-4\" />;",
            "export const A = () => <div className={\"\\uD800 p-4\"} />;",
        ] {
            let result = transform_source(jsx, "A.tsx", &options);
            assert!(!result.changed, "{jsx:?} became {:?}", result.code);
        }
    }

    #[test]
    fn a_blank_class_string_is_nothing_to_migrate() {
        for (class_name, unrecognized) in [
            ("", vec![]),
            (" \u{00A0} ", vec!["\u{00A0}"]),
            ("mystery", vec!["mystery"]),
        ] {
            let jsx = format!("export const A = () => <div className=\"{class_name}\" />;");
            let result = transform_source(&jsx, "A.tsx", &TransformOptions::default());
            assert!(!result.changed, "{jsx:?} became {:?}", result.code);
            assert_eq!(result.stats.classes_unrecognized, unrecognized, "{jsx:?}");
        }
    }

    /// An element that has an `sz` already keeps its `className` as written,
    /// so each class of it that csszyx does not know is one to decide.
    #[test]
    fn lists_the_classes_an_element_beside_its_sz_keeps() {
        let marked = TransformOptions {
            inject_todos: true,
            ..TransformOptions::default()
        };
        for (attributes, unrecognized) in [
            ("sz={{ p: 4 }} className=\"card m-2\"", vec!["card"]),
            ("sz={{ p: 4 }} className={'card'}", vec!["card"]),
            ("sz={styles} className=\"card\"", vec!["card"]),
            (
                "sz={{ p: 4 }} className={cn('card m-2', on && 'badge')}",
                vec!["card", "badge"],
            ),
            ("sz={{ p: 4 }} className={name}", vec![]),
            ("sz={{ p: 4 }} className", vec![]),
            ("sz={{ p: 4 }} className=\"m-2\"", vec![]),
        ] {
            let source = format!("<i {attributes} />");
            let result = transform_source(&source, "A.tsx", &TransformOptions::default());
            assert_eq!(result.code, source);
            assert!(!result.changed);
            assert_eq!(
                result.stats.classes_unrecognized, unrecognized,
                "{attributes}"
            );
            assert_eq!(result.stats.class_names_skipped, 1);

            let comment = if unrecognized.is_empty() {
                String::new()
            } else {
                format!("/* @sz-todo: {} */\n", unrecognized.join(", "))
            };
            let result = transform_source(&source, "A.tsx", &marked);
            assert_eq!(result.code, format!("{comment}{source}"));
        }
    }

    /// A static `className` is a `class` attribute: a NEL joins two names into
    /// one class that styles nothing, and migrate keeps it so.
    #[test]
    fn keeps_a_class_a_nel_joins_in_a_static_class_name() {
        let options = TransformOptions::default();
        for jsx in [
            "export const A = () => <div className=\"p-4\u{0085}m-2\" />;",
            "export const A = () => <div className=\"\u{0085}p-4\" />;",
        ] {
            let result = transform_source(jsx, "A.tsx", &options);
            assert!(!result.changed, "{jsx:?} became {:?}", result.code);
        }
        let control = transform_source(
            "export const A = () => <div className=\"p-4 m-2\" />;",
            "A.tsx",
            &options,
        );
        assert!(control.changed);
    }

    /// A JSX attribute string decodes its character references, so the
    /// element carries `p-4` and `m-2`: migrate converts what it carries.
    #[test]
    fn reads_a_static_class_name_as_jsx_decodes_it() {
        let options = TransformOptions::default();
        let result = transform_source(
            "export const A = () => <div className=\"p-4&#32;m&#x2d;2\" />;",
            "A.tsx",
            &options,
        );
        assert!(
            result.code.contains("sz={{ p: 4, m: 2 }}"),
            "{:?}",
            result.code
        );
        assert!(!result.code.contains("className"), "{:?}", result.code);
        // A class left in className that no attribute string can spell as
        // it is (`a"b`) leaves the element as written.
        let kept = transform_source(
            "export const A = () => <div className=\"p-4 a&quot;b\" />;",
            "A.tsx",
            &options,
        );
        assert!(!kept.changed, "{:?}", kept.code);
        // A JavaScript string in braces is no attribute string: its `&` stays.
        let braced = transform_source(
            "export const A = () => <div className={\"p-4 a&amp;b\"} />;",
            "A.tsx",
            &options,
        );
        assert!(!braced.changed, "{:?}", braced.code);
        // …and converts with its `&` as written when the rest can stay.
        let plain = transform_source(
            "export const A = () => <div className={\"p-4 a&b\"} />;",
            "A.tsx",
            &options,
        );
        assert!(
            plain.code.contains("className=\"a&b\" sz={{ p: 4 }}"),
            "{:?}",
            plain.code
        );
    }

    /// A class the map removes goes, whether or not another one converts.
    #[test]
    fn removes_a_class_from_an_element_that_converts_nothing() {
        let mut map = SzObject::new();
        map.insert("gone".to_string(), SzValue::from("sz:remove"));
        map.insert("keepme".to_string(), SzValue::from("sz:keep"));
        let options = TransformOptions {
            custom_map: Some(&map),
            ..TransformOptions::default()
        };
        for (source, expected, unrecognized) in [
            (
                "<i className=\"gone other\" />",
                "<i className=\"other\" />",
                vec!["other"],
            ),
            ("<i className=\"gone\" />", "<i />", vec![]),
            (
                "<i sz={{}} className=\"gone other\" />",
                "<i sz={{}} className=\"other\" />",
                vec!["other"],
            ),
            (
                "<i sz={{ p: 4 }} className=\"gone\" />",
                "<i sz={{ p: 4 }} />",
                vec![],
            ),
            (
                "<i id=\"a\" className={'gone'} lang=\"b\" />",
                "<i id=\"a\" lang=\"b\" />",
                vec![],
            ),
        ] {
            let result = transform_source(source, "A.tsx", &options);
            assert_eq!(result.code, expected);
            assert!(result.changed);
            assert_eq!(result.stats.classes_unrecognized, unrecognized);
            assert_eq!(result.stats.class_names_transformed, 1);
            assert_eq!(result.stats.class_names_skipped, 0);
        }
        let kept = "<i className=\"keepme\" />";
        let result = transform_source(kept, "A.tsx", &options);
        assert_eq!(result.code, kept);
        assert!(!result.changed);
        assert_eq!(result.stats.class_names_skipped, 1);
    }

    /// What one pass with a map writes for `<i className=…>`.
    fn resolved(source: &str, entries: &[(&str, &str, f64)]) -> String {
        let mut map = SzObject::new();
        for (class, key, value) in entries {
            let mut object = SzObject::new();
            object.insert((*key).to_string(), SzValue::Number(*value));
            map.insert((*class).to_string(), SzValue::Object(object));
        }
        let options = TransformOptions {
            custom_map: Some(&map),
            ..TransformOptions::default()
        };
        transform_source(source, "A.tsx", &options).code
    }

    /// The classes of an element give one sz object whether the map knew all
    /// of them at once or one of them in a later pass.
    #[test]
    fn a_later_pass_orders_the_keys_as_one_pass_does() {
        let source = "const A = () => <i className=\"one two\" />;";
        for (wide, covered) in COVERED_KEYS {
            for narrow in covered.split(' ') {
                for (first, second) in [(*wide, narrow), (narrow, *wide)] {
                    let (one, two) = (("one", first, 1.0), ("two", second, 2.0));
                    let at_once = resolved(source, &[one, two]);
                    let in_turn = resolved(&resolved(source, &[one]), &[two]);
                    assert_eq!(in_turn, at_once);
                    assert!(
                        at_once.find(&format!("{wide}: ")) < at_once.find(&format!("{narrow}: "))
                    );
                }
            }
        }
    }

    /// A later pass edits the sz object where it is: a renamed key and a new
    /// one may be two edits at one place, a first key takes the line layout of
    /// the one it goes before, and a marker meets the variants of its key.
    #[test]
    fn a_later_pass_writes_into_the_sz_object_as_it_finds_it() {
        let mut map = SzObject::new();
        map.insert("btn".to_string(), SzValue::from("p-2"));
        let options = TransformOptions {
            custom_map: Some(&map),
            ..TransformOptions::default()
        };
        for (source, expected) in [
            (
                "<i sz={{paddingX: 4}} className=\"btn\" />",
                "<i sz={{p: 2,px: 4}} />",
            ),
            (
                "<i sz={{\n    px: 4,\n    m: 1,\n}} className=\"btn\" />",
                "<i sz={{\n    p: 2,\n    px: 4,\n    m: 1,\n}} />",
            ),
            (
                "<i sz={{ group: { hover: { m: 4 } } }} className=\"group btn\" />",
                "<i sz={{ group: { hover: { m: 4 } }, p: 2 }} className=\"group\" />",
            ),
        ] {
            let result = transform_source(source, "A.tsx", &options);
            assert_eq!(result.code, expected);
            assert_eq!(result.warnings, [] as [&str; 0]);
        }
    }

    /// The same reading when a resolve pass merges a className into the sz
    /// prop beside it.
    #[test]
    fn merges_a_class_name_into_a_sibling_sz_as_jsx_decodes_it() {
        let mut map = SzObject::new();
        map.insert("mystery".to_string(), SzValue::from("p-4"));
        let options = TransformOptions {
            custom_map: Some(&map),
            ..TransformOptions::default()
        };
        let merged = transform_source(
            "<div sz={{ m: 1 }} className=\"mys&#116;ery\" />",
            "A.tsx",
            &options,
        );
        assert!(merged.code.contains("p: 4"), "{:?}", merged.code);
        assert!(!merged.code.contains("className"), "{:?}", merged.code);
        let kept = transform_source(
            "<div sz={{ m: 1 }} className=\"mystery a&quot;b\" />",
            "A.tsx",
            &options,
        );
        assert!(!kept.changed, "{:?}", kept.code);
        assert_eq!(kept.stats.class_names_skipped, 1);
        assert_eq!(kept.stats.classes_unrecognized, ["a\"b"]);
    }

    /// JSX allows whitespace around an attribute's `=`, so keys-only mode
    /// reads `sz = {{…}}` like `sz={{…}}`.
    #[test]
    fn keys_only_reads_an_sz_attribute_with_space_around_its_equals_sign() {
        let options = TransformOptions {
            keys_only: true,
            ..TransformOptions::default()
        };
        for jsx in [
            "export const A = () => <div sz = {{ fontWeight: 'bold' }} />;",
            "export const A = () => <div sz\n=\n{{ fontWeight: 'bold' }} />;",
        ] {
            let result = transform_source(jsx, "A.tsx", &options);
            assert!(result.changed, "{jsx:?} was left as it was");
            assert!(result.code.contains("weight:"), "{:?}", result.code);
        }
        assert!(fast_path_result("const isz = 1; a == b;", true).is_some());
        assert!(fast_path_result("if (sz == null) {}", true).is_some());
    }

    /// What a file becomes in one pass.
    fn one_pass(source: &str) -> String {
        transform_source(source, "A.tsx", &TransformOptions::default()).code
    }

    /// `text-sm/6` converts to a `leading` of its own, which would set the line
    /// height of a size another part of the element sets alone.
    #[test]
    fn a_split_size_stays_beside_a_size_alone_in_another_part() {
        for class_name in [
            "cn('text-sm/6', on && 'md:text-lg')",
            "cn(on && 'md:text-lg', 'text-sm/6')",
            "cn('text-sm/6', on ? 'md:text-lg' : 'p-4')",
            "cn('text-sm/6', on && 'text-lg')",
            "`text-sm/6 ${on ? 'md:text-lg' : ''}`",
            "`${on && 'text-sm/6'} md:text-lg`",
        ] {
            let source = format!("const A = () => <b className={{{class_name}}} />;");
            let result = transform_source(&source, "A.tsx", &TransformOptions::default());
            assert!(!result.changed, "{class_name} became {}", result.code);
            assert_eq!(result.stats.classes_unrecognized, ["text-sm/6"]);
        }
        for (class_name, sz) in [
            (
                "cn('text-lg', on && 'text-sm/6')",
                "[{ text: 'lg' }, on && { text: 'sm', leading: 6 }]",
            ),
            (
                "cn('text-lg', on && 'md:text-sm/6')",
                "[{ text: 'lg' }, on && {\n  md: { text: 'sm', leading: 6 },\n}]",
            ),
            (
                "cn('p-4', on ? 'text-sm/6' : 'md:text-lg')",
                "[{ p: 4 }, on ? { text: 'sm', leading: 6 } : {\n  md: { text: 'lg' },\n}]",
            ),
            // The two branches of one part never apply together.
            (
                "cn('p-4', on ? 'text-sm/6' : 'text-lg')",
                "[{ p: 4 }, on ? { text: 'sm', leading: 6 } : { text: 'lg' }]",
            ),
            (
                "cn('text-sm/6', on && 'md:text-lg/7')",
                "[{ text: 'sm', leading: 6 }, on && {\n  md: { text: 'lg', leading: 7 },\n}]",
            ),
        ] {
            let source = format!("const A = () => <b className={{{class_name}}} />;");
            assert_eq!(
                one_pass(&source),
                format!("const A = () => <b sz={{{sz}}} />;")
            );
        }
    }

    /// The pass after the one that kept it sees the size in the sz object.
    #[test]
    fn a_resolve_pass_leaves_the_split_size_an_earlier_one_kept() {
        for sz in [
            "{ md: { text: 'lg' } }",
            "{ p: 4, hover: { md: { text: 'lg' } } }",
            "{ md: { fontSize: 'lg' } }",
            "{ md: on ? { text: 'lg' } : {} }",
            "{ md: on ? {} : { text: 'lg' } }",
            "{ md: on && { text: 'lg' } }",
            "{ md: other || { text: 'lg' } }",
            "{ md: { text: 'lg' } as const }",
            "{ md: on ? ({ text: 'lg' } as Sz) : {} }",
            "{ md: { text: 'lg', leading: on ? 7 : undefined } }",
            "{ md: { text: 'lg', leading: on && 7 } }",
            // What only the run knows may set one.
            "{ md: size }",
            "{ md: { ...size } }",
            "{ tablet: size }",
            "{ ...rest }",
            "{ [key]: { p: 4 } }",
        ] {
            let source = format!("const A = () => <b className=\"text-sm/6\" sz={{{sz}}} />;");
            let code = resolved(&source, &[]);
            assert!(code.contains("className=\"text-sm/6\""), "{code}");
            assert!(!code.contains("leading: 6"), "{code}");
        }
        for sz in [
            "{ md: { text: 'lg', leading: 7 } }",
            "{ md: { text: 'lg', leading: on ? 7 : 8 } }",
            "{ md: { text: 'lg', leading: `${line}` } }",
            "{ md: on && { p: 4 }, hover: undefined, focus: null }",
            "{ md: open && undefined }",
            "{ bg: tone, p: size }",
        ] {
            let source = format!("const A = () => <b className=\"text-sm/6\" sz={{{sz}}} />;");
            let set = sz.strip_suffix(" }").expect("the object closes");
            assert_eq!(
                resolved(&source, &[]),
                format!("const A = () => <b sz={{{set}, text: 'sm', leading: 6 }}}} />;")
            );
        }
    }

    /// The build takes a class out of `className` when an sz class covers it,
    /// and a colour on a logical side has no sz key to move to.
    #[test]
    fn a_key_that_covers_a_logical_side_colour_stays_with_it() {
        for (class_name, left, sz) in [
            (
                "border border-blue-500 border-s-red-500",
                "border-blue-500 border-s-red-500",
                "{ border: true }",
            ),
            (
                "p-4 border-x-blue-500 border-e-red-500",
                "border-x-blue-500 border-e-red-500",
                "{ p: 4 }",
            ),
            (
                "p-4 border-y-blue-500 border-bs-red-500/50",
                "border-y-blue-500 border-bs-red-500/50",
                "{ p: 4 }",
            ),
            (
                "p-4 md:border-blue-500 md:border-be-red-500",
                "md:border-blue-500 md:border-be-red-500",
                "{ p: 4 }",
            ),
            // Another side, and another scope, are not covered.
            (
                "border-y-blue-500 border-s-red-500",
                "border-s-red-500",
                "{ borderYColor: 'blue-500' }",
            ),
            (
                "border-blue-500 md:border-s-red-500",
                "md:border-s-red-500",
                "{ borderColor: 'blue-500' }",
            ),
            // A class that is no border colour covers nothing.
            (
                "card border-y-blue-500",
                "card",
                "{ borderYColor: 'blue-500' }",
            ),
        ] {
            assert_eq!(
                one_pass(&format!(
                    "const A = () => <b className=\"{class_name}\" />;"
                )),
                format!("const A = () => <b className=\"{left}\" sz={{{sz}}} />;")
            );
        }
    }

    /// Only a comment migrate wrote goes, and it is one by where it stands:
    /// right before an element.
    #[test]
    fn a_resolve_pass_takes_out_its_own_comments_alone() {
        let element = "<b className=\"card\" />";
        for kept in [
            "const s = 'write /* @sz-todo: card */ <b>';\n",
            "const s = `/* @sz-todo: card */ <b>`;\n",
            "/* @sz-todo: ask about the spacing here */\nconst s = 1;\n",
            "// @sz-todo: card\n",
            "/* @sz-todo: */\n",
            "/* see @sz-todo: card */\n",
            "/* @sz-todo: card\u{2028} */\n",
        ] {
            let source = format!("{kept}const A = () => {element};");
            assert_eq!(resolved(&source, &[("card", "m", 1.0)]), {
                format!("{kept}const A = () => <b sz={{{{ m: 1 }}}} />;")
            });
        }
        for (marked, bare) in [
            ("/* @sz-todo: card */ <b />", "<b />"),
            // Migrate names a class, on one line: these are not its own.
            ("/* @sz-todo: */ <b />", "/* @sz-todo: */ <b />"),
            (
                "/* @sz-todo: card\n and more */ <b />",
                "/* @sz-todo: card\n and more */ <b />",
            ),
            // A brace on one side only belongs to the expression.
            ("<p>{/* @sz-todo: card */ <b />}</p>", "<p>{<b />}</p>"),
            ("x = /* @sz-todo: card */\n<b />", "x = \n<b />"),
            ("/* @sz-todo: a */ /* @sz-todo: b */ <b />", "<b />"),
            // A formatter put the element on the next line: the space stays.
            (
                "<p>\n  then open {/* @sz-todo: card */}\n  <b />\n</p>",
                "<p>\n  then open <b />\n</p>",
            ),
            (
                "<p>\n  open {/* @sz-todo: a */}\n  {/* @sz-todo: b */}\n  <b />\n</p>",
                "<p>\n  open <b />\n</p>",
            ),
            (
                "<p>\n  open {/* @sz-todo: card */} \n  <b />\n</p>",
                "<p>\n  open <b />\n</p>",
            ),
            // The break before the comment would take the space after it.
            (
                "<p>\n  open\n  {/* @sz-todo: card */} <b />\n</p>",
                "<p>\n  open <b />\n</p>",
            ),
            (
                "<p>\n  open{/* @sz-todo: card */}\n  <b />\n</p>",
                "<p>\n  open\n  <b />\n</p>",
            ),
            // No break on either side: each space is text of its own.
            (
                "<p>\n  open {/* @sz-todo: card */} <b />\n</p>",
                "<p>\n  open  <b />\n</p>",
            ),
            (
                "<p>\n  {/* @sz-todo: card */}<b />\n</p>",
                "<p>\n  <b />\n</p>",
            ),
            // Only these blanks fold: an ideographic space is text.
            (
                "<p>\n  open {/* @sz-todo: card */}\n\u{3000}<b />\n</p>",
                "<p>\n  open \u{3000}<b />\n</p>",
            ),
            (
                "<p>\n  {/* @sz-todo: card */}\n  {/* a note */}\n  <b />\n</p>",
                "<p>\n  {/* a note */}\n  <b />\n</p>",
            ),
            (
                "(\n  /* @sz-todo: card */\n  // a note\n  <b />\n)",
                "(\n  // a note\n  <b />\n)",
            ),
            ("<p>{/* @sz-todo: card */}<b /></p>", "<p><b /></p>"),
            (
                "<p>{/* @sz-todo: a */}{/* @sz-todo: b */}<b /></p>",
                "<p><b /></p>",
            ),
            (
                "<p>\n  {/* @sz-todo: card */}\n  <b />\n</p>",
                "<p>\n  <b />\n</p>",
            ),
            (
                "<p>\r\n  {/* @sz-todo: card */}\r\n  <b />\r\n</p>",
                "<p>\r\n  <b />\r\n</p>",
            ),
        ] {
            let source = format!("const a = {marked};\nconst A = () => {element};");
            assert_eq!(
                resolved(&source, &[("card", "m", 1.0)]),
                format!("const a = {bare};\nconst A = () => <b sz={{{{ m: 1 }}}} />;")
            );
        }
    }

    /// A pass that decides nothing in a file leaves its comments: one that only
    /// renames keys, and one that cannot read the file.
    #[test]
    fn a_pass_that_cannot_decide_keeps_the_comments() {
        let map = SzObject::default();
        for (source, keys_only) in [
            (
                "const A = () => <p>{/* @sz-todo: card */}<b className=\"card\" sz={{ p: 4 }} /></p>;".to_string(),
                true,
            ),
            (
                "const A = () => <p>{/* @sz-todo: card */}<b className=\"card\" /></p".to_string(),
                false,
            ),
            // Braces that are no JSX: the file needs them.
            (
                "function a() {/* @sz-todo: card */}\n<b className=\"card\" />;".to_string(),
                false,
            ),
            (
                format!(
                    "const A = () => <p>{{/* @sz-todo: card */}}<b className=\"card\" />{}{}</p>;",
                    "{".to_string() + &"[".repeat(MAX_SOURCE_NESTING_DEPTH),
                    "]".repeat(MAX_SOURCE_NESTING_DEPTH) + "}"
                ),
                false,
            ),
        ] {
            let result = transform_source(
                &source,
                "A.tsx",
                &TransformOptions {
                    custom_map: Some(&map),
                    keys_only,
                    ..TransformOptions::default()
                },
            );
            assert!(!result.changed);
            assert_eq!(result.code, source);
        }
    }

    /// The project's prefix reaches the reading of each class.
    #[test]
    fn reads_the_prefix_of_the_project() {
        let result = transform_source(
            "const A = () => <b className=\"tw:p-4 m-2\" />;",
            "A.tsx",
            &TransformOptions {
                prefix: Some("tw"),
                ..TransformOptions::default()
            },
        );
        assert_eq!(
            result.code,
            "const A = () => <b className=\"m-2\" sz={{ p: 4 }} />;"
        );
    }

    /// A comment taken out and written back is no change.
    #[test]
    fn a_resolve_pass_reports_a_change_when_the_file_differs() {
        let map = SzObject::default();
        for (class_name, changed) in [(" className=\"card\"", false), ("", true)] {
            let source = format!(
                "const A = () => /* @sz-todo: card */ <i{class_name} sz={{{{ p: 4 }}}} />;"
            );
            let result = transform_source(
                &source,
                "A.tsx",
                &TransformOptions {
                    custom_map: Some(&map),
                    inject_todos: true,
                    ..TransformOptions::default()
                },
            );
            assert_eq!(result.changed, changed, "{}", result.code);
            assert_eq!(result.code == source, !changed);
        }
    }

    /// Versions before this one wrote the braces everywhere, and before most
    /// elements that are no child of another the file does not parse with them.
    #[test]
    fn a_resolve_pass_reads_a_file_an_earlier_version_marked() {
        for (source, expected) in [
            (
                "  /* @sz-todo: card */\n<b className=\"card\" />;",
                "<b sz={{ m: 1 }} />;",
            ),
            (
                "const A = () => \n{/* @sz-todo: card */}\n<b className=\"card\" />;",
                "const A = () => \n<b sz={{ m: 1 }} />;",
            ),
            (
                "const A = () => (\n{/* @sz-todo: card */}\n<b className=\"card\" />\n);",
                "const A = () => (\n<b sz={{ m: 1 }} />\n);",
            ),
        ] {
            assert_eq!(resolved(source, &[("card", "m", 1.0)]), expected);
        }
    }
}
