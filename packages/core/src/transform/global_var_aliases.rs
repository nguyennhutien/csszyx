//! Global custom-property alias application for static sz IR.
//!
//! Kept as an IR-level transform so class lowering and source
//! rewrite read the same aliased view of static `sz` values.

use std::collections::BTreeMap;

use super::{
    CssVariableMapEntry, GlobalVarAliasEntry, SourceIr, StaticSzObject, StaticSzValue,
    StaticTernaryIr,
};

/// Result of applying global variable aliases to source IR.
#[derive(Debug, Clone, PartialEq)]
pub struct GlobalVarAliasApplication {
    /// IR with exact static global custom-property values rewritten to aliases.
    pub ir: SourceIr,
    /// Original-to-alias metadata for values that were actually rewritten.
    pub variable_map: Vec<CssVariableMapEntry>,
}

/// Applies exact global custom-property aliases to static sz IR.
pub fn apply_global_var_aliases(
    ir: &SourceIr,
    aliases: &[GlobalVarAliasEntry],
) -> GlobalVarAliasApplication {
    let alias_map = normalize_aliases(aliases);
    if alias_map.is_empty() {
        return GlobalVarAliasApplication {
            ir: ir.clone(),
            variable_map: Vec::new(),
        };
    }

    let mut next = ir.clone();
    let mut variable_map = Vec::new();
    for attribute in &mut next.sz_attributes {
        rewrite_object(&mut attribute.object, &alias_map, &mut variable_map);
        for ternary in &mut attribute.ternaries {
            rewrite_ternary_classes(ternary, &alias_map, &mut variable_map);
        }
        for part in &mut attribute.array_parts {
            for class_name in &mut part.classes {
                rewrite_class_name(class_name, &alias_map, &mut variable_map);
            }
            if let Some(ternary) = &mut part.ternary {
                rewrite_ternary_classes(ternary, &alias_map, &mut variable_map);
            }
        }
    }

    GlobalVarAliasApplication {
        ir: next,
        variable_map,
    }
}

fn normalize_aliases(aliases: &[GlobalVarAliasEntry]) -> BTreeMap<String, String> {
    aliases
        .iter()
        .filter(|entry| entry.original.starts_with("--") && entry.alias.starts_with("--"))
        .map(|entry| (entry.original.clone(), entry.alias.clone()))
        .collect()
}

fn rewrite_object(
    object: &mut StaticSzObject,
    aliases: &BTreeMap<String, String>,
    variable_map: &mut Vec<CssVariableMapEntry>,
) {
    for property in &mut object.properties {
        rewrite_value(&mut property.value, aliases, variable_map);
    }
}

fn rewrite_value(
    value: &mut StaticSzValue,
    aliases: &BTreeMap<String, String>,
    variable_map: &mut Vec<CssVariableMapEntry>,
) {
    match value {
        StaticSzValue::String(current) => {
            if let Some(alias) = aliases.get(current.as_str()) {
                let original = std::mem::replace(current, alias.clone());
                push_variable_map(variable_map, original, alias.clone());
            }
        }
        StaticSzValue::Object(object) => rewrite_object(object, aliases, variable_map),
        StaticSzValue::Number(_) | StaticSzValue::Boolean(_) => {}
    }
}

fn rewrite_ternary_classes(
    ternary: &mut StaticTernaryIr,
    aliases: &BTreeMap<String, String>,
    variable_map: &mut Vec<CssVariableMapEntry>,
) {
    for class_name in &mut ternary.consequent_classes {
        rewrite_class_name(class_name, aliases, variable_map);
    }
    // A chain arm carries classes the emitter can pick, so it has to be
    // renamed with the rest: a class left un-aliased here would reach the DOM
    // under a name the mangled stylesheet no longer defines, and only for the
    // input that reaches that arm.
    for arm in &mut ternary.chain_arms {
        for class_name in &mut arm.classes {
            rewrite_class_name(class_name, aliases, variable_map);
        }
    }
    for class_name in &mut ternary.alternate_classes {
        rewrite_class_name(class_name, aliases, variable_map);
    }
}

/// Renames every whole custom-property name in `class_name` that has an alias.
///
/// A name is a maximal run of name characters that starts with `--`, so a
/// longer name is never renamed through a shorter one it starts with
/// (`--brand` in `--brand-dark`), nor a name inside another word
/// (`a--brand.png`). That is how the stylesheet side reads a name too: it
/// looks up the whole word after `var(`. Each name is looked up once, in the
/// text as written, so an alias that is also an original is not renamed again.
///
/// Cost: one pass with `O(n log m)` lookups for a class of `n` bytes and `m`
/// aliases. Each rename also checks `variable_map` for the pair, linear in the
/// names this file has renamed so far. The worst case is a class made only of
/// names. Total on any text: bytes outside ASCII and a backslash escape belong
/// to the name they stand in, and a run of dashes with no name is left as it
/// is. Runs on the native and wasm lanes alike; the runtime has no alias table.
fn rewrite_class_name(
    class_name: &mut String,
    aliases: &BTreeMap<String, String>,
    variable_map: &mut Vec<CssVariableMapEntry>,
) {
    let bytes = class_name.as_bytes();
    let mut rewritten: Option<String> = None;
    let mut copied = 0;
    let mut at = 0;
    loop {
        let end = name_run_end(bytes, at);
        if end == at {
            // Not a name byte, or the end of the class.
            if at == bytes.len() {
                break;
            }
            at += 1;
            continue;
        }
        let run = &class_name[at..end];
        if let Some((original, alias)) = run
            .starts_with("--")
            .then(|| aliases.get_key_value(run))
            .flatten()
        {
            let out = rewritten.get_or_insert_with(|| String::with_capacity(class_name.len()));
            out.push_str(&class_name[copied..at]);
            out.push_str(alias);
            copied = end;
            push_variable_map(variable_map, original.clone(), alias.clone());
        }
        at = end;
    }
    if let Some(mut out) = rewritten {
        out.push_str(&class_name[copied..]);
        *class_name = out;
    }
}

/// Where the run of custom-property name bytes that starts at `at` ends:
/// ASCII letters, digits, `_`, `-`, every byte outside ASCII, and a backslash
/// with the byte after it, if there is one.
fn name_run_end(bytes: &[u8], mut at: usize) -> usize {
    while let Some(&byte) = bytes.get(at) {
        if byte == b'\\' {
            at = (at + 2).min(bytes.len());
        } else if byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-' || !byte.is_ascii() {
            at += 1;
        } else {
            break;
        }
    }
    at
}

fn push_variable_map(
    variable_map: &mut Vec<CssVariableMapEntry>,
    original: String,
    mangled: String,
) {
    if variable_map
        .iter()
        .any(|entry| entry.original == original && entry.mangled == mangled)
    {
        return;
    }
    variable_map.push(CssVariableMapEntry { original, mangled });
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use super::{apply_global_var_aliases, rewrite_class_name};
    use crate::transform::{
        parser::parse_source_shell, GlobalVarAliasEntry, SourceIr, StaticSzObject,
        StaticSzProperty, StaticSzValue, SzAttributeIr, TextSpan, TransformFile,
    };

    /// `rewrite_class_name` on one class, as `(class after, names recorded)`.
    fn rewritten(class_name: &str, aliases: &[(&str, &str)]) -> (String, Vec<String>) {
        let aliases: BTreeMap<String, String> = aliases
            .iter()
            .map(|(original, alias)| ((*original).to_owned(), (*alias).to_owned()))
            .collect();
        let mut class_name = class_name.to_owned();
        let mut variable_map = Vec::new();
        rewrite_class_name(&mut class_name, &aliases, &mut variable_map);
        let recorded = variable_map
            .into_iter()
            .map(|entry| format!("{}={}", entry.original, entry.mangled))
            .collect();
        (class_name, recorded)
    }

    /// A name that starts with an aliased name is a different property.
    ///
    /// `--brand` sorts before `--brand-dark`, so replacing by substring renamed
    /// the front of the longer name and left `var(--g0-dark)`, a property no
    /// stylesheet defines, in a build that reported nothing.
    #[test]
    fn a_name_inside_a_longer_name_is_not_renamed() {
        let aliases = [("--brand", "--g0"), ("--brand-dark", "--g1")];

        assert_eq!(
            rewritten("bg-[var(--brand-dark)]", &aliases),
            (
                "bg-[var(--g1)]".to_owned(),
                vec!["--brand-dark=--g1".to_owned()]
            )
        );
        assert_eq!(
            rewritten("bg-[var(--brand)]", &aliases),
            ("bg-[var(--g0)]".to_owned(), vec!["--brand=--g0".to_owned()])
        );
    }

    #[test]
    fn a_longer_name_with_no_alias_keeps_its_spelling() {
        for class_name in [
            "bg-[var(--brand-dark)]",
            "bg-[var(--brand_2)]",
            "bg-[var(--brand2)]",
            "bg-[var(--brand\u{e9})]",
            "bg-[var(--brand\\:x)]",
            "bg-[url(/img/a--brand.png)]",
            "bg-[var(--x--brand)]",
        ] {
            assert_eq!(
                rewritten(class_name, &[("--brand", "--g0")]),
                (class_name.to_owned(), Vec::new()),
                "{class_name}"
            );
        }
    }

    /// An alias is the final name: it is not looked up again as an original.
    #[test]
    fn an_alias_that_is_also_an_original_is_not_renamed_twice() {
        let aliases = [("--a", "--b"), ("--b", "--c")];

        assert_eq!(
            rewritten("bg-[var(--a)]", &aliases),
            ("bg-[var(--b)]".to_owned(), vec!["--a=--b".to_owned()])
        );
        assert_eq!(
            rewritten("[--a:var(--b)]", &aliases),
            (
                "[--b:var(--c)]".to_owned(),
                vec!["--a=--b".to_owned(), "--b=--c".to_owned()]
            )
        );
    }

    #[test]
    fn every_occurrence_in_one_class_is_renamed_and_recorded_once() {
        assert_eq!(
            rewritten(
                "bg-[color-mix(in_srgb,var(--brand),var(--brand)_50%)]",
                &[("--brand", "--g0")]
            ),
            (
                "bg-[color-mix(in_srgb,var(--g0),var(--g0)_50%)]".to_owned(),
                vec!["--brand=--g0".to_owned()]
            )
        );
        assert_eq!(
            rewritten("hover:text-(--brand)", &[("--brand", "--g0")]).0,
            "hover:text-(--g0)"
        );
    }

    /// Total on any class text: dashes with no name, a name at either end, a
    /// trailing escape, and text outside ASCII all come back whole.
    #[test]
    fn text_that_holds_no_whole_aliased_name_comes_back_unchanged() {
        for class_name in [
            "",
            "-",
            "--",
            "---",
            "p-4",
            "--brand\\",
            "\\--brand",
            "\u{1F600}--brandy",
            "bg-[var(--)]",
        ] {
            assert_eq!(
                rewritten(class_name, &[("--brand", "--g0")]).0,
                class_name,
                "{class_name:?}"
            );
        }
        assert_eq!(rewritten("--brand", &[("--brand", "--g0")]).0, "--g0");
        assert_eq!(
            rewritten("\u{1F600}(--brand)\u{e9}", &[("--brand", "--g0")]).0,
            "\u{1F600}(--g0)\u{e9}"
        );
    }

    /// Scale: 20,000 references to 5,000 aliased names that share long
    /// prefixes, some the start of another (`--tx50` and `--tx500`), each take
    /// their own alias.
    #[test]
    fn many_names_that_prefix_each_other_each_take_their_own_alias() {
        let names: Vec<String> = (0..5_000)
            .map(|n| format!("--t{}{n}", "x".repeat(n % 50 + 1)))
            .collect();
        let aliases: BTreeMap<String, String> = names
            .iter()
            .enumerate()
            .map(|(n, name)| (name.clone(), format!("--g{n}_")))
            .collect();
        let references: Vec<&String> = (0..20_000).map(|n| &names[n % names.len()]).collect();
        let join = |spell: &dyn Fn(&String) -> String| {
            references
                .iter()
                .map(|name| spell(name))
                .collect::<Vec<_>>()
                .join(",")
        };
        let mut class_name = join(&|name| format!("var({name})"));
        let expected = join(&|name| format!("var({})", aliases[name]));
        let mut variable_map = Vec::new();

        rewrite_class_name(&mut class_name, &aliases, &mut variable_map);

        assert_eq!(class_name, expected);
        assert_eq!(variable_map.len(), names.len());
    }

    /// The same shape through the parser: a conditional `sz` lowers each arm
    /// to a class before the aliases are applied.
    #[test]
    fn a_conditional_arm_takes_the_alias_of_its_whole_name() {
        let source = "const A=({c})=><div sz={c?{bg:'var(--brand-dark)'}:{bg:'var(--brand)'}}/>;";
        let ir = parse_source_shell(&TransformFile {
            filename: "/repo/src/App.tsx".to_string(),
            source: source.to_string(),
        })
        .ir;

        let result = apply_global_var_aliases(
            &ir,
            &[
                GlobalVarAliasEntry {
                    original: "--brand".to_string(),
                    alias: "--g0".to_string(),
                },
                GlobalVarAliasEntry {
                    original: "--brand-dark".to_string(),
                    alias: "--g1".to_string(),
                },
            ],
        );

        let ternary = &result.ir.sz_attributes[0].ternaries[0];
        assert_eq!(ternary.consequent_classes, ["bg-[var(--g1)]"]);
        assert_eq!(ternary.alternate_classes, ["bg-[var(--g0)]"]);
    }

    #[test]
    fn a_static_value_takes_an_alias_only_when_it_is_the_whole_name() {
        let source = "const A=()=><div sz={{bg:'--brand',color:'red-500'}}/>;";
        let ir = parse_source_shell(&TransformFile {
            filename: "/repo/src/App.tsx".to_string(),
            source: source.to_string(),
        })
        .ir;

        let result = apply_global_var_aliases(
            &ir,
            &[GlobalVarAliasEntry {
                original: "--brand".to_string(),
                alias: "--g0".to_string(),
            }],
        );

        let values: Vec<_> = result.ir.sz_attributes[0]
            .object
            .properties
            .iter()
            .map(|property| &property.value)
            .collect();
        assert_eq!(
            values,
            [
                &StaticSzValue::String("--g0".to_string()),
                &StaticSzValue::String("red-500".to_string()),
            ]
        );
    }

    #[test]
    fn returns_the_original_ir_when_no_valid_aliases_exist() {
        let ir = SourceIr::empty("/repo/src/App.tsx".to_string(), 100);

        let empty = apply_global_var_aliases(&ir, &[]);
        assert_eq!(empty.ir, ir);
        assert_eq!(empty.variable_map, []);

        let invalid = apply_global_var_aliases(
            &ir,
            &[GlobalVarAliasEntry {
                original: "brand-primary".to_string(),
                alias: "g0".to_string(),
            }],
        );
        assert_eq!(invalid.ir, ir);
        assert_eq!(invalid.variable_map, []);
    }

    #[test]
    fn rewrites_static_object_values_and_records_metadata() {
        let mut ir = SourceIr::empty("/repo/src/App.tsx".to_string(), 100);
        ir.sz_attributes.push(SzAttributeIr {
            attribute_span: TextSpan { start: 1, end: 10 },
            value_span: TextSpan { start: 4, end: 9 },
            object: StaticSzObject {
                properties: vec![StaticSzProperty {
                    key: "bg".to_string(),
                    span: TextSpan { start: 5, end: 8 },
                    value: StaticSzValue::String("--brand-primary".to_string()),
                }],
            },
            literal_class_name: None,
            rewrites_empty_class: false,
            ternaries: Vec::new(),
            array_parts: Vec::new(),
            runtime_fallback: false,
            runtime_fallback_spread: false,
            candidate_classes: Vec::new(),
            runtime_fallback_diagnostic: None,
            dynamic_css_vars: Vec::new(),
            dropped_dynamic_keys: Vec::new(),
            folded_attribute_spans: Vec::new(),
        });

        let result = apply_global_var_aliases(
            &ir,
            &[GlobalVarAliasEntry {
                original: "--brand-primary".to_string(),
                alias: "--g0".to_string(),
            }],
        );

        assert_eq!(
            result.ir.sz_attributes[0].object.properties[0].value,
            StaticSzValue::String("--g0".to_string())
        );
        assert_eq!(result.variable_map.len(), 1);
        assert_eq!(result.variable_map[0].original, "--brand-primary");
        assert_eq!(result.variable_map[0].mangled, "--g0");
    }

    #[test]
    fn rewrites_nested_array_and_ternary_aliases_without_duplicate_metadata() {
        let source = "const A=({on})=><div sz={[{bg:'--brand-primary'}, on ? {color:'--brand-primary'} : {borderColor:'--brand-secondary'}]}/>;";
        let ir = parse_source_shell(&TransformFile {
            filename: "/repo/src/App.tsx".to_string(),
            source: source.to_string(),
        })
        .ir;

        let result = apply_global_var_aliases(
            &ir,
            &[
                GlobalVarAliasEntry {
                    original: "--brand-primary".to_string(),
                    alias: "--g0".to_string(),
                },
                GlobalVarAliasEntry {
                    original: "--brand-secondary".to_string(),
                    alias: "--g1".to_string(),
                },
            ],
        );
        let attribute = &result.ir.sz_attributes[0];
        let classes = attribute
            .array_parts
            .iter()
            .flat_map(|part| {
                part.classes
                    .iter()
                    .chain(part.ternary.iter().flat_map(|ternary| {
                        ternary
                            .consequent_classes
                            .iter()
                            .chain(ternary.chain_arms.iter().flat_map(|arm| arm.classes.iter()))
                            .chain(ternary.alternate_classes.iter())
                    }))
            })
            .cloned()
            .collect::<Vec<_>>();

        assert!(classes
            .iter()
            .all(|class_name| !class_name.contains("--brand-")));
        assert!(classes.iter().any(|class_name| class_name.contains("--g0")));
        assert!(classes.iter().any(|class_name| class_name.contains("--g1")));
        assert_eq!(result.variable_map.len(), 2);
    }

    /// Every arm of a chained conditional is renamed, not just the ends.
    ///
    /// A class left un-aliased in a middle arm reaches the DOM under a name the
    /// mangled stylesheet no longer defines — and only for the input that picks
    /// that arm, so it survives any check that exercises the common path.
    #[test]
    fn rewrites_every_arm_of_a_chained_conditional() {
        let source = "const A=({a,b})=><div sz={a?{bg:'--brand-primary'}:b?{bg:'--brand-middle'}:{bg:'--brand-secondary'}}/>;";
        let ir = parse_source_shell(&TransformFile {
            filename: "/repo/src/App.tsx".to_string(),
            source: source.to_string(),
        })
        .ir;

        let result = apply_global_var_aliases(
            &ir,
            &[
                GlobalVarAliasEntry {
                    original: "--brand-primary".to_string(),
                    alias: "--g0".to_string(),
                },
                GlobalVarAliasEntry {
                    original: "--brand-middle".to_string(),
                    alias: "--g1".to_string(),
                },
                GlobalVarAliasEntry {
                    original: "--brand-secondary".to_string(),
                    alias: "--g2".to_string(),
                },
            ],
        );

        let ternary = &result.ir.sz_attributes[0].ternaries[0];
        assert!(!ternary.chain_arms.is_empty(), "the chain must be parsed");
        let every_class = ternary
            .consequent_classes
            .iter()
            .chain(ternary.chain_arms.iter().flat_map(|arm| arm.classes.iter()))
            .chain(ternary.alternate_classes.iter())
            .cloned()
            .collect::<Vec<_>>();

        assert!(
            every_class
                .iter()
                .all(|class_name| !class_name.contains("--brand-")),
            "{every_class:?}"
        );
        assert!(
            every_class
                .iter()
                .any(|class_name| class_name.contains("--g1")),
            "the middle arm must be renamed too: {every_class:?}"
        );
    }

    #[test]
    fn rewrites_nested_objects_and_property_ternary_classes() {
        let source = "const A=({on})=><div sz={{hover:{bg:'--brand-primary'},color:on?'--brand-primary':'--brand-secondary'}}/>;";
        let ir = parse_source_shell(&TransformFile {
            filename: "/repo/src/App.tsx".to_string(),
            source: source.to_string(),
        })
        .ir;

        let result = apply_global_var_aliases(
            &ir,
            &[
                GlobalVarAliasEntry {
                    original: "--brand-primary".to_string(),
                    alias: "--g0".to_string(),
                },
                GlobalVarAliasEntry {
                    original: "--brand-secondary".to_string(),
                    alias: "--g1".to_string(),
                },
            ],
        );
        let attribute = &result.ir.sz_attributes[0];

        let StaticSzValue::Object(nested) = &attribute.object.properties[0].value else {
            panic!("hover should remain a nested static object");
        };
        assert_eq!(
            nested.properties[0].value,
            StaticSzValue::String("--g0".to_string())
        );
        assert!(attribute.ternaries.iter().all(|ternary| {
            ternary
                .consequent_classes
                .iter()
                .chain(ternary.chain_arms.iter().flat_map(|arm| &arm.classes))
                .chain(&ternary.alternate_classes)
                .all(|class_name| !class_name.contains("--brand-"))
        }));
        assert_eq!(result.variable_map.len(), 2);
    }

    #[test]
    fn ignores_invalid_aliases_and_preserves_non_string_static_values() {
        let mut ir = SourceIr::empty("/repo/src/App.tsx".to_string(), 100);
        ir.sz_attributes.push(SzAttributeIr {
            attribute_span: TextSpan { start: 1, end: 10 },
            value_span: TextSpan { start: 4, end: 9 },
            object: StaticSzObject {
                properties: vec![
                    StaticSzProperty {
                        key: "p".to_string(),
                        span: TextSpan { start: 5, end: 6 },
                        value: StaticSzValue::Number(4.0),
                    },
                    StaticSzProperty {
                        key: "truncate".to_string(),
                        span: TextSpan { start: 7, end: 8 },
                        value: StaticSzValue::Boolean(true),
                    },
                ],
            },
            literal_class_name: None,
            rewrites_empty_class: false,
            ternaries: Vec::new(),
            array_parts: Vec::new(),
            runtime_fallback: false,
            runtime_fallback_spread: false,
            candidate_classes: Vec::new(),
            runtime_fallback_diagnostic: None,
            dynamic_css_vars: Vec::new(),
            dropped_dynamic_keys: Vec::new(),
            folded_attribute_spans: Vec::new(),
        });

        let result = apply_global_var_aliases(
            &ir,
            &[
                GlobalVarAliasEntry {
                    original: "brand-primary".to_string(),
                    alias: "--g0".to_string(),
                },
                GlobalVarAliasEntry {
                    original: "--brand-primary".to_string(),
                    alias: "g0".to_string(),
                },
                GlobalVarAliasEntry {
                    original: "--unused".to_string(),
                    alias: "--g9".to_string(),
                },
            ],
        );

        assert_eq!(result.ir, ir);
        assert_eq!(result.variable_map, []);
    }
}
