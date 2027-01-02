#!/usr/bin/env node
// Every package a test suite loads from `dist` is built before that suite runs.
//
// A workspace package resolves through its symlink to `exports`, which point
// at `dist`, and pnpm links every workspace package into the root
// `node_modules` as well. So a suite that loads a package its own package
// does not declare still finds it, as long as some earlier build left a
// `dist` behind. On a clean runner nothing did, and the suite fails there and
// nowhere else (PR #28: a missing `@csszyx/types` edge). `turbo run test`
// catches it by running each suite with only what its task depends on built;
// this gate reads the same thing from turbo's task graph without running a
// suite, so verify-like-ci can run the vitest suites once, under coverage.
//
// The same single run starts every suite in the repository root, where turbo
// starts each in its package. So a test module that reads by a relative path
// or by `process.cwd()` reads a different place in each run, and can pass
// here and fail in CI. That is the second check below (`cwdUsesOf`).
//
// An edge is there when `<pkg>#build` is reachable from `<suite pkg>#test` in
// `turbo run test --dry=json`: a declared dependency (`^build`), a task edge
// written in turbo.json, or the package's own `build`. What counts as loading:
// a static or dynamic `import`, `export … from`, `require()` and
// `require.resolve()` of a literal, read from the syntax tree, so a specifier
// inside a fixture string is not a load; and a string literal that climbs
// into another package's `dist` (`'../../compiler/dist/index.d.mts'`).
// Type-only imports load nothing at run time and are not counted.
//
// Cost: one parse and one walk per file, linear in the bytes of every
// `src/` and `tests/` file (n ≈ 7 MB, under 10 s); the graph closure is
// linear in the task edges.
//
// `--outside-root-vitest` prints the test tasks the root vitest run does not
// reach, as turbo filters, for verify-like-ci to run through turbo.
//
// Usage: node scripts/check-test-build-edges.mjs
//        node scripts/check-test-build-edges.mjs --outside-root-vitest

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

import { packageOf } from './check-package-deps.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

/** Directories of a package whose files a test run loads. */
const READ_DIRS = ['src', 'tests', 'test'];

/** Directories under those that are output or installed, never source. */
const SKIP_DIRS = new Set(['node_modules', 'dist', 'coverage', '.turbo', 'target']);

/**
 * Loads a suite makes that need no turbo edge, keyed by suite package, then by
 * the package it loads, with the reason.
 *
 * @type {Record<string, Record<string, string>>}
 */
export const EXPECTED_WITHOUT_EDGE = {};

/**
 * Test modules that call `process.cwd()` for a value, not a place to read
 * from: the same directory goes to both sides of the comparison, or the code
 * under test takes it as its default and the test checks that default.
 */
export const EXPECTED_CWD = {
    'packages/cli/tests/check-dead-classes.test.ts':
        'a temp root spelled relative to the cwd, which the command resolves against the same cwd',
    'packages/cli/tests/migrate-oracle.test.ts':
        'a temp root spelled relative to the cwd, which the command resolves against the same cwd',
    'packages/cli/tests/tailwind-availability.test.ts':
        'the bare lookup and the loader built for the cwd start from the same directory',
    'packages/csszyx/tests/browser-bundle.test.ts':
        'tries the bundle under both run directories; jsdom leaves no file URL to anchor on',
    'packages/unplugin/tests/fixtures/next-lock-worker.ts':
        'a child process whose cwd the parent test sets; it records that cwd as the lock root',
    'packages/unplugin/tests/next-lock-process.test.ts': 'hands its own cwd to the child it spawns',
    'packages/unplugin/tests/next-safelist-lock-failures.test.ts':
        'the lock records the cwd as its default root, which the test checks',
    'packages/unplugin/tests/source-edge-cases.test.ts':
        'the cwd is the default root of the code under test, and only paths are compared',
    'packages/unplugin/tests/webpack-persistent-cache.test.ts':
        'the fake compiler context is a value; the test reads the cache option back',
};

/**
 * The package directory a string literal climbs into for its `dist`, or
 * `null`. Only a path that leaves the current package (`../`) or names one
 * from the root (`packages/<dir>/dist`) counts: a suite's own `'dist'` is
 * usually a scratch directory it made.
 *
 * @param {string} text - The literal's value.
 * @returns {string | null} The directory under `packages/`.
 */
export function distDirOf(text) {
    const match = /^(?:(?:\.\.\/)+(?:packages\/)?|packages\/)([a-z0-9-]+)\/dist(?:\/|$)/.exec(text);
    return match ? match[1] : null;
}

/**
 * The string a call's first argument is, when it is a literal.
 *
 * @param {ts.CallExpression} call - The call.
 * @returns {string | null} The literal's value.
 */
function literalArgument(call) {
    const [first] = call.arguments;
    return first && ts.isStringLiteralLike(first) ? first.text : null;
}

/** Vitest calls whose first argument names a module the run loads. */
const VI_LOADS = new Set(['mock', 'doMock', 'importActual', 'importMock']);

/**
 * Whether an expression is a call to `createRequire(…)`.
 *
 * @param {ts.Expression} node - The expression.
 * @returns {boolean} Whether it is one.
 */
function isCreateRequire(node) {
    return (
        ts.isCallExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === 'createRequire'
    );
}

/**
 * Whether an expression is a `require` function: `require`, `createRequire(…)`,
 * or a name bound to `createRequire(…)`.
 *
 * @param {ts.Expression} node - The expression.
 * @param {ReadonlySet<string>} requires - Names bound to `createRequire(…)`.
 * @returns {boolean} Whether it is one.
 */
function isRequire(node, requires) {
    if (ts.isIdentifier(node)) return node.text === 'require' || requires.has(node.text);
    return isCreateRequire(node);
}

/**
 * Whether a call loads the module its first argument names: `import('x')`,
 * `require('x')` and `require.resolve('x')` (through `createRequire` too),
 * `import.meta.resolve('x')`, and `vi.mock` / `vi.doMock` / `vi.importActual`
 * / `vi.importMock`.
 *
 * @param {ts.CallExpression} call - The call.
 * @param {ReadonlySet<string>} requires - Names bound to `createRequire(…)`.
 * @returns {boolean} Whether it is a load.
 */
function isLoadCall(call, requires) {
    const callee = call.expression;
    if (callee.kind === ts.SyntaxKind.ImportKeyword) return true;
    if (isRequire(callee, requires)) return true;
    if (!ts.isPropertyAccessExpression(callee)) return false;
    const method = callee.name.text;
    const target = callee.expression;
    if (method === 'resolve') return isRequire(target, requires) || ts.isMetaProperty(target);
    return ts.isIdentifier(target) && target.text === 'vi' && VI_LOADS.has(method);
}

/**
 * The relative path a `join` / `resolve` call spells with its literal
 * arguments, the leading non-literal ones (`__dirname`, a root) dropped:
 * `path.join(here, '..', '..', 'compiler', 'dist')` spells
 * `../../compiler/dist`.
 *
 * @param {ts.CallExpression} call - The call.
 * @returns {string | null} The path, or `null` for any other call.
 */
function joinedPath(call) {
    const callee = call.expression;
    const name = ts.isIdentifier(callee)
        ? callee.text
        : ts.isPropertyAccessExpression(callee)
          ? callee.name.text
          : '';
    if (name !== 'join' && name !== 'resolve') return null;
    const parts = [];
    for (const argument of call.arguments) {
        if (ts.isStringLiteralLike(argument)) parts.push(argument.text);
        else if (parts.length > 0) break;
    }
    return parts.length > 1 ? parts.join('/') : null;
}

/**
 * Names a module binds to `createRequire(…)`.
 *
 * @param {ts.SourceFile} file - The module.
 * @returns {Set<string>} The names.
 */
function createRequireNames(file) {
    const names = new Set();
    const visit = node => {
        if (
            ts.isVariableDeclaration(node) &&
            ts.isIdentifier(node.name) &&
            node.initializer &&
            isCreateRequire(node.initializer)
        ) {
            names.add(node.name.text);
        }
        ts.forEachChild(node, visit);
    };
    visit(file);
    return names;
}

/**
 * What one module loads at run time: bare package names, and the package
 * directories whose `dist` it reads by a relative path.
 *
 * @param {string} source - Module text.
 * @param {string} fileName - Its name; the extension picks the parser.
 * @returns {{ packages: Set<string>, distDirs: Set<string> }} What it reaches.
 */
export function reachesOf(source, fileName) {
    const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, false);
    const requires = createRequireNames(file);
    const packages = new Set();
    const distDirs = new Set();
    const addSpecifier = specifier => {
        const name = packageOf(specifier);
        if (name) packages.add(name);
    };
    const addDist = text => {
        const dir = distDirOf(text);
        if (dir) distDirs.add(dir);
    };
    const visit = node => {
        if (ts.isImportDeclaration(node)) {
            if (!node.importClause?.isTypeOnly) addSpecifier(node.moduleSpecifier.text);
        } else if (ts.isExportDeclaration(node)) {
            if (node.moduleSpecifier && !node.isTypeOnly) addSpecifier(node.moduleSpecifier.text);
        } else if (ts.isImportEqualsDeclaration(node)) {
            const reference = node.moduleReference;
            if (
                !node.isTypeOnly &&
                ts.isExternalModuleReference(reference) &&
                ts.isStringLiteralLike(reference.expression)
            ) {
                addSpecifier(reference.expression.text);
            }
        } else if (ts.isCallExpression(node)) {
            if (isLoadCall(node, requires)) {
                const specifier = literalArgument(node);
                if (specifier) addSpecifier(specifier);
            }
            const joined = joinedPath(node);
            if (joined) addDist(joined);
        } else if (ts.isStringLiteralLike(node)) {
            addDist(node.text);
        }
        ts.forEachChild(node, visit);
    };
    visit(file);
    return { packages, distDirs };
}

/**
 * Every task reachable from one task, itself excluded.
 *
 * @param {string} taskId - Where to start.
 * @param {ReadonlyMap<string, readonly string[]>} edges - Task → direct dependencies.
 * @returns {Set<string>} The reachable tasks.
 */
export function closureOf(taskId, edges) {
    const seen = new Set();
    const stack = [...(edges.get(taskId) ?? [])];
    while (stack.length > 0) {
        const next = stack.pop();
        if (seen.has(next)) continue;
        seen.add(next);
        stack.push(...(edges.get(next) ?? []));
    }
    return seen;
}

/**
 * One message per load a suite makes from a package that is not built before
 * it.
 *
 * @param {object} input - What to compare.
 * @param {ReadonlyMap<string, readonly string[]>} input.edges - Task → direct dependencies.
 * @param {ReadonlyMap<string, ReadonlyMap<string, readonly string[]>>} input.loads - Suite package → loaded workspace package → files.
 * @param {ReadonlySet<string>} input.built - Workspace packages that have a `build` script.
 * @param {Record<string, Record<string, string>>} [input.expected] - Loads that need no edge.
 * @returns {string[]} Messages; empty when every load has its edge, one when
 *   no suite was seen to load anything.
 */
export function missingEdges({ edges, loads, built, expected = EXPECTED_WITHOUT_EDGE }) {
    // A reader that sees nothing would pass every edge: read no load, prove nothing.
    if (![...loads.values()].some(reached => reached.size > 0)) {
        return [
            'read no load of a workspace package from any suite, so it cannot vouch for an edge; check READ_DIRS and the root vitest projects.',
        ];
    }
    const problems = [];
    for (const [suite, reached] of loads) {
        const before = closureOf(`${suite}#test`, edges);
        for (const [pkg, files] of reached) {
            if (!built.has(pkg) || before.has(`${pkg}#build`) || expected[suite]?.[pkg]) continue;
            problems.push(
                `${suite} tests load ${pkg} from dist, and nothing builds it before ${suite}#test ` +
                    `(${files.join(', ')}). Declare it, add "${pkg}#build" to the dependsOn of ` +
                    `${suite}#test in turbo.json, or name it in EXPECTED_WITHOUT_EDGE with the reason.`,
            );
        }
    }
    return problems;
}

/** `node:fs` calls whose first argument is a path the call reads or writes. */
const FS_CALLS = new Set([
    'access',
    'accessSync',
    'copyFileSync',
    'createReadStream',
    'existsSync',
    'lstatSync',
    'mkdir',
    'mkdirSync',
    'readFile',
    'readFileSync',
    'readdir',
    'readdirSync',
    'realpathSync',
    'rm',
    'rmSync',
    'stat',
    'statSync',
    'writeFile',
    'writeFileSync',
]);

/**
 * Whether an expression is `process.<name>(…)`.
 *
 * @param {ts.Node} node - The node.
 * @param {string} name - The method.
 * @returns {boolean} Whether it is that call.
 */
function isProcessCall(node, name) {
    return (
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        ts.isIdentifier(node.expression.expression) &&
        node.expression.expression.text === 'process' &&
        node.expression.name.text === name
    );
}

/**
 * Where a test module depends on the directory it runs from. The root vitest
 * run starts every suite in the repository root; a package's own run starts
 * it in the package. So a relative path handed to `fs`, or `process.cwd()`,
 * can name one file in one run and another file, or nothing, in the other.
 * A module that calls `process.chdir` sets its own directory and is left out.
 *
 * @param {string} source - Module text.
 * @param {string} fileName - Its name; the extension picks the parser.
 * @returns {{ line: number, text: string }[]} Each use, 1-based line first.
 */
export function cwdUsesOf(source, fileName) {
    const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true);
    const uses = [];
    let chdir = false;
    const add = node =>
        uses.push({
            line: file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1,
            text: node.getText(file).replace(/\s+/g, ' '),
        });
    const visit = node => {
        if (isProcessCall(node, 'chdir')) chdir = true;
        else if (isProcessCall(node, 'cwd')) add(node);
        else if (ts.isCallExpression(node)) {
            const callee = node.expression;
            const name = ts.isIdentifier(callee)
                ? callee.text
                : ts.isPropertyAccessExpression(callee)
                  ? callee.name.text
                  : '';
            const [first] = node.arguments;
            if (
                FS_CALLS.has(name) &&
                first &&
                ts.isStringLiteralLike(first) &&
                first.text !== '' &&
                !path.isAbsolute(first.text) &&
                !/^[a-z][a-z0-9+.-]*:/i.test(first.text)
            ) {
                add(node);
            }
        }
        ts.forEachChild(node, visit);
    };
    visit(file);
    return chdir ? [] : uses;
}

/**
 * One message per test module that depends on the directory it runs from,
 * and one per expected entry that no longer names such a module.
 *
 * @param {object} input - What to compare.
 * @param {ReadonlyMap<string, readonly { line: number, text: string }[]>} input.uses - Module, relative to the root → its uses.
 * @param {Record<string, string>} [input.expected] - Modules where the directory is a value, not a place read from, with why.
 * @returns {string[]} Messages; empty when no module depends on it.
 */
export function cwdProblems({ uses, expected = EXPECTED_CWD }) {
    const problems = [];
    for (const [file, found] of uses) {
        if (found.length === 0 || expected[file]) continue;
        const where = found.map(use => `${file}:${use.line} ${use.text}`).join('; ');
        problems.push(
            `${where}: the root vitest run starts in the repository root and the package's own run in the package, ` +
                'so this reads a different place in each. Anchor it on the module (`import.meta.dirname`), ' +
                'or name the file in EXPECTED_CWD with why the directory is a value here.',
        );
    }
    for (const file of Object.keys(expected)) {
        if (!(uses.get(file)?.length > 0))
            problems.push(
                `EXPECTED_CWD names ${file}, which no longer depends on the directory; remove the entry.`,
            );
    }
    return problems;
}

/**
 * Source files under one directory, output and installed trees left out.
 *
 * @param {string} dir - Absolute directory.
 * @returns {string[]} Absolute file paths.
 */
function sourceFiles(dir) {
    const files = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (SKIP_DIRS.has(entry.name)) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) files.push(...sourceFiles(full));
        else if (/\.[cm]?[jt]sx?$/.test(entry.name) && !entry.name.endsWith('.d.ts'))
            files.push(full);
    }
    return files;
}

/**
 * Every workspace package: those under `packages/`, `apps/` and `playground/`.
 *
 * @returns {{ dir: string, name: string, scripts: Record<string, string>, rootVitest: boolean }[]} One entry per package; `dir` is relative to the root.
 */
function workspacePackages() {
    return ['packages', 'apps', 'playground'].flatMap(parent =>
        readdirSync(path.join(ROOT, parent))
            .filter(dir => existsSync(path.join(ROOT, parent, dir, 'package.json')))
            .map(dir => {
                const full = path.join(ROOT, parent, dir);
                const manifest = JSON.parse(readFileSync(path.join(full, 'package.json'), 'utf8'));
                const scripts = manifest.scripts ?? {};
                return {
                    dir: `${parent}/${dir}`,
                    name: manifest.name,
                    scripts,
                    rootVitest: runsUnderRootVitest({
                        dir: `${parent}/${dir}`,
                        test: scripts.test,
                        hasConfig: readdirSync(full).some(file => /^vitest\.config\./.test(file)),
                    }),
                };
            }),
    );
}

/**
 * Whether the root `vitest run` (what `test:coverage` runs) reaches a
 * package's suites with the same command its own `test` script runs. The root
 * config's `projects` are `packages/*` with a `vitest.config`, `packages/e2e`
 * excepted.
 *
 * @param {object} pkg - The package.
 * @param {string} pkg.dir - Its directory, relative to the root.
 * @param {string | undefined} pkg.test - Its `test` script.
 * @param {boolean} pkg.hasConfig - Whether it has a `vitest.config.*`.
 * @returns {boolean} Whether the root run covers it.
 */
export function runsUnderRootVitest({ dir, test, hasConfig }) {
    return (
        /^packages\/[^/]+$/.test(dir) &&
        dir !== 'packages/e2e' &&
        hasConfig &&
        test === 'vitest run'
    );
}

/**
 * The workspace packages each suite package loads, read from its sources.
 *
 * @param {ReturnType<typeof workspacePackages>} packages - The workspace.
 * @returns {Map<string, Map<string, string[]>>} Suite package → loaded package → files.
 */
function workspaceLoads(packages) {
    const byName = new Map(packages.map(pkg => [pkg.name, pkg]));
    const byDir = new Map(packages.map(pkg => [path.basename(pkg.dir), pkg]));
    const loads = new Map();
    for (const pkg of packages.filter(candidate => candidate.rootVitest)) {
        const reached = new Map();
        const add = (name, file) => {
            if (!reached.has(name)) reached.set(name, []);
            reached.get(name).push(path.relative(ROOT, file));
        };
        for (const sub of READ_DIRS) {
            const dir = path.join(ROOT, pkg.dir, sub);
            if (!existsSync(dir)) continue;
            for (const file of sourceFiles(dir)) {
                const { packages: names, distDirs } = reachesOf(readFileSync(file, 'utf8'), file);
                for (const name of names) if (byName.has(name)) add(name, file);
                for (const dir of distDirs) if (byDir.has(dir)) add(byDir.get(dir).name, file);
            }
        }
        loads.set(pkg.name, reached);
    }
    return loads;
}

/**
 * Turbo's task graph for every test task but e2e's.
 *
 * @returns {Map<string, string[]>} Task → direct dependencies.
 */
function turboTestGraph() {
    const out = execFileSync(
        path.join(ROOT, 'node_modules', '.bin', 'turbo'),
        ['run', 'test', '--filter=!@csszyx/e2e', '--dry=json'],
        { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
    );
    return new Map(JSON.parse(out).tasks.map(task => [task.taskId, task.dependencies]));
}

/**
 * The test tasks the root vitest run does not reach, as turbo `--filter`
 * arguments: suites run by another command, or kept outside `packages/`.
 *
 * @param {ReturnType<typeof workspacePackages>} packages - The workspace.
 * @returns {string[]} One `--filter=<name>` per package.
 */
export function outsideRootVitestFilters(packages) {
    return packages
        .filter(pkg => pkg.scripts.test && !pkg.rootVitest && pkg.dir !== 'packages/e2e')
        .map(pkg => `--filter=${pkg.name}`);
}

/**
 * The test modules of every package the root vitest run reaches, each with
 * where it depends on the directory it runs from.
 *
 * @param {ReturnType<typeof workspacePackages>} packages - The workspace.
 * @returns {Map<string, { line: number, text: string }[]>} Module, relative to the root → its uses.
 */
function workspaceCwdUses(packages) {
    const uses = new Map();
    for (const pkg of packages.filter(candidate => candidate.rootVitest)) {
        for (const sub of READ_DIRS) {
            const dir = path.join(ROOT, pkg.dir, sub);
            if (!existsSync(dir)) continue;
            for (const file of sourceFiles(dir)) {
                const name = path.relative(ROOT, file);
                if (sub === 'src' && !/\.(test|spec)\.|__tests__/.test(name)) continue;
                uses.set(name, cwdUsesOf(readFileSync(file, 'utf8'), file));
            }
        }
    }
    return uses;
}

/* v8 ignore start -- CLI entry; the functions above are what the tests cover. */
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const packages = workspacePackages();
    if (process.argv.includes('--outside-root-vitest')) {
        console.log(outsideRootVitestFilters(packages).join(' '));
    } else {
        const problems = [
            ...missingEdges({
                edges: turboTestGraph(),
                loads: workspaceLoads(packages),
                built: new Set(packages.filter(pkg => pkg.scripts.build).map(pkg => pkg.name)),
            }),
            ...cwdProblems({ uses: workspaceCwdUses(packages) }),
        ];
        for (const problem of problems) console.error(`check-test-build-edges: ${problem}`);
        if (problems.length > 0) process.exit(1);
        console.log(
            'check-test-build-edges: every package a suite loads is built before it, and no suite reads by the directory it runs from.',
        );
    }
}
/* v8 ignore stop */
