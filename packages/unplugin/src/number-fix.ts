/**
 * What to write instead of a number the project's Tailwind serves no class
 * for.
 *
 * csszyx writes a number bare (`{ grow: 2.5 }` → `grow-2.5`), and which bare
 * numbers are served is the project's answer. So is the way out, and it is
 * read from the classes next to the dead one, never from a table of keys:
 *
 * - `grow-[2.5]` sets `flex-grow: 2.5`, and that property takes a number:
 *   write the bracket.
 * - `opacity-33` sets `opacity: 33%`, so a bare number counts in `%`: write
 *   the exact value with that unit. A unit is read only when every served
 *   neighbour other than 0 writes its own number with it: `m-0` sets
 *   `margin: 0px` and `m-0.25` a multiple of `--spacing`, so `m-0.3` gets
 *   none.
 * - A class with the sign `sz` hoisted (`-rotate-2.5`) gets the nearest
 *   negatives the project serves (`-rotate-2`, `-rotate-3`) and no spelling
 *   of its own: Tailwind serves a negative only where the property takes one,
 *   and the CSS grammar does not say which (`border-width: -1px` parses, and
 *   the browser drops it).
 * - `z-[1.5]` is served too, but `z-index` takes a whole number and the
 *   browser drops the declaration. Nothing exact exists, so the nearest
 *   served classes are named.
 *
 * Which CSS properties take a number with a fraction is CSS's own grammar,
 * the same under every Tailwind version ({@link FRACTION_PROPERTIES}).
 *
 * @module
 */
import { splitHoistedSign } from './class-parts.js';
import { candidateDeclarationsFromCss } from './merge-signature.js';

/** The CSS of each class asked about, one array per root, index for index. */
export type CssPerRoot = (classes: readonly string[]) => Array<Array<string | null>>;

/** The spelling that replaces a dead number, by what the project serves. */
export type NumberFix =
    /** The property takes the number itself, in brackets. */
    | { form: 'bracket'; bracket: string }
    /** A bare number counts in a unit here: the same number with it. */
    | { form: 'unit'; exact: string }
    /** Both are valid CSS and mean different sizes. */
    | { form: 'unit-or-bracket'; exact: string; bracket: string; unit: string }
    /** No exact spelling: the nearest classes the project serves. */
    | { form: 'nearest'; nearest: string[] };

/**
 * The CSS properties a Tailwind utility sets whose grammar takes a number
 * with a fraction; `font-weight` only from 1 to 1000. `number-fix.test.ts` holds the list to `css-tree`'s
 * grammar, for every property a class with a bracketed number sets.
 */
export const FRACTION_PROPERTIES: ReadonlySet<string> = new Set([
    'aspect-ratio',
    'flex',
    'flex-grow',
    'flex-shrink',
    'font-weight',
    'line-height',
    'opacity',
    'scale',
    'stroke-width',
    'zoom',
]);

/** The distances between served numbers Tailwind's scales use. */
const STEPS = [0.25, 0.5, 1] as const;

/** Each number with its unit in a CSS value: `33%`, `12deg`. */
const NUMBER_WITH_UNIT = /(?<![\w.-])(\d+(?:\.\d+)?)(%|[a-z]+)(?![\w%])/g;

/** A class that ends in a number, cut around it. */
interface NumberClass {
    /** Everything before the number, its `-` included. */
    head: string;
    /** The number as the class writes it. */
    text: string;
    /** `%` when the class carries one. */
    percent: string;
    /** `!` when the class ends in one. */
    important: string;
}

/**
 * Cut a class at the number it ends in.
 *
 * One pass from the last `-`, so the cost is linear in the class's length.
 *
 * @param className - The class, as emitted.
 * @returns The parts, or null when it ends in no plain number.
 */
export function numberClassOf(className: string): NumberClass | null {
    const start = className.lastIndexOf('-') + 1;
    const match = /^(\d+(?:\.\d+)?)(%?)(!?)$/.exec(className.slice(start));
    if (start < 2 || match === null) return null;
    const [, text, percent, important] = match as unknown as [string, string, string, string];
    return { head: className.slice(0, start), text, percent, important };
}

/**
 * The served numbers a dead one can fall between, nearest first on each side.
 *
 * @param parts - The dead class.
 * @returns The classes below it and above it.
 */
function neighbours(parts: NumberClass): { below: string[]; above: string[] } {
    const value = Number(parts.text);
    const write = (numbers: number[]): string[] =>
        [...new Set(numbers)]
            .filter(number => number !== value)
            .map(number => `${parts.head}${number}${parts.percent}${parts.important}`);
    return {
        below: write(STEPS.map(step => Math.floor(value / step) * step)),
        above: write(STEPS.map(step => Math.ceil(value / step) * step)),
    };
}

/**
 * A class with a value in brackets in place of its number.
 *
 * @param parts - The dead class.
 * @param value - What the brackets hold.
 * @returns The class.
 */
function bracketed(parts: NumberClass, value: string): string {
    return `${parts.head}[${value}]${parts.important}`;
}

/**
 * The unit a served whole number is written with (`33` in `opacity: 33%`).
 *
 * @param className - The served class.
 * @param css - Its CSS.
 * @returns The unit, or null when the number stands alone or is not there.
 */
function unitOf(className: string, css: string): string | null {
    // Asked only of a neighbour, which ends in a number by construction.
    const number = (numberClassOf(className) as NumberClass).text;
    for (const { value } of candidateDeclarationsFromCss(className, css) ?? []) {
        for (const [, digits, unit] of value.matchAll(NUMBER_WITH_UNIT)) {
            if (digits === number) return unit as string;
        }
    }
    return null;
}

/**
 * Whether a class sets a property to exactly this number, and the property
 * takes one with a fraction.
 *
 * @param className - The class with the number in brackets.
 * @param css - Its CSS, or null when no root serves it.
 * @param number - The number.
 * @returns True when the browser keeps the declaration.
 */
function takesNumber(className: string, css: string | null, number: string): boolean {
    const declarations = candidateDeclarationsFromCss(className, css) ?? [];
    return declarations.some(
        ({ property, value }) =>
            value === number &&
            FRACTION_PROPERTIES.has(property) &&
            (property !== 'font-weight' || (Number(number) >= 1 && Number(number) <= 1000)),
    );
}

/**
 * What to write instead of each dead class that ends in a number.
 *
 * Asked in two calls whatever the number of classes: the neighbours and the
 * bracket of every class, then the spellings with the units those showed. A
 * class one root serves counts as served, as everywhere a dead class is
 * judged. Cost is linear in the number of classes; each asks at most 8
 * questions.
 *
 * @param classes - Dead classes, as emitted. Any other class is left out.
 * @param cssPerRoot - The project's Tailwind.
 * @returns Class to fix, for the classes that have one.
 */
export function numberFixes(
    classes: readonly string[],
    cssPerRoot: CssPerRoot,
): Map<string, NumberFix> {
    const asked = classes.flatMap(className => {
        const parts = numberClassOf(className);
        if (parts === null) return [];
        const signed = splitHoistedSign(className) !== null;
        return [{ className, parts, signed, ...neighbours(parts) }];
    });
    const fixes = new Map<string, NumberFix>();
    if (asked.length === 0) return fixes;

    const known = new Map<string, string | null>();
    const ask = (questions: readonly string[]): void => {
        const unique = [...new Set(questions)].filter(question => !known.has(question));
        if (unique.length === 0) return;
        const roots = cssPerRoot(unique);
        for (const [index, question] of unique.entries()) {
            known.set(question, roots.map(css => css[index]).find(css => css != null) ?? null);
        }
    };
    const served = (className: string): boolean => known.get(className) != null;

    ask(
        asked.flatMap(({ parts, signed, below, above }) => [
            ...below,
            ...above,
            ...(signed ? [] : [bracketed(parts, parts.text + parts.percent)]),
        ]),
    );
    const withUnit = asked.map(entry => {
        const scale = [...entry.below, ...entry.above];
        const unit = entry.signed ? null : entry.parts.percent || unitOfScale(scale);
        return { ...entry, unit };
    });
    ask(
        withUnit.flatMap(({ parts, unit }) =>
            unit === null ? [] : [bracketed(parts, parts.text + unit)],
        ),
    );
    for (const { className, parts, signed, below, above, unit } of withUnit) {
        const exact =
            unit !== null && served(bracketed(parts, parts.text + unit))
                ? `'${parts.text}${unit}'`
                : null;
        const inBrackets = bracketed(parts, parts.text);
        const number =
            !signed && takesNumber(inBrackets, known.get(inBrackets) ?? null, parts.text);
        const bracket = `'[${parts.text}]'`;
        const nearest = [below.find(served), above.find(served)].filter(name => name !== undefined);
        if (exact !== null && number) {
            fixes.set(className, { form: 'unit-or-bracket', exact, bracket, unit: unit as string });
        } else if (exact !== null) fixes.set(className, { form: 'unit', exact });
        else if (number) fixes.set(className, { form: 'bracket', bracket });
        else if (nearest.length > 0) fixes.set(className, { form: 'nearest', nearest });
    }
    return fixes;

    /**
     * The unit a scale writes its numbers with: the one every served class of
     * it other than 0 shows beside its own number. A 0 shows any unit
     * (`margin: 0px` on a scale of `--spacing` multiples), so it has no say.
     *
     * @param scale - Classes of one utility, each ending in a number.
     * @returns The unit, or null when one of them shows none or they differ.
     */
    function unitOfScale(scale: readonly string[]): string | null {
        const units = new Set(
            scale
                .filter(
                    name => served(name) && Number((numberClassOf(name) as NumberClass).text) !== 0,
                )
                .map(name => unitOf(name, known.get(name) as string)),
        );
        const [only] = units;
        return units.size === 1 && only !== null && only !== undefined ? only : null;
    }
}
