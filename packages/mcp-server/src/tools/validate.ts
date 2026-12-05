/**
 * csszyx_validate — Validate a sz object for correctness before using it.
 *
 * Checks each key against the real compiler's generated canonical-key sets,
 * then compiles every entry with the engine and reads the diagnostics it
 * returns. An entry that emits no class and has a diagnostic is an error (a
 * moved value, a replaced or removed key), and so is an `unknown-key`: which
 * keys exist is the engine's answer, so a key the transform compiles (`--x`,
 * a project breakpoint) is never called unknown in the same reply. Any other
 * diagnostic is a warning.
 * The engine returns its diagnostics per call, so the answer is the same on
 * every call — the console warnings the runtime transform prints are deduped
 * per process and muted in production, and are not read.
 *
 * Each engine diagnostic comes as its parts — `code`, the main sentence as
 * `message`, `help`, `note` and `url` — the fields `csszyx check --json`
 * writes, with the id as `code` (`kind` there), so a caller reads advice
 * without cutting a terminal layout apart.
 *
 * The classes are then asked of the project's Tailwind, as `check` asks them
 * (`dead-class` and its kinds), at the config's levels for `file` when given.
 *
 * Example: { padding: 4 } → error "Unknown prop 'padding'. Use 'p' instead."
 */

import { type ClassFinding, type ProjectAnswers, projectAnswers } from '@csszyx/cli';
import {
    BOOLEAN_SHORTHANDS,
    CLASS_LIST_SPACE,
    KNOWN_SPECIAL_PROPERTIES,
    PROPERTY_MAP,
    REMOVED_BOOLEAN_SUGAR,
    REPLACED_KEYS,
    renderSzDiagnosticParts,
    SUGGESTION_MAP,
    SZ_DIAGNOSTIC_COMPUTED_VALUES,
    type SzDiagnosticCode,
    type SzDiagnosticIssue,
    type SzObject,
    transform,
} from '@csszyx/compiler';
import { transformSource } from '@csszyx/compiler/engine';
import { MAX_SZ_DEPTH } from '@csszyx/compiler/sz-limits';
import { z } from 'zod';

import { escapeUnsafeChars } from './source-literal.js';
import { underscoreSpaceAnswers, underscoreUncheckedNote } from './underscore-space.js';

export const validateSchema = z.object({
    sz: z
        .record(z.string(), z.any())
        .describe('The sz prop object to validate. Example: { padding: 4, bg: "blue-500" }'),
    file: z
        .string()
        .optional()
        .describe("The file the object is written in, for csszyx.config's per-file overrides."),
});

/** Validated input type for the csszyx_validate tool. */
export type ValidateInput = z.infer<typeof validateSchema>;

/** One engine diagnostic, as its parts. */
interface ToolDiagnostic {
    /** The diagnostic id. */
    code: SzDiagnosticCode;
    /** The main sentence. */
    message: string;
    /** What to do, when the code says. */
    help?: string;
    /** What happened to the output, when the code says. */
    note?: string;
    /** The code's page. */
    url: string;
}

/**
 * A single validation error for an sz prop key: the key check's own message,
 * or the engine diagnostic that explains why the entry emits nothing.
 */
interface ValidationError extends Partial<Omit<ToolDiagnostic, 'message'>> {
    key: string;
    message: string;
    suggestion?: string;
}

/**
 * Return the validation error for one sz entry, if any.
 *
 * @param key Candidate sz key.
 * @param value Candidate sz value.
 * @returns Validation error when the entry is unsupported.
 */
function validateEntry(key: string, value: unknown): ValidationError | undefined {
    // Own entries only: `toString` is a word an author can write as a key.
    const suggestion = Object.hasOwn(SUGGESTION_MAP, key) ? SUGGESTION_MAP[key] : undefined;
    if (suggestion) {
        return {
            key,
            message: REPLACED_KEYS.has(key)
                ? `'${key}' was replaced by '${suggestion}' in 0.18.0.`
                : `Unknown prop '${key}'. This is a CSS property name, not an sz key.`,
            suggestion: `Use '${suggestion}' instead. Example: { ${suggestion.split(/[\s/(]/)[0]}: ${JSON.stringify(value)} }`,
        };
    }

    const removed = Object.hasOwn(REMOVED_BOOLEAN_SUGAR, key)
        ? REMOVED_BOOLEAN_SUGAR[key]
        : undefined;
    if (removed && value === true) {
        return {
            key,
            message: REPLACED_KEYS.has(key)
                ? `'${key}: true' was replaced; it emits no class.`
                : `'${key}: true' boolean sugar was removed; it emits no class.`,
            suggestion: `Use { ${removed.key}: ${JSON.stringify(removed.value)} } instead.`,
        };
    }

    return undefined;
}

/** Filename the engine attributes diagnostics to; no message names it. */
const PREVIEW_FILE = 'validate.tsx';

/** One `key: value` entry at the end of a chain of variant keys. */
interface Leaf {
    /** Variant keys down to the entry, then the entry's own key. */
    path: string[];
    value: unknown;
}

/**
 * Whether a key names a property rather than a variant.
 *
 * @param key Candidate sz key.
 * @returns True when the compiler lowers the key as a property.
 */
function isPropertyKey(key: string): boolean {
    return (
        Object.hasOwn(PROPERTY_MAP, key) ||
        BOOLEAN_SHORTHANDS.has(key) ||
        KNOWN_SPECIAL_PROPERTIES.has(key)
    );
}

/**
 * Every property entry of an sz object, walking into variant objects.
 *
 * @param sz The object to walk.
 * @param path Variant keys above it.
 * @returns The entries, in object order.
 */
function leaves(sz: Record<string, unknown>, path: string[] = []): Leaf[] {
    // Past the depth limit the transform throws, and a self-referencing
    // object would never end: stop and let the compiler report it.
    return Object.entries(sz).flatMap(([key, value]) =>
        value !== null &&
        typeof value === 'object' &&
        !Array.isArray(value) &&
        !isPropertyKey(key) &&
        path.length < MAX_SZ_DEPTH
            ? leaves(value as Record<string, unknown>, [...path, key])
            : [{ path: [...path, key], value }],
    );
}

/**
 * Rebuild one entry inside its variant chain.
 *
 * @param leaf The entry.
 * @returns An sz object holding only that entry.
 */
function nest(leaf: Leaf): Record<string, unknown> {
    return leaf.path.reduceRight<unknown>((inner, key) => ({ [key]: inner }), leaf.value) as Record<
        string,
        unknown
    >;
}

/**
 * One engine diagnostic as its parts, with no place: the module it was
 * lowered in is this tool's own.
 *
 * @param issue The diagnostic.
 * @returns Its parts.
 */
function toolDiagnostic(issue: SzDiagnosticIssue): ToolDiagnostic {
    const { text, help, note, docs } = renderSzDiagnosticParts(
        issue,
        SZ_DIAGNOSTIC_COMPUTED_VALUES,
    );
    // An absent part stays `undefined`, which the JSON leaves out.
    return { code: issue.code, message: text, help, note, url: docs };
}

/**
 * The engine's diagnostics for an sz object, location removed.
 *
 * JSON is a JavaScript expression, so the object goes into the source with
 * only the characters a JS parser reacts to escaped.
 * An object JSON cannot write (one that references itself) reports nothing
 * here; the runtime transform reports it as `transformError`. An engine that
 * cannot run throws: with no issues to read, the object is not known to be
 * valid, and the call fails with the engine's own error.
 *
 * @param sz The object to compile.
 * @returns The diagnostics.
 */
function engineDiagnostics(sz: Record<string, unknown>): ToolDiagnostic[] {
    const result = engineResult(sz);
    // Both engine artifacts always report the issue list.
    return result === null ? [] : (result.issues as SzDiagnosticIssue[]).map(toolDiagnostic);
}

/**
 * Compile an object as one element of a module.
 *
 * @param sz The object to compile.
 * @param classPrefix The Tailwind prefix to lower with, or null for none.
 * @returns The engine's result, or null for an object JSON cannot write.
 */
function engineResult(
    sz: Record<string, unknown>,
    classPrefix: string | null = null,
): ReturnType<typeof transformSource> | null {
    let json: string;
    try {
        json = JSON.stringify(sz);
    } catch {
        return null;
    }
    const source = `export const A = () => <p sz={${escapeUnsafeChars(json)}} />;`;
    return transformSource(source, { filename: PREVIEW_FILE, classPrefix });
}

/**
 * Run the runtime transform with its console warnings silenced: the engine's
 * diagnostics already carry them, and a deduped copy would only add noise.
 *
 * @param sz The object to transform.
 * @returns The class names.
 */
function quietTransform(sz: SzObject): { className: string } {
    const originalWarn = console.warn;
    console.warn = () => {};
    try {
        return transform(sz);
    } finally {
        console.warn = originalWarn;
    }
}

/**
 * Whether one entry, lowered on its own, emits no class.
 *
 * @param leaf The entry, with its path from the object root.
 * @returns True when it emits nothing; false when it does or cannot be lowered.
 */
function emitsNoClass(leaf: Leaf): boolean {
    let className: string | undefined;
    try {
        className = quietTransform(nest(leaf) as SzObject).className;
    } catch {
        // Too deep: reported once, as transformError.
    }
    return className === '';
}

/**
 * File one entry's diagnostics: an entry that emits nothing, or whose key the
 * engine does not know, is an error, one per diagnostic; an entry the key
 * check already rejected keeps its error.
 *
 * @param key The entry's dotted path.
 * @param diagnostics The engine's diagnostics for it.
 * @param emitsNothing Whether it emits no class.
 * @param errors Key-level errors so far, mutated in place.
 * @returns Whether the diagnostics now belong to an error, not a warning.
 */
function recordEntryDiagnostics(
    key: string,
    diagnostics: ToolDiagnostic[],
    emitsNothing: boolean,
    errors: ValidationError[],
): boolean {
    const keyed = diagnostics.map(diagnostic => ({ key, ...diagnostic }));
    if (errors.some(error => error.key === key)) return true;
    if (!emitsNothing && !diagnostics.some(diagnostic => diagnostic.code === 'unknown-key')) {
        return false;
    }
    errors.push(...keyed);
    return true;
}

/**
 * Turn each entry's diagnostics into errors (no class emitted) or warnings.
 *
 * @param sz The object to check.
 * @param errors Key-level errors so far, mutated in place.
 * @returns The warnings.
 */
function diagnoseEntries(sz: Record<string, unknown>, errors: ValidationError[]): ToolDiagnostic[] {
    // A diagnostic is compared by its parts, as one string.
    const errorMessages = new Set<string>();
    const warnings = new Map<string, ToolDiagnostic>();
    for (const leaf of leaves(sz)) {
        const diagnostics = engineDiagnostics(nest(leaf));
        if (diagnostics.length === 0) continue;
        const recorded = recordEntryDiagnostics(
            leaf.path.join('.'),
            diagnostics,
            emitsNoClass(leaf),
            errors,
        );
        if (recorded) {
            for (const diagnostic of diagnostics) errorMessages.add(JSON.stringify(diagnostic));
        }
    }
    // Diagnostics about the object as a whole (a stand-alone key beside its
    // groups) belong to no one entry, so they are read off the full object.
    for (const diagnostic of engineDiagnostics(sz)) {
        const id = JSON.stringify(diagnostic);
        if (!errorMessages.has(id)) warnings.set(id, diagnostic);
    }
    return [...warnings.values()];
}

/**
 * Validate a sz prop object and report unknown keys, CSS property name mistakes, and transform errors.
 * @param input - The validated input object.
 * @returns MCP tool response with validation results.
 */
export function handleValidate(input: ValidateInput): {
    content: Array<{ type: 'text'; text: string }>;
} {
    return reply(validation(input));
}

/**
 * {@link handleValidate}, with each `_` the project's Tailwind reads as a
 * space added to the warnings: the question the build asks, answered before
 * the object is written. An `_` that could not be asked about, with no
 * stylesheet to ask, is said in `underscoreNote`.
 *
 * @param input - The validated input object.
 * @param context - Where the project is; the server's working directory by default.
 * @param context.cwd - The project root.
 * @returns MCP tool response with validation results.
 */
export async function handleValidateInProject(
    input: ValidateInput,
    context: { cwd?: string } = {},
): Promise<{ content: Array<{ type: 'text'; text: string }> }> {
    const validated = validation(input);
    // One project for both questions: its stylesheets compile at most once.
    // Lowered under the project's prefix, as the build lowers it: that
    // Tailwind serves only the prefixed class.
    const answers = projectAnswers(context.cwd ?? process.cwd());
    const { prefix } = await answers.prefix();
    const result = engineResult(input.sz, prefix);
    const underscore = await underscoreSpaceAnswers(result, answers, PREVIEW_FILE, prefix);
    const found = underscore.found.map(({ key, value, className, literal, spaced, escaped }) =>
        toolDiagnostic({
            code: 'underscore-space',
            args: { key, value, className, literal, spaced, escaped },
        } as SzDiagnosticIssue),
    );
    const classes = await classAnswers(input.sz, answers, prefix, input.file);
    const errors = [...(validated.errors ?? []), ...classes.errors];
    const warnings = [...(validated.warnings ?? []), ...found, ...classes.warnings];
    return reply({
        ...validated,
        valid: validated.valid && classes.errors.length === 0,
        errors: errors.length > 0 ? errors : undefined,
        // The classes as the project serves them: the engine's, lowered under
        // its prefix as the build lowers them, not a second copy of the rule.
        ...(prefix === null || validated.transformResult === undefined || result === null
            ? {}
            : {
                  transformResult: {
                      className: [...result.classes].join(' '),
                      classCount: [...result.classes].length,
                  },
              }),
        warnings: warnings.length > 0 ? warnings : undefined,
        ...(underscore.skipped === null
            ? {}
            : { underscoreNote: underscoreUncheckedNote(underscore.skipped) }),
        ...(classes.skipped === null ? {} : { classesUnchecked: classes.skipped }),
    });
}

/**
 * What the project's Tailwind does with the object's classes, asked as
 * `csszyx check` asks it: a class at the config's `error` level is an error
 * (`dead-class` is one in both presets), any other a warning. Each entry is
 * lowered on its own under the prefix, so an error names the entry that
 * writes the class.
 *
 * @param sz - The object.
 * @param answers - The project.
 * @param prefix - The project's prefix, or null for none.
 * @param file - The file the object is written in, for the config's overrides.
 * @returns The errors, the warnings, and why the classes were not asked about.
 */
async function classAnswers(
    sz: Record<string, unknown>,
    answers: ProjectAnswers,
    prefix: string | null,
    file: string | undefined,
): Promise<{ errors: ValidationError[]; warnings: ToolDiagnostic[]; skipped: string | null }> {
    const owners = leaves(sz).map(leaf => ({
        key: leaf.path.join('.'),
        classes: new Set<string>(engineResult(nest(leaf), prefix)?.classes),
    }));
    const classes = [...new Set(owners.flatMap(owner => [...owner.classes]))];
    let answered: Awaited<ReturnType<ProjectAnswers['classFindings']>>;
    try {
        answered = await answers.classFindings(classes, file);
    } catch (error) {
        // The rest of the answer stands: only the classes go unchecked.
        const reason = error instanceof Error ? error.message : String(error);
        answered = { findings: [], skipped: `asking it failed: ${reason}` };
    }
    const { findings, skipped } = answered;
    const errors: ValidationError[] = [];
    const warnings: ToolDiagnostic[] = [];
    for (const finding of findings) {
        const diagnostic = classDiagnostic(finding);
        if (finding.level !== 'error') warnings.push(diagnostic);
        for (const { key, classes } of owners) {
            if (finding.level === 'error' && classes.has(finding.className)) {
                errors.push({ key, ...diagnostic });
            }
        }
    }
    return { errors, warnings, skipped };
}

/**
 * @param finding - What the project's Tailwind does with one class.
 * @returns It as the tool's diagnostic parts.
 */
function classDiagnostic(finding: ClassFinding): ToolDiagnostic {
    const { code, message, help, note, url } = finding;
    return { code: code as SzDiagnosticCode, message, help, note, url };
}

/**
 * @param payload - What the tool answers.
 * @returns The MCP response carrying it.
 */
function reply(payload: object): { content: Array<{ type: 'text'; text: string }> } {
    return { content: [{ type: 'text' as const, text: JSON.stringify(payload, null, 2) }] };
}

/**
 * Validate an object: its keys, the engine's diagnostics, and its classes.
 *
 * @param input - The validated input object.
 * @returns The answer, before it is written as text.
 */
function validation(input: ValidateInput): {
    valid: boolean;
    errors?: ValidationError[];
    warnings?: ToolDiagnostic[];
    transformResult?: { className: string; classCount: number };
    transformError?: string;
} {
    const errors: ValidationError[] = [];

    for (const key of Object.keys(input.sz)) {
        const error = validateEntry(key, input.sz[key]);
        if (error) {
            errors.push(error);
        }
    }
    const warnings = diagnoseEntries(input.sz, errors);

    let transformResult: { className: string } | null = null;
    let transformError: string | null = null;
    try {
        transformResult = quietTransform(input.sz);
    } catch (err) {
        transformError = err instanceof Error ? err.message : String(err);
    }

    return {
        valid: errors.length === 0 && !transformError,
        errors: errors.length > 0 ? errors : undefined,
        warnings: warnings.length > 0 ? warnings : undefined,
        transformResult: transformResult
            ? {
                  className: transformResult.className,
                  classCount: transformResult.className.split(CLASS_LIST_SPACE).filter(Boolean)
                      .length,
              }
            : undefined,
        transformError: transformError ?? undefined,
    };
}
