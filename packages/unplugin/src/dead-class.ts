/**
 * The `sz` classes a project's Tailwind serves no CSS for, said at build time.
 *
 * `{ break: 'bogus' }` lowers to `break-bogus`: the key is real, so no key
 * diagnostic fires, and the class sits in the DOM styling nothing. `csszyx
 * check` has reported these as `dead-class` since it learned to ask Tailwind;
 * a build compiles the same design system to settle the merge table, so it
 * asks the same question and prints the answer under the same id.
 *
 * Only classes `sz` EMITTED are asked about. The `className` vocabulary has
 * unserved names too — an app's own `card`, `end`, `row` — and reporting those
 * is what ADR 0024 withdrew, and nothing reports them.
 *
 * A dead class whose utility carries the sign `sz` hoisted in front of it
 * (`{ p: -2 }` → `-p-2`) is reported once, as `unsigned-value`, instead: the
 * project's Tailwind serves no negative form of that utility, and the advice
 * differs. Only when the class without its sign (variants kept, `hover:p-2`)
 * is served: `-p-medium` is dead unsigned too, so "drop the sign" would be
 * wrong advice, and it is a plain `dead-class`. Both are the project's answer,
 * never a table (ADR 0012, PROJECT-RULES §4): a project that defines
 * `@utility -p-*` serves `-p-2`, and nothing is said.
 *
 * A dead class the project serves with one of its variants dropped
 * (`hidden:p-4`, served as `p-4`) is reported once, as `unserved-variant`,
 * naming that variant: Tailwind has no bare `hidden` variant. Asked the same
 * way, of the project's Tailwind: a project that defines `@custom-variant
 * hidden` serves the class, and nothing is said. Only the words come from a
 * table, the form of the name (an ARIA state, one that is an HTML attribute
 * too, or neither).
 *
 * A served class carrying a CSS-wide keyword that no property it sets takes
 * (`ring-[inherit]`, served as `--tw-ring-color: inherit`) is reported as
 * `inert-keyword` ({@link inertKeywordOf}): it produces CSS and styles
 * nothing, the same outcome in other words. Asked of the served keyword
 * classes only, of the same design system.
 *
 * No new CSS read: the question goes to the style model every lane already
 * opened (`css-reading-entry-points.test.ts`).
 *
 * @module
 */
import {
    type SourcePosition,
    type StateVariantForm,
    type SzDiagnosticArgs,
    type SzMergeGroup,
    stateVariantForm,
    szMergeGroupKeyStarts,
} from '@csszyx/compiler';
import { sortStrings } from '@csszyx/compiler/internal';
import type { SzDiagnosticLevel } from '@csszyx/types';
import type { DiagnosticLimiter, LimitedFinding } from './diagnostic-limiter.js';
import { diagnosticMessage } from './diagnostic-message.js';
import type { DiagnosticPolicy } from './diagnostic-policy.js';
import { cssWideKeywordOf } from './inert-keyword.js';
import { type NumberFix, numberClassOf, numberFixes } from './number-fix.js';
import type { ProjectStyleModel } from './project-style-model.js';
import { channelOfLevel, type QuietMode } from './transform-diagnostics.js';

/** Where one file emits a class: the key it was lowered from, when the engine recorded it. */
export interface DeadClassSite {
    /** Project-relative, forward slashes. */
    file: string;
    /** The line of the key, 1-based. */
    line?: number;
    /** The column of the key, 1-based. */
    column?: number;
    /** The `sz` key the class was lowered from. */
    key?: string;
    /** How many other keys of the file write the class; absent for none. */
    more?: number;
}

/**
 * One emitted class that produces no CSS, at the first file, in path order,
 * that emits it; `others` are the rest, so a level that turns the first file
 * off can name the next.
 */
export interface DeadClassFinding extends DeadClassSite {
    className: string;
    /**
     * `unsigned-value` when the class's utility carries a hoisted sign and
     * the class without it is served, with the utility it negates; absent for
     * every other dead class.
     */
    unsigned?: string;
    /**
     * `unserved-variant` when the class is served with this one variant
     * dropped, and with no other: the variant as the class writes it, and the
     * form its line takes. Absent for every other dead class.
     */
    variant?: UnservedVariant;
    /**
     * `inert-keyword` when the class is served and no property it sets takes
     * the CSS-wide keyword it carries: that keyword. Absent for every other
     * finding.
     */
    inert?: string;
    /**
     * What to write instead of the number the class ends in, when the
     * project's Tailwind shows it ({@link numberFixes}).
     */
    fix?: NumberFix;
    /** Every later file that emits the class, in path order. */
    others?: readonly DeadClassSite[];
}

/** The variant a dead class is served without, as `unserved-variant` names it. */
export interface UnservedVariant {
    /** The variant, as the class writes it (`hidden`). */
    name: string;
    /**
     * An ARIA state, one that is an HTML attribute too, a name right after a
     * container query (a named container written nested), or a name csszyx
     * does not know.
     */
    form: StateVariantForm | 'unknown' | 'container-name';
    /** For `container-name`, the query the name follows (`@md`). */
    query?: string;
}

/** Where the engine placed one emitted class: the key it was lowered from. */
export interface EmittedClassSite {
    /** The line of the key, 1-based. */
    line: number;
    /** The column of the key, 1-based. */
    column: number;
    /** The `sz` key the class was lowered from. */
    key: string;
    /** How many other keys of the file write the class; absent for none. */
    more?: number;
}

/** What a transform result says about where its classes were written. */
export interface EmittedClassPlacement {
    /** The first pass's merge groups; absent from an older cache entry. */
    readonly mergeGroups?: readonly SzMergeGroup[];
    /** The first pass's one-class objects; absent from an older engine or cache entry. */
    readonly singleClassGroups?: readonly SzMergeGroup[];
}

/**
 * Whether one position is written before another.
 *
 * @param left - A position.
 * @param right - Another.
 * @returns `true` when `left` comes strictly first in the source.
 */
function writtenBefore(left: SourcePosition, right: SourcePosition): boolean {
    return left.line < right.line || (left.line === right.line && left.column < right.column);
}

/** The key one class is placed at: an entry of a group. */
interface Placement {
    readonly group: SzMergeGroup;
    readonly index: number;
    /** The key's byte offset, when every group of the result carries one. */
    readonly offset: number | undefined;
    /** Every place the file writes the class, once there is a second one. */
    readonly places: Set<number | string> | undefined;
}

/**
 * What tells one place from another within a file: the key's offset, or its
 * line and column for a group that carries no offsets.
 *
 * @param placement - An entry of a group.
 * @returns The place.
 */
function placeOf(placement: Omit<Placement, 'places'>): number | string {
    const { group, index, offset } = placement;
    if (offset !== undefined) return offset;
    const { line, column } = group.positions[index] as SourcePosition;
    return `${line}:${column}`;
}

/**
 * How many other places of the file write a placed class.
 *
 * @param placement - The class's placement.
 * @returns `{ more }`, or nothing when it is written once.
 */
function moreOf(placement: Placement): { more?: number } {
    const { places } = placement;
    return places === undefined || places.size < 2 ? {} : { more: places.size - 1 };
}

/**
 * Each class one transform emitted, at the entry of the key written first.
 *
 * Groups the compiler located carry the key offsets the engine reported, and
 * two offsets of one file order as their positions do, so they are compared
 * without resolving a line: a build places every class of every transform and
 * names only the few that are dead. When a group was built elsewhere, with
 * positions only, every group is compared by line and column.
 *
 * A class written at several keys keeps the set of them: one key can be read
 * twice (an object lowered once per branch), and counts once. The cost is
 * linear in the classes of the groups.
 *
 * @param result - The first pass's result.
 * @returns Class to its entry.
 */
function placeClasses(result: EmittedClassPlacement): Map<string, Placement> {
    const groups = [...(result.mergeGroups ?? []), ...(result.singleClassGroups ?? [])];
    const offsets = groups.map(group => szMergeGroupKeyStarts(group));
    const byOffset = offsets.every(starts => starts !== undefined);
    const placed = new Map<string, Placement>();
    for (const [at, group] of groups.entries()) {
        const starts = offsets[at];
        for (const [index, className] of group.classes.entries()) {
            const entry = { group, index, offset: starts?.[index] };
            const held = placed.get(className);
            placed.set(
                className,
                held === undefined
                    ? { ...entry, places: undefined }
                    : placeAgain(held, entry, byOffset),
            );
        }
    }
    return placed;
}

/**
 * A class met again at another entry: the entry written first, holding every
 * place met so far.
 *
 * @param held - Where the class was placed until now.
 * @param entry - The entry it is met at.
 * @param byOffset - Whether every group carries key offsets.
 * @returns Its placement now.
 */
function placeAgain(
    held: Placement,
    entry: Omit<Placement, 'places'>,
    byOffset: boolean,
): Placement {
    const places = held.places ?? new Set([placeOf(held)]);
    places.add(placeOf(entry));
    const earlier = byOffset
        ? (entry.offset as number) < (held.offset as number)
        : writtenBefore(
              entry.group.positions[entry.index] as SourcePosition,
              held.group.positions[held.index] as SourcePosition,
          );
    return { ...(earlier ? entry : held), places };
}

/**
 * Each class one transform emitted that the engine placed at its key.
 *
 * Every lane reads class positions through this one function. The engine
 * places a class only in a first pass: an object a merge reads (two classes
 * or more) in `mergeGroups`, a one-class object in `singleClassGroups`. A
 * class several objects emit is placed at the key written first in the
 * source (line, then column), whichever list holds it; on the same position
 * the first one read wins, `mergeGroups` before `singleClassGroups`.
 *
 * Resolves the position of every class it places: for a store that keeps
 * them (a Next shard). A build that names only dead classes reads
 * {@link szClassSites}, which resolves none until one is named.
 *
 * @param result - The first pass's result.
 * @returns Class to site, for the classes the engine placed.
 */
export function emittedClassSites(result: EmittedClassPlacement): Map<string, EmittedClassSite> {
    const sites = new Map<string, EmittedClassSite>();
    for (const [className, placement] of placeClasses(result)) {
        const { group, index } = placement;
        const { line, column } = group.positions[index] as SourcePosition;
        const key = group.keys[index] as string;
        sites.set(className, { line, column, key, ...moreOf(placement) });
    }
    return sites;
}

/**
 * A class's site as a build records it on every transform: the file, and the
 * entry of its key, which is looked for only when the site is read.
 */
class PlacedClassSite implements DeadClassSite {
    readonly file: string;
    readonly #className: string;
    readonly #placed: () => ReadonlyMap<string, Placement>;

    /**
     * @param file - The file, project-relative.
     * @param className - The class.
     * @param placed - The file's placements, placed on the first call.
     */
    constructor(file: string, className: string, placed: () => ReadonlyMap<string, Placement>) {
        this.file = file;
        this.#className = className;
        this.#placed = placed;
    }

    /** @returns The key's 1-based line, when the engine placed the class. */
    get line(): number | undefined {
        return this.#position()?.line;
    }

    /** @returns The key's 1-based column, when the engine placed the class. */
    get column(): number | undefined {
        return this.#position()?.column;
    }

    /** @returns The key the class was lowered from, when the engine placed it. */
    get key(): string | undefined {
        const placement = this.#placed().get(this.#className);
        return placement?.group.keys[placement.index];
    }

    /** @returns The site as plain fields, as {@link deadClassSite} hands it on. */
    resolved(): DeadClassSite {
        const placement = this.#placed().get(this.#className);
        if (placement === undefined) return { file: this.file };
        return {
            file: this.file,
            line: this.line as number,
            column: this.column as number,
            key: this.key as string,
            ...moreOf(placement),
        };
    }

    /** @returns The key's position, when the engine placed the class. */
    #position(): SourcePosition | undefined {
        const placement = this.#placed().get(this.#className);
        return placement?.group.positions[placement.index];
    }
}

/**
 * A site as plain fields, its line and column resolved: what a finding
 * carries and a message names.
 *
 * @param site - A site from {@link szClassSites}, or one built elsewhere.
 * @returns The same site, as plain data.
 */
export function deadClassSite(site: DeadClassSite): DeadClassSite {
    return site instanceof PlacedClassSite ? site.resolved() : site;
}

/**
 * Where one file emits each of its classes.
 *
 * Runs on every transform a build records, so nothing is placed here: the
 * file's groups are read once, when the report names one of its classes
 * ({@link deadClassSite}). Placing every class of an 800-file app on every
 * transform cost 4.6 ms for a report that names a few.
 *
 * @param file - The file, project-relative.
 * @param classes - The classes the file's `sz` lowered to.
 * @param result - The first pass's result, for {@link emittedClassSites}.
 * @returns Class to site.
 */
export function szClassSites(
    file: string,
    classes: Iterable<string>,
    result: EmittedClassPlacement,
): Map<string, DeadClassSite> {
    // The groups alone, not the result: a site outlives its transform.
    const groups = { mergeGroups: result.mergeGroups, singleClassGroups: result.singleClassGroups };
    let placements: Map<string, Placement> | undefined;
    const placed = (): Map<string, Placement> => {
        placements ??= placeClasses(groups);
        return placements;
    };
    const sites = new Map<string, DeadClassSite>();
    for (const className of classes) {
        sites.set(className, new PlacedClassSite(file, className, placed));
    }
    return sites;
}

/**
 * Where a class's variants end: just past the last `:` outside brackets and
 * parentheses, or 0 when it has none.
 *
 * @param className - The class, as emitted.
 * @returns The index its utility starts at.
 */
function utilityStart(className: string): number {
    let depth = 0;
    let start = 0;
    for (let index = 0; index < className.length; index++) {
        const char = className[index];
        if (char === '[' || char === '(') depth++;
        else if ((char === ']' || char === ')') && depth > 0) depth--;
        else if (char === ':' && depth === 0) start = index + 1;
    }
    return start;
}

/**
 * A class split at the sign `sz` hoists in front of its utility, the way
 * Tailwind spells a negative: after every variant and the prefix (`hover:`,
 * `data-[state=open]:`, `tw:`), and after a leading `!`, `-<utility>`. A sign
 * inside a bracket (`mt-[-10px]`) is the value's own and not hoisted.
 *
 * @param className - The class, as emitted.
 * @returns What comes before the sign (variants, prefix, `!`) and the utility
 *          after it, or null when the class carries no hoisted sign.
 */
function splitHoistedSign(className: string): { head: string; utility: string } | null {
    let start = utilityStart(className);
    if (className[start] === '!') start++;
    if (!/^-[a-z]/i.test(className.slice(start))) return null;
    return { head: className.slice(0, start), utility: className.slice(start + 1) };
}

/**
 * The utility a class negates with the sign `sz` hoists in front of it
 * ({@link splitHoistedSign}).
 *
 * @param className - The class, as emitted.
 * @returns The utility without its sign (`p-2` for `hover:-p-2`), or null when
 *          the class carries no hoisted sign.
 */
export function hoistedSignUtility(className: string): string | null {
    return splitHoistedSign(className)?.utility ?? null;
}

/**
 * The class with its hoisted sign dropped and everything else kept: the class
 * `unsigned-value` tells the user to write instead (`hover:!p-2` for
 * `hover:!-p-2`). Whether the project serves it is asked, never assumed: a
 * class dead unsigned too (`-p-medium`) is a `dead-class`, and "drop the sign"
 * would be wrong advice.
 *
 * @param className - The class, as emitted.
 * @returns The class without its sign, or null when it carries no hoisted sign.
 */
export function unsignedClass(className: string): string | null {
    const split = splitHoistedSign(className);
    return split === null ? null : split.head + split.utility;
}

/**
 * Each variant of a class, with the class that variant dropped and everything
 * else kept: the questions `unserved-variant` asks. A variant is a segment
 * before a `:` outside brackets and parentheses (`data-[a=b:c]` is one), the
 * prefix (`tw:`) counted as one, so dropping it is simply never served.
 *
 * @param className - The class, as emitted.
 * @returns One entry per variant, in the order the class writes them.
 */
export function variantDroppedForms(
    className: string,
): Array<{ variant: string; without: string }> {
    const ends: number[] = [];
    let depth = 0;
    for (let index = 0; index < className.length; index++) {
        const char = className[index];
        if (char === '[' || char === '(') depth++;
        else if ((char === ']' || char === ')') && depth > 0) depth--;
        else if (char === ':' && depth === 0) ends.push(index);
    }
    return ends.map((end, index) => {
        const start = index === 0 ? 0 : (ends[index - 1] as number) + 1;
        return {
            variant: className.slice(start, end),
            without: className.slice(0, start) + className.slice(end + 1),
        };
    });
}

/**
 * The variant a dead class is served without, when there is exactly one.
 *
 * @param className - The dead class.
 * @param served - Whether the project serves a class.
 * @returns The variant and its form, or null when no single drop serves it.
 */
export function unservedVariantOf(
    className: string,
    served: (className: string) => boolean,
): UnservedVariant | null {
    const forms = variantDroppedForms(className);
    const serving = forms.filter(form => served(form.without));
    if (serving.length !== 1) return null;
    const dropped = serving[0] as { variant: string; without: string };
    const name = dropped.variant;
    const form = stateVariantForm(name);
    if (form !== null) return { name, form };
    // 0.17 read a name nested under a query as the container's; it is one
    // key now (`'@md/sidebar'`), and the nested form a variant.
    const query = forms[forms.indexOf(dropped) - 1]?.variant;
    return query?.startsWith('@') && !query.includes('/')
        ? { name, form: 'container-name', query }
        : { name, form: 'unknown' };
}

/** The ids the dead-class pass reports a class under. */
export type DeadClassId = 'dead-class' | 'inert-keyword' | 'unsigned-value' | 'unserved-variant';

/**
 * The id a dead class is reported under.
 *
 * @param finding - The dead class.
 * @returns `inert-keyword` for a keyword no property takes, `unsigned-value`
 *          for a hoisted sign, `unserved-variant` for a variant the project
 *          does not serve, `dead-class` otherwise.
 */
function findingId(finding: Omit<DeadClassFinding, 'file'>): DeadClassId {
    if (finding.inert !== undefined) return 'inert-keyword';
    if (finding.unsigned !== undefined) return 'unsigned-value';
    return finding.variant === undefined ? 'dead-class' : 'unserved-variant';
}

/**
 * The verdicts already asked of each style model. A dev server settles the
 * table on every edit; only the classes the edit brought are new questions.
 */
const verdicts = new WeakMap<object, Map<string, boolean>>();

/**
 * Ask the design system which emitted `sz` classes it serves nothing for.
 *
 * Dead means dead under every root the model compiled, as `check` decides.
 * Each class is asked once per model: a model is one design system, and a
 * stylesheet edit opens a new one. A dead class brings more questions, asked
 * together: with a hoisted sign, its {@link unsignedClass}, and `unsigned` is
 * set only when that one is served; with variants, each of its
 * {@link variantDroppedForms}, and `variant` is set when exactly one of them
 * is served and the sign is not the thing to name. A class left plain dead
 * that ends in a number gets its `fix` ({@link numberFixes}). A served class carrying a
 * CSS-wide keyword is asked once more, and is a finding with `inert` set when
 * no property it sets takes the keyword.
 *
 * @param model - The project's style model.
 * @param origins - Each emitted class, and the file that emits it or every
 *        site that does, in path order.
 * @returns The dead classes, sorted; empty without a design system.
 */
export function findDeadSzClasses(
    model: Pick<ProjectStyleModel, 'cssPerRoot' | 'inert' | 'unserved'> & {
        facts?: ProjectStyleModel['facts'];
    },
    origins: ReadonlyMap<string, string | readonly DeadClassSite[]>,
): DeadClassFinding[] {
    if (model.facts === null || origins.size === 0) return [];
    let known = verdicts.get(model);
    if (known === undefined) {
        known = new Map();
        verdicts.set(model, known);
    }
    const classes = sortStrings(origins.keys());
    const ask = (questions: readonly string[]): void => {
        const asked = [...new Set(questions)].filter(className => !known.has(className));
        if (asked.length === 0) return;
        const dead = new Set(model.unserved(asked));
        for (const className of asked) known.set(className, dead.has(className));
    };
    ask(classes);
    const deadClasses = classes.filter(className => known.get(className) === true);
    // A dead signed class is `unsigned-value` only when its unsigned form is
    // served, and a dead class `unserved-variant` only when it is served with
    // one variant dropped: the second question, asked of the same design
    // system, of the dead classes only.
    ask(
        deadClasses.flatMap(className => [
            ...[unsignedClass(className)].filter(form => form !== null),
            ...variantDroppedForms(className).map(form => form.without),
        ]),
    );
    const served = (className: string): boolean => known.get(className) === false;
    const keywordClasses = classes.filter(
        className => served(className) && cssWideKeywordOf(className) !== null,
    );
    const inert = new Set(keywordClasses.length === 0 ? [] : model.inert(keywordClasses));
    // What a finding says beyond its class: the keyword, the sign or the variant.
    const detail = (className: string): Omit<DeadClassFinding, 'file'> => {
        if (inert.has(className))
            return { className, inert: cssWideKeywordOf(className) as string };
        const unsignedForm = unsignedClass(className);
        const unsigned =
            unsignedForm !== null && served(unsignedForm) ? hoistedSignUtility(className) : null;
        if (unsigned !== null) return { className, unsigned };
        const variant = unservedVariantOf(className, served);
        return variant === null ? { className } : { className, variant };
    };
    const details = classes
        .filter(className => inert.has(className) || !served(className))
        .map(detail);
    const fixes = numberFixes(
        details.filter(found => findingId(found) === 'dead-class').map(found => found.className),
        questions => model.cssPerRoot(questions),
    );
    return details.map(described => {
        const { className } = described;
        const origin = origins.get(className) as string | readonly DeadClassSite[];
        const fix = fixes.get(className);
        const found = fix === undefined ? described : { ...described, fix };
        if (typeof origin === 'string') return { ...found, file: origin };
        // Resolved here, for the findings only.
        const [first, ...others] = (origin as readonly DeadClassSite[]).map(deadClassSite);
        return others.length === 0 ? { ...found, ...first } : { ...found, ...first, others };
    });
}

/** A dead-class finding as the registry words it: its id and its args. */
export interface DeadClassDiagnostic {
    code: DeadClassId;
    args: Readonly<Record<string, string | string[]>>;
}

/**
 * The id and the args of one finding: the one place a lane reads them, so a
 * build line, `csszyx check`, `csszyx explain` and MCP `csszyx_validate` say
 * the same words of one class.
 *
 * @param finding - The finding; where it is written does not matter here.
 * @returns The id and its args.
 */
export function deadClassDiagnostic(finding: Omit<DeadClassFinding, 'file'>): DeadClassDiagnostic {
    const { className, fix, inert, unsigned, variant } = finding;
    const code = findingId(finding);
    if (inert !== undefined) return { code, args: { className, keyword: inert } };
    if (unsigned !== undefined) return { code, args: { className, utility: unsigned } };
    if (variant !== undefined) {
        const { form, name, query } = variant;
        const args = { form, variant: name, className };
        return { code, args: query === undefined ? args : { ...args, query } };
    }
    if (fix !== undefined) return { code, args: { className, ...fix } };
    const form = numberClassOf(className) === null ? 'value' : 'number';
    return { code, args: { form, className } };
}

/**
 * Who writes a class, as the args every class finding shares.
 *
 * @param site - The place named.
 * @param more - How many other places write the class.
 * @returns `key` and `morePlaces`, less what is absent.
 */
export function writtenByArgs(
    site: DeadClassSite,
    more: number,
): { key?: string; morePlaces?: number } {
    return {
        ...(site.key === undefined ? {} : { key: site.key }),
        ...(more === 0 ? {} : { morePlaces: more }),
    };
}

/**
 * Where a line points: the file, and the line and column when the engine
 * recorded them.
 *
 * @param site - The place named.
 * @returns `file`, or `file:line:column`.
 */
export function deadClassPlace(site: DeadClassSite): string {
    return [site.file, site.line, site.column].filter(part => part !== undefined).join(':');
}

/**
 * The line a build prints for one finding, under its id.
 *
 * @param finding - The dead class.
 * @param site - Where it is named.
 * @param more - How many other places write the class.
 * @returns The warning, `[csszyx]`-prefixed.
 */
export function deadClassMessage(
    finding: Omit<DeadClassFinding, 'file'>,
    site: DeadClassSite,
    more = 0,
): string {
    const { code, args } = deadClassDiagnostic(finding);
    return diagnosticMessage(
        code,
        { ...args, ...writtenByArgs(site, more) } as unknown as SzDiagnosticArgs[DeadClassId],
        deadClassPlace(site),
    );
}

/** How a lane reports dead classes. */
export interface DeadClassReportInput {
    policy: DiagnosticPolicy;
    quiet: QuietMode;
    /** Whether this run counts `info` findings instead of listing them. */
    holdInfo: boolean;
    /** The lane's dedupe record and cap. */
    limiter: DiagnosticLimiter;
}

/** The place a finding is named at, its level there, and what else writes it. */
export interface ListedDeadClass {
    site: DeadClassSite;
    level: SzDiagnosticLevel;
    /** How many other places write the class, files set `off` left out. */
    more: number;
}

/**
 * The first file, in path order, whose level lists a dead class.
 *
 * A file an override turns off is passed over, and so is one whose level the
 * lane does not list: a later file an override raises to `warn` or `error` is
 * still named. Every lane picks the place here: reading the level at the first
 * file alone let one `off` file hide the class in every other.
 *
 * @param finding - The dead class and every file that emits it.
 * @param levelOf - The level the policy gives the finding's id in one file.
 * @param lists - Whether the lane lists a finding at this level.
 * @returns The place, or null when no file lists it.
 */
export function listedDeadClass(
    finding: DeadClassFinding,
    levelOf: (kind: DeadClassId, file: string) => SzDiagnosticLevel,
    lists: (level: SzDiagnosticLevel) => boolean = () => true,
): ListedDeadClass | null {
    const kind = findingId(finding);
    const heard = [finding, ...(finding.others ?? [])]
        .map(site => ({ site, level: levelOf(kind, site.file) }))
        .filter(({ level }) => level !== 'off');
    const listed = heard.find(({ level }) => lists(level));
    if (listed === undefined) return null;
    const places = heard.reduce((total, { site }) => total + 1 + (site.more ?? 0), 0);
    return { ...listed, more: places - 1 };
}

/**
 * The lines to print for a lane's dead classes, at the levels the policy sets.
 *
 * A class whose utility carries a hoisted sign is said under
 * `unsigned-value` (`rule: 'dead-class'`, `kind: 'unsigned-value'`), one
 * served with a variant dropped under `unserved-variant`, and a served class
 * whose keyword no property takes under `inert-keyword`, so a level for any of
 * those ids reaches it, the kind's winning; every other one under
 * `dead-class`. Each class is said once, under one id.
 *
 * `allow.classes` leaves a class out, as `check --allow` does. The level is
 * resolved per file: a class is named at the first file, in path order, whose
 * level lists it, so a file an override turns off or holds at `info` does not
 * hide a later file set to `warn` or `error`. A class no file lists is counted
 * once if any file holds it. A level never fails the build. A class that
 * stopped being dead, or emitted, is forgotten, so it is said again if it
 * comes back — a watch build has no file version to say so.
 *
 * @param findings - The dead classes.
 * @param input - The policy and the run.
 * @returns The lines to list, and how many `info` findings were held back.
 */
export function reportDeadSzClasses(
    findings: readonly DeadClassFinding[],
    input: DeadClassReportInput,
): { lines: string[]; held: number } {
    const lines: string[] = [];
    let held = 0;
    const present: Record<DeadClassId, LimitedFinding[]> = {
        'dead-class': [],
        'inert-keyword': [],
        'unsigned-value': [],
        'unserved-variant': [],
    };
    for (const finding of findings) {
        if (input.policy.allowsClass(finding.className)) continue;
        let heldAtSomeSite = false;
        const listed = listedDeadClass(
            finding,
            (kind, file) => input.policy.levelOf({ rule: 'dead-class', kind, file }),
            level => {
                const channel = channelOfLevel(level, input.quiet, input.holdInfo);
                heldAtSomeSite ||= channel === 'held';
                return channel === 'list';
            },
        );
        if (listed === null) {
            if (heldAtSomeSite) held++;
            continue;
        }
        const { site, level, more } = listed;
        const id = findingId(finding);
        const limited = {
            id,
            file: site.file,
            line: site.line,
            column: site.column,
            key: finding.className,
            level,
        };
        present[id].push(limited);
        if (input.limiter.admit(limited)) lines.push(deadClassMessage(finding, site, more));
    }
    for (const [id, retained] of Object.entries(present)) input.limiter.retain(id, retained);
    return { lines, held };
}
