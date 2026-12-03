/**
 * Every development report `szReport` is asked for is kept, printed or not,
 * and `globalThis.__csszyx.reports()` lists them, so an agent or a person
 * reads the whole session in one call where the console shows each cause
 * once (TASK-13.127).
 *
 * The listing is a dev-only global, not an import: its shape carries
 * `format`, and its fields are only ever added.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CANONICAL_KEY, REMOVED_KEY, szReport, UNKNOWN_KEY } from '../src/report.js';

/** The dev global as a reader sees it. */
interface ReportsGlobal {
    __csszyx?: {
        reports?: () => {
            format: number;
            total: number;
            dropped: number;
            reports: { code: string; message: string; count: number }[];
        };
    };
}

const STORE = Symbol.for('csszyx.reports');

/**
 * Lists the session's reports through the global.
 *
 * @returns What `__csszyx.reports()` returns.
 */
function listed() {
    const reports = (globalThis as ReportsGlobal).__csszyx?.reports;
    if (!reports) throw new Error('`__csszyx.reports` is not installed');
    return reports();
}

beforeEach(() => {
    delete (globalThis as ReportsGlobal).__csszyx;
    delete (globalThis as Record<symbol, unknown>)[STORE];
    vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe('the reports a session kept', () => {
    it('keeps a printed report and a quiet one, counting a repeat', () => {
        szReport({ diagnostic: UNKNOWN_KEY, args: { key: 'colr', suggestion: 'color' } });
        szReport({
            diagnostic: UNKNOWN_KEY,
            args: { key: 'colr', suggestion: 'color' },
            quiet: true,
        });
        szReport({ diagnostic: REMOVED_KEY, args: { form: 'removed', key: 'blur' }, quiet: true });
        expect(console.warn).toHaveBeenCalledTimes(1);
        const result = listed();
        expect(result).toMatchObject({ format: 1, total: 3, dropped: 0 });
        expect(result.reports.map(({ code, count }) => [code, count])).toEqual([
            ['unknown-key', 2],
            ['removed-key', 1],
        ]);
        expect(result.reports[0].message).toContain('colr');
    });

    it('keeps 500 distinct reports and counts the rest as dropped', () => {
        for (let index = 0; index < 503; index++) {
            szReport({ diagnostic: UNKNOWN_KEY, args: { key: `k${index}` }, quiet: true });
        }
        const result = listed();
        expect(result.reports).toHaveLength(500);
        expect(result).toMatchObject({ total: 503, dropped: 3 });
    });

    it('prints a cause once, at most 20 causes a diagnostic and 60 in all, keeping every report', () => {
        szReport({ diagnostic: UNKNOWN_KEY, args: { key: 'a' }, once: 'a' });
        szReport({ diagnostic: UNKNOWN_KEY, args: { key: 'a' }, once: 'a' });
        expect(console.warn).toHaveBeenCalledTimes(1);
        for (let index = 0; index < 30; index++) {
            szReport({ diagnostic: UNKNOWN_KEY, args: { key: `k${index}` }, once: `k${index}` });
        }
        expect(console.warn).toHaveBeenCalledTimes(20);
        // Another diagnostic's causes are its own, until csszyx has printed 60.
        for (let index = 0; index < 50; index++) {
            szReport({
                diagnostic: REMOVED_KEY,
                args: { form: 'removed', key: `r${index}` },
                once: `r${index}`,
            });
        }
        expect(console.warn).toHaveBeenCalledTimes(40);
        for (let index = 0; index < 30; index++) {
            szReport({
                diagnostic: CANONICAL_KEY,
                args: { form: 'alias', key: `c${index}` },
                once: `c${index}`,
            });
        }
        expect(console.warn).toHaveBeenCalledTimes(60);
        expect(listed()).toMatchObject({ total: 112 });
        expect(listed().reports).toHaveLength(111);
    });

    it('returns a copy, so a reader cannot change what is kept', () => {
        szReport({ diagnostic: UNKNOWN_KEY, args: { key: 'a' }, quiet: true });
        listed().reports[0].count = 99;
        expect(listed().reports[0].count).toBe(1);
    });

    it('leaves a `__csszyx` that is not an object alone, and still prints', () => {
        (globalThis as Record<string, unknown>).__csszyx = 1;
        szReport({ diagnostic: UNKNOWN_KEY, args: { key: 'a' } });
        expect((globalThis as Record<string, unknown>).__csszyx).toBe(1);
        expect(console.warn).toHaveBeenCalledTimes(1);
    });
});
