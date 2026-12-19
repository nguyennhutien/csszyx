import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { LANES, lanesFor, matching, readFilters, refine } from './verify-lanes.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const config = readFilters(
    readFileSync(path.join(ROOT, '.github/workflows/detect-changes.yml'), 'utf8'),
    readFileSync(path.join(ROOT, '.github/workflows/rust-check.yml'), 'utf8'),
);
const { cases } = JSON.parse(
    readFileSync(path.join(ROOT, 'scripts/verify-lanes-prs.json'), 'utf8'),
);
const NO_GATES = { pkg_code: false, lock_code: false };

test('the filters are read from the workflows, not copied', () => {
    for (const name of ['code_ts', 'code_rust', 'runtime_critical', 'szv_types', 'tw_versions']) {
        assert.ok(config.filters[name]?.length > 0, `detect-changes.yml defines ${name}`);
    }
    assert.ok(
        config.rustPaths.includes('packages/core/**'),
        'rust-check.yml triggers on the engine',
    );
});

test('the fixture holds every kind of change the lanes tell apart', () => {
    for (const lane of LANES) {
        assert.ok(
            cases.some(c => c.ci[lane]),
            `a case where CI ran ${lane}`,
        );
        assert.ok(
            cases.some(c => !c.ci[lane]),
            `a case where CI skipped ${lane}`,
        );
    }
});

for (const { pr, title, files, gates, ci } of cases) {
    test(`#${pr} gets the lanes CI ran for it (${title})`, () => {
        assert.deepEqual(lanesFor({ files, gates, config }), ci);
    });
}

test('paths match the way paths-filter matches: dotfiles included, case kept', () => {
    assert.deepEqual(matching(['.github/actions/setup-wasm/action.yml'], ['.github/actions/**']), [
        '.github/actions/setup-wasm/action.yml',
    ]);
    assert.deepEqual(matching(['packages/core/.cargo/config.toml'], ['packages/core/**']), [
        'packages/core/.cargo/config.toml',
    ]);
    assert.deepEqual(matching(['Packages/core/src/a.rs'], ['packages/core/**']), []);
    assert.deepEqual(matching(['README.md'], ['**/package.json']), []);
});

test('a markdown file never sets the runtime lane, a package.json only when its change is code', () => {
    assert.equal(refine(['packages/runtime/README.md'], true), false);
    assert.equal(refine(['packages/runtime/package.json'], false), false);
    assert.equal(refine(['packages/runtime/package.json'], true), true);
    assert.equal(refine(['packages/runtime/src/index.ts'], false), true);
    assert.equal(refine([], true), false);
});

test('one TypeScript package runs code and runtime, and leaves Rust alone', () => {
    const lanes = lanesFor({ files: ['packages/runtime/src/index.ts'], gates: NO_GATES, config });
    assert.deepEqual(lanes, { code: true, rust: false, runtime: true, szv: false, tw: false });
});

test('a Rust source change runs code, rust, runtime and the Tailwind matrix', () => {
    const lanes = lanesFor({
        files: ['packages/core/src/transform/engine.rs'],
        gates: NO_GATES,
        config,
    });
    assert.deepEqual(lanes, { code: true, rust: true, runtime: true, szv: false, tw: true });
});

test('a direct dependency in the lockfile runs the szv and Tailwind steps with code', () => {
    const lanes = lanesFor({
        files: ['pnpm-lock.yaml'],
        gates: { pkg_code: false, lock_code: true },
        config,
    });
    assert.deepEqual(lanes, { code: true, rust: false, runtime: false, szv: true, tw: true });
});

test('szv and tw sit inside code: a workflow that sets only them runs neither', () => {
    const lanes = lanesFor({
        files: ['.github/workflows/detect-changes.yml'],
        gates: NO_GATES,
        config,
    });
    assert.equal(lanes.code, false);
    assert.equal(lanes.szv, false);
    assert.equal(lanes.tw, false);
});

test('a filter the workflow no longer has stops the decision, so every lane runs', () => {
    for (const name of ['code_ts', 'code_rust', 'runtime_critical', 'szv_types', 'tw_versions']) {
        const { [name]: _gone, ...filters } = config.filters;
        assert.throws(
            () =>
                lanesFor({
                    files: ['packages/runtime/src/index.ts'],
                    gates: NO_GATES,
                    config: { ...config, filters },
                }),
            new RegExp(`no \`${name}\` filter`),
        );
    }
});
