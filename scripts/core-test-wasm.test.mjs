import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
    binaryLine,
    cargoArguments,
    passedByBinary,
    REQUIRED_BINARIES,
    ranNothing,
    TARGET,
} from '../packages/core/scripts/test-wasm.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Output of a run in which each named binary passed `count` tests. */
const output = (names, count) =>
    names
        .map(
            name =>
                `${binaryLine(`/t/deps/${name}-0123456789abcdef.wasm`)}\n\nrunning ${count} tests\n` +
                `test result: ok. ${count} passed; 0 failed; 0 ignored; 0 measured\n`,
        )
        .join('\n');

test('a binary is named without its directory and hash', () => {
    assert.equal(
        binaryLine('/t/deps/parity_corpus-a4f253f7a6de1c9a.wasm'),
        '[test-wasm] parity_corpus',
    );
    assert.equal(
        binaryLine('C:\\t\\deps\\parity_corpus-a4f253f7a6de1c9a.wasm'),
        '[test-wasm] parity_corpus',
    );
});

test('a run that passed tests in every required binary counts', () => {
    const passed = passedByBinary(output(REQUIRED_BINARIES, 3));
    assert.deepEqual([...passed.values()], [3, 3, 3]);
    assert.deepEqual(ranNothing(passed), []);
});

test('a run that started nothing, or ran no test in one binary, does not count', () => {
    assert.deepEqual(ranNothing(passedByBinary('')), REQUIRED_BINARIES);
    assert.deepEqual(ranNothing(passedByBinary(output(REQUIRED_BINARIES, 0))), REQUIRED_BINARIES);
    const [first, ...rest] = REQUIRED_BINARIES;
    assert.deepEqual(ranNothing(passedByBinary(output(rest, 3))), [first]);
});

test('the doc tests do not add to the last binary', () => {
    const doc = 'running 9 tests\ntest result: ok. 9 passed; 0 failed; 0 ignored; 0 measured\n';
    const passed = passedByBinary(output(REQUIRED_BINARIES, 0) + doc);
    assert.deepEqual(ranNothing(passed), REQUIRED_BINARIES);
});

test('the runner keeps a path with a space in one piece', () => {
    const script = '/home/me/my code/test-wasm.mjs';
    const args = cargoArguments(script, ['--lib']);
    const runner = args[args.indexOf('--config') + 1];
    assert.deepEqual(JSON.parse(runner.slice(runner.indexOf('=') + 1)), [
        process.execPath,
        '--no-warnings',
        script,
        '--run-binary',
    ]);
    assert.equal(args.at(-1), '--lib');
});

test('the script does its work when it is started through a symlink', () => {
    const directory = mkdtempSync(join(tmpdir(), 'test-wasm-'));
    try {
        symlinkSync(join(ROOT, 'packages/core/scripts'), join(directory, 'scripts'));
        const missing = join(directory, 'none.wasm');
        const run = spawnSync(
            process.execPath,
            [join(directory, 'scripts/test-wasm.mjs'), '--run-binary', missing],
            { encoding: 'utf8' },
        );
        assert.notEqual(run.status, 0);
        assert.match(run.stderr, /none\.wasm/);
    } finally {
        rmSync(directory, { recursive: true });
    }
});

test('a test binary that stops on a panic fails', () => {
    // A module whose `_start` is one `unreachable`, which is how a panic ends.
    const trap = Buffer.from(
        '0061736d01000000010401600000030201000503010001' +
            '071302066d656d6f72790200065f73746172740000' +
            '0a05010300000b',
        'hex',
    );
    const directory = mkdtempSync(join(tmpdir(), 'test-wasm-'));
    try {
        const file = join(directory, 'trap.wasm');
        writeFileSync(file, trap);
        const run = spawnSync(
            process.execPath,
            [join(ROOT, 'packages/core/scripts/test-wasm.mjs'), '--run-binary', file],
            { encoding: 'utf8' },
        );
        assert.equal(run.status, 101);
        assert.match(run.stderr, /trap\.wasm: stopped at the first failing test/);
    } finally {
        rmSync(directory, { recursive: true });
    }
});

test('a cargo run that ends well without running a test fails', () => {
    const directory = mkdtempSync(join(tmpdir(), 'test-wasm-'));
    try {
        writeFileSync(join(directory, 'cargo'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
        const run = spawnSync(
            process.execPath,
            [join(ROOT, 'packages/core/scripts/test-wasm.mjs')],
            {
                encoding: 'utf8',
                env: { ...process.env, PATH: directory + delimiter + process.env.PATH },
            },
        );
        assert.equal(run.status, 1);
        assert.match(run.stderr, /No test ran in: csszyx_core/);
    } finally {
        rmSync(directory, { recursive: true });
    }
});

test('the tests are built with the same flags as the shipped wasm', () => {
    const config = readFileSync(join(ROOT, '.cargo/config.toml'), 'utf8');
    const flags = target => {
        const [section] = config.split(`[target.${target}]\n`)[1].split('\n[');
        return /^rustflags = (.+)$/m.exec(section)?.[1] ?? '';
    };
    assert.match(flags('wasm32-unknown-unknown'), /simd128/);
    assert.equal(flags(TARGET), flags('wasm32-unknown-unknown'));
});
