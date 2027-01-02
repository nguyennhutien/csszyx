/**
 * The rule `dynamic()` writes, asked of the Tailwind this repository installs.
 *
 * ADR 0038: `dynamic()` serves what the documented `sz` values lower to, so
 * the classes come from the runtime lowering (`dynamic()` lowers through it)
 * of every sz key and value shape the multi-version gate uses
 * (`sz-capability-cases.ts`), plus a few token shapes, on the keys
 * `dynamic()` has a rule for. Where Tailwind serves a class, `dynamic()`
 * writes the rule Tailwind writes: the same `@media`, selector and
 * declarations, both ways. Where Tailwind serves none, what `dynamic()`
 * writes is not checked: a value the docs do not teach is not served, and a
 * declaration that cannot apply is reported in development
 * (`dynamic-rule-inert`).
 *
 * Tailwind decodes a bracket before it writes it: a type hint (`length:`,
 * `color:`) names the value and is dropped, `_` is a space except inside
 * `url()` and the variable name a `var()` starts with. A parenthesis holds a
 * variable and nothing else.
 */
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { PROPERTY_MAP } from '../../compiler/src/transform-core.js';
import { generateCSSRule, generateDeclarations } from '../../dynamic/src/css-generator.js';
import { REGISTERED_PROPERTIES } from '../../dynamic/src/injector.js';
import { createEmittedClassOracle } from '../src/index.js';
import {
    MEMBER_SHAPES,
    memberShapes,
    NUMBER_MEMBERS,
    runtimeCase,
    SHAPES,
    tokensOf,
} from './sz-capability-cases.js';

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

/** Token values beside the gate's shapes: a colour, sizes, an object, a negated variable. */
const TOKEN_SHAPES: ReadonlyArray<readonly [shape: string, value: unknown]> = [
    ['token', 'red-500'],
    ['size-token', 'sm'],
    ['large-token', '2xl'],
    ['colour-object', { color: 'red-500', op: 50 }],
    ['negative-var', '-(--v)'],
];

/**
 * Every class the runtime lowering writes for a key, over every shape.
 *
 * @param key - The sz key.
 * @returns Its classes, each once.
 */
function classesOf(key: string): string[] {
    const objects = [
        ...SHAPES.map(([, sz]) => sz(key)),
        ...TOKEN_SHAPES.map(([, value]) => ({ [key]: value })),
    ];
    return [...new Set(objects.flatMap(sz => tokensOf(runtimeCase(sz).className)))];
}

/**
 * The domain: each key `dynamic()` writes a rule for at least one class of,
 * with every class of it. A key it has no rule for writes none, and says so
 * in development (`dynamic-unsupported`).
 */
const DOMAIN: ReadonlyMap<string, readonly string[]> = new Map(
    Object.keys(PROPERTY_MAP)
        .map(key => [key, classesOf(key)] as const)
        .filter(([, classes]) => classes.some(cls => !cls.includes(':') && generateCSSRule(cls))),
);

/** A number the lowering puts in a bracket by itself: `grow-[2.5]`, `scale-[-4]!`. */
const SELF_BRACKETED = /^(-?)([a-z][a-z\d-]*?)-\[(-?)((?:\d*\.)?\d+(?:e[+-]?\d+)?%?)\](!?)$/;

/** A class whose value is a number, sign and `%` included: `grow-2.5`, `-to-4%`. */
const NUMBER_CLASS = /^-?[a-z][a-z\d-]*?-(?:\d*\.)?\d+(?:e[+-]?\d+)?%?!?$/;

/**
 * The class ADR 0042 lowers a number to: bare, its sign on the utility. Once
 * TASK-13.150 lowers every number bare, the lowering writes this itself.
 *
 * @param cls - A class the lowering writes today.
 * @returns It with a self-bracketed number unwrapped.
 */
function bareSpelling(cls: string): string {
    const match = SELF_BRACKETED.exec(cls);
    if (match === null) return cls;
    const [, outer, root, inner, value, important] = match;
    return `${outer === inner ? '' : '-'}${root}-${value}${important}`;
}

/** Numbers beside the gate's shapes: decimals on and off a quarter step, a weight, a negative, `!`. */
const BARE_NUMBERS = [1.5, 2.5, 450, -4, 1.3, 1.25, 0.75, '2.5!', '-1.3!'] as const;

/**
 * Every class with a number for a value that a key or an object member
 * lowers to under ADR 0042, on the keys `dynamic()` has a rule for and on
 * every member. ADR 0042 §4: `dynamic()` writes what the build gets for it,
 * Tailwind's rule or none.
 */
const NUMBER_CLASSES: readonly string[] = [
    ...new Set(
        [
            ...[...DOMAIN.keys()].flatMap(key =>
                [...BARE_NUMBERS, ...BARE_NUMBERS.map(String)].map(value => ({ [key]: value })),
            ),
            ...Object.keys(NUMBER_MEMBERS).flatMap(member =>
                [...MEMBER_SHAPES, ...memberShapes(BARE_NUMBERS)].map(([, sz]) => sz(member)),
            ),
        ]
            .flatMap(sz => tokensOf(runtimeCase(sz).className))
            .map(bareSpelling)
            .filter(cls => NUMBER_CLASS.test(cls)),
    ),
];

/** Classes Tailwind writes no rule for, so `dynamic()` writes none either. */
const UNSERVED = ['bg-(--a:b)', 'w-(--a:b)', 'p-(length:b)'];

/** One rule: the `@media` around it, its selector and its declarations, in order. */
interface Rule {
    readonly media: string;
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
    let text = withoutPropertyBlocks(css ?? '').trim();
    const media: string[] = [];
    while (text.startsWith('@media') || text.startsWith('@container')) {
        media.push(text.slice(0, text.indexOf('{')).trim());
        text = text.slice(text.indexOf('{') + 1, text.lastIndexOf('}')).trim();
    }
    const open = text.indexOf('{');
    if (open === -1) return null;
    return {
        media: media.join(' '),
        selector: text.slice(0, open).trim(),
        declarations: text
            .slice(open + 1, text.indexOf('}', open))
            .split(/;\s*/)
            // Tailwind spells one fraction two ways (`calc(1/2 * 100%)` on
            // `start`, `calc(1 / 2 * 100%)` on `w`); only the spaces differ.
            .map(declaration => declaration.trim().replaceAll(/(\d) \/ (\d)/g, '$1/$2'))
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
 * initial value gives anyway taken off: `dynamic()` keeps the fallback for a
 * browser with no `CSS.registerProperty`, so it spells
 * `var(--tw-translate-y, 0)` where Tailwind writes `var(--tw-translate-y)`
 * and registers 0.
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
 * How the rule `dynamic()` writes for a class Tailwind serves differs from
 * Tailwind's: `no rule` when it writes none, `media <m>` and `selector <s>`
 * for Tailwind's when they are other, and each declaration only one side
 * writes, `- <Tailwind's>` and `+ <dynamic()'s>`. A class Tailwind serves no
 * rule for has none.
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
    if (theirs === null) return [];
    if (ours === null) return ['no rule'];
    const written = ours.declarations.map(declaration => asRegistered(declaration, initial));
    return [
        ...(theirs.media === ours.media ? [] : [`media ${theirs.media}`]),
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
const KNOWN_UNLIKE: ReadonlyArray<readonly [cause: string, difference: RegExp]> = [
    // A shadow or a ring without Tailwind's composition, and a shadow colour
    // without its alpha.
    [
        'shadow or ring',
        /^(?:\S+:)?(?:(?:inset-|text-|drop-)?shadow-|(?:inset-)?ring-(?!offset|inset))/,
    ],
    ['gradient stops', / - --tw-gradient-(?:via-)?stops: /],
    ['variable of a composed property', / - --tw-(?:tracking|font-weight|duration|ease): /],
    [
        'border or outline style',
        / - (?:(?:border(?:-[a-z]+)*|outline)-style: var\(--tw-(?:border|outline)-style\)|--tw-border-style: [a-z]+)(?: !important)?$/,
    ],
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

    const classes = [...new Set([...SERVED, ...[...DOMAIN.values()].flat(), ...NUMBER_CLASSES])];
    it(`each of ${classes.length} classes, over ${DOMAIN.size} keys, gets the rule Tailwind writes`, () => {
        const css = oracle.cssFor(classes);
        const initial = initialValues(css);
        const unlike = classes.flatMap((utility, index) =>
            differences(css[index], dynamicRule(utility, css[index]), initial)
                // A class `dynamic()` writes no rule for says so in development
                // (`dynamic-unsupported`); a rule it writes is Tailwind's.
                .filter(difference => difference !== 'no rule')
                .map(difference => `${utility} ${difference}`),
        );
        // Both ways, so a cause that is fixed fails until it leaves the list.
        expect(
            unlike.filter(line => !KNOWN_UNLIKE.some(([, difference]) => difference.test(line))),
        ).toEqual([]);
        expect(
            KNOWN_UNLIKE.filter(
                ([, difference]) => !unlike.some(line => difference.test(line)),
            ).map(([cause, difference]) => `${cause} ${difference.source}`),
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
                'leading-6',
            ])
            .join('\n');
        for (const [name, initial, syntax = '*'] of REGISTERED_PROPERTIES) {
            const start = css.indexOf(`@property ${name} {`);
            const body =
                start === -1 ? '' : css.slice(css.indexOf('{', start) + 1, css.indexOf('}', start));
            const initially = initial === undefined ? '' : ` initial-value: ${initial};`;
            expect(body.replace(/\s+/g, ' ').trim(), name).toBe(
                `syntax: "${syntax}"; inherits: false;${initially}`,
            );
        }
    });

    // A rule that only reads the theme variable the number names
    // (`stroke-1.5` → `var(--color-1.5)`) is a theme name, which a project's
    // theme may hold: the project's Tailwind says whether it does (ADR 0022,
    // ADR 0041 §5).
    it(`each of ${NUMBER_CLASSES.length} number classes Tailwind serves no rule for gets none, or reads the theme`, () => {
        const css = oracle.cssFor(NUMBER_CLASSES);
        expect(
            NUMBER_CLASSES.filter((utility, index) => {
                const declarations = generateDeclarations(utility);
                if (css[index] !== null || !declarations) return false;
                const value = utility
                    .slice(utility.search(/-[\d.]+(?:e[+-]?\d+)?%?!?$/) + 1)
                    .replace('!', '');
                return !declarations
                    .split('; ')
                    .every(
                        declaration =>
                            /: var\(--[a-z]+-/.test(declaration) &&
                            declaration.replace(' !important', '').endsWith(`-${value})`),
                    );
            }),
        ).toEqual([]);
    });

    it.each(UNSERVED)('%s gets no rule', utility => {
        expect(oracle.cssFor([utility])).toEqual([null]);
        expect(generateDeclarations(utility)).toBe('');
    });
});
