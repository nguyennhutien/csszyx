/**
 * csszyx next-prebuild - Run a one-shot Next.js Turbopack csszyx prebuild.
 *
 * Walks an explicit file list (or a glob, resolved by fast-glob), invokes the
 * @csszyx/unplugin prebuild core, and prints a summary so CI gates and Vercel
 * build scripts can call this command before `next build --turbo`. The
 * command is dev-mode safe: pass `--mode development` to seed shards without
 * gating production manifest readiness.
 */

import path from 'node:path';

import { sortStrings } from '@csszyx/compiler/internal';
import { withPosixSeparators } from '@csszyx/compiler/posix-path';
import { createDiagnosticLimiter } from '@csszyx/unplugin/diagnostics';
import { prepareNextStylesheetFacts, runNextPrebuild } from '@csszyx/unplugin/next-prebuild';
import fg from 'fast-glob';
import { keptByGit, namedSourcesToAdd } from '../scanner/named-sources.js';
import { registryError, registryMessage } from '../utils/registry-words.js';
import { colors, icons } from '../utils/terminal-ui.js';
import {
    nextDeadClassLines,
    nextImportedStaticSz,
    writeNextDiagnosticPolicy,
} from './next-diagnostic-policy.js';
import { tryWriteMergeRegistration } from './next-merge-registration.js';
import { nextParserMode } from './next-options.js';
import {
    DEFAULT_NEXT_SOURCE_IGNORE,
    DEFAULT_NEXT_SOURCE_PATTERN,
    NEXT_SOURCE_EXTENSIONS,
} from './next-patterns.js';

/** Options accepted by the `next-prebuild` CLI command. */
export interface NextPrebuildCommandOptions {
    cwd?: string;
    root?: string;
    mode?: 'development' | 'production';
    parserMode?: 'rust' | 'wasm';
    outputFile?: string;
    cacheDir?: string;
    pattern?: string;
    extraIgnore?: readonly string[];
    importedStaticSz?: boolean;
    /** The stylesheets the app loads, when the project also holds others. */
    tailwindStylesheet?: readonly string[];
    json?: boolean;
}

/**
 * Run the Next.js Turbopack csszyx prebuild from CLI arguments.
 *
 * @param options Parsed command-line options.
 * @returns Exit code (0 on success, 1 on failure).
 */
export async function nextPrebuild(options: NextPrebuildCommandOptions = {}): Promise<number> {
    const cwd = path.resolve(options.cwd ?? process.cwd());
    const root = path.resolve(options.root ?? cwd);
    const pattern = withPosixSeparators(options.pattern ?? DEFAULT_NEXT_SOURCE_PATTERN);

    try {
        const mode = normalizeMode(options.mode);
        const parserMode = nextParserMode(options.parserMode);
        const ignore = [...DEFAULT_NEXT_SOURCE_IGNORE, ...(options.extraIgnore ?? [])];
        const globbed = await fg(pattern, {
            cwd: root,
            absolute: true,
            ignore,
            dot: false,
            onlyFiles: true,
        });
        // The default glob leaves out what `.gitignore` covers, as the
        // bundler lanes' prescan does (ADR 0033); a `--pattern` names its files.
        const listed = options.pattern === undefined ? keptByGit(root, globbed) : globbed;

        if (listed.length === 0) {
            reportNoFilesMatched(options.json, root, pattern, mode);
            return 1;
        }

        // The loader and this prebuild lower with the prefix the stylesheets
        // set, so they are read first, the way a bundler build reads them.
        const facts = await prepareNextStylesheetFacts({
            explicitRoot: root,
            cwd,
            cacheDir: options.cacheDir,
            tailwindStylesheet: options.tailwindStylesheet,
            files: listed,
            // Only the user's patterns: the built-in ones cover `node_modules`,
            // where a package stylesheet that a source file imports lives.
            ignore: options.extraIgnore ?? [],
            setting: 'the `--tailwind-stylesheet` flag',
            ignoreSetting: 'the `--ignore` flag',
        });
        if (facts.warning !== null) console.warn(facts.warning);
        const matches =
            options.pattern === undefined
                ? sortStrings([
                      ...listed,
                      // No Scanner: the loader's build names what it lowers.
                      ...(namedSourcesToAdd(root, facts.model.sourceRules, {
                          root,
                          have: new Set(listed),
                          ignore,
                          extensions: NEXT_SOURCE_EXTENSIONS,
                      }) ?? []),
                  ])
                : listed;
        const diagnostics = await writeNextDiagnosticPolicy(root);
        for (const warning of diagnostics.warnings) console.warn(warning);
        const importedStaticSz = nextImportedStaticSz(diagnostics.policy, options.importedStaticSz);
        if (importedStaticSz.conflict !== null) console.warn(importedStaticSz.conflict);

        const result = runNextPrebuild({
            files: matches,
            explicitRoot: root,
            cwd,
            mode,
            parserMode,
            safelistOutputFile: options.outputFile,
            cacheDir: options.cacheDir,
            importedStaticSz: importedStaticSz.value,
            tailwindStylesheet: options.tailwindStylesheet && [...options.tailwindStylesheet],
            config: { mangleVars: false },
            // Versions intentionally omitted: runNextPrebuild's package.json
            // fallback reads the real installed @csszyx/unplugin and
            // @csszyx/compiler versions so the manifest's generation identity
            // tracks the engine that actually runs the transform.
        });

        // The Turbopack loader cannot compile the project's CSS, so the merge
        // table and the unserved list it registers are written here, from the
        // census the shards carry and the design system read above.
        const registration = tryWriteMergeRegistration({
            root,
            model: facts.model,
            classes: result.cycle.materialize.classes,
            classOrigins: result.cycle.materialize.classOrigins,
            underscoreSites: result.cycle.materialize.underscoreSites,
            authoredClasses: result.cycle.materialize.authoredClasses,
            mergeLiterals: result.cycle.materialize.mergeLiterals,
            sources: matches,
        });
        if (registration.warning !== null) console.warn(registration.warning);
        for (const line of nextDeadClassLines(
            registration,
            diagnostics.policy,
            createDiagnosticLimiter(),
            mode === 'development',
        )) {
            console.warn(line);
        }

        reportPrebuildSuccess(options.json, root, mode, result);
        return 0;
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        reportPrebuildFailure(options.json, message);
        return 1;
    }
}

/**
 * Report that the configured source pattern matched no files.
 * @param json - Whether to emit structured JSON.
 * @param root - Absolute scan root.
 * @param pattern - Source glob pattern.
 * @param mode - Prebuild mode.
 */
function reportNoFilesMatched(
    json: boolean | undefined,
    root: string,
    pattern: string,
    mode: 'development' | 'production',
): void {
    if (json) {
        console.log(
            JSON.stringify({ ok: false, reason: 'no-files-matched', root, pattern, mode }, null, 2),
        );
        return;
    }
    console.error(
        `${colors.error(icons.error)} ${registryMessage({ code: 'no-source-files', args: { pattern, root } })}`,
    );
}

/**
 * Report a successful prebuild in human-readable or JSON form.
 * @param json - Whether to emit structured JSON.
 * @param root - Absolute scan root.
 * @param mode - Prebuild mode.
 * @param result - Completed prebuild metrics and output paths.
 */
function reportPrebuildSuccess(
    json: boolean | undefined,
    root: string,
    mode: 'development' | 'production',
    result: ReturnType<typeof runNextPrebuild>,
): void {
    if (json) {
        console.log(
            JSON.stringify(
                {
                    ok: true,
                    root,
                    mode,
                    scannedCount: result.scannedCount,
                    transformedCount: result.transformedCount,
                    skippedMissingCount: result.skippedMissingCount,
                    sourceCount: result.sourceCount,
                    classCount: result.classCount,
                    manifestPath: result.manifestPath,
                    safelistOutputPath: result.safelistOutputPath,
                },
                null,
                2,
            ),
        );
        return;
    }
    console.log(`${colors.success(icons.success)} csszyx next prebuild done`);
    console.log(`  root:        ${root}`);
    console.log(`  mode:        ${mode}`);
    console.log(`  scanned:     ${result.scannedCount}`);
    console.log(`  transformed: ${result.transformedCount}`);
    console.log(`  skipped:     ${result.skippedMissingCount}`);
    console.log(`  sources:     ${result.sourceCount}`);
    console.log(`  classes:     ${result.classCount}`);
    console.log(`  safelist:    ${result.safelistOutputPath}`);
    console.log(`  manifest:    ${result.manifestPath}`);
}

/**
 * Report a failed prebuild in human-readable or JSON form.
 * @param json - Whether to emit structured JSON.
 * @param message - Failure reason.
 */
function reportPrebuildFailure(json: boolean | undefined, message: string): void {
    if (json) console.log(JSON.stringify({ ok: false, reason: message }, null, 2));
    else console.error(`${colors.error(icons.error)} ${message}`);
}

/**
 * Read `--mode`.
 *
 * @param mode - The value given, if any.
 * @returns The mode; `production` when none was given.
 * @throws {CsszyxError} `cli-option-invalid` for any other value.
 */
function normalizeMode(mode: NextPrebuildCommandOptions['mode']): 'development' | 'production' {
    if (mode === undefined) {
        return 'production';
    }
    if (mode === 'development' || mode === 'production') {
        return mode;
    }
    throw registryError('cli-option-invalid', { form: 'mode', value: String(mode) });
}
