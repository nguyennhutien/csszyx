/**
 * `transform` and `transformStyle` share the `transform-` prefix: `transform`
 * takes `none`, `gpu`, `cpu`, an arbitrary value or a variable, and
 * `transformStyle` takes `flat` and `3d` (`docs/specs/snippets/transforms.md`).
 * A wrong value or key keeps its class and is reported, on every lane (ADR
 * 0036): `transformStyle: 'gpu'` as a value outside its closed set, and
 * `transformGpu` / `transformCpu` as unknown keys.
 */
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CLOSED_ENUM_CLASSES } from '../src/closed-enum-tables.js';
import { transform } from '../src/transform-core.js';
import { captureWarnings, ENGINES } from './engine-parity-harness.js';

afterEach(() => {
    vi.restoreAllMocks();
});

describe('transform and transformStyle', () => {
    it.each(ENGINES)('%s lowers each key on its own values', (_name, engine) => {
        const run = captureWarnings(
            engine,
            "export const A = () => <p sz={{ transform: 'gpu', transformStyle: '3d', md: { transform: 'none', transformStyle: 'flat' } }} />;",
        );

        expect([...(run.result.classes ?? [])].sort()).toEqual(
            ['md:transform-flat', 'md:transform-none', 'transform-3d', 'transform-gpu'].sort(),
        );
        expect(run.result.issues ?? []).toEqual([]);
    });

    it.each(ENGINES)('%s keeps the class of a value written on the other key', (_name, engine) => {
        const run = captureWarnings(
            engine,
            "export const A = () => <><p sz={{ transform: 'flat' }} /><p sz={{ transformStyle: 'gpu' }} /></>;",
        );

        // A wrong value keeps its class and is reported (ADR 0036).
        // `transform` is not a closed key, so its stray value is not reported.
        expect([...(run.result.classes ?? [])]).toEqual(['transform-flat', 'transform-gpu']);
        expect(run.result.issues?.map(issue => [issue.code, issue.args])).toEqual([
            ['closed-enum-value', { form: 'dead', key: 'transformStyle', value: 'gpu' }],
        ]);
    });

    it.each(ENGINES)('%s keeps a misspelled transformStyle on its prefix', (_name, engine) => {
        const run = captureWarnings(
            engine,
            "export const A = () => <p sz={{ transformStyle: 'flt' }} />;",
        );

        expect([...(run.result.classes ?? [])]).toEqual(['transform-flt']);
        expect(run.result.issues?.map(issue => [issue.code, issue.args])).toEqual([
            ['closed-enum-value', { form: 'dead', key: 'transformStyle', value: 'flt' }],
        ]);
    });

    it.each(ENGINES)(
        '%s keeps the class of transformGpu and reports it unknown',
        (_name, engine) => {
            const run = captureWarnings(
                engine,
                'export const A = () => <p sz={{ transformGpu: true, transformCpu: true }} />;',
            );

            expect([...(run.result.classes ?? [])]).toEqual(['transform-gpu', 'transform-cpu']);
            expect(run.result.issues?.map(issue => [issue.code, issue.args])).toEqual([
                ['unknown-key', { key: 'transformGpu' }],
                ['unknown-key', { key: 'transformCpu' }],
            ]);
        },
    );

    it('runtime gives the same answers', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

        expect(transform({ transform: 'gpu', transformStyle: '3d' }).className).toBe(
            'transform-gpu transform-3d',
        );
        expect(transform({ transform: '3d' }).className).toBe('transform-3d');
        expect(transform({ transformStyle: 'cpu' }).className).toBe('transform-cpu');
        expect(transform({ transformGpu: true }).className).toBe('transform-gpu');
        const messages = warn.mock.calls.map(([message]) => String(message)).join('\n');
        expect(messages).toContain("`transformStyle: 'cpu'` is not a `transformStyle` value");
        expect(messages).toContain('`transformGpu` is not an sz property');
    });
});

describe('the closed-enum keys in the types', () => {
    const types = readFileSync(new URL('../src/types/sz-props.ts', import.meta.url), 'utf8');
    // A key's declaration, from `key?:` to the `;` that ends it, so a union
    // written one member per line reads whole.
    const declaration = (key: string): string | undefined => {
        const line = types.split('\n').findIndex(text => text.trimStart().startsWith(`${key}?:`));
        if (line === -1) return undefined;
        const rest = types.split('\n').slice(line).join('\n');
        const declared = rest.slice(0, rest.indexOf(';'));
        // A named union (`DisplayKeyword`) lists its values where it is declared.
        const alias = /\b\w+Keyword\b/.exec(declared)?.[0];
        const at = alias === undefined ? -1 : types.indexOf(`type ${alias} =`);
        return at === -1 ? declared : declared + types.slice(at, types.indexOf(';', at));
    };

    it('declare each key with every value its table lowers', () => {
        for (const [key, values] of Object.entries(CLOSED_ENUM_CLASSES)) {
            const declared = declaration(key);
            expect(declared, key).toBeDefined();
            for (const value of Object.keys(values)) {
                expect(declared, `${key}: '${value}'`).toContain(`'${value}'`);
            }
        }
    });
});
