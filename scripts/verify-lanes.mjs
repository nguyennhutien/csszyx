#!/usr/bin/env node
// Which lanes of verify-like-ci the current change needs, decided the way CI
// decides them, so the mirror skips what CI skips for the same diff and runs
// everything CI runs.
//
// CI asks `.github/workflows/detect-changes.yml` (dorny/paths-filter, which
// matches with picomatch and `dot: true`), and the Rust gates trigger on the
// `paths:` list of `.github/workflows/rust-check.yml`. Both files are read
// here rather than copied, so a filter edited there moves the mirror too.
// `package.json` and `pnpm-lock.yaml` are judged by content in CI, by
// `.github/scripts/detect-{pkg,lock}-code-changes.mjs`; those same scripts
// run here against the same base.
//
// The change is every file that differs between the merge base with `main`
// and the working tree, untracked files included. Every doubt runs the lane:
// no base, a git error, or no change at all (a full run is what a clean tree
// asks for) answers "all lanes".
//
// Lanes, and the CI jobs or steps whose condition each one copies:
//   code    — Lint, Test, Build, Coverage, Sonar: code_ts, code_rust, pkg_code or lock_code
//   rust    — rust-check.yml, by its own `paths:`
//   runtime — E2E (and the mangle gate in it): runtime_critical, refined
//   szv     — the szv cost step of Lint: szv_types or lock_code, inside code
//   tw      — the Tailwind matrix step of Test: tw_versions or lock_code, inside code
//
// `VERIFY_LANES_BASE=<ref>` diffs against another base than main.
//
// The mirror has no step for some pull-request jobs (mutation of the changed
// lines, fuzzing, the other operating systems, most of the Security workflow).
// `--not-run` names the ones CI runs for the same change, each with its local
// command when it has one, and verify-like-ci prints that as its last line: a
// green mirror is read as "verified", and the mutation job once failed a pull
// request that had been reported verified from here.
//
// CodeQL has a database per language, so its step takes the languages the
// change has files of: `--codeql` prints them.
//
// Usage: node scripts/verify-lanes.mjs           # LANE_<NAME>=0|1 lines for `eval`
//        node scripts/verify-lanes.mjs --all     # every lane on
//        node scripts/verify-lanes.mjs --not-run # the CI jobs with no step here, one line
//        node scripts/verify-lanes.mjs --codeql  # `js`, `rust`, `actions`: the ones to analyse, one line

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import picomatch from 'picomatch';
import { parse } from 'yaml';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

/** The lanes, in the order they are printed. */
export const LANES = ['code', 'rust', 'runtime', 'szv', 'tw'];

/** Every lane on: the answer to any doubt. */
export const ALL_LANES = Object.freeze(Object.fromEntries(LANES.map(lane => [lane, true])));

/**
 * The path filters CI classifies a change with, read from the workflows.
 *
 * @param {string} detectChanges - Text of detect-changes.yml.
 * @param {string} rustCheck - Text of rust-check.yml.
 * @returns {{ filters: Record<string, string[]>, rustPaths: string[] }} Filter name → globs, and the Rust trigger globs.
 */
export function readFilters(detectChanges, rustCheck) {
    const steps = parse(detectChanges).jobs.classify.steps;
    const step = steps.find(candidate => candidate.id === 'filter');
    if (!step) throw new Error('detect-changes.yml has no step with id `filter`');
    const filters = parse(step.with.filters);
    const rustPaths = parse(rustCheck).on.pull_request.paths;
    return { filters, rustPaths };
}

/**
 * Whether any file matches any glob, the way dorny/paths-filter matches.
 *
 * @param {readonly string[]} files - Changed paths, relative to the root.
 * @param {readonly string[]} globs - Patterns.
 * @returns {string[]} The files that match.
 */
export function matching(files, globs) {
    const isMatch = picomatch(globs, { dot: true });
    return files.filter(file => isMatch(file));
}

/**
 * detect-changes.yml's refine step: a markdown file never counts, a
 * `package.json` counts only when its change is code.
 *
 * @param {readonly string[]} files - Files a filter matched.
 * @param {boolean} pkgCode - The content gate's answer for package.json.
 * @returns {boolean} Whether the filter is really set.
 */
export function refine(files, pkgCode) {
    return files.some(file => {
        if (file.endsWith('.md')) return false;
        if (file.endsWith('package.json')) return pkgCode;
        return true;
    });
}

/** The detect-changes filters the lanes read. */
const FILTERS_READ = ['code_ts', 'code_rust', 'runtime_critical', 'szv_types', 'tw_versions'];

/**
 * The lanes one change needs.
 *
 * @param {object} input - The change.
 * @param {readonly string[]} input.files - Changed paths, relative to the root.
 * @param {{ pkg_code: boolean, lock_code: boolean }} input.gates - The content gates' answers.
 * @param {ReturnType<typeof readFilters>} input.config - The filters.
 * @returns {Record<string, boolean>} Lane → whether it runs.
 */
export function lanesFor({ files, gates, config }) {
    const { filters, rustPaths } = config;
    // A filter renamed in the workflow would read as "nothing matches" and skip
    // its lane, so every one is looked up before any lane is decided.
    for (const name of FILTERS_READ) {
        if (!filters[name]) throw new Error(`detect-changes.yml has no \`${name}\` filter`);
    }
    const hit = name => matching(files, filters[name]).length > 0;
    const code = hit('code_ts') || hit('code_rust') || gates.pkg_code || gates.lock_code;
    return {
        code,
        rust: matching(files, rustPaths).length > 0,
        runtime: refine(matching(files, filters.runtime_critical), gates.pkg_code),
        szv: code && (hit('szv_types') || gates.lock_code),
        tw: code && (hit('tw_versions') || gates.lock_code),
    };
}

/**
 * The pull-request jobs verify-like-ci has no step for, keyed `<workflow>/<job id>`.
 *
 * `when` is how CI decides the job for a change: `paths` are globs, `filter` a
 * detect-changes filter, `trigger` the workflow's own `on.pull_request.paths`;
 * a job with none runs on every pull request. `run` is the local command.
 * `verify-lanes.test.mjs` fails when a workflow gains a pull-request job that
 * is neither here nor in `MIRRORED`.
 */
export const NOT_MIRRORED = Object.freeze({
    // The job's trigger is wider, but the wrapper has nothing to mutate unless
    // an engine source changed.
    'rust-check.yml/mutate-diff': {
        name: 'Mutation (changed lines)',
        when: { paths: ['packages/core/src/**'] },
        run: 'pnpm mut:diff',
    },
    'cflite_pr.yml/fuzzing': { name: 'Fuzzing', when: { filter: 'code_rust' } },
    'release-dry-run.yml/native': { name: 'Release bytes', when: { trigger: true } },
    'release-dry-run.yml/release-bytes': { name: 'Release bytes', when: { trigger: true } },
    'turbopack-prod.yml/turbo-prod': {
        name: 'Turbopack prod build',
        when: { trigger: true },
        run: 'bash scripts/verify-turbopack-prod.sh',
    },
    'ci.yml/cli-platform': { name: 'CLI on the other operating systems', when: { filter: 'cli' } },
    'ci.yml/next-state-platform': {
        name: 'Next State on the other operating systems',
        when: { filter: 'next_state' },
    },
    'ci.yml/commit-messages': { name: 'Commit Messages (the PR title too)' },
    'security.yml/npm-audit': { name: 'npm audit' },
    'security.yml/dependency-review': { name: 'dependency review' },
    'security.yml/cargo-audit': { name: 'cargo audit' },
    'security.yml/gitleaks': { name: 'gitleaks', run: 'pnpm security:secrets' },
    'security.yml/semgrep': { name: 'semgrep', run: 'pnpm security:sast' },
});

/**
 * The pull-request jobs verify-like-ci does run, or that only collect other
 * jobs' results. CodeQL is here: the mirror says so itself when its CLI is
 * missing.
 */
export const MIRRORED = Object.freeze([
    'ci.yml/detect-changes',
    'ci.yml/validate-config',
    'ci.yml/lint-fast',
    'ci.yml/prose',
    'ci.yml/lint',
    'ci.yml/test',
    'ci.yml/e2e',
    'ci.yml/build',
    'ci.yml/ci-status',
    'coverage.yml/detect-changes',
    'coverage.yml/coverage',
    'sonarcloud.yml/detect-changes',
    'sonarcloud.yml/sonarcloud',
    'rust-check.yml/check',
    'cflite_pr.yml/detect-changes',
    'security.yml/codeql',
    'security.yml/security-status',
]);

/**
 * Whether CI runs one unmirrored job for a change.
 *
 * @param {{ paths?: string[], filter?: string, trigger?: boolean } | undefined} when - The job's condition.
 * @param {string} workflow - The workflow file the job is in.
 * @param {object} change - The change.
 * @param {readonly string[]} change.files - Changed paths, relative to the root.
 * @param {Record<string, string[]>} change.filters - The detect-changes filters.
 * @param {Record<string, string[]>} change.triggers - Workflow file → its `on.pull_request.paths`.
 * @returns {boolean} Whether the job runs; `true` when the condition cannot be read.
 */
function jobRuns(when, workflow, { files, filters, triggers }) {
    if (!when) return true;
    const globs = when.paths ?? (when.filter ? filters[when.filter] : triggers[workflow]);
    return !globs || matching(files, globs).length > 0;
}

/**
 * The line that names what the mirror left to CI for one change.
 *
 * @param {object | null} change - The change, or `null` when it is not known: every job is named.
 * @returns {string} `<job>: <command>` for the jobs with a local command, then the other names.
 */
export function notRunLine(change) {
    const names = new Map();
    for (const [key, job] of Object.entries(NOT_MIRRORED)) {
        const workflow = key.slice(0, key.indexOf('/'));
        if (change && !jobRuns(job.when, workflow, change)) continue;
        names.set(job.name, job.run);
    }
    const entries = [...names];
    return [
        ...entries.filter(([, run]) => run).map(([name, run]) => `${name}: \`${run}\``),
        ...entries.filter(([, run]) => !run).map(([name]) => name),
    ].join('; ');
}

/** The files each CodeQL language reads, under the name of its flag in codeql-local.sh. */
const CODEQL_READS = Object.freeze({
    js: ['**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts,html,vue}'],
    rust: ['**/*.rs', '**/Cargo.{toml,lock}'],
    actions: ['.github/workflows/*.{yml,yaml}', '**/action.{yml,yaml}'],
});

/** The scan's own script and the pin of its CLI: a change there asks every language. */
const CODEQL_SELF = ['scripts/codeql-local.sh', '.mise.toml'];

/** Every CodeQL language, in the order they run. */
export const CODEQL_LANGUAGES = Object.freeze(Object.keys(CODEQL_READS));

/**
 * The CodeQL languages a change has files of. CI analyses every language on
 * every pull request, so one left out here is still read there.
 *
 * @param {readonly string[] | null} files - Changed paths, or `null` when the change is not known.
 * @returns {readonly string[]} The languages; every one when there is no change to judge by.
 */
export function codeqlLanguages(files) {
    if (!files || files.length === 0 || matching(files, CODEQL_SELF).length > 0) {
        return CODEQL_LANGUAGES;
    }
    return CODEQL_LANGUAGES.filter(name => matching(files, CODEQL_READS[name]).length > 0);
}

/**
 * Run one of CI's content gates against a base and read its answer.
 *
 * @param {string} script - Path of the gate, relative to the root.
 * @param {string} key - The output it writes (`pkg_code`, `lock_code`).
 * @param {Record<string, string>} env - Its inputs.
 * @returns {boolean} The answer; `true` when it cannot be read.
 */
function contentGate(script, key, env) {
    const dir = mkdtempSync(path.join(tmpdir(), 'verify-lanes-'));
    const output = path.join(dir, 'output');
    try {
        execFileSync(process.execPath, [script], {
            cwd: ROOT,
            env: { ...process.env, ...env, GITHUB_OUTPUT: output },
            stdio: ['ignore', 'ignore', 'inherit'],
        });
        const match = new RegExp(`^${key}=(true|false)$`, 'm').exec(readFileSync(output, 'utf8'));
        return match ? match[1] === 'true' : true;
    } catch {
        return true;
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

/**
 * Lines of git output.
 *
 * @param {string[]} args - git arguments.
 * @returns {string[]} Non-empty lines.
 */
function git(args) {
    return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean);
}

/**
 * Whether a ref exists here.
 *
 * @param {string} ref - The ref.
 * @returns {boolean} Whether `git rev-parse` finds it.
 */
function hasRef(ref) {
    try {
        git(['rev-parse', '--verify', '--quiet', ref]);
        return true;
    } catch {
        return false;
    }
}

/**
 * What differs between the merge base with `main` and the working tree.
 *
 * @returns {{ base: string, files: string[] } | null} The base and the changed paths, untracked files included; `null` without a base.
 */
function currentChange() {
    try {
        const ref =
            process.env.VERIFY_LANES_BASE || (hasRef('origin/main') ? 'origin/main' : 'main');
        const [base] = git(['merge-base', ref, 'HEAD']);
        const files = [
            ...new Set([
                ...git(['diff', '--name-only', '--no-renames', base]),
                ...git(['ls-files', '--others', '--exclude-standard']),
            ]),
        ];
        return { base, files };
    } catch {
        return null;
    }
}

/**
 * A workflow file, read from the checkout.
 *
 * @param {string} name - File name under `.github/workflows`.
 * @returns {string} Its text.
 */
function workflowText(name) {
    return readFileSync(path.join(ROOT, '.github/workflows', name), 'utf8');
}

/**
 * The lanes the working tree's change needs, with why.
 *
 * @returns {{ lanes: Record<string, boolean>, reason: string }} The answer.
 */
function currentLanes() {
    const change = currentChange();
    if (!change) return { lanes: ALL_LANES, reason: 'no base to diff against' };
    const { base, files } = change;
    if (files.length === 0) return { lanes: ALL_LANES, reason: 'no change against main' };
    const config = readFilters(workflowText('detect-changes.yml'), workflowText('rust-check.yml'));
    const pkgJson = files.filter(file => file.endsWith('package.json'));
    const gates = {
        pkg_code:
            pkgJson.length > 0 &&
            contentGate('.github/scripts/detect-pkg-code-changes.mjs', 'pkg_code', {
                BASE_REF: base,
                CHANGED_PKG_JSON: pkgJson.join('\n'),
            }),
        lock_code: contentGate('.github/scripts/detect-lock-code-changes.mjs', 'lock_code', {
            BASE_REF: base,
        }),
    };
    return {
        lanes: lanesFor({ files, gates, config }),
        reason: `${files.length} changed files against ${base.slice(0, 8)}`,
    };
}

/**
 * `--not-run` for the working tree. A clean tree, a missing base or `--all`
 * names every job, as they run every lane.
 *
 * @param {boolean} all - Whether `--all` was given.
 * @returns {string} The line.
 */
function currentNotRunLine(all) {
    const change = all ? null : currentChange();
    if (!change || change.files.length === 0) return notRunLine(null);
    const { filters } = readFilters(
        workflowText('detect-changes.yml'),
        workflowText('rust-check.yml'),
    );
    const triggers = {};
    for (const key of Object.keys(NOT_MIRRORED)) {
        const workflow = key.slice(0, key.indexOf('/'));
        triggers[workflow] ??= parse(workflowText(workflow)).on.pull_request?.paths;
    }
    return notRunLine({ files: change.files, filters, triggers });
}

/* v8 ignore start -- CLI entry; the functions above are what the tests cover. */
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    if (process.argv.includes('--not-run')) {
        console.log(currentNotRunLine(process.argv.includes('--all')));
        process.exit(0);
    }
    if (process.argv.includes('--codeql')) {
        const files = process.argv.includes('--all') ? null : currentChange()?.files;
        console.log(codeqlLanguages(files ?? null).join(' '));
        process.exit(0);
    }
    const { lanes, reason } = process.argv.includes('--all')
        ? { lanes: ALL_LANES, reason: '--all' }
        : currentLanes();
    console.error(
        `[verify-lanes] ${reason}: ${LANES.map(lane => `${lane} ${lanes[lane] ? 'runs' : 'skipped'}`).join(', ')}`,
    );
    for (const lane of LANES) console.log(`LANE_${lane.toUpperCase()}=${lanes[lane] ? 1 : 0}`);
}
/* v8 ignore stop */
