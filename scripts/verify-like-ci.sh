#!/usr/bin/env bash
# Run the same pipeline GitHub Actions runs on PR #28-style PRs, on a clean
# local checkout. The goal is to catch divergence between local "everything
# green" and CI failures by wiping the artefacts CI does not have (dist/,
# .turbo, .csszyx caches, host native addon) before each step.
#
# Why this exists: PR #28's first three pushes each passed every local check
# I ran (biome, vitest, type-check, manual transform output), then failed CI
# on issues that were masked by cached state — Biome's --write skipping
# unsafe fixes silently, turbo's missing @csszyx/types build edge masked by
# leftover dist/, csszyx transform cache holding stale Rust output across an
# engine update, etc. The reproducer below has caught every one of those.
#
# Usage:
#   bash scripts/verify-like-ci.sh          # full mirror (~3-5 min)
#   bash scripts/verify-like-ci.sh --no-e2e # skip the slowest step
#   bash scripts/verify-like-ci.sh --all    # every lane, whatever changed, and CodeQL
#   bash scripts/verify-like-ci.sh --codeql # add the CodeQL step, for the languages the change has files of
#   bash scripts/verify-like-ci.sh --capacity  # say which way this machine runs, run nothing
#
# The steps run one after the other. On a Linux machine with at least 12
# processors, 24 GB of memory and 12 GB of it free (scripts/verify-steps.sh,
# which also reads a container's own limits), the steps written with
# `side_step` run beside the others instead; `VERIFY_PARALLEL=0` keeps them in
# line there too. Nothing turns it on for a machine below those numbers or for
# macOS: an 8 GB container already peaks within 300 MB of its limit with the
# steps in line. `--capacity` exits 0 when the side steps would run beside the
# others, 1 when every step would run in line.
#
# Each group of steps belongs to a lane, and a lane runs only when CI would
# run its jobs for the same change: scripts/verify-lanes.mjs decides it from
# the filters in detect-changes.yml and rust-check.yml, against the merge base
# with main, uncommitted and untracked files included. A clean tree, a missing
# base or a failure to decide runs every lane.
#
# Re-runs pnpm install if your branch changed package.json. Otherwise relies
# on the existing node_modules — installing fresh is what CI does but costs
# ~30s and is rarely the source of divergence locally.

set -euo pipefail

SKIP_E2E=0
CAPACITY_ONLY=0
WITH_CODEQL=0
CODEQL_RAN=0
CODEQL_LANGUAGES=""
LANES_FLAG=""
for arg in "$@"; do
    case "$arg" in
        --no-e2e) SKIP_E2E=1 ;;
        --all)
            LANES_FLAG="--all"
            WITH_CODEQL=1
            ;;
        --codeql) WITH_CODEQL=1 ;;
        --capacity) CAPACITY_ONLY=1 ;;
        # pnpm 11 passes the `--` of `pnpm verify:ci -- --all` through.
        --) ;;
        *)
            echo "[verify-like-ci] unknown flag: $arg" >&2
            exit 2
            ;;
    esac
done

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO"

# The timing table, the capacity decision and the side steps.
# shellcheck source=scripts/verify-steps.sh
. "$REPO/scripts/verify-steps.sh"
trap step_summary EXIT

# Whether a lane runs. A lane that does not is listed in the table with `-`,
# so a fast run says what it left out.
lane() {
    local var="LANE_$(echo "$1" | tr '[:lower:]' '[:upper:]')"
    [ "${!var:-1}" = 1 ] && return 0
    step_close
    STEP_NAMES+=("$2 (skipped: CI skips the $1 lane for this change)")
    STEP_SECS+=("-")
    echo "[verify-like-ci] Skipped: $2 — CI skips the $1 lane for this change."
    return 1
}

# GitHub Actions sets CI=true on every job, and tools read it: picocolors
# colours output whenever it is set, TTY or not. A local shell has no CI, so
# a test that pinned a printed line without stripping the colour codes passed
# here and failed on every runner (PR #396). The mirror runs with the same
# variable the runner has.
export CI=true

decide_parallel
if [ "$CAPACITY_ONLY" -eq 1 ]; then
    if [ "$PARALLEL" -eq 1 ]; then
        echo "beside: $PARALLEL_WHY"
        exit 0
    fi
    echo "in line: $PARALLEL_WHY"
    exit 1
fi
if [ "$PARALLEL" -eq 1 ]; then
    SIDE_DIR="$(mktemp -d "${TMPDIR:-/tmp}/verify-like-ci.XXXXXX")"
    echo "[verify-like-ci] Side steps run beside the others ($PARALLEL_WHY)."
else
    echo "[verify-like-ci] Every step runs in line ($PARALLEL_WHY)."
fi

step "Lanes this change needs (CI's own path filters)"
# shellcheck disable=SC2086 # LANES_FLAG is empty or one word
if ! LANES="$(node scripts/verify-lanes.mjs $LANES_FLAG)"; then
    echo "[verify-like-ci] Could not decide the lanes; running every one." >&2
    LANES="$(node scripts/verify-lanes.mjs --all)"
fi
eval "$LANES"
# CI's E2E job builds for itself. Here the build sits in the code lane and the
# wipe above has removed every dist, so a change that runs the runtime lane
# (a playground stylesheet, the docs' astro.config) runs the code lane too.
if [ "${LANE_RUNTIME:-1}" = 1 ]; then LANE_CODE=1; fi

step "Wiping cached build artefacts so turbo and vitest start fresh"
find packages apps playground -name dist -type d -not -path '*/node_modules/*' -exec rm -rf {} + 2>/dev/null || true
find packages -name .tsout -type d -not -path '*/node_modules/*' -exec rm -rf {} + 2>/dev/null || true
find playground packages/e2e -name '.csszyx' -type d -exec rm -rf {} + 2>/dev/null || true
rm -rf .turbo apps/docs/.astro apps/docs/dist apps/docs/.csszyx
# In a git worktree there is no .turbo to remove: turbo keeps one cache for
# every worktree in the main checkout ("using shared worktree cache"), so a
# build there can replay what another worktree, or the devcontainer, built.
# The cache is keyed by the content of a task's inputs, so a replay is the
# output of the same sources; what it does not prove is that this machine can
# build them. For that, point TURBO_CACHE_DIR at an empty directory.

# The devcontainer mounts this repository at a different path, and target/ is the
# same directory on disk for both. Objects built in one environment stay behind,
# and llvm-cov folds them into the next run's report — mixing two source roots
# into one coverage number and then failing on a path that does not exist here.
# A clean tree costs about 25 seconds, and the native build below rebuilds anyway.
rm -rf target/llvm-cov-target
# Next's build caches carry the absolute paths of whichever environment wrote
# them, and they share this directory with the devcontainer for the same reason
# target/ does. A cache written under the container's root sends Turbopack
# looking for the Next package at a path this environment does not have, and it
# aborts the dev server mid-suite with "Next.js package not found" — surfacing
# as an e2e failure that reruns do not clear. CI never has these caches at all,
# so removing them is what the mirror is for.
find playground apps -maxdepth 2 -name '.next*' -type d -not -path '*/node_modules/*' -exec rm -rf {} + 2>/dev/null || true

step "Tracked symlink guard"
pnpm check:tracked-symlinks

step "Raw NUL byte guard (binary-flipped source files)"
pnpm check:no-nul-bytes

step "Shared text scanner guard (no private comment/string skippers)"
pnpm check:shared-scanners

step "Checking the documented warning messages still exist in source"
pnpm check:warning-docs

step "Checking every warning message has a reference entry"
pnpm check:undocumented-warnings

# CI's prose job runs on every pull request, docs-only ones included, so this
# step belongs to no lane. A warning on a changed line fails here as it fails
# there; a missing Vale fails too, since passing without looking would read
# the same as passing.
step "Prose on changed lines (mirrors the Vale job)"
pnpm lint:prose

if lane code "Biome preflight"; then
    step "Biome preflight (strict — no auto-fix, no unsafe-skip)"
    pnpm lint:fast
fi

# The repository's own tooling — the generators, the release-please config, the
# workflow helper scripts — is tested like anything else, and CI runs those
# suites in jobs this mirror did not reproduce. A generator whose test broke
# therefore reached CI green from here, which is the divergence this script
# exists to prevent. They cost under a second in total.
tooling_suites() {
    pnpm test:scripts
    node .github/scripts/validate-release-please-config.mjs
    # The gate itself needs the network and lives in the Security workflow; its
    # classification rule is pure and is checked here, where a wrong one would
    # otherwise only show up during an outage.
    node --test scripts/npm-audit-gate.test.mjs

    node --test .github/scripts/publish-workspace.test.mjs
    node --test .github/scripts/detect-pkg-code-changes.test.mjs
    node --test .github/scripts/detect-lock-code-changes.test.mjs
    node packages/core/scripts/validate-native-packages.mjs
}
side_step "Repository tooling suites (generators, release config, workflow helpers)" tooling_suites

if lane code "Native engine smokes, native build, generated-artefact gates"; then
    # Builds the addon, loads it the way a consumer does, and removes it again —
    # it owns a whole CI job, so it cleans up after itself. That last part is why
    # it runs BEFORE the shared build below rather than after: run afterwards, it
    # deletes the artifact every later stage resolves, and they fail claiming the
    # platform package was never installed. Catches a binding that compiles
    # without being loadable, which no check further down would notice.
    step "Native engine smoke (builds, loads and removes its own addon)"
    env -u RUSTUP_TOOLCHAIN pnpm --filter @csszyx/core native:engine:smoke

    # The error a user on an unsupported platform meets. Asks for a package that is
    # never installed here, so it needs no build and no ordering.
    step "Unavailable-native error smoke"
    pnpm --filter @csszyx/core native:unavailable:smoke

    step "Building host native engine (matches CI step)"
    # `--clean` resolves the current platform before deleting its output. Do not
    # pre-delete every platform package: host and devcontainer share this worktree.
    env -u RUSTUP_TOOLCHAIN pnpm --filter @csszyx/core native:build -- --clean --native-engine

    # Generated-artefact staleness gates — these fail in seconds and catch the
    # most common drift (forgetting to regenerate a committed fixture). They ask
    # the engine what a class becomes, so they run after the addon is built.
    step "Generated-artefact staleness gates (sz-key fixture, parity corpus, rust tables)"
    pnpm gen:key-tests:check
    pnpm gen:parity-corpus:check
    pnpm gen:sz-capabilities:check
    pnpm gen:rust-tables:check
    pnpm gen:reverse-map:check
    pnpm gen:migrate-tables:check
    pnpm gen:migrate-golden:check
    pnpm gen:sz-fallback-matrix:check
    pnpm gen:diagnostic-codes:check
    pnpm gen:sz-allowlist:check
    pnpm gen:box-role:check
    pnpm gen:longhand:check
    pnpm gen:llms:check
    pnpm check:key-corpus
    # Derives the var-hostile key list from the pinned Tailwind rather than trusting
    # the hand-written one. A Tailwind upgrade that adds an arbitrary-value form for
    # one of these keys must take it off the list, or csszyx keeps dropping a class
    # that would now work.
    pnpm check:var-hostile-keys
    pnpm check:szcn-collision-blocklist
fi

if lane rust "Rust gates"; then
    # The Rust gates live in a separate workflow (rust-check.yml), so a local run
    # that only mirrored ci.yml would miss them. Clippy must run under EVERY feature
    # set CI uses, or a lint that only trips under a non-default feature stays
    # invisible until CI: the default build, `native-engine` (transform engine in
    # engine.rs), and `native` (the napi/FFI binding in native.rs, checked by
    # check-native.mjs — e.g. a redundant clone there is default-clippy-invisible).
    rust_gates() {
        cd "$REPO/packages/core"
        # Beside the other steps the gates build into a directory of their
        # own: cargo locks a target directory for a whole build, and in the
        # shared one the native and wasm builds would wait for clippy.
        [ "$PARALLEL" -eq 0 ] || export CARGO_TARGET_DIR="$REPO/target/verify-rust-gates"
        cargo fmt --all -- --check
        cargo clippy --all-targets -- -D warnings
        cargo clippy --features native-engine,migrate --all-targets -- -D warnings
        cargo clippy --target wasm32-unknown-unknown --features native-engine -- -D warnings
        node scripts/check-native.mjs
        cargo test
        # Full native-engine run: inline tests of every gated module plus every
        # integration binary (parity corpuses, sz_fallback_parity,
        # parser_panic_fuzz). Name filters proved unsafe here — they silently
        # skip gated tests that don't match, and CI stays green.
        cargo test --features native-engine,migrate
        # The same tests on wasm32. The target is named here and in
        # rust-check.yml only, so no other CI job downloads it.
        rustup target add wasm32-wasip1
        node scripts/test-wasm.mjs
    }
    # In a subshell in both modes: the `cd` stays inside it.
    rust_gates_step() { (rust_gates); }
    side_step "Rust gates (rustfmt, clippy x4 feature sets, native check, cargo test, parity harnesses, tests on wasm)" rust_gates_step
fi

# The Rust coverage run reads Rust sources and builds into a directory of its
# own, so beside the other steps it starts here; in line it runs at its place
# after the TypeScript pass, where both modes pick its report up.
RUST_COVERAGE_LABEL="Rust coverage gate (mirrors the Coverage workflow)"
rust_coverage() {
    mkdir -p coverage
    pnpm cov:rust
}
if [ "$PARALLEL" -eq 1 ] && [ "${LANE_CODE:-1}" = 1 ]; then
    side_step "$RUST_COVERAGE_LABEL" rust_coverage
fi

if lane code "Build edges, package builds, ESLint, ReDoS, type-check, corpus, emitted classes"; then
    # CI's Test job runs every vitest suite through `turbo run test`, and its
    # Coverage job runs the same suites again from the root under coverage. Here
    # they would run one after the other, the same 846 files twice. They run once,
    # in the coverage step below. What the turbo run proves besides — that each
    # suite finds the packages it loads built by its own task's dependencies — is
    # read from turbo's task graph instead (`check-test-build-edges`), and the
    # suites the root run does not reach still run through turbo. The root run
    # also starts every suite in the repository root rather than its package,
    # so the same gate refuses a test that reads by the directory it runs from.
    step "Test build edges (every package a suite loads is built before it, no cwd reads)"
    node scripts/check-test-build-edges.mjs

    # What the turbo test run used to build on its way: the steps below read the
    # wasm engine and the compiler's dist.
    step "Package builds (every package the suites depend on)"
    pnpm exec turbo run build --filter='./packages/*' --filter='!@csszyx/e2e'

    step "Suites the root vitest run does not reach (through turbo)"
    # shellcheck disable=SC2046 # one --filter argument per word
    # An assignment, so a failure of the node call stops the run under `set -e`;
    # an empty list would make turbo run every test task, e2e included.
    OUTSIDE_ROOT_VITEST="$(node scripts/check-test-build-edges.mjs --outside-root-vitest)"
    if [ -z "$OUTSIDE_ROOT_VITEST" ]; then
        echo "[verify-like-ci] No package sits outside the root vitest run; nothing to add." >&2
    else
        # shellcheck disable=SC2086 # one --filter per word
        pnpm exec turbo run test $OUTSIDE_ROOT_VITEST
    fi

    # CI lints before its workspace build, so ESLint reads no dist there and
    # may start here while the builds below are still writing theirs.
    eslint_full() { pnpm exec eslint .; }
    side_step "ESLint full repo" eslint_full

    # ReDoS gate. Separate from the main ESLint pass because recheck's per-regex
    # analysis is slow and runs on a dedicated config; it catches the polynomial /
    # search-position class that neither eslint-plugin-regexp rule detects and that
    # only CodeQL flagged before. Kept local so it fails here, not first in CI.
    redos_gate() { pnpm lint:redos; }
    side_step "ReDoS gate (recheck)" redos_gate

    # A csszyx invariant, not a CodeQL mirror: `pnpm codeql:local` runs the real
    # queries and nothing here replaces it. What this owns is that the regexes
    # asserting "no build emits executable inline script" can see a script tag
    # however a browser spells it. Such a filter fails OPEN, so the suite would keep
    # reporting the property holds while it breaks.
    step "Tag filters in changed source can see every spelling"
    pnpm check:tag-filters

    step "Type-check"
    pnpm type-check

    step "Corpus round-trip (fails on broken mappings, like CI)"
    pnpm corpus:check --require-no-broken

    # Ask the installed Tailwind whether every class the mapping emits actually
    # produces CSS. A mapping that emits a name Tailwind no longer serves styles
    # nothing, silently — the failure csszyx exists to prevent.
    step "Emitted-class oracle (dead classes vs real Tailwind)"
    pnpm check:emitted-classes
fi

if lane tw "Tailwind v4 version matrix"; then
    # The same lowering asked of every Tailwind v4 csszyx serves, not only the pin:
    # one release serves 4.0 → latest (ADR 0023), so a spelling the lanes adopt
    # from a newer Tailwind must not go dead on an older one. Installs each listed
    # version into a scratch directory (never the lockfile), cached by version.
    # Runs after the package builds because it lowers through both engine
    # artifacts, and the wasm one is built there.
    step "Tailwind v4 version matrix (csszyx output across every served version)"
    pnpm check:tailwind-versions
fi

if lane code "Classify coverage"; then
    # The same oracle, read the other way. The gate above asks whether every class
    # csszyx EMITS still produces CSS; this one asks whether every class Tailwind
    # SERVES can be classified, because `classify` reads what the application wrote,
    # not what csszyx wrote. Three families were missing from the table for as long
    # as `classify` had shipped.
    # Reads the RUNTIME source, which imports the compiler's built browser entry.
    # The package builds above happen to build it, but depending on that leaves the
    # gate at the mercy of step order — CI has a different one, and there this gate
    # failed on a missing `transform-core.mjs` while every local run was green.
    step "Classify coverage (served utilities vs the box-role table)"
    pnpm exec turbo run build --filter=@csszyx/compiler
    pnpm check:classify-coverage
fi

if lane szv "szv type-checking cost"; then
    # Type-checking cost of the `szv()` row typing, as an instantiation count —
    # deterministic, so a budget rather than a timing. Reads the compiler's built
    # declarations, which the build just above wrote. CI runs it after "Type check"
    # in the Lint job, only when `detect-changes` reports `szv_types` or `lock_code`,
    # and so does this one.
    step "szv type-checking cost (tsc instantiations of a fixed fixture)"
    pnpm check:szv-type-cost
fi

if lane code "Workspace build, coverage, Sonar mirrors, package size"; then
    step "Workspace build (every playground, every package)"
    pnpm build

    # Reads packages/cli/dist, which the wipe above removed and the build just
    # wrote; placed before the build it skipped on the missing input and passed.
    step "CLI must reach tailwindcss only through a dynamic import (optional peer)"
    node --test scripts/build-tests/*.test.mjs

    # After the build for the same reason the size gate is: several suites spawn
    # the CLI from `dist`, and without it they fail to import and the run reports
    # about half the real coverage — which the global thresholds then reject, in a
    # way that reads as a coverage regression rather than a missing build.
    # vitest empties `coverage/` before it writes, so a Rust report that a
    # side step already wrote is moved out of the way and put back after.
    if [ "$PARALLEL" -eq 1 ]; then
        join_side "$RUST_COVERAGE_LABEL"
        mv coverage/rust-lcov.info "$SIDE_DIR/rust-lcov.info"
    fi
    step "TypeScript coverage (mirrors the Coverage workflow)"
    pnpm test:coverage

    # AFTER the TypeScript pass, in the order the Coverage workflow uses. Both
    # write into `coverage/`, and vitest cleans that directory before it writes, so
    # running rust first means its report is deleted by the pass that follows it.
    # The gate below then sees one report where it expects two and calls every
    # changed Rust line unmeasured.
    if [ "$PARALLEL" -eq 1 ]; then
        mv "$SIDE_DIR/rust-lcov.info" coverage/rust-lcov.info
    else
        step "$RUST_COVERAGE_LABEL"
        rust_coverage
    fi

    # The third report the patch gate reads, and the one the Coverage workflow
    # uploads alongside the other two. vitest never runs ts-plugin's node-script
    # suites, so without this the gate reads whatever `packages/ts-plugin/coverage`
    # happened to hold — a stale file passes as coverage, which is how a pull
    # request went green here and then reported missing lines upstream.
    step "ts-plugin coverage (c8 — mirrors the Coverage workflow)"
    pnpm --filter @csszyx/ts-plugin test:coverage

    # All three reports exist by now, so the diff can be compared against them.
    # Codecov reports exactly this on the pull request, and nothing here reproduced
    # it — an untested changed line was only ever discovered after a push.
    step "Patch coverage (changed lines against all coverage reports)"
    pnpm check:patch-coverage

    # Sonar rejects new code above a cognitive-complexity of 15 and is the only
    # thing that was checking it, which means the first report of an over-complex
    # function arrived after a push. Scoped to changed files for the same reason
    # Sonar scopes to new code: the existing tree has functions above the line, and
    # a repo-wide gate would fail every run until that backlog is cleared.
    step "Cognitive complexity of changed files (mirrors Sonar)"
    node --test scripts/check-changed-complexity.test.mjs
    node scripts/check-changed-complexity.mjs

    step "Duplication on changed lines (mirrors Sonar)"
    node scripts/check-changed-duplication.mjs

    # Every rule of the Sonar profile a local plugin implements, on the changed
    # files, reported only where the base revision did not already have it. The
    # rule list is scripts/sonar-profile-rules.json, rewritten by
    # `node scripts/check-sonar-rule-drift.mjs --write-profile` when the profile
    # changes; rules with no local implementation still arrive on the PR only.
    step "Sonar profile rules on changed files (mirrors Sonar)"
    node --test scripts/check-changed-sonar.test.mjs
    node scripts/check-changed-sonar.mjs

    # Runs after the build on purpose: the gate measures built dist output, and a
    # missing dist fails it rather than passing it.
    step "Package size gate (user-shipped gzip budgets)"
    pnpm check:package-size
fi

if lane runtime "Mangle shipped gate"; then
    # Same reason: every app that sets `production.mangle: true` must ship the map
    # its lane delivers, read from the output the build above wrote.
    step "Mangle shipped gate (apps that set production.mangle)"
    pnpm check:mangle-shipped
fi

if lane code "Diagnostic cost gate, wasm-lane smoke"; then
    # Allocations of the engine's diagnostic path, counted as V8 young-generation
    # collections of fixed workloads against a clean control: they repeat run to
    # run, so a budget rather than a timing. Reads the compiler dist the build
    # above wrote and the host native addon.
    step "Diagnostic cost gate (scavenge ratios of fixed workloads)"
    pnpm check:diagnostic-cost

    step "Wasm-lane smoke (real vite build through both engine artifacts)"
    bash scripts/smoke-wasm-lane.sh
fi

# The one reporting service whose findings no lint rule stands in for, and the
# only one that can be run here rather than waited for. It runs when asked for,
# with `--codeql`, for the languages the change has files of, or `--all`, for
# every one: 60 s for JavaScript, 117 s for Rust and 6 s for Actions on six
# CPUs of a Linux x64 host (2026-12-29), against 4 alerts in the repository's
# last five months, so a run that did not ask does not pay for it. Three
# outcomes when it is asked for, kept apart on purpose: findings fail the run,
# a missing CLI does not — it would stop every machine that has not spent the
# gigabyte — and the closing line below tells the truth about which of those
# happened. A run that passed without looking must not read the same as a run
# that passed.
join_side

if [ "$WITH_CODEQL" -eq 1 ]; then
    step "CodeQL (the queries GitHub runs, run here instead of after)"
    # shellcheck disable=SC2086 # LANES_FLAG is empty or one word
    CODEQL_LANGUAGES="$(node scripts/verify-lanes.mjs --codeql $LANES_FLAG)"
fi
if [ "$WITH_CODEQL" -eq 1 ] && [ -z "$CODEQL_LANGUAGES" ]; then
    echo "[verify-like-ci] The change has no file CodeQL reads."
elif [ "$WITH_CODEQL" -eq 1 ]; then
    CODEQL_FLAGS=()
    for language in $CODEQL_LANGUAGES; do CODEQL_FLAGS+=("--$language"); done
    set +e
    bash scripts/codeql-local.sh "${CODEQL_FLAGS[@]}"
    CODEQL_STATUS=$?
    set -e
    case "$CODEQL_STATUS" in
        0) CODEQL_RAN=1 ;;
        2) CODEQL_RAN=0 ;;
        *) exit "$CODEQL_STATUS" ;;
    esac
fi

if [ "$SKIP_E2E" -eq 0 ] && lane runtime "Playwright e2e"; then
    step "Playwright e2e (full suite — slowest step)"
    pnpm --filter @csszyx/e2e exec playwright test
fi

# What a green run left to CI, named where "green" is read: the jobs this
# script has no step for, and the steps it skipped on this machine. It once
# closed with "Safe to push" on a change whose mutation job then failed the
# pull request.
# shellcheck disable=SC2086 # LANES_FLAG is empty or one word
NOT_RUN="$(node scripts/verify-lanes.mjs --not-run $LANES_FLAG)" ||
    NOT_RUN="the list could not be read: node scripts/verify-lanes.mjs --not-run"
if [ "$SKIP_E2E" -eq 1 ] && [ "${LANE_RUNTIME:-1}" = 1 ]; then
    NOT_RUN="Playwright e2e (--no-e2e): \`pnpm verify:ci\`; $NOT_RUN"
fi

if [ "$CODEQL_RAN" -eq 1 ]; then
    CLOSING="[verify-like-ci] All steps green, CodeQL included ($CODEQL_LANGUAGES)."
elif [ "$WITH_CODEQL" -eq 0 ]; then
    NOT_RUN="CodeQL (not asked for): \`pnpm verify:ci -- --codeql\`; $NOT_RUN"
    CLOSING="[verify-like-ci] All steps green. CodeQL was not asked for and did not run."
elif [ -z "$CODEQL_LANGUAGES" ]; then
    CLOSING="[verify-like-ci] All steps green. CodeQL had nothing to read in this change and did not run."
else
    NOT_RUN="CodeQL: \`pnpm codeql:local\`; $NOT_RUN"
    CLOSING="$(
        cat <<'PARTIAL'
[verify-like-ci] Every step that ran is green — but CodeQL did NOT run, so this
                 is not the full mirror. Its findings will arrive on the pull
                 request instead, which is the round trip this script exists to
                 avoid. Install the CLI to close the gap. On Linux x64:

                   mise install

                 On another machine, the bundle for it from
                   https://github.com/github/codeql-action/releases
                   (559 MB compressed and 1.4 GB unpacked for Linux x64)

                 Then re-run, or run `pnpm codeql:local` on its own.
PARTIAL
    )"
fi
CLOSING="$CLOSING
[verify-like-ci] Not run here, CI runs them on the pull request: $NOT_RUN"
