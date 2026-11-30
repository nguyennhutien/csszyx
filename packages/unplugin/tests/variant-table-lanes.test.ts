/**
 * The variant table reaches `dynamic()` on the lanes that import a file:
 * webpack writes `.csszyx/variant-table.mjs` and imports it into a module
 * that loads `@csszyx/dynamic`; jest imports the file a build wrote, into an
 * ES module only (TASK-13.83).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';
import webpack, { type Configuration } from 'webpack';

import { createTransformer } from '../src/jest-transform.js';
import { webpackPlugin } from '../src/unplugin.js';
import { createVariantTableModule, variantTablePath } from '../src/variant-table-file.js';
import { removeTailwindProjects, tailwindProject } from './tailwind-project.js';

const CSS = `@import "tailwindcss";
@custom-variant dark (&:where(.theme-dark, .theme-dark *));
`;
const LOADS_DYNAMIC = "import { dynamic } from '@csszyx/dynamic';\nexport const style = dynamic;\n";

afterEach(() => {
    removeTailwindProjects();
    vi.restoreAllMocks();
});

describe('a webpack build hands dynamic() the project variant table', () => {
    it('writes the file and bundles it with the module that loads dynamic()', async () => {
        const root = tailwindProject('csszyx-variants-webpack-', {
            'package.json': '{"name":"app","type":"module"}',
            'src/app.css': CSS,
            'src/main.js': LOADS_DYNAMIC,
        });
        vi.spyOn(process, 'cwd').mockReturnValue(root);
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        const config: Configuration = {
            mode: 'none',
            context: root,
            entry: './src/main.js',
            output: { path: join(root, 'dist'), filename: 'bundle.js' },
            plugins: [
                webpackPlugin({
                    build: { cache: false, scanCss: ['src/app.css'] },
                    production: { mangle: false },
                }) as webpack.WebpackPluginInstance,
            ],
        };
        await new Promise<void>((resolve, reject) => {
            webpack(config, (error, stats) => {
                if (error) return reject(error);
                if (stats?.hasErrors() === true) return reject(new Error(stats.toString()));
                resolve();
            });
        });

        // The project's dark, which the default table does not have.
        expect(readFileSync(variantTablePath(root), 'utf8')).toContain('.theme-dark');
        expect(readFileSync(join(root, 'dist/bundle.js'), 'utf8')).toContain('.theme-dark');
    }, 60_000);
});

describe('the jest transformer imports the table a build wrote', () => {
    /**
     * A project whose build wrote the table, or did not.
     *
     * @param written - Whether the file is there.
     * @returns The root and the module's path.
     */
    function project(written: boolean): { root: string; file: string } {
        const root = tailwindProject('csszyx-variants-jest-', {
            'package.json': '{ "name": "app" }\n',
            'src/index.css': CSS,
            'src/main.ts': LOADS_DYNAMIC,
        });
        if (written) {
            mkdirSync(dirname(variantTablePath(root)), { recursive: true });
            writeFileSync(variantTablePath(root), createVariantTableModule(null, root));
        }
        return { root, file: join(root, 'src/main.ts') };
    }

    it('into an ES module that loads dynamic()', () => {
        const { root, file } = project(true);
        const transformer = createTransformer({ root });

        const { code } = transformer.process(LOADS_DYNAMIC, file, { supportsStaticESM: true });

        expect(code).toContain("import '../.csszyx/variant-table.mjs';");
    });

    it('not into a CommonJS module, which cannot load the ES-only package', () => {
        const { root, file } = project(true);
        const transformer = createTransformer({ root });

        const { code } = transformer.process(LOADS_DYNAMIC, file, { supportsStaticESM: false });

        expect(code).not.toContain('variant-table');
    });

    it('not when no build wrote it', () => {
        const { root, file } = project(false);
        const transformer = createTransformer({ root });

        const { code } = transformer.process(LOADS_DYNAMIC, file, { supportsStaticESM: true });

        expect(code).not.toContain('variant-table');
    });
});
