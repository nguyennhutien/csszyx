/**
 * JSX Transform - Converts sz prop to className string.
 *
 * This module handles the transformation of csszyx object syntax into
 * Tailwind CSS class strings. It processes nested objects for variants
 * like hover, focus, etc.
 */

import { ARBITRARY_LENGTH_UNITS } from './css-units.js';
import type {
    SzDiagnosticIssue,
    SzMergeGroup,
    SzMergeOverride,
    SzUnderscoreValue,
} from './engine-spans.js';
import { CsszyxError } from './errors.js';
import {
    GROUPS_OF_GLOBAL_KEYWORD,
    keysDisplacedBy,
    keysSettledAway,
    settleGlobalKeywords,
} from './keyword-families.js';
import type { TokenData } from './manifest.js';
import { NUMERIC_STRING } from './numeric-string.js';
import { own } from './own.js';
import type { ParserMode } from './parser-mode.js';
import { PROPERTY_CATEGORY_MAP, PropertyCategory } from './property-types.js';
import { isBackgroundGradientString, modifierOp, slashOpacitySplit } from './slash-opacity.js';
import { SZ_CAP_CSS_WIDE_BRACKET, SZ_CAPABILITIES } from './sz-capabilities.generated.js';
import {
    szNodeWarningsUnmuted,
    szWarningHeld,
    szWarningsMuted,
    szWarningsQuiet,
    withSzWarningsMuted,
} from './sz-dev-warnings.js';
import {
    ARIA_STATES,
    BOOLEAN_SHORTHANDS,
    FLAG_ONLY_KEYS,
    KNOWN_SPECIAL_PROPERTIES,
    KNOWN_VARIANTS,
    MIGRATION_NOTES,
    NUMERIC_TEXT_KEYS,
    PROPERTY_MAP,
    SPLIT_SHORTHAND_KEYS,
    SUGGESTION_MAP,
} from './sz-key-tables.js';
import { CLASS_LIST_SPACE, MAX_SZ_DEPTH, SzDepthError } from './sz-limits.js';
import type { SzProps } from './types/sz-props.js';

// The tables the diagnostic renderer reads too live in leaf modules, so the
// engine entries load them without this module. Re-exported here and below so
// the browser entry and the package root keep every name where it was.
export {
    bareClosedEnumClass,
    CLOSED_ENUM_CLASSES,
    CLOSED_ENUM_VALUE_MOVES,
} from './closed-enum-tables.js';
// Re-exported so callers of this module keep one name for the family merge
// helpers; the runtime's `szv` merge imports them from their own light subpath,
// `@csszyx/compiler/keyword-families`, which carries no property tables.
export { keysDisplacedBy, keysSettledAway } from './keyword-families.js';
// The key vocabulary, re-exported for the reason the closed-enum tables are.
export {
    ARIA_STATES,
    BOOLEAN_SHORTHANDS,
    KNOWN_SPECIAL_PROPERTIES,
    KNOWN_VARIANTS,
    MIGRATION_NOTES,
    PROPERTY_MAP,
    SPLIT_SHORTHAND_KEYS,
    SUGGESTION_MAP,
} from './sz-key-tables.js';
// Re-exported so the runtime (which imports from `@csszyx/compiler/browser`,
// i.e. this module) shares one SzDepthError type, depth limit, and key guard.
export {
    CLASS_LIST_SPACE,
    HTML_CLASS_SPACE,
    isForbiddenSzKey,
    MAX_SZ_DEPTH,
    SzDepthError,
} from './sz-limits.js';

// Imported here, below the `export … from` block, on purpose: an app bundle
// places the chunk `closed-enum-tables.js` and `sz-key-tables.js` build into
// at the first import of either, and that has to come after
// `property-types.js` and `sz-capabilities.generated.js` (their own chunk, see
// `tsdown.config.mjs`), so PROPERTY_MAP follows the per-key rows that repeat
// its keys and gzip finds them close by. At the top of the import list, where
// the import sort puts it, the browser entry measured 136 bytes larger gzipped
// (16,561 against 16,425). `tests/browser-chunk-order.test.ts` holds the order.
import {
    bareClosedEnumClass,
    CLOSED_ENUM_CLASSES,
    CLOSED_ENUM_VALUE_MOVES,
    oneClass,
    trimWhiteSpace,
    withoutWhiteSpace,
} from './closed-enum-tables.js';
// The registry's words for every line this module prints, the reporter that
// fills them in development and the suggestion an unknown key's line names
// (ADR 0031). Each `szReport` call sits on the development branch of a literal
// `NODE_ENV` check, so a production bundle drops the call and every template;
// a line that prints in production spells its compact form inline at the
// site. A development-only warning keeps its whole body inside that one check
// rather than returning early in production: esbuild keeps a template named by
// code after an early return (measured: `closed-enum-value` and
// `non-variant-object` shipped in the runtime app bundle), and a second check
// below the return would be a branch no run can take.
// `tests/dev-warning-guard.test.ts` holds the shape.
// A build of its own: `tsdown.config.mjs` turns this import into the
// `@csszyx/compiler/report` subpath, so no entry bundles a copy and the
// template filler shares no chunk with the entries Node loads.
import {
    BRACKETED_VALUE,
    BROKEN_OPACITY,
    CANONICAL_KEY,
    CLOSED_ENUM_VALUE,
    COLOR_SLASH_OPACITY,
    DEV_WARNINGS_PARTIAL,
    DIAGNOSTICS_CAPPED,
    GLOBAL_BEFORE_GROUP,
    HAS_ARGUMENT_VARIANT,
    HAS_NESTED_STATE,
    MOVED_VALUE,
    NON_VARIANT_OBJECT,
    NUMERIC_KEY,
    OFF_SCALE_VALUE,
    OPACITY_VALUE,
    OPTIONS_OBJECT_REQUIRED,
    PER_SIDE_BORDER_STYLE,
    PROPERTY_OBJECT,
    REDUNDANT_BRACKET,
    REMOVED_KEY,
    SLASH_OPACITY_STRING,
    suggestSzKey,
    szRender,
    szReport,
    UNKNOWN_FIELD,
    UNKNOWN_KEY,
    UNSERVED_VARIANT,
    VARIABLE_SHADOW_OPACITY,
} from './report.js';
import { CSS_WIDE_KEYWORDS, isShadowValue } from './shadow-size-keywords.js';

export { CSS_WIDE_KEYWORDS };

import { HAS_ARGUMENT_VARIANTS } from './state-variants.generated.js';
import { unservedStateVariantForm } from './state-variants.js';

/** A value in the sz object that is not a nested object. */
type SzLiteral = string | number | boolean;

/**
 * Represents a value in the sz object.
 * Can be a string, number, boolean, or nested object for variants.
 */
export type SzValue = string | number | boolean | SzObject;

/**
 * Represents the sz object structure.
 * Keys are CSS property abbreviations, values can be primitives or nested objects.
 */
export interface SzObject {
    [key: string]: SzValue;
}

/**
 * Merge two sz objects for array composition (`sz={[a, b]}` = later wins).
 *
 * A later value replaces the earlier value of the same key, whole: a value
 * written as an object (`{ color, op }`, `{ size, op }`, a gradient) is one
 * value, so `[{ bg: { color: 'red-500', op: 50 } }, { bg: { color: 'blue-500' } }]`
 * is `bg-blue-500`, as it is when the second element arrives at run time and
 * `szcn` replaces the class. Three kinds of key hold keys of their own and
 * merge inside instead: a variant (`[{ hover: { bg: 'red-500' } }, { hover: {
 * p: 2 } }]` keeps both), `css`, and a mask layer. Deliberately not
 * `{ ...a, ...b }`, which would drop every earlier declaration under a variant
 * the later object also touches.
 *
 * @param target - Earlier element (lower precedence). Not mutated.
 * @param source - Later element (higher precedence). Not mutated.
 * @param level - Set by the recursion: what the names of this level are
 *   ({@link szLevelUnder}). Left out, they are sz keys, the only level where a
 *   name with a utility prefix holds one value.
 * @returns A new merged sz object, a key set again at the end.
 * @internal Used by csszyx's own packages; not a stable API.
 */
export function deepMergeSzObjects(target: SzObject, source: SzObject, level = 0): SzObject {
    // Each layer settles its own stand-alone keywords first, as it would lowered
    // alone; the merge then lets the later layer's keys replace the earlier's.
    // A keyword and its groups are a family as sz keys only: `data: { touch,
    // touchPanX }` holds two attribute names.
    const result = level ? { ...target } : withoutShadowedKeys(target);
    const incoming = level ? undefined : keysSettledAway(source);
    for (const [key, value] of Object.entries(source)) {
        const existing = result[key];
        // A key with a utility prefix holds one value, whatever its shape; no
        // prefix is empty.
        const merged =
            isRecordValue(existing) && isRecordValue(value) && (level || !own(PROPERTY_MAP, key))
                ? deepMergeSzObjects(existing, value, szLevelUnder(level, key))
                : value;
        // A later stand-alone keyword or group key drops the side of its family
        // it replaces. Both layers are settled, so the merged level never
        // holds the two sides of a family at once.
        if (!level && value !== undefined && value !== null && value !== false) {
            for (const other of keysDisplacedBy(key)) delete result[other];
        }
        // A key set again moves to the end, as its declaration would in CSS:
        // `[{ p: 4 }, { pt: 8 }, { p: 2 }]` reads `pt` then `p`.
        delete result[key];
        // A key its own layer settled away still did its work above — a
        // stand-alone keyword resets the earlier layers' groups — but is not kept.
        if (incoming?.has(key)) continue;
        result[key] = dropDisplacedSubKeys(key, merged, value);
    }
    return result;
}

/**
 * What the names of the object under `key` are, `key` being a name of a level
 * of kind `level`. Mirrors `SzLevel::under` in `lower.rs`, the one reading
 * the engine's collectors and its merge share: `0` sz keys, `1` the
 * parameters of `supports`/`data`/`aria`/`has`/`min`/`max` (each names an
 * object of sz keys), `2` what `group`/`peer` holds, `3` what a scope name
 * holds, `4` what `not` holds, `5` fields all the way down (`css`, a gradient,
 * a mask layer).
 * @param level - The kind of the level `key` is a name of.
 * @param key - A name of that level.
 * @returns The kind of the level under it.
 */
function szLevelUnder(level: number, key: string): number {
    if (level === 5) return 5;
    if (level === 1) return 0;
    const attributes = key === 'has' || key === 'data' || key === 'aria';
    if (level === 2) {
        if (attributes) return 1;
        return isArbitraryGroupPeerKey(key) || isKnownVariantKey(key) ? 0 : 3;
    }
    if (level === 3) return +attributes;
    if (level === 4) return +(key === 'supports' || key === 'has');
    if (key === 'css' || key === 'bgImg' || MASK_SLOT_KEYS.has(key)) return 5;
    if (key === 'group' || key === 'peer') return 2;
    if (key === 'not') return 4;
    return +(attributes || key === 'supports' || key === 'min' || key === 'max');
}

/**
 * A copy of one object level without the keys its stand-alone keywords
 * settle away. Reports nothing: the merge that calls it runs before lowering.
 * @param szProp - One object level of an sz value.
 * @returns The copy.
 */
function withoutShadowedKeys(szProp: SzObject): SzObject {
    const result: SzObject = { ...szProp };
    for (const key of keysSettledAway(szProp)) delete result[key];
    return result;
}

/**
 * Sides of the linear mask slot; each writes its own `--tw-mask-<side>`
 * variable.
 *
 * Exported because the editor tooling has to offer the same six names, and a
 * second hand-written copy there would drift: a side present in one list and
 * absent from the other makes the completion and the compiler disagree about
 * what is legal.
 * @internal Used by csszyx's own packages; not a stable API.
 */
export const MASK_SIDES: readonly string[] = /* @__PURE__ */ Object.freeze([
    't',
    'r',
    'b',
    'l',
    'x',
    'y',
]);

/**
 * Sub-keys of one property that write the SAME CSS custom property, so only one
 * group can be live at a time. Deep merge alone would keep both groups, which
 * the cascade then resolves silently by stylesheet order rather than by the
 * author's later declaration.
 *
 * `maskLinear` is the case: the angle utilities and the per-side utilities both
 * write `--tw-mask-linear`, with different values.
 */
const EXCLUSIVE_SUB_KEY_GROUPS: Readonly<Record<string, readonly (readonly string[])[]>> = {
    maskLinear: [['angle', 'from', 'to'], MASK_SIDES],
};

/**
 * Drop the sub-keys the incoming object displaced. When two groups compete for
 * one CSS property, the group the LATER object declares wins outright and the
 * other is cleared, so "last write wins" holds for the property rather than for
 * each field independently.
 *
 * @param key - The property key being merged.
 * @param merged - The deep-merged value.
 * @param incoming - The later object's value for this key.
 * @returns The merged value with displaced groups removed.
 */
function dropDisplacedSubKeys(key: string, merged: SzValue, incoming: SzValue): SzValue {
    const groups = own(EXCLUSIVE_SUB_KEY_GROUPS, key);
    if (
        groups === undefined ||
        merged === null ||
        typeof merged !== 'object' ||
        Array.isArray(merged) ||
        incoming === null ||
        typeof incoming !== 'object' ||
        Array.isArray(incoming)
    ) {
        return merged;
    }
    const claimed = groups.find(group => group.some(field => field in incoming));
    if (claimed === undefined) {
        return merged;
    }
    const kept: SzObject = { ...(merged as SzObject) };
    for (const group of groups) {
        if (group === claimed) continue;
        for (const field of group) delete kept[field];
    }
    return kept;
}

/**
 * Readonly variant of SzValue — accepts values from `as const` objects.
 */
export type ReadonlySzValue = string | number | boolean | ReadonlySzObject;

/**
 * Readonly variant of SzObject — accepts `as const` objects without requiring `as any`.
 * Use this as the parameter type for functions that accept but do not mutate sz objects.
 */
export interface ReadonlySzObject {
    readonly [key: string]: ReadonlySzValue;
}

// ============================================================================
// CSS_VAR_TYPE_HINTS: the type a variable value takes in front, per sz key
// ============================================================================
/**
 * The data type each key's variable value is written with.
 *
 * Tailwind infers no type from a custom property, so `X-(--v)` and
 * `X-[var(--v)]` go to the prefix's default utility: `bg-(--v)` is a
 * background colour, `border-(--v)` a border colour, `shadow-(--v)` the
 * shadow itself. A key that shares its prefix with that default and sets
 * another property puts its type in front (`bg-(position:--v)`). Each entry
 * was measured on Tailwind 4.0.0, 4.0.17, 4.1.0, 4.1.18, 4.2.0, 4.2.4, 4.3.0
 * and 4.3.3 to set the key's property on every one that has the utility, so
 * the spelling does not depend on the project's Tailwind (PROJECT-RULES §4).
 *
 * One table for both lanes: `pnpm gen:rust-tables` renders it for the engine.
 */
const CSS_VAR_TYPE_HINTS: Record<string, string> = {
    // `font-(--v)` is a weight on every v4, so `weight` needs no hint.
    fontFamily: 'family-name',
    text: 'length',
    bgPos: 'position',
    bgSize: 'length',
    bgImg: 'image',
    border: 'length',
    borderT: 'length',
    borderR: 'length',
    borderB: 'length',
    borderL: 'length',
    borderX: 'length',
    borderY: 'length',
    borderS: 'length',
    borderE: 'length',
    borderBs: 'length',
    borderBe: 'length',
    outline: 'length',
    ring: 'length',
    insetRing: 'length',
    ringOffset: 'length',
    decorationThickness: 'length',
    strokeWidth: 'length',
    fromPos: 'length',
    viaPos: 'length',
    toPos: 'length',
    shadowColor: 'color',
    insetShadowColor: 'color',
    textShadowColor: 'color',
    dropShadowColor: 'color',
};

/**
 * A variable value on a key that takes a type hint, spelled with it.
 *
 * A bare `--v` becomes `(hint:--v)`; a `var(…)` becomes `[hint:var(…)]`.
 * A key without a hint, or any other value, is left to the key's own
 * lowering. Mirrors `typed_variable_value` in the engine.
 *
 * @param rawKey - The sz key.
 * @param value - The value, without a trailing `!`.
 * @returns The utility suffix, or null.
 */
function typedVariableValue(rawKey: string, value: string): string | null {
    const hint = own(CSS_VAR_TYPE_HINTS, rawKey);
    if (hint === undefined) return null;
    if (value.startsWith('--') && !value.includes('(')) return `(${hint}:${value})`;
    if (value.startsWith('var(')) return `[${hint}:${normalizeArbitraryValue(value)}]`;
    return null;
}

// ============================================================================
// VARIANT_MAP: Maps camelCase variant names to kebab-case
// ============================================================================
export const VARIANT_MAP: Readonly<Record<string, string>> = /* @__PURE__ */ Object.freeze({
    // Focus variants
    focusWithin: 'focus-within',
    focusVisible: 'focus-visible',

    // Structural variants
    firstOfType: 'first-of-type',
    lastOfType: 'last-of-type',
    onlyOfType: 'only-of-type',
    onlyChild: 'only',
    firstChild: 'first',
    lastChild: 'last',

    // Motion variants
    motionReduce: 'motion-reduce',
    motionSafe: 'motion-safe',

    // Contrast variants
    contrastMore: 'contrast-more',
    contrastLess: 'contrast-less',

    // Pseudo-element variants
    firstLine: 'first-line',
    firstLetter: 'first-letter',

    // Form variants
    placeholderShown: 'placeholder-shown',
    inRange: 'in-range',
    outOfRange: 'out-of-range',
    readOnly: 'read-only',

    // Pointer variants
    pointerFine: 'pointer-fine',
    pointerCoarse: 'pointer-coarse',
    pointerNone: 'pointer-none',

    // Any-pointer variants (v4.1)
    anyPointerFine: 'any-pointer-fine',
    anyPointerCoarse: 'any-pointer-coarse',
    anyPointerNone: 'any-pointer-none',

    // Form validation variants (v4.1)
    userValid: 'user-valid',
    userInvalid: 'user-invalid',

    // Details / inverted-colors variants (v4.1)
    detailsContent: 'details-content',
    invertedColors: 'inverted-colors',

    // Forced-colors media variant
    forcedColors: 'forced-colors',

    // Screen orientation
    screenPortrait: 'portrait',
    screenLandscape: 'landscape',

    // Container query max variants
    '@maxSm': '@max-sm',
    '@maxMd': '@max-md',
    '@maxLg': '@max-lg',
    '@maxXl': '@max-xl',
    '@max2xl': '@max-2xl',
});

// ============================================================================
// SPECIAL_VARIANTS: Parametric/scope variants that take a nested target and
// combine with `-`/bracket syntax instead of a plain `:` (e.g. group-hover,
// has-[:checked], supports-[display:grid]). Kept separate from KNOWN_VARIANTS
// because they are not standalone variant names.
// ============================================================================
/** @internal Used by csszyx's own packages; not a stable API. */
export const SPECIAL_VARIANTS: ReadonlySet<string> = new Set([
    'group',
    'peer',
    'has',
    'not',
    'data',
    'aria',
    'supports',
]);

// ============================================================================
// BOOLEAN_ONLY_DYNAMIC_KEYS: keys whose DYNAMIC values lower to a conditional
// bare class through __szBoolClass, never to the css-var strategy
// ============================================================================
// Two stacked defects make the custom-property strategy structurally invalid
// here: React discards booleans in `style` (the variable is never set, for
// `true` AND `false`), and the valued utility targets a different CSS property
// than the bare class (`border-b-(--var)` is border-bottom-COLOR while
// `border-b` is a WIDTH; `truncate-(--var)` matches nothing at all).
//
// This must be an explicit list: the engine's Boolean(true) lowering has an
// unconditional fallback (any key + true → bare class), so "true maps to a
// bare class" matches EVERY key and cannot serve as the criterion. Membership
// is gated by tests/boolean-only-dynamic-keys.test.ts: a member must accept a
// boolean in the type vocabulary, lower `true` to the bare class, and have a
// css-var-hostile valued form (color twin or none).
//
// divideX/divideY are siblings deliberately left OUT: their dynamic failure
// shape is unverified in the field and the reporter asked us not to widen.
//
// The `satisfies SzProps` literal locks criterion (a) at the declaration
// site: tsc rejects any member whose vocabulary does not accept `true`.
const BOOLEAN_ONLY_DYNAMIC_VOCABULARY = {
    border: true,
    borderT: true,
    borderR: true,
    borderB: true,
    borderL: true,
    borderX: true,
    borderY: true,
    borderS: true,
    borderE: true,
    borderBs: true,
    borderBe: true,
    ring: true,
    outline: true,
    truncate: true,
    shadow: true,
    numOrdinal: true,
    numSlashedZero: true,
    touchPinchZoom: true,
    containLayout: true,
    containPaint: true,
    containStyle: true,
} as const satisfies SzProps;

// Generated into the Rust engine's tables.rs (is_boolean_only_dynamic) by
// scripts/generate-rust-transform-tables.mjs — run pnpm gen:rust-tables.
/** @internal Used by csszyx's own packages; not a stable API. */
export const BOOLEAN_ONLY_DYNAMIC_KEYS: ReadonlySet<string> = new Set(
    Object.keys(BOOLEAN_ONLY_DYNAMIC_VOCABULARY),
);

// Removed boolean-sugar keys → the canonical { key, value } they map to. Used
// both for the dev-mode deprecation warning and the `csszyx migrate` codemod.
// Setting any of these at build/runtime now emits no class and warns; authors
// write the canonical form, which is a single key per CSS property so the same
// property cannot be set twice in one object.
/** @internal Used by csszyx's own packages; not a stable API. */
export const REMOVED_BOOLEAN_SUGAR: Readonly<
    Record<string, Readonly<{ key: string; value: string }>>
> = /* @__PURE__ */ Object.freeze({
    // display
    block: { key: 'display', value: 'block' },
    inline: { key: 'display', value: 'inline' },
    inlineBlock: { key: 'display', value: 'inline-block' },
    flex: { key: 'display', value: 'flex' },
    inlineFlex: { key: 'display', value: 'inline-flex' },
    grid: { key: 'display', value: 'grid' },
    inlineGrid: { key: 'display', value: 'inline-grid' },
    hidden: { key: 'display', value: 'none' },
    contents: { key: 'display', value: 'contents' },
    table: { key: 'display', value: 'table' },
    tableRow: { key: 'display', value: 'table-row' },
    tableCell: { key: 'display', value: 'table-cell' },
    flowRoot: { key: 'display', value: 'flow-root' },
    listItem: { key: 'display', value: 'list-item' },
    // position
    static: { key: 'position', value: 'static' },
    fixed: { key: 'position', value: 'fixed' },
    absolute: { key: 'position', value: 'absolute' },
    relative: { key: 'position', value: 'relative' },
    sticky: { key: 'position', value: 'sticky' },
    // visibility
    visible: { key: 'visibility', value: 'visible' },
    invisible: { key: 'visibility', value: 'hidden' },
    collapse: { key: 'visibility', value: 'collapse' },
    // isolation
    isolate: { key: 'isolation', value: 'isolate' },
    // text-transform
    uppercase: { key: 'textTransform', value: 'uppercase' },
    lowercase: { key: 'textTransform', value: 'lowercase' },
    capitalize: { key: 'textTransform', value: 'capitalize' },
    normalCase: { key: 'textTransform', value: 'none' },
    // font-style
    italic: { key: 'fontStyle', value: 'italic' },
    notItalic: { key: 'fontStyle', value: 'normal' },
    // text-decoration-line
    underline: { key: 'decoration', value: 'underline' },
    overline: { key: 'decoration', value: 'overline' },
    lineThrough: { key: 'decoration', value: 'line-through' },
    noUnderline: { key: 'decoration', value: 'none' },
    // font-smoothing
    antialiased: { key: 'fontSmoothing', value: 'grayscale' },
    subpixelAntialiased: { key: 'fontSmoothing', value: 'subpixel' },
    // font-variant-numeric: each two-keyword group became one key (0.18.0)
    liningNums: { key: 'numFigure', value: 'lining' },
    oldstyleNums: { key: 'numFigure', value: 'oldstyle' },
    proportionalNums: { key: 'numSpacing', value: 'proportional' },
    tabularNums: { key: 'numSpacing', value: 'tabular' },
    diagonalFractions: { key: 'numFraction', value: 'diagonal' },
    stackedFractions: { key: 'numFraction', value: 'stacked' },
});

/**
 * Keys that were canonical and got a new spelling (0.18.0 `num*` family).
 *
 * They reach the same removal paths as boolean sugar and alias names, but
 * they were never sugar or a CSS property name, so every message says they
 * were replaced. Generated into the engine's tables (`is_replaced_key`).
 * @internal Used by csszyx's own packages; not a stable API.
 */
export const REPLACED_KEYS: ReadonlySet<string> = new Set([
    'liningNums',
    'oldstyleNums',
    'proportionalNums',
    'tabularNums',
    'diagonalFractions',
    'stackedFractions',
    'ordinal',
    'slashedZero',
]);

// Alignment sz-keys take csszyx's short value form (start/end/between/around/
// evenly), NOT the CSS-spec longhand (flex-start/space-between/...). A longhand
// value produces a DEAD class — `justify-flex-start` / `content-space-between`
// have no Tailwind utility and render nothing — so warn (dev only) with the fix.
// `content` is intentionally excluded: it is the pseudo-element content property,
// which legitimately accepts arbitrary strings (use `alignContent` for alignment).
const ALIGNMENT_KEYS: ReadonlySet<string> = new Set([
    'justify',
    'items',
    'self',
    'alignContent',
    'placeItems',
    'placeContent',
    'justifyItems',
    'justifySelf',
]);

const ALIGNMENT_CSS_VALUE_HINT: Readonly<Record<string, string>> = {
    'flex-start': 'start',
    'flex-end': 'end',
    'space-between': 'between',
    'space-around': 'around',
    'space-evenly': 'evenly',
};

// Dev-only de-dup so a prop-API component rendering the same mistake every frame
// (via `_sz`) does not spam the console.
const warnedAlignmentValues = new Set<string>();

/**
 * Warn (dev only) when an alignment sz-key receives a CSS-spec longhand value
 * that lowers to a dead class. No-op in production (dead-code-eliminated). Unlike
 * the other dev warnings here, this is NOT gated on a non-browser env: the
 * alignment props are most often resolved at runtime via `_sz` in a prop-API
 * component, where `window` is defined — so it must fire in browser dev too.
 *
 * The caller checks that `rawKey` is an alignment key and `value` a string,
 * so the common case pays no `process.env` read.
 *
 * @param rawKey - The sz key being lowered.
 * @param written - Its value, as written.
 */
function warnAlignmentValue(rawKey: string, written: string): void {
    const hint =
        process.env.NODE_ENV !== 'production' ? own(ALIGNMENT_CSS_VALUE_HINT, written) : undefined;
    // Asked once there is something to say: a muted trial lowering counts it
    // as a warning held back. Not the Node gate, so it prints in the browser.
    if (process.env.NODE_ENV !== 'production' && hint !== undefined && !szWarningHeld()) {
        const value = written;
        const sig = `${rawKey}:${value}`;
        if (warnedAlignmentValues.has(sig)) return;
        warnedAlignmentValues.add(sig);
        szReport({
            diagnostic: CLOSED_ENUM_VALUE,
            args: { form: 'css-value', key: rawKey, value, suggestion: hint },
            at: szWarnLocation,
        });
    }
}

// ============================================================================
// BOOLEAN_TO_CLASS: Maps camelCase boolean props to their class names
// ============================================================================
/** @internal Used by csszyx's own packages; not a stable API. */
export const BOOLEAN_TO_CLASS: Readonly<Record<string, string>> = /* @__PURE__ */ Object.freeze({
    textEllipsis: 'text-ellipsis',
    textClip: 'text-clip',
    backdropBlur: 'backdrop-blur',
    backdropGrayscale: 'backdrop-grayscale',
    backdropInvert: 'backdrop-invert',
    backdropSepia: 'backdrop-sepia',
    srOnly: 'sr-only',
    notSrOnly: 'not-sr-only',
    divideXReverse: 'divide-x-reverse',
    divideYReverse: 'divide-y-reverse',
    spaceXReverse: 'space-x-reverse',
    spaceYReverse: 'space-y-reverse',
    // Font variant numeric
    numOrdinal: 'ordinal',
    numSlashedZero: 'slashed-zero',
    touchPinchZoom: 'touch-pinch-zoom',
    containLayout: 'contain-layout',
    containPaint: 'contain-paint',
    containStyle: 'contain-style',
    // Misc
    proseInvert: 'prose-invert',
});

// ============================================================================
// SNAP_DIRECT_MAP: Snap property direct mappings (no prefix-value pattern)
// ============================================================================
const SNAP_DIRECT_MAP: Record<string, Record<string, string>> = {
    snapAlign: {
        start: 'snap-start',
        end: 'snap-end',
        center: 'snap-center',
        none: 'snap-align-none',
    },
    snapStop: {
        normal: 'snap-normal',
        always: 'snap-always',
    },
    snapType: {
        none: 'snap-none',
        x: 'snap-x',
        y: 'snap-y',
        both: 'snap-both',
    },
    snapStrictness: {
        mandatory: 'snap-mandatory',
        proximity: 'snap-proximity',
    },
};

// ============================================================================
// NEGATIVE_ALLOWED: Prefixes that take a sign on some value
// ============================================================================
// Read by migrate (`-mt-4` → `{ mt: -4 }`) and the editor tooling, not by the
// lowering: that hoists every sign, and whether the project's Tailwind serves
// the negative is the build-time oracle's verdict (ADR 0012, 0022). `tracking` takes a sign on a theme token or
// an arbitrary value only (`-tracking-tight`) and `mask` on a linear angle
// (`-mask-linear-45`), so the table's number column leaves both out; a test in
// `@csszyx/tailwind-oracle` keeps the two consistent.
/** @internal Used by csszyx's own packages; not a stable API. */
export const NEGATIVE_ALLOWED: ReadonlySet<string> = new Set([
    'm',
    'mt',
    'mr',
    'mb',
    'ml',
    'mx',
    'my',
    'ms',
    'me',
    'mbs',
    'mbe',
    'top',
    'right',
    'bottom',
    'left',
    'inset',
    'inset-x',
    'inset-y',
    // `start`/`end`: the logical inline insets, the spelling every v4 serves.
    'start',
    'end',
    'inset-bs',
    'inset-be',
    'z',
    'order',
    'col',
    'col-start',
    'col-end',
    'row',
    'row-start',
    'row-end',
    'rotate',
    'rotate-x',
    'rotate-y',
    'rotate-z',
    'scale',
    'scale-x',
    'scale-y',
    'scale-z',
    'skew-x',
    'skew-y',
    'translate',
    'translate-x',
    'translate-y',
    'translate-z',
    'mask',
    'space-x',
    'space-y',
    'tracking',
    'indent',
    'scroll-m',
    'scroll-mx',
    'scroll-my',
    'scroll-mt',
    'scroll-mr',
    'scroll-mb',
    'scroll-ml',
    'scroll-ms',
    'scroll-me',
    'scroll-mbs',
    'scroll-mbe',
    'outline-offset',
    'underline-offset',
    'hue-rotate',
    'backdrop-hue-rotate',
]);

/**
 * Represents the result of a transformation.
 */
export interface TransformResult {
    className: string;
}

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

/**
 * Handles the important modifier (!)
 * @param value - the value to check for trailing !
 * @returns parsed value and whether it was marked important
 */
function handleImportant(value: string): { value: string; important: boolean } {
    if (typeof value === 'string' && value.endsWith('!')) {
        return { value: value.slice(0, -1), important: true };
    }
    return { value, important: false };
}

/** Named colors whose slash-opacity always works (alpha-capable by definition). */
const ALPHA_SAFE_NAMED_COLORS = new Set(['white', 'black', 'transparent', 'current', 'inherit']);

/** Spacing-scale values already nudged about dead quarter steps (once each). */
const _warnedSpacingSteps = new Set<string>();

/**
 * Whether a numeric value on a spacing key is off the quarter-step scale.
 * Checked at the call site, before {@link warnDeadSpacingStep}, so the
 * on-scale case pays no `process.env` read.
 * @param key - The sz property key.
 * @param value - The numeric value about to be emitted bare.
 * @returns True when the bare class would generate no CSS.
 */
function isDeadSpacingStep(key: string, value: number): boolean {
    return own(PROPERTY_CATEGORY_MAP, key) === PropertyCategory.SPACING && (value * 4) % 1 !== 0;
}

/**
 * Warns when a numeric spacing value is not a quarter step. Tailwind's bare
 * spacing syntax only accepts multiples of 0.25 — `p-1.4` generates no CSS —
 * and a unitless bracket is no escape here (`padding: 1.4` is invalid CSS),
 * so the only fix is a real step or a unit value.
 * @param key - The sz property key.
 * @param value - The numeric value about to be emitted bare.
 */
function warnDeadSpacingStep(key: string, value: number): void {
    if (process.env.NODE_ENV !== 'production' && szNodeWarningsUnmuted()) {
        const token = `${key}:${value}`;
        if (_warnedSpacingSteps.has(token)) return;
        _warnedSpacingSteps.add(token);
        szReport({
            diagnostic: OFF_SCALE_VALUE,
            args: { form: 'step', key, value: String(value) },
            at: szWarnLocation,
        });
    }
}

/**
 * Whether `value` is a fraction on a spacing key that has no fraction
 * utilities (`p: '1/2'`): it lowers bare, as a Tailwind author would write it,
 * and is reported. A zero denominator is no share of anything and keeps the
 * bracket. Mirrors `is_spacing_fraction` in `lower.rs`.
 *
 * @param rawKey - The sz key.
 * @param value - A bare fraction, `\d+/\d+`.
 * @returns Whether it is one.
 */
function isSpacingFraction(rawKey: string, value: string): boolean {
    return (
        !FRACTION_SUPPORTED_PROPS.has(rawKey) &&
        /[1-9]/.test(value.slice(value.indexOf('/') + 1)) &&
        own(PROPERTY_CATEGORY_MAP, rawKey) === PropertyCategory.SPACING
    );
}

/**
 * A bare fraction as the percent it is, to four places: `1/2` → `50`, `1/3` →
 * `33.3333`. Mirrors `fraction_percent` in `lower.rs`.
 *
 * @param value - A bare fraction with a non-zero denominator.
 * @returns The percent, as JavaScript prints it.
 */
function fractionPercent(value: string): string {
    const [numerator, denominator] = value.split('/').map(Number);
    return String(Math.round((numerator / denominator) * 100 * 1e4) / 1e4);
}

/**
 * Reports a fraction on a spacing key with no fraction utilities, once per key
 * and value: the class `p-1/2` produces no CSS, and the bracket csszyx used to
 * write, `p-[1/2]`, was `padding: 1/2`, which the browser drops.
 *
 * @param key - The sz key.
 * @param value - The fraction, as written.
 */
function warnSpacingFraction(key: string, value: string): void {
    if (process.env.NODE_ENV !== 'production' && szNodeWarningsUnmuted()) {
        const token = `${key}:${value}`;
        if (_warnedSpacingSteps.has(token)) return;
        _warnedSpacingSteps.add(token);
        szReport({
            diagnostic: OFF_SCALE_VALUE,
            args: { form: 'fraction', key, value, percent: fractionPercent(value) },
            at: szWarnLocation,
        });
    }
}

/**
 * A key's row in the generated capability table: `''` for a known key with no
 * column, `undefined` for a key `PROPERTY_MAP` does not know. The table is a
 * spelling convention, measured on the Tailwind this repo pins and gated across
 * Tailwind versions in this repo's CI; it never decides whether a class is
 * served (ADR 0012, 0022). Read by type, so
 * an inherited name (`constructor`) is no key.
 * @param rawKey - The sz key as written.
 * @returns The column letters Tailwind serves for the key.
 */
function capabilityRow(rawKey: string): string | undefined {
    if (typeof own(PROPERTY_MAP, rawKey) !== 'string') return undefined;
    return own(SZ_CAPABILITIES, rawKey) ?? '';
}

/** Per-side border keys: the sides Tailwind can size and colour one at a time. */
const BORDER_SIDE_KEYS: ReadonlySet<string> = new Set([
    'borderT',
    'borderR',
    'borderB',
    'borderL',
    'borderX',
    'borderY',
    'borderS',
    'borderE',
    'borderBs',
    'borderBe',
]);

/** The style keywords Tailwind spells at the root (`border-none`) and nowhere else. */
const BORDER_STYLE_VALUES: ReadonlySet<string> = new Set([
    'solid',
    'dashed',
    'dotted',
    'double',
    'hidden',
    'none',
]);

/** Side-key/style pairs already reported (once each). */
const _warnedBorderSideStyles = new Set<string>();

/**
 * Whether a value on a per-side border key names a style Tailwind cannot
 * spell per side.
 *
 * `borderB: 'none'` concatenates to `border-b-none`, which Tailwind serves no
 * rule for; the element keeps whatever border it had and nothing says so. The
 * native engine drops the class and reports it (`is_border_side_style_value`
 * in `lower.rs`); this is the same test for the TypeScript lowering, which
 * the runtime `_sz` path also runs through, so a page and a compiled prop
 * answer the same object the same way.
 *
 * @param key - The sz property key as written.
 * @param value - Its string value.
 * @returns True when the pair would emit a class nothing generates.
 */
function isBorderSideStyleValue(key: string, value: string): boolean {
    return BORDER_SIDE_KEYS.has(key) && BORDER_STYLE_VALUES.has(value);
}

/**
 * Report a dropped per-side border style, once per key/value pair.
 *
 * Same wording as the native engine's diagnostic, so the documentation
 * anchors one message for both lanes.
 *
 * @param key - The sz property key.
 * @param value - The style keyword that was dropped.
 */
function warnBorderSideStyle(key: string, value: string): void {
    if (process.env.NODE_ENV !== 'production' && szNodeWarningsUnmuted()) {
        const token = `${key}:${value}`;
        if (_warnedBorderSideStyles.has(token)) return;
        _warnedBorderSideStyles.add(token);
        szReport({
            diagnostic: PER_SIDE_BORDER_STYLE,
            args: { key, value },
            at: szWarnLocation,
        });
    }
}

/** Custom theme tokens already nudged about slash-opacity (once per token). */
const _warnedOpacityTokens = new Set<string>();

/**
 * The modifier `op` writes, or `undefined` when it is not an opacity.
 *
 * Tailwind reads a bracketed modifier as a fraction of one, so `/[33.3]` is
 * 3,330%: a quarter step is served bare on every Tailwind v4 (`/75.5`), and any
 * other number from 0 to 100 keeps its percent in the brackets, as a percent
 * string does (`'78%'`). A custom property is read as the opacity it holds. Mirrors `format_opacity_value`.
 *
 * @param op - The `op` value as written.
 * @returns The modifier, or `undefined`.
 */
function formatOpacity(op: unknown): string | undefined {
    if (typeof op === 'number' && op >= 0 && op <= 100) {
        return Number.isInteger(op * 4) ? String(op) : `[${plainDecimal(op)}%]`;
    }
    if (typeof op === 'string' && op.startsWith('--')) return `(${op})`;
    if (typeof op === 'string' && /^\d+(?:\.\d+)?%$/.test(op) && Number.parseFloat(op) <= 100) {
        return `[${op}]`;
    }
    return undefined;
}

/**
 * A number from 0 to 100 written without an exponent, as Rust writes it:
 * `1e-7` is `0.0000001`.
 *
 * @param value - The number.
 * @returns Its digits.
 */
function plainDecimal(value: number): string {
    const written = String(value);
    const exponent = written.indexOf('e-');
    if (exponent === -1) return written;
    const digits = written.slice(0, exponent).replace('.', '');
    return `0.${'0'.repeat(Number(written.slice(exponent + 2)) - 1)}${digits}`;
}

const _warnedOpacityValues = new Set<string>();

/**
 * `op` as the modifier it writes ({@link formatOpacity}), naming one that is
 * no opacity (nothing is written) and one between 0 and 1, which is written
 * as the percent it is and which 0.17 wrote as a fraction of 1.
 *
 * @param key - The key the colour is on, or the mask stop's member.
 * @param op - The `op` value as written.
 * @returns The modifier, or undefined when `op` is no opacity.
 */
function opacityModifier(key: string, op: unknown): string | undefined {
    // A string that spells a decimal is its number (ADR 0037 §1).
    const value = memberValue(op);
    const written = formatOpacity(value);
    if (written === undefined) warnOpacityValue(key, op);
    else if (typeof value === 'number' && value > 0 && value < 1) {
        warnOpacityValue(key, op, plainDecimal(Math.round(value * 100 * 1e9) / 1e9));
    }
    return written;
}

/**
 * Name an `op` that is no opacity (`range`), or one below 1 with the percent
 * to write (`fraction`).
 *
 * @param key - Colour property key.
 * @param op - The `op` value as written.
 * @param percent - `op` times 100, for the fraction form.
 */
function warnOpacityValue(key: string, op: unknown, percent?: string): void {
    const literal = typeof op === 'string' ? `'${op}'` : String(op);
    if (
        process.env.NODE_ENV !== 'production' &&
        szNodeWarningsUnmuted() &&
        !_warnedOpacityValues.has(`${key}:${literal}`)
    ) {
        _warnedOpacityValues.add(`${key}:${literal}`);
        szReport({
            diagnostic: OPACITY_VALUE,
            args:
                percent === undefined
                    ? { form: 'range', key, op: literal }
                    : { form: 'fraction', key, op: literal, percent },
            at: szWarnLocation,
        });
    }
}

/**
 * Checks if a key is an arbitrary variant (e.g., "[&>span]")
 * @param key - the key to check
 * @returns whether the key is an arbitrary variant
 */
function isArbitraryVariant(key: string): boolean {
    return key.startsWith('[') && key.endsWith(']');
}

/**
 * Normalizes arbitrary variant selectors (removes extra whitespace)
 * @param key - the arbitrary variant key to normalize
 * @returns normalized variant string with whitespace removed
 * @internal Used by csszyx's own packages; not a stable API.
 */
export function normalizeArbitraryVariant(key: string): string {
    // "[& > span]" → "[&>span]"
    return withoutWhiteSpace(key);
}

/**
 * Normalizes arbitrary values for Tailwind
 * @param value - the arbitrary value to normalize
 * @returns normalized value with spaces replaced by underscores
 * @internal Used by csszyx's own packages; not a stable API.
 */
export function normalizeArbitraryValue(value: string): string {
    // A value in the brackets csszyx writes itself never gets here: it is
    // read at its key (`bracketSpelling`).
    return normalizeDeclarationValue(value);
}

/**
 * A variable in the parentheses csszyx writes for it: `(--brand)`. A
 * function's own parentheses (`--spacing(4)`) and two variables are not one.
 */
const PAREN_VARIABLE = /^\(--[^()]*\)$/;

/** A type hint or a property before the value: `[length:13px]`, `[color:red]`. */
const BRACKET_TYPE_HINT = /^[a-z][a-z-]*:/;

/** A fraction of two integers, which is no CSS value on its own: `[1/2]`. */
const DIGIT_FRACTION = /^\d+\/\d+$/;

/** A lone variable with no fallback, spelled `--x` on the main lane. */
const LONE_VARIABLE = /^var\(\s*(--[\w-]+)\s*\)$/;

/** A bracket class with a modifier after it (`[#f00]/50`), written as given. */
const BRACKET_THEN_MODIFIER = /^\[[^[\]]+\]\/[^[\]/]+$/;

/**
 * A value as the main lane spells it: a lone `var(--x)` is `--x`, and a
 * trailing `!` stays. Mirrors `main_spelling`.
 *
 * @param value - The value without its brackets.
 * @returns The spelling to lower and to name.
 */
function mainSpelling(value: string): string {
    const bang = value.endsWith('!') ? '!' : '';
    const variable = LONE_VARIABLE.exec(bang ? value.slice(0, -1) : value);
    return variable ? `${variable[1]}${bang}` : value;
}

/**
 * Whether a class is an arbitrary one, a value in brackets or a variable in
 * parentheses, which is the class a bracketed spelling stands for.
 *
 * @param className - The class, without a variant prefix.
 * @returns True for `w-[10px]`, `bg-(image:--x)`; false for `p-4`.
 */
function isArbitraryClass(className: string): boolean {
    return /[[(]/.test(className);
}

/**
 * Whether the class a key writes for a value keeps the type hint its
 * bracketed spelling named, or needs none: `text-[13px]` for `length`, but
 * not `text-(length:--x)` for `color`. Mirrors `keeps_type_hint`.
 *
 * @param className - The class the key writes for the value without its hint.
 * @param hint - The hint, without its `:`.
 * @returns True when writing the value without its hint sets the same type.
 */
function keepsTypeHint(className: string, hint: string): boolean {
    const open = className.search(/[[(]/);
    if (open < 0) return false;
    const written = /^([a-z][a-z-]*):/.exec(className.slice(open + 1));
    return written === null || written[1] === hint;
}

/**
 * What a value in brackets is (ADR 0037 §2). `emit` is the class `key-[…]`
 * without its variant prefix, written when the key's own lowering of `inner`
 * writes a class that is not arbitrary. `form` is the `bracketed-value` form
 * of a value that writes nothing: `unwrap` for a shape the brackets cannot
 * carry, `escape` for brackets that do not wrap the value as one pair. `inner`
 * is what to write on the main lane, or the value without its outer pair on
 * `escape`; `hint` is the type hint `unwrap` took off it.
 */
type BracketSpelling =
    | { readonly emit: string; readonly inner: string }
    | {
          readonly form: 'unwrap' | 'escape';
          readonly inner: string;
          readonly hint?: string;
      };

/** A second spelling of an arbitrary class ({@link BracketSpelling}). */
type BracketEmit = Extract<BracketSpelling, { readonly emit: string }>;

/** A value in brackets that writes nothing ({@link BracketSpelling}). */
type BracketDrop = Exclude<BracketSpelling, BracketEmit>;

/**
 * Read a value in the brackets (or the parentheses of a variable) csszyx
 * writes itself, or `undefined` when the value has none at either end and is
 * lowered as written. A custom property's value is a declaration value, where
 * `[a]` is a grid line name, so it never is one. On a key whose CSS takes grid
 * line names, a value whose first bracket closes before its end
 * (`[a] 1fr [b]`) names lines and lowers. Mirrors `bracket_spelling`.
 *
 * @param key - The sz key.
 * @param value - The value as written.
 * @returns How the value is written, or `undefined`.
 */
function bracketSpelling(key: string, value: string): BracketSpelling | undefined {
    if (key.startsWith('--')) return undefined;
    const bang = value.endsWith('!') ? '!' : '';
    const body = bang ? value.slice(0, -1) : value;
    const grid = GRID_LINE_NAME_KEYS.has(key) && /[[\]]/.test(body);
    // A sign is no part of a grid template, whatever its brackets.
    const pair = grid && !body.startsWith('-') ? outerBracketPair(body) : undefined;
    if (pair === false) return undefined;
    if (PAREN_VARIABLE.test(body)) return { form: 'unwrap', inner: `${body.slice(1, -1)}${bang}` };
    const lead = body.startsWith('-[') || body.startsWith('![') ? body[0] : '';
    return wrappedSpelling(key, value, body.slice(lead.length), lead, bang, grid, pair);
}

/**
 * Read what follows a sign or a `!` ({@link bracketSpelling}): the value
 * written as given when its brackets are no pair around it, a shape that
 * does not pair, or the value inside one pair.
 *
 * @param key - The sz key.
 * @param value - The value as written.
 * @param rest - What follows the sign or `!`.
 * @param lead - The sign or `!` before the brackets, or nothing.
 * @param bang - The `!` after the value, or nothing.
 * @param grid - Whether the key takes grid line names and the value has brackets.
 * @param pair - Whether one pair wraps the whole grid template, if they balance.
 * @returns How the value is written, or `undefined`.
 */
function wrappedSpelling(
    key: string,
    value: string,
    rest: string,
    lead: string,
    bang: string,
    grid: boolean,
    pair: boolean | undefined,
): BracketSpelling | undefined {
    const opens = rest.startsWith('[');
    const closes = rest.endsWith(']');
    if (!lead && BRACKET_THEN_MODIFIER.test(rest)) return undefined;
    // Balanced line names that do not wrap the template (`[a] 1fr`).
    if (pair === true && !(opens && closes)) return undefined;
    // A bracket at the end with none before it closes nothing (`10px]`).
    if (!opens && !(closes && !rest.includes('['))) {
        return grid ? { form: 'escape', inner: value } : undefined;
    }
    if (!opens || !closes || rest.length < 3) return { form: 'escape', inner: value };
    const inner = peelGridPairs(rest.slice(1, -1), pair);
    const unpaired = grid ? pair === undefined : /[[\]]/.test(inner);
    return innerSpelling(key, inner, lead, bang, unpaired);
}

/**
 * Take every pair around a whole grid template off at once, so one lowering
 * of the template stands for the value however deep it is wrapped; a pair
 * with no bracket inside is a line name (`[a]`) and stays. Mirrors the loop
 * in `bracket_spelling`.
 *
 * @param inner - The value without its outer pair.
 * @param pair - Whether that pair wrapped a grid template.
 * @returns The template.
 */
function peelGridPairs(inner: string, pair: boolean | undefined): string {
    let template = inner;
    while (
        pair &&
        template.startsWith('[') &&
        template.endsWith(']') &&
        template.slice(1, -1).includes('[') &&
        outerBracketPair(template) === true
    ) {
        template = template.slice(1, -1);
    }
    return template;
}

/**
 * Read the value inside one pair of brackets ({@link bracketSpelling}): a
 * shape the brackets cannot carry, a type hint, or a second spelling of the
 * key's arbitrary class.
 *
 * @param key - The sz key.
 * @param inner - The value inside the pair.
 * @param lead - The sign or `!` before the brackets, or nothing.
 * @param bang - The `!` after the value, or nothing.
 * @param unpaired - Whether brackets inside do not pair: on a grid key, a
 *   template whose brackets do not balance; elsewhere, any bracket inside.
 * @returns How the value is written.
 */
function innerSpelling(
    key: string,
    inner: string,
    lead: string,
    bang: string,
    unpaired: boolean,
): BracketSpelling {
    const written = `${lead === '-' ? '-' : ''}${inner}${lead === '!' ? '!' : bang}`;
    if (unpaired) return { form: 'escape', inner: written };
    if (lead || inner.startsWith('--') || DIGIT_FRACTION.test(inner)) {
        return { form: 'unwrap', inner: written };
    }
    if (BRACKET_TYPE_HINT.test(inner)) {
        const colon = inner.indexOf(':');
        const hinted = mainSpelling(`${inner.slice(colon + 1)}${bang}`);
        return { form: 'unwrap', inner: hinted, hint: inner.slice(0, colon) };
    }
    const utility = arbitraryUtility(key);
    return utility === undefined
        ? { form: 'unwrap', inner: written }
        : {
              emit: `${utility}-[${normalizeArbitraryValue(inner)}]${bang}`,
              inner: mainSpelling(written),
          };
}

/**
 * The utility a key writes an arbitrary value with, or `undefined` for a key
 * that has none: an alias or a removed key, which emits nothing, a key that
 * takes only a boolean, and a key whose CSS closes its value set. Mirrors
 * `arbitrary_utility`.
 *
 * @param key - The sz key.
 * @returns The utility, or `undefined`.
 */
function arbitraryUtility(key: string): string | undefined {
    if (ALIAS_OR_REMOVED_KEYS.has(key) || FLAG_ONLY_KEYS.has(key) || CLOSED_ENUM_LOOKUP.has(key)) {
        return undefined;
    }
    return own(PROPERTY_MAP, key);
}

/**
 * Keys whose CSS property takes grid line names in its value
 * (`grid-template-columns`, `grid-template-rows`). The engine's
 * `takes_grid_line_names` is generated from this set (`gen:rust-tables`).
 */
const GRID_LINE_NAME_KEYS: ReadonlySet<string> = new Set([
    'gridCols',
    'gridRows',
    'gridTemplateColumns',
    'gridTemplateRows',
]);

/**
 * Track keywords a grid template spells bare between `_`. The engine's
 * `is_grid_track_keyword` is generated from this set (`gen:rust-tables`), and
 * the parity test walks it on every lane.
 */
export const GRID_TRACK_KEYWORDS: ReadonlySet<string> = new Set([
    'auto',
    'min-content',
    'max-content',
    'none',
    'subgrid',
    'masonry',
]);

/**
 * Whether a grid template value needs the arbitrary form: it names a grid
 * line (`[a]_1fr`), or it spells a space `_` between tracks (`1fr_2fr`,
 * `auto_1fr`). A name that only holds `_` (`main_layout`) is a theme value
 * Tailwind serves bare, so a `_` brackets only beside a track. Mirrors
 * `is_grid_track_list`.
 *
 * @param value - The value as written.
 * @returns True when the value is bracketed.
 */
function isGridTrackList(value: string): boolean {
    return (
        value.includes('[') ||
        (value.includes('_') &&
            value
                .split('_')
                .some(
                    segment =>
                        /^[\d.]/.test(segment) ||
                        /[(%]/.test(segment) ||
                        GRID_TRACK_KEYWORDS.has(segment),
                ))
    );
}

/**
 * Whether the first `[` of a value closes at its last `]`, so the two are one
 * pair around the whole value: `true` for `[[a]_1fr]`, `false` for
 * `[a]_1fr_[b]`, and `undefined` when the brackets do not balance (`[[a]`),
 * which no grid template or gradient direction is. Mirrors `outer_bracket_pair`.
 *
 * @param value - The value as written.
 * @returns Whether the outer pair wraps the whole value, if the brackets balance.
 */
function outerBracketPair(value: string): boolean | undefined {
    const last = value.lastIndexOf(']');
    let depth = 0;
    let firstCloses: boolean | undefined;
    for (let at = 0; at < value.length; at++) {
        if (value[at] === '[') depth++;
        else if (value[at] === ']') {
            depth--;
            if (depth < 0) return undefined;
            if (depth === 0 && firstCloses === undefined) firstCloses = at === last;
        }
    }
    return depth === 0 ? firstCloses : undefined;
}

/**
 * Lower a value in the brackets csszyx writes itself ({@link bracketSpelling})
 * as its key lowers the value without them (ADR 0037 §2). When that writes an
 * arbitrary class, it is the class, and when it writes nothing, nothing is
 * written; either way what that lowering reports is the report, and only a
 * value it says nothing about is named, `redundant-bracket` or
 * `bracketed-value`. When it writes a bare class (`p: 4` → `p-4`), the
 * brackets are the only spelling of `key-[…]`, which is written unnamed.
 * Mirrors `lower_bracketed_value` and `collect_bracketed_values`.
 *
 * @param key - The sz key.
 * @param value - The value as written.
 * @param szProp - The object it sits in.
 * @param prefix - The variant prefix in effect.
 * @param classes - Where the class goes.
 * @returns True when the value was one and was lowered here.
 */
function collectBracketedValue(
    key: string,
    value: SzValue,
    szProp: SzObject,
    prefix: string,
    classes: string[],
): boolean {
    if (typeof value !== 'string') return false;
    const spelling = bracketSpelling(key, value);
    if (spelling === undefined) return false;
    const lowerInner = (): string[] => {
        const lowered: string[] = [];
        collectTransformProperty(key, spelling.inner, '', szProp, lowered);
        return lowered;
    };
    if ('emit' in spelling) writeBracketedClass(key, value, spelling, lowerInner, prefix, classes);
    else nameDroppedBracket(key, value, spelling, lowerInner);
    return true;
}

/**
 * Write the class of a second spelling of an arbitrary class, and say what
 * its value without brackets says, or name it `redundant-bracket`.
 *
 * @param key - The sz key.
 * @param value - The value as written.
 * @param spelling - The class `key-[…]` and the value without brackets.
 * @param lowerInner - Lowers the value without brackets on the same key.
 * @param prefix - The variant prefix in effect.
 * @param classes - Where the class goes.
 */
function writeBracketedClass(
    key: string,
    value: string,
    spelling: BracketEmit,
    lowerInner: () => string[],
    prefix: string,
    classes: string[],
): void {
    const { result: plain, held } = withSzWarningsMuted(lowerInner);
    const [own] = plain;
    if (plain.length > 1 || (own !== undefined && !isArbitraryClass(own))) {
        classes.push(`${prefix}${spelling.emit}`);
        return;
    }
    if (own !== undefined) classes.push(`${prefix}${own}`);
    const token = `${key}:${value}`;
    // A trial that reaches a bracketed value again (`gridCols: '[[a]]'`)
    // asks no gate for it: its record restates the value being tried.
    if (
        process.env.NODE_ENV !== 'production' &&
        !szWarningsMuted() &&
        szNodeWarningsUnmuted() &&
        !_warnedBracketedValues.has(token)
    ) {
        _warnedBracketedValues.add(token);
        // The findings of the value without brackets are the report, as its
        // own lowering prints them. A class with none is named; a value that
        // writes nothing says what its value without brackets says.
        if (held > 0 || own === undefined) lowerInner();
        else {
            const args = { key, value, inner: spelling.inner };
            szReport({ diagnostic: REDUNDANT_BRACKET, args, at: szWarnLocation });
        }
    } else if (own === undefined) {
        // Missing output is said in every mode, as its own lowering says it.
        lowerInner();
    }
}

/**
 * Name a value in brackets that writes nothing, `bracketed-value`: with the
 * form its shape takes, and `type-hint` for a hint the key's own lowering of
 * the value without it does not keep.
 *
 * @param key - The sz key.
 * @param value - The value as written.
 * @param spelling - Its form, the value to name, and a hint taken off it.
 * @param lowerInner - Lowers the value without brackets on the same key.
 */
function nameDroppedBracket(
    key: string,
    value: string,
    spelling: BracketDrop,
    lowerInner: () => string[],
): void {
    const token = `${key}:${value}`;
    if (
        process.env.NODE_ENV !== 'production' &&
        !szWarningsMuted() &&
        szNodeWarningsUnmuted() &&
        !_warnedBracketedValues.has(token)
    ) {
        _warnedBracketedValues.add(token);
        let { form }: { form: 'unwrap' | 'escape' | 'type-hint' } = spelling;
        if (spelling.hint !== undefined) {
            const [own, ...more] = withSzWarningsMuted(lowerInner).result;
            if (own === undefined || more.length > 0 || !keepsTypeHint(own, spelling.hint)) {
                form = 'type-hint';
            }
        }
        const args = { form, key, value, inner: spelling.inner };
        szReport({ diagnostic: BRACKETED_VALUE, args, at: szWarnLocation });
    }
}

const _warnedBracketedValues = new Set<string>();

/**
 * Normalizes a declaration value — the right-hand side of `[prop:value]`.
 *
 * Only the space is rewritten, because a class cannot carry one. The outer
 * brackets a utility value sheds are kept: nobody pre-wraps a declaration
 * value, and `[a] 1fr [b]` is a grid line name Tailwind reads as written.
 * @param value - the declaration value as authored
 * @returns the value with whitespace runs replaced by underscores
 */
function normalizeDeclarationValue(value: string): string {
    return oneClass(value);
}

// Properties that support native fraction values (e.g. w-1/2) without brackets
const FRACTION_SUPPORTED_PROPS = new Set([
    // Sizing (both rawKey and resolved key forms)
    'w',
    'width',
    'min-w',
    'minW',
    'minWidth',
    'max-w',
    'maxW',
    'maxWidth',
    'h',
    'height',
    'min-h',
    'minH',
    'minHeight',
    'max-h',
    'maxH',
    'maxHeight',
    'size',
    // Logical sizing
    'blockSize',
    'minBlockSize',
    'maxBlockSize',
    'inlineSize',
    'minInlineSize',
    'maxInlineSize',
    // Flex
    'basis',
    'flexBasis',
    'flex',
    // Inset
    'inset',
    'inset-x',
    'insetX',
    'inset-y',
    'insetY',
    'top',
    'right',
    'bottom',
    'left',
    'start',
    'end',
    'insetS',
    'insetE',
    'insetBs',
    'insetBe',
    // Translate
    'translate',
    'translate-x',
    'translateX',
    'translate-y',
    'translateY',
    // Aspect
    'aspect',
]);

/**
 * Returns whether a value is a numeric arbitrary value with a supported unit.
 *
 * @param value Candidate property value.
 * @returns Whether the value needs Tailwind arbitrary-value brackets.
 */
function isArbitraryLength(value: string): boolean {
    const match = /^(-?(?:\d+(?:\.\d+)?|\.\d+))([a-z%]+)?$/i.exec(value);
    if (!match) return false;
    const leadingDecimal = match[1].replace(/^-/, '').startsWith('.');
    const unit = match[2];
    if (!unit) return leadingDecimal;
    return ARBITRARY_LENGTH_UNITS.has(unit);
}

/**
 * Checks if a value needs arbitrary brackets
 * @param value - the CSS value to check
 * @returns whether the value requires wrapping in brackets
 */
function needsArbitraryBrackets(value: string): boolean {
    return (
        isArbitraryLength(value) ||
        value.startsWith('#') || // Hex colors
        containsCssFunctionCall(value) ||
        value.includes(' ') // Values with spaces need brackets
    );
}

/**
 * Whether a value contains a CSS function call, which cannot appear bare in a
 * class name.
 *
 * This replaces a hand-kept list of function names, which had done what such
 * lists do: the native engine carried `oklch()`, `lab()`, `lch()` and `hwb()`
 * that this one did not, and `env()` was in neither, so
 * `pt: 'env(safe-area-inset-top)'` compiled to a class Tailwind does not
 * serve while `pt: 'calc(…)'` compiled correctly. A `(` preceded by an
 * identifier that starts with a letter is a function call, whatever its name.
 *
 * Three shapes must stay bare. The build-time call `--spacing(4)` has a `--`
 * name head. The CSS-variable shorthand `(--x)` has no name at all. And a
 * utility value ending in that shorthand — `thumb-(--c)`, `size-(--s)` — puts
 * a dash immediately before the paren and `--` immediately after it, which no
 * function call ever does: `var(--x)` has a name character there.
 *
 * A single leading dash is a negative value rather than a build-time call, so
 * `-linear-gradient(…)` is still a function.
 *
 * The scan is linear and allocation-free. Identifier runs walked backwards
 * from two different `(` cannot overlap — a `(` is not an identifier
 * character, so each walk stops at or after the previous one.
 *
 * @param value - Candidate sz string value, outer brackets already stripped.
 * @returns Whether a CSS function call appears anywhere in the value.
 */
function containsCssFunctionCall(value: string): boolean {
    for (let at = value.indexOf('('); at > 0; at = value.indexOf('(', at + 1)) {
        if (value.codePointAt(at - 1) === 45 && value.startsWith('--', at + 1)) {
            continue;
        }
        let start = at;
        // `start > 0` is what puts the index in range, so the read has no absent
        // case: asserted rather than given a fallback arm no input can reach.
        while (start > 0 && isCssNameCode(value.codePointAt(start - 1) as number)) {
            start -= 1;
        }
        if (start < at && !value.startsWith('--', start)) {
            return true;
        }
    }
    return false;
}

/**
 * Returns whether a character can occur in the ASCII identifier used by
 * Tailwind build-time functions such as `--spacing(4)`.
 *
 * @param code - Unicode code point to classify
 * @returns Whether the code point is an ASCII identifier character
 */
function isCssNameCode(code: number): boolean {
    return (
        (code >= 48 && code <= 57) ||
        (code >= 65 && code <= 90) ||
        code === 95 ||
        (code >= 97 && code <= 122) ||
        code === 45
    );
}

/**
 * @param code - Unicode code point to classify
 * @returns Whether the code point can start an ASCII Tailwind function name
 */
function isCssNameStartCode(code: number): boolean {
    return (code >= 65 && code <= 90) || code === 95 || (code >= 97 && code <= 122);
}

/**
 * Distinguishes Tailwind build-time function calls (`--spacing(4)`) from CSS
 * custom-property names (`--spacing`). The scanner is deliberately linear and
 * allocation-free so malformed or adversarial arbitrary values cannot trigger
 * regex backtracking or input-proportional temporary allocations.
 *
 * @param value - Candidate sz string value
 * @returns Whether the complete value is one balanced build-time function call
 */
function isTailwindBuildFunction(value: string): boolean {
    const length = value.length;
    if (length < 5 || value.codePointAt(0) !== 45 || value.codePointAt(1) !== 45) {
        return false;
    }

    // In range: the length check above admits five characters or more.
    if (!isCssNameStartCode(value.codePointAt(2) as number)) return false;

    let index = 3;
    while (index < length && isCssNameCode(value.codePointAt(index) as number)) {
        index += 1;
    }
    if (index === 2 || index >= length || value.codePointAt(index) !== 40) {
        return false;
    }

    return scanTailwindFunctionBody(value, index);
}

/**
 * Scan a Tailwind build-function body from its opening parenthesis.
 * @param value - Complete candidate value.
 * @param start - Opening-parenthesis offset.
 * @returns Whether the parentheses and quotes close at the end of the value.
 */
function scanTailwindFunctionBody(value: string, start: number): boolean {
    const state = { depth: 0, quote: 0, escaped: false };
    for (let index = start; index < value.length; index++) {
        const code = value.codePointAt(index) as number;
        if (consumeTailwindQuotedCode(code, state)) continue;
        if (code === 40) state.depth += 1;
        if (code === 41) {
            state.depth -= 1;
            if (state.depth === 0) return index === value.length - 1;
        }
    }
    return false;
}

/** Mutable quote state for the build-function scanner. */
interface TailwindFunctionScanState {
    depth: number;
    quote: number;
    escaped: boolean;
}

/**
 * Consume escape and quote codes before parenthesis handling.
 * @param code - Current character code.
 * @param state - Mutable scanner state.
 * @returns Whether parenthesis handling should skip this code.
 */
function consumeTailwindQuotedCode(code: number, state: TailwindFunctionScanState): boolean {
    if (state.escaped) {
        state.escaped = false;
        return true;
    }
    if (code === 92) {
        state.escaped = true;
        return true;
    }
    if (state.quote !== 0) {
        if (code === state.quote) state.quote = 0;
        return true;
    }
    if (code === 34 || code === 39) {
        state.quote = code;
        return true;
    }
    return false;
}

// Tailwind v4: <number> values are fully dynamic (no static limits)
// z-index, font-weight, order, grid-span, grid-start/end, line-clamp all accept ANY integer
const LIST_STYLE_STANDARD = new Set(['none', 'disc', 'decimal']);
// Tailwind v4: gradient positions are fully dynamic for integer %, no static scale needed
const FONT_STRETCH_KEYWORDS = new Set([
    'ultra-condensed',
    'extra-condensed',
    'condensed',
    'semi-condensed',
    'normal',
    'semi-expanded',
    'expanded',
    'extra-expanded',
    'ultra-expanded',
]);

// Known Tailwind utility properties - these should use standard utility syntax
/*
// const KNOWN_UTILITY_PROPS = new Set([
    // All keys from PROPERTY_MAP values
    'bg', 'rounded', 'border', 'divide', 'outline', 'ring', 'ring-offset',
    'p', 'pt', 'pr', 'pb', 'pl', 'px', 'py', 'ps', 'pe',
    'm', 'mt', 'mr', 'mb', 'ml', 'mx', 'my', 'ms', 'me',
    'space-x', 'space-y', 'w', 'min-w', 'max-w', 'h', 'min-h', 'max-h', 'size',
    'aspect', 'columns', 'break-after', 'break-before', 'break-inside',
    'box-decoration', 'box', 'float', 'clear', 'isolation', 'object',
    'overflow', 'overflow-x', 'overflow-y', 'overscroll', 'overscroll-x', 'overscroll-y',
    'z', 'position', 'display', 'visibility', 'inset', 'inset-x', 'inset-y',
    'top', 'right', 'bottom', 'left', 'start', 'end',
    'text', 'font', 'decoration', 'underline-offset', 'indent', 'align', 'whitespace',
    'break', 'hyphens', 'content', 'leading', 'tracking', 'list', 'list-image',
    'basis', 'flex', 'grow', 'shrink', 'order', 'items', 'content', 'self',
    'justify', 'justify-items', 'justify-self', 'place-content', 'place-items', 'place-self',
    'gap', 'gap-x', 'gap-y', 'grid-cols', 'grid-rows', 'col', 'col-span', 'col-start', 'col-end',
    'row', 'row-span', 'row-start', 'row-end', 'grid-flow', 'auto-cols', 'auto-rows',
    'shadow', 'opacity', 'mix-blend', 'bg-blend',
    'blur', 'brightness', 'contrast', 'drop-shadow', 'grayscale', 'hue-rotate', 'invert', 'saturate', 'sepia',
    'backdrop-blur', 'backdrop-brightness', 'backdrop-contrast', 'backdrop-grayscale',
    'backdrop-hue-rotate', 'backdrop-invert', 'backdrop-opacity', 'backdrop-saturate', 'backdrop-sepia',
    'scale', 'scale-x', 'scale-y', 'rotate', 'translate-x', 'translate-y', 'skew-x', 'skew-y', 'origin',
    'transition', 'duration', 'ease', 'delay', 'animate',
    'cursor', 'caret', 'pointer-events', 'resize', 'scroll', 'scroll-m', 'scroll-mt', 'scroll-mr',
    'scroll-mb', 'scroll-ml', 'scroll-ms', 'scroll-me', 'scroll-mx', 'scroll-my',
    'scroll-p', 'scroll-pt', 'scroll-pr', 'scroll-pb', 'scroll-pl', 'scroll-ps', 'scroll-pe',
    'scroll-px', 'scroll-py', 'snap', 'touch', 'select', 'will-change', 'appearance', 'accent',
    'fill', 'stroke', 'border-spacing', 'table', 'caption',
    // Additional common utilities
    'bg-linear-to', 'from', 'via', 'to', 'rounded-t', 'rounded-r', 'rounded-b', 'rounded-l',
    'rounded-tl', 'rounded-tr', 'rounded-bl', 'rounded-br', 'rounded-s', 'rounded-e',
    'rounded-ss', 'rounded-se', 'rounded-es', 'rounded-ee',
    'border-t', 'border-r', 'border-b', 'border-l', 'border-x', 'border-y', 'border-s', 'border-e',
    // Masks
    'mask', 'mask-image', 'mask-size', 'mask-position', 'mask-repeat',
    // Accessibility
    'forced-color-adjust',
    // Transforms
    'perspective', 'perspective-origin', 'transform', 'transform-style', 'backface',
    // Gradients
    'gradient',
]);
*/

/**
 * Converts a camelCase CSS property name to kebab-case.
 * CSS custom properties (--*) are returned unchanged.
 * @param prop - camelCase property name (e.g. "writingMode", "touchAction")
 * @returns kebab-case string (e.g. "writing-mode", "touch-action")
 */
function camelToKebab(prop: string): string {
    if (prop.startsWith('--')) {
        return prop;
    }
    return prop.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
}

/**
 * Gets the variant prefix from a camelCase key
 * @param key - the camelCase variant key
 * @returns the mapped or kebab-cased variant prefix
 * @internal Used by csszyx's own packages; not a stable API.
 */
export function getVariantPrefix(key: string): string {
    let prefix = variantPrefixes.get(key);
    if (prefix === undefined) {
        // VARIANT_MAP first, then camelCase to kebab-case. ASCII letters only,
        // as the engine's `kebab_case`: `toLowerCase` folds `\u212A` (Kelvin)
        // to `k`, which the engine keeps.
        prefix =
            own(VARIANT_MAP, key) ||
            key.replace(/([a-z0-9])([A-Z])/g, '$1-$2').replace(/[A-Z]/g, asciiLower);
        // Keys are author text, so the memo is bounded: a project names a few
        // dozen variants, and one that names more pays the regex again.
        if (variantPrefixes.size >= VARIANT_PREFIX_MEMO_LIMIT) variantPrefixes.clear();
        variantPrefixes.set(key, prefix);
    }
    return prefix;
}

/**
 * One ASCII capital in lower case.
 * @param letter - `A` to `Z`.
 * @returns The letter in lower case.
 */
function asciiLower(letter: string): string {
    return letter.toLowerCase();
}

/** Variant keys already resolved by {@link getVariantPrefix}. */
const variantPrefixes = new Map<string, string>();

/** The most keys {@link variantPrefixes} holds before it starts over. */
const VARIANT_PREFIX_MEMO_LIMIT = 512;

/**
 * Handles group/peer variants with special syntax
 * { group: { hover: { ... }}} → group-hover:
 * { group: { name: { hover: { ... }}}} → group-hover/name:
 * { group: { has: { a: { ... }}}} → group-has-[a]:
 * @param type - either 'group' or 'peer'
 * @param nestedObj - the nested sz object with variant definitions
 * @param prefix - the current class name prefix
 * @returns array of generated class names
 */
function handleGroupPeer(type: 'group' | 'peer', nestedObj: SzObject, prefix: string): string[] {
    const classes: string[] = [];
    for (const [nestedKey, nestedValue] of Object.entries(nestedObj)) {
        collectGroupPeerEntry(type, nestedKey, nestedValue, prefix, classes);
    }
    return classes;
}

/* eslint-disable jsdoc/require-param, jsdoc/require-returns -- Internal variant stages share the handleGroupPeer contract. */

/** Collects one direct or named group/peer entry. */
function collectGroupPeerEntry(
    type: 'group' | 'peer',
    key: string,
    value: SzValue,
    prefix: string,
    classes: string[],
): void {
    if (isInactiveVariantValue(value)) return;
    if (key === 'has' && typeof value === 'object') {
        collectGroupPeerAttributes(type, 'has', value as SzObject, prefix, '', classes);
    } else if (key === 'data' && typeof value === 'object') {
        collectGroupPeerAttributes(type, 'data', value as SzObject, prefix, '', classes);
    } else if (key === 'aria' && typeof value === 'object') {
        collectGroupPeerAttributes(type, 'aria', value as SzObject, prefix, '', classes);
    } else if (isArbitraryGroupPeerKey(key)) {
        appendVariantClasses(value, `${prefix}${type}-[${key}]:`, classes);
    } else if (isKnownVariantKey(key)) {
        appendVariantClasses(value, `${prefix}${type}-${getVariantPrefix(key)}:`, classes);
    } else if (typeof value === 'object') {
        collectNamedGroupPeer(type, key, value as SzObject, prefix, classes);
    }
}

/** Collects has/data/aria attribute variants with an optional group name. */
function collectGroupPeerAttributes(
    type: 'group' | 'peer',
    kind: 'has' | 'data' | 'aria',
    values: SzObject,
    prefix: string,
    name: string,
    classes: string[],
): void {
    for (const [attribute, value] of Object.entries(values)) {
        if (isInactiveVariantValue(value)) continue;
        if (kind === 'has') reportHasArgument(type, attribute, value);
        const segment = groupPeerAttributeSegment(kind, attribute);
        const suffix = name ? `/${name}` : '';
        appendVariantClasses(value, `${prefix}${type}-${segment}${suffix}:`, classes);
    }
}

/** Builds the Tailwind segment for a group/peer attribute variant. */
function groupPeerAttributeSegment(kind: 'has' | 'data' | 'aria', attribute: string): string {
    if (kind === 'has') {
        const compound = hasCompoundName(attribute);
        return compound === null ? `has-[${attribute}]` : `has-${compound}`;
    }
    if (kind === 'data') return `data-[${attribute}]`;
    return ARIA_STATES.has(attribute) ? `aria-${attribute}` : `aria-[${attribute}]`;
}

/** Collects states nested under a named group or peer. */
function collectNamedGroupPeer(
    type: 'group' | 'peer',
    name: string,
    states: SzObject,
    prefix: string,
    classes: string[],
): void {
    for (const [state, value] of Object.entries(states)) {
        if (isInactiveVariantValue(value)) continue;
        if (
            (state === 'has' || state === 'data' || state === 'aria') &&
            typeof value === 'object'
        ) {
            collectGroupPeerAttributes(type, state, value as SzObject, prefix, name, classes);
        } else {
            appendVariantClasses(
                value,
                `${prefix}${type}-${getVariantPrefix(state)}/${name}:`,
                classes,
            );
        }
    }
}

/** Appends transformed classes for one variant value. */
function appendVariantClasses(value: SzValue, prefix: string, classes: string[]): void {
    classes.push(...nestedClasses(value as SzObject, prefix));
}

/** Returns whether a variant value is intentionally absent. */
function isInactiveVariantValue(value: SzValue): boolean {
    return value === null || value === undefined || value === false;
}

/** Returns whether a group/peer key uses arbitrary selector syntax. */
function isArbitraryGroupPeerKey(key: string): boolean {
    return key.startsWith('.') || key.startsWith('#') || key.startsWith('[') || key.startsWith(':');
}

/**
 * Resolves a key to the variant prefix a STRING value chains onto with `:`.
 *
 * A string value under a variant key is a ready-made utility to prefix
 * (`{ hover: 'translate-x-full' }` → `hover:translate-x-full`) — the contract
 * users infer from the known-variant form. This predicate is the single
 * decision point for which keys get that treatment; anything it rejects falls
 * through to property handling. It deliberately mirrors what the OBJECT-value
 * path accepts, so the two value forms cannot disagree about whether a key is
 * a variant (field-reported: `data-[ending-style]` joined with `-` for a
 * string but `:` for an object, emitting dead classes only for strings).
 *
 * Kept a positive list rather than "anything unknown": a typo'd property key
 * with a string value must keep reaching the unknown-property warning instead
 * of silently minting a variant.
 *
 * The Rust engine reimplements this in `lower.rs` (`variant_string_prefix`);
 * the two must stay in lockstep — parity-tested per shape.
 *
 * @param key - the sz key holding a string value.
 * @returns the variant prefix to place before `:`, or null when the key is
 * not a variant.
 * @internal Used by csszyx's own packages; not a stable API.
 */
export function variantStringPrefix(key: string): string | null {
    if (KNOWN_VARIANTS.has(key)) return getVariantPrefix(key);
    if (isArbitraryVariant(key)) return normalizeArbitraryVariant(key);
    return bracketVariantPrefix(key) ?? compoundVariantPrefix(key);
}

/** Resolve named arbitrary variants such as data-[open] and min-[40rem]. */
function bracketVariantPrefix(key: string): string | null {
    const bracketAt = key.indexOf('-[');
    if (bracketAt <= 0 || !key.endsWith(']')) return null;
    const stem = key.slice(0, bracketAt);
    return isBracketVariantStem(stem) ? key : null;
}

/** Whether a stem may own an arbitrary bracket payload. */
function isBracketVariantStem(stem: string): boolean {
    return (
        SPECIAL_VARIANTS.has(stem) || KNOWN_VARIANTS.has(stem) || stem === 'min' || stem === 'max'
    );
}

/** Resolve compound scope, aria, and bare data variants. */
function compoundVariantPrefix(key: string): string | null {
    const dashAt = key.indexOf('-');
    if (dashAt <= 0) return null;
    const stem = key.slice(0, dashAt);
    const rest = key.slice(dashAt + 1);
    return isCompoundVariant(stem, rest) ? key : null;
}

/** Whether a stem/state pair forms a supported compound variant. */
function isCompoundVariant(stem: string, rest: string): boolean {
    const scoped = stem === 'group' || stem === 'peer' || stem === 'not';
    if (scoped) return KNOWN_VARIANTS.has(rest);
    if (stem === 'aria') return ARIA_STATES.has(rest);
    return stem === 'data' && rest.length > 0;
}

/** Returns whether a key names a supported variant. */
function isKnownVariantKey(key: string): boolean {
    return KNOWN_VARIANTS.has(key) || KNOWN_VARIANTS.has(getVariantPrefix(key));
}

/* eslint-enable jsdoc/require-param, jsdoc/require-returns */

/**
 * Handles the has variant: a variant Tailwind can test inside `:has()` writes
 * its compound, anything else a selector.
 * { has: { checked: { bg: "blue" }}} → has-checked:bg-blue
 * { has: { img: { bg: "blue" }}} → has-[img]:bg-blue
 * { has: { ':checked': { bg: "blue" }}} → has-[:checked]:bg-blue
 * Any other known variant keeps `has-[:<key>]` and is reported.
 * @param hasObj - the has variant object with selector-value pairs
 * @param prefix - the current class name prefix
 * @returns array of generated class names
 */
function handleHas(hasObj: SzObject, prefix: string): string[] {
    const classes: string[] = [];

    for (const [selector, value] of Object.entries(hasObj)) {
        if (value === null || value === undefined || value === false) {
            continue;
        }
        reportHasArgument('has', selector, value);
        classes.push(...nestedClasses(value as SzObject, `${prefix}${hasSegment(selector)}:`));
    }

    return classes;
}

/**
 * The `has-*` segment for one `has` argument: Tailwind's compound
 * (`has-checked`), a known variant with no compound as a pseudo-class
 * (`has-[:sm]`), or a selector as written (`has-[img]`).
 * @param selector - The `has` argument as written.
 * @returns The segment, without its `:`.
 */
function hasSegment(selector: string): string {
    const compound = hasCompoundName(selector);
    if (compound !== null) return `has-${compound}`;
    if (KNOWN_VARIANTS.has(selector) && !selector.startsWith(':')) return `has-[:${selector}]`;
    return `has-[${selector}]`;
}

/**
 * The name Tailwind's `has-*` compound takes for a `has` argument: the
 * variant name the key writes at the top level (`focusVisible` →
 * `focus-visible`, `firstChild` → `first`), when Tailwind can test it inside
 * `:has()`; a kebab spelling of a mapped key is read through its camelCase
 * (`first-child` → `first`). Null for a selector (`img`, `:checked`) and for a variant it
 * cannot test there (`sm`, `dark`, `before`). Mirrors `has_compound_name` in
 * the engine's `lower.rs`.
 * @param key - The `has` argument as written.
 * @returns The compound's name, or null.
 */
function hasCompoundName(key: string): string | null {
    const name = getVariantPrefix(key);
    if (HAS_ARGUMENT_VARIANTS.has(name)) return name;
    // A kebab spelling of a key the top level maps: `first-child` is
    // `firstChild`, which writes `first`.
    const mapped = own(VARIANT_MAP, key.replace(/-([a-z])/g, kebabLetterUpper));
    return mapped !== undefined && HAS_ARGUMENT_VARIANTS.has(mapped) ? mapped : null;
}

/**
 * The letter after a `-`, raised: the replacer of a kebab-to-camelCase pass.
 * @param _dash - The `-` and its letter.
 * @param letter - The letter.
 * @returns The letter in upper case.
 */
function kebabLetterUpper(_dash: string, letter: string): string {
    return letter.toUpperCase();
}

/** The scope a `has` is written under, which names a report's form. */
type HasScope = 'has' | 'group' | 'peer' | 'not';

/** `has` arguments already reported, by scope, argument and nested state. */
const _warnedHasArguments = new Set<string>();

/**
 * Report a `has` argument the way the engine does: a known variant Tailwind
 * cannot test inside `:has()` (`has-argument-variant`), or a state written
 * under an element argument (`has-nested-state`), which tests the element
 * carrying `sz`. Development only, once per argument and state.
 * @param scope - The scope the `has` is written under.
 * @param argument - The argument as written.
 * @param body - What the argument holds.
 */
function reportHasArgument(scope: HasScope, argument: string, body: SzValue): void {
    if (
        process.env.NODE_ENV !== 'production' &&
        szNodeWarningsUnmuted() &&
        isRecordValue(body) &&
        !argument.startsWith(':') &&
        hasCompoundName(argument) === null
    ) {
        // A value that is no object lowers to nothing on every lane, so there
        // is no class to report, as the engine skips it.
        if (isKnownVariantKey(argument)) {
            reportHasArgumentVariant(scope, argument);
        } else {
            reportHasNestedStates(scope, argument, body, MAX_SZ_DEPTH);
        }
    }
}

/**
 * `has-argument-variant`, once per scope and argument. The caller checks
 * `NODE_ENV`.
 * @param scope - The scope the `has` is written under.
 * @param argument - A known variant with no `has-*` compound.
 */
function reportHasArgumentVariant(scope: HasScope, argument: string): void {
    const seen = `${scope}\0${argument}`;
    if (_warnedHasArguments.has(seen)) return;
    _warnedHasArguments.add(seen);
    szReport({
        diagnostic: HAS_ARGUMENT_VARIANT,
        args: { form: scope, key: argument },
        at: szWarnLocation,
    });
}

/**
 * `has-nested-state` for each state under an element argument: by its name,
 * under `not`, `data` or `aria`, as one key (`'data-[open]'`), and any of them
 * inside a breakpoint or another condition. The caller checks `NODE_ENV`.
 *
 * Another element's state is left alone: `group` and `peer` name theirs, and
 * a selector key (`'[&>span]'`, `'*'`) moves to a child. A `has` inside is an
 * argument list of its own. Mirrors `nested_state_findings` in `lower.rs`.
 * @param scope - The scope the `has` is written under.
 * @param argument - The element argument.
 * @param body - What the argument holds.
 * @param depth - The levels left; an object that holds itself ends here, and
 * the lowering refuses it.
 */
function reportHasNestedStates(
    scope: HasScope,
    argument: string,
    body: Record<string, unknown>,
    depth: number,
): void {
    if (depth === 0) return;
    for (const [written, value] of recordEntries(body)) {
        const [key, inner] = nestedForm(written, value);
        if (key === 'not' || key === 'data' || key === 'aria') {
            for (const state of statesUnder(key, inner)) {
                reportHasNestedState(scope, argument, state, key);
            }
        } else if (hasCompoundName(key) !== null) {
            reportHasNestedState(scope, argument, key);
        } else {
            for (const nested of sameElementBodies(key, inner)) {
                reportHasNestedStates(scope, argument, nested, depth - 1);
            }
        }
    }
}

/**
 * A `not-*`, `data-*` or `aria-*` key as the two keys it stands for:
 * `'data-[open]'` and `dataOpen` are `data: { open }`. Mirrors
 * `nested_state_findings` in `lower.rs`.
 * @param key - The key as written.
 * @param inner - What it holds.
 * @returns The variant and the state under it, or the entry as it is.
 */
function nestedForm(
    key: string,
    inner: Record<string, unknown>,
): [key: string, inner: Record<string, unknown>] {
    const flat = /^(not|data|aria)-(?:\[(.+)\]|(.+))$/s.exec(getVariantPrefix(key));
    return flat ? [flat[1], { [flat[2] ?? flat[3]]: inner }] : [key, inner];
}

/**
 * The states `not`, `data` or `aria` holds: under `not`, only a name with a
 * `has-*` compound is one (`not: { md: … }` is a media condition).
 * @param key - The variant.
 * @param inner - What it holds.
 * @returns The states as written.
 */
function statesUnder(key: 'not' | 'data' | 'aria', inner: Record<string, unknown>): string[] {
    const states = recordEntries(inner).map(entry => entry[0]);
    return key === 'not' ? states.filter(state => hasCompoundName(state) !== null) : states;
}

/**
 * The entries of an object whose values are objects.
 * @param object - The object.
 * @returns Those entries, in order.
 */
function recordEntries(
    object: Record<string, unknown>,
): Array<[key: string, value: Record<string, unknown>]> {
    return Object.entries(object).filter((entry): entry is [string, Record<string, unknown>] =>
        isRecordValue(entry[1]),
    );
}

/**
 * The objects of sz keys a condition holds, when it is one on the element
 * itself: a breakpoint, or `supports`, `min` and `max`, which name one each.
 * @param key - The key, no state and none of `not`, `data` and `aria`.
 * @param inner - What it holds.
 * @returns The objects, or none when the key names another element.
 */
function sameElementBodies(
    key: string,
    inner: Record<string, unknown>,
): Array<Record<string, unknown>> {
    const level = key === 'has' || !/^[@\w]/.test(key) ? 5 : szLevelUnder(0, key);
    if (level === 1) return recordEntries(inner).map(entry => entry[1]);
    return level === 0 ? [inner] : [];
}

/**
 * `has-nested-state`, once per scope, argument and state.
 * @param scope - The scope the `has` is written under.
 * @param argument - The element argument.
 * @param state - The state as written.
 * @param under - The variant that holds it, when one does.
 */
function reportHasNestedState(
    scope: HasScope,
    argument: string,
    state: string,
    under?: 'not' | 'data' | 'aria',
): void {
    const seen = `${scope}\0${argument}\0${under}\0${state}`;
    if (_warnedHasArguments.has(seen)) return;
    _warnedHasArguments.add(seen);
    szReport({
        diagnostic: HAS_NESTED_STATE,
        args: { form: scope, argument, state, ...(under && { under }) },
        at: szWarnLocation,
    });
}

/**
 * Transform one supported `not` variant entry.
 *
 * @param key Variant or nested condition name.
 * @param value Variant body.
 * @param prefix Current class-name prefix.
 * @returns Generated class names for the entry.
 */
function transformNotEntry(key: string, value: SzValue, prefix: string): string[] {
    if (key === 'supports' && typeof value === 'object') {
        return Object.entries(value as SzObject).flatMap(([condition, condValue]) =>
            nestedClasses(condValue as SzObject, `${prefix}not-supports-[${condition}]:`),
        );
    }
    if (key === 'has' && typeof value === 'object') {
        // `not-has-checked`, as Tailwind composes `not-*` with `has-*`.
        return Object.entries(value as SzObject).flatMap(([selector, body]) => {
            if (isInactiveVariantValue(body)) return [];
            reportHasArgument('not', selector, body);
            return nestedClasses(body as SzObject, `${prefix}not-${hasSegment(selector)}:`);
        });
    }

    return nestedClasses(value as SzObject, `${prefix}not-${getVariantPrefix(key)}:`);
}

/**
 * Handles not variant with special syntax
 * { not: { hover: { opacity: 75 }}} → not-hover:opacity-75
 * { not: { supports: { "display:grid": { block: true }}}} → not-supports-[display:grid]:block
 * { not: { has: { checked: { p: 4 }}}} → not-has-checked:p-4
 * @param notObj - the not variant object with condition-value pairs
 * @param prefix - the current class name prefix
 * @returns array of generated class names
 */
function handleNot(notObj: SzObject, prefix: string): string[] {
    const classes: string[] = [];

    for (const [key, value] of Object.entries(notObj)) {
        if (value === null || value === undefined || value === false) {
            continue;
        }
        classes.push(...transformNotEntry(key, value, prefix));
    }

    return classes;
}

/**
 * Handles data attribute variant
 * { data: { active: { text: "blue" }}} → data-[active]:text-blue
 * @param dataObj - the data variant object with attribute-value pairs
 * @param prefix - the current class name prefix
 * @returns array of generated class names
 */
function handleData(dataObj: SzObject, prefix: string): string[] {
    const classes: string[] = [];

    for (const [key, value] of Object.entries(dataObj)) {
        if (value === null || value === undefined || value === false) {
            continue;
        }

        classes.push(...nestedClasses(value as SzObject, `${prefix}data-[${key}]:`));
    }

    return classes;
}

/**
 * Handles aria attribute variant
 * { aria: { expanded: { text: "blue" }}} → aria-expanded:text-blue
 * { aria: { "busy=true": { text: "blue" }}} → aria-[busy=true]:text-blue
 * @param ariaObj - the aria variant object with attribute-value pairs
 * @param prefix - the current class name prefix
 * @returns array of generated class names
 */
function handleAria(ariaObj: SzObject, prefix: string): string[] {
    const classes: string[] = [];

    for (const [key, value] of Object.entries(ariaObj)) {
        if (value === null || value === undefined || value === false) {
            continue;
        }

        let variantPrefix: string;
        if (ARIA_STATES.has(key)) {
            // Standard aria state
            variantPrefix = `${prefix}aria-${key}:`;
        } else {
            // Arbitrary aria attribute
            variantPrefix = `${prefix}aria-[${key}]:`;
        }

        classes.push(...nestedClasses(value as SzObject, variantPrefix));
    }

    return classes;
}

/**
 * Handles supports variant
 * { supports: { "display:grid": { grid: true }}} → supports-[display:grid]:grid
 * @param supportsObj - the supports variant object with condition-value pairs
 * @param prefix - the current class name prefix
 * @returns array of generated class names
 */
function handleSupports(supportsObj: SzObject, prefix: string): string[] {
    const classes: string[] = [];

    for (const [condition, value] of Object.entries(supportsObj)) {
        if (value === null || value === undefined || value === false) {
            continue;
        }

        classes.push(...nestedClasses(value as SzObject, `${prefix}supports-[${condition}]:`));
    }

    return classes;
}

// ============================================================================
// MAIN TRANSFORM FUNCTION
// ============================================================================

/**
 * Transforms a csszyx sz object into a Tailwind CSS className string.
 *
 * @param {SzObject} szProp - The sz object from JSX
 * @param {string} prefix - Variant prefix for nested properties
 * @param {Record<string, string>} [mangleMap] - Optional map for property name mangling
 * @returns {TransformResult} The transformation result
 */
/**
 * Current sz recursion depth. Incremented on every {@link transform} entry and
 * decremented on exit (single-threaded, balanced by the `finally`), so a chain
 * of nested variant objects is bounded without threading a depth argument
 * through ~24 recursive call sites.
 */
let szTransformDepth = 0;

/**
 * Build-time-only source location for the sz object currently being lowered, so
 * the dev-mode "Unknown property" warning can point at the offending file
 * (relative to the project root) and line instead of being un-locatable in a
 * large codebase. A build engine sets this around its per-attribute lowering and
 * clears it afterwards; the runtime/browser path never sets it (and keeps the
 * location-free message). Single-threaded JS, same pattern as {@link szTransformDepth}.
 */
let szWarnLocation: string | undefined;

/**
 * Whether the one-time "run a full project scan" hint has been shown.
 * Suppressed when `CSSZYX_NO_PROJECT_SCAN_HINT` is set — `csszyx check` itself is
 * the scan and sets it so it doesn't advertise itself.
 */
let szHintedProjectScan = false;

/**
 * Emits the project-scan hint (`dev-warnings-partial`) at most once per
 * process, after the first unknown or aliased sz key warning that has no
 * source location.
 *
 * A location-less warning comes from the runtime/browser path (an sz built from
 * a variable, a spread, an `szv()`/`dynamic()` result) — exactly the case a
 * developer cannot trace by eye, so the "here is the command to find it" tip
 * belongs there. A located warning already names its file.
 *
 * Prints through `console.warn` (stderr), not stdout: this can fire during a
 * transform run inside a stdio JSON-RPC consumer (@csszyx/mcp-server), where
 * stray stdout corrupts it.
 */
function hintProjectScanOnce(): void {
    if (
        process.env.NODE_ENV !== 'production' &&
        !szHintedProjectScan &&
        process.env.CSSZYX_NO_PROJECT_SCAN_HINT !== '1'
    ) {
        szHintedProjectScan = true;
        szReport({ diagnostic: DEV_WARNINGS_PARTIAL, args: {} });
    }
}

/**
 * Frames belonging to csszyx/runtime/host internals, never the user's code.
 * Matches by PATH and by internal function NAME so it catches every internal
 * frame whether csszyx is loaded from a package (`node_modules/@csszyx`, or this
 * monorepo's `packages/<pkg>/dist`) or from source (a test/dev run resolves
 * `packages/<pkg>/src`, where a path filter alone would miss `transformImpl`).
 * `@csszyx` (scoped) rather than bare `csszyx` so a user app whose own path
 * contains "csszyx" is not filtered; internal names are lowerCamel, so a
 * PascalCase component (`Transform`) is never matched.
 */
const INTERNAL_STACK_FRAME =
    /node_modules|node:internal|@csszyx|packages\/(?:compiler|runtime|dynamic|core|vars)\/(?:dist|src)|\btransform|\bszJoin\b|\b_sz\w*|\bdynamic\b|runtimeSzWarnContext|firstUserStackFrame/;

/**
 * Frames that are never the user's code on a script-tag page: the CDN
 * bundles, by file name (`browser.dev.iife.js` from unpkg), since the bundle
 * compiles from its own DOMContentLoaded and MutationObserver callbacks, and a
 * built-in, which a V8 stack names with no file (`NodeList.forEach (<anonymous>)`).
 */
const CDN_STACK_FRAME = /\/browser(?:\.dev)?\.iife\.js/;
const BUILTIN_STACK_FRAME = '(<anonymous>)';

/**
 * The first stack frame outside csszyx/runtime/node internals — the user's
 * component or module that passed the offending sz object. Derived from a
 * captured stack (dev-only, called only when a warning fires) rather than React
 * internals, so it works in the browser and SSR without a framework coupling.
 * Returns the `Component (file:line)` text a console renders click-to-source, or
 * undefined when the stack is unavailable or every frame is internal.
 *
 * @returns The first user frame, or undefined.
 */
function firstUserStackFrame(): string | undefined {
    const stack = new Error().stack;
    if (!stack) {
        return undefined;
    }
    // Line 0 is "Error"; frames follow as "    at <fn> (<loc>)".
    for (const line of stack.split('\n').slice(1)) {
        const trimmed = line.trim();
        if (
            !trimmed.startsWith('at ') ||
            INTERNAL_STACK_FRAME.test(trimmed) ||
            CDN_STACK_FRAME.test(trimmed) ||
            trimmed.endsWith(BUILTIN_STACK_FRAME)
        ) {
            continue;
        }
        return trimmed.slice(3).trim();
    }
    return undefined;
}

/**
 * Where a location-less (runtime) unknown-key warning came from: the offending
 * object's shallow shape plus the first user stack frame, for the header of
 * the line in place of a file position. Best-effort — never throws, caps the
 * serialized shape, and omits either part it cannot produce.
 *
 * @param szProp - The sz object being transformed.
 * @returns The place, or undefined when nothing is available.
 */
function runtimeSzWarnContext(szProp: SzObject): string | undefined {
    let shape = '';
    try {
        // Shallow top-level keys only, capped — never dump a large or cyclic
        // object into the console.
        const serialized = JSON.stringify(szProp);
        if (serialized) {
            shape = serialized.length > 200 ? `${serialized.slice(0, 197)}...` : serialized;
        }
    } catch {
        shape = '';
    }
    const frame = firstUserStackFrame();
    if (!shape && !frame) {
        return undefined;
    }
    const parts: string[] = [];
    if (shape) {
        parts.push(`sz object was ${shape}`);
    }
    if (frame) {
        parts.push(`from ${frame}`);
    }
    return parts.join('  ·  ');
}

/**
 * Set (or clear, with `undefined`) the source location appended to the dev-mode
 * unknown-property warning. Called by the build engines (the removed JavaScript lanes) around each
 * sz attribute; a balanced clear MUST follow so the location never leaks to an
 * unrelated later transform.
 *
 * @param location - `relativePath:line` (or `relativePath`) to attribute the
 *   warning to, or `undefined` to clear.
 * @internal Used by csszyx's own packages; not a stable API.
 */
export function setSzWarnLocation(location: string | undefined): void {
    szWarnLocation = location;
}

/**
 * Render a `relativePath:line` location string for the unknown-property warning,
 * relative to the project root when one is known. Avoids a `node:path` dependency
 * (this module is also browser-bundled) with a plain prefix strip — good enough
 * for a human-facing diagnostic.
 *
 * @param file - the source filename (typically absolute, as the bundler gives it).
 * @param line - 1-based line of the sz prop, or undefined to omit it.
 * @param rootDir - project root to relativize against, or undefined to keep `file`.
 * @returns `relativePath:line`, `relativePath`, or the raw filename.
 * @internal Used by csszyx's own packages; not a stable API.
 */
export function formatSzWarnLocation(
    file: string,
    line: number | undefined,
    rootDir: string | undefined,
): string {
    let rel = file;
    if (rootDir) {
        // Strip trailing slashes WITHOUT a regex: `/[/\\]+$/` is a polynomial-ReDoS
        // shape (CodeQL js/polynomial-redos) on a path with many trailing slashes.
        // This linear scan is O(n) and intent-identical.
        let end = rootDir.length;
        while (end > 0 && (rootDir[end - 1] === '/' || rootDir[end - 1] === '\\')) {
            end--;
        }
        const root = rootDir.slice(0, end);
        if (file === root) {
            rel = file;
        } else if (file.startsWith(`${root}/`) || file.startsWith(`${root}\\`)) {
            rel = file.slice(root.length + 1);
        }
    }
    return line === undefined ? rel : `${rel}:${line}`;
}

/** What a caller can ask of {@link transform} besides the object itself. */
export interface TransformOptions {
    /** Variant prefix to prepend to emitted classes. */
    prefix?: string;
    /** Original→mangled class-name map. */
    mangleMap?: Record<string, string>;
}

/**
 * Transform an sz object into a className string.
 *
 * The prefix and the mangle map were positional, so reaching the map meant
 * writing the prefix it does not need: `transform(sz, '', map)`.
 *
 * @param szProp - the sz object to transform.
 * @param options - the prefix to prepend and the mangle map to apply.
 * @param rest - nothing; a third argument is what the previous shape took.
 * @returns the emitted className.
 * @throws {CsszyxError} `options-object-required`, when called the way the
 * positional shape took.
 */
export function transform(
    szProp: SzObject,
    options: TransformOptions = {},
    ...rest: never[]
): TransformResult {
    if (rest.length > 0 || typeof options !== 'object' || options === null) {
        const args = { form: 'transform' } as const;
        throw new CsszyxError({
            code: 'options-object-required',
            args,
            message:
                process.env.NODE_ENV !== 'production'
                    ? szRender({ diagnostic: OPTIONS_OBJECT_REQUIRED, args })
                    : `[csszyx] options-object-required: ${JSON.stringify(args)} https://csszyx.com/e/options-object-required`,
        });
    }
    const classes = nestedClasses(szProp, options.prefix ?? '');
    const { mangleMap } = options;
    return {
        className: (mangleMap
            ? classes.map(className => mangleMap[className] || className)
            : classes
        ).join(' '),
    };
}

/**
 * The classes of an sz object, bounding recursion depth via
 * {@link szTransformDepth}.
 *
 * The lowering calls itself through this rather than through {@link transform}:
 * the options object is what a caller writes, not what a recursion allocates
 * per nested value. Each level hands its classes up as they are: joining them
 * into one string for the level above to split again cost a nested object 10
 * to 18% of its lowering time.
 *
 * @param szProp - the sz object to transform.
 * @param prefix - variant prefix to prepend to emitted classes.
 * @returns the classes, each one class, none empty.
 */
function nestedClasses(szProp: SzObject, prefix: string): string[] {
    // Input validation
    if (!szProp || typeof szProp !== 'object') {
        return [];
    }
    if (szTransformDepth >= MAX_SZ_DEPTH) {
        throw new SzDepthError();
    }
    szTransformDepth++;
    try {
        return transformImpl(szProp, prefix);
    } finally {
        szTransformDepth--;
    }
}

/**
 * The merge table the engine applies to each static object it lowers.
 *
 * `signatures` maps a class, as emitted and prefix included, to a signature
 * id; `coverage[id]` lists the ids whose CSS that signature covers. `format`
 * is the writer's: the engine refuses a format it does not read and keeps
 * every class.
 */
export interface EngineMergeTable {
    format: number;
    signatures: Readonly<Record<string, number>>;
    coverage: ReadonlyArray<readonly number[]>;
}

/** Structured background-gradient sz value. */
interface BackgroundGradientValue {
    gradient?: string;
    dir?: string | number;
    in?: string;
}

/* eslint-disable jsdoc/require-param, jsdoc/require-returns -- Internal gradient stages share the object-syntax contract. */

/** Builds one background-gradient utility from object syntax. */
function buildBackgroundGradientClass(gradient: BackgroundGradientValue): string {
    let className = '';
    if (gradient.gradient === 'linear') {
        className = buildLinearGradientClass(gradient.dir ?? 'to-r');
    } else if (gradient.gradient === 'radial') {
        className = buildRadialGradientClass(gradient.dir);
    } else if (gradient.gradient === 'conic') {
        className = buildConicGradientClass(gradient.dir);
    }
    return className && gradient.in ? `${className}/${gradient.in}` : className;
}

/** Builds a linear background-gradient utility. */
function buildLinearGradientClass(written: string | number): string {
    const direction = memberValue(written);
    if (typeof direction === 'number') return numericUtility('bg-linear', direction);
    if (typeof direction !== 'string') return '';
    if (direction.startsWith('--')) return `bg-linear-(${direction})`;
    if (direction.startsWith('to-')) return `bg-linear-${direction}`;
    return `bg-linear-[${gradientArbitrary(direction)}]`;
}

/**
 * A gradient direction's arbitrary value: the inside of one pair of brackets
 * around the whole value, which is the author's spelling of the arbitrary
 * class (ADR 0037 §2), or the value itself. Mirrors `gradient_arbitrary`.
 *
 * @param direction - The direction as written.
 * @returns The value inside the class's brackets.
 */
function gradientArbitrary(direction: string): string {
    const inner =
        direction.startsWith('[') && direction.endsWith(']') && outerBracketPair(direction)
            ? direction.slice(1, -1)
            : direction;
    return normalizeArbitraryValue(inner);
}

/** A gradient's direction or position as written: absent, an angle, or a token. */
type GradientDirection = string | number | undefined;

/**
 * Builds a radial background-gradient utility. A radial gradient takes no
 * angle, so Tailwind serves no number: the class is written as spelled and the
 * build's dead-class check names it (ADR 0036), unless the project serves it.
 */
function buildRadialGradientClass(written: GradientDirection): string {
    if (written === undefined || written === null) return 'bg-radial';
    const direction = memberValue(written);
    if (typeof direction === 'number') return numericUtility('bg-radial', direction);
    if (typeof direction !== 'string') return '';
    return direction.startsWith('--')
        ? `bg-radial-(${direction})`
        : `bg-radial-[${gradientArbitrary(direction)}]`;
}

/** Builds a conic background-gradient utility. */
function buildConicGradientClass(written: GradientDirection): string {
    if (written === undefined || written === null) return 'bg-conic';
    const direction = memberValue(written);
    if (typeof direction === 'number') return numericUtility('bg-conic', direction);
    if (typeof direction !== 'string') return '';
    return direction.startsWith('--')
        ? `bg-conic-(${direction})`
        : `bg-conic-[${gradientArbitrary(direction)}]`;
}

/**
 * Shadow-family utility prefixes where a bare `(--var)` suffix is parsed by
 * Tailwind as the shadow VALUE (`--tw-shadow: var(--c)`), so a var used as a
 * color needs the `(color:--var)` hint to land on `--tw-shadow-color`.
 */
const SHADOW_COLOR_HINT_PREFIXES = new Set([
    'shadow',
    'inset-shadow',
    'text-shadow',
    'drop-shadow',
]);

/**
 * The keys whose `{ size, op }` object writes a shadow with its opacity
 * (`shadow-sm/50`, which sets the shadow's alpha). Mirrors
 * `SHADOW_SIZE_KEYS` in `lower.rs`; editor tooling reads this list.
 * @internal Used by csszyx's own packages; not a stable API.
 */
export const SHADOW_SIZE_KEYS: readonly string[] = /* @__PURE__ */ Object.freeze([
    'shadow',
    'insetShadow',
    'textShadow',
    'dropShadow',
]);

/** The member a value object writes its class from. */
type ValueMember = 'color' | 'size';

/**
 * The member a value object writes its class from: `color` on any key with a
 * utility prefix (`{ color, op }`), `size` on a shadow key (`{ size, op }`).
 * Mirrors `value_member` in `lower.rs`.
 *
 * @param key - The sz key holding the object.
 * @param value - The object.
 * @returns The member, or undefined for an object that is sz nesting.
 */
function valueMember(key: string, value: Record<string, unknown>): ValueMember | undefined {
    if (own(PROPERTY_MAP, key) === undefined) return undefined;
    if (typeof value.color === 'string') return 'color';
    return SHADOW_SIZE_KEYS.includes(key) && typeof value.size === 'string' ? 'size' : undefined;
}

/**
 * The class of a value object: its `color` or `size`, then the opacity `op`
 * names and `!`. One builder for both, so a size takes `op` exactly as a
 * colour does. Mirrors `format_value_object` in `lower.rs`.
 *
 * @param key - The sz key, present in PROPERTY_MAP.
 * @param member - The member the class is written from.
 * @param object - The object, that member a string.
 * @param object.color - The colour, for a colour object.
 * @param object.size - The shadow size, for a size object.
 * @param object.op - The opacity, when given.
 * @param prefix - Variant prefix to prepend.
 * @returns The class, or `''` when the size writes no single class.
 */
function buildValueObjectClass(
    key: string,
    member: ValueMember,
    object: { color?: string; size?: string; op?: number | string },
    prefix: string,
): string {
    const written = (member === 'size' ? object.size : object.color) as string;
    // The important modifier ends the class.
    const important = written.endsWith('!') ? '!' : '';
    const raw = important ? written.slice(0, -1) : written;
    let head: string;
    warnColorObjectSlashOpacity(key, member, written, object.op);
    if (member === 'size') {
        // The class the key writes for the size as a string, which reports
        // the size as that string would be; a slash in it is reported above,
        // with the `op` the object gives.
        const slashed =
            process.env.NODE_ENV !== 'production' && slashOpacitySplit(raw) !== undefined;
        const lower = (): string[] => nestedClasses({ [key]: raw }, prefix);
        const classes = slashed ? withSzWarningsMuted(lower).result : lower();
        if (classes.length !== 1) return '';
        head = classes[0] as string;
    } else {
        head = `${prefix}${PROPERTY_MAP[key]}-${colorObjectValue(PROPERTY_MAP[key] as string, raw)}`;
    }
    // A null `op` is no `op`, as any null value.
    const opacity =
        object.op === undefined || object.op === null ? undefined : opacityModifier(key, object.op);
    if (opacity === undefined) return `${head}${important}`;
    if (member === 'size') warnVariableShadowOpacity(key, written, raw);
    else warnCustomOpacityToken(raw, `${head}/${opacity}`);
    return `${head}/${opacity}${important}`;
}

/**
 * A colour as the utility after its prefix spells it.
 *
 * @param utilityPrefix - The key's utility prefix.
 * @param raw - The colour without `!`.
 * @returns The colour part of the class.
 */
function colorObjectValue(utilityPrefix: string, raw: string): string {
    return SHADOW_COLOR_HINT_PREFIXES.has(utilityPrefix) &&
        raw.startsWith('--') &&
        !raw.includes('(')
        ? `(color:${raw})`
        : formatColorObjectBase(raw);
}

/**
 * Note a `{ size, op }` whose size is a custom property
 * (`variable-shadow-opacity`): `shadow-(--s)/50` sets the shadow's alpha,
 * which the variable's shadow uses only if it reads it.
 *
 * @param key - The shadow key.
 * @param written - The size as written.
 * @param raw - The size without `!`.
 */
function warnVariableShadowOpacity(key: string, written: string, raw: string): void {
    if (
        process.env.NODE_ENV !== 'production' &&
        (raw.startsWith('--') || raw.startsWith('var(')) &&
        szNodeWarningsUnmuted()
    ) {
        szReport({
            diagnostic: VARIABLE_SHADOW_OPACITY,
            args: { key, size: written },
            at: szWarnLocation,
        });
    }
}

/**
 * The `op` literal a slash report's help writes for an opacity: what
 * {@link modifierOp} reads, a number bare and a string quoted, or the
 * opacity as written, quoted, when no `op` names it.
 *
 * @param opacity - The opacity after the slash.
 * @returns The JS literal.
 */
function opLiteral(opacity: string): string {
    const op = modifierOp(opacity);
    return typeof op === 'number' ? `${op}` : `'${op ?? opacity}'`;
}

const _warnedSlashOpacities = new Set<string>();

/**
 * Report a slash opacity in a colour-key string (`slash-opacity-string`). The
 * class is written as given (ADR 0036); the object form is the one spelling
 * of an opacity (ADR 0037 §8). A development report: the class is not lost.
 *
 * @param key - The sz key.
 * @param value - The value as written.
 */
function warnSlashOpacityString(key: string, value: string): void {
    // The gate is asked only once a slash is found: a muted trial counts
    // every gate it reaches as a warning held back.
    const important = process.env.NODE_ENV !== 'production' && value.endsWith('!');
    const unmarked = important ? value.slice(0, -1) : value;
    const split =
        process.env.NODE_ENV !== 'production' &&
        (own(PROPERTY_CATEGORY_MAP, key) === PropertyCategory.COLOR ||
            SHADOW_SIZE_KEYS.includes(key))
            ? slashOpacitySplit(unmarked)
            : undefined;
    if (process.env.NODE_ENV !== 'production' && split !== undefined && szNodeWarningsUnmuted()) {
        const [color, opacity] = split;
        if (_warnedSlashOpacities.has(`${key}:${color}/${opacity}`)) return;
        _warnedSlashOpacities.add(`${key}:${color}/${opacity}`);
        const member = slashMember(key, color);
        // A colour on a shadow key belongs to its colour key: `shadow` is the
        // size and its alpha. Mirrors `push_slash_opacity_diagnostics`.
        const colourKey = member === 'color' && SHADOW_SIZE_KEYS.includes(key);
        szReport({
            diagnostic: SLASH_OPACITY_STRING,
            args: {
                ...(colourKey
                    ? { form: 'colour-key' as const, owner: `${key}Color` }
                    : { form: 'same-key' as const }),
                key,
                member,
                color,
                opacity,
                op: opLiteral(opacity),
                ...(important ? { important: '!' as const } : {}),
            },
            at: szWarnLocation,
        });
    }
}

/**
 * The member of the object that replaces `value/op` on `key`: `size` for a
 * shadow on a shadow key (`isShadowValue`: a size keyword, a variable, a bracket
 * that is not a colour, which Tailwind reads as the shadow itself), `color` for
 * anything else. Mirrors
 * `slash_member` in `lower.rs`.
 *
 * @param key - The sz key.
 * @param value - The value before the slash.
 * @returns The member.
 */
function slashMember(key: string, value: string): ValueMember {
    return SHADOW_SIZE_KEYS.includes(key) && isShadowValue(value) ? 'size' : 'color';
}

/**
 * `op` as the author wrote it, quotes included for a string; empty for an
 * `op` that is neither a number nor a string, which is named as if absent, as
 * the engines name it.
 *
 * @param op - `op` as given.
 * @returns The JS literal, or `''`.
 */
function writtenOp(op: unknown): string {
    if (typeof op === 'number') return `${op}`;
    return typeof op === 'string' ? `'${op}'` : '';
}

/**
 * Point a colour object with a slash opacity in `color` at `op`, the one
 * spelling (`color-slash-opacity`), on every key a colour object serves.
 * `color` is written as given.
 *
 * @param key - The key the value object is on.
 * @param member - The member the value is in: `color`, or a shadow's `size`.
 * @param color - The value as written.
 * @param op - `op` as written, when given.
 */
function warnColorObjectSlashOpacity(
    key: string,
    member: ValueMember,
    color: string,
    op: number | string | undefined,
): void {
    const important = color.endsWith('!');
    const unmarked = important ? color.slice(0, -1) : color;
    const split = process.env.NODE_ENV !== 'production' ? slashOpacitySplit(unmarked) : undefined;
    if (process.env.NODE_ENV !== 'production' && split !== undefined && szNodeWarningsUnmuted()) {
        const shown = writtenOp(op);
        const token = `${key}:{${color}:${shown}}`;
        if (_warnedSlashOpacities.has(token)) return;
        _warnedSlashOpacities.add(token);
        szReport({
            diagnostic: COLOR_SLASH_OPACITY,
            args: {
                form: shown ? 'op-given' : 'op-absent',
                key,
                member,
                base: split[0],
                opacity: split[1],
                op: shown || opLiteral(split[1]),
                ...(important ? { important: '!' as const } : {}),
            },
            at: szWarnLocation,
        });
    }
}

/** Formats a color-object base using Tailwind variable and arbitrary syntax. */
function formatColorObjectBase(color: string): string {
    if (isTailwindBuildFunction(color) || (color.startsWith('--') && color.includes('('))) {
        return `[${normalizeArbitraryValue(color)}]`;
    }
    if (color.startsWith('--')) return `(${color})`;
    return needsArbitraryBrackets(color)
        ? `[${normalizeArbitraryValue(color)}]`
        : normalizeArbitraryValue(color);
}

/** The one value shape whose opacity modifier cannot survive color-mix(). */
const BARE_RGB_TRIPLET = /^\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}$/;

/**
 * What a theme token's variable computes to on the live page, if readable.
 *
 * Computed style resolves the whole var() chain, so the answer is the final
 * value, not the next hop. Off the browser there is no stylesheet to ask and
 * the probe returns null.
 *
 * @param token - Theme token name, e.g. `brand` for `--color-brand`.
 * @returns The computed value, or null when it cannot be read.
 */
function resolvedThemeTokenValue(token: string): string | null {
    try {
        const globals = globalThis as {
            document?: { documentElement?: unknown };
            getComputedStyle?: (element: unknown) => {
                getPropertyValue(name: string): string;
            };
        };
        const root = globals.document?.documentElement;
        if (root === undefined || typeof globals.getComputedStyle !== 'function') {
            return null;
        }
        const value = globals.getComputedStyle(root).getPropertyValue(`--color-${token}`).trim();
        return value === '' ? null : value;
    } catch {
        return null;
    }
}

/**
 * Warns when a custom theme token PROVABLY ignores its opacity modifier.
 *
 * Tailwind v4 wraps the modifier in color-mix(), which dims any valid color,
 * so no token-text heuristic can call a modifier broken — the one that stood
 * here flagged six working rules in a field user's otherwise-clean run. The
 * single breaking shape is a token whose var() chain ends in a bare comma
 * triplet: substituted into color-mix(), the declaration is invalid CSS and
 * browsers drop it silently. Only a live stylesheet can answer that, so this
 * warns exactly when the browser's computed value is that triplet and says
 * nothing anywhere else — off the browser, `csszyx check` owns the exact
 * verdict from the compiled stylesheet.
 *
 * A token that cannot be resolved is not cached: the stylesheet may simply
 * not have loaded yet, and a later lowering deserves a fresh answer.
 */
function warnCustomOpacityToken(color: string, className: string): void {
    if (
        process.env.NODE_ENV !== 'production' &&
        szNodeWarningsUnmuted() &&
        !color.startsWith('--') &&
        !needsArbitraryBrackets(color) &&
        !/-\d{2,3}$/.test(color) &&
        !ALPHA_SAFE_NAMED_COLORS.has(color) &&
        !_warnedOpacityTokens.has(color)
    ) {
        const resolved = resolvedThemeTokenValue(color);
        if (resolved === null || !BARE_RGB_TRIPLET.test(resolved)) return;
        _warnedOpacityTokens.add(color);
        szReport({
            diagnostic: BROKEN_OPACITY,
            args: { className, value: resolved },
            at: szWarnLocation,
        });
    }
}

/** Dispatches nested variants that use custom Tailwind syntax. */
function collectSpecialNestedVariant(
    key: string,
    value: SzObject,
    prefix: string,
): string[] | null {
    switch (key) {
        case 'group':
            return handleGroupPeer('group', value, prefix);
        case 'peer':
            return handleGroupPeer('peer', value, prefix);
        case 'has':
            return handleHas(value, prefix);
        case 'not':
            return handleNot(value, prefix);
        case 'data':
            return handleData(value, prefix);
        case 'aria':
            return handleAria(value, prefix);
        case 'supports':
            return handleSupports(value, prefix);
        default:
            return null;
    }
}

/**
 * A breakpoint after `min-`, `max-`, `@min-` or `@max-`: a name as written, so
 * a project's own (`tablet`, `sidebar`) is served, and a length bracketed as
 * on every other key (`640px` → `[640px]`). Mirrors `breakpoint_segment`.
 */
function breakpointSegment(breakpoint: string): string {
    return isArbitraryVariant(breakpoint) || !needsArbitraryBrackets(breakpoint)
        ? breakpoint
        : `[${breakpoint}]`;
}

/**
 * A breakpoint after `min-` or `max-`. Its name is the `--breakpoint-*` name
 * a bare variant key writes, so it is spelled as that key is: `tabletLarge`
 * → `tablet-large`. Mirrors `min_max_segment`.
 */
function minMaxSegment(breakpoint: string): string {
    return isArbitraryVariant(breakpoint) || needsArbitraryBrackets(breakpoint)
        ? breakpointSegment(breakpoint)
        : camelToKebab(breakpoint);
}

/** Collects named and arbitrary min/max breakpoint variants. */
function collectMinMaxVariants(
    kind: 'min' | 'max',
    breakpoints: SzObject,
    prefix: string,
    classes: string[],
): void {
    for (const [breakpoint, value] of Object.entries(breakpoints)) {
        if (isInactiveVariantValue(value)) continue;
        appendVariantClasses(value, `${prefix}${kind}-${minMaxSegment(breakpoint)}:`, classes);
    }
}

/**
 * A container query key as Tailwind spells it: a camelCase query mapped
 * (`@maxLg` → `@max-lg`), and a named container's query mapped with its name
 * kept (`@maxLg/sidebar` → `@max-lg/sidebar`). Mirrors
 * `object_variant_segment`.
 *
 * @param key - The authored key, starting with `@`.
 * @returns The variant it writes.
 */
function containerQueryKey(key: string): string {
    const slash = key.indexOf('/');
    if (slash === -1) return own(VARIANT_MAP, key) || key;
    const query = own(VARIANT_MAP, key.slice(0, slash));
    return query ? `${query}${key.slice(slash)}` : key;
}

/**
 * Collects a container query's classes. A query is a variant like any other
 * (`@md:`), so its object lowers in one pass under it, a property staying a
 * property and a name chaining on as a variant, a project's own too. A named
 * container is the key Tailwind spells, `'@md/sidebar'`. `@min` and `@max`
 * take a container size instead (`@min-sidebar`, `@min-[475px]`). Mirrors
 * `lower_container_query_variant`.
 */
function collectContainerQueryVariants(
    key: string,
    values: SzObject,
    prefix: string,
    classes: string[],
): void {
    const mappedKey = containerQueryKey(key);
    if (mappedKey !== '@min' && mappedKey !== '@max') {
        appendVariantClasses(values, `${prefix}${mappedKey}:`, classes);
        return;
    }
    for (const [nestedKey, value] of Object.entries(values)) {
        if (isInactiveVariantValue(value)) continue;
        if (
            typeof value !== 'object' ||
            own(PROPERTY_MAP, nestedKey) !== undefined ||
            BOOLEAN_SHORTHANDS.has(nestedKey)
        ) {
            appendVariantClasses({ [nestedKey]: value }, `${prefix}${mappedKey}:`, classes);
        } else {
            appendVariantClasses(
                value,
                `${prefix}${mappedKey}-${breakpointSegment(nestedKey)}:`,
                classes,
            );
        }
    }
}

const WILL_CHANGE_KEYWORDS = new Set(['auto', 'scroll', 'contents', 'transform']);

/** Collects special properties that emit one direct utility. */
function collectBasicSpecialProperty(
    rawKey: string,
    value: SzValue,
    prefix: string,
    classes: string[],
): boolean {
    if (rawKey === 'willChange' && typeof value === 'string') {
        classes.push(`${prefix}${formatWillChange(value)}`);
        return true;
    }
    const legal = typeof value === 'string' ? CLOSED_ENUM_LOOKUP.get(rawKey) : undefined;
    if (legal !== undefined && typeof value === 'string') {
        const base = value;
        const utility = legal.get(base);
        if (utility !== undefined) {
            classes.push(`${prefix}${utility}`);
            return true;
        }
        if (CLOSED_ENUM_VALUE_MOVES[`${rawKey}:${base}`] !== undefined) {
            warnMovedValue(rawKey, base);
            return true;
        }
        const bare = bareClosedEnumClass(rawKey, base);
        warnClosedEnumValue(rawKey, base, bare);
        classes.push(`${prefix}${bare}`);
        return true;
    }
    // A stop position is a percent (`from-50%`, `-to-4%`), bare like every
    // number (ADR 0042); a custom one is the author's bracket. Rust: the
    // number arm of `lower.rs`.
    if (isGradientPositionKey(rawKey) && typeof value === 'number') {
        classes.push(`${prefix}${numericUtility(rawKey.replace('Pos', ''), value, '%')}`);
        return true;
    }
    return false;
}

/** Formats a will-change value. */
function formatWillChange(value: string): string {
    if (WILL_CHANGE_KEYWORDS.has(value)) return `will-change-${value}`;
    return value.startsWith('--')
        ? `will-change-(${value})`
        : `will-change-[${normalizeArbitraryValue(value)}]`;
}

/**
 * The same tables as maps, for the lookup.
 *
 * A bracket read on the object literal answers for `constructor` and
 * `__proto__` through the prototype chain; a map answers only for its own
 * entries. The literal stays because the Rust table is generated from it.
 */
const CLOSED_ENUM_LOOKUP: ReadonlyMap<string, ReadonlyMap<string, string>> = new Map(
    Object.entries(CLOSED_ENUM_CLASSES).map(([key, table]) => [
        key,
        new Map(Object.entries(table)),
    ]),
);

/** Closed-enum key/value pairs already warned about, so a re-render cannot spam. */
const _warnedClosedEnumValues = new Set<string>();

/**
 * Warns when a closed-enum key carries a value CSS does not define for it.
 *
 * On `display`/`position`/`visibility` the value IS the class, so the typo
 * ships as a bare unprefixed class name — the shape a project's own component
 * CSS is made of, which makes it a possible collision rather than a plain dead
 * class; the other keys keep their fixed part (`CLOSED_ENUM_AFFIXES`). The
 * class is still emitted: the lowering cannot see whether a diagnostic will
 * reach this site, and a drop where none does is a silent loss. Naming the
 * emitted class is what makes it findable either way.
 * @param key - The closed-enum key.
 * @param value - The value that is not in its set.
 * @param bare - The class emitted for it.
 */
function warnClosedEnumValue(key: string, value: string, bare: string): void {
    const token = `${key}:${value}`;
    if (
        process.env.NODE_ENV !== 'production' &&
        szNodeWarningsUnmuted() &&
        !_warnedClosedEnumValues.has(token)
    ) {
        _warnedClosedEnumValues.add(token);
        const sibling = siblingGroupOf(key, bare);
        szReport({
            diagnostic: CLOSED_ENUM_VALUE,
            args:
                sibling === undefined
                    ? { form: 'dead', key, value }
                    : {
                          form: 'sibling-group',
                          key,
                          value,
                          groupKey: sibling[0],
                          groupValue: sibling[1],
                      },
            at: szWarnLocation,
        });
    }
}

/**
 * The group key and value whose class a stand-alone key's stray value emits.
 * Mirrors the engine's `sibling_group_of`.
 *
 * `contain: 'paint'` emits `contain-paint`, which is the class of
 * `{ containPaint: true }`: the value belongs to a group of the same property.
 * As a stand-alone value it resets the groups written before it instead of
 * combining with them, so the message names the group key to write.
 * @param key - A closed-enum key.
 * @param bare - The class its value emits.
 * @returns The group and its value (`'true'` for a flag), or undefined.
 */
function siblingGroupOf(key: string, bare: string): readonly [string, string] | undefined {
    for (const group of GROUPS_OF_GLOBAL_KEYWORD.get(key) ?? []) {
        for (const [value, utility] of CLOSED_ENUM_LOOKUP.get(group) ?? []) {
            if (utility === bare) return [group, value];
        }
        if (BOOLEAN_TO_CLASS[group] === bare) return [group, 'true'];
    }
    return undefined;
}

/**
 * The group a stand-alone key's value belongs to, when the value is no value
 * of the key itself but the class of one of its groups: `contain: 'size'` is
 * `{ containSize: 'size' }`. Mirrors the engine's `is_stray_group_value`.
 *
 * Such a value is reported as that group's value wherever it stands, and a
 * group written after it does not make it an order mistake: layering it, as
 * the order report advises, keeps the same wrong key.
 * @param key - A stand-alone key.
 * @param value - Its value, without a trailing `!`.
 * @returns The group and its value, or undefined.
 */
function strayGroupOf(key: string, value: string): readonly [string, string] | undefined {
    const legal = CLOSED_ENUM_LOOKUP.get(key);
    if (
        legal === undefined ||
        legal.has(value) ||
        CLOSED_ENUM_VALUE_MOVES[`${key}:${value}`] !== undefined
    ) {
        return undefined;
    }
    return siblingGroupOf(key, bareClosedEnumClass(key, value));
}

/** Moved values already warned about, so a re-render cannot spam. */
const _warnedMovedValues = new Set<string>();

/**
 * Warns that a value moved onto its group's own key (`moved-value`); the
 * line names the key, looked up from the key or from its canonical key. The
 * class is gone, so it prints in production and in the browser too (ADR
 * 0011), once, as removed boolean sugar does; only `CSSZYX_QUIET_SZ_WARNINGS`
 * mutes it.
 * @param key - The key the value was written on.
 * @param value - The value.
 */
function warnMovedValue(key: string, value: string): void {
    if (szWarningsQuiet() || _warnedMovedValues.has(`${key}:${value}`)) return;
    _warnedMovedValues.add(`${key}:${value}`);
    const args = { form: 'value', key, value } as const;
    if (process.env.NODE_ENV !== 'production') {
        szReport({ diagnostic: MOVED_VALUE, args, at: szWarnLocation });
    } else {
        console.warn(
            `[csszyx] moved-value: ${JSON.stringify(args)} https://csszyx.com/e/moved-value`,
        );
    }
}

/** Stand-alone keys already reported before a group, so a re-render cannot spam. */
const _warnedGlobalsBeforeGroups = new Set<string>();

/**
 * Warns that a stand-alone keyword comes before a group key of its family in
 * one object, so the group replaces it and its value styles nothing.
 *
 * Written that way by hand the keyword is dead code; it is also exactly what a
 * spread override leaves, because the override keeps the key at the place the
 * spread gave it: `{ ...base, contain: 'none' }` over a `base` holding
 * `contain` and `containPaint` still reads `contain` first. The class it
 * meant is missing, so this prints in production too (ADR 0011), once.
 *
 * A value that is no value of the key but a group's class (`contain: 'size'`)
 * is named as that group's value instead, as the engine names it.
 * @param global - The stand-alone key.
 * @param value - Its value.
 * @param group - The first group key written after it.
 */
function warnGlobalBeforeGroup(global: string, value: unknown, group: string): void {
    // A literal, as the engine reports it; an object there is a different
    // mistake, which its own warning names.
    if (typeof value === 'object') return;
    if (typeof value === 'string') {
        const base = handleImportant(value).value;
        const stray = strayGroupOf(global, base);
        if (stray !== undefined) {
            warnStrayGroupValue(global, base, stray);
            return;
        }
    }
    const text = String(value as SzLiteral);
    // The type says how the line spells the value: `'7'` and `7` are two lines.
    const valueType = typeof value as 'string' | 'number' | 'boolean';
    const token = `${global}:${valueType}:${text}>${group}`;
    if (szWarningsQuiet() || _warnedGlobalsBeforeGroups.has(token)) return;
    _warnedGlobalsBeforeGroups.add(token);
    const args = { global, value: text, valueType, group };
    if (process.env.NODE_ENV !== 'production') {
        szReport({ diagnostic: GLOBAL_BEFORE_GROUP, args, at: szWarnLocation });
    } else {
        console.warn(
            `[csszyx] global-before-group: ${JSON.stringify(args)} https://csszyx.com/e/global-before-group`,
        );
    }
}

/**
 * Warns that a group's value written on its stand-alone key before that group
 * styles nothing (`closed-enum-value`, form `sibling-group`): the later group
 * replaces it, and no class is emitted for it. That is missing output, so it
 * prints in production and in the browser too (ADR 0011), once, as the order
 * mistake it is reported in place of did; only `CSSZYX_QUIET_SZ_WARNINGS`
 * mutes it. Written alone, the same value still emits its group's class, and
 * {@link warnClosedEnumValue} names it in development only.
 * @param key - The stand-alone key.
 * @param value - Its value, without a trailing `!`.
 * @param group - The group whose class the value is, and its value there.
 */
function warnStrayGroupValue(key: string, value: string, group: readonly [string, string]): void {
    const token = `${key}:${value}`;
    if (szWarningsQuiet() || _warnedClosedEnumValues.has(token)) return;
    _warnedClosedEnumValues.add(token);
    const args = {
        form: 'sibling-group',
        key,
        value,
        groupKey: group[0],
        groupValue: group[1],
    } as const;
    if (process.env.NODE_ENV !== 'production') {
        szReport({ diagnostic: CLOSED_ENUM_VALUE, args, at: szWarnLocation });
    } else {
        console.warn(
            `[csszyx] closed-enum-value: ${JSON.stringify(args)} https://csszyx.com/e/closed-enum-value`,
        );
    }
}

/**
 * The keys of one object level its stand-alone keywords settle away
 * ({@link settleGlobalKeywords}), warning about each stand-alone key a later
 * group replaces.
 * @param szProp - One object level of an sz value.
 * @returns The keys to leave out of the lowering.
 */
function keysShadowedByGlobalKeywords(szProp: SzObject): ReadonlySet<string> {
    return settleGlobalKeywords(szProp, warnGlobalBeforeGroup);
}

/** Returns whether a key controls a gradient stop position. */
function isGradientPositionKey(key: string): boolean {
    return key === 'fromPos' || key === 'viaPos' || key === 'toPos';
}

/** Collects closed font style and smoothing modes. */
function collectFontModeProperty(
    key: string,
    value: string,
    prefix: string,
    classes: string[],
): boolean {
    if (key === 'fontStyle') {
        let className = '';
        if (value === 'italic') className = 'italic';
        else if (value === 'normal') className = 'not-italic';
        if (className) classes.push(`${prefix}${className}`);
        else warnUnsupportedFontStyle(value);
        return true;
    }
    if (key !== 'fontSmoothing') return false;
    let className = '';
    if (value === 'grayscale') className = 'antialiased';
    else if (value === 'subpixel') className = 'subpixel-antialiased';
    if (className) classes.push(`${prefix}${className}`);
    else if (process.env.NODE_ENV !== 'production' && szNodeWarningsUnmuted()) {
        szReport({
            diagnostic: CLOSED_ENUM_VALUE,
            args: { form: 'font-smoothing', key, value },
            at: szWarnLocation,
        });
    }
    return true;
}

/** Warns when fontStyle cannot map to a Tailwind class. */
function warnUnsupportedFontStyle(value: string): void {
    if (process.env.NODE_ENV !== 'production' && szNodeWarningsUnmuted()) {
        szReport({
            diagnostic: CLOSED_ENUM_VALUE,
            args: { form: 'font-style', key: 'fontStyle', value },
            at: szWarnLocation,
        });
    }
}

const DECORATION_CLASSES = new Set([
    'underline',
    'overline',
    'line-through',
    'no-underline',
    'none',
]);
const TEXT_TRANSFORM_CLASSES = new Set(['uppercase', 'lowercase', 'capitalize']);

/** Collects direct text decoration, transform, wrapping, and numeral modes. */
function collectTextKeywordProperty(
    key: string,
    value: string,
    prefix: string,
    classes: string[],
): boolean {
    if (key === 'decoration' && DECORATION_CLASSES.has(value)) {
        classes.push(`${prefix}${value === 'none' ? 'no-underline' : value}`);
        return true;
    }
    if (key === 'textTransform' && TEXT_TRANSFORM_CLASSES.has(value)) {
        classes.push(`${prefix}${value}`);
        return true;
    }
    if (key === 'textTransform' && (value === 'normal-case' || value === 'none')) {
        classes.push(`${prefix}normal-case`);
        return true;
    }
    return false;
}

const WORD_BREAK_CLASSES: Record<string, string> = {
    normal: 'break-normal',
    all: 'break-all',
    keep: 'break-keep',
    'break-normal': 'break-normal',
    'break-all': 'break-all',
    'break-keep': 'break-keep',
};
const OVERFLOW_WRAP_CLASSES: Record<string, string> = {
    normal: 'wrap-normal',
    'break-word': 'wrap-break-word',
    anywhere: 'wrap-anywhere',
    'wrap-normal': 'wrap-normal',
    'wrap-break-word': 'wrap-break-word',
    'wrap-anywhere': 'wrap-anywhere',
};

/** Collects text flow, line clamp, and list utilities. */
function collectTextFlowProperty(
    key: string,
    value: string,
    prefix: string,
    classes: string[],
): boolean {
    let utility: string | null = null;
    if (key === 'break') utility = own(WORD_BREAK_CLASSES, value) ?? null;
    else if (key === 'wrap') utility = own(OVERFLOW_WRAP_CLASSES, value) ?? null;
    else if (key === 'list' || key === 'listStyle') utility = formatListStyle(value);
    if (utility === null) return false;
    classes.push(`${prefix}${utility}`);
    return true;
}

/** Formats a list-style utility. */
function formatListStyle(value: string): string {
    if (value.startsWith('--')) return `list-(${value})`;
    return LIST_STYLE_STANDARD.has(value) ? `list-${value}` : `list-[${value}]`;
}

/** Collects divide, text-decoration, and font-stretch utilities. */
function collectDecorationProperty(
    key: string,
    value: string,
    prefix: string,
    classes: string[],
): boolean {
    let utility: string | null = null;
    if (key === 'decorationThickness' || key === 'textDecorationThickness') {
        utility = formatDecorationThickness(value);
    } else if (key === 'fontStretch') utility = formatFontStretch(value);
    if (utility === null) return false;
    classes.push(`${prefix}${utility}`);
    return true;
}

/** Formats text-decoration thickness. */
function formatDecorationThickness(value: string): string {
    const typed = typedVariableValue('decorationThickness', value);
    if (typed) return `decoration-${typed}`;
    if (needsArbitraryBrackets(value)) {
        return `decoration-[${normalizeArbitraryValue(value)}]`;
    }
    return buildGenericStringClass('decorationThickness', 'decoration', value, '');
}

/** Formats font-stretch keywords, variables, and percentages. */
function formatFontStretch(value: string): string {
    if (FONT_STRETCH_KEYWORDS.has(value)) return `font-stretch-${value}`;
    if (value.startsWith('--')) return `font-stretch-(${value})`;
    if (!/^\d+(\.\d+)?%$/.test(value)) return `font-stretch-[${value}]`;
    const numeric = Number.parseFloat(value);
    return value.includes('.') || !Number.isInteger(numeric)
        ? `font-stretch-[${value}]`
        : `font-stretch-${value}`;
}

const ARBITRARY_EFFECT_KEYS = new Set([
    'brightness',
    'contrast',
    'saturate',
    'scale',
    'backdropBrightness',
    'backdropContrast',
    'backdropSaturate',
]);

/** Collects shadow, filter, scale, and gradient-stop string utilities. */
function collectEffectStringProperty(
    key: string,
    value: string,
    prefix: string,
    classes: string[],
): boolean {
    let utility: string | null = null;
    if (key === 'shadowColor') {
        utility = formatShadowFamilyColor(key, 'shadow', value);
    } else if (key === 'insetShadowColor') {
        utility = formatShadowFamilyColor(key, 'inset-shadow', value);
    } else if (ARBITRARY_EFFECT_KEYS.has(key)) {
        utility = formatArbitraryEffect(key, value);
    } else if (key === 'textShadow') utility = formatTextShadow(value);
    else if (key === 'textShadowColor') {
        utility = formatShadowFamilyColor(key, 'text-shadow', value);
    } else if (isGradientPositionKey(key)) {
        utility = formatGradientPosition(key, value);
    }
    if (utility === null) return false;
    classes.push(`${prefix}${utility}`);
    return true;
}

/**
 * Formats a shadow-family color utility. A bare `X-(--c)` would set the shadow
 * VALUE, not its color; the `color:` hint from `CSS_VAR_TYPE_HINTS` keeps the
 * var on the family's `--tw-*-shadow-color` slot.
 */
function formatShadowFamilyColor(key: string, base: string, value: string): string | null {
    const typed = typedVariableValue(key, value);
    return typed ? `${base}-${typed}` : null;
}

/** Formats string-valued filters and scale without numeric coercion. */
function formatArbitraryEffect(key: string, value: string): string {
    // The two keywords `scale` serves by name; any other value is a number.
    if (key === 'scale' && (value === '3d' || value === 'none')) return `scale-${value}`;
    const property = key.startsWith('backdrop') ? `backdrop-${key.slice(8).toLowerCase()}` : key;
    if (value.startsWith('--')) return `${property}-(${value})`;
    // A signed custom property hoists its sign, as on every other key:
    // `-scale-(--v)`, where `scale-[-(--v)]` wrote `scale: -(--v)`.
    if (value.startsWith('-(')) return `-${property}-${value.slice(1)}`;
    return `${property}-[${value}]`;
}

/** Formats a text-shadow utility. */
function formatTextShadow(value: string): string {
    if (value === 'none') return 'text-shadow-none';
    if (bracketsCssWideKeyword('textShadow', 'text-shadow', value)) return `text-shadow-[${value}]`;
    return needsArbitraryBrackets(value)
        ? `text-shadow-[${normalizeArbitraryValue(value)}]`
        : buildGenericStringClass('textShadow', 'text-shadow', value, '');
}

/** Formats a string-valued gradient stop position. */
function formatGradientPosition(key: string, value: string): string {
    const property = key.replace('Pos', '');
    const typed = typedVariableValue(key, value);
    if (typed) return `${property}-${typed}`;
    if (/^\d+%$/.test(value)) return `${property}-${value}`;
    // Tailwind reads bracketed text that would not need a bracket anywhere
    // else as the stop colour (`from-[red]`); the hint keeps it the position.
    // Rust: the string arm of `lower.rs`.
    const hint = needsArbitraryBrackets(value) ? '' : 'length:';
    return `${property}-[${hint}${value}]`;
}

/** Formats background image keywords, gradients, variables, and URLs. */
function formatBackgroundImage(rawValue: string): string {
    const value = trimWhiteSpace(rawValue);
    if (value === 'none') return 'bg-none';
    // A CSS-wide keyword is the property's value, never a URL: the `image:`
    // hint sets `background-image` to it, as `format_bg_img_string` does.
    if (CSS_WIDE_KEYWORDS.has(value)) return `bg-[image:${value}]`;
    const typed = typedVariableValue('bgImg', value);
    if (typed) return `bg-${typed}`;
    const normalized = value.startsWith('-') ? value.slice(1) : value;
    // Any CSS function other than url() is an arbitrary image value, so it goes
    // in brackets verbatim. This covers every gradient function — they open
    // with the same `linear-`/`radial`/`conic` the KEYWORDS do, and reading one
    // as a keyword produced `bg-linear-gradient(…)`, which Tailwind does not
    // serve, while letting it fall to the url() default wrapped it into
    // `url(linear-gradient(…))`, which is a broken URL rather than a gradient.
    if (normalized.includes('(') && !normalized.startsWith('url(')) {
        return `bg-[${normalizeArbitraryValue(value)}]`;
    }
    if (isBackgroundGradientString(normalized)) {
        const mapped = normalized.startsWith('gradient-to-')
            ? normalized.replace('gradient-to-', 'linear-to-')
            : normalized;
        return value.startsWith('-') ? `-bg-${mapped}` : `bg-${mapped}`;
    }
    if (value.startsWith('url(')) return `bg-[${value}]`;
    return `bg-[url(${value})]`;
}

/**
 * Mask keys whose value IS the Tailwind suffix, with no rename or arbitrary
 * form to consider. Everything else in the mask family needs a formatter,
 * because Tailwind either renames the keyword (`match-source` → `mask-match`)
 * or moves an arbitrary value under a longer prefix (`mask-size-[50%]`), and a
 * blanket `mask-${value}` emitted a class Tailwind does not serve.
 */
const SIMPLE_MASK_KEYS = new Set(['maskComposite']);

/** Bare `mask-<keyword>` positions; anything else is an arbitrary position. */
const MASK_POSITION_KEYWORDS: ReadonlySet<string> = new Set([
    'center',
    'top',
    'bottom',
    'left',
    'right',
    'top-left',
    'top-right',
    'bottom-left',
    'bottom-right',
]);

/**
 * Collects background position/size/repeat and simple mask utilities.
 *
 * The important modifier is split off before any formatter reads the value,
 * as the engine's `format_static_class` does for every key: a formatter that
 * compares keywords would otherwise miss `repeat!` and bracket `50%!`.
 */
function collectBackgroundMaskProperty(
    key: string,
    value: string,
    prefix: string,
    classes: string[],
): boolean {
    let utility: string | null = null;
    if (key === 'bgPos') utility = formatBackgroundPosition(value);
    else if (key === 'bgSize') utility = formatBackgroundSize(value);
    else if (key === 'bgRepeat' || key === 'backgroundRepeat') {
        utility = formatBackgroundRepeat(value);
    } else if (key === 'mask' && isMaskLayerValue(value)) {
        warnMaskLayerValue(value);
        return true;
    } else if (key === 'maskRepeat') utility = formatMaskRepeat(value);
    else if (key === 'maskType') utility = `mask-type-${value}`;
    else if (key === 'maskSize') utility = formatMaskSize(value);
    else if (key === 'maskPos') utility = formatMaskPosition(value);
    else if (key === 'maskMode') utility = formatMaskMode(value);
    else if (key === 'maskClip') utility = formatMaskClip(value);
    else if (SIMPLE_MASK_KEYS.has(key)) utility = `mask-${value}`;
    if (utility === null) return false;
    classes.push(`${prefix}${utility}`);
    return true;
}

/**
 * Formats a background-position value. `bg-(--x)` is a background colour,
 * so a custom property takes the `position:` hint every Tailwind v4 serves.
 */
function formatBackgroundPosition(value: string): string {
    const typed = typedVariableValue('bgPos', value);
    if (typed) return `bg-${typed}`;
    return value.includes('_') || needsArbitraryBrackets(value)
        ? `bg-[${normalizeArbitraryValue(value)}]`
        : buildGenericStringClass('bgPos', 'bg', value, '');
}

/**
 * Formats a background-size value. The `length:` hint inside `bg-[…]` /
 * `bg-(…)` is served on every Tailwind v4; `bg-size-*` exists from 4.1 only.
 */
function formatBackgroundSize(value: string): string {
    if (value === 'auto' || value === 'cover' || value === 'contain') return `bg-${value}`;
    const typed = typedVariableValue('bgSize', value);
    if (typed) return `bg-${typed}`;
    return `bg-[length:${normalizeArbitraryValue(value)}]`;
}

/** Formats a background-repeat value. */
function formatBackgroundRepeat(value: string): string {
    if (value === 'repeat') return 'bg-repeat';
    if (value === 'no-repeat') return 'bg-no-repeat';
    const suffix = value.startsWith('repeat-') ? value.slice(7) : value;
    return `bg-repeat-${suffix}`;
}

/**
 * Formats a mask-repeat value. `space` and `round` keep the `mask-repeat-`
 * prefix; only `repeat`/`no-repeat`/`repeat-x`/`repeat-y` are bare.
 */
function formatMaskRepeat(value: string): string {
    if (value === 'repeat') return 'mask-repeat';
    if (value === 'no-repeat') return 'mask-no-repeat';
    if (value === 'space' || value === 'round') return `mask-repeat-${value}`;
    return `mask-${value}`;
}

/** Formats a mask-size value, mirroring `formatBackgroundSize`. */
function formatMaskSize(value: string): string {
    if (value === 'auto' || value === 'cover' || value === 'contain') return `mask-${value}`;
    if (value.startsWith('--')) return `mask-size-(${value})`;
    return `mask-size-[${normalizeArbitraryValue(value)}]`;
}

/** Formats a mask-position value, mirroring `formatBackgroundPosition`. */
function formatMaskPosition(value: string): string {
    if (MASK_POSITION_KEYWORDS.has(value)) return `mask-${value}`;
    if (value.startsWith('--')) return `mask-position-(${value})`;
    return `mask-position-[${normalizeArbitraryValue(value)}]`;
}

/** Formats a mask-mode value. Tailwind shortens `match-source` to `match`. */
function formatMaskMode(value: string): string {
    return value === 'match-source' ? 'mask-match' : `mask-${value}`;
}

// ── mask gradient slots ─────────────────────────────────────────────────────
// `mask-image` composites THREE independent layers, one per CSS variable:
//
//   mask-image: var(--tw-mask-linear), var(--tw-mask-radial), var(--tw-mask-conic)
//
// so the sz surface is three keys, one per variable. Inside the linear slot the
// angle utilities and the per-side utilities BOTH write `--tw-mask-linear`, with
// different values, so they are mutually exclusive MODES rather than composable
// fields — declaring both would silently drop one at the cascade.

/** Keys that own one `--tw-mask-*` layer. */
const MASK_SLOT_KEYS: ReadonlySet<string> = new Set(['maskLinear', 'maskRadial', 'maskConic']);

/** Legal members per slot; anything else emits nothing and deserves a warning. */
const MASK_SLOT_MEMBERS: Readonly<Record<string, readonly string[]>> = {
    maskLinear: ['angle', 'from', 'to', ...MASK_SIDES],
    maskConic: ['angle', 'from', 'to'],
    maskRadial: ['at', 'size', 'shape', 'from', 'to'],
};

/** Legal members of one linear edge object (`{ b: { from, to } }`). */
const MASK_EDGE_MEMBERS: readonly string[] = ['from', 'to'];

// Dev-only de-dup, browser included: mask values most often resolve at runtime
// via `_sz` in a prop-API component, where `window` is defined.
const warnedUnknownFields = new Set<string>();

/**
 * Warn that a structured value has a member it does not read: a mask slot, or
 * a colour object (`{ color, op }`).
 *
 * A member the builders do not recognise emits NOTHING — worse than an unknown
 * top-level key, which at least leaves a dead class in the DOM to find. The
 * slot shapes are closed (member NAMES are validated; member VALUES stay
 * unvalidated, matching the compiler's prefix-mapping design), so a typo like
 * `form` for `from` is fully detectable.
 *
 * @param owner - The slot (or `slot.edge`) whose shape was missed.
 * @param member - The unrecognised member key.
 * @param allowed - The members the owner accepts, for the message.
 */
function warnUnknownField(owner: string, member: string, allowed: readonly string[]): void {
    if (process.env.NODE_ENV !== 'production') {
        const sig = `${owner}.${member}`;
        if (warnedUnknownFields.has(sig)) return;
        warnedUnknownFields.add(sig);
        szReport({
            diagnostic: UNKNOWN_FIELD,
            args: { owner, member, allowed },
            at: szWarnLocation,
        });
    }
}

/** One gradient stop: a position, a colour, or both — they are separate vars. */
interface MaskStopValue {
    at?: string | number;
    color?: string;
    op?: number | string;
}

/**
 * Render one gradient stop into its utilities. Position and colour live in
 * DIFFERENT custom properties (`-from-position` vs `-from-color`), so a stop
 * carrying both emits two classes rather than one fused token.
 *
 * A bare CSS variable reads as a POSITION in Tailwind; a variable meant as a
 * colour needs the `(color:--x)` type hint — the same disambiguation the shadow
 * family already needs.
 *
 * @param base - Utility root, e.g. `mask-b-from`.
 * @param stop - The stop value, scalar shorthand or explicit object.
 * @returns Zero, one or two utilities.
 */
function buildMaskStopClasses(base: string, stop: unknown): string[] {
    if (stop === null || stop === undefined || stop === false) return [];
    if (typeof stop === 'number' || typeof stop === 'string') {
        return [buildMaskPositionClass(base, stop)];
    }
    if (!isRecordValue(stop)) return [];
    const value = stop as MaskStopValue;
    const out: string[] = [];
    if (value.at !== undefined && value.at !== null) {
        out.push(buildMaskPositionClass(base, value.at));
    }
    const colour = buildMaskColourClass(base, value);
    if (colour) out.push(colour);
    return out;
}

/**
 * Render a mask position scalar, including CSS custom properties. A number is
 * a multiple of `--spacing` (`mask-b-from-10`), bare like every number, its
 * sign on the utility (`-mask-b-from-2`, ADR 0042). Mirrors the mask stop arm
 * of `lower.rs`.
 */
function buildMaskPositionClass(base: string, written: unknown): string {
    const value = memberValue(written);
    if (typeof value === 'number') {
        return numericUtility(base, value);
    }
    const text = String(value);
    return text.startsWith('--') ? `${base}-(${text})` : `${base}-${text}`;
}

/**
 * Render the colour half of an explicit mask stop. `op` is written as a colour
 * object's is ({@link formatOpacity}); one that is no opacity leaves the colour
 * alone and is reported under the stop's member (`from`, `to`).
 */
function buildMaskColourClass(base: string, value: MaskStopValue): string | null {
    if (typeof value.color !== 'string' || !value.color) return null;
    const colour = value.color.startsWith('--') ? `(color:${value.color})` : value.color;
    let opacity = '';
    if (value.op !== undefined && value.op !== null) {
        const written = opacityModifier(base.slice(base.lastIndexOf('-') + 1), value.op);
        if (written !== undefined) opacity = `/${written}`;
    }
    return `${base}-${colour}${opacity}`;
}

/**
 * Build every utility for one mask slot.
 *
 * @param slotKey - `maskLinear`, `maskRadial` or `maskConic`.
 * @param value - The slot object.
 * @returns The utilities, in declaration order.
 */
function buildMaskSlotClasses(slotKey: string, value: Record<string, unknown>): string[] {
    warnUnknownMaskMembers(slotKey, value, MASK_SLOT_MEMBERS[slotKey] as readonly string[]);
    if (slotKey === 'maskRadial') return buildMaskRadialClasses(value);
    const family = slotKey === 'maskConic' ? 'conic' : 'linear';
    const out = [
        ...buildMaskAngleClasses(family, value.angle),
        ...buildMaskStopClasses(`mask-${family}-from`, value.from),
        ...buildMaskStopClasses(`mask-${family}-to`, value.to),
    ];
    if (family === 'linear') out.push(...buildLinearMaskEdgeClasses(slotKey, value));
    return out;
}

/** Warn once for every member outside a mask object's closed vocabulary. */
function warnUnknownMaskMembers(
    owner: string,
    value: Record<string, unknown>,
    allowed: readonly string[],
): void {
    for (const member of Object.keys(value)) {
        if (!allowed.includes(member)) warnUnknownField(owner, member, allowed);
    }
}

/** Render a linear/conic angle scalar. */
function buildMaskAngleClasses(family: string, written: unknown): string[] {
    const angle = memberValue(written);
    if (typeof angle === 'number') return [numericUtility(`mask-${family}`, angle)];
    if (typeof angle !== 'string' || !angle) return [];
    return [angle.startsWith('--') ? `mask-${family}-(${angle})` : `mask-${family}-${angle}`];
}

/** Render all directional stop groups belonging to a linear mask. */
function buildLinearMaskEdgeClasses(slotKey: string, value: Record<string, unknown>): string[] {
    const out: string[] = [];
    for (const side of MASK_SIDES) {
        const edge = value[side];
        if (!isRecordValue(edge)) continue;
        warnUnknownMaskMembers(`${slotKey}.${side}`, edge, MASK_EDGE_MEMBERS);
        out.push(
            ...buildMaskStopClasses(`mask-${side}-from`, edge.from),
            ...buildMaskStopClasses(`mask-${side}-to`, edge.to),
        );
    }
    return out;
}

/**
 * Build the radial slot. `at`, `size` and `shape` each write their own
 * `--tw-mask-radial-*` variable, so they compose with the stops and with each
 * other rather than competing.
 *
 * @param value - The `maskRadial` object.
 * @returns The utilities, in declaration order.
 */
function buildMaskRadialClasses(value: Record<string, unknown>): string[] {
    const out: string[] = [];
    if (typeof value.at === 'string' && value.at) out.push(`mask-radial-at-${value.at}`);
    if (typeof value.size === 'string' && value.size) out.push(`mask-radial-${value.size}`);
    if (value.shape === 'circle' || value.shape === 'ellipse') out.push(`mask-${value.shape}`);
    out.push(
        ...buildMaskStopClasses('mask-radial-from', value.from),
        ...buildMaskStopClasses('mask-radial-to', value.to),
    );
    return out;
}

/**
 * Whether a `mask` value names one of the gradient LAYERS rather than an image.
 *
 * The layers moved to `maskLinear` / `maskRadial` / `maskConic`, which own the
 * `--tw-mask-<layer>` variables. `mask` now carries only a direct mask-image:
 * `none`, a `url(…)`, a CSS variable, or an arbitrary value.
 *
 * @param value - The raw `mask` value.
 * @returns True when the value belongs to a layer key.
 */
function isMaskLayerValue(value: string): boolean {
    // A CSS function is an arbitrary mask-image, not a layer name:
    // `linear-gradient(…)` shares the `linear-` opening but compiles to
    // `mask-[linear-gradient(…)]` and must keep working.
    if (value.includes('(')) return false;
    const bare = value.startsWith('-') ? value.slice(1) : value;
    return /^(linear|radial|conic)(-|$)/.test(bare);
}

/** Layer value → the key that now owns it. */
const MASK_LAYER_KEY_BY_FAMILY: Readonly<
    Record<string, 'maskLinear' | 'maskRadial' | 'maskConic'>
> = {
    linear: 'maskLinear',
    radial: 'maskRadial',
    conic: 'maskConic',
};

/** Layer values already warned about, so a re-render cannot spam. */
const warnedMaskLayerValues = new Set<string>();

/**
 * Warn that a `mask` layer value moved, naming the key that replaced it.
 *
 * Nothing is emitted for the value, so this is missing output (ADR 0011): it
 * prints in every mode and in the browser, once per value, and only
 * `CSSZYX_QUIET_SZ_WARNINGS` mutes it. Mask values most often resolve at
 * runtime via `_sz` in a prop-API component, which is where a first-time
 * user's migration mistake shows up. The engines render the same text with
 * the code `moved-value`.
 *
 * @param value - The `mask` value, without a trailing `!`.
 */
function warnMaskLayerValue(value: string): void {
    if (szWarningsQuiet() || warnedMaskLayerValues.has(value)) return;
    warnedMaskLayerValues.add(value);
    const bare = value.startsWith('-') ? value.slice(1) : value;
    const family = /^(linear|radial|conic)/.exec(bare)?.[1] as string;
    const args = {
        form: 'mask-layer',
        key: 'mask',
        value,
        layerKey: MASK_LAYER_KEY_BY_FAMILY[family],
    } as const;
    if (process.env.NODE_ENV !== 'production') {
        szReport({ diagnostic: MOVED_VALUE, args, at: szWarnLocation });
    } else {
        console.warn(
            `[csszyx] moved-value: ${JSON.stringify(args)} https://csszyx.com/e/moved-value`,
        );
    }
}

/**
 * Formats a mask-clip value. Every box keyword takes the `mask-clip-` prefix
 * EXCEPT `no-clip`, which Tailwind spells without it.
 */
function formatMaskClip(value: string): string {
    return value === 'no-clip' ? 'mask-no-clip' : `mask-clip-${value}`;
}

/** Collects content, transition, and drop-shadow utilities. */
function collectContentBorderProperty(
    key: string,
    value: string,
    prefix: string,
    classes: string[],
): boolean {
    let utility: string | null = null;
    if (key === 'alignContent') utility = `content-${value}`;
    else if (key === 'content') utility = formatContentValue(value);
    else if (key === 'dropShadowColor') {
        utility = formatShadowFamilyColor(key, 'drop-shadow', value);
    }
    if (utility === null) return false;
    classes.push(`${prefix}${utility}`);
    return true;
}

/** Formats CSS generated-content values. */
function formatContentValue(value: string): string {
    if (value === 'none') return 'content-none';
    if (value.startsWith('--')) return `content-(${value})`;
    const inner =
        value.startsWith('"') && value.endsWith('"') && value.length >= 2
            ? `'${value.slice(1, -1)}'`
            : value;
    return `content-[${inner}]`;
}

const COMPLEX_TRANSFORM_KEYS = new Set([
    'origin',
    'ease',
    'animate',
    'filter',
    'backdropFilter',
    'dropShadow',
]);
const STANDARD_PERSPECTIVE = new Set(['none', 'normal', 'dramatic', 'midrange']);
const STANDARD_PERSPECTIVE_ORIGINS = new Set([
    'center',
    'top',
    'right',
    'bottom',
    'left',
    'top-left',
    'top-right',
    'bottom-left',
    'bottom-right',
]);

/** Collects complex transform, perspective, and backface string utilities. */
function collectTransformStringProperty(
    key: string,
    value: string,
    prefix: string,
    classes: string[],
): boolean {
    let utility: string | null = null;
    if (COMPLEX_TRANSFORM_KEYS.has(key) && isComplexUtilityValue(value)) {
        utility = `${PROPERTY_MAP[key]}-[${normalizeArbitraryValue(value)}]`;
    } else if (key === 'perspective') utility = formatPerspective(value);
    else if (key === 'perspectiveOrigin') utility = formatPerspectiveOrigin(value);
    if (utility === null) return false;
    classes.push(`${prefix}${utility}`);
    return true;
}

/** Returns whether a utility value requires arbitrary brackets. */
function isComplexUtilityValue(value: string): boolean {
    return (
        needsArbitraryBrackets(value) ||
        value.includes('(') ||
        value.includes('_') ||
        value.includes('%')
    );
}

/** Formats a perspective utility. */
function formatPerspective(value: string): string {
    if (STANDARD_PERSPECTIVE.has(value)) return `perspective-${value}`;
    if (bracketsCssWideKeyword('perspective', 'perspective', value)) {
        return `perspective-[${value}]`;
    }
    if (value.startsWith('--')) return `perspective-(${value})`;
    return needsArbitraryBrackets(value)
        ? `perspective-[${normalizeArbitraryValue(value)}]`
        : buildGenericStringClass('perspective', 'perspective', value, '');
}

/** Formats a perspective-origin utility. */
function formatPerspectiveOrigin(value: string): string {
    if (STANDARD_PERSPECTIVE_ORIGINS.has(value)) return `perspective-origin-${value}`;
    if (value.startsWith('--')) return `perspective-origin-(${value})`;
    return `perspective-origin-[${normalizeArbitraryValue(value)}]`;
}

// Runtime lowering has no source location, and server-side rendering lowers
// the same object on every request: one report per message says it all.
// Capped like the runtime's `devWarn` cache: a key built from data would grow
// it for as long as the server runs, so admission stops at the cap and one
// line says so, rather than clearing and printing the flood again.
const UNKNOWN_SZ_PROPERTY_WARNINGS_MAX = 512;
const _warnedUnknownSzProperties = new Set<string>();
let _announcedUnknownSzPropertyCap = false;

/**
 * Whether a report of `token` is admitted: the first time it is seen, and
 * while the cache is under its cap. The report that meets the cap announces
 * it, once.
 *
 * @param token - The key and place the report is for.
 * @returns Whether to print it.
 */
function admitUnknownSzPropertyWarning(token: string): boolean {
    if (_warnedUnknownSzProperties.has(token)) return false;
    if (_warnedUnknownSzProperties.size >= UNKNOWN_SZ_PROPERTY_WARNINGS_MAX) {
        if (!_announcedUnknownSzPropertyCap) {
            _announcedUnknownSzPropertyCap = true;
            // Printed, not kept: the line is about the console, not the app,
            // so `__csszyx_dev.reports()` holds only the app's reports.
            console.warn(
                szRender({
                    diagnostic: DIAGNOSTICS_CAPPED,
                    args: { form: 'unknown-keys', count: UNKNOWN_SZ_PROPERTY_WARNINGS_MAX },
                }),
            );
        }
        return false;
    }
    _warnedUnknownSzProperties.add(token);
    return true;
}

/**
 * Report a key that lowers to no supported utility, under the code its
 * spelling decides: an alias or a split shorthand (`canonical-key`, in the
 * form its key takes), a numeric key (`numeric-key`), or any other
 * (`unknown-key`, with the known key it is most likely a typo of). A removed
 * key never reaches here: `collectTransformProperty` reports it first. The
 * unknown key's class is not dropped: it is lowered as a literal class exactly
 * like a known one, and a project can serve it with `@utility`, so the line
 * says it styles nothing rather than that it is ignored.
 *
 * @param key - The key.
 * @param at - Where it is written.
 */
function reportUnknownSzProperty(key: string, at: string | undefined): void {
    const form = own(SUGGESTION_MAP, key) ? 'alias' : own(SPLIT_SHORTHAND_KEYS, key);
    if (form !== undefined) {
        szReport({ diagnostic: CANONICAL_KEY, args: { form, key }, at });
    } else if (/^\d+(?:\.\d+)?$/.test(key)) {
        szReport({ diagnostic: NUMERIC_KEY, args: { key }, at });
    } else {
        const suggestion = suggestSzKey(key);
        szReport({
            diagnostic: UNKNOWN_KEY,
            args: suggestion === null ? { key } : { key, suggestion },
            at,
        });
    }
}

/**
 * Warns when a fallback key cannot produce a supported sz utility. Callers
 * check {@link isKnownSzPropertyKey} first, so known keys pay no
 * `process.env` read.
 */
function warnUnknownSzProperty(key: string, szProp: SzObject): void {
    if (process.env.NODE_ENV !== 'production' && szNodeWarningsUnmuted()) {
        // One report per key and place: the key decides the code, and a located
        // build reports each file it meets.
        if (!admitUnknownSzPropertyWarning(`${key}\u0000${szWarnLocation ?? ''}`)) return;
        reportUnknownSzProperty(key, szWarnLocation ?? runtimeSzWarnContext(szProp));
        if (!szWarnLocation) hintProjectScanOnce();
    }
}

/**
 * Returns whether a key belongs to any supported property or variant family.
 *
 * @internal Used by csszyx's own packages; not a stable API.
 */
export function isKnownSzPropertyKey(key: string): boolean {
    return Boolean(
        own(PROPERTY_MAP, key) ||
            KNOWN_SPECIAL_PROPERTIES.has(key) ||
            BOOLEAN_SHORTHANDS.has(key) ||
            own(SNAP_DIRECT_MAP, key) ||
            isGradientPositionKey(key) ||
            key.startsWith('--') ||
            key.startsWith('[') ||
            key.startsWith('@') ||
            KNOWN_VARIANTS.has(key) ||
            SPECIAL_VARIANTS.has(key) ||
            variantStringPrefix(key) !== null ||
            key === 'min' ||
            key === 'max',
    );
}

/** Builds the fallback class for a string-valued property. */
function buildGenericStringClass(
    rawKey: string,
    key: string,
    value: string,
    prefix: string,
): string {
    const finalValue = normalizeGenericStringValue(rawKey, key, value);
    // The minus belongs on the UTILITY, after any variant prefix:
    // hover:-translate-x-full, never -hover:translate-x-full (a selector
    // Tailwind never generates). Hoisted on every key, as the engine does:
    // `-X-v` is Tailwind's spelling on every v4, and whether the project's
    // Tailwind serves it is the build-time oracle's verdict, not the runtime's.
    return finalValue.startsWith('-')
        ? `${prefix}-${key}-${finalValue.substring(1)}`
        : `${prefix}${key}-${finalValue}`;
}

/**
 * The `<prefix>-<keyword>` utilities Tailwind 4 serves by name for a CSS-wide
 * keyword. Measured against the design system of Tailwind 4.3: every other
 * prefix serves the keyword only bracketed, or not at all. The engine reads
 * this table through the generated Rust tables.
 * @internal Used by csszyx's own packages; not a stable API.
 */
export const CSS_WIDE_KEYWORD_UTILITIES: ReadonlySet<string> = new Set([
    'bg-inherit',
    'from-inherit',
    'via-inherit',
    'to-inherit',
    'border-inherit',
    'border-t-inherit',
    'border-r-inherit',
    'border-b-inherit',
    'border-l-inherit',
    'border-x-inherit',
    'border-y-inherit',
    'border-s-inherit',
    'border-e-inherit',
    'border-bs-inherit',
    'border-be-inherit',
    'divide-inherit',
    'outline-inherit',
    'ring-inherit',
    'ring-offset-inherit',
    'inset-ring-inherit',
    'text-inherit',
    'decoration-inherit',
    'shadow-inherit',
    'inset-shadow-inherit',
    'text-shadow-inherit',
    'drop-shadow-inherit',
    'caret-inherit',
    'accent-inherit',
    'fill-inherit',
    'stroke-inherit',
    'scrollbar-thumb-inherit',
    'scrollbar-track-inherit',
    'flex-initial',
    'shadow-initial',
    'inset-shadow-initial',
    'text-shadow-initial',
    'duration-initial',
    'ease-initial',
]);

/**
 * Whether a CSS-wide keyword on this key needs the arbitrary form.
 *
 * Elsewhere the bracket would set another property sharing the prefix
 * (`bg-[inherit]` is a colour, not a position) or an invalid value
 * (`blur(inherit)`), so the keyword is left as written and the build reports
 * it as a class with no CSS. Which keys take it is the `w` column of the
 * generated capability table: a spelling convention from the Tailwind this
 * repo pins, gated across Tailwind versions in this repo's CI.
 *
 * @param rawKey - The sz key as written.
 * @param prefix - The utility prefix (`p`, `perspective`).
 * @param value - The value written.
 * @returns True when the value is a CSS-wide keyword Tailwind does not serve
 *          by name here and the bracket sets the key's own property.
 */
function bracketsCssWideKeyword(rawKey: string, prefix: string, value: string): boolean {
    return (
        CSS_WIDE_KEYWORDS.has(value) &&
        !CSS_WIDE_KEYWORD_UTILITIES.has(`${prefix}-${value}`) &&
        capabilityRow(rawKey)?.includes(SZ_CAP_CSS_WIDE_BRACKET) === true
    );
}

/** Normalizes string values into Tailwind utility suffix syntax. */
function normalizeGenericStringValue(rawKey: string, key: string, value: string): string {
    // `ring: 'none'` reads like CSS, but Tailwind spells the zero ring
    // `ring-0` — `ring-none` styles nothing.
    if (rawKey === 'ring' && value === 'none') return '0';
    // Tailwind's font-features utility is functional-only: bare
    // `font-features-normal` styles nothing while `font-features-[normal]`
    // compiles.
    if (rawKey === 'fontFeatures' && value === 'normal') return '[normal]';
    if (bracketsCssWideKeyword(rawKey, key, value)) return `[${value}]`;
    const typed = typedVariableValue(rawKey, value);
    if (typed) return typed;
    if (isArbitraryFunctionValue(value)) return `[${normalizeArbitraryValue(value)}]`;
    if (value.startsWith('--')) return `(${value})`;
    if (value.startsWith('var(')) return `[${normalizeArbitraryValue(value)}]`;
    const ratio = normalizeRatioValue(rawKey, key, value);
    if (ratio) return ratio;
    if (
        needsArbitraryBrackets(value) ||
        /^\d+\.\d+%$/.test(value) ||
        // A grid line name (`[a]_1fr`) or tracks spelled with `_`
        // (`1fr_2fr`): no bare class carries either.
        (GRID_LINE_NAME_KEYS.has(rawKey) && isGridTrackList(value))
    ) {
        return `[${normalizeArbitraryValue(value)}]`;
    }
    return value;
}

/** Whether Tailwind needs a function-like value in arbitrary brackets. */
function isArbitraryFunctionValue(value: string): boolean {
    // `--spacing(4)` calls a function; `--v,calc(1px)` is a custom property
    // with a fallback, which `(--v,calc(1px))` reads as `var(--v,calc(1px))`.
    return isTailwindBuildFunction(value) || /^--[\w-]+\(/.test(value);
}

/** Normalize fraction and aspect-ratio strings without widening other props. */
function normalizeRatioValue(rawKey: string, key: string, value: string): string | null {
    if (/^\d+\/\d+$/.test(value)) {
        if (FRACTION_SUPPORTED_PROPS.has(rawKey)) return value;
        // A spacing key with no fraction utilities writes the class a
        // Tailwind author would and is reported; any other key brackets it
        // (`row-[1/3]` is `grid-row: 1/3`). Mirrors the bare-fraction arm of
        // `format_static_class_value`.
        if (!isSpacingFraction(rawKey, value)) return `[${value}]`;
        warnSpacingFraction(rawKey, value);
        return value;
    }
    // A signed ratio keeps its sign in the bracket, as `is_decimal_ratio` reads it.
    if (key !== 'aspect' || !/^-?\d+(?:\.\d+)?\/\d+(?:\.\d+)?$/.test(value)) return null;
    return `[${value}]`;
}

/** Indexed text-size utility eligible for a matching leading utility. */
interface TextSizeEntry {
    index: number;
    prefix: string;
    size: string;
}

/** Indexed leading utility eligible for a matching text-size utility. */
interface LeadingEntry {
    index: number;
    prefix: string;
    value: string;
}

const TEXT_SIZE_BASE_RE = /^text-(xs|sm|base|lg|[2-9]?xl|\[[^\]]+\])$/;

/** How a bracket value that is certainly a length starts. */
const FONT_SIZE_VALUE_START = /^(?:[\d.]|(?:calc|clamp|min|max)\()/;

/**
 * Whether a `text-` size matched by {@link TEXT_SIZE_BASE_RE} is a font size a
 * `leading-` class can fold into. A bracket value counts only when it is a
 * length for certain: a digit or a point first, or a length function. A
 * `length:` hint never reaches here: the variant prefix is cut at the last
 * `:`, so `text-[length:var(--s)]` stays apart from its leading class. `text-[#f00]` is a colour to Tailwind, and `text-[#f00]/6`
 * would be that colour at 6% opacity with no line-height. So is
 * `text-(--brand)`, which is why no value in parentheses folds. Mirrors
 * `is_font_size_value` in `lower.rs`.
 *
 * @param size - What follows `text-`.
 * @returns Whether it is a font size.
 */
function isFontSize(size: string): boolean {
    return !size.startsWith('[') || FONT_SIZE_VALUE_START.test(size.slice(1, -1));
}
const LEADING_BASE_RE = /^leading-(.+)$/;

/** Merges compatible text-size and line-height utilities with equal prefixes. */
function mergeTextSizeAndLeading(classes: string[]): string[] {
    const textEntries: TextSizeEntry[] = [];
    const leadingEntries: LeadingEntry[] = [];
    for (let index = 0; index < classes.length; index++) {
        collectTextLeadingEntry(classes[index], index, textEntries, leadingEntries);
    }
    if (textEntries.length === 0 || leadingEntries.length === 0) return classes;

    const mergedClasses = [...classes];
    const removeIndices = new Set<number>();
    for (const textEntry of textEntries) {
        const leadingEntry = findMatchingLeading(textEntry.prefix, leadingEntries, removeIndices);
        if (!leadingEntry) continue;
        mergedClasses[textEntry.index] =
            `${textEntry.prefix}text-${textEntry.size}/${leadingEntry.value}`;
        removeIndices.add(leadingEntry.index);
    }
    return removeIndices.size === 0
        ? classes
        : mergedClasses.filter((_, index) => !removeIndices.has(index));
}

/** Indexes one utility when it is a mergeable text-size or leading class. */
function collectTextLeadingEntry(
    className: string,
    index: number,
    textEntries: TextSizeEntry[],
    leadingEntries: LeadingEntry[],
): void {
    const lastColon = className.lastIndexOf(':');
    // Only a `text-` or `leading-` utility can merge; every other class is
    // passed over before its prefix is cut out or a pattern is run.
    if (
        !className.startsWith('text-', lastColon + 1) &&
        !className.startsWith('leading-', lastColon + 1)
    ) {
        return;
    }
    const prefix = lastColon === -1 ? '' : className.slice(0, lastColon + 1);
    const base = lastColon === -1 ? className : className.slice(lastColon + 1);
    const textMatch = TEXT_SIZE_BASE_RE.exec(base);
    if (textMatch && isFontSize(textMatch[1]))
        textEntries.push({ index, prefix, size: textMatch[1] });
    const leadingMatch = LEADING_BASE_RE.exec(base);
    if (leadingMatch) leadingEntries.push({ index, prefix, value: leadingMatch[1] });
}

/** Finds the first unconsumed leading utility with the requested prefix. */
function findMatchingLeading(
    prefix: string,
    entries: LeadingEntry[],
    consumedIndices: Set<number>,
): LeadingEntry | undefined {
    return entries.find(entry => entry.prefix === prefix && !consumedIndices.has(entry.index));
}

/**
 * Each class one value lowered to, as one class: a space inside a value
 * becomes `_`, as Tailwind reads it in an arbitrary value. Written raw,
 * `brightness: 'calc(1 + 2)'` split the attribute into three names that style
 * nothing, and `display: 'flex hidden'` into two that do. Mirrors
 * `one_class_each`.
 *
 * @param classes - The classes, one per entry.
 * @returns The same, none holding a space.
 */
function oneClassEach(classes: string[]): string[] {
    return classes.map(oneClass);
}

/** One object's classes, each one class, merged and with the empty ones dropped. */
function finalizeClasses(classes: string[]): string[] {
    return mergeTextSizeAndLeading(oneClassEach(classes)).filter(Boolean);
}

/**
 * An object member's value as the lowering reads it: a string that spells a
 * decimal (`'-45'`, `'.5'`) is its number, as a numeric string is on a key
 * (ADR 0037 §1), so it reaches {@link numericUtility} like the number does.
 * Mirrors `member_number` in `lower.rs`.
 *
 * @param value - The member's value as written.
 * @returns The number, or the value unchanged.
 */
function memberValue<T>(value: T): T | number {
    return typeof value === 'string' && NUMERIC_STRING.test(value) ? Number(value) : value;
}

/**
 * Every number a key writes is spelled here, so the sign and a number past
 * finite follow one rule on every key: bare, the sign on the utility (`-p-2`,
 * Tailwind's spelling on every v4), printed as JavaScript prints it. csszyx
 * never brackets a number (ADR 0042); whether the class has CSS is the
 * project's Tailwind's answer, and a custom number is the author's `'[…]'`.
 * Mirrors `numeric_utility` in `lower.rs`.
 *
 * @param root - The utility without its value, e.g. `p`, `to`, `mask-b-from`.
 * @param value - The number.
 * @param unit - `%` for a gradient stop (`to-50%`, `-to-4%`).
 * @returns The utility, without a variant prefix.
 */
function numericUtility(root: string, value: number, unit = ''): string {
    return value < 0 ? `-${root}-${-value}${unit}` : `${root}-${value}${unit}`;
}

/** Collects the scalar property forms that remain after specialized dispatch. */
function collectFallbackProperty(
    rawKey: string,
    key: string,
    value: unknown,
    prefix: string,
    szProp: SzObject,
    classes: string[],
): void {
    if (!isKnownSzPropertyKey(rawKey)) warnUnknownSzProperty(rawKey, szProp);
    if (/^\d+(?:\.\d+)?$/.test(rawKey)) return;
    if (value === true) {
        const utility = BOOLEAN_SHORTHANDS.has(rawKey) ? own(BOOLEAN_TO_CLASS, rawKey) || key : key;
        classes.push(`${prefix}${utility}`);
        return;
    }
    if (rawKey === 'animationDelay') {
        // An object took the object arm before reaching here.
        classes.push(`${prefix}[animation-delay:${animationDelayValue(value as SzLiteral)}]`);
        return;
    }
    if (typeof value === 'number') collectNumericProperty(rawKey, key, value, prefix, classes);
    else if (typeof value === 'string') collectStringProperty(rawKey, key, value, prefix, classes);
}

/**
 * The declaration value `animationDelay` writes, which Tailwind has no utility
 * for: a number is milliseconds, and a variable is `var()`, as `--x` reads on
 * every key (`animation-delay: --x` is no value). Mirrors
 * `animation_delay_value`.
 *
 * @param value - The value as written.
 * @returns The `animation-delay` value.
 */
function animationDelayValue(value: SzLiteral): string {
    if (typeof value === 'number') return `${value}ms`;
    const text = String(value);
    return text.startsWith('--') && !text.includes('(') ? `var(${text})` : text;
}

/**
 * The number arm of the fallback.
 *
 * @param rawKey - The sz key as written.
 * @param key - The mapped Tailwind prefix.
 * @param value - The number.
 * @param prefix - The variant prefix in effect.
 * @param classes - Where the class goes.
 */
function collectNumericProperty(
    rawKey: string,
    key: string,
    value: number,
    prefix: string,
    classes: string[],
): void {
    // The class a Tailwind author writes by hand (ADR 0042): csszyx never
    // brackets a number; whether the class has CSS is `dead-class`'s answer.
    if (isDeadSpacingStep(rawKey, value)) warnDeadSpacingStep(rawKey, value);
    classes.push(`${prefix}${numericUtility(key, value)}`);
}

/**
 * The string arm of the fallback: a class only when the pair can have CSS.
 *
 * @param rawKey - The sz key as written.
 * @param key - The mapped Tailwind prefix.
 * @param value - The string value.
 * @param prefix - The variant prefix in effect.
 * @param classes - Where the class goes.
 */
function collectStringProperty(
    rawKey: string,
    key: string,
    value: string,
    prefix: string,
    classes: string[],
): void {
    if (isBorderSideStyleValue(rawKey, value)) {
        warnBorderSideStyle(rawKey, value);
        return;
    }
    classes.push(buildGenericStringClass(rawKey, key, value, prefix));
}

/** Routes object-valued properties to CSS, color, gradient, or variant handling. */
function collectObjectProperty(
    rawKey: string,
    value: unknown,
    prefix: string,
    classes: string[],
): boolean {
    if (rawKey === 'css') {
        if (isRecordValue(value)) appendArbitraryCss(value, prefix, classes);
        return true;
    }
    if (!isRecordValue(value)) return false;
    if (rawKey === 'bgImg') {
        const gradient = buildBackgroundGradientClass(value as BackgroundGradientValue);
        if (gradient) classes.push(`${prefix}${gradient}`);
        return true;
    }
    if (MASK_SLOT_KEYS.has(rawKey)) {
        for (const utility of buildMaskSlotClasses(rawKey, value)) {
            classes.push(`${prefix}${utility}`);
        }
        return true;
    }
    // A value object only when its member is a string, as `value_member` reads it.
    const member = valueMember(rawKey, value);
    if (member !== undefined) {
        const className = valueObjectClass(rawKey, member, value, prefix);
        if (className) classes.push(className);
        return true;
    }
    if (own(PROPERTY_MAP, rawKey) !== undefined) warnPropertyObjectValue(rawKey, value);
    warnOwnedKeyVariantObject(rawKey);
    collectNestedVariant(rawKey, value as SzObject, prefix, classes);
    return true;
}

/**
 * The class a value object writes, naming each member it does not read:
 * nothing is emitted for one. A value object reads its member and `op`, as
 * `collect_unknown_color_object_members` reads it.
 *
 * @param key - The sz key holding the object.
 * @param member - The member the class is written from.
 * @param value - The value object, that member a string.
 * @param prefix - Variant prefix to prepend.
 * @returns The class, or `''`.
 */
function valueObjectClass(
    key: string,
    member: ValueMember,
    value: Record<string, unknown>,
    prefix: string,
): string {
    // Development only, the walk with it: a production bundle drops the whole
    // block, so a value object costs no key walk there.
    if (process.env.NODE_ENV !== 'production') {
        for (const name of Object.keys(value)) {
            if (name !== member && name !== 'op') warnUnknownField(key, name, [member, 'op']);
        }
    }
    return buildValueObjectClass(key, member, value, prefix);
}

/** Keys already nudged about an object in variant position (once each). */
const _warnedOwnedKeyVariants = new Set<string>();

/**
 * Warns when a key csszyx OWNS carries an object and so lowers to a class
 * prefix.
 *
 * The variant namespace is open — a project declares its own with
 * `@custom-variant`, and its breakpoints with `--breakpoint-*` in `@theme` — so
 * `{ tablet: { p: 4 } }` and `{ tablt: { p: 4 } }` are the same shape to a
 * compiler that cannot read the project's CSS. Warning on both was measured in
 * the field as worse than silence; `custom-theme-variant-keys.test.ts` locks
 * that out.
 *
 * These two are decidable: csszyx defines what they mean and neither meaning is
 * a variant. A `--*` key declares a custom property, whose value is a
 * declaration value; `container` is the boolean / `@container/name` utility.
 * @param key - The sz key holding the object.
 */
function warnOwnedKeyVariantObject(key: string): void {
    // The key test first: every nested variant reaches this line, and the
    // environment reads in the production check are the expensive half
    // (+13% on a six-variant object when it ran first).
    if (!isOwnedNonVariantKey(key)) return;
    if (
        process.env.NODE_ENV !== 'production' &&
        szNodeWarningsUnmuted() &&
        !_warnedOwnedKeyVariants.has(key)
    ) {
        _warnedOwnedKeyVariants.add(key);
        szReport({
            diagnostic: NON_VARIANT_OBJECT,
            args: { key },
            at: szWarnLocation,
        });
    }
}

/**
 * Whether csszyx owns a key's meaning and that meaning is not a variant.
 * @param key - The sz key holding an object.
 * @returns Whether an object under it is decidably wrong.
 */
function isOwnedNonVariantKey(key: string): boolean {
    return key.startsWith('--') || key === 'container';
}

/** Property keys already nudged about stray object values (once each). */
const _warnedPropertyObjects = new Set<string>();

/**
 * Test-only: clear every dev-warning de-dup set.
 *
 * The sets are process-wide by design (a prop-API component re-rendering the
 * same mistake must not spam the console), which makes any suite that asserts
 * a warning FIRES depend on no earlier test having triggered the same key.
 * Vitest's per-file isolation hides that today; a shared worker, a shuffled
 * order, or two lanes probing one key inside one file exposes it. Suites call
 * this in `beforeEach` so their assertions stand on their own.
 * @internal For tests; not a stable API.
 */
export function __resetSzWarnDedupForTests(): void {
    warnedAlignmentValues.clear();
    warnedMaskLayerValues.clear();
    warnedUnknownFields.clear();
    _warnedSpacingSteps.clear();
    _warnedBorderSideStyles.clear();
    _warnedOpacityTokens.clear();
    _warnedOpacityValues.clear();
    _warnedBracketedValues.clear();
    _warnedSlashOpacities.clear();
    _warnedPropertyObjects.clear();
    _warnedHasArguments.clear();
    _warnedClosedEnumValues.clear();
    _warnedOwnedKeyVariants.clear();
    _warnedUnservedVariants.clear();
    warnedRemovedSugar.clear();
    _warnedUnknownSzProperties.clear();
    _announcedUnknownSzPropertyCap = false;
    _warnedMovedValues.clear();
    _warnedGlobalsBeforeGroups.clear();
}

/**
 * Warns when a PROPERTY key receives an object that is not the `{ color, op }`
 * form. The lowering falls through to variant handling and emits classes like
 * `p:bg-red-500` — `p:` matches no Tailwind variant, so the styles silently
 * generate no CSS. Keys that are genuine variants (hover, sm, group…) never
 * reach here with a property meaning: PROPERTY_MAP and the variant sets are
 * disjoint (locked by test).
 * The caller checks `own(PROPERTY_MAP, key) !== undefined` first.
 * @param key - The sz key holding the object.
 * @param value - The stray object value (used to name the nested keys).
 */
function warnPropertyObjectValue(key: string, value: Record<string, unknown>): void {
    if (
        process.env.NODE_ENV !== 'production' &&
        szNodeWarningsUnmuted() &&
        !KNOWN_VARIANTS.has(key) &&
        !SPECIAL_VARIANTS.has(key) &&
        !_warnedPropertyObjects.has(key)
    ) {
        _warnedPropertyObjects.add(key);
        szReport({
            diagnostic: PROPERTY_OBJECT,
            // The first three, as the engine names them.
            args: { key, nestedKeys: Object.keys(value).slice(0, 3) },
            at: szWarnLocation,
        });
    }
}

/** Returns whether a value is a non-array object. */
function isRecordValue(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Emits arbitrary CSS declarations from the `css` escape hatch. */
function appendArbitraryCss(
    declarations: Record<string, unknown>,
    prefix: string,
    classes: string[],
): void {
    for (const [property, value] of Object.entries(declarations)) {
        if (typeof value !== 'string' && typeof value !== 'number') continue;
        classes.push(
            `${prefix}[${camelToKebab(property)}:${normalizeDeclarationValue(String(value))}]`,
        );
    }
}

/** Collects one nested special, breakpoint, container, or standard variant. */
function collectNestedVariant(
    rawKey: string,
    value: SzObject,
    prefix: string,
    classes: string[],
): void {
    const specialClasses = collectSpecialNestedVariant(rawKey, value, prefix);
    if (specialClasses !== null) {
        classes.push(...specialClasses);
        return;
    }
    if (rawKey === 'min' || rawKey === 'max') {
        collectMinMaxVariants(rawKey, value, prefix, classes);
        return;
    }
    if (rawKey.startsWith('@')) {
        collectContainerQueryVariants(rawKey, value, prefix, classes);
        return;
    }
    const variantName = isArbitraryVariant(rawKey)
        ? normalizeArbitraryVariant(rawKey)
        : getVariantPrefix(rawKey);
    const nested = nestedClasses(value, `${prefix}${variantName}:`);
    if (nested.length > 0) {
        classes.push(...nested);
        warnUnservedStateVariant(variantName, nested[0] as string);
    }
}

/** State names already reported as an unserved variant (once each). */
const _warnedUnservedVariants = new Set<string>();

/**
 * Names a bare state the Tailwind csszyx builds with serves no variant for:
 * `{ hidden: { p: 4 } }` writes `hidden:p-4`, which styles nothing.
 *
 * Only a name csszyx knows as an ARIA state (`hidden`, `expanded`), from the
 * table generated on the pinned Tailwind (`state-variants.generated.ts`):
 * every other name is an open variant a project may define with
 * `@custom-variant`, which only `csszyx check` can see. The class is still
 * emitted.
 *
 * @param variant - The variant as the class writes it.
 * @param className - The first class emitted under it, which the line names.
 */
function warnUnservedStateVariant(variant: string, className: string): void {
    if (
        process.env.NODE_ENV !== 'production' &&
        szNodeWarningsUnmuted() &&
        !_warnedUnservedVariants.has(variant)
    ) {
        const form = unservedStateVariantForm(variant);
        if (form === null) return;
        _warnedUnservedVariants.add(variant);
        szReport({
            diagnostic: UNSERVED_VARIANT,
            args: { form, variant, className },
            at: szWarnLocation,
        });
    }
}

/**
 * Suppresses a removed boolean shorthand and emits its migration warning.
 *
 * Not behind the general dev gate, which requires `typeof window ===
 * 'undefined'` and so silences the browser console: a removed shorthand
 * reaching a runtime sz object is exactly the case with no build log to read,
 * where the key is dropped and the element renders unstyled. The class is
 * missing, so it prints in production too (ADR 0011), once per key; only
 * `CSSZYX_QUIET_SZ_WARNINGS` mutes it.
 *
 * @param rawKey - The authored sz key.
 * @param value - Its value; only `true` is the removed shorthand.
 * @returns Whether the key was a removed shorthand and produced no class.
 */
function collectRemovedBooleanSugar(rawKey: string, value: unknown): boolean {
    if (value !== true) return false;
    const removed = own(REMOVED_BOOLEAN_SUGAR, rawKey);
    if (!removed) return false;
    warnRemovedKey(
        rawKey,
        REPLACED_KEYS.has(rawKey) ? 'sugar-replaced' : 'sugar',
        `${removed.key}: '${removed.value}'`,
    );
    return true;
}

/**
 * Prints the warning for a key that emits no class because it was replaced or
 * removed (`removed-key`), once per key, in every mode and in the browser: a
 * page with no build log to read loses the class silently otherwise (ADR
 * 0011). Only `CSSZYX_QUIET_SZ_WARNINGS` mutes it.
 * @param rawKey - The authored key.
 * @param form - Why it emits nothing: replaced, removed sugar, or removed.
 * @param replacement - What to write instead, as the engine spells it
 *   (`numOrdinal: true`); a removed key has its note instead.
 */
function warnRemovedKey(
    rawKey: string,
    form: 'sugar-replaced' | 'sugar' | 'removed' | 'replaced',
    replacement?: string,
): void {
    if (szWarningsQuiet() || warnedRemovedSugar.has(rawKey)) return;
    warnedRemovedSugar.add(rawKey);
    const args =
        replacement === undefined ? { form, key: rawKey } : { form, key: rawKey, replacement };
    if (process.env.NODE_ENV !== 'production') {
        szReport({ diagnostic: REMOVED_KEY, args, at: szWarnLocation });
    } else {
        console.warn(
            `[csszyx] removed-key: ${JSON.stringify(args)} https://csszyx.com/e/removed-key`,
        );
    }
}

/**
 * Reports a value other than a boolean on a key that takes only a boolean:
 * `truncate: 2` lowers to `truncate-2`, which is outside the key's type
 * (`closed-enum-value`, form `flag`). The class is still written, as for any
 * other value the project's Tailwind may not serve: a project that defines
 * `@utility truncate-*` keeps it, and `dead-class` judges the rest. Mirrors
 * `collect_non_boolean_flags` in `lower.rs`.
 * @param rawKey - The authored key.
 * @param value - Its value; only a number or a string is reported.
 */
function reportNonBooleanFlag(rawKey: string, value: SzValue): void {
    if ((typeof value !== 'number' && typeof value !== 'string') || !FLAG_ONLY_KEYS.has(rawKey)) {
        return;
    }
    if (process.env.NODE_ENV !== 'production' && szNodeWarningsUnmuted()) {
        szReport({
            diagnostic: CLOSED_ENUM_VALUE,
            args: {
                form: 'flag',
                key: rawKey,
                value: typeof value === 'string' ? `'${value}'` : `${value}`,
            },
            at: szWarnLocation,
        });
    }
}

/** Removed shorthands already warned about, so a re-render cannot spam. */
const warnedRemovedSugar = new Set<string>();

/** Collects string shortcuts that must run before property-name resolution. */
function collectUnresolvedStringProperty(
    rawKey: string,
    value: unknown,
    prefix: string,
    classes: string[],
): boolean {
    if (typeof value !== 'string') return false;
    if (rawKey.startsWith('@')) {
        classes.push(`${prefix}${own(VARIANT_MAP, rawKey) || rawKey}/${value}`);
        return true;
    }
    if (rawKey === 'group' || rawKey === 'peer') {
        classes.push(`${prefix}${rawKey}/${value}`);
        return true;
    }
    warnSlashOpacityString(rawKey, value);
    const snapClass = own(own(SNAP_DIRECT_MAP, rawKey), value);
    if (snapClass) {
        classes.push(`${prefix}${snapClass}`);
        return true;
    }
    const variantForString = variantStringPrefix(rawKey);
    if (variantForString !== null) {
        classes.push(`${prefix}${variantForString}:${value}`);
        return true;
    }
    return false;
}

/** Collects custom-property declarations and the container utility forms. */
function collectUnresolvedDirectProperty(
    rawKey: string,
    value: unknown,
    prefix: string,
    classes: string[],
): boolean {
    if (rawKey.startsWith('--')) {
        // Same normalisation the `css:` spelling applies. A class cannot carry
        // a space: raw, `1px solid red` would split the class attribute into
        // three names Tailwind generates nothing for.
        classes.push(`${prefix}[${rawKey}:${normalizeDeclarationValue(String(value))}]`);
        return true;
    }
    if (rawKey !== 'container') return false;
    if (value === true) classes.push(`${prefix}container`);
    else if (typeof value === 'string') classes.push(`${prefix}@container/${value}`);
    // Any other value takes the generic path, as on the engine, so a number
    // writes `container-4` for the build's dead-class check to name instead of
    // nothing at all.
    else return false;
    return true;
}

/**
 * Warn about a key that emits nothing under its own name: an alias, or a
 * removed key.
 *
 * @param rawKey The key as written.
 * @param value Its value.
 * @param szProp The object it sits in.
 */
function warnAliasOrRemovedKey(rawKey: string, value: SzValue, szProp: SzObject): void {
    // An alias holding a value that moved: its canonical key no longer
    // takes the value, so name where the value went instead.
    const base = typeof value === 'string' ? value : undefined;
    const moved =
        base !== undefined
            ? CLOSED_ENUM_VALUE_MOVES[`${own(SUGGESTION_MAP, rawKey)}:${base}`]
            : undefined;
    if (moved !== undefined) warnMovedValue(rawKey, base as string);
    else if (own(MIGRATION_NOTES, rawKey) !== undefined) warnRemovedKey(rawKey, 'removed');
    // No alias or removed key is a known key; a test pins that.
    else warnUnknownSzProperty(rawKey, szProp);
}

/**
 * Every key {@link collectTransformProperty} answers with a warning instead of
 * a class: a CSS name, a removed key, a split shorthand. One set answers a
 * miss, which is nearly every key, in one lookup where three tables took one
 * each. The tables are never written after load.
 */
const ALIAS_OR_REMOVED_KEYS: ReadonlySet<string> = new Set([
    ...Object.keys(SUGGESTION_MAP),
    ...Object.keys(MIGRATION_NOTES),
    ...Object.keys(SPLIT_SHORTHAND_KEYS),
]);

/**
 * Answers a key {@link ALIAS_OR_REMOVED_KEYS} holds with its warning; it
 * emits no class.
 *
 * @param rawKey - The authored sz key.
 * @param value - Its value.
 * @param szProp - The object it sits in.
 * @returns True when the key was one and was answered here.
 */
function collectAliasOrRemovedKey(rawKey: string, value: SzValue, szProp: SzObject): boolean {
    if (!ALIAS_OR_REMOVED_KEYS.has(rawKey)) return false;
    // A flag that joined a group under a new name emits nothing; say so in
    // every mode, as for the other replaced keys.
    const replacement = REPLACED_KEYS.has(rawKey) ? own(SUGGESTION_MAP, rawKey) : undefined;
    if (replacement !== undefined) warnRemovedKey(rawKey, 'replaced', `${replacement}: true`);
    else warnAliasOrRemovedKey(rawKey, value, szProp);
    return true;
}

/**
 * The value a key lowers: a numeric string as the number it spells (ADR 0037),
 * so `{ p: '4' }` from JSON writes what `{ p: 4 }` writes. A key whose string
 * is text or a name (`content`, `bgImg`, `group`, `peer`, `'@md'`), a
 * closed-enum key and a custom property keep the string. A factor key is no
 * exception (ADR 0042 §3): `opacity: '.5'` is `opacity-0.5`. Mirrors
 * `numeric_string_value` in `lower.rs`.
 *
 * @param rawKey - The sz key as written.
 * @param value - Its value, after the important modifier was split off.
 * @returns The number, or the value unchanged.
 */
function numericStringValue(rawKey: string, value: SzValue): SzValue {
    if (typeof value !== 'string' || !NUMERIC_STRING.test(value)) return value;
    if (NUMERIC_TEXT_KEYS.has(rawKey) || rawKey.startsWith('--') || rawKey.startsWith('@')) {
        return value;
    }
    if (own(CLOSED_ENUM_CLASSES, rawKey) !== undefined) return value;
    return Number(value);
}

/**
 * Collects one property after filtering inactive values and shortcut forms.
 * `splitImportant` is false for the value left after one `!` was split off,
 * so `x!!` keeps its second `!` in the value, as on the engine.
 */
function collectTransformProperty(
    rawKey: string,
    value: SzValue,
    prefix: string,
    szProp: SzObject,
    classes: string[],
    splitImportant = true,
): void {
    if (value === false || value === null || value === undefined) return;
    if (collectBracketedValue(rawKey, value, szProp, prefix, classes)) return;
    if (splitImportant && collectImportantProperty(rawKey, value, prefix, szProp, classes)) return;
    collectValueProperty(rawKey, numericStringValue(rawKey, value), prefix, szProp, classes);
}

/**
 * Collects one property once its value is read: the important modifier split
 * off and a numeric string turned into its number.
 */
function collectValueProperty(
    rawKey: string,
    value: SzValue,
    prefix: string,
    szProp: SzObject,
    classes: string[],
): void {
    if (collectAliasOrRemovedKey(rawKey, value, szProp)) return;
    if (typeof value === 'string' && ALIGNMENT_KEYS.has(rawKey)) warnAlignmentValue(rawKey, value);
    if (collectRemovedBooleanSugar(rawKey, value)) return;
    if (collectObjectProperty(rawKey, value, prefix, classes)) return;
    reportNonBooleanFlag(rawKey, value);
    if (collectUnresolvedStringProperty(rawKey, value, prefix, classes)) return;
    if (collectUnresolvedDirectProperty(rawKey, value, prefix, classes)) return;

    const key = own(PROPERTY_MAP, rawKey) || camelToKebab(rawKey);
    if (collectBasicSpecialProperty(rawKey, value, prefix, classes)) return;
    if (collectResolvedStringProperty(rawKey, value, prefix, classes)) return;
    collectFallbackProperty(rawKey, key, value, prefix, szProp, classes);
}

/**
 * The important modifier belongs to the class, never to the value: split one
 * trailing `!` off a string, lower what is left, and put it back on every
 * class that lowered to. Every decision on the value — brackets, a fraction,
 * where a sign goes — then reads the value as written, as the engine's
 * `format_static_class` does; per-formatter handling had `[4!]` where the
 * engine wrote `[4]!`. A custom property keeps it: there it is part of the
 * declaration value.
 *
 * @param rawKey - The authored sz key.
 * @param value - Its value.
 * @param prefix - The variant prefix in effect.
 * @param szProp - The object it sits in.
 * @param classes - Where the classes go.
 * @returns True when the value carried the modifier and was lowered here.
 */
function collectImportantProperty(
    rawKey: string,
    value: SzValue,
    prefix: string,
    szProp: SzObject,
    classes: string[],
): boolean {
    if (typeof value !== 'string' || !value.endsWith('!') || rawKey.startsWith('--')) return false;
    // Named here, where the `!` is still on the value: the lowering below
    // sees it without, and finds the slash already reported.
    warnSlashOpacityString(rawKey, value);
    const start = classes.length;
    collectTransformProperty(rawKey, value.slice(0, -1), prefix, szProp, classes, false);
    for (let index = start; index < classes.length; index++) classes[index] += '!';
    return true;
}

/** Collects string utilities that require a resolved property context. */
function collectResolvedStringProperty(
    rawKey: string,
    value: unknown,
    prefix: string,
    classes: string[],
): boolean {
    if (typeof value !== 'string') return false;
    if (collectFontModeProperty(rawKey, value, prefix, classes)) return true;
    if (collectTextKeywordProperty(rawKey, value, prefix, classes)) return true;
    if (collectTextFlowProperty(rawKey, value, prefix, classes)) return true;
    if (collectDecorationProperty(rawKey, value, prefix, classes)) return true;
    if (collectEffectStringProperty(rawKey, value, prefix, classes)) return true;
    if (collectContentBorderProperty(rawKey, value, prefix, classes)) return true;
    if (collectTransformStringProperty(rawKey, value, prefix, classes)) return true;
    if (rawKey === 'bgImg') {
        classes.push(`${prefix}${formatBackgroundImage(value)}`);
        return true;
    }
    return collectBackgroundMaskProperty(rawKey, value, prefix, classes);
}

/* eslint-enable jsdoc/require-param, jsdoc/require-returns */

/**
 * Depth-unchecked transform body. Called by {@link nestedClasses} once the
 * depth guard has been applied.
 *
 * @param szProp - the sz object to transform.
 * @param prefix - variant prefix to prepend to emitted classes.
 * @returns the emitted classes.
 */
function transformImpl(szProp: SzObject, prefix: string): string[] {
    const classes: string[] = [];

    const shadowed = keysShadowedByGlobalKeywords(szProp);
    for (const [rawKey, value] of Object.entries(szProp)) {
        if (shadowed.has(rawKey)) continue;
        collectTransformProperty(rawKey, value, prefix, szProp, classes);
    }

    return finalizeClasses(classes);
}

/**
 * Validates that an sz prop object is valid.
 *
 * @param {unknown} szProp - The value to validate
 * @returns {boolean} True if valid, false otherwise
 */
export function isValidSzProp(szProp: unknown): szProp is SzObject {
    return (
        szProp !== null &&
        szProp !== undefined &&
        typeof szProp === 'object' &&
        !Array.isArray(szProp)
    );
}

/**
 * Normalizes a className string by removing extra whitespace.
 *
 * @param {string} className - The className string to normalize
 * @returns {string} The normalized className string
 */
export function normalizeClassName(className: string): string {
    return className.split(CLASS_LIST_SPACE).filter(Boolean).join(' ');
}

/**
 * Options for the engine entry points (`transformSource`, `transformRust`,
 * `transformWasm`) and their batches.
 */
export interface TransformSourceCodeOptions {
    /**
     * Override the AST node budget. A file larger than this is left as written
     * and reported as an `ast-budget` issue. Defaults to {@link AST_BUDGET} (50 000).
     * Useful for repos with legitimately large generated files (json-as-ts
     * fixtures, GraphQL schema snapshots) that exceed the default cap but
     * are still safe to transform.
     */
    astBudget?: number;

    /**
     * Statically resolved szv factories imported from OTHER modules, keyed by
     * the import specifier exactly as this file writes it, then by exported
     * name. Built once by the bundler plugin from its prescan registry and fed
     * to every engine identically, so cross-module knowledge can never differ
     * per parser. Value shape is the same literal-only config contract the
     * local precompile enforces.
     */
    crossModuleStatics?: Readonly<Record<string, Readonly<Record<string, unknown>>>>;

    /**
     * Static sz OBJECTS a module imports, keyed by import specifier then by
     * EXPORT name — the bundler's registry, filtered to what this file can see.
     *
     * Separate from {@link crossModuleStatics} because the two are not the same
     * thing: an szv config is a variant table the engine compiles and picks
     * from, an sz object is a value it lowers. One untagged map would leave
     * every reader guessing which machinery applies.
     */
    crossModuleSzObjects?: Readonly<Record<string, Readonly<Record<string, unknown>>>>;

    /**
     * The Tailwind `prefix()` of the project's stylesheet, written before every
     * class the engine lowers: `tw` turns `p-4` into `tw:p-4`, the only name
     * Tailwind serves once the stylesheet sets `prefix(tw)`. `null` means the
     * stylesheet was read and sets no prefix. Classes the author wrote as
     * strings are left as written.
     */
    classPrefix?: string | null;

    /**
     * Which of this file's classes cover which, as the plugin read them from
     * the project's compiled stylesheet. A later key of a static object then
     * replaces an earlier one it covers: `{ pb: 2, p: 4 }` lowers to `p-4`.
     * Without it nothing is merged, which is what every lane that cannot read
     * the stylesheet gets.
     */
    mergeTable?: EngineMergeTable;

    /**
     * Wrap every class string the engine emits in `__szCss(…)`, so a build
     * that mangles renames those strings and no other (ADR 0034). Only the
     * bundler plugin sets it, and only when the build mangles classes.
     *
     * @default false
     */
    markClasses?: boolean;

    /**
     * Opt into tiered CSS custom property names for parser paths that support
     * the CSS variable system. Unsupported parser paths must preserve existing
     * `--_sz-*` output until they explicitly port this option.
     *
     * @default false
     */
    mangleVars?: boolean;

    /**
     * Maximum cascade depth for component-tier CSS variable hoisting.
     *
     * Only used when `mangleVars` is enabled. Defaults to 5 to keep the
     * invalidation surface bounded.
     */
    mangleVarHoistMaxDepth?: number;

    /**
     * Explicit app-owned global CSS custom-property aliases. Parser paths that
     * support aliasing rewrite exact static sz string values from original
     * token names to aliases, for example `--brand-primary` -> `---gz`.
     */
    globalVarAliases?: GlobalVarAliasTableInput;

    /**
     * Project root used only to render diagnostic file paths relative to it (so a
     * dev-mode "Unknown property" warning reads `src/Foo.tsx:12`, not an absolute
     * path). When omitted, diagnostics fall back to the filename as given.
     */
    rootDir?: string;
}

/** Options for one module through the engine: {@link TransformSourceCodeOptions} and its name. */
export interface TransformSourceOptions extends TransformSourceCodeOptions {
    /** Source filename for diagnostics; `<anonymous>` when absent. */
    filename?: string;

    /**
     * The artifact `transformSource` runs on, as `build.parser` names it;
     * `CSSZYX_PARSER` overrides it. Without either it takes the native addon
     * and falls back to wasm when no native binary is installed. An explicit
     * `rust` does not fall back. `transformRust` and `transformWasm` name
     * their artifact and ignore it.
     */
    parser?: ParserMode;
}

/**
 * Accepted input shapes for global CSS custom-property alias tables.
 */
export type GlobalVarAliasTableInput =
    | ReadonlyMap<string, string>
    | ReadonlyArray<readonly [string, string]>
    | Readonly<Record<string, string>>;

/**
 * CSS custom-property mangle metadata. Most originals map to one mangled name,
 * but the same original can legitimately appear in both scoped and hoisted
 * tiers in one build, e.g. `--_sz-p` -> `--sz` and `--cz`.
 */
export type CssVariableMangleValue = string | string[];

/**
 * Source transform result shared by both engine artifacts (native and wasm).
 */
export interface SourceTransformResult {
    /** Rewritten source code. */
    code: string;
    /** Whether csszyx changed the source. */
    transformed: boolean;
    /** Whether the source needs the _sz runtime helper. */
    usesRuntime: boolean;
    /** Whether the source needs the _szMerge runtime helper. */
    usesMerge: boolean;
    /** Whether the source needs the szcn runtime helper (sz array composition). */
    usesSzcn: boolean;
    /** Whether the source needs the _szPart runtime helper (dynamic array elements). */
    usesSzPart: boolean;
    /** Whether the source needs the __szvPick runtime helper (precompiled szv tables). */
    usesSzvPick: boolean;
    /** Whether the source needs the __szvPick1 single-dimension runtime helper. */
    usesSzvPick1: boolean;
    /**
     * True when every emitted `_szPart` argument is provably a string or
     * falsy (vacuously true with none). Lets the bundler import the merge
     * helpers from the compiler-free entry.
     */
    szPartArgsProvable: boolean;
    /** Whether the source needs the color-var runtime helper. */
    usesColorVar: boolean;
    usesSpacingVar: boolean;
    usesUnitVar: boolean;
    usesFactorVar: boolean;
    /** Whether the source needs the bool-class runtime helper. */
    usesBoolClass: boolean;
    /** Whether the code calls the `__szCss` class-mark helper. */
    usesClassMark: boolean;
    /**
     * The names the code calls a helper by where the file spells the
     * helper's own (`_szMerge$1` for `_szMerge`), so a binding of that name
     * never takes the call; the helper is imported `as` its alias. Absent
     * when the code calls every helper by its own name.
     */
    helperAliases?: readonly string[];
    /** Classes generated from sz syntax. */
    classes: Set<string>;
    /** Raw className/class strings collected for Tailwind discovery only. */
    rawClassNames: Set<string>;
    /**
     * Each static object a merge would read, from a pass without a merge
     * table: its classes, the key behind each, and where it is written. Absent
     * from a result an older engine or cache entry produced; a reader then
     * treats every class of the file as one list.
     *
     * @internal Read by the bundler plugin and `csszyx check`; not a stable shape.
     */
    mergeGroups?: SzMergeGroup[];
    /**
     * Each static object of one class, from a pass without a merge table, in
     * the shape of {@link mergeGroups}. A merge reads nothing here — one class
     * merges with nothing — so these are kept apart from `mergeGroups`; they
     * say where the key behind the class is written, which is what a dead
     * class is reported at. Absent from a result an older engine or cache
     * entry produced.
     *
     * @internal Read by the bundler plugin; not a stable shape.
     */
    singleClassGroups?: SzMergeGroup[];
    /**
     * Each static class name and the static `sz` classes beside it, from a pass
     * without a merge table: the class name loses what the `sz` classes cover.
     * Absent from a result an older engine or cache entry produced.
     *
     * @internal Read by the bundler plugin and `csszyx check`; not a stable shape.
     */
    mergeOverrides?: SzMergeOverride[];
    /**
     * Each `sz` string value with a bare `_` and the arbitrary class it lowers
     * into: a fact for the check that asks the project's Tailwind whether it
     * reads that `_` as a space (`underscore-space`). Absent from a result an
     * older engine or cache entry produced.
     *
     * @internal Read by the bundler plugin, `csszyx check` and the MCP tools; not a stable shape.
     */
    underscoreValues?: SzUnderscoreValue[];
    /** Compiler diagnostics to emit in development. */
    diagnostics: string[];
    /**
     * The code and position of each diagnostic, index-parallel to
     * `diagnostics`. Absent from a result a cache entry written before the
     * engine reported codes produced.
     */
    issues?: SzDiagnosticIssue[];
    /** Recovery tokens emitted by szRecover attributes. */
    recoveryTokens: Map<string, TokenData>;
    /** CSS custom property original-to-mangled names emitted by mangleVars. */
    cssVariableMap: Map<string, CssVariableMangleValue>;
}
