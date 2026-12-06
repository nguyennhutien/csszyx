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
 * @internal Used by csszyx's own packages; not a stable API.
 */
export function compareStrings(left: string, right: string): number {
    if (left < right) return -1;
    return left > right ? 1 : 0;
}

/**
 * Deterministic, locale-independent ascending sort for string collections.
 *
 * A bare `Array.prototype.sort()` coerces elements to strings, so it silently
 * mis-orders numbers (`[10, 9]` → `[10, 9]`). Every ordered collection in this
 * codebase is a set of identifiers — class names, mangle tokens, filenames,
 * variant names, CSS-variable references — so the correct sort is lexicographic
 * AND locale-independent (a locale-aware `localeCompare` would make build output
 * order depend on the runner's locale and break reproducibility).
 *
 * This helper encodes exactly that, and its `T extends string` bound makes the
 * intent compiler-checked: passing a `number[]` (or a `(string | number)[]`) is a
 * type error, so a future numeric sort cannot slip through as a bare `.sort()`.
 * The `no-restricted-syntax` lint rule forbids bare `.sort()` to route every sort
 * through here or an explicit comparator.
 *
 * @template T - the (string) element type.
 * @param values - the strings to sort (any iterable; not mutated).
 * @returns a new array sorted ascending by UTF-16 code unit.
 * @internal Used by csszyx's own packages; not a stable API.
 */
export function sortStrings<T extends string>(values: Iterable<T>): T[] {
    return [...values].sort(compareStrings);
}
