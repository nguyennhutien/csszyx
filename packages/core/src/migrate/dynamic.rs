//! Dynamic className expressions: `clsx(...)` calls, ternaries, `&&` and
//! template literals.
//!
//! Each handler returns what to write in place of the attribute, or says why
//! it could not. The policy is all or nothing: if any part of an expression
//! cannot be migrated in full, the whole expression is left as it was and a
//! warning says which part, so a half-migrated expression can never change
//! what renders. A class with no sz form is such a part: what replaces the
//! attribute holds `sz` alone, so nothing else would carry the class.

use oxc_ast::ast::{
    Argument, CallExpression, ConditionalExpression, Expression, LogicalExpression,
    LogicalOperator, TemplateLiteral,
};
use oxc_span::GetSpan;

use super::sz_codegen::sz_object_literal;
use super::value::is_class_space;
use super::variant_parser::{class_name_to_sz_object_with, Lookup};

/// Function names read as className composition helpers.
pub const CLSX_LIKE_NAMES: &[&str] = &["clsx", "cn", "cx", "twMerge", "classNames", "classnames"];

/// Whether a callee name is one of the recognised composition helpers.
#[must_use]
pub fn is_clsx_like_name(name: &str) -> bool {
    CLSX_LIKE_NAMES.contains(&name)
}

/// What a dynamic handler decided.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct PatternResult {
    /// The attribute text to write, empty when not migrated.
    pub replacement: String,
    /// Classes the class parser did not know.
    pub unrecognized: Vec<String>,
    /// Why the expression was left alone.
    pub warnings: Vec<String>,
    /// How many className expressions were converted.
    pub converted: u32,
    /// Whether the attribute is rewritten.
    pub migrated: bool,
}

/// The classes of an expression that its sz object cannot carry.
#[derive(Default)]
struct Uncarried {
    /// Classes the class parser did not know.
    unrecognized: Vec<String>,
    /// Classes that have to stay in className: one a custom map keeps, and a
    /// `group` or `peer` marker beside the variants of its key.
    kept: Vec<String>,
}

impl Uncarried {
    /// The expression as it was, with no reason to give.
    fn skip(self) -> PatternResult {
        PatternResult {
            unrecognized: self.unrecognized,
            ..PatternResult::default()
        }
    }

    /// The expression as it was. A class that has to stay in className is the
    /// reason when `part` holds one, and `warning` is otherwise.
    fn skip_with(self, warning: String, part: &str) -> PatternResult {
        let warning = if self.kept.is_empty() {
            warning
        } else {
            format!(
                "`{}` has to stay in className, so the expression is left as written: {part}",
                self.kept.join(" ")
            )
        };
        PatternResult {
            warnings: vec![warning],
            ..self.skip()
        }
    }
}

const fn migrated(replacement: String, converted: u32) -> PatternResult {
    PatternResult {
        replacement,
        unrecognized: Vec::new(),
        warnings: Vec::new(),
        converted,
        migrated: true,
    }
}

/// The source text of a node.
fn slice(source: &str, span: oxc_span::Span) -> &str {
    &source[span.start as usize..span.end as usize]
}

/// `className={clsx('px-4', isActive && 'bg-blue-500')}` becomes
/// `sz={[...]}`; one plain argument becomes a plain object.
pub fn handle_clsx_call(
    call: &CallExpression<'_>,
    source: &str,
    lookup: Lookup<'_>,
) -> PatternResult {
    let mut uncarried = Uncarried::default();
    let mut elements = Vec::new();
    let mut converted = 0;

    for argument in &call.arguments {
        let Some(expression) = convert_clsx_argument(argument, source, lookup, &mut uncarried)
        else {
            return uncarried.skip_with(
                cannot_migrate_clsx_argument(argument, source),
                slice(source, argument.span()),
            );
        };
        elements.push(expression);
        converted += 1;
    }

    if elements.is_empty() {
        return uncarried.skip();
    }
    if elements.len() == 1 && !elements[0].contains("&&") && !elements[0].contains('?') {
        return migrated(format!("sz={{{}}}", elements[0]), converted);
    }
    migrated(format!("sz={{[{}]}}", elements.join(", ")), converted)
}

fn convert_clsx_argument(
    argument: &Argument<'_>,
    source: &str,
    lookup: Lookup<'_>,
    uncarried: &mut Uncarried,
) -> Option<String> {
    match argument {
        Argument::StringLiteral(literal) => {
            migrate_string(literal.value.as_str()?, lookup, uncarried)
        }
        Argument::LogicalExpression(logical) if logical.operator == LogicalOperator::And => {
            logical_and_inner(logical, source, lookup, uncarried)
        }
        Argument::ConditionalExpression(conditional) => {
            ternary_inner(conditional, source, lookup, uncarried)
        }
        _ => None,
    }
}

fn cannot_migrate_clsx_argument(argument: &Argument<'_>, source: &str) -> String {
    let text = slice(source, argument.span());
    match argument {
        Argument::SpreadElement(_) => format!("Cannot migrate spread argument: {text}"),
        Argument::LogicalExpression(_) => format!("Cannot migrate logical expression: {text}"),
        Argument::ConditionalExpression(_) => format!("Cannot migrate ternary: {text}"),
        _ => format!("Cannot migrate argument: {text}"),
    }
}

/// `className={cond ? 'a' : 'b'}` becomes `sz={cond ? {...} : {...}}`;
/// both branches must be string literals.
pub fn handle_ternary(
    conditional: &ConditionalExpression<'_>,
    source: &str,
    lookup: Lookup<'_>,
) -> PatternResult {
    let mut uncarried = Uncarried::default();
    let Some(expression) = ternary_inner(conditional, source, lookup, &mut uncarried) else {
        return uncarried.skip_with(
            "Ternary branches must be string literals".to_string(),
            slice(source, conditional.span),
        );
    };
    migrated(format!("sz={{{expression}}}"), 1)
}

/// `className={cond && 'a'}` becomes `sz={cond && {...}}`; the right side
/// must be a string literal.
pub fn handle_logical_and(
    logical: &LogicalExpression<'_>,
    source: &str,
    lookup: Lookup<'_>,
) -> PatternResult {
    let mut uncarried = Uncarried::default();
    let Some(expression) = logical_and_inner(logical, source, lookup, &mut uncarried) else {
        return uncarried.skip_with(
            "Right side of && must be a string literal".to_string(),
            slice(source, logical.span),
        );
    };
    migrated(format!("sz={{{expression}}}"), 1)
}

/// The static text of a template literal as one object, each expression
/// migrated on its own; any part that cannot be stops the whole literal.
///
/// A string literal in `${…}` is static text too, in its place, so two classes
/// that read as one key meet as they do in a plain className.
pub fn handle_template_literal(
    template: &TemplateLiteral<'_>,
    source: &str,
    lookup: Lookup<'_>,
) -> PatternResult {
    let mut uncarried = Uncarried::default();
    let mut static_text = String::new();
    let mut expressions = template.expressions.iter();
    let mut dynamic_expressions = Vec::new();
    let mut converted = 0;

    for quasi in &template.quasis {
        // An untagged template has no invalid escapes, so every quasi cooks. A
        // quasi with a lone surrogate has no class text, so the literal stays.
        let Some(text) = quasi
            .value
            .cooked
            .map_or(Some(quasi.value.raw.as_str()), oxc_str::JSStr::as_str)
        else {
            return uncarried.skip();
        };
        static_text.push_str(text);
        static_text.push(' ');
        match expressions.next() {
            Some(Expression::StringLiteral(literal)) => {
                let Some(text) = literal.value.as_str() else {
                    return uncarried.skip();
                };
                static_text.push_str(text);
                static_text.push(' ');
                converted += 1;
            }
            Some(expression) => dynamic_expressions.push(expression),
            None => {}
        }
    }

    let mut parts = Vec::new();
    let words = static_text.trim_matches(is_class_space);
    let has_base = !words.is_empty();
    if has_base {
        let Some(base) = migrate_string(words, lookup, &mut uncarried) else {
            let text = slice(source, template.span);
            return uncarried.skip_with(format!("Cannot migrate template text: {text}"), text);
        };
        parts.push(base);
        converted += 1;
    }
    for expression in dynamic_expressions {
        let migrated = match expression {
            Expression::ConditionalExpression(conditional) => {
                ternary_inner(conditional, source, lookup, &mut uncarried)
            }
            Expression::LogicalExpression(logical) if logical.operator == LogicalOperator::And => {
                logical_and_inner(logical, source, lookup, &mut uncarried)
            }
            _ => None,
        };
        let Some(element) = migrated else {
            let kind = match expression {
                Expression::ConditionalExpression(_) => "template ternary",
                Expression::LogicalExpression(_) => "template logical expr",
                _ => "template expression",
            };
            let text = slice(source, expression.span());
            return uncarried.skip_with(format!("Cannot migrate {kind}: {text}"), text);
        };
        parts.push(element);
        converted += 1;
    }

    match parts.as_slice() {
        [] => uncarried.skip(),
        [only] if has_base => migrated(format!("sz={{{only}}}"), converted),
        _ => migrated(format!("sz={{[{}]}}", parts.join(", ")), converted),
    }
}

/// `cond ? {…} : {…}`, or `cond && {…}` / `!cond && {…}` when one branch is
/// empty. A branch with an unrecognised class, or one that is not a string,
/// cannot be migrated.
fn ternary_inner(
    conditional: &ConditionalExpression<'_>,
    source: &str,
    lookup: Lookup<'_>,
    uncarried: &mut Uncarried,
) -> Option<String> {
    let (Expression::StringLiteral(consequent), Expression::StringLiteral(alternate)) =
        (&conditional.consequent, &conditional.alternate)
    else {
        return None;
    };
    let test = &conditional.test;
    let consequent = consequent.value.as_str()?.trim_matches(is_class_space);
    let alternate = alternate.value.as_str()?.trim_matches(is_class_space);

    if alternate.is_empty() {
        let object = migrate_string(consequent, lookup, uncarried)?;
        return Some(format!("{} && {object}", operand_of_and(test, source)));
    }
    if consequent.is_empty() {
        let object = migrate_string(alternate, lookup, uncarried)?;
        return Some(format!("!{} && {object}", operand_of_not(test, source)));
    }

    // Both, before either answers: each reports the classes it cannot write.
    let consequent = migrate_string(consequent, lookup, uncarried);
    let alternate = migrate_string(alternate, lookup, uncarried);
    Some(format!(
        "{} ? {} : {}",
        parenthesized_if(binds_looser_than_or(test), test, source),
        consequent?,
        alternate?
    ))
}

/// `cond && {…}`; the right side must be a string every class of which is
/// recognised.
fn logical_and_inner(
    logical: &LogicalExpression<'_>,
    source: &str,
    lookup: Lookup<'_>,
    uncarried: &mut Uncarried,
) -> Option<String> {
    let Expression::StringLiteral(right) = &logical.right else {
        return None;
    };
    let object = migrate_string(right.value.as_str()?, lookup, uncarried)?;
    Some(format!(
        "{} && {object}",
        operand_of_and(&logical.left, source)
    ))
}

/// A class string as an object literal, or `None` when it is empty or holds a
/// class the object cannot carry, which is added to `uncarried`.
fn migrate_string(
    class_name: &str,
    lookup: Lookup<'_>,
    uncarried: &mut Uncarried,
) -> Option<String> {
    let converted = class_name_to_sz_object_with(class_name.trim_matches(is_class_space), lookup);
    uncarried.unrecognized.extend(converted.unrecognized);
    uncarried.kept.extend(converted.keep_in_class_name);
    (converted.class_name.is_empty() && !converted.sz_object.is_empty())
        .then(|| sz_object_literal(&converted.sz_object))
}

/// The source text of a condition, in parentheses when `wrap` says so. The
/// parser drops the author's own, so the text never carries them.
fn parenthesized_if(wrap: bool, condition: &Expression<'_>, source: &str) -> String {
    let text = slice(source, condition.span());
    if wrap {
        return format!("({text})");
    }
    text.to_string()
}

/// Whether an expression binds looser than `||`, so that it is no condition of
/// a ternary without parentheses.
const fn binds_looser_than_or(expression: &Expression<'_>) -> bool {
    matches!(
        expression,
        Expression::ConditionalExpression(_)
            | Expression::AssignmentExpression(_)
            | Expression::SequenceExpression(_)
            | Expression::ArrowFunctionExpression(_)
            | Expression::YieldExpression(_)
    )
}

/// A condition as the left side of `&&`: without parentheses the `&&` takes
/// only the last operand of `a || b`.
fn operand_of_and(condition: &Expression<'_>, source: &str) -> String {
    let looser = binds_looser_than_or(condition)
        || matches!(condition, Expression::LogicalExpression(logical)
            if logical.operator != LogicalOperator::And);
    parenthesized_if(looser, condition, source)
}

/// A condition as the operand of `!`, which would take only the first operand
/// of a compound one. `await x` and a cast are compound too.
fn operand_of_not(condition: &Expression<'_>, source: &str) -> String {
    let compound = binds_looser_than_or(condition)
        || matches!(
            condition,
            Expression::LogicalExpression(_) | Expression::BinaryExpression(_)
        )
        || slice(source, condition.span()).contains(' ');
    parenthesized_if(compound, condition, source)
}
