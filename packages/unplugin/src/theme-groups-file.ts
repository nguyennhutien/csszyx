/**
 * `szcn` theme-group registration as a real file on disk.
 *
 * Vite and rollup get this through the `virtual:csszyx/theme-groups` module the
 * plugin resolves. Two lanes cannot use that specifier at all: a Turbopack
 * loader is handed one file at a time and has no way to resolve it, and webpack
 * reads the colon as a URI scheme and fails the build before any resolve plugin
 * runs — the same reason the mangle-runtime injection is lane-gated.
 *
 * Without a registration an app's custom `@theme` tokens never reach
 * `setSzcnGroups`, so `szcn` keeps both classes on a token collision and the
 * stylesheet order picks the winner instead of the author — silently.
 *
 * So this writes a REAL module next to the other generated csszyx files and
 * hands back its path for the loader to import, plus the stylesheets to watch.
 * The path is stable for a given project, which keeps it out of the loader's
 * cache identity: only the file's contents change when the theme does.
 *
 * @module
 */
import fs from 'node:fs';
import path from 'node:path';

import { atomicWriteFileSync } from './atomic-write.js';
import { discoverProjectTheme } from './theme-discovery.js';
import { createThemeGroupsModule } from './virtual-modules.js';

/** File name inside the project's generated-output directory. */
const THEME_GROUPS_FILE = 'theme-groups.mjs';

/**
 * Substring that identifies an already-injected file import.
 *
 * Re-entrant transforms must not stack a second registration import, and the
 * specifier is relative so it cannot be matched by a fixed string.
 */
export const THEME_GROUPS_FILE_MARKER: string = `.csszyx/${THEME_GROUPS_FILE}`;

/** What one project's stylesheets currently say. */
export interface ThemeGroupsFile {
    /** Module to import, or null when there is nothing worth registering. */
    file: string | null;
    /** Stylesheets whose edits must regenerate the module. */
    watch: string[];
}

/** Cached answer plus the stylesheet state it was computed from. */
interface CachedGroups extends ThemeGroupsFile {
    /** Size and mtime of every file in `signed`, in order. */
    signature: string;
    /** The watched stylesheets, then the `.gitignore` files the walk applied. */
    signed: string[];
    /** The ignore patterns the scan ran under; other patterns find other files. */
    ignore: string;
}

const cacheByRoot = new Map<string, CachedGroups>();

/**
 * Fingerprint the stylesheets a previous scan read.
 *
 * Cheap enough to run per transformed module — a handful of `stat` calls —
 * where re-walking the project would not be. A file that vanished contributes
 * a marker rather than throwing, so deleting a stylesheet also invalidates.
 *
 * @param files - Stylesheets from the previous scan.
 * @returns A string that changes whenever any of them does.
 */
function signatureOf(files: readonly string[]): string {
    return files
        .map(file => {
            try {
                const stat = fs.statSync(file);
                return `${file}:${stat.size}:${stat.mtimeMs}`;
            } catch {
                return `${file}:gone`;
            }
        })
        .join('|');
}

/**
 * Whether a cached entry still describes the stylesheets on disk.
 *
 * A predicate rather than an inline condition because the two halves answer
 * different questions — was anything cached, and has it gone stale — and only
 * the second one costs a filesystem read.
 *
 * @param cached - Entry for this root, if one was stored.
 * @param ignore - The patterns this call scans under, as the cache keys them.
 * @returns True when the entry may be returned as is.
 */
function isCacheUsable(cached: CachedGroups | undefined, ignore: string): cached is CachedGroups {
    if (cached?.ignore !== ignore) return false;
    return signatureOf(cached.signed) === cached.signature;
}

/**
 * Write the registration module for a project and return it with its watch set.
 *
 * Returns a null `file` when no stylesheet declares tokens in a category `szcn`
 * groups by. Nothing is written and nothing should be imported in that case —
 * an empty registration would be a module every szcn-using file pays for and no
 * merge would change. The watch set is still returned, so adding the first
 * token to a project later is noticed.
 *
 * @param root - Project root the loader is running under.
 * @param outputDir - Directory generated csszyx files live in.
 * @param ignore - Glob patterns, relative to the root, whose stylesheets are
 * left out; the Next lane passes the ones its command recorded.
 * @returns The module to import and the stylesheets to watch.
 */
export function ensureThemeGroupsFile(
    root: string,
    outputDir: string,
    ignore: readonly string[] = [],
): ThemeGroupsFile {
    const ignoreKey = JSON.stringify(ignore);
    const cached = cacheByRoot.get(root);
    if (isCacheUsable(cached, ignoreKey)) {
        return { file: cached.file, watch: cached.watch };
    }

    const { theme, scanned, gitignoreFiles } = discoverProjectTheme(root, [], ignore);
    const tokens = {
        colors: theme?.colors ?? [],
        textSizes: theme?.textSizes ?? [],
        fontFamilies: theme?.fonts ?? [],
        fontWeights: theme?.fontWeights ?? [],
    };
    const hasTokens = Object.values(tokens).some(names => names.length > 0);

    let file: string | null = null;
    if (hasTokens) {
        const target = path.join(outputDir, THEME_GROUPS_FILE);
        try {
            // Renamed over the target: a link there is replaced, not written
            // through, and a parallel reader never sees half a module.
            atomicWriteFileSync(target, createThemeGroupsModule(tokens));
            file = target;
        } catch {
            // A read-only or unwritable output directory is not worth failing a
            // build over: without the file the app merges exactly as it did
            // before this existed, which is under-merging, not wrong styling.
            file = null;
        }
    }

    // Signature is taken AFTER the write, from the stylesheets and the
    // `.gitignore` files that chose them only — the
    // generated module is never in the watch set. Watching a file this function
    // writes would invalidate the modules that import it on every regeneration,
    // which is the re-run cascade the loader avoids everywhere else.
    const signed = [...scanned, ...gitignoreFiles];
    const result: CachedGroups = {
        file,
        watch: scanned,
        signature: signatureOf(signed),
        signed,
        ignore: ignoreKey,
    };
    cacheByRoot.set(root, result);
    return { file, watch: scanned };
}

/**
 * Build the import specifier one module uses to reach the registration.
 *
 * Relative rather than absolute: a bundler resolves a relative specifier the
 * same way on every platform, while an absolute POSIX path is a Windows
 * hazard.
 *
 * @param fromFile - Module being transformed.
 * @param themeGroupsFile - Path returned by {@link ensureThemeGroupsFile}.
 * @returns A specifier that resolves from `fromFile`.
 */
export function themeGroupsSpecifier(fromFile: string, themeGroupsFile: string): string {
    const relative = path.relative(path.dirname(fromFile), themeGroupsFile).replaceAll('\\', '/');
    // `startsWith('.')` is NOT the test: the generated file lives in a DOT
    // directory, so a sibling import reads `.csszyx/theme-groups.mjs`, which a
    // bundler resolves as a package name rather than a path.
    return relative.startsWith('./') || relative.startsWith('../') ? relative : `./${relative}`;
}

/**
 * The side-effect import of a generated file, as one module writes it.
 *
 * The specifier is a JSON string literal: a module outside the root reaches
 * the file through the root's own directory names, and a quote, a backslash
 * or a newline there would otherwise end the string (TASK-13.97).
 *
 * @param fromFile - Module being transformed.
 * @param file - The generated file it imports.
 * @returns The statement, newline included.
 */
export function sideEffectImport(fromFile: string, file: string): string {
    return `import ${JSON.stringify(themeGroupsSpecifier(fromFile, file))};\n`;
}

/**
 * Forget the cached answer for a root. Test-only.
 *
 * @param root - Project root to drop, or omit to clear everything.
 */
export function _resetThemeGroupsFileCache(root?: string): void {
    if (root === undefined) cacheByRoot.clear();
    else cacheByRoot.delete(root);
}
