/**
 * Parsing a nested `a<(b = …)` grows with its depth, not with two to its power.
 *
 * In a TypeScript file the parser has two readings to try at `a<(b = `: type
 * arguments after `<`, and the parameters of an arrow function at `(b =`. A
 * parser that parses the rest of the file once for each reading it gives up
 * does twice the work at every level, and keeps the memory of each attempt:
 * 232 bytes nested 20 deep took 742 MB in `csszyx check`, and the nesting
 * guard does not see it, since each level is one bracket and 24 levels are
 * already past 2 GB.
 *
 * The file below is valid TypeScript. Its last line is the nested expression;
 * the `szv` call above it is what sends the file to the parser, where an `sz`
 * attribute with a literal object alone is lowered without a whole-file parse.
 */
import { describe, expect, it } from 'vitest';
import { cpuMsPerCall } from '../../core/tests/helpers/cpu-time.js';

import { ENGINES } from './engine-parity-harness.js';

/**
 * A module whose last statement nests `[a<(b = ` to the given depth.
 *
 * @param depth - The nesting depth of the comparison with a parenthesised default.
 * @returns The module source.
 */
function nested(depth: number): string {
    return [
        'export const box = szv({ base: { p: 4 } });',
        `const x = ${'[a<(b = '.repeat(depth)}1${')]'.repeat(depth)};`,
    ].join('\n');
}

describe('the cost of a nested comparison with a parenthesised default', () => {
    for (const [name, engine] of ENGINES) {
        it(`${name} reads a file twice as deep in a few times the CPU time`, () => {
            const run = (source: string) => () => engine(source, { filename: '/p/Nested.tsx' });
            const shallow = nested(9);
            const deep = nested(18);
            // The `szv` call is lowered at both depths, so the file reached
            // the parser and the ratio compares like with like.
            expect([...(run(shallow)().classes ?? [])]).toContain('p-4');
            const ratio = cpuMsPerCall(run(deep)) / cpuMsPerCall(run(shallow));
            // Twice the depth: a parse that grows with the depth reads about
            // x2; one that doubles per level reads x100 and more.
            expect(ratio).toBeLessThan(8);
        }, 120_000);
    }
});
