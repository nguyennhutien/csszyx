/**
 * The helper imports the plugin writes, read back by TypeScript.
 *
 * The engine calls a runtime helper by a name the source does not spell
 * (`_sz`, or `_sz$1` when the source spells `_sz`), so no import in its output
 * binds that name, and the injector writes each helper import as a statement
 * of its own. These cases hold a module's text to that: whatever the source
 * spells about the runtime, in code or in text, each helper the output calls
 * is bound by exactly one import, and the text is left as written.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ts from 'typescript';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { vitePlugin } from '../src/unplugin.js';

type TransformHook = {
    buildStart?: () => Promise<void>;
    transform: (this: { warn: (message: string) => void }, code: string, id: string) => unknown;
};

const tempDirs: string[] = [];
afterAll(() => {
    for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const plugins = new Map<string, Promise<{ hook: TransformHook; root: string }>>();

/**
 * Lower one module through the Vite plugin's transform hook. One plugin per
 * artifact serves the file: each module is transformed on its own.
 *
 * @param parser - The engine artifact.
 * @param source - Module source.
 * @returns The module as the plugin hands it to the bundler.
 */
async function lowered(parser: 'rust' | 'wasm', source: string): Promise<string> {
    let plugin = plugins.get(parser);
    if (plugin === undefined) {
        const root = mkdtempSync(join(tmpdir(), 'csszyx-helper-imports-'));
        tempDirs.push(root);
        const cwd = vi.spyOn(process, 'cwd').mockReturnValue(root);
        const [hook] = vitePlugin({
            build: { parser, cache: false },
        }) as unknown as TransformHook[];
        cwd.mockRestore();
        plugin = Promise.resolve((hook as TransformHook).buildStart?.()).then(() => ({
            hook: hook as TransformHook,
            root,
        }));
        plugins.set(parser, plugin);
    }
    const { hook, root } = await plugin;
    const result = hook.transform.call({ warn: vi.fn() }, source, join(root, 'src/App.tsx')) as {
        code: string;
    };
    return result.code;
}

/**
 * What TypeScript reads in a module: the local name of every import binding
 * from the runtime, each JSX text, and each callee that is a helper's name.
 *
 * @param code - Module text.
 * @returns The bindings, texts and helper callees, in source order.
 */
function read(code: string): { bound: string[]; texts: string[]; called: string[] } {
    const file = ts.createSourceFile('App.tsx', code, ts.ScriptTarget.Latest, true);
    const bound: string[] = [];
    const texts: string[] = [];
    const called: string[] = [];
    for (const statement of file.statements) {
        if (!ts.isImportDeclaration(statement)) continue;
        if (!ts.isStringLiteral(statement.moduleSpecifier)) continue;
        if (!/^@csszyx\/runtime(?:\/merge)?$/.test(statement.moduleSpecifier.text)) continue;
        const named = statement.importClause?.namedBindings;
        if (named !== undefined && ts.isNamedImports(named)) {
            bound.push(...named.elements.map(element => element.name.text));
        }
    }
    const visit = (node: ts.Node): void => {
        if (ts.isJsxText(node) && node.text.trim() !== '') texts.push(node.text);
        if (
            ts.isCallExpression(node) &&
            ts.isIdentifier(node.expression) &&
            /^_sz(?:Merge)?(?:\$\d+)?$/.test(node.expression.text)
        ) {
            called.push(node.expression.text);
        }
        ts.forEachChild(node, visit);
    };
    visit(file);
    return { bound, texts, called };
}

const ELEMENT = '<div sz={sx} />';

/** The modules of the shared source-reading cases that spell a runtime import. */
const SHARED = (
    JSON.parse(
        readFileSync(new URL('./fixtures/source-reading-cases.json', import.meta.url), 'utf8'),
    ) as { runtimeImports: Array<{ name: string; code: string }> }
).runtimeImports;

describe.each(['rust', 'wasm'] as const)('helper imports after injection, %s artifact', parser => {
    it.each([
        ['an empty clause', '<p>import {} from "@csszyx/runtime"</p>'],
        [
            'a clause naming another export',
            "<pre>import {'{'} szr {'}'} from '@csszyx/runtime'</pre>",
        ],
        ['an empty clause over two lines', '<p>import {\n} from "@csszyx/runtime"</p>'],
    ])('leaves JSX text spelling %s as written', async (_name, text) => {
        const source = `export const App = (sx: object) => <section>${text}${ELEMENT}</section>;\n`;
        const code = await lowered(parser, source);
        const { bound, texts, called } = read(code);

        expect(called).toHaveLength(1);
        expect(bound.filter(name => name === called[0])).toHaveLength(1);
        expect(texts).toEqual(read(source).texts);
    });

    it.each([
        ['a named import of the helper', "import { _sz } from '@csszyx/runtime';", '_sz({ p: 1 })'],
        [
            'a default beside the named import',
            "import R, { _sz } from '@csszyx/runtime';",
            '_sz({ p: 1 }) + String(R)',
        ],
        ['no space in the statement', "import{_sz}from'@csszyx/runtime';", '_sz({ p: 1 })'],
        ['another export imported', "import { szr } from '@csszyx/runtime';", 'String(szr)'],
        ['an empty clause', "import {} from '@csszyx/runtime';", '""'],
        ['a clause ending in a comma', "import { szr, } from '@csszyx/runtime';", 'String(szr)'],
        [
            'a comment in the clause',
            "import { szr /* } */ } from '@csszyx/runtime';",
            'String(szr)',
        ],
        [
            'the alias the engine would pick, spelled',
            'const _sz = 1, _sz$1 = 2;',
            'String(_sz + _sz$1)',
        ],
    ])('binds the called helper once beside %s', async (_name, head, use) => {
        const source = `${head}\nexport const App = (sx: object) => <div sz={sx} title={${use}} />;\n`;
        const code = await lowered(parser, source);
        const { bound, called } = read(code);
        const helper = called.find(name => !source.includes(`${name}(`)) ?? called[0];

        expect(helper).toBeDefined();
        expect(bound.filter(name => name === helper)).toHaveLength(1);
        // Every import the author wrote is still a statement of the module.
        expect(code).toContain(head);
    });

    it.each(SHARED)('keeps the shared case as written: $name', async ({ code: authored }) => {
        const source = `${authored}\nexport const Lowered = (sx: object) => ${ELEMENT};\n`;
        const code = await lowered(parser, source);
        const { bound, called } = read(code);
        const helper = called.find(name => !authored.includes(`${name}(`));

        expect(helper).toBeDefined();
        expect(bound.filter(name => name === helper)).toHaveLength(1);
        expect(code).toContain(authored);
    });

    it('binds no helper twice when the module needs two entries', async () => {
        const source =
            "import { szr } from '@csszyx/runtime';\n" +
            'export const App = (sx: object, on: boolean) => (\n' +
            '    <div sz={[on && sx, "p-4"]} className={String(szr)} />\n' +
            ');\n';
        const { bound } = read(await lowered(parser, source));

        expect(new Set(bound).size).toBe(bound.length);
    });

    it('binds every called helper once on 300 seeded modules', async () => {
        // Each module draws a few ways of spelling a helper or an alias the
        // engine could pick, in code and in text, around one `sz` that needs
        // `_sz` and one that needs `_szMerge`.
        const SPELLINGS = [
            "import { _sz } from '@csszyx/runtime';",
            "import { _sz as _sz$1 } from '@csszyx/runtime';",
            "import { _szMerge as _sz$2, _sz as _szMerge$1 } from '@csszyx/runtime';",
            "import * as _szMerge from '@csszyx/runtime';",
            "import {} from '@csszyx/runtime';",
            "import { szr, } from '@csszyx/runtime';",
            "export { _sz as _sz$3 } from '@csszyx/runtime';",
            'const text = "import { _sz$1 } from \'@csszyx/runtime\'";',
            "const tpl = `import {} from '@csszyx/runtime'`;",
            "// import { _sz } from '@csszyx/runtime';",
            "/* import {} from '@csszyx/runtime' */",
            "const re = /import {} from '@csszyx\\/runtime'/;",
            "export const T = () => <pre>import {} from '@csszyx/runtime'</pre>;",
            'const _sz$1 = 0, _szMerge$2 = 0;',
            'const o = { _sz: 1, _szMerge$1: 2 };',
        ];
        let seed = 0x5eed;
        const next = (bound: number): number => {
            seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
            return seed % bound;
        };
        for (let index = 0; index < 300; index++) {
            const picked = new Set<string>();
            for (let count = next(5); count > 0; count--) {
                picked.add(SPELLINGS[next(SPELLINGS.length)] as string);
            }
            const source =
                `${[...picked].join('\n')}\n` +
                'export const App = (sx: object, c: string) => (\n' +
                '    <section><div sz={sx} /><div className={c} sz={sx} /></section>\n' +
                ');\n';
            const code = await lowered(parser, source);
            const { bound, called } = read(code);

            expect(called.length, source).toBeGreaterThanOrEqual(2);
            for (const helper of new Set(called)) {
                if (source.includes(`${helper}(`)) continue;
                expect(
                    bound.filter(name => name === helper),
                    `${helper} in\n${code}`,
                ).toHaveLength(1);
            }
            // The engine may point an author's own import at a lighter
            // entry; everything that is not an import statement stays.
            for (const line of picked) {
                if (!line.startsWith('import ')) expect(code, source).toContain(line);
            }
        }
    });
});
