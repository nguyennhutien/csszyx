/**
 * What reading a module's runtime imports costs. The plugin asks once per
 * helper a module needs, on the same text, so the lexer pass behind the
 * answer is paid once per text; and the pass stays linear on the shapes the
 * lexer and the clause pattern keep state for.
 */
import { describe, expect, it } from 'vitest';
import { cpuMsPerCall } from '../../core/tests/helpers/cpu-time.js';
import { startsInCode } from '../src/js-lexer.js';
import { findRuntimeImportClause, importsRuntimeHelper } from '../src/runtime-import-scan.js';

const HELPERS = [
    '_sz',
    '_szMerge',
    '__szColorVar',
    '__szSpacingVar',
    '__szUnitVar',
    'szr',
    'cx',
    'dynamic',
];
const fill = (unit: string, size: number): string => unit.repeat(Math.ceil(size / unit.length));

/**
 * A module of `size` characters with a runtime import at its top.
 *
 * @param size - Characters of code after the import.
 * @returns The module.
 */
function moduleOf(size: number): string {
    return `import { _sz } from '@csszyx/runtime';\n${fill("const a = 'x'; // note\n", size)}`;
}

/**
 * The fastest CPU time of each call, the two taken in turn after a warm-up.
 *
 * @param calls - The calls to compare.
 * @returns The fastest time of each.
 */
function fastest(...calls: Array<() => unknown>): number[] {
    const best = calls.map(() => Number.POSITIVE_INFINITY);
    for (let run = 0; run < 5; run++) {
        calls.forEach((call, side) => {
            const ms = cpuMsPerCall(call);
            if (run > 0) best[side] = Math.min(best[side] as number, ms);
        });
    }
    return best;
}

describe('asking about every helper a module needs', () => {
    it('reads the module once, not once per helper', () => {
        // A fresh string per call, so a call asks about a text never read.
        let n = 0;
        const fresh = (): string => `${moduleOf(100_000)}// ${n++}\n`;
        const [one, all] = fastest(
            () => importsRuntimeHelper(fresh(), '_sz'),
            () => {
                const code = fresh();
                for (const helper of HELPERS) importsRuntimeHelper(code, helper);
            },
        );

        expect((all as number) / (one as number)).toBeLessThan(2);
    });

    it('finds the clause to append to without another read', () => {
        let n = 0;
        const fresh = (): string => `${moduleOf(100_000)}// ${n++}\n`;
        const [one, both] = fastest(
            () => importsRuntimeHelper(fresh(), '_sz'),
            () => {
                const code = fresh();
                importsRuntimeHelper(code, '_sz');
                findRuntimeImportClause(code);
            },
        );

        expect((both as number) / (one as number)).toBeLessThan(1.5);
    });
});

describe('reading runtime imports in linear time', () => {
    // Each shape at 250 KB and at four times that: linear is about x4,
    // quadratic x16; the bound sits between, the shape its own control.
    it.each<[string, (size: number) => string]>([
        ['clauses that never close', size => fill('import { _sz, ', size)],
        ['clauses that close with no from', size => fill('import { _sz } ', size)],
        [
            'clauses inside comments',
            size => fill("// import { _sz } from '@csszyx/runtime'\n", size),
        ],
        [
            'clauses inside strings',
            size => fill('\'import { _sz } from "@csszyx/runtime"\';\n', size),
        ],
        [
            'clauses full of comments',
            size => `import { ${fill('/* c */ a, ', size)} } from '@csszyx/runtime';`,
        ],
    ])('reads %s', (_case, shape) => {
        // A new text per call: the last text read is remembered, and timing
        // the same text again would time the memo.
        const small = shape(250_000);
        const large = shape(1_000_000);
        let n = 0;
        const [smallMs, largeMs] = fastest(
            () => importsRuntimeHelper(`${small}\n// ${n++}`, '_sz'),
            () => importsRuntimeHelper(`${large}\n// ${n++}`, '_sz'),
        );

        expect((largeMs as number) / (smallMs as number)).toBeLessThan(8);
    });

    it('places offsets in linear time', () => {
        const text = (size: number): string => fill("a 'b' /* c */ `d${e}` ", size);
        const offsets = (size: number): number[] =>
            Array.from({ length: size / 10 }, (_, i) => i * 10);
        const smallText = text(250_000);
        const largeText = text(1_000_000);
        const [small, large] = fastest(
            () => startsInCode(smallText, offsets(250_000)),
            () => startsInCode(largeText, offsets(1_000_000)),
        );

        expect((large as number) / (small as number)).toBeLessThan(8);
    });
});
