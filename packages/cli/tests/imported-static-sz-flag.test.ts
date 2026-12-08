/**
 * The `--imported-static-sz` pair is passed on only when the command line
 * writes it: cac reads the `--no-` form as a default of `true`, and that
 * default must not override, or disagree with, `csszyx.config`.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { givenImportedStaticSz } from '../src/imported-static-sz-flag.js';

const binEntry = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dist/bin.mjs');

describe('the flag on the built binary', () => {
    // The helper alone cannot show that `bin.ts` hands it the command line:
    // passing cac's value straight through would warn on every run of a
    // project whose csszyx.config turns the setting off.
    it.each([
        ['warns nothing when no flag is written', [], false],
        ['warns when a written flag disagrees with csszyx.config', ['--imported-static-sz'], true],
    ])('%s', (_name, flags, warns) => {
        const root = mkdtempSync(path.join(tmpdir(), 'csszyx-cli-flag-'));
        try {
            mkdirSync(path.join(root, 'app'));
            writeFileSync(path.join(root, 'package.json'), '{"type":"module"}');
            writeFileSync(
                path.join(root, 'csszyx.config.js'),
                'export default { importedStaticSz: false };\n',
            );
            writeFileSync(
                path.join(root, 'app/page.tsx'),
                'export default function P() { return <div sz={{ p: 4 }} />; }\n',
            );
            const run = spawnSync(
                process.execPath,
                [binEntry, 'next-prebuild', '--cwd', root, '--json', ...flags],
                { encoding: 'utf8' },
            );
            expect(run.status).toBe(0);
            expect(`${run.stdout}${run.stderr}`.includes('in csszyx.config and')).toBe(warns);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });
});

describe('givenImportedStaticSz', () => {
    it('passes the value on when either flag is written', () => {
        expect(givenImportedStaticSz(false, ['node', 'csszyx', '--no-imported-static-sz'])).toBe(
            false,
        );
        expect(givenImportedStaticSz(true, ['node', 'csszyx', '--imported-static-sz'])).toBe(true);
        expect(givenImportedStaticSz(false, ['node', 'csszyx', '--imported-static-sz=false'])).toBe(
            false,
        );
    });

    it('reads the camelCase spellings cac accepts too', () => {
        for (const arg of [
            '--importedStaticSz',
            '--no-importedStaticSz',
            '--importedStaticSz=false',
        ]) {
            expect(givenImportedStaticSz(false, ['node', 'csszyx', arg])).toBe(false);
        }
    });

    it('leaves it unset when neither is written, whatever cac defaulted it to', () => {
        expect(givenImportedStaticSz(true, ['node', 'csszyx', 'next-prebuild'])).toBeUndefined();
        expect(
            givenImportedStaticSz(true, ['node', 'csszyx', '--imported-static-sz-extra']),
        ).toBeUndefined();
    });
});
