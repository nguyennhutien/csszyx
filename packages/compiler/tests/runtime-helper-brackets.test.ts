/**
 * A runtime value in the author's brackets (ADR 0037 §2, ADR 0042 §2) on a
 * key whose runtime value goes through a CSS-variable helper.
 *
 * `__szSpacingVar('[3px]', 'p')` returned `[3px]`, so `sz={{ p: x }}` with
 * `x = '[3px]'` wrote `padding: [3px]`, which the browser drops, where the
 * literal `p: '[3px]'` lowers to `p-[3px]`. The unit and colour helpers did
 * the same (`var(--color-[#abc])`), and a bracket that wraps no value as one
 * pair passed through every helper, where the static lowering writes nothing
 * and reports `bracketed-value` (TASK-13.159).
 *
 * The oracle is the static lowering of the same literal: a bracket class is
 * the value inside it, and no class is no value with the same report.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { __szColorVar } from '../src/color-var.js';
import { __szFactorVar, __szSpacingVar, __szUnitVar } from '../src/spacing-var.js';
import { transform as runtimeTransform } from '../src/transform-core.js';
import { productionMessage, runtimeMessage } from './engine-message.js';
import { captureWarnings, ENGINES } from './engine-parity-harness.js';

afterEach(() => {
    vi.restoreAllMocks();
});

// Each key with the helper the compiled code calls for its runtime value.
const HELPERS: ReadonlyArray<readonly [key: string, resolve: (v: unknown) => unknown]> = [
    ['p', v => __szSpacingVar(v, 'p')],
    ['w', v => __szSpacingVar(v, 'w')],
    ['rotate', v => __szUnitVar(v, 'deg', 'rotate')],
    ['duration', v => __szUnitVar(v, 'ms', 'duration')],
    ['opacity', v => __szFactorVar(v, 'opacity')],
    ['bg', v => __szColorVar(v as string, 'bg')],
    ['borderColor', v => __szColorVar(v as string, 'borderColor')],
];

/** Values in brackets, one pair or not, with no `_` for Tailwind to decode. */
const VALUES = [
    '[3px]',
    '[45deg]',
    '[200ms]',
    '[#abc]',
    '[.5]',
    '[red]',
    '[4]',
    '[50%]',
    '[calc(1px+2px)]',
    '[var(--x)]',
    '-[3px]',
    '![3px]',
    '[]',
    '[[3px]]',
    '[3px',
    '3px]',
    '[a][b]',
    '[a]b]',
    '[--x]',
    '(--x)',
    '[1/2]',
    '[length:3px]',
];

/**
 * Every line a call prints, through `console.warn` or `console.error`.
 *
 * @param run - The call.
 * @returns What it returned, and the lines.
 */
function printed<T>(run: () => T): { result: T; lines: string[] } {
    const lines: string[] = [];
    const keep = (...args: unknown[]): void => {
        lines.push(args.map(String).join(' '));
    };
    const warn = vi.spyOn(console, 'warn').mockImplementation(keep);
    const error = vi.spyOn(console, 'error').mockImplementation(keep);
    try {
        return { result: run(), lines };
    } finally {
        warn.mockRestore();
        error.mockRestore();
    }
}

describe('a runtime value in brackets resolves as its static class does', () => {
    describe.each(HELPERS)('%s', (key, resolve) => {
        it.each(VALUES)('%s', value => {
            const fixed = printed(() => runtimeTransform({ [key]: value }).className);
            const bracket = /^[\w-]+-\[([^[\]]+)\]$/.exec(fixed.result);
            const variable = /^[\w-]+-\((--[\w-]+)\)$/.exec(fixed.result);
            const runtime = printed(() => resolve(value));

            if (bracket || variable) {
                // `p-(--x)` is Tailwind's spelling of `p-[var(--x)]`.
                expect(runtime.result).toBe(bracket ? bracket[1] : `var(${variable?.[1]})`);
                expect(runtime.lines).toEqual([]);
            } else {
                expect(fixed.result).toBe('');
                expect(runtime.result).toBeUndefined();
                const report = fixed.lines.filter(line => line.includes('bracketed-value'));
                // A type hint's form needs the key's lowering of the value
                // without it, which the helper does not carry.
                if (!/^\[[a-z]/.test(value) || !value.includes(':')) {
                    expect(runtime.lines).toEqual(report);
                } else {
                    expect(runtime.lines).toHaveLength(1);
                }
            }
        });
    });
});

describe('the value inside the brackets is the CSS value, as written', () => {
    it('is not read again as a number, a token or a colour name', () => {
        expect(__szSpacingVar('[4]', 'p')).toBe('4');
        expect(__szSpacingVar('[full]', 'w')).toBe('full');
        expect(__szUnitVar('[45]', 'deg', 'rotate')).toBe('45');
        expect(__szColorVar('[red]', 'bg')).toBe('red');
        expect(__szColorVar('[--brand]', 'bg')).toBeUndefined();
    });

    it('names a hint it drops, with the value after it', () => {
        const run = printed(() => __szSpacingVar('[length:5px]', 'm'));
        expect(run.result).toBeUndefined();
        expect(run.lines).toEqual([
            runtimeMessage(
                'bracketed-value',
                "`m: '[length:5px]'` puts its value in brackets or parentheses that `sz` does not take here, so nothing is emitted for it.",
                "help: write `m: '5px'`.",
            ),
        ]);
    });

    it('strips a hint behind a lead, keeping the sign in front and the mark after', () => {
        // The static help still keeps the hint here (TASK-13.173); this is the
        // text it is to write.
        const run = printed(() => [
            __szSpacingVar('-[length:5px]', 'm'),
            __szSpacingVar('![length:5px]', 'm'),
        ]);
        expect(run.result).toEqual([undefined, undefined]);
        expect(run.lines).toEqual(
            ['-5px', '5px!'].map(inner =>
                runtimeMessage(
                    'bracketed-value',
                    `\`m: '${inner.startsWith('-') ? '-[length:5px]' : '![length:5px]'}'\` puts its value in brackets or parentheses that \`sz\` does not take here, so nothing is emitted for it.`,
                    `help: write \`m: '${inner}'\`.`,
                ),
            ),
        );
    });

    it('reports a value once per key, so a render loop prints it once', () => {
        const run = printed(() => [
            __szUnitVar('[[1s]]', 'ms', 'delay'),
            __szUnitVar('[[1s]]', 'ms', 'delay'),
        ]);
        expect(run.result).toEqual([undefined, undefined]);
        expect(run.lines).toHaveLength(1);
    });

    it('prints its code, key and value in production, once, where the property is still missing', () => {
        // The build never sees a runtime value, so this line is the only one
        // that names the dropped style (ADR 0011), as `dynamic-unresolvable`.
        vi.stubEnv('NODE_ENV', 'production');
        try {
            const run = printed(() => [
                __szSpacingVar('[[9px]]', 'gap'),
                __szSpacingVar('[[9px]]', 'gap'),
                __szColorVar('[--brandprod]', 'bg'),
            ]);
            expect(run.result).toEqual([undefined, undefined, undefined]);
            expect(run.lines).toEqual([
                productionMessage('bracketed-value', { key: 'gap', value: '[[9px]]' }),
                productionMessage('bracketed-value', { key: 'bg', value: '[--brandprod]' }),
            ]);
        } finally {
            vi.unstubAllEnvs();
        }
    });

    it('leaves a value with an important mark as it was', () => {
        // Not a bracket spelling of the value alone (TASK-13.169). A colour
        // with a slash opacity is not pinned here: `sz` takes the opacity in
        // `{ color, op }`, and what the string writes is not a contract.
        expect(__szSpacingVar('[3px]!', 'p')).toBe('[3px]!');
    });

    it('reads a colour with no key, as code compiled before the key was passed', () => {
        expect(__szColorVar('[#abc]')).toBe('#abc');
    });
});

describe.each(ENGINES)('the compiled colour helper call (%s)', (_name, engine) => {
    it('passes the key, as the other helpers do', () => {
        const source = 'export const A = ({ c }) => <div sz={{ bg: c, borderColor: c }} />;';
        const { code } = captureWarnings(engine, source, '/p/App.tsx').result;
        expect(code).toContain('"--_sz-bg": __szColorVar(c, "bg")');
        expect(code).toContain('"--_sz-border-color": __szColorVar(c, "borderColor")');
    });
});
