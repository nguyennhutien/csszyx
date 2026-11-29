#!/usr/bin/env node
/**
 * What `dynamic()` injects, read back by a real browser.
 *
 * The oracle sweep (`packages/tailwind-oracle/tests/dynamic-arbitrary-value.test.ts`)
 * proves a rule's text is Tailwind's; what a page does with several injected
 * rules is outside it. This bundles the generator and the injector, loads
 * them into a page holding Tailwind's built CSS, in each browser Playwright
 * can launch, and checks:
 *
 * - `inherit`: a parent's `translate-x-4` and a child's `translate-y-2`, both
 *   injected, leave the child moved down only, as Tailwind's `inherits: false`
 *   registration does;
 * - `cascade` (reported, not failed): an injected `p-4` beside a built
 *   `md:p-8` on a wide viewport. Injected rules are unlayered and Tailwind's
 *   are in `@layer utilities`, so the injected one wins at every width.
 *
 * A browser Playwright cannot launch here is reported as skipped.
 *
 * Usage: node --import tsx/esm scripts/check-dynamic-browser.mjs
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const repoRoot = path.resolve(import.meta.dirname, '..');
const requireFrom = createRequire(path.join(repoRoot, 'packages/e2e/package.json'));
const playwright = requireFrom('@playwright/test');
const esbuild = createRequire(path.join(repoRoot, 'packages/dynamic/package.json'))('esbuild');

/** The generator and the injector, bundled for a page, as `window.dyn`. */
async function bundle() {
    const result = await esbuild.build({
        stdin: {
            contents:
                "export { generateCSSRule, variantKey } from './src/css-generator.ts';\nexport { injectRule } from './src/injector.ts';",
            resolveDir: path.join(repoRoot, 'packages/dynamic'),
            loader: 'ts',
        },
        bundle: true,
        format: 'iife',
        globalName: 'dyn',
        platform: 'browser',
        define: { 'process.env.NODE_ENV': '"development"' },
        write: false,
        logLevel: 'silent',
    });
    return result.outputFiles[0].text;
}

/** Tailwind's CSS for the cascade case, theme variables included. */
async function builtCss() {
    const root = path.dirname(
        createRequire(path.join(repoRoot, 'package.json')).resolve('tailwindcss/package.json'),
    );
    const tw = await import(pathToFileURL(path.join(root, 'dist/lib.mjs')).href);
    const load = async (id, base) => {
        const file = id === 'tailwindcss' ? path.join(root, 'index.css') : path.resolve(base, id);
        return { path: file, base: path.dirname(file), content: readFileSync(file, 'utf8') };
    };
    const compiler = await tw.compile('@import "tailwindcss" theme(static);', {
        base: root,
        loadStylesheet: load,
    });
    return compiler.build(['md:p-8']);
}

const script = await bundle();
const css = await builtCss();
let failed = false;

for (const name of ['chromium', 'firefox', 'webkit']) {
    let browser;
    try {
        browser = await playwright[name].launch();
    } catch (error) {
        console.log(
            `  ${name}: skipped, cannot launch (${String(error).split('\n')[0].slice(0, 80)})`,
        );
        continue;
    }
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.setContent(
        `<!doctype html><style>${css}</style><div id="parent"><div id="child"></div></div><div id="box"></div>`,
    );
    await page.addScriptTag({ content: script });

    const inherit = await page.evaluate(() => {
        const { injectRule, generateCSSRule, variantKey } = window.dyn;
        for (const cls of ['translate-x-4', 'translate-y-2', 'p-4'])
            injectRule(cls, generateCSSRule(cls), variantKey(cls));
        document.getElementById('parent').className = 'translate-x-4';
        document.getElementById('child').className = 'translate-y-2';
        document.getElementById('box').className = 'p-4 md:p-8';
        return {
            child: getComputedStyle(document.getElementById('child')).translate,
            padding: getComputedStyle(document.getElementById('box')).paddingTop,
        };
    });
    const version = browser.version();
    await browser.close();

    const inheritOk = inherit.child === '0px 8px';
    failed ||= !inheritOk;
    console.log(
        `  ${name} ${version}: inherit ${inheritOk ? 'ok' : `FAIL (child translate ${inherit.child})`}, cascade: injected p-4 beside built md:p-8 at 1280px gives padding ${inherit.padding} (Tailwind alone: 32px)`,
    );
}
process.exit(failed ? 1 : 0);
