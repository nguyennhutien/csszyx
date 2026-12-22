/**
 * csszyx_lookup — Look up how a CSS property or keyword maps to an sz key.
 *
 * Accepts CSS property names (kebab-case or camelCase), sz keys, or free-text
 * keywords, and variant names. A query no term holds whole is read as words
 * (`transformGpu`, `transform-gpu` and `transform gpu` alike), and each key
 * is ranked by the words its terms, Tailwind prefix and examples carry; a
 * key whose own name is one of the words comes first. A query no word
 * matches gets the key one edit away, if there is one.
 * Builds its search index dynamically from
 * PROPERTY_MAP, SUGGESTION_MAP, SPLIT_SHORTHAND_KEYS and the variant tables
 * (`lookup-variants.ts`) so it never drifts from the actual compiler.
 *
 * Example: "background-color" → { szKey: "bg", tailwindPrefix: "bg", examples: [...] }
 */

import {
    BOOLEAN_SHORTHANDS,
    PROPERTY_MAP,
    renderSzDiagnosticParts,
    SPLIT_SHORTHAND_KEYS,
    SUGGESTION_MAP,
    SZ_DIAGNOSTIC_COMPUTED_VALUES,
    suggestSzKey,
} from '@csszyx/compiler';
import { keyWords } from '@csszyx/compiler/internal';
import { z } from 'zod';

import { SPECIAL_VARIANT_KEYS, VARIANT_TERMS, variantEntry } from './lookup-variants.js';

// ============================================================================
// SEARCH INDEX (derived from compiler data — no static drift)
// ============================================================================

// Maps lowercase search terms → list of matching sz keys.
const SEARCH_INDEX = new Map<string, string[]>();

/**
 * Add a search term → sz key mapping to the search index.
 * @param term - The search term to index (will be lowercased).
 * @param szKey - The sz key that this term maps to.
 */
function addSearch(term: string, szKey: string): void {
    const lower = term.toLowerCase();
    const existing = SEARCH_INDEX.get(lower) ?? [];
    if (!existing.includes(szKey)) {
        existing.push(szKey);
        SEARCH_INDEX.set(lower, existing);
    }
}

/**
 * Convert a camelCase identifier to kebab-case.
 * @param camel - The camelCase string to convert.
 * @returns The kebab-case equivalent.
 */
function toKebab(camel: string): string {
    return camel.replace(/([A-Z])/g, '-$1').toLowerCase();
}

// Index all PROPERTY_MAP keys by their camelCase and kebab-case forms.
for (const szKey of Object.keys(PROPERTY_MAP)) {
    addSearch(szKey, szKey);
    addSearch(toKebab(szKey), szKey);
}

// Index SUGGESTION_MAP entries (CSS property aliases → sz keys). A value whose
// first token is no sz key, such as a replaced flag's shape, is left out.
for (const [cssAlias, szTarget] of Object.entries(SUGGESTION_MAP)) {
    const primaryKey = szTarget.split(/[\s/(]/)[0];
    if (
        primaryKey &&
        (PROPERTY_MAP[primaryKey] !== undefined || BOOLEAN_SHORTHANDS.has(primaryKey))
    ) {
        addSearch(cssAlias, primaryKey);
        addSearch(toKebab(cssAlias), primaryKey);
    }
}

// Index each CSS shorthand csszyx writes as two keys under both, as the help
// of its `canonical-key` diagnostic names them: `font` → `weight`, `fontFamily`.
for (const [shorthand, form] of Object.entries(SPLIT_SHORTHAND_KEYS)) {
    const { help = '' } = renderSzDiagnosticParts(
        { code: 'canonical-key', args: { form, key: shorthand } },
        SZ_DIAGNOSTIC_COMPUTED_VALUES,
    );
    const keys = [...help.matchAll(/`([^`]+)`/g)]
        .map(([, named]) => named)
        .filter(named => PROPERTY_MAP[named] !== undefined);
    for (const named of keys) {
        addSearch(shorthand, named);
        addSearch(toKebab(shorthand), named);
    }
}

// Index boolean shorthand keys.
for (const key of BOOLEAN_SHORTHANDS) {
    addSearch(key, key);
    addSearch(toKebab(key), key);
}

// Index every variant under its typed key, and the variants that take a
// nested target under their own name and under `variant`.
for (const [term, key] of VARIANT_TERMS) {
    addSearch(term, key);
}
for (const key of SPECIAL_VARIANT_KEYS) {
    addSearch(key, key);
    addSearch('variant', key);
    addSearch('variants', key);
}

// ============================================================================
// CURATED EXAMPLES (hand-written; updated as the API evolves)
// ============================================================================

const EXAMPLES: Record<string, string[]> = {
    bg: ["{ bg: 'blue-500' }", "{ bg: { color: 'blue-500', op: 50 } }"],
    p: ['{ p: 4 }', "{ p: '5px' }"],
    m: ['{ m: 4 }', "{ m: 'auto' }"],
    px: ['{ px: 4 }'],
    py: ['{ py: 2 }'],
    mx: ["{ mx: 'auto' }"],
    my: ['{ my: 4 }'],
    w: ['{ w: 64 }', "{ w: 'full' }"],
    h: ['{ h: 16 }', "{ h: 'screen' }"],
    text: ["{ text: 'lg' }", "{ text: '2xl' }"],
    color: ["{ color: 'white' }", "{ color: 'slate-500' }"],
    weight: ["{ weight: 'bold' }", "{ weight: '[450]' }"],
    fontFamily: ["{ fontFamily: 'sans' }", "{ fontFamily: 'mono' }"],
    display: ["{ display: 'flex' }", "{ display: 'none' }"],
    position: ["{ position: 'absolute' }", "{ position: 'relative' }"],
    flex: ['{ flex: 1 }', "{ flex: 'auto' }"],
    flexDir: ["{ flexDir: 'col' }", "{ flexDir: 'row' }"],
    grid: ["{ display: 'grid' }"],
    gridCols: ['{ gridCols: 3 }', "{ gridCols: 'none' }"],
    gap: ['{ gap: 4 }'],
    items: ["{ items: 'center' }", "{ items: 'start' }"],
    justify: ["{ justify: 'center' }", "{ justify: 'between' }"],
    rounded: ["{ rounded: 'md' }", "{ rounded: 'full' }"],
    shadow: ["{ shadow: 'md' }"],
    border: ['{ border: true }', '{ border: 2 }'],
    opacity: ['{ opacity: 50 }'],
    z: ['{ z: 10 }', "{ z: 'auto' }"],
    overflow: ["{ overflow: 'hidden' }"],
    cursor: ["{ cursor: 'pointer' }"],
    transform: ["{ transform: 'gpu' }", "{ transform: 'none' }"],
    transition: ["{ transition: 'all' }", "{ transition: 'colors' }"],
    duration: ['{ duration: 300 }'],
    scale: ['{ scale: 150 }', '{ scale: 75 }'],
    rotate: ['{ rotate: 45 }'],
    leading: ["{ leading: 'tight' }", '{ leading: 7 }'],
    tracking: ["{ tracking: 'wide' }"],
    textAlign: ["{ textAlign: 'center' }"],
    aspect: ["{ aspect: 'video' }", "{ aspect: 'square' }"],
    blur: ['{ blur: true }', "{ blur: 'sm' }"],
    grow: ['{ grow: true }'],
    shrink: ['{ shrink: true }'],
};

// ============================================================================
// WORD MATCH (a query no term holds whole)
// ============================================================================

/** What one key is found by: the words of its terms and prefix, and its examples. */
interface KeyText {
    words: Set<string>;
    examples: readonly string[];
}

/** Every indexed key's text, in index order. Built on the first word match. */
let keyTexts: Map<string, KeyText> | undefined;

/**
 * The text each key is found by, built once from the search index.
 * @returns The text, by sz key, in index order.
 */
function textByKey(): Map<string, KeyText> {
    if (keyTexts !== undefined) {
        return keyTexts;
    }
    keyTexts = new Map();
    for (const [term, szKeys] of SEARCH_INDEX) {
        for (const szKey of szKeys) {
            let text = keyTexts.get(szKey);
            if (text === undefined) {
                text = {
                    words: new Set(keyWords(PROPERTY_MAP[szKey] ?? '')),
                    examples: EXAMPLES[szKey] ?? [],
                };
                keyTexts.set(szKey, text);
            }
            for (const word of keyWords(term)) {
                text.words.add(word);
            }
        }
    }
    return keyTexts;
}

/**
 * The keys that carry the most words of a query, and for each the examples
 * that carry one, first.
 *
 * A word counts for a key when it is a word of one of the key's terms or of
 * its Tailwind prefix, or a word of one of its examples. Keys that carry
 * fewer words than the best key are left out, so `bg color` answers `bg`
 * (both words) and not `bgBlend` (one). Among the keys left, one whose own
 * name is made of the query's words comes first: `workBreak` answers `break`
 * before `breakAfter`.
 *
 * Cost: `k` keys times `w` query words, each a set lookup plus a pass over
 * the key's examples (two or three short strings); `k` is the size of the
 * index, a few hundred. A query with no word, or whose words no key carries,
 * answers nothing.
 *
 * @param words - The query's words.
 * @returns Up to 5 keys, each with its examples reordered: the keys the
 * query names whole, then the others, each group in index order.
 */
function matchWords(words: readonly string[]): Array<{ szKey: string; examples: string[] }> {
    let best = 1;
    let found: Array<{ szKey: string; examples: string[] }> = [];
    for (const [szKey, text] of textByKey()) {
        const exampleWords = text.examples.map(example => new Set(keyWords(example)));
        const carried = words.filter(
            word => text.words.has(word) || exampleWords.some(set => set.has(word)),
        ).length;
        if (carried < best) {
            continue;
        }
        if (carried > best) {
            best = carried;
            found = [];
        }
        const named = text.examples.filter((_, i) => words.some(word => exampleWords[i].has(word)));
        found.push({
            szKey,
            examples: [...named, ...text.examples.filter(example => !named.includes(example))],
        });
    }
    const named = found.filter(({ szKey }) => keyWords(szKey).every(word => words.includes(word)));
    return [...named, ...found.filter(key => !named.includes(key))].slice(0, 5);
}

// ============================================================================
// TERM MATCH (a query one term is, or holds)
// ============================================================================

/**
 * The keys of the term that is the query, or else of the terms that hold it.
 *
 * The scan for terms that hold the query stops once 5 keys are found, to
 * keep the answer short.
 *
 * @param query - The query, trimmed and lowercased.
 * @returns The keys, each once, in index order.
 */
function matchTerms(query: string): string[] {
    const exact = SEARCH_INDEX.get(query);
    if (exact) {
        return exact;
    }
    const found = new Set<string>();
    for (const [term, szKeys] of SEARCH_INDEX) {
        if (found.size >= 5) {
            break;
        }
        if (term.includes(query)) {
            for (const szKey of szKeys) {
                found.add(szKey);
            }
        }
    }
    return [...found];
}

// ============================================================================
// TOOL
// ============================================================================

export const lookupSchema = z.object({
    query: z
        .string()
        .describe(
            'CSS property name, sz key, variant name, search term, or a key a report called unknown. Examples: "background-color", "bg", "padding", "flex-direction", "has", "focus-visible", "transformGpu"',
        ),
});

/** Validated input type for the csszyx_lookup tool. */
export type LookupInput = z.infer<typeof lookupSchema>;

/**
 * Look up how a CSS property or keyword maps to an sz key.
 * @param input - The validated input object.
 * @returns MCP tool response with matching sz keys and usage examples.
 */
export function handleLookup(input: LookupInput): {
    content: Array<{ type: 'text'; text: string }>;
} {
    const query = input.query.trim().toLowerCase();

    const seen = new Set<string>();
    const results: Array<{
        szKey: string;
        tailwindPrefix: string;
        examples: string[];
        note?: string;
    }> = [];

    /**
     * Add an sz key to results if not already present.
     * @param szKey - The sz key to add.
     * @param examples - Its examples, in the order to show them.
     */
    function pushResult(szKey: string, examples: readonly string[] = EXAMPLES[szKey] ?? []): void {
        if (seen.has(szKey)) {
            return;
        }
        seen.add(szKey);
        const variant = PROPERTY_MAP[szKey] === undefined ? variantEntry(szKey) : undefined;
        if (variant !== undefined) {
            results.push({ szKey, ...variant });
            return;
        }
        results.push({
            szKey,
            tailwindPrefix: PROPERTY_MAP[szKey] ?? szKey,
            examples: examples.slice(0, 2),
        });
    }

    // 1 and 2. A term that is the query, or that holds it.
    for (const szKey of matchTerms(query)) {
        pushResult(szKey);
    }

    // 3. No term holds the query whole: rank the keys by the words they carry.
    if (results.length === 0) {
        for (const { szKey, examples } of matchWords([...new Set(keyWords(input.query))])) {
            pushResult(szKey, examples);
        }
    }

    // 4. No word matches either: the key one edit away, as the report's own
    // spelling hint finds it.
    const nearest = results.length === 0 ? suggestSzKey(input.query.trim()) : null;
    if (nearest !== null) {
        pushResult(nearest);
    }

    return {
        content: [
            {
                type: 'text' as const,
                text:
                    results.length > 0
                        ? JSON.stringify(
                              {
                                  query: input.query,
                                  results: results.slice(0, 8),
                                  ...(nearest !== null && {
                                      message: `No term or word matches "${input.query}"; \`${nearest}\` is the nearest key by spelling.`,
                                  }),
                              },
                              null,
                              2,
                          )
                        : JSON.stringify(
                              {
                                  query: input.query,
                                  results: [],
                                  message: `No mapping found for "${input.query}". Try a CSS property name (e.g. "padding") or sz key (e.g. "p").`,
                              },
                              null,
                              2,
                          ),
            },
        ],
    };
}
