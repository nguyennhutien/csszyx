/**
 * The one order build output is sorted by: UTF-16 code units, ascending.
 *
 * The same answer on every machine and every Node build, which a collator
 * (`localeCompare`, `Intl.Collator`) is not: it follows the locale and the ICU
 * data, and answers 0 for strings that differ (a composed and a decomposed
 * `e-acute`), which leaves their order to the order they arrived in.
 *
 * Cost: `O(min(|a|, |b|))` per call, so a sort of `n` strings is
 * `O(n log n)` calls; the worst case is strings sharing a long prefix. Total
 * on every JavaScript string, lone surrogates included, and 0 only for the
 * same string. A list that is compared with one the Rust core sorted needs
 * UTF-8 byte order instead (`compareBytes` in the runtime's checksum): the two
 * orders part on a character outside the BMP against U+E000 to U+FFFF.
 *
 * @param left - Left string.
 * @param right - Right string.
 * @returns -1, 0 or 1, as `Array.prototype.sort` reads it.
 */
export function compareStrings(left: string, right: string): number {
    if (left < right) return -1;
    return left > right ? 1 : 0;
}

/**
 * Deterministic, locale-independent ascending sort for string collections.
 *
 * A local copy of the compiler's `sortStrings`. Some unplugin source files (the
 * Next.js state/watcher modules) are unit-tested WITHOUT a workspace build, so
 * they must not import a value from `@csszyx/compiler` — its package entry points
 * at `dist/`, which does not exist in that job. Kept in sync by shape, not import.
 *
 * The `T extends string` bound makes the string-only intent compiler-checked: a
 * `number[]` (or `(string | number)[]`) is a type error, so a numeric sort cannot
 * slip through as a bare `.sort()`. Locale-independent so safelist / class order
 * stays reproducible across runners.
 *
 * @template T - the (string) element type.
 * @param values - the strings to sort (any iterable; not mutated).
 * @returns a new array sorted ascending by UTF-16 code unit.
 */
export function sortStrings<T extends string>(values: Iterable<T>): T[] {
    return [...values].sort(compareStrings);
}
