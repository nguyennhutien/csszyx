/**
 * Rules `dynamic()` writes as Tailwind writes them, one block per cause the
 * two-way sweep found (`tailwind-oracle/tests/dynamic-arbitrary-value.test.ts`,
 * TASK-13.64). Each expected rule is the one Tailwind 4.3.3 writes for the
 * class, with a fallback where Tailwind registers the variable's initial
 * value, since `dynamic()` registers none.
 */
import { describe, expect, it } from 'vitest';

import { generateCSSRule, generateDeclarations } from '../src/css-generator.js';

describe('`!important`, trailing or leading', () => {
    it.each([
        ['mt-4!', 'margin-top: calc(var(--spacing) * 4) !important'],
        ['!mt-4', 'margin-top: calc(var(--spacing) * 4) !important'],
        ['-mt-4!', 'margin-top: calc(var(--spacing) * -4) !important'],
        ['mt-[3px]!', 'margin-top: 3px !important'],
        ['bg-red-500!', 'background-color: var(--color-red-500) !important'],
        ['w-(--x)!', 'width: var(--x) !important'],
        [
            'text-sm!',
            'font-size: var(--text-sm) !important; line-height: var(--tw-leading, var(--text-sm--line-height)) !important',
        ],
    ])('%s', (utility, declarations) => {
        expect(generateDeclarations(utility)).toBe(declarations);
    });

    it('keeps `!` in the selector, after any variant', () => {
        expect(generateCSSRule('hover:mt-4!')).toBe(
            '.hover\\:mt-4\\!:hover { margin-top: calc(var(--spacing) * 4) !important }',
        );
        expect(generateCSSRule('!mt-4')).toBe(
            '.\\!mt-4 { margin-top: calc(var(--spacing) * 4) !important }',
        );
    });

    it('reads one `!` only, and keeps a `;` inside a value', () => {
        expect(generateDeclarations('!mt-4!')).toBe('');
        expect(generateDeclarations('mt-4!!')).toBe('');
        expect(generateDeclarations("font-['a;_b']!")).toBe("font-family: 'a; b' !important");
        expect(generateDeclarations('bg-[url(data:a;b)]!')).toBe(
            'background-image: url(data:a;b) !important',
        );
    });

    it('writes no rule for an important arbitrary property, as for any', () => {
        expect(generateCSSRule('[color:red]!')).toBe('');
    });
});
