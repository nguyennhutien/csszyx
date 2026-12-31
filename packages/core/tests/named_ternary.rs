//! A ternary of styles kept under a name, `const s = on ? { … } : { … }`.
//!
//! `sz={s}` compiles by writing the test again at the element, so it does only
//! when the test has the same value there. Each case states the whole
//! `className` the element gets.

#![cfg(feature = "native-engine")]
// The JSX sources legitimately contain `{...}` sequences.
#![allow(clippy::literal_string_with_formatting_args)]

use csszyx_core::transform::{transform_batch, TransformFile};

const STYLES: &str = "{ m: 1 } : { m: 2 }";

/// The code of a component, after its classes are checked.
fn compiled(component: &str) -> String {
    let file = TransformFile {
        filename: "/repo/src/App.tsx".to_string(),
        source: format!("export const A = {component};"),
    };
    let result = transform_batch(std::slice::from_ref(&file))
        .expect("transform_batch failed")
        .remove(0);
    assert_eq!(result.classes, ["m-1", "m-2"], "{component}");
    result.code
}

#[test]
fn a_test_with_one_value_at_both_places_is_written_at_the_element() {
    for (parameters, test) in [
        ("{ on }", "on"),
        ("{ on }", "!on"),
        ("{ kind }", "kind === 'a'"),
        ("{ on, off }", "on && !off"),
        ("{ on, off }", "on || off"),
        ("{ x }", "x === undefined"),
        ("{ x }", "typeof x !== 'string'"),
    ] {
        let code = compiled(&format!(
            "({parameters}) => {{ const s = {test} ? {STYLES}; return <i sz={{s}} />; }}"
        ));
        assert!(
            code.contains(&format!("className={{{test} ? \"m-1\" : \"m-2\"}}")),
            "{test}: {code}"
        );
    }
}

#[test]
fn a_test_that_can_change_leaves_the_name_to_the_runtime() {
    for component in [
        // A call, a member and `in` read more than a name holds.
        format!("() => {{ const s = next() ? {STYLES}; return <i sz={{s}} />; }}"),
        format!("({{ r }}) => {{ const s = r.current ? {STYLES}; return <i sz={{s}} />; }}"),
        format!("({{ p }}) => {{ const s = 'on' in p ? {STYLES}; return <i sz={{s}} />; }}"),
        // One side of an operator is enough, whichever it is.
        format!("({{ on }}) => {{ const s = on && next() ? {STYLES}; return <i sz={{s}} />; }}"),
        format!("({{ on }}) => {{ const s = next() && on ? {STYLES}; return <i sz={{s}} />; }}"),
        format!("({{ n }}) => {{ const s = n > next() ? {STYLES}; return <i sz={{s}} />; }}"),
        format!("({{ n }}) => {{ const s = next() > n ? {STYLES}; return <i sz={{s}} />; }}"),
        // A name with no declaration here, with two, or written to.
        format!("() => {{ const s = on ? {STYLES}; return <i sz={{s}} />; }}"),
        format!(
            "({{ on, rows }}) => {{ const s = on ? {STYLES}; return rows.map(on => <i sz={{s}} />); }}"
        ),
        format!("({{ on }}) => {{ const s = on ? {STYLES}; on = !on; return <i sz={{s}} />; }}"),
        // The only declaration in reach of the element is not the one the
        // test read.
        format!("({{ rows }}) => {{ const s = on ? {STYLES}; return rows.map(on => <i sz={{s}} />); }}"),
        // One `var` serves every turn of a loop.
        format!(
            "({{ rows }}) => {{ const out = []; for (var on of rows) {{ const s = on ? {STYLES}; out.push(() => <i sz={{s}} />); }} return out; }}"
        ),
    ] {
        let code = compiled(&component);
        assert!(code.contains("className={_sz(s)}"), "{component}: {code}");
    }
}
