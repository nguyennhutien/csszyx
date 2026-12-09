/**
 * The two ways csszyx spells a path with `/`, one helper each.
 *
 * - `withPosixSeparators`: text a person, a config or a bundler wrote (a
 *   glob, an id), where `\` is always a separator. Inbound, fast-glob reads
 *   `\` as an escape, so a Windows glob would silently match nothing.
 * - `posixFromHost` / `relativePosix`: a path the host's own `path` module
 *   produced, where only the host's separator is one. On POSIX `\` is a file
 *   name character and stays.
 *
 * Both are pinned against `path.win32` and `path.posix`, so the Windows answer
 * is checked from a Linux runner. The rows where the helpers disagree (a
 * POSIX file name holding `\`) are pinned on purpose: which one a caller
 * takes is part of its behaviour.
 */
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { posixFromHost, relativePosix, withPosixSeparators } from '../src/posix-path.js';

describe('withPosixSeparators', () => {
    it('turns a Windows-style glob into the form fast-glob reads', () => {
        expect(withPosixSeparators('src\\**\\*.tsx')).toBe('src/**/*.tsx');
    });

    it('returns a posix path unchanged', () => {
        expect(withPosixSeparators('src/**/*.tsx')).toBe('src/**/*.tsx');
    });

    it('rewrites every backslash, a POSIX file name character included', () => {
        expect(withPosixSeparators('src/a\\b.tsx')).toBe('src/a/b.tsx');
        expect(withPosixSeparators('C:/repo/src\\App.tsx')).toBe('C:/repo/src/App.tsx');
        expect(withPosixSeparators('\\\\srv\\share\\repo')).toBe('//srv/share/repo');
    });
});

describe('posixFromHost', () => {
    it('rewrites the Windows separator on a Windows path', () => {
        expect(posixFromHost('C:\\repo\\src\\App.tsx', path.win32)).toBe('C:/repo/src/App.tsx');
    });

    it('keeps a backslash on POSIX, where it is part of a file name', () => {
        expect(posixFromHost('/repo/src/a\\b.tsx', path.posix)).toBe('/repo/src/a\\b.tsx');
        expect(posixFromHost('\\\\srv\\share\\repo', path.posix)).toBe('\\\\srv\\share\\repo');
    });

    it('defaults to the host path module', () => {
        expect(posixFromHost(path.join('repo', 'src', 'App.tsx'))).toBe('repo/src/App.tsx');
    });
});

describe('relativePosix', () => {
    it.each([
        ['C:\\proj', 'C:\\proj\\src\\App.tsx'],
        ['C:/proj', 'C:/proj/src/App.tsx'],
        ['C:\\proj', 'C:/proj/src\\App.tsx'],
        ['\\\\srv\\share\\proj', '\\\\srv\\share\\proj\\src\\App.tsx'],
    ])('emits forward slashes on Windows: %s to %s', (from, to) => {
        expect(relativePosix(from, to, path.win32)).toBe('src/App.tsx');
    });

    it('is plain path.relative on posix', () => {
        expect(relativePosix('/proj', '/proj/src/App.tsx', path.posix)).toBe('src/App.tsx');
    });

    it('keeps a backslash in a POSIX file name', () => {
        expect(relativePosix('/proj', '/proj/src/a\\b.tsx', path.posix)).toBe('src/a\\b.tsx');
    });

    it('defaults to the host path module', () => {
        const from = path.resolve('proj');
        expect(relativePosix(from, path.join(from, 'src', 'App.tsx'))).toBe('src/App.tsx');
    });

    it('is empty for the same directory', () => {
        expect(relativePosix('/proj', '/proj', path.posix)).toBe('');
    });
});
