/**
 * bin.ts check action end-to-end: `csszyx check --files a b c`, which is how a
 * git hook hands over `{staged_files}` and a shell expands `src/*.tsx`. One bin
 * dispatch per file (see bin-dispatch-migrate.test.ts for why).
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

const ORIGINAL_ARGV = process.argv;
let cwd: string;

afterEach(() => {
    process.argv = ORIGINAL_ARGV;
    if (cwd) rmSync(cwd, { recursive: true, force: true });
    process.exitCode = undefined;
    vi.restoreAllMocks();
});

describe('bin check dispatch with several --files paths (real command)', () => {
    it('checks each path up to the next option, and a repeated flag', async () => {
        const logs: string[] = [];
        const record = (...parts: unknown[]) => {
            logs.push(parts.join(' '));
        };
        vi.spyOn(console, 'log').mockImplementation(record);
        vi.spyOn(console, 'error').mockImplementation(record);
        cwd = mkdtempSync(join(tmpdir(), 'csszyx-bin-check-staged-'));
        mkdirSync(join(cwd, 'src'));
        for (const name of ['One', 'Two', 'Three', 'Four', 'Five', 'Left']) {
            writeFileSync(
                join(cwd, `src/${name}.tsx`),
                `export const ${name} = () => <div sz={{ pading: 4 }} />;`,
            );
        }

        process.argv = [
            'node',
            'csszyx',
            'check',
            ...['--files', 'src/One.tsx', 'src/Two.tsx', 'src/Three.tsx'],
            ...['--cwd', cwd],
            ...['--files=src/Four.tsx', 'src/Five.tsx'],
        ];
        await import('../src/bin.js?scenario=check-staged-files');
        // `process.exitCode` is reset in afterEach and set when the command
        // completes: see bin-dispatch-check.test.ts for why a fixed sleep is not.
        for (let waited = 0; waited < 10_000 && process.exitCode === undefined; waited += 25) {
            await new Promise(resolve => setTimeout(resolve, 25));
        }

        const out = logs.join('\n');
        for (const name of ['One', 'Two', 'Three', 'Four', 'Five']) {
            expect(out).toContain(`${name}.tsx`);
        }
        expect(out).not.toContain('Left.tsx');
        expect(process.exitCode).toBe(1);
    }, 15000);
});
