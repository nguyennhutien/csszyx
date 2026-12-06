/**
 * A runtime value in the author's brackets (ADR 0037 §2, ADR 0042 §2), read
 * once for every CSS-variable helper (`__szSpacingVar`, `__szUnitVar`,
 * `__szFactorVar`, `__szColorVar`) as the static lowering reads the same
 * literal (`bracketSpelling` in `transform-core.ts`): one pair around the
 * value is the class `key-[…]`, whose CSS value is the text inside; a shape
 * that lowering writes nothing for is no value, named `bracketed-value` as
 * that lowering names it, in production too.
 *
 * The text inside is written as given: Tailwind's decoding of a class value
 * (`_` as a space, spaces around a math operator) is not done here.
 */

import { BRACKETED_VALUE, szReport } from './report.js';

/**
 * One pair around a value the static lowering writes as `key-[…]`: not a
 * variable (`[--x]`), a fraction (`[1/2]`) or a type hint (`[length:3px]`),
 * which it writes nothing for.
 */
const ONE_VALUE = /^\[(?!--|\d+\/\d+\]|[a-z][a-z-]*:)([^[\]]+)\]$/;

/**
 * A type hint before the value; mirrors `BRACKET_TYPE_HINT` in
 * `transform-core.ts`. Not imported from there or into there: one shared
 * module measured +619 gzip bytes on the Node entry and +746 on the CDN
 * development bundle (`pnpm check:package-size`, 2026-12-05).
 */
const TYPE_HINT = /^[a-z][a-z-]*:/;

/** Values already named, so a render loop names each once. */
const named = new Set<string>();

/**
 * Read a runtime string in brackets.
 *
 * @param v - The runtime string.
 * @param key - The sz key it arrived on, for the report.
 * @returns `null` for a value that is no bracket spelling, which the helper
 *   reads as before; the CSS value inside one pair; or `undefined` for a
 *   shape the static lowering writes nothing for, reported.
 */
export function bracketVar(v: string, key: string): string | undefined | null {
    // A modifier (`[#f00]/50`) or an important mark (`[3px]!`) is no spelling
    // of the value alone, and is read as before.
    if (!/^-?\[|^\(--|\]$/.test(v) || /!$|\]\/[^[\]/]+$/.test(v)) return null;
    const inner = ONE_VALUE.exec(v)?.[1];
    if (inner === undefined) nameDropped(v, key);
    return inner;
}

/**
 * Name a bracket that writes nothing, once per key and value, with the form
 * the static lowering gives it: `unwrap` with the value without its brackets
 * (and without a hint; a `!` lead moves to the end), or `escape` for a shape
 * with no one pair around it. Production prints the code, the key and the
 * value: the build never sees a runtime value, so this line is all that names
 * the missing style (ADR 0011), as `dynamic-unresolvable` in `spacing-var.ts`.
 * The form and what to write stay out of it, since working them out ships
 * +100 gzip bytes more per helper (`pnpm check:package-size`, 2026-12-06).
 *
 * @param v - The runtime string.
 * @param key - The sz key it arrived on.
 */
function nameDropped(v: string, key: string): void {
    if (named.has(`${key}:${v}`)) return;
    named.add(`${key}:${v}`);
    if (process.env.NODE_ENV !== 'production') {
        reportDropped(v, key);
    } else {
        console.warn(
            `[csszyx] bracketed-value: ${JSON.stringify({ key, value: v })} https://csszyx.com/e/bracketed-value`,
        );
    }
}

/**
 * The development report of {@link nameDropped}, with its form and what to
 * write; a function of its own so a production bundle drops it whole.
 *
 * @param v - The runtime string.
 * @param key - The sz key it arrived on.
 */
function reportDropped(v: string, key: string): void {
    let unwrap = /^\(--[^()]*\)$/.test(v) && v.slice(1, -1);
    const pair = /^([-!]?)\[([^[\]]+)\]$/.exec(v);
    if (pair) {
        const [, lead, inner] = pair as unknown as [string, string, string];
        // A `-` lead stays in front; a `!` lead goes after the value.
        unwrap = lead.replace('!', '') + inner.replace(TYPE_HINT, '') + lead.replace('-', '');
    }
    const args = {
        form: unwrap ? 'unwrap' : 'escape',
        key,
        value: v,
        inner: unwrap || v,
    } as const;
    szReport({ diagnostic: BRACKETED_VALUE, args });
}
