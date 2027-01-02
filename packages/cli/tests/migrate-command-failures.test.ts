/**
 * What `csszyx migrate` does when the job cannot be done as asked.
 *
 * Migrate reads every candidate file before it migrates any and asks the
 * engine once, so a single file the process cannot open is in a position to
 * cost the whole run rather than itself. And an install with no engine has
 * nothing to fall back to, so the sentence naming the package to add is the
 * only help there is — worth nothing if it arrives as a stack trace.
 *
 * The command already fails soft when the glob scan throws. These hold the
 * same bar for the two failures a user is most likely to meet.
 */
import fs, {
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { migrate } from '../src/commands/migrate.js';

const control = vi.hoisted(() => ({
    unavailable: false,
    other: false,
    html: false,
    htmlUnavailable: false,
    htmlNonError: false,
    missingNormalized: false,
}));

vi.mock('@csszyx/compiler/migrate', async importOriginal => {
    const actual = await importOriginal<typeof import('@csszyx/compiler/migrate')>();
    return {
        ...actual,
        migrateRustBatch: (...args: Parameters<typeof actual.migrateRustBatch>) => {
            // Standing in for a platform with no `@csszyx/core-<platform>`
            // package. The real thing cannot be reached on a machine that has
            // one, and this is the branch a user on an uncovered platform
            // takes on their first run.
            if (control.unavailable) {
                throw new actual.RustMigrateUnavailableError({
                    form: 'not-installed',
                    packageName: '@csszyx/core-sunos-x64',
                });
            }
            if (control.other) throw new Error('the engine refused the resolution map');
            const results = actual.migrateRustBatch(...args);
            if (control.missingNormalized) {
                for (const result of results) delete result.stats.szKeysNormalized;
            }
            return results;
        },
        migrateRustHtml: (...args: Parameters<typeof actual.migrateRustHtml>) => {
            if (control.htmlUnavailable) {
                throw new actual.RustMigrateUnavailableError({
                    form: 'not-installed',
                    packageName: '@csszyx/core-sunos-x64',
                });
            }
            if (control.htmlNonError) throw 'the engine said no';
            if (control.html) throw new Error('the engine refused the markup');
            return actual.migrateRustHtml(...args);
        },
    };
});

const tempDirs: string[] = [];

/**
 * A project with two migratable files, so "the run stopped" is visible as
 * files left alone rather than as a count.
 *
 * @returns The project directory.
 */
function fixture(): string {
    const cwd = mkdtempSync(join(tmpdir(), 'csszyx-migrate-fail-'));
    tempDirs.push(cwd);
    mkdirSync(join(cwd, 'src'));
    writeFileSync(
        join(cwd, 'src/Alpha.tsx'),
        'export const Alpha = () => <div className="p-4">a</div>;\n',
    );
    writeFileSync(
        join(cwd, 'src/Beta.tsx'),
        'export const Beta = () => <div className="m-2">b</div>;\n',
    );
    return cwd;
}

/**
 * @returns The lines the command printed, all of which go through console.log.
 */
function mute(): string[] {
    const logs: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...parts: unknown[]) => {
        logs.push(parts.join(' '));
    });
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
    return logs;
}

afterEach(() => {
    for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
    control.unavailable = false;
    control.other = false;
    control.html = false;
    control.htmlUnavailable = false;
    control.htmlNonError = false;
    control.missingNormalized = false;
    process.exitCode = undefined;
    vi.restoreAllMocks();
});

describe('an install with no native engine', () => {
    it('keeps a changed file when the engine omitted its optional normalized-key count', async () => {
        control.missingNormalized = true;
        const logs = mute();
        const cwd = fixture();
        const file = join(cwd, 'src/Alpha.tsx');
        writeFileSync(file, 'export const A = () => <div sz={{ padding: 4 }} />;');
        await migrate({ cwd, keysOnly: true, dryRun: true });
        expect(logs.join('\n')).toContain('0 sz key(s) normalized');
        expect(readFileSync(file, 'utf8')).toContain('padding: 4');
    });
    it('says which package to install instead of throwing at the caller', async () => {
        control.unavailable = true;
        const logs = mute();
        const cwd = fixture();

        await expect(migrate({ cwd })).resolves.toBeUndefined();

        const printed = logs.join('\n');
        expect(printed).toContain(
            '[csszyx] native-migrate-unavailable:\n' +
                '  `@csszyx/core-sunos-x64` is not installed, so migrate cannot run.\n' +
                '  help: reinstall without skipping optional dependencies, which installs `@csszyx/core-sunos-x64` with `@csszyx/core`.',
        );
        // The message is the whole value of this path; a stack frame in the
        // output means the crash dump came back.
        expect(printed).not.toContain('at migrateRustBatch');
    });

    it('exits non-zero, so a script does not read the stop as a clean run', async () => {
        control.unavailable = true;
        mute();

        await migrate({ cwd: fixture() });

        expect(process.exitCode).toBe(1);
    });

    it('does not swallow an engine failure that is something else', async () => {
        // The guard exists for the one failure migrate can explain. Anything
        // else reaching it quietly would turn a real fault into a clean run.
        control.other = true;
        mute();

        await expect(migrate({ cwd: fixture() })).rejects.toThrow('refused the resolution map');
    });

    it('leaves every file exactly as it found it', async () => {
        control.unavailable = true;
        mute();
        const cwd = fixture();

        await migrate({ cwd });

        expect(readFileSync(join(cwd, 'src/Alpha.tsx'), 'utf8')).toContain('className="p-4"');
        expect(readFileSync(join(cwd, 'src/Beta.tsx'), 'utf8')).toContain('className="m-2"');
    });
});

describe('one file the process cannot read', () => {
    /**
     * Fail the read of one path and let every other read through.
     *
     * Spied rather than made unreadable on disk: `chmod 000` does not stop
     * root, and the container this suite also runs in is root, so the
     * permission itself would be a no-op there while passing on a laptop.
     *
     * @param endsWith - The path suffix to refuse.
     */
    function refuseReadOf(endsWith: string): void {
        const real = fs.readFileSync;
        vi.spyOn(fs, 'readFileSync').mockImplementation(((
            path: fs.PathOrFileDescriptor,
            options,
        ) => {
            if (String(path).endsWith(endsWith)) {
                const error: NodeJS.ErrnoException = new Error(
                    `EACCES: permission denied, open '${String(path)}'`,
                );
                error.code = 'EACCES';
                throw error;
            }
            return real(path, options);
        }) as typeof fs.readFileSync);
    }

    it('migrates every other file rather than losing the whole run', async () => {
        const logs = mute();
        const cwd = fixture();
        refuseReadOf('Beta.tsx');

        await expect(migrate({ cwd })).resolves.toBeUndefined();

        expect(readFileSync(join(cwd, 'src/Alpha.tsx'), 'utf8')).toContain('sz={{');
        expect(logs.join('\n')).not.toContain('at ');
    });

    it('names the file it skipped and why', async () => {
        const logs = mute();
        const cwd = fixture();
        refuseReadOf('Beta.tsx');

        await migrate({ cwd });

        const printed = logs.join('\n');
        expect(printed).toContain('Beta.tsx');
        expect(printed).toContain('EACCES');
    });
});

describe('one HTML file the engine refuses', () => {
    /**
     * A project holding markup alongside components.
     *
     * The HTML file is migrated on its own path, outside the batching the JSX
     * files go through, and that path had no guard: an engine that threw for
     * markup escaped the whole command, so the files already rewritten were
     * never summarised and the caller saw a stack trace instead of an exit
     * code it could branch on.
     *
     * @returns The project directory.
     */
    function withMarkup(): string {
        const cwd = fixture();
        writeFileSync(join(cwd, 'src/page.html'), '<div class="p-4">markup</div>\n');
        return cwd;
    }

    it('names the file and finishes the run', async () => {
        control.html = true;
        const logs = mute();
        const cwd = withMarkup();

        await expect(migrate({ cwd })).resolves.toBeUndefined();

        const printed = logs.join('\n');
        expect(printed).toContain('page.html');
        expect(printed).toContain('refused the markup');
    });

    it('still migrates the files it can', async () => {
        control.html = true;
        mute();
        const cwd = withMarkup();

        await migrate({ cwd });

        expect(readFileSync(join(cwd, 'src/Alpha.tsx'), 'utf8')).toContain('sz=');
        expect(readFileSync(join(cwd, 'src/page.html'), 'utf8')).toContain('class="p-4"');
    });

    it('exits non-zero so a script does not read it as a clean run', async () => {
        control.html = true;
        mute();

        await migrate({ cwd: withMarkup() });

        expect(process.exitCode).toBe(1);
    });
});

describe('markup that meets an engine which cannot run at all', () => {
    /**
     * @returns A project holding markup alongside components.
     */
    function withMarkup(): string {
        const cwd = fixture();
        writeFileSync(join(cwd, 'src/page.html'), '<div class="p-4">markup</div>\n');
        return cwd;
    }

    it('stops the command rather than blaming the file', async () => {
        // An install with no engine is not a property of one HTML file, and
        // charging it to that file would report the rest as migrated when
        // nothing could have been.
        control.htmlUnavailable = true;
        const logs = mute();

        await expect(migrate({ cwd: withMarkup() })).resolves.toBeUndefined();

        const printed = logs.join('\n');
        expect(printed).toContain('[csszyx] native-migrate-unavailable:');
        expect(printed).not.toContain('Could not migrate src/page.html');
    });

    it('puts a thrown value that is not an Error in the reason', async () => {
        control.htmlNonError = true;
        const logs = mute();

        await migrate({ cwd: withMarkup() });

        expect(logs.join('\n')).toContain('the engine said no');
    });
});

describe('a folder that is not there', () => {
    it.each([
        ['does not exist', 'nope'],
        ['is a file', 'src/Alpha.tsx'],
    ])('refuses one that %s, and writes nothing', async (_name, dir) => {
        const logs = mute();
        const cwd = fixture();
        const before = readdirSync(cwd).sort();

        await migrate({ cwd: join(cwd, dir) });

        // The message writes the path with `/`, on Windows too.
        const shown = join(cwd, dir).replaceAll('\\', '/');
        expect(logs.join('\n')).toContain(`\`${shown}\` is not a directory`);
        expect(process.exitCode).toBe(1);
        expect(readdirSync(cwd).sort()).toEqual(before);
    });
});
