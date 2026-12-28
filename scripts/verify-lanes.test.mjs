import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { parse } from 'yaml';

import {
    CODEQL_LANGUAGES,
    codeqlLanguages,
    LANES,
    lanesFor,
    MIRRORED,
    matching,
    NOT_MIRRORED,
    notRunLine,
    readFilters,
    refine,
} from './verify-lanes.mjs';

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

for (const { pr, title, files, gates, ci, since } of cases) {
    test(`#${pr} gets the lanes CI ran for it (${title})`, () => {
        assert.deepEqual(lanesFor({ files, gates, config }), { ...ci, ...since?.ci });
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

test('a script inside a package runs code, where its tests run', () => {
    for (const file of [
        'packages/core/scripts/test-wasm.mjs',
        'packages/compiler/tsdown.config.mjs',
        'packages/ts-plugin/tests/pack.test.mjs',
    ]) {
        assert.equal(lanesFor({ files: [file], gates: NO_GATES, config }).code, true, file);
    }
});

test('the flags cargo builds the wasm with run code and rust', () => {
    const lanes = lanesFor({ files: ['.cargo/config.toml'], gates: NO_GATES, config });
    assert.equal(lanes.code, true);
    assert.equal(lanes.rust, true);
    // The file is in no workspace package, so `turbo --affected` would start
    // the Test job and select no test in it.
    assert.equal(matching(['.cargo/config.toml'], config.filters.full_surface).length, 1);
});

test('a push to main starts the Rust job for the same paths as a pull request', () => {
    const { on } = parse(readFileSync(path.join(ROOT, '.github/workflows/rust-check.yml'), 'utf8'));
    assert.deepEqual(on.push.paths, on.pull_request.paths);
});

test('a direct dependency in the lockfile runs the szv and Tailwind steps with code', () => {
    const lanes = lanesFor({
        files: ['pnpm-lock.yaml'],
        gates: { pkg_code: false, lock_code: true },
        config,
    });
    assert.deepEqual(lanes, { code: true, rust: false, runtime: false, szv: true, tw: true });
});

test('a workflow whose conditions the script tests run starts code, where they run', () => {
    for (const name of ['ci', 'security', 'detect-changes', 'rust-check', 'release']) {
        const file = `.github/workflows/${name}.yml`;
        assert.equal(lanesFor({ files: [file], gates: NO_GATES, config }).code, true, file);
    }
});

test('szv and tw sit inside code: a file that sets only them runs neither', () => {
    const lanes = lanesFor({
        files: ['.github/workflows/detect-changes.yml'],
        gates: NO_GATES,
        config: { ...config, filters: { ...config.filters, code_ts: [], code_rust: [] } },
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

const WORKFLOWS = path.join(ROOT, '.github/workflows');
const triggers = Object.fromEntries(
    readdirSync(WORKFLOWS).map(file => [
        file,
        parse(readFileSync(path.join(WORKFLOWS, file), 'utf8')).on.pull_request?.paths,
    ]),
);
const change = files => ({ files, filters: config.filters, triggers });

test('every pull-request job is either mirrored or named as not run', () => {
    const known = new Set([...MIRRORED, ...Object.keys(NOT_MIRRORED)]);
    const jobs = [];
    for (const file of readdirSync(WORKFLOWS)) {
        const workflow = parse(readFileSync(path.join(WORKFLOWS, file), 'utf8'));
        if (!Object.hasOwn(workflow.on, 'pull_request')) continue;
        for (const id of Object.keys(workflow.jobs)) jobs.push(`${file}/${id}`);
    }
    assert.deepEqual(
        jobs.filter(job => !known.has(job)),
        [],
        'a new pull-request job: give verify-like-ci a step and list it in MIRRORED, or name it in NOT_MIRRORED',
    );
    assert.deepEqual(
        [...known].filter(job => !jobs.includes(job)),
        [],
        'a listed job no workflow has',
    );
    assert.equal(
        known.size,
        MIRRORED.length + Object.keys(NOT_MIRRORED).length,
        'a job in both lists',
    );
});

test('the conditions of the jobs not run are ones the workflows have', () => {
    for (const [key, { when }] of Object.entries(NOT_MIRRORED)) {
        if (when?.filter)
            assert.ok(config.filters[when.filter]?.length > 0, `${key}: ${when.filter}`);
        if (when?.trigger) assert.ok(triggers[key.split('/')[0]]?.length > 0, `${key}: paths`);
    }
});

test('an engine source change names the mutation job first, with its command', () => {
    const line = notRunLine(change(['packages/core/src/transform/parser.rs']));
    assert.ok(line.startsWith('Mutation (changed lines): `pnpm mut:diff`; '), line);
    assert.match(line, /; Fuzzing; /);
});

test('a change outside the engine sources leaves the mutation job out', () => {
    for (const file of ['packages/core/tests/parity_corpus.rs', 'packages/cli/src/index.ts']) {
        assert.doesNotMatch(notRunLine(change([file])), /Mutation|Fuzzing/);
    }
    assert.match(
        notRunLine(change(['packages/cli/src/index.ts'])),
        /CLI on the other operating systems/,
    );
});

test('a job with its own trigger paths is named only for those paths', () => {
    assert.match(
        notRunLine(change(['playground/nextjs-16/next.config.ts'])),
        /Turbopack prod build: `bash scripts\/verify-turbopack-prod\.sh`/,
    );
    assert.doesNotMatch(notRunLine(change(['README.md'])), /Turbopack|Release bytes/);
    // Two jobs of one workflow share a name, and it is printed once.
    assert.equal(notRunLine(change(['turbo.json'])).split('Release bytes').length, 2);
});

test('the jobs every pull request runs are always named, commands first', () => {
    assert.equal(
        notRunLine(change(['README.md'])),
        'gitleaks: `pnpm security:secrets`; semgrep: `pnpm security:sast`; ' +
            'Commit Messages (the PR title too); npm audit; dependency review; cargo audit',
    );
});

test('a change that is not known names every job', () => {
    const line = notRunLine(null);
    for (const { name } of Object.values(NOT_MIRRORED)) assert.ok(line.includes(name), name);
});

test('every local command named is a script the repository has', () => {
    const { scripts } = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    for (const { run } of Object.values(NOT_MIRRORED)) {
        if (!run) continue;
        const pnpm = /^pnpm ([\w:-]+)$/.exec(run);
        if (pnpm) assert.ok(scripts[pnpm[1]], run);
        else
            assert.doesNotThrow(
                () => readFileSync(path.join(ROOT, run.replace(/^bash /, ''))),
                run,
            );
    }
});

test('CodeQL reads the languages the change has files of, and no other', () => {
    for (const [files, wanted] of [
        [['packages/core/src/lib.rs'], ['rust']],
        [['packages/core/Cargo.toml'], ['rust']],
        [['packages/cli/src/index.ts', 'apps/docs/src/Demo.tsx'], ['js']],
        [['eslint.config.js', '.github/scripts/detect-pkg-code-changes.mjs'], ['js']],
        [['.github/workflows/ci.yml'], ['actions']],
        [['.github/actions/setup-wasm/action.yml'], ['actions']],
        [
            ['.github/workflows/ci.yml', 'fuzz/a.rs', 'a.mts'],
            ['js', 'rust', 'actions'],
        ],
        [['README.md', 'pnpm-lock.yaml', '.github/dependabot.yml'], []],
        // What the scan itself is made of asks every language.
        [['scripts/codeql-local.sh'], ['js', 'rust', 'actions']],
        [['.mise.toml'], ['js', 'rust', 'actions']],
    ]) {
        assert.deepEqual(codeqlLanguages(files), wanted, files.join(' '));
    }
});

test('CodeQL reads every language when the change is not known or there is none', () => {
    assert.deepEqual(codeqlLanguages(null), CODEQL_LANGUAGES);
    assert.deepEqual(codeqlLanguages([]), CODEQL_LANGUAGES);
});

test('the Security workflow, the local script and the mirror have the same CodeQL languages', () => {
    const security = parse(readFileSync(path.join(WORKFLOWS, 'security.yml'), 'utf8'));
    const script = readFileSync(path.join(ROOT, 'scripts/codeql-local.sh'), 'utf8');
    const local = [...script.matchAll(/^\s+(\w+)\) echo "([\w-]+) (\w+)" ;;$/gm)];
    assert.deepEqual(
        local.map(([, name]) => name),
        CODEQL_LANGUAGES,
    );
    assert.deepEqual(
        security.jobs.codeql.strategy.matrix.language,
        local.map(([, , language]) => language),
    );
});

test('a push to main that changes a workflow starts the Security workflow, which reads it', () => {
    const { push } = parse(readFileSync(path.join(WORKFLOWS, 'security.yml'), 'utf8')).on;
    const workflows = readdirSync(WORKFLOWS).map(file => `.github/workflows/${file}`);
    assert.deepEqual(matching(workflows, push['paths-ignore']), []);
});
