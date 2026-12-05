/**
 * csszyx explain — print the Tailwind className(s) an sz object compiles to.
 *
 * A verification one-liner: paste an sz object literal and see exactly what
 * csszyx emits, without setting up a build or grepping the bundle.
 *
 *   csszyx explain "{ p: 4, bg: 'blue-500', hover: { bg: 'blue-700' } }"
 *   → p-4 bg-blue-500 hover:bg-blue-700
 *
 * The literal is placed on one element of a synthesized module and lowered by
 * the engine the build runs, so the answer is the build's answer: the class it
 * writes, the style variable it sets at runtime, the diagnostics it reports, or
 * the `_sz()` call it leaves when it cannot resolve the object. This command
 * used to read the literal with a TypeScript walker and lower it with the
 * runtime transform, a second definition of static that disagreed with the
 * build on shapes as plain as `{ p: +4 }` and `{ p: [4] }`.
 *
 * The classes are then asked of the project's Tailwind, as `csszyx check` asks
 * them of a scan: a class it serves no CSS for is reported, and one at the
 * config's `error` level fails the command. Lowered under the project's prefix,
 * as the build lowers it. `--json` prints the same answer as one document.
 *
 * No eval is used: the engine reads the literal as source, never executes it.
 */

import { existsSync } from 'node:fs';
import path from 'node:path';

import {
    renderSzDiagnosticParts,
    renderUnplacedDiagnostic,
    type SourceTransformResult,
    SZ_DIAGNOSTIC_COMPUTED_VALUES,
    type SzDiagnosticIssue,
} from '@csszyx/compiler';
import { transformSource } from '@csszyx/compiler/engine';
import { CsszyxError, isCsszyxError } from '@csszyx/compiler/errors';
import { findEmittedClassName } from '@csszyx/compiler/internal';

import { partLines } from '../scanner/check-report.js';
import { type ClassFinding, projectAnswers } from '../scanner/project-answers.js';
import { registryMessage } from '../utils/registry-words.js';
import { printError, printInfo, printWarn } from '../utils/terminal-ui.js';

/** Why `csszyx explain` refuses its input, by the registry's ids and args. */
export type ExplainParseFailure =
    | { readonly code: 'parse-error'; readonly args: { readonly form: 'expression' } }
    | {
          readonly code: 'explain-input-invalid';
          readonly args:
              | { readonly form: 'not-one-expression'; readonly input: string }
              | {
                    readonly form: 'runtime-only';
                    readonly input: string;
                    readonly diagnostics?: readonly string[];
                };
      };

/**
 * Thrown when the argument is not an sz object the build resolves to classes.
 * A csszyx error: `parse-error` for input that does not parse,
 * `explain-input-invalid` for one that is not one sz expression the build
 * lowers.
 */
export class ExplainParseError extends CsszyxError {
    /**
     * @param failure - Its registry id and args; the message is the
     *        registry's words for them.
     */
    constructor(failure: ExplainParseFailure) {
        // No place: the synthesized module's file and positions mean nothing
        // to the reader.
        super({ ...failure, message: registryMessage(failure) });
        this.name = 'ExplainParseError';
    }
}

/** One engine artifact, or the selection a build makes between them. */
export type ExplainEngine = (
    source: string,
    options: { filename: string; classPrefix?: string | null },
) => SourceTransformResult;

/** What the build does with one sz object. */
export interface SzExplanation {
    /** The className the build writes; empty when the object yields no class. */
    className: string;
    /** Custom properties the build sets through `style`, whose values are read at runtime. */
    runtimeValues: string[];
    /** The engine's diagnostics for the object, without the synthesized location. */
    diagnostics: string[];
    /** The same diagnostics, as their parts. */
    diagnosticParts: DiagnosticParts[];
}

/** One diagnostic as its parts: the fields of `csszyx check --json`, with the id as `code` (`kind` there). */
export interface DiagnosticParts {
    /** The diagnostic id. */
    code: string;
    /** The main sentence. */
    message: string;
    /** What to do, when the code says. */
    help?: string;
    /** What happened to the output, when the code says. */
    note?: string;
    /** The code's page. */
    url: string;
}

/** Name of the synthesized module; it appears in nothing the user reads. */
const FILENAME = 'sz.tsx';
const PREFIX = 'export const A = () => <div sz={';
const SUFFIX = '} />;\n';

/**
 * Read the className attribute the engine wrote on the synthesized element.
 * @param code - The engine's output for the synthesized module.
 * @returns The static className, `''` for none, or null when the build left
 *          the object to the runtime.
 */
function emittedClassName(code: string): string | null {
    return findEmittedClassName(code)?.className ?? null;
}

/**
 * Resolve an sz object literal to what the build emits for it.
 * @param input - The sz object literal source, e.g. "{ p: 4, bg: 'blue-500' }".
 * @param engine - The engine artifact to lower with; the build's own choice by default.
 * @param classPrefix - The Tailwind prefix to lower with, or null for none.
 * @returns The className, runtime style variables and diagnostics.
 * @throws {ExplainParseError} when the input does not parse, is more than one
 *         expression, or is left to the runtime `_sz()` helper.
 */
export function explainSz(
    input: string,
    engine: ExplainEngine = transformSource,
    classPrefix: string | null = null,
): SzExplanation {
    const result = engine(`${PREFIX}${input}${SUFFIX}`, { filename: FILENAME, classPrefix });
    if (result.issues?.some(issue => issue.code === 'parse-error')) {
        throw new ExplainParseError({ code: 'parse-error', args: { form: 'expression' } });
    }
    // Rendered without a place: the synthesized module's file and positions
    // mean nothing to the reader.
    const issues = result.issues ?? [];
    const diagnostics = issues.map(renderUnplacedDiagnostic);
    if (result.code.match(/ (?:className|sz)=[{"]/g)?.length !== 1) {
        throw new ExplainParseError({
            code: 'explain-input-invalid',
            args: { form: 'not-one-expression', input },
        });
    }
    const className = emittedClassName(result.code);
    if (className === null) {
        // The diagnostics are whole messages of their own, so they stay in
        // `args` for the command to print under this one, not in its words.
        throw new ExplainParseError({
            code: 'explain-input-invalid',
            args: {
                form: 'runtime-only',
                input,
                ...(diagnostics.length > 0 ? { diagnostics } : {}),
            },
        });
    }
    const runtimeValues = [...result.code.matchAll(/"(--_sz-[\w-]+)":/g)].map(match => match[1]);
    const diagnosticParts = issues.map(issue => {
        const { text, help, note, docs } = renderSzDiagnosticParts(
            issue as SzDiagnosticIssue,
            SZ_DIAGNOSTIC_COMPUTED_VALUES,
        );
        return { code: issue.code, message: text, help, note, url: docs };
    });
    return { className, runtimeValues, diagnostics, diagnosticParts };
}

/** What `csszyx explain` is asked to do. */
export interface ExplainOptions {
    /** Print one JSON document instead of the text. */
    json?: boolean;
    /** The project whose Tailwind answers; the current directory by default. */
    cwd?: string;
    /** The file the object is written in, for the config's `overrides`. */
    file?: string;
}

/**
 * Print a csszyx error: a refusal of the input, or the engine's own failure.
 * In text, its registry words, which carry their own header; in JSON, its
 * parts under `error`.
 *
 * @param error - What was thrown.
 * @param json - Whether stdout is the JSON document.
 */
function reportCsszyxError(error: CsszyxError, json: boolean): void {
    const { diagnostics = [] } = error.args as { diagnostics?: readonly string[] };
    if (json) {
        const { text, help, note, docs } = renderSzDiagnosticParts(
            { code: error.code, args: error.args } as SzDiagnosticIssue,
            SZ_DIAGNOSTIC_COMPUTED_VALUES,
        );
        const parts = { code: error.code, message: text, help, note, url: docs, diagnostics };
        console.log(JSON.stringify({ error: parts }, null, 2));
        return;
    }
    console.log(error.message);
    for (const diagnostic of diagnostics) printWarn(diagnostic);
}

/**
 * Print a failure that has no registry id: its sentence and what to do.
 *
 * @param message - What failed.
 * @param help - What to do.
 * @param json - Whether stdout is the JSON document.
 */
function reportFailure(message: string, help: string, json: boolean): void {
    if (json) {
        console.log(JSON.stringify({ error: { message, help } }, null, 2));
        return;
    }
    printError(`${message}\n  help: ${help}`);
}

/**
 * Say that anything else thrown is a csszyx bug, and how to report it.
 *
 * @param error - What was thrown.
 * @param json - Whether stdout is the JSON document.
 */
function reportBug(error: unknown, json: boolean): void {
    const reason = error instanceof Error ? error.message : String(error);
    reportFailure(
        `Could not explain this sz object: ${reason}`,
        'report this csszyx bug at https://github.com/nguyennhutien/csszyx/issues with this message, the csszyx version and the sz object you passed.',
        json,
    );
}

/**
 * Why the project's Tailwind could not be asked, from what the asking threw.
 *
 * @param error - What was thrown.
 * @returns The reason, as the `skipped` answers word it.
 */
function uncheckedReason(error: unknown): string {
    return `asking it failed: ${error instanceof Error ? error.message : String(error)}`;
}

/**
 * Print what the build and the project's Tailwind say of the object.
 *
 * @param explained - What the build emits.
 * @param classes - What the project's Tailwind says of its classes.
 * @param classes.findings - Each class it reports.
 * @param classes.skipped - Why it was not asked, or null.
 */
function printExplanation(
    explained: SzExplanation,
    classes: { findings: ClassFinding[]; skipped: string | null },
): void {
    console.log(explained.className === '' ? '(no classes)' : explained.className);
    for (const name of explained.runtimeValues) {
        printInfo(`${name} is set through the style attribute at runtime; the class reads it.`);
    }
    for (const diagnostic of explained.diagnostics) printWarn(diagnostic);
    for (const finding of classes.findings) {
        const lines = [`${finding.code}: ${finding.message}`, ...partLines(finding, '  ')];
        (finding.level === 'info' ? printInfo : printWarn)(lines.join('\n'));
    }
    if (classes.skipped !== null) {
        printInfo(
            `Not checked against the project's Tailwind: ${classes.skipped}.\n` +
                "  help: run inside the app's directory, or pass `--cwd <app-dir>`.",
        );
    }
}

/**
 * `csszyx explain` command — prints the className for an sz object literal,
 * and what the project's Tailwind does with each class.
 *
 * A failure to ask the project (its config, its stylesheets) is said as the
 * reason the classes were not checked; the className is still the answer.
 *
 * @param sz - The sz object literal source string.
 * @param options - Output form, project and file.
 */
export async function explain(sz: string, options: ExplainOptions = {}): Promise<void> {
    const json = options.json === true;
    const cwd = path.resolve(options.cwd ?? process.cwd());
    // A mistyped `--cwd` is not a project without a package.json.
    if (!existsSync(cwd)) {
        process.exitCode = 1;
        reportFailure(
            `\`${cwd}\` does not exist.`,
            "pass the project's directory to `--cwd`.",
            json,
        );
        return;
    }
    const answers = projectAnswers(cwd);
    let prefix: string | null = null;
    let unchecked: string | null = null;
    try {
        ({ prefix } = await answers.prefix());
    } catch (error) {
        unchecked = uncheckedReason(error);
    }
    let explained: SzExplanation;
    try {
        explained = explainSz(sz, transformSource, prefix);
    } catch (error) {
        process.exitCode = 1;
        if (isCsszyxError(error)) reportCsszyxError(error, json);
        else reportBug(error, json);
        return;
    }
    const tokens = explained.className.split(' ').filter(token => token !== '');
    let classes: { findings: ClassFinding[]; skipped: string | null };
    try {
        classes =
            unchecked === null
                ? await answers.classFindings(tokens, options.file)
                : { findings: [], skipped: unchecked };
    } catch (error) {
        classes = { findings: [], skipped: uncheckedReason(error) };
    }
    if (classes.findings.some(finding => finding.level === 'error')) process.exitCode = 1;
    if (!json) {
        printExplanation(explained, classes);
        return;
    }
    const { className, runtimeValues, diagnosticParts } = explained;
    console.log(
        JSON.stringify(
            {
                className,
                runtimeValues,
                diagnostics: diagnosticParts,
                classFindings: classes.findings,
                ...(classes.skipped === null ? {} : { classesUnchecked: classes.skipped }),
            },
            null,
            2,
        ),
    );
}
