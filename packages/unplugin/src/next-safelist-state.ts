/* eslint-disable jsdoc/require-param-description, jsdoc/require-returns */
import { createHash, randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import { hostname } from 'node:os';
import * as path from 'node:path';
import { CsszyxError } from '@csszyx/compiler/errors';
import { DEFAULT_BUILD_CONFIG } from '@csszyx/types';
import lockfile from 'proper-lockfile';
import { type AtomicWriteOptions, atomicWriteFileSync, sleepSync } from './atomic-write.js';
import { diagnosticMessage } from './diagnostic-message.js';
import { projectRelative } from './path-case.js';
import { renderSafelistFile } from './safelist-format.js';
import { removeLegacySafelists, SAFELIST_FILE } from './safelist-source.js';
import { compareStrings, sortStrings } from './sort.js';

export type { AtomicWriteOptions } from './atomic-write.js';
// Re-exported so this lane's callers keep one import while the primitive
// itself stays clear of the lock machinery below it. Sharing how a file is
// replaced is right; sharing who is allowed to write is not.
export { atomicRenameWithRetry, atomicWriteFileSync } from './atomic-write.js';

const DEFAULT_STALE_LOCK_MS = 30_000;

/**
 * The format of a shard this version writes.
 *
 * Bumped only for a change an older reader cannot pass over: 0.17.2 deletes
 * every shard whose number is not its own, so a bump for a field it would
 * only ignore made a 0.17 session beside this one drop this one's classes.
 * The fields added since (`authoredClasses`, `mergeLiterals`, `classSites`,
 * `underscoreSites`) are optional under format 1; a shard written without them is read without
 * them and replaced at the next write for its source.
 */
export const NEXT_SAFELIST_SHARD_FORMAT = 1;

/**
 * The format of a shard this version reads. The reader's own number: a test
 * holds it equal to {@link NEXT_SAFELIST_SHARD_FORMAT} within a release, and a
 * shard of another number is left on disk unread, with a line naming the
 * command that writes it again.
 */
export const NEXT_SAFELIST_SHARD_READ_FORMAT = 1;

/** Each shard already said to be of a format this version does not read. */
const unreadShards = new Set<string>();

/**
 * Say, once per shard and format, that a shard is left out of the safelist.
 *
 * @param rootDir - The project root, which the line names the shard from.
 * @param filePath - The shard.
 * @param format - Its number.
 */
function warnUnreadShard(rootDir: string, filePath: string, format: number): void {
    const key = `${filePath}\0${format}`;
    if (unreadShards.has(key)) return;
    unreadShards.add(key);
    console.warn(
        diagnosticMessage(
            'safelist-shard-format-skew',
            { format, expected: NEXT_SAFELIST_SHARD_READ_FORMAT },
            projectRelative(rootDir, filePath),
        ),
    );
}

/** Where a source writes one emitted class: the `sz` key it was lowered from. */
export interface NextShardClassSite {
    className: string;
    /** The line of the key, 1-based. */
    line: number;
    /** The column of the key, 1-based. */
    column: number;
    /** The `sz` key. */
    key: string;
    /** The key's value as a JS literal; absent for an object. */
    value?: string;
    /** How many other keys of the source write the class; absent for none. */
    more?: number;
}

/**
 * Where a source writes an `_` in an `sz` value: the `underscore-space` fact,
 * which the Next commands ask the project's Tailwind about.
 */
export interface NextShardUnderscoreSite {
    /** The `sz` key, or the property a `css` object sets. */
    key: string;
    /** The value as written. */
    value: string;
    /** The class it lowers into. */
    className: string;
    /** The line of the key, 1-based. */
    line: number;
    /** The column of the key, 1-based. */
    column: number;
}

/** One `_` a source writes, with the source. */
export interface NextUnderscoreOrigin extends NextShardUnderscoreSite {
    /** Absolute path of the source. */
    sourcePath: string;
}

/** One source that emits a class, at its key when the engine placed it there. */
export interface NextClassOrigin {
    /** Absolute path of the source. */
    sourcePath: string;
    line?: number;
    column?: number;
    key?: string;
    /** The key's value as a JS literal. */
    value?: string;
    /** How many other keys of the source write the class. */
    more?: number;
}
// proper-lockfile floors `stale` to 2s and uses it to drive its (non
// single-winner) internal recovery. A far-future value disables that recovery
// so its `mkdir` is a pure mutex; recoverStaleAdvisoryLock owns staleness.
const STALE_RECOVERY_DISABLED_MS = 2_147_483_647;

/** Complete class metadata for one transformed source file. */
export interface NextSafelistShardInput {
    sourcePath: string;
    sourceHash: string;
    classes: readonly string[];
    /** Class names written in `className` attributes of the source. */
    authoredClasses?: readonly string[];
    /** String literals written inside `szcn(...)` calls of the source. */
    mergeLiterals?: readonly string[];
    /** Where the source writes each class the engine placed, by class. */
    classSites?: readonly NextShardClassSite[];
    /** Each `_` the source writes in an `sz` value, in source order. */
    underscoreSites?: readonly NextShardUnderscoreSite[];
    cacheKey?: string;
    timestamp?: number;
    pid?: number;
}

/** Files used by the Next Turbopack safelist state machine. */
export interface NextSafelistStatePaths {
    /** Project root the safelist and cache live under. */
    rootDir: string;
    cacheDir: string;
    shardsDir: string;
    snapshotPath: string;
    outputPath: string;
}

/** Result returned after materializing shard records. */
export interface NextSafelistMaterializeResult {
    /** Every class lowering emitted, across the project, sorted. */
    classes: string[];
    /** Every `className` literal written across the project, sorted. */
    authoredClasses: string[];
    /** Every string written inside a `szcn(...)` call across the project, sorted. */
    mergeLiterals: string[];
    /**
     * Each class lowering emitted and every source, in path order, that emits
     * it, at its key when the engine placed it there — what a `dead-class`
     * finding names.
     */
    classOrigins: Map<string, NextClassOrigin[]>;
    /** Each `_` written in an `sz` value, sources in path order. */
    underscoreSites: NextUnderscoreOrigin[];
    classCount: number;
    sourceCount: number;
    tombstonedSourceCount: number;
    shardCount: number;
    /**
     * The source of every shard kept, sorted. A watcher that loses a source's
     * deletion leaves its shard behind until something prompts a cycle; this
     * is what `next watch` checks on the disk to notice that on its own.
     */
    sourcePaths: string[];
}

/** Result returned after one shard write attempt. */
export interface NextSafelistShardWriteResult {
    filePath: string;
    changed: boolean;
}

/** Active lock returned by `acquireNextSafelistStateLock`. */
export interface NextSafelistStateLock {
    lockPath: string;
    token: string;
    heartbeat: () => void;
    release: () => void;
}

/** Metadata stored in the Next safelist state lock file. */
export interface NextSafelistStateLockMetadata {
    version: 1;
    pid: number;
    token: string;
    hostname: string;
    root: string;
    mode: 'development' | 'production';
    command: string;
    startedAt: string;
    updatedAt: string;
}

/** Options used when acquiring a state lock. */
export interface NextSafelistStateLockOptions {
    pid?: number;
    root?: string;
    mode?: 'development' | 'production';
    command?: string;
    now?: number;
    staleAfterMs?: number;
    isProcessAlive?: (pid: number) => boolean;
    hostname?: string;
    token?: string;
}

/**
 *
 */
interface SnapshotFile {
    version: 1;
    sources: Array<[string, string[]]>;
}

/**
 *
 */
interface ShardFile {
    version: typeof NEXT_SAFELIST_SHARD_FORMAT;
    cacheKey: string;
    sourcePath: string;
    sourceHash: string;
    classes: string[];
    /** Absent in shards written before the merge table read them. */
    authoredClasses?: string[];
    mergeLiterals?: string[];
    /** Absent in shards written before the dead-class report placed classes. */
    classSites?: NextShardClassSite[];
    /** Absent in shards written before the build named an `_` read as a space. */
    underscoreSites?: NextShardUnderscoreSite[];
    timestamp: number;
    pid: number;
}

/**
 *
 */
interface ShardRecord {
    filePath: string;
    data: ShardFile;
}

/**
 * Resolve the state files for a Next Turbopack safelist directory.
 *
 * @param rootDir Project root, normally the loader `rootContext`.
 * @param cacheDir User configured cache dir. Defaults to `.csszyx/cache`.
 * @param outputFile Safelist file consumed by Tailwind `@source`.
 * @returns Absolute state file paths.
 */
export function resolveNextSafelistStatePaths(
    rootDir: string,
    cacheDir: string = DEFAULT_BUILD_CONFIG.cacheDir,
    outputFile: string = SAFELIST_FILE,
): NextSafelistStatePaths {
    const resolvedCacheDir = path.resolve(rootDir, cacheDir);
    return {
        rootDir: path.resolve(rootDir),
        cacheDir: resolvedCacheDir,
        shardsDir: path.join(resolvedCacheDir, 'safelist-shards'),
        snapshotPath: path.join(resolvedCacheDir, 'safelist.snapshot.json'),
        outputPath: path.resolve(rootDir, outputFile),
    };
}

/**
 * Write one source file's complete class set as an atomic metadata shard.
 *
 * Skips the rewrite when an equivalent shard already exists on disk so that
 * callers (loader, prebuild) can avoid running the safelist materialization
 * cycle for no-op invocations. `sourceHash` is the equivalence key; the
 * timestamp/pid fields stored in the shard are intentionally ignored.
 *
 * @param shardsDir Directory containing safelist shard JSON files.
 * @param input Complete class metadata for one source file.
 * @param options Atomic write options.
 * @returns Shard file path plus whether the on-disk content was rewritten.
 */
export function writeNextSafelistShard(
    shardsDir: string,
    input: NextSafelistShardInput,
    options: AtomicWriteOptions = {},
): NextSafelistShardWriteResult {
    const shard = normalizeShardInput(input);
    const filePath = path.join(shardsDir, `${shard.cacheKey}.json`);
    if (isExistingShardEquivalent(filePath, shard)) {
        return { filePath, changed: false };
    }
    atomicWriteFileSync(filePath, `${JSON.stringify(shard, null, 2)}\n`, options);
    return { filePath, changed: true };
}

/**
 * Materialize source shards into the canonical Tailwind `@source` file.
 *
 * @param paths Safelist state paths.
 * @param options Atomic write options.
 * @returns Materialization metrics for logs/tests.
 */
export function materializeNextSafelist(
    paths: NextSafelistStatePaths,
    options: AtomicWriteOptions = {},
): NextSafelistMaterializeResult {
    const recordsBySource = new Map<string, ShardRecord>();
    let tombstonedSourceCount = 0;

    for (const record of readShardRecords(paths.shardsDir, paths.rootDir)) {
        if (!fs.existsSync(record.data.sourcePath)) {
            fs.rmSync(record.filePath, { force: true });
            tombstonedSourceCount++;
            continue;
        }

        const previous = recordsBySource.get(record.data.sourcePath);
        if (!previous || record.data.timestamp >= previous.data.timestamp) {
            recordsBySource.set(record.data.sourcePath, record);
        }
    }

    const records = [...recordsBySource.values()]
        .map(({ data }) => data)
        .sort((left, right) => compareStrings(left.sourcePath, right.sourcePath));
    const sortedSources = records.map(
        data => [data.sourcePath, sortStrings(new Set(data.classes))] as const,
    );
    const classNames = sortStrings(new Set(sortedSources.flatMap(([, classSet]) => classSet)));
    const classOrigins = collectClassOrigins(records);
    const underscoreSites = records.flatMap(({ sourcePath, underscoreSites: sites }) =>
        (sites ?? []).map(site => ({ ...site, sourcePath })),
    );
    const authoredClasses = sortStrings(
        new Set(records.flatMap(data => data.authoredClasses ?? [])),
    );
    const mergeLiterals = sortStrings(new Set(records.flatMap(data => data.mergeLiterals ?? [])));

    const snapshot: SnapshotFile = {
        version: 1,
        sources: sortedSources.map(([sourcePath, classSet]) => [sourcePath, classSet]),
    };

    atomicWriteFileSync(paths.outputPath, renderSafelistFile(classNames), options);
    removeLegacySafelists(paths.rootDir, console.warn);
    atomicWriteFileSync(paths.snapshotPath, `${JSON.stringify(snapshot, null, 2)}\n`, options);

    return {
        classes: classNames,
        authoredClasses,
        mergeLiterals,
        classOrigins,
        underscoreSites,
        classCount: classNames.length,
        sourceCount: sortedSources.length,
        tombstonedSourceCount,
        shardCount: recordsBySource.size,
        sourcePaths: sortedSources.map(([sourcePath]) => sourcePath),
    };
}

// How long an acquire waits on an advisory lock whose holder cannot be read.
// The holder writes its metadata right after it takes the advisory directory
// and removes it right before it lets the directory go, so the two windows are
// a file write and a file removal long; 20 looks 5 ms apart is 100 ms.
const LOCK_HOLDER_WAIT_ATTEMPTS = 20;
const LOCK_HOLDER_WAIT_MS = 5;

/**
 * Whether a failed advisory lock means another process has the directory.
 *
 * proper-lockfile reports a held lock as `ELOCKED`, which it makes from the
 * `EEXIST` of its `mkdir`. On Windows a `mkdir` on a directory whose removal
 * has not finished fails with `EPERM` instead (measured on `windows-latest`:
 * 1 to 5 of 2,000 acquires per process, three processes on one lock), and the
 * library passes that through. It is the holder releasing, so it is looked at
 * again like the other; an `EPERM` from any other call is not.
 *
 * @param error What `lockSync` threw.
 * @returns True when the lock is worth another look.
 */
function isAdvisoryHeld(error: unknown): boolean {
    const failure = error as NodeJS.ErrnoException | null;
    return (
        failure?.code === 'ELOCKED' || (failure?.code === 'EPERM' && failure.syscall === 'mkdir')
    );
}

/**
 * Take the advisory lock, or say who holds it.
 *
 * A held lock whose metadata file is not on disk has a holder that is either
 * about to write it or has just removed it. Thrown as it comes from
 * proper-lockfile, that error names no holder, so neither `csszyx next watch`
 * nor the Turbopack loader could step aside for the other: the watch process
 * ended with "Lock file is already being held" and `next dev` with it. The
 * acquire looks again for a bounded time instead, and ends with the lock, with
 * a `NextSafelistStateLockedError` that names the holder, or, when the holder
 * never shows, with the library's error.
 *
 * @param lockPath Lock file path.
 * @param staleAfterMs Age past which a lock is stale; sets the advisory heartbeat.
 * @returns The function that releases the advisory lock.
 */
function lockAdvisory(lockPath: string, staleAfterMs: number): () => void {
    for (let attempt = 0; ; attempt++) {
        try {
            return lockfile.lockSync(lockPath, {
                realpath: false,
                // Disable proper-lockfile's own stale recovery: its rmdir+remake is
                // not single-winner under concurrent recovery. recoverStaleAdvisoryLock
                // clears stale locks with one elected winner, so here mkdir is a
                // pure single-winner mutex. A live owner keeps the advisory mtime fresh
                // via `update`, so staleness is still detected — just by us, not here.
                stale: STALE_RECOVERY_DISABLED_MS,
                update: Math.max(1_000, Math.floor(staleAfterMs / 2)),
                retries: 0,
            });
        } catch (error) {
            const existing = readLockMetadata(lockPath);
            if (existing) {
                throw new NextSafelistStateLockedError(existing);
            }
            if (!isAdvisoryHeld(error) || attempt >= LOCK_HOLDER_WAIT_ATTEMPTS) {
                throw error;
            }
            sleepSync(LOCK_HOLDER_WAIT_MS);
        }
    }
}

/**
 * Acquire a metadata-backed state lock and recover stale locks automatically.
 *
 * @param lockPath Lock file path.
 * @param pidOrOptions Current process id for legacy tests or lock options.
 * @returns Lock handle with an idempotent release function.
 */
export function acquireNextSafelistStateLock(
    lockPath: string,
    pidOrOptions: number | NextSafelistStateLockOptions = {},
): NextSafelistStateLock {
    const options: NextSafelistStateLockOptions =
        typeof pidOrOptions === 'number' ? { pid: pidOrOptions } : pidOrOptions;
    const metadata = createLockMetadata(options);
    const staleAfterMs = options.staleAfterMs ?? DEFAULT_STALE_LOCK_MS;
    fs.mkdirSync(path.dirname(lockPath), { recursive: true });

    // Clear any stale advisory lock with a single elected winner before
    // proper-lockfile sees it, so its non-single-winner internal recovery
    // never runs. See recoverStaleAdvisoryLock.
    recoverStaleAdvisoryLock(lockPath, staleAfterMs);

    const releaseAdvisory = lockAdvisory(lockPath, staleAfterMs);

    const existing = readLockMetadata(lockPath);
    if (existing && isLockLive(existing, options)) {
        releaseAdvisory();
        throw new NextSafelistStateLockedError(existing);
    }
    try {
        atomicWriteFileSync(lockPath, `${JSON.stringify(metadata, null, 2)}\n`);
    } catch (error) {
        releaseAdvisory();
        throw error;
    }

    let released = false;
    const writeCurrentMetadata = (updatedAt: string): void => {
        atomicWriteFileSync(lockPath, `${JSON.stringify({ ...metadata, updatedAt }, null, 2)}\n`);
    };

    return {
        lockPath,
        token: metadata.token,
        heartbeat: () => {
            if (!released && readLockMetadata(lockPath)?.token === metadata.token) {
                writeCurrentMetadata(new Date(options.now ?? Date.now()).toISOString());
            }
        },
        release: () => {
            if (released) {
                return;
            }
            released = true;
            try {
                if (readLockMetadata(lockPath)?.token === metadata.token) {
                    fs.rmSync(lockPath, { force: true });
                }
            } catch {
                // Lock release is best-effort during process teardown.
            } finally {
                try {
                    releaseAdvisory();
                } catch {
                    // Advisory release is best-effort during process teardown.
                }
            }
        },
    };
}

/**
 * Read lock metadata from disk.
 *
 * @param lockPath Lock file path.
 * @returns Parsed lock metadata, or null for missing/legacy/corrupt locks.
 */
export function readNextSafelistStateLockMetadata(
    lockPath: string,
): NextSafelistStateLockMetadata | null {
    return readLockMetadata(lockPath);
}

/**
 * Whether the shard already on disk says the same thing as the one to write.
 *
 * The class list is compared, not just the source identity. A file's classes
 * used to be a pure function of its own text, so matching `sourceHash` was
 * enough to skip the write; cross-module resolution ended that. An importer
 * whose style module changed recompiles to different classes from byte-identical
 * source, and a check that stopped at the hash would keep the old shard — the
 * emitted class would then name a rule the safelist never mentioned.
 *
 * `timestamp` and `pid` are deliberately excluded: they differ on every write
 * and describe who wrote the shard, not what it says.
 *
 * @param filePath - Shard path.
 * @param shard - Shard about to be written.
 * @returns Whether writing would change nothing.
 */
function isExistingShardEquivalent(filePath: string, shard: ShardFile): boolean {
    try {
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<ShardFile>;
        return (
            parsed.version === shard.version &&
            parsed.sourcePath === shard.sourcePath &&
            parsed.sourceHash === shard.sourceHash &&
            sameClasses(parsed.classes, shard.classes) &&
            // The optional fields too: one an older version wrote without
            // them is replaced, so they arrive under the same format.
            sameOptionalFields(parsed, shard)
        );
    } catch {
        return false;
    }
}

/**
 * Whether two shards carry the same optional fields, in the form written.
 *
 * @param left - The shard on disk.
 * @param right - The shard about to be written.
 * @returns True when each optional field is absent from both or the same.
 */
function sameOptionalFields(left: Partial<ShardFile>, right: ShardFile): boolean {
    return (['authoredClasses', 'mergeLiterals', 'classSites', 'underscoreSites'] as const).every(
        field => JSON.stringify(left[field]) === JSON.stringify(right[field]),
    );
}

/**
 * One source of a class, at the key that writes it when the shard placed it.
 *
 * @param sourcePath - The source.
 * @param site - Where the shard placed the class, when it did.
 * @returns The origin.
 */
function originOf(sourcePath: string, site: NextShardClassSite | undefined): NextClassOrigin {
    if (site === undefined) return { sourcePath };
    const { line, column, key, value, more } = site;
    return {
        sourcePath,
        line,
        column,
        key,
        ...(value === undefined ? {} : { value }),
        ...(more === undefined ? {} : { more }),
    };
}

/**
 * Every source of each class, in path order, at the key each writes it.
 *
 * @param records - The kept shards, in path order.
 * @returns Class to origins.
 */
function collectClassOrigins(records: readonly ShardFile[]): Map<string, NextClassOrigin[]> {
    const origins = new Map<string, NextClassOrigin[]>();
    for (const { sourcePath, classes, classSites } of records) {
        const placed = new Map((classSites ?? []).map(site => [site.className, site]));
        for (const className of classes) {
            const origin = originOf(sourcePath, placed.get(className));
            const list = origins.get(className);
            if (list === undefined) origins.set(className, [origin]);
            else list.push(origin);
        }
    }
    return origins;
}

/**
 * Whether a value read from a shard is a list of sites of the shape written.
 *
 * @param value - The parsed `classSites` field.
 * @returns True for an array of well-formed sites.
 */
function isClassSiteList(value: unknown): value is NextShardClassSite[] {
    return (
        Array.isArray(value) &&
        value.every(
            site =>
                typeof site === 'object' &&
                site !== null &&
                typeof site.className === 'string' &&
                Number.isFinite(site.line) &&
                Number.isFinite(site.column) &&
                typeof site.key === 'string' &&
                (site.value === undefined || typeof site.value === 'string') &&
                (site.more === undefined || Number.isSafeInteger(site.more)),
        )
    );
}

/**
 * Whether a value read from a shard is a list of `_` sites of the shape written.
 *
 * @param value - The parsed `underscoreSites` field.
 * @returns True for an array of well-formed sites.
 */
function isUnderscoreSiteList(value: unknown): value is NextShardUnderscoreSite[] {
    return (
        Array.isArray(value) &&
        value.every(
            site =>
                typeof site === 'object' &&
                site !== null &&
                typeof site.key === 'string' &&
                typeof site.value === 'string' &&
                typeof site.className === 'string' &&
                Number.isFinite(site.line) &&
                Number.isFinite(site.column),
        )
    );
}

/**
 * Compare two normalized class lists.
 *
 * Both sides come from {@link normalizeShardInput}, which sorts and dedupes, so
 * position-wise equality is equality.
 *
 * @param left - Classes read from disk.
 * @param right - Classes about to be written.
 * @returns Whether the lists hold the same names.
 */
function sameClasses(left: readonly string[] | undefined, right: readonly string[]): boolean {
    return (
        Array.isArray(left) &&
        left.length === right.length &&
        left.every((value, index) => value === right[index])
    );
}

/**
 *
 * @param input
 */
function normalizeShardInput(input: NextSafelistShardInput): ShardFile {
    const sourcePath = path.resolve(input.sourcePath);
    const classes = sortStrings(
        new Set(input.classes.map(className => className.trim()).filter(Boolean)),
    );
    const cacheKey =
        input.cacheKey ??
        createHash('sha256').update(sourcePath).update('\0').update(input.sourceHash).digest('hex');

    return {
        version: NEXT_SAFELIST_SHARD_FORMAT,
        cacheKey,
        sourcePath,
        sourceHash: input.sourceHash,
        classes,
        ...(input.authoredClasses === undefined
            ? {}
            : { authoredClasses: sortStrings(new Set(input.authoredClasses)) }),
        ...(input.mergeLiterals === undefined
            ? {}
            : { mergeLiterals: sortStrings(new Set(input.mergeLiterals)) }),
        ...(input.classSites === undefined ? {} : { classSites: [...input.classSites] }),
        ...(input.underscoreSites === undefined || input.underscoreSites.length === 0
            ? {}
            : { underscoreSites: [...input.underscoreSites] }),
        timestamp:
            input.timestamp !== undefined && Number.isFinite(input.timestamp)
                ? input.timestamp
                : Date.now(),
        pid: input.pid ?? process.pid,
    };
}

/**
 * Every shard of the format this version reads.
 *
 * A file that does not parse, or is not a shard, is removed. A shard of
 * another format is kept: a session of another version may be the one that
 * wrote it, and removing it would take that session's classes too.
 *
 * @param shardsDir
 * @param rootDir - The project root, which a line about a shard names it from.
 */
function readShardRecords(shardsDir: string, rootDir: string): ShardRecord[] {
    let entries: fs.Dirent[];
    try {
        entries = fs.readdirSync(shardsDir, { withFileTypes: true });
    } catch {
        return [];
    }

    const records: ShardRecord[] = [];
    for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith('.json')) {
            continue;
        }
        const filePath = path.join(shardsDir, entry.name);
        try {
            const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<ShardFile>;
            const format = (parsed as { version?: unknown } | null)?.version;
            if (typeof format === 'number' && format !== NEXT_SAFELIST_SHARD_READ_FORMAT) {
                warnUnreadShard(rootDir, filePath, format);
                continue;
            }
            const record = normalizeShardRecord(filePath, parsed);
            if (record) {
                records.push(record);
            } else {
                fs.rmSync(filePath, { force: true });
            }
        } catch {
            fs.rmSync(filePath, { force: true });
        }
    }
    return records;
}

/**
 *
 * @param filePath
 * @param data
 */
function normalizeShardRecord(filePath: string, data: Partial<ShardFile>): ShardRecord | null {
    if (
        data.version !== NEXT_SAFELIST_SHARD_READ_FORMAT ||
        typeof data.cacheKey !== 'string' ||
        typeof data.sourcePath !== 'string' ||
        typeof data.sourceHash !== 'string' ||
        !Array.isArray(data.classes) ||
        typeof data.timestamp !== 'number' ||
        typeof data.pid !== 'number'
    ) {
        return null;
    }

    return {
        filePath,
        data: normalizeShardInput({
            cacheKey: data.cacheKey,
            sourcePath: data.sourcePath,
            sourceHash: data.sourceHash,
            classes: data.classes,
            // Absent in shards written before the merge table read them: a
            // string array or nothing, never a field of another shape.
            ...(Array.isArray(data.authoredClasses)
                ? { authoredClasses: data.authoredClasses }
                : {}),
            ...(Array.isArray(data.mergeLiterals) ? { mergeLiterals: data.mergeLiterals } : {}),
            ...(isClassSiteList(data.classSites) ? { classSites: data.classSites } : {}),
            ...(isUnderscoreSiteList(data.underscoreSites)
                ? { underscoreSites: data.underscoreSites }
                : {}),
            timestamp: data.timestamp,
            pid: data.pid,
        }),
    };
}

/**
 *
 * @param options
 */
function createLockMetadata(options: NextSafelistStateLockOptions): NextSafelistStateLockMetadata {
    const now = new Date(options.now ?? Date.now()).toISOString();
    const pid = options.pid ?? process.pid;
    return {
        version: 1,
        pid,
        token: options.token ?? randomUUID(),
        hostname: hostname(),
        root: path.resolve(options.root ?? process.cwd()),
        mode: options.mode ?? 'development',
        command: options.command ?? process.argv.join(' '),
        startedAt: now,
        updatedAt: now,
    };
}

/**
 *
 * @param lockPath
 */
function readLockMetadata(lockPath: string): NextSafelistStateLockMetadata | null {
    try {
        const parsed = JSON.parse(
            fs.readFileSync(lockPath, 'utf8'),
        ) as Partial<NextSafelistStateLockMetadata>;
        if (
            parsed.version !== 1 ||
            typeof parsed.pid !== 'number' ||
            typeof parsed.token !== 'string' ||
            typeof parsed.hostname !== 'string' ||
            typeof parsed.root !== 'string' ||
            (parsed.mode !== 'development' && parsed.mode !== 'production') ||
            typeof parsed.command !== 'string' ||
            typeof parsed.startedAt !== 'string' ||
            typeof parsed.updatedAt !== 'string'
        ) {
            return null;
        }
        return {
            version: 1,
            pid: parsed.pid,
            token: parsed.token,
            hostname: parsed.hostname,
            root: path.resolve(parsed.root),
            mode: parsed.mode,
            command: parsed.command,
            startedAt: parsed.startedAt,
            updatedAt: parsed.updatedAt,
        };
    } catch {
        return null;
    }
}

/**
 * Whether an advisory lock directory is stale (or absent).
 *
 * @param advisoryPath The proper-lockfile advisory directory.
 * @param staleAfterMs Age past which the lock is considered stale.
 * @returns True when the directory is missing or older than the threshold.
 */
function isAdvisoryLockStale(advisoryPath: string, staleAfterMs: number): boolean {
    try {
        return fs.statSync(advisoryPath).mtimeMs < Date.now() - staleAfterMs;
    } catch {
        return false; // Absent — nothing to recover.
    }
}

/**
 * Recover a stale advisory lock with a single, deterministic winner.
 *
 * proper-lockfile's own stale recovery (`rmdir` of the stale lock, then a
 * fresh `mkdir`) is not single-winner: when several processes recover the
 * same stale lock simultaneously, one can `rmdir` the lock another just
 * remade, so both believe they hold it. Reproduced under CI-level load (~3%
 * of rounds with 16 racing recoverers). proper-lockfile's internal recovery
 * is therefore disabled at the call site (a far-future `stale`), and the
 * stale lock is cleared here instead, before acquisition.
 *
 * A single recoverer is elected with an atomic `mkdir` on a sibling election
 * directory. The elected process removes the stale lock dir; everyone else
 * skips. No process can create a *fresh* lock while the stale dir is still
 * present (proper-lockfile's `mkdir` would get `EEXIST`), so the recoverer
 * never races a freshly-acquired lock — the failure mode the rename approach
 * suffered. Acquisition is then the sole mutex: `lockSync`'s atomic `mkdir`
 * on the now-empty path elects exactly one winner.
 *
 * The election dir is itself reclaimed if a crashed recoverer leaks it; that
 * reclaim can double-run harmlessly, because removing an already-absent stale
 * dir is idempotent and acquisition — not recovery — decides the winner.
 *
 * @param lockPath Lock file path (the advisory dir is `${lockPath}.lock`).
 * @param staleAfterMs Age past which an advisory lock is considered stale.
 */
function recoverStaleAdvisoryLock(lockPath: string, staleAfterMs: number): void {
    const advisoryPath = `${lockPath}.lock`;
    if (!isAdvisoryLockStale(advisoryPath, staleAfterMs)) {
        return; // Fresh (live owner heartbeating) or absent.
    }
    const electionPath = `${lockPath}.recover`;
    // Reclaim a leaked election dir from a crashed recoverer (best-effort).
    if (isAdvisoryLockStale(electionPath, staleAfterMs)) {
        try {
            fs.rmdirSync(electionPath);
        } catch {
            // Another process reclaimed it first; fall through to mkdir.
        }
    }
    try {
        fs.mkdirSync(electionPath);
    } catch {
        return; // Another process is recovering. We contend on acquisition.
    }
    try {
        // Sole recoverer. The stale dir cannot have become fresh: a fresh lock
        // needs an empty advisory path, but the stale dir still occupies it.
        if (isAdvisoryLockStale(advisoryPath, staleAfterMs)) {
            try {
                fs.rmdirSync(advisoryPath);
            } catch {
                // Already gone, or non-empty on a foreign FS — acquisition copes.
            }
        }
    } finally {
        try {
            fs.rmdirSync(electionPath);
        } catch {
            // Best-effort release; a leaked dir is reclaimed on the next run.
        }
    }
}

/**
 *
 * @param metadata
 * @param options
 */
function isLockLive(
    metadata: NextSafelistStateLockMetadata,
    options: NextSafelistStateLockOptions,
): boolean {
    const staleAfterMs = options.staleAfterMs ?? DEFAULT_STALE_LOCK_MS;
    const updatedAt = Date.parse(metadata.updatedAt);
    const now = options.now ?? Date.now();
    if (Number.isFinite(updatedAt) && now - updatedAt > staleAfterMs) {
        return false;
    }
    // Locks written by a different host cannot be probed with a local
    // `process.kill(pid, 0)` check — that would compare the remote pid to
    // local processes and either steal a live lock (when the pid is not
    // present locally) or false-positive (when the pid happens to be reused
    // by an unrelated local process). Treat cross-host locks as live within
    // the staleness window; staleAfterMs is the only mechanism that lets
    // another host recover a crashed peer.
    if (metadata.hostname !== (options.hostname ?? hostname())) {
        return true;
    }
    return (options.isProcessAlive ?? isProcessAlive)(metadata.pid);
}

/**
 *
 * @param pid
 */
function isProcessAlive(pid: number): boolean {
    try {
        process.kill(pid, 0);
        return true;
    } catch {
        return false;
    }
}

/**
 * Raised when the safelist state lock is held by a live owner.
 *
 * Carries the owner's own metadata, so a caller can decide what to do about a
 * particular owner without reading the message. The Turbopack loader is the
 * one caller that does: a watcher holding this lock is not a conflict for it,
 * because the shard it just wrote is what wakes that watcher.
 */
export class NextSafelistStateLockedError extends CsszyxError {
    readonly holder: NextSafelistStateLockMetadata;

    /**
     * A csszyx error, `next-safelist-locked`, whose args name the holder.
     *
     * @param holder - metadata read from the lock file.
     */
    constructor(holder: NextSafelistStateLockMetadata) {
        const args = {
            pid: holder.pid,
            root: holder.root,
            mode: holder.mode,
            host: holder.hostname,
            updatedAt: holder.updatedAt,
            command: holder.command,
        };
        super({
            code: 'next-safelist-locked',
            args,
            message: diagnosticMessage('next-safelist-locked', args),
        });
        this.name = 'NextSafelistStateLockedError';
        this.holder = holder;
    }
}

/** The `command` a `csszyx next watch` process records on the lock. */
export const NEXT_WATCH_LOCK_COMMAND = 'csszyx next watch';

/** The `command` the Turbopack loader records on the lock. */
export const NEXT_TURBO_LOADER_LOCK_COMMAND = 'csszyx next turbo-loader';

/**
 * The `command` a standalone `csszyx next prebuild` records on the lock.
 *
 * `next watch` runs a prebuild at startup too, but records
 * {@link NEXT_WATCH_LOCK_COMMAND}: its initial cycle follows and reads every
 * shard the loader writes meanwhile, so the loader may step aside for it. A
 * standalone prebuild has no such follow-up.
 */
export const NEXT_PREBUILD_LOCK_COMMAND = 'csszyx next prebuild';
