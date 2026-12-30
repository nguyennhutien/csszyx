/**
 * The pages the docs example tests compile are in the `code_ts` filter, so an
 * edit to one alone runs those tests, and in the inputs turbo keys them by, so
 * it does not replay an older result. The Validate Config job runs this on
 * every pull request, with no install: a page outside the filter would skip the
 * job that has the tests.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

/**
 * A file of the repository.
 *
 * @param {string} file - Its path from the root.
 * @returns {string} Its text.
 */
const read = file => readFileSync(path.join(ROOT, file), 'utf8');

/** The globs of `DOC_PAGES`, the pages both example tests read. */
const [, list = ''] =
    read('packages/compiler/tests/helpers/docs-blocks.ts').match(/globSync\(\s*\[([^\]]*)\]/) ?? [];
const PAGES = [...list.matchAll(/'([^']+)'/g)].map(match => match[1]);

/**
 * The entries of one filter in detect-changes.yml.
 *
 * @param {string} workflow - The workflow's text.
 * @param {string} name - The filter.
 * @returns {string[]} Its paths and globs.
 */
function filterEntries(workflow, name) {
    const [, body = ''] = workflow.split(`\n            ${name}:\n`);
    const [own] = body.split(/\n {12}\S/);
    return [...own.matchAll(/^ {14}- '([^']+)'$/gm)].map(match => match[1]);
}

test('the globs of the example pages are read', () => {
    assert.ok(PAGES.includes('apps/docs/src/content/docs/**/*.mdx'));
    assert.ok(PAGES.includes('README.md'));
});

test('every page the example tests compile is in the code_ts filter', () => {
    const listed = filterEntries(read('.github/workflows/detect-changes.yml'), 'code_ts');
    const covered = glob =>
        listed.includes(glob) ||
        // `docs/specs/snippets/**` lists the snippets as a whole.
        listed.some(entry => entry.endsWith('/**') && glob.startsWith(entry.slice(0, -2)));
    assert.deepEqual(
        PAGES.filter(glob => !covered(glob)),
        [],
        'add these globs to `code_ts` in .github/workflows/detect-changes.yml',
    );
});

test('every page the example tests compile is an input of the compiler tests', () => {
    const [, task = ''] = read('turbo.json').split('"@csszyx/compiler#test": {');
    const [inputs] = task.split('\n    }');
    assert.deepEqual(
        PAGES.filter(glob => !inputs.includes(`"$TURBO_ROOT$/${glob}"`)),
        [],
        'add these globs to the inputs of `@csszyx/compiler#test` in turbo.json',
    );
});
