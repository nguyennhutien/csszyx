#!/usr/bin/env bash
# Mutation testing for the Rust transform engine.
#
# Coverage proves a changed line RAN under test. It cannot prove the suite
# would go RED if that line were wrong — a loose assertion scores 100% patch
# coverage and still lets a defect through. Mutation testing closes that gap
# by breaking the line on purpose and demanding a test notice.
#
#   scripts/mutants.sh diff            # mutants in the diff vs main (PR gate)
#   scripts/mutants.sh file <path>     # every mutant in one file
#   scripts/mutants.sh shard <i>/<n>   # one slice of the full run (CI matrix)
#
# ALWAYS passes --in-place. Without it cargo-mutants copies the whole
# workspace per job — ~31G here, because .pnpm-store (24G) and node_modules
# (5.7G) get copied too, and the container's overlayfs cannot reflink so the
# copy-on-write path degrades to a real copy. That fills the disk. In-place
# mutates the tracked source and restores it, so a run costs zero disk.

set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO"

CORE_PREFIX='packages/core/src'

if ! cargo mutants --version >/dev/null 2>&1; then
    echo "[mutants] cargo-mutants not installed. Run:" >&2
    echo "          cargo install cargo-mutants --locked" >&2
    exit 127
fi

# In-place mutation edits tracked files and restores them at the end. A dirty
# Rust tree makes that restore ambiguous: an interrupted run would leave the
# mutant indistinguishable from the author's own edit. Refuse up front.
#
# ALLOW_DIRTY=1 opts out, for the one loop where a dirty tree is the point:
# a mutant came back missed, you just wrote the test meant to kill it, and you
# want to re-run before committing. Recovery if that run is interrupted is
# still `git diff -- packages/core/src` — the mutant carries a
# `~ changed by cargo-mutants ~` marker.
if [ "${ALLOW_DIRTY:-0}" != "1" ] &&
    { ! git diff --quiet -- "$CORE_PREFIX" || ! git diff --cached --quiet -- "$CORE_PREFIX"; }; then
    echo "[mutants] $CORE_PREFIX has uncommitted changes." >&2
    echo "          --in-place rewrites those files; commit or stash first so an" >&2
    echo "          interrupted run cannot be mistaken for your own edit." >&2
    echo "          Verifying a just-written test? Re-run with ALLOW_DIRTY=1." >&2
    exit 1
fi

mode="${1:-diff}"
shift || true

# cargo-mutants exits non-zero for a mutant that was missed AND for one that
# timed out, and those two say opposite things. A missed mutant is a hole in
# the suite: the code was broken and every test still passed. A timeout is the
# mutant breaking a loop's advance so it never ends — a suite that hangs is a
# suite that noticed, and CI would go red on the hang alone.
#
# So the gate reads the counts rather than the exit code, and fails on missed.
# Timeouts are named on the way past instead of being waved through silently:
# the one case this forgives wrongly is a mutant that leaves behaviour correct
# but makes the suite more than the multiplier slower, which is worth a human
# glance when the list changes.
# What to do with a survivor, printed where the survivor is reported: this
# output is the one thing every reader of a missed mutant has in front of
# them, here and in the CI log. Without it the quickest way back to green is a
# unit test beside the code, which states the one field its author looked at,
# while a corpus record holds all of the engine's answer and is replayed
# through the native build and the wasm file that ships.
#
# The migrate module is the exception, because the reason does not reach it: it
# is compiled into the native build only, and its two corpora hold what the
# engine returned when they were recorded, so a case added there states nothing.
#
# The block is one heredoc so the wording check can read all of it, and each
# line carries the survivors it is for: `C` outside the migrate module, `M`
# inside it, `F` when the run named which tests to run. A file such as
# `migrate/class_parser.rs` would otherwise be read as the parse corpus's.
#
# Arguments: the ones passed on to cargo-mutants.
survivor_answers() {
    local keep=" " after_separator=0 arg
    grep -q "^${CORE_PREFIX}/migrate/" "$REPORT/missed.txt" 2>/dev/null && keep="${keep}M"
    grep -qv "^${CORE_PREFIX}/migrate/" "$REPORT/missed.txt" 2>/dev/null && keep="${keep}C"
    # No report to sort by: print every destination.
    [ "$keep" = " " ] && keep=" MC"
    for arg in "$@"; do
        if [ "$after_separator" = 1 ]; then
            # Every cargo spelling that names targets; `--all-targets` leaves
            # none out.
            case "$arg" in
                --lib | --doc | --bins | --tests | --examples | --benches) keep="${keep}F" ;;
                --bin | --test | --example | --bench) keep="${keep}F" ;;
                --bin=* | --test=* | --example=* | --bench=*) keep="${keep}F" ;;
            esac
        elif [ "$arg" = "--" ]; then
            after_separator=1
        fi
    done
    awk -v keep="$keep" 'index(keep, substr($0, 1, 1)) { print "          " substr($0, 3) }' >&2 <<'ANSWERS'
 |Each survivor gets one of two answers:
 |1. An input tells the mutant from the code: add that input where the
 |   file's build is checked, with the output it must give.
C|     Outside packages/core/src/migrate/: a case in the corpus both engine
C|       builds replay, in place of a #[test] beside the code.
C|         parse:    scripts/gen-rust-parse-parity-corpus.mjs
C|         lowering: scripts/gen-rust-parity-corpus.mjs
M|     packages/core/src/migrate/: a #[test] in that file. The module is in
M|       the native build only, and its corpus holds recorded answers.
M|       Call the exported entry that reaches the code: parse_class or
M|       class_name_to_sz_object for one class, transform_source or
M|       transform_html_source for a source file. Type the expected
M|       output by hand, not from a run.
 |2. No input reaches it: the code is dead. Delete it.
F|This run named the test targets to run (--lib, --test and the like),
F|so the others did not run and may catch these. Run them again without
F|that before adding any.
ANSWERS
}

# Where cargo-mutants writes its report: `mutants.out` in the directory `-o` or
# `--output` names, or here. Read from the arguments passed on to it, so a
# moved report is still the one the answers are sorted by. Sets REPORT.
REPORT="mutants.out"
report_dir() {
    local previous="" arg
    for arg in "$@"; do
        case "$arg" in
            --) break ;;
            --output=*) REPORT="${arg#--output=}/mutants.out" ;;
        esac
        case "$previous" in -o | --output) REPORT="$arg/mutants.out" ;; esac
        previous="$arg"
    done
}

# `file` and `shard` keep cargo-mutants' own exit code, timeouts included; only
# the two answers are added. cargo-mutants moves the last report aside and
# writes a new one, so a missed.txt that is still the same file is an earlier
# run's: this run stopped before it tested anything.
run_file() {
    local mutants_exit=0 before
    report_dir "$@"
    before="$(ls -i "$REPORT/missed.txt" 2>/dev/null || true)"
    cargo mutants --in-place "$@" || mutants_exit=$?
    if [ -s "$REPORT/missed.txt" ] && [ "$(ls -i "$REPORT/missed.txt")" != "$before" ]; then
        survivor_answers "$@"
    fi
    exit "$mutants_exit"
}

verdict() {
    # Not named `status`: that is read-only in zsh, and this file is sourced
    # by hand often enough for that to bite.
    local exit_code="$1"
    shift
    report_dir "$@"
    local outcomes="$REPORT/outcomes.json"

    if [ ! -f "$outcomes" ]; then
        # No report: the run failed before testing anything — a build break or
        # a red baseline. That is the exit code's own business.
        exit "$exit_code"
    fi

    local missed timeout
    missed="$(node -e 'const o=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.stdout.write(String(o.missed))' "$outcomes")"
    timeout="$(node -e 'const o=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.stdout.write(String(o.timeout))' "$outcomes")"

    if [ "$timeout" != "0" ]; then
        echo "[mutants] $timeout mutant(s) timed out — each one stops a loop"
        echo "          advancing, so the suite hangs rather than passing:"
        grep -E "." "$REPORT/timeout.txt" 2>/dev/null | sed 's/^/            /'
    fi

    if [ "$missed" != "0" ]; then
        echo "[mutants] $missed mutant(s) survived. The suite stayed green with" >&2
        echo "          the code broken; see $REPORT/missed.txt." >&2
        survivor_answers "$@"
        exit 1
    fi

    echo "[mutants] No mutant survived."
    exit 0
}

case "$mode" in
    diff)
        base="$(git merge-base HEAD main 2>/dev/null || echo '')"
        if [ -z "$base" ]; then
            echo "[mutants] No merge-base with main — cannot scope to a diff." >&2
            exit 1
        fi

        # Only the engine's own sources carry mutants worth gating on. A diff
        # touching nothing under packages/core/src has none, and cargo-mutants
        # would spend a full baseline build proving it.
        if [ -z "$(git diff --name-only "$base..HEAD" -- "$CORE_PREFIX")" ]; then
            echo "[mutants] No changes under $CORE_PREFIX — nothing to mutate."
            exit 0
        fi

        diff_file="$(mktemp)"
        trap 'rm -f "$diff_file"' EXIT
        git diff "$base..HEAD" -- "$CORE_PREFIX" >"$diff_file"

        echo "[mutants] Diff-scoped run against $(git rev-parse --short "$base")."
        cargo mutants --in-place --in-diff "$diff_file" "$@" || mutants_exit=$?
        verdict "${mutants_exit:-0}" "$@"
        ;;

    file)
        target="${1:?usage: scripts/mutants.sh file <path>}"
        shift
        echo "[mutants] Full run over $target."
        run_file -f "$target" "$@"
        ;;

    shard)
        spec="${1:?usage: scripts/mutants.sh shard <i>/<n>}"
        shift
        echo "[mutants] Shard $spec of the full engine run."
        run_file --shard "$spec" "$@"
        ;;

    *)
        echo "usage: scripts/mutants.sh {diff|file <path>|shard <i>/<n>}" >&2
        exit 2
        ;;
esac
