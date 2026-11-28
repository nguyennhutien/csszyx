/**
 * The value `dynamic()` writes for an arbitrary or variable class, asked of
 * the Tailwind this repository installs.
 *
 * Tailwind decodes a bracket before it writes it: a type hint (`length:`,
 * `color:`) names the value and is dropped, `_` is a space except inside
 * `url()` and the variable name a `var()` starts with, and `\_` is an `_`. A
 * parenthesis holds a variable and nothing else. `dynamic()` writes its own
 * rule for a class the build did not serve, so it writes the rule Tailwind
 * writes for the same class: the same selector and the same declarations,
 * both ways. One that writes less leaves a variable no declaration reads
 * (`border-spacing-x-2`); one that writes more styles what Tailwind does not.
 */
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
    COLOR_PROPS,
    generateCSSRule,
    generateDeclarations,
    SPACING_PROPS,
} from '../../dynamic/src/css-generator.js';
import { REGISTERED_PROPERTIES } from '../../dynamic/src/injector.js';
import { createEmittedClassOracle } from '../src/index.js';

const REPO = path.resolve(import.meta.dirname, '../../..');

/** Classes `dynamic()` writes a rule for. */
const SERVED = [
    // A variable's name keeps its `_`; what follows its comma does not.
    'bg-(--my_color)',
    'bg-[var(--my_color)]',
    'bg-[color:var(--my_color)]',
    'w-(--s,_1rem)',
    'w-(length:--a_b)',
    'w-[calc(var(--a_b)_+_1px)]',
    'w-[var(--a,var(--b_c,_2px))]',
    'w-[calc(1px_+_var(--x_y))]',
    'w-[min(var(--a_b),_calc(100%_-_2px))]',
    'w-[var(--a_b,calc(1px_+_2px))]',
    'w-[calc(1px_+_var(--x_y,_2px))]',
    'w-[var(--a_b,var(--c_d))]',
    // A call after `/` or `:` is still a call (Tailwind's words end there).
    'rounded-[1px/var(--a_b)]',
    'rounded-[var(--a_b)/var(--c_d)]',
    // An arbitrary property decodes its value, never its name.
    '[margin-top:var(--a_b)]',
    '[--x:var(--a_b)]',
    '[mask-image:url(a_b.png)]',
    '[background:center/url(a_b.png)]',
    // A type hint on any resolver.
    'p-[length:2rem]',
    'w-[length:10px]',
    'bg-(color:--c)',
    'bg-[color:#f00]',
    'text-(color:--c)',
    'text-[length:2rem]',
    'border-[length:3px]',
    'rounded-[length:4px]',
    'rounded-[calc(1px_+_2px)]',
    'font-[family-name:Inter]',
    // On `font`, any hint but a family's names the weight.
    'font-[weight:var(--w)]',
    'font-[number:var(--w)]',
    'font-[weight:bold]',
    'font-[generic-name:serif]',
    'rotate-[angle:45deg]',
    'leading-[length:2]',
    'tracking-[length:1px]',
    'opacity-[number:0.5]',
    'z-[integer:5]',
    'grid-cols-[length:100px]',
    'grid-cols-[repeat(2,_minmax(0,_1fr))]',
    'duration-[time:200ms]',
    // A colour on a shadow key is the shadow's colour.
    'shadow-[#f00]',
    'shadow-[color:#f00]',
    'shadow-[rgb(0_0_0)]',
    'shadow-[red]',
    'shadow-(color:--s)',
];

/**
 * Every type hint Tailwind reads, and one it does not (`weight`), which a
 * shared prefix reads as its colour.
 */
const HINTS = [
    'color',
    'length',
    'percentage',
    'number',
    'integer',
    'ratio',
    'angle',
    'url',
    'image',
    'position',
    'size',
    'bg-size',
    'line-width',
    'absolute-size',
    'relative-size',
    'family-name',
    'generic-name',
    'vector',
    'weight',
];

/** Values with no hint, which Tailwind infers a type for. */
const UNTYPED = [
    '2',
    'red-500',
    '[12px]',
    '[2]',
    '[var(--x)]',
    '[#f00]',
    '[linear-gradient(red,blue)]',
    // A colour with a math call is still the colour.
    '[rgb(calc(255)_0_0)]',
    // Relative colour syntax; its math spacing is TASK-13.61.
    '[oklch(from_var(--c)_calc(l)_c_h)]',
    '(--x)',
    // A slash on a bracket another property of the prefix reads.
    '[12px]/50',
    '[var(--x)]/50',
    // Three numbers: a vector on `rotate`, a colour or size elsewhere.
    '[1_0_0]',
];

/** Prefixes with a bracket form `dynamic()` reads outside the two tables. */
const OTHER_PREFIXES = [
    'opacity',
    'z',
    'rounded',
    'rounded-t',
    'rounded-tl',
    'rounded-s',
    'leading',
    'tracking',
    'font',
    'grid-cols',
    'grid-rows',
    'rotate',
    'duration',
    'delay',
    'scale',
    'scale-x',
    'scale-y',
    'translate-x',
    'translate-y',
    'divide-x',
    'divide-y',
    'border-spacing',
];

/** What a negative takes, on every prefix: Tailwind negates some prefixes only. */
const NEGATED = ['4', 'px', '[12px]', '(--x)'];

/**
 * Classes with a name, a modifier or `!`, whose rule Tailwind writes from its
 * own tables: each is one Tailwind serves on a prefix `dynamic()` reads.
 */
const NAMED = [
    // A name another property of a colour prefix owns.
    'border-collapse',
    'border-separate',
    'stroke-none',
    'fill-none',
    'accent-auto',
    'ring-inset',
    'via-none',
    'shadow-initial',
    'inset-shadow-initial',
    'text-shadow-initial',
    'bg-blend-multiply',
    'bg-clip-text',
    'bg-origin-border',
    // Tailwind 4.2's block sides.
    'border-bs',
    'border-bs-2',
    'border-be-red-500',
    // A custom property and the declaration that reads it.
    'border-spacing-2',
    'border-spacing-px',
    'border-spacing-x-2',
    'border-spacing-y-px',
    'ring-offset-2',
    // Written on the children.
    'divide-x',
    'divide-y',
    'divide-x-2',
    'divide-y-0',
    'divide-x-reverse',
    'divide-red-500',
    'divide-red-500/50',
    // `!important`, as the lowering writes it.
    'mt-4!',
    '-mt-4!',
    'mt-[3px]!',
    'bg-red-500!',
    'w-(--x)!',
    'text-sm!',
    // Each axis its own variable.
    'translate-x-4',
    'translate-y-px',
    '-translate-x-4',
    'scale-50',
    'scale-x-50',
    'scale-y-150',
    '-scale-50',
    '-scale-x-50',
    'rotate-45',
    '-rotate-45',
    // A line height as the modifier of a size.
    'text-sm/7',
    'text-xs/none',
    'text-xs/tight',
    'text-sm/[20px]',
    'text-sm/(--l)',
    'text-[12px]/7',
    'text-[12px]/[20px]',
    // A width with no bracket.
    'decoration-2',
    'decoration-0',
    'decoration-auto',
    'decoration-from-font',
    'stroke-0',
    'stroke-2',
];

/**
 * Every prefix `dynamic()` knows, with every untyped value and every hint, in
 * each form, and negated. A hint or the type Tailwind infers picks the
 * property on a prefix several share (`bg-(image:--x)`, `text-[12px]`) and is
 * dropped on one a single property owns; the longest prefix owns the class
 * (`outline-offset-2`).
 */
const SWEEP = [...new Set([...Object.keys(COLOR_PROPS), ...Object.keys(SPACING_PROPS)])]
    .concat(OTHER_PREFIXES)
    .flatMap(prefix => [
        ...UNTYPED.map(value => `${prefix}-${value}`),
        ...NEGATED.map(value => `-${prefix}-${value}`),
        ...HINTS.flatMap(hint => [
            `${prefix}-[${hint}:var(--x)]`,
            `${prefix}-[${hint}:12px]`,
            `${prefix}-(${hint}:--x)`,
        ]),
    ]);

/** Classes Tailwind writes no rule for, so `dynamic()` writes none either. */
const UNSERVED = ['bg-(--a:b)', 'w-(--a:b)', 'p-(length:b)'];

/** One rule: its selector and its declarations, in order. */
interface Rule {
    readonly selector: string;
    readonly declarations: readonly string[];
}

/**
 * The CSS with each `@property … { … }` block cut out, in one pass: a regex
 * with `[^{]*` before the brace retries from every `@property` of a run that
 * never opens one, which is quadratic on Tailwind's output.
 *
 * @param css - The CSS.
 * @returns It without the blocks.
 */
function withoutPropertyBlocks(css: string): string {
    let out = '';
    let from = 0;
    for (let at = css.indexOf('@property', from); at !== -1; at = css.indexOf('@property', from)) {
        const open = css.indexOf('{', at);
        const close = open === -1 ? -1 : css.indexOf('}', open);
        if (close === -1) break;
        out += css.slice(from, at);
        from = close + 1;
    }
    return out + css.slice(from);
}

/**
 * @param css - The CSS written for one class, or null for none.
 * @returns Its first rule, `@property` blocks aside, or null.
 */
function firstRule(css: string | null | undefined): Rule | null {
    const text = withoutPropertyBlocks(css ?? '').trim();
    const open = text.indexOf('{');
    if (open === -1) return null;
    return {
        selector: text.slice(0, open).trim(),
        declarations: text
            .slice(open + 1, text.indexOf('}', open))
            .split(/;\s*/)
            .map(declaration => declaration.trim())
            .filter(Boolean),
    };
}

/**
 * The `initial-value` of each custom property Tailwind registers, from the
 * CSS it wrote for any class.
 *
 * @param css - The CSS Tailwind wrote.
 * @returns Each registered property's initial value.
 */
function initialValues(css: ReadonlyArray<string | null>): ReadonlyMap<string, string> {
    const initial = new Map<string, string>();
    for (const text of css) {
        for (const [, name, value] of (text ?? '').matchAll(
            /@property (--[\w-]+) \{[^}]*?initial-value: ([^;]*);/g,
        )) {
            initial.set(name as string, value as string);
        }
    }
    return initial;
}

/**
 * A declaration `dynamic()` writes, with each fallback Tailwind's registered
 * initial value gives anyway taken off: `dynamic()` registers no property, so
 * it spells `var(--tw-translate-y, 0)` where Tailwind writes
 * `var(--tw-translate-y)` and registers 0.
 *
 * @param declaration - The declaration.
 * @param initial - From {@link initialValues}.
 * @returns It as Tailwind spells it.
 */
function asRegistered(declaration: string, initial: ReadonlyMap<string, string>): string {
    return declaration.replaceAll(/var\((--[\w-]+), ([^()]*)\)/g, (call, name: string, value) =>
        initial.get(name) === value ? `var(${name})` : call,
    );
}

/**
 * How the rule `dynamic()` writes for a class differs from Tailwind's: `no
 * rule` or `no Tailwind rule` for one side with none, `selector <s>` for
 * Tailwind's selector when it is another, and each declaration only one side
 * writes, `- <Tailwind's>` and `+ <dynamic()'s>`.
 *
 * @param tailwind - Tailwind's CSS for the class.
 * @param dynamic - The rule `dynamic()` writes.
 * @param initial - From {@link initialValues}.
 * @returns The differences, none when the rules agree.
 */
function differences(
    tailwind: string | null | undefined,
    dynamic: string,
    initial: ReadonlyMap<string, string>,
): string[] {
    const theirs = firstRule(tailwind);
    const ours = firstRule(dynamic);
    if (theirs === null || ours === null) {
        if (theirs === ours) return [];
        return [theirs === null ? 'no Tailwind rule' : 'no rule'];
    }
    const written = ours.declarations.map(declaration => asRegistered(declaration, initial));
    return [
        ...(theirs.selector === ours.selector ? [] : [`selector ${theirs.selector}`]),
        ...theirs.declarations.filter(d => !written.includes(d)).map(d => `- ${d}`),
        ...written.filter(d => !theirs.declarations.includes(d)).map(d => `+ ${d}`),
    ];
}

/**
 * The rule `dynamic()` writes for a class. An arbitrary property is the
 * build's alone, so `generateCSSRule` writes none for it
 * (`variant-and-css-refusal.test.ts`); its declarations are asked for under
 * Tailwind's selector.
 *
 * @param utility - The class.
 * @param tailwind - Tailwind's CSS for it.
 * @returns The rule.
 */
function dynamicRule(utility: string, tailwind: string | null | undefined): string {
    if (!utility.startsWith('[')) return generateCSSRule(utility);
    return `${firstRule(tailwind)?.selector} { ${generateDeclarations(utility)} }`;
}

/**
 * Where `dynamic()` writes unlike Tailwind, by cause: each difference,
 * `<class> <difference>`, is one cause's, and each cause still has one.
 */
const KNOWN_UNLIKE: ReadonlyArray<readonly [task: string, difference: RegExp]> = [
    // A shadow or a ring without Tailwind's composition, and a shadow colour
    // without its alpha.
    ['TASK-13.63', /^(?:inset-|text-|drop-)?shadow-|^(?:inset-)?ring-(?!offset|inset)/],
    ['TASK-13.65', / - --tw-gradient-(?:via-)?stops: /],
    ['TASK-13.66', / - --tw-(?:leading|tracking|font-weight|duration): /],
    [
        'TASK-13.67',
        / - (?:(?:border(?:-[a-z]+)*|outline)-style: var\(--tw-(?:border|outline)-style\)|--tw-border-style: [a-z]+)$/,
    ],
    ['TASK-13.68', /^rounded-s-/],
    ['TASK-13.69', /^\S+\(--[\w-]+,\S* no rule$/],
    ['TASK-13.70', /^rotate-(?:\[1_0_0\]|\[vector:|\(vector:)/],
];

describe('an arbitrary value written by dynamic(), as Tailwind writes it', async () => {
    const oracle = await createEmittedClassOracle({
        resolveFrom: REPO,
        css: '@import "tailwindcss";',
        cssBase: REPO,
    });
    if (!oracle.ok) throw new Error(`expected a ready oracle, got: ${oracle.reason}`);

    it.each(SERVED)('%s gets a rule on both sides', utility => {
        expect(oracle.cssFor([utility])[0], utility).toBeTruthy();
        expect(generateDeclarations(utility), utility).not.toBe('');
    });

    const classes = [...new Set([...SERVED, ...NAMED, ...SWEEP])];
    // Each other class Tailwind lists whose longest prefix is a colour's, where
    // a name the colour does not own (`bg-blend-multiply`) was read as one.
    // `dynamic()` writes no rule for many (`bg-cover`); one it writes is
    // Tailwind's.
    const asked = new Set(classes);
    const prefixes = [
        ...new Set([...Object.keys(COLOR_PROPS), ...Object.keys(SPACING_PROPS)]),
    ].sort((a, b) => b.length - a.length);
    const listed = oracle.candidates().filter(utility => {
        const prefix = prefixes.find(known => utility.startsWith(`${known}-`));
        return !asked.has(utility) && prefix !== undefined && Object.hasOwn(COLOR_PROPS, prefix);
    });
    it(`each of ${classes.length} classes, and each of ${listed.length} listed one it writes, gets the rule Tailwind writes`, () => {
        const all = [...classes, ...listed];
        const css = oracle.cssFor(all);
        const initial = initialValues(css);
        const unlike = all.flatMap((utility, index) =>
            differences(css[index], dynamicRule(utility, css[index]), initial)
                .filter(difference => index < classes.length || difference !== 'no rule')
                .map(difference => `${utility} ${difference}`),
        );
        // Both ways, so a cause that is fixed fails until it leaves the list.
        expect(unlike.filter(line => !KNOWN_UNLIKE.some(([, cause]) => cause.test(line)))).toEqual(
            [],
        );
        expect(
            KNOWN_UNLIKE.filter(([, cause]) => !unlike.some(line => cause.test(line))).map(
                ([task, cause]) => `${task} ${cause.source}`,
            ),
        ).toEqual([]);
    });

    it('registers each custom property as Tailwind registers it', () => {
        const css = oracle
            .cssFor([
                'translate-x-4',
                'scale-z-50',
                'border-spacing-2',
                'divide-x',
                'divide-y',
                'border-2',
                'outline-2',
            ])
            .join('\n');
        for (const [name, initial, syntax = '*'] of REGISTERED_PROPERTIES) {
            const start = css.indexOf(`@property ${name} {`);
            const body =
                start === -1 ? '' : css.slice(css.indexOf('{', start) + 1, css.indexOf('}', start));
            expect(body.replace(/\s+/g, ' ').trim(), name).toBe(
                `syntax: "${syntax}"; inherits: false; initial-value: ${initial};`,
            );
        }
    });

    it.each(UNSERVED)('%s gets no rule', utility => {
        expect(oracle.cssFor([utility])).toEqual([null]);
        expect(generateDeclarations(utility)).toBe('');
    });
});
