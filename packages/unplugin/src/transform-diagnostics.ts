/**
 * Which engine diagnostics a bundler lane prints, and where.
 *
 * Every lane that lowers `sz` gets the same list back from the engine, and
 * every one of them has to make the same calls about it: which level the
 * project's `csszyx.config` gives each finding, what that level prints in a
 * dev server and in a production build, what `quiet` mutes. The Vite and
 * webpack plugin made those calls inline, and the Next Turbopack loader made
 * none — it never read the list, so a key 0.18.0 removed lowered to nothing
 * there without a word. One router, so a lane cannot drift from the others by
 * forgetting a branch.
 *
 * The router reads the engine's code for each diagnostic, never its wording.
 * A line that carries no code is levelled by its pass, `sz-diagnostic`, alone:
 * guessing a kind from the text named the ones it could not read `other`, an
 * id no lane reports since every lane keeps the engine's code.
 *
 * @module
 */
import {
    renderSzDiagnostic,
    SZ_DIAGNOSTIC_COMPUTED_VALUES,
    SZ_DIAGNOSTIC_URL_BASE,
    type SzDiagnosticCode,
    type SzDiagnosticIssue,
    szDiagnosticKey,
} from '@csszyx/compiler';
import { renderEngineDiagnostic } from '@csszyx/compiler/internal';
import type { SzDiagnosticLevel } from '@csszyx/types';

import type { DiagnosticLimiter } from './diagnostic-limiter.js';
import { createDiagnosticPolicy, type DiagnosticPolicy } from './diagnostic-policy.js';

/**
 * The `quiet` option, normalized.
 *
 * `'all'` is the blunt setting a plain `true` selects; `'nudges'` keeps every
 * report that the build produced less output than it was asked for.
 */
export type QuietMode = 'off' | 'nudges' | 'all';

/**
 * Normalize the authored `quiet` value. Idempotent, so a already-normalized
 * mode passes through unchanged.
 *
 * @param quiet - Authored option value, or an already-resolved mode.
 * @returns The mode the gates read.
 */
export function resolveQuietMode(quiet: boolean | 'nudges' | QuietMode | undefined): QuietMode {
    if (quiet === true || quiet === 'all') return 'all';
    if (quiet === 'nudges') return 'nudges';
    return 'off';
}

/**
 * Whether this run holds the advisory fallback list back and counts it instead.
 *
 * A build prints the count once the bundle closes, so holding the list back
 * still leaves a reader a number to act on. A dev server never closes a bundle:
 * anything held back there is held back for good, which is why serving lists
 * its fallbacks whatever the environment says. `NODE_ENV` alone was the whole
 * test, and a monorepo script that exports it while running a dev server turned
 * every advisory into a number nothing would print.
 *
 * @param quiet - Resolved quiet mode.
 * @param serving - Whether this is a dev server rather than a build.
 * @param nodeEnv - `process.env.NODE_ENV` as the process sees it.
 * @returns True when the list is withheld in favour of a count.
 */
export function shouldHoldAdvisories(
    quiet: QuietMode,
    serving: boolean,
    nodeEnv: string | undefined,
): boolean {
    return quiet !== 'off' || (!serving && nodeEnv === 'production');
}

/**
 * Build the disclosure that the fallback list above is partial.
 *
 * Four of the five `sz`-site fallback kinds never print in a production build,
 * so a log can list the `szr` fallbacks it found and silently hold every
 * `sz={factory()}` beside them. A consumer counting affected sites from that
 * log counts a lower bound and has no way to know it — one reported a site
 * count that was short by half for exactly this reason, and only caught it by
 * reading sources instead.
 *
 * Suppression is the right default; implying zero is not. One message costs
 * nothing and keeps the difference visible. Its wording is the registry's
 * `diagnostics-held`: the count is every finding held at `info` — the
 * advisories csszyx handled, and any finding the config lowered to `info`,
 * such as a dead class, whose styles are NOT there.
 *
 * @param count - `info` findings the build declined to list.
 * @returns The message, or null when nothing was held back.
 */
export function suppressedAdvisoryMessage(count: number): string | null {
    if (count <= 0) return null;
    return renderSzDiagnostic({
        diagnostic: { code: 'diagnostics-held', args: { count } },
        file: '',
        computed: SZ_DIAGNOSTIC_COMPUTED_VALUES,
    });
}

/**
 * The line that closes a build which reported findings at `error`: a build
 * never fails on a level (ADR 0011), so a log of errors over a green build
 * reads as a build that missed them unless one line says it is by design and
 * names the gate (TASK-13.104). Its wording is the registry's
 * `diagnostics-at-error`; the count is the limiter's, so it holds the findings
 * the per-id cap counted as well as the ones listed.
 *
 * @param count - Findings at `error` the build reported.
 * @returns The message, or null when there were none.
 */
export function errorsNotStoppedMessage(count: number): string | null {
    if (count <= 0) return null;
    return renderSzDiagnostic({
        diagnostic: { code: 'diagnostics-at-error', args: { count } },
        file: '',
        computed: SZ_DIAGNOSTIC_COMPUTED_VALUES,
    });
}

/** The first `[csszyx] <code>:` on a message's first line names its code. */
const CODE_TOKEN = /\[csszyx\] ([a-z][a-z0-9]*(?:-[a-z0-9]+)*):/;

/** A warning as Rollup and Vite take one: the line, its code and its page. */
export interface CodedWarning {
    message: string;
    code: string;
    url: string;
}

/**
 * A message as a bundler's `this.warn` takes it: with its code and page beside
 * the text when it carries a `[csszyx] <code>:` token, so a tool reading the
 * log object has them without parsing the line. A message with no token is
 * handed over as written.
 *
 * @param message - One rendered message.
 * @returns The warning.
 */
export function codedWarning(message: string): string | CodedWarning {
    const [firstLine = ''] = message.split('\n', 1);
    const header = CODE_TOKEN.exec(firstLine);
    if (header === null) return message;
    const code = header[1] as string;
    return { message, code, url: `${SZ_DIAGNOSTIC_URL_BASE}${code}` };
}

/** Where one finding at a level goes. */
export type FindingChannel = 'drop' | 'held' | 'list';

/**
 * Where a finding at a level goes on this run.
 *
 * The one mapping every lane shares: `off` is dropped; `info` is listed while
 * someone is developing and only counted where a build holds advice back;
 * `warn` and `error` are listed in every mode, since the level says the reader
 * has to see them. A level never fails a build. `quiet: true` mutes all of it.
 *
 * @param level - The level the policy gave the finding.
 * @param quiet - Resolved quiet mode.
 * @param holdInfo - Whether this run counts `info` findings instead of listing them.
 * @returns The channel.
 */
export function channelOfLevel(
    level: SzDiagnosticLevel,
    quiet: QuietMode,
    holdInfo: boolean,
): FindingChannel {
    if (quiet === 'all' || level === 'off') return 'drop';
    if (level === 'info') return holdInfo ? 'held' : 'list';
    return 'list';
}

/** Where the engine placed one diagnostic, index-parallel to the list. */
export interface DiagnosticIssue {
    code: string;
    line: number;
    column: number;
    /**
     * The values its sentence names. Present on an engine issue, whose
     * message is rendered whole by the compiler, header included.
     */
    args?: object;
}

/** One module's diagnostics, and how this run reports them. */
export interface TransformDiagnosticsInput {
    /**
     * The engine's diagnostics for the module, in order. Empty for a result
     * of the unrendered transform, whose issues are rendered here, and only
     * the ones listed.
     */
    diagnostics: readonly string[];
    /**
     * The code and position of each, index-parallel. A diagnostic without one
     * is a finding of the `sz-diagnostic` pass, of no narrower kind.
     */
    issues?: ReadonlyArray<DiagnosticIssue | undefined>;
    /**
     * The path the header of an unrendered issue names, as the compiler gave
     * it (`diagnosticFile` of the result); {@link file} when absent.
     */
    diagnosticFile?: string;
    /** The module identifier the lines name. */
    id: string;
    /** The file relative to the project root, for `overrides` and the dedupe. */
    file?: string;
    /** Resolved quiet mode. */
    quiet: QuietMode;
    /** Whether this run counts `info` findings instead of listing them. */
    holdInfo: boolean;
    /** The project's policy; the built-in levels when omitted. */
    policy?: DiagnosticPolicy;
    /** The lane's dedupe record and cap; every line is listed when omitted. */
    limiter?: DiagnosticLimiter;
}

/**
 * Whether a result reports anything: a rendered message, or an issue left for
 * the router to render.
 *
 * @param diagnostics - The rendered messages; empty for an unrendered result.
 * @param issues - The issues, when the result carries them.
 * @returns True when there is something to route.
 */
export function hasFindings(
    diagnostics: readonly unknown[],
    issues: readonly unknown[] | undefined,
): boolean {
    return diagnostics.length > 0 || (issues !== undefined && issues.length > 0);
}

/** One transform's diagnostics, sorted into the channels a lane prints them on. */
export interface RoutedTransformDiagnostics {
    /**
     * Unresolvable-spread reports, each a whole message. The plugin collects
     * them for the end of the build; a loader prints them at once.
     */
    spread: string[];
    /** `warn` and `error` lines, printed now in every mode. */
    immediate: string[];
    /** `info` lines to list, empty when the run holds them back. */
    advisories: string[];
    /** How many `info` findings the run held back instead of listing. */
    heldAdvisories: number;
}

/** The pass every engine diagnostic belongs to, and the kind of one with no code. */
const SZ_DIAGNOSTIC_PASS = 'sz-diagnostic';

/** The policy a caller that names none gets, built once. */
const DEFAULT_POLICY = createDiagnosticPolicy();

/**
 * File one listed diagnostic under its channel.
 *
 * An unresolvable spread goes to the spread channel; any other kind is an
 * advisory at `info` and immediate above it.
 *
 * @param routed - The channels being filled.
 * @param diagnostic - The diagnostic and where it was found.
 * @param diagnostic.kind - Its kind.
 * @param diagnostic.level - The level the policy gives it here.
 * @param diagnostic.coded - Whether the message is an engine message, header included.
 * @param diagnostic.where - `<id>` or `<id>:<line>:<column>`.
 * @param diagnostic.message - The engine's message.
 */
function pushListedDiagnostic(
    routed: RoutedTransformDiagnostics,
    diagnostic: {
        kind: string;
        level: SzDiagnosticLevel;
        where: string;
        message: string;
        coded: boolean;
    },
): void {
    const { kind, level, where, message, coded } = diagnostic;
    // An engine message carries its own header: `[csszyx] <code>: <where>`.
    const line = coded ? message : `[csszyx] ${where}\n  ${message}`;
    if (kind === 'unresolvable-spread') {
        routed.spread.push(line);
        return;
    }
    if (level === 'info') routed.advisories.push(line);
    else routed.immediate.push(line);
}

/**
 * Sort one transform's diagnostics into the channels a lane prints them on.
 *
 * Each diagnostic's kind is the engine's code for it, and its level is what
 * the project's policy gives that kind in this file. The wording decides
 * nothing for a diagnostic that carries a code: a reworded message cannot move
 * between channels. Pure apart from the limiter, so the plugin, the Next
 * loader and jest share it and a test reads it without a bundler.
 *
 * @param input - The module's diagnostics and how this run reports them.
 * @returns The lines for each channel.
 */
export function routeTransformDiagnostics(
    input: TransformDiagnosticsInput,
): RoutedTransformDiagnostics {
    const { diagnostics, issues, id, quiet, holdInfo, limiter } = input;
    const policy = input.policy ?? DEFAULT_POLICY;
    const file = input.file ?? id;
    const routed: RoutedTransformDiagnostics = {
        spread: [],
        immediate: [],
        advisories: [],
        heldAdvisories: 0,
    };
    // An unrendered result carries issues and no messages; a rendered one,
    // one message per issue.
    const count = Math.max(diagnostics.length, issues?.length ?? 0);
    for (let index = 0; index < count; index++) {
        const issue = issues?.[index];
        const message = diagnostics[index];
        const kind = issue?.code ?? SZ_DIAGNOSTIC_PASS;
        const level = policy.levelOf({ rule: SZ_DIAGNOSTIC_PASS, kind, file: input.file });
        const channel = channelOfLevel(level, quiet, holdInfo);
        if (channel === 'drop') continue;
        if (channel === 'held') {
            routed.heldAdvisories++;
            continue;
        }
        const coded = issue?.args !== undefined;
        // The args, never the wording, so a message not rendered yet has the
        // same key as the one it will render to.
        const key = coded
            ? szDiagnosticKey({ code: issue.code as SzDiagnosticCode, args: issue.args as never })
            : (message as string);
        const finding = { id: kind, file, line: issue?.line, column: issue?.column, key, level };
        if (limiter?.admit(finding) === false) {
            continue;
        }
        const where = issue === undefined ? id : `${id}:${issue.line}:${issue.column}`;
        // Rendered only now that it is listed: a build lists a handful of its
        // findings and counts or drops the rest.
        const text =
            message ??
            renderEngineDiagnostic(issue as SzDiagnosticIssue, input.diagnosticFile ?? file);
        pushListedDiagnostic(routed, { kind, level, where, message: text, coded });
    }
    return routed;
}
