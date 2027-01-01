//! A whole `className` to one sz object.
//!
//! Each token splits into its variant chain and base class; the base class
//! goes through the class parser, the variants become the keys the value
//! nests under. Two classes that set the same CSS property in the same
//! variant scope — `block flex` — cannot both be right, so the conversion
//! refuses both and leaves them in `className` rather than picking one. A
//! migration-resolution map, when given, answers for a token before the
//! parser is asked.

use std::collections::{HashMap, HashSet};

use super::class_parser::{find_top_level_slash, parse_class_judged};
use super::class_rules::takes_unknown_values;
use super::class_rules::wrapped;
use super::stylesheet_order::put_wide_keys_first;
use super::value::{is_class_space, SzObject, SzValue};
use super::verdict::Judge;
use crate::transform::generated::migrate_tables::reverse_variant;
use crate::transform::generated::tables::{global_keyword_for_group, global_keyword_groups};
use crate::transform::lower::has_segment;

/// What a `className` converts to.
///
/// Serialised because the class-level question crosses both engine
/// boundaries: the corpus round-trip, the per-key matrix and the sz golden
/// ask what a class becomes, and read the answer as JSON.
#[derive(Clone, Debug, Default, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Conversion {
    /// The merged sz object.
    pub sz_object: SzObject,
    /// Tokens migrate could not convert, to stay in `className`.
    pub unrecognized: Vec<String>,
    /// Tokens the resolution map said to keep in `className`.
    pub keep_in_class_name: Vec<String>,
}

/// Keep the token in `className`, acknowledged.
pub const TODO_KEEP: &str = "sz:keep";
/// Omit the token from the output entirely.
pub const TODO_REMOVE: &str = "sz:remove";
/// Not decided yet; the token stays unrecognised.
pub const TODO_PENDING: &str = "sz:todo";

/// The class tokens of a `className`, split where the engine splits one.
pub fn tokenize(class_name: &str) -> Vec<&str> {
    class_name
        .split(is_class_space)
        .filter(|token| !token.is_empty())
        .collect()
}

/// A token's variant chain and base class: `group-hover/sidebar:md:text-white`
/// is `[group-hover/sidebar, md]` and `text-white`. A colon inside brackets
/// or parens does not split.
pub fn extract_variants(token: &str) -> (Vec<&str>, &str) {
    let mut parts = Vec::new();
    let mut depth = 0_i32;
    let mut start = 0;
    for (index, character) in token.char_indices() {
        match character {
            '[' | '(' => depth += 1,
            ']' | ')' => depth -= 1,
            ':' if depth == 0 => {
                parts.push(&token[start..index]);
                start = index + 1;
            }
            _ => {}
        }
    }
    (parts, &token[start..])
}

/// The sz keys a variant nests under.
///
/// `hover` is `[hover]`; `group-hover/sidebar` is `[group, sidebar, hover]`;
/// `has-[:checked]` is `[has, checked]`; `@min-[475px]` is `[@min, 475px]`.
pub fn map_variant(variant: &str) -> Vec<String> {
    if variant.starts_with('@') {
        return map_container_variant(variant);
    }
    if variant.starts_with("group-") || variant.starts_with("peer-") {
        return map_group_peer_variant(variant);
    }
    if let Some(rest) = variant.strip_prefix("has-") {
        return map_has_variant(rest);
    }
    if let Some(rest) = variant.strip_prefix("not-") {
        return map_not_variant(rest);
    }
    for attribute in ["data", "aria", "supports", "min", "max"] {
        if let Some(rest) = variant
            .strip_prefix(attribute)
            .and_then(|rest| rest.strip_prefix('-'))
        {
            return vec![attribute.to_string(), unwrap_brackets(rest).to_string()];
        }
    }
    if wrapped(variant, '[', ']').is_some() {
        return vec![variant.to_string()];
    }
    vec![normalize_variant_key(variant)]
}

/// `@container`, `@md/sidebar`, `@min-[475px]`, `@max-md`.
fn map_container_variant(variant: &str) -> Vec<String> {
    if variant == "@container" {
        return vec!["@container".to_string()];
    }
    // A named container is one key, as Tailwind spells it: under a query, a
    // nested name is a variant.
    if let Some((query, name)) = variant.split_once('/') {
        return vec![format!("{}/{name}", normalize_variant_key(query))];
    }
    for range in ["@min", "@max"] {
        if let Some(inner) = variant
            .strip_prefix(range)
            .and_then(|rest| rest.strip_prefix("-["))
            .and_then(|rest| rest.strip_suffix(']'))
            .filter(|inner| !inner.is_empty())
        {
            return vec![range.to_string(), inner.to_string()];
        }
    }
    vec![normalize_variant_key(variant)]
}

/// `has-[img]`, `has-[:checked]`, `has-checked`: brackets and a leading
/// pseudo-selector colon are dropped, and a compound's variant takes its sz
/// spelling (`has-focus-visible` is `[has, focusVisible]`), as at the top
/// level.
fn map_has_variant(rest: &str) -> Vec<String> {
    let Some(selector) = wrapped(rest, '[', ']') else {
        return vec!["has".to_string(), normalize_variant_key(rest)];
    };
    vec![
        "has".to_string(),
        selector.strip_prefix(':').unwrap_or(selector).to_string(),
    ]
}

/// `not-hover`, `not-supports-[display:grid]`, `not-has-checked`.
fn map_not_variant(rest: &str) -> Vec<String> {
    if let Some(argument) = rest
        .strip_prefix("has-")
        .filter(|argument| reads_as_has_argument(argument))
    {
        let mut keys = vec!["not".to_string()];
        keys.extend(map_has_variant(argument));
        return keys;
    }
    if let Some(condition) = rest
        .strip_prefix("supports-[")
        .and_then(|condition| condition.strip_suffix(']'))
    {
        return vec![
            "not".to_string(),
            "supports".to_string(),
            condition.to_string(),
        ];
    }
    vec!["not".to_string(), normalize_variant_key(rest)]
}

/// Whether a `has-*` argument under `not-` reads back through `has`: the sz
/// key `map_has_variant` gives it lowers to the same `has-<argument>`
/// (`checked`, `focus-visible`, `[img]`). Anything else (a pseudo-class
/// `[:hover]`, an `aria-*` / `data-*` / `nth-*` / `in-*` compound, a
/// bracketed variant name `[checked]`, a capital) stays one `not` key, which
/// lowers back to the class as written (TASK-13.110 reads them all).
fn reads_as_has_argument(argument: &str) -> bool {
    map_has_variant(argument)
        .get(1)
        .is_some_and(|key| has_segment(key) == format!("has-{argument}"))
}

/// `group-hover`, `group-hover/sidebar`, `group-[.is-published]`,
/// `group-has-[a]`, `peer-checked/draft`: the type, the name when given,
/// then the state.
fn map_group_peer_variant(variant: &str) -> Vec<String> {
    let kind = if variant.starts_with("group-") {
        "group"
    } else {
        "peer"
    };
    let mut rest = &variant[kind.len() + 1..];
    let mut keys = vec![kind.to_string()];
    if let Some(slash) = find_top_level_slash(rest) {
        let name = &rest[slash + 1..];
        rest = &rest[..slash];
        if !name.is_empty() {
            keys.push(name.to_string());
        }
    }
    keys.extend(map_group_peer_state(rest));
    keys
}

/// The state part of a group or peer variant.
fn map_group_peer_state(state: &str) -> Vec<String> {
    if let Some(inner) = wrapped_state(state) {
        return vec![inner.to_string()];
    }
    for attribute in ["has", "data", "aria"] {
        if let Some(rest) = state
            .strip_prefix(attribute)
            .and_then(|rest| rest.strip_prefix('-'))
        {
            let argument = match wrapped_state(rest) {
                Some(inner) => inner.to_string(),
                // A `has` compound names a variant: its sz spelling, as at the
                // top level (`group-has-focus-visible` is `focusVisible`).
                None if attribute == "has" => normalize_variant_key(rest),
                None => rest.to_string(),
            };
            return vec![attribute.to_string(), argument];
        }
    }
    vec![normalize_variant_key(state)]
}

/// The inside of `[...]` or `(...)`.
fn wrapped_state(state: &str) -> Option<&str> {
    wrapped(state, '[', ']').or_else(|| wrapped(state, '(', ')'))
}

/// The inside of `[...]`, or the value itself when it is not bracketed.
fn unwrap_brackets(value: &str) -> &str {
    wrapped(value, '[', ']').unwrap_or(value)
}

/// The sz spelling of a variant: the reverse variant map's camelCase where
/// the spellings differ, the variant itself otherwise.
fn normalize_variant_key(variant: &str) -> String {
    reverse_variant(variant).unwrap_or(variant).to_string()
}

/// A parsed token: where it nests and what it sets.
struct ParsedToken {
    key_path: Vec<String>,
    prop: String,
    value: SzValue,
    css_property: Option<String>,
    extra: Option<(String, SzValue)>,
}

impl ParsedToken {
    /// The variant scope a CSS-property conflict is judged in.
    fn scope(&self) -> String {
        self.key_path.join("\0")
    }
}

fn parse_class_token(token: &str, judge: Judge<'_>) -> Option<ParsedToken> {
    let (variants, base_class) = extract_variants(token);
    let parsed = parse_class_judged(base_class, judge)?;
    // A key that takes every unknown value names itself as the property, so
    // two classes on it both stay in `className`, where both apply.
    let css_property = parsed
        .css_property
        .or_else(|| takes_unknown_values(&parsed.prop).then(|| parsed.prop.clone()));
    Some(ParsedToken {
        key_path: variants.into_iter().flat_map(map_variant).collect(),
        prop: parsed.prop,
        value: parsed.value,
        css_property,
        extra: parsed.extra.map(|extra| (extra.prop, extra.value)),
    })
}

/// The conversion in progress.
#[derive(Default)]
struct State {
    conversion: Conversion,
    /// Per variant scope, the token that set each CSS property.
    seen: HashMap<String, HashMap<String, String>>,
    /// Per variant scope, the CSS properties two tokens fought over.
    conflicted: HashMap<String, HashSet<String>>,
    /// Tokens that set a stand-alone keyword key or one of its groups, with
    /// the scope, the family (the stand-alone key) and where they were placed.
    grouped: Vec<Grouped>,
}

/// A token placed on a stand-alone keyword key or one of its group keys.
struct Grouped {
    scope: String,
    family: String,
    standalone: bool,
    key_path: Vec<String>,
    prop: String,
    token: String,
}

/// What a conversion consults besides the classes: the resolution map, and
/// who answers where one of migrate's tables would decide.
#[derive(Clone, Copy, Debug, Default)]
pub struct Lookup<'a> {
    /// The migration-resolution map, which answers for a token before the
    /// parser is asked.
    pub custom_map: Option<&'a SzObject>,
    /// The project's Tailwind, where it was asked.
    pub judge: Judge<'a>,
    /// The project's Tailwind prefix (`prefix(tw)`), when it sets one: a class
    /// is read with `<prefix>:` taken off its front, and one without it stays
    /// in `className`, since that Tailwind serves no unprefixed utility.
    pub prefix: Option<&'a str>,
}

impl<'a> Lookup<'a> {
    /// The resolution map alone, with every table question left to the table.
    #[must_use]
    pub fn map(custom_map: Option<&'a SzObject>) -> Self {
        Self {
            custom_map,
            ..Self::default()
        }
    }
}

/// Convert a whole `className` into one merged sz object, with the tokens
/// that stay in `className` and the ones the resolution map keeps there.
#[must_use]
pub fn class_name_to_sz_object(class_name: &str, custom_map: Option<&SzObject>) -> Conversion {
    class_name_to_sz_object_with(class_name, Lookup::map(custom_map))
}

/// [`class_name_to_sz_object`], with the project's Tailwind answering where a
/// table would, and its prefix read off each class.
///
/// Cost: linear in the bytes of `class_name`; the prefix is one comparison
/// per token.
#[must_use]
pub fn class_name_to_sz_object_with(class_name: &str, lookup: Lookup<'_>) -> Conversion {
    let mut state = State::default();
    for token in tokenize(class_name) {
        // The resolution map names the project's own classes, which carry no
        // Tailwind prefix, so it reads the token as written.
        if apply_custom_map_token(token, lookup, &mut state) {
            continue;
        }
        match unprefixed(token, lookup.prefix) {
            Some(utility) => apply_parsed_token(token, utility, lookup.judge, &mut state),
            None => state.conversion.unrecognized.push(token.to_string()),
        }
    }
    keep_standalone_conflicts_as_written(&mut state);
    put_wide_keys_first(&mut state.conversion.sz_object);
    state.conversion
}

/// Move a stand-alone keyword and its groups back to `className` when one
/// scope has both.
///
/// Between the classes, Tailwind's sort decides, not the order written: it puts
/// the stand-alone class after its groups, so `touch-pan-x touch-none` and
/// `touch-none touch-pan-x` both render `none`. An sz object decides by the
/// order written instead. Both stay as written, as two classes fighting over
/// one property do, so the page keeps rendering exactly as it did without
/// the migration depending on how Tailwind sorts its utilities.
fn keep_standalone_conflicts_as_written(state: &mut State) {
    let clashes = |entry: &Grouped| {
        state.grouped.iter().any(|other| {
            other.scope == entry.scope
                && other.family == entry.family
                && other.standalone != entry.standalone
        })
    };
    let moved: Vec<usize> = (0..state.grouped.len())
        .filter(|index| clashes(&state.grouped[*index]))
        .collect();
    for index in moved {
        let entry = &state.grouped[index];
        remove_nested(
            &mut state.conversion.sz_object,
            &entry.key_path,
            &entry.prop,
        );
        state.conversion.unrecognized.push(entry.token.clone());
    }
}

/// What a resolution-map entry asks for a token.
enum Action {
    /// Merge this object; the cascade is what a Tailwind entry could not
    /// convert and goes back to the caller as unrecognised.
    Sz(SzObject, Vec<String>),
    Keep,
    Remove,
    Unresolved,
}

/// Property names every JavaScript object answers `in` for, through its
/// prototype. A token spelled like one is found in any map, whatever the
/// map holds.
const OBJECT_PROTOTYPE_KEYS: &[&str] = &[
    "constructor",
    "hasOwnProperty",
    "isPrototypeOf",
    "propertyIsEnumerable",
    "toLocaleString",
    "toString",
    "valueOf",
    "__defineGetter__",
    "__defineSetter__",
    "__lookupGetter__",
    "__lookupSetter__",
];

/// The action a map holds for a token, if it holds one.
fn resolve_custom_map_entry(
    token: &str,
    custom_map: &SzObject,
    lookup: Lookup<'_>,
) -> Option<Action> {
    let Some(value) = custom_map.get(token) else {
        // `__proto__` is an object — `Object.prototype` — with nothing
        // enumerable to merge; the other inherited names are functions.
        if token == "__proto__" {
            return Some(Action::Sz(SzObject::new(), Vec::new()));
        }
        return OBJECT_PROTOTYPE_KEYS
            .contains(&token)
            .then_some(Action::Unresolved);
    };
    Some(match value {
        SzValue::Object(object) => Action::Sz(object.clone(), Vec::new()),
        SzValue::String(text) => match text.as_str() {
            TODO_KEEP => Action::Keep,
            TODO_REMOVE => Action::Remove,
            TODO_PENDING => Action::Unresolved,
            tailwind => resolve_custom_map_string(tailwind, lookup),
        },
        _ => Action::Unresolved,
    })
}

/// A Tailwind class string in the map converts on its own, without the map,
/// and counts only if something in it converted. It is read under the
/// project's prefix, as the classes in the source are: it names classes that
/// Tailwind serves.
fn resolve_custom_map_string(tailwind: &str, lookup: Lookup<'_>) -> Action {
    let inner = class_name_to_sz_object_with(
        tailwind,
        Lookup {
            custom_map: None,
            ..lookup
        },
    );
    if inner.sz_object.is_empty() {
        return Action::Unresolved;
    }
    Action::Sz(inner.sz_object, inner.unrecognized)
}

/// Apply the map's answer for a token; `false` when the map has none.
fn apply_custom_map_token(token: &str, lookup: Lookup<'_>, state: &mut State) -> bool {
    let Some(action) = lookup
        .custom_map
        .and_then(|map| resolve_custom_map_entry(token, map, lookup))
    else {
        return false;
    };
    match action {
        Action::Sz(object, cascade) => {
            // `Object.assign`: the map's keys in JavaScript's order, each
            // replacing what the sz object already had under it.
            for (key, value) in object.js_ordered() {
                state
                    .conversion
                    .sz_object
                    .insert(key.clone(), value.clone());
            }
            state.conversion.unrecognized.extend(cascade);
        }
        Action::Keep => state.conversion.keep_in_class_name.push(token.to_string()),
        Action::Remove => {}
        Action::Unresolved => state.conversion.unrecognized.push(token.to_string()),
    }
    true
}

/// The class a token names under the project's prefix: the token without
/// `<prefix>:` when the project sets one, `None` when the token lacks it. An
/// empty prefix is none.
fn unprefixed<'t>(token: &'t str, prefix: Option<&str>) -> Option<&'t str> {
    prefix
        .filter(|prefix| !prefix.is_empty())
        .map_or(Some(token), |prefix| {
            token
                .strip_prefix(prefix)
                .and_then(|rest| rest.strip_prefix(':'))
        })
}

/// Place one class, unless it fights an earlier class over a CSS property in
/// the same scope, in which case both stay in `className`: `utility` is what
/// is read, `token` what the element keeps there.
fn apply_parsed_token(token: &str, utility: &str, judge: Judge<'_>, state: &mut State) {
    let Some(parsed) = parse_class_token(utility, judge) else {
        state.conversion.unrecognized.push(token.to_string());
        return;
    };
    let scope = parsed.scope();

    if let Some(css_property) = &parsed.css_property {
        if state
            .conflicted
            .get(&scope)
            .is_some_and(|properties| properties.contains(css_property))
        {
            state.conversion.unrecognized.push(token.to_string());
            return;
        }
        let previous = state
            .seen
            .get(&scope)
            .and_then(|properties| properties.get(css_property))
            .filter(|previous| previous.as_str() != token)
            .cloned();
        if let Some(previous) = previous {
            state
                .conflicted
                .entry(scope)
                .or_default()
                .insert(css_property.clone());
            state.conversion.unrecognized.push(previous);
            state.conversion.unrecognized.push(token.to_string());
            remove_nested(
                &mut state.conversion.sz_object,
                &parsed.key_path,
                &parsed.prop,
            );
            return;
        }
        state
            .seen
            .entry(scope.clone())
            .or_default()
            .insert(css_property.clone(), token.to_string());
    }

    if let Some((family, standalone)) = keyword_family(&parsed.prop, &parsed.value) {
        state.grouped.push(Grouped {
            scope,
            family: family.to_string(),
            standalone,
            key_path: parsed.key_path.clone(),
            prop: parsed.prop.clone(),
            token: token.to_string(),
        });
    }
    set_nested(
        &mut state.conversion.sz_object,
        &parsed.key_path,
        &parsed.prop,
        parsed.value,
    );
    if let Some((prop, value)) = parsed.extra {
        set_nested(
            &mut state.conversion.sz_object,
            &parsed.key_path,
            &prop,
            value,
        );
    }
}

/// The keyword family a class belongs to, named by the key that holds its
/// stand-alone keyword, and whether the class is that keyword: one that
/// replaces the whole property the other keys of the family build up.
///
/// `scale`, `translate` and `transform` hold theirs beside other values. The
/// keywords replace what an axis sets, and so does an arbitrary `scale` or
/// `transform`, which Tailwind writes to the property itself. `scale-50` sets
/// each axis instead, and `COVERED_KEYS` orders that.
fn keyword_family<'p>(prop: &'p str, value: &SzValue) -> Option<(&'p str, bool)> {
    if global_keyword_groups(prop).is_some() {
        return Some((prop, true));
    }
    match (prop, value) {
        ("scale" | "transform", SzValue::String(_)) => Some((prop, true)),
        ("translate", SzValue::String(text)) => {
            matches!(text.trim_end_matches('!'), "none" | "3d").then_some((prop, true))
        }
        ("scaleX" | "scaleY" | "scaleZ", _) => Some(("scale", false)),
        ("translateX" | "translateY" | "translateZ", _) => Some(("translate", false)),
        ("rotateX" | "rotateY" | "rotateZ" | "skewX" | "skewY", _) => Some(("transform", false)),
        _ => global_keyword_for_group(prop).map(|global| (global, false)),
    }
}

/// Set `prop` under the variant path, creating objects on the way and
/// replacing anything that is not an object. An array on the path swallows
/// the write, as a JavaScript array would hold a property JSON never prints.
fn set_nested(object: &mut SzObject, key_path: &[String], prop: &str, value: SzValue) {
    let mut current = object;
    for key in key_path {
        let slot = current
            .entry(key.clone())
            .or_insert_with(|| SzValue::Object(SzObject::new()));
        if matches!(slot, SzValue::Array(_)) {
            return;
        }
        if !matches!(slot, SzValue::Object(_)) {
            *slot = SzValue::Object(SzObject::new());
        }
        let SzValue::Object(next) = slot else { return };
        current = next;
    }
    match (current.get_mut(prop), value) {
        (Some(SzValue::Object(existing)), SzValue::Object(incoming))
            if MASK_SLOTS.contains(&prop) =>
        {
            merge_objects(existing, incoming);
        }
        (_, value) => {
            current.insert(prop.to_string(), value);
        }
    }
}

/// The mask layers, whose utilities each set one member: `mask-b-from-20%`
/// and `mask-b-to-80%` are one `maskLinear: { b: { from, to } }`, not a
/// later object replacing an earlier one.
const MASK_SLOTS: [&str; 3] = ["maskLinear", "maskRadial", "maskConic"];

/// Merge `incoming` into `existing`, member by member; a member both hold as
/// an object merges too, anything else is replaced by the later value.
fn merge_objects(existing: &mut SzObject, incoming: SzObject) {
    for (key, value) in incoming.0 {
        match (existing.get_mut(&key), value) {
            (Some(SzValue::Object(inner)), SzValue::Object(next)) => merge_objects(inner, next),
            (_, value) => {
                existing.insert(key, value);
            }
        }
    }
}

/// Remove `prop` under the variant path, then every object the removal
/// left empty. A path that does not lead through objects removes nothing.
fn remove_nested(object: &mut SzObject, key_path: &[String], prop: &str) {
    let Some((key, rest)) = key_path.split_first() else {
        object.shift_remove(prop);
        return;
    };
    let Some(SzValue::Object(child)) = object.get_mut(key) else {
        return;
    };
    remove_nested(child, rest, prop);
    if child.is_empty() {
        object.shift_remove(key);
    }
}

#[cfg(test)]
mod tests {
    use super::{class_name_to_sz_object_with, extract_variants, map_variant, tokenize, Lookup};

    /// A class string read under the project's Tailwind prefix: the sz
    /// object as JSON, and the tokens left in `className`.
    fn prefixed(prefix: &str, class_name: &str) -> (String, Vec<String>) {
        let conversion = class_name_to_sz_object_with(
            class_name,
            Lookup {
                prefix: Some(prefix),
                ..Lookup::default()
            },
        );
        (
            serde_json::to_string(&conversion.sz_object).expect("an sz object serialises"),
            conversion.unrecognized,
        )
    }

    #[test]
    fn a_prefixed_project_reads_its_prefix_off_the_front_of_each_class() {
        // Tailwind v4 writes the prefix first, before every variant, the sign
        // and the important mark.
        assert_eq!(
            prefixed(
                "tw",
                "tw:p-4 tw:hover:bg-red-500 tw:-m-1 tw:md:flex tw:mt-2!"
            ),
            (
                r#"{"p":4,"hover":{"bg":"red-500"},"m":-1,"md":{"display":"flex"},"mt":"2!"}"#
                    .to_string(),
                Vec::<String>::new()
            )
        );
    }

    #[test]
    fn a_prefix_is_a_whole_segment_and_an_empty_one_is_none() {
        // `tw` alone and `twx:` are not `tw:`; an empty prefix sets nothing,
        // rather than leaving every class unread.
        assert_eq!(
            prefixed("tw", "tw twx:p-4 tw:p-4"),
            (
                r#"{"p":4}"#.to_string(),
                vec!["tw".to_string(), "twx:p-4".to_string()]
            )
        );
        assert_eq!(
            prefixed("", "p-4 hover:flex"),
            (
                r#"{"p":4,"hover":{"display":"flex"}}"#.to_string(),
                Vec::<String>::new()
            )
        );
    }

    #[test]
    fn a_prefixed_project_leaves_an_unprefixed_class_as_written() {
        // The project's Tailwind serves no `p-2`, so the element keeps it
        // exactly as it was; a variant named like the prefix is no prefix.
        assert_eq!(
            prefixed("tw", "tw:p-4 p-2 hover:tw:flex"),
            (
                r#"{"p":4}"#.to_string(),
                vec!["p-2".to_string(), "hover:tw:flex".to_string()]
            )
        );
    }

    /// `map_variant` answers owned strings; compare against literals.
    fn mapped(variant: &str) -> Vec<String> {
        map_variant(variant)
    }

    #[test]
    fn tokenize_splits_where_a_browser_splits_a_class_attribute() {
        assert_eq!(
            tokenize("p-4 bg-blue-500 flex"),
            ["p-4", "bg-blue-500", "flex"]
        );
        assert_eq!(tokenize("  p-4   bg-blue-500  "), ["p-4", "bg-blue-500"]);
        assert_eq!(tokenize("p-4"), ["p-4"]);
        assert_eq!(tokenize(""), [] as [&str; 0]);
        assert_eq!(tokenize("   "), [] as [&str; 0]);
        // Where a browser splits a `class` attribute: ASCII whitespace only, so
        // neither a NEL nor an NBSP nor a BOM splits.
        assert_eq!(tokenize("p-4\tm-2\nflex"), ["p-4", "m-2", "flex"]);
        assert_eq!(tokenize("p-4\u{0085}m-2"), ["p-4\u{0085}m-2"]);
        assert_eq!(tokenize("p-4\u{00A0}m-2"), ["p-4\u{00A0}m-2"]);
        assert_eq!(
            tokenize("content-[a\u{FEFF}b] p-4"),
            ["content-[a\u{FEFF}b]", "p-4"]
        );
    }

    #[test]
    fn extract_variants_splits_on_colons_outside_brackets() {
        assert_eq!(extract_variants("p-4"), (vec![], "p-4"));
        assert_eq!(
            extract_variants("hover:bg-blue-500"),
            (vec!["hover"], "bg-blue-500")
        );
        assert_eq!(
            extract_variants("md:hover:bg-blue-500"),
            (vec!["md", "hover"], "bg-blue-500")
        );
    }

    #[test]
    fn extract_variants_keeps_a_bracketed_colon_inside_its_variant() {
        // A colon inside brackets belongs to the variant's own syntax, so
        // splitting on it would tear `supports-[display:grid]` in half.
        assert_eq!(
            extract_variants("supports-[display:grid]:grid"),
            (vec!["supports-[display:grid]"], "grid")
        );
        assert_eq!(
            extract_variants("aria-[current=page]:font-bold"),
            (vec!["aria-[current=page]"], "font-bold")
        );
        assert_eq!(
            extract_variants("not-supports-[display:grid]:flex"),
            (vec!["not-supports-[display:grid]"], "flex")
        );
    }

    #[test]
    fn extract_variants_walks_bytes_without_cutting_a_character() {
        // The scan is byte-indexed; a multi-byte character inside a variant
        // must not be split, and the base class keeps its own.
        assert_eq!(
            extract_variants(r#"data-[icon=🧭:active]:content-["🚀"]"#),
            (vec!["data-[icon=🧭:active]"], r#"content-["🚀"]"#)
        );
    }

    #[test]
    fn extract_variants_reads_named_groups_data_attributes_and_container_queries() {
        assert_eq!(
            extract_variants("group-hover/sidebar:text-white"),
            (vec!["group-hover/sidebar"], "text-white")
        );
        assert_eq!(
            extract_variants("data-[active]:bg-blue-500"),
            (vec!["data-[active]"], "bg-blue-500")
        );
        assert_eq!(
            extract_variants("min-[320px]:text-center"),
            (vec!["min-[320px]"], "text-center")
        );
        assert_eq!(extract_variants("@md:flex"), (vec!["@md"], "flex"));
        assert_eq!(
            extract_variants("@md/sidebar:block"),
            (vec!["@md/sidebar"], "block")
        );
        assert_eq!(
            extract_variants("@min-[475px]:flex"),
            (vec!["@min-[475px]"], "flex")
        );
    }

    #[test]
    fn map_variant_passes_a_single_word_variant_through() {
        for variant in [
            "hover",
            "focus",
            "active",
            "disabled",
            "first",
            "last",
            "odd",
            "even",
            "before",
            "after",
            "placeholder",
            "dark",
            "light",
            "sm",
            "md",
            "lg",
            "xl",
            "2xl",
        ] {
            assert_eq!(mapped(variant), [variant], "{variant}");
        }
    }

    #[test]
    fn map_variant_camel_cases_a_multi_word_variant() {
        // The sz key is a JavaScript identifier, so the hyphenated Tailwind
        // spelling cannot survive as-is.
        for (variant, key) in [
            ("focus-within", "focusWithin"),
            ("focus-visible", "focusVisible"),
            ("first-of-type", "firstOfType"),
            ("last-of-type", "lastOfType"),
            ("motion-reduce", "motionReduce"),
            ("motion-safe", "motionSafe"),
            ("placeholder-shown", "placeholderShown"),
            ("read-only", "readOnly"),
        ] {
            assert_eq!(mapped(variant), [key], "{variant}");
        }
    }

    #[test]
    fn map_variant_nests_group_and_peer_and_puts_the_name_before_the_state() {
        for (variant, keys) in [
            ("group-hover", vec!["group", "hover"]),
            ("group-hover/sidebar", vec!["group", "sidebar", "hover"]),
            ("peer-checked", vec!["peer", "checked"]),
            ("peer-checked/draft", vec!["peer", "draft", "checked"]),
            ("group-[.is-published]", vec!["group", ".is-published"]),
            ("group-has-[a]", vec!["group", "has", "a"]),
            ("group-focus-within", vec!["group", "focusWithin"]),
            (
                "peer-focus-visible/label",
                vec!["peer", "label", "focusVisible"],
            ),
        ] {
            assert_eq!(mapped(variant), keys, "{variant}");
        }
    }

    #[test]
    fn map_variant_reads_a_data_or_aria_attribute_with_or_without_brackets() {
        // Tailwind v4 allows dropping the brackets for a bare attribute name,
        // so both spellings have to land on the same sz key path.
        for (variant, keys) in [
            ("group-data-[active]", vec!["group", "data", "active"]),
            ("group-data-active", vec!["group", "data", "active"]),
            ("group-data-open", vec!["group", "data", "open"]),
            ("group-data-closed", vec!["group", "data", "closed"]),
            ("group-data-disabled", vec!["group", "data", "disabled"]),
            ("group-data-[open]", vec!["group", "data", "open"]),
            (
                "group-data-[state=open]",
                vec!["group", "data", "state=open"],
            ),
            (
                "group-data-[active='true']",
                vec!["group", "data", "active='true'"],
            ),
            (
                "group-data-[orientation=horizontal]",
                vec!["group", "data", "orientation=horizontal"],
            ),
            ("group-aria-checked", vec!["group", "aria", "checked"]),
            ("group-aria-expanded", vec!["group", "aria", "expanded"]),
            (
                "group-aria-[current=page]",
                vec!["group", "aria", "current=page"],
            ),
            ("peer-data-[active]", vec!["peer", "data", "active"]),
            ("peer-data-active", vec!["peer", "data", "active"]),
            // Only a `has` compound names a variant; a data attribute keeps
            // its name even when a variant is spelled the same.
            (
                "group-data-focus-visible",
                vec!["group", "data", "focus-visible"],
            ),
            ("peer-data-[state=open]", vec!["peer", "data", "state=open"]),
            ("data-[active]", vec!["data", "active"]),
            ("data-[state=open]", vec!["data", "state=open"]),
            ("aria-checked", vec!["aria", "checked"]),
            ("aria-[current=page]", vec!["aria", "current=page"]),
        ] {
            assert_eq!(mapped(variant), keys, "{variant}");
        }
    }

    #[test]
    fn map_variant_unwraps_has_not_supports_and_the_breakpoint_forms() {
        for (variant, keys) in [
            ("has-[img]", vec!["has", "img"]),
            ("has-[:checked]", vec!["has", "checked"]),
            ("has-checked", vec!["has", "checked"]),
            ("has-focus-visible", vec!["has", "focusVisible"]),
            (
                "group-has-focus-visible",
                vec!["group", "has", "focusVisible"],
            ),
            ("not-hover", vec!["not", "hover"]),
            ("not-first", vec!["not", "first"]),
            ("not-has-checked", vec!["not", "has", "checked"]),
            ("not-has-focus-visible", vec!["not", "has", "focusVisible"]),
            ("not-has-[img]", vec!["not", "has", "img"]),
            ("not-has-[:hover]", vec!["not", "has-[:hover]"]),
            ("not-has-aria-checked", vec!["not", "has-aria-checked"]),
            ("not-has-data-[x]", vec!["not", "has-data-[x]"]),
            ("not-has-[checked]", vec!["not", "has-[checked]"]),
            ("not-has-nth-3", vec!["not", "has-nth-3"]),
            ("not-has-in-focus", vec!["not", "has-in-focus"]),
            ("not-has-Checked", vec!["not", "has-Checked"]),
            ("not-has-", vec!["not", "has-"]),
            // An empty bracket reads back either way: `has-[]`.
            ("not-has-[]", vec!["not", "has", ""]),
            ("not-has-[>img]", vec!["not", "has", ">img"]),
            (
                "group-has-checked/card",
                vec!["group", "card", "has", "checked"],
            ),
            (
                "not-supports-[display:grid]",
                vec!["not", "supports", "display:grid"],
            ),
            ("supports-[display:grid]", vec!["supports", "display:grid"]),
            ("min-[320px]", vec!["min", "320px"]),
            ("max-[600px]", vec!["max", "600px"]),
            ("min-md", vec!["min", "md"]),
        ] {
            assert_eq!(mapped(variant), keys, "{variant}");
        }
    }

    #[test]
    fn map_variant_keeps_a_container_query_and_an_arbitrary_selector_whole() {
        for (variant, keys) in [
            ("@md", vec!["@md"]),
            ("@md/sidebar", vec!["@md/sidebar"]),
            ("@container/main", vec!["@container/main"]),
            ("@min-[475px]", vec!["@min", "475px"]),
            ("@container", vec!["@container"]),
            ("[&>span]", vec!["[&>span]"]),
        ] {
            assert_eq!(mapped(variant), keys, "{variant}");
        }
    }

    #[test]
    fn the_utilities_of_one_mask_layer_merge_and_other_objects_are_replaced() {
        let object = |classes: &str| {
            let converted = super::class_name_to_sz_object(classes, None);
            serde_json::to_string(&super::SzValue::Object(converted.sz_object))
                .expect("an sz object serialises")
        };
        assert_eq!(
            object("mask-b-from-20% mask-b-to-80% mask-linear-45 mask-b-from-30%"),
            r#"{"maskLinear":{"b":{"from":"30%","to":"80%"},"angle":45}}"#
        );
        // A member one class sets as a value and another as an object is the later.
        assert_eq!(
            object("mask-x-from-(--p) mask-x-from-20%"),
            r#"{"maskLinear":{"x":{"from":"20%"}}}"#
        );
        // Outside the mask layers the later object replaces the earlier.
        assert_eq!(
            object("bg-linear-45 bg-radial"),
            r#"{"bgImg":{"gradient":"radial"}}"#
        );
    }

    #[test]
    fn a_standalone_keyword_beside_its_group_stays_in_class_name() {
        let converted = super::class_name_to_sz_object(
            "touch-pan-x p-4 touch-none md:contain-paint contain-strict md:contain-none",
            None,
        );
        assert_eq!(
            converted.unrecognized,
            [
                "touch-pan-x",
                "touch-none",
                "md:contain-paint",
                "md:contain-none"
            ]
        );
        // A different scope is a different object: `contain-strict` alone at
        // the base scope converts.
        let object = serde_json::to_string(&super::SzValue::Object(converted.sz_object))
            .expect("an sz object serialises");
        assert_eq!(object, r#"{"p":4,"contain":"strict"}"#);
    }

    #[test]
    fn a_whole_transform_value_beside_an_axis_stays_in_class_name() {
        for classes in [
            "scale-none -scale-x-50",
            "scale-z-75 scale-[1.5]",
            "translate-none! translate-x-1",
            "-translate-z-1 translate-3d",
            "skew-y-3 transform-gpu",
            "rotate-x-45 transform-none",
        ] {
            let converted = super::class_name_to_sz_object(classes, None);
            assert!(converted.sz_object.is_empty(), "{classes}");
            assert_eq!(converted.unrecognized.join(" "), classes);
        }
        // `scale-50` and `translate-1/2` set each axis, so the sz object can
        // hold both: the wider key goes first.
        for classes in [
            "scale-50 scale-x-75",
            "translate-1/2 translate-x-4",
            "scale-y-75 rotate-x-45",
        ] {
            let converted = super::class_name_to_sz_object(classes, None);
            assert!(converted.unrecognized.is_empty(), "{classes}");
            assert_eq!(converted.sz_object.len(), 2, "{classes}");
        }
    }
}
