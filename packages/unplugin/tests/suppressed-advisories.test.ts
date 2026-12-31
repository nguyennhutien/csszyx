/**
 * Unit net for the disclosure that a build's list of findings is partial.
 *
 * A production build holds back every finding at `info`. Suppression is the
 * right default; leaving the reader to infer zero from it is not, and a consumer
 * counting affected sites from such a log counts too few.
 */
import { describe, expect, it } from 'vitest';
import { errorsNotStoppedMessage } from '../src/transform-diagnostics.js';
import { shouldHoldAdvisories, suppressedAdvisoryMessage } from '../src/unplugin.js';

describe('suppressedAdvisoryMessage', () => {
    it('says nothing when the list was complete', () => {
        expect(suppressedAdvisoryMessage(0)).toBeNull();
    });

    it('says nothing for a negative count', () => {
        // Defensive: a reset race must not print "-1 fallbacks not listed".
        expect(suppressedAdvisoryMessage(-1)).toBeNull();
    });

    it('is headed by its own code, with the count in its sentence', () => {
        expect(suppressedAdvisoryMessage(3)).toBe(
            '[csszyx] diagnostics-held:\n' +
                '  This build held back 3 finding(s) at `info` and listed none of them.\n' +
                '  help: run a development build with `quiet` unset to see each one with its file and position, or `csszyx check` to list the sz findings among them.\n' +
                '  note: they are every finding at `info`: by default the ones csszyx handles itself, such as a class an `sz` class on the same element covers, and any finding `csszyx.config` sets to `info`.\n' +
                '  docs: https://csszyx.com/e/diagnostics-held',
        );
    });

    // The count is every `info` finding a build holds back, of several kinds.
    // Naming it after one of them told a reader whose project had none of that
    // kind that it had some, so the note names the whole level.
    it('names the level it counts, not one kind', () => {
        const message = suppressedAdvisoryMessage(3) ?? '';
        expect(message).toContain(
            '  note: they are every finding at `info`: by default the ones csszyx handles itself, such as ',
        );
        expect(message).not.toContain('advisory sz fallback');
    });

    it('says how to see the ones it withheld', () => {
        const message = suppressedAdvisoryMessage(3);
        expect(message).toContain('development build');
    });

    // The count also holds findings a config lowered to `info`, such as a
    // dead class: its styles are not there, so the line must not say they are.
    it('counts a finding the config set to info without calling it handled', () => {
        const message = suppressedAdvisoryMessage(3) ?? '';
        expect(message).toContain('any finding `csszyx.config` sets to `info`');
        expect(message).not.toContain('the styles are there');
    });
});

describe('shouldHoldAdvisories', () => {
    it('holds the list in a production build, where a count still prints', () => {
        expect(shouldHoldAdvisories('off', false, 'production')).toBe(true);
    });

    it('lists them in a development build', () => {
        expect(shouldHoldAdvisories('off', false, 'development')).toBe(false);
        expect(shouldHoldAdvisories('off', false, undefined)).toBe(false);
    });

    // A dev server has no bundle close, so a held-back list is never counted
    // anywhere the reader can see it.
    it('lists them in a dev server whatever the environment says', () => {
        expect(shouldHoldAdvisories('off', true, 'production')).toBe(false);
        expect(shouldHoldAdvisories('off', true, 'development')).toBe(false);
    });

    it('holds them whenever a quiet mode was asked for', () => {
        expect(shouldHoldAdvisories('all', true, 'development')).toBe(true);
        expect(shouldHoldAdvisories('nudges', true, 'development')).toBe(true);
    });
});

// A build never fails on a level (ADR 0011); dems read a log of errors and a
// green exit as a build that had missed them (TASK-13.104). One closing line
// says it is by design and names the gate.
describe('errorsNotStoppedMessage', () => {
    it('says nothing when no finding was at error', () => {
        expect(errorsNotStoppedMessage(0)).toBeNull();
    });

    it('counts the findings and names csszyx check as the gate', () => {
        expect(errorsNotStoppedMessage(2)).toBe(
            '[csszyx] diagnostics-at-error:\n' +
                '  This build reported 2 finding(s) at `error` and did not stop on them.\n' +
                '  help: run `csszyx check` in CI to stop on them: it exits 1 on a finding at `error`, or at the level `--fail-on` names.\n' +
                '  note: a build never fails on a level; the count includes the findings the per-id cap counted instead of listing.\n' +
                '  docs: https://csszyx.com/e/diagnostics-at-error',
        );
    });
});
