/**
 * Pure parsing helpers for sz prop expressions — no VS Code APIs.
 *
 * Recognizes four syntactic forms, treating them uniformly once the "object
 * body" has been located:
 *
 *   1. JSX:               `sz={{ ... }}`
 *   2. HTML explicit dq:  `sz="{ ... }"`
 *   3. HTML explicit sq:  `sz='{ ... }'`
 *   4. HTML implicit:     `sz="a: 1, b: 2"`  or  `sz='a: 1'`
 *
 * The implicit form is accepted by the runtime (see `csszyx.js`:
 *   `n.startsWith('{') ? n : '{' + n + '}'`
 * ) and so must also light up completions/hover/diagnostics in the extension.
 *
 * All helpers work on plain strings so they can be unit-tested in Node.
 */

import { maskJsComments, walkJsTokens } from '@csszyx/tailwind-oracle/js-lexer';
import { JSX_SZ_ATTRIBUTE, jsxAttributes } from '@csszyx/tailwind-oracle/sz-marker';

/**
 *
 */
export type ContextType = SzContext['type'];

/** Which csszyx surface the expression belongs to. */
export type SzForm = 'sz' | 'szs' | 'szv' | 'szr';

/**
 *
 */
interface SzContextFields {
    /** Object brace depth: 1 = top-level, 2 = inside a variant object. */
    depth: number;
    /** Surface the expression belongs to (`sz` for `none`). */
    form: SzForm;
    /** Keys owning each nested brace, outer→inner, from depth 2 down to the
     * cursor's object ('' = unknown owner). Depth-1 has no owner. */
    parents: readonly string[];
    /** Keys already assigned at the cursor's depth since its `{` opened. */
    siblings: readonly string[];
}

/** Value contexts only follow a colon with a normalized, nonempty key. */
export type SzContext = SzContextFields &
    (
        | { type: 'none'; currentKey: undefined }
        | { type: 'key'; currentKey: undefined }
        | { type: 'variant-key'; currentKey: undefined }
        | { type: 'value'; currentKey: string }
        | { type: 'variant-value'; currentKey: string }
    );

const NONE: SzContext = {
    type: 'none',
    currentKey: undefined,
    depth: 0,
    form: 'sz',
    parents: [],
    siblings: [],
};

/** Strip one pair of matching quotes so `'color':` reads as `color`.
 * @param segment - Raw text between the segment start and a colon.
 * @returns The key name, or '' when the segment is not a static key.
 */
function normalizeKeySegment(segment: string): string {
    let seg = segment.trim();
    const singleQuoted = seg.startsWith("'") && seg.endsWith("'");
    const doubleQuoted = seg.startsWith('"') && seg.endsWith('"');
    if (seg.length >= 2 && (singleQuoted || doubleQuoted)) {
        seg = seg.slice(1, -1);
    }
    return /^[a-z_$][\w$]*$/i.test(seg) ? seg : '';
}

/**
 * Description of a sz expression's opening.
 *
 * Explicit forms (JSX / `"{...}"` / `'{...}'`):
 *   - `bodyStart` points to the literal `{`
 *   - `explicit` = true, `terminator` = null
 *   - the walker counts braces starting at depth 0
 *
 * Implicit forms (`"..."` / `'...'` without a leading `{`):
 *   - `bodyStart` points one past the opening quote (first content char)
 *   - `explicit` = false, `terminator` = the matching closing quote
 *   - the walker starts at depth 1 (already "inside" the virtual object) and
 *     treats the closing quote as the implicit `}`
 */
interface SzStart {
    bodyStart: number;
    explicit: boolean;
    terminator: string | null;
    form: SzForm;
}

/** Locate the rightmost `szv(`/`szr(`/`szs={{` opening in `text`, if any.
 * @param text - Source text to scan.
 * @returns Marker index + start description, or null.
 */
function findCsszyxCallStart(text: string): { idx: number; start: SzStart } | null {
    let best: { idx: number; start: SzStart } | null = null;
    for (const form of ['szv', 'szr'] as const) {
        const candidate = findCallFormStart(text, form);
        if (candidate && (best === null || candidate.idx > best.idx)) best = candidate;
    }
    const szs = text.lastIndexOf('szs={{');
    if (szs !== -1 && (best === null || szs > best.idx)) {
        best = {
            idx: szs,
            start: { bodyStart: szs + 5, explicit: true, terminator: null, form: 'szs' },
        };
    }
    return best;
}

/**
 * Locate the rightmost valid object argument for one csszyx call form.
 * @param text - Source text to scan.
 * @param form - Call form to locate.
 * @returns Marker index and opening description, or null.
 */
function findCallFormStart(
    text: string,
    form: 'szv' | 'szr',
): { idx: number; start: SzStart } | null {
    const marker = `${form}(`;
    let from = text.length;
    while (from >= 0) {
        const idx = text.lastIndexOf(marker, from);
        if (idx === -1) return null;
        from = idx - 1;
        const before = text.charAt(idx - 1);
        if (/[\w$]/.test(before)) continue;
        let bodyStart = idx + marker.length;
        while (bodyStart < text.length && /\s/.test(text.charAt(bodyStart))) bodyStart++;
        if (text[bodyStart] === '{') {
            return {
                idx,
                start: { bodyStart, explicit: true, terminator: null, form },
            };
        }
    }
    return null;
}

/**
 * Describe where a quoted sz attribute's body opens: an explicit object when
 * the first non-space character is `{`, otherwise the quoted text itself.
 *
 * @param text Source text.
 * @param afterMarker Offset just past `sz="` or `sz='`.
 * @param quote Attribute quote style.
 * @returns The body's opening description.
 */
function quotedSzStart(text: string, afterMarker: number, quote: '"' | "'"): SzStart {
    let bodyStart = afterMarker;
    while (bodyStart < text.length && /\s/.test(text.charAt(bodyStart))) {
        bodyStart++;
    }
    return text[bodyStart] === '{'
        ? { bodyStart, explicit: true, terminator: null, form: 'sz' }
        : { bodyStart: afterMarker, explicit: false, terminator: quote, form: 'sz' };
}

/**
 * Every `sz` attribute in `text` the shared reader finds (`jsxAttributes`,
 * held to the engine's by one set of cases), whatever the whitespace around
 * its `=`, with its body described: `sz={{…}}` (JSX), `sz="{…}"` (an explicit
 * HTML object) or `sz="a: 1"` (an implicit one). A value of any other shape
 * is no `sz` expression the editor reads.
 *
 * @param text Source text to scan.
 * @returns Marker hits in text order.
 */
function szAttributeHits(text: string): MarkerHit[] {
    const hits: MarkerHit[] = [];
    for (const { start, value } of jsxAttributes(text, JSX_SZ_ATTRIBUTE)) {
        const opener = text[value];
        if (opener === '{' && text[value + 1] === '{') {
            hits.push({
                idx: start,
                start: { bodyStart: value + 1, explicit: true, terminator: null, form: 'sz' },
            });
        } else if (opener === '"' || opener === "'") {
            hits.push({ idx: start, start: quotedSzStart(text, value + 1, opener) });
        }
    }
    return hits;
}

/**
 * Return the rightmost sz-expression opening in `text`, or null.
 * @param text - Source text to scan.
 * @returns Description of the opening, or null if no sz expression is present.
 */
function findSzStart(text: string): SzStart | null {
    const candidates = [szAttributeHits(text).at(-1) ?? null, findCsszyxCallStart(text)].filter(
        (candidate): candidate is { idx: number; start: SzStart } => candidate !== null,
    );
    return (
        candidates.reduce<{ idx: number; start: SzStart } | null>(
            (best, candidate) => (best === null || candidate.idx > best.idx ? candidate : best),
            null,
        )?.start ?? null
    );
}

/**
 * Parse the sz context at the end of `text` (caller ensures cursor is at end).
 * @param text - Source slice ending at the cursor position.
 * @returns Context describing key/value position and current key if any.
 */
export function parseSzContext(text: string): SzContext {
    const start = findSzStart(text);
    if (start === null) {
        return NONE;
    }

    const afterOpen = openBodyBeforeCursor(text, start);
    if (afterOpen === null) return NONE;

    const state = createSzContextScanState(start);

    let index = 0;
    while (index < afterOpen.length) {
        const step = scanSzContextCharacter(afterOpen, index, start, state);
        if (step.closed) return NONE;
        index = step.index + 1;
    }

    if (state.depth <= 0) return NONE;

    // Owners of depth 2..current, outer→inner (depth 1 — the root — has none).
    const parents = state.keyStack.slice(2, state.depth + 1);
    // Every live depth is initialized by createSzContextScanState/openSzContextObject.
    const siblings = [...state.siblingsAt[state.depth]];

    if (state.lastColon >= state.segStart[state.depth]) {
        return {
            type: state.depth === 1 ? 'value' : 'variant-value',
            currentKey: state.keyAtColon,
            depth: state.depth,
            form: start.form,
            parents,
            siblings,
        };
    }
    return {
        type: state.depth === 1 ? 'key' : 'variant-key',
        currentKey: undefined,
        depth: state.depth,
        form: start.form,
        parents,
        siblings,
    };
}

/**
 * The code between an expression's opening and the cursor, each comment
 * written as spaces.
 *
 * O(n) in that text: two forward passes.
 *
 * @param text - Source slice ending at the cursor position.
 * @param start - Expression opening description.
 * @returns The body, or null when the object closed before the cursor or the
 *   cursor stands in a comment.
 */
function openBodyBeforeCursor(text: string, start: SzStart): string | null {
    const body = text.slice(start.bodyStart);
    if (!start.explicit) return body;
    if (findExplicitSzObjectEnd(text, start.bodyStart) !== -1) return null;
    // A character at the cursor survives the mask only where it is code.
    const masked = maskJsComments(`${body}|`, { jsx: false });
    return masked.endsWith('|') ? masked.slice(0, -1) : null;
}

/** Mutable state for one sz context scan. */
interface SzContextScanState {
    depth: number;
    segStart: number[];
    keyStack: string[];
    siblingsAt: Array<Set<string>>;
    lastColon: number;
    keyAtColon: string;
}

/**
 * Creates context state for explicit and virtual implicit objects.
 *
 * @param start - Expression opening description.
 * @returns Initialized scanner state.
 */
function createSzContextScanState(start: SzStart): SzContextScanState {
    if (start.explicit) {
        return {
            depth: 0,
            segStart: [0],
            keyStack: [],
            siblingsAt: [],
            lastColon: -1,
            keyAtColon: '',
        };
    }
    const siblingsAt: Array<Set<string>> = [];
    siblingsAt[1] = new Set();
    return {
        depth: 1,
        segStart: [0, 0],
        keyStack: ['', ''],
        siblingsAt,
        lastColon: -1,
        keyAtColon: '',
    };
}

/** Result of scanning one context character. */
interface SzContextScanStep {
    closed: boolean;
    index: number;
}

/**
 * Applies one structural character to the context scanner state.
 *
 * @param source - Expression body.
 * @param index - Current source offset.
 * @param start - Expression opening description.
 * @param state - Mutable scanner state.
 * @returns Updated source offset and whether the expression has closed.
 */
function scanSzContextCharacter(
    source: string,
    index: number,
    start: SzStart,
    state: SzContextScanState,
): SzContextScanStep {
    const character = source[index];
    if (!start.explicit && character === start.terminator && state.depth === 1) {
        return { closed: true, index };
    }
    if (character === '{') openSzContextObject(state, index);
    else if (character === '}') closeSzContextObject(state);
    else if (character === ',' && state.depth >= 1) resetSzContextSegment(state, index + 1);
    else if (character === ':' && state.depth >= 1) recordSzContextKey(source, index, state);
    else if ((character === '"' || character === "'") && state.depth >= 1) {
        return { closed: false, index: skipQuotedText(source, index, character) };
    } else if (character === '[' && state.depth >= 1) {
        return { closed: false, index: skipBracketText(source, index) };
    }
    return { closed: state.depth < 0, index };
}

/**
 * Opens a nested object owned by the current key.
 *
 * @param state - Mutable scanner state.
 * @param index - Opening brace offset.
 */
function openSzContextObject(state: SzContextScanState, index: number): void {
    const owner = state.lastColon >= state.segStart[state.depth] ? state.keyAtColon : '';
    state.depth++;
    state.keyStack[state.depth] = owner;
    state.siblingsAt[state.depth] = new Set();
    state.segStart[state.depth] = index + 1;
    state.lastColon = -1;
    state.keyAtColon = '';
}

/**
 * Closes the current object and discards its tracking state.
 *
 * @param state - Mutable scanner state.
 */
function closeSzContextObject(state: SzContextScanState): void {
    if (state.depth === 0) {
        state.depth = -1;
        return;
    }
    state.segStart.length = state.depth;
    state.keyStack.length = state.depth;
    state.siblingsAt.length = state.depth;
    state.depth--;
    state.lastColon = -1;
    state.keyAtColon = '';
}

/**
 * Starts a new sibling segment.
 *
 * @param state - Mutable scanner state.
 * @param segmentStart - Offset after the comma.
 */
function resetSzContextSegment(state: SzContextScanState, segmentStart: number): void {
    state.segStart[state.depth] = segmentStart;
    state.lastColon = -1;
    state.keyAtColon = '';
}

/**
 * Records a normalized key before a colon.
 *
 * @param source - Expression body.
 * @param index - Colon offset.
 * @param state - Mutable scanner state.
 */
function recordSzContextKey(source: string, index: number, state: SzContextScanState): void {
    const segment = normalizeKeySegment(source.slice(state.segStart[state.depth], index));
    if (segment === '') return;
    state.lastColon = index;
    state.keyAtColon = segment;
    state.siblingsAt[state.depth].add(segment);
}

/**
 * Skips a quoted fragment and its escaped characters.
 *
 * @param source - Source text.
 * @param start - Opening quote offset.
 * @param quote - Quote delimiter.
 * @returns Closing quote offset, or source length when unterminated.
 */
function skipQuotedText(source: string, start: number, quote: string): number {
    let index = start + 1;
    while (index < source.length && source[index] !== quote) {
        index += source[index] === '\\' ? 2 : 1;
    }
    return index;
}

/**
 * Skips a balanced square-bracket fragment.
 *
 * @param source - Source text.
 * @param start - Opening bracket offset.
 * @returns Closing bracket offset, or final source offset when unterminated.
 */
function skipBracketText(source: string, start: number): number {
    let depth = 1;
    let index = start + 1;
    while (index < source.length && depth > 0) {
        if (source[index] === '[') depth++;
        else if (source[index] === ']') depth--;
        index++;
    }
    return index - 1;
}

/**
 *
 */
export interface SzExpression {
    /**
     * Raw object text AS IT APPEARS IN SOURCE.
     *   - explicit: the `{ ... }` slice including both braces.
     *   - implicit: the attribute body (no braces) — callers must wrap before eval.
     */
    objText: string;
    /** Offset (in the source text) of the first character of `objText`. */
    startOffset: number;
    /** True when `objText` must be wrapped in `{ ... }` before `new Function` eval. */
    needsWrap: boolean;
}

/** Generic “is there a sz= at/after `from`?” — returns match info or null. */
interface MarkerHit {
    idx: number;
    start: SzStart;
}

/**
 * Find every sz expression (JSX, HTML explicit, HTML implicit) in `text`.
 * Skips string contents so braces and terminators inside quoted values don't
 * confuse the scanner.
 * @param text - Full source text to scan.
 * @returns Array of expressions with source-relative offsets.
 */
export function findSzExpressions(text: string): SzExpression[] {
    const results: SzExpression[] = [];
    // In text order; each scan resumes past the one before, so the next hit
    // is found by moving forward, never by a search from the first.
    const hits = szAttributeHits(text);
    let next = 0;
    let searchFrom = 0;

    while (searchFrom < text.length) {
        while (next < hits.length && hits[next].idx < searchFrom) next++;
        const hit = hits[next];
        if (hit === undefined) break;

        const scan = hit.start.explicit
            ? scanExplicitSzExpression(text, hit)
            : scanImplicitSzExpression(text, hit);
        if (scan.expression) results.push(scan.expression);
        searchFrom = scan.nextSearchFrom;
    }

    return results;
}

/** Result of scanning one located sz expression. */
interface SzExpressionScanResult {
    expression?: SzExpression;
    nextSearchFrom: number;
}

/**
 * Reads a balanced explicit sz object.
 *
 * @param text - Full source text.
 * @param hit - Located expression opening.
 * @returns Extracted expression and next search offset.
 */
function scanExplicitSzExpression(text: string, hit: MarkerHit): SzExpressionScanResult {
    const end = findExplicitSzObjectEnd(text, hit.start.bodyStart);
    if (end === -1) return { nextSearchFrom: hit.idx + 4 };
    return {
        expression: {
            objText: text.slice(hit.start.bodyStart, end),
            startOffset: hit.start.bodyStart,
            needsWrap: false,
        },
        nextSearchFrom: end,
    };
}

/**
 * Finds the end offset after a balanced explicit object. A brace or a quote in
 * a comment, a string or a template is not code, so the shared lexer names the
 * spans between which braces count.
 *
 * O(n) in the text from `start` to the object's end, by one forward pass; the
 * pass stops where the object closes.
 *
 * @param text - Full source text.
 * @param start - Opening brace offset.
 * @returns Offset after the closing brace, or -1 when unterminated.
 */
function findExplicitSzObjectEnd(text: string, start: number): number {
    const source = text.slice(start);
    let depth = 0;
    let index = 0;
    /**
     * Count the braces of the code before `limit`.
     *
     * @param limit - Offset the code runs to.
     * @returns Whether the object closed before it.
     */
    const closesBefore = (limit: number): boolean => {
        for (; index < limit; index++) {
            if (source[index] === '{') depth++;
            else if (source[index] === '}' && --depth === 0) return true;
        }
        return false;
    };
    // An object literal holds no JSX text, so `/*` is always a comment.
    const closed = walkJsTokens(
        source,
        token => {
            if (closesBefore(token.start)) return true;
            index = token.end;
            return false;
        },
        { jsx: false },
    );
    return closed || closesBefore(source.length) ? start + index + 1 : -1;
}

/**
 * Reads an implicit sz attribute body.
 *
 * @param text - Full source text.
 * @param hit - Located expression opening.
 * @returns Extracted expression and next search offset.
 */
function scanImplicitSzExpression(text: string, hit: MarkerHit): SzExpressionScanResult {
    const end = findImplicitSzEnd(text, hit.start.bodyStart, hit.start.terminator as string);
    if (end === -1) return { nextSearchFrom: hit.idx + 4 };
    return {
        expression: {
            objText: text.slice(hit.start.bodyStart, end),
            startOffset: hit.start.bodyStart,
            needsWrap: true,
        },
        nextSearchFrom: end + 1,
    };
}

/**
 * Finds an implicit attribute terminator while skipping nested strings.
 *
 * @param text - Full source text.
 * @param start - Attribute body offset.
 * @param terminator - Attribute quote delimiter.
 * @returns Terminator offset, or -1 when unterminated.
 */
function findImplicitSzEnd(text: string, start: number, terminator: string): number {
    let index = start;
    while (index < text.length) {
        const character = text[index];
        if (character === terminator) return index;
        if (character === '"' || character === "'") {
            index = skipQuotedText(text, index, character) + 1;
            continue;
        }
        index++;
    }
    return -1;
}

/**
 * Return the sz expression that contains the cursor, or null if none.
 * Includes the `needsWrap` flag so callers can wrap implicit forms before eval.
 * @param text - Source text (typically a windowed slice around the cursor).
 * @param cursorOffset - Cursor offset relative to `text`.
 * @returns The enclosing expression, or null.
 */
export function findSzExpressionAt(text: string, cursorOffset: number): SzExpression | null {
    for (const expr of findSzExpressions(text)) {
        const end = expr.startOffset + expr.objText.length;
        if (cursorOffset >= expr.startOffset && cursorOffset <= end) {
            return expr;
        }
    }
    return null;
}

/**
 * Convenience: return the JS object literal text that contains the cursor,
 * wrapped with `{...}` if the source used the implicit form. Returns null
 * when the cursor is outside every sz expression.
 * @param text - Source text (windowed slice).
 * @param cursorOffset - Cursor offset relative to `text`.
 * @returns JS-object-literal string ready for eval, or null.
 */
export function extractSzObjectAt(text: string, cursorOffset: number): string | null {
    const expr = findSzExpressionAt(text, cursorOffset);
    if (expr === null) {
        return null;
    }
    return expr.needsWrap ? `{ ${expr.objText} }` : expr.objText;
}
