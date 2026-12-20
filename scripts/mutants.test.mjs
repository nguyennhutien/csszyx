import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
    chmodSync,
    copyFileSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

// A git hook runs this suite with `GIT_DIR` (and in a worktree, more `GIT_*`)
// pointing at the checkout being pushed. Every `git` this file starts would
// inherit it and act on that repository instead of the scratch one: `git init`
// there sets `core.bare = true` on the real repository. Measured 2026-11-20 on
// a pre-push from a worktree.
for (const name of Object.keys(process.env)) {
    if (name.startsWith('GIT_')) delete process.env[name];
}

const ROOT = fileURLToPath(new URL('..', import.meta.url));

// Stands in for `cargo mutants`: it writes the report the wrapper reads, the
// way cargo-mutants does (the last report moved aside, a new one written), and
// exits as cargo-mutants would. STUB_MISSED is the number of survivors;
// STUB_NO_REPORT=1 is a run that stops before it tests anything.
const CARGO_STUB = `#!/bin/sh
if [ "$2" = "--version" ]; then echo "cargo-mutants stub"; exit 0; fi
if [ "\${STUB_NO_REPORT:-0}" = 1 ]; then echo "error: build failed" >&2; exit 101; fi
rm -rf mutants.out.old
[ -d mutants.out ] && mv mutants.out mutants.out.old
mkdir -p mutants.out
printf '{"missed":%s,"timeout":0}' "$STUB_MISSED" > mutants.out/outcomes.json
: > mutants.out/missed.txt
if [ "$STUB_MISSED" != 0 ]; then
    echo "packages/core/src/a.rs:1:1: replace || with &&" > mutants.out/missed.txt
    exit 2
fi
exit 0
`;

/**
 * A scratch repository holding the wrapper, a `main` and a branch that changes
 * one engine source, with the stub first on PATH.
 *
 * @param {import('node:test').TestContext} t - The test, for cleanup.
 * @returns {(args: string[], env?: Record<string, string>) => import('node:child_process').SpawnSyncReturns<string>} Runs the wrapper.
 */
function scratch(t) {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'mutants-sh-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const git = (...args) => {
        const result = spawnSync(
            'git',
            [
                '-c',
                'user.name=t',
                '-c',
                'user.email=t@example.invalid',
                '-c',
                'commit.gpgsign=false',
                ...args,
            ],
            { cwd: dir, encoding: 'utf8' },
        );
        assert.equal(result.status, 0, result.stderr);
    };
    mkdirSync(path.join(dir, 'scripts'));
    mkdirSync(path.join(dir, 'bin'));
    mkdirSync(path.join(dir, 'packages/core/src'), { recursive: true });
    copyFileSync(path.join(ROOT, 'scripts/mutants.sh'), path.join(dir, 'scripts/mutants.sh'));
    writeFileSync(path.join(dir, 'bin/cargo'), CARGO_STUB);
    chmodSync(path.join(dir, 'bin/cargo'), 0o755);
    writeFileSync(path.join(dir, '.gitignore'), 'mutants.out*\n');
    writeFileSync(path.join(dir, 'packages/core/src/a.rs'), 'fn a() {}\n');
    git('init', '--quiet', '--initial-branch=main');
    git('add', '.gitignore', 'scripts/mutants.sh', 'bin/cargo', 'packages/core/src/a.rs');
    git('commit', '--quiet', '--no-verify', '-m', 'base');
    git('switch', '--quiet', '-c', 'change');
    writeFileSync(path.join(dir, 'packages/core/src/a.rs'), 'fn a() { b() }\n');
    git('add', 'packages/core/src/a.rs');
    git('commit', '--quiet', '--no-verify', '-m', 'change');
    return (args, env = {}) =>
        spawnSync('bash', ['scripts/mutants.sh', ...args], {
            cwd: dir,
            encoding: 'utf8',
            env: {
                ...process.env,
                PATH: `${path.join(dir, 'bin')}${path.delimiter}${process.env.PATH}`,
                ...env,
            },
        });
}

const ANSWERS = /Each survivor gets one of two answers/;

test('diff: a survivor prints the two answers and both corpus generators', t => {
    const run = scratch(t);
    const result = run(['diff'], { STUB_MISSED: '2' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /2 mutant\(s\) survived/);
    assert.match(result.stderr, ANSWERS);
    assert.match(result.stderr, /1\. An input tells the mutant from the code/);
    assert.match(result.stderr, /2\. No input reaches it: the code is dead\. Delete it\./);
    // Every file the text sends the reader to is one the repository has.
    const named = result.stderr.match(/scripts\/[\w-]+\.mjs/g);
    assert.deepEqual(named, [
        'scripts/gen-rust-parse-parity-corpus.mjs',
        'scripts/gen-rust-parity-corpus.mjs',
    ]);
    for (const file of named) assert.ok(existsSync(path.join(ROOT, file)), file);
});

test('diff: a clean run prints the one line it printed before', t => {
    const run = scratch(t);
    const result = run(['diff'], { STUB_MISSED: '0' });
    assert.equal(result.status, 0);
    assert.equal(result.stderr, '');
    assert.match(
        result.stdout,
        /^\[mutants\] Diff-scoped run against [0-9a-f]+\.\n\[mutants\] No mutant survived\.\n$/,
    );
});

test('file: a survivor prints the two answers and keeps the exit code', t => {
    const run = scratch(t);
    const result = run(['file', 'packages/core/src/a.rs'], { STUB_MISSED: '1' });
    assert.equal(result.status, 2);
    assert.match(result.stderr, ANSWERS);
});

test('file: a clean run adds nothing', t => {
    const run = scratch(t);
    const result = run(['file', 'packages/core/src/a.rs'], { STUB_MISSED: '0' });
    assert.equal(result.status, 0);
    assert.equal(result.stderr, '');
});

test('file: a run that stops before testing does not read the last report', t => {
    const run = scratch(t);
    assert.equal(run(['file', 'packages/core/src/a.rs'], { STUB_MISSED: '1' }).status, 2);
    const result = run(['file', 'packages/core/src/a.rs'], { STUB_NO_REPORT: '1' });
    assert.equal(result.status, 101);
    assert.doesNotMatch(result.stderr, ANSWERS);
});
