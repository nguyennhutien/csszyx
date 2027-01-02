//! A whole `className` to one sz object.
//!
//! Each token splits into its variant chain and base class; the base class
//! goes through the class parser, the variants become the keys the value
//! nests under. An sz key holds one value, so two classes that set the same
//! thing in the same variant scope — `block flex`, `p-4 p-2` — both stay in
//! `className` rather than migrate picking one. A migration-resolution map,
//! when given, answers for a token before the parser is asked.

use std::collections::{HashMap, HashSet};

use super::class_parser::{find_top_level_slash, parse_class_judged};
use super::class_rules::wrapped;
use super::property_keys::keys_covering;
use super::stylesheet_order::{one_property_key, put_wide_keys_first, COVERED_KEYS};
use super::value::{is_class_space, SzObject, SzValue};
use super::verdict::Judge;
use crate::transform::generated::diagnostic_codes::MAX_SOURCE_NESTING_DEPTH;
use crate::transform::generated::migrate_tables::reverse_variant;
use crate::transform::generated::tables::{
    global_keyword_for_group, global_keyword_groups, property_prefix,
};
use crate::transform::lower::{has_segment, is_attribute_selector, variant_chain_prefix, SzLevel};
use crate::transform::{StaticSzObject, StaticSzProperty, StaticSzValue, TextSpan};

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
    /// Tokens that stay in `className` on purpose: the ones the resolution
    /// map keeps, and a marker beside the variants of its key.
    pub keep_in_class_name: Vec<String>,
    /// What `className` holds afterwards: the tokens of both lists above, in
    /// the order they were written.
    #[serde(skip)]
    pub class_name: Vec<String>,
}

impl Conversion {
    /// Leave a token in `className`, to be dealt with.
    fn leave(&mut self, token: String) {
        self.class_name.push(token.clone());
        self.unrecognized.push(token);
    }

    /// Keep a token in `className`, where it belongs.
    fn keep(&mut self, token: String) {
        self.class_name.push(token.clone());
        self.keep_in_class_name.push(token);
    }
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
/// `has-[img]` is `[has, img]`; `@min-[475px]` is `[@min, 475px]`.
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

/// The sz key of the selector a `has`, `group` or `peer` variant holds: an
/// element, a class, an id or an attribute alone, or any other in the brackets
/// of a custom selector (`input:disabled` is `[input:disabled]`).
///
/// Cost: linear in the selector.
fn selector_key(selector: &str) -> String {
    let name = selector.strip_prefix(['.', '#']).unwrap_or(selector);
    let alone = name
        .bytes()
        .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-');
    if alone || (is_attribute_selector(selector) && selector.find(']') == Some(selector.len() - 1))
    {
        selector.to_string()
    } else {
        format!("[{selector}]")
    }
}

/// `has-[img]`, `has-checked`: a selector takes the key [`selector_key`]
/// gives it, and a state takes its sz spelling (`has-focus-visible`
/// is `[has, focusVisible]`), as at the top level.
fn map_has_variant(rest: &str) -> Vec<String> {
    let key = wrapped(rest, '[', ']').map_or_else(|| normalize_variant_key(rest), selector_key);
    vec!["has".to_string(), key]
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
/// (`checked`, `focus-visible`, `[img]`). Anything else (an
/// `aria-*` / `data-*` / `nth-*` / `in-*` compound, a bracketed variant name
/// `[checked]`, a capital) stays one `not` key, which lowers back to the class
/// as written.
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
        return vec![selector_key(inner)];
    }
    for attribute in ["has", "data", "aria"] {
        if let Some(rest) = state
            .strip_prefix(attribute)
            .and_then(|rest| rest.strip_prefix('-'))
        {
            let argument = match wrapped_state(rest) {
                Some(inner) if attribute == "has" => selector_key(inner),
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
    extra: Option<(String, SzValue)>,
}

impl ParsedToken {
    /// Whether two tokens of one scope write the same sz entries.
    fn writes_as(&self, other: &Self) -> bool {
        self.prop == other.prop && self.value == other.value && self.extra == other.extra
    }

    /// What the class sets, one name each: two classes of a scope that share
    /// one and are not the same class cannot both be in its sz object.
    fn names(&self) -> Vec<String> {
        let mut names = Vec::new();
        if MASK_SLOTS.contains(&self.prop.as_str()) {
            push_mask_parts(self.prop.clone(), &self.value, &mut names);
        } else {
            names.push(one_property_key(&self.prop).to_string());
        }
        names.extend(self.extra.iter().map(|(prop, _)| prop.clone()));
        names
    }

    /// Write the class into the sz object, under its variants.
    fn place(self, object: &mut SzObject) {
        set_nested(object, &self.key_path, &self.prop, self.value);
        if let Some((prop, value)) = self.extra {
            set_nested(object, &self.key_path, &prop, value);
        }
    }
}

/// Name the parts of a mask layer that `value` sets at `path`. A side names
/// each edge it covers, and a stop written as a plain value takes the place
/// of its position and its colour.
fn push_mask_parts(path: String, value: &SzValue, names: &mut Vec<String>) {
    let SzValue::Object(members) = value else {
        names.extend([format!("{path} at"), format!("{path} color"), path]);
        return;
    };
    for (member, inner) in members.iter() {
        let edges = match member.as_str() {
            "x" => vec!["l", "r"],
            "y" => vec!["t", "b"],
            other => vec![other],
        };
        for edge in edges {
            push_mask_parts(format!("{path} {edge}"), inner, names);
        }
    }
}

/// Whether the sz keys of a class's variants write those variants back.
///
/// `has-data-open` has no sz key of its own: as `has: { 'data-open': … }` it
/// writes `has-[data-open]`, which tests for an element of that name. Nor do
/// keys nested deeper than the build reads a file.
///
/// Cost: one lowering of an object as deep as the key path, which that limit
/// bounds.
fn variants_come_back(variants: &[&str], key_path: &[String]) -> bool {
    if variants.is_empty() {
        return true;
    }
    if key_path.len() > MAX_SOURCE_NESTING_DEPTH {
        return false;
    }
    let written = variant_chain_prefix(|leaf| {
        key_path
            .iter()
            .rev()
            .fold(leaf, |inner, key| StaticSzObject {
                properties: vec![StaticSzProperty {
                    key: key.clone(),
                    span: TextSpan { start: 0, end: 0 },
                    value: StaticSzValue::Object(inner),
                }],
            })
    });
    let variants: Vec<String> = variants
        .iter()
        .map(|variant| with_bracketed_name(variant))
        .collect();
    written == Some(variants.join(":"))
}

/// A variant with the name under `data-` or `supports-` in brackets, as the
/// lowering writes it: `data-open` and `data-[open]` are one selector.
///
/// Only for letters, digits and `-`. In brackets `_` is a space, and Tailwind
/// 4.1 on reads `data-side=left` as no class.
fn with_bracketed_name(variant: &str) -> String {
    let (state, scope_name) =
        find_top_level_slash(variant).map_or((variant, ""), |slash| variant.split_at(slash));
    for attribute in ["data-", "group-data-", "peer-data-", "supports-"] {
        let name = state.strip_prefix(attribute).filter(|name| {
            !name.is_empty()
                && name
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
        });
        if let Some(name) = name {
            return format!("{attribute}[{name}]{scope_name}");
        }
    }
    variant.to_string()
}

fn parse_class_token(token: &str, judge: Judge<'_>) -> Option<ParsedToken> {
    let (variants, base_class) = extract_variants(token);
    let key_path: Vec<String> = variants.iter().copied().flat_map(map_variant).collect();
    if !variants_come_back(&variants, &key_path) {
        return None;
    }
    let parsed = parse_class_judged(base_class, judge)?;
    Some(ParsedToken {
        key_path,
        prop: parsed.prop,
        value: parsed.value,
        extra: parsed.extra.map(|extra| (extra.prop, extra.value)),
    })
}

/// Where a token goes.
enum Reading {
    /// Into the sz object, unless another class of its scope sets the same.
    Class(ParsedToken),
    /// What the resolution map has for it, in its place: an sz object, and the
    /// classes of a Tailwind entry that stay in `className`.
    Mapped(Conversion),
    /// Stays in `className`, acknowledged.
    Keep,
    /// Nowhere: the resolution map drops it.
    Remove,
    /// Stays in `className`, for want of a reading.
    Unread,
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
    /// The top-level keys of the sz object the element already has.
    pub sz_keys: &'a [String],
    /// Whether something else of the element, such as its sz object, sets a
    /// font size with no line height where this class list's `text-sm/6` would
    /// reach it ([`contest_split_sizes`]).
    pub size_alone: bool,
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
    let tokens = tokenize(class_name);
    let mut readings: Vec<Reading> = tokens
        .iter()
        .map(|token| read_token(token, lookup))
        .collect();
    keep_markers(&mut readings, lookup);
    let contested = contested(&tokens, &readings, lookup);

    let mut conversion = Conversion::default();
    for ((token, reading), contested) in tokens.into_iter().zip(readings).zip(contested) {
        match reading {
            Reading::Class(class) if !contested => class.place(&mut conversion.sz_object),
            Reading::Class(_) | Reading::Unread => conversion.leave(token.to_string()),
            Reading::Mapped(mapped) => {
                merge_layer(
                    &mut conversion.sz_object,
                    &mapped.sz_object,
                    SzLevel::SzKeys,
                );
                conversion.unrecognized.extend(mapped.unrecognized);
                conversion
                    .keep_in_class_name
                    .extend(mapped.keep_in_class_name);
                conversion.class_name.extend(mapped.class_name);
            }
            Reading::Keep => conversion.keep(token.to_string()),
            Reading::Remove => {}
        }
    }
    put_wide_keys_first(&mut conversion.sz_object);
    conversion
}

/// Read one token: by the resolution map, which names the project's own
/// classes and so reads it as written, then as a class under the project's
/// prefix.
fn read_token(token: &str, lookup: Lookup<'_>) -> Reading {
    lookup
        .custom_map
        .and_then(|map| resolve_custom_map_entry(token, map, lookup))
        .or_else(|| {
            let utility = unprefixed(token, lookup.prefix)?;
            parse_class_token(utility, lookup.judge).map(Reading::Class)
        })
        .unwrap_or(Reading::Unread)
}

/// Keep the `group` and `peer/<name>` markers in `className` when something
/// else has their key: a variant of it (`group group-hover:p-4`), another name
/// (`group/row group/item`), or the sz object the element already has. An sz
/// key cannot say both, and a marker has no CSS that could override the sz
/// object from there.
///
/// Cost: linear in the classes.
fn keep_markers(readings: &mut [Reading], lookup: Lookup<'_>) {
    for kind in ["group", "peer"] {
        let mut taken = lookup.sz_keys.iter().any(|key| key == kind);
        let mut markers: Vec<(usize, SzValue)> = Vec::new();
        for (index, reading) in readings.iter().enumerate() {
            let value = match reading {
                Reading::Class(class) => match class.key_path.first() {
                    Some(variant) => {
                        taken |= variant == kind;
                        continue;
                    }
                    None if class.prop == kind => &class.value,
                    None => continue,
                },
                Reading::Mapped(mapped) => match mapped.sz_object.get(kind) {
                    Some(SzValue::Object(_)) => {
                        taken = true;
                        continue;
                    }
                    Some(value @ (SzValue::Bool(true) | SzValue::String(_))) => value,
                    _ => continue,
                },
                _ => continue,
            };
            taken |= markers.first().is_some_and(|(_, first)| first != value);
            markers.push((index, value.clone()));
        }
        if !taken {
            continue;
        }
        for (index, name) in markers {
            if let Reading::Mapped(mapped) = &mut readings[index] {
                mapped.sz_object.shift_remove(kind);
                mapped.keep(marker_class(kind, &name, lookup.prefix));
            } else {
                readings[index] = Reading::Keep;
            }
        }
    }
}

/// The class of a marker, as the project writes it.
fn marker_class(kind: &str, name: &SzValue, prefix: Option<&str>) -> String {
    let mut class = prefix
        .filter(|prefix| !prefix.is_empty())
        .map_or_else(String::new, |prefix| format!("{prefix}:"));
    class.push_str(kind);
    if let SzValue::String(name) = name {
        class.push('/');
        class.push_str(name);
    }
    class
}

/// Which classes stay in `className` because the sz object could not show
/// what they show together; one answer per reading.
///
/// An sz object decides by the order it is written and a key holds one value,
/// while between classes Tailwind's sort decides: `p-4 p-2` and `p-2 p-4` both
/// show `p-4`. Classes that set the same thing in one scope stay as written,
/// so the page keeps rendering as it did without the migration depending on
/// how Tailwind sorts its utilities. So does a stand-alone keyword beside the
/// groups it replaces (`touch-pan-x touch-none`), and a key that covers a class
/// left in `className`, since the build lets an sz class override it there.
///
/// Cost: linear in what the classes set, plus one pass over `COVERED_KEYS`
/// per scope that has such a class.
fn contested(tokens: &[&str], readings: &[Reading], lookup: Lookup<'_>) -> Vec<bool> {
    let mut scopes: HashMap<&[String], Vec<(usize, &ParsedToken)>> = HashMap::new();
    for (index, reading) in readings.iter().enumerate() {
        if let Reading::Class(class) = reading {
            scopes
                .entry(&class.key_path)
                .or_default()
                .push((index, class));
        }
    }
    let mut contested = vec![false; readings.len()];
    let covering = keys_covering_what_stays(tokens, readings, lookup.prefix);
    for (path, classes) in &scopes {
        contest_rivals(classes, &mut contested);
        if let Some(keys) = covering.get(*path) {
            for (index, class) in classes {
                let second = class.extra.as_ref().map(|(key, _)| key.as_str());
                contested[*index] |= keys.contains(class.prop.as_str())
                    || second.is_some_and(|key| keys.contains(key));
            }
        }
        contest_covering_classes(classes, &mut contested);
    }
    contest_split_sizes(&scopes, lookup.size_alone, &mut contested);
    contested
}

/// Contest a size with a line height (`text-sm/6`) beside a size alone under
/// another variant (`md:text-lg`).
///
/// It converts to `text` and `leading`, and the `leading-6` of its own sets
/// the line height of every later size, where the one class left `md:text-lg`
/// its own.
///
/// Cost: linear in the classes.
fn contest_split_sizes(
    scopes: &HashMap<&[String], Vec<(usize, &ParsedToken)>>,
    size_alone: bool,
    contested: &mut [bool],
) {
    let alone: Vec<&[String]> = scopes
        .iter()
        .filter(|(path, classes)| !path.is_empty() && sets_size_alone(classes))
        .map(|(path, _)| *path)
        .collect();
    for (path, classes) in scopes {
        if !size_alone && !alone.iter().any(|other| other != path) {
            continue;
        }
        for (index, class) in classes {
            contested[*index] |= class.extra.is_some();
        }
    }
}

/// Whether the classes of one scope set a font size and no line height.
fn sets_size_alone(classes: &[(usize, &ParsedToken)]) -> bool {
    let sets = |key: &str| {
        classes
            .iter()
            .any(|(_, class)| class.names().iter().any(|name| name == key))
    };
    sets("text") && !sets("leading")
}

/// Whether the class lists of one expression, each converted on its own, would
/// set the line height of a size another one sets alone: `text-sm/6` in one and
/// `md:text-lg` in another, or `text-lg` after it.
///
/// Each list comes with the part of the expression it stands in. Two lists of
/// one part are the branches of a ternary, and never apply together.
///
/// Cost: linear in the classes, and for each scope that holds a `text-sm/6`
/// one pass over the scopes with a size alone, up to the first that answers.
pub(super) fn sizes_meet(lists: &[(usize, &str)], lookup: Lookup<'_>) -> bool {
    let mut split: Vec<(usize, Vec<String>)> = Vec::new();
    let mut alone: Vec<(usize, Vec<String>)> = Vec::new();
    for (part, list) in lists {
        let readings: Vec<Reading> = tokenize(list)
            .iter()
            .map(|token| read_token(token, lookup))
            .collect();
        let mut scopes: HashMap<&[String], Vec<(usize, &ParsedToken)>> = HashMap::new();
        for (index, reading) in readings.iter().enumerate() {
            if let Reading::Class(class) = reading {
                scopes
                    .entry(&class.key_path)
                    .or_default()
                    .push((index, class));
            }
        }
        for (path, classes) in &scopes {
            if sets_size_alone(classes) {
                alone.push((*part, path.to_vec()));
            } else if classes.iter().any(|(_, class)| class.extra.is_some()) {
                split.push((*part, path.to_vec()));
            }
        }
    }
    split.iter().any(|(part, path)| {
        alone.iter().any(|(other, scope)| {
            if scope == path {
                other > part
            } else {
                other != part && !scope.is_empty()
            }
        })
    })
}

/// The keys whose class the build would put in place of one that stays in
/// `className`, by the scope it stands in.
///
/// Cost: linear in the classes, with one binary search for each that names a
/// property.
fn keys_covering_what_stays(
    tokens: &[&str],
    readings: &[Reading],
    prefix: Option<&str>,
) -> HashMap<Vec<String>, HashSet<&'static str>> {
    let mut staying: HashMap<Vec<String>, HashSet<&'static str>> = HashMap::new();
    for (token, reading) in tokens.iter().zip(readings) {
        let (Reading::Unread | Reading::Keep, Some(utility)) = (reading, unprefixed(token, prefix))
        else {
            continue;
        };
        let (variants, base) = extract_variants(utility);
        let Some(property) = property_without_a_key(base.trim_matches('!')) else {
            continue;
        };
        let path = variants.into_iter().flat_map(map_variant).collect();
        staying
            .entry(path)
            .or_default()
            .extend(keys_covering(property));
    }
    staying
}

/// The CSS property of a class no sz key can hold: an arbitrary property
/// (`[padding-left:4px]`), or a colour on a logical side (`border-s-red-500`).
fn property_without_a_key(base: &str) -> Option<&str> {
    if let Some(declaration) = base.strip_prefix('[') {
        return declaration.split_once(':').map(|(property, _)| property);
    }
    [
        ("border-s-", "border-inline-start-color"),
        ("border-e-", "border-inline-end-color"),
        ("border-bs-", "border-block-start-color"),
        ("border-be-", "border-block-end-color"),
    ]
    .iter()
    .find_map(|(utility, property)| base.starts_with(utility).then_some(*property))
}

/// Contest the classes of one scope that set the same thing, and a
/// stand-alone keyword with the groups beside it.
fn contest_rivals(classes: &[(usize, &ParsedToken)], contested: &mut [bool]) {
    let mut by_name: HashMap<String, Vec<(usize, &ParsedToken)>> = HashMap::new();
    let mut families: HashMap<&str, [Vec<usize>; 2]> = HashMap::new();
    for (index, class) in classes {
        for name in class.names() {
            by_name.entry(name).or_default().push((*index, class));
        }
        if let Some((family, standalone)) = keyword_family(&class.prop, &class.value) {
            families.entry(family).or_default()[usize::from(standalone)].push(*index);
        }
    }
    for sharing in by_name.values() {
        if sharing
            .iter()
            .any(|(_, class)| !class.writes_as(sharing[0].1))
        {
            for (index, _) in sharing {
                contested[*index] = true;
            }
        }
    }
    for [groups, keywords] in families.values() {
        if !groups.is_empty() && !keywords.is_empty() {
            for index in groups.iter().chain(keywords) {
                contested[*index] = true;
            }
        }
    }
}

/// Contest every class whose key covers one of a contested class.
///
/// A wide key stands after every wide key it covers, so one pass over
/// `COVERED_KEYS` settles a chain (`pl`, `px`, `p`).
fn contest_covering_classes(classes: &[(usize, &ParsedToken)], contested: &mut [bool]) {
    let mut staying: HashSet<&str> = HashSet::new();
    let mut by_key: HashMap<&str, Vec<usize>> = HashMap::new();
    for (index, class) in classes {
        if contested[*index] {
            staying.insert(&class.prop);
        }
        by_key.entry(&class.prop).or_default().push(*index);
    }
    if staying.is_empty() {
        return;
    }
    for (wide, covered) in COVERED_KEYS {
        let Some(indexes) = by_key.get(wide) else {
            continue;
        };
        if covered.split(' ').any(|key| staying.contains(key)) {
            staying.insert(wide);
            for index in indexes {
                contested[*index] = true;
            }
        }
    }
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

/// Where a map sends a token, if it holds it.
fn resolve_custom_map_entry(
    token: &str,
    custom_map: &SzObject,
    lookup: Lookup<'_>,
) -> Option<Reading> {
    let Some(value) = custom_map.get(token) else {
        // `__proto__` is an object — `Object.prototype` — with nothing
        // enumerable to merge; the other inherited names are functions.
        if token == "__proto__" {
            return Some(Reading::Mapped(Conversion::default()));
        }
        return OBJECT_PROTOTYPE_KEYS
            .contains(&token)
            .then_some(Reading::Unread);
    };
    Some(match value {
        SzValue::Object(object) => Reading::Mapped(Conversion {
            sz_object: object.clone(),
            ..Conversion::default()
        }),
        SzValue::String(text) => match text.as_str() {
            TODO_KEEP => Reading::Keep,
            TODO_REMOVE => Reading::Remove,
            TODO_PENDING => Reading::Unread,
            tailwind => resolve_custom_map_string(tailwind, lookup),
        },
        _ => Reading::Unread,
    })
}

/// A Tailwind class string in the map converts on its own, without the map,
/// and counts only if something in it converted. It is read under the
/// project's prefix, as the classes in the source are: it names classes that
/// Tailwind serves.
fn resolve_custom_map_string(tailwind: &str, lookup: Lookup<'_>) -> Reading {
    let inner = class_name_to_sz_object_with(
        tailwind,
        Lookup {
            custom_map: None,
            ..lookup
        },
    );
    if inner.sz_object.is_empty() {
        return Reading::Unread;
    }
    Reading::Mapped(inner)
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

/// The keyword family a class belongs to, named by the key that holds its
/// stand-alone keyword, and whether the class is that keyword: one that
/// replaces the whole property the other keys of the family build up.
///
/// The transforms and filters hold theirs beside other values. A keyword
/// replaces what an axis or a filter function sets, and so does an arbitrary
/// value, which Tailwind writes to the property itself. `scale-50` and every
/// other `translate` set each axis instead, and `COVERED_KEYS` orders that.
fn keyword_family<'p>(prop: &'p str, value: &SzValue) -> Option<(&'p str, bool)> {
    if global_keyword_groups(prop).is_some() {
        return Some((prop, true));
    }
    match (prop, value) {
        ("scale" | "transform" | "filter" | "backdropFilter", SzValue::String(_)) => {
            Some((prop, true))
        }
        ("translate", SzValue::String(text)) => {
            matches!(text.trim_end_matches('!'), "none" | "3d").then_some((prop, true))
        }
        ("scaleX" | "scaleY" | "scaleZ", _) => Some(("scale", false)),
        ("translateX" | "translateY" | "translateZ", _) => Some(("translate", false)),
        ("rotateX" | "rotateY" | "rotateZ" | "skewX" | "skewY", _) => Some(("transform", false)),
        (
            "blur" | "brightness" | "contrast" | "dropShadow" | "grayscale" | "hueRotate"
            | "invert" | "saturate" | "sepia",
            _,
        ) => Some(("filter", false)),
        (
            "backdropBlur" | "backdropBrightness" | "backdropContrast" | "backdropGrayscale"
            | "backdropHueRotate" | "backdropInvert" | "backdropOpacity" | "backdropSaturate"
            | "backdropSepia",
            _,
        ) => Some(("backdropFilter", false)),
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
            merge_layer(existing, &incoming, SzLevel::Fields);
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

/// Merge a later sz object into an earlier one, as two elements of an `sz`
/// array merge: a property takes the later value whole, while a variant and a
/// mask layer hold names of their own and merge inside.
///
/// Cost: linear in `later`.
fn merge_layer(earlier: &mut SzObject, later: &SzObject, names: SzLevel) {
    for (key, value) in later.js_ordered() {
        let property = names == SzLevel::SzKeys && property_prefix(key).is_some();
        match (earlier.get_mut(key), value) {
            (Some(SzValue::Object(inner)), SzValue::Object(next)) if !property => {
                merge_layer(inner, next, names.under(key));
            }
            _ => {
                earlier.insert(key.clone(), value.clone());
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{
        class_name_to_sz_object_with, extract_variants, map_variant, tokenize, Lookup,
        MAX_SOURCE_NESTING_DEPTH,
    };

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
            // Any more than an element, a class, an id or an attribute is
            // custom, and keeps its brackets. `:hover` is no state here:
            // `has-hover` also asks for a pointer that hovers.
            ("has-[:checked]", vec!["has", "[:checked]"]),
            ("has-[input:disabled]", vec!["has", "[input:disabled]"]),
            ("has-[>img]", vec!["has", "[>img]"]),
            ("has-[a[data-open]]", vec!["has", "[a[data-open]]"]),
            ("has-[[a]:hover]", vec!["has", "[[a]:hover]"]),
            ("has-[.a]", vec!["has", ".a"]),
            ("has-[#a]", vec!["has", "#a"]),
            ("has-[.a_.b]", vec!["has", "[.a_.b]"]),
            ("has-[[data-error]]", vec!["has", "[data-error]"]),
            ("has-[[type='a:b']]", vec!["has", "[type='a:b']"]),
            ("not-has-[:hover]", vec!["not", "has", "[:hover]"]),
            ("group-[:checked]", vec!["group", "[:checked]"]),
            ("group-[.a]", vec!["group", ".a"]),
            (
                "peer-has-[a:hover]/card",
                vec!["peer", "card", "has", "[a:hover]"],
            ),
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
            ("not-has-aria-checked", vec!["not", "has-aria-checked"]),
            ("not-has-data-[x]", vec!["not", "has-data-[x]"]),
            ("not-has-[checked]", vec!["not", "has-[checked]"]),
            ("not-has-nth-3", vec!["not", "has-nth-3"]),
            ("not-has-in-focus", vec!["not", "has-in-focus"]),
            ("not-has-Checked", vec!["not", "has-Checked"]),
            ("not-has-", vec!["not", "has-"]),
            // An empty bracket reads back either way: `has-[]`.
            ("not-has-[]", vec!["not", "has", ""]),
            ("not-has-[>img]", vec!["not", "has", "[>img]"]),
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

    /// The sz object of `classes` as JSON, and what stays in `className`:
    /// the classes left to do, then the markers.
    fn converted(classes: &str) -> (String, String, String) {
        let converted = super::class_name_to_sz_object(classes, None);
        (
            serde_json::to_string(&super::SzValue::Object(converted.sz_object))
                .expect("an sz object serialises"),
            converted.unrecognized.join(" "),
            converted.keep_in_class_name.join(" "),
        )
    }

    #[test]
    fn the_utilities_of_one_mask_layer_merge() {
        for (classes, object, stays) in [
            (
                "mask-b-from-20% mask-b-to-80% mask-linear-45 mask-x-from-10%",
                r#"{"maskLinear":{"b":{"from":"20%","to":"80%"},"angle":45,"x":{"from":"10%"}}}"#,
                "",
            ),
            // A stop's position and its colour are two members of it.
            (
                "mask-b-from-(--p) mask-b-from-(color:--c)",
                r#"{"maskLinear":{"b":{"from":{"at":"--p","color":"--c"}}}}"#,
                "",
            ),
            // A plain value leaves no room for the colour beside it.
            (
                "mask-b-from-20% mask-b-to-80% mask-b-from-red-500",
                r#"{"maskLinear":{"b":{"to":"80%"}}}"#,
                "mask-b-from-20% mask-b-from-red-500",
            ),
            // `x` is the left edge and the right one.
            (
                "mask-l-from-10% mask-x-from-20% mask-y-from-30%",
                r#"{"maskLinear":{"y":{"from":"30%"}}}"#,
                "mask-l-from-10% mask-x-from-20%",
            ),
        ] {
            let (converted, unrecognized, _) = converted(classes);
            assert_eq!((converted.as_str(), unrecognized.as_str()), (object, stays));
        }
    }

    #[test]
    fn two_classes_that_set_one_thing_stay_in_class_name() {
        for (classes, object, stays) in [
            // Tailwind's stylesheet shows `p-4` for both orders.
            ("p-4 m-1 p-2", r#"{"m":1}"#, "p-4 p-2"),
            ("p-2 p-4 p-2", "{}", "p-2 p-4 p-2"),
            ("bg-linear-45 bg-radial", "{}", "bg-linear-45 bg-radial"),
            // The same class twice is one class, in either spelling.
            ("p-4 p-4", r#"{"p":4}"#, ""),
            ("p-4! !p-4", r#"{"p":"4!"}"#, ""),
            // `text-sm/6` is a size and a line height, and leaves whole.
            ("text-sm/6 text-lg", "{}", "text-sm/6 text-lg"),
            ("leading-8 text-sm/6", "{}", "leading-8 text-sm/6"),
            ("text-sm leading-6", r#"{"text":"sm","leading":6}"#, ""),
            // Split, its `leading` would reach the size under `md`.
            (
                "text-sm/6 md:text-lg",
                r#"{"md":{"text":"lg"}}"#,
                "text-sm/6",
            ),
            (
                "text-sm/6 md:text-lg/7",
                r#"{"text":"sm","leading":6,"md":{"text":"lg","leading":7}}"#,
                "",
            ),
            (
                "text-lg md:text-sm/6",
                r#"{"text":"lg","md":{"text":"sm","leading":6}}"#,
                "",
            ),
            // Two keys of one CSS property.
            ("pb-2 pbe-4", "{}", "pb-2 pbe-4"),
            ("col-span-2 col-auto", "{}", "col-span-2 col-auto"),
            // Each variant is a scope of its own.
            (
                "p-4 hover:p-2 md:p-1 md:p-3",
                r#"{"p":4,"hover":{"p":2}}"#,
                "md:p-1 md:p-3",
            ),
        ] {
            let (converted, unrecognized, _) = converted(classes);
            assert_eq!((converted.as_str(), unrecognized.as_str()), (object, stays));
        }
    }

    /// On a horizontal page a logical side and a physical one are one CSS
    /// property under two keys, and Tailwind's stylesheet decides between them.
    #[test]
    fn two_keys_of_one_property_stay_in_class_name() {
        for classes in [
            "block-4 h-2",
            "border-be-2 border-b-4",
            "border-bs-2 border-t-4",
            "col-span-2 col-auto",
            "inline-4 w-2",
            "inset-be-4 bottom-2",
            "inset-bs-4 top-2",
            "max-block-4 max-h-2",
            "max-inline-4 max-w-2",
            "mbe-4 mb-2",
            "mbs-4 mt-2",
            "min-block-4 min-h-2",
            "min-inline-4 min-w-2",
            "pbe-4 pb-2",
            "pbs-4 pt-2",
            "row-span-2 row-auto",
            "scroll-mbe-4 scroll-mb-2",
            "scroll-mbs-4 scroll-mt-2",
            "scroll-pbe-4 scroll-pb-2",
            "scroll-pbs-4 scroll-pt-2",
        ] {
            let (object, stays, _) = converted(classes);
            assert_eq!((object.as_str(), stays.as_str()), ("{}", classes));
            for class in classes.split(' ') {
                let (object, stays, _) = converted(class);
                assert_ne!(object, "{}", "{class}");
                assert_eq!(stays, "", "{class}");
            }
        }
    }

    /// The build lets an sz class override `className`, so `{ p: 4 }` beside
    /// `px-2 px-6` would hide both.
    #[test]
    fn a_key_that_covers_a_class_left_in_class_name_stays_with_it() {
        for (classes, object, stays) in [
            ("px-2 p-4 px-6 m-1", r#"{"m":1}"#, "px-2 p-4 px-6"),
            ("pl-1 pl-2 px-4 p-3", "{}", "pl-1 pl-2 px-4 p-3"),
            ("block flex line-clamp-2", "{}", "block flex line-clamp-2"),
            // A narrower key beside them still applies.
            ("p-4 p-2 px-3", r#"{"px":3}"#, "p-4 p-2"),
            (
                "hover:px-2 hover:px-6 p-4",
                r#"{"p":4}"#,
                "hover:px-2 hover:px-6",
            ),
        ] {
            let (converted, unrecognized, _) = converted(classes);
            assert_eq!((converted.as_str(), unrecognized.as_str()), (object, stays));
        }
    }

    /// An arbitrary property has no sz key, so a class that sets all of it
    /// stays beside it, whether the file or a resolution map keeps it there.
    #[test]
    fn a_key_that_covers_an_arbitrary_property_stays_with_it() {
        let map: super::SzObject = serde_json::from_str(
            r#"{ "[animation-iteration-count:1]": "sz:keep", "border-s-red-500": "sz:keep" }"#,
        )
        .expect("a map reads");
        for (classes, object, stays) in [
            (
                "flex animate-ping [animation-iteration-count:1] motion-reduce:animate-none",
                r#"{"display":"flex","motionReduce":{"animate":"none"}}"#,
                "animate-ping [animation-iteration-count:1]",
            ),
            (
                "m-1 border-blue-500 border-s-red-500",
                r#"{"m":1}"#,
                "border-blue-500 border-s-red-500",
            ),
            ("p-2 [padding-left:4px]", "{}", "p-2 [padding-left:4px]"),
            (
                "md:p-2 md:[padding-left:4px]! p-2",
                r#"{"p":2}"#,
                "md:p-2 md:[padding-left:4px]!",
            ),
            // `leading` of `text-sm/6` is one of its keys too.
            (
                "text-sm/6 [line-height:2]",
                "{}",
                "text-sm/6 [line-height:2]",
            ),
            (
                "mask-linear-45 [mask-image:none]",
                "{}",
                "mask-linear-45 [mask-image:none]",
            ),
            // A part of the property, another property, and another scope.
            ("px-2 [padding:4px]", r#"{"px":2}"#, "[padding:4px]"),
            ("p-2 [margin-left:4px]", r#"{"p":2}"#, "[margin-left:4px]"),
            (
                "p-2 md:[padding-left:4px]",
                r#"{"p":2}"#,
                "md:[padding-left:4px]",
            ),
            ("p-2 [&>svg]", r#"{"p":2}"#, "[&>svg]"),
        ] {
            let converted = class_name_to_sz_object_with(classes, Lookup::map(Some(&map)));
            let left: Vec<&str> = tokenize(classes)
                .into_iter()
                .filter(|class| converted.class_name.iter().any(|left| left == class))
                .collect();
            assert_eq!(
                (
                    serde_json::to_string(&converted.sz_object)
                        .expect("an sz object serialises")
                        .as_str(),
                    left.join(" ").as_str()
                ),
                (object, stays),
                "{classes}"
            );
        }
    }

    #[test]
    fn a_marker_beside_a_variant_of_its_key_stays_in_class_name() {
        for (classes, object, keeps) in [
            (
                "group group-hover:p-4",
                r#"{"group":{"hover":{"p":4}}}"#,
                "group",
            ),
            (
                "group-data-open/tabs:p-4 group/list peer",
                r#"{"group":{"tabs":{"data":{"open":{"p":4}}}},"peer":true}"#,
                "group/list",
            ),
            ("peer/a p-4 peer/b", r#"{"p":4}"#, "peer/a peer/b"),
            ("group/a group/a", r#"{"group":"a"}"#, ""),
            (
                "group peer-checked:p-4",
                r#"{"group":true,"peer":{"checked":{"p":4}}}"#,
                "",
            ),
        ] {
            let (converted, unrecognized, kept) = converted(classes);
            assert_eq!(
                (converted.as_str(), unrecognized.as_str(), kept.as_str()),
                (object, "", keeps)
            );
        }
    }

    /// A class whose variants the sz keys do not write back stays as written:
    /// `has: { 'data-open': … }` tests for an element of that name, and a key
    /// such as `not-first` under `group` writes no class at all.
    #[test]
    fn a_class_whose_variants_do_not_come_back_stays_in_class_name() {
        for class in [
            "has-data-[slot=card-action]:p-4",
            "has-data-open:p-4",
            "has-aria-invalid:p-4",
            "has-not-checked:p-4",
            "group-has-data-[collapsible=icon]/sidebar:p-4",
            "peer-has-aria-checked:p-4",
            "group-not-first:p-4",
            "group-in-focus:p-4",
            "group-not-has-[a]:p-4",
            // A name the lowering reads as a state.
            "group-hover/checked:p-4",
            "group-data-[variant=separator]/marker:p-4",
            // `aria-current` tests for the value "true".
            "aria-[current]:p-4",
            "md:has-data-open:hover:p-4",
            // In brackets `_` is a space.
            "data-my_id:p-4",
            // No class of Tailwind 4.1 on, which reads `=` in brackets only.
            "data-side=left:p-4",
            "data-:p-4",
        ] {
            let (object, stays, _) = converted(class);
            assert_eq!((object.as_str(), stays.as_str()), ("{}", class));
        }
        for (class, object) in [
            // The brackets of a name change nothing.
            ("data-open:p-4", r#"{"data":{"open":{"p":4}}}"#),
            ("data-[open]:p-4", r#"{"data":{"open":{"p":4}}}"#),
            (
                "group-data-open/tabs:p-4",
                r#"{"group":{"tabs":{"data":{"open":{"p":4}}}}}"#,
            ),
            ("supports-grid:p-4", r#"{"supports":{"grid":{"p":4}}}"#),
            ("has-[:checked]:p-4", r#"{"has":{"[:checked]":{"p":4}}}"#),
            ("peer-[*]:p-4", r#"{"peer":{"[*]":{"p":4}}}"#),
            ("aria-busy:p-4", r#"{"aria":{"busy":{"p":4}}}"#),
            (
                "dark:group-data-[state=open]/menu:data-active:p-4",
                r#"{"dark":{"group":{"menu":{"data":{"state=open":{"data":{"active":{"p":4}}}}}}}}"#,
            ),
            // A variant of the project, which no table knows.
            ("hocus:p-4", r#"{"hocus":{"p":4}}"#),
        ] {
            let (written, stays, _) = converted(class);
            assert_eq!((written.as_str(), stays.as_str()), (object, ""), "{class}");
        }
    }

    /// The build reads no file that nests deeper, so the class stays. It also
    /// bounds the work: each variant nests the object by a level.
    #[test]
    fn a_class_with_more_variants_than_a_file_may_nest_stays_in_class_name() {
        let class = |count: usize| format!("{}p-4", "hover:".repeat(count));
        let deepest = class(MAX_SOURCE_NESTING_DEPTH);
        assert_eq!(converted(&deepest).1, "");
        for count in [MAX_SOURCE_NESTING_DEPTH + 1, 100_000] {
            let class = class(count);
            let (object, stays, _) = converted(&class);
            assert!(object == "{}" && stays == class, "{count} variants");
        }
    }

    /// What an element has under a variant and what the map's entry has under
    /// it are one object, in either order. A property takes the later value
    /// whole, and a name under `data` is no property, whatever it is spelled.
    #[test]
    fn a_map_entry_merges_into_the_variants_beside_it() {
        for (class_name, entry, expected) in [
            (
                "hover:m-2 btn",
                r#""hover:underline""#,
                r#"{"hover":{"m":2,"decoration":"underline"}}"#,
            ),
            (
                "btn hover:m-2",
                r#""hover:underline""#,
                r#"{"hover":{"decoration":"underline","m":2}}"#,
            ),
            (
                "dark:hover:m-2 btn",
                r#"{"dark":{"hover":{"p":1},"display":"flex"}}"#,
                r#"{"dark":{"hover":{"m":2,"p":1},"display":"flex"}}"#,
            ),
            (
                "data-size:m-2 btn",
                r#""data-size:p-4""#,
                r#"{"data":{"size":{"m":2,"p":4}}}"#,
            ),
            (
                "mask-b-from-20% btn",
                r#""mask-b-to-80%""#,
                r#"{"maskLinear":{"b":{"from":"20%","to":"80%"}}}"#,
            ),
            (
                "hover:bg-red-500/50 btn",
                r#"{"hover":{"bg":{"color":"blue-500"}}}"#,
                r#"{"hover":{"bg":{"color":"blue-500"}}}"#,
            ),
        ] {
            let map = serde_json::from_str(&format!(r#"{{"btn":{entry}}}"#)).expect("a map");
            let conversion = super::class_name_to_sz_object(class_name, Some(&map));
            let object = serde_json::to_string(&conversion.sz_object).expect("JSON");
            assert_eq!(object, expected, "{class_name}");
            assert_eq!(conversion.class_name, [] as [&str; 0], "{class_name}");
        }
    }

    /// A marker the resolution map supplies meets the variants of the element
    /// too, whichever of the two the map holds.
    #[test]
    fn a_marker_of_the_resolution_map_stays_in_class_name_beside_a_variant() {
        let map: super::SzObject = serde_json::from_str(
            r#"{
                "card": "group p-4",
                "row": "group-hover:p-4",
                "item": "group group-hover:m-1",
                "list": { "group": "list", "peer": "list" },
                "off": { "group": false }
            }"#,
        )
        .expect("a map reads");
        let converted = |classes: &str, prefix: Option<&str>| {
            let converted = class_name_to_sz_object_with(
                classes,
                Lookup {
                    prefix,
                    ..Lookup::map(Some(&map))
                },
            );
            assert_eq!(converted.unrecognized, [] as [&str; 0], "{classes}");
            assert_eq!(converted.class_name, converted.keep_in_class_name);
            (
                serde_json::to_string(&converted.sz_object).expect("an sz object serialises"),
                converted.class_name.join(" "),
            )
        };
        for (classes, object, keeps) in [
            ("card", r#"{"group":true,"p":4}"#, ""),
            ("item", r#"{"group":{"hover":{"m":1}}}"#, "group"),
            ("group row", r#"{"group":{"hover":{"p":4}}}"#, "group"),
            ("row card", r#"{"group":{"hover":{"p":4}},"p":4}"#, "group"),
            (
                "list m-2 group-hover:p-1",
                r#"{"peer":"list","m":2,"group":{"hover":{"p":1}}}"#,
                "group/list",
            ),
            ("group/a list", r#"{"peer":"list"}"#, "group/a group/list"),
            ("off group", r#"{"group":true}"#, ""),
        ] {
            assert_eq!(
                converted(classes, None),
                (object.to_string(), keeps.to_string()),
                "{classes}"
            );
        }
        assert_eq!(
            converted("list tw:group-hover:p-1", Some("tw")).1,
            "tw:group/list"
        );
    }

    /// An element that already has an sz object gives its keys away.
    #[test]
    fn a_marker_of_a_key_the_element_has_in_sz_stays_in_class_name() {
        let keys = ["group".to_string(), "m".to_string()];
        let converted = class_name_to_sz_object_with(
            "group/a peer p-4",
            Lookup {
                sz_keys: &keys,
                ..Lookup::default()
            },
        );
        assert_eq!(converted.keep_in_class_name, ["group/a"]);
        assert_eq!(converted.sz_object.len(), 2);
    }

    /// The grouping walks hash maps, whose order differs from one to the next;
    /// the answer does not.
    #[test]
    fn the_same_classes_convert_the_same_way_every_time() {
        let classes = "p-4 m-1 p-2 touch-none md:m-2 touch-pan-x md:m-4 px-3 group/a hover:flex \
                       group/b hover:grid pb-2 col-auto pbe-4 col-span-2 peer mask-b-from-20% \
                       peer-checked:p-1 mask-b-from-red-500 filter-none blur-sm foo md:p-1";
        let first = super::class_name_to_sz_object(classes, None);
        assert!(first.unrecognized.len() > 10 && first.sz_object.len() > 2);
        for _ in 0..50 {
            assert_eq!(super::class_name_to_sz_object(classes, None), first);
        }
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
            "filter-none blur-sm",
            "backdrop-invert backdrop-filter-none",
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
