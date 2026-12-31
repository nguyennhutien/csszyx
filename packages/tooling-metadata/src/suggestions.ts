/**
 * The values an editor offers for a key: a curated list, which sets the order,
 * then every other keyword and number the `SzProps` type names for it.
 */
import { NEGATIVE_VALUE_KEYS, TYPE_VALUES, VALUE_SUGGESTIONS } from './tooling.generated';

const TYPED_VALUES: ReadonlyMap<string, readonly string[]> = new Map(
    TYPE_VALUES.flatMap(({ keys, values }) => keys.map(key => [key, values] as const)),
);

/**
 * @param key - The sz prop key.
 * @returns Its suggested values without the negative forms.
 */
export function positiveSuggestions(key: string): readonly string[] {
    return [...new Set([...(VALUE_SUGGESTIONS[key] ?? []), ...(TYPED_VALUES.get(key) ?? [])])];
}

/**
 * Suggested values whose NEGATIVE form generates no CSS, so editors must not
 * offer it.
 *
 * Every other suggested value on a negative-capable key does compile negated —
 * including non-numeric ones like `full`, `1/2` and `tight`, which is why this
 * is an explicit list rather than a "numbers only" rule. A test compiles every
 * negative suggestion through the compiler and then through real Tailwind
 * (`negative-value-suggestions.test.ts` in `@csszyx/unplugin`, where the
 * Tailwind compile harness lives), so a Tailwind release that changes this
 * fails CI instead of silently suggesting a dead value.
 */
const NON_NEGATABLE_VALUES: ReadonlySet<string> = new Set(['auto', 'first', 'last', 'none']);

/**
 * Negative counterparts of a key's suggested values, in the same order.
 *
 * Returns an empty array for keys whose utility has no negative form, so
 * callers can concatenate unconditionally.
 *
 * @param key - The sz prop key.
 * @param negativeCapable - Whether the key's utility accepts a negative value
 * (`NEGATIVE_VALUE_KEYS` from the generated metadata).
 * @returns The `-value` strings to offer after the positive ones.
 */
export function negativeValueSuggestions(key: string, negativeCapable: boolean): string[] {
    if (!negativeCapable) return [];
    return positiveSuggestions(key)
        .filter(value => !NON_NEGATABLE_VALUES.has(value))
        .map(value => `-${value}`);
}

/**
 * Values a key suggests, positives first then their negative counterparts.
 *
 * Negatives rank last on purpose: with an empty prefix the dropdown should read
 * as the natural positive scale, and a consumer that truncates the list keeps
 * the positives. Typing `-` filters to the negatives immediately.
 *
 * @param key - The sz prop key.
 * @returns Suggested values, or an empty array when the key has none.
 */
export function valueSuggestionsFor(key: string): string[] {
    return [
        ...positiveSuggestions(key),
        ...negativeValueSuggestions(key, (NEGATIVE_VALUE_KEYS as readonly string[]).includes(key)),
    ];
}

/** Completion metadata schema supported by this package. */
export interface ToolingMetadata {
    readonly schemaVersion: number;
    readonly propertyMap: Readonly<Record<string, string>>;
    readonly booleanShorthands: readonly string[];
    readonly knownVariants: readonly string[];
    readonly suggestionMap: Readonly<Record<string, string>>;
    readonly valueSuggestions: Readonly<Record<string, readonly string[]>>;
}
