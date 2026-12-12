/**
 * The ignore patterns of the Next commands, matched against paths under a root.
 *
 * The command line and the loader both ask this question, and a second matcher
 * that read `legacy/**` differently would let a stylesheet vote in one lane and
 * not in the other.
 */
import { join } from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { createRootIgnoreMatcher } from '../src/root-ignore-matcher.js';

const ROOT = join('/', 'work', 'app');

describe('createRootIgnoreMatcher', () => {
    it.each([
        ['legacy/old.css', true],
        ['legacy/nested/deep/new.css', true],
        ['legacy', true],
        ['app/globals.css', false],
        ['app/legacy.css', false],
        ['.hidden/file.css', true],
    ])('%s -> %s', (relative, expected) => {
        const { ignoresFile: isIgnored } = createRootIgnoreMatcher(ROOT, [
            'legacy/**',
            '.hidden/**',
        ]);

        expect(isIgnored(join(ROOT, relative))).toBe(expected);
    });

    // Measured against fast-glob 3.3.3, which reads the same list for the source
    // scan; `packages/cli/tests/ignore-matcher-parity.test.ts` runs the two side
    // by side. A pattern reaches below a directory it matches only when it ends
    // in `/**` or its last segment is static.
    it.each([
        ['legacy', 'legacy/old.css', true],
        ['legacy', 'legacy/nested/deep/new.css', true],
        ['./legacy/**', 'legacy/old.css', true],
        ['**/__skip__', 'src/__skip__/inner/file.css', true],
        ['l*/nested', 'legacy/nested/deep/new.css', true],
        ['{legacy,docs}', 'docs/sub/f.css', true],
        ['legacy/*', 'legacy/old.css', true],
        ['legacy/*', 'legacy/nested/new.css', false],
        ['leg*', 'legacy/old.css', false],
        ['legacy/', 'legacy/old.css', false],
    ])('%s on %s -> %s', (pattern, relative, expected) => {
        expect(createRootIgnoreMatcher(ROOT, [pattern]).ignoresFile(join(ROOT, relative))).toBe(
            expected,
        );
    });

    it('answers the same for a path it has seen before', () => {
        // Verdicts for directories are remembered: files share their ancestors.
        const { ignoresFile: isIgnored } = createRootIgnoreMatcher(ROOT, ['legacy']);
        const first = [
            isIgnored(join(ROOT, 'legacy/a/b.css')),
            isIgnored(join(ROOT, 'app/a/b.css')),
        ];
        const again = [
            isIgnored(join(ROOT, 'legacy/a/c.css')),
            isIgnored(join(ROOT, 'app/a/c.css')),
        ];

        expect(first).toEqual([true, false]);
        expect(again).toEqual([true, false]);
    });

    // A directory is pruned only when nothing under it can be kept.
    it.each([
        ['legacy', 'legacy', true],
        ['legacy/**', 'legacy', true],
        ['legacy/**', 'legacy/deep', true],
        ['{legacy,docs}', 'docs/sub', true],
        ['legacy/*', 'legacy/deep', false],
        ['legacy/*', 'legacy', false],
        ['leg*', 'legacy', false],
        ['docs/*', 'docs/sub', false],
    ])('%s covers the tree at %s -> %s', (pattern, directory, expected) => {
        expect(createRootIgnoreMatcher(ROOT, [pattern]).coversTree(join(ROOT, directory))).toBe(
            expected,
        );
    });

    it('does not read a directory pattern as covering a sibling that shares its prefix', () => {
        const { ignoresFile: isIgnored } = createRootIgnoreMatcher(ROOT, ['legacy']);

        expect(isIgnored(join(ROOT, 'legacy-next/old.css'))).toBe(false);
    });

    it('answers the same after the directory memo fills and starts over', () => {
        // A watcher lives for the whole session, so the memo is bounded rather
        // than left to grow with every directory it is ever shown. Every answer
        // is checked, the ones given while it fills and starts over included,
        // then each directory is asked again once it is gone from the memo.
        const { ignoresFile: isIgnored } = createRootIgnoreMatcher(ROOT, ['legacy']);
        const directories = Array.from({ length: 50_002 }, (_, index) => `app/d${index}`);
        const ask = () => directories.filter(dir => isIgnored(join(ROOT, dir, 'x.css')));

        expect(ask()).toEqual([]);
        expect(ask()).toEqual([]);
        expect(isIgnored(join(ROOT, 'legacy/deep/x.css'))).toBe(true);
    });

    it('refuses a negated pattern rather than ignore everything else', () => {
        // Each pattern is matched on its own, so `!legacy/keep.css` would match
        // every path but that one, the app's real entry included.
        expect(() => createRootIgnoreMatcher(ROOT, ['legacy/**', '!legacy/keep.css'])).toThrow(
            expect.objectContaining({
                code: 'ignore-pattern-negated',
                args: { pattern: '!legacy/keep.css' },
                message:
                    '[csszyx] ignore-pattern-negated:\n' +
                    '  The ignore pattern `!legacy/keep.css` is negated, and an ignore list cannot take one, so csszyx stops.\n' +
                    '  help: narrow the pattern that covers too much, so that nothing has to be taken back out.\n' +
                    '  note: each pattern only adds paths to leave out.\n' +
                    '  docs: https://csszyx.com/e/ignore-pattern-negated',
            }),
        );
    });

    it('never matches the root itself or a path outside it', () => {
        const { ignoresFile: isIgnored } = createRootIgnoreMatcher(ROOT, ['**']);

        expect(isIgnored(ROOT)).toBe(false);
        expect(isIgnored(join('/', 'work', 'other', 'legacy', 'old.css'))).toBe(false);
    });

    it('reads a backslash in a pattern as an escape, the way the source glob does', () => {
        // The command line turns `legacy\**` into `legacy/**` before either reader sees it.
        const { ignoresFile: isIgnored } = createRootIgnoreMatcher(ROOT, ['legacy\\**']);

        expect(isIgnored(join(ROOT, 'legacy/old.css'))).toBe(false);
    });

    it('matches nothing when there are no patterns', () => {
        expect(createRootIgnoreMatcher(ROOT, []).ignoresFile(join(ROOT, 'legacy/old.css'))).toBe(
            false,
        );
        expect(createRootIgnoreMatcher(ROOT, []).coversTree(join(ROOT, 'legacy'))).toBe(false);
    });
});

describe('a path already under the root', () => {
    it.each([
        ['legacy/**', 'legacy/a/b.tsx'],
        ['legacy', 'legacy/a.tsx'],
        ['src/*.tsx', 'src/a.tsx'],
        ['src/*.tsx', 'src/deep/a.tsx'],
        ['{a,b}/**', 'c/x.ts'],
    ])('answers %s on %s as for the whole path', (pattern, relative) => {
        const matcher = createRootIgnoreMatcher(ROOT, [pattern]);

        expect(matcher.ignoresRelative(relative)).toBe(matcher.ignoresFile(join(ROOT, relative)));
    });

    it.each([
        ['legacy/**', 'legacy/a/b.tsx'],
        ['legacy', 'legacy/a.tsx'],
        ['legacy/*', 'legacy/deep/a.tsx'],
        ['src/*.tsx', 'src/a.tsx'],
    ])('answers %s on %s the same with a memo of one', (pattern, relative) => {
        const kept = createRootIgnoreMatcher(ROOT, [pattern]);
        const fresh = createRootIgnoreMatcher(ROOT, [pattern], { rememberedDirectories: 1 });

        expect(fresh.ignoresRelative(relative)).toBe(kept.ignoresRelative(relative));
        expect(fresh.coversTree(join(ROOT, relative))).toBe(kept.coversTree(join(ROOT, relative)));
    });

    // `X/**` also covers the directory X, so a walker can prune it; that
    // reading is for directories. A file whose own name X matches is not under
    // X: fast-glob keeps `src/x.tsx` for `src/*/**`.
    it.each([
        ['src/*/**', 'src/x.tsx', false],
        ['src/*/**', 'src/a/x.tsx', true],
        ['**/*/**', 'x.tsx', false],
        ['**/*/**', 'a/x.tsx', true],
        ['legacy/*/**', 'legacy/x.tsx', false],
        ['legacy/**', 'legacy/x.tsx', true],
    ])('reads %s on the file %s as %s', (pattern, relative, expected) => {
        const matcher = createRootIgnoreMatcher(ROOT, [pattern]);

        expect(matcher.ignoresRelative(relative)).toBe(expected);
        expect(matcher.ignoresFile(join(ROOT, relative))).toBe(expected);
    });

    it('still prunes the directory a trailing globstar names', () => {
        expect(createRootIgnoreMatcher(ROOT, ['src/*/**']).coversTree(join(ROOT, 'src/a'))).toBe(
            true,
        );
    });

    it('starts its directory memo over at the size it is given', () => {
        const matcher = createRootIgnoreMatcher(ROOT, ['legacy/**'], { rememberedDirectories: 2 });
        const clear = vi.spyOn(Map.prototype, 'clear');
        try {
            for (const directory of ['a', 'b', 'c', 'd'])
                matcher.ignoresRelative(`${directory}/x.tsx`);
            expect(clear).toHaveBeenCalled();
        } finally {
            clear.mockRestore();
        }
    });

    it('leaves nothing out with no pattern', () => {
        expect(createRootIgnoreMatcher(ROOT, []).ignoresRelative('a.tsx')).toBe(false);
    });
});
