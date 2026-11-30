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
 * - `cascade`: an injected `p-4` beside a built `md:p-8` of the same call
 *   gives Tailwind's padding at 1280px and at 600px, through the scoped copy
 *   of `md:p-8` (TASK-13.72), and an element with only the built `md:p-8
 *   lg:p-12` keeps Tailwind's padding, so the copy reaches no other element;
 * - `important`: under `@import "tailwindcss" important`, an injected
 *   `md:p-[13px]` beside a built `p-4`, and an injected `p-[13px]` beside a
 *   built `md:p-8`, at 1280px and at 600px. A layered `!important` beats an
 *   unlayered one, so the injected rules go into the `utilities` layer the
 *   table names (TASK-13.94).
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
                "export { generateCSSRule, variantKey } from './src/css-generator.ts';\nexport { injectRule } from './src/injector.ts';\nexport { copyOutrankingBuilt } from './src/cascade.ts';\nexport { registerVariantTable } from './src/variants.ts';",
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

/**
 * Tailwind's CSS for the cascade cases, theme variables included.
 *
 * @param important - Whether the stylesheet imports Tailwind `important`.
 */
async function builtCss(important) {
    const root = path.dirname(
        createRequire(path.join(repoRoot, 'package.json')).resolve('tailwindcss/package.json'),
    );
    const tw = await import(pathToFileURL(path.join(root, 'dist/lib.mjs')).href);
    const load = async (id, base) => {
        const file = id === 'tailwindcss' ? path.join(root, 'index.css') : path.resolve(base, id);
        return { path: file, base: path.dirname(file), content: readFileSync(file, 'utf8') };
    };
    const compiler = await tw.compile(
        `@import "tailwindcss" ${important ? 'important ' : ''}theme(static);`,
        {
            base: root,
            loadStylesheet: load,
        },
    );
    return compiler.build(['md:p-8', 'lg:p-12', 'p-4']);
}

const script = await bundle();
const css = await builtCss(false);
const importantCss = await builtCss(true);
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
        `<!doctype html><style>${css}</style><div id="parent"><div id="child"></div></div><div id="box"></div><div id="other"></div>`,
    );
    await page.addScriptTag({ content: script });

    const read = () =>
        page.evaluate(() => ({
            child: getComputedStyle(document.getElementById('child')).translate,
            box: getComputedStyle(document.getElementById('box')).paddingTop,
            other: getComputedStyle(document.getElementById('other')).paddingTop,
        }));
    await page.evaluate(() => {
        const { injectRule, generateCSSRule, variantKey, copyOutrankingBuilt } = window.dyn;
        for (const cls of ['translate-x-4', 'translate-y-2', 'p-4'])
            injectRule(cls, generateCSSRule(cls), variantKey(cls));
        // What `dynamic({ p: 4, md: { p: 8 } })` does when the build has `md:p-8`.
        copyOutrankingBuilt(
            [{ className: 'p-4', rule: generateCSSRule('p-4') }],
            [['md:p-8', 'md:p-8']],
        );
        document.getElementById('parent').className = 'translate-x-4';
        document.getElementById('child').className = 'translate-y-2';
        document.getElementById('box').className = 'p-4 md:p-8';
        document.getElementById('other').className = 'md:p-8 lg:p-12';
    });
    const wide = await read();
    await page.setViewportSize({ width: 600, height: 800 });
    const narrow = await read();

    await page.setContent(
        `<!doctype html><style>${importantCss}</style><div id="box"></div><div id="base"></div>`,
    );
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.addScriptTag({ content: script });
    const readImportant = () =>
        page.evaluate(() => ({
            box: getComputedStyle(document.getElementById('box')).paddingTop,
            base: getComputedStyle(document.getElementById('base')).paddingTop,
        }));
    await page.evaluate(() => {
        const {
            injectRule,
            generateCSSRule,
            variantKey,
            copyOutrankingBuilt,
            registerVariantTable,
        } = window.dyn;
        // The table the build reads off `@import "tailwindcss" important`.
        registerVariantTable({
            f: 1,
            i: 1,
            p: '',
            l: 'utilities',
            s: { md: [0, '', '', '@media (width >= 48rem)'] },
            g: {},
        });
        for (const cls of ['md:p-[13px]', 'p-[13px]'])
            injectRule(cls, generateCSSRule(cls), variantKey(cls));
        copyOutrankingBuilt(
            [{ className: 'p-[13px]', rule: generateCSSRule('p-[13px]') }],
            [['md:p-8', 'md:p-8']],
        );
        document.getElementById('box').className = 'p-4 md:p-[13px]';
        document.getElementById('base').className = 'p-[13px] md:p-8';
    });
    const importantWide = await readImportant();
    await page.setViewportSize({ width: 600, height: 800 });
    const importantNarrow = await readImportant();
    const version = browser.version();
    await browser.close();

    const inheritOk = wide.child === '0px 8px';
    const cascade = [
        ['p-4 md:p-8 at 1280px', wide.box, '32px'],
        ['p-4 md:p-8 at 600px', narrow.box, '16px'],
        ['built md:p-8 lg:p-12 at 1280px', wide.other, '48px'],
    ].filter(([, got, want]) => got !== want);
    const important = [
        ['p-4 md:p-[13px] at 1280px', importantWide.box, '13px'],
        ['p-4 md:p-[13px] at 600px', importantNarrow.box, '16px'],
        ['p-[13px] md:p-8 at 1280px', importantWide.base, '32px'],
        ['p-[13px] md:p-8 at 600px', importantNarrow.base, '13px'],
    ].filter(([, got, want]) => got !== want);
    failed ||= !inheritOk || cascade.length > 0 || important.length > 0;
    const verdict = found =>
        found.length === 0
            ? 'ok'
            : `FAIL (${found.map(([what, got, want]) => `${what}: ${got}, Tailwind ${want}`).join('; ')})`;
    console.log(
        `  ${name} ${version}: inherit ${inheritOk ? 'ok' : `FAIL (child translate ${wide.child})`}, cascade ${verdict(cascade)}, important ${verdict(important)}`,
    );
}
process.exit(failed ? 1 : 0);
