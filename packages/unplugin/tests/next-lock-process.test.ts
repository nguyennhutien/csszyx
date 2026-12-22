import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

const tempDirs: string[] = [];
const workerPath = fileURLToPath(new URL('./fixtures/next-lock-worker.ts', import.meta.url));
const contendWorkerPath = fileURLToPath(
    new URL('./fixtures/next-lock-contend-worker.ts', import.meta.url),
);

afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
        rmSync(dir, { recursive: true, force: true });
    }
});

interface WorkerResult {
    code: number | null;
    stdout: string;
    stderr: string;
}

interface WorkerHandle {
    ready: Promise<void>;
    acquired: Promise<boolean>;
    result: Promise<WorkerResult>;
}

function tempRoot(): string {
    const root = mkdtempSync(join(tmpdir(), 'csszyx-next-lock-process-'));
    tempDirs.push(root);
    return root;
}

function spawnWorker(
    lockPath: string,
    barrierPath: string,
    releasePath: string,
    staleAfterMs = 2_000,
): WorkerHandle {
    const child = spawn(
        process.execPath,
        ['--import', 'tsx', workerPath, lockPath, barrierPath, releasePath, String(staleAfterMs)],
        {
            cwd: process.cwd(),
            stdio: ['ignore', 'pipe', 'pipe'],
        },
    );
    let stdout = '';
    let stderr = '';
    let readyResolved = false;
    let acquiredResolved = false;
    let resolveReady: () => void = () => {};
    let rejectReady: (reason: Error) => void = () => {};
    let resolveAcquired: (value: boolean) => void = () => {};
    const ready = new Promise<void>((resolve, reject) => {
        resolveReady = resolve;
        rejectReady = reject;
    });
    const acquired = new Promise<boolean>(resolve => {
        resolveAcquired = resolve;
    });

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => {
        stdout += chunk;
        if (!readyResolved && stdout.includes('ready\n')) {
            readyResolved = true;
            resolveReady();
        }
        if (!acquiredResolved && stdout.includes('acquired:')) {
            acquiredResolved = true;
            resolveAcquired(true);
        }
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', chunk => {
        stderr += chunk;
    });

    return {
        ready,
        acquired,
        result: new Promise(resolve => {
            child.on('close', code => {
                // A worker that dies before it is ready (a module it imports
                // will not load) never prints `ready`: fail with what it said
                // rather than wait out the test timeout on every retry.
                if (!readyResolved) {
                    readyResolved = true;
                    rejectReady(
                        new Error(`lock worker exited ${code} before it was ready:\n${stderr}`),
                    );
                }
                if (!acquiredResolved) {
                    acquiredResolved = true;
                    resolveAcquired(false);
                }
                resolve({ code, stdout, stderr });
            });
        }),
    };
}

// Each case spawns a handful of real Node processes (node --import tsx) that
// race for a filesystem advisory lock. Spawn + tsx-compile + barrier sync are
// wall-clock heavy and vary with CI load, so a fixed timeout can trip even
// though the lock logic is correct. Retry absorbs that timing flake, and the
// per-test timeout is generous relative to a warm local run (~1-2s).
describe('Next safelist advisory lock across processes', { retry: 2 }, () => {
    it('allows exactly one process to recover a stale lock', async () => {
        const root = tempRoot();
        const lockPath = join(root, '.csszyx/cache/state.lock');
        const advisoryPath = `${lockPath}.lock`;
        const barrierPath = join(root, 'start-workers');
        const releasePath = join(root, 'release-winner');
        mkdirSync(advisoryPath, { recursive: true });
        writeFileSync(
            lockPath,
            `${JSON.stringify({
                version: 1,
                pid: 2_147_483_647,
                token: 'dead-owner',
                hostname: 'stale-host',
                root,
                mode: 'development',
                command: 'stale-worker',
                startedAt: '2020-01-01T00:00:00.000Z',
                updatedAt: '2020-01-01T00:00:00.000Z',
            })}\n`,
            'utf8',
        );
        const staleTime = new Date(Date.now() - 10_000);
        utimesSync(advisoryPath, staleTime, staleTime);

        const workerCount = 6;
        const workers = Array.from({ length: workerCount }, () =>
            spawnWorker(lockPath, barrierPath, releasePath),
        );
        await Promise.all(workers.map(worker => worker.ready));
        writeFileSync(barrierPath, 'go\n', 'utf8');
        const acquisitions = await Promise.all(workers.map(worker => worker.acquired));
        try {
            expect(acquisitions.filter(Boolean)).toHaveLength(1);
        } finally {
            writeFileSync(releasePath, 'release\n', 'utf8');
        }
        const results = await Promise.all(workers.map(worker => worker.result));

        const winners = results.filter(result => result.stdout.includes('acquired:'));
        const locked = results.filter(
            result => result.code === 2 && result.stderr.includes('[csszyx] next-safelist-locked:'),
        );
        expect(winners).toHaveLength(1);
        expect(winners[0]?.code).toBe(0);
        expect(locked).toHaveLength(workerCount - 1);
        expect(existsSync(lockPath)).toBe(false);
        expect(existsSync(advisoryPath)).toBe(false);
    }, 45_000);

    it('keeps a live owner exclusive against concurrent contenders', async () => {
        const root = tempRoot();
        const lockPath = join(root, '.csszyx/cache/state.lock');
        const ownerBarrier = join(root, 'start-owner');
        const ownerRelease = join(root, 'release-owner');
        const contenderBarrier = join(root, 'start-contenders');
        const contenderRelease = join(root, 'release-contenders');
        mkdirSync(dirname(lockPath), { recursive: true });

        const owner = spawnWorker(lockPath, ownerBarrier, ownerRelease);
        await owner.ready;
        writeFileSync(ownerBarrier, 'go\n', 'utf8');
        await expect(owner.acquired).resolves.toBe(true);

        const contenderCount = 4;
        const contenders = Array.from({ length: contenderCount }, () =>
            spawnWorker(lockPath, contenderBarrier, contenderRelease),
        );
        await Promise.all(contenders.map(worker => worker.ready));
        writeFileSync(contenderBarrier, 'go\n', 'utf8');
        let contenderResults: WorkerResult[];
        try {
            await expect(Promise.all(contenders.map(worker => worker.acquired))).resolves.toEqual(
                Array.from({ length: contenderCount }, () => false),
            );
            contenderResults = await Promise.all(contenders.map(worker => worker.result));
        } finally {
            writeFileSync(ownerRelease, 'release\n', 'utf8');
        }
        const ownerResult = await owner.result;

        expect(ownerResult.code).toBe(0);
        expect(ownerResult.stdout).toContain('acquired:');
        expect(
            contenderResults.every(
                result =>
                    result.code === 2 && result.stderr.includes('[csszyx] next-safelist-locked:'),
            ),
        ).toBe(true);
    }, 45_000);
});

/**
 * Run one contending worker to its end.
 *
 * @param lockPath Lock every worker takes.
 * @param barrierPath File whose appearance starts the loop.
 * @param rounds Acquires the worker tries.
 * @returns When the worker is ready to start, and how its acquires ended.
 */
function spawnContender(
    lockPath: string,
    barrierPath: string,
    rounds: number,
): { ready: Promise<void>; seen: Promise<{ acquired: number; named: number; unnamed: string[] }> } {
    const child = spawn(
        process.execPath,
        ['--import', 'tsx', contendWorkerPath, lockPath, barrierPath, String(rounds)],
        { cwd: process.cwd(), stdio: ['ignore', 'pipe', 'pipe'] },
    );
    let stdout = '';
    let stderr = '';
    let resolveReady: () => void = () => {};
    const ready = new Promise<void>(resolve => {
        resolveReady = resolve;
    });
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => {
        stdout += chunk;
        if (stdout.includes('ready\n')) resolveReady();
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', chunk => {
        stderr += chunk;
    });
    return {
        ready,
        seen: new Promise((resolve, reject) => {
            child.on('close', code => {
                // A worker that dies before it is ready never prints `ready`:
                // let the test go on to this result and fail with what it said.
                resolveReady();
                const line = stdout.split('\n').find(each => each.startsWith('{'));
                if (code !== 0 || line === undefined) {
                    reject(new Error(`contending worker exited ${code}:\n${stderr}`));
                    return;
                }
                resolve(JSON.parse(line));
            });
        }),
    };
}

describe('Next safelist lock under contention', { retry: 2 }, () => {
    // A holder has no metadata on disk between taking the advisory directory
    // and writing the file, and between removing the file and letting the
    // directory go. An acquire that lands there has to end with the lock or
    // with the holder's name: `csszyx next watch` and the Turbopack loader
    // step aside only for a holder they can read.
    it('ends every acquire with the lock or with the name of its holder', async () => {
        const root = tempRoot();
        const lockPath = join(root, '.csszyx/cache/state.lock');
        const barrierPath = join(root, 'start-workers');
        const rounds = 2_000;
        const workers = [0, 1, 2].map(() => spawnContender(lockPath, barrierPath, rounds));
        await Promise.all(workers.map(worker => worker.ready));
        writeFileSync(barrierPath, '');
        const seen = await Promise.all(workers.map(worker => worker.seen));

        for (const worker of seen) {
            expect(worker.unnamed).toEqual([]);
            expect(worker.acquired + worker.named).toBe(rounds);
            expect(worker.acquired).toBeGreaterThan(0);
        }
        // The workers did meet: without a held lock the case proves nothing.
        expect(seen.reduce((sum, worker) => sum + worker.named, 0)).toBeGreaterThan(0);
    }, 60_000);
});
