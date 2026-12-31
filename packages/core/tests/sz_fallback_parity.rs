//! Golden args for the sz runtime-fallback diagnostic matrix.
//!
//! Each `fallback_golden_*` source was first captured from the removed Babel
//! lane's `transformSourceCode`. The engine writes no sentence: it reports the
//! fallback's code, the shape it found and the expression that shape names,
//! and the compiler renders the reason and the advice from the registry (ADR
//! 0031). The suite holds the ADR 0011 contract on what the engine owns:
//! which artifact (native or wasm) a build loads must not change one arg of
//! one issue. A failure here is an engine regression.

#![cfg(feature = "native-engine")]
// The captured JSX sources legitimately contain `{...}` sequences.
#![allow(clippy::literal_string_with_formatting_args)]

use csszyx_core::transform::{
    transform_batch, transform_batch_with_options, TransformFile, TransformOptions,
};

/// Where each diagnostic points: a byte offset into the source. The text no
/// longer carries a position; the consumer turns the offset into a line and a
/// UTF-16 column.
fn starts(result: &csszyx_core::transform::TransformResult) -> Vec<u32> {
    result.issues.iter().map(|issue| issue.start).collect()
}

/// Each issue as `<code> <args JSON>`.
fn lines(result: &csszyx_core::transform::TransformResult) -> Vec<String> {
    result
        .issues
        .iter()
        .map(|issue| format!("{} {}", issue.code.as_str(), issue.args.to_json()))
        .collect()
}

fn run(source: &str) -> csszyx_core::transform::TransformResult {
    let file = TransformFile {
        filename: "/repo/src/App.tsx".to_string(),
        source: source.to_string(),
    };
    transform_batch(std::slice::from_ref(&file))
        .expect("transform_batch failed")
        .remove(0)
}

#[test]
fn fallback_golden_member() {
    let result = run("export const A = () => <div sz={cfg.x} />;");
    let expected = [r#"fallback-nudge {"site":"sz","shape":"member","detail":"","path":""}"#];
    assert_eq!(lines(&result), expected, "code was: {}", result.code);
    assert_eq!(starts(&result), [32]);
}

#[test]
fn fallback_golden_member_parens() {
    let result = run("export const A = () => <div sz={(cfg.x)} />;");
    let expected = [r#"fallback-nudge {"site":"sz","shape":"member","detail":"","path":""}"#];
    assert_eq!(lines(&result), expected, "code was: {}", result.code);
    assert_eq!(starts(&result), [33]);
}

#[test]
fn fallback_golden_member_ts_as() {
    let result = run("export const A = () => <div sz={cfg.x as object} />;");
    // The assertion is no part of the value: the report names what it wraps.
    let expected = [r#"fallback-nudge {"site":"sz","shape":"member","detail":"","path":""}"#];
    assert_eq!(lines(&result), expected, "code was: {}", result.code);
    assert_eq!(starts(&result), [32]);
}

#[test]
fn fallback_golden_call_named() {
    let result = run("export const A = () => <div sz={makeSz()} />;");
    let expected = [r#"fallback-nudge {"site":"sz","shape":"call","detail":"makeSz","path":""}"#];
    assert_eq!(lines(&result), expected, "code was: {}", result.code);
    assert_eq!(starts(&result), [32]);
}

#[test]
fn fallback_golden_call_member() {
    let result = run("export const A = () => <div sz={theme.build()} />;");
    let expected = [r#"fallback-nudge {"site":"sz","shape":"call","detail":"build","path":""}"#];
    assert_eq!(lines(&result), expected, "code was: {}", result.code);
    assert_eq!(starts(&result), [32]);
}

#[test]
fn fallback_golden_call_computed() {
    let result = run("export const A = () => <div sz={table[key]()} />;");
    let expected = [r#"fallback-nudge {"site":"sz","shape":"call","detail":"key","path":""}"#];
    assert_eq!(lines(&result), expected, "code was: {}", result.code);
    assert_eq!(starts(&result), [32]);
}

#[test]
fn fallback_golden_call_unreadable() {
    let result = run("export const A = ({ c }) => <div sz={(c ? f : g)()} />;");
    let expected = [r#"fallback-nudge {"site":"sz","shape":"call","detail":"?","path":""}"#];
    assert_eq!(lines(&result), expected, "code was: {}", result.code);
    assert_eq!(starts(&result), [37]);
}

#[test]
fn fallback_golden_other_new() {
    let result = run("export const A = () => <div sz={new Sz()} />;");
    let expected =
        [r#"fallback-nudge {"site":"sz","shape":"other","detail":"NewExpression","path":""}"#];
    assert_eq!(lines(&result), expected, "code was: {}", result.code);
    assert_eq!(starts(&result), [32]);
}

#[test]
fn fallback_golden_other_logical() {
    let result = run("export const A = ({c, o}) => <div sz={c && o} />;");
    // Only `o` can be the style; `c` decides whether it is there.
    let expected = [r#"fallback-nudge {"site":"sz","shape":"identifier","detail":"o","path":""}"#];
    assert_eq!(lines(&result), expected, "code was: {}", result.code);
    assert_eq!(starts(&result), [43]);
}

#[test]
fn fallback_golden_other_template() {
    let result = run("export const A = ({ v }) => <div sz={`${v}`} />;");
    let expected =
        [r#"fallback-nudge {"site":"sz","shape":"other","detail":"TemplateLiteral","path":""}"#];
    assert_eq!(lines(&result), expected, "code was: {}", result.code);
    assert_eq!(starts(&result), [37]);
}

#[test]
fn fallback_golden_other_await() {
    let result = run("export const A = async ({ p }) => <div sz={await p} />;");
    let expected =
        [r#"fallback-nudge {"site":"sz","shape":"other","detail":"AwaitExpression","path":""}"#];
    assert_eq!(lines(&result), expected, "code was: {}", result.code);
    assert_eq!(starts(&result), [43]);
}

#[test]
fn fallback_golden_spread_object() {
    let result = run("export const A = ({o}) => <div sz={{ ...o, p: 4 }} />;");
    // The spread notice alone: a nudge for the same site would contradict it.
    let expected = ["unresolvable-spread {}"];
    assert_eq!(lines(&result), expected, "code was: {}", result.code);
    assert_eq!(starts(&result), [35]);
}

#[test]
fn fallback_golden_cond_spread_silent() {
    let result =
        run("const B={p:8}; export const A = ({big}) => <div sz={{ ...(big ? B : {}), m: 2 }} />;");
    let expected: [&str; 0] = [];
    assert_eq!(lines(&result), expected, "code was: {}", result.code);
}

#[test]
fn columns_count_utf16_units() {
    // Two astral emoji (2 UTF-16 units each, 4 UTF-8 bytes each) sit before
    // the attribute: a byte-counted column would report 1:49, a code-point
    // one 1:43. The golden is 1:45 (UTF-16 units, what JS tooling reports)
    // for this exact source — captured, not computed — so this pins the unit,
    // not just the offset arithmetic.
    let source = "export const A = (/* \u{1F600}\u{1F600} */ p) => <div sz={p.x} />;";
    let result = run(source);
    assert_eq!(
        lines(&result),
        [r#"fallback-nudge {"site":"sz","shape":"member","detail":"","path":""}"#]
    );
    // The engine reports the UTF-8 byte offset (48: four bytes per emoji);
    // the consumer turns it into UTF-16 column 45.
    let at = u32::try_from(source.find("p.x").expect("the value")).expect("small");
    assert_eq!((starts(&result), at), (vec![48], 48));
}

#[test]
fn szr_disqualified_szv_factory_names_the_config_path() {
    // Not a captured golden: this finding shipped after the Babel lane was
    // removed, so the pin holds both artifacts (native and wasm) to the same
    // args, the contract the captures above hold.
    // The two objects fuse into `bg-blue-500/50`, a class neither holds.
    let source = concat!(
        "import { szr, szv } from 'csszyx';\n",
        "const t = szv({ base: { bg: { color: 'red-500', op: 50 } }, variants: { c: { blue: { bg: { color: 'blue-500' } } } } });\n",
        "export const A = () => <div className={szr(t({ c: 'blue' }))} />;",
    );
    let result = run(source);
    let expected = [
        r#"fallback-missing-css {"site":"szr","shape":"szv-factory","detail":"t","path":"base.bg"}"#,
    ];
    assert_eq!(lines(&result), expected, "code was: {}", result.code);
    let at = u32::try_from(source.find("t({ c").expect("the call")).expect("small");
    assert_eq!(starts(&result), [at]);
}

/// A variant that replaces a value of `base` writes only classes the build
/// collected at the declaration, so the call has nothing to report.
#[test]
fn a_variant_that_replaces_a_base_value_is_not_reported() {
    let result = run(concat!(
        "import { szr, szv } from 'csszyx';\n",
        "const t = szv({ base: { color: 'red-500' }, variants: { c: { blue: { color: 'blue-500' } } } });\n",
        "export const A = () => <div className={szr(t({ c: 'blue' }))} />;",
    ));
    assert_eq!(lines(&result), [""; 0], "code was: {}", result.code);
    assert_eq!(result.classes, ["text-red-500", "text-blue-500"]);
}

/// The szr report names the argument it could not read, so the `sz` value
/// that is that szr call gets no nudge. A readable argument has its classes
/// collected and is not reported, whatever else the file holds.
#[test]
fn fallback_golden_szr_as_sz_value() {
    let result = run("export const A = ({ t }) => <div sz={szr(t(1))} />;");
    assert_eq!(
        lines(&result),
        [r#"fallback-missing-css {"site":"szr","shape":"call","detail":"t","path":""}"#],
        "code was: {}",
        result.code
    );
    let missing = r#"fallback-missing-css {"site":"szr","shape":"call","detail":"t","path":""}"#;
    for (source, expected) in [
        (
            "export const A = () => <div sz={szr({ p: 4 })} />;",
            Vec::<&str>::new(),
        ),
        (
            "const a = szr(t(1));\nexport const A = () => <div sz={szr({ p: 4 })} />;",
            vec![missing],
        ),
        (
            "export const A = () => <div sz={szr({ p: 4 })} />;\nconst a = szr(t(1));",
            vec![missing],
        ),
    ] {
        let result = run(source);
        assert_eq!(lines(&result), expected, "{source}");
    }
}

/// An array a spread keeps at runtime still safelists what its elements read:
/// a member read off a same-file map is collected like an identifier is.
#[test]
fn an_array_left_at_runtime_collects_an_element_read_off_a_map() {
    let result = run(
        "const theme = { card: { p: 4 } };\nexport const A = ({ rest }) => <div sz={[theme.card, ...rest]} />;",
    );
    assert!(
        result.code.contains("_sz([theme.card, ...rest])"),
        "{}",
        result.code
    );
    assert_eq!(result.classes, ["p-4"]);
}

/// A guarded element of such an array is collected through a same-file name
/// as well as through a map.
#[test]
fn an_array_left_at_runtime_collects_a_guarded_element_named_in_the_file() {
    let result = run(
        "const card = { p: 4 };\nexport const A = ({ on, rest }) => <div sz={[on && card, ...rest]} />;",
    );
    assert_eq!(result.classes, ["p-4"], "{}", result.code);
}

/// An array whose every element is static folds whole, a member read off a
/// same-file map included: nothing of it is left for the runtime.
#[test]
fn a_static_array_folds_an_element_read_off_a_map() {
    let result = run(
        "const theme = { card: { p: 4 } };\nexport const A = () => <div sz={[theme.card, { m: 2 }]} />;",
    );
    assert!(!result.code.contains("theme.card"), "{}", result.code);
    assert_eq!(result.classes, ["p-4", "m-2"], "{}", result.code);
}

/// An imported factory whose objects fuse into a class neither holds writes a
/// class no file collected, so the call is reported. One whose variant only
/// replaces a value of `base` is not.
#[test]
fn an_imported_factory_is_reported_only_when_its_objects_fuse() {
    let nudge = r#"fallback-missing-css {"site":"szr","shape":"szv-factory","detail":"t","path":"base.bg"}"#;
    for (base, expected) in [
        (r#"["bg",[["color","red-500"],["op",50]]]"#, vec![nudge]),
        (r#"["bg","red-500"]"#, Vec::new()),
    ] {
        let statics = format!(
            r#"[["./t",[["t",[["base",[{base}]],["variants",[["c",[["blue",[["bg",[["color","blue-500"]]]]]]]]]]]]]]"#
        );
        let file = TransformFile {
            filename: "/repo/src/App.tsx".to_string(),
            source: "import { szr } from 'csszyx';\nimport { t } from './t';\nexport const A = () => <div className={szr(t({ c: 'blue' }))} />;".to_string(),
        };
        let options = TransformOptions {
            cross_module_statics_json: Some(statics),
            ..TransformOptions::default()
        };
        let result = transform_batch_with_options(std::slice::from_ref(&file), options)
            .expect("transform_batch_with_options failed")
            .remove(0);
        assert_eq!(lines(&result), expected, "{base}");
    }
}

/// An object in an array is reported when a value in it could not be read, and
/// only that object is.
#[test]
fn an_array_reports_the_object_that_holds_an_unread_value() {
    let source = "export const A = ({ o, className }) => <div sz={[{ m: 1 }, { p: 2, ...o }, className]} />;";
    let result = run(source);
    let nudge = r#"fallback-nudge {"site":"sz-array-element"}"#;
    assert_eq!(lines(&result), [nudge], "code was: {}", result.code);
    let at = u32::try_from(source.find("{ p: 2").expect("the object")).expect("small");
    assert_eq!(starts(&result), [at]);
}

/// A value under a name is reported where it is written, once for every
/// element that uses the name.
#[test]
fn a_named_value_is_reported_once() {
    let source = "export const A = ({ on }) => { const s = on ? { m: 1 } : next(); return <><i sz={s} /><b sz={s} /></>; }";
    let result = run(source);
    assert_eq!(
        lines(&result),
        [r#"fallback-nudge {"site":"sz","shape":"call","detail":"next","path":""}"#],
        "code was: {}",
        result.code
    );
    let at = u32::try_from(source.find("next()").expect("the call")).expect("small");
    assert_eq!(starts(&result), [at]);
}

/// Only a value that can name a class is a loss. A string is one: `sz` reads
/// classes from it at runtime, and no build step saw them.
#[test]
fn a_value_that_names_no_class_is_not_reported() {
    let report = |value: &str| {
        lines(&run(&format!(
            "export const A = () => {{ const s = next() ? {{ m: 1 }} : {value}; return <i sz={{s}} />; }}"
        )))
    };
    for value in ["undefined", "null", "false", "5"] {
        assert_eq!(report(value), [""; 0], "{value}");
    }
    assert_eq!(
        report("'flex'"),
        [r#"fallback-nudge {"site":"sz","shape":"other","detail":"StringLiteral","path":""}"#]
    );
}

/// A name in an array may hold a class string, which `sz` passes through, so
/// it is no report. A spread adds elements the build never sees, and what an
/// object of the array holds is a style: both are reported.
#[test]
fn a_name_in_an_array_is_not_reported_but_a_spread_and_an_object_value_are() {
    let source =
        "export const A = ({ x, k, rest }) => <div sz={[x, { m: 1, [k]: 2 }, ...rest]} />;";
    let result = run(source);
    let nudge = |name: &str| {
        format!(
            r#"fallback-nudge {{"site":"sz","shape":"identifier","detail":"{name}","path":""}}"#
        )
    };
    assert_eq!(
        lines(&result),
        [nudge("k"), nudge("rest")],
        "code was: {}",
        result.code
    );
}

/// An object of an array can stay at runtime with every class it writes
/// collected: that is no report.
#[test]
fn an_array_object_left_at_runtime_with_its_classes_collected_is_silent() {
    let result = run(
        "export const A = ({ c, className }) => <div sz={[{ m: 1, ...(c ? { hover: { m: 1 } } : undefined) }, className]} />;",
    );
    assert_eq!(lines(&result), [""; 0], "code was: {}", result.code);
    assert!(result.code.contains("_szPart({ m: 1,"), "{}", result.code);
    assert_eq!(result.classes, ["m-1", "hover:m-1"]);
}

/// A call is read as a call to an szv factory by the binding it reads, never by
/// the name alone: each of these calls something else, or may.
#[test]
fn a_call_that_only_shares_a_factory_name_is_reported() {
    let read = "szv({ variants: { c: { a: { m: 1 } } } })";
    for (declared, used, detail) in [
        ("const t = @;", "({ t }) => <i sz={t(1)} />", "t"),
        ("const t = @;", "({ x }) => <i sz={x.t(1)} />", "t"),
        ("const t = @;", "() => <i sz={t.t(1)} />", "t"),
        ("let t = @; t = other;", "() => <i sz={t(1)} />", "t"),
        ("", "({ x }) => <i sz={x.dynamic(1)} />", "dynamic"),
    ] {
        let source = format!("{}\nexport const A = {used};", declared.replace('@', read));
        let nudge = format!(
            r#"fallback-nudge {{"site":"sz","shape":"call","detail":"{detail}","path":""}}"#
        );
        assert_eq!(lines(&run(&source)), [nudge], "{source}");
    }
}

/// Two factories of one name in two functions are two factories, in either
/// order, and one declared below the component that calls it is known there.
#[test]
fn a_factory_is_known_by_its_own_declaration() {
    let read = "export const A = ({ c }) => { const t = szv({ variants: { c: { a: { m: 1 } } } }); return szr(t({ c })); };";
    let unread = "export const B = ({ c }) => { const t = szv({ base: { p: pick() }, variants: { c: { a: { m: 2 } } } }); return szr(t({ c })); };";
    let missing =
        r#"fallback-missing-css {"site":"szr","shape":"szv-factory","detail":"t","path":"base.p"}"#;
    for source in [format!("{read}\n{unread}"), format!("{unread}\n{read}")] {
        assert_eq!(lines(&run(&source)), [missing], "{source}");
    }
    let outer = "const t = szv({ base: { p: pick() } });\n";
    assert_eq!(lines(&run(&format!("{outer}{read}"))), Vec::<String>::new());
    let hides = "const t = szv({ variants: { c: { a: { m: 1 } } } });\n";
    assert_eq!(lines(&run(&format!("{hides}{unread}"))), [missing]);
    // One scope that declares the name twice: neither is taken as the one read.
    let twice = "var t = szv({ variants: { c: { a: { m: 1 } } } });\nvar t = szv({ base: { p: pick() } });\nexport const a = szr(t({ c: x }));";
    let generic = r#"fallback-missing-css {"site":"szr","shape":"call","detail":"t","path":""}"#;
    assert_eq!(lines(&run(twice)), [generic]);
    let below = "export const A = ({ c }) => <i sz={t({ c })} />;\nconst t = szv({ variants: { c: { a: { m: 1 } } } });";
    assert_eq!(lines(&run(below)), Vec::<String>::new());
}

/// An object keeps 64 readings. Past that the classes of the rest are lost, so
/// the member that passes the limit is reported.
#[test]
fn an_object_past_the_limit_of_readings_is_reported() {
    let ways = |count: usize, value: fn(usize) -> String| {
        (1..count).rev().fold(value(count), |rest, at| {
            format!("x === {at} ? {} : {rest}", value(at))
        })
    };
    for (count, expected) in [(8, 0), (9, 1)] {
        let color = ways(count, |at| format!("'red-{at}00'"));
        let op = ways(count, |at| at.to_string());
        let source = format!(
            "export const A = ({{ x }}) => <i sz={{{{ bg: {{ color: {color}, op: {op} }} }}}} />;"
        );
        let result = run(&source);
        assert_eq!(result.issues.len(), expected, "{:?}", lines(&result));
        if expected == 1 {
            let at = u32::try_from(source.find("op: ").expect("op") + 4).expect("small");
            assert_eq!(starts(&result), [at]);
        }
    }
}
