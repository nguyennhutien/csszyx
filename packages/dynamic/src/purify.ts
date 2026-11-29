/**
 * Purify an UNTRUSTED sz object before it reaches the runtime CSS pipeline.
 *
 * csszyx's `dynamic()` / `useSz` accept sz objects that an app may build from
 * untrusted data (a JSON-driven UI, a CMS schema). Such input controls both the
 * KEYS and the VALUES of the object, which opens three holes the rest of the
 * stack only partially closes: an unknown key produces dead CSS or, via a key
 * like `__proto__`, pollutes the prototype; an unsafe value injects an extra CSS
 * declaration (UI redress / exfil) into the same rule; deep nesting overflows
 * the stack. `purifySz` is the opt-in boundary that drops all three.
 *
 * It is allowlist-based: only keys the compiler actually understands
 * (`SZ_KEY_CATEGORY`, generated from the compiler tables) and valid variant keys
 * survive; every string value must pass {@link isSafeCssValue}; forbidden keys
 * are skipped; depth is bounded by the shared `MAX_SZ_DEPTH`. In `strict` mode
 * (default) it additionally drops values carrying `url()` / `image-set()` /
 * `@import` / `expression()` — vectors the authored-path emitter intentionally
 * allows but which are exfil/legacy risks for untrusted input.
 *
 * Pure, framework-agnostic. Compiled/authored sz does NOT need this — it is for
 * the untrusted runtime boundary only.
 */
import {
    getVariantPrefix,
    isForbiddenSzKey,
    KNOWN_VARIANTS,
    MAX_SZ_DEPTH,
    SPECIAL_VARIANTS,
    SzDepthError,
    type SzObject,
    type SzValue,
} from '@csszyx/compiler/browser';
import { isSafeCssValue } from './css-sanitize.js';
import { SZ_KEY_CATEGORY } from './sz-allowlist.generated.js';

/** A bracket parameter the lowering writes: `[name]`, `[name=value]`, `[:name]`. */
const BRACKET_PARAM = /^(?::?[\w-]+|[\w-]+=[\w-]+)$/;

/** Values that are exfil/legacy risks for untrusted input (stripped in strict mode). */
const DANGEROUS_VALUE_RE = /url\s*\(|image-set\s*\(|@import|expression\s*\(/i;

/** Options controlling `purifySz` strictness and drop reporting. */
export interface PurifySzOptions {
    /**
     * When true (default), also reject values containing `url()`/`image-set()`/
     * `@import`/`expression()`. These are legitimate for AUTHORED sz but are
     * exfiltration / legacy vectors when the value is attacker-controlled.
     */
    strict?: boolean;
    /** Called for each dropped key/value with its dotted path and a reason. */
    onDrop?: (path: string, reason: string) => void;
}

/**
 * Whether `key` is a valid variant key (a nested-object selector like `hover`,
 * `md`, `dark`, `@container`, `group-hover`, `aria-[…]`, `[&>*]`). Reuses the
 * compiler's own variant tables so the grammar never drifts.
 *
 * @param key - the object key to test.
 * @returns true if the key is a recognized variant selector.
 */
function isVariantKey(key: string): boolean {
    if (KNOWN_VARIANTS.has(key) || KNOWN_VARIANTS.has(getVariantPrefix(key))) {
        return true;
    }
    if (SPECIAL_VARIANTS.has(key) || SPECIAL_VARIANTS.has(getVariantPrefix(key))) {
        return true;
    }
    // A selector or at-rule written in the data (`[&>*]`, `[@media…]`) is
    // never a variant here: an object from an API would choose the selector
    // (ADR 0039 5e). A bracket parameter is kept only in the forms the
    // lowering writes (5d): `[name]`, `[name=value]`, `[:name]`. `[\s\S]`, not
    // `.`: a line break would end the match and let the key through as a family.
    const param = /^[a-z@][a-z-]*-\[([\s\S]*)\]$/.exec(key);
    if (param !== null) return BRACKET_PARAM.test(param[1] as string);
    if (key.startsWith('[')) return false;
    if (key.startsWith('@')) return true;
    return /^(?:group|peer)-/.test(key);
}

/**
 * Is `value` safe to keep as a CSS value under the current strictness?
 *
 * @param value - the candidate CSS value string.
 * @param strict - whether to also reject url()/image-set()/@import/expression().
 * @returns true if the value is safe to keep.
 */
function isValueSafe(value: string, strict: boolean): boolean {
    if (!isSafeCssValue(value)) return false;
    // An escape spells `url(` past the expression below (`u\\rl(`), so strict
    // mode keeps none.
    if (strict && (DANGEROUS_VALUE_RE.test(value) || value.includes('\\'))) return false;
    return true;
}

const DROP = Symbol('drop');

/**
 * Sanitize a single sz value (scalar, array, or property-sub-object). Numbers /
 * booleans / null are safe as-is (not string sinks); strings are validated;
 * objects/arrays are walked, validating every string and skipping forbidden
 * keys WITHOUT applying the top-level key allowlist (sub-keys like `color`/`op`
 * of `bg` are property-specific, not standalone sz keys).
 *
 * @param value - the sz value to sanitize.
 * @param strict - whether to apply strict-mode value rejection.
 * @param onDrop - callback invoked for each dropped key/value.
 * @param path - the dotted path to `value` for drop reporting.
 * @param depth - the current recursion depth (for depth bounding).
 * @returns the cleaned value, or the `DROP` sentinel if it must be removed.
 */
function purifyValue(
    value: SzValue,
    strict: boolean,
    onDrop: PurifySzOptions['onDrop'],
    path: string,
    depth: number,
): SzValue | typeof DROP {
    if (typeof value === 'string') {
        if (isValueSafe(value, strict)) return value;
        onDrop?.(path, 'unsafe-value');
        return DROP;
    }
    if (value === null || typeof value !== 'object') {
        return value; // number / boolean / undefined — not a string sink
    }
    if (depth >= MAX_SZ_DEPTH) throw new SzDepthError();
    if (Array.isArray(value)) {
        const out: SzValue[] = [];
        for (let i = 0; i < value.length; i++) {
            const cleaned = purifyValue(
                value[i] as SzValue,
                strict,
                onDrop,
                `${path}[${i}]`,
                depth + 1,
            );
            if (cleaned !== DROP) out.push(cleaned);
        }
        return out as unknown as SzValue;
    }
    return sanitizeObject(value as SzObject, strict, onDrop, path, depth + 1, false);
}

/**
 * Sanitize an unknown boundary key when it is a valid variant object.
 *
 * @param key Candidate variant key.
 * @param value Candidate variant body.
 * @param strict Whether strict value rules apply.
 * @param onDrop Drop reporter.
 * @param path Dotted key path.
 * @param depth Current recursion depth.
 * @returns Cleaned variant body or the drop sentinel.
 */
function sanitizeBoundaryVariant(
    key: string,
    value: SzValue,
    strict: boolean,
    onDrop: PurifySzOptions['onDrop'],
    path: string,
    depth: number,
): SzValue | typeof DROP {
    if (!isVariantKey(key) || value === null || typeof value !== 'object' || Array.isArray(value)) {
        onDrop?.(path, 'unknown-key');
        return DROP;
    }
    const cleaned = sanitizeObject(value as SzObject, strict, onDrop, path, depth + 1, true);
    return Object.keys(cleaned).length > 0 ? cleaned : DROP;
}

/**
 * Walk an sz object. At the boundary (`applyKeyAllowlist === true`) unknown
 * top-level/variant keys are dropped; inside a property sub-object it only
 * sanitizes values + skips forbidden keys.
 *
 * @param input - the sz object to walk.
 * @param strict - whether to apply strict-mode value rejection.
 * @param onDrop - callback invoked for each dropped key/value.
 * @param path - the dotted path to `input` for drop reporting.
 * @param depth - the current recursion depth (for depth bounding).
 * @param applyKeyAllowlist - whether to enforce the top-level key allowlist.
 * @returns a new object containing only allowed keys and safe values.
 */
function sanitizeObject(
    input: SzObject,
    strict: boolean,
    onDrop: PurifySzOptions['onDrop'],
    path: string,
    depth: number,
    applyKeyAllowlist: boolean,
): SzObject {
    if (depth > MAX_SZ_DEPTH) throw new SzDepthError();
    const out: SzObject = {};
    for (const [key, value] of Object.entries(input)) {
        const keyPath = path ? `${path}.${key}` : key;
        if (isForbiddenSzKey(key)) {
            onDrop?.(keyPath, 'forbidden-key');
            continue;
        }
        if (applyKeyAllowlist && !SZ_KEY_CATEGORY.has(key)) {
            const cleaned = sanitizeBoundaryVariant(
                key,
                value as SzValue,
                strict,
                onDrop,
                keyPath,
                depth,
            );
            if (cleaned !== DROP) {
                out[key] = cleaned;
            }
            continue;
        }
        const cleaned = purifyValue(value as SzValue, strict, onDrop, keyPath, depth);
        if (cleaned !== DROP) out[key] = cleaned;
    }
    return out;
}

/**
 * Return a cleaned copy of `sz` safe to pass to `dynamic()` / `useSz` from
 * untrusted input. Drops unknown keys, unsafe values, and prototype-polluting
 * keys; bounds nesting depth. See {@link PurifySzOptions}.
 *
 * @param sz - the untrusted sz object.
 * @param options - strictness + drop reporting.
 * @returns a new sz object containing only allowed keys and safe values.
 */
export function purifySz(sz: SzObject, options: PurifySzOptions = {}): SzObject {
    if (!sz || typeof sz !== 'object' || Array.isArray(sz)) return {};
    const strict = options.strict ?? true;
    return sanitizeObject(sz, strict, options.onDrop, '', 0, true);
}
