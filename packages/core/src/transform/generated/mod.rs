//! Generated transform lookup tables.

pub mod diagnostic_codes;
pub(crate) mod migrate_tables;
pub(crate) mod reverse_tables;
pub(crate) mod sz_fallback_matrix;
pub(crate) mod tables;

#[cfg(test)]
mod sz_fallback_matrix_tests {
    use super::sz_fallback_matrix::{
        sz_site_fallback_misses_css, SzFallbackKind, SZ_FALLBACK_UNKNOWN_CALLEE,
    };

    #[test]
    fn the_unknown_callee_stand_in_matches_the_typescript_matrix() {
        assert_eq!(SZ_FALLBACK_UNKNOWN_CALLEE, "?");
    }

    /// Only a value whose classes nothing collected reports missing CSS at
    /// an `sz` site; every other kind still lowers through `_sz` at runtime.
    #[test]
    fn only_an_import_or_a_variant_costs_an_sz_site_its_classes() {
        for (kind, misses) in [
            (SzFallbackKind::Call, false),
            (SzFallbackKind::Identifier, false),
            (SzFallbackKind::Import, true),
            (SzFallbackKind::Member, false),
            (SzFallbackKind::Other, false),
            (SzFallbackKind::SzvFactory, false),
            (SzFallbackKind::Variant, true),
        ] {
            assert_eq!(sz_site_fallback_misses_css(kind), misses, "{kind:?}");
        }
    }
}

#[cfg(test)]
mod diagnostic_table_tests {
    use super::tables::{key_migration_note, key_suggestion, split_shorthand_form};

    /// The CSS property names the table translates, alias to canonical key.
    const CANONICAL_KEY_SUGGESTIONS: &[(&str, &str)] = &[
        // font-variant-numeric single-keyword groups joined the `num*` family.
        ("ordinal", "numOrdinal"),
        ("slashedZero", "numSlashedZero"),
        ("backgroundColor", "bg"),
        ("backgroundImage", "bgImg"),
        ("backgroundSize", "bgSize"),
        ("backgroundPosition", "bgPos"),
        ("backgroundRepeat", "bgRepeat"),
        ("bgAttachment", "bgAttach"),
        ("bgImage", "bgImg"),
        ("borderRadius", "rounded"),
        ("borderTopLeftRadius", "roundedTl"),
        ("borderTopRightRadius", "roundedTr"),
        ("borderBottomLeftRadius", "roundedBl"),
        ("borderBottomRightRadius", "roundedBr"),
        ("borderWidth", "border"),
        ("padding", "p"),
        ("paddingTop", "pt"),
        ("paddingRight", "pr"),
        ("paddingBottom", "pb"),
        ("paddingLeft", "pl"),
        ("paddingX", "px"),
        ("paddingY", "py"),
        ("margin", "m"),
        ("marginTop", "mt"),
        ("marginRight", "mr"),
        ("marginBottom", "mb"),
        ("marginLeft", "ml"),
        ("marginX", "mx"),
        ("marginY", "my"),
        ("width", "w"),
        ("height", "h"),
        ("minWidth", "minW"),
        ("maxWidth", "maxW"),
        ("minHeight", "minH"),
        ("maxHeight", "maxH"),
        ("aspectRatio", "aspect"),
        ("boxSizing", "box"),
        ("boxDecorationBreak", "boxDecoration"),
        ("objectPosition", "objectPos"),
        ("zIndex", "z"),
        ("fontWeight", "weight"),
        ("fontSize", "text"),
        ("textDecoration", "decoration"),
        ("textDecorationColor", "decorationColor"),
        ("textDecorationStyle", "decorationStyle"),
        ("textDecorationThickness", "decorationThickness"),
        ("textUnderlineOffset", "underlineOffset"),
        ("lineHeight", "leading"),
        ("letterSpacing", "tracking"),
        ("textIndent", "indent"),
        ("verticalAlign", "align"),
        ("wordBreak", "break"),
        ("overflowWrap", "wrap"),
        ("listStyleType", "list"),
        ("listStylePosition", "listPos"),
        ("listStyleImage", "listImg"),
        ("listStyle", "list"),
        ("listPosition", "listPos"),
        ("listImage", "listImg"),
        ("flexBasis", "basis"),
        ("flexDirection", "flexDir"),
        ("flexGrow", "grow"),
        ("flexShrink", "shrink"),
        ("alignItems", "items"),
        ("alignSelf", "self"),
        ("justifyContent", "justify"),
        ("gridTemplateColumns", "gridCols"),
        ("gridTemplateRows", "gridRows"),
        ("gridColumn", "col"),
        ("gridRow", "row"),
        ("gridAutoFlow", "gridFlow"),
        ("gridAutoColumns", "autoCols"),
        ("gridAutoRows", "autoRows"),
        ("boxShadow", "shadow"),
        ("mixBlendMode", "mixBlend"),
        ("backgroundBlendMode", "bgBlend"),
        ("transitionProperty", "transition"),
        ("transitionDuration", "duration"),
        ("transitionTimingFunction", "ease"),
        ("transitionDelay", "delay"),
        ("animation", "animate"),
        ("transformOrigin", "origin"),
        ("caretColor", "caret"),
        ("accentColor", "accent"),
        ("scrollBehavior", "scroll"),
        ("scrollMargin", "scrollM"),
        ("scrollPadding", "scrollP"),
        ("scrollSnapAlign", "snapAlign"),
        ("scrollSnapStop", "snapStop"),
        ("scrollSnapType", "snapType"),
        ("touchAction", "touch"),
        ("userSelect", "select"),
        ("captionSide", "caption"),
        ("scrollbarWidth", "scrollbar"),
        ("flexWrapReverse", "flexWrap: 'wrap-reverse'"),
        ("flexNowrap", "flexWrap: 'nowrap'"),
    ];

    /// Every canonical-key suggestion the table offers.
    ///
    /// These strings are the whole value of the unknown-key diagnostic: the
    /// warning fires either way, but without the suggestion it tells an author
    /// their key is wrong and nothing about what to write instead, which for a
    /// name like `borderTopLeftRadius` is the difference between a five-second
    /// fix and a search through the docs. The table is generated, so the entries
    /// are listed here rather than derived from it — an entry that disappears
    /// from the generator must fail here rather than pass by agreeing with
    /// itself.
    #[test]
    fn every_css_property_name_maps_to_its_canonical_key() {
        for (alias, canonical) in CANONICAL_KEY_SUGGESTIONS {
            assert_eq!(
                key_suggestion(alias),
                Some(*canonical),
                "suggestion for {alias}"
            );
        }

        // A key that IS canonical has nothing to suggest, so the lookup must
        // not answer for everything; nor does a split shorthand, whose value
        // would be prose naming two keys rather than one key to write.
        for key in [
            "p",
            "bg",
            "display",
            "alignContent",
            "notAKeyAtAll",
            "font",
            "scrollbarColor",
        ] {
            assert_eq!(key_suggestion(key), None, "{key}");
        }
    }

    /// A CSS shorthand csszyx writes as two keys names its `canonical-key`
    /// form, whose help names both keys.
    #[test]
    fn every_split_shorthand_names_its_form() {
        assert_eq!(split_shorthand_form("font"), Some("font"));
        assert_eq!(
            split_shorthand_form("scrollbarColor"),
            Some("scrollbar-color")
        );
        for key in ["fontFamily", "weight", "scrollbarThumb", "p"] {
            assert_eq!(split_shorthand_form(key), None, "{key}");
        }
    }

    /// Every removed key explains where its feature went.
    ///
    /// A migration note is the only thing standing between an author whose
    /// working code stopped working and a silent no-op. Losing one turns a
    /// removal into an unexplained blank.
    #[test]
    fn every_removed_key_carries_its_migration_note() {
        for (key, note) in [
            ("maskFrom", "write the from stop on its layer: `maskLinear`, `maskRadial` or `maskConic` take `{ from }`"),
            ("maskTo", "write the to stop on its layer: `maskLinear`, `maskRadial` or `maskConic` take `{ to }`"),
            ("maskVia", "write `{ from, to }` on `maskLinear`, `maskRadial` or `maskConic`; Tailwind masks have no via stop"),
            ("maskShape", "write the shape on `maskRadial`: `{ shape: 'circle' }` or `{ shape: 'ellipse' }`"),
            ("fontVariant", "write one key per group: `numFigure`, `numSpacing`, `numFraction`, `numOrdinal`, `numSlashedZero`, or `nums: 'normal'`"),
        ] {
            assert_eq!(key_migration_note(key), Some(note), "note for {key}");
        }

        for key in ["maskLinear", "p", "bg"] {
            assert_eq!(key_migration_note(key), None, "{key}");
        }
    }
}

#[cfg(test)]
mod grouped_key_tables_tests {
    use super::tables::{
        closed_enum_affix, closed_enum_value_move, closed_enum_values, global_keyword_for_group,
        global_keyword_groups,
    };

    /// Every group key finds its stand-alone key, and every stand-alone key
    /// lists exactly those groups.
    #[test]
    fn every_group_key_belongs_to_its_standalone_key() {
        for global in ["nums", "touch", "contain"] {
            let groups = global_keyword_groups(global).expect("a stand-alone key");
            for group in groups.split(' ') {
                assert_eq!(global_keyword_for_group(group), Some(global), "{group}");
            }
        }
        assert_eq!(global_keyword_groups("p"), None);
        assert_eq!(global_keyword_for_group("p"), None);
    }

    #[test]
    fn every_moved_touch_value_names_its_group_key() {
        for (value, key, replacement) in [
            ("pan-x", "touchPanX", "x"),
            ("pan-left", "touchPanX", "left"),
            ("pan-right", "touchPanX", "right"),
            ("pan-y", "touchPanY", "y"),
            ("pan-up", "touchPanY", "up"),
            ("pan-down", "touchPanY", "down"),
            ("pinch-zoom", "touchPinchZoom", "true"),
        ] {
            assert_eq!(
                closed_enum_value_move("touch", value),
                Some((key, replacement))
            );
        }
        assert_eq!(closed_enum_value_move("touch", "none"), None);
    }

    #[test]
    fn the_grouped_closed_keys_name_their_values_and_fixed_part() {
        for (key, values, affix) in [
            ("touch", "auto, none, manipulation", ("touch-", "")),
            ("touchPanX", "x, left, right", ("touch-pan-", "")),
            ("touchPanY", "y, up, down", ("touch-pan-", "")),
            ("contain", "none, strict, content", ("contain-", "")),
            ("containSize", "size, inline-size", ("contain-", "")),
            ("transformStyle", "flat, 3d", ("transform-", "")),
        ] {
            assert_eq!(closed_enum_values(key), Some(values), "{key}");
            assert_eq!(closed_enum_affix(key), Some(affix), "{key}");
        }
    }
}

#[cfg(test)]
mod reverse_tables_tests {
    use super::reverse_tables::{
        reverse_property_key, EXTRA_REVERSE_PREFIXES, REVERSE_PROPERTY_MAP,
    };
    use super::tables::property_prefix;

    /// The TypeScript rendering of the same table, as migrate reads it today.
    ///
    /// Both renderings come out of one generator run, so `pnpm gen:reverse-map
    /// --check` already refuses a stale pair. This reads the TypeScript back in
    /// anyway: the check proves the files match the generator, and this proves
    /// the two files say the same thing to their two readers.
    fn typescript_entries() -> Vec<(String, String)> {
        let path = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../compiler/src/migrate-tables/generated/reverse-property-map.ts"
        );
        let source = std::fs::read_to_string(path)
            .expect("the TypeScript reverse map is generated into packages/compiler");
        source
            .lines()
            .filter_map(|line| {
                let (key, rest) = line.strip_prefix("    ")?.split_once(": '")?;
                let (value, _) = rest.split_once('\'')?;
                Some((key.trim_matches('\'').to_string(), value.to_string()))
            })
            .collect()
    }

    #[test]
    fn the_rust_table_lists_exactly_what_the_typescript_table_lists() {
        let typescript = typescript_entries();
        let parsed = typescript.len();
        assert!(parsed > 200, "parsed only {parsed} entries");
        let rust: Vec<(String, String)> = REVERSE_PROPERTY_MAP
            .iter()
            .map(|(prefix, key)| (prefix.to_string(), key.to_string()))
            .collect();
        assert_eq!(rust, typescript);
    }

    #[test]
    fn every_listed_prefix_looks_up_to_its_key() {
        for (prefix, key) in REVERSE_PROPERTY_MAP {
            assert_eq!(reverse_property_key(prefix), Some(*key), "{prefix}");
        }
        assert_eq!(reverse_property_key("not-a-prefix"), None);
        assert_eq!(reverse_property_key(""), None);
    }

    /// The inversion is only right if the forward table lowers the chosen key
    /// back to the prefix. The extras are exactly the prefixes the forward
    /// table cannot reach, so for those the same lookup must disagree.
    #[test]
    fn every_inverted_prefix_is_what_the_forward_table_lowers_its_key_to() {
        assert_ne!(EXTRA_REVERSE_PREFIXES, [] as [&str; 0]);
        for (prefix, key) in REVERSE_PROPERTY_MAP {
            if EXTRA_REVERSE_PREFIXES.contains(prefix) {
                assert_ne!(
                    property_prefix(key),
                    Some(*prefix),
                    "{prefix} is not an extra"
                );
            } else {
                assert_eq!(property_prefix(key), Some(*prefix), "{prefix} -> {key}");
            }
        }
        for prefix in EXTRA_REVERSE_PREFIXES {
            assert!(
                REVERSE_PROPERTY_MAP
                    .iter()
                    .any(|(listed, _)| listed == prefix),
                "extra {prefix} is missing from the table"
            );
        }
    }

    #[test]
    fn prefixes_are_unique_and_sorted() {
        for pair in REVERSE_PROPERTY_MAP.windows(2) {
            assert!(pair[0].0 < pair[1].0, "{} before {}", pair[0].0, pair[1].0);
        }
    }
}

#[cfg(test)]
mod migrate_tables_tests {
    use std::collections::BTreeMap;

    use super::migrate_tables::{
        boolean_value, reverse_boolean, reverse_variant, BooleanValue, BOOLEAN_VALUE_MAP,
        KNOWN_BREAKPOINTS, KNOWN_VARIANTS, MIGRATE_SETS, REVERSE_BOOLEAN_MAP, REVERSE_VARIANT_MAP,
        SORTED_PREFIXES,
    };
    use super::reverse_tables::REVERSE_PROPERTY_MAP;
    use super::tables::is_known_variant;

    /// migrate's hand-written tables, read back from the TypeScript that is
    /// still their source of truth.
    ///
    /// The generator evaluates that module and renders what it finds, so its
    /// `--check` already refuses a stale file. This reads the source text
    /// instead, so the two cannot agree by both being wrong about what the
    /// module evaluates to.
    fn typescript_source() -> String {
        let path = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../compiler/src/migrate-tables/reverse-map.ts"
        );
        std::fs::read_to_string(path).expect("migrate's reverse-map.ts is in packages/compiler")
    }

    /// The quoted strings on one line of a table body, in order.
    ///
    /// The module is formatter-owned, so every quote on a line is paired:
    /// the odd segments between quotes are the values.
    fn quoted(line: &str) -> Vec<String> {
        line.split('\'')
            .skip(1)
            .step_by(2)
            .map(str::to_string)
            .collect()
    }

    /// Every `export const NAME = new Set([...])` in the module, spreads
    /// resolved against the sets declared before them and the ones it imports.
    fn typescript_sets() -> BTreeMap<String, Vec<String>> {
        let source = typescript_source();
        let mut sets = parse_sets_over(&source, &imported_sets());
        // The sets the module re-exports from the module the lowering shares,
        // which holds others the migrate tables do not carry.
        let shared = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../compiler/src/shadow-size-keywords.ts"
        );
        let names = source
            .lines()
            .find(|line| line.ends_with("from '../shadow-size-keywords.js';"))
            .and_then(|line| line.split_once('{')?.1.split_once('}'))
            .map(|(names, _)| names.split(',').map(str::trim).collect::<Vec<_>>())
            .expect("reverse-map.ts re-exports from shadow-size-keywords.ts");
        sets.extend(
            parse_sets(
                &std::fs::read_to_string(shared)
                    .expect("shadow-size-keywords.ts is in packages/compiler"),
            )
            .into_iter()
            .filter(|(name, _)| names.contains(&name.as_str())),
        );
        sets
    }

    /// The compiler's sets the module spreads, by the name it imports them as.
    ///
    /// `NEGATIVE_ALLOWED` is the compiler's list plus migrate's own extras; it
    /// was a hand copy, and fell behind the compiler's.
    fn imported_sets() -> BTreeMap<String, Vec<String>> {
        let path = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../compiler/src/transform-core.ts"
        );
        let source =
            std::fs::read_to_string(path).expect("transform-core.ts is in packages/compiler");
        let start = source
            .find("export const NEGATIVE_ALLOWED")
            .expect("transform-core.ts exports NEGATIVE_ALLOWED");
        let block = &source[start..];
        let end = block.find("]);").expect("NEGATIVE_ALLOWED is closed") + "]);".len();
        let mut sets = parse_sets(&block[..end]);
        BTreeMap::from([(
            "COMPILER_NEGATIVE_ALLOWED".to_string(),
            sets.remove("NEGATIVE_ALLOWED")
                .expect("NEGATIVE_ALLOWED parses"),
        )])
    }

    /// The same, over source text handed in — so the parser's own failure
    /// modes can be exercised without a module that has to exhibit them.
    fn parse_sets(source: &str) -> BTreeMap<String, Vec<String>> {
        parse_sets_over(source, &BTreeMap::new())
    }

    /// The same, with sets declared elsewhere that a spread may also read.
    fn parse_sets_over(
        source: &str,
        imported: &BTreeMap<String, Vec<String>>,
    ) -> BTreeMap<String, Vec<String>> {
        let mut sets: BTreeMap<String, Vec<String>> = BTreeMap::new();
        let mut current: Option<(String, Vec<String>)> = None;
        for line in source.lines() {
            let trimmed = line.trim();
            if trimmed.starts_with("//") {
                continue;
            }
            if let Some((name, members)) = current.as_mut() {
                if trimmed.starts_with("])") {
                    sets.insert(name.clone(), members.clone());
                    current = None;
                } else if let Some(spread) = trimmed.strip_prefix("...") {
                    let spread = spread.trim_end_matches(',');
                    // Named, because indexing answers "no entry found for key"
                    // and that says nothing about which table went missing.
                    // A spread reads a set declared ABOVE it, so a miss means
                    // either the order changed or the name was not parsed —
                    // the latter is what a new type annotation once caused.
                    let spread_members = sets
                        .get(spread)
                        .or_else(|| imported.get(spread))
                        .unwrap_or_else(|| panic!("{spread} is spread before it is declared"));
                    members.extend(spread_members.iter().cloned());
                } else {
                    // A Set keeps the first of two equal members.
                    for member in quoted(trimmed) {
                        if !members.contains(&member) {
                            members.push(member);
                        }
                    }
                }
                continue;
            }
            let Some(declaration) = trimmed.strip_prefix("export const ") else {
                continue;
            };
            let Some((declared, initializer)) = declaration.split_once(" = new Set([") else {
                continue;
            };
            // The compiler package builds its declarations in isolation, so an
            // exported table states its own type. The name is what precedes
            // that annotation, and a spread below looks the name up.
            let name = declared
                .split_once(':')
                .map_or(declared, |(name, _)| name)
                .trim();
            let members = quoted(initializer);
            if initializer.contains("])") {
                sets.insert(name.to_string(), members);
            } else {
                current = Some((name.to_string(), members));
            }
        }
        sets
    }

    /// The lines of one `export const NAME: ... = {` block, comments dropped.
    fn typescript_block(name: &str) -> Vec<String> {
        let source = typescript_source();
        let start = format!("export const {name}");
        let mut lines = source
            .lines()
            .skip_while(|line| !line.starts_with(&start))
            .skip_while(|line| !line.ends_with("= {"))
            .skip(1)
            .take_while(|line| !line.starts_with("};"))
            .map(|line| line.trim().to_string())
            .filter(|line| !line.starts_with("//"))
            .collect::<Vec<_>>();
        lines.retain(|line| !line.is_empty());
        assert!(!lines.is_empty(), "no block for {name}");
        lines
    }

    /// `key: 'value',` pairs of a string-valued record block.
    fn typescript_string_record(name: &str) -> Vec<(String, String)> {
        typescript_block(name)
            .iter()
            .filter_map(|line| {
                let (key, rest) = line.split_once(": '")?;
                let (value, _) = rest.split_once('\'')?;
                Some((key.trim_matches('\'').to_string(), value.to_string()))
            })
            .collect()
    }

    /// One `'...'`-quoted field of an object literal, if the literal has it.
    fn field(text: &str, field: &str) -> Option<String> {
        let (_, after) = text.split_once(&format!("{field}: '"))?;
        after.split_once('\'').map(|(value, _)| value.to_string())
    }

    #[test]
    #[should_panic(expected = "MISSING is spread before it is declared")]
    fn a_spread_of_an_undeclared_set_names_what_it_could_not_find() {
        // The reader resolves a spread against the sets it has already seen,
        // so a name it has not seen is either a reordering or a declaration it
        // failed to parse — which is what a new type annotation once caused.
        // Indexing answered "no entry found for key" for both.
        parse_sets("export const A: ReadonlySet<string> = new Set([\n  ...MISSING,\n]);\n");
    }

    #[test]
    fn every_typescript_set_is_rendered_with_the_same_members() {
        let typescript = typescript_sets();
        let parsed = typescript.len();
        assert!(parsed > 20, "parsed only {parsed} sets");
        let rust: BTreeMap<String, Vec<String>> = MIGRATE_SETS
            .iter()
            .map(|(name, members, _)| {
                (
                    name.to_string(),
                    members.iter().map(ToString::to_string).collect(),
                )
            })
            .collect();
        assert_eq!(rust, typescript);
    }

    #[test]
    fn every_set_predicate_accepts_its_members_and_nothing_else() {
        for (name, members, contains) in MIGRATE_SETS {
            for member in *members {
                assert!(contains(member), "{name} should contain {member}");
            }
            assert!(!contains("not-a-member"), "{name}");
            assert!(!contains(""), "{name}");
        }
    }

    #[test]
    fn the_string_records_match_the_typescript_records() {
        let rust = |pairs: &[(&str, &str)]| -> Vec<(String, String)> {
            pairs
                .iter()
                .map(|(key, value)| (key.to_string(), value.to_string()))
                .collect()
        };
        assert_eq!(
            rust(REVERSE_BOOLEAN_MAP),
            typescript_string_record("REVERSE_BOOLEAN_MAP")
        );
        assert_eq!(
            rust(REVERSE_VARIANT_MAP),
            typescript_string_record("REVERSE_VARIANT_MAP")
        );
    }

    #[test]
    fn the_boolean_value_map_matches_the_typescript_record() {
        let mut expected = Vec::new();
        let mut entry = String::new();
        for line in typescript_block("BOOLEAN_VALUE_MAP") {
            entry.push_str(&line);
            entry.push(' ');
            if !line.ends_with("},") {
                continue;
            }
            let (class, object) = entry.split_once(": {").expect("an entry");
            expected.push((
                class.trim().trim_matches('\'').to_string(),
                field(object, "prop").expect("prop"),
                field(object, "value").expect("value"),
                field(object, "cssProperty"),
            ));
            entry.clear();
        }
        let actual: Vec<(String, String, String, Option<String>)> = BOOLEAN_VALUE_MAP
            .iter()
            .map(|(class, entry)| {
                (
                    class.to_string(),
                    entry.prop.to_string(),
                    entry.value.to_string(),
                    entry.css_property.map(str::to_string),
                )
            })
            .collect();
        assert_eq!(actual, expected);
    }

    #[test]
    fn every_record_entry_looks_up_to_its_value() {
        for (class, key) in REVERSE_BOOLEAN_MAP {
            assert_eq!(reverse_boolean(class), Some(*key), "{class}");
        }
        for (variant, key) in REVERSE_VARIANT_MAP {
            assert_eq!(reverse_variant(variant), Some(*key), "{variant}");
        }
        for (class, entry) in BOOLEAN_VALUE_MAP {
            assert_eq!(boolean_value(class), Some(*entry), "{class}");
        }
        assert_eq!(reverse_boolean("not-a-class"), None);
        assert_eq!(reverse_variant("not-a-variant"), None);
        assert_eq!(boolean_value("not-a-class"), None);
        assert_eq!(
            boolean_value("antialiased"),
            Some(BooleanValue {
                prop: "fontSmoothing",
                value: "grayscale",
                css_property: Some("font-smoothing"),
            })
        );
        assert_eq!(
            boolean_value("snap-x"),
            Some(BooleanValue {
                prop: "snapType",
                value: "x",
                css_property: None
            })
        );
    }

    /// Longest-prefix matching only works if the longer prefix is tried
    /// first: `border-t` must win over `border` for `border-t-2`.
    #[test]
    fn sorted_prefixes_are_the_reverse_map_prefixes_longest_first() {
        let mut expected: Vec<&str> = REVERSE_PROPERTY_MAP
            .iter()
            .map(|(prefix, _)| *prefix)
            .collect();
        expected.sort_by(|a, b| b.len().cmp(&a.len()).then_with(|| a.cmp(b)));
        assert_eq!(SORTED_PREFIXES, expected.as_slice());
    }

    /// migrate must not write a variant the compiler would then reject.
    #[test]
    fn migrate_only_knows_variants_the_compiler_accepts() {
        for variant in KNOWN_VARIANTS {
            assert!(is_known_variant(variant), "{variant}");
        }
        for breakpoint in KNOWN_BREAKPOINTS {
            assert!(KNOWN_VARIANTS.contains(breakpoint), "{breakpoint}");
        }
    }
}
