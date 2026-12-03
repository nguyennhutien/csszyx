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

import { DIAGNOSTICS_CAPPED } from './diagnostic-browser.generated.js';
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
     * `__csszyx_dev.reports()`.
     */
    readonly quiet?: boolean;
    /**
     * What the report is about (a class, a variant, a variable): the console
     * prints each form of a diagnostic once per cause, for at most
     * {@link MAX_PRINTED_CAUSES} causes a form and {@link MAX_PRINTED_TOTAL}
     * in all a session, then one `diagnostics-capped` line, and keeps the rest
     * quietly.
     */
    readonly once?: string;
}

/** One report as `__csszyx_dev.reports()` lists it. Fields are only ever added. */
interface KeptReport {
    /** The diagnostic id, which is never retired (ADR 0040). */
    code: string;
    /** The full development message. */
    message: string;
    /** Its report count this session. */
    count: number;
}

/**
 * The session's reports, shared by every copy of this module on the page.
 * Another csszyx version may have made it, so a field this one reads may be
 * missing; {@link reportStore} fills it.
 */
interface ReportStore {
    kept: Map<string, KeptReport>;
    /** The causes printed, by diagnostic id and form (`id:form`). */
    printed: Map<string, Set<string>>;
    /** The diagnostic ids whose cap line has printed. */
    capped: Set<string>;
    /** The causes printed across every diagnostic. */
    printedTotal: number;
    total: number;
    dropped: number;
}

/**
 * The shape version of what `__csszyx_dev.reports()` returns. A reader checks it
 * before reading the fields; it changes only when a field changes meaning or
 * goes away, never when one is added.
 */
const REPORTS_FORMAT = 1;

/** The distinct messages a session keeps; past it, a report is counted as dropped. */
const MAX_KEPT_REPORTS = 500;

/**
 * The causes one form of a diagnostic prints a session, and the causes every
 * diagnostic together prints; the rest are kept quietly, after one
 * `diagnostics-capped` line. A DevTools console slows with thousands of lines
 * and Firefox keeps 1,000 by default, shared with every other library on the
 * page, so csszyx's share stays at about 60 messages. Measured 2026-12-03 in
 * Chromium: about 22 µs a `console.warn` with a debugger attached, 1.2 ms for
 * 50. No user-facing text names either number, so both can be tuned.
 */
const MAX_PRINTED_CAUSES = 20;
const MAX_PRINTED_TOTAL = 60;

/** Where the store lives on `globalThis`. */
const STORE_KEY = Symbol.for('csszyx.reports');

/** A store of this copy's own, when the shared one cannot take a field. */
let ownStore: ReportStore | undefined;

/**
 * The store, made on the first report. It lives on `globalThis` under a
 * registered symbol, so two copies of this module in one bundle keep one list,
 * and each copy adds `__csszyx_dev.reports()` where none is. A store another
 * csszyx version made gets the fields it lacks; one that cannot take them
 * (frozen) is left alone, and this copy keeps its own, so reporting never
 * throws into the app.
 *
 * @returns The session's store.
 */
function reportStore(): ReportStore {
    const host = globalThis as Record<PropertyKey, unknown>;
    if ((host.__csszyx_dev as { reports?: unknown } | undefined)?.reports === undefined) {
        installReports(host);
    }
    let store = host[STORE_KEY] as Partial<ReportStore> | undefined;
    if (typeof store !== 'object' || store === null) {
        store = {};
        host[STORE_KEY] = store;
    }
    try {
        store.kept ??= new Map();
        store.printed ??= new Map();
        store.capped ??= new Set();
        store.printedTotal ??= 0;
        store.total ??= 0;
        store.dropped ??= 0;
        return store as ReportStore;
    } catch {
        ownStore ??= {
            kept: new Map(),
            printed: new Map(),
            capped: new Set(),
            printedTotal: 0,
            total: 0,
            dropped: 0,
        };
        return ownStore;
    }
}

/**
 * Add `reports` to the `__csszyx_dev` namespace, a member added and never
 * replaced. A namespace that is not an object, is frozen, or guards the name
 * keeps its shape: reporting must not throw into the app.
 *
 * @param host - `globalThis`.
 */
function installReports(host: Record<PropertyKey, unknown>): void {
    try {
        host.__csszyx_dev ??= {};
        const namespace = host.__csszyx_dev;
        if (typeof namespace === 'object' && namespace !== null) {
            (namespace as Record<string, unknown>).reports ??= listReports;
        }
    } catch {
        // The console still prints; only the listing is missing.
    }
}

/** What `__csszyx_dev.reports()` returns, at {@link REPORTS_FORMAT} 1. Fields are only ever added. */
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
 * `__csszyx_dev.reports()`: the session's reports, as a copy.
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
 * What the console does with a cause: print it the first time its form names
 * it, while that form has printed fewer than {@link MAX_PRINTED_CAUSES} and
 * csszyx fewer than {@link MAX_PRINTED_TOTAL}; past a cap, print the cap line
 * once for the diagnostic; otherwise keep it quietly.
 *
 * @param code - The diagnostic id.
 * @param key - The diagnostic id and form, `id:form`.
 * @param cause - What the report is about.
 * @returns `print`, `capped` (print the cap line), or `quiet`.
 */
function causeVerdict(code: string, key: string, cause: string): 'print' | 'capped' | 'quiet' {
    const store = reportStore();
    let causes = store.printed.get(key);
    if (causes === undefined) {
        causes = new Set();
        store.printed.set(key, causes);
    }
    if (causes.has(cause)) return 'quiet';
    if (causes.size >= MAX_PRINTED_CAUSES || store.printedTotal >= MAX_PRINTED_TOTAL) {
        // One cap line a diagnostic, whichever of its forms reached a limit.
        if (store.capped.has(code)) return 'quiet';
        store.capped.add(code);
        return 'capped';
    }
    causes.add(cause);
    store.printedTotal++;
    return 'print';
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
 * `__csszyx_dev.reports()`.
 *
 * @internal
 * @param options - What to print.
 */
export function szReport<Args extends object>(options: SzReportOptions<Args>): void {
    const message = szRender(options);
    const { diagnostic, args, extra = [], quiet = false, once } = options;
    keepReport(diagnostic.id, message);
    if (quiet) return;
    if (once !== undefined) {
        const { form } = args as { form?: string };
        const verdict = causeVerdict(diagnostic.id, `${diagnostic.id}:${form ?? ''}`, once);
        // Printed, not kept: the line is about the console, not the app, so
        // `total` and the listing hold only the app's reports.
        if (verdict === 'capped') {
            console.warn(
                szRender({
                    diagnostic: DIAGNOSTICS_CAPPED,
                    args: { form: 'console', id: diagnostic.id },
                }),
            );
        }
        if (verdict !== 'print') return;
    }
    if (diagnostic.console === 'error') console.error(message, ...extra);
    else console.warn(message, ...extra);
}
