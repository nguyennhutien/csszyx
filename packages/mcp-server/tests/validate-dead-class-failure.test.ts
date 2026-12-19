/**
 * `csszyx_validate` when asking the project's Tailwind about the classes
 * throws: the rest of the answer stands, and `classesUnchecked` says why.
 */
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

/** The package directory: where the package's own test run starts, and where Tailwind resolves from in it. */
const PACKAGE_DIR = fileURLToPath(new URL('..', import.meta.url));

// Each call throws the next value: an Error, then a value that is not one.
const thrown = vi.hoisted(() => {
    const values: unknown[] = [new Error('the stylesheet compile crashed'), 'no stylesheet'];
    return { next: () => values.shift() };
});

vi.mock('@csszyx/cli', async importOriginal => {
    const real = await importOriginal<typeof import('@csszyx/cli')>();
    return {
        ...real,
        projectAnswers: (cwd: string) => ({
            ...real.projectAnswers(cwd),
            classFindings: () => Promise.reject(thrown.next()),
        }),
    };
});

const { handleValidateInProject } = await import('../src/tools/validate');

describe('csszyx_validate, when the class question throws', () => {
    it('answers the rest and says the classes went unchecked', async () => {
        const reply = JSON.parse(
            (await handleValidateInProject({ sz: { z: 1.5 } }, { cwd: PACKAGE_DIR })).content[0]
                .text,
        );
        expect(reply.valid).toBe(true);
        expect(reply.transformResult.className).toBe('z-1.5');
        expect(reply.classesUnchecked).toBe('asking it failed: the stylesheet compile crashed');
        const again = JSON.parse(
            (await handleValidateInProject({ sz: { z: 1.5 } }, { cwd: PACKAGE_DIR })).content[0]
                .text,
        );
        expect(again.classesUnchecked).toBe('asking it failed: no stylesheet');
    }, 60_000);
});
