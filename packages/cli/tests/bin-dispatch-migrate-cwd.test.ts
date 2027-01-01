/**
 * bin.ts migrate action end-to-end: `csszyx migrate <dir> --cwd <root>` reads
 * a relative folder from `--cwd`, as `check` does, and never from the folder
 * the shell is in. One bin dispatch per file (see bin-dispatch-migrate.test.ts
 * for why).
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

const ORIGINAL_ARGV = process.argv;
let root: string;

afterEach(() => {
    process.argv = ORIGINAL_ARGV;
    if (root) rmSync(root, { recursive: true, force: true });
    vi.restoreAllMocks();
});

describe('bin migrate dispatch with a relative folder (real command)', () => {
    it('migrates the folder under --cwd, not the one under the shell', async () => {
        vi.spyOn(console, 'log').mockImplementation(() => {});
        vi.spyOn(console, 'info').mockImplementation(() => {});
        root = mkdtempSync(join(tmpdir(), 'csszyx-bin-mig-cwd-'));
        const source = 'export const A = () => <div className="p-4" />;\n';
        for (const place of ['shell', 'project']) {
            mkdirSync(join(root, place, 'src'), { recursive: true });
            writeFileSync(join(root, place, 'src/A.tsx'), source);
        }
        const migrated = (place: string): boolean =>
            readFileSync(join(root, place, 'src/A.tsx'), 'utf8').includes('sz={{ p: 4 }}');

        vi.spyOn(process, 'cwd').mockReturnValue(join(root, 'shell'));
        process.argv = ['node', 'csszyx', 'migrate', 'src', '--cwd', join(root, 'project')];
        await import('../src/bin.js?scenario=migrate-relative-dir');
        for (let waited = 0; waited < 10_000; waited += 25) {
            if (migrated('project') || migrated('shell')) break;
            await new Promise(resolve => setTimeout(resolve, 25));
        }

        expect(migrated('project')).toBe(true);
        expect(migrated('shell')).toBe(false);
    }, 15000);
});
