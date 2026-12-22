// codeql-local.sh, run against a stand-in for the CodeQL CLI. What is pinned is
// the exit status, because verify-like-ci.sh reads it: 2 means "no CLI on this
// machine" and lets the run pass with a note, so nothing else may exit 2. The
// CLI itself exits 2 on a fatal error.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('codeql-local.sh', import.meta.url));
const SCRATCH = mkdtempSync(path.join(tmpdir(), 'codeql-local-test-'));
after(() => rmSync(SCRATCH, { recursive: true, force: true }));

// As the real CLI does: `database create` refuses a database whose parent
// directory is missing, and a fatal error exits 2.
const CLI = path.join(SCRATCH, 'codeql');
writeFileSync(
    CLI,
    `#!/usr/bin/env bash
set -euo pipefail
if [ "$1" = version ]; then
    if [ "\${FAKE_CODEQL:-}" = no-version ]; then echo "No version is set for codeql." >&2; exit 1; fi
    echo 9.9.9
    exit 0
fi
if [ "\${FAKE_CODEQL:-}" = "fatal-$2" ]; then
    echo "A fatal error occurred: stand-in." >&2
    exit 2
fi
case "$1 $2" in
    "database create")
        [ -d "$(dirname "$3")" ] || { echo "A fatal error occurred: $(dirname "$3") does not exist." >&2; exit 2; }
        mkdir "$3"
        for arg in "$@"; do
            case "$arg" in --source-root=*) root="\${arg#--source-root=}" ;; esac
        done
        for name in package.json node_modules; do
            if [ -e "$root/$name" ]; then echo "$name"; fi
        done > "$3/seen"
        ;;
    "database analyze")
        for arg in "$@"; do
            case "$arg" in --output=*) printf '%s' "$FAKE_SARIF" > "\${arg#--output=}" ;; esac
        done
        ;;
esac
`,
);
chmodSync(CLI, 0o755);

const CLEAN = JSON.stringify({ runs: [{ results: [] }] });
const ONE_FINDING = JSON.stringify({
    runs: [
        {
            results: [
                {
                    ruleId: 'js/stand-in',
                    message: { text: 'A stand-in finding.' },
                    locations: [
                        {
                            physicalLocation: {
                                artifactLocation: { uri: 'src/a.ts' },
                                region: { startLine: 7 },
                            },
                        },
                    ],
                },
            ],
        },
    ],
});

let runs = 0;

/**
 * Runs the script with its database and results under a directory that does not exist yet.
 *
 * @param {Record<string, string>} env - Variables set on top of the stand-in CLI's.
 * @returns {{ status: number | null, out: string, results: string, db: string }} Exit status, stdout with stderr after it, the SARIF path and the database path.
 */
function run(env = {}) {
    const dir = path.join(SCRATCH, `run-${++runs}`, 'target');
    const results = path.join(dir, 'results.sarif');
    const result = spawnSync('bash', [SCRIPT], {
        encoding: 'utf8',
        env: {
            ...process.env,
            CODEQL: CLI,
            CODEQL_DB_DIR: path.join(dir, 'db'),
            CODEQL_RESULTS: results,
            FAKE_SARIF: CLEAN,
            ...env,
        },
    });
    return {
        status: result.status,
        out: result.stdout + result.stderr,
        results,
        db: path.join(dir, 'db'),
    };
}

test('no CLI on the machine exits 2 and says nothing was analysed', () => {
    const { status, out } = run({ CODEQL: path.join(SCRATCH, 'not-installed') });
    assert.equal(status, 2);
    assert.match(out, /nothing was analysed/);
});

test('a command named codeql that cannot run, as a mise shim with no version, counts as no CLI', () => {
    const { status, out } = run({ FAKE_CODEQL: 'no-version' });
    assert.equal(status, 2, out);
    assert.match(out, /nothing was analysed/);
});

test('a clean analysis exits 0 in a tree that has no target directory yet', () => {
    const { status, out, results } = run();
    assert.equal(status, 0, out);
    assert.ok(existsSync(results));
    assert.match(out, /0 finding\(s\)/);
});

test('the CLI is given the files git has, not what a build or an install left in the tree', () => {
    // CI analyses a fresh checkout. A tree that has been built holds dist/, pkg/
    // and coverage/ beside the sources, and the CLI reports on those too.
    const { status, out, db } = run();
    assert.equal(status, 0, out);
    assert.equal(readFileSync(path.join(db, 'seen'), 'utf8'), 'package.json\n');
});

test('a finding exits 1 and prints where it is', () => {
    const { status, out } = run({ FAKE_SARIF: ONE_FINDING });
    assert.equal(status, 1, out);
    assert.match(out, /src\/a\.ts:7 {2}js\/stand-in/);
});

for (const stage of ['create', 'analyze']) {
    test(`a CLI that fails in \`database ${stage}\` exits 3, never the 2 of a missing CLI`, () => {
        const { status, out } = run({ FAKE_CODEQL: `fatal-${stage}` });
        assert.equal(status, 3, out);
        assert.match(out, /did not finish/);
    });
}
