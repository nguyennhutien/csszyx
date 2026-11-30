/**
 * A dev server follows a variant that changes in the stylesheet while it runs.
 *
 * `virtual:csszyx/variants` hands `dynamic()` the wrappers the project's
 * Tailwind writes. A stylesheet edit is a CSS hot update, which re-runs no JS
 * module, so a page that loaded the table keeps the old breakpoints until it
 * reloads. An edit that leaves every variant alone keeps its hot update.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { vitePlugin } from '../src/unplugin.js';
import { RESOLVED_VARIANT_TABLE_VIRTUAL_ID } from '../src/virtual-modules.js';
import { callHooks, removeTailwindProjects, tailwindProject } from './tailwind-project.js';

const APP = 'export const App = () => <div sz={{ p: 4 }} />;\n';
const STOCK = '@import "tailwindcss";\n';

afterEach(() => {
    removeTailwindProjects();
    vi.restoreAllMocks();
});

/**
 * A running dev server over a stock project.
 *
 * @param loaded - Whether its page loaded the table.
 * @returns The edit helper, and what the server was told and invalidated.
 */
async function devServer(loaded = true) {
    const root = tailwindProject('csszyx-variant-hmr-', {
        'src/index.css': STOCK,
        'src/App.tsx': APP,
    });
    vi.spyOn(process, 'cwd').mockReturnValue(root);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const call = callHooks(
        vitePlugin({ build: { cache: false }, production: { mangle: false } }) as unknown as Record<
            string,
            unknown
        >[],
    );
    await call('configResolved', { root, command: 'serve' });
    await call('buildStart');
    if (loaded) await call('load', RESOLVED_VARIANT_TABLE_VIRTUAL_ID);

    const sent: unknown[] = [];
    const invalidated: string[] = [];
    const graph = {
        getModuleById: (id: string) => ({ id }),
        invalidateModule(module_: { id: string }) {
            invalidated.push(module_.id);
        },
        getModulesByFile: () => undefined,
        invalidateAll() {},
    };
    const server = {
        config: { root },
        watcher: { emit() {} },
        ws: { send: (message: unknown) => sent.push(message) },
        moduleGraph: graph,
        environments: { client: { moduleGraph: graph } },
    };
    const edit = async (css: string) => {
        const file = join(root, 'src/index.css');
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, css, 'utf8');
        await call('hotUpdate', { type: 'update', file, modules: [], server });
    };
    return { edit, sent, invalidated };
}

describe('a variant that changes during a dev session', () => {
    it('reloads the table module and the page when a breakpoint changes', async () => {
        const dev = await devServer();

        await dev.edit(`${STOCK}@theme { --breakpoint-md: 52rem; }\n`);

        expect(dev.invalidated).toContain(RESOLVED_VARIANT_TABLE_VIRTUAL_ID);
        expect(dev.sent).toContainEqual({ type: 'full-reload' });
    }, 60_000);

    it('keeps the hot update for an edit that changes no variant', async () => {
        const dev = await devServer();

        await dev.edit(`${STOCK}.card { color: red; }\n`);

        expect(dev.sent).not.toContainEqual({ type: 'full-reload' });
    }, 60_000);

    it('reloads nothing while no page loaded the table (TASK-13.84)', async () => {
        const dev = await devServer(false);

        await dev.edit(`${STOCK}@theme { --breakpoint-md: 52rem; }\n`);

        expect(dev.invalidated).not.toContain(RESOLVED_VARIANT_TABLE_VIRTUAL_ID);
        expect(dev.sent).not.toContainEqual({ type: 'full-reload' });
    }, 60_000);

    it('hands the table on once the model opens, when the page asked first', async () => {
        const root = tailwindProject('csszyx-variant-early-', {
            'src/index.css': `${STOCK}@custom-variant w-hover (&:hover);\n`,
            'src/App.tsx': APP,
        });
        vi.spyOn(process, 'cwd').mockReturnValue(root);
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const call = callHooks(
            vitePlugin({
                build: { cache: false },
                production: { mangle: false },
            }) as unknown as Record<string, unknown>[],
        );
        // Before any model: the page gets no table yet.
        expect(await call('load', RESOLVED_VARIANT_TABLE_VIRTUAL_ID)).not.toContain(
            'registerVariantTable',
        );

        await call('configResolved', { root, command: 'serve' });
        await call('buildStart');

        // The variant a value could spell is said once the table is read.
        expect(warn.mock.calls.map(([line]) => String(line)).join('\n')).toContain('w-hover');
    }, 60_000);
});

describe('a page that asks for the table before the model opens (TASK-13.98)', () => {
    it('gets no table, and the table is read once the model opens', async () => {
        const root = tailwindProject('csszyx-variant-early-', {
            'src/index.css': `${STOCK}@custom-variant w-wide (&.wide);\n`,
            'src/App.tsx': APP,
        });
        vi.spyOn(process, 'cwd').mockReturnValue(root);
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const call = callHooks(
            vitePlugin({
                build: { cache: false },
                production: { mangle: false },
            }) as unknown as Record<string, unknown>[],
        );
        const early = await call('load', RESOLVED_VARIANT_TABLE_VIRTUAL_ID);
        expect(early).toContain('No variant table');
        expect(warn.mock.calls.flat().join('\n')).not.toContain('`w-wide:`');

        await call('configResolved', { root, command: 'serve' });
        expect(warn.mock.calls.flat().join('\n')).toContain('`w-wide:`');
        expect(await call('load', RESOLVED_VARIANT_TABLE_VIRTUAL_ID)).toContain(
            'registerVariantTable(',
        );
    }, 60_000);
});
