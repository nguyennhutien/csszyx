/**
 * A module requested with a `#fragment` is the same file as the one without
 * it, so it is lowered like that file. Vite and webpack both hand the plugin
 * an id that ends in the fragment, while a `#` inside a directory name stays
 * part of the path.
 */
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'vite';
import { afterEach, describe, expect, it } from 'vitest';
import webpack from 'webpack';

import { vitePlugin, webpackPlugin } from '../src/unplugin.js';

const require = createRequire(import.meta.url);
const roots: string[] = [];

afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** A loader that compiles the JSX csszyx leaves in place, after it ran. */
const JSX_LOADER = `module.exports = function (source) {
    const { transformSync } = require(this.getOptions().esbuild);
    return transformSync(source, { loader: 'jsx', jsx: 'transform' }).code;
};
`;

/**
 * A project whose entry imports one component with a fragment and one
 * without, under a directory whose own name holds `#`.
 *
 * @returns The project root.
 */
function project(): string {
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'csszyx-wp-fragment-')));
    roots.push(base);
    const root = join(base, 'c#d');
    mkdirSync(join(root, 'src'), { recursive: true });
    writeFileSync(join(root, 'jsx-loader.cjs'), JSX_LOADER);
    writeFileSync(
        join(root, 'src/index.js'),
        "import A from './Card.jsx#v2';\nimport B from './Plain.jsx';\nexport { A, B };\n",
    );
    writeFileSync(
        join(root, 'src/Card.jsx'),
        'export default function Card() { return <div sz={{ p: 4 }} />; }\n',
    );
    writeFileSync(
        join(root, 'src/Plain.jsx'),
        'export default function Plain() { return <div sz={{ m: 2 }} />; }\n',
    );
    return root;
}

describe('a webpack build', () => {
    it('lowers a module imported with a `#fragment` like the file it names', async () => {
        const root = project();
        const compiler = webpack({
            mode: 'development',
            devtool: false,
            context: root,
            entry: './src/index.js',
            output: { path: join(root, 'dist'), filename: 'bundle.js' },
            externals: { react: 'commonjs react', '@csszyx/runtime': 'commonjs @csszyx/runtime' },
            module: {
                rules: [
                    {
                        test: /\.jsx$/,
                        use: {
                            loader: join(root, 'jsx-loader.cjs'),
                            options: { esbuild: require.resolve('esbuild') },
                        },
                    },
                ],
            },
            plugins: [webpackPlugin({ build: { cache: false }, production: { mangle: false } })],
        });
        await new Promise<void>((resolve, reject) => {
            compiler.run((error, stats) => {
                compiler.close(() => {
                    if (error) reject(error);
                    else if (stats?.hasErrors()) reject(new Error(stats.toString('errors-only')));
                    else resolve();
                });
            });
        });
        const bundle = readFileSync(join(root, 'dist/bundle.js'), 'utf8');
        expect(bundle).toContain('m-2');
        expect(bundle).toContain('p-4');
        expect(bundle).not.toContain('sz:');
    }, 120_000);
});

describe('a Vite build', () => {
    it('lowers a module imported with a `#fragment` like the file it names', async () => {
        const base = realpathSync(mkdtempSync(join(tmpdir(), 'csszyx-vite-fragment-')));
        roots.push(base);
        mkdirSync(join(base, 'src'), { recursive: true });
        writeFileSync(
            join(base, 'src/main.tsx'),
            "import Card from './Card.tsx#v2';\nimport Plain from './Plain.tsx';\nconsole.log(Card, Plain);\n",
        );
        writeFileSync(
            join(base, 'src/Card.tsx'),
            'export default function Card() { return <div sz={{ p: 4 }} />; }\n',
        );
        writeFileSync(
            join(base, 'src/Plain.tsx'),
            'export default function Plain() { return <div sz={{ m: 2 }} />; }\n',
        );
        const result = await build({
            root: base,
            logLevel: 'silent',
            plugins: [vitePlugin({ build: { cache: false }, production: { mangle: false } })],
            build: {
                write: false,
                minify: false,
                rolldownOptions: {
                    input: join(base, 'src/main.tsx'),
                    external: [/^react/, /^@csszyx\//],
                },
            },
        });
        const outputs = (Array.isArray(result) ? result : [result]) as {
            output: { code?: string }[];
        }[];
        const bundle = outputs.flatMap(o => o.output.map(chunk => chunk.code ?? '')).join('\n');
        expect(bundle).toContain('m-2');
        expect(bundle).toContain('p-4');
        expect(bundle).not.toMatch(/\bsz:/);
    }, 120_000);
});
