/**
 * A prefixed project lowers its files twice: once without the prefix, to find
 * the stylesheets, and once with it. A provider module reads the same in both
 * passes, so the run reads and parses each one once.
 */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { check } from '../src/commands/check.js';
import { linkTailwind } from './link-tailwind.js';

const caches = vi.hoisted(() => new Set<unknown>());

vi.mock('@csszyx/unplugin/next-prebuild', async importActual => {
    const actual = await importActual<typeof import('@csszyx/unplugin/next-prebuild')>();
    return {
        ...actual,
        resolveNextCrossModule: (input: Parameters<typeof actual.resolveNextCrossModule>[0]) => {
            caches.add(input.modules);
            return actual.resolveNextCrossModule(input);
        },
    };
});

const roots: string[] = [];

afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
    process.exitCode = undefined;
    caches.clear();
    vi.restoreAllMocks();
});

describe('csszyx check in a prefixed project', () => {
    it('reads the provider modules once across both passes', async () => {
        const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'csszyx-check-provider-cache-')));
        roots.push(root);
        linkTailwind(root);
        writeFileSync(path.join(root, 'package.json'), '{"name":"fixture"}\n', 'utf8');
        mkdirSync(path.join(root, 'src'));
        writeFileSync(path.join(root, 'src/app.css'), '@import "tailwindcss" prefix(tw);\n');
        writeFileSync(path.join(root, 'src/tokens.ts'), 'export const card = { p: 4 };\n');
        writeFileSync(
            path.join(root, 'src/Card.tsx'),
            "import { card } from './tokens';\nexport const Card = () => <div sz={card} />;\n",
        );
        vi.spyOn(console, 'log').mockImplementation(() => {});
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        vi.spyOn(console, 'error').mockImplementation(() => {});

        await check({ cwd: root });

        expect(caches.size).toBe(1);
        expect([...caches][0]).toBeInstanceOf(Map);
    }, 60_000);
});
