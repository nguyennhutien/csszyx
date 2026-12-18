import assert from 'node:assert/strict';
import test from 'node:test';

import {
    closureOf,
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
