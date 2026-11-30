/**
 * @csszyx/dynamic — Runtime CSS injection with delta check.
 *
 * Converts sz objects to Tailwind class strings at runtime, injecting CSS
 * only for classes not already present in the pre-built stylesheet.
 *
 * Architecture:
 *   Layer 1 (manifest):  Lazy-fetched JSON of all classes in built CSS.
 *   Layer 2 (generator): Tailwind class → CSS rule using v4 CSS var patterns.
 *   Layer 3 (injector):  one CSSStyleSheet, each rule at its place in Tailwind's order.
 *
 * SSR-safe: on server, returns class names only — no CSSOM access.
 *
 * @example
 * // Framework-agnostic usage
 * import { dynamic, preloadManifest } from '@csszyx/dynamic';
 *
 * await preloadManifest('/csszyx-manifest.json'); // optional: eagerly load
 * const cls = dynamic({ p: 4, bg: 'blue-500' }); // → "p-4 bg-blue-500"
 */

// Import only the browser-safe (pure JS, no WASM) transform sub-path.
// The main '@csszyx/compiler' entry bundles @csszyx/core (WASM) which cannot
// run in browsers without a dedicated WASM loader.
import type { SzProps } from '@csszyx/compiler';
import type { ReadonlySzObject, SzObject } from '@csszyx/compiler/browser';
import { transform } from '@csszyx/compiler/browser';

import { copyOutrankingBuilt, type RuntimeRule } from './cascade.js';
import { generateCSSRule, variantKey } from './css-generator.js';
import { cleanup as injectorCleanup, injectRule, rewriteInjected } from './injector.js';
import {
    ensureManifest,
    lookupManifest,
    preloadManifest as manifestPreload,
    resetManifest,
} from './manifest.js';
import { isServer } from './ssr.js';
import {
    registerVariantTable as takeVariantTable,
    type VariantTable,
    variantTable,
} from './variants.js';

export type { ReadonlySzObject, SzObject } from '@csszyx/compiler/browser';
export type { Tier } from './css-generator.js';
export type { CSSManifest } from './manifest.js';
// Purify untrusted (e.g. JSON-driven) sz before runtime CSS injection.
export { type PurifySzOptions, purifySz } from './purify.js';
// Weigh the build-time manifest against what it actually spared this session.
export { type DynamicReport, dynamicReport } from './report.js';
export type { VariantTable } from './variants.js';

/**
 * Use the variant table the build read off the project's Tailwind (ADR
 * 0039). A table in any other format is ignored, and the one in use stays.
 * Rules already injected are written again from the new table: a dev server
 * runs the table module again when the project's Tailwind changes.
 *
 * @param next - The table.
 * @internal Called by the module the csszyx build plugin writes.
 */
export function registerVariantTable(next: VariantTable): void {
    if (takeVariantTable(next)) rewriteInjected();
}

/**
 * Transforms sz props at runtime and injects CSS only for classes not already
 * in the pre-built stylesheet. Lazy-loads manifest on first call.
 *
 * SSR-safe: on server, returns class names without CSSOM access.
 *
 * @param szProps - sz object (e.g. { p: 4, bg: 'blue-500', hover: { bg: 'blue-600' } }). Accepts both mutable and `as const` objects, and the `SzProps` an `szv()` factory returns.
 * @returns space-separated class string (e.g. "p-4 bg-blue-500 hover:bg-blue-600")
 *
 * @example
 * const cls = dynamic({ p: 4, bg: 'blue-500' });
 * // → "p-4 bg-blue-500" (injects CSS for classes not in built stylesheet)
 */
export function dynamic(szProps: SzObject | ReadonlySzObject | SzProps): string {
    const transformed = transform(szProps as SzObject).className;
    if (!transformed) {
        return '';
    }
    // Under a project prefix every class carries it first (`tw:hover:p-4`),
    // as the build writes the static ones.
    const { p } = variantTable();
    const className =
        p === ''
            ? transformed
            : transformed
                  .split(' ')
                  .filter(Boolean)
                  .map(c => `${p}:${c}`)
                  .join(' ');

    if (isServer) {
        // SSR: apply the mangle map if the Vite plugin exposed it via globalThis.
        // The plugin sets __csszyx_ssr_mangle_map in buildEnd(), which runs before
        // SSG rendering (Astro, Next.js) in the same Node.js process. Without this,
        // dynamic() returns unmangled names (e.g. "p-4") while built CSS only has
        // mangled selectors (e.g. ".q0"), so styles silently don't apply in SSR HTML.
        const ssrMangleMap = (globalThis as Record<string, unknown>).__csszyx_ssr_mangle_map as
            | Record<string, string>
            | undefined;
        if (ssrMangleMap) {
            return className
                .split(' ')
                .filter(Boolean)
                .map(c => ssrMangleMap[c] ?? c)
                .join(' ');
        }
        return className;
    }

    // Trigger manifest lazy-load (non-blocking — first render uses whatever is
    // loaded). It never rejects: a failed fetch settles as an empty manifest.
    void ensureManifest();

    const classes = className.split(' ').filter(Boolean);
    const outputClasses: string[] = [];
    const runtime: RuntimeRule[] = [];
    const built: Array<[string, string]> = [];

    for (const cls of classes) {
        const manifestResult = lookupManifest(cls);

        if (manifestResult !== null) {
            // Class is in built CSS. Use the resolved name (mangled in production).
            outputClasses.push(manifestResult);
            built.push([cls, manifestResult]);
        } else {
            // Class is not in built CSS — inject CSS rule.
            const rule = generateCSSRule(cls);
            injectRule(cls, rule, rule === '' ? [] : variantKey(cls));
            outputClasses.push(cls);
            if (rule !== '') runtime.push({ className: cls, rule });
        }
    }
    // A built class the build orders after a runtime one keeps its place.
    copyOutrankingBuilt(runtime, built);

    return outputClasses.join(' ');
}

/**
 * Eagerly preloads the CSS manifest.
 * Without this, the manifest is lazy-loaded on the first dynamic() call.
 * Call at app startup or on route enter for zero-latency first inject.
 *
 * @param url - manifest URL (default: '/csszyx-manifest.json')
 * @returns promise that resolves when the manifest has been fetched and cached
 * @example
 * await preloadManifest('/csszyx-manifest.json');
 */
export function preloadManifest(url?: string): Promise<void> {
    return manifestPreload(url);
}

/**
 * Releases all CSSStyleSheet tiers from adoptedStyleSheets, clears the
 * injected class cache, and resets the manifest reference.
 *
 * Call on route unmount when the dynamic-styled component tree is destroyed.
 * Next dynamic() call will re-fetch the manifest and re-init sheets.
 *
 * @example
 * useEffect(() => {
 *     return () => cleanup();
 * }, []);
 */
export function cleanup(): void {
    injectorCleanup();
    resetManifest();
}
