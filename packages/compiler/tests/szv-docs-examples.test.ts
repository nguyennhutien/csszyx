/**
 * Every `szv` example a person or an assistant can copy compiles to a table of
 * class strings, and none of them reads a factory in a position that keeps the
 * object lowering in the browser bundle (16 KB gzipped, whatever the config).
 *
 * The examples are read from the published pages themselves: the guides, the
 * README files npm shows, and the template and snippets the llms files are
 * generated from. The wrappers compiled here are the ones the pages print, and
 * a page whole enough to paste is type-checked under `strict`. An example that
 * shows what to avoid says so with `❌` on its line, or on a comment line right
 * above it, which is also how a reader tells.
 */
import { globSync, readFileSync } from 'node:fs';
import path from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

import { SZV_EXAMPLE } from '../../mcp-server/src/szv-form.js';
import { ENGINES } from './engine-parity-harness.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..');

/** Pages people and assistants copy `szv` code from. */
const PAGES = globSync(
    [
        'apps/docs/src/content/docs/**/*.mdx',
        'docs/api/*.md',
        'docs/specs/*.md',
        'docs/specs/snippets/*.md',
        'packages/*/README.md',
        'README.md',
    ],
    { cwd: REPO_ROOT },
)
    .map(file => file.replaceAll(path.sep, '/'))
    .sort();

/** One fenced code block, parsed. */
interface Block {
    /** `<page>:<line>` of the block's first code line. */
    at: string;
    lines: string[];
    tree: ts.SourceFile;
}

/** A `const <name> = szv(…)` and the block that shows it. */
interface Factory {
    name: string;
    block: Block;
    call: ts.Expression;
}

/** What a page calls its factories and the wrappers that read them. */
interface PageNames {
    factories: ReadonlySet<string>;
    wrappers: ReadonlySet<string>;
}

/**
 * The script blocks of a page. A block is parsed for reading only, so the
 * sibling JSX elements examples like to show side by side are no obstacle.
 *
 * @param page - The page's name, for the place of a finding.
 * @param text - Its text.
 * @returns Its blocks, in page order.
 */
function blocksOf(page: string, text: string): Block[] {
    return [...text.matchAll(/^```(?:tsx|jsx|ts|js)\b[^\n]*\n([\s\S]*?)^```/gm)].map(match => {
        const line = text.slice(0, match.index).split('\n').length + 1;
        return {
            at: `${page}:${line}`,
            lines: match[1].split('\n'),
            tree: ts.createSourceFile(
                'block.tsx',
                match[1],
                ts.ScriptTarget.Latest,
                true,
                ts.ScriptKind.TSX,
            ),
        };
    });
}

/**
 * Visit a node and everything under it.
 *
 * @param node - Where to start.
 * @param visit - Called once per node.
 */
function walk(node: ts.Node, visit: (node: ts.Node) => void): void {
    visit(node);
    ts.forEachChild(node, child => walk(child, visit));
}

/**
 * The name a call calls, when it is a plain name.
 *
 * @param node - Any node.
 * @returns The name, or null.
 */
function calledName(node: ts.Node): string | null {
    return ts.isCallExpression(node) && ts.isIdentifier(node.expression)
        ? node.expression.text
        : null;
}

/**
 * Whether an example says it is one to avoid.
 *
 * The mark covers its own line, and the line below only when it stands on a
 * comment line of its own, so one marked line does not excuse its neighbour.
 *
 * @param block - The block the node is in.
 * @param node - The node the example is about.
 * @returns True when the example is marked.
 */
function isMarkedWrong(block: Block, node: ts.Node): boolean {
    const { line } = block.tree.getLineAndCharacterOfPosition(node.getStart());
    const above = block.lines[line - 1] ?? '';
    return block.lines[line].includes('❌') || /^\s*\/\/.*❌/.test(above);
}

/**
 * The factories a block declares, without the ones marked to avoid.
 *
 * @param block - The block to read.
 * @returns Its factories.
 */
function factoriesIn(block: Block): Factory[] {
    const found: Factory[] = [];
    walk(block.tree, node => {
        if (!ts.isVariableDeclaration(node) || !ts.isIdentifier(node.name)) return;
        const call = node.initializer;
        if (call === undefined || calledName(call) !== 'szv' || isMarkedWrong(block, node)) return;
        found.push({ name: node.name.text, block, call });
    });
    return found;
}

/** A function that reads a factory, as the page prints it. */
interface Wrapper {
    name: string;
    factory: string;
    /** The whole declaration, `export` left out. */
    text: string;
}

/**
 * The functions of a block that hand back what a factory call gives: an arrow
 * with an expression body, or a function whose body is one `return`. A
 * component that calls a factory somewhere in its JSX is not one.
 *
 * @param block - The block to read.
 * @param factories - The factories' names.
 * @returns The wrappers.
 */
function wrappersIn(block: Block, factories: ReadonlySet<string>): Wrapper[] {
    const found: Wrapper[] = [];
    const add = (name: string, body: ts.Node, node: ts.Node, text: string): void => {
        walk(body, inner => {
            const factory = calledName(inner);
            if (factory !== null && factories.has(factory) && !isMarkedWrong(block, node)) {
                found.push({ name, factory, text });
            }
        });
    };
    walk(block.tree, node => {
        if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
            const { initializer } = node;
            if (initializer && ts.isArrowFunction(initializer) && !ts.isBlock(initializer.body)) {
                add(node.name.text, initializer.body, node, `const ${node.getText()};`);
            }
        }
        if (ts.isFunctionDeclaration(node) && node.name && node.body?.statements.length === 1) {
            const [only] = node.body.statements;
            if (ts.isReturnStatement(only) && only.expression) {
                const text = node.getText().replace(/^export\s+/, '');
                add(node.name.text, only.expression, node, text);
            }
        }
    });
    return found;
}

/**
 * The names a page gives its factories and wrappers. A name ending in `Sz` that
 * the page imports or leaves undeclared counts as a factory, as the guides name
 * them.
 *
 * @param blocks - The page's blocks.
 * @returns Both sets.
 */
function namesOf(blocks: Block[]): PageNames {
    const factories = new Set(blocks.flatMap(factoriesIn).map(factory => factory.name));
    for (const block of blocks) {
        walk(block.tree, node => {
            const name = calledName(node);
            if (name !== null && /[a-z]Sz$/.test(name) && !NOT_FACTORIES.has(name)) {
                factories.add(name);
            }
        });
    }
    const wrappers = blocks.flatMap(block => wrappersIn(block, factories));
    return { factories, wrappers: new Set(wrappers.map(wrapper => wrapper.name)) };
}

/** csszyx helpers and hooks whose names end the way a factory's does. */
const NOT_FACTORIES: ReadonlySet<string> = new Set(['splitBoxSz', 'purifySz', 'useSz', 'withSz']);

/**
 * Whether a call is the only argument of `szr(…)`, the position the build reads
 * a factory's table in.
 *
 * @param node - The call.
 * @returns True there.
 */
function isAloneInSzr(node: ts.Node): boolean {
    const { parent } = node;
    return (
        ts.isCallExpression(parent) &&
        calledName(parent) === 'szr' &&
        parent.arguments.length === 1 &&
        parent.arguments[0] === node
    );
}

/**
 * Whether an element of an `sz` array can be an object written there: a
 * literal, or a condition on one.
 *
 * @param node - The element.
 * @returns True then.
 */
function givesObject(node: ts.Expression): boolean {
    if (ts.isBinaryExpression(node)) return givesObject(node.right);
    if (ts.isConditionalExpression(node)) {
        return givesObject(node.whenTrue) || givesObject(node.whenFalse);
    }
    return ts.isObjectLiteralExpression(node);
}

/**
 * Whether a wrapper call stands where the build cannot see it gives a string:
 * inside a second `szr(…)`, or in `sz`. An `sz` array that also holds an object
 * is the use the guide documents, cost included.
 *
 * @param call - The call.
 * @returns True where the lowering stays for no gain.
 */
function isWrapperMisplaced(call: ts.Node): boolean {
    let node = call;
    // `on && boxCls()` and `on ? boxCls() : c` stand where the call would.
    while (ts.isBinaryExpression(node.parent) || ts.isConditionalExpression(node.parent)) {
        node = node.parent;
    }
    const { parent } = node;
    if (calledName(parent) === 'szr') return true;
    if (ts.isArrayLiteralExpression(parent)) {
        return isSzValue(parent) && !parent.elements.some(givesObject);
    }
    return isSzValue(node);
}

/**
 * Whether a node is the whole value of an `sz` attribute.
 *
 * @param node - Any node.
 * @returns True for `sz={node}`.
 */
function isSzValue(node: ts.Node): boolean {
    const attribute = node.parent.parent;
    return (
        ts.isJsxExpression(node.parent) &&
        ts.isJsxAttribute(attribute) &&
        attribute.name.getText() === 'sz'
    );
}

/**
 * Whether a factory's result goes to a variable with a written type, as an
 * example about that type does; it renders nothing.
 *
 * @param node - The call.
 * @returns True for `const o: SzProps = boxSz(…)`.
 */
function isTypeExample(node: ts.Node): boolean {
    return ts.isVariableDeclaration(node.parent) && node.parent.type !== undefined;
}

/**
 * Every call on a page that keeps the lowering in the bundle: a factory read
 * anywhere but alone in `szr(…)`, and a wrapper the build cannot see through.
 *
 * @param blocks - The page's blocks.
 * @returns One `<place>: <code>` per call not marked to avoid.
 */
function heavyCalls(blocks: Block[]): string[] {
    const { factories, wrappers } = namesOf(blocks);
    const found: string[] = [];
    for (const block of blocks) {
        walk(block.tree, node => {
            const name = calledName(node);
            if (name === null || isMarkedWrong(block, node)) return;
            const heavy = factories.has(name)
                ? !isAloneInSzr(node) && !isTypeExample(node)
                : wrappers.has(name) && isWrapperMisplaced(node);
            if (heavy) found.push(`${block.at}: ${node.parent.getText()}`);
        });
    }
    return found;
}

/**
 * A module that reads one factory the way its page does.
 *
 * It holds the page's own wrappers of the factory, or the guide's wrapper when
 * the page prints none. The block's object constants come along, since a config
 * may name one.
 *
 * @param factory - The factory to read.
 * @param blocks - The blocks of its page.
 * @returns The module's source.
 */
function wrapperModule(factory: Factory, blocks: Block[]): string {
    const { name, block, call } = factory;
    const constants = block.tree.statements.filter(
        statement =>
            ts.isVariableStatement(statement) &&
            statement.declarationList.declarations.every(
                ({ initializer }) =>
                    initializer !== undefined &&
                    (ts.isAsExpression(initializer) || ts.isObjectLiteralExpression(initializer)),
            ),
    );
    const printed = new Map(
        blocks.flatMap(b => wrappersIn(b, new Set([name]))).map(w => [w.name, w.text]),
    );
    const wrappers =
        printed.size > 0
            ? [...printed.values()]
            : [`const read = selection => szr(${name}(selection));`];
    return [
        "import { szr, szv } from 'csszyx';",
        ...constants.map(statement => statement.getText()),
        `const ${name} = ${call.getText()};`,
        ...wrappers.map(text => `export ${text}`),
    ].join('\n');
}

/**
 * The type errors of modules under `strict`, against the built declarations.
 *
 * @param modules - Module source by name.
 * @returns One line per error.
 */
function typeErrors(modules: Record<string, string>): string[] {
    const options: ts.CompilerOptions = {
        strict: true,
        noEmit: true,
        skipLibCheck: true,
        types: [],
        jsx: ts.JsxEmit.ReactJSX,
        module: ts.ModuleKind.ESNext,
        moduleResolution: ts.ModuleResolutionKind.Bundler,
        target: ts.ScriptTarget.ES2022,
        paths: { csszyx: [path.join(REPO_ROOT, 'packages/runtime/dist/index.d.mts')] },
    };
    // Beside the runtime package, whose node_modules hold the React types.
    const dir = path.join(REPO_ROOT, 'packages/runtime');
    const sources = new Map(
        Object.entries(modules).map(([name, source]) => [path.join(dir, `${name}.tsx`), source]),
    );
    const host = ts.createCompilerHost(options);
    const { fileExists, getSourceFile } = host;
    host.fileExists = file => sources.has(file) || fileExists(file);
    host.getSourceFile = (file, target, ...rest) => {
        const source = sources.get(file);
        return source === undefined
            ? getSourceFile(file, target, ...rest)
            : ts.createSourceFile(file, source, target, true);
    };
    return ts
        .getPreEmitDiagnostics(ts.createProgram([...sources.keys()], options, host))
        .map(({ file, messageText }) => {
            const text = ts.flattenDiagnosticMessageText(messageText, ' ');
            return `${file ? path.basename(file.fileName) : ''}: ${text}`;
        });
}

const ALL_BLOCKS = PAGES.map(
    page => [page, blocksOf(page, readFileSync(path.join(REPO_ROOT, page), 'utf8'))] as const,
);
/** Pages that call a factory, one they only import included. */
const PAGES_THAT_READ = ALL_BLOCKS.filter(([, blocks]) => namesOf(blocks).factories.size > 0);
/** Pages that print a factory's config. */
const PAGE_BLOCKS = ALL_BLOCKS.filter(([, blocks]) =>
    blocks.some(block => factoriesIn(block).length > 0),
);
const FACTORIES = PAGE_BLOCKS.flatMap(([, blocks]) =>
    blocks
        .flatMap(factoriesIn)
        .map(factory => [`${factory.block.at} ${factory.name}`, factory, blocks] as const),
);

describe('szv examples in the docs', () => {
    it('reads the pages that teach it', () => {
        expect(PAGE_BLOCKS.map(([page]) => page)).toEqual(
            expect.arrayContaining([
                'apps/docs/src/content/docs/docs/box-model-splitbox.mdx',
                'apps/docs/src/content/docs/docs/compound-components.mdx',
                'apps/docs/src/content/docs/docs/reference/runtime.mdx',
                'apps/docs/src/content/docs/docs/reusing-styles.mdx',
                'apps/docs/src/content/docs/docs/sz-props.mdx',
                'apps/docs/src/content/docs/docs/szv.mdx',
                'docs/specs/llms-template.md',
                'packages/csszyx/README.md',
                'packages/runtime/README.md',
            ]),
        );
    });

    it.each(PAGES_THAT_READ)('%s reads no factory where the lowering stays', (_page, blocks) => {
        expect(heavyCalls(blocks)).toEqual([]);
    });

    it('prints components that type-check when pasted', () => {
        const components = PAGE_BLOCKS.flatMap(([, blocks]) => blocks).filter(
            block =>
                factoriesIn(block).length > 0 &&
                block.tree.statements.some(statement => ts.isFunctionDeclaration(statement)),
        );
        expect(components.map(block => block.at.replace(/:\d+$/, ''))).toEqual(
            expect.arrayContaining([
                'apps/docs/src/content/docs/docs/box-model-splitbox.mdx',
                'apps/docs/src/content/docs/docs/szv.mdx',
                'docs/specs/llms-template.md',
            ]),
        );
        const modules = Object.fromEntries(
            components.map(block => [block.at.replace(/\W+/g, '-'), block.lines.join('\n')]),
        );
        expect(typeErrors({ ...modules, 'mcp-example': SZV_EXAMPLE })).toEqual([]);
    }, 60_000);

    describe.each(ENGINES)('%s', (_engine, transform) => {
        it.each(FACTORIES)('%s compiles to a table', (_at, factory, blocks) => {
            const result = transform(wrapperModule(factory, blocks), { filename: 'example.tsx' });
            expect(result.diagnostics).toEqual([]);
            expect(result.usesSzvPick || result.usesSzvPick1).toBe(true);
            expect(result.usesRuntime).toBe(false);
            // The build proved every `szr` takes strings only, so it moved the
            // import to the entry without the lowering.
            expect(result.code).toMatch(/import \{ szr \} from ['"]csszyx\/core['"]/);
        });
    });
});

describe('the reader of those examples', () => {
    const FACTORY = 'const boxSz = szv({ variants: { size: { sm: { p: 2 } } } });';
    const WRAPPER = 'const boxCls = s => szr(boxSz(s));';
    const read = (...lines: string[]): string[] =>
        heavyCalls(blocksOf('page', ['```tsx', ...lines, '```', ''].join('\n')));

    it.each([
        ['a factory in sz', [FACTORY, '<b sz={boxSz()} />;']],
        ['a factory in an sz array', [FACTORY, '<b sz={[boxSz(), c]} />;']],
        ['a factory as a class', [FACTORY, '<b className={boxSz()} />;']],
        ['a factory in szcn', [FACTORY, '<b className={szcn(boxSz(), c)} />;']],
        ['a factory through a variable', [FACTORY, 'const s = boxSz();', '<b sz={s} />;']],
        [
            'a factory the page only imports',
            ["import { boxSz } from './box';", '<b sz={boxSz()} />;'],
        ],
        ['a wrapper with no szr', [FACTORY, 'const boxCls = s => boxSz(s);']],
        ['a wrapper that takes a class', [FACTORY, 'const boxCls = (s, c) => szr(boxSz(s), c);']],
        ['a wrapper in a second szr', [FACTORY, WRAPPER, '<b className={szr(boxCls(), c)} />;']],
        [
            'a wrapper written as a function',
            [
                FACTORY,
                'function boxCls(s) { return szr(boxSz(s)); }',
                '<b className={szr(boxCls(), c)} />;',
            ],
        ],
        ['a wrapper as the whole sz', [FACTORY, WRAPPER, '<b sz={boxCls()} />;']],
        [
            'a wrapper in an sz array with no object',
            [FACTORY, WRAPPER, '<b sz={[boxCls({ size }), c]} />;'],
        ],
        ['a wrapper under a condition in sz', [FACTORY, WRAPPER, '<b sz={on && boxCls()} />;']],
        [
            'a wrapper under a choice in an sz array with no object',
            [FACTORY, WRAPPER, '<b sz={[on ? boxCls() : d, c]} />;'],
        ],
        [
            'a line under a marked one',
            [FACTORY, '<b sz={boxSz()} />; // ❌', '<b sz={boxSz()} />;'],
        ],
    ])('finds %s', (_label, lines) => {
        expect(read(...lines)).toHaveLength(1);
    });

    it.each([
        ['the form the guide teaches', [FACTORY, WRAPPER, '<b className={szcn(boxCls(), c)} />;']],
        [
            'a wrapper beside an object in an sz array',
            [FACTORY, WRAPPER, '<b sz={[boxCls(), { m: 1 }, c]} />;'],
        ],
        [
            'a wrapper beside a condition',
            [FACTORY, WRAPPER, '<b sz={[boxCls(), on && { m: 1 }]} />;'],
        ],
        [
            'a wrapper beside a choice',
            [FACTORY, WRAPPER, '<b sz={[boxCls(), on ? c : { m: 1 }]} />;'],
        ],
        [
            'a wrapper under a condition beside an object',
            [FACTORY, WRAPPER, '<b sz={[on && boxCls(), { m: 1 }]} />;'],
        ],
        [
            'a wrapper under a condition as a class',
            [FACTORY, WRAPPER, '<b className={on && boxCls()} />;'],
        ],
        ['a result given a type', [FACTORY, 'const o: SzProps = boxSz();']],
        ['a line marked wrong', [FACTORY, '<b sz={boxSz()} />; // ❌ heavy']],
        ['a line under a marked comment', [FACTORY, '// ❌ heavy', '<b sz={boxSz()} />;']],
        ['csszyx helpers ending in Sz', [FACTORY, 'const { box } = splitBoxSz(sz);']],
    ])('accepts %s', (_label, lines) => {
        expect(read(...lines)).toEqual([]);
    });

    it('sees a prop left without a type', () => {
        expect(typeErrors({ bad: 'export function B({ size }) { return size; }' })).toEqual([
            expect.stringContaining("'size' implicitly has an 'any' type"),
        ]);
    }, 60_000);
});
