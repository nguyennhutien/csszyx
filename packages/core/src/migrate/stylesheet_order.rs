//! The order Tailwind's stylesheet puts the closed-value classes in.
//!
//! Before 0.18, two keys of one group in one sz object both emitted their
//! class (`{ tabularNums: true, proportionalNums: true }` shipped
//! `tabular-nums proportional-nums`), and the stylesheet decided which one
//! rendered: the rule that comes later wins. An sz object now decides by the
//! order it is written, so the codemod keeps the property whose class came
//! last here, and the page renders as it did (ADR 0003, "migrate keeps the
//! render").
//!
//! Data, not a guess: `packages/cli/tests/migrate-stylesheet-order.test.ts`
//! builds these classes with Tailwind and fails when its order, or the set of
//! classes the closed keys emit, drifts from this list. Only the order within
//! one key or one family is read; the order across properties is whatever
//! Tailwind printed.
//!
//! A `className` has the same question one key wider. `px-4 p-2` shows the
//! `px-4`, since the stylesheet puts a utility before the ones that set a part
//! of it, while `{ px: 4, p: 2 }` ships `p-2` alone. [`COVERED_KEYS`] names
//! those keys, and the codemod writes the wider one first.

use super::value::{SzObject, SzValue};
use crate::transform::generated::tables::{boolean_class, closed_enum_class};

/// Every class a closed key or a family's flag key emits, in stylesheet order.
pub(super) const STYLESHEET_ORDER: &[&str] = &[
    "collapse",
    "invisible",
    "visible",
    "absolute",
    "fixed",
    "relative",
    "static",
    "sticky",
    "isolate",
    "isolation-auto",
    "block",
    "contents",
    "flex",
    "flow-root",
    "grid",
    "hidden",
    "inline",
    "inline-block",
    "inline-flex",
    "inline-grid",
    "inline-table",
    "list-item",
    "table",
    "table-caption",
    "table-cell",
    "table-column",
    "table-column-group",
    "table-footer-group",
    "table-header-group",
    "table-row",
    "table-row-group",
    "touch-pan-left",
    "touch-pan-right",
    "touch-pan-x",
    "touch-pan-down",
    "touch-pan-up",
    "touch-pan-y",
    "touch-pinch-zoom",
    "touch-auto",
    "touch-manipulation",
    "touch-none",
    "diagonal-fractions",
    "lining-nums",
    "oldstyle-nums",
    "ordinal",
    "proportional-nums",
    "slashed-zero",
    "stacked-fractions",
    "tabular-nums",
    "normal-nums",
    "contain-inline-size",
    "contain-layout",
    "contain-paint",
    "contain-size",
    "contain-style",
    "contain-content",
    "contain-none",
    "contain-strict",
    "transform-3d",
    "transform-flat",
];

/// Each key that covers others, and the keys it covers: written after one of
/// them in an sz object it removes that one's class, and its own class sorts
/// before theirs in the stylesheet.
///
/// A key stands after every other wide key it covers, so one pass over the
/// list settles a chain (`p`, `px`, `pl`).
pub(super) const COVERED_KEYS: &[(&str, &str)] = &[
    (
        "borderSpacing",
        "borderSpacingX borderSpacingY",
    ),
    (
        "borderX",
        "borderE borderL borderR borderS",
    ),
    (
        "borderXColor",
        "borderLColor borderRColor",
    ),
    (
        "borderY",
        "borderB borderBe borderBs borderT",
    ),
    (
        "border",
        "borderB borderBe borderBs borderE borderL borderR borderS borderT borderX borderY",
    ),
    (
        "borderYColor",
        "borderBColor borderTColor",
    ),
    (
        "borderColor",
        "borderBColor borderLColor borderRColor borderTColor borderXColor borderYColor",
    ),
    (
        "break",
        "wrap",
    ),
    (
        "col",
        "colEnd colStart",
    ),
    (
        "colSpan",
        "colEnd colStart",
    ),
    (
        "container",
        "inlineSize w",
    ),
    (
        "flex",
        "basis grow shrink",
    ),
    (
        "gap",
        "gapX gapY",
    ),
    (
        "insetX",
        "insetE insetS left right",
    ),
    (
        "insetY",
        "bottom insetBe insetBs top",
    ),
    (
        "inset",
        "bottom insetBe insetBs insetE insetS insetX insetY left right top",
    ),
    (
        "maskConic",
        "mask maskComposite",
    ),
    (
        "maskLinear",
        "mask maskComposite",
    ),
    (
        "maskRadial",
        "mask maskComposite",
    ),
    (
        "mx",
        "me ml mr ms",
    ),
    (
        "my",
        "mb mbe mbs mt",
    ),
    (
        "m",
        "mb mbe mbs me ml mr ms mt mx my",
    ),
    (
        "overflow",
        "overflowX overflowY",
    ),
    (
        "lineClamp",
        "display overflow overflowX overflowY",
    ),
    (
        "overscroll",
        "overscrollX overscrollY",
    ),
    (
        "placeContent",
        "alignContent justify",
    ),
    (
        "placeItems",
        "items justifyItems",
    ),
    (
        "placeSelf",
        "justifySelf self",
    ),
    (
        "px",
        "pe pl pr ps",
    ),
    (
        "py",
        "pb pbe pbs pt",
    ),
    (
        "p",
        "pb pbe pbs pe pl pr ps pt px py",
    ),
    (
        "roundedB",
        "roundedBl roundedBr",
    ),
    (
        "roundedE",
        "roundedEe roundedSe",
    ),
    (
        "roundedL",
        "roundedBl roundedTl",
    ),
    (
        "roundedR",
        "roundedBr roundedTr",
    ),
    (
        "roundedS",
        "roundedEs roundedSs",
    ),
    (
        "roundedT",
        "roundedTl roundedTr",
    ),
    (
        "rounded",
        "roundedB roundedBl roundedBr roundedE roundedEe roundedEs roundedL roundedR roundedS roundedSe roundedSs roundedT roundedTl roundedTr",
    ),
    (
        "row",
        "rowEnd rowStart",
    ),
    (
        "rowSpan",
        "rowEnd rowStart",
    ),
    (
        "scale",
        "scaleX scaleY scaleZ",
    ),
    (
        "scrollMx",
        "scrollMe scrollMl scrollMr scrollMs",
    ),
    (
        "scrollMy",
        "scrollMb scrollMbe scrollMbs scrollMt",
    ),
    (
        "scrollM",
        "scrollMb scrollMbe scrollMbs scrollMe scrollMl scrollMr scrollMs scrollMt scrollMx scrollMy",
    ),
    (
        "scrollPx",
        "scrollPe scrollPl scrollPr scrollPs",
    ),
    (
        "scrollPy",
        "scrollPb scrollPbe scrollPbs scrollPt",
    ),
    (
        "scrollP",
        "scrollPb scrollPbe scrollPbs scrollPe scrollPl scrollPr scrollPs scrollPt scrollPx scrollPy",
    ),
    (
        "size",
        "blockSize h inlineSize w",
    ),
    (
        "notSrOnly",
        "blockSize h inlineSize m mb mbe mbs me ml mr ms mt mx my overflow overflowX overflowY p pb pbe pbs pe pl position pr ps pt px py size w whitespace",
    ),
    (
        "srOnly",
        "blockSize h inlineSize m mb mbe mbs me ml mr ms mt mx my notSrOnly overflow overflowX overflowY p pb pbe pbs pe pl position pr ps pt px py size w whitespace",
    ),
    (
        "translate",
        "translateX translateY",
    ),
    (
        "truncate",
        "overflow overflowX overflowY textOverflow whitespace",
    ),
];

/// The key `key` is compared by: one name for the keys that set one CSS
/// property where neither sets a part of the other. `pb` and `pbe` are one
/// padding on a horizontal page, and `col` and `colSpan` are both
/// `grid-column`. An sz object keeps the one written later, and between their
/// classes only Tailwind's sort decides.
pub(super) fn one_property_key(key: &str) -> &str {
    match key {
        "blockSize" => "h",
        "borderBe" => "borderB",
        "borderBs" => "borderT",
        "colSpan" => "col",
        "inlineSize" => "w",
        "insetBe" => "bottom",
        "insetBs" => "top",
        "maxBlockSize" => "maxH",
        "maxInlineSize" => "maxW",
        "mbe" => "mb",
        "mbs" => "mt",
        "minBlockSize" => "minH",
        "minInlineSize" => "minW",
        "pbe" => "pb",
        "pbs" => "pt",
        "rowSpan" => "row",
        "scrollMbe" => "scrollMb",
        "scrollMbs" => "scrollMt",
        "scrollPbe" => "scrollPb",
        "scrollPbs" => "scrollPt",
        _ => key,
    }
}

/// Put each key before the ones it covers, in the object and in every object
/// it holds, so the sz object renders what the class list did. The other keys
/// keep the order of the classes.
///
/// Cost: one lookup per row of [`COVERED_KEYS`], and for a row whose key is
/// there, one scan of the object's keys.
pub(super) fn put_wide_keys_first(object: &mut SzObject) {
    for value in object.values_mut() {
        if let SzValue::Object(inner) = value {
            put_wide_keys_first(inner);
        }
    }
    for (wide, covered) in COVERED_KEYS {
        let Some(at) = object.get_index_of(*wide) else {
            continue;
        };
        let first = object
            .keys()
            .take(at)
            .position(|key| has_word(covered, key));
        if let Some(first) = first {
            object.move_index(at, first);
        }
    }
}

/// Where `key` goes among the properties of an sz object that stay as they
/// are, each given by the keys it sets: after the last one that covers it,
/// then before the first one it covers. `written.len()` is the end.
///
/// Cost: one pass over [`COVERED_KEYS`], and for a key that covers others one
/// more per key in `written`.
pub(super) fn position_among(key: &str, written: &[&[String]]) -> usize {
    let Some(covered) = covered_by(key) else {
        return written.len();
    };
    let from = written
        .iter()
        .rposition(|keys| {
            keys.iter()
                .filter_map(|wide| covered_by(wide))
                .any(|names| has_word(names, key))
        })
        .map_or(0, |at| at + 1);
    written[from..]
        .iter()
        .position(|keys| keys.iter().any(|narrow| has_word(covered, narrow)))
        .map_or(written.len(), |at| from + at)
}

/// The keys `wide` covers, when it covers any.
fn covered_by(wide: &str) -> Option<&'static str> {
    COVERED_KEYS
        .iter()
        .find_map(|(key, covered)| (*key == wide).then_some(*covered))
}

/// Whether a space-separated list holds `word`.
fn has_word(list: &str, word: &str) -> bool {
    list.split(' ').any(|other| other == word)
}

/// The class a key and a static value emit, when it is one of the classes
/// above: a closed key's value, or `true` on a flag key.
pub(super) fn static_class(key: &str, value: &str) -> Option<&'static str> {
    if value == "true" {
        return boolean_class(key).filter(|class| rank(class).is_some());
    }
    closed_enum_class(key, value)
}

/// Where a class sits in the stylesheet; a later rule wins.
pub(super) fn rank(class: &str) -> Option<usize> {
    STYLESHEET_ORDER.iter().position(|known| *known == class)
}

#[cfg(test)]
mod tests {
    use super::{position_among, rank, static_class, COVERED_KEYS};
    use crate::migrate::value::{SzObject, SzValue};
    use crate::migrate::variant_parser::class_name_to_sz_object;
    use crate::transform::generated::tables::{
        closed_enum_values, global_keyword_for_group, global_keyword_groups,
    };

    /// The codemod resolves a stand-alone keyword beside its groups by
    /// deleting the groups, which keeps the render only while every
    /// stand-alone class sorts after every class of its groups.
    #[test]
    fn every_stand_alone_class_sorts_after_each_class_of_its_groups() {
        for global in ["nums", "touch", "contain"] {
            let standalone = classes_of(global);
            assert!(!standalone.is_empty(), "{global}");
            for group in global_keyword_groups(global).expect(global).split(' ') {
                assert_eq!(global_keyword_for_group(group), Some(global));
                for group_class in classes_of(group) {
                    for class in &standalone {
                        assert!(rank(group_class) < rank(class), "{group_class} {class}");
                    }
                }
            }
        }
    }

    #[test]
    fn a_wide_key_goes_before_the_keys_it_covers() {
        let converted = class_name_to_sz_object("flex pl-1 px-4 p-2 hover:mb-4 hover:m-0", None);
        let keys = |object: &SzObject| object.keys().cloned().collect::<Vec<_>>().join(" ");
        assert_eq!(keys(&converted.sz_object), "display p px pl hover");
        let hover = match &converted.sz_object["hover"] {
            SzValue::Object(inner) => keys(inner),
            other => format!("{other:?}"),
        };
        assert_eq!(hover, "m mb");
    }

    #[test]
    fn a_wide_key_stands_after_every_wide_key_it_covers() {
        for (at, (wide, covered)) in COVERED_KEYS.iter().enumerate() {
            for narrow in covered.split(' ') {
                let row = COVERED_KEYS.iter().position(|(key, _)| *key == narrow);
                assert!(row.is_none_or(|row| row < at), "{wide} {narrow}");
            }
        }
    }

    /// After the last property that covers the key, then before the first one
    /// the key covers. One property may set two keys.
    #[test]
    fn a_key_goes_after_what_covers_it_and_before_what_it_covers() {
        let position = |key: &str, written: &[&str]| {
            let written: Vec<Vec<String>> = written
                .iter()
                .map(|keys| keys.split(' ').map(str::to_string).collect())
                .collect();
            let written: Vec<&[String]> = written.iter().map(Vec::as_slice).collect();
            position_among(key, &written)
        };
        assert_eq!(position("px", &["m", "pl", "w"]), 1);
        assert_eq!(position("px", &["p", "m", "pl"]), 2);
        assert_eq!(position("px", &["p pl"]), 1);
        assert_eq!(position("px", &["pl", "p"]), 2);
        assert_eq!(position("w", &["size", "m"]), 2);
    }

    #[test]
    fn a_key_outside_the_list_has_no_static_class() {
        assert_eq!(static_class("srOnly", "true"), None);
        assert_eq!(static_class("p", "4"), None);
        assert_eq!(static_class("numOrdinal", "true"), Some("ordinal"));
        assert_eq!(rank("p-4"), None);
    }

    /// A closed key's classes, or a flag key's one class.
    fn classes_of(key: &str) -> Vec<&'static str> {
        closed_enum_values(key).map_or_else(
            || static_class(key, "true").into_iter().collect(),
            |values| {
                values
                    .split(", ")
                    .map(|value| static_class(key, value).expect(value))
                    .collect()
            },
        )
    }
}
