/**
 * CSSOM injection, each rule at its place in Tailwind's order.
 *
 * WHY ORDERED:
 * Two rules that match one element at once resolve by order. If a linter
 * sorts object keys alphabetically (lg, md, sm), `sm:p-4` could be injected
 * after `lg:p-8`, and at a wide viewport the `sm` rule would win. So each rule
 * goes in at its class's place in Tailwind's variant order (`variantKey`),
 * whatever the order of the calls: `focus:` after `hover:`, `md:` after `sm:`,
 * with the ranks the build read off the project's own Tailwind (ADR 0039).
 *
 * CSS @layer collision note:
 * Tailwind v4 utilities are in `@layer utilities`. Rules injected via
 * CSSStyleSheet.insertRule() are unlayered — unlayered beats ALL layered
 * styles at equal specificity (CSS Cascade Level 5). So:
 * - Classes in manifest → delta check skips injection → no rule of ours
 * - A built class of the same call that Tailwind orders after an injected
 *   one gets a copy here, scoped to the element (`cascade.ts`, TASK-13.72)
 * - Any other built class on the element loses to an injected one
 * - Stale manifest → injected rule overrides built rule (same CSS value)
 * - Under an `important` import the order flips: a layered `!important`
 *   beats an unlayered one, so each rule goes into the layer the table
 *   names (`l`), where this sheet comes after the page's (TASK-13.94)
 */

import { DYNAMIC_INJECTION_GROWTH, DYNAMIC_RULE_INERT, szReport } from '@csszyx/compiler/report';

import { declaredProperties, generateCSSRule, variantKey } from './css-generator.js';
import { compareKeys } from './variants.js';

/**
 * Returns true if constructable stylesheets are available in the current environment.
 *
 * @returns true when CSSStyleSheet and adoptedStyleSheets are both supported
 */
function supportsConstructableSheets(): boolean {
    return (
        typeof document !== 'undefined' &&
        typeof CSSStyleSheet !== 'undefined' &&
        'adoptedStyleSheets' in document
    );
}

// ── Module state ──────────────────────────────────────────────────────────────

/** The sheet every rule goes in: adopted, or a `<style>` element's. */
let sheet: CSSStyleSheet | null = null;

/** The adopted sheet, to take back out on cleanup. */
let adopted: CSSStyleSheet | null = null;

/** StyleElement fallback for environments without constructable stylesheets. */
let fallbackStyle: HTMLStyleElement | null = null;

/** Each rule's cascade key, index for index with the sheet's rules. */
const keys: Array<readonly number[]> = [];

/** Set of all class names injected this session (prevents double inject). */
const injected = new Set<string>();

/**
 * Dev-only growth nudge. Injected rules are never removed within a session, so
 * an app feeding continuously varying values (`w-[${x}px]` per animation frame
 * or drag tick) grows the CSSOM without bound — style recalc slows down and
 * memory climbs, with no error anywhere. Crossing this many UNIQUE classes in
 * one session almost always means unbounded dynamic values; warn once so the
 * developer moves the varying value into a CSS variable instead.
 */
const INJECTED_GROWTH_WARN_THRESHOLD = 5000;
let warnedInjectedGrowth = false;

// ── Sheet initialisation ──────────────────────────────────────────────────────

/**
 * The sheet rules go in, made on first use: one adopted sheet after the
 * page's own, or a `<style>` element where there are no constructable sheets.
 *
 * @returns The sheet, or null when the `<style>` element has none.
 */
function targetSheet(): CSSStyleSheet | null {
    if (sheet !== null) return sheet;
    // A `<style>` element in a document with no CSSOM keeps a null sheet:
    // the one element stays, and is asked again.
    if (fallbackStyle !== null) {
        sheet = fallbackStyle.sheet;
        return sheet;
    }
    if (supportsConstructableSheets()) {
        adopted = new CSSStyleSheet();
        // Append to end — does NOT replace existing adoptedStyleSheets.
        document.adoptedStyleSheets = [...document.adoptedStyleSheets, adopted];
        sheet = adopted;
    } else {
        fallbackStyle = document.createElement('style');
        fallbackStyle.id = '__csszyx_dynamic__';
        document.head.appendChild(fallbackStyle);
        sheet = fallbackStyle.sheet;
    }
    return sheet;
}

/**
 * The index a rule with this key goes in at: after every rule whose key is
 * not greater, so two classes of one rank stay in the order they came.
 * O(log n) for n rules.
 *
 * @param key - The new rule's key.
 * @returns The index.
 */
function insertionIndex(key: readonly number[]): number {
    let low = 0;
    let high = keys.length;
    while (low < high) {
        const middle = (low + high) >>> 1;
        if (compareKeys(keys[middle] as readonly number[], key) <= 0) low = middle + 1;
        else high = middle;
    }
    return low;
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Injects a CSS rule if the class has not already been injected this session.
 * No-op if the class is already known (delta check must be done by caller via manifest).
 *
 * @param className - original Tailwind class name (used as cache key)
 * @param cssRule   - CSS rule string returned by generateCSSRule()
 * @param key       - the class's place in the cascade, from variantKey()
 */
export function injectRule(className: string, cssRule: string, key: readonly number[] = []): void {
    if (injected.has(className)) {
        return;
    }
    injected.add(className);

    if (
        process.env.NODE_ENV !== 'production' &&
        !warnedInjectedGrowth &&
        injected.size >= INJECTED_GROWTH_WARN_THRESHOLD
    ) {
        warnedInjectedGrowth = true;
        szReport({
            diagnostic: DYNAMIC_INJECTION_GROWTH,
            args: { count: INJECTED_GROWTH_WARN_THRESHOLD },
        });
    }

    if (!cssRule) {
        return;
    } // unknown class — still mark as "seen" to avoid repeat lookups

    const inserted = insert(cssRule, key);
    if (process.env.NODE_ENV !== 'production') {
        if (inserted !== null) reportInert(className, cssRule, inserted);
    }
}

/**
 * Inserts a rule at its key's place in the sheet.
 *
 * @param cssRule - The rule.
 * @param key - Its place in the cascade.
 * @returns The rule the sheet holds, or null when nothing went in.
 */
function insert(cssRule: string, key: readonly number[]): CSSRule | undefined | null {
    registerProperties();
    const target = targetSheet();
    if (target === null) return null;
    const index = insertionIndex(key);
    try {
        target.insertRule(cssRule, index);
    } catch {
        // Malformed rule — silently ignore; class is still marked injected.
        return null;
    }
    keys.splice(index, 0, key);
    return target.cssRules[index];
}

/**
 * How to write each copy of a built class made this session, by
 * {@link injectCopy} id: once, then again under each new table (TASK-13.96).
 */
const copies = new Map<string, () => void>();

/**
 * Inserts the copy of a built class at its place in the order, once per id
 * (TASK-13.72), and again whenever a new table rewrites the sheet. A copy is
 * not an injected class: the build has the class, so the report does not
 * count it.
 *
 * @param id - The copy's id: the built name and the runtime class.
 * @param copy - The copy and the built class's place in the cascade, under
 *   the table in use; null for none.
 */
export function injectCopy(
    id: string,
    copy: () => { rule: string; key: readonly number[] } | null,
): void {
    if (copies.has(id)) return;
    const write = (): void => {
        const made = copy();
        if (made !== null) insert(made.rule, made.key);
    };
    copies.set(id, write);
    write();
}

/**
 * The theme namespaces whose variables Tailwind writes only when a class the
 * build kept reads them. A variable a class names itself (`bg-(--brand)`)
 * may be set on any ancestor, so it is not looked for on the root.
 */
const THEME_VARIABLE =
    /^--(?:color|spacing|text|radius|font|leading|tracking|shadow|inset-shadow|drop-shadow|text-shadow|container|ease|blur|perspective|aspect|animate)\b/;

/**
 * The theme variables to look for on the root, each with the first class
 * that read it. Read together before the next frame: reading the root
 * flushes style, which cost 972 ms in WebKit for 242 rules over 6,000
 * elements when it ran per rule (TASK-13.85), and about 8 ms a task when it
 * ran once a task over 120 tasks with no frame between them.
 */
const pendingVariables = new Map<string, string>();

/** The theme variables looked for on the root this session, not looked for again. */
const readVariables = new Set<string>();

/**
 * Say in development, once per class or variable in the console, that a rule
 * was injected but does not apply: the browser dropped one of its
 * declarations, or it reads a theme variable the page does not define (Tailwind writes those only when a kept
 * class uses them, unless the stylesheet imports `theme(static)`). The
 * declarations are read here; the variables are queued for
 * {@link readThemeVariables}.
 *
 * @param className - The class the rule is for.
 * @param cssRule - The rule as generated.
 * @param inserted - The rule the sheet holds, or the `@media` rules around it.
 */
function reportInert(className: string, cssRule: string, inserted: CSSRule | undefined): void {
    // The at-rules a variant adds (`@media`, `@container`, `@supports`) hold
    // the style rule.
    let styled = inserted;
    while ((styled as CSSGroupingRule | undefined)?.cssRules?.[0]) {
        styled = (styled as CSSGroupingRule).cssRules[0];
    }
    const style = (styled as CSSStyleRule | undefined)?.style;
    // The innermost block: the at-rules around it hold no declaration.
    const body = cssRule.slice(cssRule.lastIndexOf('{') + 1, cssRule.indexOf('}'));
    const declared = declaredProperties(cssRule);
    const dropped = style && declared.find(property => style.getPropertyValue(property) === '');
    if (dropped !== undefined) {
        szReport({
            diagnostic: DYNAMIC_RULE_INERT,
            args: { form: 'declaration', className, property: dropped },
            once: className,
        });
    }
    const queued = pendingVariables.size > 0;
    for (const [, variable = ''] of body.matchAll(/var\((--[\w-]+)/g)) {
        if (
            THEME_VARIABLE.test(variable) &&
            !readVariables.has(variable) &&
            !pendingVariables.has(variable)
        ) {
            pendingVariables.set(variable, className);
        }
    }
    if (!queued && pendingVariables.size > 0) {
        // Before the next frame, so the tasks of one frame share one style
        // flush, the one the frame does anyway; a page with no frames reads
        // once the current task ends.
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(readThemeVariables);
        else queueMicrotask(readThemeVariables);
    }
}

/** Look for the pending theme variables on the root, and name each missing one. */
function readThemeVariables(): void {
    // A cleanup in the same task emptied it: nothing to read, no style flush.
    if (pendingVariables.size === 0) return;
    const element = typeof getComputedStyle === 'function' && document.documentElement;
    const root = element ? getComputedStyle(element) : null;
    for (const [variable, className] of pendingVariables) {
        if (root === null) break;
        // Read once a session: a defined variable stays defined, and a
        // missing one is named once.
        readVariables.add(variable);
        if (root.getPropertyValue(variable) !== '') continue;
        // Its own check: a frame or a microtask runs this, so no guarded
        // caller is seen.
        if (process.env.NODE_ENV !== 'production') {
            szReport({
                diagnostic: DYNAMIC_RULE_INERT,
                args: { form: 'theme-variable', className, variable },
                once: variable,
            });
        }
    }
    pendingVariables.clear();
}

/**
 * Checks whether a class name has already been injected this session.
 * Used to skip repeated calls for the same class within a render cycle.
 *
 * @param className - original Tailwind class name to check (e.g. "p-4")
 * @returns true if the class has already been injected in the current session
 */
export function isInjected(className: string): boolean {
    return injected.has(className);
}

/**
 * Every class this session had to inject, in first-seen order.
 *
 * The other half of the development report: these are the classes the manifest
 * could NOT answer, either because the build did not emit them or because no
 * manifest was served.
 *
 * @returns Injected class names.
 */
export function injectedClasses(): readonly string[] {
    return [...injected];
}

/**
 * Releases the injected sheet and clears injected state.
 * Call on route unmount / component cleanup.
 */
export function cleanup(): void {
    releaseSheet();
    injected.clear();
    copies.clear();
    warnedInjectedGrowth = false;
    propertiesRegistered = false;
    pendingVariables.clear();
    readVariables.clear();
}

/** Takes the sheet out of the document, with every rule and key in it. */
function releaseSheet(): void {
    if (adopted) {
        const own = adopted;
        document.adoptedStyleSheets = document.adoptedStyleSheets.filter(s => s !== own);
        adopted = null;
    }

    if (fallbackStyle) {
        fallbackStyle.remove();
        fallbackStyle = null;
    }

    sheet = null;
    keys.length = 0;
}

/**
 * Writes every injected rule and every copy of a built class again from the
 * variant table in use, each at that table's place in the order, after a new
 * table arrives: a mounted element keeps its classes, and no call follows.
 */
export function rewriteInjected(): void {
    if (sheet === null && fallbackStyle === null) return;
    releaseSheet();
    for (const className of injected) {
        // Each class was reported when it was first injected.
        const cssRule = generateCSSRule(className, false);
        if (cssRule !== '') insert(cssRule, variantKey(className));
    }
    for (const write of copies.values()) write();
}

/**
 * The custom properties a generated rule reads that Tailwind registers with
 * `inherits: false`, each with Tailwind's syntax and, where it has one, its
 * initial value. Without the registration a child reads its parent's axis
 * (`translate-x-4` on a parent shifts a `translate-y-2` child sideways) and
 * `--tw-border-style` has no value, so a divide draws nothing. Tailwind's
 * stylesheet registers only the ones its kept utilities use, so `dynamic()`
 * registers all of them itself.
 *
 * @internal Exported so the oracle sweep checks each against Tailwind's own.
 */
export const REGISTERED_PROPERTIES: ReadonlyArray<
    readonly [name: string, initial?: string, syntax?: string]
> = [
    ['--tw-translate-x', '0'],
    ['--tw-translate-y', '0'],
    ['--tw-translate-z', '0'],
    ['--tw-scale-x', '1'],
    ['--tw-scale-y', '1'],
    ['--tw-scale-z', '1'],
    ['--tw-border-spacing-x', '0', '<length>'],
    ['--tw-border-spacing-y', '0', '<length>'],
    ['--tw-divide-x-reverse', '0'],
    ['--tw-divide-y-reverse', '0'],
    ['--tw-border-style', 'solid'],
    ['--tw-outline-style', 'solid'],
    ['--tw-leading'],
];

/** Whether {@link registerProperties} ran in this document. */
let propertiesRegistered = false;

/**
 * Register {@link REGISTERED_PROPERTIES} once, before the first rule. A
 * property registered already (by a second copy of this module) throws and
 * is left as it is; a browser with no `CSS.registerProperty` keeps the
 * fallbacks the rules carry.
 */
function registerProperties(): void {
    if (propertiesRegistered) return;
    propertiesRegistered = true;
    const css = (globalThis as { CSS?: { registerProperty?: (definition: object) => void } }).CSS;
    if (typeof css?.registerProperty !== 'function') return;
    for (const [name, initialValue, syntax = '*'] of REGISTERED_PROPERTIES) {
        try {
            css.registerProperty({ name, syntax, inherits: false, initialValue });
        } catch {
            // Registered already: the first registration stands.
        }
    }
}
