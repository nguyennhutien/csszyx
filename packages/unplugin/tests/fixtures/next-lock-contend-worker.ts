import { existsSync } from 'node:fs';
import { dirname } from 'node:path';

import {
    acquireNextSafelistStateLock,
    NextSafelistStateLockedError,
} from '../../src/next-safelist-state.js';

// Takes and releases one lock in a loop beside other copies of itself, and
// prints how each acquire ended: with the lock, with an error that names the
// holder, or with an error that names nobody.
const [lockPath, barrierPath, roundsValue] = process.argv.slice(2);
if (!lockPath || !barrierPath || !roundsValue) {
    throw new Error('Expected lockPath, barrierPath, and rounds worker arguments.');
}

process.stdout.write('ready\n');
while (!existsSync(barrierPath)) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
}

const seen = { acquired: 0, named: 0, unnamed: [] as string[] };
for (let round = 0; round < Number(roundsValue); round++) {
    try {
        const lock = acquireNextSafelistStateLock(lockPath, {
            root: dirname(lockPath),
            mode: 'development',
            command: 'next-lock-contend-worker',
        });
        seen.acquired++;
        lock.release();
    } catch (error) {
        if (error instanceof NextSafelistStateLockedError) {
            seen.named++;
        } else {
            // What it was, so a failing run on another platform says which error to read.
            const code = (error as NodeJS.ErrnoException | null)?.code ?? 'no code';
            seen.unnamed.push(`${code}: ${error instanceof Error ? error.message : String(error)}`);
        }
    }
}
process.stdout.write(`${JSON.stringify(seen)}\n`);
