/**
 * How `dynamic()` wraps a class in its variants (ADR 0039).
 *
 * The build reads the project's own Tailwind and hands over a table: for each
 * single variant the at-rules and the selector text on each side of the class,
 * and for each family (`group-<x>`, `peer-<x>`, `not-<x>`, `has-<x>`, `in-<x>`)
 * one rule that composes it with a single variant. Without a table from the
 * build, the default below is Tailwind's default theme for the variants
 * `dynamic()` has always written.
 *
 * Composition, as Tailwind writes a stack: the at-rules in the order the
 * variants are written, the first outermost; the selector of the first
 * variant innermost, around the class. Every piece is joined as text: a table
 * holds no placeholder to replace (ADR 0039 5b), and every lookup is an own
 * entry (5c).
 *
 * @module
 */

/** A single variant: rank, selector before and after the class, at-rules. */
type SingleRow = [rank: number, before: string, after: string, ...atRules: string[]];

/**
 * A family: rank, side (0 after the class, 1 before), whether an at-rule
 * variant composes, whether it takes a `/name`, the text before the name, the
 * text after it, the text after the inner variant, then the variants it does
 * not compose.
 */
type FamilyRow = [
    rank: number,
    side: number,
    media: number,
    nameable: number,
    head: string,
    nameTail: string,
    tail: string,
    ...except: string[],
];

/** The table the build writes; `f` is its format. */
export interface VariantTable {
    f: 1;
    /** 1 when every declaration is `!important`. */
    i: number;
    /** The utility prefix, `''` for none. */
    p: string;
    /** The layer an `important` stylesheet puts its utilities in; absent for none. */
    l?: string;
    s: Record<string, SingleRow>;
    g: Record<string, FamilyRow>;
}

/** A class's variants, resolved. */
export interface ResolvedVariants {
    /** At-rule preludes, outermost first. */
    atRules: string[];
    /** Selector text before the class. */
    before: string;
    /** Selector text after the class. */
    after: string;
    /** Each variant's rank, highest first: the class's place in the cascade. */
    key: number[];
}

/**
 * The table's own entry, never one `Object.prototype` gives.
 *
 * @param table - The table.
 * @param name - The name.
 * @returns The row, or undefined.
 */
function own<T>(table: Readonly<Record<string, T>>, name: string): T | undefined {
    return Object.hasOwn(table, name) ? table[name] : undefined;
}

/** A `/name` a group or peer takes: what the lowering writes (ADR 0039 5d). */
const GROUP_NAME = /^[\w-]+$/;

/**
 * The default table: the variants `dynamic()` has written without one, in
 * Tailwind's order, with Tailwind's default breakpoints and container sizes.
 * `dark` is Tailwind's media query. Tailwind has no `light`, so neither has
 * the table: a project that declares one gets it from the build. No `before`
 * or `after` either: Tailwind's rule for them sets a `content` of its own,
 * which the build's read leaves out too (TASK-13.95).
 *
 * @returns The table.
 */
function defaultTable(): VariantTable {
    const s: Record<string, SingleRow> = {};
    const g: Record<string, FamilyRow> = {};
    let rank = 0;
    const add = (name: string, before: string, after: string, ...atRules: string[]): void => {
        s[name] = [rank++, before, after, ...atRules];
    };
    // Tailwind's rule for each family: side, media, nameable, head, name tail, tail.
    const family = (
        name: string,
        ...row: [number, number, number, string, string, string]
    ): void => {
        g[name] = [rank++, ...row];
    };
    family('not', 0, 0, 0, ':not(', '', ')');
    family('group', 0, 1, 1, ':is(:where(.group', ')', ' *)');
    family('peer', 0, 1, 1, ':is(:where(.peer', ')', ' ~ *)');
    for (const pair of 'placeholder:::placeholder first::first-child last::last-child odd::nth-child(odd) even::nth-child(even) visited::visited open::is([open],_:popover-open,_:open) checked::checked optional::optional required::required valid::valid invalid::invalid empty::empty focus-within::focus-within hover::hover focus::focus focus-visible::focus-visible active::active disabled::disabled'.split(
        ' ',
    )) {
        const at = pair.indexOf(':');
        const name = pair.slice(0, at);
        // `_` is a space, which the list is split on.
        const after = pair.slice(at + 1).replaceAll('_', ' ');
        add(name, '', after, ...(name === 'hover' ? ['@media (hover: hover)'] : []));
    }
    family('in', 1, 1, 0, ':where(', '', ') ');
    family('has', 0, 1, 0, ':has(', '', ')');
    const sizes = ['sm', 'md', 'lg', 'xl', '2xl'];
    const tiers = (prefix: string, rule: string, values: readonly string[]): void => {
        const down = [...sizes].reverse();
        for (const [index, size] of down.entries()) {
            add(`${prefix}max-${size}`, '', '', `${rule} (width < ${values[4 - index]})`);
        }
        for (const [index, size] of sizes.entries()) {
            add(`${prefix}${size}`, '', '', `${rule} (width >= ${values[index]})`);
        }
    };
    tiers('', '@media', ['40rem', '48rem', '64rem', '80rem', '96rem']);
    tiers('@', '@container', ['24rem', '28rem', '32rem', '36rem', '42rem']);
    add('dark', '', '', '@media (prefers-color-scheme: dark)');
    return { f: 1, i: 0, p: '', s, g };
}

let table: VariantTable = defaultTable();
/** The family rank's denominator, fixed for a table: read once, not per class. */
let span = spanOf(table);

/**
 * Past every rank a family piece can add to its family's own.
 *
 * @param of - The table.
 * @returns The denominator.
 */
function spanOf(of: VariantTable): number {
    return 2 * (Object.keys(of.s).length + Object.keys(of.g).length + 1);
}

/**
 * Use the table the build read off the project's Tailwind. A table in
 * another format, or missing a part `dynamic()` reads, is ignored, and the
 * table in use stays.
 *
 * @param next - The table.
 * @returns Whether the table is now in use.
 * @internal Called by the module the csszyx build plugin writes.
 */
export function registerVariantTable(next: VariantTable): boolean {
    if (
        next?.f !== 1 ||
        typeof next.p !== 'string' ||
        !isRecord(next.s) ||
        !isRecord(next.g) ||
        (next.l !== undefined && typeof next.l !== 'string')
    ) {
        return false;
    }
    table = next;
    span = spanOf(next);
    return true;
}

/**
 * A table part `dynamic()` can read names from: an object, not null or a list.
 *
 * @param value - The part.
 * @returns Whether it is one.
 */
function isRecord(value: unknown): boolean {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The table in use.
 *
 * @returns The table.
 */
export function variantTable(): VariantTable {
    return table;
}

/**
 * Go back to the default table. Tests only.
 *
 * @internal
 */
export function __resetVariantTableForTests(): void {
    table = defaultTable();
    span = spanOf(table);
}

/**
 * Resolve a class's variants by the table.
 *
 * O(v) lookups for v variants, plus one scan of a family's exception list.
 *
 * @param variants - The variants as written, first first.
 * @param escapeName - Escapes a group name for a selector.
 * @returns The wrapper, or the first variant the table has no rule for.
 */
export function resolveVariants(
    variants: readonly string[],
    escapeName: (name: string) => string,
): ResolvedVariants | { unknown: string } {
    const resolved: ResolvedVariants = { atRules: [], before: '', after: '', key: [] };
    for (const variant of variants) {
        const single = own(table.s, variant);
        // A row that is not a list is a corrupt file: no rule, never a throw.
        if (Array.isArray(single)) {
            const [rank, before, after, ...atRules] = single;
            resolved.atRules.push(...atRules);
            resolved.before = before + resolved.before;
            resolved.after += after;
            resolved.key.push(rank);
            continue;
        }
        const piece = familyPiece(variant, escapeName);
        if (piece === null) return { unknown: variant };
        resolved.atRules.push(...piece.atRules);
        if (piece.side === 0) resolved.after += piece.text;
        else resolved.before = piece.text + resolved.before;
        resolved.key.push(piece.rank);
    }
    resolved.key.sort((a, b) => b - a);
    return resolved;
}

/**
 * A family variant's selector piece, at-rules and rank, by its family's rule.
 *
 * @param variant - The variant: `group-hover`, `peer-checked/name`.
 * @param escapeName - Escapes a group name for a selector.
 * @returns The piece, or null when no family rule takes it.
 */
function familyPiece(
    variant: string,
    escapeName: (name: string) => string,
): { side: number; text: string; atRules: string[]; rank: number } | null {
    const dash = variant.indexOf('-');
    const family = dash === -1 ? undefined : own(table.g, variant.slice(0, dash));
    if (!Array.isArray(family)) return null;
    const [rank, side, media, nameable, head, nameTail, tail, ...except] = family;
    let inner = variant.slice(dash + 1);
    let name = '';
    const slash = inner.lastIndexOf('/');
    if (slash !== -1) {
        name = inner.slice(slash + 1);
        inner = inner.slice(0, slash);
        if (nameable !== 1 || !GROUP_NAME.test(name)) return null;
    }
    const single = own(table.s, inner);
    if (!Array.isArray(single) || except.includes(inner)) return null;
    const [innerRank, before, after, ...atRules] = single;
    // A family composes a variant that selects after the class and is not a
    // pseudo-element; an at-rule variant only where the family's rule says.
    if (before !== '' || after === '' || after.startsWith('::')) return null;
    if (media !== 1 && atRules.length > 0) return null;
    const named = name === '' ? '' : String.raw`\/` + escapeName(name);
    const text = head + named + nameTail + after + tail;
    // Inside the family's own place in the order, by the inner variant's rank,
    // a named one just after the same unnamed one, as Tailwind orders them.
    return { side, text, atRules, rank: rank + (2 * innerRank + 1 + (name === '' ? 0 : 1)) / span };
}

/**
 * Compare two cascade keys as Tailwind orders a stack of variants: by the
 * highest-ranked variant, then the next; a class with more variants after an
 * equal start comes later.
 *
 * @param a - One key.
 * @param b - The other.
 * @returns Negative when `a` comes first.
 */
export function compareKeys(a: readonly number[], b: readonly number[]): number {
    for (let i = 0; i < a.length && i < b.length; i++) {
        const diff = (a[i] as number) - (b[i] as number);
        if (diff !== 0) return diff;
    }
    return a.length - b.length;
}
