// `CI Status` and `Security Status` are the two checks the ruleset on `main`
// requires, so whatever they let through can be merged. Each case here runs the
// shell of the workflow file itself, under the `bash -e` GitHub uses for `run`.
// Below them: what may skip the jobs they read, and what may start a publish.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { parse } from 'yaml';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Both gates: the workflow file, the job and the check name the ruleset asks for. */
const GATES = [
    { file: 'ci.yml', job: 'ci-status', check: 'CI Status' },
    { file: 'security.yml', job: 'security-status', check: 'Security Status' },
];

/**
 * The jobs of a gate's workflow file.
 *
 * @param {{ file: string }} gate - The gate to read.
 * @returns {Record<string, { name?: string, if?: string, needs?: string[], steps: { env?: Record<string, string>, run: string }[] }>} Its jobs by id.
 */
function jobsOf({ file }) {
    return parse(readFileSync(path.join(root, '.github/workflows', file), 'utf8')).jobs;
}

/**
 * The one step of a gate job.
 *
 * @param {{ file: string, job: string }} gate - The gate to read.
 * @returns {{ env?: Record<string, string>, run: string }} Its step.
 */
function stepOf(gate) {
    const { steps } = jobsOf(gate)[gate.job];
    assert.equal(steps.length, 1, `${gate.job} has one step`);
    return steps[0];
}

/**
 * Run a gate on the job results GitHub would hand it.
 *
 * @param {{ file: string, job: string }} gate - The gate to run.
 * @param {string} results - What `toJson(needs)` expands to.
 * @returns {{ status: number | null, output: string }} Exit code and log.
 */
function runGate(gate, results) {
    const run = spawnSync('bash', ['-e', '-c', stepOf(gate).run], {
        encoding: 'utf8',
        env: { ...process.env, RESULTS: results },
    });
    assert.equal(run.error, undefined);
    return { status: run.status, output: run.stdout + run.stderr };
}

/**
 * `toJson(needs)` for a green job beside one that ended with `result`.
 *
 * @param {unknown} result - The second job's result.
 * @returns {string} The JSON text.
 */
function needsWith(result) {
    return JSON.stringify({
        lint: { result: 'success', outputs: {} },
        'cli-platform': { result, outputs: {} },
    });
}

for (const gate of GATES) {
    describe(`${gate.file} ${gate.job}`, () => {
        it('reports under the name the ruleset requires', () => {
            assert.equal(jobsOf(gate)[gate.job].name, gate.check);
        });

        // Without it a failed job skips the gate, and GitHub counts a skipped
        // required check as passed.
        it('runs whatever the other jobs ended with', () => {
            assert.equal(jobsOf(gate)[gate.job].if, 'always()');
        });

        it('is red when its step is', () => {
            const step = stepOf(gate);
            assert.ok(!('if' in step), 'the step has no condition');
            assert.ok(!('continue-on-error' in step), 'the step may not fail quietly');
            assert.ok(!('continue-on-error' in jobsOf(gate)[gate.job]), 'nor may the job');
        });

        it('needs every other job of its workflow', () => {
            const { [gate.job]: own, ...others } = jobsOf(gate);
            assert.deepEqual([...(own.needs ?? [])].sort(), Object.keys(others).sort());
        });

        it('reads the results from the environment, not from text pasted into the script', () => {
            const step = stepOf(gate);
            assert.match(step.env?.RESULTS ?? '', /^\$\{\{ toJson\(needs\) \}\}$/);
            assert.doesNotMatch(step.run, /\$\{\{/);
        });

        for (const result of ['success', 'skipped']) {
            it(`passes when a job is ${result}`, () => {
                const { status, output } = runGate(gate, needsWith(result));
                assert.equal(status, 0, output);
            });
        }

        // `abandoned` is what a job that never got a runner reports.
        for (const result of ['failure', 'cancelled', 'abandoned', 'a-new-result', '', null]) {
            it(`refuses ${JSON.stringify(result)} and names the job`, () => {
                const { status, output } = runGate(gate, needsWith(result));
                assert.notEqual(status, 0, output);
                assert.match(output, /::error::.*cli-platform/);
                assert.doesNotMatch(output, /::error::.*lint/);
            });
        }

        for (const results of ['', '{}', 'null', '[]', '{"lint":', '{"lint":"success"}']) {
            it(`refuses results it cannot read: ${JSON.stringify(results)}`, () => {
                const { status, output } = runGate(gate, results);
                assert.notEqual(status, 0, output);
            });
        }
    });
}

describe('detect-changes.yml, which jobs a release pull request skips', () => {
    const { steps } = jobsOf({ file: 'detect-changes.yml' }).classify;
    const step = steps.find(({ id }) => id === 'head-ref');

    /**
     * Run the step on one event.
     *
     * @param {Record<string, string>} env - What the event puts in its variables.
     * @returns {string} The line it writes to `GITHUB_OUTPUT`.
     */
    function isRelease(env) {
        const dir = mkdtempSync(path.join(tmpdir(), 'csszyx-release-pr-'));
        try {
            const output = path.join(dir, 'output');
            const run = spawnSync('bash', ['-e', '-c', step.run], {
                encoding: 'utf8',
                env: { ...process.env, ...env, GITHUB_OUTPUT: output },
            });
            assert.equal(run.status, 0, run.stderr);
            return readFileSync(output, 'utf8').trim();
        } finally {
            rmSync(dir, { recursive: true });
        }
    }

    const branch = 'release-please--branches--main--components--csszyx';
    const bot = 'github-actions[bot]';
    const pull = { HEAD_COMMIT_MSG: '' };

    it('reads the author from the event', () => {
        assert.equal(step.env.PR_AUTHOR, '${{ github.event.pull_request.user.login }}');
    });

    it('is the one the release workflow opened', () => {
        const env = { ...pull, HEAD_REF: branch, PR_AUTHOR: bot };
        assert.equal(isRelease(env), 'is_release_please=true');
    });

    it('is not one a person opened from a branch of that name', () => {
        const env = { ...pull, HEAD_REF: branch, PR_AUTHOR: 'someone' };
        assert.equal(isRelease(env), 'is_release_please=false');
    });

    it('is not any other pull request', () => {
        for (const PR_AUTHOR of [bot, 'someone']) {
            const env = { ...pull, HEAD_REF: 'fix/x', PR_AUTHOR };
            assert.equal(isRelease(env), 'is_release_please=false');
        }
    });

    it('is, on a push, the commit that merges it', () => {
        const push = { HEAD_REF: '', PR_AUTHOR: '' };
        for (const [HEAD_COMMIT_MSG, answer] of [
            ['chore(main): release csszyx v0.18.0 (#325)', true],
            ['chore: release main', true],
            ['fix: keep the table', false],
        ]) {
            assert.equal(isRelease({ ...push, HEAD_COMMIT_MSG }), `is_release_please=${answer}`);
        }
    });

    it('is told apart the same way in rust-check.yml', () => {
        const jobs = Object.entries(jobsOf({ file: 'rust-check.yml' }));
        const gated = jobs.filter(([, job]) => job.if?.includes('release-please--branches--main'));
        assert.deepEqual(gated.map(([id]) => id).sort(), ['check', 'mutate-diff']);
        for (const [id, job] of gated) {
            assert.match(
                job.if,
                /!\(startsWith\(github\.head_ref, 'release-please--branches--main'\)\s+&& github\.event\.pull_request\.user\.login == 'github-actions\[bot\]'\)/,
                id,
            );
        }
    });
});

describe('release.yml publish', () => {
    /**
     * Whether the job's condition holds.
     *
     * @param {Record<string, string>} values - Value of each context it reads; the rest are empty.
     * @returns {boolean} The answer.
     */
    function starts(values) {
        const condition = jobsOf({ file: 'release.yml' }).publish.if;
        const literal = condition.replace(/\b(?:needs|github)\.[\w.-]+/g, name =>
            JSON.stringify(values[name] ?? ''),
        );
        return new Function(`return Boolean(${literal});`)();
    }

    // A result that is not in `needs` is empty, and the job never starts.
    it('needs the jobs its condition reads', () => {
        const { publish } = jobsOf({ file: 'release.yml' });
        const read = [...publish.if.matchAll(/\bneeds\.([\w-]+)/g)].map(([, id]) => id);
        assert.deepEqual([...new Set(read)].sort(), [...publish.needs].sort());
    });

    const native = 'needs.build-native-artifacts.result';
    for (const [way, value] of [
        ['needs.release-please.outputs.releases_created', 'true'],
        ['needs.release-please.outputs.recovered', '1'],
        ['github.event_name', 'workflow_dispatch'],
    ]) {
        it(`starts on ${way} only once every native binary is built and loaded`, () => {
            assert.equal(starts({ [way]: value, [native]: 'success' }), true);
            for (const result of ['failure', 'cancelled', 'skipped', 'abandoned', '']) {
                assert.equal(starts({ [way]: value, [native]: result }), false, result);
            }
        });
    }

    it('does not start on a push that releases nothing', () => {
        assert.equal(starts({ 'github.event_name': 'push', [native]: 'success' }), false);
    });
});
