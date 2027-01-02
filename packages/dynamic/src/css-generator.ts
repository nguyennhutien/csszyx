/**
 * CSS Rule Generator for @csszyx/dynamic.
 *
 * Takes a Tailwind class name (e.g. "p-4", "hover:bg-blue-500", "sm:flex")
 * and generates the CSS rule string ready to inject into a CSSStyleSheet.
 *
 * Uses Tailwind v4 CSS custom property conventions:
 * - Spacing: calc(var(--spacing) * N)
 * - Colors:  var(--color-{name}-{shade})
 * - Text sizes: var(--text-{size})
 * - Border radii: var(--radius-{size})
 *
 * Returns empty string for unknown classes — graceful no-op, not a crash.
 */

import {
    inferDataType,
    isBackgroundGradientString,
    isShadowValue,
    modifierOp,
    SHADOW_SIZE_KEYWORDS,
    slashOpacitySplit,
    topLevelParts,
} from '@csszyx/compiler/color-modifier';
import { DYNAMIC_UNSAFE_ARBITRARY, DYNAMIC_UNSUPPORTED, szReport } from '@csszyx/compiler/report';
import { classify } from '@csszyx/runtime/split';
import { isUtilityArbitrarySafe, isUtilityStructureSafe } from './css-sanitize.js';
import { resolveVariants, variantTable } from './variants.js';

/**
 * A table's own entry for text a class carries. An index or `in` reads
 * `Object.prototype` too: `leading-constructor` wrote the text of the `Object`
 * function as a `line-height`.
 *
 * @param table - The table.
 * @param name - The text.
 * @returns Its own entry, or undefined.
 */
function own<T>(table: Readonly<Record<string, T>>, name: string): T | undefined {
    return Object.hasOwn(table, name) ? table[name] : undefined;
}

/**
 * Forget the reports of this session, which live on the page
 * (`szReport`'s store) rather than in this module. Tests only.
 *
 * @internal
 */
export function __resetUnsupportedWarningsForTests(): void {
    delete (globalThis as Record<symbol, unknown>)[Symbol.for('csszyx.reports')];
}

/**
 * Say in development that a class writes no rule: a variant the variant
 * table has no rule for, a `css:` declaration, or a class the generator has
 * no rule for. The console names each variant or class once; every report is
 * kept for `__csszyx_dev.reports()`.
 *
 * @param report - False for a copy of a built class and for a rule written
 *   again, which say nothing; production folds it away with the check.
 * @param form - Why no rule is written.
 * @param className - The class as given.
 * @param variant - The variant the table has no rule for, for that form.
 */
function warnUnsupported(
    report: boolean,
    form: 'variant' | 'css-property' | 'class',
    className: string,
    variant?: string,
): void {
    if (process.env.NODE_ENV !== 'production') {
        if (report) {
            szReport({
                diagnostic: DYNAMIC_UNSUPPORTED,
                args: variant === undefined ? { form, className } : { form, className, variant },
                once: variant ?? className,
            });
        }
    }
}
/**
 * Warn in development that an arbitrary value was dropped for being unsafe,
 * once per utility in the console.
 *
 * @param utility - the utility whose arbitrary value was dropped.
 * @param report - False for a rule written again, which says nothing.
 */
function warnUnsafeArbitrary(utility: string, report = true): void {
    // Written out so the app's bundler folds it. Probing `typeof process` and
    // `process.env?.` first kept it from folding: the warning shipped in every
    // production bundle and printed there, in a browser that has no `process`.
    if (process.env.NODE_ENV !== 'production') {
        if (report) {
            szReport({ diagnostic: DYNAMIC_UNSAFE_ARBITRARY, args: { utility }, once: utility });
        }
    }
}

/**
 * An arbitrary value as Tailwind decodes it: each `_` is a space, except
 * inside `url()`, which is kept as written, and in the variable name a
 * `var()` or `theme()` starts with (`var(--my_color)`). Tailwind reads a call
 * name with the text before it (`1px_+_var(`), so a name ending in `_var`
 * counts. A backslash never reaches here: the sanitizer drops a value that
 * holds one, so `\_` needs no reading. Tailwind also spaces a math
 * function's operators (`calc(100%-2rem)`), which this does not do: a value
 * given to `dynamic()` is written as CSS, spaces and all.
 *
 * Cost: one pass, O(n) in the value's length, holding one frame per open call;
 * the input is the text inside a class's brackets, which the sanitizer has
 * already bounded. Read by `dynamic()` only: the lowering writes values and
 * never decodes them.
 *
 * @param value - The text inside the brackets.
 * @returns The CSS value.
 * @internal Exported for its tests.
 */
export function decodeArbitraryValue(value: string): string {
    if (!value.includes('(')) return value.replaceAll('_', ' ');
    const state: DecodeState = { out: '', token: '', keepFirst: [], urlDepth: 0 };
    for (const char of value) readDecodedChar(state, char);
    flushDecodedWord(state);
    return state.out;
}

/**
 * The characters Tailwind's value parser ends a word at, so a call after one
 * is still named by the text after it (`1px/var(--a_b)`).
 */
const WORD_END = /[),/:=<> ]/;

/** Where {@link decodeArbitraryValue} is in its one pass. */
interface DecodeState {
    /** The value decoded so far. */
    out: string;
    /** The word being read, written at the next `(`, `)` or `,`. */
    token: string;
    /** Per open call: whether its first word keeps its `_` (`var`, `theme`). */
    keepFirst: boolean[];
    /** The depth inside a `url()`, whose text is kept as written; 0 outside. */
    urlDepth: number;
}

/**
 * @param state - The pass.
 * @param char - The next character of the value.
 */
function readDecodedChar(state: DecodeState, char: string): void {
    if (state.urlDepth > 0) {
        state.out += char;
        state.urlDepth += Number(char === '(') - Number(char === ')');
    } else if (char === '(') {
        openDecodedCall(state);
    } else if (WORD_END.test(char)) {
        flushDecodedWord(state);
        state.out += char;
        if (char === ')') state.keepFirst.pop();
    } else {
        state.token += char;
    }
}

/**
 * Write the word before a `(` as the call's name. Tailwind reads the name
 * with the text before it, so a name ending in `_url` or `_var` counts, and a
 * `var()` whose first part is a call keeps no `_` of it.
 *
 * @param state - The pass, at a `(`.
 */
function openDecodedCall(state: DecodeState): void {
    const name = state.token;
    state.out += `${name.replaceAll('_', ' ')}(`;
    state.token = '';
    if (state.keepFirst.length > 0) state.keepFirst[state.keepFirst.length - 1] = false;
    if (/(?:^|_)url$/.test(name)) state.urlDepth = 1;
    else state.keepFirst.push(/(?:^|_)(?:var|theme)$/.test(name));
}

/**
 * Write the word read so far, its `_` kept when it is a `var()`'s first.
 *
 * @param state - The pass.
 */
function flushDecodedWord(state: DecodeState): void {
    const keep = state.keepFirst.at(-1) === true;
    state.out += keep ? state.token : state.token.replaceAll('_', ' ');
    if (keep && state.token) state.keepFirst[state.keepFirst.length - 1] = false;
    state.token = '';
}

/**
 * The value inside `[…]` or `(…)`, as Tailwind writes it: the type hint that
 * tells Tailwind what the value is (`[length:10px]`, `(color:--c)`) dropped,
 * the rest decoded ({@link decodeArbitraryValue}), and a variable wrapped in
 * `var()`. A parenthesis holds a variable and nothing else: `(--a:b)` names
 * none, and Tailwind writes no rule for it, so neither does this.
 *
 * @param value - The bracket or parenthesis form, delimiters included.
 * @returns The CSS value, or `''` when there is none.
 */
function delimitedValue(value: string): string {
    const hint = typeHint(value);
    const body = value.slice(hint === undefined ? 1 : hint.length + 2, -1);
    if (!value.startsWith('(')) return decodeArbitraryValue(body);
    return body.startsWith('--') ? decodeArbitraryValue(`var(${body})`) : '';
}

/**
 * The type hint a `[…]` or `(…)` value starts with: `length` in
 * `[length:10px]`, `color` in `(color:--c)`.
 *
 * @param value - The value, delimiters included; only a delimited one is
 *   passed.
 * @returns The hint, or undefined when it has none.
 */
function typeHint(value: string): string | undefined {
    return /^.([a-z-]+):/.exec(value)?.[1];
}

/**
 * How a prefix several properties share reads a `[…]` or `(…)` value: a hint
 * names its type (`bg-(image:--x)`), and otherwise Tailwind infers one, trying
 * the types in the order given ({@link inferDataType}). The type picks the
 * property; `~` is the colour, which the colour resolver writes, and a value
 * of no type, a `var()` among them, is the colour too, or the property listed
 * for `*`. Each entry is `property:type,…`; an empty property is one
 * `dynamic()` writes no rule for, and every border side reads `border`'s.
 * Read from Tailwind 4.3.3's utilities, one per prefix.
 */
const SHARED_PREFIX_TYPES: Readonly<Record<string, string>> = {
    bg: 'background-image:image ~:color background-position:percentage,position background-size:bg-size,length,size background-image:url',
    text: '~:color font-size:length,percentage,absolute-size,relative-size,size',
    border: '~:color border-width:line-width,length',
    outline: '~:color outline-width:length,number,percentage',
    decoration: '~:color text-decoration-thickness:length,percentage',
    stroke: '~:color stroke-width:number,length,percentage',
    ring: '~:color :length',
    'inset-ring': '~:color :length',
    'ring-offset': '~:color --tw-ring-offset-width:length',
    from: '~:color --tw-gradient-from-position:length,percentage',
    via: '~:color --tw-gradient-via-position:length,percentage',
    to: '~:color --tw-gradient-to-position:length,percentage',
    font: 'font-weight:*,number font-family:generic-name,family-name',
    rotate: 'rotate:*,angle :vector',
};

/**
 * The property a shared prefix writes for a `[…]` or `(…)` value.
 *
 * @param prefix - The prefix, from {@link prefixOf}.
 * @param value - The value, delimiters included.
 * @returns The property, `''` for one with no rule here, or undefined for the
 *   colour, which the colour resolver writes.
 */
function sharedPrefixProperty(prefix: string, value: string): string | undefined {
    const row = sharedPrefixRow(borderSide(prefix) === undefined ? prefix : 'border');
    if (row === undefined) return undefined;
    const type = typeHint(value) ?? inferDataType(delimitedValue(value), row.types);
    const property = row.property.get(type ?? '*') ?? row.property.get('*');
    return property === '~' ? undefined : property;
}

/** A {@link SHARED_PREFIX_TYPES} entry read: its types in order, and each one's property. */
interface SharedPrefixRow {
    readonly types: readonly string[];
    readonly property: ReadonlyMap<string, string>;
}

/** Each entry, read the first time a class asks for it. */
const sharedPrefixRows = new Map<string, SharedPrefixRow>();

/**
 * @param prefix - A key of {@link SHARED_PREFIX_TYPES}.
 * @returns Its entry read, or undefined for a prefix with none.
 */
function sharedPrefixRow(prefix: string): SharedPrefixRow | undefined {
    const text = own(SHARED_PREFIX_TYPES, prefix);
    if (text === undefined) return undefined;
    let row = sharedPrefixRows.get(prefix);
    if (row === undefined) {
        const property = new Map<string, string>();
        for (const entry of text.split(' ')) {
            const [name, types] = entry.split(':') as [string, string];
            for (const type of types.split(',')) property.set(type, name);
        }
        row = { types: [...property.keys()], property };
        sharedPrefixRows.set(prefix, row);
    }
    return row;
}

/**
 * @param prefix - A prefix.
 * @returns The width property of the border side it names (`border-t`), or
 *   undefined for any other prefix.
 */
function borderSide(prefix: string): string | undefined {
    return prefix.startsWith('border-') ? own(BORDER_SIDES, prefix.slice(7)) : undefined;
}

/**
 * @param value - A class's value.
 * @returns Whether it is a whole `[…]` or `(…)`: the bracket it opens with
 *   closes at its end, so `[1px]/[2px]` is two.
 */
function delimited(value: string): boolean {
    const close = value.startsWith('[') ? ']' : ')';
    if (!value.startsWith('[') && !value.startsWith('(')) return false;
    let depth = 0;
    for (let at = 0; at < value.length; at++) {
        depth += Number(value[at] === value[0]) - Number(value[at] === close);
        if (depth === 0) return at === value.length - 1;
    }
    return false;
}

/**
 * One declaration, or none when either half is empty: a property `dynamic()`
 * has no rule for, or a value with no CSS (`(--a:b)`).
 *
 * @param property - The property.
 * @param value - The CSS value.
 * @returns The declaration, or `''`.
 */
function declare(property: string, value: string): string {
    return property && value && `${property}: ${value}`;
}

/**
 * The declaration a `[…]` or `(…)` value writes on a prefix one property owns.
 *
 * @param property - The property.
 * @param value - The class's value.
 * @returns The declaration, `''` for a value with no CSS, or null when the
 *   value is not delimited.
 */
function arbitraryDeclaration(property: string, value: string): string | null {
    return delimited(value) ? declare(property, delimitedValue(value)) : null;
}

// ── Spacing utilities ─────────────────────────────────────────────────────────

/**
 * Maps Tailwind spacing utility prefix → CSS logical/physical properties (Tailwind v4).
 * Tailwind v4 uses logical properties (padding-inline, margin-block, etc.).
 *
 * @internal Exported so a test can ask Tailwind about every prefix here.
 */
export const SPACING_PROPS: Readonly<Record<string, readonly string[]>> = {
    // Padding
    p: ['padding'],
    pt: ['padding-top'],
    pr: ['padding-right'],
    pb: ['padding-bottom'],
    pl: ['padding-left'],
    px: ['padding-inline'],
    py: ['padding-block'],
    ps: ['padding-inline-start'],
    pe: ['padding-inline-end'],
    pbs: ['padding-block-start'],
    pbe: ['padding-block-end'],
    // Margin
    m: ['margin'],
    mt: ['margin-top'],
    mr: ['margin-right'],
    mb: ['margin-bottom'],
    ml: ['margin-left'],
    mx: ['margin-inline'],
    my: ['margin-block'],
    ms: ['margin-inline-start'],
    me: ['margin-inline-end'],
    mbs: ['margin-block-start'],
    mbe: ['margin-block-end'],
    // Gap
    gap: ['gap'],
    'gap-x': ['column-gap'],
    'gap-y': ['row-gap'],
    // Sizing
    w: ['width'],
    h: ['height'],
    'min-w': ['min-width'],
    'max-w': ['max-width'],
    'min-h': ['min-height'],
    'max-h': ['max-height'],
    size: ['width', 'height'],
    // Position
    top: ['top'],
    right: ['right'],
    bottom: ['bottom'],
    left: ['left'],
    inset: ['inset'],
    'inset-x': ['inset-inline'],
    'inset-y': ['inset-block'],
    // `start`/`end` are what the lowering writes (served on every v4);
    // `inset-s`/`inset-e` are Tailwind 4.2+'s names for the same CSS.
    start: ['inset-inline-start'],
    end: ['inset-inline-end'],
    'inset-s': ['inset-inline-start'],
    'inset-e': ['inset-inline-end'],
    // Flex
    basis: ['flex-basis'],
    // Typography
    indent: ['text-indent'],
    'outline-offset': ['outline-offset'],
    'underline-offset': ['text-underline-offset'],
    // Scroll
    'scroll-m': ['scroll-margin'],
    'scroll-mt': ['scroll-margin-top'],
    'scroll-mr': ['scroll-margin-right'],
    'scroll-mb': ['scroll-margin-bottom'],
    'scroll-ml': ['scroll-margin-left'],
    'scroll-mx': ['scroll-margin-inline'],
    'scroll-my': ['scroll-margin-block'],
    'scroll-ms': ['scroll-margin-inline-start'],
    'scroll-me': ['scroll-margin-inline-end'],
    'scroll-p': ['scroll-padding'],
    'scroll-pt': ['scroll-padding-top'],
    'scroll-pr': ['scroll-padding-right'],
    'scroll-pb': ['scroll-padding-bottom'],
    'scroll-pl': ['scroll-padding-left'],
    'scroll-px': ['scroll-padding-inline'],
    'scroll-py': ['scroll-padding-block'],
    'scroll-ps': ['scroll-padding-inline-start'],
    'scroll-pe': ['scroll-padding-inline-end'],
    // Border spacing: custom properties, read by `READERS`.
    'border-spacing': ['--tw-border-spacing-x', '--tw-border-spacing-y'],
    'border-spacing-x': ['--tw-border-spacing-x'],
    'border-spacing-y': ['--tw-border-spacing-y'],
    // Ring offset (CSS custom property)
    'ring-offset': ['--tw-ring-offset-width'],
};

/** CSS keyword values for size properties (non-numeric). */
const SIZE_KEYWORDS: Record<string, string> = {
    auto: 'auto',
    full: '100%',
    screen: '100vw', // width context; height context uses 100vh — see below
    svw: '100svw',
    dvw: '100dvw',
    lvw: '100lvw',
    svh: '100svh',
    dvh: '100dvh',
    lvh: '100lvh',
    fit: 'fit-content',
    min: 'min-content',
    max: 'max-content',
    none: 'none',
    px: '1px',
    '0': '0',
    xs: 'var(--container-xs)',
    sm: 'var(--container-sm)',
    md: 'var(--container-md)',
    lg: 'var(--container-lg)',
    xl: 'var(--container-xl)',
    '2xl': 'var(--container-2xl)',
    '3xl': 'var(--container-3xl)',
    '4xl': 'var(--container-4xl)',
    '5xl': 'var(--container-5xl)',
    '6xl': 'var(--container-6xl)',
    '7xl': 'var(--container-7xl)',
    prose: 'var(--container-prose)',
};
const HEIGHT_SIZE_PROPERTIES = new Set(['height', 'min-height', 'max-height']);

/**
 * Resolve a finite fraction token to the percentage Tailwind writes,
 * `calc(1 / 2 * 100%)`.
 *
 * @param value Candidate fraction token.
 * @returns The percentage, or null when invalid.
 */
function resolveFraction(value: string): string | null {
    const slash = value.indexOf('/');
    if (slash === -1) {
        return null;
    }
    const numerator = Number.parseFloat(value.slice(0, slash));
    const denominator = Number.parseFloat(value.slice(slash + 1));
    if (Number.isNaN(numerator) || Number.isNaN(denominator) || denominator === 0) {
        return null;
    }
    // As Tailwind writes it, so a negative wraps it the same way.
    return `calc(${value.slice(0, slash)} / ${value.slice(slash + 1)} * 100%)`;
}

/**
 * Resolve keyword, screen, arbitrary, and CSS-variable spacing tokens.
 * @param value - Tailwind spacing token.
 * @param property - Optional CSS property used to select the screen axis.
 * @returns Resolved CSS value, or null for numeric/fraction fallbacks.
 */
function resolveNamedSpacingValue(value: string, property?: string): string | null {
    if (value === '0') return '0';
    if (value === 'px') return '1px';
    if (value === 'screen') {
        return property && HEIGHT_SIZE_PROPERTIES.has(property) ? '100vh' : '100vw';
    }
    const keyword = own(SIZE_KEYWORDS, value);
    if (keyword !== undefined) return keyword;
    if (delimited(value)) return delimitedValue(value);
    return null;
}

/**
 * Resolves a Tailwind spacing/size value to a CSS value string.
 * Handles: 0, px, auto, full, numeric, fraction, arbitrary.
 *
 * @param v - Tailwind spacing value token (e.g. "4", "px", "auto", "[13px]")
 * @param prop - CSS property name, used to disambiguate "screen" (100vh vs 100vw)
 * @returns CSS value string (e.g. "calc(var(--spacing) * 4)", "1px", "auto")
 */
function resolveSpacingValue(v: string, prop?: string): string {
    const namedValue = resolveNamedSpacingValue(v, prop);
    if (namedValue !== null) return namedValue;

    // Fraction: 1/2 → calc(1 / 2 * 100%), as Tailwind writes it.
    const fraction = resolveFraction(v);
    if (fraction !== null) {
        return fraction;
    }

    // A step of the scale: 4 → calc(var(--spacing) * 4); a negative is
    // `negated`'s.
    if (QUARTER_STEP.test(v)) return `calc(var(--spacing) * ${v})`;

    // A name the theme here does not hold (`p-red-500`): no value, as
    // Tailwind writes no rule.
    return '';
}

// ── Color utilities ───────────────────────────────────────────────────────────

/**
 * Maps Tailwind color utility prefix → CSS property.
 *
 * @internal Exported so a test can ask Tailwind about every prefix here.
 */
export const COLOR_PROPS: Readonly<Record<string, string>> = {
    bg: 'background-color',
    text: 'color',
    border: 'border-color',
    'border-t': 'border-top-color',
    'border-r': 'border-right-color',
    'border-b': 'border-bottom-color',
    'border-l': 'border-left-color',
    'border-x': 'border-inline-color',
    'border-y': 'border-block-color',
    'border-s': 'border-inline-start-color',
    'border-e': 'border-inline-end-color',
    'border-bs': 'border-block-start-color',
    'border-be': 'border-block-end-color',
    divide: 'border-color',
    outline: 'outline-color',
    fill: 'fill',
    stroke: 'stroke',
    from: '--tw-gradient-from',
    via: '--tw-gradient-via',
    to: '--tw-gradient-to',
    decoration: 'text-decoration-color',
    accent: 'accent-color',
    caret: 'caret-color',
    shadow: '--tw-shadow-color',
    'inset-shadow': '--tw-inset-shadow-color',
    'inset-ring': '--tw-inset-ring-color',
    ring: '--tw-ring-color',
    'ring-offset': '--tw-ring-offset-color',
    'drop-shadow': '--tw-drop-shadow-color',
    'text-shadow': '--tw-text-shadow-color',
};

/** The colour prefixes whose utility can also be the shadow itself. */
const SHADOW_PREFIXES: ReadonlySet<string> = new Set([
    'shadow',
    'inset-shadow',
    'drop-shadow',
    'text-shadow',
]);

/**
 * Colours Tailwind 4 writes as keywords; `white` and `black` are theme
 * variables, `current` is `currentcolor`.
 */
const DIRECT_COLOR_KEYWORDS = new Set(['transparent', 'inherit', 'currentcolor']);

/**
 * The percentage an opacity modifier names, as Tailwind reads it: the `op`
 * the modifier names (`modifierOp`, shared with the lowering), a number as a
 * percent and `--o` as its variable. `undefined` for a modifier no opacity
 * reads, such as `[2]`, which Tailwind writes as 200%, past what
 * `color-mix()` takes.
 *
 * @param opacity - The modifier after the slash.
 * @returns The percentage, or the variable that holds it.
 */
function opacityPercent(opacity: string): string | undefined {
    const op = modifierOp(opacity);
    if (typeof op === 'number') return `${op}%`;
    return op?.startsWith('--') ? `var(${op})` : op;
}

/**
 * Resolves a Tailwind color value to a CSS value string.
 * Handles: named scales (blue-500), keywords, arbitrary, opacity modifiers.
 *
 * @param v - Tailwind color value token (e.g. "blue-500", "white", "[#ff6b35]", "blue-500/50")
 * @returns CSS value string (e.g. "var(--color-blue-500)", "white", "color-mix(...)")
 */
function resolveColorValue(v: string): string {
    // Opacity modifier: blue-500/50 → color-mix(...), read before the
    // bracket and variable forms so `[#f00]/[0.3]` and `(--c)/(--o)` split.
    // The colour before the slash is any colour this resolves. A modifier no
    // opacity reads leaves the colour alone.
    const split = slashOpacitySplit(v);
    if (split !== undefined) {
        const colorVar = resolveColorValue(split[0]);
        const opacityPct = opacityPercent(split[1]);
        return opacityPct === undefined || colorVar === ''
            ? colorVar
            : `color-mix(in oklab, ${colorVar} ${opacityPct}, transparent)`;
    }

    const keyword = v === 'current' ? 'currentcolor' : v;
    if (DIRECT_COLOR_KEYWORDS.has(keyword)) return keyword;

    // Arbitrary: [#ff6b35], [color:var(--my)]; a variable: (--my-color),
    // (color:--my-color).
    if (delimited(v)) return delimitedValue(v);

    return `var(--color-${v})`;
}

// ── Text size utilities ───────────────────────────────────────────────────────

/** Named Tailwind v4 text sizes → CSS var. */
const TEXT_SIZES = new Set([
    'xs',
    'sm',
    'base',
    'lg',
    'xl',
    '2xl',
    '3xl',
    '4xl',
    '5xl',
    '6xl',
    '7xl',
    '8xl',
    '9xl',
]);

// ── Keyword class lookup ──────────────────────────────────────────────────────

/**
 * Static keyword classes with known CSS output.
 * Only covers classes commonly needed at runtime (form renderers, layout).
 * Build-time classes are always in the manifest → never reach the generator.
 */
const KEYWORD_RULES: Record<string, string> = {
    // Display
    flex: 'display: flex',
    'inline-flex': 'display: inline-flex',
    block: 'display: block',
    'inline-block': 'display: inline-block',
    inline: 'display: inline',
    grid: 'display: grid',
    'inline-grid': 'display: inline-grid',
    hidden: 'display: none',
    contents: 'display: contents',
    'flow-root': 'display: flow-root',
    table: 'display: table',
    'table-row': 'display: table-row',
    'table-cell': 'display: table-cell',
    'list-item': 'display: list-item',
    // Position
    static: 'position: static',
    fixed: 'position: fixed',
    absolute: 'position: absolute',
    relative: 'position: relative',
    sticky: 'position: sticky',
    // Visibility
    visible: 'visibility: visible',
    invisible: 'visibility: hidden',
    collapse: 'visibility: collapse',
    // Overflow
    'overflow-auto': 'overflow: auto',
    'overflow-hidden': 'overflow: hidden',
    'overflow-visible': 'overflow: visible',
    'overflow-scroll': 'overflow: scroll',
    'overflow-clip': 'overflow: clip',
    'overflow-x-auto': 'overflow-x: auto',
    'overflow-x-hidden': 'overflow-x: hidden',
    'overflow-y-auto': 'overflow-y: auto',
    'overflow-y-hidden': 'overflow-y: hidden',
    'overflow-y-scroll': 'overflow-y: scroll',
    'overflow-x-scroll': 'overflow-x: scroll',
    // Flex direction
    'flex-row': 'flex-direction: row',
    'flex-col': 'flex-direction: column',
    'flex-row-reverse': 'flex-direction: row-reverse',
    'flex-col-reverse': 'flex-direction: column-reverse',
    // Flex wrap
    'flex-wrap': 'flex-wrap: wrap',
    'flex-nowrap': 'flex-wrap: nowrap',
    'flex-wrap-reverse': 'flex-wrap: wrap-reverse',
    // Flex sizing
    'flex-1': 'flex: 1',
    'flex-auto': 'flex: auto',
    'flex-none': 'flex: none',
    // Align
    'items-start': 'align-items: flex-start',
    'items-center': 'align-items: center',
    'items-end': 'align-items: flex-end',
    'items-stretch': 'align-items: stretch',
    'items-baseline': 'align-items: baseline',
    'self-start': 'align-self: flex-start',
    'self-center': 'align-self: center',
    'self-end': 'align-self: flex-end',
    'self-stretch': 'align-self: stretch',
    'self-auto': 'align-self: auto',
    // Justify
    'justify-start': 'justify-content: flex-start',
    'justify-center': 'justify-content: center',
    'justify-end': 'justify-content: flex-end',
    'justify-between': 'justify-content: space-between',
    'justify-around': 'justify-content: space-around',
    'justify-evenly': 'justify-content: space-evenly',
    'justify-stretch': 'justify-content: stretch',
    'justify-items-start': 'justify-items: start',
    'justify-items-center': 'justify-items: center',
    'justify-items-end': 'justify-items: end',
    'justify-items-stretch': 'justify-items: stretch',
    // Place
    'place-content-center': 'place-content: center',
    'place-content-start': 'place-content: start',
    'place-content-end': 'place-content: end',
    'place-content-between': 'place-content: space-between',
    'place-content-around': 'place-content: space-around',
    'place-content-evenly': 'place-content: space-evenly',
    'place-items-center': 'place-items: center',
    'place-items-start': 'place-items: start',
    'place-items-end': 'place-items: end',
    'place-items-stretch': 'place-items: stretch',
    // Width / Height special
    'w-auto': 'width: auto',
    'w-full': 'width: 100%',
    'w-screen': 'width: 100vw',
    'w-svw': 'width: 100svw',
    'w-dvw': 'width: 100dvw',
    'w-min': 'width: min-content',
    'w-max': 'width: max-content',
    'w-fit': 'width: fit-content',
    'h-auto': 'height: auto',
    'h-full': 'height: 100%',
    'h-screen': 'height: 100vh',
    'h-svh': 'height: 100svh',
    'h-dvh': 'height: 100dvh',
    'h-min': 'height: min-content',
    'h-max': 'height: max-content',
    'h-fit': 'height: fit-content',
    'min-h-0': 'min-height: 0',
    'min-h-full': 'min-height: 100%',
    'min-h-screen': 'min-height: 100vh',
    'max-h-full': 'max-height: 100%',
    'max-h-screen': 'max-height: 100vh',
    'max-h-none': 'max-height: none',
    'min-w-0': 'min-width: 0',
    'min-w-full': 'min-width: 100%',
    'max-w-full': 'max-width: 100%',
    'max-w-none': 'max-width: none',
    'max-w-screen': 'max-width: 100vw',
    // Font weight keywords
    'font-thin': 'font-weight: 100',
    'font-extralight': 'font-weight: 200',
    'font-light': 'font-weight: 300',
    'font-normal': 'font-weight: 400',
    'font-medium': 'font-weight: 500',
    'font-semibold': 'font-weight: 600',
    'font-bold': 'font-weight: 700',
    'font-extrabold': 'font-weight: 800',
    'font-black': 'font-weight: 900',
    // Font style
    italic: 'font-style: italic',
    'not-italic': 'font-style: normal',
    // Text align
    'text-left': 'text-align: left',
    'text-center': 'text-align: center',
    'text-right': 'text-align: right',
    'text-justify': 'text-align: justify',
    'text-start': 'text-align: start',
    'text-end': 'text-align: end',
    // Text transform
    uppercase: 'text-transform: uppercase',
    lowercase: 'text-transform: lowercase',
    capitalize: 'text-transform: capitalize',
    'normal-case': 'text-transform: none',
    // Text decoration
    underline: 'text-decoration-line: underline',
    overline: 'text-decoration-line: overline',
    'line-through': 'text-decoration-line: line-through',
    'no-underline': 'text-decoration-line: none',
    // Text wrap
    'text-wrap': 'text-wrap: wrap',
    'text-nowrap': 'text-wrap: nowrap',
    'text-balance': 'text-wrap: balance',
    'text-pretty': 'text-wrap: pretty',
    // Whitespace
    'whitespace-normal': 'white-space: normal',
    'whitespace-nowrap': 'white-space: nowrap',
    'whitespace-pre': 'white-space: pre',
    'whitespace-pre-line': 'white-space: pre-line',
    'whitespace-pre-wrap': 'white-space: pre-wrap',
    'whitespace-break-spaces': 'white-space: break-spaces',
    // Border style
    'border-solid': 'border-style: solid',
    'border-dashed': 'border-style: dashed',
    'border-dotted': 'border-style: dotted',
    'border-double': 'border-style: double',
    'border-none': 'border-style: none',
    // Keyword names under a prefix whose resolver would read them as a value
    // (a colour, a scale, a rotation).
    'border-collapse': 'border-collapse: collapse',
    'border-separate': 'border-collapse: separate',
    'stroke-none': 'stroke: none',
    'fill-none': 'fill: none',
    'accent-auto': 'accent-color: auto',
    'ring-inset': '--tw-ring-inset: inset',
    'via-none': '--tw-gradient-via-stops: initial',
    'shadow-initial': '--tw-shadow-color: initial',
    'inset-shadow-initial': '--tw-inset-shadow-color: initial',
    'text-shadow-initial': '--tw-text-shadow-color: initial',
    'outline-none': '--tw-outline-style: none; outline-style: none',
    'scale-none': 'scale: none',
    'rotate-none': 'rotate: none',
    // Rounded special values
    'rounded-none': 'border-radius: 0',
    'rounded-full': 'border-radius: calc(infinity * 1px)',
    // Cursor
    'cursor-auto': 'cursor: auto',
    'cursor-default': 'cursor: default',
    'cursor-pointer': 'cursor: pointer',
    'cursor-wait': 'cursor: wait',
    'cursor-text': 'cursor: text',
    'cursor-move': 'cursor: move',
    'cursor-not-allowed': 'cursor: not-allowed',
    'cursor-crosshair': 'cursor: crosshair',
    'cursor-grab': 'cursor: grab',
    'cursor-grabbing': 'cursor: grabbing',
    // Pointer events
    'pointer-events-none': 'pointer-events: none',
    'pointer-events-auto': 'pointer-events: auto',
    // User select
    'select-none': '-webkit-user-select: none; user-select: none',
    'select-text': '-webkit-user-select: text; user-select: text',
    'select-all': '-webkit-user-select: all; user-select: all',
    'select-auto': '-webkit-user-select: auto; user-select: auto',
    // Object fit
    'object-contain': 'object-fit: contain',
    'object-cover': 'object-fit: cover',
    'object-fill': 'object-fit: fill',
    'object-none': 'object-fit: none',
    'object-scale-down': 'object-fit: scale-down',
    // Truncate
    truncate: 'overflow: hidden; text-overflow: ellipsis; white-space: nowrap',
    'text-ellipsis': 'text-overflow: ellipsis',
    'text-clip': 'text-overflow: clip',
    // Grow / shrink
    grow: 'flex-grow: 1',
    'grow-0': 'flex-grow: 0',
    shrink: 'flex-shrink: 1',
    'shrink-0': 'flex-shrink: 0',
    // Appearance
    'appearance-none': 'appearance: none',
    'appearance-auto': 'appearance: auto',
    // Isolate
    isolate: 'isolation: isolate',
    'isolation-auto': 'isolation: auto',
    // List style
    'list-none': 'list-style-type: none',
    'list-disc': 'list-style-type: disc',
    'list-decimal': 'list-style-type: decimal',
    // Box sizing
    'box-border': 'box-sizing: border-box',
    'box-content': 'box-sizing: content-box',
    // Float
    'float-left': 'float: left',
    'float-right': 'float: right',
    'float-none': 'float: none',
    'float-start': 'float: inline-start',
    'float-end': 'float: inline-end',
    'clear-left': 'clear: left',
    'clear-right': 'clear: right',
    'clear-both': 'clear: both',
    'clear-none': 'clear: none',
    // SR only
    'sr-only':
        'position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0,0,0,0); white-space: nowrap; border-width: 0',
    'not-sr-only':
        'position: static; width: auto; height: auto; padding: 0; margin: 0; overflow: visible; clip: auto; white-space: normal',
};

// ── Border radius utilities ───────────────────────────────────────────────────

const RADIUS_SIZES = new Set(['sm', 'md', 'lg', 'xl', '2xl', '3xl', '4xl']);

// ── CSS escaping ──────────────────────────────────────────────────────────────

/**
 * Escapes a Tailwind class name for use as a CSS selector. A leading digit is
 * escaped by its code point, as Tailwind writes it: `1280:p-4` is
 * `.\31 280\:p-4`, where `\1` would be a different character.
 * @param cls - Tailwind class name to escape
 * @returns escaped CSS selector string safe to use in a rule
 */
export function escapeCSSSelector(cls: string): string {
    // Escape: : / [ ] . # @ ( ) % + ~ = | ^ $ * ,
    return cls
        .replace(/[^\w-]/g, c => `\\${c}`)
        .replace(/^(-?)(\d)/, (_, dash: string, digit: string) => String.raw`${dash}\3${digit} `);
}

// ── Variant parsing ───────────────────────────────────────────────────────────

/**
 * A breakpoint tier name, kept only so imports of the type still compile.
 *
 * @deprecated A class's place in the cascade is its variants' ranks
 * (`variantKey`), not one of a fixed set of tiers.
 */
export type Tier = string; // NOSONAR: S6564, a public name kept so imports of it still compile

/** A class read apart: its variants and its utility. */
export interface ParsedVariants {
    /** The variants as written, the project prefix left out. */
    variants: string[];
    /** The base utility class name (e.g. "p-4", "bg-blue-500"). */
    utility: string;
}

/**
 * Split a class at each `:` outside brackets and parentheses: the `:` in
 * `bg-[url(https://x.example/a.png)]` or `bg-(--a:b)` is part of the value, not a
 * variant separator. One pass over `n` characters.
 *
 * @param cls - The class.
 * @returns Its variants, then the utility.
 */
function splitVariants(cls: string): string[] {
    const parts: string[] = [];
    let depth = 0;
    let start = 0;
    let quote: string | null = null;
    for (let i = 0; i < cls.length; i++) {
        const char = cls[i];
        // An escaped character and a quoted string are text, never a bracket or
        // a separator, as CSS reads them.
        if (char === '\\') i++;
        else if (quote !== null) {
            if (char === quote) quote = null;
        } else if (char === '"' || char === "'") quote = char;
        else if (char === '[' || char === '(') depth++;
        else if ((char === ']' || char === ')') && depth > 0) depth--;
        else if (char === ':' && depth === 0) {
            parts.push(cls.slice(start, i));
            start = i + 1;
        }
    }
    parts.push(cls.slice(start));
    return parts;
}

/**
 * Read a class into its variants and its utility. The project's prefix, the
 * first part of every class under one (`tw:hover:p-4`), is not a variant.
 *
 * @param cls - full Tailwind class name including variant prefixes (e.g. "sm:hover:bg-blue-600")
 * @returns its variants, first first, and its utility
 */
export function parseVariants(cls: string): ParsedVariants {
    const variants = splitVariants(cls);
    const utility = variants.pop() as string;
    const { p } = variantTable();
    if (p !== '' && variants[0] === p) variants.shift();
    return { variants, utility };
}

/**
 * Where a class goes in the cascade: its variants' ranks, highest first, as
 * Tailwind orders the stack. A class whose variants the table does not know
 * writes no rule, so its key is never read.
 *
 * @param cls - The class.
 * @returns The key; empty for a class with no variant, or one the table does not know.
 */
export function variantKey(cls: string): number[] {
    const resolved = resolveVariants(parseVariants(cls).variants, escapeCSSSelector);
    return 'key' in resolved ? resolved.key : [];
}

/**
 * A step of a quarter, the bare numbers Tailwind reads on the spacing scale,
 * `opacity` and `leading`: `4`, `2.5`, `0.75`, not `1.3`.
 */
const QUARTER_STEP = /^\d+(?:\.(?:[05]|[27]5)0*)?$/;

/** A whole number, the only bare number Tailwind reads as a count, time or angle. */
const WHOLE_NUMBER = /^\d+$/;

/** One stage in the ordered utility-to-declaration pipeline. */
type DeclarationResolver = (utility: string) => string | null;

const BORDER_SIDES: Record<string, string> = {
    bs: 'border-block-start-width',
    be: 'border-block-end-width',
    t: 'border-top-width',
    r: 'border-right-width',
    b: 'border-bottom-width',
    l: 'border-left-width',
    x: 'border-inline-width',
    y: 'border-block-width',
    s: 'border-inline-start-width',
    e: 'border-inline-end-width',
};

const ROUNDED_DIRECTIONS: Record<string, string> = {
    t: 'border-top-left-radius: var(--radius); border-top-right-radius: var(--radius)',
    r: 'border-top-right-radius: var(--radius); border-bottom-right-radius: var(--radius)',
    b: 'border-bottom-left-radius: var(--radius); border-bottom-right-radius: var(--radius)',
    l: 'border-top-left-radius: var(--radius); border-bottom-left-radius: var(--radius)',
    tl: 'border-top-left-radius: var(--radius)',
    tr: 'border-top-right-radius: var(--radius)',
    bl: 'border-bottom-left-radius: var(--radius)',
    br: 'border-bottom-right-radius: var(--radius)',
};

const DECLARATION_RESOLVERS: readonly DeclarationResolver[] = [
    resolveSharedPrefixDeclaration,
    resolveOpacityDeclaration,
    resolveZIndexDeclaration,
    resolveBorderDeclaration,
    resolveDivideDeclaration,
    resolveBackgroundDeclaration,
    resolveRadiusDeclaration,
    resolveTextDeclaration,
    resolveLeadingDeclaration,
    resolveTrackingDeclaration,
    resolveFontDeclaration,
    resolveShadowDeclaration,
    resolveBareWidthDeclaration,
    resolveOutlineDeclaration,
    resolveRingDeclaration,
    resolveFlexOrderDeclaration,
    resolveGridDeclaration,
    resolveTransformDeclaration,
    resolveTransitionDeclaration,
    resolveColorDeclaration,
    resolveSpacingDeclaration,
    resolveArbitraryPropertyDeclaration,
];

/* eslint-disable jsdoc/require-param-description, jsdoc/require-returns -- Internal resolvers share the DeclarationResolver contract. */

/**
 * Resolves an opacity utility.
 * @param utility
 */
function resolveOpacityDeclaration(utility: string): string | null {
    if (!utility.startsWith('opacity-')) return null;
    const value = utility.slice(8);
    // A number is a percentage, as Tailwind writes it (`opacity-50` is 50%).
    return numberDeclaration('opacity', value, QUARTER_STEP, '%');
}

/**
 * Resolves a z-index utility.
 * @param utility
 */
function resolveZIndexDeclaration(utility: string): string | null {
    if (!utility.startsWith('z-')) return null;
    const value = utility.slice(2);
    return value === 'auto' ? 'z-index: auto' : numberDeclaration('z-index', value);
}

/**
 * Resolves border width utilities.
 * @param utility
 */
function resolveBorderDeclaration(utility: string): string | null {
    const match = /^border(?:-([a-z]+))?(?:-(\d+))?$/.exec(utility);
    if (match === null) return null;
    const property = match[1] === undefined ? 'border-width' : own(BORDER_SIDES, match[1]);
    return property === undefined ? null : `${property}: ${match[2] ?? 1}px`;
}

/**
 * Resolves a divide's width, reverse and style; a colour is the colour
 * resolver's. Each is written on the children ({@link generateCSSRule}).
 * @param utility
 */
function resolveDivideDeclaration(utility: string): string | null {
    const [, axis, width = ''] = /^divide-([xy])(?:-(.+))?$/.exec(utility) ?? [];
    if (axis === undefined) {
        const style = /^divide-(solid|dashed|dotted|double|none)$/.exec(utility)?.[1];
        return style === undefined ? null : `--tw-border-style: ${style}; border-style: ${style}`;
    }
    const reverse = `--tw-divide-${axis}-reverse`;
    if (width === 'reverse') return `${reverse}: 1`;
    const size = divideWidth(width);
    const [style, start, end] =
        axis === 'x'
            ? ['border-inline-style: var(--tw-border-style)', 'inline-start', 'inline-end']
            : [
                  'border-bottom-style: var(--tw-border-style); border-top-style: var(--tw-border-style)',
                  'top',
                  'bottom',
              ];
    return (
        size &&
        `${reverse}: 0; ${style}; border-${start}-width: calc(${size} * var(${reverse})); border-${end}-width: calc(${size} * calc(1 - var(${reverse})))`
    );
}

/**
 * @param width - What follows `divide-x-`, or `''` for none.
 * @returns The width, or `''` for one Tailwind does not read.
 */
function divideWidth(width: string): string {
    if (width === '') return '1px';
    if (delimited(width)) return delimitedValue(width);
    return WHOLE_NUMBER.test(width) ? `${width}px` : '';
}

/** What each `bg-clip-*` and `bg-origin-*` name writes. */
const BACKGROUND_BOXES: Readonly<Record<string, string>> = {
    border: 'border-box',
    padding: 'padding-box',
    content: 'content-box',
};

/** The blend modes `bg-blend-*` names, as Tailwind lists them. */
const BLEND_MODES: ReadonlySet<string> = new Set(
    'normal multiply screen overlay darken lighten color-dodge color-burn hard-light soft-light difference exclusion hue saturation color luminosity'.split(
        ' ',
    ),
);

/**
 * Resolves the background names under `bg-` that are not a colour.
 * @param utility
 */
function resolveBackgroundDeclaration(utility: string): string | null {
    const [, kind, name = ''] = /^bg-(blend|clip|origin)-(.+)$/.exec(utility) ?? [];
    if (kind === undefined) return null;
    if (kind === 'blend') return BLEND_MODES.has(name) ? `background-blend-mode: ${name}` : '';
    const box = kind === 'clip' && name === 'text' ? 'text' : own(BACKGROUND_BOXES, name);
    return box === undefined ? '' : `background-${kind}: ${box}`;
}

/**
 * Resolves border radius utilities.
 * @param utility
 */
function resolveRadiusDeclaration(utility: string): string | null {
    if (utility === 'rounded') return 'border-radius: var(--radius)';
    if (!utility.startsWith('rounded-')) return null;
    const value = utility.slice(8);
    // rounded-none/full are resolved by KEYWORD_RULES before this resolver.
    if (RADIUS_SIZES.has(value)) return `border-radius: var(--radius-${value})`;
    const direction = own(ROUNDED_DIRECTIONS, value);
    if (direction !== undefined) return direction;
    const directional = /^([trblse]+)-(.+)$/.exec(value);
    if (directional && own(ROUNDED_DIRECTIONS, directional[1]) !== undefined) {
        const size = resolveRadiusValue(directional[2]);
        return size && ROUNDED_DIRECTIONS[directional[1]].replaceAll('var(--radius)', () => size);
    }
    return arbitraryDeclaration('border-radius', value);
}

/**
 * Resolves a directional radius size.
 * @param size
 */
function resolveRadiusValue(size: string): string {
    if (delimited(size)) return delimitedValue(size);
    if (RADIUS_SIZES.has(size)) return `var(--radius-${size})`;
    if (size === 'full') return 'calc(infinity * 1px)';
    // A size the theme does not name: no value, as Tailwind writes no rule.
    return size === 'none' ? '0' : '';
}

/**
 * Resolves text-size utilities.
 * @param utility
 */
function resolveTextDeclaration(utility: string): string | null {
    if (!utility.startsWith('text-') || utility.startsWith('text-opacity')) return null;
    const value = utility.slice(5);
    if (TEXT_SIZES.has(value)) {
        return `font-size: var(--text-${value}); line-height: var(--tw-leading, var(--text-${value}--line-height))`;
    }
    // A size's modifier is its line height (`text-sm/7`); a colour's is its
    // opacity, the colour resolver's. A bracket alone is the shared prefixes'.
    const [size = '', leading = ''] = slashOpacitySplit(value) ?? [];
    let fontSize: string | undefined;
    if (TEXT_SIZES.has(size)) fontSize = `var(--text-${size})`;
    else if (delimited(size) && sharedPrefixProperty('text', size) === 'font-size') {
        fontSize = delimitedValue(size);
    }
    if (fontSize === undefined) return null;
    const lineHeight = leadingValue(leading);
    return lineHeight && `font-size: ${fontSize}; line-height: ${lineHeight}`;
}

/** The line heights a name reads, as a size's modifier and `leading-*`. */
const LEADING_NAMES: ReadonlySet<string> = new Set(['tight', 'snug', 'normal', 'relaxed', 'loose']);

/**
 * @param leading - A size's modifier: `7`, `none`, `tight`, `[20px]`, `(--l)`.
 * @returns The line height, as Tailwind writes it, or `''` for none.
 */
function leadingValue(leading: string): string {
    if (QUARTER_STEP.test(leading)) return `calc(var(--spacing) * ${leading})`;
    if (delimited(leading)) return delimitedValue(leading);
    if (leading === 'none') return '1';
    return LEADING_NAMES.has(leading) ? `var(--leading-${leading})` : '';
}

/**
 * Resolves line-height utilities. `--tw-leading` is what a text size reads, so
 * the line height stays beside a size from any other class.
 * @param utility
 */
function resolveLeadingDeclaration(utility: string): string | null {
    if (!utility.startsWith('leading-')) return null;
    const value = leadingValue(utility.slice(8));
    return value && `--tw-leading: ${value}; line-height: ${value}`;
}

/**
 * Resolves letter-spacing utilities.
 * @param utility
 */
function resolveTrackingDeclaration(utility: string): string | null {
    if (!utility.startsWith('tracking-')) return null;
    const value = utility.slice(9);
    const named: Record<string, string> = {
        tighter: 'var(--tracking-tighter)',
        tight: 'var(--tracking-tight)',
        normal: 'var(--tracking-normal)',
        wide: 'var(--tracking-wide)',
        wider: 'var(--tracking-wider)',
        widest: 'var(--tracking-widest)',
    };
    if (own(named, value) !== undefined) return `letter-spacing: ${named[value]}`;
    return arbitraryDeclaration('letter-spacing', value);
}

/**
 * Resolves font-family utilities.
 * @param utility
 */
function resolveFontDeclaration(utility: string): string | null {
    if (!utility.startsWith('font-') || own(KEYWORD_RULES, utility)) return null;
    const value = utility.slice(5);
    const families: Record<string, string> = {
        sans: 'var(--font-sans, ui-sans-serif, system-ui, sans-serif)',
        serif: 'var(--font-serif, ui-serif, Georgia, serif)',
        mono: 'var(--font-mono, ui-monospace, SFMono-Regular, monospace)',
    };
    return own(families, value) === undefined ? null : `font-family: ${families[value]}`;
}

/**
 * Resolves shadow utilities.
 * @param utility
 */
function resolveShadowDeclaration(utility: string): string | null {
    if (utility === 'shadow') return 'box-shadow: var(--shadow)';
    if (!utility.startsWith('shadow-')) return null;
    const value = utility.slice(7);
    // A bracket Tailwind reads as a colour (`shadow-[#f00]`) is the colour
    // resolver's: it sets the shadow's colour, not the shadow.
    if (value.startsWith('[') && delimited(value)) {
        return isShadowValue(value) ? `box-shadow: ${delimitedValue(value)}` : null;
    }
    if (!SHADOW_SIZE_KEYWORDS.has(value)) return null;
    return value === 'none' ? 'box-shadow: none' : `box-shadow: var(--shadow-${value})`;
}

/**
 * Resolves a text decoration's thickness and a stroke's width with no
 * bracket (`decorationThickness: 2`, `strokeWidth: 2`); a colour is the
 * colour resolver's.
 * @param utility
 */
function resolveBareWidthDeclaration(utility: string): string | null {
    const [, prefix, value = ''] = /^(decoration|stroke)-(.+)$/.exec(utility) ?? [];
    const integer = WHOLE_NUMBER.test(value);
    if (prefix === 'decoration' && (integer || value === 'auto' || value === 'from-font')) {
        return `text-decoration-thickness: ${value}${integer ? 'px' : ''}`;
    }
    return prefix === 'stroke' && integer ? `stroke-width: ${value}` : null;
}

/**
 * Resolves outline utilities.
 * @param utility
 */
function resolveOutlineDeclaration(utility: string): string | null {
    if (!utility.startsWith('outline-')) return null;
    const value = utility.slice(8);
    return WHOLE_NUMBER.test(value) ? `outline-width: ${value}px` : null;
}

/**
 * Resolves ring utilities.
 * @param utility
 */
function resolveRingDeclaration(utility: string): string | null {
    if (utility === 'ring') return '--tw-ring-shadow: 0 0 0 3px var(--tw-ring-color, #3b82f680)';
    if (!utility.startsWith('ring-')) return null;
    const value = utility.slice(5);
    return WHOLE_NUMBER.test(value)
        ? `--tw-ring-shadow: 0 0 0 ${value}px var(--tw-ring-color, #3b82f680)`
        : null;
}

/**
 * Resolves flex sizing, order, and columns.
 * @param utility
 */
function resolveFlexOrderDeclaration(utility: string): string | null {
    if (utility.startsWith('grow-')) return numberDeclaration('flex-grow', utility.slice(5));
    if (utility.startsWith('shrink-')) return numberDeclaration('flex-shrink', utility.slice(7));
    if (utility.startsWith('order-')) {
        const value = utility.slice(6);
        if (value === 'first') return 'order: -9999';
        if (value === 'last') return 'order: 9999';
        return value === 'none' ? 'order: 0' : numberDeclaration('order', value);
    }
    if (!utility.startsWith('columns-')) return null;
    const value = utility.slice(8);
    const arbitrary = arbitraryDeclaration('columns', value);
    if (arbitrary !== null) return arbitrary;
    // A whole number and `auto` as written; any other name is a container size.
    return WHOLE_NUMBER.test(value) || value === 'auto'
        ? `columns: ${value}`
        : `columns: var(--container-${value})`;
}

/**
 * A grid span's count: a bracket or a variable decoded, a bare value only as
 * a whole number, as {@link numberDeclaration} reads one. `col-span-1.5` has
 * no CSS on any Tailwind 4; `col-span-[1.5]` is the spelling (ADR 0042).
 *
 * @param value - The class's value.
 * @returns The CSS value, or undefined for a value Tailwind writes none for.
 */
function wholeOrDelimited(value: string): string | undefined {
    if (delimited(value)) return delimitedValue(value);
    return WHOLE_NUMBER.test(value) ? value : undefined;
}

/**
 * A number utility's declaration: a bracket or a variable decoded, a bare
 * value only when Tailwind reads it (`step`), with the unit Tailwind adds.
 * `grow-2.5` and `p-1.3` have no CSS on any Tailwind 4 (ADR 0042).
 *
 * @param property - The property.
 * @param value - The class's value.
 * @param step - The bare numbers Tailwind reads: whole by default.
 * @param unit - Written after a bare number: `%`, `deg`, `ms`.
 * @returns The declaration, `''` for a delimited value with no CSS, or null.
 */
function numberDeclaration(
    property: string,
    value: string,
    step = WHOLE_NUMBER,
    unit = '',
): string | null {
    return (
        arbitraryDeclaration(property, value) ??
        (step.test(value) ? `${property}: ${value}${unit}` : null)
    );
}

/**
 * @param value - A class's value.
 * @returns It decoded when it is a bracket or a variable, else as written.
 */
function plainValue(value: string): string {
    return delimited(value) ? delimitedValue(value) : value;
}

/**
 * Resolves grid template and span utilities.
 * @param utility
 */
function resolveGridDeclaration(utility: string): string | null {
    if (utility.startsWith('grid-cols-')) return resolveGridTemplate(utility.slice(10), 'columns');
    if (utility.startsWith('grid-rows-')) return resolveGridTemplate(utility.slice(10), 'rows');
    if (utility.startsWith('col-span-')) return resolveGridSpan(utility.slice(9), 'column');
    if (utility.startsWith('row-span-')) return resolveGridSpan(utility.slice(9), 'row');
    return null;
}

/**
 * Resolves a grid template value.
 * @param value
 * @param axis
 */
function resolveGridTemplate(value: string, axis: 'columns' | 'rows'): string | null {
    if (value === 'none' || value === 'subgrid') return `grid-template-${axis}: ${value}`;
    const arbitrary = arbitraryDeclaration(`grid-template-${axis}`, value);
    if (arbitrary !== null) return arbitrary;
    return WHOLE_NUMBER.test(value)
        ? `grid-template-${axis}: repeat(${value}, minmax(0, 1fr))`
        : null;
}

/**
 * Resolves a grid span value.
 * @param value
 * @param axis
 */
function resolveGridSpan(value: string, axis: 'column' | 'row'): string | null {
    if (value === 'full') return `grid-${axis}: 1 / -1`;
    const span = wholeOrDelimited(value);
    return span === undefined ? null : `grid-${axis}: span ${span} / span ${span}`;
}

/**
 * Resolves scale, rotate, and translate utilities.
 * @param utility
 */
function resolveTransformDeclaration(utility: string): string | null {
    // Each axis sets its own variable, which `READERS` reads, so
    // `translate-x-4 translate-y-2` keeps both axes.
    const [, kind, axis, value = ''] = /^(scale|translate)-(?:([xyz])-)?(.+)$/.exec(utility) ?? [];
    if (kind === 'translate') {
        return axis === 'x' || axis === 'y'
            ? declare(`--tw-translate-${axis}`, resolveSpacingValue(value, AXIS_SIZE[axis]))
            : null;
    }
    if (kind === 'scale') return scaleDeclarations(axis, value);
    if (!utility.startsWith('rotate-')) return null;
    const rotate = utility.slice(7);
    return numberDeclaration('rotate', rotate, WHOLE_NUMBER, 'deg');
}

/**
 * @param axis - The axis, or undefined for all of them.
 * @param value - The scale's value.
 * @returns Each axis's variable, the `scale` itself for a bracket on all
 *   axes as Tailwind writes it, or `''` for a value Tailwind does not read.
 */
function scaleDeclarations(axis: string | undefined, value: string): string | null {
    if (axis === undefined && delimited(value)) return arbitraryDeclaration('scale', value);
    const scale = WHOLE_NUMBER.test(value)
        ? `${value}%`
        : delimited(value) && delimitedValue(value);
    if (!scale) return '';
    return (axis === undefined ? ['x', 'y', 'z'] : [axis])
        .map(name => `--tw-scale-${name}: ${scale}`)
        .join('; ');
}

/** The size property a translate axis reads `screen` by. */
const AXIS_SIZE: Readonly<Record<string, string>> = { x: 'width', y: 'height' };

/**
 * Resolves transition utilities.
 * @param utility
 */
function resolveTransitionDeclaration(utility: string): string | null {
    if (utility === 'transition')
        return 'transition-property: color, background-color, border-color, text-decoration-color, fill, stroke, opacity, box-shadow, transform, filter, backdrop-filter; transition-timing-function: var(--tw-ease, ease); transition-duration: var(--tw-duration, 150ms)';
    if (utility === 'transition-all')
        return 'transition-property: all; transition-timing-function: var(--tw-ease, ease); transition-duration: var(--tw-duration, 150ms)';
    if (utility === 'transition-none') return 'transition-property: none';
    if (utility.startsWith('duration-'))
        return resolveTimedTransition(utility.slice(9), 'duration');
    if (utility.startsWith('delay-')) return resolveTimedTransition(utility.slice(6), 'delay');
    if (!utility.startsWith('ease-')) return null;
    const value = utility.slice(5);
    // An easing name is its theme variable, as Tailwind 4 writes it.
    const timingFunction =
        delimited(value) || value === 'linear' ? plainValue(value) : `var(--ease-${value})`;
    return `transition-timing-function: ${timingFunction}`;
}

/**
 * Resolves a transition time.
 * @param value
 * @param kind
 */
function resolveTimedTransition(value: string, kind: 'duration' | 'delay'): string | null {
    return numberDeclaration(`transition-${kind}`, value, WHOLE_NUMBER, 'ms');
}

/**
 * Whether the shared classifier reads this token as the given property group.
 *
 * The class toolkit already decides what a value MEANS, from the same tables
 * `szcn` merges by: `bg-cover` is a size, `bg-red-500` a colour, `text-[#123]`
 * a colour, `text-[14px]` a size. Asking it here is what keeps the dynamic lane
 * from inventing a second answer — and a second answer is exactly how
 * `bg-cover` became `background-color: var(--color-cover)`.
 *
 * An unclassified token gets the benefit of the doubt, so a prefix the toolkit
 * has no opinion about keeps whatever the resolvers made of it.
 *
 * @param utility - The base utility, without variants.
 * @param group - The property group to test for.
 * @returns Whether the classifier disagrees with that group.
 */
function classifiedAsOther(utility: string, group: string): boolean {
    const property = classify(utility)?.property;
    return property !== undefined && property !== group;
}

/**
 * Resolves color utilities.
 * @param utility
 */
function resolveColorDeclaration(utility: string): string | null {
    const prefix = prefixOf(utility);
    if (prefix === undefined || own(COLOR_PROPS, prefix) === undefined) return null;
    const value = utility.slice(prefix.length + 1);
    return value ? colorDeclaration(utility, prefix, value) : null;
}

/**
 * The declaration of one colour utility under its prefix.
 * @param utility
 * @param prefix
 * @param value
 */
function colorDeclaration(utility: string, prefix: string, value: string): string | null {
    // A shadow's size, with an opacity or not (`shadow-sm/50`,
    // `inset-shadow-xs`), is the shadow, not its colour: Tailwind rewrites the
    // colours inside the theme's shadow at build time, which a rule here
    // cannot do from a variable, so it writes none (`dynamic.mdx`).
    if (SHADOW_PREFIXES.has(prefix) && isShadowValue(slashOpacitySplit(value)?.[0] ?? value)) {
        return '';
    }
    const color = slashOpacitySplit(value)?.[0] ?? value;
    // Digits name no colour (`bg-2`), nor does a gradient (`bg-linear-45`),
    // which this writes no rule for.
    if (WHOLE_NUMBER.test(color) || (prefix === 'bg' && isBackgroundGradientString(color)))
        return null;
    if (delimited(color)) {
        // A bracket another property of the prefix reads (`bg-[12px]/50`,
        // `bg-(image:--x)/50`) is not the colour, whatever its slash says.
        if (sharedPrefixProperty(prefix, color) !== undefined) return '';
    } else if (classifiedAsOther(utility, 'color')) {
        // A prefix in this table is not enough: `bg-cover` and `bg-center`
        // live under one, and neither is a colour.
        return null;
    }
    return declare(COLOR_PROPS[prefix] as string, resolveColorValue(value));
}

/**
 * Resolves spacing utilities, including leading-dash negatives.
 * @param utility
 */
function resolveSpacingDeclaration(utility: string): string | null {
    const prefix = prefixOf(utility);
    const properties = prefix === undefined ? undefined : own(SPACING_PROPS, prefix);
    if (prefix === undefined || properties === undefined) return null;
    const value = utility.slice(prefix.length + 1);
    const resolved = PIXEL_SCALE_PREFIXES.has(prefix)
        ? offsetValue(prefix, value)
        : resolveSpacingValue(value, properties[0]);
    return resolved ? properties.map(property => `${property}: ${resolved}`).join('; ') : null;
}

/**
 * An offset's value: a number is pixels, not the spacing scale
 * (`outline-offset-2`), and no size keyword reads (`outline-offset-px`).
 *
 * @param prefix - The offset's prefix.
 * @param value - Its value.
 * @returns The CSS value, or `''` for none.
 */
function offsetValue(prefix: string, value: string): string {
    if (WHOLE_NUMBER.test(value)) return `${value}px`;
    if (delimited(value)) return delimitedValue(value);
    return value === 'auto' && prefix === 'underline-offset' ? value : '';
}

/** The spacing prefixes whose bare number is pixels. */
const PIXEL_SCALE_PREFIXES: ReadonlySet<string> = new Set([
    'outline-offset',
    'underline-offset',
    'ring-offset',
]);

/** Every prefix of the tables, longest first, once {@link prefixOf} asks. */
let knownPrefixes: readonly string[] | undefined;

/**
 * The longest prefix of any table a utility starts with: `outline-offset-2`
 * is `outline-offset`'s and `inset-ring-2` is `inset-ring`'s, never the
 * shorter `outline`'s or `inset`'s, whichever resolver asks first.
 *
 * Cost: O(p) prefix tests for the `p` prefixes of the tables, sorted once.
 *
 * @param utility - The utility, without a leading `-`.
 * @returns The prefix, or undefined.
 */
function prefixOf(utility: string): string | undefined {
    knownPrefixes ??= [
        ...new Set([
            ...Object.keys(COLOR_PROPS),
            ...Object.keys(SPACING_PROPS),
            ...Object.keys(SHARED_PREFIX_TYPES),
        ]),
    ].sort((a, b) => b.length - a.length);
    return knownPrefixes.find(prefix => utility.startsWith(`${prefix}-`));
}

/**
 * Resolves a `[…]` or `(…)` value on a prefix several properties share, to
 * the property its type picks (`text-[12px]` the size, `bg-[12px]` the
 * position, `font-[Inter]` the family). A colour is the colour resolver's.
 * @param utility
 */
function resolveSharedPrefixDeclaration(utility: string): string | null {
    const prefix = prefixOf(utility);
    const value = prefix === undefined ? '' : utility.slice(prefix.length + 1);
    if (prefix === undefined || !delimited(value)) return null;
    const property = sharedPrefixProperty(prefix, value);
    if (property === undefined) return null;
    return declare(borderSide(prefix) ?? property, delimitedValue(value));
}

/**
 * Resolves an arbitrary property utility.
 * @param utility
 */
function resolveArbitraryPropertyDeclaration(utility: string): string | null {
    if (!utility.startsWith('[') || !utility.endsWith(']') || !utility.includes(':')) return null;
    // The property is written as given; only its value is decoded.
    const inner = utility.slice(1, -1);
    const colon = inner.indexOf(':');
    return `${inner.slice(0, colon)}: ${decodeArbitraryValue(inner.slice(colon + 1))}`;
}

/* eslint-enable jsdoc/require-param-description, jsdoc/require-returns */

// ── Main generator ────────────────────────────────────────────────────────────

/**
 * Generates a CSS rule body (without selector) for a utility class.
 * Returns empty string for unknown/unsupported classes.
 *
 * @param utility - the base Tailwind utility (e.g. "p-4", "bg-blue-500", "flex")
 * @returns CSS declarations string (e.g. "padding: calc(var(--spacing) * 4)")
 */
export function generateDeclarations(utility: string): string {
    // ── 0. Security: reject any arbitrary [...] segment that could inject a
    // second declaration into this rule. Only attacker-controllable arbitrary
    // values hit this; csszyx-generated numeric/keyword utilities always pass.
    // Fail safe (emit nothing) rather than throw — a per-render throw is itself
    // a DoS.
    if (!isUtilityArbitrarySafe(utility)) {
        warnUnsafeArbitrary(utility);
        return '';
    }

    const base = unimportant(utility);
    if (base === utility) return baseDeclarations(utility);
    // Each declaration at the top level, so a `;` inside a value stays in it.
    const declarations = base && baseDeclarations(base);
    return (
        declarations &&
        topLevelParts(declarations, ';')
            .map(declaration => `${declaration.trim()} !important`)
            .join('; ')
    );
}

/**
 * A utility without the trailing `!` the lowering writes for `!important`
 * (`mt: '4!'`). The leading `!` of Tailwind 3 is no spelling `sz` has (ADR
 * 0038), so it is read as part of the class.
 *
 * @param utility - The utility.
 * @returns It without its `!`, itself when it has none, or `''` when it has
 *   two.
 */
function unimportant(utility: string): string {
    if (!utility.endsWith('!')) return utility;
    const base = utility.slice(0, -1);
    return base.endsWith('!') ? '' : base;
}

/**
 * The declaration that reads a custom property a utility sets, as Tailwind
 * writes it in the same rule: a variable no declaration reads styles
 * nothing. A utility gets the reader of the first entry its first
 * declaration starts with. A fallback is the initial value Tailwind
 * registers. `dynamic()` registers the same ones (`REGISTERED_PROPERTIES` in
 * `injector.ts`), so the fallback serves a browser with no
 * `CSS.registerProperty`.
 */
const READERS: ReadonlyArray<readonly [property: string, reader: string]> = [
    [
        '--tw-border-spacing-',
        'border-spacing: var(--tw-border-spacing-x, 0) var(--tw-border-spacing-y, 0)',
    ],
    ['--tw-translate-', 'translate: var(--tw-translate-x, 0) var(--tw-translate-y, 0)'],
    ['--tw-scale-z', 'scale: var(--tw-scale-x, 1) var(--tw-scale-y, 1) var(--tw-scale-z, 1)'],
    ['--tw-scale-', 'scale: var(--tw-scale-x, 1) var(--tw-scale-y, 1)'],
    [
        '--tw-ring-offset-width',
        '--tw-ring-offset-shadow: var(--tw-ring-inset,) 0 0 0 var(--tw-ring-offset-width) var(--tw-ring-offset-color, #fff)',
    ],
];

/**
 * @param utility - A utility with no `!`.
 * @returns Its declarations, a negative's negated, each custom property with
 *   its reader, or `''` for none.
 */
function baseDeclarations(utility: string): string {
    const declarations = utility.startsWith('-')
        ? negated(utility.slice(1))
        : positiveDeclarations(utility);
    const reader = READERS.find(([property]) => declarations.startsWith(property))?.[1];
    return reader === undefined ? declarations : `${declarations}; ${reader}`;
}

/**
 * @param utility - A utility with no `!` and no leading `-`.
 * @returns Its declarations, or `''` for none.
 */
function positiveDeclarations(utility: string): string {
    // ── 1. Keyword lookup (fastest path) ───────────────────────────────────
    const keywordRule = own(KEYWORD_RULES, utility);
    if (keywordRule !== undefined) {
        return keywordRule;
    }
    for (const resolver of DECLARATION_RESOLVERS) {
        const declarations = resolver(utility);
        if (declarations !== null) return declarations;
    }
    return '';
}

/**
 * @param value - A positive's CSS value.
 * @param token - The class's value, `px` in `-mt-px`.
 * @returns The value negated as Tailwind writes it.
 */
function negatedValue(value: string, token: string): string {
    if (token === 'px' || token === 'full') return `-${value}`;
    const spacing = /^calc\(var\(--spacing\) \* ([\d.]+)\)$/.exec(value)?.[1];
    return spacing === undefined ? `calc(${value} * -1)` : `calc(var(--spacing) * -${spacing})`;
}

/** The prefixes Tailwind writes a negative for, longest first. */
const NEGATED_PREFIXES: readonly string[] = [
    ...'m mt mr mb ml mx my ms me mbs mbe top right bottom left inset inset-x inset-y start end inset-s inset-e indent outline-offset underline-offset z order tracking rotate scale scale-x scale-y scale-z translate-x translate-y'.split(
        ' ',
    ),
    ...'m mt mr mb ml mx my ms me'.split(' ').map(side => `scroll-${side}`),
].sort((a, b) => b.length - a.length);

/**
 * The declarations of a negative, `-mt-4`, as Tailwind writes them: the
 * positive's, each value negated, on a prefix Tailwind negates and whose
 * longest prefix it is (`-inset-ring-2` is `inset-ring`'s, which it does not).
 * A spacing number takes the sign, `px` and `full` take a `-`, and any other
 * value is multiplied by -1.
 *
 * @param utility - The utility, its `-` taken off.
 * @returns The declarations, or `''` for none.
 */
function negated(utility: string): string {
    const prefix = NEGATED_PREFIXES.find(name => utility.startsWith(`${name}-`));
    if (prefix === undefined || (prefixOf(utility)?.length ?? 0) > prefix.length) return '';
    const token = utility.slice(prefix.length + 1);
    // A static utility's name has no negative in Tailwind (`order: '-first'`
    // lowers to `-order-first`, which writes no rule), nor does a keyword
    // value such as `auto`.
    if (STATIC_NAMES.has(token)) return '';
    const parts = topLevelParts(positiveDeclarations(utility), ';')
        .filter(declaration => declaration.trim())
        .map(declaration => declaration.trim().split(/: (.*)/s) as [string, string]);
    if (parts.length === 0 || parts.some(([, value]) => /^[a-z-]+$/i.test(value))) return '';
    return parts
        .map(([property, value]) => `${property}: ${negatedValue(value, token)}`)
        .join('; ');
}

/** A marker class a `group-*` or `peer-*` variant selects on. */
const MARKER_CLASS = /^(?:group|peer)(?:\/[\w-]+)?$/;

/** The names of the static utilities on a negated prefix: `order-first`. */
const STATIC_NAMES: ReadonlySet<string> = new Set(['first', 'last', 'none']);

/**
 * Generates a complete CSS rule string for a Tailwind class name.
 *
 * @param className - full Tailwind class (e.g. "hover:bg-blue-500", "sm:p-4", "p-4")
 * @param report - Whether a class with no rule is reported; false when a rule
 *   is written again for a class already reported (a new variant table, a
 *   `dynamicReport()` tally), so each occurrence counts once.
 * @returns CSS rule string (e.g. "@media (hover: hover) { .hover\\:bg-blue-500:hover { background-color: var(--color-blue-500) } }")
 *          or empty string for unknown classes
 */
export function generateCSSRule(className: string, report = true): string {
    return ruleFor(className, `.${escapeCSSSelector(className)}`, report);
}

/**
 * The rule of a built class, scoped to the elements that also carry a
 * runtime class: `.md\:p-8:where(.p-4)`. `:where()` adds no specificity, so
 * the copy and the runtime rule resolve by their order in the sheet, as the
 * build orders them (TASK-13.72). Writes no diagnostic: the class is built,
 * and a class the generator cannot write keeps only its built rule.
 *
 * @param className - The built class, as the lowering writes it.
 * @param name - The name the element carries: mangled in a mangled build.
 * @param within - The runtime class the copy is scoped to.
 * @returns The rule, or `''` when the generator writes none for the class.
 */
export function scopedCopyRule(className: string, name: string, within: string): string {
    return ruleFor(
        className,
        `.${escapeCSSSelector(name)}:where(.${escapeCSSSelector(within)})`,
        false,
    );
}

/**
 * The property names a generated rule declares, in its innermost block.
 *
 * @param cssRule - A rule from {@link generateCSSRule} or {@link scopedCopyRule}.
 * @returns The names, in order.
 */
export function declaredProperties(cssRule: string): string[] {
    const body = cssRule.slice(cssRule.lastIndexOf('{') + 1, cssRule.indexOf('}'));
    return topLevelParts(body, ';')
        .map(part => part.slice(0, part.indexOf(':')).trim())
        .filter(Boolean);
}

/**
 * Name the theme variables a declaration reads as Tailwind does under the
 * project's prefix (`var(--tw-spacing)` under `prefix(tw)`). Every variable
 * the generator writes is a theme variable or one of Tailwind's own
 * `--tw-*`, which keep their name. A variable the class spells itself
 * (`bg-(--brand)`, `p-[calc(var(--spacing)*3)]`) is the project's own, and
 * Tailwind leaves it as written.
 *
 * @param declarations - The declarations.
 * @param className - The class they are for.
 * @returns The declarations, renamed.
 */
function prefixThemeVariables(declarations: string, className: string): string {
    const { p } = variantTable();
    if (p === '') return declarations;
    const spelled = new Set(className.split(/[^\w-]+/));
    return declarations.replaceAll(/var\(--(?!tw-)([\w-]+)/g, (reference, name: string) =>
        spelled.has(`--${name}`) ? reference : `var(--${p}-${name}`,
    );
}

/**
 * @param className - The class, as the lowering writes it.
 * @param classSelector - The selector for the class itself, escaped.
 * @param report - Whether to say why a class has no rule; false for a copy
 *   and for a rule written again.
 * @returns The rule, or `''`.
 */
function ruleFor(className: string, classSelector: string, report: boolean): string {
    const { utility, variants } = parseVariants(className);
    // A marker class (`group`, `peer/name`) has no declaration: the variants
    // of its children select on it, so it is not a class with no rule.
    if (variants.length === 0 && MARKER_CLASS.test(utility)) return '';
    const resolved = resolveVariants(variants, escapeCSSSelector);
    // A variant with no rule in the table, or a `css:` declaration (a
    // whole-utility arbitrary property, build-time only): no rule rather than
    // a wrong one.
    if ('unknown' in resolved) {
        warnUnsupported(report, 'variant', className, resolved.unknown);
        return '';
    }
    const base = unimportant(utility);
    if (base.startsWith('[') && base.endsWith(']') && base.includes(':')) {
        warnUnsupported(report, 'css-property', className);
        return '';
    }
    // Text a runtime value put into the utility reaches the declaration only
    // through a structure that states one value.
    if (!isUtilityStructureSafe(utility)) {
        warnUnsafeArbitrary(utility, report);
        return '';
    }
    // A stylesheet that imports Tailwind `important` makes every declaration
    // `!important`, as the trailing `!` does for one.
    const declarations = prefixThemeVariables(
        generateDeclarations(variantTable().i === 1 && base === utility ? `${utility}!` : utility),
        className,
    );

    if (!declarations) {
        warnUnsupported(report, 'class', className);
        return '';
    }

    const selector = `${resolved.before}${classSelector}${resolved.after}`;
    // A divide styles the children between which it draws, as Tailwind does.
    const rule = base.startsWith('divide-')
        ? `:where(${selector} > :not(:last-child)) { ${declarations} }`
        : `${selector} { ${declarations} }`;
    // An `important` stylesheet's utilities in a layer (TASK-13.94): a layered
    // `!important` beats an unlayered one, so the rule goes into that layer,
    // where the injected sheet comes after the page's.
    const { i, l } = variantTable();
    return (i === 1 && l ? [`@layer ${l}`, ...resolved.atRules] : resolved.atRules).reduceRight(
        (inner, atRule) => `${atRule} { ${inner} }`,
        rule,
    );
}
