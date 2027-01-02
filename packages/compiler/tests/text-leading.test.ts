/**
 * `text` and `leading` write a class each. Tailwind's `leading-*` sets
 * `--tw-leading`, which every `text-<size>` reads, so a size set later under a
 * variant keeps the line height. One class, `text-4xl/tight`, sets no variable:
 * `md:text-6xl` would take the line height of its own size.
 */
import { describe, expect, it, vi } from 'vitest';

import { escapeUnsafeChars } from '../../core/tests/helpers/sz-fuzz.js';
import { transform } from '../src/transform-core.js';
import { ENGINES } from './engine-parity-harness.js';

/** sz object and the className every lane writes for it. */
const CASES: ReadonlyArray<readonly [Record<string, unknown>, string]> = [
    [{ text: 'sm', leading: 6 }, 'text-sm leading-6'],
    [{ leading: 'tight', text: 'sm' }, 'leading-tight text-sm'],
    [{ text: '14px', leading: '[1.5]' }, 'text-[14px] leading-[1.5]'],
    [{ text: '--size', leading: '--l' }, 'text-(length:--size) leading-(--l)'],
    // A size under a variant keeps the line height of the base.
    [{ text: '4xl', leading: 'tight', md: { text: '6xl' } }, 'text-4xl leading-tight md:text-6xl'],
    [{ hover: { text: 'lg', leading: 7 } }, 'hover:text-lg hover:leading-7'],
    // A colour beside them changes neither.
    [{ text: '#f00', leading: 6 }, 'text-[#f00] leading-6'],
    [{ color: '--brand', text: 'sm', leading: 6 }, 'text-(--brand) text-sm leading-6'],
    // A variant that wants its own line height sets it.
    [
        { text: '4xl', leading: 'tight', md: { text: '6xl', leading: 'none' } },
        'text-4xl leading-tight md:text-6xl md:leading-none',
    ],
];

describe.each(CASES)('%j', (sz, expected) => {
    it('lowers in the runtime core', () => {
        const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
        try {
            expect(transform(sz).className).toBe(expected);
        } finally {
            spy.mockRestore();
        }
    });

    it.each(ENGINES)('lowers through the %s engine', (_name, engine) => {
        const source = `export const A = () => <div sz={${escapeUnsafeChars(JSON.stringify(sz))}} />;`;
        const { code = '' } = engine(source, { filename: '/p/src/TextLeading.tsx' });
        expect(code).toContain(`className="${expected}"`);
    });
});
