/**
 * turbo hashes `globalDependencies` before every run, and a glob that can
 * cross directories makes it walk the whole tree to do so — target/ and every
 * node_modules included. `**\/.env.*local` cost 110 s per invocation in the
 * devcontainer, where target/ holds 12 GB, and verify-like-ci invokes turbo
 * three times. The `.env` files an app reads sit at its root, so each glob is
 * anchored at the repository root or at a workspace package root.
 */
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { turboConfig } from './turbo-config.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Top-level directories that hold workspace packages one level down.
 *
 * @returns {string[]} Directory names such as `packages`.
 */
function workspaceParents() {
    return readdirSync(ROOT, { withFileTypes: true })
        .filter(
            entry =>
                entry.isDirectory() && entry.name !== 'node_modules' && !entry.name.startsWith('.'),
        )
        .map(entry => entry.name)
        .filter(name =>
            readdirSync(path.join(ROOT, name), { withFileTypes: true }).some(
                child =>
                    child.isDirectory() &&
                    existsSync(path.join(ROOT, name, child.name, 'package.json')),
            ),
        );
}

test('no global dependency glob crosses directories', () => {
    for (const glob of turboConfig().globalDependencies) {
        assert.ok(!glob.includes('**'), `${glob} makes turbo walk the whole tree before every run`);
    }
});

test('a .env file at the root of every workspace package is a global dependency', () => {
    const globs = turboConfig().globalDependencies;
    assert.ok(globs.includes('.env.*local'), 'the repository root');
    const parents = workspaceParents();
    assert.deepEqual(parents.toSorted(), ['apps', 'packages', 'playground']);
    for (const parent of parents) {
        assert.ok(globs.includes(`${parent}/*/.env.*local`), `${parent}/*/.env.*local`);
    }
});
