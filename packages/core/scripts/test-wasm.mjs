#!/usr/bin/env node
/**
 * Runs the crate's Rust tests on WebAssembly.
 *
 * One engine ships as two artifacts, and `cargo test` runs its tests on the
 * host only. Here the same tests are compiled for `wasm32-wasip1` with the
 * feature the wasm artifact is built with, and run under Node's WASI, so an
 * assertion that holds on one target and not on the other fails.
 *
 * It covers the target, not the shipped file: that one is built for
 * `wasm32-unknown-unknown` and called through its JavaScript glue, which the
 * parse corpus replay in `tests/wasm-parser-parity.test.ts` runs.
 *
 * Cargo starts this file again as the runner of each test binary.
 *
 * Usage: node scripts/test-wasm.mjs [cargo test arguments]
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WASI } from 'node:wasi';

export const TARGET = 'wasm32-wasip1';

/** Test binaries that must run at least one test for a full run to count. */
export const REQUIRED_BINARIES = ['csszyx_core', 'parity_corpus', 'parse_parity_corpus'];

/** The one directory a test can reach: some read the TypeScript sources. */
const REPOSITORY = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const RUN_BINARY = '--run-binary';
/** What a Rust test binary exits with when a test fails. */
const TEST_FAILURE = 101;

/**
 * Reads how many tests each binary passed from the output of a `cargo test`
 * run whose runner printed {@link binaryLine} before each binary.
 *
 * @param {string} output - What the run printed to stdout.
 * @returns {Map<string, number>} Passed tests by binary name.
 */
export function passedByBinary(output) {
    const passed = new Map();
    let binary = null;
    for (const line of output.split('\n')) {
        const started = /^\[test-wasm\] (\S+)$/.exec(line);
        if (started) {
            binary = started[1];
            passed.set(binary, 0);
        }
        const result = /^test result: ok\. (\d+) passed;/.exec(line);
        if (result && binary) {
            passed.set(binary, Number(result[1]));
            // The doc tests print a result of their own, with no line before it.
            binary = null;
        }
    }
    return passed;
}

/**
 * The line the runner prints before a binary runs: its name, without the hash
 * cargo adds to the file.
 *
 * @param {string} file - Path of the compiled test binary.
 * @returns {string} The line.
 */
export function binaryLine(file) {
    const name = file
        .split(/[\\/]/)
        .pop()
        .replace(/-[0-9a-f]{16}\.wasm$/, '');
    return `[test-wasm] ${name}`;
}

/**
 * The required binaries that passed no test. A run where cargo found nothing
 * to run exits 0, so its exit code alone cannot say the tests ran.
 *
 * @param {Map<string, number>} passed - Passed tests by binary name.
 * @returns {string[]} Names of the binaries that ran nothing.
 */
export function ranNothing(passed) {
    return REQUIRED_BINARIES.filter(name => !passed.get(name));
}

/**
 * Runs one test binary under WASI.
 *
 * @param {string} file - Path of the compiled test binary.
 * @param {string[]} args - Arguments for the test harness.
 * @returns {Promise<number>} The exit code.
 */
async function runBinary(file, args) {
    console.log(binaryLine(file));
    const wasi = new WASI({
        version: 'preview1',
        // A panic aborts before the harness prints what it captured, so the
        // message is only seen when nothing is captured.
        args: [file, '--nocapture', ...args],
        env: { RUST_BACKTRACE: '0' },
        preopens: { [REPOSITORY]: REPOSITORY },
        returnOnExit: true,
    });
    const module = await WebAssembly.compile(readFileSync(file));
    const instance = await WebAssembly.instantiate(module, wasi.getImportObject());
    try {
        return wasi.start(instance);
    } catch (error) {
        // A panic aborts on this target, so the first failing test ends the
        // binary here and the tests after it do not run.
        console.error(`${binaryLine(file)}: stopped at the first failing test: ${error.message}`);
        return TEST_FAILURE;
    }
}

/**
 * The `cargo` arguments of a run. The runner is a list, because cargo splits
 * a runner written as one string at every space, one in a path included.
 *
 * @param {string} script - The path of this file.
 * @param {string[]} args - Extra arguments for `cargo test`.
 * @returns {string[]} The arguments.
 */
export function cargoArguments(script, args) {
    const runner = [process.execPath, '--no-warnings', script, RUN_BINARY];
    return [
        '--config',
        `target.${TARGET}.runner=${JSON.stringify(runner)}`,
        'test',
        '--no-fail-fast',
        '--features',
        'native-engine',
        '--target',
        TARGET,
        ...args,
    ];
}

/**
 * Builds the tests for the target and runs every binary.
 *
 * @param {string[]} args - Extra arguments for `cargo test`.
 * @returns {number} The exit code.
 */
function runCargo(args) {
    const self = fileURLToPath(import.meta.url);
    const cargo = spawnSync('cargo', cargoArguments(self, args), {
        cwd: resolve(dirname(self), '..'),
        stdio: ['inherit', 'pipe', 'inherit'],
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
    });
    process.stdout.write(cargo.stdout ?? '');
    if (cargo.error) throw cargo.error;
    if (cargo.status !== 0) {
        console.error(
            `[test-wasm] Failed. If the target is missing: rustup target add ${TARGET}`,
        );
        return cargo.status ?? 1;
    }
    // Arguments may select tests, so only a full run has to reach them all.
    const missing = args.length === 0 ? ranNothing(passedByBinary(cargo.stdout)) : [];
    if (missing.length > 0) {
        console.error(`[test-wasm] No test ran in: ${missing.join(', ')}`);
        return 1;
    }
    return 0;
}

// `import.meta.url` has its symlinks resolved, and the argument does not.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const [mode, ...rest] = process.argv.slice(2);
    process.exitCode =
        mode === RUN_BINARY ? await runBinary(rest[0], rest.slice(1)) : runCargo(process.argv.slice(2));
}
