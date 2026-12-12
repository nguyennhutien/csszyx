import * as fs from 'node:fs';
import * as path from 'node:path';
import { withPosixSeparators } from '@csszyx/compiler/posix-path';
// The walk alone, not the oracle's index: that index loads the compiler, and
// the Next state modules that read file patterns run without a built one.
import { DEPENDENCY_OUTPUT_DIRS, walkProject } from '@csszyx/tailwind-oracle/project-walk';
import { escape as escapeGlob, Minimatch } from 'minimatch';
import { moduleIdPath } from './path-normalization.js';
import { createRootIgnoreMatcher, type RootIgnoreMatcher } from './root-ignore-matcher.js';
import { sortStrings } from './sort.js';

/** File matcher accepted by csszyx plugin include/exclude options. */
export type FilePattern = string | RegExp;

const GLOB_MAGIC_RE = /[*?[\]{}]/;

/**
 * Normalizes file ids from Vite/Rollup/Webpack before matching.
 *
 * Bundlers often pass ids with query suffixes (`?import`, `?used`) and Windows
 * separators. Matching against the physical path keeps include/exclude behavior
 * predictable across adapters.
 *
 * @param id - Bundler file id or filesystem path.
 * @returns Normalized path without its query.
 */
export function normalizeFileId(id: string): string {
    return withPosixSeparators(moduleIdPath(id));
}

/**
 * Resolves and normalizes a root directory for path-relative matching.
 *
 * @param rootDir - Project root directory.
 * @returns Absolute normalized root path.
 */
function normalizeRoot(rootDir: string): string {
    return withPosixSeparators(path.resolve(rootDir));
}

/**
 * Checks if a string contains glob metacharacters.
 *
 * @param pattern - Candidate pattern.
 * @returns True when the pattern should be treated as a glob.
 */
function hasGlobMagic(pattern: string): boolean {
    let magic = globMagic.get(pattern);
    if (magic === undefined) {
        // minimatch knows its own syntax, extglobs such as `+(a|b)` included.
        magic = GLOB_MAGIC_RE.test(pattern) || new Minimatch(pattern).hasMagic();
        globMagic.set(pattern, magic);
    }
    return magic;
}

/** Whether each pattern a config names is a glob: asked per module id. */
const globMagic = new Map<string, boolean>();

/** A glob compiled for both of the paths a file is matched by. */
interface CompiledGlob {
    /** The path under the root, as `check --ignore` reads it. */
    relative: RootIgnoreMatcher;
    /**
     * The whole path: as written, for a bundler that hands the plugin files
     * from outside the root, and read from the root, for a glob that leaves it
     * (a monorepo app naming `../../packages/ui`).
     */
    absolute: Minimatch[];
}

/**
 * The compiled readings per root and pattern: a bundler asks per module, and the
 * pairs are the ones a config names, so the map stays as small as the config.
 */
const compiledGlobs = new Map<string, CompiledGlob[]>();

/**
 * Directory verdicts each compiled glob keeps. The ids of one project share
 * their directories, so a small memo answers most questions; 2,048 holds
 * about 250 KB per reading at most, where the shared matcher's default of
 * 50,000 held 37 MB over an app with a new directory per module (measured
 * 2026-12-11).
 */
const REMEMBERED_DIRECTORIES = 2048;

/**
 * Whether a file matches a glob, read as `csszyx check --ignore` and the Next
 * commands read it ({@link createRootIgnoreMatcher}: minimatch as fast-glob
 * applies it, braces, classes and `**` over zero directories included). The
 * docs send a plugin `exclude` to `check --ignore` as it is, so the two have
 * to name the same files. The whole path is asked too, with the same
 * options, as it always was: a bundler hands the plugin files from outside
 * the root.
 *
 * A negated glob keeps matching nothing here, as before: an include or
 * exclude list has no use for one, and refusing it would stop a build that
 * ran.
 *
 * Cost: per question, one minimatch match per reading (two readings for a
 * pattern with a bracket, so at most four matches), each linear in the path;
 * the compiled readings are kept per root and pattern, as many as a config
 * names. n is the path length; worst case a pattern of many `**`, which
 * minimatch bounds. Domain: every module id a bundler hands `transformInclude`
 * (Vite, webpack, Rollup, esbuild, Next webpack), project files and
 * `node_modules` alike. Measured 2026-12-11 over 26,000 ids up to seven
 * directories deep: 3.17 us per id for a two-glob config, against 2.22 us
 * for the regex this replaced; a whole 1,000-module build shows no difference
 * above the spread of its CPU time.
 *
 * @param file - Normalized absolute file path.
 * @param relative - The same file under the root (`../` when outside it).
 * @param pattern - Glob with forward slashes.
 * @param rootDir - Project root a relative glob is read from.
 * @returns True when the glob names the file.
 */
function matchesGlob(file: string, relative: string, pattern: string, rootDir: string): boolean {
    if (pattern.startsWith('!')) return false;
    const key = `${rootDir}\0${pattern}`;
    let globs = compiledGlobs.get(key);
    if (globs === undefined) {
        const root = normalizeRoot(rootDir);
        globs = readingsOf(pattern).map(reading => ({
            relative: createRootIgnoreMatcher(rootDir, [reading], {
                rememberedDirectories: REMEMBERED_DIRECTORIES,
            }),
            // A relative reading is also read from the root, with the root's own
            // glob characters escaped (`/r/[x]/web` names that directory); an
            // absolute one names only the path it spells.
            absolute: (path.posix.isAbsolute(reading)
                ? [reading]
                : [reading, path.posix.join(escapeGlob(root, { magicalBraces: true }), reading)]
            ).map(whole => new Minimatch(whole, { dot: true })),
        }));
        compiledGlobs.set(key, globs);
    }
    // A file under the root is read under it, as the check reads it; the
    // whole path would add matches (`**/*/*/x` on `/repo/.hidden/x`). Only a
    // file outside the root, or an absolute glob, is read by its whole path.
    const under = relative !== '' && !relative.startsWith('../');
    if (under && !path.isAbsolute(pattern)) {
        return globs.some(glob => glob.relative.ignoresRelative(relative));
    }
    return globs.some(glob => glob.absolute.some(whole => whole.match(file)));
}

/**
 * The ways a pattern is read: as a glob, and, when it holds brackets, with
 * the brackets taken as the characters they are. A Next dynamic route is a
 * directory named `[id]` or `[...slug]`, which a glob reads as a class of one
 * character; the plugin read brackets literally before it read globs through
 * minimatch, so `app/[id]/**` keeps naming that route, and `src/[ab].tsx`
 * still names `src/a.tsx` as `check --ignore` reads it.
 *
 * @param pattern - Glob with forward slashes.
 * @returns One reading, or two when the pattern holds a bracket.
 */
function readingsOf(pattern: string): string[] {
    if (!/[[\]]/.test(pattern)) return [pattern];
    return [pattern, pattern.replaceAll('[', String.raw`\[`).replaceAll(']', String.raw`\]`)];
}

/**
 * Returns a normalized relative path from rootDir to file.
 *
 * @param file - Absolute or relative file path.
 * @param rootDir - Project root directory.
 * @returns Path relative to rootDir.
 */
function relativeToRoot(file: string, rootDir: string): string {
    const root = normalizeRoot(rootDir);
    const normalizedFile = normalizeFileId(file);
    return withPosixSeparators(path.posix.relative(root, normalizedFile));
}

/**
 * Tests a file id against a string/RegExp config pattern.
 *
 * @param id - Bundler file id or filesystem path.
 * @param pattern - String glob/literal or RegExp pattern.
 * @param rootDir - Project root directory for relative matching.
 * @returns True when the file matches the pattern.
 */
export function matchesPattern(id: string, pattern: FilePattern, rootDir: string): boolean {
    const file = normalizeFileId(id);
    const relative = relativeToRoot(file, rootDir);

    if (pattern instanceof RegExp) {
        pattern.lastIndex = 0;
        return pattern.test(file) || pattern.test(relative);
    }

    const normalizedPattern = withPosixSeparators(pattern);
    if (hasGlobMagic(normalizedPattern)) {
        return matchesGlob(file, relative, normalizedPattern, rootDir);
    }

    const absolutePattern = path.isAbsolute(normalizedPattern)
        ? normalizeFileId(normalizedPattern)
        : normalizeFileId(path.join(rootDir, normalizedPattern));
    // A directory takes everything under it along, as `check --ignore` reads
    // `legacy`: the docs send the same list to both.
    return (
        file === absolutePattern ||
        file.startsWith(`${absolutePattern}/`) ||
        relative === normalizedPattern
    );
}

/**
 * Tests a file id against an optional list of patterns.
 *
 * @param id - Bundler file id or filesystem path.
 * @param patterns - Optional pattern or pattern array.
 * @param rootDir - Project root directory for relative matching.
 * @returns True when at least one pattern matches.
 */
export function matchesAnyPattern(
    id: string,
    patterns: FilePattern | FilePattern[] | undefined,
    rootDir: string,
): boolean {
    if (!patterns) {
        return false;
    }
    const list = Array.isArray(patterns) ? patterns : [patterns];
    return list.some(pattern => matchesPattern(id, pattern, rootDir));
}

/**
 * Collect every file below a directory outside dependency and framework
 * output and dot-directories.
 *
 * @param dir Directory to walk.
 * @param files Destination file set.
 */
function collectDirectoryFiles(dir: string, files: Set<string>): void {
    walkProject(dir, { skipDirs: DEPENDENCY_OUTPUT_DIRS }, file => {
        files.add(path.resolve(file.path));
    });
}

/**
 * Test whether a collected file is retained by any literal or glob pattern.
 *
 * @param file Absolute collected file path.
 * @param patterns Requested file patterns.
 * @param rootDir Project root directory.
 * @returns Whether the file matches at least one pattern.
 */
function isExpandedPatternMatch(file: string, patterns: string[], rootDir: string): boolean {
    return patterns.some(pattern => {
        if (hasGlobMagic(pattern)) {
            return matchesPattern(file, pattern, rootDir);
        }
        const resolved = path.isAbsolute(pattern) ? pattern : path.join(rootDir, pattern);
        return normalizeFileId(path.resolve(resolved)) === normalizeFileId(file);
    });
}

/**
 * Expands literal paths and simple globs to existing files under rootDir.
 *
 * @param rootDir - Project root directory.
 * @param patterns - Literal path, glob, or array of paths/globs.
 * @returns Sorted absolute file paths matching the patterns.
 */
export function expandFilePatterns(rootDir: string, patterns: string | string[]): string[] {
    const list = Array.isArray(patterns) ? patterns : [patterns];
    const files = new Set<string>();

    let needsWalk = false;
    for (const pattern of list) {
        const resolved = path.isAbsolute(pattern) ? pattern : path.join(rootDir, pattern);
        if (hasGlobMagic(pattern)) {
            needsWalk = true;
            continue;
        }
        if (fs.existsSync(resolved)) {
            files.add(path.resolve(resolved));
        }
    }

    if (needsWalk) {
        collectDirectoryFiles(rootDir, files);
        for (const file of Array.from(files)) {
            if (!isExpandedPatternMatch(file, list, rootDir)) {
                files.delete(file);
            }
        }
    }

    return sortStrings(files);
}
