/**
 * Tests for the CSSOM injector module.
 * Uses a simulated CSSStyleSheet environment.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { runtimeMessage } from '../../compiler/tests/engine-message.js';

import { generateCSSRule, variantKey } from '../src/css-generator.js';
import { cleanup, injectRule, isInjected, rewriteInjected } from '../src/injector.js';
import { compareKeys } from '../src/variants.js';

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
    // Forget the session's reports, which live on the page, not in a module.
    delete (globalThis as Record<symbol, unknown>)[Symbol.for('csszyx.reports')];
    _adoptedSheets = [];
    mockAdoptedSheets.length = 0;

    vi.stubGlobal('CSSStyleSheet', MockCSSStyleSheet);
    vi.stubGlobal('document', mockDocument);
});

afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
});

// ── injectRule ────────────────────────────────────────────────────────────────

/**
 * The rules of the one injected sheet, as text.
 *
 * @returns The rules, in cascade order.
 */
function injectedRules(): string[] {
    return (mockAdoptedSheets[0] as unknown as MockCSSStyleSheet).cssRules.map(r => r.cssText);
}

describe('injectRule', () => {
    it('adopts one sheet on first inject', () => {
        injectRule('p-4', '.p-4 { padding: calc(var(--spacing) * 4) }');
        expect(mockAdoptedSheets).toHaveLength(1);
    });

    it('does not double-inject same class', () => {
        injectRule('p-4', '.p-4 { padding: 1rem }');
        injectRule('p-4', '.p-4 { padding: 1rem }'); // duplicate

        expect(injectedRules().filter(r => r.includes('.p-4'))).toHaveLength(1);
    });

    it('isInjected returns true after inject', () => {
        expect(isInjected('p-4')).toBe(false);
        injectRule('p-4', '.p-4 { padding: 1rem }');
        expect(isInjected('p-4')).toBe(true);
    });

    it('marks class as injected even when cssRule is empty (unknown class)', () => {
        injectRule('unknown-class', '');
        expect(isInjected('unknown-class')).toBe(true);
    });
});

// ── cascade order ─────────────────────────────────────────────────────────────

describe("each rule goes in at its place in Tailwind's order", () => {
    it('puts a higher-ranked class after a lower one, whatever the call order', () => {
        for (const cls of ['lg:p-8', 'md:p-6', 'sm:p-4', 'p-2', 'focus:p-1', 'hover:p-3']) {
            injectRule(cls, generateCSSRule(cls), variantKey(cls));
        }

        // Each rule named by its utility: base, hover, focus, then the breakpoints.
        expect(injectedRules().map(rule => /p-\d/.exec(rule)?.[0])).toEqual([
            'p-2',
            'p-3',
            'p-1',
            'p-4',
            'p-6',
            'p-8',
        ]);
    });

    it('keeps two classes of one rank in the order they came', () => {
        injectRule('p-4', '.p-4 { padding: 1rem }');
        injectRule('m-4', '.m-4 { margin: 1rem }');

        expect(injectedRules()).toEqual(['.p-4 { padding: 1rem }', '.m-4 { margin: 1rem }']);
    });

    it('gives a class whose variant the table does not know no key', () => {
        expect(variantKey('nope:p-4')).toEqual([]);
        expect(variantKey('p-4')).toEqual([]);
    });

    it('orders a stack by its highest variant, then the next', () => {
        expect(compareKeys(variantKey('md:hover:p-4'), variantKey('md:p-4'))).toBeGreaterThan(0);
        expect(compareKeys(variantKey('hover:md:p-4'), variantKey('md:hover:p-4'))).toBe(0);
        expect(compareKeys(variantKey('lg:p-4'), variantKey('md:hover:p-4'))).toBeGreaterThan(0);
    });

    it('drops a rule the sheet refuses, and keeps the order of the rest', () => {
        injectRule('md:p-1', generateCSSRule('md:p-1'), variantKey('md:p-1'));
        const target = mockAdoptedSheets[0] as unknown as MockCSSStyleSheet;
        const insert = target.insertRule.bind(target);
        target.insertRule = (text: string, index: number) => {
            if (text === 'bad rule') throw new SyntaxError('refused');
            insert(text, index);
        };
        injectRule('bad', 'bad rule', [99]);
        injectRule('p-2', '.p-2 { padding: 2px }');

        expect(injectedRules().map(rule => /p-\d/.exec(rule)?.[0])).toEqual(['p-2', 'p-1']);
    });
});

describe('a page with no sheet to insert into', () => {
    it('marks the class injected and writes nothing, without a throw', () => {
        vi.stubGlobal('CSSStyleSheet', undefined);
        vi.stubGlobal('document', {
            head: { appendChild: vi.fn() },
            createElement: vi.fn(() => ({ id: '', remove: vi.fn(), sheet: null })),
        });

        expect(() => injectRule('p-4', '.p-4 { padding: 1rem }')).not.toThrow();
        expect(isInjected('p-4')).toBe(true);
    });

    it('adds one `<style>` element, however many classes go in, and cleanup takes it out', () => {
        const remove = vi.fn();
        const appendChild = vi.fn();
        vi.stubGlobal('CSSStyleSheet', undefined);
        vi.stubGlobal('document', {
            head: { appendChild },
            createElement: vi.fn(() => ({ id: '', remove, sheet: null })),
        });

        injectRule('p-4', '.p-4 { padding: 1rem }');
        injectRule('m-4', '.m-4 { margin: 1rem }');
        injectRule('p-2', '.p-2 { padding: 2px }');
        expect(appendChild).toHaveBeenCalledTimes(1);

        cleanup();
        expect(remove).toHaveBeenCalledTimes(1);
    });
});

// ── cleanup ───────────────────────────────────────────────────────────────────

describe('cleanup', () => {
    it('removes the csszyx sheet from adoptedStyleSheets', () => {
        injectRule('p-4', '.p-4 { padding: 1rem }');
        expect(mockAdoptedSheets).toHaveLength(1);

        cleanup();
        expect(mockAdoptedSheets).toHaveLength(0);
    });

    it('clears injected cache', () => {
        injectRule('p-4', '.p-4 { padding: 1rem }');
        expect(isInjected('p-4')).toBe(true);

        cleanup();
        expect(isInjected('p-4')).toBe(false);
    });

    it('allows re-injection after cleanup', () => {
        injectRule('p-4', '.p-4 { padding: 1rem }');
        cleanup();

        // Re-init happens on next inject
        injectRule('p-4', '.p-4 { padding: 1rem }');
        expect(isInjected('p-4')).toBe(true);
        expect(mockAdoptedSheets).toHaveLength(1);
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
            injectRule(`${prefix}-${i}`, '');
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
            ['--tw-leading', undefined],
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

    it('names each class whose declaration the browser dropped, once', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        injectRule('a', '.a { margin: calc(auto * -1) }');
        injectRule('b', '.b { margin: calc(auto * -1) }');
        injectRule('c', '.c { margin: 1px }');
        const lines = warn.mock.calls.map(([line]) => String(line));
        expect(lines).toHaveLength(2);
        expect(lines[0]).toContain('dynamic-rule-inert');
        expect(lines[0]).toContain('`margin`');
        expect(lines[1]).toContain('`b`');
        warn.mockRestore();
    });

    it('reads the style rule inside the at-rules a variant wraps it in', () => {
        /** A sheet that nests a rule in the `@media` blocks around it, as a browser does. */
        class GroupingSheet extends ReadingSheet {
            override insertRule(text: string, index: number): void {
                super.insertRule(text, index);
                let wrapped = this.cssRules[index] as unknown as Record<string, unknown>;
                for (const at of text.match(/@media[^{]*\{/g) ?? []) {
                    wrapped = { cssText: at, cssRules: [wrapped] };
                }
                this.cssRules[index] = wrapped as never;
            }
        }
        vi.stubGlobal('CSSStyleSheet', GroupingSheet);
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        injectRule(
            'dark:hover:m-a',
            '@media (prefers-color-scheme: dark) { @media (hover: hover) { .x:hover { margin: calc(auto * -1) } } }',
        );
        const lines = warn.mock.calls.map(([line]) => String(line));
        expect(lines).toHaveLength(1);
        expect(lines[0]).toContain('`margin`');
        warn.mockRestore();
    });

    it('names each theme variable the page does not define, and not a defined one or a --tw- one', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        injectRule('bg-red-500', '.bg-red-500 { background-color: var(--color-red-500) }');
        injectRule(
            'translate-x-4',
            '.translate-x-4 { --tw-translate-x: 1rem; translate: var(--tw-translate-x, 0) var(--tw-translate-y, 0) }',
        );
        injectRule('bg-blue-500', '.bg-blue-500 { background-color: var(--color-blue-500) }');
        injectRule('bg-sky-500', '.bg-sky-500 { background-color: var(--color-sky-500) }');
        await Promise.resolve();
        const lines = warn.mock.calls.map(([line]) => String(line));
        expect(lines).toHaveLength(2);
        expect(lines[0]).toContain('`--color-blue-500`');
        expect(lines[0]).toContain('theme(static)');
        expect(lines[1]).toContain('`--color-sky-500`');
        warn.mockRestore();
    });

    it('reads the root once for the rules of one task, and a variable found there once (TASK-13.85)', async () => {
        const read = vi.fn((name: string) =>
            name === '--color-red-500' ? 'oklch(63.7% 0.237 25.331)' : '',
        );
        const computed = vi.fn(() => ({ getPropertyValue: read }));
        vi.stubGlobal('getComputedStyle', computed);
        // Each read of the root flushes style.
        injectRule('bg-red-500', '.bg-red-500 { background-color: var(--color-red-500) }');
        injectRule(
            'hover:bg-red-500',
            '.hover\\:bg-red-500:hover { background-color: var(--color-red-500) }',
        );
        injectRule('p-4', '.p-4 { padding: 1rem }');
        expect(computed).not.toHaveBeenCalled();
        await Promise.resolve();
        expect(computed).toHaveBeenCalledTimes(1);
        expect(read).toHaveBeenCalledTimes(1);

        injectRule('text-red-500', '.text-red-500 { color: var(--color-red-500) }');
        await Promise.resolve();
        expect(computed).toHaveBeenCalledTimes(1);
    });

    it('names a missing variable once, reading the root once a task, and none if production is set before the read', async () => {
        const computed = vi.fn(() => ({ getPropertyValue: () => '' }));
        vi.stubGlobal('getComputedStyle', computed);
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        injectRule('bg-blue-500', '.bg-blue-500 { background-color: var(--color-blue-500) }');
        await Promise.resolve();
        injectRule('text-blue-500', '.text-blue-500 { color: var(--color-blue-500) }');
        injectRule('bg-sky-500', '.bg-sky-500 { background-color: var(--color-sky-500) }');
        await Promise.resolve();
        expect(computed).toHaveBeenCalledTimes(2);
        expect(warn).toHaveBeenCalledTimes(2);

        cleanup();
        warn.mockClear();
        injectRule('bg-lime-500', '.bg-lime-500 { background-color: var(--color-lime-500) }');
        vi.stubEnv('NODE_ENV', 'production');
        await Promise.resolve();
        expect(warn).not.toHaveBeenCalled();
        warn.mockRestore();
    });

    it('reads the root once a frame for the rules of several tasks', async () => {
        const frames: FrameRequestCallback[] = [];
        vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
            frames.push(callback);
            return frames.length;
        });
        const computed = vi.fn(() => ({ getPropertyValue: () => '' }));
        vi.stubGlobal('getComputedStyle', computed);
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        injectRule('bg-blue-500', '.bg-blue-500 { background-color: var(--color-blue-500) }');
        await Promise.resolve();
        injectRule('bg-sky-500', '.bg-sky-500 { background-color: var(--color-sky-500) }');
        await Promise.resolve();
        expect(computed).not.toHaveBeenCalled();
        expect(frames).toHaveLength(1);
        frames[0](0);
        expect(computed).toHaveBeenCalledTimes(1);
        expect(warn).toHaveBeenCalledTimes(2);
        warn.mockRestore();
    });

    it('writes the rules again for a new variant table without reporting them again', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        injectRule('p-4', '.p-4 { padding: 1rem }');
        // A class with no rule is still recorded as injected.
        injectRule('bg-2', '');
        rewriteInjected();
        expect(warn).not.toHaveBeenCalled();
        const listing = (
            globalThis as unknown as { __csszyx_dev?: { reports?(): { total: number } } }
        ).__csszyx_dev?.reports?.();
        expect(listing?.total ?? 0).toBe(0);
        warn.mockRestore();
    });

    it('reads nothing when a cleanup emptied the queue before the read', async () => {
        const computed = vi.fn(() => ({ getPropertyValue: () => '' }));
        vi.stubGlobal('getComputedStyle', computed);
        injectRule('bg-blue-500', '.bg-blue-500 { background-color: var(--color-blue-500) }');
        cleanup();
        await Promise.resolve();
        expect(computed).not.toHaveBeenCalled();
    });

    it('stays quiet in production', async () => {
        vi.stubEnv('NODE_ENV', 'production');
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        injectRule('a', '.a { margin: calc(auto * -1) }');
        injectRule('bg-blue-500', '.bg-blue-500 { background-color: var(--color-blue-500) }');
        await Promise.resolve();
        expect(warn).not.toHaveBeenCalled();
        warn.mockRestore();
    });
});
