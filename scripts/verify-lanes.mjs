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
// Usage: node scripts/verify-lanes.mjs           # LANE_<NAME>=0|1 lines for `eval`
//        node scripts/verify-lanes.mjs --all     # every lane on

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
 * The lanes the working tree's change needs, with why.
 *
 * @returns {{ lanes: Record<string, boolean>, reason: string }} The answer.
 */
function currentLanes() {
    let base;
    let files;
    try {
        const ref =
            process.env.VERIFY_LANES_BASE || (hasRef('origin/main') ? 'origin/main' : 'main');
        [base] = git(['merge-base', ref, 'HEAD']);
        files = [
            ...new Set([
                ...git(['diff', '--name-only', '--no-renames', base]),
                ...git(['ls-files', '--others', '--exclude-standard']),
            ]),
        ];
    } catch {
        return { lanes: ALL_LANES, reason: 'no base to diff against' };
    }
    if (files.length === 0) return { lanes: ALL_LANES, reason: 'no change against main' };
    const config = readFilters(
        readFileSync(path.join(ROOT, '.github/workflows/detect-changes.yml'), 'utf8'),
        readFileSync(path.join(ROOT, '.github/workflows/rust-check.yml'), 'utf8'),
    );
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

/* v8 ignore start -- CLI entry; the functions above are what the tests cover. */
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const { lanes, reason } = process.argv.includes('--all')
        ? { lanes: ALL_LANES, reason: '--all' }
        : currentLanes();
    console.error(
        `[verify-lanes] ${reason}: ${LANES.map(lane => `${lane} ${lanes[lane] ? 'runs' : 'skipped'}`).join(', ')}`,
    );
    for (const lane of LANES) console.log(`LANE_${lane.toUpperCase()}=${lanes[lane] ? 1 : 0}`);
}
/* v8 ignore stop */
