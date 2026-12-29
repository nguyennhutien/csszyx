//! Source edits that meet: an element, a slot map or a factory call written
//! inside an attribute or a call the rewrite replaces.
//!
//! The rewrite buffer stops on two edits that overlap, which ends the Node
//! process on the native artifact, and an edit inside text already copied
//! elsewhere writes broken code. So each replaced range either keeps the
//! expression inside it editable, or nothing inside it is edited.

#![cfg(feature = "native-engine")]

use csszyx_core::transform::{
    transform_batch_with_options, DiagnosticCode, TransformFile, TransformOptions, TransformResult,
};

const FACTORY: &str = "import { szr, szv } from '@csszyx/runtime';\nconst f = szv({ variants: { v: { a: { p: 1 }, b: { p: 2 } } } });\n";

fn run_file(source: &str, mangle_vars: bool) -> TransformResult {
    let file = TransformFile {
        filename: "/repo/src/App.tsx".to_string(),
        source: source.to_string(),
    };
    let options = TransformOptions {
        mangle_vars,
        ..TransformOptions::default()
    };
    transform_batch_with_options(std::slice::from_ref(&file), options)
        .expect("transform_batch_with_options failed")
        .remove(0)
}

/// `jsx` as the only element of a component beside the `f` factory.
fn component(jsx: &str) -> String {
    format!("{FACTORY}export const A = ({{ x, c, fn, B }}) => (\n  {jsx}\n);\n")
}

/// The rewritten element of [`component`].
fn element(result: &TransformResult) -> &str {
    let start = result.code.find("=> (\n  ").expect("component start") + "=> (\n  ".len();
    result.code[start..]
        .strip_suffix("\n);\n")
        .expect("component end")
}

/// Each `unsupported-dynamic-sz` report on an ASCII source: its args, line and
/// column.
fn refused(source: &str, result: &TransformResult) -> Vec<(String, usize, usize)> {
    result
        .issues
        .iter()
        .filter(|issue| issue.code == DiagnosticCode::UnsupportedDynamicSz)
        .map(|issue| {
            let before = &source[..issue.start as usize];
            let line_start = before.rfind('\n').map_or(0, |at| at + 1);
            (
                issue.args.to_json(),
                before.matches('\n').count() + 1,
                before.len() - line_start + 1,
            )
        })
        .collect()
}

const NESTED: &str = r#"{"form":"nested"}"#;
const NO_VALUE: &str = r#"{"form":"no-value"}"#;

#[test]
fn an_element_inside_an_sz_value_is_reported_and_left_as_written() {
    let source =
        component("<div sz={{ color: fn(<b sz={{ p: 7 }} />) }}><i sz={{ p: 2 }} /></div>");
    let result = run_file(&source, false);
    assert_eq!(
        element(&result),
        "<div className=\"text-(--_sz-color)\" style={{\"--_sz-color\": __szColorVar(fn(<b sz={{ p: 7 }} />), \"color\")}}><i className=\"p-2\" /></div>"
    );
    assert_eq!(refused(&source, &result), [(NESTED.to_string(), 4, 27)]);
    assert!(!result.classes.contains(&"p-7".to_string()));
}

#[test]
fn every_csszyx_attribute_inside_an_sz_value_is_reported() {
    let source = component(
            "<div sz={fn(<b szRecover=\"csr\" />, <B szs={{ root: { p: 1 } }} />, <><i sz={{ color: fn(<u sz={{ p: 3 }} />) }} /></>)} />",
    );
    let result = run_file(&source, false);
    assert_eq!(
        element(&result),
        "<div className={_sz(fn(<b szRecover=\"csr\" />, <B szs={{ root: { p: 1 } }} />, <><i sz={{ color: fn(<u sz={{ p: 3 }} />) }} /></>))} />"
    );
    let columns: Vec<usize> = refused(&source, &result)
        .iter()
        .map(|(args, line, column)| {
            assert_eq!((args.as_str(), *line), (NESTED, 4));
            *column
        })
        .collect();
    assert_eq!(columns, [18, 41, 75, 94]);
}

#[test]
fn a_call_with_no_element_in_an_sz_value_compiles_as_before() {
    let source = component("<div sz={{ color: fn(x) }} />");
    let result = run_file(&source, false);
    assert_eq!(
        element(&result),
        "<div className=\"text-(--_sz-color)\" style={{\"--_sz-color\": __szColorVar(fn(x), \"color\")}} />"
    );
    assert_eq!(refused(&source, &result), []);
}

#[test]
fn an_element_named_outside_the_sz_value_compiles() {
    let source = "export const A = ({ fn }) => { const icon = <b sz={{ p: 1 }} />; return <div sz={{ color: fn(icon) }} />; };";
    let result = run_file(source, false);
    assert_eq!(
        result.code,
        "export const A = ({ fn }) => { const icon = <b className=\"p-1\" />; return <div className=\"text-(--_sz-color)\" style={{\"--_sz-color\": __szColorVar(fn(icon), \"color\")}} />; };"
    );
    assert_eq!(refused(source, &result), []);
}

#[test]
fn an_edit_inside_a_style_value_stays_beside_the_variables() {
    let cases = [
        (
            "<b style={fn(<i sz={{ p: 1 }} />)} sz={{ p: x }} />",
            "<b style={{...fn(<i className=\"p-1\" />), \"--_sz-p\": __szSpacingVar(x, \"p\")}} className=\"p-(--_sz-p)\" />",
        ),
        (
            "<b style={{ width: szr(f({ v: x })) }} sz={{ p: x }} />",
            "<b style={{...{ width: szr(__szvPick1(__szvT_f, \"v\", x)) }, \"--_sz-p\": __szSpacingVar(x, \"p\")}} className=\"p-(--_sz-p)\" />",
        ),
    ];
    for (source, expected) in cases {
        let source = component(source);
        let result = run_file(&source, false);
        assert_eq!(element(&result), expected);
        assert_eq!(refused(&source, &result), []);
    }
}

#[test]
fn a_factory_call_in_a_second_sz_keeps_the_runtime_path() {
    let result = run_file(
        &component("<b sz={{ p: 4 }} sz={szr(f({ v: x }))} />"),
        false,
    );
    assert_eq!(
        element(&result),
        "<b className={_szcn(\"p-4\", _szPart(szr(f({ v: x }))))} />"
    );
}

#[test]
fn an_edit_inside_a_factory_call_argument_is_kept() {
    let cases = [
        (
            "<b className={szr(f({ v: fn(<i sz={{ p: 1 }} />) }))} />",
            "<b className={szr(__szvPick1(__szvT_f, \"v\", fn(<i className=\"p-1\" />)))} />",
        ),
        (
            "<b className={szr(f(fn(<i sz={{ p: 1 }} />)))} />",
            "<b className={szr(__szvPick(__szvT_f, fn(<i className=\"p-1\" />)))} />",
        ),
        (
            "<b className={szr(f({ v: fn(szr(f({ v: x }))) }))} />",
            "<b className={szr(__szvPick1(__szvT_f, \"v\", fn(szr(__szvPick1(__szvT_f, \"v\", x)))))} />",
        ),
    ];
    for (source, expected) in cases {
        assert_eq!(element(&run_file(&component(source), false)), expected);
    }
}

/// An element that is the whole value, with no braces, is not copied anywhere.
#[test]
fn an_element_as_the_whole_sz_value_compiles() {
    let source = component("<b sz=<i sz={{ p: 1 }} /> />");
    let result = run_file(&source, false);
    assert_eq!(element(&result), "<b sz=<i className=\"p-1\" /> />");
    assert_eq!(refused(&source, &result), [(NO_VALUE.to_string(), 4, 6)]);
}

/// The input the fuzzer found, kept as a unit of its seed corpus.
#[test]
fn the_fuzz_input_is_reported_at_the_inner_element() {
    let source = include_str!("../fuzz/seed_corpus/transform/element_in_sz_value");
    let result = run_file(source, false);
    assert_eq!(refused(source, &result), [(NESTED.to_string(), 11, 9)]);
}

/// Every replaced range against every kind of edit, alone and two deep. The
/// output has to parse, because an overlap the buffer accepts writes broken
/// code without a word, and an attribute left as written has to be reported.
#[test]
fn no_pair_of_nested_edits_panics_breaks_the_code_or_stays_silent() {
    let ranges = [
        "<b sz={{ color: @ }} />",
        "<b sz={{ p: 4, m: @ }} />",
        "<b sz={@} />",
        "<b sz={{ hover: @ }} />",
        "<b sz={[{ p: 4 }, @]} />",
        "<b sz={{ p: @ ? 4 : 2 }} />",
        "<b sz={{ p: c ? @ : 2 }} />",
        "<b sz={c && @} />",
        "<b className={c} sz={@} />",
        "<b className=\"x\" sz={{ p: @ }} />",
        "<b sz={{ p: 4 }} sz={@} />",
        "<b sz={{ p: x }} {...c} sz={{ m: @ }} />",
        "<b className={@} sz={{ p: x }} />",
        "<b className={@} {...c} className={@} sz={{ p: x }} />",
        "<b style={@} sz={{ p: x }} />",
        "<b style={{ width: @ }} sz={{ p: x }} />",
        "<b style={@} sz={c ? { p: x } : { m: 1 }} />",
        "<b {...{ style: @ }} sz={{ p: x }} />",
        "<b {...(@ && { style: { width: @ } })} sz={{ p: x }} />",
        "<div style={@}><b sz={{ p: x }} /><i sz={{ p: x }} /></div>",
        "<B szs={{ root: { color: @ } }} />",
        "<B szs={{ root: { p: 1 } }} icon={@} />",
        "<b szRecover=\"csr\" title={@} />",
        "<b className={szr(f({ v: @ }))} />",
        "<b className={szr(f(@))} />",
        "<b className={szr(f({ v: @, w: @ }))} />",
    ];
    let edits = [
        "fn(<i sz={{ p: 1 }} />)",
        "fn(<i sz={{ p: x }} />)",
        "<i sz={{ p: 1 }}>{x}</i>",
        "fn(<i szRecover=\"csr\" />)",
        "fn(<B szs={{ root: { p: 1 } }} />)",
        "szr(f({ v: x }))",
        "szr(f({ v: 'a' }))",
        "szr(f())",
    ];
    let mut sources = Vec::new();
    for range in ranges {
        for edit in edits {
            sources.push(range.replace('@', edit));
            for inner in ranges {
                sources.push(range.replace('@', &format!("fn({})", inner.replace('@', edit))));
            }
        }
    }
    for jsx in sources {
        let source = component(&jsx);
        for mangle_vars in [false, true] {
            let run = |source: &str| {
                std::panic::catch_unwind(|| run_file(source, mangle_vars))
                    .unwrap_or_else(|_| panic!("panicked on {jsx}"))
            };
            let result = run(&source);
            let left = [" sz=", " szs=", " szRecover="]
                .iter()
                .map(|name| result.code.matches(name).count())
                .sum::<usize>();
            let reported = result
                .issues
                .iter()
                .filter(|issue| {
                    matches!(
                        issue.code,
                        DiagnosticCode::UnsupportedDynamicSz | DiagnosticCode::SzsSlotMap
                    )
                })
                .count();
            assert!(
                left <= reported,
                "{jsx}\n{}\n{:?}",
                result.code,
                result.issues
            );
            let again = run(&result.code);
            assert!(
                !again
                    .issues
                    .iter()
                    .any(|issue| issue.code == DiagnosticCode::ParseError),
                "{jsx}\n{}\n{:?}",
                result.code,
                again.issues
            );
        }
    }
}
