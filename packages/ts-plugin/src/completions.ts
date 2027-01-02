import {
    METADATA_SCHEMA_VERSION,
    type ObjectFormMember,
    type ObjectValueForm,
    objectKeyText,
    PROPERTY_MAP,
    SZ_PROPERTY_KEYS,
    SZ_VARIANT_KEYS,
    singleQuoted,
    valueSuggestionsFor,
} from '@csszyx/tooling-metadata';
import type ts from 'typescript/lib/tsserverlibrary';

// Rank csszyx entries just below a host's exact local identifiers ('11') and
// above its global/keyword suggestions ('15'): in the empty-prefix discovery
// case the type-blind sz object otherwise buries these keys under ~900 globals,
// while an exact local match still wins.
const SORT_PREFIX = '14:csszyx:';
export const DATA_OWNER = '@csszyx/ts-plugin';

/** Describe an sz key by the Tailwind utility family it emits.
 * @param name - Canonical sz key.
 * @returns A greyed label hint, e.g. "→ bg-*", or a generic csszyx tag.
 */
function keyDetail(name: string): string {
    const prefix = (PROPERTY_MAP as Readonly<Record<string, string>>)[name];
    return prefix ? `→ ${prefix}-*` : 'csszyx';
}

/** Every key the `SzProps` type declares: properties first, then variants. */
const KEY_NAMES: readonly string[] = Object.freeze([...SZ_PROPERTY_KEYS, ...SZ_VARIANT_KEYS]);

/** Inputs for top-level sz key completion construction. */
export interface SzKeyEntryOptions {
    readonly tsMod: typeof ts;
    readonly limit: number;
    readonly replacementSpan: ts.TextSpan;
    readonly shouldStop?: () => boolean;
    readonly exclude?: ReadonlySet<string>;
    readonly prefix?: string;
    readonly additionalNames?: readonly string[];
}

/** Inputs for structured object-form key completion construction. */
export interface FormKeyEntryOptions {
    readonly tsMod: typeof ts;
    readonly form: ObjectValueForm;
    readonly replacementSpan: ts.TextSpan;
    readonly exclude?: ReadonlySet<string>;
    readonly prefix?: string;
}

/** Inputs for structured object-member value completion construction. */
export interface MemberValueEntryOptions {
    readonly tsMod: typeof ts;
    readonly member: ObjectFormMember;
    readonly limit: number;
    readonly replacementSpan: ts.TextSpan;
    readonly quoted: boolean;
    readonly shouldStop?: () => boolean;
    readonly additionalValues?: readonly string[];
}

/** Inputs for ordinary sz value completion construction. */
export interface SzValueEntryOptions {
    readonly tsMod: typeof ts;
    readonly property: string;
    readonly limit: number;
    readonly replacementSpan: ts.TextSpan;
    readonly quoted: boolean;
    readonly shouldStop?: () => boolean;
    readonly additionalValues?: readonly string[];
}

/** Build one namespaced completion entry.
 * @param tsMod - TypeScript instance injected by the host.
 * @param name - User-visible completion label.
 * @param group - Stable ranking and details group.
 * @param index - Stable rank within the group.
 * @param replacementSpan - Bounded source span replaced on acceptance.
 * @param insertText - Optional syntax-safe insertion text.
 * @returns A project-independent completion entry.
 */
function entry(
    tsMod: typeof ts,
    name: string,
    group: 'key' | 'value',
    index: number,
    replacementSpan: ts.TextSpan,
    insertText?: string,
): ts.CompletionEntry {
    const isValue = group === 'value';
    return {
        name,
        // Values read as strings (string icon); keys as object members.
        kind: isValue
            ? tsMod.ScriptElementKind.string
            : tsMod.ScriptElementKind.memberVariableElement,
        kindModifiers: '',
        sortText: `${SORT_PREFIX}${group}:${String(index).padStart(4, '0')}:${name}`,
        labelDetails: { description: isValue ? 'csszyx value' : keyDetail(name) },
        replacementSpan,
        insertText,
        data: { owner: DATA_OWNER, schema: 1, group, name } as unknown as ts.CompletionEntryData,
    };
}

/** Build bounded sz key completions.
 * @param options - Host types, limits, syntax span, and optional theme keys.
 * @returns Key completion entries, or an empty list for an unsupported schema.
 */
export function buildSzKeyEntries(options: SzKeyEntryOptions): ts.CompletionEntry[] {
    const {
        tsMod,
        limit,
        replacementSpan,
        shouldStop = () => false,
        exclude,
        prefix,
        additionalNames = [],
    } = options;
    if (METADATA_SCHEMA_VERSION !== 1) return [];
    const result: ts.CompletionEntry[] = [];
    const names = [...KEY_NAMES, ...additionalNames.filter(name => !KEY_NAMES.includes(name))];
    for (const name of names) {
        if (result.length % 32 === 0 && shouldStop()) break;
        if (result.length >= limit) break;
        if (exclude?.has(name)) continue;
        result.push(
            entry(tsMod, name, 'key', result.length, replacementSpan, keyInsertText(name, prefix)),
        );
    }
    return result;
}

/** Insertion text for one key entry.
 *
 * Undefined for the ordinary slot, so the editor inserts the label and nothing
 * about the common path changes.
 *
 * @param name - Key label.
 * @param prefix - Separator text to prepend, when the slot needs one.
 * @returns Insert text, or undefined to use the label.
 */
function keyInsertText(name: string, prefix?: string): string | undefined {
    const insertedName = objectKeyText(name);
    if (prefix !== undefined) return `${prefix}${insertedName}`;
    return insertedName === name ? undefined : insertedName;
}

/** Build key entries for a structured object-value form (e.g. `{ color, op }`).
 * @param options - Host types, form, syntax span, and sibling exclusions.
 * @returns Member key entries with per-member hints.
 */
export function buildFormKeyEntries(options: FormKeyEntryOptions): ts.CompletionEntry[] {
    const { tsMod, form, replacementSpan, exclude, prefix } = options;
    if (METADATA_SCHEMA_VERSION !== 1) return [];
    const result: ts.CompletionEntry[] = [];
    for (const member of form.members) {
        if (exclude?.has(member.name)) continue;
        const item = entry(
            tsMod,
            member.name,
            'key',
            result.length,
            replacementSpan,
            keyInsertText(member.name, prefix),
        );
        result.push({ ...item, labelDetails: { description: member.detail } });
    }
    return result;
}

/** Build value entries from a structured-form member's curated list.
 * @param options - Host types, member, bounds, syntax state, and theme values.
 * @returns Value completion entries (numbers bare, strings quoted).
 */
export function buildMemberValueEntries(options: MemberValueEntryOptions): ts.CompletionEntry[] {
    const {
        tsMod,
        member,
        limit,
        replacementSpan,
        quoted,
        shouldStop = () => false,
        additionalValues = [],
    } = options;
    if (METADATA_SCHEMA_VERSION !== 1) return [];
    const result: ts.CompletionEntry[] = [];
    const values = [
        ...member.values,
        ...additionalValues.filter(name => !member.values.includes(name)),
    ];
    for (const name of values.slice(0, limit)) {
        if (result.length % 32 === 0 && shouldStop()) break;
        const numeric = name !== '' && Number.isFinite(Number(name));
        result.push(
            entry(
                tsMod,
                name,
                'value',
                result.length,
                replacementSpan,
                quoted || numeric ? name : singleQuoted(name),
            ),
        );
    }
    if (result[0]) result[0].isRecommended = true;
    return result;
}

/** Build bounded values for one sz property.
 * @param options - Host types, property, bounds, syntax state, and theme values.
 * @returns Value completion entries.
 */
export function buildSzValueEntries(options: SzValueEntryOptions): ts.CompletionEntry[] {
    const {
        tsMod,
        property,
        limit,
        replacementSpan,
        quoted,
        shouldStop = () => false,
        additionalValues = [],
    } = options;
    if (METADATA_SCHEMA_VERSION !== 1) return [];
    // Positives first, then their negative counterparts — the `limit` slice
    // below must never drop a positive to make room for `-4`.
    const curated = valueSuggestionsFor(property);
    const values = [...curated, ...additionalValues.filter(name => !curated.includes(name))];
    const result: ts.CompletionEntry[] = [];
    for (const name of values.slice(0, limit)) {
        if (result.length % 32 === 0 && shouldStop()) break;
        const numeric = name !== '' && Number.isFinite(Number(name));
        result.push(
            entry(
                tsMod,
                name,
                'value',
                result.length,
                replacementSpan,
                quoted || numeric ? name : singleQuoted(name),
            ),
        );
    }
    // Preselect the curated top value: an unquoted value slot is an expression
    // position, so the surrounding list may contain in-scope identifiers — the
    // recommended flag keeps Tab/Enter landing on the sz value.
    if (result[0]) result[0].isRecommended = true;
    return result;
}

/** Resolve documentation only for entries owned by this plugin.
 * @param tsMod - TypeScript instance injected by the host.
 * @param name - Completion name requested by the host.
 * @param data - Opaque completion payload returned by the host.
 * @returns Details for csszyx data, otherwise undefined for base-service delegation.
 */
export function completionDetails(
    tsMod: typeof ts,
    name: string,
    data: unknown,
): ts.CompletionEntryDetails | undefined {
    if (!data || typeof data !== 'object') return undefined;
    const owner = Object.getOwnPropertyDescriptor(data, 'owner');
    const schema = Object.getOwnPropertyDescriptor(data, 'schema');
    const group = Object.getOwnPropertyDescriptor(data, 'group');
    if (owner?.value !== DATA_OWNER || schema?.value !== 1) return undefined;
    return {
        name,
        kind: tsMod.ScriptElementKind.memberVariableElement,
        kindModifiers: '',
        displayParts: [{ kind: 'text', text: name }],
        documentation: [
            {
                kind: 'text',
                text: `csszyx ${group?.value === 'value' ? 'value' : 'sz key'} completion`,
            },
        ],
        tags: [],
    };
}
