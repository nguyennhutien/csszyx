const WINDOWS_PATH_SEPARATOR = String.fromCodePoint(92);

/**
 * Normalize Windows path separators without changing any other path content.
 *
 * @param value Filesystem path or glob pattern.
 * @returns Path using forward slashes.
 */
export function normalizePathSeparators(value: string): string {
    return value.split(WINDOWS_PATH_SEPARATOR).join('/');
}

/**
 * The file part of a bundler module id: everything before its first `?`.
 *
 * Only `?` starts the suffix. Vite and webpack both pass a `#` in a directory
 * name through verbatim (`/work/c#d/src/App.tsx`); an id that carries a
 * `#fragment` loses it first through `withoutUrlFragment` in
 * `url-fragment.ts`, which asks the disk where the file ends.
 *
 * @param id Bundler module id or filesystem path.
 * @returns The id without its query.
 */
export function moduleIdPath(id: string): string {
    const query = id.indexOf('?');
    return query === -1 ? id : id.slice(0, query);
}
