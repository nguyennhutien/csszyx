import { describe, expect, it } from 'vitest';

import { handleLookup } from '../src/tools/lookup';

interface LookupResult {
    szKey: string;
    tailwindPrefix: string;
    examples: string[];
    note?: string;
}

/**
 * The results of one lookup.
 *
 * @param query - What an agent asks.
 * @returns The results, in order.
 */
function lookup(query: string): LookupResult[] {
    return JSON.parse(handleLookup({ query }).content[0].text).results;
}

describe('csszyx_lookup — variants', () => {
    it.each(['has', 'group', 'peer', 'not', 'data', 'aria', 'supports'])(
        'finds the %s variant with a computed example',
        key => {
            const [hit] = lookup(key);
            expect(hit.szKey).toBe(key);
            expect(hit.examples.length).toBeGreaterThan(0);
            for (const example of hit.examples) expect(example).toMatch(/^\{ .* \} → \S+/);
        },
    );

    it('shows both spellings of a state with has, and says what the nested one means', () => {
        const [hit] = lookup('has');
        expect(hit.examples).toEqual([
            "{ has: { checked: { bg: 'green-50' } } } → has-checked:bg-green-50",
            "{ has: { '[input:disabled]': { opacity: 50 } } } → has-[input:disabled]:opacity-50",
            '{ disabled: { has: { input: { opacity: 50 } } } } → disabled:has-[input]:opacity-50',
        ]);
        expect(hit.note).toContain('has: { input: { disabled: … } }');
        expect(hit.note).toContain('this element');
    });

    it('finds a state variant by its CSS spelling and answers with the typed key', () => {
        for (const query of ['focus-visible', 'focusVisible']) {
            const [hit] = lookup(query);
            expect(hit).toEqual({
                szKey: 'focusVisible',
                tailwindPrefix: 'focus-visible',
                examples: ['{ focusVisible: { p: 4 } } → focus-visible:p-4'],
            });
        }
    });

    it('answers "variant" with the variants that take a nested target', () => {
        expect(lookup('variant').map(hit => hit.szKey)).toEqual([
            'group',
            'peer',
            'has',
            'not',
            'data',
            'aria',
            'supports',
        ]);
    });

    it('keeps a property lookup as it was', () => {
        expect(lookup('bg')[0]).toMatchObject({ szKey: 'bg', tailwindPrefix: 'bg' });
    });
});
