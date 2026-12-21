#!/usr/bin/env node
// Vale on the lines a change adds, measured before the push.
//
// CI's `prose` job runs Vale through reviewdog with `filter_mode: added` and
// fails on a warning. This gate asks the same question of the working tree:
// the files are the ones `.vale/files.json` lists, the lines are the ones the
// diff against the merge base touched (untracked files whole), and a warning
// or an error on one of them fails. Text nobody touched is not re-read, so
// the warnings already in the docs do not block a change that leaves them be.
//
// Vale is not an npm package. `.mise.toml` pins the version CI runs, so
// `mise install` puts it on the host, and the devcontainer installs it at
// create and repairs it at every start. `VALE_BIN` points at another binary; a
// version other than CI's runs with a note.
//
// Usage: node scripts/check-changed-prose.mjs [--base=<ref>]

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { parse } from 'yaml';

import { changedLines } from './check-patch-coverage.mjs';

/** The severities CI fails on: `.vale.ini` sets `MinAlertLevel = warning`. */
const FAILING = new Set(['warning', 'error']);

/**
 * The changed files Vale reads: a path `.vale/files.json` lists, or a
 * Markdown file under a directory it lists.
 *
 * @param files - Changed paths, relative to the root.
 * @param listed - The entries of `.vale/files.json`.
 * @returns The files to run Vale on, in the order given.
 */
export function proseFiles(files, listed) {
    return files.filter(file =>
        listed.some(
            entry => file === entry || (file.startsWith(`${entry}/`) && /\.mdx?$/.test(file)),
        ),
    );
}

/**
 * The alerts that land on a changed line and would fail CI.
 *
 * @param vale - `vale --output=JSON` output: path mapped to its alerts.
 * @param touched - Path mapped to the set of changed line numbers.
 * @returns One record per alert, in the order Vale wrote them.
 */
export function alertsOnChangedLines(vale, touched) {
    const found = [];
    for (const [name, alerts] of Object.entries(vale)) {
        const file = path.posix.normalize(name);
        const lines = touched.get(file);
        if (!lines) continue;
        for (const alert of alerts) {
            if (!FAILING.has(alert.Severity) || !lines.has(alert.Line)) continue;
            found.push({
                file,
                line: alert.Line,
                column: alert.Span[0],
                severity: alert.Severity,
                check: alert.Check,
                message: alert.Message,
            });
        }
    }
    return found;
}

/**
 * The Vale version CI's vale-action step installs.
 *
 * @param workflow - Text of `.github/workflows/ci.yml`.
 * @returns The version, or `null` when no step runs vale-action.
 */
export function pinnedValeVersion(workflow) {
    for (const job of Object.values(parse(workflow).jobs ?? {})) {
        for (const step of job.steps ?? []) {
            if (String(step.uses ?? '').startsWith('errata-ai/vale-action@')) {
                return String(step.with?.version ?? '') || null;
            }
        }
    }
    return null;
}

/**
 * The Vale version `.mise.toml` installs on the host and in the devcontainer.
 *
 * @param toml - Text of `.mise.toml`.
 * @returns The version, or `null` when the file has no Vale entry.
 */
export function miseValeVersion(toml) {
    return /^"aqua:errata-ai\/vale"\s*=\s*"([^"]+)"/m.exec(toml)?.[1] ?? null;
}

/* v8 ignore start -- CLI entry; the functions above are what the tests cover. */
/**
 * Run Vale on the changed prose and report what CI would fail on.
 *
 * @param base - Revision to compare against.
 * @returns Process exit code.
 */
function main(base) {
    let touched;
    try {
        touched = changedLines(base);
    } catch {
        // CI runs this job on every pull request, so a missing base is a
        // failure here, not a skip: a green answer would claim a check that
        // did not happen.
        console.error(`[prose] base ref '${base}' is not available; fetch it and re-run.`);
        return 1;
    }

    const listed = JSON.parse(readFileSync('.vale/files.json', 'utf8'));
    const files = proseFiles([...touched.keys()], listed).filter(file => existsSync(file));
    if (files.length === 0) {
        console.log('[prose] no changed file Vale reads — nothing to check.');
        return 0;
    }

    const vale = process.env.VALE_BIN || 'vale';
    let version;
    try {
        version = execFileSync(vale, ['--version'], { encoding: 'utf8' }).trim().split(' ').pop();
    } catch {
        console.error(
            `[prose] Vale is not installed, and ${files.length} changed file(s) need it.\n` +
                '        `mise install aqua:errata-ai/vale` installs the version .mise.toml\n' +
                '        pins, the one CI runs; or set VALE_BIN to a binary. Then re-run.',
        );
        return 1;
    }
    const pinned = pinnedValeVersion(readFileSync('.github/workflows/ci.yml', 'utf8'));
    if (pinned && version !== pinned) {
        console.log(
            `[prose] note: Vale ${version} here, CI runs ${pinned}; a rule may read differently.`,
        );
    }

    console.log(`[prose] checking ${files.length} changed file(s) with Vale ${version}...`);
    let output;
    try {
        output = execFileSync(vale, ['--output=JSON', '--no-exit', ...files], {
            encoding: 'utf8',
            maxBuffer: 64 * 1024 * 1024,
        });
    } catch (error) {
        console.error(`[prose] Vale could not be run: ${error.message}`);
        return 1;
    }

    const found = alertsOnChangedLines(JSON.parse(output || '{}'), touched);
    if (found.length === 0) {
        console.log('[prose] no warning or error on a changed line.');
        return 0;
    }

    console.error(`\n[prose] ${found.length} alert(s) on changed lines:`);
    for (const { file, line, column, severity, check, message } of found) {
        console.error(`  ${file}:${line}:${column}  ${severity}  ${check}  ${message}`);
    }
    console.error(
        '\nCI fails the `prose` job on these. The rules and their reasons are in\n' +
            '.vale/styles/csszyx; a generated copy file is fixed in the generator.',
    );
    return 1;
}

// Guarded so the pure functions above can be imported by their tests without
// the gate running as a side effect.
if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
    const flag = process.argv.slice(2).find(argument => argument.startsWith('--base='));
    process.exit(main(flag === undefined ? 'origin/main' : flag.slice('--base='.length)));
}
/* v8 ignore stop */
