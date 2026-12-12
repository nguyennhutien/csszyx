/**
 * The ignore patterns of the Next commands, matched against paths under a root.
 *
 * The command line prunes its source watcher with them and the loader filters
 * its stylesheet walk with them. One matcher serves both: a second reading of
 * `legacy/**` would let a stylesheet vote on the Tailwind prefix in one lane
 * and not in the other.
 *
 * @module
 */
import path from 'node:path';
import { withPosixSeparators } from '@csszyx/compiler/posix-path';
import { braceExpand, Minimatch } from 'minimatch';
import { diagnosticError } from './diagnostic-message.js';

/** Directory verdicts kept per matcher before the memo is dropped and refilled. */
const MAX_REMEMBERED_DIRECTORIES = 50_000;

/** The ignore list, asked about one path at a time. */
export interface RootIgnoreMatcher {
    /**
     * Whether the path and everything under it are left out, so a walker can
     * skip a directory without reading it. `legacy/*` matches the directory
     * `legacy/deep` and still keeps what is inside, so this answers false there.
     */
    coversTree(path: string): boolean;
    /** Whether a file is left out. */
    ignoresFile(file: string): boolean;
    /**
     * Whether a file is left out, given as its path under the root with
     * forward slashes (no `..`): for a caller that already has it, which
     * spares a `path.resolve` and a `path.relative` per question.
     */
    ignoresRelative(relative: string): boolean;
}

/** How a matcher is built. */
export interface RootIgnoreMatcherOptions {
    /**
     * How many directory verdicts to keep before the memo starts over
     * (default 50,000). A walker asks about the same directories again and
     * again; a bundler's include/exclude asks once per module id, where a
     * large memo holds a slice of every directory seen (about 120 B per
     * directory per pattern) for little gain over a small one.
     */
    rememberedDirectories?: number;
}

/** One pattern after brace expansion, compiled. */
interface CompiledPattern {
    matcher: Minimatch;
    /**
     * Whether a directory this pattern matches takes everything under it along.
     * fast-glob stops descending there only for a pattern that ends in `/**` or
     * whose last segment is static; `legacy/*` matches the directory
     * `legacy/deep` and still lets `legacy/deep/file` through.
     */
    coversBelow: boolean;
    /**
     * Whether the pattern names directories only. It is the bare X added for
     * a pattern X followed by a trailing globstar, when the last segment of X
     * is a glob, so a walker prunes X before it sees anything under it; a
     * file whose own name such an X matches is not under X, and fast-glob
     * keeps it. When that segment is a plain name (`legacy`), the path itself
     * is named as well, as fast-glob reads it.
     */
    directoryOnly: boolean;
}

/**
 * Compile one ignore pattern the way the source glob reads it.
 *
 * @param pattern - The pattern as the user wrote it.
 * @returns One entry per brace expansion, plus the bare directory of a `dir/**`.
 * @throws {CsszyxError} `ignore-pattern-negated`, when the pattern is negated.
 */
function compilePattern(pattern: string): CompiledPattern[] {
    if (pattern.startsWith('!')) throw diagnosticError('ignore-pattern-negated', { pattern });
    const relative = pattern.startsWith('./') ? pattern.slice(2) : pattern;
    return braceExpand(relative).flatMap(expanded => {
        const options = { dot: true, nobrace: true };
        const compiled: CompiledPattern[] = [];
        const lastSegment = expanded.slice(expanded.lastIndexOf('/') + 1);
        const endsInGlobstar = expanded.endsWith('/**');
        compiled.push({
            matcher: new Minimatch(expanded, options),
            coversBelow: endsInGlobstar || !new Minimatch(lastSegment, options).hasMagic(),
            directoryOnly: false,
        });
        // `legacy/**` does not match `legacy` itself, and a walker prunes at
        // the directory, before it has seen anything the pattern does match.
        if (endsInGlobstar) {
            const directory = expanded.slice(0, -3);
            const name = directory.slice(directory.lastIndexOf('/') + 1);
            compiled.push({
                matcher: new Minimatch(directory, options),
                coversBelow: true,
                directoryOnly: new Minimatch(name, options).hasMagic(),
            });
        }
        return compiled;
    });
}

/**
 * Build a predicate for the paths under a root that the patterns cover.
 *
 * It reads the list the way fast-glob reads `ignore`, because the Next commands
 * give the same list to both: fast-glob finds the sources, this prunes the
 * watcher and the stylesheet walk. Read differently, an app's sources are
 * skipped while its Tailwind entry still votes. A pattern covers a path it
 * matches, and everything under a directory it matches when it ends in `/**`
 * or its last segment is static. The CLI suite runs both over one tree.
 *
 * Files share their ancestors, so a directory's verdict is kept. A walk of `N`
 * files under `D` directories with `p` expanded patterns costs `O((N + D) * p)`
 * matches, and the string work is linear in the path. The worst case is a
 * pattern minimatch itself matches slowly, which only the user can write.
 *
 * @param root - The directory the patterns are relative to.
 * @param ignore - Glob patterns, relative to the root, with forward slashes.
 * @param options - How the matcher is built.
 * @returns The two questions a caller asks; both answer false for the root
 * itself and for any path outside it.
 * @throws {Error} When a pattern is negated. Each pattern is matched on its own,
 * so `!keep.css` would match every path but that one.
 * @internal Used by csszyx's own packages; not a stable API.
 */
export function createRootIgnoreMatcher(
    root: string,
    ignore: readonly string[],
    options: RootIgnoreMatcherOptions = {},
): RootIgnoreMatcher {
    const patterns = ignore.flatMap(compilePattern);
    if (patterns.length === 0)
        return { coversTree: () => false, ignoresFile: () => false, ignoresRelative: () => false };
    const covering = patterns.filter(pattern => pattern.coversBelow);
    const coveredDirectories = new Map<string, boolean>();
    const limit = options.rememberedDirectories ?? MAX_REMEMBERED_DIRECTORIES;

    const isCoveredDirectory = (directory: string): boolean => {
        const known = coveredDirectories.get(directory);
        if (known !== undefined) return known;
        const covered = covering.some(pattern => pattern.matcher.match(directory));
        // A watcher lives for the session and sees paths without end.
        if (coveredDirectories.size >= limit) coveredDirectories.clear();
        coveredDirectories.set(directory, covered);
        return covered;
    };

    /**
     * Whether a directory on the way to a path, the path itself included when
     * `inclusive`, is one a covering pattern matches.
     *
     * @param relative - The path relative to the root, with forward slashes.
     * @param inclusive - Whether the path itself is asked too.
     * @returns True when a covering pattern takes it along.
     */
    const coveredOnTheWay = (relative: string, inclusive: boolean): boolean => {
        let end = relative.indexOf('/');
        while (end !== -1) {
            if (isCoveredDirectory(relative.slice(0, end))) return true;
            end = relative.indexOf('/', end + 1);
        }
        return inclusive && isCoveredDirectory(relative);
    };

    /**
     * Whether a file under the root is left out.
     *
     * @param relative - Its path under the root, with forward slashes.
     * @returns True when a pattern covers it.
     */
    const filePatterns = patterns.filter(pattern => !pattern.directoryOnly);
    const ignoresRelative = (relative: string): boolean =>
        coveredOnTheWay(relative, false) ||
        filePatterns.some(pattern => pattern.matcher.match(relative));

    return {
        coversTree: candidate => {
            const relative = relativeUnder(root, candidate);
            return relative !== null && coveredOnTheWay(relative, true);
        },
        ignoresFile: candidate => {
            const relative = relativeUnder(root, candidate);
            return relative !== null && ignoresRelative(relative);
        },
        ignoresRelative,
    };
}

/**
 * A path relative to a root, with forward slashes.
 *
 * @param root - The directory the patterns are relative to.
 * @param candidate - The path to place.
 * @returns The relative path, or null for the root itself and anything outside it.
 */
function relativeUnder(root: string, candidate: string): string | null {
    const relative = withPosixSeparators(path.relative(root, path.resolve(candidate)));
    if (!relative || relative.startsWith('../') || path.isAbsolute(relative)) return null;
    return relative;
}
