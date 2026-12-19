import assert from 'node:assert/strict';
import test from 'node:test';

import {
    closureOf,
    cwdProblems,
    cwdUsesOf,
    distDirOf,
    missingEdges,
    outsideRootVitestFilters,
    reachesOf,
    runsUnderRootVitest,
} from './check-test-build-edges.mjs';

/**
 * The package names one module loads.
 *
 * @param {string} source - Module text.
 * @returns {string[]} Sorted names.
 */
const packagesOf = source => [...reachesOf(source, 'x.test.ts').packages].sort();

test('every way a module loads a package by a literal counts', () => {
    assert.deepEqual(packagesOf("import { a } from '@csszyx/compiler/template';"), [
        '@csszyx/compiler',
    ]);
    assert.deepEqual(packagesOf("import 'csszyx';"), ['csszyx']);
    assert.deepEqual(packagesOf("export { a } from '@csszyx/runtime';"), ['@csszyx/runtime']);
    assert.deepEqual(packagesOf("const m = await import('@csszyx/runtime');"), ['@csszyx/runtime']);
    assert.deepEqual(packagesOf("const m = require('@csszyx/core');"), ['@csszyx/core']);
    assert.deepEqual(packagesOf("const p = require.resolve('@csszyx/cli/package.json');"), [
        '@csszyx/cli',
    ]);
    assert.deepEqual(packagesOf("import a, { type B } from 'csszyx';"), ['csszyx']);
});

test('a load through createRequire, import.meta.resolve, vi or import-equals counts', () => {
    assert.deepEqual(packagesOf("createRequire(import.meta.url)('@csszyx/core/parser-wasm');"), [
        '@csszyx/core',
    ]);
    assert.deepEqual(
        packagesOf(
            "const r = createRequire(import.meta.url); r('@csszyx/core'); r.resolve('csszyx');",
        ),
        ['@csszyx/core', 'csszyx'],
    );
    assert.deepEqual(packagesOf("const u = import.meta.resolve('@csszyx/runtime');"), [
        '@csszyx/runtime',
    ]);
    assert.deepEqual(packagesOf("vi.mock('@csszyx/compiler/migrate');"), ['@csszyx/compiler']);
    assert.deepEqual(packagesOf("vi.doMock('@csszyx/cli', () => ({}));"), ['@csszyx/cli']);
    assert.deepEqual(packagesOf("await vi.importActual('@csszyx/unplugin');"), [
        '@csszyx/unplugin',
    ]);
    assert.deepEqual(packagesOf("await vi.importMock('@csszyx/types');"), ['@csszyx/types']);
    assert.deepEqual(packagesOf("import x = require('@csszyx/compiler');"), ['@csszyx/compiler']);
    assert.deepEqual(
        packagesOf("const r = other(); r('csszyx'); vi.fn('csszyx'); x.resolve('csszyx');"),
        [],
    );
    assert.deepEqual(packagesOf("import type x = require('@csszyx/types');"), []);
});

test('a package named only in a string, a template, a comment or a type is not a load', () => {
    assert.deepEqual(packagesOf(`const code = "import { szcn } from 'csszyx';";`), []);
    assert.deepEqual(packagesOf("const code = `import(${'x'}) 'csszyx'; import('csszyx')`;"), []);
    assert.deepEqual(packagesOf("// import { sz } from 'csszyx';\nfoo();"), []);
    assert.deepEqual(packagesOf("/* require('csszyx') */ foo();"), []);
    assert.deepEqual(packagesOf("import type { A } from '@csszyx/types';"), []);
    assert.deepEqual(packagesOf("export type { A } from '@csszyx/types';"), []);
    assert.deepEqual(packagesOf("log('csszyx');"), []);
    assert.deepEqual(packagesOf('const m = await import(name);'), []);
    assert.deepEqual(packagesOf("import { a } from './local'; import fs from 'node:fs';"), []);
});

test('a path into another package’s dist counts; a suite’s own scratch dist does not', () => {
    assert.equal(distDirOf('../../compiler/dist/index.d.mts'), 'compiler');
    assert.equal(distDirOf('../../../packages/cli/dist'), 'cli');
    assert.equal(distDirOf('packages/runtime/dist/index.mjs'), 'runtime');
    assert.equal(distDirOf('dist'), null);
    assert.equal(distDirOf('../dist/index.mjs'), null);
    assert.equal(distDirOf('../../compiler/src/index.ts'), null);
    assert.equal(distDirOf('../../compiler/distant'), null);
    const { distDirs } = reachesOf(
        "const t = fileURLToPath(new URL('../../compiler/dist/index.d.mts', import.meta.url));",
        'x.test.ts',
    );
    assert.deepEqual([...distDirs], ['compiler']);
    const joined = path => [...reachesOf(path, 'x.test.ts').distDirs];
    assert.deepEqual(joined("path.join(here, '..', '..', 'compiler', 'dist', 'index.mjs');"), [
        'compiler',
    ]);
    assert.deepEqual(joined("resolve(root, 'packages', 'cli', 'dist');"), ['cli']);
    assert.deepEqual(joined("path.join(here, '..', 'dist');"), []);
    assert.deepEqual(joined("path.join(here, 'compiler', 'dist');"), []);
});

test('the closure follows every edge once, cycles included', () => {
    const edges = new Map([
        ['a#test', ['b#build']],
        ['b#build', ['c#build']],
        ['c#build', ['b#build']],
    ]);
    assert.deepEqual([...closureOf('a#test', edges)].sort(), ['b#build', 'c#build']);
    assert.deepEqual([...closureOf('missing#test', edges)], []);
});

test('a load is fine when its build is reached directly, transitively or by its own build', () => {
    const edges = new Map([
        ['a#test', ['b#build', 'a#build']],
        ['b#build', ['c#build']],
    ]);
    const loads = new Map([
        [
            'a',
            new Map([
                ['a', ['self.test.ts']],
                ['b', ['b.test.ts']],
                ['c', ['c.test.ts']],
            ]),
        ],
    ]);
    assert.deepEqual(
        missingEdges({ edges, loads, built: new Set(['a', 'b', 'c']), expected: {} }),
        [],
    );
});

test('a load with no build before the suite is reported with its files and the fixes', () => {
    const edges = new Map([['a#test', []]]);
    const loads = new Map([['a', new Map([['b', ['one.test.ts', 'two.test.ts']]])]]);
    const [problem, ...rest] = missingEdges({ edges, loads, built: new Set(['b']), expected: {} });
    assert.deepEqual(rest, []);
    assert.match(problem, /^a tests load b from dist, and nothing builds it before a#test/);
    assert.match(problem, /one\.test\.ts, two\.test\.ts/);
    assert.match(problem, /"b#build" to the dependsOn of a#test/);
});

test('a package with nothing to build, or a load named as expected, needs no edge', () => {
    const edges = new Map([['a#test', []]]);
    const loads = new Map([
        [
            'a',
            new Map([
                ['unbuilt', ['x.test.ts']],
                ['b', ['y.test.ts']],
            ]),
        ],
    ]);
    const expected = { a: { b: 'resolved through an alias to src' } };
    assert.deepEqual(missingEdges({ edges, loads, built: new Set(['b']), expected }), []);
});

test('a reader that saw no load at all is refused, not passed', () => {
    const edges = new Map([['a#test', []]]);
    for (const loads of [new Map(), new Map([['a', new Map()]])]) {
        const problems = missingEdges({ edges, loads, built: new Set(['b']), expected: {} });
        assert.equal(problems.length, 1);
        assert.match(problems[0], /^read no load of a workspace package/);
    }
});

test('the root vitest run covers packages/* with a config and a plain vitest script, e2e aside', () => {
    assert.equal(
        runsUnderRootVitest({ dir: 'packages/cli', test: 'vitest run', hasConfig: true }),
        true,
    );
    assert.equal(
        runsUnderRootVitest({ dir: 'packages/cli', test: 'vitest run', hasConfig: false }),
        false,
    );
    assert.equal(
        runsUnderRootVitest({ dir: 'packages/ts-plugin', test: 'node t.mjs', hasConfig: true }),
        false,
    );
    assert.equal(
        runsUnderRootVitest({ dir: 'packages/e2e', test: 'vitest run', hasConfig: true }),
        false,
    );
    assert.equal(
        runsUnderRootVitest({ dir: 'apps/docs', test: 'vitest run', hasConfig: true }),
        false,
    );
    assert.equal(
        runsUnderRootVitest({ dir: 'packages/a/b', test: 'vitest run', hasConfig: true }),
        false,
    );
    const packages = [
        { dir: 'packages/cli', name: '@x/cli', scripts: { test: 'vitest run' }, rootVitest: true },
        {
            dir: 'packages/ts-plugin',
            name: '@x/ts-plugin',
            scripts: { test: 'node t.mjs' },
            rootVitest: false,
        },
        {
            dir: 'packages/e2e',
            name: '@x/e2e',
            scripts: { test: 'playwright test' },
            rootVitest: false,
        },
        { dir: 'apps/docs', name: '@x/docs', scripts: { test: 'vitest run' }, rootVitest: false },
        { dir: 'playground/a', name: '@x/a', scripts: {}, rootVitest: false },
    ];
    assert.deepEqual(outsideRootVitestFilters(packages), [
        '--filter=@x/ts-plugin',
        '--filter=@x/docs',
    ]);
});

const usesOf = source => cwdUsesOf(source, 'x.test.ts').map(use => use.text);

test('a relative path handed to fs, or process.cwd(), depends on the run directory', () => {
    assert.deepEqual(usesOf("existsSync('packages/runtime/package.json');"), [
        "existsSync('packages/runtime/package.json')",
    ]);
    assert.deepEqual(usesOf("fs.readFileSync('tests/fixtures/a.css', 'utf8');"), [
        "fs.readFileSync('tests/fixtures/a.css', 'utf8')",
    ]);
    assert.deepEqual(usesOf('await readFile(`dist/index.mjs`);'), ['readFile(`dist/index.mjs`)']);
    assert.deepEqual(usesOf('compile(css, { base: process.cwd() });'), ['process.cwd()']);
    const [use] = cwdUsesOf('\n\nconst root = process.cwd();', 'x.test.ts');
    assert.equal(use.line, 3);
});

test('an absolute or anchored path, a URL, or a module that sets its own directory is not a use', () => {
    assert.deepEqual(
        usesOf("existsSync('/tmp/x'); readFileSync(new URL('./a', import.meta.url));"),
        [],
    );
    assert.deepEqual(usesOf("readFileSync(path.join(import.meta.dirname, 'a.css'));"), []);
    assert.deepEqual(usesOf("readFileSync('file:///x'); existsSync('');"), []);
    assert.deepEqual(usesOf("log('process.cwd()'); other.cwd(); vi.mock('a');"), []);
    assert.deepEqual(
        usesOf("const previous = process.cwd(); process.chdir(dir); existsSync('a');"),
        [],
    );
});

test('each module that depends on the directory is reported unless named as a value', () => {
    const uses = new Map([
        ['a.test.ts', [{ line: 4, text: 'process.cwd()' }]],
        ['b.test.ts', [{ line: 9, text: 'process.cwd()' }]],
        ['c.test.ts', []],
    ]);
    const problems = cwdProblems({
        uses,
        expected: { 'b.test.ts': 'a value', 'gone.test.ts': 'a value' },
    });
    assert.equal(problems.length, 2);
    assert.match(
        problems[0],
        /^a\.test\.ts:4 process\.cwd\(\): the root vitest run starts in the repository root/,
    );
    assert.match(problems[0], /import\.meta\.dirname/);
    assert.match(
        problems[1],
        /^EXPECTED_CWD names gone\.test\.ts, which no longer depends on the directory/,
    );
    assert.deepEqual(cwdProblems({ uses: new Map([['c.test.ts', []]]), expected: {} }), []);
});
