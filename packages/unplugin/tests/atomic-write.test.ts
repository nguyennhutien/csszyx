/**
 * `atomicWriteFileSync` stages each write under a fresh name and renames it
 * over the target (TASK-13.97). A name that is already there is refused, not
 * written through and not removed; a write that fails after the file was
 * made leaves nothing behind.
 */
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

/** Set to make the next write fail after it made its file, as a full disk does. */
let failNextWrite = false;

vi.mock('node:crypto', () => ({ randomUUID: () => 'fixed-uuid' }));
vi.mock('node:fs', async importOriginal => {
    const real = await importOriginal<typeof import('node:fs')>();
    return {
        ...real,
        writeFileSync(...args: Parameters<typeof real.writeFileSync>) {
            if (failNextWrite) {
                failNextWrite = false;
                // The file is made, then the disk fills.
                real.writeFileSync(...args);
                throw Object.assign(new Error('ENOSPC: no space left on device'), {
                    code: 'ENOSPC',
                });
            }
            return real.writeFileSync(...args);
        },
    };
});

const { atomicWriteFileSync } = await import('../src/atomic-write.js');

const dirs: string[] = [];

afterEach(() => {
    vi.restoreAllMocks();
    failNextWrite = false;
    for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

/**
 * A scratch directory, with `Date.now` fixed so the staging name is known.
 *
 * @returns The directory and the staging name a write of `out.mjs` uses.
 */
function scratch(): { dir: string; staging: string } {
    const dir = fs.mkdtempSync(join(tmpdir(), 'csszyx-atomic-'));
    dirs.push(dir);
    vi.spyOn(Date, 'now').mockReturnValue(1);
    return { dir, staging: join(dir, `.tmp-out.mjs-${process.pid}-1-fixed-uuid`) };
}

describe('atomicWriteFileSync', () => {
    it('refuses a link planted at its staging name, and leaves it there', () => {
        const { dir, staging } = scratch();
        fs.writeFileSync(join(dir, 'victim.txt'), 'kept');
        fs.symlinkSync(join(dir, 'victim.txt'), staging);

        expect(() => atomicWriteFileSync(join(dir, 'out.mjs'), 'new')).toThrow(/EEXIST/);
        expect(fs.readFileSync(join(dir, 'victim.txt'), 'utf8')).toBe('kept');
        expect(fs.lstatSync(staging).isSymbolicLink()).toBe(true);
        expect(fs.existsSync(join(dir, 'out.mjs'))).toBe(false);
    });

    it('removes its staging file when the write fails after making it', () => {
        const { dir } = scratch();
        failNextWrite = true;

        expect(() => atomicWriteFileSync(join(dir, 'out.mjs'), 'new')).toThrow(/ENOSPC/);
        expect(fs.readdirSync(dir)).toEqual([]);
    });

    it('replaces a link at the target instead of writing through it', () => {
        const { dir } = scratch();
        fs.writeFileSync(join(dir, 'victim.txt'), 'kept');
        fs.symlinkSync(join(dir, 'victim.txt'), join(dir, 'out.mjs'));

        atomicWriteFileSync(join(dir, 'out.mjs'), 'new');
        expect(fs.readFileSync(join(dir, 'victim.txt'), 'utf8')).toBe('kept');
        expect(fs.lstatSync(join(dir, 'out.mjs')).isSymbolicLink()).toBe(false);
        expect(fs.readFileSync(join(dir, 'out.mjs'), 'utf8')).toBe('new');
    });
});

describe('the .csszyx/ writers (TASK-13.97)', async () => {
    const { ensureMangleRuntimeFile, ensureUnservedRuntimeFile } = await import(
        '../src/mangle-runtime-file.js'
    );
    const { writeMergeRegistrationModule, mergeRegistrationPath, mergeTablePath } = await import(
        '../src/merge-registration.js'
    );
    const { createMergeSignatureTable } = await import('../src/merge-signature.js');
    const { _resetThemeGroupsFileCache, ensureThemeGroupsFile } = await import(
        '../src/theme-groups-file.js'
    );

    /**
     * A project with a victim file, and a link to it at each name given.
     *
     * @param names - Paths under the root to plant a link at.
     * @returns The root.
     */
    function planted(names: (root: string) => string[]): string {
        const root = fs.mkdtempSync(join(tmpdir(), 'csszyx-writers-'));
        dirs.push(root);
        fs.mkdirSync(join(root, '.csszyx'));
        fs.writeFileSync(join(root, 'victim.txt'), 'kept');
        for (const name of names(root)) fs.symlinkSync(join(root, 'victim.txt'), name);
        return root;
    }

    const staged = (target: string): string => `${target}.${process.pid}.tmp`;

    it('writes no runtime module through a link at its old staging name', () => {
        const root = planted(r => [
            staged(join(r, '.csszyx/unserved-runtime.mjs')),
            staged(join(r, '.csszyx/mangle-runtime.mjs')),
        ]);
        expect(ensureUnservedRuntimeFile(join(root, '.csszyx'))).not.toBeNull();
        expect(ensureMangleRuntimeFile(join(root, '.csszyx'), '--g-', false)).not.toBeNull();
        expect(fs.readFileSync(join(root, 'victim.txt'), 'utf8')).toBe('kept');
    });

    it('writes no merge registration through a link at its old staging name', () => {
        const root = planted(r => [
            staged(mergeRegistrationPath(r, 'esm')),
            staged(mergeRegistrationPath(r, 'cjs')),
            staged(mergeTablePath(r)),
        ]);
        writeMergeRegistrationModule(
            root,
            [],
            createMergeSignatureTable([], () => null),
        );
        expect(fs.readFileSync(join(root, 'victim.txt'), 'utf8')).toBe('kept');
    });

    it('replaces a link at the theme groups file instead of writing through it', () => {
        const root = planted(r => [join(r, '.csszyx/theme-groups.mjs')]);
        fs.writeFileSync(join(root, 'app.css'), '@theme { --color-brand: red; }');
        _resetThemeGroupsFileCache(root);
        const { file } = ensureThemeGroupsFile(root, join(root, '.csszyx'));
        expect(file).toBe(join(root, '.csszyx/theme-groups.mjs'));
        expect(fs.readFileSync(join(root, 'victim.txt'), 'utf8')).toBe('kept');
        _resetThemeGroupsFileCache(root);
    });
});
