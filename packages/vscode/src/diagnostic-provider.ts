/**
 * Diagnostic provider — reports the sz keys the build would report.
 *
 * Runs on document open and after a 300ms debounce on content changes.
 * Only activates when `csszyx.enableDiagnostics` is true (default: true).
 *
 * Valid keys:
 *   - PROPERTY_MAP keys (p, bg, text, ...)
 *   - BOOLEAN_SHORTHANDS (truncate, grow, ring, container, ...)
 *   - KNOWN_SPECIAL_PROPERTIES lowered by dedicated compiler branches
 *   - KNOWN_VARIANTS used as top-level keys (hover, sm, dark, ...)
 *   - Arbitrary variant keys ([&:hover], ...)
 *   - `css` (arbitrary CSS escape hatch)
 *
 * Removed boolean sugar set to `true` (`flex: true`, `tabularNums: true`) is
 * reported even when the key is also a property, as the build reports it.
 * Any other key gets the code the engine gives it — `removed-key`,
 * `canonical-key`, `numeric-key` or `unknown-key` — with the args the
 * engine would carry, and its message is filled from the registry's
 * templates, so the editor and the build say the same words and link the
 * same `/e/<code>` page.
 */

import { SZ_DIAGNOSTIC_COMPUTED_VALUES, suggestSzKey } from '@csszyx/compiler';
import {
    REMOVED_BOOLEAN_SUGAR,
    REPLACED_KEYS,
    SPLIT_SHORTHAND_KEYS,
} from '@csszyx/compiler/browser';
import {
    fillSzDiagnosticTemplate,
    SZ_EDITOR_DIAGNOSTIC_TEMPLATES,
} from '@csszyx/compiler/internal';
import * as vscode from 'vscode';

import {
    BOOLEAN_SHORTHANDS,
    KNOWN_SPECIAL_PROPERTIES,
    KNOWN_VARIANTS,
    MIGRATION_NOTES,
    PROPERTY_MAP,
    SPECIAL_VARIANTS,
    SUGGESTION_MAP,
    SZ_PROPERTY_KEYS,
    SZ_VARIANT_KEYS,
} from './data.js';
import { findSzExpressions } from './parser.js';
import { type KeySpan, parseObjectLiteralSafe } from './safe-eval.js';

const DIAGNOSTIC_SOURCE = 'csszyx';

/** Set of all valid top-level sz prop keys (built once).
 *
 * Every vocabulary the compiler accepts has to be listed, including
 * `SPECIAL_VARIANTS` — the parametric ones (`group`, `peer`, `data`, `aria`,
 * `has`, `not`, `supports`) live in their own set because they take a nested
 * key rather than a value, and leaving that set out flagged all seven as
 * unknown props. `group: { hover: … }` is documented on the front page.
 */
const VALID_KEYS = new Set<string>([
    ...Object.keys(PROPERTY_MAP),
    ...BOOLEAN_SHORTHANDS,
    ...KNOWN_SPECIAL_PROPERTIES,
    ...KNOWN_VARIANTS,
    ...SPECIAL_VARIANTS,
    ...SZ_PROPERTY_KEYS,
    ...SZ_VARIANT_KEYS,
]);

/**
 * Returns true for keys that are always valid regardless of content.
 * @param key - The sz prop key to validate
 * @returns True if the key is a known sz prop, boolean shorthand, variant, or arbitrary variant
 */
function isValidKey(key: string): boolean {
    // `[&:hover]` is an arbitrary variant and `@sidebar` may name a container,
    // so the build reports neither.
    return VALID_KEYS.has(key) || key.startsWith('[') || key.startsWith('@');
}

/** A key the build reports, as the engine names it. */
export interface KeyIssue {
    code: keyof typeof SZ_EDITOR_DIAGNOSTIC_TEMPLATES;
    args: Readonly<Record<string, string>>;
}

/**
 * A number, the mark of an array or spread passed as an sz object: digits,
 * with an optional fraction of digits (`is_numeric_key` in the engine).
 */
const NUMERIC_KEY = /^\d+(?:\.\d+)?$/;

/**
 * The engine's verdict on removed boolean sugar: a sugar key set to literally
 * `true` emits no class whether or not a table knows the key (`flex` is also a
 * property), so it is asked before any other check.
 *
 * @param key - The key.
 * @param value - Its parsed value.
 * @returns Its code and args, or `undefined` when the key is not sugar set to `true`.
 */
function removedSugarIssue(key: string, value: unknown): KeyIssue | undefined {
    const removed = value === true ? REMOVED_BOOLEAN_SUGAR[key] : undefined;
    if (removed === undefined) return undefined;
    return {
        code: 'removed-key',
        args: {
            form: REPLACED_KEYS.has(key) ? 'sugar-replaced' : 'sugar',
            key,
            replacement: `${removed.key}: '${removed.value}'`,
        },
    };
}

/**
 * The engine's verdict on a key, in the engine's order: removed boolean sugar,
 * a removed key, a flag that was replaced, an alias or a split shorthand, a
 * number, or a key that may still be a project's own utility.
 *
 * @param key - The key.
 * @param value - Its parsed value; only `true` can make it removed sugar.
 * @returns Its code and args.
 */
export function keyIssue(key: string, value?: unknown): KeyIssue {
    const sugar = removedSugarIssue(key, value);
    if (sugar !== undefined) return sugar;
    if (MIGRATION_NOTES[key] !== undefined) {
        return { code: 'removed-key', args: { form: 'removed', key } };
    }
    const canonical = SUGGESTION_MAP[key];
    if (canonical !== undefined && REPLACED_KEYS.has(key)) {
        return {
            code: 'removed-key',
            args: { form: 'replaced', key, replacement: `${canonical}: true` },
        };
    }
    if (canonical !== undefined) return { code: 'canonical-key', args: { form: 'alias', key } };
    const split = SPLIT_SHORTHAND_KEYS[key];
    if (split !== undefined) return { code: 'canonical-key', args: { form: split, key } };
    if (NUMERIC_KEY.test(key)) return { code: 'numeric-key', args: { key } };
    const suggestion = suggestSzKey(key);
    return { code: 'unknown-key', args: suggestion === null ? { key } : { key, suggestion } };
}

/**
 * What the build reports for one key of an `sz` object.
 *
 * @param key - The key.
 * @param value - Its parsed value.
 * @returns The code and args, or `undefined` when the build accepts the key.
 */
function buildIssue(key: string, value: unknown): KeyIssue | undefined {
    if (isValidKey(key) && removedSugarIssue(key, value) === undefined) return undefined;
    const issue = keyIssue(key, value);
    // A key no table names is a variant when it holds an object, such as
    // `tablet` or `1440`, breakpoints of the project's theme. One a letter
    // from a known key is no typo to name here: `hocus` is a variant projects
    // define.
    const isVariant = value !== null && typeof value === 'object';
    const nameless = issue.code === 'unknown-key' || issue.code === 'numeric-key';
    return nameless && isVariant ? undefined : issue;
}

/**
 * A key's message as the editor shows it: the sentence, then the `help:` and
 * `note:` lines a terminal prints under it.
 *
 * @param issue - The key's code and args.
 * @returns The message and the code's page.
 */
export function keyIssueMessage(issue: KeyIssue): { message: string; docs: string } {
    const { text, help, note, docs } = fillSzDiagnosticTemplate(
        SZ_EDITOR_DIAGNOSTIC_TEMPLATES[issue.code],
        issue,
        SZ_DIAGNOSTIC_COMPUTED_VALUES,
    );
    const labelled = [
        ['help', help],
        ['note', note],
    ].filter((part): part is [string, string] => part[1] !== undefined);
    const lines = [text, ...labelled.map(([label, part]) => `${label}: ${part}`)];
    return { message: lines.join('\n'), docs };
}

/**
 * Build the diagnostic for one key the build reports, within an sz expression.
 *
 * @param document Document being validated.
 * @param start Where the key starts in the document.
 * @param end Where it ends.
 * @param issue What the build reports for it.
 * @returns The diagnostic.
 */
function createKeyDiagnostic(
    document: vscode.TextDocument,
    start: number,
    end: number,
    issue: KeyIssue,
): vscode.Diagnostic {
    const range = new vscode.Range(document.positionAt(start), document.positionAt(end));
    const { message, docs } = keyIssueMessage(issue);
    const diagnostic = new vscode.Diagnostic(range, message, vscode.DiagnosticSeverity.Warning);
    diagnostic.source = DIAGNOSTIC_SOURCE;
    diagnostic.code = { value: issue.code, target: vscode.Uri.parse(docs) };
    return diagnostic;
}

/**
 * Validate all sz props in the document and populate the diagnostic collection.
 * @param document - The document to validate
 * @param collection - The diagnostic collection to write results into
 */
export function validateDocument(
    document: vscode.TextDocument,
    collection: vscode.DiagnosticCollection,
): void {
    const config = vscode.workspace.getConfiguration('csszyx');
    if (!config.get<boolean>('enableDiagnostics', true)) {
        collection.set(document.uri, []);
        return;
    }

    const text = document.getText();
    const diagnostics: vscode.Diagnostic[] = [];

    for (const { objText, startOffset, needsWrap } of findSzExpressions(text)) {
        const opening = needsWrap ? '{ ' : '';
        const keys = new Map<string, KeySpan>();
        const obj = parseObjectLiteralSafe(needsWrap ? `${opening}${objText} }` : objText, keys);
        if (!obj) continue;

        for (const [key, value] of Object.entries(obj)) {
            const issue = buildIssue(key, value);
            if (issue === undefined) continue;
            const span = keys.get(key) as KeySpan;
            const base = startOffset - opening.length;
            diagnostics.push(
                createKeyDiagnostic(document, base + span.start, base + span.end, issue),
            );
        }
    }

    collection.set(document.uri, diagnostics);
}

/**
 * Create a debounced version of validateDocument (300ms delay).
 * @param collection - The diagnostic collection to pass to validateDocument
 * @returns A function that debounces validation calls per document URI
 */
export function createDebouncedValidator(
    collection: vscode.DiagnosticCollection,
): (doc: vscode.TextDocument) => void {
    const timers = new Map<string, ReturnType<typeof setTimeout>>();

    return (doc: vscode.TextDocument) => {
        const key = doc.uri.toString();
        const existing = timers.get(key);
        if (existing) {
            clearTimeout(existing);
        }

        timers.set(
            key,
            setTimeout(() => {
                timers.delete(key);
                // The document can close inside the debounce window. Validating
                // it anyway would re-add diagnostics AFTER the close handler
                // deleted them, leaving ghost entries in the collection for a
                // file that is no longer open.
                if (doc.isClosed) {
                    return;
                }
                validateDocument(doc, collection);
            }, 300),
        );
    };
}
