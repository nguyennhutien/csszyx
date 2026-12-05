/**
 * One project's Tailwind, asked about the classes a single conversion left to
 * migrate's tables, and about the prefix its classes carry. Its own module so
 * its declaration names only plain types: the verdict machinery types reach
 * the check pass, which the library entry's declarations do not carry.
 *
 * @module
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import type {
    MigrateRustTableVerdict,
    MigrateRustUnderscoreQuestion,
} from '@csszyx/compiler/migrate';

import { createMigrateVerdicts, openCheckOracles } from './migrate-verdicts.js';

/**
 * What {@link projectPrefix} reads from the compiled stylesheets: the prefix
 * each sets, and why any did not compile. Spelled out rather than imported,
 * so this module's declaration names no type from the check pass.
 */
export type OpenPrefixOracles = (cwd: string) => Promise<{
    prefixes: ReadonlyArray<{ entry: string; prefix: string | null }>;
    skipped: readonly string[];
    hadEntries: boolean;
    stylesheets: ReadonlyArray<{ path: string; text: string }>;
}>;

/** The prefix a project's classes carry. */
export interface ProjectPrefix {
    /** The prefix to read classes with, or null for none. */
    prefix: string | null;
    /** Why the stylesheets gave no prefix to read with, or null when they did. */
    unread: string | null;
}

/**
 * Per project root: the entries and config the prefix was read from, the
 * stylesheets the compile read beyond them with a digest of the text it read,
 * and what it read.
 */
const prefixes = new Map<
    string,
    { key: string; stylesheets: readonly string[]; digest: string; read: ProjectPrefix }
>();

/**
 * Each file's text as it is now, null for one that is gone.
 *
 * @param files - Absolute paths.
 * @returns Each path with its text.
 */
function currentTexts(files: readonly string[]): Array<{ path: string; text: string | null }> {
    return files.map(file => {
        try {
            return { path: file, text: readFileSync(file, 'utf8') };
        } catch {
            return { path: file, text: null };
        }
    });
}

/**
 * The Tailwind prefix a project's stylesheets set (`prefix(tw)`), as
 * `csszyx check` settles it. Under it, `tw:p-4` is the class and `p-4` is not
 * one.
 *
 * Only the answer is kept between calls, keyed by the path and change time
 * of each entry, each stylesheet the compile read beyond them, and the config
 * with each module it imports, so a long-lived caller compiles again when one
 * changes and holds no compiled design system meanwhile. Measured
 * 2026-10-28 on three project roots: finding and stat-ing the stylesheets
 * costs 1.5-30 ms a call, compiling them 71-168 ms and 14-61 MB. An answer
 * with a stylesheet that did not compile is not kept: installing Tailwind or
 * fixing an imported partial changes no entry.
 *
 * @internal Used by `csszyx migrate`; not a stable API.
 * @param cwd - Project root, where Tailwind and the stylesheets resolve.
 * @param open - How the stylesheets are compiled; the check pass by default.
 * @returns The prefix, and why there is none to trust when the stylesheets
 *   disagree or none compiled.
 */
export async function projectPrefix(
    cwd: string,
    open: OpenPrefixOracles = openCheckOracles,
): Promise<ProjectPrefix> {
    // The check pass is the one place that finds the entries; loaded on use,
    // as `openCheckOracles` loads it.
    const { projectPrefixStamp, settledPrefix, stylesheetsDigest } = await import(
        '../commands/check.js'
    );
    const key = await projectPrefixStamp(cwd);
    const known = prefixes.get(cwd);
    if (known?.key === key && stylesheetsDigest(currentTexts(known.stylesheets)) === known.digest) {
        return known.read;
    }
    const opened = await open(cwd);
    const read = await settledPrefix(cwd, opened);
    if (opened.skipped.length === 0) {
        // The digest of the text the compile read, not of the file now: a
        // save that lands during the compile then reads as a change.
        const stylesheets = opened.stylesheets.map(stylesheet => stylesheet.path);
        prefixes.set(cwd, {
            key,
            stylesheets,
            digest: stylesheetsDigest(opened.stylesheets),
            read,
        });
    } else {
        prefixes.delete(cwd);
    }
    return read;
}

/**
 * What the project's Tailwind does with one emitted class it reports: as
 * `csszyx check` says it, without the file.
 */
export interface ClassFinding {
    /** The registry id: `dead-class`, or the kind it is sorted as (`kind` in `check --json`). */
    code: string;
    /** The class, under the project's prefix. */
    className: string;
    /** How loudly the project's config reports it; never `off`. */
    level: 'error' | 'warn' | 'info';
    /** The main sentence. */
    message: string;
    /** What to do, when the kind says. */
    help?: string;
    /** What happened to the output, when the kind says. */
    note?: string;
    /** The kind's page. */
    url: string;
}

/** One project's Tailwind, for one conversion. */
export interface ProjectAnswers {
    /** The prefix the project's classes carry. */
    prefix(): Promise<ProjectPrefix>;
    /**
     * Ask about the classes a conversion left to migrate's tables.
     *
     * @param verdicts - What the tables decided, unasked.
     * @returns The answers to convert again with, or null when every answer
     *   agrees with its table; and why Tailwind could not be asked, or null.
     */
    ask(verdicts: readonly MigrateRustTableVerdict[] | undefined): Promise<{
        served: ReadonlyMap<string, boolean> | null;
        skipped: string | null;
    }>;
    /**
     * Ask about the `_` of the arbitrary values a conversion read with each
     * `_` as a space.
     *
     * @param questions - The values, as the conversion names them.
     * @returns The answers to convert again with, or null when every answer
     *   agrees with a space for each `_`; the questions no stylesheet
     *   answered, whose every `_` stays a space; and why, or null when
     *   every one was answered.
     */
    askUnderscores(questions: readonly MigrateRustUnderscoreQuestion[] | undefined): Promise<{
        underscores: ReadonlyMap<string, string> | null;
        unanswered: MigrateRustUnderscoreQuestion[];
        skipped: string | null;
    }>;
    /**
     * Each compiled stylesheet, with the prefix its classes carry: for a
     * question answered per stylesheet, such as whether one reads an `_` as
     * a space. Each is asked about a class under its own prefix, since its
     * CSS names that class and serves no other.
     *
     * @returns The stylesheets; and why none could be asked, or null.
     */
    stylesheets(): Promise<{
        roots: Array<{
            prefix: string | null;
            cssFor(classes: readonly string[]): Array<string | null>;
        }>;
        skipped: string | null;
    }>;
    /**
     * Ask which classes the project's Tailwind serves no CSS for, or serves
     * in a way that styles nothing, as `csszyx check` asks it of a scan.
     *
     * @param classes - The classes, under the project's prefix.
     * @param file - The file the classes are written in, for the config's
     *   `overrides`; none for its levels without them.
     * @returns The findings; and why the question could not be asked, or null.
     */
    classFindings(
        classes: readonly string[],
        file?: string,
    ): Promise<{
        findings: ClassFinding[];
        skipped: string | null;
    }>;
}

/**
 * One project's Tailwind, asked as `csszyx migrate` asks it for a file.
 *
 * The stylesheets compile at most once for both questions, and the compiled
 * design system goes with the returned object. A directory without a
 * `package.json` is not read at all: finding the stylesheets walks the whole
 * tree, which from a home directory takes minutes, on the thread that
 * answers every other call.
 *
 * @internal Used by `@csszyx/mcp-server`, which pins this package's exact
 * version; not a stable API.
 * @param cwd - Project root, where Tailwind and the stylesheets resolve.
 * @returns The two questions.
 */
export function projectAnswers(cwd: string): ProjectAnswers {
    if (!existsSync(path.join(cwd, 'package.json'))) {
        const unread = `${cwd} has no package.json, so no stylesheet was read`;
        return {
            prefix: () => Promise.resolve({ prefix: null, unread }),
            ask: verdicts =>
                Promise.resolve({ served: null, skipped: verdicts?.length ? unread : null }),
            askUnderscores: questions =>
                Promise.resolve({
                    underscores: null,
                    unanswered: [...(questions ?? [])],
                    skipped: questions?.length ? unread : null,
                }),
            stylesheets: () => Promise.resolve({ roots: [], skipped: unread }),
            classFindings: classes =>
                Promise.resolve({ findings: [], skipped: classes.length > 0 ? unread : null }),
        };
    }
    let opened: ReturnType<typeof openCheckOracles> | undefined;
    const open = (root: string): ReturnType<typeof openCheckOracles> =>
        (opened ??= openCheckOracles(root));
    const project = createMigrateVerdicts(cwd, open);
    return {
        prefix: () => projectPrefix(cwd, open),
        ask: async verdicts => ({
            served: (await project.settle(verdicts)) ? project.answers : null,
            skipped: project.skipped(),
        }),
        askUnderscores: async questions => {
            const changed = await project.settleUnderscores(questions);
            const unanswered = (questions ?? []).filter(
                question => !project.underscores.has(question.value),
            );
            const why =
                project.skipped() ?? "no stylesheet of the project serves the value's class";
            return {
                underscores: changed ? project.underscores : null,
                unanswered,
                skipped: unanswered.length > 0 ? why : null,
            };
        },
        classFindings: async (classes, file) => {
            if (classes.length === 0) return { findings: [], skipped: null };
            // Entries that set different prefixes leave no one prefix to ask
            // under, which `csszyx check` reports instead of guessing.
            const { unread } = await projectPrefix(cwd, open);
            if (unread !== null) return { findings: [], skipped: unread };
            // With a prefix read, no compiled stylesheet means none imports Tailwind.
            const { oracles } = await open(cwd);
            if (oracles.length === 0) {
                return { findings: [], skipped: 'this project has no Tailwind stylesheet' };
            }
            const { classFindings } = await import('../commands/check.js');
            return { findings: await classFindings(cwd, oracles, classes, file), skipped: null };
        },
        stylesheets: async () => {
            const { oracles, skipped, hadEntries } = await open(cwd);
            const why = hadEntries ? skipped.join('; ') : 'this project has no Tailwind stylesheet';
            return {
                roots: oracles.map(oracle => ({
                    prefix: oracle.facts.prefix,
                    cssFor: (classes: readonly string[]) => oracle.cssFor(classes),
                })),
                skipped: oracles.length === 0 ? why : null,
            };
        },
    };
}
