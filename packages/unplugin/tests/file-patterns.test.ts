import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { withPosixSeparators } from '@csszyx/compiler/posix-path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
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

    it('keeps a negated glob matching nothing', () => {
        expect(matchesPattern(path.join(root, 'src/a.tsx'), '!src/*.tsx', root)).toBe(false);
    });

    it('matches an absolute glob against the absolute path', () => {
        const file = path.join(root, 'src/a/x.tsx');
        expect(matchesPattern(file, `${withPosixSeparators(root)}/src/{a,b}/**`, root)).toBe(true);
    });
});

// Property: on any pattern without a bracket (which the plugin also reads
// literally, for a Next route), the plugin names the files the check names.
describe('a plugin glob and check --ignore on generated patterns', () => {
    const root = path.resolve('/repo');
    const names = ['src', 'a', 'b', 'legacy', '.hidden', 'x.tsx', 'y.ts', 'a.tsx'];
    const globs = ['*', '**', '?.tsx', '{a,b}', '+(a|b)', '*.tsx', '@(x|y).ts', 'src', 'legacy'];

    it('answers alike', () => {
        const { seed, cases } = fuzzBudget(3000);
        const rand = createRng(seed);
        const pick = <T>(list: readonly T[]): T => list[Math.floor(rand() * list.length)] as T;
        const segments = (from: readonly string[]): string =>
            Array.from({ length: 1 + Math.floor(rand() * 4) }, () => pick(from)).join('/');
        const differ: string[] = [];
        for (let n = 0; n < cases; n++) {
            const glob = segments(rand() < 0.7 ? globs : names);
            const file = path.join(root, segments(names));
            if (
                matchesPattern(file, glob, root) !==
                createRootIgnoreMatcher(root, [glob]).ignoresFile(file)
            ) {
                differ.push(`${glob} on ${file}`);
            }
        }
        expect(differ, `seed ${seed}`).toEqual([]);
    });
});
