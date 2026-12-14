//! How deep a source file nests, asked before any whole-file parse.

use super::generated::diagnostic_codes::MAX_SOURCE_NESTING_DEPTH;

// Maximum structural nesting depth of `{}`/`[]`/`()` allowed in a source file
// before it is handed to the parser.
//
// oxc's recursive-descent parser overflows the call stack on pathologically
// nested input — e.g. a code generator that emits `{ hover: { hover: … } }`
// hundreds of levels deep. A stack overflow is a FATAL process abort, not a
// catchable panic, so it would crash the whole bundler (a build-time DoS) and
// is invisible to the parser's `catch_unwind`. 64 is far above any legitimate
// single-file nesting (deep JSX / data literals top out around 20-30) yet far
// below the overflow threshold (objects: about 9,000 on native, 1,000 on wasm),
// so a bracket-nested file gets a file-unchanged diagnostic instead of the
// abort. Every entry that parses a whole file asks [`nesting_past_limit`]
// first. The count is lexical, so nesting it cannot see still overflows: JSX
// elements, brackets inside a template `${...}`, and anything after a quote it
// takes for a string opener (an apostrophe in JSX text). The runtime
// sz-object depth is bounded separately (`MAX_SZ_DEPTH`); this guards the
// build-time source-parsing layer.

/// Deepest `{[(` nesting in `source`, ignoring brackets inside string/template
/// literals and `//` / `/* */` comments.
///
/// A coarse pre-parse safety scan, NOT a tokenizer: it skips quoted/templated
/// spans (a template's `${...}` included) and comments, and counts every other
/// bracket. It has no regex state, so an unclosed bracket inside a regex
/// literal counts as nesting, and a quote inside one opens a span. Operates on bytes;
/// multi-byte UTF-8 sequences never match an ASCII bracket/quote and are simply
/// stepped over.
pub const fn max_source_nesting_depth(source: &str) -> usize {
    let bytes = source.as_bytes();
    let len = bytes.len();
    let mut i = 0;
    let mut depth: usize = 0;
    let mut max_depth: usize = 0;
    while i < len {
        let c = bytes[i];
        if c == b'/' && i + 1 < len && bytes[i + 1] == b'/' {
            i += 2;
            while i < len && bytes[i] != b'\n' {
                i += 1;
            }
        } else if c == b'/' && i + 1 < len && bytes[i + 1] == b'*' {
            i += 2;
            while i + 1 < len && !(bytes[i] == b'*' && bytes[i + 1] == b'/') {
                i += 1;
            }
            i += 2;
        } else if c == b'\'' || c == b'"' || c == b'`' {
            i += 1;
            while i < len {
                if bytes[i] == b'\\' {
                    i += 2;
                    continue;
                }
                if bytes[i] == c {
                    i += 1;
                    break;
                }
                i += 1;
            }
        } else if c == b'{' || c == b'[' || c == b'(' {
            depth += 1;
            if depth > max_depth {
                max_depth = depth;
            }
            i += 1;
        } else if c == b'}' || c == b']' || c == b')' {
            depth = depth.saturating_sub(1);
            i += 1;
        } else {
            i += 1;
        }
    }
    max_depth
}

/// The nesting depth of `source` when it is past [`MAX_SOURCE_NESTING_DEPTH`],
/// so the caller must not parse it; `None` when the parser is safe to enter.
///
/// `O(n)` time in source bytes, `O(1)` space, no recursion, so it answers on
/// the input that would overflow the parser's stack.
pub const fn nesting_past_limit(source: &str) -> Option<usize> {
    let depth = max_source_nesting_depth(source);
    if depth > MAX_SOURCE_NESTING_DEPTH {
        Some(depth)
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_limit_itself_is_parsed_and_one_past_it_is_not() {
        let nested = |depth: usize| format!("{}{}", "[".repeat(depth), "]".repeat(depth));
        assert_eq!(nesting_past_limit(&nested(MAX_SOURCE_NESTING_DEPTH)), None);
        assert_eq!(
            nesting_past_limit(&nested(MAX_SOURCE_NESTING_DEPTH + 1)),
            Some(MAX_SOURCE_NESTING_DEPTH + 1)
        );
    }
}
