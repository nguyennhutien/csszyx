/**
 * The file part of a bundler module id, which every caller that reads an id as
 * a path takes through `moduleIdPath`, and the file behind an id that carries a
 * `#fragment` (`withoutUrlFragment`).
 */
import { describe, expect, it } from 'vitest';

import { moduleIdPath } from '../src/path-normalization.js';
import { withoutUrlFragment } from '../src/url-fragment.js';

const PATHS = [
    '/work/app/src/App.tsx',
    'src/App.tsx',
    'C:\\work\\app\\App.vue',
    '/work/c#d/src/page.tsx',
    '\0virtual:entry.js',
    '',
];
const SUFFIXES = ['', '?', '?import', '?v=1&t=2', '?vue&type=style&index=0&lang.css', '?from=/a?b'];

describe('moduleIdPath', () => {
    it('cuts at the first `?` exactly as the `split` it replaces', () => {
        for (const file of PATHS) {
            for (const suffix of SUFFIXES) {
                const id = file + suffix;
                expect(moduleIdPath(id), id).toBe(id.split('?')[0]);
                expect(moduleIdPath(id), id).toBe(file);
            }
        }
    });

    it('keeps a `#` anywhere in the path', () => {
        expect(moduleIdPath('/work/c#d/src/a#b.tsx?import')).toBe('/work/c#d/src/a#b.tsx');
    });
});

describe('withoutUrlFragment', () => {
    const files = new Set(['/work/c#d/Card.tsx', '/work/Card.tsx', '/work/a#b.tsx']);
    const asked: string[] = [];
    const isFile = (path: string): boolean => {
        asked.push(path);
        return files.has(path);
    };

    it('cuts the fragment after the file and keeps a `#` in a directory', () => {
        expect(withoutUrlFragment('/work/c#d/Card.tsx#v2', isFile)).toBe('/work/c#d/Card.tsx');
        expect(withoutUrlFragment('/work/c#d/Card.tsx#v2?x=1', isFile)).toBe(
            '/work/c#d/Card.tsx?x=1',
        );
        expect(withoutUrlFragment('/work/Card.tsx#a#b', isFile)).toBe('/work/Card.tsx');
    });

    it('returns an id whose path is a file, or names none, as it came', () => {
        expect(withoutUrlFragment('/work/c#d/Card.tsx?import', isFile)).toBe(
            '/work/c#d/Card.tsx?import',
        );
        expect(withoutUrlFragment('/work/a#b.tsx', isFile)).toBe('/work/a#b.tsx');
        expect(withoutUrlFragment('\0virtual:x#y', isFile)).toBe('\0virtual:x#y');
        expect(withoutUrlFragment('#only', isFile)).toBe('#only');
    });

    it('asks the disk nothing for a path with no `#`', () => {
        asked.length = 0;
        expect(withoutUrlFragment('/work/Card.tsx?x#y', isFile)).toBe('/work/Card.tsx?x#y');
        expect(asked).toEqual([]);
    });
});
