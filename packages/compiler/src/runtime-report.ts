/**
 * The reports the CSS-variable helpers of `spacing-var.ts` and `color-var.ts`
 * share: once per cause, and in production too, since the build never sees a
 * runtime value and the line is all that names the missing style (ADR 0011).
 */

import { DYNAMIC_UNRESOLVABLE, szReport } from './report.js';

/** Causes already named, so a render loop names each once. */
const named = new Set<string>();

/**
 * Whether a report is met for the first time, told by its args.
 *
 * @param args - The key, and the value or its type.
 * @returns `false` for one already named.
 */
export function firstMet(args: { readonly [name: string]: string }): boolean {
    const { size } = named;
    return named.add(JSON.stringify(args)).size > size;
}

/**
 * Name a runtime value that no CSS value can be made of, once per key and type.
 *
 * @param key - The sz key the value arrived on.
 * @param value - The unresolvable value.
 */
export function warnUnresolvable(key: string, value: unknown): void {
    const args = { key, valueType: typeof value };
    if (!firstMet(args)) return;
    if (process.env.NODE_ENV !== 'production') {
        szReport({ diagnostic: DYNAMIC_UNRESOLVABLE, args });
    } else {
        console.warn(
            `[csszyx] dynamic-unresolvable: ${JSON.stringify(args)} https://csszyx.com/e/dynamic-unresolvable`,
        );
    }
}
