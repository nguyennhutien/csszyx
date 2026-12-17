import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    realpathSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
    type NextWatchFactory,
    nextWatchFactoryFor,
    startNextWatch,
} from '../src/commands/next-watch.js';
import { linkTailwind } from './link-tailwind.js';

const tempDirs: string[] = [];

afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
        rmSync(dir, { recursive: true, force: true });
    }
});

/**
 * Collects every `console.warn` line, as a reader sees it without colour: a
 * CI runner sets `CI`, and picocolors then colours the icon a line starts with.
 *
 * @returns The warnings printed so far, appended to as the watch runs.
 */
function captureWarnings(): string[] {
    const warnings: string[] = [];
    vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => {
        warnings.push(stripVTControlCharacters(args.map(String).join(' ')));
    });
    return warnings;
}

function tempRoot(): string {
    const dir = mkdtempSync(join(tmpdir(), 'csszyx-cli-watch-'));
    tempDirs.push(dir);
    mkdirSync(join(dir, 'src'), { recursive: true });
    writeFileSync(join(dir, 'package.json'), '{"name":"app","private":true}\n', 'utf8');
    return dir;
}

/** How a timed-out wait explains itself. */
interface WaitOptions {
    /** How long to keep polling before giving up. */
    timeoutMs?: number;
    /** State to attach to the failure, evaluated only when giving up. */
    describe?: () => string;
}

/**
 * Wait for a filesystem watcher to reach a state.
 *
 * The budget is deliberately generous. This waits on a real watcher plus a
 * debounce, and the assertion is that the state is reached AT ALL — not that it
 * is reached quickly. A tight budget turns CPU contention into a failure: at
 * 3s this passed when run alone and failed reproducibly inside the full
 * parallel suite on macOS. A watcher that is genuinely broken never fires, so
 * the extra seconds cost nothing on a real regression.
 *
 * Giving up attaches the observed state, because a bare deadline is not a
 * diagnosis. This test has failed twice on CI reporting only that time ran
 * out, which leaves the two causes — the watcher never delivered the event, or
 * it delivered and nothing acted on it — indistinguishable from the log. The
 * state is gathered ONLY on failure, so a passing run pays nothing for it.
 *
 * @param assertion - Condition to poll until it holds.
 * @param options - Budget and the state to report when the budget runs out.
 */
async function waitFor(assertion: () => boolean, options: WaitOptions = {}): Promise<void> {
    const { timeoutMs = 15_000, describe: describeState } = options;
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        if (assertion()) {
            return;
        }
        await new Promise(resolve => setTimeout(resolve, 20));
    }
    const state = describeState?.();
    throw new Error(
        state === undefined
            ? 'Timed out waiting for watcher state.'
            : `Timed out waiting for watcher state.\n${state}`,
    );
}

/**
 * A watcher factory that copies every delivered event into `log`.
 *
 * Wraps the real chokidar rather than faking it: the question a failure has to
 * answer is what the REAL watcher delivered, and a fake would answer for
 * itself instead. Reading the log needs no production surface — the factory is
 * already injectable for lifecycle tests.
 *
 * @param log - Collector the events are appended to, in delivery order.
 * @returns Factory to pass as the `watch` dependency.
 */
function recordingWatch(log: string[]): NextWatchFactory {
    return (paths, options) => {
        // The platform's own watcher, as the command picks it, so the events
        // recorded are the ones a user's session would get.
        const watcher = nextWatchFactoryFor()(paths, options);
        const started = Date.now();
        watcher.on('all', (event, filePath) => {
            log.push(`+${String(Date.now() - started).padStart(5)}ms ${event} ${filePath}`);
        });
        return watcher;
    };
}

/** One path a failure report should account for. */
interface WatchedPath {
    label: string;
    path: string;
    /** Whether the text matters, not just whether the file is there. */
    content?: boolean;
}

/**
 * Render everything needed to tell a deaf watcher from an idle one.
 *
 * Which files get their TEXT read is stated per entry rather than inferred
 * from the extension. The safelist is `.csszyx/csszyx-classes.txt`, so an
 * extension rule written for a `.txt` would have silently dropped the one
 * value the assertion actually reads.
 *
 * @param log - Events the watcher delivered, in order.
 * @param paths - Files whose state the assertion depends on.
 * @returns Multi-line report for the failure message.
 */
function describeWatchState(log: readonly string[], paths: readonly WatchedPath[]): string {
    const lines = [
        log.length === 0
            ? 'events observed: NONE — the watcher delivered nothing at all'
            : `events observed: ${log.length}`,
    ];
    lines.push(...log.map(entry => `  ${entry}`));
    for (const { label, path: filePath, content } of paths) {
        const exists = existsSync(filePath);
        lines.push(`${label}: ${exists ? 'present' : 'absent'}  ${filePath}`);
        if (exists && content) {
            lines.push(`  text: ${JSON.stringify(readFileSync(filePath, 'utf8').slice(0, 400))}`);
        }
    }
    return lines.join('\n');
}

describe('waitFor reports what it saw', () => {
    it('names the observed state when it gives up', async () => {
        // A bare deadline message teaches nothing. This test exists because a
        // CI failure of the watcher test reported only that time ran out, so
        // the two candidate causes — the event never arrived, or it arrived
        // and was not acted on — stayed indistinguishable, and the next
        // failure would have been equally mute.
        await expect(
            waitFor(() => false, { timeoutMs: 30, describe: () => 'events observed: none' }),
        ).rejects.toThrow('events observed: none');
    });

    it('still says what it was waiting for', async () => {
        await expect(waitFor(() => false, { timeoutMs: 30 })).rejects.toThrow(
            'Timed out waiting for watcher state.',
        );
    });
});

describe('csszyx next-watch command', () => {
    it('records the stylesheet facts again when a stylesheet changes', async () => {
        const root = realpathSync.native(tempRoot());
        linkTailwind(root);
        mkdirSync(join(root, 'app'), { recursive: true });
        writeFileSync(join(root, 'app/globals.css'), '@import "tailwindcss";\n');
        // A leftover that no longer compiles and never reaches Tailwind: said,
        // at startup and after the edit, and never a reason to stop.
        mkdirSync(join(root, 'legacy'), { recursive: true });
        writeFileSync(join(root, 'legacy/broken.css'), '@import "./gone.css";\n');
        writeFileSync(join(root, 'src/App.tsx'), 'export const App=()=> <div sz={{ p: 4 }} />;');
        const facts = join(root, '.csszyx/cache/stylesheet-facts.json');
        const warnings = captureWarnings();

        const events: string[] = [];
        const session = await startNextWatch(
            {
                root,
                cwd: root,
                parserMode: 'wasm',
                debounceMs: 10,
                silent: true,
                // Named, and still read: the leftover is listed on purpose.
                tailwindStylesheet: ['app/globals.css', 'legacy/broken.css'],
            },
            { watch: recordingWatch(events) },
        );
        try {
            expect(readFileSync(facts, 'utf8')).toContain('"prefix": null');
            expect(warnings.join('\n')).toContain('legacy/broken.css');

            writeFileSync(join(root, 'app/globals.css'), '@import "tailwindcss" prefix(tw);\n');
            await waitFor(() => readFileSync(facts, 'utf8').includes('"prefix": "tw"'), {
                describe: () =>
                    describeWatchState(events, [{ label: 'facts', path: facts, content: true }]),
            });
        } finally {
            await session.close();
            vi.restoreAllMocks();
        }
    }, 60_000);

    it('writes the diagnostic policy the Turbopack loader reads when it starts', async () => {
        const root = realpathSync.native(tempRoot());
        linkTailwind(root);
        mkdirSync(join(root, 'app'), { recursive: true });
        writeFileSync(join(root, 'app/globals.css'), '@import "tailwindcss";\n');
        writeFileSync(join(root, 'src/App.tsx'), 'export const App = () => <div sz={{ p: 4 }} />;');
        writeFileSync(
            join(root, 'csszyx.config.mjs'),
            "export default { diagnostics: { preset: 'atomic' } };",
        );
        const session = await startNextWatch(
            { root, cwd: root, parserMode: 'wasm', debounceMs: 10, silent: true },
            { watch: recordingWatch([]) },
        );
        try {
            const state = JSON.parse(
                readFileSync(join(root, '.csszyx/diagnostic-policy.json'), 'utf8'),
            ) as { config: { preset: string } };
            expect(state.config.preset).toBe('atomic');
        } finally {
            await session.close();
        }
    }, 60_000);

    it('names a dead sz class and a config problem when it starts', async () => {
        const root = realpathSync.native(tempRoot());
        linkTailwind(root);
        mkdirSync(join(root, 'app'), { recursive: true });
        writeFileSync(join(root, 'app/globals.css'), '@import "tailwindcss";\n');
        writeFileSync(
            join(root, 'src/App.tsx'),
            "export const App = () => <div sz={{ break: 'bogus', p: 4 }} />;",
        );
        writeFileSync(
            join(root, 'csszyx.config.mjs'),
            "export default { diagnostics: { rules: { 'dead-clas': 'off' } } };",
        );
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const session = await startNextWatch(
            { root, cwd: root, parserMode: 'wasm', debounceMs: 10, silent: true },
            { watch: recordingWatch([]) },
        );
        try {
            const said = warn.mock.calls.map(call => String(call[0]));
            expect(said.join('\n')).toContain(
                '    help: write `dead-class` if you meant it; https://csszyx.com/docs/reference/warnings/ lists every id.',
            );
            // The line, column and key, as the Vite lane names them.
            const column = 'export const App = () => <div sz={{ '.length + 1;
            expect(
                said.filter(line =>
                    line.includes(
                        `[csszyx] dead-class: src/App.tsx:1:${column}\n  \`break-bogus\` (\`break: 'bogus'\`) produces no CSS`,
                    ),
                ),
            ).toHaveLength(1);
        } finally {
            await session.close();
            warn.mockRestore();
        }
    }, 60_000);

    it('reads an edited config, rewrites the policy file and says what it now lists', async () => {
        const root = realpathSync.native(tempRoot());
        linkTailwind(root);
        mkdirSync(join(root, 'app'), { recursive: true });
        writeFileSync(join(root, 'app/globals.css'), '@import "tailwindcss";\n');
        writeFileSync(
            join(root, 'src/App.tsx'),
            "export const App = () => <div sz={{ break: 'bogus', p: 4 }} />;",
        );
        const config = join(root, 'csszyx.config.mjs');
        writeFileSync(
            config,
            "export default { diagnostics: { rules: { 'dead-class': 'off' } } };",
        );
        const state = join(root, '.csszyx/diagnostic-policy.json');
        const said = captureWarnings();
        const events: string[] = [];
        const session = await startNextWatch(
            { root, cwd: root, parserMode: 'wasm', debounceMs: 10, silent: true },
            { watch: recordingWatch(events) },
        );
        const dead = (): number => said.filter(line => line.includes('`break-bogus`')).length;
        try {
            expect(readFileSync(state, 'utf8')).toContain('"dead-class":"off"');
            expect(dead()).toBe(0);

            writeFileSync(config, "export default { diagnostics: { preset: 'atomic' } };");
            await waitFor(() => readFileSync(state, 'utf8').includes('"preset":"atomic"'), {
                describe: () =>
                    describeWatchState(events, [{ label: 'policy', path: state, content: true }]),
            });
            await waitFor(() => dead() === 1, { describe: () => said.join('\n') });

            // A config that no longer loads is said, and the defaults apply.
            writeFileSync(config, 'export default {');
            await waitFor(() => said.some(line => line.includes('could not be loaded')), {
                describe: () => said.join('\n'),
            });
        } finally {
            await session.close();
            vi.restoreAllMocks();
        }
    }, 60_000);

    it.each([
        ['an edit to a module the config imports', false],
        ['an edit to the config after a module it imports changed', true],
    ])(
        'writes the levels %s sets',
        async (_, touchConfig) => {
            // Node keeps a module this process imported by URL, so a load in the
            // watch's own process reads the config's edit and every module it
            // imports as first read: a policy file with fresh inputs and stale
            // levels, which every lane then trusts.
            const root = realpathSync.native(tempRoot());
            linkTailwind(root);
            mkdirSync(join(root, 'app'), { recursive: true });
            writeFileSync(join(root, 'app/globals.css'), '@import "tailwindcss";\n');
            writeFileSync(
                join(root, 'src/App.tsx'),
                'export const App = () => <div sz={{ p: 4 }} />;',
            );
            const config = join(root, 'csszyx.config.mjs');
            const configText =
                "import rules from './csszyx.levels.mjs';\nexport default { diagnostics: { rules } };\n";
            writeFileSync(config, configText);
            const levels = join(root, 'csszyx.levels.mjs');
            writeFileSync(levels, "export default { 'dead-class': 'off' };\n");
            const state = join(root, '.csszyx/diagnostic-policy.json');
            vi.spyOn(console, 'warn').mockImplementation(() => {});
            const events: string[] = [];
            const session = await startNextWatch(
                { root, cwd: root, parserMode: 'wasm', debounceMs: 10, silent: true },
                { watch: recordingWatch(events), sourceSweepMs: 50 },
            );
            try {
                expect(readFileSync(state, 'utf8')).toContain('"dead-class":"off"');

                writeFileSync(levels, "export default { 'dead-class': 'error' };\n");
                if (touchConfig) writeFileSync(config, `${configText}// edited\n`);
                await waitFor(() => readFileSync(state, 'utf8').includes('"dead-class":"error"'), {
                    describe: () =>
                        describeWatchState(events, [
                            { label: 'policy', path: state, content: true },
                        ]),
                });
            } finally {
                await session.close();
                vi.restoreAllMocks();
            }
        },
        60_000,
    );

    it('reads the config again when a module it imports outside the root changes', async () => {
        const outside = realpathSync.native(tempRoot());
        const root = join(outside, 'app');
        mkdirSync(join(root, 'src'), { recursive: true });
        writeFileSync(join(root, 'package.json'), '{"name":"app","private":true}\n');
        linkTailwind(root);
        writeFileSync(join(root, 'globals.css'), '@import "tailwindcss";\n');
        writeFileSync(join(root, 'src/App.tsx'), 'export const App = () => <div sz={{ p: 4 }} />;');
        writeFileSync(
            join(root, 'csszyx.config.mjs'),
            "import rules from '../shared-levels.mjs';\nexport default { diagnostics: { rules } };\n",
        );
        const levels = join(outside, 'shared-levels.mjs');
        writeFileSync(levels, "export default { 'dead-class': 'off' };\n");
        const state = join(root, '.csszyx/diagnostic-policy.json');
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        const session = await startNextWatch(
            { root, cwd: root, parserMode: 'wasm', debounceMs: 10, silent: true },
            { watch: recordingWatch([]), sourceSweepMs: 50 },
        );
        try {
            expect(readFileSync(state, 'utf8')).toContain('"dead-class":"off"');
            writeFileSync(levels, "export default { 'dead-class': 'warn' };\n");
            await waitFor(() => readFileSync(state, 'utf8').includes('"dead-class":"warn"'));
        } finally {
            await session.close();
            vi.restoreAllMocks();
        }
    }, 60_000);

    it('reaps the shard of a deleted module the config imports when it holds styles too', async () => {
        // One delete is two things here: an input of the levels gone and a
        // source of classes gone. Reading the levels again must not stand in
        // for reaping the source's shard.
        const root = realpathSync.native(tempRoot());
        linkTailwind(root);
        writeFileSync(join(root, 'globals.css'), '@import "tailwindcss";\n');
        writeFileSync(join(root, 'src/App.tsx'), 'export const App = () => <div sz={{ m: 2 }} />;');
        const shared = join(root, 'src/shared.jsx');
        writeFileSync(
            shared,
            "export const levels = { 'dead-class': 'off' };\nexport const Card = () => <div sz={{ p: 6 }} />;\n",
        );
        writeFileSync(
            join(root, 'csszyx.config.mjs'),
            "import { levels } from './src/shared.jsx';\nexport default { diagnostics: { rules: levels } };\n",
        );
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        const events: string[] = [];
        const session = await startNextWatch(
            { root, cwd: root, parserMode: 'wasm', debounceMs: 10, silent: true },
            // The sweep would find the source gone on its own; this asks the event.
            { watch: recordingWatch(events), sourceSweepMs: 600_000 },
        );
        try {
            expect(readFileSync(session.safelistOutputPath, 'utf8')).toContain('p-6');
            rmSync(shared);
            await waitFor(() => !readFileSync(session.safelistOutputPath, 'utf8').includes('p-6'), {
                describe: () =>
                    describeWatchState(events, [
                        { label: 'safelist', path: session.safelistOutputPath, content: true },
                    ]),
            });
        } finally {
            await session.close();
            vi.restoreAllMocks();
        }
    }, 60_000);

    it('rewrites the merge registration when a stylesheet drops a theme token', async () => {
        const root = realpathSync.native(tempRoot());
        linkTailwind(root);
        mkdirSync(join(root, 'app'), { recursive: true });
        const stylesheet = join(root, 'app/globals.css');
        const themed =
            '@import "tailwindcss";\n@theme { --color-brand: #00f; --color-accent: #f00; }\n';
        writeFileSync(stylesheet, themed);
        writeFileSync(
            join(root, 'src/App.tsx'),
            "import { szcn } from '@csszyx/runtime';\nexport const App=()=> <div className={szcn('text-brand', 'text-accent')} />;",
        );
        const registration = join(root, '.csszyx/merge-registration.mjs');
        const events: string[] = [];
        const session = await startNextWatch(
            { root, cwd: root, parserMode: 'wasm', debounceMs: 10, silent: true },
            { watch: recordingWatch(events) },
        );
        try {
            // The table travels as an escaped JSON string, so match the bare name.
            expect(readFileSync(registration, 'utf8')).toContain('text-accent');

            // The stylesheet lost `--color-accent`: the class compiles to nothing,
            // so it must leave the table before the next merge reads it.
            writeFileSync(stylesheet, themed.replace(' --color-accent: #f00;', ''));
            await waitFor(() => !readFileSync(registration, 'utf8').includes('text-accent'), {
                describe: () =>
                    describeWatchState(events, [
                        { label: 'registration', path: registration, content: true },
                    ]),
            });
        } finally {
            await session.close();
        }
    }, 60_000);

    it('does nothing for an event that arrives while it closes', async () => {
        // A platform watcher can deliver an event after it was asked to stop;
        // on Windows a stylesheet change did. The session must not act on it:
        // the work outlived `close()`, read a project already deleted, and
        // printed into whatever ran next.
        const root = realpathSync.native(tempRoot());
        linkTailwind(root);
        mkdirSync(join(root, 'app'), { recursive: true });
        const stylesheet = join(root, 'app/globals.css');
        writeFileSync(stylesheet, '@import "tailwindcss";\n');
        writeFileSync(join(root, 'src/App.tsx'), 'export const App=()=> <div sz={{ p: 4 }} />;');
        const late: NextWatchFactory = (paths, options) => {
            const watcher = nextWatchFactoryFor()(paths, options);
            const close = watcher.close.bind(watcher);
            // Delivered as the session closes, while its listeners are still
            // attached: some watchers drop them on close, some deliver after.
            watcher.close = async () => {
                watcher.emit('all', 'change', stylesheet);
                await close();
            };
            return watcher;
        };
        const warnings = captureWarnings();
        const session = await startNextWatch(
            { root, cwd: root, parserMode: 'wasm', debounceMs: 10, silent: true },
            { watch: late },
        );
        await session.close();
        const atClose = warnings.length;
        rmSync(root, { recursive: true, force: true });
        await new Promise(resolve => setTimeout(resolve, 100));

        expect(warnings.slice(atClose)).toEqual([]);
    });

    it('warns and keeps watching when the merge table cannot be written', async () => {
        const root = realpathSync.native(tempRoot());
        linkTailwind(root);
        mkdirSync(join(root, 'app'), { recursive: true });
        writeFileSync(join(root, 'app/globals.css'), '@import "tailwindcss";\n');
        writeFileSync(join(root, 'src/App.tsx'), 'export const App=()=> <div sz={{ p: 4 }} />;');
        // A directory where the file goes: the rename that writes it fails,
        // with EISDIR on POSIX and EPERM on Windows.
        mkdirSync(join(root, '.csszyx/merge-registration.mjs/keep'), { recursive: true });
        const warnings = captureWarnings();
        const session = await startNextWatch(
            { root, cwd: root, parserMode: 'wasm', debounceMs: 10, silent: true },
            { watch: recordingWatch([]) },
        );
        try {
            expect(warnings[0]).toMatch(
                /^\u26a0 \[csszyx\] could not write \.csszyx\/merge-registration\.mjs: (?:EISDIR|EPERM): .*\n {2}note: the safelist is written; until the file can be written, `szcn` under Turbopack and jest removes only exact repeats, and a Turbopack build keeps every key of an sz object rather than merging one a later key covers\.$/,
            );
        } finally {
            await session.close();
        }
    }, 60_000);

    it('reports a stylesheet edit that stops the facts, and keeps watching', async () => {
        const root = realpathSync.native(tempRoot());
        linkTailwind(root);
        mkdirSync(join(root, 'app'), { recursive: true });
        writeFileSync(join(root, 'app/globals.css'), '@import "tailwindcss";\n');
        writeFileSync(join(root, 'src/App.tsx'), 'export const App=()=> <div sz={{ p: 4 }} />;');
        const warnings = captureWarnings();

        const events: string[] = [];
        const session = await startNextWatch(
            { root, cwd: root, parserMode: 'wasm', debounceMs: 10, silent: true },
            { watch: recordingWatch(events) },
        );
        try {
            writeFileSync(
                join(root, 'app/globals.css'),
                '@import "tailwindcss";\n@import "./gone.css";\n',
            );
            await waitFor(() => warnings.join('\n').includes('did not compile'), {
                describe: () => describeWatchState(events, []),
            });
            // The build's note says nothing was written; a watch that goes on
            // says what it goes on with instead.
            expect(warnings.join('\n')).not.toContain('nothing was written');
            expect(warnings.at(-1)).toBe(
                '\u26a0 [csszyx] tailwind-stylesheet-broken:\n' +
                    '  A Tailwind stylesheet did not compile, so csszyx cannot read the Tailwind prefix and transforms no module.\n' +
                    '  help: fix the stylesheet; if this build does not load it, list the stylesheets it does load with the `--tailwind-stylesheet` flag.\n' +
                    '  note: each failure, as Tailwind reported it:\n' +
                    `    app/globals.css: ENOENT: no such file or directory, open '${join(root, 'app/gone.css')}'\n` +
                    '  note: `csszyx next watch` keeps watching; the loader stops on this error until the stylesheets agree again.\n' +
                    '  docs: https://csszyx.com/e/tailwind-stylesheet-broken',
            );
        } finally {
            await session.close();
            vi.restoreAllMocks();
        }
    }, 60_000);

    it('replaces the build note of a prefix disagreement with its own, above `docs:`', async () => {
        const root = realpathSync.native(tempRoot());
        linkTailwind(root);
        mkdirSync(join(root, 'app'), { recursive: true });
        writeFileSync(join(root, 'app/globals.css'), '@import "tailwindcss";\n');
        writeFileSync(join(root, 'src/App.tsx'), 'export const App=()=> <div sz={{ p: 4 }} />;');
        const warnings = captureWarnings();

        const events: string[] = [];
        const session = await startNextWatch(
            { root, cwd: root, parserMode: 'wasm', debounceMs: 10, silent: true },
            { watch: recordingWatch(events) },
        );
        try {
            writeFileSync(join(root, 'app/other.css'), '@import "tailwindcss" prefix(tw);\n');
            await waitFor(() => warnings.join('\n').includes('prefix-disagreement'), {
                describe: () => describeWatchState(events, []),
            });
            const warning = warnings.at(-1) as string;
            expect(warning).not.toContain('nothing was written');
            expect(warning.split('\n').slice(-2)).toEqual([
                '  note: `csszyx next watch` keeps watching; the loader stops on this error until the stylesheets agree again.',
                '  docs: https://csszyx.com/e/prefix-disagreement',
            ]);
            expect(warning.match(/ note: /g)).toHaveLength(1);
        } finally {
            await session.close();
            vi.restoreAllMocks();
        }
    }, 60_000);

    it('materializes a new shard and removes it when its source is deleted', async () => {
        const root = tempRoot();
        const initialSource = join(root, 'src/App.tsx');
        const addedSource = join(root, 'app/Card.tsx');
        writeFileSync(initialSource, 'export const App=()=> <div sz={{ p: 4 }} />;');

        const events: string[] = [];
        const session = await startNextWatch(
            {
                root,
                cwd: root,
                parserMode: 'wasm',
                debounceMs: 10,
                silent: true,
            },
            { watch: recordingWatch(events) },
        );
        try {
            expect(readFileSync(session.safelistOutputPath, 'utf8')).toContain('p-4');

            mkdirSync(join(root, 'app'), { recursive: true });
            writeFileSync(addedSource, 'export const Card=()=> <div />;');
            const shardPath = join(root, '.csszyx/cache/safelist-shards/manual.json');
            const state = (): string =>
                describeWatchState(events, [
                    { label: 'safelist', path: session.safelistOutputPath, content: true },
                    { label: 'shard', path: shardPath },
                    { label: 'source', path: addedSource },
                ]);
            writeFileSync(
                shardPath,
                `${JSON.stringify({
                    version: 1,
                    cacheKey: 'manual',
                    sourcePath: addedSource,
                    sourceHash: 'manual-source',
                    classes: ['m-2'],
                    timestamp: Date.now(),
                    pid: process.pid,
                })}\n`,
                'utf8',
            );

            await waitFor(() => readFileSync(session.safelistOutputPath, 'utf8').includes('m-2'), {
                describe: state,
            });

            rmSync(addedSource);
            await waitFor(
                () =>
                    !readFileSync(session.safelistOutputPath, 'utf8').includes('m-2') &&
                    !existsSync(shardPath),
                { describe: state },
            );
        } finally {
            await session.close();
        }
    }, 30_000);

    it('fails startup when no source files match', async () => {
        // Resolved the way the watch resolves a root: macOS hands out a `/var`
        // temp path that is a link, and Windows an 8.3 one (`RUNNER~1`) that
        // only the native resolver expands, and the message names the root
        // the watch settled on.
        const root = realpathSync.native(tempRoot());

        await expect(
            startNextWatch({
                root,
                cwd: root,
                pattern: 'src/**/*.tsx',
                parserMode: 'wasm',
                silent: true,
            }),
        ).rejects.toThrow(
            `No source file under \`${root}\` matches \`src/**/*.tsx\`, so there is nothing to scan for classes.`,
        );
    });

    it('rejects invalid parser mode before starting chokidar', async () => {
        const root = tempRoot();
        writeFileSync(join(root, 'src/App.tsx'), 'export const App=()=> <div />;');

        await expect(
            startNextWatch({
                root,
                cwd: root,
                parserMode: 'swc' as 'rust',
                silent: true,
            }),
        ).rejects.toMatchObject({
            code: 'cli-option-invalid',
            args: { form: 'parser-mode', value: 'swc' },
            message: expect.stringContaining(
                '`--parser-mode swc` is not a parser this command takes, so the command did not run.',
            ),
        });
    });

    it('rejects invalid debounce values before starting chokidar', async () => {
        const root = tempRoot();
        writeFileSync(join(root, 'src/App.tsx'), 'export const App=()=> <div />;');

        await expect(
            startNextWatch({
                root,
                cwd: root,
                parserMode: 'wasm',
                debounceMs: '-1',
                silent: true,
            }),
        ).rejects.toMatchObject({
            code: 'cli-option-invalid',
            args: { form: 'debounce-ms', value: '-1' },
            message: expect.stringContaining(
                '`--debounce-ms -1` is not a whole number of milliseconds from 0 to 60000, so the command did not run.\n' +
                    '  help: pass a whole number from 0 to 60000, such as `--debounce-ms 100`, or leave it out for 50.',
            ),
        });
    });
});

describe('importedStaticSz in csszyx.config under `next watch`', () => {
    it('says when its flag disagrees with the config', async () => {
        const root = realpathSync.native(tempRoot());
        linkTailwind(root);
        mkdirSync(join(root, 'app'), { recursive: true });
        writeFileSync(join(root, 'app/globals.css'), '@import "tailwindcss";\n');
        writeFileSync(join(root, 'src/App.tsx'), 'export const App = () => <div sz={{ p: 4 }} />;');
        writeFileSync(
            join(root, 'csszyx.config.mjs'),
            'export default { importedStaticSz: false };\n',
        );
        const said = captureWarnings();
        const session = await startNextWatch(
            {
                root,
                cwd: root,
                parserMode: 'wasm',
                debounceMs: 10,
                silent: true,
                importedStaticSz: true,
            },
            { watch: recordingWatch([]) },
        );
        try {
            expect(said.join('\n')).toContain(
                '`importedStaticSz` is `false` in csszyx.config and `true` in `--imported-static-sz`',
            );
        } finally {
            await session.close();
            vi.restoreAllMocks();
        }
    }, 60_000);

    it('says when an edit changes it, and what happens next', async () => {
        const root = realpathSync.native(tempRoot());
        linkTailwind(root);
        mkdirSync(join(root, 'app'), { recursive: true });
        writeFileSync(join(root, 'app/globals.css'), '@import "tailwindcss";\n');
        writeFileSync(join(root, 'src/App.tsx'), 'export const App = () => <div sz={{ p: 4 }} />;');
        const config = join(root, 'csszyx.config.mjs');
        writeFileSync(config, 'export default { importedStaticSz: false };\n');
        const said = captureWarnings();
        const events: string[] = [];
        const session = await startNextWatch(
            { root, cwd: root, parserMode: 'wasm', debounceMs: 10, silent: true },
            { watch: recordingWatch(events) },
        );
        const notices = (): number =>
            said.filter(line => line.includes('`importedStaticSz` is now')).length;
        try {
            expect(notices()).toBe(0);
            writeFileSync(
                config,
                "export default { importedStaticSz: false, diagnostics: { preset: 'atomic' } };\n",
            );
            const state = join(root, '.csszyx/diagnostic-policy.json');
            await waitFor(() => readFileSync(state, 'utf8').includes('"preset":"atomic"'), {
                describe: () => said.join('\n'),
            });
            // An edit that leaves the value as it was says nothing.
            expect(notices()).toBe(0);

            writeFileSync(config, 'export default { importedStaticSz: true };\n');
            await waitFor(() => notices() === 1, { describe: () => said.join('\n') });
            expect(said.join('\n')).toContain(
                '`importedStaticSz` is now `true` in csszyx.config; the Turbopack loader compiles imported sz objects from its next run, and the safelist follows.',
            );

            writeFileSync(config, 'export default { importedStaticSz: false };\n');
            await waitFor(() => notices() === 2, { describe: () => said.join('\n') });
            expect(said.join('\n')).toContain(
                'note: the classes they safelisted stay, as unused rules, until `csszyx next watch` restarts.',
            );
        } finally {
            await session.close();
            vi.restoreAllMocks();
        }
    }, 60_000);
});
