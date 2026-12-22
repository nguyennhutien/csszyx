/**
 * `csszyx check --json` — the shape a CI annotator reads.
 *
 * The human report groups by file and explains itself; neither survives being
 * parsed. A GitHub annotation, an editor problem-matcher and a dashboard all
 * want the same four things per finding — which rule, which file, which line,
 * what happened — so that is what this emits, and nothing else goes to stdout.
 *
 * `rule` is a stable id rather than the message text, because the message is
 * free to be rewritten for clarity and a consumer filtering on it would break
 * every time it was.
 */

import { stripVTControlCharacters } from 'node:util';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { type CheckOptions, check } from '../src/commands/check.js';
import { removeTailwindProjects, tailwindProject } from './helpers/tailwind-project.js';

afterEach(() => {
    removeTailwindProjects();
    process.exitCode = undefined;
    vi.restoreAllMocks();
});

/**
 * Run the command in JSON mode and parse everything it wrote to stdout.
 *
 * @param cwd - Project root.
 * @param options - Options for the run besides the root and the format.
 * @returns The parsed report.
 */
async function jsonFor(
    cwd: string,
    options: Omit<CheckOptions, 'cwd' | 'json'> = {},
): Promise<{
    $schema: string;
    version: number;
    findings: Array<{
        rule: string;
        kind?: string;
        file?: string;
        line?: number;
        column?: number;
        message: string;
        help?: string;
        note?: string;
        args?: Record<string, unknown>;
        url?: string;
        suggestion?: string;
    }>;
}> {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await check({ ...options, cwd, json: true });
    const written = log.mock.calls.map(call => call.join(' ')).join('\n');
    return JSON.parse(written);
}

describe('csszyx check --json', () => {
    it('writes one parseable document and nothing else', async () => {
        const cwd = tailwindProject({
            'src/app.css': '@import "tailwindcss";',
            'src/App.tsx': `export const A = () => <div sz={{ p: 4 }} />;`,
        });

        const report = await jsonFor(cwd);

        expect(report.version).toBe(2);
        expect(report.$schema).toBe('https://csszyx.com/schemas/check-v2.json');
        expect(Object.keys(report)).toEqual(['$schema', 'version', 'findings']);
        expect(report.findings).toEqual([]);
        expect(process.exitCode).toBeUndefined();
    });

    it('carries the rule, file, line and message for a sibling-key value', async () => {
        const cwd = tailwindProject({
            'src/app.css': '@import "tailwindcss";',
            'src/App.tsx': `export const A = () => <div sz={{ color: 'balance' }} />;`,
        });

        const report = await jsonFor(cwd);
        const finding = report.findings.find(entry => entry.rule === 'sibling-keyword');

        expect(finding).toBeDefined();
        expect(finding?.file).toBe('src/App.tsx');
        expect(finding?.line).toBe(1);
        expect(finding?.message).toContain('text-balance');
        expect(process.exitCode).toBe(1);
    });

    it('carries a theme collision with the stylesheet line it was declared on', async () => {
        const cwd = tailwindProject({
            'src/app.css': '@import "tailwindcss";\n@theme {\n  --color-balance: #0af;\n}\n',
            'src/App.tsx': `export const A = () => <div sz={{ p: 4 }} />;`,
        });

        const report = await jsonFor(cwd);
        const finding = report.findings.find(entry => entry.rule === 'theme-collision');

        expect(finding?.file).toBe('src/app.css');
        expect(finding?.line).toBe(3);
        // szcn reads the class for both meanings and merges a colour written
        // before it; what it cannot do is drop it for a colour written after,
        // which covers only one of the two. The finding says that case.
        expect(finding?.message).toBe(
            "Theme token `balance` also names `text-balance`, so Tailwind compiles both meanings into one rule, which sets the token's property and the built-in's.",
        );
        expect(finding?.note).toContain('a later class that sets only one of them');
        expect(finding?.note).not.toContain('keeps the classes apart');
        expect(finding?.args).toEqual({
            form: 'classes',
            name: 'balance',
            classes: ['text-balance'],
        });
        expect(finding?.url).toBe('https://csszyx.com/e/theme-collision');
    });

    it('carries an sz diagnostic, which already knew its own position', async () => {
        const cwd = tailwindProject({
            'src/app.css': '@import "tailwindcss";',
            'src/App.tsx': `export const A = () => <div sz={{ nonsenseKey: 4 }} />;`,
        });

        const report = await jsonFor(cwd);

        expect(report.version).toBe(2);
        const finding = report.findings.find(entry => entry.rule === 'sz-diagnostic');
        // The position, the named values and the page come from the issue the
        // engine returned; `message` is the main sentence alone, and `help`
        // and `note` are their own fields, with no label and no layout.
        expect(finding).toEqual({
            rule: 'sz-diagnostic',
            kind: 'unknown-key',
            file: 'src/App.tsx',
            line: 1,
            column: 35,
            message: '`nonsenseKey` is not an sz property.',
            help: "check the spelling, or search the docs at https://csszyx.com/e/unknown-key?q=nonsense%20key (the MCP tool `csszyx_lookup` takes the same words); for a custom utility, define it with Tailwind's `@utility`.",
            note: 'the class is still emitted, and it styles nothing unless Tailwind serves that utility.',
            args: { key: 'nonsenseKey' },
            url: 'https://csszyx.com/e/unknown-key',
            level: 'error',
        });
    });

    it('leaves out `help` and `note` when the code has none', async () => {
        const cwd = tailwindProject({
            'src/app.css': '@import "tailwindcss";',
            'src/App.tsx': `export const A = () => <div sz={{ padding: 4 }} />;`,
        });

        const report = await jsonFor(cwd);
        const finding = report.findings.find(entry => entry.kind === 'canonical-key');

        expect(finding?.message).toBe(
            '`padding` is an alias of `p`, and nothing is emitted for it.',
        );
        expect(finding?.help).toBe('write `p`.');
        expect(finding).not.toHaveProperty('note');
    });

    it('carries a dead class, naming the file that emitted it', async () => {
        const cwd = tailwindProject({
            'src/app.css': '@import "tailwindcss";',
            // `pointer` is not an sz key, so the kebab pass-through ships
            // `pointer-none` — a class Tailwind has never served.
            'src/App.tsx': `export const A = () => <div sz={{ pointer: 'none' }} />;`,
        });

        const report = await jsonFor(cwd);
        const finding = report.findings.find(entry => entry.rule === 'dead-class');

        expect(finding?.file).toBe('src/App.tsx');
        expect(finding?.message).toContain('pointer-none');
    });

    it('still exits non-zero, so the flag changes the format and not the verdict', async () => {
        const cwd = tailwindProject({
            'src/app.css': '@import "tailwindcss";',
            'src/App.tsx': `export const A = () => <div sz={{ nonsenseKey: 4 }} />;`,
        });

        await jsonFor(cwd);

        expect(process.exitCode).toBe(1);
    });
});

// `line` is optional in the document, and a consumer has to be able to tell
// "no position" from "line one". The engine returns the issue's position and the
// message names it only for a code that has one site; a code that is about the
// whole file carries none, and this does not give it one.
describe('csszyx check --json — a diagnostic that names no line', () => {
    it('gives a diagnostic the engine placed its line and column', async () => {
        const cwd = tailwindProject({
            'src/app.css': '@import "tailwindcss";',
            'src/App.tsx': `export const A = () => <Card szs={slots} />;`,
        });

        const doc = await jsonFor(cwd);
        const finding = doc.findings.find(entry => entry.rule === 'sz-diagnostic');

        expect(finding?.kind).toBe('szs-slot-map');
        expect(finding?.message).toContain('slot');
        expect(finding?.line).toBe(1);
        expect(finding?.column).toBe(30);
    });

    it('omits the line and column rather than inventing them for a whole-file diagnostic', async () => {
        // Nesting past the parser guard is about the file, not a site in it.
        const cwd = tailwindProject({
            'src/app.css': '@import "tailwindcss";',
            'src/App.tsx': `export const A = () => <div sz={{ p: 4 }} />;\nexport const B = ${'['.repeat(100)}${']'.repeat(100)};\n`,
        });

        const doc = await jsonFor(cwd);
        const finding = doc.findings.find(entry => entry.kind === 'nesting-depth');

        expect(finding?.args).toEqual({ depth: 100 });
        expect(finding?.line).toBeUndefined();
        expect(finding?.column).toBeUndefined();
    });
});

/**
 * One `rule` covered three different things: a typo'd key, an alias, and a note
 * that `sz` beats a runtime `className`. A gate that wanted only the first two
 * had to match the English of each message, and rewording one turned the gate
 * green. Each finding now carries the kind the compiler reads from its own
 * wording, and a run can be narrowed to the rules and kinds it gates on.
 */
describe('csszyx check --json — diagnostic kinds and rule selection', () => {
    const PRECEDENCE_AND_TYPO = [
        'export const A = (props) => <div className={props.className} sz={{ p: 4 }} />;',
        'export const B = () => <div sz={{ nonsenseKey: 4 }} />;',
    ].join('\n');

    it('names the kind of each sz diagnostic', async () => {
        const cwd = tailwindProject({
            'src/app.css': '@import "tailwindcss";',
            'src/App.tsx': PRECEDENCE_AND_TYPO,
        });

        const report = await jsonFor(cwd);
        const diagnostics = report.findings.filter(entry => entry.rule === 'sz-diagnostic');

        expect(diagnostics.map(entry => entry.kind)).toEqual(
            expect.arrayContaining(['class-precedence', 'unknown-key']),
        );
    });

    it('names the engine code as the kind, never other', async () => {
        // Read from the code the engine gives each diagnostic: a moved value
        // and a stand-alone keyword before its group had no text matcher, so
        // they used to come back as `other`.
        const cwd = tailwindProject({
            'src/app.css': '@import "tailwindcss";',
            'src/App.tsx': [
                "export const A = () => <div sz={{ touchAction: 'pan-y' }} />;",
                "export const B = () => <div sz={{ contain: 'none', containPaint: true }} />;",
            ].join('\n'),
        });

        const report = await jsonFor(cwd);
        const kinds = report.findings
            .filter(entry => entry.rule === 'sz-diagnostic')
            .map(entry => entry.kind);

        expect(kinds).toEqual(expect.arrayContaining(['moved-value', 'global-before-group']));
        expect(kinds).not.toContain('other');
    });

    it('selects a kind only a code names', async () => {
        const cwd = tailwindProject({
            'src/app.css': '@import "tailwindcss";',
            'src/App.tsx': [
                "export const A = () => <div sz={{ touchAction: 'pan-y' }} />;",
                'export const B = () => <div sz={{ nonsenseKey: 4 }} />;',
            ].join('\n'),
        });

        const report = await jsonFor(cwd, { rule: ['moved-value'] });

        expect(report.findings.map(entry => entry.kind)).toEqual(['moved-value']);
    });

    it('gives a finding from another pass its rule as its kind', async () => {
        const cwd = tailwindProject({
            'src/app.css': '@import "tailwindcss";',
            'src/App.tsx': `export const A = () => <div sz={{ pointer: 'none' }} />;`,
        });

        const report = await jsonFor(cwd);
        const dead = report.findings.find(entry => entry.rule === 'dead-class');

        expect(dead?.kind).toBe('dead-class');
    });

    it('drops an ignored kind from the findings and from the exit code', async () => {
        const cwd = tailwindProject({
            'src/app.css': '@import "tailwindcss";',
            'src/App.tsx':
                'export const A = (props) => <div className={props.className} sz={{ p: 4 }} />;',
        });

        const report = await jsonFor(cwd, { ignoreRule: ['class-precedence'] });

        expect(report.findings).toEqual([]);
        expect(process.exitCode).toBeUndefined();
    });

    it('leaves an ignored pass out while the passes beside it still run', async () => {
        // The dead-class pass also reports broken opacity, so ignoring one of
        // its two rules must not drop the other or print the pass as clean.
        const cwd = tailwindProject({
            'src/app.css': '@import "tailwindcss";',
            'src/App.tsx': `export const A = () => <div sz={{ pointer: 'none' }} />;`,
        });

        const report = await jsonFor(cwd, { ignoreRule: ['dead-class'] });

        expect(report.findings.some(entry => entry.rule === 'dead-class')).toBe(false);
    });

    it('keeps only the selected kinds when --rule is given', async () => {
        const cwd = tailwindProject({
            'src/app.css': '@import "tailwindcss";',
            'src/App.tsx': `${PRECEDENCE_AND_TYPO}\nexport const C = () => <div sz={{ pointer: 'none' }} />;`,
        });

        const report = await jsonFor(cwd, { rule: ['unknown-key'] });

        expect(new Set(report.findings.map(entry => entry.kind))).toEqual(new Set(['unknown-key']));
        expect(process.exitCode).toBe(1);
    });

    it('selects a whole pass by its rule id', async () => {
        const cwd = tailwindProject({
            'src/app.css': '@import "tailwindcss";',
            'src/App.tsx': `${PRECEDENCE_AND_TYPO}\nexport const C = () => <div sz={{ pointer: 'none' }} />;`,
        });

        const report = await jsonFor(cwd, { rule: ['dead-class'] });

        expect(new Set(report.findings.map(entry => entry.rule))).toEqual(new Set(['dead-class']));
    });

    it('suggests the key an unknown key most likely misspells', async () => {
        const cwd = tailwindProject({
            'src/app.css': '@import "tailwindcss";',
            'src/App.tsx': `export const A = () => <div sz={{ workBreak: 'all' }} />;`,
        });

        const report = await jsonFor(cwd);
        const unknown = report.findings.find(entry => entry.kind === 'unknown-key') as
            | { suggestion?: string }
            | undefined;

        expect(unknown?.suggestion).toBe('break');
    });

    it('suggests a key for every unknown key it lists, past any build log cap', async () => {
        // A build lists ten findings of one id and counts the rest, and renders
        // only those ten; the check lists all of them, each with its suggestion.
        const typos: Record<string, string> = {
            workBreak: 'break',
            pading: 'p',
            dispaly: 'display',
            fontWieght: 'weight',
            hovr: 'hover',
            bacgroundColor: 'bg',
            gpa: 'gap',
        };
        const files: Record<string, string> = { 'src/app.css': '@import "tailwindcss";' };
        for (const [index, key] of [...Object.keys(typos), ...Object.keys(typos)].entries()) {
            files[`src/F${index}.tsx`] = `export const A = () => <div sz={{ ${key}: 'all' }} />;`;
        }
        const cwd = tailwindProject(files);

        const report = await jsonFor(cwd);
        const unknown = report.findings.filter(entry => entry.kind === 'unknown-key') as Array<{
            key?: string;
            args?: { key: string };
            suggestion?: string;
        }>;

        expect(unknown).toHaveLength(14);
        for (const finding of unknown) {
            expect(finding.suggestion).toBe(typos[finding.args?.key ?? '']);
        }
    });

    it('prints the suggestion under the diagnostic in the prose report', async () => {
        const cwd = tailwindProject({
            'src/app.css': '@import "tailwindcss";',
            'src/App.tsx': `export const A = () => <div sz={{ workBreak: 'all' }} />;`,
        });
        const log = vi.spyOn(console, 'log').mockImplementation(() => {});
        vi.spyOn(console, 'warn').mockImplementation(() => {});

        await check({ cwd });

        // A CI runner gets colours, which close after the last line.
        const printed = stripVTControlCharacters(log.mock.calls.flat().join('\n'));
        const lines = printed.split('\n');
        const at = lines.findIndex(line => line.includes('1:35 unknown-key:'));
        const [head = '', help = '', note = ''] = lines.slice(at, at + 3);
        expect(head).toMatch(/^\S* {3}1:35 unknown-key: `workBreak` is not an sz property\.$/);
        // Each labelled line sits under the place, once: the parts come bare
        // and the report indents them, so nothing is indented twice.
        expect(help).toBe(
            "    help: write `break` if you meant it, or search the docs at https://csszyx.com/e/unknown-key?q=work%20break (the MCP tool `csszyx_lookup` takes the same words); for a custom utility, define it with Tailwind's `@utility`.",
        );
        expect(note).toBe(
            '    note: the class is still emitted, and it styles nothing unless Tailwind serves that utility.',
        );
        expect(help.indexOf('help:')).toBe(head.indexOf('1:35'));
        expect(printed).not.toContain('Did you mean');
    });

    // `parse-error` was on this list until the engine coded its diagnostics:
    // a file the parser rejects is reported, now under that id.
    it.each(['runtime-fallback', 'mangle-vars-hoist-skip'])(
        'refuses %s, which check never reports, rather than selecting nothing',
        async id => {
            const cwd = tailwindProject({
                'src/app.css': '@import "tailwindcss";',
                'src/App.tsx': PRECEDENCE_AND_TYPO,
            });
            const log = vi.spyOn(console, 'log').mockImplementation(() => {});
            vi.spyOn(console, 'warn').mockImplementation(() => {});

            await check({ cwd, rule: [id] });

            expect(process.exitCode).toBe(1);
            expect(log.mock.calls.flat().join('\n')).toContain(
                `[csszyx] unknown-rule-id:\n  No rule or diagnostic is named \`${id}\`, so the selection would match nothing and \`csszyx check\` stops.`,
            );
        },
    );

    it('accepts a removed id such as other, naming the id that replaced it', async () => {
        const cwd = tailwindProject({
            'src/app.css': '@import "tailwindcss";',
            'src/App.tsx': PRECEDENCE_AND_TYPO,
        });
        const log = vi.spyOn(console, 'log').mockImplementation(() => {});
        vi.spyOn(console, 'warn').mockImplementation(() => {});

        await check({ cwd, ignoreRule: ['other'] });
        const printed = log.mock.calls.flat().join('\n');

        // Still accepted, as the 0.18 upgrade guide says: it now selects nothing.
        expect(printed).toContain(
            '[csszyx] removed-rule-id:\n  `other` is no longer reported, so a `csszyx.config` level or a `--rule` or `--ignore-rule` flag naming it applies to nothing.\n' +
                '  help: name `sz-diagnostic` instead, which reports what `other` did.\n' +
                '  docs: https://csszyx.com/e/removed-rule-id',
        );
        expect(printed).toContain('unknown-key');
        expect(process.exitCode).toBe(1);
    });

    it('does not call a run clean when its only issues were left out', async () => {
        const cwd = tailwindProject({
            'src/app.css': '@import "tailwindcss";',
            'src/App.tsx':
                'export const A = (props) => <div className={props.className} sz={{ p: 4 }} />;',
        });
        const log = vi.spyOn(console, 'log').mockImplementation(() => {});
        vi.spyOn(console, 'warn').mockImplementation(() => {});

        await check({ cwd, ignoreRule: ['class-precedence'] });
        const printed = log.mock.calls.flat().join('\n');

        expect(printed).not.toContain('No sz issues found');
        expect(printed).toContain('1 left out by --rule or --ignore-rule');
        expect(process.exitCode).toBeUndefined();
    });

    it('counts the issues left out beside the ones it reports', async () => {
        const cwd = tailwindProject({
            'src/app.css': '@import "tailwindcss";',
            'src/App.tsx': PRECEDENCE_AND_TYPO,
        });
        const log = vi.spyOn(console, 'log').mockImplementation(() => {});
        vi.spyOn(console, 'warn').mockImplementation(() => {});

        await check({ cwd, ignoreRule: ['class-precedence'] });

        expect(log.mock.calls.flat().join('\n')).toContain(
            '1 more sz issue(s) left out by --rule or --ignore-rule.',
        );
    });

    it('refuses an id no rule or kind has, rather than selecting nothing', async () => {
        // A misspelt --rule that matched nothing would pass every run.
        const cwd = tailwindProject({
            'src/app.css': '@import "tailwindcss";',
            'src/App.tsx': PRECEDENCE_AND_TYPO,
        });
        const log = vi.spyOn(console, 'log').mockImplementation(() => {});
        vi.spyOn(console, 'warn').mockImplementation(() => {});

        await check({ cwd, rule: ['unknwn-key'] });

        expect(process.exitCode).toBe(1);
        expect(log.mock.calls.flat().join('\n')).toContain(
            '✖ [csszyx] unknown-rule-id:\n' +
                '  No rule or diagnostic is named `unknwn-key`, so the selection would match nothing and `csszyx check` stops.\n' +
                '  help: write `unknown-key` if you meant it; https://csszyx.com/docs/reference/warnings/ lists every id.\n' +
                '  docs: https://csszyx.com/e/unknown-rule-id',
        );
    });

    it('names every unknown id once, and guesses at none of several', async () => {
        const cwd = tailwindProject({
            'src/app.css': '@import "tailwindcss";',
            'src/App.tsx': PRECEDENCE_AND_TYPO,
        });
        const log = vi.spyOn(console, 'log').mockImplementation(() => {});
        vi.spyOn(console, 'warn').mockImplementation(() => {});

        await check({ cwd, rule: ['unknwn-key', 'dead-clas'], ignoreRule: ['unknwn-key'] });

        expect(process.exitCode).toBe(1);
        expect(log.mock.calls.flat().join('\n')).toContain(
            '  No rule or diagnostic is named `unknwn-key` or `dead-clas`, so the selection would match nothing and `csszyx check` stops.\n' +
                '  help: check the spelling; https://csszyx.com/docs/reference/warnings/ lists every id.',
        );
    });
});

describe('csszyx check --rule merge-covered-key --rule merge-covered-class', () => {
    const files = {
        'src/app.css': '@import "tailwindcss";',
        'src/App.tsx':
            'export const A = () => <>\n<div className="card pb-2" sz={{ p: 4 }} />\n<b sz={{ m: 1,\n    px: 2, p: 4 }} /></>;',
    };

    // An audit of what the build changed, not a problem to fix: selected only
    // by name, and a finding does not fail the run.
    it('lists what a build removes, each at the line of its key, and passes', async () => {
        const report = await jsonFor(tailwindProject(files), {
            rule: ['merge-covered-key', 'merge-covered-class'],
        });
        expect(
            report.findings.map(({ rule, file, line, message }) => ({ rule, file, line, message })),
        ).toEqual([
            {
                rule: 'merge-covered-class',
                file: 'src/App.tsx',
                line: 2,
                message:
                    'The build removes `pb-2` from `className`, because an `sz` class on the same element sets every property it sets.',
            },
            {
                rule: 'merge-covered-key',
                file: 'src/App.tsx',
                line: 4,
                message:
                    'The build removes `px-2`, written as `px`, because a later key in the same sz object sets every property it sets.',
            },
        ]);
        expect(report.findings[1]).toMatchObject({
            kind: 'merge-covered-key',
            help: 'delete `px` from the object; to keep every covered class, set `build.mergeCoveredClasses: false` in the plugin options.',
            args: { key: 'px', className: 'px-2' },
            url: 'https://csszyx.com/e/merge-covered-key',
        });
        expect(report.findings[0]?.args).toEqual({ className: 'pb-2' });
        expect(process.exitCode).toBeUndefined();
    });

    it('prints each removal at its file and line, with the key it was written as', async () => {
        const log = vi.spyOn(console, 'log').mockImplementation(() => {});
        await check({ cwd: tailwindProject(files), rule: ['merge-covered-key'] });
        const printed = stripVTControlCharacters(log.mock.calls.flat().join('\n'));
        expect(printed).toContain(
            'Classes the build removes because an `sz` class on the same element covers them:\n',
        );
        expect(printed).toContain(
            '  src/App.tsx:4: The build removes `px-2`, written as `px`, because a later key in the same sz object sets every property it sets.\n',
        );
        expect(printed).toContain(
            '  note: a build with `build.mergeCoveredClasses: false` keeps these.\n',
        );
        // Below `--fail-on`, so the summary does not wear the failure cross.
        expect(printed).toContain(
            '! 1 class(es) are removed because an `sz` class on the same element covers them.',
        );
    });

    it('lists nothing when nothing merges', async () => {
        const report = await jsonFor(
            tailwindProject({
                ...files,
                'src/App.tsx': 'export const A = () => <div sz={{ p: 4 }} />;',
            }),
            { rule: ['merge-covered-class'] },
        );
        expect(report.findings).toEqual([]);
    });

    it('says no class is removed when nothing merges', async () => {
        const log = vi.spyOn(console, 'log').mockImplementation(() => {});
        await check({
            cwd: tailwindProject({
                ...files,
                'src/App.tsx': 'export const A = () => <div sz={{ p: 4 }} />;',
            }),
            rule: ['merge-covered-class'],
        });
        expect(log.mock.calls.flat().join('\n')).toContain(
            '✓ No class is removed because another class covers it.',
        );
    });

    it('did not run, and says why and what to do, when the stylesheets disagree', async () => {
        const cwd = tailwindProject({
            ...files,
            // Two entries that set different prefixes give the build nothing
            // to lower with, so it stops, and the audit with it.
            'src/app.css': '@import "tailwindcss" prefix(tw);',
            'src/other.css': '@import "tailwindcss";',
        });
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        // The human report prints its warnings to stdout.
        const log = vi.spyOn(console, 'log').mockImplementation(() => {});
        await check({ cwd, rule: ['merge-covered-class'] });
        expect(log.mock.calls.flat().join('\n')).toContain(
            '\u2716 Merge audit did not run: the Tailwind stylesheets of this project set different prefixes (`src/app.css` with `prefix(tw)`, `src/other.css` with none), so no class csszyx emits is served by all of them.\n' +
                '  help: give every Tailwind stylesheet the same `@import "tailwindcss"` line.',
        );
    });

    // As the dead-class pass does: an audit that was asked for and could not
    // run on the project's own stylesheet fails the run, or a gate on it stays
    // green while it checks nothing.
    it('fails the run when it was selected and a stylesheet does not compile', async () => {
        const cwd = tailwindProject({
            ...files,
            'src/app.css': '@import "tailwindcss";\n.card { @apply not-a-utility; }',
        });
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        const log = vi.spyOn(console, 'log').mockImplementation(() => {});
        await check({ cwd, rule: ['merge-covered-class'] });
        expect(log.mock.calls.flat().join('\n')).toContain(
            '\u2716 Merge audit did not run: a Tailwind stylesheet did not compile, so csszyx cannot read the Tailwind prefix and transforms no module.',
        );
        expect(process.exitCode).toBe(1);
    });

    it('passes when the environment has no Tailwind to ask', async () => {
        const cwd = tailwindProject(files, { tailwind: false });
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        const log = vi.spyOn(console, 'log').mockImplementation(() => {});
        await check({ cwd, rule: ['merge-covered-class'] });
        expect(log.mock.calls.flat().join('\n')).not.toContain('Merge audit did not run');
        expect(process.exitCode).toBeUndefined();
    });

    it('fails the run in --json too, saying why on stderr', async () => {
        const cwd = tailwindProject({
            ...files,
            'src/app.css': '@import "tailwindcss" prefix(tw);',
            'src/other.css': '@import "tailwindcss";',
        });
        const error = vi.spyOn(console, 'error').mockImplementation(() => {});
        const report = await jsonFor(cwd, { rule: ['merge-covered-class'] });
        expect(report.findings).toEqual([]);
        expect(error.mock.calls.flat().join('\n')).toContain('Merge audit did not run');
        expect(process.exitCode).toBe(1);
    });

    it('is not part of a run that does not name it', async () => {
        const report = await jsonFor(tailwindProject(files));
        expect(report.findings.filter(finding => finding.rule.startsWith('merge-'))).toEqual([]);
    });
});

describe('csszyx check --json — what the run says about itself', () => {
    // A message about the run rather than a finding has no place in the
    // document, and dropping it left a gate that checks nothing exiting 0, or
    // one that fails exiting 1 with no reason anywhere in the CI log.
    const files = {
        'src/app.css': '@import "tailwindcss";',
        'src/App.tsx': 'export const A = () => <div sz={{ p: 4 }} />;',
    };

    /**
     * Run in JSON mode and keep both streams apart.
     *
     * @param options - Options for the run besides the root and the format.
     * @returns What reached stdout and what reached stderr.
     */
    async function streamsFor(
        options: Omit<CheckOptions, 'cwd' | 'json'>,
    ): Promise<{ stdout: string; stderr: string }> {
        const cwd = tailwindProject(files);
        const log = vi.spyOn(console, 'log').mockImplementation(() => {});
        const error = vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        await check({ ...options, cwd, json: true });
        const joined = (spy: typeof log) => spy.mock.calls.map(call => call.join(' ')).join('\n');
        return { stdout: joined(log), stderr: joined(error) };
    }

    it('warns on stderr that a removed id selects nothing, and keeps stdout the document', async () => {
        const { stdout, stderr } = await streamsFor({ rule: ['other'] });

        expect(stderr).toContain(
            '[csszyx] removed-rule-id:\n  `other` is no longer reported, so a `csszyx.config` level or a `--rule` or `--ignore-rule` flag naming it applies to nothing.\n' +
                '  help: name `sz-diagnostic` instead, which reports what `other` did.',
        );
        const report = JSON.parse(stdout);
        expect(report).toEqual({
            $schema: 'https://csszyx.com/schemas/check-v2.json',
            version: 2,
            findings: [],
        });
    });

    it('names an unknown id on stderr, and writes no document', async () => {
        const { stdout, stderr } = await streamsFor({ rule: ['bogus'] });

        expect(process.exitCode).toBe(1);
        expect(stdout).toBe('');
        expect(stderr).toContain(
            '✖ [csszyx] unknown-rule-id:\n  No rule or diagnostic is named `bogus`, so the selection would match nothing and `csszyx check` stops.',
        );
    });

    it('names a --fail-on that is not a level on stderr', async () => {
        const { stdout, stderr } = await streamsFor({ failOn: 'fatal' as 'error' });

        expect(process.exitCode).toBe(1);
        expect(stdout).toBe('');
        expect(stderr).toContain(
            '✖ [csszyx] cli-option-invalid:\n' +
                '  `--fail-on fatal` is not a level this command takes, so the command did not run.\n' +
                '  help: pass `--fail-on info`, `--fail-on warn` or `--fail-on error`, or leave it out for `error`.\n' +
                '  docs: https://csszyx.com/e/cli-option-invalid',
        );
    });

    it('names a directory that does not exist on stderr', async () => {
        const { stdout, stderr } = await streamsFor({ dir: 'nowhere' });

        expect(process.exitCode).toBe(1);
        expect(stdout).toBe('');
        expect(stderr).toContain('✖ `nowhere` does not exist under `');
    });

    it('lists the files that could not be read on stderr', async () => {
        const { stdout, stderr } = await streamsFor({ files: ['src/Missing.tsx'] });

        expect(process.exitCode).toBe(1);
        expect(stdout).toBe('');
        expect(stderr).toContain('Files given to `--files` that do not exist:');
        expect(stderr).toContain('  src/Missing.tsx');
        expect(stderr).toContain(
            '✖ 1 file(s) given to `--files` do not exist, so no file was checked: fix each path above; a relative path is read from `--cwd`, or the current directory.',
        );
    });
});
