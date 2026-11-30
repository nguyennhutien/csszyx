/**
 * What `dynamic()` writes for a variant, against what the Tailwind it read the
 * table from writes (ADR 0039 item 6). Shared by the vitest sweep on the pin
 * and by `scripts/check-tailwind-versions.mjs` on every version of the matrix,
 * so both ask the same classes the same way.
 *
 * The classes: every single variant in the table, every family with every
 * single variant (named as well where the family takes a name), and every
 * single variant stacked on a handful of others in both orders. A class
 * `dynamic()` writes no rule for is not compared: a refusal is never wrong
 * CSS. A class it writes a rule for must get Tailwind's rule, read flat, and
 * every two classes must be in Tailwind's order.
 *
 * @module
 */
import { compareKeys } from '../../dynamic/src/variants.js';
import { readFlatRule, type VariantTable } from '../src/variant-table.js';

/** What the sweep needs from a design system. */
export interface SweepOracle {
    cssFor(classes: readonly string[]): Array<string | null>;
    classOrder(classes: readonly string[]): Array<bigint | null>;
}

/** What `dynamic()` gives for a class, with the table registered. */
export interface SweepDynamic {
    generateCSSRule(className: string): string;
    variantKey(className: string): number[];
}

/** Single variants stacked on every other one, both ways round. */
const STACKED_ON = ['hover', 'focus', 'first', 'dark', 'group-hover', 'peer-focus'];

/**
 * The classes the sweep asks about, for a table.
 *
 * @param table - The table.
 * @returns Classes, each with the utility `p-4`.
 */
export function sweepClasses(table: VariantTable): string[] {
    const prefix = table.p === '' ? '' : `${table.p}:`;
    const singles = Object.keys(table.s);
    const variants: string[] = [...singles];
    for (const [family, row] of Object.entries(table.g)) {
        for (const single of singles) {
            variants.push(`${family}-${single}`);
            if (row[3] === 1) variants.push(`${family}-${single}/card`);
        }
    }
    for (const single of singles) {
        for (const other of STACKED_ON) {
            if (other === single) continue;
            variants.push(`${single}:${other}`, `${other}:${single}`);
        }
    }
    return [...new Set(variants)].map(variant => `${prefix}${variant}:p-4`);
}

/** What the sweep found. */
export interface SweepFindings {
    /** Classes `dynamic()` writes a rule for that Tailwind writes otherwise. */
    unlike: string[];
    /** Pairs `dynamic()` would insert in another order than Tailwind's. */
    order: string[];
    /** How many classes `dynamic()` wrote a rule for. */
    written: number;
}

/**
 * Compare `dynamic()` with Tailwind on every sweep class.
 *
 * O(c) renders and O(w²) key comparisons for c classes, w of them written.
 *
 * @param table - The table `dynamic()` has registered.
 * @param oracle - The Tailwind the table was read from.
 * @param runtime - `dynamic()`'s generator, with the table registered.
 * @returns The findings, sorted.
 */
export function sweepVariantTable(
    table: VariantTable,
    oracle: SweepOracle,
    runtime: SweepDynamic,
): SweepFindings {
    const classes = sweepClasses(table);
    const theirs = oracle.cssFor(classes);
    const unlike: string[] = [];
    const written: string[] = [];
    classes.forEach((cls, index) => {
        const ours = runtime.generateCSSRule(cls);
        if (ours === '') return;
        written.push(cls);
        const css = theirs[index];
        // Under a prefix the declarations read the theme variables by the
        // prefixed name (`--tw-spacing`), as Tailwind's do. Tailwind's rule
        // comes without the layer its compile puts it in, which ours names.
        const flat = readFlatRule(ours);
        if (table.l !== undefined && flat?.atRules[0] === `@layer ${table.l}`) flat.atRules.shift();
        // Two rules neither reads as one are not the same rule (TASK-13.83).
        const same =
            css != null &&
            flat !== null &&
            JSON.stringify(flat) === JSON.stringify(readFlatRule(css));
        if (!same) unlike.push(cls);
    });
    const twOrder = oracle.classOrder(written);
    const keys = written.map(cls => runtime.variantKey(cls));
    const order: string[] = [];
    for (let a = 0; a < written.length; a++) {
        for (let b = a + 1; b < written.length; b++) {
            const tw = (twOrder[a] ?? 0n) - (twOrder[b] ?? 0n);
            const ours = compareKeys(keys[a] as number[], keys[b] as number[]);
            const twSign = Number(tw > 0n) - Number(tw < 0n);
            // Equal keys are one set of variants, which Tailwind orders by
            // name; `dynamic()` keeps them in the order they came.
            if (ours !== 0 && Math.sign(ours) !== twSign) order.push(`${written[a]} ${written[b]}`);
        }
    }
    return { unlike: unlike.sort(), order: order.sort(), written: written.length };
}
