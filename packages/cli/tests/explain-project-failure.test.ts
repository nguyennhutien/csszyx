/**
 * `csszyx explain` when asking the project throws, for its prefix or for its
 * classes: the className is still the answer, and the reason the classes
 * were not checked is said in its place.
 */
import { stripVTControlCharacters } from 'node:util';

import { afterEach, describe, expect, it, vi } from 'vitest';

const fails = vi.hoisted(() => ({ at: 'prefix' as 'prefix' | 'classFindings' }));

vi.mock('../src/scanner/project-answers.js', () => ({
    projectAnswers: () => ({
        prefix: () =>
            fails.at === 'prefix'
                ? Promise.reject(new Error('the config threw'))
                : Promise.resolve({ prefix: null, unread: null }),
        // A thrown value that is not an Error is said as it is.
        classFindings: () => Promise.reject('the stylesheet compile crashed'),
    }),
}));

const { explain } = await import('../src/commands/explain.js');

afterEach(() => {
    process.exitCode = undefined;
    vi.restoreAllMocks();
});

describe('explain, when asking the project throws', () => {
    it.each([
        ['prefix', 'the config threw'],
        ['classFindings', 'the stylesheet compile crashed'],
    ] as const)('says the classes went unchecked when %s throws', async (at, reason) => {
        fails.at = at;
        const lines: string[] = [];
        vi.spyOn(console, 'log').mockImplementation((...parts: unknown[]) => {
            lines.push(stripVTControlCharacters(parts.join(' ')));
        });
        await explain('{ z: 1.5 }', { json: true });
        expect(JSON.parse(lines[0])).toEqual(
            expect.objectContaining({
                className: 'z-1.5',
                classFindings: [],
                classesUnchecked: `asking it failed: ${reason}`,
            }),
        );
        expect(process.exitCode).toBeUndefined();
    });
});
