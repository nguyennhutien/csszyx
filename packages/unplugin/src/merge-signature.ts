/**
 * Derive merge signatures from CSS emitted by the project's Tailwind.
 *
 * @module
 */

import type { MergeSignatureTable } from '@csszyx/runtime';
import postcss, { type AtRule, type Declaration, type Node, type Rule } from 'postcss';
import selectorParser from 'postcss-selector-parser';
import { LONGHANDS } from './longhand-table.generated.js';
import { compareStrings } from './sort.js';

export type { MergeSignatureTable } from '@csszyx/runtime';

/**
 * The table format this plugin writes, carried beside the table.
 *
 * Its own number rather than the runtime's: a plugin and a runtime from
 * different releases can meet in one install, and the runtime refuses a table
 * written in a format it does not read. Change it with the table's shape, and
 * the runtime's `MERGE_TABLE_FORMAT` with it.
 */
export const MERGE_TABLE_FORMAT = 1;

/**
 * The format of the per-file table this plugin hands the transform engine.
 *
 * Not {@link MERGE_TABLE_FORMAT}: the runtime reads the table it is shipped and
 * the engine the one it is handed per file, and the two can change apart. The
 * engine keeps its own number and refuses any other, so a plugin and an engine
 * from different releases keep every class rather than merge on a misread.
 */
export const ENGINE_MERGE_TABLE_FORMAT = 1;

/** The CSS evidence used to decide whether one class can replace another. */
export interface MergeSignature {
    /** Leaf properties grouped by the selector and at-rule context that writes them. */
    rules: ReadonlyArray<{
        context: string;
        properties: readonly string[];
        /**
         * Properties it does not write but settles all the same, so it replaces
         * an earlier class that writes them ({@link settlesLeading}).
         */
        settles?: readonly string[];
    }>;
    /** Whether any emitted declaration carries `!important`. */
    important: boolean;
}

/** The two directions text can run in a horizontal writing mode. */
const DIRECTIONS = ['ltr', 'rtl'] as const;

/**
 * The physical property a leaf property lands on where text runs horizontally.
 *
 * `padding` names four physical sides and `padding-inline` two logical ones, so
 * by name neither holds the other although they are sides of one box. Resolved
 * here they compare as sets again. A vertical writing mode would turn the
 * inline axis to top and bottom; the merge assumes a horizontal one, and that
 * is the only assumption it makes — a side must be covered in BOTH directions,
 * so `ps-2` never stands in for `pl-4`.
 *
 * O(length of the property name); a physical property is returned unchanged.
 *
 * @param property - Leaf CSS property.
 * @param direction - Inline text direction.
 * @returns The physical property it resolves to.
 */
export function horizontalProperty(property: string, direction: 'ltr' | 'rtl'): string {
    // Custom identifiers are opaque, even when they contain logical CSS names.
    if (property.startsWith('--')) return property;
    const inlineStart = direction === 'ltr' ? 'left' : 'right';
    const inlineEnd = direction === 'ltr' ? 'right' : 'left';
    const corner = /^border-(start|end)-(start|end)-radius$/u.exec(property);
    if (corner !== null) {
        const block = corner[1] === 'start' ? 'top' : 'bottom';
        const inline = corner[2] === 'start' ? inlineStart : inlineEnd;
        return `border-${block}-${inline}-radius`;
    }
    if (property === 'inset-block-start') return 'top';
    if (property === 'inset-block-end') return 'bottom';
    if (property === 'inset-inline-start') return inlineStart;
    if (property === 'inset-inline-end') return inlineEnd;
    return property
        .replace('inline-size', 'width')
        .replace('block-size', 'height')
        .replace('block-start', 'top')
        .replace('block-end', 'bottom')
        .replace('inline-start', inlineStart)
        .replace('inline-end', inlineEnd);
}

/** One signature with its properties resolved for each text direction. */
interface ResolvedSignature {
    important: MergeSignature['important'];
    /** Every property it sets is a custom property (`--*`). */
    customOnly: boolean;
    /** Per direction: the physical properties each context declares. */
    sides: ReadonlyArray<ReadonlyMap<string, ReadonlySet<string>>>;
    /** {@link sides}, with the properties each context settles. */
    reach: ReadonlyArray<ReadonlyMap<string, ReadonlySet<string>>>;
}

/**
 * Resolve a signature's properties once, so the coverage pass below compares
 * prepared sets instead of rebuilding them for every pair it asks.
 * O(r * p) for r rules of p properties.
 *
 * @param signature - Signature as read from compiled CSS.
 * @returns The same rules with physical properties, for each direction.
 */
function resolveSides(signature: MergeSignature): ResolvedSignature {
    const perDirection = (
        namesOf: (rule: MergeSignature['rules'][number]) => readonly string[],
    ): ResolvedSignature['sides'] =>
        DIRECTIONS.map(
            direction =>
                new Map(
                    signature.rules.map(rule => [
                        rule.context,
                        new Set(namesOf(rule).map(name => horizontalProperty(name, direction))),
                    ]),
                ),
        );
    const sides = perDirection(rule => rule.properties);
    return {
        important: signature.important,
        customOnly: signature.rules.every(rule =>
            rule.properties.every(name => name.startsWith('--')),
        ),
        sides,
        reach: signature.rules.some(rule => rule.settles !== undefined)
            ? perDirection(rule => [...rule.properties, ...(rule.settles ?? [])])
            : sides,
    };
}

/**
 * Whether every rule/property written earlier is also written or settled later,
 * whichever way the text runs.
 * @param later - Candidate signature that may replace the earlier one.
 * @param earlier - Existing candidate signature.
 * @returns True only for complete context-preserving coverage in both directions.
 */
function signatureCovers(later: ResolvedSignature, earlier: ResolvedSignature): boolean {
    if (later.important !== earlier.important) return false;
    // A class that sets nothing but custom properties is a modifier another
    // utility reads (`space-x-reverse` sets `--tw-space-x-reverse`), written to
    // sit beside it. The utility it modifies resets the variable as a default,
    // so by property sets it covers the modifier, and dropping the modifier
    // loses what the author wrote it for. Another modifier of the same
    // variables still replaces it: `shadow-red-500 shadow-blue-500`.
    if (earlier.customOnly && !later.customOnly) return false;
    return DIRECTIONS.every((_, direction) => {
        const laterRules = later.reach[direction] as ReadonlyMap<string, ReadonlySet<string>>;
        for (const [context, properties] of earlier.sides[direction] as ReadonlyMap<
            string,
            ReadonlySet<string>
        >) {
            const covering = laterRules.get(context);
            if (covering === undefined) return false;
            for (const property of properties) if (!covering.has(property)) return false;
        }
        return true;
    });
}

/**
 * Build deterministic app-scoped merge data from the project's style model.
 * @param candidates - Class candidates observed in the application.
 * @param signatureOf - Project style-model signature lookup.
 * @param options - How to build it.
 * @param options.prune - False keeps ids no merge can use, for comparing the
 *        pruned table against the full one.
 * @returns Compact class ids and directional signature coverage.
 */
export function createMergeSignatureTable(
    candidates: readonly string[],
    signatureOf: (candidate: string) => MergeSignature | null,
    options: { prune?: boolean } = {},
): MergeSignatureTable {
    const byCandidate: Record<string, number> = Object.create(null);
    const signatures: MergeSignature[] = [];
    const signatureIds = new Map<string, number>();
    const sorted = [...new Set(candidates)].sort(compareStrings);
    for (const candidate of sorted) {
        const signature = signatureOf(candidate);
        if (signature === null) continue;
        const serialized = JSON.stringify(signature);
        let id = signatureIds.get(serialized);
        if (id === undefined) {
            id = signatures.length;
            signatureIds.set(serialized, id);
            signatures.push(signature);
        }
        byCandidate[candidate] = id;
    }
    const resolved = signatures.map(resolveSides);
    return options.prune === false
        ? [byCandidate, coverageOf(resolved)]
        : prune(byCandidate, coverageOf(resolved));
}

/**
 * Which ids each id covers, asking only the pairs that can cover.
 *
 * A signature covers another only if, in every context the other writes in,
 * it writes or settles every property the other writes there ({@link
 * signatureCovers}). So the ids that can cover one all reach its first property in its first
 * context, left to right: a padding class is never asked about a colour. The
 * pairs asked drop from s² to the sum, over (context, property), of the
 * square of the ids writing it. Ids are visited in order, so every row comes
 * out ascending, as the all-pairs pass wrote it.
 *
 * @param resolved - Signatures by id.
 * @returns Id → the ids it covers, ascending.
 */
function coverageOf(resolved: readonly ResolvedSignature[]): number[][] {
    const ltr = (signature: ResolvedSignature): ReadonlyMap<string, ReadonlySet<string>> =>
        signature.sides[0] as ReadonlyMap<string, ReadonlySet<string>>;
    const writers = new Map<string, number[]>();
    resolved.forEach((signature, id) => {
        const reach = signature.reach[0] as ReadonlyMap<string, ReadonlySet<string>>;
        for (const [context, properties] of reach) {
            for (const property of properties) {
                const key = `${context}\0${property}`;
                const ids = writers.get(key);
                if (ids === undefined) writers.set(key, [id]);
                else ids.push(id);
            }
        }
    });
    const all = resolved.map((_, id) => id);
    const coverage = resolved.map((): number[] => []);
    resolved.forEach((earlier, id) => {
        const first = ltr(earlier).entries().next();
        const property = first.done === true ? undefined : first.value[1].values().next().value;
        const laters =
            first.done === true || property === undefined
                ? all
                : (writers.get(`${first.value[0]}\0${property}`) as number[]);
        for (const later of laters) {
            if (signatureCovers(resolved[later] as ResolvedSignature, earlier)) {
                (coverage[later] as number[]).push(id);
            }
        }
    });
    return coverage;
}

/**
 * Leave out every id no merge can use, and number the rest densely.
 *
 * An id held by one class, covering only itself and covered by no other, merges
 * exactly as a class with no entry does: both drop an exact repeat and nothing
 * else. With a census as wide as Tailwind's own scan that is most classes, so
 * shipping them only costs bytes. O(i + e) for i ids and e coverage pairs.
 *
 * @param byCandidate - Class → id.
 * @param coverage - Id → the ids it covers.
 * @returns The same merges, from a smaller table.
 */
function prune(
    byCandidate: Record<string, number>,
    coverage: readonly (readonly number[])[],
): MergeSignatureTable {
    const holders = new Array<number>(coverage.length).fill(0);
    for (const id of Object.values(byCandidate)) holders[id] = (holders[id] as number) + 1;
    const usable = new Array<boolean>(coverage.length).fill(false);
    coverage.forEach((row, id) => {
        for (const covered of row) {
            if (covered !== id) {
                usable[id] = true;
                usable[covered] = true;
            }
        }
    });
    const renumbered = new Map<number, number>();
    coverage.forEach((_, id) => {
        if (usable[id] || (holders[id] as number) > 1) renumbered.set(id, renumbered.size);
    });
    const kept: Record<string, number> = Object.create(null);
    for (const [candidate, id] of Object.entries(byCandidate)) {
        const next = renumbered.get(id);
        if (next !== undefined) kept[candidate] = next;
    }
    // A kept id covers only kept ids: whatever it covers besides itself was
    // marked usable above.
    const rows = [...renumbered.keys()].map(id =>
        (coverage[id] as readonly number[]).map(covered => renumbered.get(covered) as number),
    );
    return [kept, rows];
}

/**
 * Expand one property through the generated CSS shorthand relation.
 *
 * @param property - CSS declaration property.
 * @returns Leaf properties, or the original property when it is not a shorthand.
 */
function expandCssProperty(property: string): readonly string[] {
    return LONGHANDS.get(property) ?? [property];
}

/**
 * Propose one positive candidate anchor and count every named reference.
 * The caller only uses the proposal when the entire declaration path has one
 * reference. Repeated names stay literal, including across ancestor rules.
 * `:is`/`:where` can wrap that anchor (Tailwind's space/divide utilities).
 * One tree walk and one ancestor walk; at most one replacement per selector.
 *
 * @param selector - Selector Tailwind emitted.
 * @param candidate - Candidate class name, already unescaped by the parser.
 * @returns Proposed selector and reference count, or null when none occurs.
 */
function normalizeSelector(
    selector: string,
    candidate: string,
): { value: string; references: number } | null {
    let references = 0;
    const normalized = selectorParser(selectors => {
        selectors.walkClasses(node => {
            if (node.value !== candidate) return;
            references++;
            if (references > 1) return;
            for (let parent = node.parent; parent !== undefined; parent = parent.parent) {
                if (
                    parent.type === 'pseudo' &&
                    parent.value !== ':is' &&
                    parent.value !== ':where'
                ) {
                    return;
                }
            }
            node.replaceWith(selectorParser.nesting({ value: '&' }));
        });
    }).processSync(selector);
    return references === 0 ? null : { value: normalized, references };
}

/**
 * Preserve the complete ancestor path of a candidate declaration.
 * O(d * s) per declaration, where d is nesting depth and s selector length.
 * JSON tuples keep delimiters inside selectors separate from path boundaries.
 *
 * @param declaration - Emitted declaration.
 * @param candidate - Unescaped candidate class spelling.
 * @returns Encoded context, or null for declarations outside the candidate.
 */
function declarationContext(declaration: Declaration, candidate: string): string | null {
    const path: unknown[] = [];
    let references = 0;
    let anchorIndex = 0;
    let anchorSelector = '';
    let parent: Node | undefined = declaration.parent;
    while (parent !== undefined) {
        if (parent.type === 'rule') {
            const rule = parent as Rule;
            const selector = normalizeSelector(rule.selector, candidate);
            if (selector !== null) {
                references += selector.references;
                anchorIndex = path.length;
                anchorSelector = selector.value;
            }
            path.push(['selector', rule.selector]);
        }
        if (parent.type === 'atrule') {
            const atRule = parent as AtRule;
            if (atRule.name === 'property' || atRule.name.endsWith('keyframes')) return null;
            path.push(['at-rule', atRule.name, atRule.params]);
        }
        parent = parent.parent;
    }
    if (references === 0) return null;
    // Normalizing even one of several references could alias `.a .a` with
    // `.b .a`; removing `a` from the descendant then breaks both selectors.
    if (references === 1) path[anchorIndex] = ['selector', anchorSelector];
    path.reverse();
    return JSON.stringify([path, Boolean(declaration.important)]);
}

/**
 * Visit every declaration that belongs to one candidate in the CSS Tailwind
 * emitted for it, with the context it sits in. `@property` and keyframes
 * declarations, and rules that do not select the candidate, are not visited.
 *
 * One walk for every question asked of a class's CSS — which properties it
 * sets ({@link mergeSignatureFromCss}) and to what ({@link
 * candidateDeclarationsFromCss}) — so no second reader of Tailwind's output
 * grows beside this one (ADR 0026 §5).
 *
 * @param candidate - Candidate class name.
 * @param css - CSS Tailwind emitted.
 * @param visit - Called per declaration with its encoded context.
 * @returns False when postcss or its selector parser cannot read the CSS.
 */
function walkCandidateDeclarations(
    candidate: string,
    css: string,
    visit: (declaration: Declaration, context: string) => void,
): boolean {
    try {
        postcss.parse(css).walkDecls(declaration => {
            const context = declarationContext(declaration, candidate);
            if (context !== null) visit(declaration, context);
        });
        return true;
    } catch {
        // CSS Tailwind emits that postcss or its selector parser cannot read,
        // `group-[/x]:p-4` among them. No answer is the answer whenever the
        // CSS cannot be read: a merge keeps both classes.
        return false;
    }
}

/** The variable a `leading-*` class sets beside `line-height`. */
const LEADING = '--tw-leading';

/**
 * Whether a declaration settles `--tw-leading` without writing it.
 *
 * `leading-6` sets `line-height` and `--tw-leading`; `text-lg` reads the
 * variable, so the two work together and both stay. `text-lg/7` sets a line
 * height of its own and reads nothing: kept beside it, `leading-6` would win by
 * its later place in the stylesheet, over the class the author wrote last.
 *
 * @param declaration - Emitted declaration.
 * @returns True when it sets a line height no `leading-*` can change.
 */
function settlesLeading(declaration: Declaration): boolean {
    return declaration.prop === 'line-height' && !declaration.value.includes(LEADING);
}

/**
 * Derive a deterministic merge signature from one candidate's emitted CSS.
 *
 * @param candidate - Candidate class name.
 * @param css - CSS Tailwind emitted, or null when it emits nothing.
 * @returns Signature, or null when no declaration belongs to the candidate.
 */
export function mergeSignatureFromCss(
    candidate: string,
    css: string | null,
): MergeSignature | null {
    if (css === null) return null;
    const propertiesByContext = new Map<string, Set<string>>();
    const settled = new Set<string>();
    let important = false;

    const read = walkCandidateDeclarations(candidate, css, (declaration, context) => {
        const properties = propertiesByContext.get(context) ?? new Set<string>();
        for (const property of expandCssProperty(declaration.prop)) properties.add(property);
        propertiesByContext.set(context, properties);
        if (settlesLeading(declaration)) settled.add(context);
        if (declaration.important) important = true;
    });
    if (!read || propertiesByContext.size === 0) return null;
    const rules = [...propertiesByContext].map(([context, properties]) => ({
        context,
        properties: [...properties].sort(compareStrings),
        ...(settled.has(context) && !properties.has(LEADING) ? { settles: [LEADING] } : {}),
    }));
    rules.sort((left, right) => compareStrings(left.context, right.context));
    return {
        rules,
        important,
    };
}

/** One declaration a candidate's CSS sets, as Tailwind wrote it. */
export interface CandidateDeclaration {
    /** The selector and at-rule context, encoded as in {@link MergeSignature}. */
    context: string;
    /** The property as written: a shorthand stays a shorthand. */
    property: string;
    /** The value as written, `!important` left out (the context carries it). */
    value: string;
}

/**
 * The declarations one candidate's emitted CSS sets, in source order.
 *
 * The signature answers which properties a class sets; this answers what it
 * sets them to, from the same walk. csszyx's capability generator asks it
 * whether `cursor-[inherit]` sets `cursor` to `inherit` rather than wrapping
 * the keyword in an expression (`blur-[inherit]` writes `blur(inherit)`).
 *
 * @param candidate - Candidate class name.
 * @param css - CSS Tailwind emitted, or null when it emits nothing.
 * @returns The declarations, or null when there is no CSS or it cannot be read.
 */
export function candidateDeclarationsFromCss(
    candidate: string,
    css: string | null,
): CandidateDeclaration[] | null {
    if (css === null) return null;
    const found: CandidateDeclaration[] = [];
    const read = walkCandidateDeclarations(candidate, css, (declaration, context) => {
        found.push({ context, property: declaration.prop, value: declaration.value });
    });
    return read ? found : null;
}

/** Each signature's resolved sides, kept as long as the signature is. */
const resolvedSignatures = new WeakMap<MergeSignature, ResolvedSignature>();

/** Per later signature, whether it covers each earlier one it was asked about. */
const coveredBy = new WeakMap<ResolvedSignature, WeakMap<ResolvedSignature, boolean>>();

/**
 * {@link signatureCovers}, memoized per pair: a build asks about the same few
 * hundred classes in every list, 170,000 pairs on an 800-file app.
 *
 * @param later - Candidate signature that may replace the earlier one.
 * @param earlier - Existing candidate signature.
 * @returns What `signatureCovers` returns.
 */
function covers(later: ResolvedSignature, earlier: ResolvedSignature): boolean {
    let row = coveredBy.get(later);
    if (row === undefined) {
        row = new WeakMap();
        coveredBy.set(later, row);
    }
    let answer = row.get(earlier);
    if (answer === undefined) {
        answer = signatureCovers(later, earlier);
        row.set(earlier, answer);
    }
    return answer;
}

/**
 * The class lists a merge would read, for one transform result.
 *
 * A result an older engine produced, or a cache entry written before the
 * engine reported them, names no lists; every class of the file is read as one
 * list then, which is what the plugin did before the lists existed.
 *
 * @param result - What the first pass returned.
 * @param result.mergeGroups - The groups the engine reported, when it did.
 * @param result.classes - Every class the file lowered to.
 * @returns The lists to ask about.
 */
export function mergeGroupsOf(result: {
    mergeGroups?: ReadonlyArray<{ readonly classes: readonly string[] }>;
    classes: ReadonlySet<string>;
}): readonly (readonly string[])[] {
    return result.mergeGroups?.map(group => group.classes) ?? [[...result.classes]];
}

/** A static class name and the static `sz` classes beside it on one element. */
export interface MergeOverride {
    /** The class name's classes, as written. */
    readonly base: readonly string[];
    /** The `sz` classes, as emitted. */
    readonly over: readonly string[];
}

/**
 * The class name and `sz` pairs a merge would read in one transform result.
 *
 * An older engine or cache entry reports none, and then no class name loses a
 * class: a merge missed, not a class removed.
 *
 * @param result - A transform result.
 * @param result.mergeOverrides - The pairs the engine reported, if it did.
 * @returns The pairs, or none.
 */
export function mergeOverridesOf(result: {
    mergeOverrides?: readonly MergeOverride[];
}): readonly MergeOverride[] {
    return result.mergeOverrides ?? [];
}

/**
 * The resolved signature of a class, memoized per signature object.
 *
 * @param signatureOf - The style model's signature lookup.
 * @param className - The class.
 * @returns Its resolved signature, or null when it has none.
 */
function resolvedOf(
    signatureOf: (candidate: string) => MergeSignature | null,
    className: string,
): ResolvedSignature | null {
    const signature = signatureOf(className);
    if (signature === null) return null;
    let resolved = resolvedSignatures.get(signature);
    if (resolved === undefined) {
        resolved = resolveSides(signature);
        resolvedSignatures.set(signature, resolved);
    }
    return resolved;
}

/**
 * Whether the `sz` classes beside a class name would remove one of its
 * classes: one they repeat, or one a class of theirs covers. The class name is
 * never compared with itself, as the engine does not.
 *
 * `b` class name classes and `o` `sz` classes: `O(b · o)` coverage checks.
 *
 * @param base - The class name's classes.
 * @param over - The `sz` classes.
 * @param signatureOf - The style model's signature lookup.
 * @returns True when the engine would drop a class name class.
 */
export function overrideRemovesFrom(
    base: readonly string[],
    over: readonly string[],
    signatureOf: (candidate: string) => MergeSignature | null,
): boolean {
    return removedByOverride(base, over, signatureOf).length > 0;
}

/**
 * The class name classes the `sz` classes beside them remove: each one they
 * repeat or cover, in the class name's order.
 *
 * @param base - The class name's classes.
 * @param over - The `sz` classes.
 * @param signatureOf - The style model's signature lookup.
 * @returns The removed classes.
 */
export function removedByOverride(
    base: readonly string[],
    over: readonly string[],
    signatureOf: (candidate: string) => MergeSignature | null,
): string[] {
    const covering = over.flatMap(className => resolvedOf(signatureOf, className) ?? []);
    return base.filter(className => {
        if (over.includes(className)) return true;
        const resolved = resolvedOf(signatureOf, className);
        return resolved !== null && covering.some(later => covers(later, resolved));
    });
}

/**
 * The classes merging one list removes, later over earlier, as `_szcn` and
 * the engine merge it: a class goes when a later one repeats it or covers it.
 *
 * @param classes - One list, in order.
 * @param signatureOf - The style model's signature lookup.
 * @returns The removed classes, in the list's order.
 */
export function removedByMerge(
    classes: readonly string[],
    signatureOf: (candidate: string) => MergeSignature | null,
): string[] {
    const gone = new Set<number>();
    let survivors: Array<{ at: number; resolved: ResolvedSignature | null }> = [];
    classes.forEach((name, at) => {
        const resolved = resolvedOf(signatureOf, name);
        survivors = survivors.filter(survivor => {
            const earlier = survivor.resolved;
            const removed =
                classes[survivor.at] === name ||
                (resolved !== null && earlier !== null && covers(resolved, earlier));
            if (removed) gone.add(survivor.at);
            return !removed;
        });
        survivors.push({ at, resolved });
    });
    return classes.filter((_, at) => gone.has(at));
}

/**
 * {@link overrideRemovesFrom}, read from a settled table instead of the model.
 *
 * @param signatures - Class name to signature id.
 * @param coverage - For each id, the ids it covers.
 * @param base - The class name's classes.
 * @param over - The `sz` classes.
 * @returns True when the engine would drop a class name class.
 */
export function tableOverrideRemovesFrom(
    signatures: Readonly<Record<string, number>>,
    coverage: ReadonlyArray<readonly number[]>,
    base: readonly string[],
    over: readonly string[],
): boolean {
    const covered = new Set<number>();
    for (const className of over) {
        // A number, never an inherited `constructor` or `toString`.
        const id: unknown = signatures[className];
        if (typeof id !== 'number') continue;
        covered.add(id);
        for (const row of coverage[id] ?? []) covered.add(row);
    }
    return base.some(className => {
        const id: unknown = signatures[className];
        return over.includes(className) || (typeof id === 'number' && covered.has(id));
    });
}

/**
 * Whether merging one list, in order, would remove a class from it.
 *
 * A class is removed when a later one covers it, its own signature included,
 * so this answers the question `_szcn` and the engine's merge answer, without
 * building a table. The object rule asks it for every list of a file before
 * it pays for a second engine pass. `n` classes: `O(n²)` coverage checks,
 * each over the earlier class's properties; lists are one object's keys.
 *
 * @param classes - One list a merge would read, in order.
 * @param signatureOf - The style model's signature lookup.
 * @returns True when a later class covers an earlier one.
 */
export function mergeRemovesFrom(
    classes: readonly string[],
    signatureOf: (candidate: string) => MergeSignature | null,
): boolean {
    const earlier: ResolvedSignature[] = [];
    for (const className of classes) {
        const resolved = resolvedOf(signatureOf, className);
        if (resolved === null) continue;
        if (earlier.some(previous => covers(resolved, previous))) return true;
        earlier.push(resolved);
    }
    return false;
}

/**
 * {@link mergeRemovesFrom}, read from a settled table instead of the model.
 *
 * For `n` classes and longest row `r`, each earlier-class check can scan the
 * entire row: `O(n² · (1 + r))` worst-case time and `O(n)` auxiliary space.
 *
 * @param signatures - Class name to signature id.
 * @param coverage - For each id, the ids it covers.
 * @param classes - One list a merge would read, in order.
 * @returns True when a later class has an earlier one's signature or covers it.
 */
export function tableRemovesFrom(
    signatures: Readonly<Record<string, number>>,
    coverage: ReadonlyArray<readonly number[]>,
    classes: readonly string[],
): boolean {
    const earlier: number[] = [];
    for (const className of classes) {
        // A number, never an inherited `constructor` or `toString`.
        const id: unknown = signatures[className];
        if (typeof id !== 'number') continue;
        const row = coverage[id] ?? [];
        if (earlier.some(previous => previous === id || row.includes(previous))) return true;
        earlier.push(id);
    }
    return false;
}
