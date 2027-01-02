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
 * - `line height`: an injected `leading-6` holds beside an injected `text-4xl`
 *   and a built `text-lg`, and a child with a size of its own takes that
 *   size's line height;
 * - `important`: under `@import "tailwindcss" important`, an injected
 *   `md:p-[13px]` beside a built `p-4`, and an injected `p-[13px]` beside a
 *   built `md:p-8`, at 1280px and at 600px. A layered `!important` beats an
 *   unlayered one, so the injected rules go into the `utilities` layer the
 *   table names (TASK-13.94);
 * - `prefix`: under `@import "tailwindcss" prefix(tw)`, an injected
 *   `tw:p-[13px]` beside a built `tw:md:p-8`, at 1280px and at 600px.
 *
 * The last two register the table the build reads off that same stylesheet
 * (`readVariantTable`, through the oracle), so a read that stopped writing
 * the layer or the prefix fails here, not only in the oracle tests
 * (TASK-13.98).
 *
 * A browser Playwright cannot launch here is reported as skipped.
 *
 * Usage: node --import tsx/esm scripts/check-dynamic-browser.mjs
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { createEmittedClassOracle } from '../packages/tailwind-oracle/src/emitted-class-oracle.ts';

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
 * @param source - The stylesheet, `theme(static)` added to its import.
 * @param classes - The built classes.
 */
async function builtCss(source, classes) {
    const root = path.dirname(
        createRequire(path.join(repoRoot, 'package.json')).resolve('tailwindcss/package.json'),
    );
    const tw = await import(pathToFileURL(path.join(root, 'dist/lib.mjs')).href);
    const load = async (id, base) => {
        const file = id === 'tailwindcss' ? path.join(root, 'index.css') : path.resolve(base, id);
        return { path: file, base: path.dirname(file), content: readFileSync(file, 'utf8') };
    };
    const compiler = await tw.compile(source.replace(';', ' theme(static);'), {
        base: root,
        loadStylesheet: load,
    });
    return compiler.build(classes);
}

/**
 * The table the build reads off a stylesheet.
 *
 * @param source - The stylesheet.
 */
async function readTable(source) {
    const oracle = await createEmittedClassOracle({
        resolveFrom: repoRoot,
        css: source,
        cssBase: repoRoot,
    });
    if (!oracle.ok) throw new Error(oracle.reason);
    const { table } = oracle.variantTable();
    if (table === null) throw new Error(`no variant table read off ${source}`);
    return table;
}

/**
 * Cases on a stylesheet of their own, with the table read off it: what is
 * injected, which built class is copied beside which runtime one, and the
 * padding each element must have at 1280px and at 600px.
 */
const TABLE_CASES = [
    {
        name: 'important',
        source: '@import "tailwindcss" important;',
        built: ['md:p-8', 'p-4'],
        inject: ['md:p-[13px]', 'p-[13px]'],
        copy: ['p-[13px]', 'md:p-8'],
        elements: [
            ['p-4 md:p-[13px]', '13px', '16px'],
            ['p-[13px] md:p-8', '32px', '13px'],
        ],
    },
    {
        name: 'prefix',
        source: '@import "tailwindcss" prefix(tw);',
        built: ['tw:md:p-8'],
        inject: ['tw:p-[13px]'],
        copy: ['tw:p-[13px]', 'tw:md:p-8'],
        elements: [['tw:p-[13px] tw:md:p-8', '32px', '13px']],
    },
];

for (const tableCase of TABLE_CASES) {
    tableCase.css = await builtCss(tableCase.source, tableCase.built);
    tableCase.table = await readTable(tableCase.source);
}

/**
 * Run one table case in a page.
 *
 * @param page - The page.
 * @param script - The bundle.
 * @param tableCase - The case.
 * @returns What differs from Tailwind, as [what, got, want].
 */
async function runTableCase(page, script, tableCase) {
    const { css, table, inject, copy, elements } = tableCase;
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.setContent(
        `<!doctype html><style>${css}</style>${elements.map(() => '<div></div>').join('')}`,
    );
    await page.addScriptTag({ content: script });
    await page.evaluate(
        ({ table, inject, copy, classes }) => {
            const {
                injectRule,
                generateCSSRule,
                variantKey,
                copyOutrankingBuilt,
                registerVariantTable,
            } = window.dyn;
            registerVariantTable(table);
            for (const cls of inject) injectRule(cls, generateCSSRule(cls), variantKey(cls));
            const [runtime, built] = copy;
            copyOutrankingBuilt(
                [{ className: runtime, rule: generateCSSRule(runtime) }],
                [[built, built]],
            );
            [...document.body.children].forEach((element, index) => {
                element.className = classes[index];
            });
        },
        { table, inject, copy, classes: elements.map(([classes]) => classes) },
    );
    const read = () =>
        page.evaluate(() =>
            [...document.body.children].map(element => getComputedStyle(element).paddingTop),
        );
    const wide = await read();
    await page.setViewportSize({ width: 600, height: 800 });
    const narrow = await read();
    return elements.flatMap(([classes, wantWide, wantNarrow], index) =>
        [
            [`${classes} at 1280px`, wide[index], wantWide],
            [`${classes} at 600px`, narrow[index], wantNarrow],
        ].filter(([, got, want]) => got !== want),
    );
}

const script = await bundle();
const css = await builtCss('@import "tailwindcss";', ['md:p-8', 'lg:p-12', 'p-4', 'text-lg']);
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
        `<!doctype html><style>${css}</style><div id="parent"><div id="child"></div></div><div id="box"></div><div id="other"></div><p class="leading-6 text-4xl"><b class="text-4xl"></b></p><p class="leading-6 text-lg"></p>`,
    );
    await page.addScriptTag({ content: script });

    const read = () =>
        page.evaluate(() => ({
            child: getComputedStyle(document.getElementById('child')).translate,
            box: getComputedStyle(document.getElementById('box')).paddingTop,
            other: getComputedStyle(document.getElementById('other')).paddingTop,
            lines: [...document.querySelectorAll('p, b')].map(
                element => getComputedStyle(element).lineHeight,
            ),
        }));
    await page.evaluate(() => {
        const { injectRule, generateCSSRule, variantKey, copyOutrankingBuilt } = window.dyn;
        for (const cls of ['translate-x-4', 'translate-y-2', 'p-4', 'leading-6', 'text-4xl'])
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

    const tables = [];
    for (const tableCase of TABLE_CASES) {
        tables.push([tableCase.name, await runTableCase(page, script, tableCase)]);
    }
    const version = browser.version();
    await browser.close();

    const inheritOk = wide.child === '0px 8px';
    const cascade = [
        ['p-4 md:p-8 at 1280px', wide.box, '32px'],
        ['p-4 md:p-8 at 600px', narrow.box, '16px'],
        ['built md:p-8 lg:p-12 at 1280px', wide.other, '48px'],
    ].filter(([, got, want]) => got !== want);
    const lineHeight = [
        ['leading-6 text-4xl', wide.lines[0], '24px'],
        ['text-4xl in leading-6', wide.lines[1], '40px'],
        ['leading-6 beside a built text-lg', wide.lines[2], '24px'],
    ].filter(([, got, want]) => got !== want);
    failed ||=
        !inheritOk ||
        cascade.length > 0 ||
        lineHeight.length > 0 ||
        tables.some(([, found]) => found.length > 0);
    const verdict = found =>
        found.length === 0
            ? 'ok'
            : `FAIL (${found.map(([what, got, want]) => `${what}: ${got}, Tailwind ${want}`).join('; ')})`;
    console.log(
        `  ${name} ${version}: inherit ${inheritOk ? 'ok' : `FAIL (child translate ${wide.child})`}, cascade ${verdict(cascade)}, line height ${verdict(lineHeight)}, ${tables.map(([what, found]) => `${what} ${verdict(found)}`).join(', ')}`,
    );
}
process.exit(failed ? 1 : 0);
