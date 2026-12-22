// Serves the built docs site (`apps/docs/dist`) the way Cloudflare Pages does,
// for the `docs-site` Playwright project.
//
//   node docs-site-server.mjs <port>
//
// `astro preview` is not used: it does not read `public/_headers`, and the
// Content-Security-Policy in that file is what decides whether an inline
// script, a dynamic `import()` and Pagefind's WebAssembly run on the real
// site. Every response here carries the headers of the `/*` block of that
// file, read from the file, so the suite fails when the policy stops a page.
//
// Paths resolve as on Pages: `/e/unknown-key` is `e/unknown-key.html`, a
// directory is its `index.html`, and anything else is `404.html` with 404.

import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DOCS = fileURLToPath(new URL('../../apps/docs/', import.meta.url));
const ROOT = path.join(DOCS, 'dist');

const TYPES = {
    '.css': 'text/css; charset=utf-8',
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.json': 'application/json',
    '.svg': 'image/svg+xml',
    '.txt': 'text/plain; charset=utf-8',
    '.wasm': 'application/wasm',
    '.xml': 'application/xml',
};

/**
 * The headers `public/_headers` sets on every path.
 *
 * Only the `/*` block is read, the one block the file has. Pages adds the
 * headers of every block that matches a path, so a second block has to be
 * read here before a case can stand for a path it covers.
 *
 * @returns {Record<string, string>} Header name to value, from the `/*` block.
 */
function siteHeaders() {
    /** @type {Record<string, string>} */
    const headers = {};
    let inBlock = false;
    for (const line of readFileSync(path.join(DOCS, 'public/_headers'), 'utf8').split('\n')) {
        if (!line.startsWith(' ')) {
            inBlock = line.trim() === '/*';
        } else if (inBlock && line.includes(':')) {
            const at = line.indexOf(':');
            headers[line.slice(0, at).trim()] = line.slice(at + 1).trim();
        }
    }
    // Without the policy every page script would run, and each case would
    // pass for a site that is not the deployed one.
    if (!headers['Content-Security-Policy']) {
        throw new Error(
            'docs-site-server: `public/_headers` has no Content-Security-Policy under `/*`.',
        );
    }
    return headers;
}

/**
 * The file a request path names, or `null` when the site has none.
 *
 * @param {string} pathname - The decoded path of the request.
 * @returns {string | null} An absolute path inside the built site.
 */
function fileFor(pathname) {
    const wanted = path.join(ROOT, pathname);
    if (wanted !== ROOT && !wanted.startsWith(ROOT + path.sep)) return null;
    for (const candidate of [wanted, `${wanted}.html`, path.join(wanted, 'index.html')]) {
        if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
    }
    return null;
}

/**
 * The decoded path of a request.
 *
 * @param {string} url - The request's URL, as Node gives it.
 * @returns {string} The path, or one no file has when it does not decode.
 */
function pathOf(url) {
    try {
        return decodeURIComponent(new URL(url, 'http://localhost').pathname);
    } catch {
        return '/%';
    }
}

const port = Number(process.argv[2]);
if (!Number.isInteger(port) || !existsSync(path.join(ROOT, 'index.html'))) {
    console.error(
        'docs-site-server: pass a port, and build the docs first (`pnpm --filter @csszyx/docs build`).',
    );
    process.exit(1);
}

const headers = siteHeaders();
createServer((request, response) => {
    const found = fileFor(pathOf(request.url ?? '/'));
    const file = found ?? path.join(ROOT, '404.html');
    response.writeHead(found ? 200 : 404, {
        ...headers,
        'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream',
    });
    createReadStream(file).pipe(response);
}).listen(port, 'localhost', () => {
    console.log(`docs-site-server: ${ROOT} on http://localhost:${port}`);
});
