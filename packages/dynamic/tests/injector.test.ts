/**
 * Tests for the CSSOM injector module.
 * Uses a simulated CSSStyleSheet environment.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { runtimeMessage } from '../../compiler/tests/engine-message.js';

import type { Tier } from '../src/css-generator.js';
import { cleanup, injectRule, isInjected, resolveTier, TIER_ORDER } from '../src/injector.js';

// ── Mock constructable stylesheets ────────────────────────────────────────────

/**
 *
 */
class MockCSSStyleSheet {
    cssRules: Array<{ cssText: string }> = [];
    /**
     * @param text - CSS rule text to insert
     * @param index - position in cssRules at which to insert the rule
     */
    insertRule(text: string, index: number): void {
        this.cssRules.splice(index, 0, { cssText: text });
    }
}

// Track the current value of adoptedStyleSheets via the mock document object.
// The injector does `document.adoptedStyleSheets = [...]` (assignment), so we
// must use a getter/setter to capture that and update mockAdoptedSheets in place.
let _adoptedSheets: MockCSSStyleSheet[] = [];
const mockAdoptedSheets: MockCSSStyleSheet[] = [];

const mockDocument = {
    get adoptedStyleSheets() {
        return _adoptedSheets;
    },
    set adoptedStyleSheets(val: MockCSSStyleSheet[]) {
        _adoptedSheets = val;
        // Keep mockAdoptedSheets in sync so tests can reference it
        mockAdoptedSheets.length = 0;
        mockAdoptedSheets.push(...val);
    },
    head: { appendChild: vi.fn() },
    createElement: vi.fn(() => ({
        id: '',
        remove: vi.fn(),
        sheet: { insertRule: vi.fn(), cssRules: [] },
    })),
};

beforeEach(() => {
    _adoptedSheets = [];
    mockAdoptedSheets.length = 0;

    vi.stubGlobal('CSSStyleSheet', MockCSSStyleSheet);
    vi.stubGlobal('document', mockDocument);
});

afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
});

// ── resolveTier ───────────────────────────────────────────────────────────────

describe('resolveTier', () => {
    it('returns base for non-breakpoint class', () => {
        expect(resolveTier('p-4')).toBe('base');
        expect(resolveTier('bg-blue-500')).toBe('base');
        expect(resolveTier('flex')).toBe('base');
    });

    it('returns base for hover variant (not a breakpoint)', () => {
        expect(resolveTier('hover:bg-blue-500')).toBe('base');
    });

    it('returns base for dark variant', () => {
        expect(resolveTier('dark:bg-gray-900')).toBe('base');
    });

    it('returns sm for sm:p-4', () => {
        expect(resolveTier('sm:p-4')).toBe('sm');
    });

    it('returns lg for lg:p-8', () => {
        expect(resolveTier('lg:p-8')).toBe('lg');
    });

    it('returns max-sm for max-sm:p-4', () => {
        expect(resolveTier('max-sm:p-4')).toBe('max-sm');
    });

    it('returns first breakpoint segment for stacked sm:hover:', () => {
        expect(resolveTier('sm:hover:bg-blue-600')).toBe('sm');
    });
});

// ── TIER_ORDER ────────────────────────────────────────────────────────────────

describe('TIER_ORDER cascade ordering', () => {
    it('has 21 tiers', () => {
        expect(TIER_ORDER).toHaveLength(21);
    });

    it('base is first (index 0)', () => {
        expect(TIER_ORDER[0]).toBe('base');
    });

    it('sm comes before md comes before lg (ascending min-width)', () => {
        const smIdx = TIER_ORDER.indexOf('sm');
        const mdIdx = TIER_ORDER.indexOf('md');
        const lgIdx = TIER_ORDER.indexOf('lg');
        expect(smIdx).toBeLessThan(mdIdx);
        expect(mdIdx).toBeLessThan(lgIdx);
    });

    it('max-2xl comes before max-sm (descending for max-width)', () => {
        // max-sm must have HIGHER index (later in array = wins at small viewport)
        const max2xlIdx = TIER_ORDER.indexOf('max-2xl');
        const maxSmIdx = TIER_ORDER.indexOf('max-sm');
        expect(max2xlIdx).toBeLessThan(maxSmIdx);
    });

    it('container @sm before @md before @lg', () => {
        const smIdx = TIER_ORDER.indexOf('@sm');
        const mdIdx = TIER_ORDER.indexOf('@md');
        const lgIdx = TIER_ORDER.indexOf('@lg');
        expect(smIdx).toBeLessThan(mdIdx);
        expect(mdIdx).toBeLessThan(lgIdx);
    });

    it('@max-2xl comes before @max-sm', () => {
        const max2xlIdx = TIER_ORDER.indexOf('@max-2xl');
        const maxSmIdx = TIER_ORDER.indexOf('@max-sm');
        expect(max2xlIdx).toBeLessThan(maxSmIdx);
    });
});

// ── injectRule ────────────────────────────────────────────────────────────────

describe('injectRule', () => {
    it('initializes 21 adopted stylesheets on first inject', () => {
        injectRule('p-4', '.p-4 { padding: calc(var(--spacing) * 4) }', 'base');
        expect(mockAdoptedSheets).toHaveLength(21);
    });

    it('injects rule into correct sheet by tier', () => {
        injectRule('p-4', '.p-4 { padding: 1rem }', 'base');
        injectRule('sm:p-4', '.sm\\:p-4 { padding: 1rem }', 'sm');

        // Base sheet is index 0, sm sheet is index 1
        const baseSheet = mockAdoptedSheets[0] as unknown as MockCSSStyleSheet;
        const smSheet = mockAdoptedSheets[1] as unknown as MockCSSStyleSheet;

        expect(baseSheet.cssRules.some(r => r.cssText.includes('.p-4'))).toBe(true);
        expect(smSheet.cssRules.length).toBeGreaterThan(0);
    });

    it('wraps non-base tier rules in @media', () => {
        injectRule('sm:p-4', '.sm\\:p-4 { padding: 1rem }', 'sm');

        const smSheet = mockAdoptedSheets[1] as unknown as MockCSSStyleSheet;
        const rule = smSheet.cssRules[0];
        expect(rule.cssText).toBe('@media (width >= 40rem) { .sm\\:p-4 { padding: 1rem } }');
    });

    it('wraps max-sm tier in a media query that excludes the breakpoint, as Tailwind does', () => {
        injectRule('max-sm:p-4', '.max-sm\\:p-4 { padding: 1rem }', 'max-sm');

        const maxSmIdx = TIER_ORDER.indexOf('max-sm');
        const maxSmSheet = mockAdoptedSheets[maxSmIdx] as unknown as MockCSSStyleSheet;
        expect(maxSmSheet.cssRules[0].cssText).toBe(
            '@media (width < 40rem) { .max-sm\\:p-4 { padding: 1rem } }',
        );
    });

    it('does not double-inject same class', () => {
        injectRule('p-4', '.p-4 { padding: 1rem }', 'base');
        injectRule('p-4', '.p-4 { padding: 1rem }', 'base'); // duplicate

        const baseSheet = mockAdoptedSheets[0] as unknown as MockCSSStyleSheet;
        const p4Rules = baseSheet.cssRules.filter(r => r.cssText.includes('.p-4'));
        expect(p4Rules).toHaveLength(1);
    });

    it('isInjected returns true after inject', () => {
        expect(isInjected('p-4')).toBe(false);
        injectRule('p-4', '.p-4 { padding: 1rem }', 'base');
        expect(isInjected('p-4')).toBe(true);
    });

    it('marks class as injected even when cssRule is empty (unknown class)', () => {
        injectRule('unknown-class', '', 'base');
        expect(isInjected('unknown-class')).toBe(true);
    });
});

// ── container query tiers ────────────────────────────────────────────────────

describe('injectRule — container query tiers', () => {
    it('wraps a @sm container tier at the container size, not the viewport breakpoint', () => {
        injectRule('@sm:flex', '.\\@sm\\:flex { display: flex }', '@sm');

        const idx = TIER_ORDER.indexOf('@sm');
        const sheet = mockAdoptedSheets[idx] as unknown as MockCSSStyleSheet;
        expect(sheet.cssRules[0].cssText).toBe(
            '@container (width >= 24rem) { .\\@sm\\:flex { display: flex } }',
        );
    });

    it('wraps a @max-sm container tier below the container size', () => {
        injectRule('@max-sm:flex', '.\\@max-sm\\:flex { display: flex }', '@max-sm');

        const idx = TIER_ORDER.indexOf('@max-sm');
        const sheet = mockAdoptedSheets[idx] as unknown as MockCSSStyleSheet;
        expect(sheet.cssRules[0].cssText).toBe(
            '@container (width < 24rem) { .\\@max-sm\\:flex { display: flex } }',
        );
    });
});

// ── malformed / unknown tier fallback ───────────────────────────────────────

describe('injectRule — defensive fallback for an unrecognized tier', () => {
    // These simulate a corrupted or future-format tier value reaching the
    // injector (e.g. a stale manifest built against a newer css-generator
    // that added a tier this version doesn't know). The rule must still land
    // somewhere (the base sheet) rather than being silently dropped.
    it('falls back to the base sheet, unwrapped, for an unknown container tier', () => {
        injectRule('x', '.x { color: red }', '@bogus' as Tier);

        const baseSheet = mockAdoptedSheets[0] as unknown as MockCSSStyleSheet;
        expect(baseSheet.cssRules[0].cssText).toBe('.x { color: red }');
    });

    it('falls back to the base sheet, unwrapped, for an unknown viewport tier', () => {
        injectRule('y', '.y { color: blue }', 'zzz' as Tier);

        const baseSheet = mockAdoptedSheets[0] as unknown as MockCSSStyleSheet;
        expect(baseSheet.cssRules[0].cssText).toBe('.y { color: blue }');
    });
});

// ── cleanup ───────────────────────────────────────────────────────────────────

describe('cleanup', () => {
    it('removes all csszyx sheets from adoptedStyleSheets', () => {
        injectRule('p-4', '.p-4 { padding: 1rem }', 'base');
        expect(mockAdoptedSheets).toHaveLength(21);

        cleanup();
        expect(mockAdoptedSheets).toHaveLength(0);
    });

    it('clears injected cache', () => {
        injectRule('p-4', '.p-4 { padding: 1rem }', 'base');
        expect(isInjected('p-4')).toBe(true);

        cleanup();
        expect(isInjected('p-4')).toBe(false);
    });

    it('allows re-injection after cleanup', () => {
        injectRule('p-4', '.p-4 { padding: 1rem }', 'base');
        cleanup();

        // Re-init happens on next inject
        injectRule('p-4', '.p-4 { padding: 1rem }', 'base');
        expect(isInjected('p-4')).toBe(true);
        expect(mockAdoptedSheets).toHaveLength(21);
    });
});

// ── unbounded-growth warning ──────────────────────────────────────────────────

describe('injected-class growth warning', () => {
    // Empty cssRule still marks the class as injected but skips CSSOM work,
    // so crossing the threshold in a test stays cheap.
    /**
     * Injects `count` unique classes without touching the CSSOM.
     * @param count - how many unique class names to inject
     * @param prefix - class-name prefix to keep batches disjoint
     */
    function injectUnique(count: number, prefix: string): void {
        for (let i = 0; i < count; i++) {
            injectRule(`${prefix}-${i}`, '', 'base');
        }
    }

    it('warns once when unique injected classes cross the threshold', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

        injectUnique(4999, 'a');
        expect(warn).not.toHaveBeenCalled();

        injectUnique(2, 'b');
        expect(warn.mock.calls).toEqual([
            [
                runtimeMessage(
                    'dynamic-injection-growth',
                    '`dynamic()` has injected 5000 or more unique classes this session, and injected CSS rules are never removed, so the CSSOM keeps growing and style recalculation slows.',
                    'help: drive continuously changing values, such as a width that changes every animation frame, through a CSS variable instead.',
                ),
            ],
        ]);

        // Growth past the threshold stays quiet — one nudge per session.
        injectUnique(100, 'c');
        expect(warn).toHaveBeenCalledOnce();

        warn.mockRestore();
    });

    it('re-arms the warning after cleanup starts a new session', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

        injectUnique(5001, 'a');
        expect(warn).toHaveBeenCalledOnce();

        cleanup();
        injectUnique(5001, 'b');
        expect(warn).toHaveBeenCalledTimes(2);

        warn.mockRestore();
    });
});

// ── Registered custom properties ──────────────────────────────────────────────

describe('the custom properties a rule reads, registered as Tailwind registers them', () => {
    it('registers each once, not inherited, with its initial value, before the first rule', () => {
        const registerProperty = vi.fn();
        vi.stubGlobal('CSS', { registerProperty });
        injectRule('translate-x-4', '.translate-x-4 { --tw-translate-x: 1rem }');
        injectRule('translate-y-4', '.translate-y-4 { --tw-translate-y: 1rem }');
        const names = registerProperty.mock.calls.map(([definition]) => definition.name);
        expect(new Set(names).size).toBe(names.length);
        for (const [name, initialValue] of [
            ['--tw-translate-x', '0'],
            ['--tw-scale-y', '1'],
            ['--tw-border-spacing-x', '0'],
            ['--tw-divide-y-reverse', '0'],
            ['--tw-border-style', 'solid'],
        ]) {
            expect(registerProperty).toHaveBeenCalledWith(
                expect.objectContaining({ name, inherits: false, initialValue }),
            );
        }
    });

    it('still injects when a property is already registered, or the API is missing', () => {
        vi.stubGlobal('CSS', {
            registerProperty: () => {
                throw new Error('InvalidModificationError');
            },
        });
        injectRule('p-4', '.p-4 { padding: 1rem }');
        expect(mockAdoptedSheets[0]?.cssRules.map(rule => rule.cssText)).toContain(
            '.p-4 { padding: 1rem }',
        );
        cleanup();
        vi.stubGlobal('CSS', undefined);
        injectRule('p-8', '.p-8 { padding: 2rem }');
        expect(isInjected('p-8')).toBe(true);
    });
});

// ── A rule that does not apply ───────────────────────────────────────────────

describe('development says when an injected rule does not apply', () => {
    /** A sheet whose rules keep only the declarations a browser would. */
    class ReadingSheet extends MockCSSStyleSheet {
        override cssRules: Array<{
            cssText: string;
            style: { getPropertyValue(name: string): string };
        }> = [];
        override insertRule(text: string, index: number): void {
            const kept = new Map<string, string>();
            for (const part of text
                .slice(text.indexOf('{') + 1, text.lastIndexOf('}'))
                .split(';')) {
                const [name, value] = part.split(/:(.*)/s).map(side => side?.trim() ?? '');
                if (name && value && !value.includes('auto *')) kept.set(name, value);
            }
            this.cssRules.splice(index, 0, {
                cssText: text,
                style: { getPropertyValue: name => kept.get(name) ?? '' },
            });
        }
    }

    beforeEach(() => {
        vi.stubGlobal('CSSStyleSheet', ReadingSheet);
        vi.stubEnv('NODE_ENV', 'development');
        vi.stubGlobal('getComputedStyle', () => ({
            getPropertyValue: (name: string) =>
                name === '--color-red-500' ? 'oklch(63.7% 0.237 25.331)' : '',
        }));
        mockDocument.documentElement = {};
    });

    afterEach(() => {
        vi.unstubAllEnvs();
    });

    it('names a declaration the browser dropped, once', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        injectRule('a', '.a { margin: calc(auto * -1) }');
        injectRule('b', '.b { margin: calc(auto * -1) }');
        injectRule('c', '.c { margin: 1px }');
        const lines = warn.mock.calls.map(([line]) => String(line));
        expect(lines).toHaveLength(1);
        expect(lines[0]).toContain('dynamic-rule-inert');
        expect(lines[0]).toContain('`margin`');
        warn.mockRestore();
    });

    it('names a theme variable the page does not define, once, and not a defined one or a --tw- one', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        injectRule('bg-red-500', '.bg-red-500 { background-color: var(--color-red-500) }');
        injectRule(
            'translate-x-4',
            '.translate-x-4 { --tw-translate-x: 1rem; translate: var(--tw-translate-x, 0) var(--tw-translate-y, 0) }',
        );
        injectRule('bg-blue-500', '.bg-blue-500 { background-color: var(--color-blue-500) }');
        injectRule('bg-sky-500', '.bg-sky-500 { background-color: var(--color-sky-500) }');
        const lines = warn.mock.calls.map(([line]) => String(line));
        expect(lines).toHaveLength(1);
        expect(lines[0]).toContain('`--color-blue-500`');
        expect(lines[0]).toContain('theme(static)');
        warn.mockRestore();
    });

    it('stays quiet in production', () => {
        vi.stubEnv('NODE_ENV', 'production');
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        injectRule('a', '.a { margin: calc(auto * -1) }');
        injectRule('bg-blue-500', '.bg-blue-500 { background-color: var(--color-blue-500) }');
        expect(warn).not.toHaveBeenCalled();
        warn.mockRestore();
    });
});
