/**
 * How the project's Tailwind wraps each variant, for `dynamic()` (ADR 0039).
 *
 * `dynamic()` writes rules at run time with no Tailwind to ask, so the build
 * asks for it: it renders one sample class per variant (`<variant>:p-4`) and
 * keeps the text around the declaration, the `@media`/`@container`/`@supports`
 * chain and the selector on each side of the class. A variant whose sample is
 * more than that (a second rule, an extra declaration) is left out, and
 * `dynamic()` writes no rule for it.
 *
 * A family (`group-<x>`, `peer-<x>`, `not-<x>`, `has-<x>`, `in-<x>`) gets one
 * rule, read off one sample, and `dynamic()` composes it with any single
 * variant at run time; every single variant the rule does not compose as
 * Tailwind does is listed with the family.
 *
 * Cost: one `candidatesToCss` call for the bare sample and one over the
 * singles, two per family (its probe, then the singles again), and one
 * `getVariantOrder`, so O(v · f) renders for v singles and f families, once
 * per build.
 *
 * @module
 */
import { PROPERTY_MAP } from '@csszyx/compiler';
import { sortStrings } from '@csszyx/compiler/internal';

import { cssCodeIndexOf, cssOpaqueEnd, stripCssBlockComments } from './css-comments.js';

/** The format of {@link VariantTable}; a reader refuses any other. */
export const VARIANT_TABLE_FORMAT = 1;

/**
 * A single variant: its rank in Tailwind's order, the selector text before and
 * after the class, then each at-rule prelude, outermost first.
 */
export type SingleVariantRow = [rank: number, before: string, after: string, ...atRules: string[]];

/**
 * A family: its rank, which side of the class its selector goes (0 after, 1
 * before), whether an at-rule variant composes (1) or is refused (0), whether
 * it takes a `/name` (1), the text before the name, the text after the name
 * and before the inner variant's selector, the text after it, then each single
 * variant it does not compose by this rule.
 */
export type FamilyVariantRow = [
    rank: number,
    side: 0 | 1,
    media: 0 | 1,
    nameable: 0 | 1,
    head: string,
    nameTail: string,
    tail: string,
    ...except: string[],
];

/** What `dynamic()` reads to wrap a variant as the project's Tailwind does. */
export interface VariantTable {
    /** {@link VARIANT_TABLE_FORMAT}. */
    f: typeof VARIANT_TABLE_FORMAT;
    /** 1 when the stylesheet makes every declaration `!important`. */
    i: 0 | 1;
    /** The utility prefix, `''` for none. */
    p: string;
    /**
     * The cascade layer an `important` stylesheet puts its utilities in
     * (`utilities`, nested ones joined by `.`); absent when it puts them in
     * none, or is not `important`. A layered `!important` beats an unlayered
     * one, so `dynamic()` writes its rules into this layer.
     */
    l?: string;
    /** Single variants by name. */
    s: Record<string, SingleVariantRow>;
    /** Families by name. */
    g: Record<string, FamilyVariantRow>;
}

/** The slice of Tailwind's design system the table is read from. */
export interface VariantDesignSystem {
    candidatesToCss(candidates: string[]): Array<string | null>;
    getVariants(): Array<{
        name: string;
        values: string[];
        isArbitrary: boolean;
        hasDash: boolean;
    }>;
    getClassOrder(classes: string[]): Array<[string, bigint | null]>;
    parseVariant(variant: string): unknown;
    getVariantOrder(): Map<unknown, number>;
}

/** The families `dynamic()` composes (ADR 0039 item 6). */
export const VARIANT_FAMILIES: readonly string[] = ['not', 'group', 'peer', 'has', 'in'];

/** The utility every sample carries. */
const SAMPLE = 'p-4';

/** A group name no project writes, to find where a name goes. */
const NAME_PROBE = 'csszyxprobe';

/** A sample read apart. */
interface Wrapper {
    atRules: string[];
    before: string;
    after: string;
}

/**
 * Escape a class name as `CSS.escape` does, which is what Tailwind writes.
 *
 * @param name - The class.
 * @returns The selector text for it, without the leading `.`.
 */
export function cssEscape(name: string): string {
    let out = '';
    for (let i = 0; i < name.length; i++) {
        const char = name.charAt(i);
        // A pair's two halves are each >= 0x80 and kept as they are.
        const code = name.codePointAt(i) as number;
        const digit = code >= 0x30 && code <= 0x39;
        if (code === 0) out += '�';
        else if (
            (code >= 0x01 && code <= 0x1f) ||
            code === 0x7f ||
            (digit && (i === 0 || (i === 1 && name.startsWith('-'))))
        ) {
            out += `\\${code.toString(16)} `;
        } else if (i === 0 && char === '-' && name.length === 1) out += String.raw`\-`;
        else if (code >= 0x80 || /[\w-]/.test(char)) out += char;
        else out += `\\${char}`;
    }
    return out;
}

/**
 * Declarations with their layout folded, so a nested copy reads as the bare one.
 *
 * @param body - Declarations as rendered.
 * @returns Them on one line, single-spaced.
 */
function squash(body: string): string {
    const single = body.trim().replace(/\s+/g, ' ');
    return single.endsWith(';') ? single.slice(0, -1).trimEnd() : single;
}

/**
 * The index of the `}` that closes the block opened just before `start`,
 * reading past comments, strings and escapes with the shared CSS reader.
 *
 * @param css - Rendered CSS.
 * @param start - Index just after the `{`.
 * @returns The index, or -1.
 */
function blockEnd(css: string, start: number): number {
    let depth = 1;
    let index = start;
    while (index < css.length) {
        const skipped = cssOpaqueEnd(css, index);
        if (skipped !== -1) {
            index = skipped;
            continue;
        }
        const char = css[index];
        if (char === '{') depth++;
        else if (char === '}' && --depth === 0) return index;
        index++;
    }
    return -1;
}

/**
 * A nested selector with its parent put where `&` stands in code; an `&` in
 * a string or an escape (`[x="a&b"]`, `.a\&b`) is text and stays.
 *
 * @param nested - The nested rule's selector.
 * @param parent - The flat selector around it.
 * @returns The flat selector, or undefined when `nested` has no `&` in code.
 */
function putParent(nested: string, parent: string): string | undefined {
    let out = '';
    let copied = 0;
    let at = cssCodeIndexOf(nested, '&');
    while (at !== -1) {
        out += nested.slice(copied, at) + parent;
        copied = at + 1;
        at = cssCodeIndexOf(nested, '&', copied);
    }
    return copied === 0 ? undefined : out + nested.slice(copied);
}

/** One rule read flat: its at-rules, outermost first, selector and declarations. */
export interface FlatRule {
    atRules: string[];
    selector: string;
    /** The declarations, single-spaced, without a trailing `;`. */
    body: string;
}

/**
 * Read rendered CSS as at-rules around one style rule. Tailwind 4.0 to at
 * least 4.3.0 nests it (`.x { &:hover { @media … { … } } }`; 4.3.3 writes it
 * flat); a nested selector puts its parent's where `&` stands in code, so both
 * shapes read the same.
 *
 * @param css - The CSS.
 * @returns The rule, or null when the CSS is not one rule: a second rule, or
 *          a declaration beside a nested one.
 */
export function readFlatRule(css: string): FlatRule | null {
    const atRules: string[] = [];
    let selector: string | null = null;
    let rest = css.trim();
    for (;;) {
        const open = cssCodeIndexOf(rest, '{');
        if (open === -1) {
            return selector === null ? null : { atRules, selector, body: squash(rest) };
        }
        const end = blockEnd(rest, open + 1);
        // One block and nothing after it: a second rule is not one rule.
        if (end === -1 || rest.slice(end + 1).trim() !== '') return null;
        const next = takePrelude(rest.slice(0, open).trim(), selector, atRules);
        if (next === undefined) return null;
        selector = next;
        rest = rest.slice(open + 1, end).trim();
    }
}

/**
 * The selector once one more block's prelude is read: an at-rule goes onto
 * `atRules` and leaves it as it was, the first selector starts it, and a
 * nested one puts it where its `&` stands.
 *
 * @param prelude - The block's prelude, trimmed.
 * @param selector - The flat selector so far, or null before the first.
 * @param atRules - The at-rules so far, added to in place.
 * @returns The selector, or undefined when the CSS is not one rule.
 */
function takePrelude(
    prelude: string,
    selector: string | null,
    atRules: string[],
): string | null | undefined {
    // A declaration beside the nested block is no part of its prelude.
    if (cssCodeIndexOf(prelude, ';') !== -1) return undefined;
    if (prelude.startsWith('@')) {
        atRules.push(prelude);
        return selector;
    }
    return selector === null ? prelude : putParent(prelude, selector);
}

/**
 * Read a rendered sample as a wrapper around exactly the expected declarations.
 *
 * @param css - What Tailwind rendered.
 * @param escaped - The sample class, escaped, with its `.`.
 * @param body - The declarations the bare utility renders.
 * @returns The wrapper, or null when the sample is more than one.
 */
function readWrapper(css: string, escaped: string, body: string): Wrapper | null {
    const rule = readFlatRule(css);
    return rule?.body === body ? split(rule.selector, escaped, rule.atRules) : null;
}

/**
 * Split a sample's selector at its class.
 *
 * @param selector - The flat selector.
 * @param escaped - The sample class, escaped, with its `.`.
 * @param atRules - Its at-rules, outermost first.
 * @returns The wrapper, or null when the class is not there exactly once.
 */
function split(selector: string, escaped: string, atRules: string[]): Wrapper | null {
    const at = selector.indexOf(escaped);
    // The class once, as a whole name: not inside a longer one.
    if (at === -1 || selector.includes(escaped, at + 1)) return null;
    const after = selector.slice(at + escaped.length);
    if (/^[\w-]/.test(after)) return null;
    return { atRules, before: selector.slice(0, at), after };
}

/**
 * Whether a value written after a lowering prefix could spell this variant:
 * `w: "hover:fixed"` lowers to `w-hover:fixed`, so a variant named `w-hover`
 * would apply a value the author chose to the class (ADR 0039 5a).
 *
 * @param name - The variant.
 * @param prefixes - Every utility prefix the lowering writes, each with `-`.
 * @returns True when the variant must stay out of the table.
 */
function reachableByValue(name: string, prefixes: readonly string[]): boolean {
    return prefixes.some(prefix => name.startsWith(prefix));
}

/** Every utility prefix the lowering writes, each with its `-`. */
const LOWERING_PREFIXES: readonly string[] = [...new Set(Object.values(PROPERTY_MAP))].map(
    prefix => `${prefix}-`,
);

/**
 * The single variant names a design system has, families left out.
 *
 * @param design - The design system.
 * @returns Names, in Tailwind's registration order.
 */
function singleNames(design: VariantDesignSystem): string[] {
    const names: string[] = [];
    for (const variant of design.getVariants()) {
        if (VARIANT_FAMILIES.includes(variant.name)) continue;
        if (!variant.isArbitrary) names.push(variant.name);
        else {
            const dash = variant.hasDash ? '-' : '';
            for (const value of variant.values) names.push(`${variant.name}${dash}${value}`);
        }
    }
    return [...new Set(names)];
}

/**
 * Whether a family's rule can take a single variant at all: one that selects
 * after the class, and not a pseudo-element (`group-md`, `group-before` and
 * `group-in-focus` are not compounds Tailwind writes).
 *
 * @param single - The single variant's wrapper.
 * @returns True when the family's rule applies.
 */
function composable(single: Wrapper): boolean {
    return single.before === '' && single.after !== '' && !single.after.startsWith('::');
}

/**
 * Compose a family with a single variant it can take ({@link composable}) by
 * the family's rule.
 *
 * @param row - The family.
 * @param single - The single variant's wrapper.
 * @returns The wrapper.
 */
function composeFamily(row: FamilyVariantRow, single: Wrapper): Wrapper {
    const [, side, , , head, nameTail, tail] = row;
    const piece = `${head}${nameTail}${single.after}${tail}`;
    return side === 0
        ? { atRules: single.atRules, before: '', after: piece }
        : { atRules: single.atRules, before: piece, after: '' };
}

/** What {@link readVariantTable} found. */
export interface VariantTableResult {
    /** The table, or null when the bare sample does not render as one plain rule. */
    table: VariantTable | null;
    /** Variants left out because a value can spell them (ADR 0039 5a), sorted. */
    dropped: string[];
}

/**
 * Read the variant table off a compiled design system.
 *
 * @param design - The project's design system.
 * @param facts - What its import settled.
 * @param facts.prefix - The utility prefix, or null.
 * @param facts.important - Whether every declaration is `!important`.
 * @param facts.layer - The layer the utilities are in, from {@link readUtilitiesLayer}.
 * @returns The table, and the variants left out.
 */
export function readVariantTable(
    design: VariantDesignSystem,
    facts: { prefix: string | null; important: boolean; layer?: string },
): VariantTableResult {
    const prefix = facts.prefix === null ? '' : `${facts.prefix}:`;
    // The bare rule's own body is what every sample must hold.
    const bareClass = `${prefix}${SAMPLE}`;
    const bare = readFlatRule(design.candidatesToCss([bareClass])[0] ?? '');
    if (bare?.atRules.length !== 0 || bare.selector !== `.${cssEscape(bareClass)}`) {
        return { table: null, dropped: [] };
    }
    const { body } = bare;

    const dropped: string[] = [];
    const names = singleNames(design).filter(name => {
        if (!reachableByValue(name, LOWERING_PREFIXES)) return true;
        dropped.push(name);
        return false;
    });
    const sample = (variant: string): string => `${prefix}${variant}:${SAMPLE}`;
    const read = (variants: readonly string[]): Array<Wrapper | null> =>
        design
            .candidatesToCss(variants.map(sample))
            .map((css, index) =>
                css == null
                    ? null
                    : readWrapper(css, `.${cssEscape(sample(variants[index] as string))}`, body),
            );

    const singles = new Map<string, Wrapper>();
    read(names).forEach((wrapper, index) => {
        if (wrapper !== null) singles.set(names[index] as string, wrapper);
    });

    // A selector-only variant with nothing before the class, to read a family by.
    const probe = singles.has('focus')
        ? 'focus'
        : [...singles].find(
              ([, w]) => w.before === '' && w.after !== '' && w.atRules.length === 0,
          )?.[0];
    const familyNames = new Set(design.getVariants().map(variant => variant.name));
    const families: Array<[string, FamilyVariantRow]> = [];
    const probeWrapper = probe === undefined ? undefined : singles.get(probe);
    if (probe !== undefined && probeWrapper !== undefined) {
        for (const family of VARIANT_FAMILIES) {
            if (!familyNames.has(family)) continue;
            const row = familyRow(family, probe, probeWrapper, read);
            if (row === null) continue;
            exceptions(family, row, singles, read);
            families.push([family, row]);
        }
    }

    // Rank: each variant's place in Tailwind's variant order, ties kept (`2xl`
    // and `min-2xl` are one), families by their probe; dense over this set.
    const ranked = [...singles.keys(), ...families.map(([family]) => `${family}-${probe}`)];
    const parsed = ranked.map(name => design.parseVariant(name));
    const variantOrder = design.getVariantOrder();
    const orders = parsed.map(variant => variantOrder.get(variant) ?? -1);
    const distinct = [...new Set(orders)].sort((a, b) => a - b);
    const rank = new Map<number, number>();
    orders.forEach((order, index) => {
        rank.set(index, distinct.indexOf(order));
    });

    const s: Record<string, SingleVariantRow> = {};
    [...singles].forEach(([name, wrapper], index) => {
        s[name] = [rank.get(index) as number, wrapper.before, wrapper.after, ...wrapper.atRules];
    });
    const g: Record<string, FamilyVariantRow> = {};
    families.forEach(([family, row], index) => {
        row[0] = rank.get(singles.size + index) as number;
        g[family] = row;
    });
    return {
        table: {
            f: VARIANT_TABLE_FORMAT,
            i: facts.important ? 1 : 0,
            p: facts.prefix ?? '',
            ...layerField(facts),
            s,
            g,
        },
        dropped: sortStrings(dropped),
    };
}

/**
 * The table's `l`, written only where an `important` stylesheet has a layer,
 * so every other table is as it was.
 *
 * @param facts - What the import settled.
 * @param facts.important - Whether every declaration is `!important`.
 * @param facts.layer - The layer the utilities are in.
 * @returns The field, or nothing.
 */
function layerField(facts: { important: boolean; layer?: string }): { l?: string } {
    return facts.important && facts.layer ? { l: facts.layer } : {};
}

/**
 * The cascade layer a compiled stylesheet puts its utilities in, read off
 * the output around the sample class.
 *
 * @param build - Compiles the stylesheet with the classes given, as
 * Tailwind's `compile(...).build` does.
 * @param prefix - The utility prefix, or null.
 * @returns The layer, nested ones joined by `.` as CSS names them; `''`
 * when the rule is in no layer, or under a condition such as `@media`.
 */
export function readUtilitiesLayer(
    build: (classes: string[]) => string,
    prefix: string | null,
): string {
    const sample = prefix === null ? SAMPLE : `${prefix}:${SAMPLE}`;
    const preludes = blocksAround(build([sample]), `.${cssEscape(sample)}`);
    if (!preludes?.every(prelude => prelude.startsWith('@layer '))) return '';
    return preludes.map(prelude => prelude.slice('@layer '.length).trim()).join('.');
}

/**
 * The preludes of the blocks around the first rule with this selector,
 * outermost first. One forward pass over `n` characters, O(n); comments,
 * strings and escapes are read past by the shared CSS reader.
 *
 * @param css - Compiled CSS.
 * @param selector - The rule's selector.
 * @returns The preludes, or null when no rule has the selector.
 */
function blocksAround(css: string, selector: string): string[] | null {
    const open: string[] = [];
    let start = 0;
    let index = 0;
    while (index < css.length) {
        const skipped = cssOpaqueEnd(css, index);
        if (skipped !== -1) {
            index = skipped;
            continue;
        }
        const char = css[index];
        if (char === '{') {
            const prelude = stripCssBlockComments(css.slice(start, index)).trim();
            if (prelude === selector) return open;
            open.push(prelude);
        } else if (char === '}') open.pop();
        if (char === '{' || char === '}' || char === ';') start = index + 1;
        index++;
    }
    return null;
}

/**
 * Read one family's rule off its sample with the probe variant, and off the
 * same sample with a name.
 *
 * @param family - The family.
 * @param probe - A selector-only single variant.
 * @param probeWrapper - Its wrapper.
 * @param read - Renders and reads samples.
 * @returns The row, with rank 0 and no exceptions yet, or null.
 */
function familyRow(
    family: string,
    probe: string,
    probeWrapper: Wrapper,
    read: (variants: readonly string[]) => Array<Wrapper | null>,
): FamilyVariantRow | null {
    const [plain, named] = read([`${family}-${probe}`, `${family}-${probe}/${NAME_PROBE}`]);
    if (plain == null || plain.atRules.length > 0) return null;
    let side: 0 | 1;
    let piece: string;
    if (plain.before === '') [side, piece] = [0, plain.after];
    else if (plain.after === '') [side, piece] = [1, plain.before];
    else return null;
    const at = piece.indexOf(probeWrapper.after);
    if (at === -1 || piece.includes(probeWrapper.after, at + 1)) return null;
    const head = piece.slice(0, at);
    const tail = piece.slice(at + probeWrapper.after.length);
    let row: FamilyVariantRow = [0, side, 1, 0, head, '', tail];
    let namedPiece: string | null = null;
    if (named != null) namedPiece = side === 0 ? named.after : named.before;
    const marker = String.raw`\/${NAME_PROBE}`;
    const nameAt = namedPiece?.indexOf(marker) ?? -1;
    if (namedPiece != null && nameAt !== -1) {
        const nameHead = namedPiece.slice(0, nameAt);
        const nameTail = namedPiece.slice(
            nameAt + marker.length,
            namedPiece.length - (piece.length - at),
        );
        if (`${nameHead}${nameTail}` === head && namedPiece.endsWith(piece.slice(at))) {
            row = [0, side, 1, 1, nameHead, nameTail, tail];
        }
    }
    return row;
}

/**
 * List on a family row every single variant its rule does not compose as
 * Tailwind does, and clear its at-rule flag when no at-rule variant does.
 *
 * @param family - The family.
 * @param row - Its row, changed in place.
 * @param singles - Every single variant's wrapper.
 * @param read - Renders and reads samples.
 */
function exceptions(
    family: string,
    row: FamilyVariantRow,
    singles: ReadonlyMap<string, Wrapper>,
    read: (variants: readonly string[]) => Array<Wrapper | null>,
): void {
    const names = [...singles.keys()].filter(name => composable(singles.get(name) as Wrapper));
    const rendered = read(names.map(name => `${family}-${name}`));
    const missed: Array<{ name: string; media: boolean }> = [];
    let mediaComposed = false;
    names.forEach((name, index) => {
        const single = singles.get(name) as Wrapper;
        const ours = composeFamily(row, single);
        const theirs = rendered[index];
        const media = single.atRules.length > 0;
        if (theirs != null && JSON.stringify(ours) === JSON.stringify(theirs)) {
            if (media) mediaComposed = true;
        } else missed.push({ name, media });
    });
    if (!mediaComposed) row[2] = 0;
    for (const { name, media } of missed) if (!media || mediaComposed) row.push(name);
}
