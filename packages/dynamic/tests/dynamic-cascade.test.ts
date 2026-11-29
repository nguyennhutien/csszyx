// @vitest-environment jsdom
/**
 * A runtime class beside a built class of the same `dynamic()` call
 * (TASK-13.72). Injected rules are unlayered, so they beat every built
 * utility; a built class that Tailwind orders after the runtime one gets a
 * copy in the runtime sheet, scoped to elements carrying the runtime class,
 * at its own place in the order.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { scopedCopyRule } from '../src/css-generator.js';
import { cleanup, dynamic, preloadManifest } from '../src/index.js';

afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
});

/**
 * Serve a manifest of built classes.
 *
 * @param classes - The built classes.
 * @param mangleMap - Original to mangled names, for a mangled build.
 */
async function built(classes: string[], mangleMap?: Record<string, string>): Promise<void> {
    vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
            ok: true,
            json: () => Promise.resolve({ version: '1.0.0', buildId: 't', classes, mangleMap }),
        }),
    );
    await preloadManifest('/csszyx-manifest.json');
}

/** @returns The runtime sheet's rules, in order. */
function rules(): string[] {
    const style = document.getElementById('__csszyx_dynamic__') as HTMLStyleElement | null;
    return [...(style?.sheet?.cssRules ?? [])].map(rule => rule.cssText.replaceAll(/\s+/g, ' '));
}

describe('dynamic() beside a built class of the same call', () => {
    it('copies a built breakpoint class after the runtime base class it outranks', async () => {
        await built(['md:p-8']);
        expect(dynamic({ p: 4, md: { p: 8 } })).toBe('p-4 md:p-8');
        const sheet = rules();
        expect(sheet).toHaveLength(2);
        expect(sheet[0]).toContain('.p-4 {');
        expect(sheet[1]).toContain(String.raw`.md\:p-8:where(.p-4)`);
        expect(sheet[1]).toMatch(/^@media/);
    });

    it('scopes the copy to the mangled name the element carries', async () => {
        await built(['md:p-8'], { 'md:p-8': 'q0' });
        expect(dynamic({ p: 4, md: { p: 8 } })).toBe('p-4 q0');
        expect(rules()[1]).toContain('.q0:where(.p-4)');
    });

    it('copies a built hover class above a runtime base class on a shorthand it overlaps', async () => {
        await built(['hover:px-8']);
        dynamic({ p: 4, hover: { px: 8 } });
        expect(rules()[1]).toContain(String.raw`.hover\:px-8:where(.p-4):hover`);
    });

    it('reads a custom property Tailwind sets as the property it feeds', async () => {
        await built(['md:translate-x-8']);
        dynamic({ translateX: 4, md: { translateX: 8 } });
        expect(rules()[1]).toContain(String.raw`.md\:translate-x-8:where(.translate-x-4)`);
    });

    it.each([
        ['a built class the runtime one outranks', ['p-4'], { p: 4, md: { p: '[13px]' } }],
        ['a built class of the same variant', ['px-8'], { p: '[13px]', px: 8 }],
        ['a built class on another property', ['md:bg-red-500'], { p: 4, md: { bg: 'red-500' } }],
    ])('copies nothing for %s', async (_, classes, sz) => {
        await built(classes);
        dynamic(sz);
        expect(rules()).toHaveLength(1);
    });

    it('copies once per pair however often the call runs', async () => {
        await built(['md:p-8']);
        dynamic({ p: 4, md: { p: 8 } });
        dynamic({ p: 4, md: { p: 8 } });
        expect(rules()).toHaveLength(2);
    });

    // The class is built: a copy the generator cannot write is no
    // diagnostic, the built rule stands.
    it.each(['nope:p-4', 'md:[color:red]', 'md:not-a-utility'])(
        'writes no copy and no diagnostic for %s',
        cls => {
            const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
            expect(scopedCopyRule(cls, cls, 'p-4')).toBe('');
            expect(warn).not.toHaveBeenCalled();
            warn.mockRestore();
        },
    );
});
