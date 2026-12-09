/**
 * A path or glob written by a person, a config or a bundler, with `/` as its
 * only separator. Kept apart from `posix-path.ts` so the diagnostic renderer,
 * which every compiler entry loads, takes it without `node:path`.
 *
 * @module posix-separators
 * @internal Used by csszyx's own packages; not a stable API.
 */

/**
 * A path or glob with every `\` written as `/`.
 *
 * In such text `\` is a separator whatever the host. Inbound, fast-glob reads
 * `\` as an escape, so a Windows glob would silently match nothing. A path the
 * host's own `path` module produced takes `posixFromHost` instead. A path with
 * no backslash is returned as the same string.
 *
 * @param given - A path or glob as typed or as a bundler passed it.
 * @returns The same path with forward slashes.
 */
export function withPosixSeparators(given: string): string {
    return given.includes('\\') ? given.replaceAll('\\', '/') : given;
}
