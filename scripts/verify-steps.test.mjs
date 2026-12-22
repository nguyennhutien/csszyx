// The step runner of verify-like-ci.sh, sourced the way the mirror sources it.
// Two things are pinned: which machines run side steps beside the others (a
// small machine must keep every step in line, whatever the environment asks
// for), and what a side step does when it fails or the run stops early.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const LIBRARY = fileURLToPath(new URL('verify-steps.sh', import.meta.url));
const MIRROR = fileURLToPath(new URL('verify-like-ci.sh', import.meta.url));
const GB = 1024 * 1024;
const LINUX = process.platform === 'linux';
const SCRATCH = mkdtempSync(path.join(tmpdir(), 'verify-steps-test-'));
after(() => rmSync(SCRATCH, { recursive: true, force: true }));

/**
 * Runs a bash body with the library sourced under the mirror's own options.
 *
 * @param {string} body - Bash source.
 * @param {{ env?: Record<string, string>, args?: string[] }} [options] - Variables set on top, and positional arguments.
 * @returns {{ status: number | null, out: string }} Exit status, and stdout with stderr after it.
 */
function bash(body, { env = {}, args = [] } = {}) {
    const result = spawnSync(
        'bash',
        ['-c', `set -euo pipefail\n. "${LIBRARY}"\n${body}`, 'verify-steps-test', ...args],
        { encoding: 'utf8', env: { ...process.env, VERIFY_PARALLEL: '', ...env } },
    );
    return { status: result.status, out: result.stdout + result.stderr };
}

let machines = 0;

/**
 * Writes the files a machine shows, and asks the library how it runs there.
 *
 * @param {{ cpus: number, totalKb: number, freeKb: number, cgroup?: Record<string, string>, meminfo?: string, membership?: string }} machine - Processors, /proc/meminfo numbers, cgroup files by relative path, and the cgroup the shell is in.
 * @param {Record<string, string>} [env] - Variables set on top.
 * @returns {string} `<0|1>|<reason>`.
 */
function decide(machine, env = {}) {
    const root = path.join(SCRATCH, `machine-${machines++}`);
    const cgroup = path.join(root, 'cgroup');
    mkdirSync(cgroup, { recursive: true });
    const meminfo = path.join(root, 'meminfo');
    writeFileSync(
        meminfo,
        machine.meminfo ??
            `MemTotal:       ${machine.totalKb} kB\nMemFree:        1 kB\nMemAvailable:   ${machine.freeKb} kB\n`,
    );
    for (const [file, text] of Object.entries(machine.cgroup ?? {})) {
        mkdirSync(path.dirname(path.join(cgroup, file)), { recursive: true });
        writeFileSync(path.join(cgroup, file), `${text}\n`);
    }
    const membership = path.join(root, 'membership');
    writeFileSync(membership, `0::${machine.membership ?? '/'}\n`);
    const result = bash('decide_parallel "$1" "$2" "$3" "$4"; echo "$PARALLEL|$PARALLEL_WHY"', {
        env,
        args: [meminfo, cgroup, String(machine.cpus), membership],
    });
    assert.equal(result.status, 0, result.out);
    return result.out.trim();
}

const LARGE = { cpus: 16, totalKb: 29 * GB, freeKb: 25 * GB };
const AT_THE_NUMBERS = { cpus: 12, totalKb: 24 * GB, freeKb: 12 * GB };
const EIGHT_GB_BYTES = String(8 * GB * 1024);

describe('which machines run side steps beside the others', () => {
    it('does on Linux with the processors and the memory, and nowhere else', () => {
        assert.equal(
            decide(LARGE),
            LINUX ? '1|16 processors, 29 GB memory, 25 GB free' : '0|not a Linux machine',
        );
    });

    it('does at exactly 12 processors, 24 GB and 12 GB free', { skip: !LINUX }, () => {
        assert.equal(decide(AT_THE_NUMBERS), '1|12 processors, 24 GB memory, 12 GB free');
    });

    const small = {
        'a 16 GB machine with 10 processors': { cpus: 10, totalKb: 16 * GB, freeKb: 9 * GB },
        'an 8 GB container that shows its own memory': {
            cpus: 10,
            totalKb: 8 * GB,
            freeKb: 5 * GB,
        },
        'one processor under the number': { ...AT_THE_NUMBERS, cpus: 11 },
        'one kB of memory under the number': { ...AT_THE_NUMBERS, totalKb: 24 * GB - 1 },
        'one kB of free memory under the number': { ...AT_THE_NUMBERS, freeKb: 12 * GB - 1 },
        'a container limited to 8 GB (cgroup v2)': {
            ...LARGE,
            cgroup: { 'memory.max': EIGHT_GB_BYTES, 'memory.current': '0' },
        },
        'a container limited to 8 GB (cgroup v1)': {
            ...LARGE,
            cgroup: {
                'memory/memory.limit_in_bytes': EIGHT_GB_BYTES,
                'memory/memory.usage_in_bytes': '0',
            },
        },
        'a 26 GB container that already uses 20 GB': {
            ...LARGE,
            cgroup: {
                'memory.max': String(26 * GB * 1024),
                'memory.current': String(20 * GB * 1024),
            },
        },
        'a memory limit whose use cannot be read': {
            ...LARGE,
            cgroup: { 'memory.max': String(26 * GB * 1024) },
        },
        'a container given 4 processors (cgroup v2)': {
            ...LARGE,
            cgroup: { 'cpu.max': '400000 100000' },
        },
        'a container given 4 processors (cgroup v1)': {
            ...LARGE,
            cgroup: { 'cpu/cpu.cfs_quota_us': '400000', 'cpu/cpu.cfs_period_us': '100000' },
        },
        'a shell in a slice whose parent is limited to 8 GB': {
            ...LARGE,
            membership: '/user.slice/session.scope',
            cgroup: {
                'user.slice/memory.max': EIGHT_GB_BYTES,
                'user.slice/memory.current': '0',
                'user.slice/session.scope/memory.max': 'max',
            },
        },
        'a shell in a slice whose parent is given 4 processors': {
            ...LARGE,
            membership: '/user.slice/session.scope',
            cgroup: {
                'user.slice/cpu.max': '400000 100000',
                'user.slice/session.scope/cpu.max': 'max 100000',
            },
        },
        'a scope with room in a slice that is nearly full': {
            ...LARGE,
            membership: '/user.slice/session.scope',
            cgroup: {
                'user.slice/memory.max': String(30 * GB * 1024),
                'user.slice/memory.current': String(26 * GB * 1024),
                'user.slice/session.scope/memory.max': String(27 * GB * 1024),
                'user.slice/session.scope/memory.current': String(1 * GB * 1024),
            },
        },
        'a meminfo with no numbers in it': {
            ...LARGE,
            meminfo: 'MemTotal: lots\nMemAvailable: $(id)\n',
        },
    };
    for (const [name, machine] of Object.entries(small)) {
        it(`keeps every step in line on ${name}`, () => {
            assert.match(decide(machine), /^0\|/);
        });

        it(`has no variable that turns side steps on for ${name}`, () => {
            assert.match(decide(machine, { VERIFY_PARALLEL: '1', PARALLEL: '1' }), /^0\|/);
        });
    }

    it('reads the limits a container shows', { skip: !LINUX }, () => {
        assert.equal(
            decide({ ...LARGE, cgroup: { 'memory.max': EIGHT_GB_BYTES, 'memory.current': '0' } }),
            '0|16 processors, 8 GB memory, 8 GB free',
        );
        assert.equal(
            decide({ ...LARGE, cgroup: { 'cpu.max': '400000 100000' } }),
            '0|4 processors, 29 GB memory, 25 GB free',
        );
    });

    it('counts the smallest limit and the least room among the cgroups above the shell', {
        skip: !LINUX,
    }, () => {
        const scope = {
            'user.slice/session.scope/memory.max': String(27 * GB * 1024),
            'user.slice/session.scope/memory.current': String(1 * GB * 1024),
        };
        const slice = usedGb => ({
            'user.slice/memory.max': String(30 * GB * 1024),
            'user.slice/memory.current': String(usedGb * GB * 1024),
        });
        const inScope = { ...LARGE, membership: '/user.slice/session.scope' };
        assert.equal(
            decide({ ...inScope, cgroup: { ...scope, ...slice(26) } }),
            '0|16 processors, 27 GB memory, 4 GB free',
        );
        assert.equal(
            decide({ ...inScope, cgroup: { ...scope, ...slice(2) } }),
            '1|16 processors, 27 GB memory, 25 GB free',
        );
    });

    it('reads the root alone when the membership path leaves the cgroup directory', {
        skip: !LINUX,
    }, () => {
        assert.equal(
            decide({ ...LARGE, membership: '/../../outside', cgroup: { 'memory.max': 'max' } }),
            '1|16 processors, 29 GB memory, 25 GB free',
        );
    });

    it('takes a limit that says "no limit" as none', { skip: !LINUX }, () => {
        const unlimited = {
            'memory.max': 'max',
            'cpu.max': 'max 100000',
            'memory/memory.limit_in_bytes': '18446744073709551615',
            'cpu/cpu.cfs_quota_us': '-1',
            'cpu/cpu.cfs_period_us': '100000',
        };
        assert.equal(
            decide({ ...LARGE, cgroup: unlimited }),
            '1|16 processors, 29 GB memory, 25 GB free',
        );
    });

    it('counts with a number of 18 digits and with none of 19, where arithmetic would wrap', () => {
        const file = path.join(SCRATCH, 'number');
        const read = text => {
            writeFileSync(file, `${text}\n`);
            return bash('whole_number_in "$1"', { args: [file] }).out.trim();
        };
        assert.equal(read('999999999999999999'), '999999999999999999');
        // What cgroup v1 writes for "no limit".
        assert.equal(read('9223372036854771712'), '');
        assert.equal(read('18446744073709551615'), '');
        assert.equal(read('-1'), '');
        assert.equal(read('max'), '');
    });

    it('keeps every step in line when VERIFY_PARALLEL=0, on any machine', () => {
        assert.equal(decide(LARGE, { VERIFY_PARALLEL: '0' }), '0|VERIFY_PARALLEL=0');
    });

    it('answers for the machine it runs on through --capacity, as the library decides, and runs nothing', () => {
        // The mirror's own run may carry VERIFY_PARALLEL=0, which this test runs under.
        const env = { ...process.env, VERIFY_PARALLEL: '' };
        const result = spawnSync('bash', [MIRROR, '--capacity'], { encoding: 'utf8', env });
        const here = bash('decide_parallel; echo "$PARALLEL"').out.trim();
        assert.match(
            result.stdout,
            here === '1'
                ? /^beside: \d+ processors, \d+ GB memory, \d+ GB free\n$/
                : /^in line: (not a Linux machine|\d+ processors, \d+ GB memory, \d+ GB free)\n$/,
        );
        assert.equal(result.status, here === '1' ? 0 : 1);
    });
});

describe('the mirror', () => {
    it('sets CI=true, as every runner has it, before its first step', () => {
        const lines = readFileSync(MIRROR, 'utf8').split('\n');
        const exported = lines.indexOf('export CI=true');
        const firstStep = lines.findIndex(line => /^\s*(step|side_step) "/.test(line));
        assert.ok(exported !== -1, 'verify-like-ci.sh has no `export CI=true` line');
        assert.ok(exported < firstStep, 'the first step starts before CI=true is exported');
    });

    it('moves the Rust report a side step wrote out of coverage/ before vitest empties it, and back after', () => {
        const lines = readFileSync(MIRROR, 'utf8')
            .split('\n')
            .map(line => line.trim());
        const at = line => {
            assert.equal(lines.filter(each => each === line).length, 1, `one line: ${line}`);
            return lines.indexOf(line);
        };
        const started = at('side_step "$RUST_COVERAGE_LABEL" rust_coverage');
        const joined = at('join_side "$RUST_COVERAGE_LABEL"');
        const movedOut = at('mv coverage/rust-lcov.info "$SIDE_DIR/rust-lcov.info"');
        const vitest = at('pnpm test:coverage');
        const movedBack = at('mv "$SIDE_DIR/rust-lcov.info" coverage/rust-lcov.info');
        const gate = at('pnpm check:patch-coverage');
        assert.deepEqual(
            [started, joined, movedOut, vitest, movedBack].slice().sort((a, b) => a - b),
            [started, joined, movedOut, vitest, movedBack],
            'start, join, move out, vitest, move back',
        );
        assert.ok(
            gate > movedBack,
            'the patch gate reads both reports, so it runs after the move back',
        );
    });
});

/** The start of a run with side steps on, as the mirror sets it up. */
const BESIDE = 'PARALLEL=1; SIDE_DIR="$(mktemp -d)"; trap step_summary EXIT\n';

describe('side steps', () => {
    it('are ordinary steps, in the order written, when every step runs in line', () => {
        const result = bash(`trap step_summary EXIT
            a() { echo ran-a; }
            side_step "A (detail)" a
            step "B"; echo ran-b
            join_side`);
        assert.equal(result.status, 0, result.out);
        assert.match(result.out, /A \(detail\)\.\.\.\nran-a\n.*0s: A\n.*B\.\.\.\nran-b\n/s);
        assert.doesNotMatch(result.out, /beside/);
    });

    it('run beside the next step, and their output is printed when collected', {
        skip: !LINUX,
    }, () => {
        const result = bash(`${BESIDE}
            a() { sleep 0.3; echo out-a; }
            side_step "A (detail)" a
            step "B"; echo ran-b
            join_side`);
        assert.equal(result.status, 0, result.out);
        assert.match(
            result.out,
            /Started beside the other steps: A\n.*ran-b\n.*Output of the side step: A\nout-a\n/s,
        );
        assert.match(result.out, /\d+ {2}A \(beside the other steps\)\n/);
    });

    it('collects one step by its label and leaves the others running', { skip: !LINUX }, () => {
        const result = bash(`${BESIDE}
            a() { echo out-a; }
            b() { sleep 0.5; echo out-b; }
            side_step "A (detail)" a
            side_step "B" b
            join_side "A (detail)"; echo after-a
            join_side`);
        assert.equal(result.status, 0, result.out);
        assert.match(result.out, /out-a\nafter-a\n.*out-b\n/s);
    });

    it('stop the run at the next step when one failed', { skip: !LINUX }, () => {
        const result = bash(`${BESIDE}
            a() { echo out-a; false; echo not-reached-in-a; }
            side_step "A" a
            sleep 0.5
            step "B"; echo not-reached`);
        assert.equal(result.status, 1, result.out);
        assert.match(result.out, /FAILED, output of the side step: A\nout-a\n/);
        assert.match(result.out, /FAILED beside the other steps: A\n/);
        assert.doesNotMatch(result.out, /not-reached/);
    });

    it('print a failure they already had when an in-line step fails first', {
        skip: !LINUX,
    }, () => {
        const result = bash(`${BESIDE}
            a() { echo out-a; false; }
            side_step "A" a
            step "B"; sleep 0.5; false`);
        assert.equal(result.status, 1, result.out);
        assert.match(result.out, /FAILED, output of the side step: A\nout-a\n/);
        assert.match(result.out, /\d+ {2}B {2}<- FAILED\n/);
        assert.match(result.out, /FAILED beside the other steps: A\n$/);
    });

    it('are ended, with what they started, when the run stops early', { skip: !LINUX }, () => {
        const pidFile = path.join(SCRATCH, 'side.pid');
        const started = Date.now();
        const result = bash(
            `${BESIDE}
            a() { sleep 60 & echo "$!" >"$1"; wait; }
            side_step "A" a "$1"
            step "B"; sleep 0.5; false`,
            { args: [pidFile] },
        );
        assert.equal(result.status, 1, result.out);
        assert.ok(Date.now() - started < 20_000, 'the run waited for the side step');
        // The signal is sent before the run exits and lands a moment after.
        const pid = Number(readFileSync(pidFile, 'utf8'));
        const gone = () => {
            try {
                process.kill(pid, 0);
                return false;
            } catch (error) {
                return error.code === 'ESRCH';
            }
        };
        for (let waited = 0; waited < 5_000 && !gone(); waited += 50) {
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
        }
        assert.ok(gone(), `process ${pid}, started by the side step, is still running`);
        assert.doesNotMatch(result.out, /FAILED beside/);
    });
});
