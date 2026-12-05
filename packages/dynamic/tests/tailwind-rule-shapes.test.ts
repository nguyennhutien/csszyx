/**
 * Rules `dynamic()` writes as Tailwind writes them, one block per cause the
 * two-way sweep found (`tailwind-oracle/tests/dynamic-arbitrary-value.test.ts`).
 * Each expected rule is the one Tailwind 4.3.3 writes for the class, with a
 * fallback where Tailwind registers the variable's initial value. Every
 * variant comes from the default table (`variants.ts`), Tailwind's default
 * theme: `dark:` is its media query and `hover:` sits inside
 * `@media (hover: hover)`.
 */
import { describe, expect, it } from 'vitest';

import { generateCSSRule, generateDeclarations } from '../src/css-generator.js';

describe("`!important`, as the lowering writes it (`mt: '4!'`)", () => {
    it.each([
        ['mt-4!', 'margin-top: calc(var(--spacing) * 4) !important'],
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
            '@media (hover: hover) { .hover\\:mt-4\\!:hover { margin-top: calc(var(--spacing) * 4) !important } }',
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

describe('a name a colour prefix holds that is not a colour', () => {
    it.each([
        ['border-collapse', 'border-collapse: collapse'],
        ['border-separate', 'border-collapse: separate'],
        ['stroke-none', 'stroke: none'],
        ['fill-none', 'fill: none'],
        ['accent-auto', 'accent-color: auto'],
        ['ring-inset', '--tw-ring-inset: inset'],
        ['via-none', '--tw-gradient-via-stops: initial'],
        ['shadow-initial', '--tw-shadow-color: initial'],
        ['inset-shadow-initial', '--tw-inset-shadow-color: initial'],
        ['text-shadow-initial', '--tw-text-shadow-color: initial'],
        ['outline-none', '--tw-outline-style: none; outline-style: none'],
        ['bg-blend-multiply', 'background-blend-mode: multiply'],
        ['bg-blend-color-dodge', 'background-blend-mode: color-dodge'],
        ['bg-clip-text', 'background-clip: text'],
        ['bg-clip-padding', 'background-clip: padding-box'],
        ['bg-origin-border', 'background-origin: border-box'],
    ])('%s', (utility, declarations) => {
        expect(generateDeclarations(utility)).toBe(declarations);
    });

    it('writes no rule for a gradient or a mode Tailwind does not name', () => {
        expect(generateDeclarations('bg-linear-300')).toBe('');
        expect(generateDeclarations('bg-conic-45')).toBe('');
        expect(generateDeclarations('bg-blend-plus-lighter')).toBe('');
        expect(generateDeclarations('bg-clip-margin')).toBe('');
    });

    it('reads `white`, `black` and `current` as Tailwind 4 writes them', () => {
        expect(generateDeclarations('bg-white')).toBe('background-color: var(--color-white)');
        expect(generateDeclarations('text-black/50')).toBe(
            'color: color-mix(in oklab, var(--color-black) 50%, transparent)',
        );
        expect(generateDeclarations('text-current')).toBe('color: currentcolor');
    });
});

describe('a border side', () => {
    it.each([
        ['border-y-2', 'border-block-width: 2px'],
        ['border-bs', 'border-block-start-width: 1px'],
        ['border-be-4', 'border-block-end-width: 4px'],
        ['border-bs-[3px]', 'border-block-start-width: 3px'],
        ['border-be-red-500', 'border-block-end-color: var(--color-red-500)'],
        ['border-bs-(--c)', 'border-block-start-color: var(--c)'],
    ])('%s', (utility, declarations) => {
        expect(generateDeclarations(utility)).toBe(declarations);
    });
});

describe('a custom property and the declaration that reads it', () => {
    const spacing = 'border-spacing: var(--tw-border-spacing-x, 0) var(--tw-border-spacing-y, 0)';
    const offset =
        '--tw-ring-offset-shadow: var(--tw-ring-inset,) 0 0 0 var(--tw-ring-offset-width) var(--tw-ring-offset-color, #fff)';
    it.each([
        [
            'border-spacing-2',
            `--tw-border-spacing-x: calc(var(--spacing) * 2); --tw-border-spacing-y: calc(var(--spacing) * 2); ${spacing}`,
        ],
        [
            'border-spacing-[3px]',
            `--tw-border-spacing-x: 3px; --tw-border-spacing-y: 3px; ${spacing}`,
        ],
        [
            'border-spacing-(--s)',
            `--tw-border-spacing-x: var(--s); --tw-border-spacing-y: var(--s); ${spacing}`,
        ],
        ['border-spacing-x-2', `--tw-border-spacing-x: calc(var(--spacing) * 2); ${spacing}`],
        ['border-spacing-y-px', `--tw-border-spacing-y: 1px; ${spacing}`],
        ['ring-offset-2', `--tw-ring-offset-width: 2px; ${offset}`],
        ['ring-offset-[3px]', `--tw-ring-offset-width: 3px; ${offset}`],
    ])('%s', (utility, declarations) => {
        expect(generateDeclarations(utility)).toBe(declarations);
    });

    it('writes no reader for a colour', () => {
        expect(generateDeclarations('ring-offset-red-500')).toBe(
            '--tw-ring-offset-color: var(--color-red-500)',
        );
    });
});

describe('a divide, written on the children', () => {
    const x = (width: string): string =>
        `--tw-divide-x-reverse: 0; border-inline-style: var(--tw-border-style); border-inline-start-width: calc(${width} * var(--tw-divide-x-reverse)); border-inline-end-width: calc(${width} * calc(1 - var(--tw-divide-x-reverse)))`;
    it.each([
        ['divide-x', x('1px')],
        ['divide-x-3', x('3px')],
        ['divide-x-[3px]', x('3px')],
        ['divide-x-[length:var(--w)]', x('var(--w)')],
        ['divide-x-(--w)', x('var(--w)')],
        [
            'divide-y-2',
            '--tw-divide-y-reverse: 0; border-bottom-style: var(--tw-border-style); border-top-style: var(--tw-border-style); border-top-width: calc(2px * var(--tw-divide-y-reverse)); border-bottom-width: calc(2px * calc(1 - var(--tw-divide-y-reverse)))',
        ],
        ['divide-x-reverse', '--tw-divide-x-reverse: 1'],
        ['divide-y-reverse', '--tw-divide-y-reverse: 1'],
        ['divide-dashed', '--tw-border-style: dashed; border-style: dashed'],
        ['divide-red-500', 'border-color: var(--color-red-500)'],
    ])('%s', (utility, declarations) => {
        expect(generateDeclarations(utility)).toBe(declarations);
    });

    it('writes no rule for a width Tailwind does not read', () => {
        expect(generateDeclarations('divide-x-1.5')).toBe('');
        expect(generateDeclarations('divide-hidden')).toBe('');
    });

    it('selects each child but the last, inside what a variant adds', () => {
        expect(generateCSSRule('divide-red-500')).toBe(
            ':where(.divide-red-500 > :not(:last-child)) { border-color: var(--color-red-500) }',
        );
        // The divide's selector stays the same inside the media query `dark:` adds.
        expect(generateCSSRule('dark:divide-x-reverse')).toBe(
            '@media (prefers-color-scheme: dark) { :where(.dark\\:divide-x-reverse > :not(:last-child)) { --tw-divide-x-reverse: 1 } }',
        );
    });
});

describe('a bracket modifier, read once', () => {
    it('refuses a value that breaks out of either bracket', () => {
        expect(generateDeclarations('text-[12px]/[20px;color:red]')).toBe('');
        expect(generateDeclarations('text-[a;b:c]/[20px]')).toBe('');
        expect(generateCSSRule('bg-[x;y:/[z]')).toBe('');
        expect(generateDeclarations('bg-[x;y:/[z]')).toBe('');
    });

    it('writes no rule for a chain of modifiers, and does not throw on a long one', () => {
        expect(generateCSSRule('bg-[#f00]/[.5]/[.5]')).toBe('');
        expect(generateCSSRule('bg-[a]/[b]/[c]')).toBe('');
        const long = `bg-[a]${'/[b]'.repeat(20_000)}`;
        expect(() => generateCSSRule(long)).not.toThrow();
        expect(generateCSSRule(long)).toBe('');
    });
});

describe('translate and scale, each axis its own variable', () => {
    const translate = 'translate: var(--tw-translate-x, 0) var(--tw-translate-y, 0)';
    const scale = 'scale: var(--tw-scale-x, 1) var(--tw-scale-y, 1)';
    it.each([
        ['translate-x-4', `--tw-translate-x: calc(var(--spacing) * 4); ${translate}`],
        ['translate-y-px', `--tw-translate-y: 1px; ${translate}`],
        ['translate-y-[3px]', `--tw-translate-y: 3px; ${translate}`],
        ['translate-x-(--x)', `--tw-translate-x: var(--x); ${translate}`],
        ['translate-x-full', `--tw-translate-x: 100%; ${translate}`],
        ['scale-50', `--tw-scale-x: 50%; --tw-scale-y: 50%; --tw-scale-z: 50%; ${scale}`],
        ['scale-x-150', `--tw-scale-x: 150%; ${scale}`],
        ['scale-y-[1.5]', `--tw-scale-y: 1.5; ${scale}`],
        [
            'scale-z-50',
            '--tw-scale-z: 50%; scale: var(--tw-scale-x, 1) var(--tw-scale-y, 1) var(--tw-scale-z, 1)',
        ],
        ['scale-[1.5]', 'scale: 1.5'],
        ['scale-(--s)', 'scale: var(--s)'],
    ])('%s', (utility, declarations) => {
        expect(generateDeclarations(utility)).toBe(declarations);
    });

    it('writes no rule for a value Tailwind does not read', () => {
        expect(generateDeclarations('scale-1.5')).toBe('');
        expect(generateDeclarations('scale-red')).toBe('');
        expect(generateDeclarations('translate-x-red-500')).toBe('');
    });
});

describe('a negative, on the prefixes Tailwind negates', () => {
    it.each([
        ['-mt-4', 'margin-top: calc(var(--spacing) * -4)'],
        ['-mt-px', 'margin-top: -1px'],
        ['-top-full', 'top: -100%'],
        ['-m-(--x)', 'margin: calc(var(--x) * -1)'],
        ['-outline-offset-4', 'outline-offset: calc(4px * -1)'],
        ['-z-4', 'z-index: calc(4 * -1)'],
        ['-tracking-wide', 'letter-spacing: calc(var(--tracking-wide) * -1)'],
        ['-rotate-45', 'rotate: calc(45deg * -1)'],
        ['-rotate-(--r)', 'rotate: calc(var(--r) * -1)'],
        [
            '-translate-x-4',
            '--tw-translate-x: calc(var(--spacing) * -4); translate: var(--tw-translate-x, 0) var(--tw-translate-y, 0)',
        ],
        [
            '-scale-x-50',
            '--tw-scale-x: calc(50% * -1); scale: var(--tw-scale-x, 1) var(--tw-scale-y, 1)',
        ],
        ['-scale-[1.5]', 'scale: calc(1.5 * -1)'],
    ])('%s', (utility, declarations) => {
        expect(generateDeclarations(utility)).toBe(declarations);
    });

    it('writes no rule for a keyword, which Tailwind has no negative of', () => {
        // `order: '-first'` lowers to `-order-first`; Tailwind writes no rule.
        for (const utility of [
            '-order-first',
            '-order-last',
            '-order-none',
            '-m-auto',
            '-z-auto',
            '-inset-auto',
            '-mt-auto',
        ]) {
            expect(generateDeclarations(utility), utility).toBe('');
        }
        expect(generateDeclarations('-tracking-wide')).toBe(
            'letter-spacing: calc(var(--tracking-wide) * -1)',
        );
    });

    it('writes no rule where Tailwind negates nothing', () => {
        for (const utility of [
            '-p-4',
            '-w-4',
            '-gap-4',
            '-ring-offset-4',
            '-bg-red-500',
            '-inset-ring-2',
        ]) {
            expect(generateDeclarations(utility), utility).toBe('');
        }
    });
});

describe('an offset, in pixels only', () => {
    it.each([
        ['outline-offset-2', 'outline-offset: 2px'],
        ['outline-offset-[3px]', 'outline-offset: 3px'],
        ['underline-offset-auto', 'text-underline-offset: auto'],
        ['outline-offset-px', ''],
        ['outline-offset-full', ''],
        ['outline-offset-auto', ''],
        ['underline-offset-1/2', ''],
        ['-underline-offset-px', ''],
    ])('%s', (utility, declarations) => {
        expect(generateDeclarations(utility)).toBe(declarations);
    });
});

describe('a line height as the modifier of a font size', () => {
    it.each([
        ['text-sm/7', 'font-size: var(--text-sm); line-height: calc(var(--spacing) * 7)'],
        ['text-sm/50', 'font-size: var(--text-sm); line-height: calc(var(--spacing) * 50)'],
        ['text-xs/none', 'font-size: var(--text-xs); line-height: 1'],
        ['text-xs/tight', 'font-size: var(--text-xs); line-height: var(--leading-tight)'],
        ['text-sm/[20px]', 'font-size: var(--text-sm); line-height: 20px'],
        ['text-sm/(--l)', 'font-size: var(--text-sm); line-height: var(--l)'],
        ['text-[12px]/7', 'font-size: 12px; line-height: calc(var(--spacing) * 7)'],
        ['text-[12px]/[20px]', 'font-size: 12px; line-height: 20px'],
    ])('%s', (utility, declarations) => {
        expect(generateDeclarations(utility)).toBe(declarations);
    });

    it('leaves a colour its opacity, and writes no rule for a line height Tailwind does not read', () => {
        expect(generateDeclarations('text-red-500/50')).toBe(
            'color: color-mix(in oklab, var(--color-red-500) 50%, transparent)',
        );
        expect(generateDeclarations('text-[var(--c)]/50')).toBe(
            'color: color-mix(in oklab, var(--c) 50%, transparent)',
        );
        expect(generateDeclarations('text-sm/huge')).toBe('');
    });
});

describe('two brackets, a value and its modifier', () => {
    it('reads each bracket alone', () => {
        expect(generateDeclarations('text-[calc(1px)]/[20px]')).toBe(
            'font-size: calc(1px); line-height: 20px',
        );
        expect(generateDeclarations('w-[1px]/[2px]')).toBe('');
        expect(generateDeclarations('w-[[a]_1fr]')).toBe('width: [a] 1fr');
    });
});

describe('a decoration or stroke width with no bracket', () => {
    it.each([
        ['decoration-2', 'text-decoration-thickness: 2px'],
        ['decoration-0', 'text-decoration-thickness: 0px'],
        ['decoration-auto', 'text-decoration-thickness: auto'],
        ['decoration-from-font', 'text-decoration-thickness: from-font'],
        ['stroke-0', 'stroke-width: 0'],
        ['stroke-2', 'stroke-width: 2'],
        ['decoration-red-500', 'text-decoration-color: var(--color-red-500)'],
    ])('%s', (utility, declarations) => {
        expect(generateDeclarations(utility)).toBe(declarations);
    });
});

// ADR 0042 lowers every number bare, so `grow: 2.5` becomes `grow-2.5`. No
// Tailwind 4.0.0 → 4.3.3 writes CSS for these, and the build reports them as
// dead classes; `dynamic()` writes no rule either and reports
// `dynamic-unsupported`. The bracket the docs teach still gets the rule.
// The sweep over every key and member: `tailwind-oracle/tests/dynamic-arbitrary-value.test.ts`.
describe('a number no Tailwind serves without a bracket', () => {
    it.each([
        'grow-2.5',
        'grow-0.5',
        'shrink-1.5',
        'grow-abc',
        // Bare today too: a whole number is the only one Tailwind reads here.
        'z-1.5',
        'order-2.5',
        'order-abc',
        'col-span-1.5',
        'row-span-2.5',
        'rotate-2.5',
        'duration-1.5',
        'delay-2.5',
        'grid-cols-1.5',
        // Off a quarter step: the spacing scale, `opacity`, `leading`.
        'p-1.3',
        'w-1.3',
        'opacity-1.3',
        'leading-1.3',
        'translate-x-1.3',
    ])('%s gets no rule', utility => {
        expect(generateDeclarations(utility)).toBe('');
    });

    it.each([
        ['grow-[2.5]', 'flex-grow: 2.5'],
        ['shrink-[1.5]', 'flex-shrink: 1.5'],
        ['stroke-[1.5]', 'stroke-width: 1.5'],
        ['to-[2.5%]', '--tw-gradient-to-position: 2.5%'],
        ['grow-3', 'flex-grow: 3'],
        ['p-0.75', 'padding: calc(var(--spacing) * 0.75)'],
        ['opacity-1.25', 'opacity: 1.25%'],
    ])('%s, as Tailwind writes it', (utility, declarations) => {
        expect(generateDeclarations(utility)).toBe(declarations);
    });

    // A name a theme may hold, even a number (`--color-1.5`, `--ease-1`): the
    // theme variable, as Tailwind writes it where the theme has it. Whether it
    // does is the project's Tailwind's to say (ADR 0022, ADR 0041 §5).
    it.each([
        ['stroke-1.5', 'stroke: var(--color-1.5)'],
        ['to-1e-7%', '--tw-gradient-to: var(--color-1e-7%)'],
        ['ease-1', 'transition-timing-function: var(--ease-1)'],
        ['columns-2.5', 'columns: var(--container-2.5)'],
    ])('%s reads its theme variable', (utility, declarations) => {
        expect(generateDeclarations(utility)).toBe(declarations);
    });
});

describe('a value no resolver here writes', () => {
    it.each(['w-(--x', 'translate-z-4', 'translate-4', 'rotate-foo'])('%s', utility => {
        expect(generateDeclarations(utility)).toBe('');
    });
});

describe('hover, only where the device can hover', () => {
    it('wraps a hover rule as Tailwind does, so a touch screen keeps no hover', () => {
        expect(generateCSSRule('hover:bg-red-500')).toBe(
            '@media (hover: hover) { .hover\\:bg-red-500:hover { background-color: var(--color-red-500) } }',
        );
        expect(generateCSSRule('dark:hover:p-4')).toBe(
            '@media (prefers-color-scheme: dark) { @media (hover: hover) { .dark\\:hover\\:p-4:hover { padding: calc(var(--spacing) * 4) } } }',
        );
        expect(generateCSSRule('hover:divide-red-500')).toBe(
            '@media (hover: hover) { :where(.hover\\:divide-red-500:hover > :not(:last-child)) { border-color: var(--color-red-500) } }',
        );
    });

    it('leaves another state as it is', () => {
        expect(generateCSSRule('focus:p-4')).toBe(
            '.focus\\:p-4:focus { padding: calc(var(--spacing) * 4) }',
        );
    });
});

describe('the Tailwind 4 rule for a value the lowering writes', () => {
    it.each([
        // A bracket or a variable is decoded, as on every other key.
        ['grow-[2]', 'flex-grow: 2'],
        ['shrink-(--v)', 'flex-shrink: var(--v)'],
        ['order-(--v)', 'order: var(--v)'],
        ['-order-(--v)', 'order: calc(var(--v) * -1)'],
        ['col-span-(--v)', 'grid-column: span var(--v) / span var(--v)'],
        ['row-span-[2]', 'grid-row: span 2 / span 2'],
        // A container size is a theme variable; `auto` and a number are as written.
        ['columns-2xl', 'columns: var(--container-2xl)'],
        ['columns-auto', 'columns: auto'],
        ['columns-3', 'columns: 3'],
        // An easing name is a theme variable.
        ['ease-in', 'transition-timing-function: var(--ease-in)'],
        ['ease-linear', 'transition-timing-function: linear'],
        ['ease-(--v)', 'transition-timing-function: var(--v)'],
        ['flex-1', 'flex: 1'],
        ['flex-auto', 'flex: auto'],
        ['select-none', '-webkit-user-select: none; user-select: none'],
        ['scale-none', 'scale: none'],
        ['rotate-none', 'rotate: none'],
        // A fraction is written as Tailwind writes it.
        ['w-1/2', 'width: calc(1 / 2 * 100%)'],
        ['-top-1/2', 'top: calc(calc(1 / 2 * 100%) * -1)'],
    ])('%s', (utility, declarations) => {
        expect(generateDeclarations(utility)).toBe(declarations);
    });
});
