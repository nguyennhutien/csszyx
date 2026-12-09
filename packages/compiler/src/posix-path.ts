/**
 * The two ways csszyx spells a path with `/`, so every package asks one of
 * them instead of writing its own `replace` or `split(path.sep)`.
 *
 * - Text a person, a config or a bundler wrote (a glob, a module id, a path
 *   in a hook payload): `\` is a separator whatever the host. Inbound,
 *   fast-glob reads `\` as an escape, so a Windows glob would silently match
 *   nothing. Use `withPosixSeparators`.
 * - A path the host's own `path` module produced (`path.relative`, a walk of
 *   the disk): only the host's separator is one. On POSIX `\` is a file name
 *   character and stays. Use `posixFromHost` or `relativePosix`. Outbound,
 *   such a path is a machine-read contract (`--json`, a manifest key), so it
 *   must not vary by host.
 *
 * The two disagree only on a POSIX file name holding `\`.
 *
 * Published as `@csszyx/compiler/posix-path`, which loads this module and
 * `posix-separators.ts` and nothing else, so the CLI's bin and the plugin's
 * PostCSS entry use them without loading `./internal`.
 *
 * @module posix-path
 * @internal Used by csszyx's own packages; not a stable API.
 */
import path from 'node:path';

export { withPosixSeparators } from './posix-separators.js';

/**
 * A path the host produced, with the host's separator written as `/`.
 *
 * @param hostPath - A path from `pathApi` (`path.relative`, `path.join`, a
 *   directory walk).
 * @param pathApi - The path module that produced it; tests pass `path.win32`
 *   to pin the Windows answer from any host.
 * @returns The same path, posix-spelled.
 */
export function posixFromHost(hostPath: string, pathApi: path.PlatformPath = path): string {
    return hostPath.split(pathApi.sep).join('/');
}

/**
 * `path.relative`, emitted with forward slashes on every platform.
 *
 * @param from - Base directory.
 * @param to - Target path.
 * @param pathApi - The path module to compute with; tests pass `path.win32`
 *   to pin the Windows answer from any host.
 * @returns The relative path, posix-spelled; empty for the same directory.
 */
export function relativePosix(from: string, to: string, pathApi: path.PlatformPath = path): string {
    return posixFromHost(pathApi.relative(from, to), pathApi);
}
