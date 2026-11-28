/**
 * CSSOM Injection with 21-tier CSSStyleSheet architecture.
 *
 * WHY 21 SHEETS:
 * Injecting all rules into a single sheet breaks cascade order.
 * If a linter sorts object keys alphabetically (lg, md, sm),
 * sm:p-4 could end up injected AFTER lg:p-8 — at 640px both @media
 * rules match and the later-injected sm rule incorrectly wins.
 *
 * Fix: One CSSStyleSheet per breakpoint tier. The `adoptedStyleSheets`
 * array ORDER determines cascade — not insertion time. Sheets are created
 * once in the correct ascending order and never reordered.
 *
 * CSS @layer collision note:
 * Tailwind v4 utilities are in `@layer utilities`. Rules injected via
 * CSSStyleSheet.insertRule() are unlayered — unlayered beats ALL layered
 * styles at equal specificity (CSS Cascade Level 5). This is intentional:
 * - Classes in manifest → delta check skips injection → no conflict
 * - Truly new classes → not in built CSS → no conflict
 * - Stale manifest → injected rule overrides built rule (same CSS value)
 */

import { topLevelParts } from '@csszyx/compiler/color-modifier';
import { DYNAMIC_INJECTION_GROWTH, DYNAMIC_RULE_INERT, szReport } from '@csszyx/compiler/report';

import { BREAKPOINTS, type Tier } from './css-generator.js';

// ── Tier ordering ─────────────────────────────────────────────────────────────

/**
 * 21 tiers in cascade order (index = priority, higher = wins).
 *
 * max-* tiers are DESCENDING by breakpoint size (opposite of min-*).
 * At a small viewport (e.g. 400px), ALL max-* variants match.
 * The most restrictive (max-sm = ≤640px) must win → must appear LAST.
 * Example at 400px: max-2xl, max-xl, max-lg, max-md, max-sm all match.
 * max-sm should win → index(max-sm) > index(max-md) > ... > index(max-2xl).
 */
export const TIER_ORDER: readonly Tier[] = [
    'base',
    // viewport min-width (ascending — sm wins over base, lg wins over md)
    'sm',
    'md',
    'lg',
    'xl',
    '2xl',
    // viewport max-width (descending size — max-sm is most restrictive, must win)
    'max-2xl',
    'max-xl',
    'max-lg',
    'max-md',
    'max-sm',
    // container query min (ascending)
    '@sm',
    '@md',
    '@lg',
    '@xl',
    '@2xl',
    // container query max (descending)
    '@max-2xl',
    '@max-xl',
    '@max-lg',
    '@max-md',
    '@max-sm',
] as const;

const TIER_SET = new Set<string>(TIER_ORDER);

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

let sheets: Map<Tier, CSSStyleSheet> | null = null;

/** StyleElement fallback for environments without constructable stylesheets. */
let fallbackStyle: HTMLStyleElement | null = null;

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
 * Wraps a CSS rule in the appropriate @media or @container query for non-base tiers.
 * Base sheet holds all rules directly (no wrapper).
 *
 * @param cssRule - raw CSS rule string to wrap (e.g. ".p-4 { padding: 1rem }")
 * @param tier - breakpoint tier that determines the wrapping query type
 * @returns wrapped CSS string (e.g. "@media (width >= 40rem) { .p-4 { padding: 1rem } }")
 * @internal Exported so the oracle sweep checks each tier against Tailwind's query.
 */
export function wrapForTier(cssRule: string, tier: Tier): string {
    // A container tier is sized by `--container-*`, a viewport one by
    // `--breakpoint-*`; `max-` excludes the size, as Tailwind writes it.
    const container = tier.startsWith('@');
    const name = (container ? tier.slice(1) : tier).replace(/^max-/, '');
    const size = (container ? CONTAINER_SIZES : BREAKPOINTS)[name];
    if (tier === 'base' || size === undefined) return cssRule;
    const query = tier.includes('max-') ? `(width < ${size})` : `(width >= ${size})`;
    return `${container ? '@container' : '@media'} ${query} { ${cssRule} }`;
}

/** Tailwind's default `--container-*` sizes, for the container tiers. */
const CONTAINER_SIZES: Readonly<Record<string, string>> = {
    sm: '24rem',
    md: '28rem',
    lg: '32rem',
    xl: '36rem',
    '2xl': '42rem',
};

/**
 * Initialises one CSSStyleSheet per tier and appends them to adoptedStyleSheets in cascade order.
 *
 * @returns map from each Tier to its dedicated CSSStyleSheet
 */
function initSheets(): Map<Tier, CSSStyleSheet> {
    const map = new Map<Tier, CSSStyleSheet>();
    const adopted: CSSStyleSheet[] = [];

    for (const tier of TIER_ORDER) {
        const sheet = new CSSStyleSheet();
        map.set(tier, sheet);
        adopted.push(sheet);
    }

    // Append to end — does NOT replace existing adoptedStyleSheets.
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, ...adopted];
    return map;
}

/**
 * Creates and appends a fallback <style> element for environments without constructable stylesheets.
 *
 * @returns the newly created and appended HTMLStyleElement
 */
function initFallbackStyle(): HTMLStyleElement {
    const el = document.createElement('style');
    el.id = '__csszyx_dynamic__';
    document.head.appendChild(el);
    return el;
}

// ── Tier resolution ───────────────────────────────────────────────────────────

/**
 * Resolves which tier a class name belongs to based on its first variant segment.
 * Stacked variants: sm:hover:bg-blue → first segment = 'sm' → tier = sm.
 * dark:sm:bg-blue is invalid (dark is not a breakpoint) → tier = base.
 *
 * @param className - full Tailwind class name (e.g. "sm:hover:bg-blue-500")
 * @returns the breakpoint tier for this class, or 'base' if no breakpoint prefix is found
 */
export function resolveTier(className: string): Tier {
    const colonIdx = className.indexOf(':');
    if (colonIdx === -1) {
        return 'base';
    }

    const prefix = className.slice(0, colonIdx);

    if (TIER_SET.has(prefix)) {
        return prefix as Tier;
    }
    return 'base';
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Injects a CSS rule if the class has not already been injected this session.
 * No-op if the class is already known (delta check must be done by caller via manifest).
 *
 * @param className - original Tailwind class name (used as cache key)
 * @param cssRule   - CSS rule string returned by generateCSSRule()
 * @param tier      - which tier sheet to inject into
 */
export function injectRule(className: string, cssRule: string, tier: Tier = 'base'): void {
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

    registerProperties();

    if (supportsConstructableSheets()) {
        sheets ??= initSheets();
        // initSheets always creates base, including when an unknown tier falls back.
        const sheet = (sheets.get(tier) ?? sheets.get('base')) as CSSStyleSheet;
        const rule = wrapForTier(cssRule, tier);
        try {
            const index = sheet.insertRule(rule, sheet.cssRules.length);
            if (process.env.NODE_ENV !== 'production') {
                reportInert(className, cssRule, sheet.cssRules[index ?? sheet.cssRules.length - 1]);
            }
        } catch {
            // Malformed rule — silently ignore; class is still marked injected.
        }
    } else {
        // Fallback: append to a <style> element
        fallbackStyle ??= initFallbackStyle();
        const rule = wrapForTier(cssRule, tier);
        fallbackStyle.sheet?.insertRule(rule, fallbackStyle.sheet.cssRules.length);
    }
}

/** The forms of `dynamic-rule-inert` already reported this session. */
const warnedInert = new Set<string>();

/**
 * The theme namespaces whose variables Tailwind writes only when a class the
 * build kept reads them. A variable a class names itself (`bg-(--brand)`)
 * may be set on any ancestor, so it is not looked for on the root.
 */
const THEME_VARIABLE =
    /^--(?:color|spacing|text|radius|font|leading|tracking|shadow|inset-shadow|drop-shadow|text-shadow|container|ease|blur|perspective|aspect|animate)\b/;

/**
 * Say once per form, in development, that a rule was injected but does not
 * apply: the browser dropped one of its declarations, or it reads a theme
 * variable the page does not define (Tailwind writes those only when a kept
 * class uses them, unless the stylesheet imports `theme(static)`).
 *
 * @param className - The class the rule is for.
 * @param cssRule - The rule as generated.
 * @param inserted - The rule the sheet holds, or the `@media` rules around it.
 */
function reportInert(className: string, cssRule: string, inserted: CSSRule | undefined): void {
    // A tier's `@media`, and a hover's, hold the style rule.
    let styled = inserted;
    while ((styled as CSSGroupingRule | undefined)?.cssRules?.[0]) {
        styled = (styled as CSSGroupingRule).cssRules[0];
    }
    const style = (styled as CSSStyleRule | undefined)?.style;
    const body = cssRule.slice(cssRule.indexOf('{') + 1, cssRule.lastIndexOf('}'));
    const declared = topLevelParts(body, ';')
        .map(part => part.slice(0, part.indexOf(':')).trim())
        .filter(Boolean);
    const dropped = style && declared.find(property => style.getPropertyValue(property) === '');
    if (dropped !== undefined && !warnedInert.has('declaration')) {
        warnedInert.add('declaration');
        szReport({
            diagnostic: DYNAMIC_RULE_INERT,
            args: { form: 'declaration', className, property: dropped },
        });
    }
    const read = typeof getComputedStyle === 'function' && document.documentElement;
    if (!read || warnedInert.has('theme-variable')) return;
    const root = getComputedStyle(read);
    for (const [, variable = ''] of body.matchAll(/var\((--[\w-]+)/g)) {
        if (THEME_VARIABLE.test(variable) && root.getPropertyValue(variable) === '') {
            warnedInert.add('theme-variable');
            szReport({
                diagnostic: DYNAMIC_RULE_INERT,
                args: { form: 'theme-variable', className, variable },
            });
            return;
        }
    }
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
 * Releases all tier sheets and clears injected state.
 * Call on route unmount / component cleanup.
 */
export function cleanup(): void {
    if (sheets) {
        const tierSheets = new Set(sheets.values());
        document.adoptedStyleSheets = document.adoptedStyleSheets.filter(s => !tierSheets.has(s));
        sheets = null;
    }

    if (fallbackStyle) {
        fallbackStyle.remove();
        fallbackStyle = null;
    }

    injected.clear();
    warnedInjectedGrowth = false;
    propertiesRegistered = false;
    warnedInert.clear();
}

/**
 * The custom properties a generated rule reads that Tailwind registers with
 * `inherits: false`, each with Tailwind's syntax and initial value. Without
 * the registration a child reads its parent's axis (`translate-x-4` on a
 * parent shifts a `translate-y-2` child sideways) and `--tw-border-style`
 * has no value, so a divide draws nothing. A build whose Tailwind wrote
 * none of these utilities registers none of them.
 *
 * @internal Exported so the oracle sweep checks each against Tailwind's own.
 */
export const REGISTERED_PROPERTIES: ReadonlyArray<
    readonly [name: string, initial: string, syntax?: string]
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
