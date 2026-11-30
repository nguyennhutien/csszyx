/**
 * Branch coverage for generateDeclarations — the utility → CSS declaration map.
 *
 * The existing css-generator suite covers spacing/sizing/color; this exercises
 * the many remaining utility families (opacity, z, border, radius, type, layout,
 * transforms) and their special cases (none/auto/full/first/last/[arbitrary]).
 */
import { describe, expect, it } from 'vitest';

import { generateCSSRule, generateDeclarations, parseVariants } from '../src/css-generator.js';

describe('generateDeclarations — utility families', () => {
    it.each([
        // opacity
        ['opacity-50', 'opacity:'],
        ['opacity-[0.33]', 'opacity: 0.33'],
        // z-index
        ['z-10', 'z-index: 10'],
        ['z-auto', 'z-index: auto'],
        ['z-[100]', 'z-index: 100'],
        // border width
        ['border', 'border-width: 1px'],
        ['border-t', 'border-top-width: 1px'],
        ['border-x', 'border-inline-width: 1px'],
        ['border-2', 'border-width: 2px'],
        ['border-t-4', 'border-top-width: 4px'],
        // border radius
        ['rounded', 'border-radius: var(--radius)'],
        ['rounded-none', 'border-radius: 0'],
        ['rounded-full', 'calc(infinity * 1px)'],
        ['rounded-lg', 'border-radius: var(--radius-lg)'],
        ['rounded-t', 'border-top-left-radius'],
        ['rounded-tr', 'border-top-right-radius: var(--radius)'],
        ['rounded-t-lg', 'border-top-left-radius: var(--radius-lg)'],
        ['rounded-[4px]', 'border-radius: 4px'],
        // typography
        ['text-lg', 'font-size: var(--text-lg)'],
        ['text-[20px]', 'font-size: 20px'],
        ['leading-6', 'line-height:'],
        ['leading-[1.5]', 'line-height: 1.5'],
        ['tracking-wide', 'letter-spacing:'],
        ['tracking-[0.1em]', 'letter-spacing: 0.1em'],
        ['font-sans', 'font-family:'],
        ['font-[Arial]', 'font-family: Arial'],
        // effects
        ['shadow', 'box-shadow: var(--shadow)'],
        ['shadow-[0_1px_2px]', 'box-shadow: 0 1px 2px'],
        ['outline-none', 'outline-style: none'],
        ['outline-2', 'outline-width: 2px'],
        ['ring', '--tw-ring-shadow'],
        ['ring-2', '0 0 0 2px'],
        // flex item
        ['grow-0', 'flex-grow: 0'],
        ['shrink-0', 'flex-shrink: 0'],
        ['order-first', 'order: -9999'],
        ['order-last', 'order: 9999'],
        ['order-none', 'order: 0'],
        ['order-3', 'order: 3'],
        // grid
        ['columns-3', 'columns: 3'],
        ['grid-cols-3', 'grid-template-columns: repeat(3'],
        ['grid-cols-none', 'grid-template-columns: none'],
        ['grid-cols-subgrid', 'grid-template-columns: subgrid'],
        ['grid-cols-[1fr_2fr]', 'grid-template-columns: 1fr 2fr'],
        ['grid-rows-2', 'grid-template-rows: repeat(2'],
        ['col-span-2', 'grid-column: span 2'],
        ['col-span-full', 'grid-column: 1 / -1'],
        ['row-span-3', 'grid-row: span 3'],
        // transforms
        ['scale-x-50', '--tw-scale-x: 50%'],
        ['scale-y-75', '--tw-scale-y: 75%'],
        ['scale-50', 'scale:'],
        ['rotate-45', 'rotate: 45deg'],
        ['rotate-[3deg]', 'rotate: 3deg'],
        ['translate-x-4', 'translate:'],
        ['translate-y-4', 'translate:'],
        // transitions
        ['transition', 'transition-property:'],
        ['transition-all', 'transition-property: all'],
        ['transition-none', 'transition-property: none'],
        ['duration-300', 'transition-duration: 300ms'],
        ['duration-[2s]', 'transition-duration: 2s'],
        ['ease-linear', 'transition-timing-function:'],
        ['delay-150', 'transition-delay: 150ms'],
        ['delay-[1s]', 'transition-delay: 1s'],
        // colors (exercise the color-prefix loop across COLOR_PROPS)
        ['bg-red-500', 'background-color:'],
        ['text-white', 'color:'],
        ['fill-blue-500', 'fill:'],
        ['stroke-emerald-500', 'stroke:'],
        ['decoration-pink-500', 'text-decoration-color:'],
        ['border-t-red-500', 'border-top-color:'],
        // arbitrary property
        ['[mask-type:luminance]', 'mask-type: luminance'],
    ])('%s declares %s', (utility, expected) => {
        expect(generateDeclarations(utility)).toContain(expected);
    });
});

describe('variants by the default table', () => {
    it('appends a pseudo-class, stacked in the order written', () => {
        expect(generateCSSRule('focus:hover:bg-red-500')).toContain(
            '.focus\\:hover\\:bg-red-500:focus:hover {',
        );
    });

    it('writes dark in Tailwind’s media query, and light on an ancestor', () => {
        expect(generateCSSRule('dark:text-white')).toBe(
            '@media (prefers-color-scheme: dark) { .dark\\:text-white { color: var(--color-white) } }',
        );
        expect(generateCSSRule('light:text-black')).toMatch(/^\.light \.light\\:text-black \{/);
    });

    it('wraps a breakpoint in its query, a max- one below it', () => {
        expect(generateCSSRule('md:p-4')).toMatch(/^@media \(width >= 48rem\) \{/);
        expect(generateCSSRule('max-lg:p-4')).toMatch(/^@media \(width < 64rem\) \{/);
    });

    it('writes no rule for a variant the table has no rule for', () => {
        expect(generateCSSRule('aria-checked:opacity-50')).toBe('');
        expect(parseVariants('aria-checked:opacity-50')).toEqual({
            variants: ['aria-checked'],
            utility: 'opacity-50',
        });
    });
});

describe('generateCSSRule — nested variants', () => {
    it('appends a pseudo-class suffix to the selector', () => {
        const rule = generateCSSRule('hover:opacity-50');
        expect(rule).toContain(':hover {');
        expect(rule).toContain('opacity: 50%');
    });

    it('wraps a dark-mode rule in its media query', () => {
        const rule = generateCSSRule('dark:opacity-50');
        expect(rule).toMatch(/^@media \(prefers-color-scheme: dark\) \{ \.dark\\:opacity-50 \{/);
        expect(rule).toContain('opacity: 50%');
    });
});

describe('generateCSSRule', () => {
    it('wraps declarations in a selector for a known utility', () => {
        expect(generateCSSRule('opacity-50')).toBe('.opacity-50 { opacity: 50% }');
    });

    it('escapes special characters in the class selector', () => {
        const rule = generateCSSRule('rounded-[4px]');
        expect(rule).toContain('border-radius: 4px');
        expect(rule).toMatch(/^\.rounded-\\?\[4px\\?\]/);
    });

    it('returns an empty string for an unknown utility', () => {
        expect(generateCSSRule('definitely-not-a-utility-xyz')).toBe('');
        expect(generateDeclarations('definitely-not-a-utility-xyz')).toBe('');
    });
});

describe('a value named like an Object.prototype member', () => {
    // Read as a word: no table names it, so it takes the path any unknown
    // word takes, never the prototype's function as a declaration value.
    it.each(['constructor', 'toString', 'hasOwnProperty', 'valueOf'])('%s', name => {
        for (const utility of [
            `leading-${name}`,
            `tracking-${name}`,
            `font-${name}`,
            `w-${name}`,
            `ease-${name}`,
            `rounded-${name}`,
            name,
        ]) {
            expect(generateDeclarations(utility) ?? '').not.toMatch(/\[native code\]|\[object /);
        }
        expect(parseVariants(`${name}:p-4`).pseudoSuffix ?? '').not.toMatch(/\[native code\]/);
    });
});
