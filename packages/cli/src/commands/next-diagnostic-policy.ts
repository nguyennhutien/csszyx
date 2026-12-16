/**
 * Resolving `csszyx.config` into `.csszyx/` for the Next lanes that cannot
 * load it.
 *
 * The Turbopack loader runs one module at a time, synchronously, and never
 * imports TypeScript, so `csszyx next prebuild` and `csszyx next watch` load
 * the config and write the resolved policy beside the merge table. Like that
 * table it is a second artifact: a write that fails must not fail the
 * prebuild or end the watch, and must not pass in silence either.
 *
 * @module
 */
import path from 'node:path';

import {
    type DeadClassFinding,
    type DiagnosticLimiter,
    type DiagnosticPolicy,
    type DiagnosticPolicyInput,
    diagnosticConfigProblemsMessage,
    diagnosticPolicyInputs,
    errorsNotStoppedMessage,
    loadCurrentDiagnosticPolicy,
    reportDeadSzClasses,
    reportUnderscoreSpaces,
    resolveQuietMode,
    shouldHoldAdvisories,
    suppressedAdvisoryMessage,
    type UnderscoreSpaceFinding,
    writeDiagnosticPolicyState,
} from '@csszyx/unplugin/diagnostics';
import {
    importedStaticSzConflictMessage,
    projectImportedStaticSz,
} from '@csszyx/unplugin/next-prebuild';

/**
 * Load the project's config and write its policy for the loader, with the
 * files the load read: the loader and jest load the config themselves once
 * one of them changed.
 *
 * Loaded so that every module the config imports is read as it is now
 * (`loadCurrentDiagnosticPolicy`): `next watch` loads it again in its own
 * process, where Node still holds each module as first imported, and a
 * policy file whose inputs are new and whose levels are not would be
 * trusted by every lane that reads it.
 *
 * @param root - The project root.
 * @returns The policy, for the command's own reports, the files it was read
 *          from, and the warnings to print: the config's problems, and a
 *          failed write.
 */
export async function writeNextDiagnosticPolicy(
    root: string,
): Promise<{ policy: DiagnosticPolicy; inputs: DiagnosticPolicyInput[]; warnings: string[] }> {
    // Before the load, so an edit made while it runs reads as a change.
    const inputs = diagnosticPolicyInputs(root);
    const loaded = await loadCurrentDiagnosticPolicy(root, inputs);
    const warnings: string[] = [];
    if (loaded.file !== null && loaded.problems.length > 0) {
        warnings.push(diagnosticConfigProblemsMessage(path.basename(loaded.file), loaded.problems));
    }
    try {
        writeDiagnosticPolicyState(root, loaded.policy, inputs);
    } catch (error) {
        // Node's fs throws `Error`s, and nothing else runs in between; the
        // writer sets `path` to the file that failed.
        const failed = path.basename((error as NodeJS.ErrnoException).path as string);
        warnings.push(
            `[csszyx] could not write .csszyx/${failed}: ${(error as Error).message}\n` +
                '  note: the safelist is written; until the file can be written, the Turbopack ' +
                'loader reports every diagnostic at its default level, and may use another ' +
                '`importedStaticSz` than the one the safelist was written with.',
        );
    }
    return { policy: loaded.policy, inputs, warnings };
}

/**
 * The lines a Next command prints for the `sz` classes the project's Tailwind
 * serves nothing for, at the level the policy gives `dead-class`, and for the
 * `_` it reads as a space, under `underscore-space`; followed by what the cap
 * held back.
 *
 * The Turbopack loader cannot compile the project's CSS, so the commands that
 * settle the merge table are where the question is asked, as the bundler
 * plugins ask it when they settle theirs. They follow the loader's switches:
 * `CSSZYX_QUIET_SZ_WARNINGS=1` mutes them, and a production prebuild counts an
 * `info` finding in one closing line, as a production build does, and closes
 * with the count of findings at `error` it listed and did not stop on, as a
 * production build does (TASK-13.104); a dev session does not.
 *
 * @param found - What the registration found.
 * @param found.dead - The dead classes.
 * @param found.underscore - The `_` read as a space; none when absent.
 * @param policy - The project's policy.
 * @param limiter - The command's dedupe record, kept across a watch session.
 * @param development - Whether this is a dev session, which lists `info`.
 * @param env - The environment the switches are read from.
 * @returns The lines to print.
 */
export function nextDeadClassLines(
    found: {
        dead: readonly DeadClassFinding[];
        underscore?: readonly UnderscoreSpaceFinding[];
    },
    policy: DiagnosticPolicy,
    limiter: DiagnosticLimiter,
    development: boolean,
    env: Record<string, string | undefined> = process.env,
): string[] {
    const quiet = resolveQuietMode(env.CSSZYX_QUIET_SZ_WARNINGS === '1');
    const input = {
        policy,
        quiet,
        // A prebuild that is not a dev session is a production build.
        holdInfo: shouldHoldAdvisories(quiet, development, 'production'),
        limiter,
    };
    const dead = reportDeadSzClasses(found.dead, input);
    const underscore = reportUnderscoreSpaces(found.underscore ?? [], input);
    const closing = suppressedAdvisoryMessage(dead.held + underscore.held);
    // Read before the flush, which starts the next count.
    const errors = development ? null : errorsNotStoppedMessage(limiter.errors);
    return [
        ...dead.lines,
        ...underscore.lines,
        ...limiter.flush(),
        ...(closing === null ? [] : [closing]),
        ...(errors === null ? [] : [errors]),
    ];
}

/**
 * The `importedStaticSz` a Next command runs with: `csszyx.config`'s over the
 * command's flag, which the loader reads from the key file the command
 * writes beside the levels.
 *
 * @param policy - The policy the command just wrote.
 * @param flag - The flag, when the command line wrote one.
 * @returns The value, and the warning when the two disagree.
 */
export function nextImportedStaticSz(
    policy: DiagnosticPolicy,
    flag: boolean | undefined,
): { value: boolean; conflict: string | null } {
    const fromConfig = policy.options.importedStaticSz;
    return {
        value: projectImportedStaticSz(fromConfig, flag),
        conflict: importedStaticSzConflictMessage(
            fromConfig,
            flag,
            '`--imported-static-sz`/`--no-imported-static-sz`',
        ),
    };
}

/**
 * The notice for a config edit that changes `importedStaticSz` under a
 * running watch. The loader takes the new value from the key file this
 * writes, and the classes it compiles reach the safelist through its own
 * shards; the classes the previous value safelisted stay until a restart.
 *
 * @param value - The value the edit sets.
 * @returns The notice.
 */
export function importedStaticSzEditMessage(value: boolean): string {
    const head = `[csszyx] \`importedStaticSz\` is now \`${value}\` in csszyx.config; the Turbopack loader `;
    return value
        ? `${head}compiles imported sz objects from its next run, and the safelist follows.`
        : `${head}leaves imported sz objects to the runtime from its next run.\n` +
              '  note: the classes they safelisted stay, as unused rules, until `csszyx next watch` restarts.';
}
