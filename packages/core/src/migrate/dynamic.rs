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
use super::variant_parser::{class_name_to_sz_object_with, sizes_meet, Lookup};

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
    /// Why the expression stays, asked at the first part that cannot be
    /// written: a class that has to stay in className when `part` holds one,
    /// and `otherwise` when it holds none.
    fn reason(&self, otherwise: String, part: &str) -> String {
        if self.kept.is_empty() {
            return otherwise;
        }
        format!(
            "`{}` has to stay in className, so the expression is left as written: {part}",
            self.kept.join(" ")
        )
    }

    /// The expression as it was, and the reason when there is one to give.
    fn skip(self, reason: Option<String>) -> PatternResult {
        PatternResult {
            unrecognized: self.unrecognized,
            warnings: reason.into_iter().collect(),
            ..PatternResult::default()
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
    let lookup = Lookup {
        size_alone: sizes_meet(&argument_lists(&call.arguments), lookup),
        ..lookup
    };
    let mut uncarried = Uncarried::default();
    let mut reason = None;
    let mut elements = Vec::new();
    let mut converted = 0;

    // Every argument is read, also past one that cannot be written: each
    // class csszyx does not know is for the user to decide.
    for argument in &call.arguments {
        let Some(expression) = convert_clsx_argument(argument, source, lookup, &mut uncarried)
        else {
            reason.get_or_insert_with(|| {
                uncarried.reason(
                    cannot_migrate_clsx_argument(argument, source),
                    slice(source, argument.span()),
                )
            });
            continue;
        };
        elements.push(expression);
        converted += 1;
    }

    if reason.is_some() || elements.is_empty() {
        return uncarried.skip(reason);
    }
    if elements.len() == 1 && !elements[0].contains("&&") && !elements[0].contains('?') {
        return migrated(format!("sz={{{}}}", elements[0]), converted);
    }
    migrated(format!("sz={{[{}]}}", elements.join(", ")), converted)
}

/// The class lists in the arguments of a helper call, each with the index of
/// its argument.
fn argument_lists<'a>(arguments: &'a [Argument<'a>]) -> Vec<(usize, &'a str)> {
    arguments
        .iter()
        .enumerate()
        .filter_map(|(part, argument)| Some((part, argument.as_expression()?)))
        .flat_map(|(part, expression)| {
            expression_lists(expression)
                .into_iter()
                .map(move |list| (part, list))
        })
        .collect()
}

/// The class lists one part of an expression may apply: a string, the right
/// side of `&&`, or either branch of a ternary.
fn expression_lists<'a>(expression: &'a Expression<'a>) -> Vec<&'a str> {
    let literals = match expression {
        Expression::LogicalExpression(logical) => vec![&logical.right],
        Expression::ConditionalExpression(conditional) => {
            vec![&conditional.consequent, &conditional.alternate]
        }
        _ => vec![expression],
    };
    literals
        .into_iter()
        .filter_map(|literal| match literal {
            Expression::StringLiteral(literal) => literal.value.as_str(),
            _ => None,
        })
        .collect()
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
        let reason = uncarried.reason(
            "Ternary branches must be string literals".to_string(),
            slice(source, conditional.span),
        );
        return uncarried.skip(Some(reason));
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
        let reason = uncarried.reason(
            "Right side of && must be a string literal".to_string(),
            slice(source, logical.span),
        );
        return uncarried.skip(Some(reason));
    };
    migrated(format!("sz={{{expression}}}"), 1)
}

/// The static text of a template literal as one object, each expression
/// migrated on its own; any part that cannot be stops the whole literal.
///
/// A string literal in `${…}` is static text too, in its place, so two classes
/// that read as one key meet as they do in a plain className. A piece of a
/// class that touches an expression (`item-${kind}`) is no class of its own:
/// the literal stays as written, and the piece is not listed as one.
///
/// Cost: linear in the literal.
pub fn handle_template_literal(
    template: &TemplateLiteral<'_>,
    source: &str,
    lookup: Lookup<'_>,
) -> PatternResult {
    let mut uncarried = Uncarried::default();
    let Some((mut texts, dynamic_expressions, mut converted)) = template_parts(template) else {
        return uncarried.skip(None);
    };
    let touching: Vec<Touching> = dynamic_expressions
        .iter()
        .enumerate()
        .map(|(index, expression)| Touching::of(expression, &texts[index], &texts[index + 1]))
        .collect();
    for (index, touching) in touching.iter().enumerate() {
        if touching.before {
            let kept = texts[index].trim_end_matches(|c| !is_class_space(c)).len();
            texts[index].truncate(kept);
        }
        if touching.after {
            let after = &mut texts[index + 1];
            *after = after.trim_start_matches(|c| !is_class_space(c)).to_string();
        }
    }
    let static_text = texts.join(" ");

    let mut lists = vec![(0, static_text.as_str())];
    for (index, expression) in dynamic_expressions.iter().enumerate() {
        lists.extend(
            expression_lists(expression)
                .into_iter()
                .map(|list| (index + 1, list)),
        );
    }
    let lookup = Lookup {
        size_alone: sizes_meet(&lists, lookup),
        ..lookup
    };

    let mut reason = None;
    let mut parts = Vec::new();
    let words = static_text.trim_matches(is_class_space);
    let has_base = !words.is_empty();
    if has_base {
        if let Some(base) = migrate_string(words, lookup, &mut uncarried) {
            parts.push(base);
            converted += 1;
        } else {
            let text = slice(source, template.span);
            reason = Some(uncarried.reason(format!("Cannot migrate template text: {text}"), text));
        }
    }
    for (expression, touching) in dynamic_expressions.into_iter().zip(touching) {
        if touching.before || touching.after {
            for text in branch_texts(expression).into_iter().flatten() {
                let whole = touching.without_pieces(text);
                let converted = class_name_to_sz_object_with(whole, lookup);
                uncarried.unrecognized.extend(converted.unrecognized);
            }
            let text = slice(source, template.span);
            reason.get_or_insert_with(|| format!("Cannot migrate template text: {text}"));
            continue;
        }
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
            reason.get_or_insert_with(|| {
                uncarried.reason(format!("Cannot migrate {kind}: {text}"), text)
            });
            continue;
        };
        parts.push(element);
        converted += 1;
    }
    if reason.is_some() {
        return uncarried.skip(reason);
    }

    match parts.as_slice() {
        [] => uncarried.skip(None),
        [only] if has_base => migrated(format!("sz={{{only}}}"), converted),
        _ => migrated(format!("sz={{[{}]}}", parts.join(", ")), converted),
    }
}

/// The static text of a template before each dynamic expression and after the
/// last, the dynamic expressions, and how many string literals the text took
/// in. `None` when a part has no class text to read.
///
/// An untagged template has no invalid escapes, so every quasi cooks; one with
/// a lone surrogate has no text, and the literal stays.
fn template_parts<'t, 'a>(
    template: &'t TemplateLiteral<'a>,
) -> Option<(Vec<String>, Vec<&'t Expression<'a>>, u32)> {
    let mut texts = Vec::new();
    let mut text = String::new();
    let mut dynamic_expressions = Vec::new();
    let mut literals = 0;
    let mut expressions = template.expressions.iter();
    for quasi in &template.quasis {
        text.push_str(
            quasi
                .value
                .cooked
                .map_or(Some(quasi.value.raw.as_str()), oxc_str::JSStr::as_str)?,
        );
        match expressions.next() {
            Some(Expression::StringLiteral(literal)) => {
                text.push_str(literal.value.as_str()?);
                literals += 1;
            }
            Some(expression) => {
                dynamic_expressions.push(expression);
                texts.push(std::mem::take(&mut text));
            }
            None => {}
        }
    }
    texts.push(text);
    Some((texts, dynamic_expressions, literals))
}

/// The text each branch of an expression in a template may write; `None` for
/// one only the run knows.
fn branch_texts<'a>(expression: &'a Expression<'_>) -> Vec<Option<&'a str>> {
    let text = |branch: &'a Expression<'_>| match branch {
        Expression::StringLiteral(literal) => literal.value.as_str(),
        _ => None,
    };
    match expression {
        Expression::ConditionalExpression(conditional) => {
            vec![text(&conditional.consequent), text(&conditional.alternate)]
        }
        Expression::LogicalExpression(logical) if logical.operator == LogicalOperator::And => {
            vec![text(&logical.right)]
        }
        _ => vec![None],
    }
}

/// Which side of an expression in a template writes onto the class beside it,
/// with no blank between: `item-${kind}`.
#[derive(Clone, Copy)]
struct Touching {
    before: bool,
    after: bool,
}

impl Touching {
    fn of(expression: &Expression<'_>, before: &str, after: &str) -> Self {
        let branches = branch_texts(expression);
        let touches = |blank: fn(&str) -> bool| {
            branches
                .iter()
                .any(|text| text.is_none_or(|text| !text.is_empty() && !blank(text)))
        };
        Self {
            before: !before.is_empty()
                && !before.ends_with(is_class_space)
                && touches(|text| text.starts_with(is_class_space)),
            after: !after.is_empty()
                && !after.starts_with(is_class_space)
                && touches(|text| text.ends_with(is_class_space)),
        }
    }

    /// The whole classes of a branch: without the piece at a side that touches.
    fn without_pieces(self, text: &str) -> &str {
        let mut whole = text;
        if self.before {
            whole = whole.trim_start_matches(|c| !is_class_space(c));
        }
        if self.after {
            whole = whole.trim_end_matches(|c| !is_class_space(c));
        }
        whole.trim_matches(is_class_space)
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
    let [consequent, alternate] =
        [&conditional.consequent, &conditional.alternate].map(|branch| match branch {
            Expression::StringLiteral(literal) => literal
                .value
                .as_str()
                .map(|text| text.trim_matches(is_class_space)),
            _ => None,
        });
    let (Some(consequent), Some(alternate)) = (consequent, alternate) else {
        // The branch that is a string has classes to name all the same.
        for text in [consequent, alternate].into_iter().flatten() {
            let converted = class_name_to_sz_object_with(text, lookup);
            uncarried.unrecognized.extend(converted.unrecognized);
        }
        return None;
    };
    let test = &conditional.test;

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
