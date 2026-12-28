#!/usr/bin/env bash
# Run the same CodeQL queries GitHub runs, before pushing rather than after.
#
# CodeQL is the one of the three reporting services whose findings a lint rule
# cannot stand in for. It compiles the tree into a relational database and asks
# reachability questions over it — "does untrusted input arrive at this sink
# through ANY path" — which is a different question from "does this text match".
# The repository has taken findings from it that no pattern would have caught.
#
# Licensing, because it decides whether this script may exist at all: the CodeQL
# CLI is free for an "Open Source Codebase", which its licence defines as one
# released under an OSI-approved licence, and the restriction on automated, CI
# and CD use carries the same exception. csszyx is public and MIT, so this is
# covered. A private repository without a GitHub Code Security licence is not —
# if this project ever stops being public, delete this script rather than
# quietly keep running it.
#
# The CLI is 559 MB to download and 1.4 GB unpacked. On Linux x64 it is a tool
# of .mise.toml, so `mise install` and the devcontainer bring it. On any other
# machine this script asks for it rather than installing it, and says so loudly
# instead of skipping in silence.
#
# Usage:
#   bash scripts/codeql-local.sh            # every language, findings printed
#   bash scripts/codeql-local.sh --js       # JavaScript and TypeScript, JSX included
#   bash scripts/codeql-local.sh --rust     # the Rust crates
#   bash scripts/codeql-local.sh --actions  # the GitHub workflows and actions
#   pnpm codeql:local --rust --actions      # flags add up
#   CODEQL=/path/to/codeql bash scripts/…   # use a CLI that is not on PATH

set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO"

CODEQL="${CODEQL:-codeql}"
# `<name>-db` and `<name>.sarif` for each language that ran.
OUT_DIR="${CODEQL_OUT_DIR:-target/codeql}"
# The CLI takes one thread unless told; 0 is one for each processor.
THREADS="${CODEQL_THREADS:-0}"

# The name of a flag, then what CodeQL calls the language and its query pack.
language_of() {
    case "$1" in
        js) echo "javascript-typescript javascript" ;;
        rust) echo "rust rust" ;;
        actions) echo "actions actions" ;;
    esac
}

RUN_JS=0
RUN_RUST=0
RUN_ACTIONS=0
for arg in "$@"; do
    case "$arg" in
        --js) RUN_JS=1 ;;
        --rust) RUN_RUST=1 ;;
        --actions) RUN_ACTIONS=1 ;;
        # pnpm 11 passes the `--` of `pnpm codeql:local -- --rust` through.
        --) ;;
        *)
            # Not 2: that is what this script says when there is no CLI.
            echo "[codeql-local] unknown flag: $arg (there are --js, --rust, --actions)" >&2
            exit 3
            ;;
    esac
done
NAMES=()
if [ "$RUN_JS" -eq 1 ]; then NAMES+=(js); fi
if [ "$RUN_RUST" -eq 1 ]; then NAMES+=(rust); fi
if [ "$RUN_ACTIONS" -eq 1 ]; then NAMES+=(actions); fi
if [ "${#NAMES[@]}" -eq 0 ]; then NAMES=(js rust actions); fi

# `version` is asked as well as the name: a mise shim answers to `codeql` in a
# checkout whose .mise.toml does not name the tool, and then fails to start it.
if ! command -v "$CODEQL" >/dev/null 2>&1 || ! "$CODEQL" version >/dev/null 2>&1; then
    cat >&2 <<'MISSING'
[codeql-local] No CodeQL CLI that runs is on PATH, so nothing was analysed.

This is a real gap, not a pass: the queries did not run. On Linux x64 run
`mise install`, which takes the version .mise.toml names. On another machine,
unpack the bundle for it from https://github.com/github/codeql-action/releases,
put it on PATH (or set CODEQL=/path/to/codeql), and run this again.

The workflow in .github/workflows/ runs the same queries on every pull request,
so skipping here costs a round trip, not coverage.
MISSING
    exit 2
fi

# The CLI exits 2 on a fatal error, and 2 is what this script says when there is
# no CLI, which verify-like-ci.sh lets pass with a note. A run the CLI did not
# finish is a failure, so it leaves with a status of its own.
did_not_finish() {
    echo "[codeql-local] \`codeql database $1\` did not finish (exit $2), so there are no results." >&2
    exit 3
}

# The CLI does not create the directory above the database, and a tree that has
# not built Rust yet has no target/.
mkdir -p "$OUT_DIR"

# CI analyses a fresh checkout. A tree that has been built also holds dist/,
# the wasm-pack output and coverage/, and the extractor reads those as source:
# 83 results on a built tree where the checkout has none (2026-12-22). So the
# CLI is given a copy of what git has: tracked files as they are on disk, and
# new files that are not ignored. No list of build directories to keep in step.
SOURCES="$(mktemp -d)"
trap 'rm -rf "$SOURCES"' EXIT
git ls-files -z --cached --others --exclude-standard |
    while IFS= read -r -d '' file; do
        # A tracked file removed from the working tree is still listed.
        if [ -e "$file" ] || [ -L "$file" ]; then printf '%s\0' "$file"; fi
    done |
    tar --null -T - -cf - | tar -xf - -C "$SOURCES"

# Analyses one language and prints what it found. Returns 1 when it has findings.
analyse() {
    local name="$1" language pack
    read -r language pack <<<"$(language_of "$name")"
    local db="${OUT_DIR:?}/$name-db" results="$OUT_DIR/$name.sarif"

    echo "[codeql-local] $name: building the database..."
    # `--build-mode=none` reads the sources as they are. Pointing the JavaScript
    # extractor at a build would analyse the emitted bundles instead.
    # A run that was stopped leaves a directory `--overwrite` does not take for
    # a database, so the old one goes first.
    rm -rf "$db"
    "$CODEQL" database create "$db" \
        --language="$language" \
        --build-mode=none \
        --threads="$THREADS" \
        --source-root="$SOURCES" \
        --overwrite || did_not_finish create $?

    echo "[codeql-local] $name: running the security-and-quality suite..."
    "$CODEQL" database analyze "$db" \
        "codeql/$pack-queries:codeql-suites/$pack-security-and-quality.qls" \
        --threads="$THREADS" \
        --format=sarif-latest \
        --output="$results" \
        --sarif-category="local-$name" || did_not_finish analyze $?

    node -e '
const { readFileSync } = require("node:fs");
const [, name, file] = process.argv;
const sarif = JSON.parse(readFileSync(file, "utf8"));
const results = sarif.runs.flatMap(run => run.results ?? []);
for (const result of results) {
    const where = result.locations?.[0]?.physicalLocation;
    console.log(`  ${where?.artifactLocation?.uri ?? "?"}:${where?.region?.startLine ?? "?"}  ${result.ruleId}`);
    console.log(`      ${result.message?.text ?? ""}`);
}
console.log(`\n[codeql-local] ${name}: ${results.length} finding(s). Full SARIF: ${file}`);
process.exitCode = results.length > 0 ? 1 : 0;
' "$name" "$results"
}

# One after the other: JavaScript peaks at 5.6 GB of memory and Rust at 4.5 GB.
STATUS=0
for name in "${NAMES[@]}"; do
    analyse "$name" || STATUS=1
done
exit "$STATUS"
