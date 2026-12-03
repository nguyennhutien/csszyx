/**
 * Every development report `szReport` is asked for is kept, printed or not,
 * and `globalThis.__csszyx_dev.reports()` lists them, so an agent or a person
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
    __csszyx_dev?: {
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
 * @returns What `__csszyx_dev.reports()` returns.
 */
function listed() {
    const reports = (globalThis as ReportsGlobal).__csszyx_dev?.reports;
    if (!reports) throw new Error('`__csszyx_dev.reports` is not installed');
    return reports();
}

beforeEach(() => {
    delete (globalThis as ReportsGlobal).__csszyx_dev;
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

    it('prints a cause once and 20 causes a form, then one cap line, keeping every report', () => {
        szReport({ diagnostic: UNKNOWN_KEY, args: { key: 'a' }, once: 'a' });
        szReport({ diagnostic: UNKNOWN_KEY, args: { key: 'a' }, once: 'a' });
        expect(console.warn).toHaveBeenCalledTimes(1);
        for (let index = 0; index < 30; index++) {
            szReport({ diagnostic: UNKNOWN_KEY, args: { key: `k${index}` }, once: `k${index}` });
        }
        // 20 causes, then the line saying further ones are not all printed.
        expect(console.warn).toHaveBeenCalledTimes(21);
        const capLine = String(vi.mocked(console.warn).mock.calls[20][0]);
        expect(capLine).toContain('diagnostics-capped');
        expect(capLine).toContain('`unknown-key`');
        expect(capLine).toContain('__csszyx_dev.reports()');
        expect(capLine).not.toMatch(/\b20\b/);
        // The cap line is about the console, so it is not one of the app's reports.
        expect(listed()).toMatchObject({ total: 32 });
    });

    it('counts the cap per form, and stops every form at 60 in all', () => {
        const removed = (form: 'removed' | 'replaced', count: number) => {
            for (let index = 0; index < count; index++) {
                szReport({
                    diagnostic: REMOVED_KEY,
                    args: { form, key: `${form}${index}` },
                    once: `${form}${index}`,
                });
            }
        };
        removed('removed', 20);
        // Another form of the same diagnostic has its own 20.
        removed('replaced', 20);
        expect(console.warn).toHaveBeenCalledTimes(40);
        for (let index = 0; index < 30; index++) {
            szReport({
                diagnostic: CANONICAL_KEY,
                args: { form: 'alias', key: `c${index}` },
                once: `c${index}`,
            });
        }
        // 20 more reach 60 in all; the next one prints the cap line instead.
        expect(console.warn).toHaveBeenCalledTimes(61);
        // The limit for all of csszyx holds back a diagnostic that has printed
        // nothing of its own yet.
        szReport({ diagnostic: UNKNOWN_KEY, args: { key: 'z' }, once: 'z' });
        expect(console.warn).toHaveBeenCalledTimes(62);
        expect(String(vi.mocked(console.warn).mock.calls[61][0])).toContain('`unknown-key`');
        expect(listed().reports).toHaveLength(71);
    });

    it('prints one cap line a diagnostic, whichever of its forms reached the limit', () => {
        for (const form of ['removed', 'replaced'] as const) {
            for (let index = 0; index < 21; index++) {
                szReport({
                    diagnostic: REMOVED_KEY,
                    args: { form, key: `${form}${index}` },
                    once: `${form}${index}`,
                });
            }
        }
        const lines = vi.mocked(console.warn).mock.calls.map(([line]) => String(line));
        expect(lines.filter(line => line.includes('diagnostics-capped'))).toHaveLength(1);
        expect(lines).toHaveLength(41);
    });

    it('shares one store between two copies of the module', async () => {
        szReport({ diagnostic: UNKNOWN_KEY, args: { key: 'a' }, once: 'a' });
        vi.resetModules();
        const second = await import('../src/report.js');
        expect(second.szReport).not.toBe(szReport);
        second.szReport({ diagnostic: second.UNKNOWN_KEY, args: { key: 'a' }, once: 'a' });
        // The second copy knows the cause printed and counts on the same entry.
        expect(console.warn).toHaveBeenCalledTimes(1);
        expect(listed().reports.map(({ count }) => count)).toEqual([2]);
    });

    it('is absent until the first report, and keeps a `reports` already there', () => {
        expect((globalThis as ReportsGlobal).__csszyx_dev).toBeUndefined();
        const theirs = () => ({ format: 1, total: 0, dropped: 0, reports: [] });
        (globalThis as ReportsGlobal).__csszyx_dev = { reports: theirs };
        szReport({ diagnostic: UNKNOWN_KEY, args: { key: 'a' } });
        expect((globalThis as ReportsGlobal).__csszyx_dev?.reports).toBe(theirs);
    });

    it('adds `reports` to a store another copy made without one', () => {
        (globalThis as Record<symbol, unknown>)[STORE] = {};
        szReport({ diagnostic: UNKNOWN_KEY, args: { key: 'a' } });
        expect(listed().total).toBe(1);
    });

    it('keeps its own store when the shared one is frozen, and does not throw', () => {
        (globalThis as Record<symbol, unknown>)[STORE] = Object.freeze({});
        expect(() =>
            szReport({ diagnostic: UNKNOWN_KEY, args: { key: 'a' }, once: 'a' }),
        ).not.toThrow();
        szReport({ diagnostic: UNKNOWN_KEY, args: { key: 'a' }, once: 'a' });
        expect(console.warn).toHaveBeenCalledTimes(1);
        expect(listed().reports.map(({ count }) => count)).toEqual([2]);
    });

    it('returns a copy, so a reader cannot change what is kept', () => {
        szReport({ diagnostic: UNKNOWN_KEY, args: { key: 'a' }, quiet: true });
        listed().reports[0].count = 99;
        expect(listed().reports[0].count).toBe(1);
    });

    it('does not throw into the app when `__csszyx_dev` is frozen', () => {
        const frozen = Object.freeze({});
        (globalThis as Record<string, unknown>).__csszyx_dev = frozen;
        expect(() => szReport({ diagnostic: UNKNOWN_KEY, args: { key: 'a' } })).not.toThrow();
        expect((globalThis as Record<string, unknown>).__csszyx_dev).toBe(frozen);
        expect(console.warn).toHaveBeenCalledTimes(1);
    });

    it('fills the fields a store made by another csszyx version lacks', () => {
        (globalThis as Record<symbol, unknown>)[STORE] = { kept: new Map(), total: 0 };
        szReport({ diagnostic: UNKNOWN_KEY, args: { key: 'a' }, once: 'a' });
        szReport({ diagnostic: UNKNOWN_KEY, args: { key: 'a' }, once: 'a' });
        expect(console.warn).toHaveBeenCalledTimes(1);
    });

    it('leaves a `__csszyx_dev` that is not an object alone, and still prints', () => {
        (globalThis as Record<string, unknown>).__csszyx_dev = 1;
        szReport({ diagnostic: UNKNOWN_KEY, args: { key: 'a' } });
        expect((globalThis as Record<string, unknown>).__csszyx_dev).toBe(1);
        expect(console.warn).toHaveBeenCalledTimes(1);
    });
});
