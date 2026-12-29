import { bracketVar } from './bracket-var.js';
import { warnUnresolvable } from './runtime-report.js';

/**
 * Canonical implementation of __szColorVar.
 *
 * This is the SINGLE SOURCE OF TRUTH for color variable resolution in csszyx.
 * The compiler emits calls to __szColorVar() for dynamic COLOR-category props.
 * The runtime/lite inlines this implementation at build time (zero runtime dep).
 *
 * Resolution rules (Tailwind v4 conventions):
 *   - A falsy value → undefined ("no colour", omit the CSS var)
 *   - Any other non-string (`{ color, op }`, a number) → undefined, reported:
 *     one CSS variable holds one colour
 *   - Raw CSS values (#hex, rgb, hsl, oklch) → pass through unchanged
 *   - CSS custom properties (--*) → wrapped in var()
 *   - Tailwind color names (blue-500, etc.) → var(--color-<name>)
 *   - One pair of brackets → the colour inside, as written (`bg: '[#abc]'`
 *     is `bg-[#abc]`); a bracket the static lowering writes nothing for →
 *     undefined ({@link bracketVar})
 *
 * @param v - Color value: Tailwind name, hex, rgb/hsl/oklch, or CSS variable
 * @param key - The sz key the value arrived on, for a report; code compiled
 *   before the engine passed it calls without one.
 * @returns CSS-compatible color string, or undefined when there is no colour
 * @internal Called by generated code, not written by hand.
 */
export function __szColorVar(v: string | null | undefined, key = 'color'): string | undefined {
    // A runtime-conditional colour can resolve to undefined/null
    // (`sz={{ color: cond ? 'muted' : undefined }}`). Treat it as "no colour" and
    // omit the CSS variable — matching dynamic() and object-spread/React
    // conventions — instead of crashing on `.startsWith` of a non-string.
    if (typeof v !== 'string' || v === '') {
        if (v) warnUnresolvable(key, v);
        return undefined;
    }
    const bracketed = bracketVar(v, key);
    if (bracketed !== null) return bracketed;
    if (/^(?:#|rgb|hsl|oklch)/.test(v)) return v;
    if (v.startsWith('--')) {
        return `var(${v})`;
    }
    if (/[);\s\\]/.test(v)) return v;
    return `var(--color-${v})`;
}
