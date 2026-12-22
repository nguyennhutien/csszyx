import { expect, type Page, test } from '@playwright/test';

/**
 * The page of a diagnostic id on the built docs site, under the site's own
 * Content-Security-Policy (`docs-site-server.mjs` reads `public/_headers`).
 *
 * Every `unknown-key` report prints `https://csszyx.com/e/unknown-key?q=<words>`.
 * The page asks Pagefind's module for those words, so the path of that module,
 * the shape of its results and the policy that lets it run are all outside
 * this repository's unit tests: only a browser on the built site sees them.
 */

const PAGE = '/e/unknown-key';

/**
 * What the browser reports while the page runs: thrown errors and blocked resources.
 *
 * @param page - The page, before it navigates.
 * @returns A list that fills as the page runs.
 */
function problemsOf(page: Page): string[] {
    const problems: string[] = [];
    page.on('pageerror', error => problems.push(`pageerror: ${error.message}`));
    page.on('console', message => {
        if (message.type() === 'error') problems.push(`console: ${message.text()}`);
    });
    return problems;
}

/**
 * A stand-in for Pagefind's module. It reads its results from a JSON address
 * beside it, so a case's data never becomes part of a script's text.
 */
const SEARCH_MODULE = `export const search = async () => {
    const results = await (await fetch('/pagefind/results.json')).json();
    return { results: results.map(data => ({ data: async () => data })) };
};`;

/**
 * Answers the page's `import('/pagefind/pagefind.js')` with a module whose
 * `search` returns these results, so a case can hold a result the real index
 * does not have.
 *
 * @param page - The page, before it navigates.
 * @param results - What each result's `data()` resolves to.
 */
async function withResults(page: Page, results: object[]): Promise<void> {
    await page.route('**/pagefind/pagefind.js', route =>
        route.fulfill({ contentType: 'text/javascript', body: SEARCH_MODULE }),
    );
    await page.route('**/pagefind/results.json', route => route.fulfill({ json: results }));
}

test.describe('docs site: the page of a diagnostic id', () => {
    test('lists the docs pages for the words in `?q=`', async ({ page, request }) => {
        const problems = problemsOf(page);
        // A missing index and a search that finds nothing both leave the list
        // empty, so the module is asked for first.
        expect((await request.get('/pagefind/pagefind.js')).status()).toBe(200);

        const response = await page.goto(`${PAGE}?q=transform%20gpu`);
        expect(response?.status()).toBe(200);

        const search = page.locator('#search');
        await expect(search.locator('p')).toHaveText('Docs pages for "transform gpu":');
        const links = await search
            .locator('li a')
            .evaluateAll(anchors => anchors.map(anchor => anchor.getAttribute('href')));
        expect(links).toContain('/docs/reference/transforms/');
        expect(problems).toEqual([]);
    });

    test('stays hidden and loads no Pagefind without `?q=`', async ({ page }) => {
        const problems = problemsOf(page);
        const asked: string[] = [];
        page.on('request', request => {
            if (request.url().includes('/pagefind/')) asked.push(request.url());
        });

        await page.goto(PAGE);
        await page.waitForLoadState('networkidle');

        await expect(page.locator('#search')).toBeHidden();
        expect(asked).toEqual([]);
        expect(problems).toEqual([]);
    });

    test('writes a query that holds markup as text', async ({ page }) => {
        const problems = problemsOf(page);
        const query = '<img src=x onerror="document.title=1">';

        await page.goto(`${PAGE}?q=${encodeURIComponent(query)}`);

        // Pagefind reads the words of the markup and may find pages for them;
        // either closing sentence carries the query whole, as text.
        const search = page.locator('#search');
        await expect(search.locator('p')).not.toHaveText(/^Searching/);
        expect([`Docs pages for "${query}":`, `No docs page has "${query}".`]).toContain(
            await search.locator('p').textContent(),
        );
        await expect(search.locator('img')).toHaveCount(0);
        expect(await page.title()).not.toBe('1');
        expect(problems).toEqual([]);
    });

    test('says so when the search module does not load', async ({ page }) => {
        await page.route('**/pagefind/pagefind.js', route => route.fulfill({ status: 404 }));

        await page.goto(`${PAGE}?q=transform`);

        await expect(page.locator('#search p')).toHaveText(
            'The docs search did not load. The search box of the docs takes the same words.',
        );
    });

    test('leaves out a result whose address is not a path of the site', async ({ page }) => {
        await withResults(page, [
            { url: 'javascript:document.title=1', meta: { title: 'script' }, excerpt: 'a' },
            { url: '//example.com/', meta: { title: 'other host' }, excerpt: 'b' },
            { url: 'https://example.com/', meta: { title: 'absolute' }, excerpt: 'c' },
            // A URL parser reads `\\` as `/` and drops a tab, so both name a host.
            { url: '/\\example.com/', meta: { title: 'backslash' }, excerpt: 'e' },
            { url: '/\t/example.com/', meta: { title: 'tab' }, excerpt: 'f' },
            { url: '/docs/reference/transforms/', meta: { title: 'Transforms' }, excerpt: 'd' },
        ]);

        await page.goto(`${PAGE}?q=transform`);

        const items = page.locator('#search li');
        await expect(items).toHaveText(['Transforms: d']);
        await expect(items.locator('a')).toHaveAttribute('href', '/docs/reference/transforms/');
    });

    test('says no page when every result is left out', async ({ page }) => {
        await withResults(page, [
            { url: 'https://example.com/', meta: { title: 'x' }, excerpt: 'a' },
        ]);

        await page.goto(`${PAGE}?q=transform`);

        await expect(page.locator('#search p')).toHaveText('No docs page has "transform".');
    });

    test('names a result with no title by its address', async ({ page }) => {
        await withResults(page, [{ url: '/docs/untitled/', meta: {}, excerpt: 'text' }]);

        await page.goto(`${PAGE}?q=transform`);

        await expect(page.locator('#search li')).toHaveText(['/docs/untitled/: text']);
    });

    test('writes an excerpt that holds markup as text', async ({ page }) => {
        await withResults(page, [
            {
                url: '/docs/x/',
                meta: { title: 'X' },
                excerpt: 'a <mark>transform</mark> <img src=x onerror="document.title=1">',
            },
        ]);

        await page.goto(`${PAGE}?q=transform`);

        const item = page.locator('#search li');
        await expect(item).toHaveText(['X: a transform ']);
        await expect(item.locator('img, mark')).toHaveCount(0);
        expect(await page.title()).not.toBe('1');
    });
});
