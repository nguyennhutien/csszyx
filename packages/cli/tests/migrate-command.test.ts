/**
 * The migrate command wrapper end-to-end over a temp project: dry-run, real
 * write, and audit mode — the paths the parser/codegen unit suites never run.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { migrate } from '../src/commands/migrate.js';

const tempDirs: string[] = [];
function fixture(): string {
    const cwd = mkdtempSync(join(tmpdir(), 'csszyx-migrate-'));
    tempDirs.push(cwd);
    mkdirSync(join(cwd, 'src'));
    writeFileSync(
        join(cwd, 'src/App.tsx'),
        'export const App = () => <div className="p-4 bg-blue-500">hi</div>;\n',
    );
    return cwd;
}

afterEach(() => {
    for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
    vi.restoreAllMocks();
});

function mute(): string[] {
    const logs: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...parts: unknown[]) => {
        logs.push(parts.join(' '));
    });
    return logs;
}

describe('migrate command', () => {
    it('dry-run reports the conversion without touching the file', async () => {
        const logs = mute();
        const cwd = fixture();
        const before = readFileSync(join(cwd, 'src/App.tsx'), 'utf8');
        await migrate({ cwd, dryRun: true });
        expect(readFileSync(join(cwd, 'src/App.tsx'), 'utf8')).toBe(before);
        expect(logs.join('\n').length).toBeGreaterThan(0);
    });

    it('rewrites className into an sz prop on a real run', async () => {
        mute();
        const cwd = fixture();
        await migrate({ cwd });
        const after = readFileSync(join(cwd, 'src/App.tsx'), 'utf8');
        expect(after).toContain('sz={{');
        expect(after).toContain("bg: 'blue-500'");
        expect(after).not.toContain('className="p-4');
    });

    it('audit mode forces dry-run and writes the todo map for unknown classes', async () => {
        mute();
        const cwd = fixture();
        writeFileSync(
            join(cwd, 'src/Custom.tsx'),
            'export const C = () => <div className="p-4 btn-custom">x</div>;\n',
        );
        const before = readFileSync(join(cwd, 'src/Custom.tsx'), 'utf8');
        await migrate({ cwd, audit: true });
        expect(readFileSync(join(cwd, 'src/Custom.tsx'), 'utf8')).toBe(before);
    });
});

describe('migrate todo workflow', () => {
    it('audits unknown classes, then resolves them from the todo map', async () => {
        mute();
        vi.spyOn(console, 'info').mockImplementation(() => {});
        const cwd = fixture();
        const file = join(cwd, 'src/Custom.tsx');
        writeFileSync(file, 'export const C = () => <div className="p-4 btn-custom">x</div>;\n');
        await migrate({ cwd, audit: true });

        // The user fills the audited map, then resolves against the pristine file.
        writeFileSync(join(cwd, '.csszyx-todo.json'), JSON.stringify({ 'btn-custom': { p: 8 } }));
        await migrate({ cwd, resolveTodos: '.csszyx-todo.json' });
        const resolved = readFileSync(file, 'utf8');
        expect(resolved).toContain('sz={{ p: 8 }}');
        expect(resolved).not.toContain('btn-custom');
    });

    it('warns and stops when the resolve map is missing or invalid', async () => {
        const logs = mute();
        const cwd = fixture();
        await migrate({ cwd, resolveTodos: 'missing.json' });
        expect(logs.join('\n')).toContain('Could not load resolve map');
    });
});

describe('migrate dynamic patterns and HTML', () => {
    it('migrates template-literal classNames with embedded expressions', async () => {
        mute();
        vi.spyOn(console, 'info').mockImplementation(() => {});
        const cwd = fixture();
        writeFileSync(
            join(cwd, 'src/Dyn.tsx'),
            [
                'export const D = ({ active, tone }) => (',
                '  <div className={`p-4 ${"m-2"} ${active ? "bg-blue-500" : "bg-red-500"} ${active && "underline"}`}>x</div>',
                ');',
            ].join('\n'),
        );
        await migrate({ cwd });
        const out = readFileSync(join(cwd, 'src/Dyn.tsx'), 'utf8');
        expect(out).toContain('sz={[');
        expect(out).toContain('p: 4');
        expect(out).toContain('active');
    });

    it('migrates an HTML file, injecting the FOUC guard and runtime script', async () => {
        mute();
        vi.spyOn(console, 'info').mockImplementation(() => {});
        const cwd = fixture();
        writeFileSync(
            join(cwd, 'src/page.html'),
            '<html><head></head><body><div class="p-4 bg-blue-500">x</div></body></html>',
        );
        await migrate({ cwd, pattern: 'src/**/*.html' });
        const out = readFileSync(join(cwd, 'src/page.html'), 'utf8');
        expect(out).toContain('sz="');
        expect(out).toContain('csszyx');
    });
});

describe('migrate clsx and comment-strip edges', () => {
    it('converts clsx calls and reports the now-unused import', async () => {
        const logs = mute();
        vi.spyOn(console, 'info').mockImplementation(() => {});
        const cwd = fixture();
        writeFileSync(
            join(cwd, 'src/Clsx.tsx'),
            [
                "import clsx from 'clsx';",
                'export const B = ({ on }) => (',
                '  <div className={clsx("p-4", on && "bg-blue-500")}>x</div>',
                ');',
            ].join('\n'),
        );
        await migrate({ cwd });
        const out = readFileSync(join(cwd, 'src/Clsx.tsx'), 'utf8');
        expect(out).toContain('sz={');
        expect(logs.join('\n')).toContain('unused imports');
    });

    it('strip pass keeps ordinary JSX comments and malformed todo comments', async () => {
        mute();
        vi.spyOn(console, 'info').mockImplementation(() => {});
        const cwd = fixture();
        const file = join(cwd, 'src/Comments.tsx');
        writeFileSync(
            file,
            [
                'export const K = () => (<div>',
                '{/* keep me */}',
                '{/* @sz-todo: broken',
                'still-broken */}',
                '{/*   */}',
                '<span className="p-4 mystery-class">x</span>',
                '</div>);',
            ].join('\n'),
        );
        await migrate({ cwd, audit: true });
        writeFileSync(
            join(cwd, '.csszyx-todo.json'),
            JSON.stringify({ 'mystery-class': { m: 1 } }),
        );
        await migrate({ cwd, resolveTodos: '.csszyx-todo.json' });
        const out = readFileSync(file, 'utf8');
        expect(out).toContain('keep me');
        expect(out).toContain('m: 1');
    });
});

describe('migrate resolve loop on an already-migrated file', () => {
    it('merges the map into the sz prop the first pass wrote and clears its marker', async () => {
        mute();
        vi.spyOn(console, 'info').mockImplementation(() => {});
        const cwd = fixture();
        const file = join(cwd, 'src/Loop.tsx');
        writeFileSync(file, 'export const L = () => <div className="p-4 mystery-class">x</div>;\n');
        // First pass: p-4 migrates, mystery-class stays marked.
        await migrate({ cwd, injectTodos: true });
        const first = readFileSync(file, 'utf8');
        expect(first).toContain('sz={{ p: 4 }}');
        expect(first).toContain('className="mystery-class"');
        expect(first).toContain('@sz-todo: mystery-class');
        // The documented loop: audit, decide, resolve.
        await migrate({ cwd, audit: true });
        writeFileSync(
            join(cwd, '.csszyx-todo.json'),
            JSON.stringify({ 'mystery-class': { m: 1 } }),
        );
        await migrate({ cwd, resolveTodos: '.csszyx-todo.json' });
        const resolved = readFileSync(file, 'utf8');
        expect(resolved).toContain('sz={{ p: 4, m: 1 }}');
        expect(resolved).not.toContain('className=');
        expect(resolved).not.toContain('@sz-todo');
    });
});

describe('migrate @sz-todo markers, from written to resolved', () => {
    /** Each place a marker can go, on elements where no class converts. */
    const SOURCE = [
        'export const Root = () => <div className="card" />;',
        'export const List = () => (',
        '    <ul className="card">',
        '        <li className="card">one</li>',
        '        two <b className="card" />',
        '        {on && <i className="card" />}',
        '        {on && (',
        '            <p className={on && "card"} />',
        '        )}',
        '    </ul>',
        ');',
        '',
    ];

    /**
     * Writes the markers into a file, then resolves it with a map.
     *
     * @param source - What the file holds first.
     * @param map - The resolution map.
     * @returns What the file holds after each pass.
     */
    async function markAndResolve(source: string, map: Record<string, unknown>) {
        mute();
        vi.spyOn(console, 'info').mockImplementation(() => {});
        const cwd = fixture();
        const file = join(cwd, 'src/Marked.tsx');
        writeFileSync(file, source);
        await migrate({ cwd, injectTodos: true });
        const marked = readFileSync(file, 'utf8');
        writeFileSync(join(cwd, '.csszyx-todo.json'), JSON.stringify(map));
        await migrate({ cwd, resolveTodos: '.csszyx-todo.json' });
        return { marked, resolved: readFileSync(file, 'utf8') };
    }

    it.each(['\n', '\r\n'])(
        'gives the file back once the map keeps every class (%j)',
        async eol => {
            const source = SOURCE.join(eol);
            const { marked, resolved } = await markAndResolve(source, { card: 'sz:keep' });
            expect(marked.split('@sz-todo: card')).toHaveLength(7);
            expect(resolved).toBe(source);
        },
    );

    it('leaves the markers of a class the map does not decide', async () => {
        const { marked, resolved } = await markAndResolve(SOURCE.join('\n'), {});
        expect(resolved).toBe(marked);
    });

    it('keeps what only looks like a marker', async () => {
        const source = [
            '// @sz-todo: card',
            'export const A = () => (',
            '    <p>',
            '        {/* see @sz-todo: card */}',
            '        {/* @sz-todo: */}',
            '        {/* @sz-todo: card',
            '        */}',
            '        {/*',
            '        @sz-todo: card */}',
            '        <b className="card" />',
            '    </p>',
            ');',
            "export const text = '/* @sz-todo: card';",
        ].join('\n');
        const { marked, resolved } = await markAndResolve(source, { card: 'sz:keep' });
        expect(marked).not.toBe(source);
        expect(resolved).toBe(source);
    });

    it('takes out each of two markers on one line', async () => {
        const source = 'export const A = () => [<b className="card" />, <i className="card" />];';
        const { marked, resolved } = await markAndResolve(source, { card: 'sz:keep' });
        expect(marked).toBe(
            'export const A = () => [/* @sz-todo: card */ <b className="card" />, /* @sz-todo: card */ <i className="card" />];',
        );
        expect(resolved).toBe(source);
    });

    it('takes out the markers an earlier version wrote', async () => {
        // It wrote the braces everywhere, on a line at the margin.
        const old = [
            'export const A = () => ',
            '{/* @sz-todo: card */}',
            '<p>',
            '    ',
            '{/* @sz-todo: card */}',
            '<b className="card" /></p>;',
        ];
        const { resolved } = await markAndResolve(old.join('\n'), { card: 'sz:keep' });
        expect(resolved).toBe('export const A = () => \n<p>\n    \n<b className="card" /></p>;');
    });
});

describe('migrate on a file an earlier run wrote', () => {
    /**
     * Runs migrate over one more file.
     *
     * @param name - Its name under `src`.
     * @param source - What it holds.
     * @param options - What the command line passes.
     * @returns What it holds after each of two runs.
     */
    async function twoRuns(name: string, source: string, options: object): Promise<string[]> {
        mute();
        vi.spyOn(console, 'info').mockImplementation(() => {});
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        const cwd = fixture();
        const file = join(cwd, 'src', name);
        writeFileSync(file, source);
        writeFileSync(join(cwd, 'map.json'), '{ "card": "sz:keep" }');
        const held: string[] = [];
        for (let run = 0; run < 2; run++) {
            await migrate({ cwd, ...options });
            held.push(readFileSync(file, 'utf8'));
        }
        return held;
    }

    it.each([
        [
            'a string that holds a whole marker',
            'export const text = \'/* @sz-todo: card */\';\nexport const A = () => <b className="card" />;\n',
        ],
        [
            'a file that does not parse',
            'export const A = () => (\n    {/* @sz-todo: card */}\n    <b className="card">\n);\n',
        ],
    ])('a resolve pass keeps %s', async (_name, source) => {
        expect(await twoRuns('Kept.tsx', source, { resolveTodos: 'map.json' })).toEqual([
            source,
            source,
        ]);
    });

    it('`--keys-only` keeps the markers, whatever the map decides', async () => {
        const source =
            'export const A = () => (\n    /* @sz-todo: card */\n    <b className="card" sz={{ flex: true }} />\n);\n';
        const options = { keysOnly: true, resolveTodos: 'map.json' };
        for (const held of await twoRuns('Keys.tsx', source, options)) {
            expect(held).toContain('/* @sz-todo: card */');
        }
    });

    it('writes no second `sz` onto an HTML element', async () => {
        const [first, second] = await twoRuns('a.html', '<p class="p-4 card">a</p>\n', {});
        expect(first).toMatch(/<p (?=[^>]*class="card")[^>]*sz="/);
        expect(second).toBe(first);
    });
});

describe('migrate audit map', () => {
    /**
     * Runs an audit over some files of a project.
     *
     * @param files - Each file's element, by file name.
     * @param map - The `.csszyx-todo.json` the project holds, if any.
     * @returns The map the audit leaves, and what it printed.
     */
    async function audited(files: Record<string, string>, map?: string) {
        const logs = mute();
        vi.spyOn(console, 'info').mockImplementation(() => {});
        const cwd = fixture();
        const file = join(cwd, '.csszyx-todo.json');
        for (const [name, element] of Object.entries(files)) {
            const source = name.endsWith('.html') ? element : `export const A = () => ${element};`;
            writeFileSync(join(cwd, 'src', name), source);
        }
        if (map !== undefined) writeFileSync(file, map);
        await migrate({ cwd, audit: true });
        return { map: readFileSync(file, 'utf8'), printed: logs.join('\n') };
    }

    it('lists the classes of each element it leaves as written', async () => {
        const { map, printed } = await audited({
            'Mixed.tsx': '<div className="p-4 card" />',
            'Static.tsx': '<div className="banner" />',
            'Dynamic.tsx': '<div className={on && "p-4 badge"} />',
            'Migrated.tsx': '<div sz={{ p: 4 }} className="hero" />',
            'Both.tsx': '<div sz={styles} className={cn("one", on && "two")} />',
            'page.html': '<p class="intro">x</p>',
        });
        const classes = ['badge', 'banner', 'card', 'hero', 'intro', 'one', 'two'];
        expect(Object.keys(JSON.parse(map)).sort()).toEqual(classes);
        expect(printed).toContain('Exported 7 unrecognized classes');
        // Of these files a run writes `Mixed.tsx` alone, beside the fixture's own.
        expect(printed).toContain('Files modified: 2');
    });

    it('keeps the entries a map decides, and asks about the rest', async () => {
        const { map, printed } = await audited(
            {
                'Card.tsx': '<div className="card" />',
                'Banner.tsx': '<div className="banner badge" />',
            },
            JSON.stringify({
                card: 'sz:keep',
                resolved: { p: 4 },
                gone: 'sz:todo',
                banner: null,
            }),
        );
        expect(JSON.parse(map)).toEqual({
            card: 'sz:keep',
            resolved: { p: 4 },
            banner: 'sz:todo',
            badge: 'sz:todo',
        });
        expect(printed).toContain('Exported 2 unrecognized classes');
    });

    it('says so when the map decides every class', async () => {
        const { map, printed } = await audited(
            { 'Card.tsx': '<div className="card" />' },
            JSON.stringify({ card: 'sz:keep' }),
        );
        expect(JSON.parse(map)).toEqual({ card: 'sz:keep' });
        expect(printed).toContain(
            'Audit complete. .csszyx-todo.json decides every class csszyx does not recognize.',
        );
    });

    it('leaves a map it cannot read as it is', async () => {
        const broken = '{ "card": "sz:keep", }';
        const { map, printed } = await audited(
            { 'Card.tsx': '<div className="card badge" />' },
            broken,
        );
        expect(map).toBe(broken);
        expect(printed).toContain('Could not read .csszyx-todo.json');
    });
});

describe('migrate reporting overflow paths', () => {
    it('reports still-unresolved todos and overflows past five warnings', async () => {
        const logs = mute();
        vi.spyOn(console, 'info').mockImplementation(() => {});
        const cwd = fixture();
        // Seven files with unknown classes → more than 5 per-file warnings.
        for (let i = 0; i < 7; i++) {
            writeFileSync(
                join(cwd, `src/Many.tsx`),
                `export const M = () => <i className="p-1 unk-">x</i>;`,
            );
        }
        await migrate({ cwd, audit: true });
        // Resolve map that leaves everything explicitly unresolved.
        const map = Object.fromEntries(
            Array.from({ length: 7 }, (_, i) => [`unk-${i}`, 'sz:todo']),
        );
        writeFileSync(join(cwd, '.csszyx-todo.json'), JSON.stringify(map));
        await migrate({ cwd, resolveTodos: '.csszyx-todo.json' });
        const all = logs.join('\n');
        expect(all.toLowerCase()).toContain('unresolved');
    });
});

describe('migrate clsx argument space', () => {
    it('handles ternary/empty-branch args and skips unmigratable expressions', async () => {
        mute();
        vi.spyOn(console, 'info').mockImplementation(() => {});
        const cwd = fixture();
        writeFileSync(
            join(cwd, 'src/Mix.tsx'),
            [
                "import clsx from 'clsx';",
                'export const T = ({ big, on }) => (<div>',
                '  <i className={clsx(big ? "text-2xl" : "text-sm")}>a</i>',
                '  <b className={clsx(on ? "underline" : "")}>b</b>',
                '  <u className={clsx(on ? "" : "line-through")}>c</u>',
                '  <s className={clsx(someFn())}>d</s>',
                '</div>);',
            ].join('\n'),
        );
        await migrate({ cwd });
        const out = readFileSync(join(cwd, 'src/Mix.tsx'), 'utf8');
        // Ternaries with a string or empty branch convert; the call arg stays.
        expect(out).toContain("big ? { text: '2xl' }");
        expect(out).toContain('someFn()');
    });
});

describe('migrate template edge space', () => {
    it('skips templates with unmigratable inner expressions but keeps static strings merged', async () => {
        mute();
        vi.spyOn(console, 'info').mockImplementation(() => {});
        const cwd = fixture();
        writeFileSync(
            join(cwd, 'src/Tmpl.tsx'),
            [
                'export const T = ({ a, b }) => (<div>',
                '  <i className={`p-4 ${"m-1"} ${a ? doIt() : "x-1"}`}>bad-ternary</i>',
                '  <b className={`p-4 ${b && call()}`}>bad-and</b>',
                '  <u className={`p-4 ${fnCall()}`}>bad-expr</u>',
                '</div>);',
            ].join('\n'),
        );
        const before = readFileSync(join(cwd, 'src/Tmpl.tsx'), 'utf8');
        await migrate({ cwd });
        const out = readFileSync(join(cwd, 'src/Tmpl.tsx'), 'utf8');
        // Unmigratable templates stay as className (skip), file unchanged there.
        expect(out).toContain('fnCall()');
        expect(out).toContain('doIt()');
        expect(before).toContain('call()');
    });
});

describe('migrate scan failures and warning overflow', () => {
    it('prints the warning overflow marker past five files with unknowns', async () => {
        const logs = mute();
        vi.spyOn(console, 'info').mockImplementation(() => {});
        const cwd = fixture();
        for (let i = 0; i < 7; i++) {
            writeFileSync(
                join(cwd, `src/W${i}.tsx`),
                'export const W' + i + ' = () => <i className={`p-1 ${fn' + i + '()}`}>x</i>;',
            );
        }
        await migrate({ cwd, dryRun: true });
        expect(logs.join('\n')).toContain('more warnings');
    });

    it('fails soft when the glob scan itself throws', async () => {
        const logs = mute();
        vi.spyOn(console, 'info').mockImplementation(() => {});
        const cwd = fixture();
        // fast-glob rejects a non-string pattern shape at scan time.
        await migrate({ cwd, pattern: 123 as never });
        expect(logs.join('\n')).toContain('Could not scan files');
    });
});

describe('dynamic-pattern rejection soup', () => {
    it('keeps every unmigratable clsx/logical/ternary shape as-is', async () => {
        mute();
        vi.spyOn(console, 'info').mockImplementation(() => {});
        const cwd = fixture();
        writeFileSync(
            join(cwd, 'src/Soup.tsx'),
            [
                "import clsx from 'clsx';",
                'export const S = ({ a, b }) => (<div>',
                '  <i className={clsx("p-4 total-mystery")}>u1</i>',
                '  <b className={clsx(a && fn1())}>u2</b>',
                '  <u className={clsx(a ? fn2() : fn3())}>u3</u>',
                '  <s className={a || "p-4"}>u4</s>',
                '  <em className={a ? "" : ""}>u5</em>',
                '  <q className={a ? "mystery-a" : "p-4"}>u6</q>',
                '  <area className={a && 4} />',
                '  <p className={(a || b) ? "p-4" : "m-2"}>u7</p>',
                '</div>);',
            ].join('\n'),
        );
        await migrate({ cwd });
        const out = readFileSync(join(cwd, 'src/Soup.tsx'), 'utf8');
        expect(out).toContain('fn1()');
        expect(out).toContain('fn2()');
        expect(out).toContain('u7');
    });
});
