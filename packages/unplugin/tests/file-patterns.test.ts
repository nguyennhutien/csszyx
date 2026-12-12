import * as fs from 'node:fs';
import { createRequire } from 'node:module';
import * as os from 'node:os';
import * as path from 'node:path';

import { withPosixSeparators } from '@csszyx/compiler/posix-path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRng, fuzzBudget } from '../../core/tests/helpers/sz-fuzz.js';

import {
    expandFilePatterns,
    matchesAnyPattern,
    matchesPattern,
    normalizeFileId,
} from '../src/file-patterns.js';
import { createRootIgnoreMatcher } from '../src/root-ignore-matcher.js';

describe('file pattern helpers', () => {
    let root: string;

    beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'csszyx-patterns-'));
        fs.mkdirSync(path.join(root, 'src/generated'), { recursive: true });
        fs.mkdirSync(path.join(root, 'src/styles'), { recursive: true });
        fs.mkdirSync(path.join(root, 'node_modules/pkg'), { recursive: true });
        fs.writeFileSync(path.join(root, 'src/App.tsx'), 'export const App = 1;');
        fs.writeFileSync(path.join(root, 'src/generated/icons.tsx'), 'export const Icons = 1;');
        fs.writeFileSync(path.join(root, 'src/styles/theme.css'), '@theme {}');
        fs.writeFileSync(path.join(root, 'src/styles/extra.css'), '@theme {}');
        fs.writeFileSync(path.join(root, 'node_modules/pkg/theme.css'), '@theme {}');
    });

    afterEach(() => {
        fs.rmSync(root, { recursive: true, force: true });
    });

    it('retains an absolute literal alongside a glob during directory filtering', () => {
        const file = path.join(root, 'src/App.tsx');
        expect(expandFilePatterns(root, [file, 'src/styles/*.css'])).toEqual([
            file,
            path.join(root, 'src/styles/extra.css'),
            path.join(root, 'src/styles/theme.css'),
        ]);
    });

    it('normalizes bundler query suffixes and Windows separators', () => {
        expect(normalizeFileId('src\\App.tsx?import')).toBe('src/App.tsx');
    });

    it('keeps a `#` in a directory name, which Vite and webpack pass through verbatim', () => {
        expect(normalizeFileId('/work/c#d/src/App.tsx?import')).toBe('/work/c#d/src/App.tsx');
        expect(matchesPattern('/work/c#d/src/legacy/a.tsx', 'src/legacy/**', '/work/c#d')).toBe(
            true,
        );
        expect(matchesPattern('/work/c#d/src/a.tsx', 'src/a.tsx', '/work/c#d')).toBe(true);
    });

    it('matches RegExp filters against relative paths', () => {
        expect(matchesPattern(path.join(root, 'src/generated/icons.tsx'), /generated/, root)).toBe(
            true,
        );
    });

    it('matches simple glob filters against relative paths', () => {
        expect(
            matchesPattern(path.join(root, 'src/generated/icons.tsx'), 'src/generated/**', root),
        ).toBe(true);
        expect(matchesPattern(path.join(root, 'src/App.tsx'), 'src/generated/**', root)).toBe(
            false,
        );
    });

    it('matches arrays of include/exclude patterns', () => {
        expect(
            matchesAnyPattern(
                path.join(root, 'src/generated/icons.tsx'),
                ['src/components/**', /generated/],
                root,
            ),
        ).toBe(true);
    });

    it('expands literal and glob CSS scan patterns', () => {
        const files = expandFilePatterns(root, ['src/styles/theme.css', 'src/styles/*.css']).map(
            f => path.relative(root, f).replace(/\\/g, '/'),
        );

        expect(files).toEqual(['src/styles/extra.css', 'src/styles/theme.css']);
    });

    it('does not walk ignored build/dependency directories for glob expansion', () => {
        const files = expandFilePatterns(root, '**/*.css').map(f =>
            path.relative(root, f).replace(/\\/g, '/'),
        );

        expect(files).toContain('src/styles/theme.css');
        expect(files).not.toContain('node_modules/pkg/theme.css');
    });
});

// The docs send a plugin `exclude` to `csszyx check --ignore` as it is, so the
// two have to name the same files: one glob, one answer.
describe('a plugin glob reads as the check reads it', () => {
    const root = path.resolve('/repo');
    it.each([
        ['src/{a,b}/**', 'src/a/x.tsx', true],
        ['src/{a,b}/**', 'src/c/x.tsx', false],
        ['src/**/x.tsx', 'src/x.tsx', true],
        ['src/**/x.tsx', 'src/deep/er/x.tsx', true],
        ['src/[ab].tsx', 'src/a.tsx', true],
        ['src/[ab].tsx', 'src/c.tsx', false],
        ['**/*.stories.tsx', 'Button.stories.tsx', true],
        ['src/*.tsx', 'src/deep/x.tsx', false],
        ['src/?pp.tsx', 'src/app.tsx', true],
        ['src/.hidden/*', 'src/.hidden/x.ts', true],
        ['src/generated', 'src/generated/icons.tsx', true],
        ['src/generated', 'src/generated.tsx', false],
        ['./src/generated', 'src/generated/icons.tsx', true],
        ['src/+(a|b)/x.tsx', 'src/a/x.tsx', true],
        ['src/@(a|b)/x.tsx', 'src/b/x.tsx', true],
    ])('%s on %s is %s for both', (glob, file, expected) => {
        const absolute = path.join(root, file);
        expect(matchesPattern(absolute, glob, root)).toBe(expected);
        expect(createRootIgnoreMatcher(root, [glob]).ignoresFile(absolute)).toBe(expected);
    });

    // A Next dynamic route is a directory named with brackets. Written out, it
    // names that directory, as it did before the plugin read globs through
    // minimatch, where `[id]` is a class of one character.
    it.each([
        ['app/[id]/page.tsx', 'app/[id]/page.tsx', true],
        ['app/[id]/**', 'app/[id]/page.tsx', true],
        ['app/[id]', 'app/[id]/page.tsx', true],
        ['app/[...slug]/page.tsx', 'app/[...slug]/page.tsx', true],
        ['app/[id]/*.tsx', 'app/[id]/page.tsx', true],
    ])('reads %s as the path it spells on %s', (pattern, file, expected) => {
        expect(matchesPattern(path.join(root, file), pattern, root)).toBe(expected);
    });

    // A monorepo app names a sibling package from its own root.
    it.each([
        ['../../packages/ui/**', '/repo/packages/ui/src/Button.tsx', true],
        ['../../packages/ui/src/*.tsx', '/repo/packages/ui/src/Button.tsx', true],
        ['../shared/**', '/repo/apps/shared/a.tsx', true],
        ['../../packages/ui/**', '/repo/packages/other/a.tsx', false],
    ])('reads %s from the root on %s', (pattern, file, expected) => {
        expect(matchesPattern(file, pattern, '/repo/apps/web')).toBe(expected);
    });

    // An absolute glob names the path it spells, never that path under the root
    // too; a root's own brackets are characters, not a class.
    it.each([
        ['/app/components/**', '/app/app/components/Button.tsx', '/app', false],
        ['/app/components/**', '/app/components/Button.tsx', '/app', true],
        ['/src/**', '/repo/apps/web/src/a.ts', '/repo/apps/web', false],
        ['../ui/**', '/r/[x]/ui/a.tsx', '/r/[x]/web', true],
        ['../ui/**', '/r/x/ui/a.tsx', '/r/[x]/web', false],
        ['../ui/**', '/r/{a,b}/ui/a.tsx', '/r/{a,b}/web', true],
        ['../ui/**', '/r/a/ui/a.tsx', '/r/{a,b}/web', false],
        ['src/*/**', '/r/src/x.tsx', '/r', false],
    ])('reads %s on %s from %s as %s', (pattern, file, rootDir, expected) => {
        expect(matchesPattern(file, pattern, rootDir)).toBe(expected);
    });

    // One verdict per directory of every module id would grow with the app;
    // the plugin's memo starts over well before the shared matcher's default.
    it('keeps a small directory memo for module ids', () => {
        const clear = vi.spyOn(Map.prototype, 'clear');
        try {
            for (let n = 0; n < 3000; n++) {
                matchesPattern(path.join(root, `src/d${n}/x.tsx`), 'legacy/**', root);
            }
            expect(clear).toHaveBeenCalled();
        } finally {
            clear.mockRestore();
        }
    });

    it('keeps a negated glob matching nothing', () => {
        expect(matchesPattern(path.join(root, 'src/a.tsx'), '!src/*.tsx', root)).toBe(false);
    });

    it('matches an absolute glob against the absolute path', () => {
        const file = path.join(root, 'src/a/x.tsx');
        expect(matchesPattern(file, `${withPosixSeparators(root)}/src/{a,b}/**`, root)).toBe(true);
    });
});

// Property: the plugin reads a glob as fast-glob's own matcher (micromatch, an
// engine of its own, not the minimatch the plugin compiles) reads it: a file
// under the root by its path under it, a glob that leaves the root and an
// absolute one by the whole path, a pattern with brackets also with them
// taken literally, and a directory the walk would stop at taking what is below.
describe('a plugin glob against fast-glob on generated patterns', () => {
    const fastGlob = createRequire(
        createRequire(new URL('../../cli/package.json', import.meta.url)).resolve(
            'fast-glob/package.json',
        ),
    );
    const micromatch = fastGlob('micromatch') as {
        isMatch(file: string, pattern: string, options: { dot: boolean }): boolean;
        scan(pattern: string): { isGlob: boolean };
        braces(pattern: string, options: { expand: boolean; keepEscaping: boolean }): string[];
    };
    const names = ['src', 'a', 'b', 'legacy', '.hidden', 'x.tsx', 'y.ts', '[id]'];
    const globs = [
        '*',
        '**',
        '?.tsx',
        '{a,b}',
        '+(a|b)',
        '*.tsx',
        '@(x|y).ts',
        '[ab]',
        '[id]',
        'src',
    ];
    const roots = ['/repo/web', '/r/[x]/web'];

    /**
     * Whether micromatch, as fast-glob applies an ignore list, names `relative`.
     *
     * @param relative - A path with forward slashes.
     * @param pattern - The glob.
     * @returns True when the glob or a directory it stops at covers the path.
     */
    function covers(relative: string, pattern: string): boolean {
        // fast-glob expands braces first; each expansion stops on its own.
        return micromatch
            .braces(pattern, { expand: true, keepEscaping: true })
            .some(expansion => coversOne(relative, expansion));
    }

    /**
     * {@link covers} for a pattern with no braces.
     *
     * @param relative - A path with forward slashes.
     * @param pattern - The glob, braces expanded.
     * @returns True when the glob or a directory it stops at covers the path.
     */
    function coversOne(relative: string, pattern: string): boolean {
        if (micromatch.isMatch(relative, pattern, { dot: true })) return true;
        // A segment of escaped brackets only (`\\[id\\]`) names one directory.
        const last = pattern.slice(pattern.lastIndexOf('/') + 1).replace(/\\[[\]]/g, '');
        const stops = pattern.endsWith('/**') || !micromatch.scan(last).isGlob;
        const below = pattern.endsWith('/**') ? pattern.slice(0, -3) : pattern;
        const parts = relative.split('/');
        return (
            stops &&
            parts
                .slice(1)
                .some((_, i) =>
                    micromatch.isMatch(parts.slice(0, i + 1).join('/'), below, { dot: true }),
                )
        );
    }

    /**
     * The answer fast-glob's matcher gives, per the reading the plugin documents.
     *
     * @param file - Absolute file.
     * @param pattern - The glob as written.
     * @param root - The root.
     * @returns The expected answer.
     */
    function expected(file: string, pattern: string, root: string): boolean {
        // Brackets as the characters they are; a backslash is escaped first
        // so it cannot turn the escape it precedes back into a class.
        const literal = (text: string): string => text.replace(/[[\]\\]/g, '\\$&');
        const readings = /[[\]]/.test(pattern) ? [pattern, literal(pattern)] : [pattern];
        const relative = path.posix.relative(root, file);
        const under = relative !== '' && !relative.startsWith('../');
        return readings.some(reading => {
            if (path.posix.isAbsolute(reading))
                return micromatch.isMatch(file, reading, { dot: true });
            if (under) return covers(relative, reading);
            const escapedRoot = literal(root);
            // The whole path as written serves a glob such as `**/legacy/**`;
            // any other relative glob cannot name a path that starts with `/`.
            return (
                (reading.startsWith('**') && micromatch.isMatch(file, reading, { dot: true })) ||
                micromatch.isMatch(file, path.posix.join(escapedRoot, reading), { dot: true })
            );
        });
    }

    /**
     * The first choice whose share bound lies above `roll`.
     *
     * @param roll - A draw in `[0, 1)`.
     * @param choices - Cumulative bounds, ascending, the last one 1.
     * @returns The chosen value.
     */
    function share<T>(roll: number, choices: Array<[number, () => T]>): T {
        return (choices.find(([bound]) => roll < bound) ?? choices[choices.length - 1])?.[1]() as T;
    }

    it('answers alike', () => {
        const { seed, cases } = fuzzBudget(20_000);
        const rand = createRng(seed);
        const pick = <T>(list: readonly T[]): T => list[Math.floor(rand() * list.length)] as T;
        const segments = (from: readonly string[], least = 1): string =>
            Array.from({ length: least + Math.floor(rand() * 4) }, () => pick(from)).join('/');
        const differ: string[] = [];
        for (let n = 0; n < cases; n++) {
            const root = pick(roots);
            const glob = share(rand(), [
                [0.6, () => segments(globs)],
                [0.8, () => `../${segments(globs)}`],
                [1, () => `/repo/${segments(globs)}`],
            ]);
            // A glob with two bracket segments is read literally or as classes
            // as a whole (TASK-1.18 has the per-segment mix). A globstar after
            // a segment spelled like a file name (`*.tsx/**`) is a directory
            // nobody names that way, and there micromatch lets `**` match
            // nothing after the file itself (TASK-1.18 too).
            let directory = glob;
            while (directory.endsWith('/**')) directory = directory.slice(0, -3);
            const named = directory.slice(directory.lastIndexOf('/') + 1);
            if (
                !micromatch.scan(glob).isGlob ||
                (glob.match(/\[/g)?.length ?? 0) > 1 ||
                (directory !== glob && named.includes('.ts'))
            ) {
                continue;
            }
            const where = rand();
            const dirs = rand() < 0.2 ? '' : segments(names);
            const name = pick(['x.tsx', 'y.ts', 'a.tsx', '[id].tsx']);
            const file = share(where, [
                [0.6, () => path.posix.join(root, dirs, name)],
                [0.85, () => path.posix.join(root, '..', dirs, name)],
                [1, () => path.posix.join('/elsewhere', dirs, name)],
            ]);
            if (matchesPattern(file, glob, root) !== expected(file, glob, root)) {
                differ.push(`${glob} on ${file} from ${root}`);
            }
        }
        expect(differ, `seed ${seed}`).toEqual([]);
    });
});
