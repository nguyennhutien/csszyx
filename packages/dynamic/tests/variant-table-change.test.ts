// @vitest-environment jsdom
/**
 * A variant table that arrives after rules went in (TASK-13.80): the build
 * rewrites the table module when the project's Tailwind changes, and a dev
 * server runs it again. Each injected rule is written again from the new
 * table, at the new table's place in the order.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, dynamic, preloadManifest, registerVariantTable } from '../src/index.js';
import { __resetVariantTableForTests, type VariantTable } from '../src/variants.js';

afterEach(() => {
    cleanup();
    __resetVariantTableForTests();
    vi.unstubAllGlobals();
});

/**
 * Serve a manifest of built classes.
 *
 * @param classes - The built classes.
 */
async function built(classes: string[]): Promise<void> {
    vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
            ok: true,
            json: () => Promise.resolve({ version: '1.0.0', buildId: 't', classes }),
        }),
    );
    await preloadManifest('/csszyx-manifest.json');
}

/** @returns The runtime sheet's rules, in order. */
function rules(): string[] {
    const style = document.getElementById('__csszyx_dynamic__') as HTMLStyleElement | null;
    return [...(style?.sheet?.cssRules ?? [])].map(rule => rule.cssText.replaceAll(/\s+/g, ' '));
}

/** A project that moved `md` past `lg` and has no `hover`. */
const NEXT: VariantTable = {
    f: 1,
    i: 0,
    p: '',
    s: {
        lg: [0, '', '', '@media (width >= 30rem)'],
        md: [1, '', '', '@media (width >= 50rem)'],
    },
    g: {},
};

describe('a variant table registered after rules went in', () => {
    it('writes each injected rule again from the new table, in its order', async () => {
        await built([]);
        dynamic({ md: { p: 4 }, lg: { p: 2 }, hover: { p: 1 } });
        expect(rules().map(rule => rule.slice(0, 26))).toEqual([
            '@media (hover: hover) { .h',
            '@media (width >= 48rem) { ',
            '@media (width >= 64rem) { ',
        ]);

        registerVariantTable(NEXT);

        // `hover` is no variant of the new table: its rule goes.
        expect(rules()).toEqual([
            String.raw`@media (width >= 30rem) { .lg\:p-2 { padding: calc(var(--spacing) * 2); } }`,
            String.raw`@media (width >= 50rem) { .md\:p-4 { padding: calc(var(--spacing) * 4); } }`,
        ]);
        // A class after the change goes in at the new table's place.
        dynamic({ p: 3 });
        expect(rules()[0]).toContain('.p-3 {');
        expect(rules()).toHaveLength(3);
    });

    it('writes the copy of a built class again under the new table, with no call (TASK-13.96)', async () => {
        await built(['md:p-8']);
        dynamic({ p: 4, md: { p: 8 } });
        expect(rules()[1]).toContain('(width >= 48rem)');

        // A mounted element keeps its classes: no call runs after the change.
        registerVariantTable(NEXT);
        expect(rules()).toHaveLength(2);
        expect(rules()[1]).toContain('(width >= 50rem)');
        expect(rules()[1]).toContain(String.raw`.md\:p-8:where(.p-4)`);

        // The next call adds no second copy.
        dynamic({ p: 4, md: { p: 8 } });
        expect(rules()).toHaveLength(2);
    });

    it('drops the copy a new table orders before the runtime class, and writes it back after', async () => {
        await built(['lg:p-8']);
        dynamic({ md: { p: 4 }, lg: { p: 8 } });
        expect(rules()).toHaveLength(2);

        // `lg` before `md`: the built class no longer outranks the runtime one.
        registerVariantTable(NEXT);
        expect(rules()).toHaveLength(1);

        registerVariantTable({
            ...NEXT,
            s: {
                md: [0, '', '', '@media (width >= 50rem)'],
                lg: [1, '', '', '@media (width >= 60rem)'],
            },
        });
        expect(rules()).toHaveLength(2);
        expect(rules()[1]).toContain(String.raw`.lg\:p-8:where(.md\:p-4)`);
    });

    it('adds no sheet for a table that arrives before any rule', () => {
        registerVariantTable(NEXT);
        expect(document.getElementById('__csszyx_dynamic__')).toBeNull();
    });

    it('writes nothing for a table it does not take', async () => {
        await built([]);
        dynamic({ md: { p: 4 } });
        const before = rules();

        registerVariantTable({ ...NEXT, f: 2 } as unknown as VariantTable);
        expect(rules()).toEqual(before);
    });
});
