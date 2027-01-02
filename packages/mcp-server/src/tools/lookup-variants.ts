/**
 * The variant entries of `csszyx_lookup`: every name the compiler knows as a
 * variant, under its typed key, with examples the compiler lowers on demand.
 *
 * The names come from `KNOWN_VARIANTS` and `SPECIAL_VARIANTS`, and every
 * example's class, and a known variant's prefix, from `transform()`, so an
 * entry cannot say something the compiler does not do.
 */

import { KNOWN_VARIANTS, SPECIAL_VARIANTS, type SzObject, transform } from '@csszyx/compiler';

/** What a lookup answers for one variant. */
export interface VariantEntry {
    /** The class prefix the variant writes. */
    tailwindPrefix: string;
    /** `sz` objects, each with the class it lowers to. */
    examples: string[];
    /** What an example cannot show, when there is something. */
    note?: string;
}

/**
 * The examples of each variant that takes a nested target, one key per name
 * of `SPECIAL_VARIANTS` (the lookup tests hold the two together). `has` shows a
 * state of the element inside and a state of this element, the two meanings
 * a nested state is mistaken for.
 */
const SPECIAL_EXAMPLES: Readonly<Record<string, readonly SzObject[]>> = {
    group: [
        { group: { hover: { color: 'white' } } },
        { group: { has: { checked: { display: 'block' } } } },
    ],
    peer: [
        { peer: { checked: { bg: 'blue-500' } } },
        { peer: { has: { focusVisible: { display: 'block' } } } },
    ],
    has: [
        { has: { checked: { bg: 'green-50' } } },
        { has: { '[input:disabled]': { opacity: 50 } } },
        { disabled: { has: { input: { opacity: 50 } } } },
    ],
    not: [{ not: { first: { mt: 4 } } }],
    data: [{ data: { active: { bg: 'blue-500' } } }, { data: { 'state=open': { p: 4 } } }],
    aria: [{ aria: { expanded: { bg: 'blue-100' } } }],
    supports: [{ supports: { 'display:grid': { display: 'grid' } } }],
};

/** What a nested state under `has` means, which no single example shows. */
const HAS_NOTE =
    "A state nested under an element, `has: { input: { disabled: … } }`, tests this element, not the input: it writes `has-[input]:disabled:`. Write `has: { '[input:disabled]': … }` for the input's state.";

/** The body every known variant's example holds, and the class it writes. */
const BODY: SzObject = { p: 4 };
const BODY_CLASS = 'p-4';

/**
 * An `sz` value as an agent writes it: identifier keys bare, any other key
 * and every string single-quoted.
 *
 * @param value - The value.
 * @returns Its literal.
 */
function literal(value: SzObject[string]): string {
    if (typeof value === 'string') return `'${value}'`;
    if (typeof value !== 'object') return String(value);
    const members = Object.entries(value).map(([key, inner]) => {
        const written = /^[a-z_$][\w$]*$/i.test(key) ? key : `'${key}'`;
        return `${written}: ${literal(inner)}`;
    });
    return `{ ${members.join(', ')} }`;
}

/**
 * One example with the class it lowers to.
 *
 * @param value - The `sz` object.
 * @returns The literal, an arrow and the class.
 */
function lowered(value: SzObject): string {
    return `${literal(value)} → ${transform(value).className}`;
}

/**
 * The variant names under their typed key: a kebab spelling the compiler also
 * knows in camelCase (`focus-visible`) answers with the camelCase key, which
 * is the one `SzProps` types.
 *
 * @returns Search term (lowercased) to typed key.
 */
function typedVariantKeys(): Map<string, string> {
    const keys = new Map<string, string>();
    for (const name of KNOWN_VARIANTS) {
        const camel = name.replaceAll(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
        const typed = camel !== name && KNOWN_VARIANTS.has(camel) ? camel : name;
        keys.set(name.toLowerCase(), typed);
    }
    return keys;
}

/** Search term (lowercased) to typed variant key. */
export const VARIANT_TERMS: ReadonlyMap<string, string> = typedVariantKeys();

/** The variants that take a nested target, answered for the term `variant`. */
export const SPECIAL_VARIANT_KEYS: readonly string[] = [...SPECIAL_VARIANTS];

/** Entries already lowered, by key. */
const entries = new Map<string, VariantEntry>();

/**
 * The entry of one variant key, or undefined when the key is no variant.
 *
 * @param key - A typed variant key or a variant that takes a nested target.
 * @returns The entry, lowered on first use.
 */
export function variantEntry(key: string): VariantEntry | undefined {
    const known = entries.get(key);
    if (known !== undefined) return known;
    let entry: VariantEntry | undefined;
    const special = Object.hasOwn(SPECIAL_EXAMPLES, key) ? SPECIAL_EXAMPLES[key] : undefined;
    if (special !== undefined) {
        entry = {
            tailwindPrefix: key,
            examples: special.map(lowered),
            ...(key === 'has' ? { note: HAS_NOTE } : {}),
        };
    } else if (KNOWN_VARIANTS.has(key)) {
        const example: SzObject = { [key]: BODY };
        const className = transform(example).className;
        entry = {
            tailwindPrefix: className.slice(0, -(BODY_CLASS.length + 1)),
            examples: [`${literal(example)} → ${className}`],
        };
    }
    if (entry !== undefined) entries.set(key, entry);
    return entry;
}
