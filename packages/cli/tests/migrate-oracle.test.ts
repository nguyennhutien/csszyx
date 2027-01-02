/**
 * `csszyx migrate` asking the project's own Tailwind where a migrate table
 * would decide (PROJECT-RULES §4, ADR 0012).
 *
 * A few refusals — a sign on `auto`, a fraction on a key without one, a sign
 * on a fraction, a modifier on a value that is not a colour — were read off a
 * table baked from the Tailwind this repository pins. The project's Tailwind
 * is the one whose verdict counts: a class it serves migrates (when an sz
 * value lowers back to it), a class it does not serve stays in `className`,
 * and only a project with no Tailwind v4 to ask falls back to the table.
 *
 * Each fixture carries its own `node_modules/tailwindcss` (see
 * `helpers/tailwind-project.ts`), so the command resolves what a real
 * project resolves.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { migrate } from '../src/commands/migrate.js';
import { removeTailwindProjects, tailwindProject } from './helpers/tailwind-project.js';

/** How the second pass — a file migrated again with the answers — fails. */
const control = vi.hoisted(() => ({
    secondPass: null as 'error' | 'unavailable' | null,
    seen: new Set<string>(),
}));

vi.mock('@csszyx/compiler/migrate', async importOriginal => {
    const actual = await importOriginal<typeof import('@csszyx/compiler/migrate')>();
    /**
     * Throw as asked when a source comes back a second time, and only then.
     *
     * @param sources - The sources of the call.
     */
    const failOnSecondPass = (sources: readonly string[]): void => {
        const again = sources.some(source => control.seen.has(source));
        for (const source of sources) control.seen.add(source);
        if (!again || control.secondPass === null) return;
        if (control.secondPass === 'unavailable') {
            throw new actual.RustMigrateUnavailableError({
                form: 'not-installed',
                packageName: '@csszyx/core-went-away',
            });
        }
        throw new Error('the engine refused the second pass');
    };
    return {
        ...actual,
        migrateRustBatch: (...args: Parameters<typeof actual.migrateRustBatch>) => {
            failOnSecondPass(args[0].map(file => file.source));
            return actual.migrateRustBatch(...args);
        },
        migrateRustHtml: (...args: Parameters<typeof actual.migrateRustHtml>) => {
            failOnSecondPass([args[0]]);
            return actual.migrateRustHtml(...args);
        },
    };
});

afterEach(() => {
    control.secondPass = null;
    control.seen.clear();
    removeTailwindProjects();
    vi.restoreAllMocks();
    process.exitCode = undefined;
});

/**
 * Migrate a project and read one file back.
 *
 * @param cwd - Project root.
 * @param file - Project-relative path to read.
 * @returns The file after the run.
 */
async function migrated(cwd: string, file: string): Promise<string> {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await migrate({ cwd, injectTodos: false });
    return readFileSync(path.join(cwd, file), 'utf8');
}

/** A stylesheet that serves a class the table refuses. */
const SERVES_NEGATIVE_AUTO = '@import "tailwindcss";\n@utility -z-auto { z-index: auto; }\n';

describe('csszyx migrate — the project answers where a table would', () => {
    it('migrates a class the project serves and the table refused', async () => {
        const cwd = tailwindProject({
            'src/app.css': SERVES_NEGATIVE_AUTO,
            'src/App.tsx': 'export const App = () => <div className="-z-auto p-4" />;\n',
        });

        const after = await migrated(cwd, 'src/App.tsx');

        expect(after).toContain("z: '-auto'");
        expect(after).not.toContain('className');
    });

    it('keeps a class the project does not serve, whatever the table says', async () => {
        const cwd = tailwindProject({
            'src/app.css': '@import "tailwindcss";\n',
            'src/App.tsx': 'export const App = () => <div className="-m-1/2 -z-auto p-4" />;\n',
        });

        const after = await migrated(cwd, 'src/App.tsx');

        expect(after).toContain('className="-m-1/2 -z-auto"');
        expect(after).toContain('p: 4');
    });

    // A stylesheet's own class that starts like a utility (`.tab-label`) read
    // as a value of that utility's key. Two on one element left one: the other
    // went from the file without a word.
    it("keeps the project's own class names that start like a utility", async () => {
        const cwd = tailwindProject({
            'src/app.css':
                '@import "tailwindcss";\n.tab-label { color: red; }\n.col-text { color: red; }\n',
            'src/App.tsx':
                'export const App = () => <div className="tab-label tab-label--on col-text p-4 items-center" />;\n',
        });

        const after = await migrated(cwd, 'src/App.tsx');

        expect(after).toContain('className="tab-label tab-label--on col-text"');
        expect(after).toMatch(/sz=\{\{ p: 4, items: 'center' \}\}/);
    });

    it('migrates a name the project adds to a utility', async () => {
        const cwd = tailwindProject({
            'src/app.css':
                '@import "tailwindcss";\n@theme { --radius-card: 1rem; --color-brand: red; }\n',
            'src/App.tsx':
                'export const App = () => <div className="rounded-card bg-brand/50 p-4" />;\n',
        });

        const after = await migrated(cwd, 'src/App.tsx');

        expect(after).not.toContain('className');
        expect(after).toContain("rounded: 'card'");
        expect(after).toContain("bg: { color: 'brand', op: 50 }");
    });

    // `migrate ../ui` from the app: the package holds components and no
    // stylesheet, and the app's Tailwind is the one that serves its classes.
    it.each(['ui', 'web/src/pages'])(
        "asks the project's Tailwind about the folder %s, which holds no stylesheet",
        async folder => {
            const root = tailwindProject({
                'web/src/app.css': '@import "tailwindcss" prefix(tw);\n',
                [`${folder}/App.tsx`]:
                    'export const App = () => <div className="tw:tab-label tw:items-center" />;\n',
            });
            vi.spyOn(console, 'log').mockImplementation(() => {});
            vi.spyOn(console, 'warn').mockImplementation(() => {});

            await migrate({
                cwd: path.join(root, folder),
                // As the command passes it: from the folder the shell is in.
                projectDir: path.relative(process.cwd(), path.join(root, 'web')),
                injectTodos: false,
            });

            const after = readFileSync(path.join(root, folder, 'App.tsx'), 'utf8');
            expect(after).toContain('className="tw:tab-label"');
            expect(after).toContain("items: 'center'");
        },
    );

    it("asks the project's Tailwind when `--cwd` is a relative path", async () => {
        const root = tailwindProject({
            'src/app.css': '@import "tailwindcss";\n',
            'src/App.tsx': 'export const App = () => <div className="tab-label p-4" />;\n',
        });

        const after = await migrated(path.relative(process.cwd(), root), 'src/App.tsx');

        expect(after).toContain('className="tab-label"');
    });

    it("asks a folder's own stylesheet before the project's", async () => {
        const root = tailwindProject({
            'web/src/app.css': '@import "tailwindcss";\n',
            'ui/app.css': '@import "tailwindcss";\n@theme { --radius-card: 1rem; }\n',
            'ui/App.tsx': 'export const App = () => <div className="rounded-card" />;\n',
        });
        vi.spyOn(console, 'log').mockImplementation(() => {});
        vi.spyOn(console, 'warn').mockImplementation(() => {});

        await migrate({
            cwd: path.join(root, 'ui'),
            projectDir: path.join(root, 'web'),
            injectTodos: false,
        });

        expect(readFileSync(path.join(root, 'ui/App.tsx'), 'utf8')).toContain("rounded: 'card'");
    });

    // Run inside a package of components, whose app holds the Tailwind entry:
    // two names of the package's own read as two values of one key, and the
    // later one took the earlier one's place.
    it("asks Tailwind's defaults and the folder's own `@theme` when nothing there imports Tailwind", async () => {
        const cwd = tailwindProject({
            'src/styles/theme.css': '@theme { --color-brand: red; }\n',
            'src/Tab.tsx':
                "export const Tab = ({ on }) => <div className={clsx('tab-item', on && 'tab-item--on')}><b className=\"col-text bg-brand items-center\" /></div>;\n",
        });
        const log = vi.spyOn(console, 'log').mockImplementation(() => {});
        vi.spyOn(console, 'warn').mockImplementation(() => {});

        await migrate({ cwd, injectTodos: false });

        const after = readFileSync(path.join(cwd, 'src/Tab.tsx'), 'utf8');
        expect(after).toContain("className={clsx('tab-item', on && 'tab-item--on')}");
        expect(after).toContain("className=\"col-text\" sz={{ bg: 'brand', items: 'center' }}");
        expect(log.mock.calls.join('\n')).toMatch(
            /No stylesheet in this folder imports Tailwind.*run `csszyx migrate <dir>` from the app/,
        );
    });

    it('says nothing of the defaults when they serve every class', async () => {
        const cwd = tailwindProject({
            'src/App.tsx': 'export const App = () => <div className="items-center" />;\n',
        });
        const log = vi.spyOn(console, 'log').mockImplementation(() => {});
        vi.spyOn(console, 'warn').mockImplementation(() => {});

        await migrate({ cwd, injectTodos: false });

        expect(readFileSync(path.join(cwd, 'src/App.tsx'), 'utf8')).toContain(
            "sz={{ items: 'center' }}",
        );
        expect(log.mock.calls.join('\n')).not.toContain('No stylesheet in this folder');
    });

    it('falls back to the table when there is no Tailwind v4 to ask', async () => {
        const cwd = tailwindProject(
            {
                'src/app.css': SERVES_NEGATIVE_AUTO,
                'src/App.tsx': 'export const App = () => <div className="-z-auto p-4" />;\n',
            },
            { tailwind: false },
        );

        const after = await migrated(cwd, 'src/App.tsx');

        expect(after).toContain('className="-z-auto"');
    });

    it('asks every stylesheet, and a class one of them serves is served', async () => {
        const cwd = tailwindProject({
            'src/app.css': '@import "tailwindcss";\n',
            'src/landing.css': SERVES_NEGATIVE_AUTO,
            'src/App.tsx': 'export const App = () => <div className="-z-auto p-4" />;\n',
        });

        const after = await migrated(cwd, 'src/App.tsx');

        expect(after).toContain("z: '-auto'");
    });

    it('asks with the prefix the stylesheet sets', async () => {
        // Under `prefix(tw)` the bare `w-1/2` is not a class at all; the
        // project serves `tw:w-1/2`, which is the class that was written.
        const cwd = tailwindProject({
            'src/app.css': '@import "tailwindcss" prefix(tw);\n',
            'src/App.tsx': 'export const App = () => <div className="tw:w-1/2" />;\n',
        });

        const after = await migrated(cwd, 'src/App.tsx');

        // The prefix is read off the class, not taken for a variant: the
        // object is `{ w: '1/2' }`, which lowers back to `tw:w-1/2`.
        expect(after).toContain("sz={{ w: '1/2' }}");
    });

    it('reads the prefix off every class, and keeps a class it is missing from', async () => {
        const cwd = tailwindProject({
            'src/app.css': '@import "tailwindcss" prefix(tw);\n',
            'src/App.tsx':
                'export const App = () => <div className="tw:p-4 tw:hover:flex tw:-m-1 p-2" />;\n',
        });

        const after = await migrated(cwd, 'src/App.tsx');

        expect(after.replaceAll(/\s+/g, ' ')).toContain(
            "sz={{ p: 4, hover: { display: 'flex' }, m: -1, }}",
        );
        expect(after).toContain('className="p-2"');
    });

    it('says so when the stylesheets set different prefixes, and reads none', async () => {
        const cwd = tailwindProject({
            'src/app.css': '@import "tailwindcss" prefix(tw);\n',
            'admin/admin.css': '@import "tailwindcss";\n',
            'src/App.tsx': 'export const App = () => <div className="p-4" />;\n',
        });
        const log = vi.spyOn(console, 'log').mockImplementation(() => {});
        vi.spyOn(console, 'warn').mockImplementation(() => {});

        await migrate({ cwd, injectTodos: false });

        expect(log.mock.calls.join('\n')).toMatch(
            /Reading classes without a Tailwind prefix: the Tailwind stylesheets set different prefixes: .*`src\/app\.css` with `prefix\(tw\)`/,
        );
        expect(readFileSync(path.join(cwd, 'src/App.tsx'), 'utf8')).toContain('sz={{ p: 4 }}');
    });

    it('reads a prefixed class in markup too', async () => {
        const cwd = tailwindProject({
            'src/app.css': '@import "tailwindcss" prefix(tw);\n',
            'index.html': '<html><body><div class="tw:p-4"></div></body></html>\n',
        });

        const after = await migrated(cwd, 'index.html');

        expect(after).not.toContain('class=');
        expect(after).toMatch(/sz="\{? ?p: 4 ?\}?"/);
    });

    it('answers for markup too', async () => {
        const cwd = tailwindProject({
            'src/app.css': SERVES_NEGATIVE_AUTO,
            'index.html': '<html><body><div class="-z-auto p-4"></div></body></html>\n',
        });

        const after = await migrated(cwd, 'index.html');

        expect(after).toContain("z: '-auto'");
        expect(after).not.toContain('class=');
    });

    it('migrates again only the files an answer changes', async () => {
        const cwd = tailwindProject({
            'src/app.css': SERVES_NEGATIVE_AUTO,
            'src/Changed.tsx': 'export const A = () => <div className="-z-auto p-4" />;\n',
            'src/Plain.tsx': 'export const B = () => <div className="p-4" />;\n',
            'src/Agreed.tsx': 'export const C = () => <div className="-m-1/2 p-4" />;\n',
        });

        await migrated(cwd, 'src/Changed.tsx');
        const read = (file: string): string => readFileSync(path.join(cwd, file), 'utf8');

        expect(read('src/Changed.tsx')).toContain("z: '-auto'");
        expect(read('src/Plain.tsx')).toContain('sz={{ p: 4 }}');
        expect(read('src/Agreed.tsx')).toContain('className="-m-1/2"');
    });

    it("keeps the tables' answer when the engine refuses the second pass", async () => {
        control.secondPass = 'error';
        const jsx = tailwindProject({
            'src/app.css': SERVES_NEGATIVE_AUTO,
            'src/App.tsx': 'export const App = () => <div className="-z-auto p-4" />;\n',
        });
        const html = tailwindProject({
            'src/app.css': SERVES_NEGATIVE_AUTO,
            'index.html': '<html><body><div class="-z-auto p-4"></div></body></html>\n',
        });

        expect(await migrated(jsx, 'src/App.tsx')).toContain('className="-z-auto"');
        expect(await migrated(html, 'index.html')).toContain('class="-z-auto"');
        expect(process.exitCode).toBeUndefined();
    });

    it('stops as it would on the first pass when the engine goes away', async () => {
        control.secondPass = 'unavailable';
        const cwd = tailwindProject({
            'src/app.css': SERVES_NEGATIVE_AUTO,
            'src/App.tsx': 'export const App = () => <div className="-z-auto p-4" />;\n',
        });
        const log = vi.spyOn(console, 'log').mockImplementation(() => {});
        vi.spyOn(console, 'warn').mockImplementation(() => {});

        await migrate({ cwd, injectTodos: false });

        expect(process.exitCode).toBe(1);
        expect(log.mock.calls.join('\n')).toContain(
            '`@csszyx/core-went-away` is not installed, so migrate cannot run.',
        );
    });
});

describe('csszyx migrate — an `_` in an arbitrary value, as the project reads it', () => {
    const CLASSES = "bg-[url(/a_b.png)] grid-cols-[1fr_2fr] content-['a\\_b']";

    it('keeps the `_` the project keeps and writes a space for the one it reads as one', async () => {
        const cwd = tailwindProject({
            'src/app.css': '@import "tailwindcss";\n',
            'src/A.tsx': `export const A = () => <div className="${CLASSES}" />;\n`,
        });
        const out = await migrated(cwd, 'src/A.tsx');
        expect(out).toContain(`'url(/a_b.png)'`);
        expect(out).toContain(`'1fr 2fr'`);
        // An escaped underscore stays one, written as source writes it.
        expect(out).toContain(String.raw`a\\_b`);
        expect(out).not.toContain('className');
    });

    it('reads the HTML attribute the same way', async () => {
        const cwd = tailwindProject({
            'src/app.css': '@import "tailwindcss";\n',
            'index.html': `<html><head></head><body><div class="${CLASSES}"></div></body></html>\n`,
        });
        const out = await migrated(cwd, 'index.html');
        expect(out).toContain('url(/a_b.png)');
        expect(out).toContain('1fr 2fr');
    });

    it("reads it with Tailwind's defaults when no stylesheet imports Tailwind", async () => {
        const cwd = tailwindProject({
            'src/A.tsx': 'export const A = () => <div className="bg-[url(/a_b.png)]" />;\n',
        });
        expect(await migrated(cwd, 'src/A.tsx')).toContain(`'url(/a_b.png)'`);
    });

    it('writes each `_` as a space when there is no Tailwind to ask', async () => {
        const cwd = tailwindProject(
            { 'src/A.tsx': 'export const A = () => <div className="bg-[url(/a_b.png)]" />;\n' },
            { tailwind: false },
        );
        expect(await migrated(cwd, 'src/A.tsx')).toContain(`'url(/a b.png)'`);
    });
});
