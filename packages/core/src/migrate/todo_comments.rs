//! Taking the `@sz-todo` comments of an earlier run out of a source.
//!
//! `migrate` writes one before an element with a class it does not know. A
//! resolve pass reads the source without them, and writes back the ones whose
//! classes the map does not decide.

use oxc_ast::ast::Comment;

use super::value::is_js_whitespace;

/// What follows the `/*` of a comment migrate writes.
const MARKER: &str = "@sz-todo:";

/// The source without the comments migrate wrote, or `None` when it has none.
///
/// A comment is migrate's when it starts with the marker, names something on
/// the same line, and has an element after it with nothing but other comments
/// between, each in braces of its own among JSX children. Text that only looks
/// like one is no comment of the file (a string), or stands elsewhere (a note
/// an author wrote above a statement), and stays.
///
/// Cost: linear in the source. `comments` is in source order, and the space
/// on each side of one is read once.
pub(super) fn without_todo_comments(source: &str, comments: &[Comment]) -> Option<String> {
    let mut taken: Vec<(usize, usize, bool)> = Vec::new();
    // Where the last comment read starts, when an element follows it.
    let mut before_element = None;
    for comment in comments.iter().rev() {
        let (start, end) = (comment.span.start as usize, comment.span.end as usize);
        let marker = is_marker(&source[start..end]);
        let in_braces = source[..start].ends_with('{') && source[end..].starts_with('}');
        let (start, end) = if in_braces {
            (start - 1, end + 1)
        } else {
            (start, end)
        };
        let rest = source[end..].trim_start_matches(is_js_whitespace);
        if !rest.starts_with('<') && before_element != Some(source.len() - rest.len()) {
            before_element = None;
            continue;
        }
        before_element = Some(start);
        if marker {
            taken.push((start, end, in_braces));
        }
    }
    if taken.is_empty() {
        return None;
    }
    let mut kept = Kept {
        text: String::with_capacity(source.len()),
        blanks: 0,
        line: Some(0),
    };
    let mut from = 0;
    for (start, end, in_braces) in taken.into_iter().rev() {
        kept.push(&source[from..start]);
        from = end + kept.join(&source[end..], in_braces);
    }
    kept.push(&source[from..]);
    Some(kept.text)
}

/// The blanks every JSX transform leaves out at a line break. U+00A0 and its
/// like show in some (SWC, Babel), so they stay.
const BLANK: [char; 4] = [' ', '\t', '\r', '\n'];

/// The source read so far without its markers, and the blanks it ends on.
struct Kept {
    text: String,
    /// Where the blanks at the end of `text` start.
    blanks: usize,
    /// Where the last line of `text` starts, when it holds blanks alone.
    line: Option<usize>,
}

impl Kept {
    fn push(&mut self, chunk: &str) {
        let solid = chunk.trim_end_matches(BLANK).len();
        if solid > 0 {
            self.blanks = self.text.len() + solid;
            self.line = None;
        }
        if let Some(newline) = chunk[solid..].rfind('\n') {
            self.line = Some(self.text.len() + solid + newline + 1);
        }
        self.text.push_str(chunk);
    }

    fn truncate(&mut self, end: usize) {
        self.text.truncate(end);
        self.blanks = self.blanks.min(end);
    }

    /// Take a comment out between `text` and `after`, and return how much of
    /// `after` goes with it: the line, when the comment stands on one of its
    /// own, or the one space after a comment without braces.
    ///
    /// Between JSX children, blanks with a line break show nothing and blanks
    /// without one show as a space. Without the comment the two sides are one
    /// run, and a break on either side would take the space of the other, so
    /// the side with the break goes.
    fn join(&mut self, after: &str, in_braces: bool) -> usize {
        let run = after.len() - after.trim_start_matches(BLANK).len();
        let newline = after[..run].find('\n');
        if let (Some(line), Some(newline)) = (self.line, newline) {
            self.truncate(line);
            return newline + 1;
        }
        if !in_braces {
            return usize::from(after.starts_with(' '));
        }
        if newline.is_some() && self.blanks < self.text.len() {
            return run;
        }
        if self.line.is_some() && run > 0 {
            self.truncate(self.blanks);
            self.line = None;
        }
        0
    }
}

/// Whether a comment is one migrate writes, by its text.
fn is_marker(comment: &str) -> bool {
    comment
        .strip_prefix("/*")
        .and_then(|rest| rest.strip_suffix("*/"))
        .and_then(|text| text.trim_start_matches([' ', '\t']).strip_prefix(MARKER))
        .is_some_and(names_something_on_one_line)
}

/// The source without the comments versions before 0.18.1 wrote, or `None`
/// when it has none: in braces wherever the element stood, on a line at the
/// margin. Before an element that is no child of another, the file does not
/// parse with one, so this reads lines and not comments: a line of a template
/// literal that is such a comment to the letter goes too.
///
/// Cost: linear in the source.
pub(super) fn without_margin_todo_lines(source: &str) -> Option<String> {
    let mut out = String::with_capacity(source.len());
    for line in source.split_inclusive('\n') {
        let marker = line
            .trim_end_matches(['\n', '\r'])
            .strip_prefix('{')
            .and_then(|rest| rest.strip_suffix('}'))
            .is_some_and(is_marker);
        if !marker {
            out.push_str(line);
        }
    }
    (out.len() != source.len()).then_some(out)
}

/// Whether the text after a marker names a class, without a line break.
fn names_something_on_one_line(text: &str) -> bool {
    !text.chars().all(is_js_whitespace) && !text.contains(['\n', '\r', '\u{2028}', '\u{2029}'])
}
