/**
 * `csszyx check` judging opacity modifiers from the compiled stylesheet.
 *
 * Tailwind v4 wraps every `/N` modifier in `color-mix()`, which dims ANY
 * valid color — so the old token-text heuristic flagged working output and
 * was pure noise (six false hits was the entire output of a field user's
 * otherwise-clean run). The one shape that genuinely breaks is a token whose
 * var() chain ends in a bare comma triplet: substituted into `color-mix()`,
 * the declaration is invalid CSS and the browser drops it. That answer lives
 * in the project's own stylesheet, which this command already compiles, so
 * the verdict here is exact — warn when the modifier provably does not
 * survive, stay silent otherwise.
 *
 * Fixtures symlink the repo's real Tailwind v4, same as the dead-class suite:
 * the command resolves the project's own install, and without one every case
 * would pass as a skip.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

import { type CheckOptions, check } from '../src/commands/check.js';
import { removeTailwindProjects, tailwindProject } from './helpers/tailwind-project.js';

afterEach(() => {
    removeTailwindProjects();
    process.exitCode = undefined;
    vi.restoreAllMocks();
});

/**
 * Run the command over a project and return everything it printed.
 *
 * @param cwd - Project root.
 * @param options - Options for the run besides the root.
 * @returns Concatenated report text.
 */
async function reportFor(cwd: string, options: Omit<CheckOptions, 'cwd'> = {}): Promise<string> {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await check({ ...options, cwd });
    return log.mock.calls.map(call => call.join(' ')).join('\n');
}

const ENTRY_CSS = `@import "tailwindcss";
@theme {
    --color-broken: var(--v-broken);
    --color-fine: rgb(var(--v-fine));
    --color-direct: 17, 119, 224;
    --color-good: oklch(0.6 0.1 250);
}
:root {
    --v-broken: 17, 119, 224;
    --v-fine: 17, 119, 224;
}
`;

describe('csszyx check — opacity modifiers judged from the compiled rule', () => {
    it('reports a modifier whose token resolves to a bare comma triplet, and only that one', async () => {
        const cwd = tailwindProject({
            'src/app.css': ENTRY_CSS,
            'src/Broken.tsx':
                "export const B = () => <div sz={{ bg: { color: 'broken', op: 30 } }} />;",
            // The wrapped triplet and the oklch token both dim correctly under
            // color-mix() — flagging them is the noise this pass replaces.
            'src/Fine.tsx':
                "export const F = () => <div sz={{ bg: { color: 'fine', op: 30 }, hover: { bg: { color: 'good', op: 50 } } }} />;",
        });

        const report = await reportFor(cwd);

        expect(report).toContain('Opacity modifiers that do not apply:');
        expect(report).toMatch(/bg-broken\/30 +src\/Broken\.tsx:1:35 \(key `bg`\)\n/);
        expect(report).toContain(
            '\n      `bg-broken/30` carries an opacity modifier that does not apply: its theme token resolves to the bare comma triplet `17, 119, 224`, which `color-mix()` cannot dim.\n' +
                "      help: wrap the token's variable in a colour function, such as `rgb(var(--your-triplet))`.",
        );
        expect(report).toContain(
            '1 emitted class(es) carry an opacity modifier that does not apply.',
        );
        expect(report).not.toContain('bg-fine/30');
        expect(report).not.toContain('bg-good/50');
        expect(process.exitCode).toBe(1);
    });

    it('reports a token DEFINED as a bare triplet, without any var chain', async () => {
        const cwd = tailwindProject({
            'src/app.css': ENTRY_CSS,
            'src/Direct.tsx':
                "export const D = () => <div sz={{ color: { color: 'direct', op: 25 } }} />;",
        });

        const report = await reportFor(cwd);

        expect(report).toContain('text-direct/25');
        expect(process.exitCode).toBe(1);
    });

    it('passes over a class the stylesheet has no rule for at all', async () => {
        // A dead class is the other pass's finding. This one reads compiled
        // rules, and a class with no rule has nothing to read: it has to be
        // skipped rather than counted as a surviving modifier or crashed on.
        // Both findings come out of one scan, so they are asserted together.
        const cwd = tailwindProject({
            'src/app.css': ENTRY_CSS,
            // Carries a modifier AND has no rule: the theme defines no such
            // token, so it reaches this pass and has nothing to read.
            'src/Dead.tsx':
                "export const D = () => <div sz={{ bg: { color: 'nope-token', op: 30 } }} />;",
            'src/Broken.tsx':
                "export const B = () => <div sz={{ bg: { color: 'broken', op: 30 } }} />;",
        });

        const report = await reportFor(cwd);

        expect(report).toContain('bg-nope-token/30');
        expect(report).toContain('bg-broken/30');
        expect(process.exitCode).toBe(1);
    });

    it('stays silent when every modifier survives', async () => {
        const cwd = tailwindProject({
            'src/app.css': ENTRY_CSS,
            'src/Fine.tsx':
                "export const F = () => <div sz={{ bg: { color: 'fine', op: 30 } }} />;",
        });

        const report = await reportFor(cwd);

        expect(report).not.toContain('opacity');
        expect(process.exitCode).not.toBe(1);
    });

    it('stays silent when the var chain leaves the stylesheet it can see', async () => {
        // `--elsewhere` is defined in some file this command never read — the
        // verdict cannot be proven, and an exact pass does not guess.
        const cwd = tailwindProject({
            'src/app.css':
                '@import "tailwindcss";\n@theme { --color-mystery: var(--elsewhere); }\n',
            'src/Mystery.tsx':
                "export const M = () => <div sz={{ bg: { color: 'mystery', op: 40 } }} />;",
        });

        const report = await reportFor(cwd);

        expect(report).not.toContain('bg-mystery/40');
        expect(process.exitCode).not.toBe(1);
    });
});

// The opacity pass shares a stylesheet scan with the dead-class pass, and
// `--rule` / `--ignore-rule` name the two separately.
describe('csszyx check — opacity findings under rule selection', () => {
    const BROKEN = "export const B = () => <div sz={{ bg: { color: 'broken', op: 30 } }} />;";

    it('still reports a broken modifier when the dead-class rule is ignored', async () => {
        const cwd = tailwindProject({ 'src/app.css': ENTRY_CSS, 'src/Broken.tsx': BROKEN });

        const report = await reportFor(cwd, { ignoreRule: ['dead-class'] });

        expect(report).toContain('bg-broken/30');
        expect(process.exitCode).toBe(1);
    });

    it('leaves a broken modifier out when only dead classes are selected', async () => {
        const cwd = tailwindProject({ 'src/app.css': ENTRY_CSS, 'src/Broken.tsx': BROKEN });

        const report = await reportFor(cwd, { rule: ['dead-class'] });

        expect(report).not.toContain('bg-broken/30');
        expect(process.exitCode).toBeUndefined();
    });
});
