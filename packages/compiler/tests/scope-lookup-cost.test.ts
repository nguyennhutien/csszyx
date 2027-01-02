/**
 * Resolving same-file bindings stays far below the square of the file's size.
 *
 * Every `sz={name}` asks the scope tracker which binding the name reads. That
 * lookup scanned every binding of the file, and fetching the initializer it
 * found walked the whole program again, so lowering a file grew with the
 * square of its size: four times the components cost about fifteen times the
 * time on both artifacts. Each component here reads its own object, has
 * parameters of its own and a loop counter every component names the same,
 * the shape a generated or barrel-like file has.
 *
 * Matching the writes of one shared name to its bindings is still quadratic
 * in how many components write it (see `Names::resolve_writes`). That term is
 * small at these sizes, so the bound below catches the old growth, not the
 * remaining one.
 */
import { describe, expect, it } from 'vitest';
import { cpuMsPerCall } from '../../core/tests/helpers/cpu-time.js';

import { ENGINES } from './engine-parity-harness.js';

/**
 * A module of `n` components, each reading a same-file object and an import.
 *
 * @param n - Component count.
 * @returns The module source.
 */
function moduleOf(n: number): string {
    const parts = ["import { cardSz } from './styles';"];
    for (let i = 0; i < n; i++) {
        parts.push(
            `const s${i} = { p: 4, m: ${i % 8} };`,
            // A loop counter every component declares and writes under one
            // name: the shape where each write is matched to its binding.
            `export const C${i} = ({ a${i}, b${i} }) => { for (let k = 0; k < 2; k++) {} return [<div sz={s${i}} />, <div sz={{ ...cardSz, ...s${i} }} />]; };`,
        );
    }
    return parts.join('\n');
}

const REGISTRY = { './styles': { cardSz: { rounded: 'lg' } } };

describe('the cost of resolving bindings in a large file', () => {
    for (const [name, engine] of ENGINES) {
        it(`${name} stays far below the square of the component count`, () => {
            const small = moduleOf(200);
            const large = moduleOf(800);
            const run = (source: string) => () =>
                engine(source, { filename: '/p/Many.tsx', crossModuleSzObjects: REGISTRY });
            // Same output shape at both sizes, so the ratio compares like with like.
            expect([...(run(small)().classes ?? [])]).toContain('p-4');
            // The first calls with a registry warm the engine and its caches;
            // timed first, the larger input would carry that cost alone.
            for (const source of [small, large, small]) run(source)();
            // The least of three samples: compiling the wasm in the background
            // or a collection can land in one, and read x8.9 once on a runner.
            // A lookup that grows with the square is slow in every sample.
            const cost = (source: string) =>
                Math.min(...[1, 2, 3].map(() => cpuMsPerCall(run(source))));
            const ratio = cost(large) / cost(small);
            // 4x the input: measured x4.2-4.9 here, the old lookup read x15.
            expect(ratio).toBeLessThan(8);
        }, 120_000);
    }
});
