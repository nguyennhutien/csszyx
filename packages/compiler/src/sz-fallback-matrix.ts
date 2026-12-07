/**
 * The single source of truth for "why did this sz expression fall back to
 * runtime, and what should the author do instead".
 *
 * One engine answers that question, shipped as two artifacts — the native
 * addon and the wasm build, both from `packages/core` — and a build serves
 * whichever the platform can load. The wording therefore has to be identical
 * across both: a diagnostic that changes text when the lane changes looks
 * like a behaviour change to whoever is reading the build log.
 *
 * Keeping hand-written copies in sync is the failure this module exists to
 * prevent. TypeScript imports these templates directly; Rust gets them
 * through `scripts/gen-sz-fallback-matrix.mjs`, whose `--check` mode fails
 * CI when the generated file drifts from this one.
 *
 * @module sz-fallback-matrix
 */

/**
 * Shape of the unresolved expression, as far as the guidance is concerned.
 *
 * Deliberately coarser than any lane's AST: each lane classifies its own
 * node type into one of these, so the matrix stays free of engine-specific
 * node vocabulary.
 */
export type SzFallbackKind =
    | 'call'
    | 'identifier'
    | 'import'
    | 'lone-surrogate'
    | 'member'
    | 'other'
    | 'szv-factory'
    | 'variant';

/** Every kind, in the order the generated Rust match arms are emitted. */
export const SZ_FALLBACK_KINDS: readonly SzFallbackKind[] = [
    'call',
    'identifier',
    'import',
    'lone-surrogate',
    'member',
    'other',
    'szv-factory',
    'variant',
];

/** One matrix entry: why the fallback happened, and the way out. */
export interface SzFallbackTemplate {
    /**
     * Reason text. `{detail}` — when present — is replaced with the callee
     * name, identifier name, or node type, depending on the kind.
     */
    reason: string;
    /** Actionable guidance. Never interpolated. */
    suggestion: string;
    /**
     * What a missing-css fallback at an `sz` attribute costs, when it is not
     * {@link SZ_FALLBACK_SZ_NOTE}: some classes of the value are still
     * collected.
     */
    szNote?: string;
}

/** What a missing-css fallback at an `sz` attribute costs, by default. */
export const SZ_FALLBACK_SZ_NOTE =
    'its classes were not collected, so they produce no CSS unless another source names them.';

/** Placeholder substituted with the kind-specific detail. */
export const SZ_FALLBACK_DETAIL_PLACEHOLDER = '{detail}';

/**
 * Placeholder substituted with a position inside a config, as a dot-joined
 * key path (`variants.c.blue.desktop-sm`). Only the `szv-factory` kind
 * carries it: a config path — unlike a `line:column` — stays meaningful when
 * the config lives in another module, and it reads the same from every
 * engine artifact.
 */
export const SZ_FALLBACK_PATH_PLACEHOLDER = '{path}';

/**
 * Reason and guidance per expression kind.
 *
 * The wording is a compatibility surface: both engine builds emit it and tests
 * assert it byte for byte, so treat edits here as user-visible changes.
 */
export const SZ_FALLBACK_MATRIX: Readonly<Record<SzFallbackKind, SzFallbackTemplate>> = {
    call: {
        reason: 'function call `{detail}()` returns a value unknown at build time',
        suggestion:
            'for static variants, convert it to `szv()`; for runtime data, use `dynamic()`.',
    },
    identifier: {
        reason: 'identifier `{detail}` could not be resolved to a static value',
        suggestion:
            'make it a module-level or function-body `const` with a literal object value; for variant-based styling use `szv()`, for runtime values `dynamic()`.',
    },
    import: {
        reason: 'imported binding `{detail}` could not be read at build time',
        suggestion:
            'export it as a `const` with a static object literal; a star re-export, a computed value or `importedStaticSz: false` in `csszyx.config` keeps it at runtime; for variant-based styling use `szv()`, for runtime values `dynamic()`.',
    },
    // A string the value needs holds an unpaired UTF-16 surrogate. CSS is
    // UTF-8 and cannot hold one, so no rule can match that class in any mode;
    // `dynamic()` declines it too. The runtime renders the value as written,
    // and the readable classes beside it are collected.
    'lone-surrogate': {
        reason: 'the string `{detail}` holds a lone UTF-16 surrogate, which CSS cannot hold, so it gets no CSS',
        suggestion:
            'write a complete surrogate pair, or remove the lone `\\uD800`-`\\uDFFF` escape.',
        szNote: 'the other classes in this `sz` are still collected.',
    },
    member: {
        reason: 'member expression is not statically resolvable',
        suggestion:
            'extract the value to a module-level `const`; for variant-based styling use `szv()`, for runtime values `dynamic()`.',
    },
    other: {
        reason: 'expression of type `{detail}` cannot be read at build time',
        suggestion:
            'use a literal sz object or a module-level `const`; for variant-based styling use `szv()`, for runtime values `dynamic()`.',
    },
    // The one kind that names WHERE qualification failed instead of what the
    // expression looked like. `szr(t(...))` where `t` is an szv the build saw
    // and refused used to render the generic call advice — "convert to
    // szv()" — which is circular for an author already writing one, and it
    // named the factory while hiding the position that actually disqualified.
    'szv-factory': {
        reason: 'szv factory `{detail}()` could not be compiled: its config fails at `{path}`',
        suggestion:
            'make every variant value at that path a static sz object literal with canonical keys and non-overlapping branches; for runtime data use `dynamic()`.',
    },
    // One KEY of an otherwise compiled sz object: a variant (`hover`,
    // `md: { hover }`) holding a value the build cannot read. The key goes to
    // the runtime through `_szPart` while the rest of the object compiles, so
    // the reason names the key path rather than an expression shape.
    //
    // Any key no table claims takes this path too — the project may declare
    // it as a variant (`@custom-variant`, `--breakpoint-*`), which the engine
    // cannot see — so a typo (`tablt: x`) lands here as well. The text says
    // how the key was treated, never that it IS a variant, so it stays true
    // for both, and the suggestion covers both readings.
    variant: {
        reason: 'key `{detail}` holds a value only known at runtime and no sz property claims it, so its classes were never collected',
        suggestion:
            'if the key is a variant, give it a static sz object literal or a two-branch `c ? { … } : { … }`; if it is an sz property, check its spelling; for runtime values use `dynamic()`.',
    },
};

/** A rendered matrix entry, ready to place in a diagnostic. */
export interface SzFallbackDescription {
    reason: string;
    suggestion: string;
}

/**
 * Render one matrix entry.
 *
 * @param kind - Classified shape of the unresolved expression.
 * @param detail - Callee name, identifier name, or node type. Ignored by kinds
 * whose reason carries no placeholder.
 * @param path - Config position for the `szv-factory` kind. Ignored by the
 * others.
 * @returns Reason and suggestion for the diagnostic.
 */
export function describeSzFallback(
    kind: SzFallbackKind,
    detail = '',
    path = '',
): SzFallbackDescription {
    const template = SZ_FALLBACK_MATRIX[kind];
    return {
        reason: template.reason
            .split(SZ_FALLBACK_DETAIL_PLACEHOLDER)
            .join(detail)
            .split(SZ_FALLBACK_PATH_PLACEHOLDER)
            .join(path),
        suggestion: template.suggestion,
    };
}

/**
 * Fallback name used when a callee has no statically readable name.
 *
 * `sz={obj[key]()}` and `sz={(cond ? a : b)()}` reach the call arm with nothing
 * to print; both engine builds emit this same stand-in rather than each choosing
 * their own.
 */
export const SZ_FALLBACK_UNKNOWN_CALLEE = '?';

/**
 * Where an unresolvable expression was found.
 *
 * The reason text describes the EXPRESSION and is shared; the consequence and
 * the way out differ per construct, which is what this selects.
 */
export type SzFallbackSite = 'sz' | 'szr' | 'szv';

/**
 * Guidance for a `szv` config that could not be read at build time.
 *
 * The generic matrix suggestion points at `szv()`, which is circular here — the
 * author is already writing one. What actually matters is that an unreadable
 * config means the variant catalogue is never extracted, so none of its classes
 * reach the safelist and the CSS is simply absent under Tailwind `source(none)`.
 */
export const SZ_FALLBACK_SZV_SUGGESTION: string =
    'Pass the config inline, or as a module-level const object literal. A computed ' +
    'or spread config cannot be read at build time, so none of its variant classes ' +
    'are safelisted and they generate no CSS.';

/**
 * Guidance for an `szs` slot map that is not fully static.
 *
 * Unlike the other sites the advice does not vary by expression kind: the szs
 * contract is that every slot resolves at build time, so the fix is the same
 * whatever shape broke it.
 */
export const SZ_FALLBACK_SZS_SUGGESTION: string =
    'Every slot must be an identifier key with a static object literal (or class ' +
    'string) value. For a value only known at runtime, use dynamic() and pass the ' +
    'resulting class string.';

/** Message prefix per site. */
const SITE_LABEL: Readonly<Record<SzFallbackSite, string>> = {
    sz: 'sz fallback',
    szr: 'szr fallback',
    szv: 'szv catalog',
};

/**
 * What the reader of one diagnostic must fear.
 *
 * `missing-css`: classes were never collected, so nothing downstream was told
 * to generate the CSS the runtime will ask for — an integrity failure that
 * must surface in production builds too. `nudge`: the classes were collected
 * even though the expression itself fell back, so the diagnostic is advisory
 * and stays dev-only.
 *
 * The distinction is what was COLLECTED, not whether a runtime fallback
 * remains — both kinds keep one. A per-file compiler cannot see the project's
 * stylesheet, so neither label may be read as a claim about the final CSS.
 */
export type SzFallbackConsequence = 'missing-css' | 'nudge';

/**
 * The `sz` kinds whose fallback also cost the classes.
 *
 * An unreadable `szr` argument or `szv` config always means the classes never
 * reached the safelist, so those sites need no split. The `sz` site does, and
 * the line runs between "a value this build tried to read" and "a value
 * somebody else supplies".
 *
 * An IMPORT is the first. The compiler went looking for a module-level value
 * and could not read it, so nothing collected its classes — here or anywhere —
 * and the markup ends up naming utilities no build step was told to generate.
 *
 * A bare identifier or member access is usually the second: a prop the CALLER
 * passes, whose literal is collected where the caller writes it. Forwarding
 * `sz` through a wrapper is the documented pattern, so a production error on
 * it would fire on working code — the one thing this channel may not do. A
 * call and an `other` are not in that position either: `dynamic()` is a call
 * and compiles correctly, and an object literal behind an assertion hands its
 * classes over on the way to the fallback.
 *
 * A VARIANT key sits with the import: it is one key of an object literal the
 * author wrote right there, so nobody upstream collects what it holds.
 *
 * A LONE-SURROGATE string is collected nowhere either: CSS cannot hold the
 * character, so no build step can generate a rule for it. The readable classes
 * beside it are collected, which its own note says.
 *
 * The cost of drawing the line here is under-reporting: an unresolvable
 * module-level const reads as advisory. That is the safe direction.
 */
export const SZ_SITE_MISSING_CSS_KINDS: ReadonlySet<SzFallbackKind> = new Set<SzFallbackKind>([
    'import',
    'lone-surrogate',
    'variant',
]);

/**
 * Each kind's reason text up to the point the detail is substituted.
 *
 * Derived from the matrix rather than written out, so recovering a kind from a
 * rendered message stays tied to the wording that produced it.
 */
const REASON_PREFIXES: ReadonlyArray<readonly [SzFallbackKind, string]> = SZ_FALLBACK_KINDS.map(
    kind =>
        [kind, SZ_FALLBACK_MATRIX[kind].reason.split(SZ_FALLBACK_DETAIL_PLACEHOLDER)[0]] as const,
);

/**
 * Recover which kind produced a rendered reason.
 *
 * @param message - One raw diagnostic line, site label included.
 * @returns The kind, or undefined when the reason matches no matrix entry.
 */
function szFallbackKindOf(message: string): SzFallbackKind | undefined {
    // The position (`1:1`) carries a colon of its own but never a space, so
    // the first colon-space is the boundary between it and the reason.
    const boundary = message.indexOf(': ');
    if (boundary === -1) return undefined;
    const reason = message.slice(boundary + 2);
    for (const [kind, prefix] of REASON_PREFIXES) {
        if (reason.startsWith(prefix)) return kind;
    }
    return undefined;
}

/**
 * Classify a rendered diagnostic back to its consequence.
 *
 * Owned by the module that RENDERS the labels, so routing built on this
 * cannot drift from the wording the way an inlined substring match would —
 * change a label above and this classifier changes with it. (Structured
 * diagnostic fields across both engine builds are the fuller answer; until
 * that contract exists, the classifier is the single point of coupling.)
 *
 * @param message - One raw diagnostic line as an engine emitted it.
 * @returns The consequence, or undefined for messages outside the matrix.
 * @internal Used by csszyx's own packages; not a stable API.
 */
export function szFallbackConsequenceOf(message: string): SzFallbackConsequence | undefined {
    for (const site of Object.keys(SITE_LABEL) as SzFallbackSite[]) {
        if (message.startsWith(`${SITE_LABEL[site]} at `)) {
            if (site !== 'sz') return 'missing-css';
            const kind = szFallbackKindOf(message);
            // An unreadable reason falls to the advisory side on purpose: a
            // parsing miss must not be able to invent a production error.
            return kind !== undefined && SZ_SITE_MISSING_CSS_KINDS.has(kind)
                ? 'missing-css'
                : 'nudge';
        }
    }
    // szs renders through its own builder; an unresolved slot map means no
    // slot classes were compiled, which is the same absent-CSS failure.
    if (message.startsWith('[csszyx] szs at ')) {
        return 'missing-css';
    }
    return undefined;
}

/** What went wrong, for {@link szsUnsupportedDiagnostic}. */
const SZS_REASON =
    'a slot value could not be read at build time, so no slot classes were compiled.';

/**
 * The `szs` slot-map diagnostic, in full.
 *
 * Its own builder rather than a site of {@link formatSzFallbackDiagnostic}:
 * the advice does not vary by expression kind (the szs contract is that every
 * slot resolves at build time, so the fix is the same whatever shape broke it),
 * and every engine reports it against the filename rather than a position.
 *
 * @param filename - Source file, as each engine names it.
 * @returns The diagnostic text.
 */
export function szsUnsupportedDiagnostic(filename: string): string {
    return (
        `[csszyx] szs at ${filename}: ${SZS_REASON} Attribute left unchanged.` +
        `\n  Suggestion: ${SZ_FALLBACK_SZS_SUGGESTION}`
    );
}

/**
 * Render one complete diagnostic line for a construct that could not be
 * resolved at build time.
 *
 * Every engine formats through this, so a `build.parser` flip cannot change the
 * wording, and the four call sites cannot drift from each other.
 *
 * @param site - Which construct hit the failure.
 * @param position - `line:column`, 1-based, as the JS lanes report it.
 * @param kind - Classified shape of the unresolved expression.
 * @param detail - Callee name, identifier name, or node type.
 * @param path - Config position for the `szv-factory` kind.
 * @returns The diagnostic text, reason and suggestion included.
 */
export function formatSzFallbackDiagnostic(
    site: SzFallbackSite,
    position: string,
    kind: SzFallbackKind,
    detail = '',
    path = '',
): string {
    const { reason, suggestion } = describeSzFallback(kind, detail, path);
    const advice = site === 'szv' ? SZ_FALLBACK_SZV_SUGGESTION : suggestion;
    return `${SITE_LABEL[site]} at ${position}: ${reason}.\n  Suggestion: ${advice}`;
}
