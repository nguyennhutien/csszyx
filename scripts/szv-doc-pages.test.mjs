/**
 * A page that prints or calls a `szv` factory is in the `code_ts` filter, so an edit to
 * it alone runs the suite that compiles its code. The Validate Config job runs
 * this on every pull request, with no install: a page that is not listed yet
 * would otherwise add its first factory without that suite.
 */
import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
/** The pages `packages/compiler/tests/szv-docs-examples.test.ts` reads. */
const PAGES = [
    'apps/docs/src/content/docs/**/*.mdx',
    'docs/api/*.md',
    'docs/specs/*.md',
    'docs/specs/snippets/*.md',
    'packages/*/README.md',
    'README.md',
];

/** A factory's config, or a call to a name the guides end with `Sz`. */
const READS_FACTORY = /= szv\(|(?<!\w)(?!(?:splitBoxSz|purifySz|useSz|withSz)\()\w*[a-z]Sz\(/;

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

test('every page that prints or calls a szv factory is in the code_ts filter', () => {
    const listed = filterEntries(
        readFileSync(path.join(ROOT, '.github/workflows/detect-changes.yml'), 'utf8'),
        'code_ts',
    );
    const pages = globSync(PAGES, { cwd: ROOT })
        .map(page => page.replaceAll(path.sep, '/'))
        .filter(page => READS_FACTORY.test(readFileSync(path.join(ROOT, page), 'utf8')))
        // `docs/specs/snippets/**` lists the snippets as a whole.
        .filter(page => !page.startsWith('docs/specs/snippets/'));
    assert.ok(pages.includes('apps/docs/src/content/docs/docs/szv.mdx'));
    assert.deepEqual(
        pages.filter(page => !listed.includes(page)),
        [],
        'add these pages to `code_ts` in .github/workflows/detect-changes.yml',
    );
});
