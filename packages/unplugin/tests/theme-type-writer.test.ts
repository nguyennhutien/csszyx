import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import ts from 'typescript';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { parseThemeBlocks, THEME_CATEGORIES } from '../src/theme-scanner.js';
import { generateThemeDts, themeModuleFor } from '../src/theme-type-writer.js';

const EMPTY_THEME = parseThemeBlocks('');

describe('generateThemeDts', () => {
    it('writes every namespace the scanner reads, under the name it reads it by', () => {
        const theme = parseThemeBlocks(
            '@theme { --animate-wiggle: wiggle 1s; --ease-snappy: linear; --text-shadow-glow: 0 0 4px; --container-card: 24rem; }',
        );
        const content = generateThemeDts({ outputPath: '/out/theme.d.ts', theme, sourceFiles: [] });
        expect(content).toContain("        animations: 'wiggle';");
        expect(content).toContain("        easings: 'snappy';");
        expect(content).toContain("        textShadows: 'glow';");
        expect(content).toContain("        containers: 'card';");
    });

    it('produces valid module augmentation for a single category', () => {
        const output = generateThemeDts({
            outputPath: '/project/.csszyx/theme.d.ts',
            theme: { ...EMPTY_THEME, colors: ['brand', 'brand-dark'] },
            sourceFiles: ['src/styles/theme.css'],
        });

        expect(output).toContain("declare module '@csszyx/compiler'");
        expect(output).toContain('interface CustomTheme');
        expect(output).toContain("colors: 'brand' | 'brand-dark';");
        expect(output).toContain('export {};');
    });

    it('includes all non-empty categories', () => {
        const output = generateThemeDts({
            outputPath: '/project/.csszyx/theme.d.ts',
            theme: {
                colors: ['brand'],
                spacings: ['xl'],
                fonts: ['display'],
                textSizes: [],
                fontWeights: [],
                radii: ['button'],
                shadows: ['card'],
                breakpoints: [],
            },
            sourceFiles: ['theme.css'],
        });

        expect(output).toContain("colors: 'brand';");
        expect(output).toContain("spacings: 'xl';");
        expect(output).toContain("fonts: 'display';");
        expect(output).toContain("radii: 'button';");
        expect(output).toContain("shadows: 'card';");
    });

    it('omits empty categories', () => {
        const output = generateThemeDts({
            outputPath: '/project/.csszyx/theme.d.ts',
            theme: { ...EMPTY_THEME, colors: ['brand'] },
            sourceFiles: ['theme.css'],
        });

        expect(output).not.toContain('spacings');
        expect(output).not.toContain('fonts');
        expect(output).not.toContain('radii');
        expect(output).not.toContain('shadows');
    });

    it('produces empty interface body for fully empty theme', () => {
        const output = generateThemeDts({
            outputPath: '/project/.csszyx/theme.d.ts',
            theme: EMPTY_THEME,
            sourceFiles: ['theme.css'],
        });

        expect(output).toContain('interface CustomTheme {');
        // The interface should have no properties
        expect(output).not.toContain('colors:');
        expect(output).not.toContain('spacings:');
    });

    it('includes DO NOT EDIT header comment', () => {
        const output = generateThemeDts({
            outputPath: '/p/.csszyx/theme.d.ts',
            theme: EMPTY_THEME,
            sourceFiles: ['s.css'],
        });

        expect(output).toContain('DO NOT EDIT');
    });

    it('includes source file attribution', () => {
        const output = generateThemeDts({
            outputPath: '/p/.csszyx/theme.d.ts',
            theme: EMPTY_THEME,
            sourceFiles: ['src/styles/a.css', 'src/styles/b.css'],
        });

        expect(output).toContain('src/styles/a.css');
        expect(output).toContain('src/styles/b.css');
    });

    it('generates correct union type for multiple tokens', () => {
        const output = generateThemeDts({
            outputPath: '/p/.csszyx/theme.d.ts',
            theme: { ...EMPTY_THEME, colors: ['a', 'b', 'c'] },
            sourceFiles: ['t.css'],
        });

        expect(output).toContain("colors: 'a' | 'b' | 'c';");
    });

    it('ends with a trailing newline', () => {
        const output = generateThemeDts({
            outputPath: '/p/.csszyx/theme.d.ts',
            theme: EMPTY_THEME,
            sourceFiles: ['t.css'],
        });

        expect(output.endsWith('\n')).toBe(true);
    });

    it('augments VariantModifiers with custom breakpoints', () => {
        const output = generateThemeDts({
            outputPath: '/p/.csszyx/theme.d.ts',
            theme: { ...EMPTY_THEME, breakpoints: ['tablet', 'desktop'] },
            sourceFiles: ['theme.css'],
        });

        expect(output).toContain('interface VariantModifiers {');
        expect(output).toContain('tablet?: SzProps;');
        expect(output).toContain('desktop?: SzProps;');
        // Both interfaces live in the same module augmentation block.
        expect(output).toContain("declare module '@csszyx/compiler'");
    });

    it('quotes breakpoint keys that are not bare identifiers', () => {
        const output = generateThemeDts({
            outputPath: '/p/.csszyx/theme.d.ts',
            theme: { ...EMPTY_THEME, breakpoints: ['3xl', 'tablet'] },
            sourceFiles: ['theme.css'],
        });

        expect(output).toContain("'3xl'?: SzProps;");
        expect(output).toContain('tablet?: SzProps;');
    });

    it('omits the VariantModifiers block when there are no breakpoints', () => {
        const output = generateThemeDts({
            outputPath: '/p/.csszyx/theme.d.ts',
            theme: { ...EMPTY_THEME, colors: ['brand'] },
            sourceFiles: ['theme.css'],
        });

        expect(output).not.toContain('VariantModifiers');
        expect(output).not.toContain('import type');
    });
});

describe('the categories the declaration writes', () => {
    // A category the declaration writes and no sz key's type reads reaches no
    // editor: `--container-sidebar` was written and `w: 'sidebar'` was not offered.
    it('each have a theme type in the compiler that a key reads', () => {
        const props = readFileSync(
            new URL('../../compiler/src/types/sz-props.ts', import.meta.url),
            'utf8',
        );
        const typed = [
            ...props.matchAll(/type (CT_\w+) = CustomTheme extends \{ (\w+): infer T \}/g),
        ];
        const used = new Set(props.replace(/^type CT_.*$/gm, '').match(/\w+/g));
        const read = typed.filter(([, alias]) => used.has(alias)).map(([, , category]) => category);
        expect([...read].sort()).toEqual(
            THEME_CATEGORIES.filter(category => category !== 'breakpoints').sort(),
        );
    });
});

describe('the module the declaration augments', () => {
    const theme = parseThemeBlocks('@theme { --breakpoint-tablet: 40rem; }');

    it('augments `@csszyx/compiler` unless told otherwise', () => {
        const dts = generateThemeDts({ outputPath: 'x', theme, sourceFiles: [] });
        expect(dts).toContain("declare module '@csszyx/compiler' {");
        expect(dts).toContain("import type { SzProps } from '@csszyx/compiler';");
    });

    it('augments and imports from `csszyx` when the project lists it', () => {
        const dts = generateThemeDts({
            outputPath: 'x',
            theme,
            sourceFiles: [],
            augments: 'csszyx',
        });
        expect(dts).toContain("declare module 'csszyx' {");
        expect(dts).toContain("import type { SzProps } from 'csszyx';");
        expect(dts).not.toContain('@csszyx/compiler');
    });
});

describe('themeModuleFor', () => {
    const roots: string[] = [];
    afterEach(() => {
        for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
    });
    const project = (withCsszyxAt?: string): string => {
        const root = mkdtempSync(path.join(os.tmpdir(), 'csszyx-theme-module-'));
        roots.push(root);
        const app = path.join(root, 'apps', 'web');
        mkdirSync(app, { recursive: true });
        if (withCsszyxAt !== undefined) {
            const dir = path.join(withCsszyxAt === 'root' ? root : app, 'node_modules', 'csszyx');
            mkdirSync(dir, { recursive: true });
            writeFileSync(path.join(dir, 'package.json'), '{ "name": "csszyx" }');
        }
        return app;
    };

    it('picks `csszyx` when the project reaches it', () => {
        expect(themeModuleFor(project('app'))).toBe('csszyx');
    });

    it('picks `csszyx` when a parent folder holds it, as a workspace root does', () => {
        expect(themeModuleFor(project('root'))).toBe('csszyx');
    });

    it('keeps `@csszyx/compiler` when no `csszyx` is reachable', () => {
        expect(themeModuleFor(project())).toBe('@csszyx/compiler');
    });
});

describe('a theme change under `tsc --incremental`', () => {
    let root: string;
    beforeEach(() => {
        root = mkdtempSync(path.join(os.tmpdir(), 'csszyx-theme-incremental-'));
        const write = (file: string, text: string) => {
            mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
            writeFileSync(path.join(root, file), text);
        };
        write('node_modules/csszyx/package.json', '{ "name": "csszyx", "types": "index.d.ts" }');
        write(
            'node_modules/csszyx/index.d.ts',
            "export type { SzProps, VariantModifiers } from '@csszyx/compiler';\n",
        );
        write(
            'node_modules/@csszyx/compiler/package.json',
            '{ "name": "@csszyx/compiler", "types": "index.d.ts" }',
        );
        write(
            'node_modules/@csszyx/compiler/index.d.ts',
            'export interface VariantModifiers { md?: SzProps }\n' +
                'export interface SzProps extends VariantModifiers { p?: number }\n',
        );
        write(
            'src/card.ts',
            "import type { SzProps } from '@csszyx/compiler';\n" +
                'export const card: SzProps = { tablet: { p: 4 } };\n',
        );
    });
    afterEach(() => rmSync(root, { recursive: true, force: true }));

    /**
     * Type-check the project as `tsc` does with a `.tsbuildinfo` on disk.
     *
     * @param breakpoints - What the theme declares, or null before the first build.
     * @returns Whether `card.ts` has an error.
     */
    function cardFails(breakpoints: string[] | null): boolean {
        const declaration = path.join(root, 'src/theme.d.ts');
        if (breakpoints !== null) {
            const theme = { ...EMPTY_THEME, breakpoints };
            writeFileSync(
                declaration,
                generateThemeDts({
                    outputPath: declaration,
                    theme,
                    sourceFiles: [],
                    augments: 'csszyx',
                }),
            );
        }
        const program = ts.createIncrementalProgram({
            rootNames: [
                path.join(root, 'src/card.ts'),
                ...(breakpoints === null ? [] : [declaration]),
            ],
            options: {
                strict: true,
                noEmit: true,
                incremental: true,
                noLib: true,
                types: [],
                tsBuildInfoFile: path.join(root, 'tsbuildinfo'),
                module: ts.ModuleKind.ESNext,
                moduleResolution: ts.ModuleResolutionKind.Bundler,
            },
        });
        const errors = program.getSemanticDiagnostics();
        program.emit();
        return errors.some(error => error.file?.fileName.endsWith('/card.ts'));
    }

    // TypeScript rechecks a file when a module it imports changed. This one
    // takes the type from another package than the declaration adds to, as a
    // file that calls `szv` from `@csszyx/runtime` does.
    it('rechecks the files that use a breakpoint', () => {
        expect(cardFails(null)).toBe(true);
        expect(cardFails(['tablet'])).toBe(false);
        expect(cardFails(['phone'])).toBe(true);
        expect(cardFails(['tablet'])).toBe(false);
    });
});
