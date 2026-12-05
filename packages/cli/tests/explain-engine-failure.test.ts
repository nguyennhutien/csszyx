/**
 * `csszyx explain` when the engine itself throws: not a refusal of the input.
 * A csszyx error says what failed in the registry's words, so it is printed
 * as it is; anything else is a csszyx bug, and the command says how to report
 * it.
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';

import { szDiagnosticError } from '@csszyx/compiler';
import { afterEach, describe, expect, it, vi } from 'vitest';

const engine = vi.hoisted(() => ({ throws: new Error('unset') as unknown }));

vi.mock('@csszyx/compiler/engine', () => ({
    transformSource: () => {
        throw engine.throws;
    },
}));

const { explain } = await import('../src/commands/explain.js');

// No package.json: no stylesheet is read, and the engine throws first anyway.
const OUTSIDE = mkdtempSync(path.join(tmpdir(), 'csszyx-explain-'));

afterEach(() => {
    process.exitCode = undefined;
    vi.restoreAllMocks();
});

/**
 * Run `explain` and collect what it printed.
 *
 * @param json - Whether to ask for JSON.
 * @returns Every printed line, colour codes removed.
 */
async function explained(json = false): Promise<string[]> {
    const lines: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...parts: unknown[]) => {
        lines.push(stripVTControlCharacters(parts.join(' ')));
    });
    await explain('{ p: 4 }', { cwd: OUTSIDE, json });
    return lines;
}

describe('explain, when the engine throws', () => {
    it('prints a csszyx error in its own words, with no second header', async () => {
        const error = szDiagnosticError('internal-error', {
            where: 'transformWasm',
            detail: 'the wasm engine returned no result',
        });
        engine.throws = error;

        expect(await explained()).toEqual([error.message]);
        expect(process.exitCode).toBe(1);
    });

    it('says how to report any other throw, without its class name', async () => {
        engine.throws = new TypeError("Cannot read properties of undefined (reading 'kind')");

        expect(await explained()).toEqual([
            "✗ Could not explain this sz object: Cannot read properties of undefined (reading 'kind')\n" +
                '  help: report this csszyx bug at https://github.com/nguyennhutien/csszyx/issues with this message, the csszyx version and the sz object you passed.',
        ]);
        expect(process.exitCode).toBe(1);
    });

    it('reports a thrown value that is not an Error as it is', async () => {
        engine.throws = 'no engine';

        expect((await explained())[0]).toMatch(
            /^✗ Could not explain this sz object: no engine\n {2}help: /,
        );
    });

    it('prints either failure as one JSON document with --json', async () => {
        engine.throws = szDiagnosticError('internal-error', {
            where: 'transformWasm',
            detail: 'the wasm engine returned no result',
        });
        expect(JSON.parse((await explained(true)).join('\n')).error).toEqual(
            expect.objectContaining({
                code: 'internal-error',
                message: 'An internal check failed in `transformWasm`, so csszyx stops.',
                note: 'the check that failed: the wasm engine returned no result.',
                url: 'https://csszyx.com/e/internal-error',
            }),
        );

        engine.throws = new TypeError('boom');
        expect(JSON.parse((await explained(true)).join('\n'))).toEqual({
            error: {
                message: 'Could not explain this sz object: boom',
                help: expect.stringContaining('report this csszyx bug'),
            },
        });
        expect(process.exitCode).toBe(1);
    });
});
