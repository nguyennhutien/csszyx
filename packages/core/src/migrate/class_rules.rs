//! How a value's shape decides which of a shared prefix's keys a class means.
//!
//! `text-sm`, `text-center` and `text-red-500` share a prefix and mean three
//! sz keys. The TypeScript decides with one hand-written function per prefix;
//! here that knowledge is data. One reader takes the shape of a value — is it
//! a number, a bracket, a known keyword — and one table per prefix lists, in
//! order, which shape goes to which key and how its value is spelled. The
//! parity test holds every row to the TypeScript's answer, and the
//! reachability test refuses a row no class in the corpus reaches: a rule
//! nobody can hit is a rule nobody can check.

use super::value::{js_number, SzValue};
use super::verdict::{spaced_underscores, Judge};
use crate::transform::generated::migrate_tables as tables;
use crate::transform::generated::reverse_tables::reverse_property_key;

/// The facts about a value the rules decide on, read once per class.
pub struct Shape<'a> {
    pub value: &'a str,
    /// What JavaScript's `Number()` makes of the value.
    pub number: Option<f64>,
    /// The inside of a `[...]` arbitrary value.
    pub bracket: Option<&'a str>,
    /// The inside of a `(...)` custom-property reference.
    pub paren: Option<&'a str>,
}

impl<'a> Shape<'a> {
    pub fn read(value: &'a str) -> Self {
        Self {
            value,
            number: js_number(value),
            bracket: wrapped(value, '[', ']'),
            paren: wrapped(value, '(', ')'),
        }
    }

    /// `Number.isInteger(Number(value))`.
    fn is_integer(&self) -> bool {
        self.number
            .is_some_and(|number| number.is_finite() && number.fract() == 0.0)
    }
}

/// The inside of a value wrapped in `open`…`close`.
///
/// Follows `value.slice(1, -1)` exactly: a lone `[` both starts and ends with
/// its bracket in JavaScript, and its inside is the empty string.
pub fn wrapped(value: &str, open: char, close: char) -> Option<&str> {
    if !(value.starts_with(open) && value.ends_with(close)) {
        return None;
    }
    Some(if value.len() >= 2 {
        &value[1..value.len() - 1]
    } else {
        ""
    })
}

/// The shape a rule asks for.
pub enum Test {
    Always,
    /// The value is in one of migrate's keyword sets.
    Keyword(fn(&str) -> bool),
    Is(&'static str),
    OneOf(&'static [&'static str]),
    /// Exactly three ASCII digits: a numeric font weight.
    ThreeDigits,
    /// `Number(value)` is a finite integer.
    Integer,
    /// `12%` or `12.5%`.
    Percent,
    /// A bracketed CSS length, such as `[1.5px]`.
    ArbitraryDimension,
    Bracket,
    Paren,
    /// `(color:--c)`: the custom property names the colour, not the value.
    ParenColor,
    /// The value begins with a fixed marker.
    StartsWith(&'static str),
    /// `[center_top_1rem]`: several tokens led by a position keyword.
    BracketPositionList,
    /// `[length:10px]` or `(length:--v)`: a value led by this type hint.
    Hinted(&'static str),
    /// A bracket holding a number alone: `[700]`.
    BracketNumber,
    /// A bracket holding several tokens: `[0_1px_2px_black]`.
    BracketTokens,
}

/// How the matched rule spells the value.
pub enum Emit {
    Verbatim,
    /// Brackets and parens stripped, underscores read as spaces.
    Unwrapped,
    /// The integer the value reads as.
    Number,
    ParenInner,
    ParenColorInner,
    /// The bracket's inside with underscores read as spaces.
    BracketInner,
    /// The general value reading, sign applied.
    ParseValue,
    /// The general value reading, the class's sign ignored.
    ParseValueUnsigned,
    /// The value after a fixed marker, unwrapped.
    AfterMarker(&'static str),
    /// The value after a [`Test::Hinted`] hint: the bracket's inside with
    /// underscores read as spaces, or the bare custom property.
    AfterHint(&'static str),
}

/// Which sz key the matched rule writes.
pub enum Prop {
    Key(&'static str),
    /// The prefix itself: `from-red-500` is `from`.
    Prefix,
    /// The prefix's position key: `from-4%` is `fromPos`.
    PrefixPos,
    /// The reverse map's key for the prefix, or the prefix when it has none.
    Reverse,
}

pub struct Rule {
    pub when: Test,
    pub prop: Prop,
    pub emit: Emit,
}

/// A rule row. A macro rather than a `const fn` so the table is literals
/// and carries no function that only ever runs at compile time.
macro_rules! rule {
    ($when:expr, $prop:expr, $emit:expr $(,)?) => {
        Rule {
            when: $when,
            prop: $prop,
            emit: $emit,
        }
    };
}

use Emit::{
    AfterHint, AfterMarker, BracketInner, Number, ParenColorInner, ParenInner, ParseValue,
    ParseValueUnsigned, Unwrapped, Verbatim,
};
use Prop::{Key, Prefix, PrefixPos, Reverse};
use Test::{
    Always, ArbitraryDimension, Bracket, BracketNumber, BracketPositionList, BracketTokens, Hinted,
    Integer, Is, Keyword, OneOf, Paren, ParenColor, Percent, StartsWith, ThreeDigits,
};

/// The rules for a prefix with no entry below: the reverse map's key, the
/// general value reading.
const DEFAULT_RULES: &[Rule] = &[rule!(Always, Reverse, ParseValue)];

/// The shadow-family split shared by `text-shadow`, `drop-shadow` and the
/// tail of `inset-shadow`: named sizes, brackets and bare custom properties
/// describe the shadow; `(color:--c)` and anything else describe its colour.
macro_rules! shadow_family {
    ($size:literal, $color:literal) => {
        [
            rule!(Keyword(tables::shadow_size_keywords), Key($size), Verbatim),
            rule!(ParenColor, Key($color), ParenColorInner),
            rule!(Paren, Key($size), ParenInner),
            rule!(Bracket, Key($size), Unwrapped),
            rule!(Always, Key($color), Unwrapped),
        ]
    };
}

/// A border side: a number or a length is its width, as Tailwind reads it, and
/// anything else its colour, an untyped variable (`border-t-(--v)`) included. A
/// side with no colour key (`border-s`, `border-bs`, …) leaves its colour in
/// `className`: `borderS` is the width, and would write another property.
macro_rules! border_side {
    ($($colour:literal)?) => {
        [
            rule!(Integer, Reverse, Number),
            rule!(Hinted("length"), Reverse, AfterHint("length")),
            rule!(ArbitraryDimension, Reverse, Unwrapped),
            $(rule!(Always, Key($colour), Unwrapped),)?
        ]
    };
}

/// Every prefix whose value shape picks the key, with its rules in order.
pub const RULE_TABLES: &[(&str, &[Rule])] = &[
    (
        "text",
        &[
            rule!(Keyword(tables::text_size_keywords), Key("text"), Verbatim),
            rule!(
                Keyword(tables::text_align_keywords),
                Key("textAlign"),
                Verbatim,
            ),
            rule!(
                Keyword(tables::text_wrap_keywords),
                Key("textWrap"),
                Verbatim,
            ),
            rule!(
                Keyword(tables::text_overflow_keywords),
                Key("textOverflow"),
                Verbatim,
            ),
            rule!(ArbitraryDimension, Key("text"), Unwrapped),
            rule!(Always, Key("color"), Unwrapped),
        ],
    ),
    (
        "font",
        &[
            rule!(
                Keyword(tables::font_weight_keywords),
                Key("weight"),
                Verbatim,
            ),
            rule!(ThreeDigits, Key("weight"), Number),
            rule!(
                Keyword(tables::font_family_keywords),
                Key("fontFamily"),
                Verbatim,
            ),
            // No CLASS reaches this: `font-stretch` is a longer prefix and
            // wins the longest-prefix match. The sz KEY path does — the
            // normaliser resolves a legacy `font: 'stretch-condensed'`
            // through this same table — so the rule is live, and a
            // reachability gate that walks only classes calls it dead.
            //
            // The marker belongs to the old key, so the new one drops it:
            // keeping it writes `fontStretch: 'stretch-condensed'`, which
            // compiles to an arbitrary value that sets font-stretch to a
            // word CSS does not know.
            rule!(
                StartsWith("stretch-"),
                Key("fontStretch"),
                AfterMarker("stretch-")
            ),
            // A custom property is a weight unless its hint names a family:
            // Tailwind reads `font-(--v)` as `font-weight: var(--v)`. Read as a
            // family it lowered to `font-(family-name:--v)` and changed what
            // the element set.
            rule!(StartsWith("(family-name:"), Key("fontFamily"), Unwrapped),
            rule!(Paren, Key("weight"), ParenInner),
            rule!(StartsWith("[var("), Key("weight"), Unwrapped),
            // Tailwind reads a number in brackets as a weight: `font-[700]`
            // read as the family `700` lowered to `font-700`. The brackets
            // stay, since `weight: 700` is `font-700` (ADR 0042).
            rule!(BracketNumber, Key("weight"), Verbatim),
            // `font-condensed` is not a Tailwind class, so a bare keyword is
            // a family like any other word.
            rule!(Always, Key("fontFamily"), Unwrapped),
        ],
    ),
    (
        "border",
        &[
            rule!(Integer, Key("border"), Number),
            rule!(Is("px"), Key("border"), Verbatim),
            rule!(
                Keyword(tables::border_style_keywords),
                Key("borderStyle"),
                Verbatim,
            ),
            rule!(ArbitraryDimension, Key("border"), Unwrapped),
            // border-collapse, not a colour: `borderColor: 'collapse'` emits
            // the same class, and `check` reports the key as the wrong one.
            rule!(Is("collapse"), Key("borderCollapse"), Verbatim),
            rule!(Is("separate"), Key("borderCollapse"), Verbatim),
            rule!(Always, Key("borderColor"), Unwrapped),
        ],
    ),
    (
        "bg",
        &[
            rule!(
                Keyword(tables::bg_position_keywords),
                Key("bgPos"),
                Verbatim,
            ),
            rule!(Keyword(tables::bg_size_keywords), Key("bgSize"), Verbatim),
            rule!(
                Keyword(tables::bg_repeat_keywords),
                Key("bgRepeat"),
                Verbatim,
            ),
            rule!(Is("repeat-round"), Key("bgRepeat"), AfterMarker("repeat-")),
            rule!(Is("repeat-space"), Key("bgRepeat"), AfterMarker("repeat-")),
            rule!(
                Keyword(tables::bg_attachment_keywords),
                Key("bgAttach"),
                Verbatim,
            ),
            rule!(BracketPositionList, Key("bgPos"), BracketInner),
            // The lowering writes `bgSize` and `bgPos` with a type hint, which
            // every v4 serves; `bg-size-*` and `bg-position-*` are 4.1+.
            rule!(Hinted("length"), Key("bgSize"), AfterHint("length")),
            rule!(Hinted("position"), Key("bgPos"), AfterHint("position")),
            rule!(Is("none"), Key("bgImg"), Verbatim),
            // One length is a position: `bg-[3px]`.
            rule!(ArbitraryDimension, Key("bgPos"), Unwrapped),
            rule!(Always, Key("bg"), Unwrapped),
        ],
    ),
    (
        "object",
        &[
            rule!(
                Keyword(tables::object_fit_keywords),
                Key("objectFit"),
                Verbatim,
            ),
            rule!(
                Keyword(tables::object_position_keywords),
                Key("objectPos"),
                Verbatim,
            ),
            rule!(Always, Key("objectPos"), Unwrapped),
        ],
    ),
    (
        "shadow",
        &[
            rule!(
                Keyword(tables::shadow_size_keywords),
                Key("shadow"),
                Verbatim,
            ),
            rule!(ParenColor, Key("shadowColor"), ParenColorInner),
            rule!(Paren, Key("shadow"), ParenInner),
            // `shadow-[var(--v)]` is the shadow itself, like `shadow-(--v)`.
            rule!(StartsWith("[var("), Key("shadow"), Unwrapped),
            // Several tokens go on `shadow`, one on `shadowColor`:
            // `shadow-[0_1px_2px_black]`, `shadow-[red]`. Either is kept only
            // when it writes the class back, so a bracket Tailwind reads the
            // other way (`is_shadow_value`) stays in `className`.
            rule!(BracketTokens, Key("shadow"), Unwrapped),
            rule!(Always, Key("shadowColor"), Unwrapped),
        ],
    ),
    (
        "outline",
        &[
            rule!(
                Keyword(tables::outline_style_keywords),
                Key("outlineStyle"),
                Verbatim,
            ),
            rule!(Integer, Key("outline"), Number),
            rule!(ArbitraryDimension, Key("outline"), Unwrapped),
            rule!(Always, Key("outlineColor"), Unwrapped),
        ],
    ),
    (
        "decoration",
        &[
            rule!(
                Keyword(tables::decoration_style_keywords),
                Key("decorationStyle"),
                Verbatim,
            ),
            rule!(Integer, Key("decorationThickness"), Number),
            rule!(
                Keyword(tables::decoration_thickness_keywords),
                Key("decorationThickness"),
                Verbatim,
            ),
            // An untyped variable is the colour: Tailwind reads
            // `decoration-(--v)` as `text-decoration-color`, and the lowering
            // writes the thickness with the `length:` hint.
            rule!(
                Hinted("length"),
                Key("decorationThickness"),
                AfterHint("length"),
            ),
            rule!(ArbitraryDimension, Key("decorationThickness"), Unwrapped),
            rule!(Always, Key("decorationColor"), Unwrapped),
        ],
    ),
    (
        "transition",
        &[
            rule!(
                Keyword(tables::transition_property_keywords),
                Key("transition"),
                Verbatim,
            ),
            rule!(
                OneOf(&["discrete", "normal"]),
                Key("transitionBehavior"),
                Verbatim,
            ),
            rule!(Always, Key("transition"), Unwrapped),
        ],
    ),
    (
        "ring",
        &[
            rule!(Integer, Key("ring"), Number),
            rule!(ArbitraryDimension, Key("ring"), Unwrapped),
            rule!(Always, Key("ringColor"), Unwrapped),
        ],
    ),
    (
        "ring-offset",
        &[
            rule!(Integer, Key("ringOffset"), Number),
            rule!(Always, Key("ringOffsetColor"), Unwrapped),
        ],
    ),
    (
        "inset-ring",
        &[
            rule!(Integer, Key("insetRing"), Number),
            rule!(ArbitraryDimension, Key("insetRing"), Unwrapped),
            rule!(Always, Key("insetRingColor"), Unwrapped),
        ],
    ),
    (
        "inset-shadow",
        &[
            rule!(ArbitraryDimension, Key("insetShadow"), Unwrapped),
            rule!(
                Keyword(tables::shadow_size_keywords),
                Key("insetShadow"),
                Verbatim,
            ),
            rule!(ParenColor, Key("insetShadowColor"), ParenColorInner),
            rule!(Paren, Key("insetShadow"), ParenInner),
            rule!(Bracket, Key("insetShadow"), Unwrapped),
            rule!(Always, Key("insetShadowColor"), Unwrapped),
        ],
    ),
    (
        "text-shadow",
        &shadow_family!("textShadow", "textShadowColor"),
    ),
    (
        "drop-shadow",
        &shadow_family!("dropShadow", "dropShadowColor"),
    ),
    (
        "stroke",
        &[
            rule!(Integer, Key("strokeWidth"), Number),
            rule!(ArbitraryDimension, Key("strokeWidth"), Unwrapped),
            rule!(Always, Key("stroke"), Unwrapped),
        ],
    ),
    ("border-t", &border_side!("borderTColor")),
    ("border-r", &border_side!("borderRColor")),
    ("border-b", &border_side!("borderBColor")),
    ("border-l", &border_side!("borderLColor")),
    ("border-x", &border_side!("borderXColor")),
    ("border-y", &border_side!("borderYColor")),
    // The logical sides have a width key and no colour key, so a colour on one
    // stays in `className`.
    ("border-s", &border_side!()),
    ("border-e", &border_side!()),
    ("border-bs", &border_side!()),
    ("border-be", &border_side!()),
    ("from", GRADIENT_STOP_RULES),
    ("via", GRADIENT_STOP_RULES),
    ("to", GRADIENT_STOP_RULES),
    (
        "list",
        &[
            rule!(OneOf(&["inside", "outside"]), Key("listPos"), Verbatim),
            rule!(Always, Key("list"), Unwrapped),
        ],
    ),
    ("ease", &[rule!(Always, Key("ease"), ParseValue)]),
    // `snap-*` classes are all fixed prop-and-value classes and never reach
    // the prefix rules; a value that does is not one Tailwind has.
    ("snap", &[]),
    (
        "content",
        &[
            rule!(
                Keyword(tables::align_content_keywords),
                Key("alignContent"),
                Verbatim,
            ),
            rule!(Always, Key("content"), ParseValueUnsigned),
        ],
    ),
    (
        "flex",
        &[
            rule!(
                OneOf(&["row", "col", "row-reverse", "col-reverse"]),
                Key("flexDir"),
                Verbatim,
            ),
            rule!(
                OneOf(&["wrap", "nowrap", "wrap-reverse"]),
                Key("flexWrap"),
                Verbatim,
            ),
            rule!(Always, Key("flex"), Unwrapped),
        ],
    ),
    (
        "table",
        &[rule!(
            OneOf(&["auto", "fixed"]),
            Key("tableLayout"),
            Verbatim,
        )],
    ),
    ("divide", &[rule!(Always, Key("divideColor"), Unwrapped)]),
    // `break-words` is `break: 'words'`, which writes it back on every v4:
    // `wrap: 'break-word'` writes `wrap-break-word`, a 4.1 class.
    ("break", &[rule!(Always, Key("break"), Verbatim)]),
    ("wrap", &[rule!(Always, Key("wrap"), Verbatim)]),
];

/// A percentage or an arbitrary length is a colour-stop position; anything
/// else is the stop's colour. `from-10` is no position: read as one it wrote
/// `from-10%`.
const GRADIENT_STOP_RULES: &[Rule] = &[
    rule!(Percent, PrefixPos, Unwrapped),
    rule!(ArbitraryDimension, PrefixPos, Unwrapped),
    rule!(Always, Prefix, Unwrapped),
];

/// The rules a prefix is read with.
pub fn rules_for(prefix: &str) -> &'static [Rule] {
    RULE_TABLES
        .iter()
        .find(|(candidate, _)| *candidate == prefix)
        .map_or(DEFAULT_RULES, |(_, rules)| rules)
}

/// Classes no sz key can hold alongside their siblings, so migrate leaves
/// them in `className`. `ring-inset` is a value of `ring`, the key that the
/// ring width (`ring-1`) also writes: an element carrying both would keep only
/// the later one. `ringColor: 'inset'` keeps both but names the wrong key.
const KEEP_IN_CLASS_NAME: &[(&str, &str)] = &[("ring", "inset")];

/// Whether migrate leaves `<prefix>-<value>` in `className`.
pub fn keeps_in_class_name(prefix: &str, value: &str) -> bool {
    KEEP_IN_CLASS_NAME.contains(&(prefix, value))
}

/// The first rule for the prefix whose shape the value has, with its index.
pub fn select<'r>(rules: &'r [Rule], shape: &Shape<'_>) -> Option<(usize, &'r Rule)> {
    rules
        .iter()
        .enumerate()
        .find(|(_, rule)| matches(&rule.when, shape))
}

fn matches(test: &Test, shape: &Shape<'_>) -> bool {
    let value = shape.value;
    match test {
        Always => true,
        Keyword(in_set) => in_set(value),
        Is(expected) => value == *expected,
        OneOf(choices) => choices.contains(&value),
        ThreeDigits => value.len() == 3 && all_digits(value),
        Integer => shape.is_integer(),
        Percent => value.strip_suffix('%').is_some_and(is_decimal_digits),
        ArbitraryDimension => is_arbitrary_dimension(value),
        Bracket => shape.bracket.is_some(),
        Paren => shape.paren.is_some(),
        ParenColor => shape.paren.is_some_and(|inner| inner.starts_with("color:")),
        StartsWith(marker) => value.starts_with(marker),
        BracketPositionList => shape.bracket.is_some_and(|inner| {
            // Which rule reads the value, not what it says: the default
            // spacing, so a question is asked only of the value emitted.
            let inner = spaced_underscores(inner);
            inner.contains(' ')
                && tables::bg_position_keywords(inner.split(' ').next().unwrap_or_default())
        }),
        Hinted(hint) => after_hint(shape, hint, Judge::default()).is_some(),
        BracketNumber => shape.bracket.and_then(js_number).is_some(),
        BracketTokens => shape
            .bracket
            .is_some_and(|inner| spaced_underscores(inner).contains(' ')),
    }
}

/// The inside of a bracket or paren value after `hint:`. A bracket's
/// underscores are spaces; a paren holds a custom property, whose name may
/// carry an underscore of its own.
fn after_hint(shape: &Shape<'_>, hint: &str, judge: Judge<'_>) -> Option<String> {
    let strip = |inner: &'_ str| -> Option<String> {
        inner
            .strip_prefix(hint)?
            .strip_prefix(':')
            .map(str::to_string)
    };
    shape
        .bracket
        .and_then(strip)
        .map(|inner| judge.spaces(&inner))
        .or_else(|| shape.paren.and_then(strip))
}

/// The value a matched rule writes, or `None` when no sz value writes the
/// class back.
/// `judge` says which `_` of a bracket value is a space.
pub fn emit(
    rule: &Rule,
    prefix: &str,
    shape: &Shape<'_>,
    negative: bool,
    judge: Judge<'_>,
) -> Option<SzValue> {
    let value = shape.value;
    Some(match &rule.emit {
        Verbatim => SzValue::from(value),
        Unwrapped => SzValue::from(parse_string_value(value, judge)),
        Number => SzValue::Number(shape.number.unwrap_or(f64::NAN)),
        ParenInner => SzValue::from(reference_value(shape.paren.unwrap_or_default())),
        ParenColorInner => SzValue::from(
            shape
                .paren
                .and_then(|inner| inner.strip_prefix("color:"))
                .unwrap_or_default(),
        ),
        BracketInner => SzValue::from(judge.spaces(shape.bracket.unwrap_or_default())),
        ParseValue => return parse_value(prefix, value, negative, judge),
        ParseValueUnsigned => return parse_value(prefix, value, false, judge),
        AfterMarker(marker) => SzValue::from(parse_string_value(&value[marker.len()..], judge)),
        AfterHint(hint) => SzValue::from(after_hint(shape, hint, judge).unwrap_or_default()),
    })
}

/// The sz key a matched rule writes.
pub fn prop_name(rule: &Rule, prefix: &str) -> String {
    match rule.prop {
        Key(key) => key.to_string(),
        Prefix => prefix.to_string(),
        PrefixPos => format!("{prefix}Pos"),
        Reverse => reverse_property_key(prefix).unwrap_or(prefix).to_string(),
    }
}

fn all_digits(value: &str) -> bool {
    !value.is_empty() && value.bytes().all(|byte| byte.is_ascii_digit())
}

/// `\d+(\.\d+)?`
fn is_decimal_digits(value: &str) -> bool {
    match value.split_once('.') {
        Some((whole, fraction)) => all_digits(whole) && all_digits(fraction),
        None => all_digits(value),
    }
}

/// `\d+/\d+`
pub fn is_fraction(value: &str) -> bool {
    value
        .split_once('/')
        .is_some_and(|(numerator, denominator)| all_digits(numerator) && all_digits(denominator))
}

/// The value with its arbitrary brackets or custom-property parens removed;
/// `judge` says which `_` of a bracket value is a space.
pub fn parse_string_value(value: &str, judge: Judge<'_>) -> String {
    if let Some(inner) = wrapped(value, '[', ']') {
        return judge.spaces(inner);
    }
    if let Some(inner) = wrapped(value, '(', ')') {
        return reference_value(inner);
    }
    value.to_string()
}

/// The sz value for the inside of a `(…)` reference.
///
/// A bare custom property is the value itself, `--v`, which the lowering
/// writes back as `(--v)`. One with a type hint keeps its parens: the bare
/// `length:--v` lowered to `p-length:--v`, which is no class at all, and
/// `(length:--v)` lowers to the class it came from.
fn reference_value(inner: &str) -> String {
    if is_hinted(inner) {
        format!("({inner})")
    } else {
        inner.to_string()
    }
}

/// `length:--v`: a type hint before the custom property.
fn is_hinted(inner: &str) -> bool {
    inner.split_once(':').is_some_and(|(hint, name)| {
        !hint.is_empty()
            && hint
                .bytes()
                .all(|byte| byte.is_ascii_lowercase() || byte == b'-')
            && name.starts_with("--")
    })
}

/// CSS length and dimension units, so `[1.5px]` reads as a size and not a
/// colour.
const CSS_DIMENSION_UNITS: &[&str] = &[
    "vmin", "vmax", "rem", "svh", "svw", "dvh", "dvw", "lvh", "lvw", "cqw", "cqh", "cqi", "cqb",
    "turn", "grad", "px", "em", "ex", "ch", "vw", "vh", "%", "fr", "deg", "rad", "ms", "s", "pt",
    "pc", "cm", "mm", "in",
];

/// The CSS functions Tailwind reads as a length on every key that takes one.
const MATH_FUNCTIONS: &[&str] = &[
    "calc(", "min(", "max(", "clamp(", "mod(", "rem(", "round(", "hypot(",
];

/// Whether a value is a bracketed CSS dimension, such as `[1.5px]`, or a math
/// function, such as `[calc(1px+2px)]`, whose result is one.
pub fn is_arbitrary_dimension(value: &str) -> bool {
    let Some(dimension) = wrapped(value, '[', ']') else {
        return false;
    };
    if MATH_FUNCTIONS
        .iter()
        .any(|function| dimension.starts_with(function))
    {
        return true;
    }
    CSS_DIMENSION_UNITS.iter().any(|unit| {
        dimension.strip_suffix(unit).is_some_and(|magnitude| {
            let magnitude = magnitude.strip_prefix('-').unwrap_or(magnitude);
            !magnitude.is_empty()
                && magnitude
                    .bytes()
                    .all(|byte| byte.is_ascii_digit() || byte == b'.')
        })
    })
}

/// Whether a key takes every value its prefix's table does not know.
///
/// Such a key holds guesses: `border-t-hair` reads as a colour, and a theme may
/// declare it as a width. Two classes on one of them may set two properties.
///
/// O(r) over the rule tables, a constant; no allocation.
pub fn takes_unknown_values(prop: &str) -> bool {
    RULE_TABLES.iter().any(|(_, rules)| {
        rules.len() > 1
            && matches!(
                rules.last(),
                Some(Rule { when: Always, prop: Key(key), .. }) if *key == prop
            )
    })
}

/// Whether the value after `prefix` is a word no table knows, so the class is
/// a utility only if the project added that word to it (`rounded-card` from a
/// theme) and a class of its own stylesheet otherwise (`tab-label`).
///
/// A number, a bracket, a reference, a palette colour and a theme step such as
/// `md` are never guesses. A CSS keyword no table lists (`items-center`) is
/// one, and the project's Tailwind says it serves it.
///
/// O(r + v) over the prefix's rules and the value's bytes; no allocation.
pub fn is_guess(prefix: &str, value: &str) -> bool {
    let word = value.split_once('/').map_or(value, |(word, _)| word);
    if value.contains(['[', '(']) || !word.starts_with(|c: char| c.is_ascii_alphabetic()) {
        return false;
    }
    let palette = word.rsplit_once('-').map_or_else(
        || tables::color_names(word),
        |(name, shade)| tables::color_scale_names(name) && all_digits(shade),
    );
    !palette
        && !SPACING_KEYWORDS.contains(&word)
        && matches!(
            select(rules_for(prefix), &Shape::read(value)),
            Some((_, Rule { when: Always, .. }))
        )
}

/// Keywords spacing and sizing props accept besides numbers and fractions.
const SPACING_KEYWORDS: &[&str] = &[
    "auto",
    "full",
    "screen",
    "px",
    "min",
    "max",
    "fit",
    "none",
    "dvh",
    "dvw",
    "svh",
    "svw",
    "lvh",
    "lvw",
    "3xs",
    "2xs",
    "xs",
    "sm",
    "md",
    "lg",
    "xl",
    "2xl",
    "3xl",
    "4xl",
    "5xl",
    "6xl",
    "7xl",
    "prose",
    "screen-sm",
    "screen-md",
    "screen-lg",
    "screen-xl",
    "screen-2xl",
    "content",
];

/// Whether a value can follow a spacing prefix at all. `p-red-500` is not a
/// padding, so the prefix match must move on rather than invent one.
pub fn is_valid_spacing_value(value: &str) -> bool {
    wrapped(value, '[', ']').is_some()
        || wrapped(value, '(', ')').is_some()
        || js_number(value).is_some()
        || is_fraction(value)
        || SPACING_KEYWORDS.contains(&value)
        // A colour with an opacity, on a prefix that is also a border.
        || value.contains('/')
}

/// Whether the sz key a class prefix lowers to has a fraction utility
/// (`w-1/2`), by the lowering's own list: one list for both directions.
pub fn prefix_takes_fractions(prefix: &str) -> bool {
    crate::transform::generated::tables::is_fraction_supported_prop(
        reverse_property_key(prefix).unwrap_or(prefix),
    )
}

/// The general reading of a prefix's value, or `None` when the class has a
/// sign no sz value carries.
pub fn parse_value(prefix: &str, value: &str, negative: bool, judge: Judge<'_>) -> Option<SzValue> {
    if let Some(inner) = wrapped(value, '[', ']') {
        // `p-[1/2]` stays in `className`: `{ p: '1/2' }` lowers to `p-1/2`
        // (reported as `off-scale-value`), not back to this class, so no sz
        // value writes it.
        if crate::transform::lower::is_spacing_fraction(
            reverse_property_key(prefix).unwrap_or(prefix),
            inner,
        ) {
            return None;
        }
        return parse_arbitrary_value(prefix, &judge.spaces(inner), negative).map(SzValue::from);
    }
    if let Some(inner) = wrapped(value, '(', ')') {
        return Some(SzValue::from(signed_reference(inner, negative)));
    }
    if prefix_takes_fractions(prefix) && is_fraction(value) {
        return Some(SzValue::from(signed_string(value, negative)));
    }
    if let Some(number) = js_number(value) {
        return Some(SzValue::Number(if negative { -number } else { number }));
    }
    Some(SzValue::from(signed_string(value, negative)))
}

/// A `(--name)` reference, signed outside the parens.
///
/// `-m-(--v)` is `calc(var(--v) * -1)`. A sign written into the name, as
/// `m: '---v'`, lowered to `m-(---v)`: a property named `---v`. `m: '-(--v)'`
/// lowers to the class it came from.
fn signed_reference(inner: &str, negative: bool) -> String {
    if negative {
        format!("-({inner})")
    } else {
        reference_value(inner)
    }
}

/// An arbitrary value's inside, with a `content` string's quotes normalised
/// to double quotes so the compiler writes it back unchanged.
///
/// A sign goes inside the bracket only on a number: `-m-[10px]` is
/// `m-[-10px]`, the same margin. On a whole `var()` it goes outside, as the
/// reference `-(--v)`; `-var(--v)` is not CSS. Anything else has no signed
/// sz form, and the class stays in `className`.
fn parse_arbitrary_value(prefix: &str, inner: &str, negative: bool) -> Option<String> {
    if negative {
        if is_unsigned_dimension(inner) {
            return Some(format!("-{inner}"));
        }
        return var_call_argument(inner).map(|argument| signed_reference(argument, true));
    }
    if prefix == "content" {
        if let Some(body) = wrapped(inner, '\'', '\'').or_else(|| wrapped(inner, '"', '"')) {
            return Some(format!("\"{body}\""));
        }
    }
    Some(inner.to_string())
}

/// `10px`, `1.5`, `45deg`, `50%`: an unsigned number, with a unit or not.
fn is_unsigned_dimension(value: &str) -> bool {
    let magnitude = value.trim_end_matches(is_unit_char);
    !magnitude.is_empty()
        && magnitude.bytes().any(|byte| byte.is_ascii_digit())
        && is_decimal_digits(magnitude.strip_prefix('.').unwrap_or(magnitude))
}

/// A character of a CSS unit: `px`, `deg`, `%`.
const fn is_unit_char(c: char) -> bool {
    c.is_ascii_alphabetic() || c == '%'
}

/// The argument of a value that is one whole `var(--…)` call.
fn var_call_argument(value: &str) -> Option<&str> {
    let argument = value.strip_prefix("var(")?.strip_suffix(')')?;
    if !argument.starts_with("--") {
        return None;
    }
    let mut depth = 0_i32;
    for byte in argument.bytes() {
        match byte {
            b'(' => depth += 1,
            b')' => depth -= 1,
            _ => {}
        }
        if depth < 0 {
            return None;
        }
    }
    (depth == 0).then_some(argument)
}

pub fn signed_string(value: &str, negative: bool) -> String {
    if negative {
        format!("-{value}")
    } else {
        value.to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_type_hint_needs_a_lowercase_name_and_a_custom_property() {
        assert!(is_hinted("length:--v"));
        assert!(is_hinted("line-width:--v"));
        assert!(!is_hinted(":--v"));
        assert!(!is_hinted("length:v"));
        assert!(!is_hinted("Length:--v"));
        assert!(!is_hinted("--v"));
    }

    /// `border-t-hair` may be a width or a colour. `divide-hair` can only be a
    /// colour, since a width names its axis (`divide-x-hair`).
    #[test]
    fn only_a_prefix_with_several_kinds_of_value_takes_unknown_ones() {
        assert!(takes_unknown_values("borderTColor"));
        assert!(!takes_unknown_values("divideColor"));
        assert!(!takes_unknown_values("p"));
    }

    /// A project class may start like a palette colour or end in a number.
    #[test]
    fn a_word_is_a_palette_colour_by_its_name_and_its_shade() {
        assert!(!is_guess("bg", "red-500"));
        assert!(is_guess("bg", "red-card"));
        assert!(is_guess("bg", "card-500"));
    }

    #[test]
    fn a_math_function_is_a_dimension_as_a_plain_length_is() {
        for value in ["[1.5px]", "[-2rem]", "[calc(1px+2px)]", "[max(1px,0.1vw)]"] {
            assert!(is_arbitrary_dimension(value), "{value}");
        }
        for value in ["[thin]", "[red]", "[var(--w)]", "[calc]", "calc(1px+2px)"] {
            assert!(!is_arbitrary_dimension(value), "{value}");
        }
    }

    #[test]
    fn a_var_call_is_one_balanced_call_to_a_custom_property() {
        assert_eq!(var_call_argument("var(--x)"), Some("--x"));
        assert_eq!(
            var_call_argument("var(--x,calc(1px))"),
            Some("--x,calc(1px)")
        );
        // Closes before the end: two calls, not one.
        assert_eq!(var_call_argument("var(--a)x(y)"), None);
        assert_eq!(var_call_argument("var(--a(b)"), None);
        assert_eq!(var_call_argument("var(x)"), None);
        assert_eq!(var_call_argument("calc(--x)"), None);
    }
}
