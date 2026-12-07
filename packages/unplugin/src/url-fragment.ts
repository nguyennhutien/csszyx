/**
 * The file behind a module id that carries a `#fragment`.
 *
 * Kept apart from `path-normalization.ts`, which every entry loads, because
 * only the transform hooks of the main entry need it.
 *
 * @module
 */
import { moduleIdPath } from './path-normalization.js';

/**
 * The module id without the `#fragment` its request carried.
 *
 * Vite and webpack both hand the plugin the resolved file followed by what the
 * request added (`/src/Card.tsx#v2`), and the file's own path may hold `#` in a
 * directory or file name (`/work/c#d/src/App.tsx`); only the disk tells the two
 * apart. An id whose path is a file, or holds no `#`, is returned as it came.
 * Otherwise each `#` from the right is tried, and the longest prefix that is a
 * file wins. Cost: no `isFile` call when the path holds no `#`, otherwise at
 * most one more than the number of `#` in it.
 *
 * @param id The id the bundler passed.
 * @param isFile Whether a path names a file on disk.
 * @returns The id without the fragment, its query kept.
 */
export function withoutUrlFragment(id: string, isFile: (path: string) => boolean): string {
    const file = moduleIdPath(id);
    if (!file.includes('#') || isFile(file)) return id;
    for (let at = file.lastIndexOf('#'); at > 0; at = file.lastIndexOf('#', at - 1)) {
        const candidate = file.slice(0, at);
        if (isFile(candidate)) return candidate + id.slice(file.length);
    }
    return id;
}
