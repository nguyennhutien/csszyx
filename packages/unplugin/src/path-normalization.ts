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
