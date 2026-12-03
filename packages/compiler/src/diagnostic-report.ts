/**
 * `szReport`: how a browser entry prints a diagnostic in development, from
 * the registry's words (ADR 0031).
 *
 * A call site holds the `NODE_ENV` check and calls this only on its
 * development branch; its production branch prints the compact line inline.
 * Nothing here reads `NODE_ENV`: a bundler drops a call, and the templates it
 * names, only when the check sits at the call site.
 *
 * ```ts
 * if (process.env.NODE_ENV !== 'production') {
 *     szReport({ diagnostic: REMOVED_KEY, args: { form: 'removed', key } });
 * }
 * ```
 *
 * A site imports it, and the ids it names, from `report.ts`, whose entry the
 * generator writes: by `./report.js` inside the compiler, which the build
 * turns into the `@csszyx/compiler/report` subpath, and by that subpath from
 * the other packages.
 *
 * Browser-safe: it never imports the Node registry.
 *
 * @internal Shared by csszyx's own packages; not a stable API.
 * @module diagnostic-report
 */

import { SZ_BROWSER_DIAGNOSTIC_COMPUTED_VALUES } from './diagnostic-computed.js';
import {
    type ArgValue,
    fillSzDiagnosticTemplate,
    layoutSzDiagnostic,
    type SzBrowserDiagnostic,
} from './diagnostic-template.js';

/**
 * What to print.
 *
 * @template Args - The args the diagnostic declares.
 */
export interface SzReportOptions<Args extends object> {
    /** The id, as the browser module exports it. */
    readonly diagnostic: SzBrowserDiagnostic<Args>;
    /** Its args, as the registry names them. */
    readonly args: NoInfer<Args>;
    /**
     * Where the diagnostic is (`src/App.tsx:3:9`), when a site knows. The
     * header names it and the sentence follows on its own line, as the
     * engine's messages read; without it the sentence follows the code.
     */
    readonly at?: string;
    /** More console arguments, such as the element, passed after the message. */
    readonly extra?: readonly unknown[];
    /**
     * Keep the report without printing it. It is still listed by
     * `__csszyx.reports()`.
     */
    readonly quiet?: boolean;
    /**
     * What the report is about (a class, a variant, a variable): the console
     * prints a diagnostic once per cause, for at most
     * {@link MAX_PRINTED_CAUSES} causes a diagnostic and
     * {@link MAX_PRINTED_TOTAL} in all a session, and keeps the rest quietly.
     */
    readonly once?: string;
}

/** One report as `__csszyx.reports()` lists it. Fields are only ever added. */
interface KeptReport {
    /** The diagnostic id, which is never retired (ADR 0040). */
    code: string;
    /** The full development message. */
    message: string;
    /** Its report count this session. */
    count: number;
}

/** The session's reports, shared by every copy of this module on the page. */
interface ReportStore {
    readonly kept: Map<string, KeptReport>;
    /** The causes each diagnostic printed, by id. */
    readonly printed: Map<string, Set<string>>;
    /** The causes printed across every diagnostic. */
    printedTotal: number;
    total: number;
    dropped: number;
}

/**
 * The shape version of what `__csszyx.reports()` returns. A reader checks it
 * before reading the fields; it changes only when a field changes meaning or
 * goes away, never when one is added.
 */
const REPORTS_FORMAT = 1;

/** The distinct messages a session keeps; past it, a report is counted as dropped. */
const MAX_KEPT_REPORTS = 500;

/**
 * The causes one diagnostic prints a session, and the causes every diagnostic
 * together prints; the rest are kept quietly. A DevTools console slows with
 * thousands of lines and Firefox keeps 1,000 by default, shared with every
 * other library on the page, so csszyx's share stays at about 60 messages;
 * `__csszyx.reports()` lists the rest. Measured 2026-12-03 in Chromium: about
 * 22 µs a `console.warn` with a debugger attached, 1.2 ms for 50.
 */
const MAX_PRINTED_CAUSES = 20;
const MAX_PRINTED_TOTAL = 60;

/** Where the store lives on `globalThis`. */
const STORE_KEY = Symbol.for('csszyx.reports');

/**
 * The store, made on the first report. It lives on `globalThis` under a
 * registered symbol, so two copies of this module in one bundle keep one list,
 * and the first one installs `__csszyx.reports()`, a member added to the
 * `__csszyx` namespace and never replaced.
 *
 * @returns The session's store.
 */
function reportStore(): ReportStore {
    const host = globalThis as Record<PropertyKey, unknown>;
    let store = host[STORE_KEY] as ReportStore | undefined;
    if (store === undefined) {
        store = { kept: new Map(), printed: new Map(), printedTotal: 0, total: 0, dropped: 0 };
        host[STORE_KEY] = store;
        host.__csszyx ??= {};
        const namespace = host.__csszyx;
        if (typeof namespace === 'object' && namespace !== null) {
            (namespace as Record<string, unknown>).reports ??= listReports;
        }
    }
    return store;
}

/** What `__csszyx.reports()` returns, at {@link REPORTS_FORMAT} 1. Fields are only ever added. */
interface ReportsListing {
    /** The shape version; a reader checks it first. */
    format: number;
    /** Every report of the session, kept or dropped. */
    total: number;
    /** Reports whose message came after {@link MAX_KEPT_REPORTS} distinct ones. */
    dropped: number;
    /** Each kept message, in the order it was first reported. */
    reports: KeptReport[];
}

/**
 * `__csszyx.reports()`: the session's reports, as a copy.
 *
 * @returns The format, the totals, and each kept report.
 */
function listReports(): ReportsListing {
    const store = reportStore();
    return {
        format: REPORTS_FORMAT,
        total: store.total,
        dropped: store.dropped,
        reports: [...store.kept.values()].map(kept => ({ ...kept })),
    };
}

/**
 * Whether the console prints this cause: the first time a diagnostic names
 * it, while the diagnostic has printed fewer than {@link MAX_PRINTED_CAUSES}
 * and csszyx fewer than {@link MAX_PRINTED_TOTAL}.
 *
 * @param code - The diagnostic id.
 * @param cause - What the report is about.
 * @returns True to print.
 */
function printsCause(code: string, cause: string): boolean {
    const store = reportStore();
    let causes = store.printed.get(code);
    if (causes === undefined) {
        causes = new Set();
        store.printed.set(code, causes);
    }
    if (
        causes.has(cause) ||
        causes.size >= MAX_PRINTED_CAUSES ||
        store.printedTotal >= MAX_PRINTED_TOTAL
    ) {
        return false;
    }
    causes.add(cause);
    store.printedTotal++;
    return true;
}

/**
 * Keep one report: a repeat of a message counts on its entry, a new one gets
 * an entry while fewer than {@link MAX_KEPT_REPORTS} are kept.
 *
 * @param code - The diagnostic id.
 * @param message - The message as rendered.
 */
function keepReport(code: string, message: string): void {
    const store = reportStore();
    store.total++;
    const kept = store.kept.get(message);
    if (kept) kept.count++;
    else if (store.kept.size < MAX_KEPT_REPORTS)
        store.kept.set(message, { code, message, count: 1 });
    else store.dropped++;
}

/**
 * A diagnostic in its full development form, as {@link szReport} prints it:
 * the code, the sentence, `help:` and `note:` lines, and the link to its
 * page. A thrown error takes it as its message, on the development branch of
 * the site's `NODE_ENV` check; the production branch writes the compact line.
 *
 * ```ts
 * throw new CsszyxError({
 *     code: 'lowering-not-loaded',
 *     args,
 *     message: process.env.NODE_ENV !== 'production'
 *         ? szRender({ diagnostic: LOWERING_NOT_LOADED, args })
 *         : `[csszyx] lowering-not-loaded: ${JSON.stringify(args)} https://csszyx.com/e/lowering-not-loaded`,
 * });
 * ```
 *
 * @internal
 * @param options - What to word; `extra` is for the console and is ignored.
 * @returns The message.
 */
export function szRender<Args extends object>(options: SzReportOptions<Args>): string {
    const { diagnostic, args, at } = options;
    const parts = fillSzDiagnosticTemplate(
        diagnostic,
        { code: diagnostic.id, args: args as Readonly<Record<string, ArgValue>> },
        SZ_BROWSER_DIAGNOSTIC_COMPUTED_VALUES,
    );
    return layoutSzDiagnostic({ code: diagnostic.id, parts, where: at });
}

/**
 * Print a diagnostic in its full development form ({@link szRender}). It
 * prints through `console.error` when the registry marks the line an error,
 * and through `console.warn` otherwise; `quiet`, or a cause `once` has
 * printed, keeps it without printing. Either way it is kept for
 * `__csszyx.reports()`.
 *
 * @internal
 * @param options - What to print.
 */
export function szReport<Args extends object>(options: SzReportOptions<Args>): void {
    const message = szRender(options);
    const { diagnostic, extra = [], quiet = false, once } = options;
    keepReport(diagnostic.id, message);
    if (quiet || (once !== undefined && !printsCause(diagnostic.id, once))) return;
    if (diagnostic.console === 'error') console.error(message, ...extra);
    else console.warn(message, ...extra);
}
