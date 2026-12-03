/**
 * Every sz key × every value shape, adversarial ones included: the runtime
 * lowering, the wasm engine and the native engine write the same bytes.
 *
 * The capability suite (`sz-capability-differential.test.ts`) asks this of the
 * `PROPERTY_MAP` keys and the ordinary shapes, beside its verdict on what
 * Tailwind serves. This suite asks only the lane question, of more inputs: the
 * keys lowered by a path of their own (`toPos`, `container`,
 * `snapStrictness`), which the capability suite never reaches, and values that
 * open like a number or a parenthesis and are neither. It has no baseline: a
 * case where the lanes differ fails. When the spellings differ, the pattern is
 * `lanes-agree`: keep the one Tailwind serves, and the engine's when neither is.
 *
 * Cost: one engine call per key and artifact (each renders every shape as a
 * line of one module), and one runtime lowering per case.
 */
import { describe, expect, it } from 'vitest';

import { ENGINES } from '../../compiler/tests/engine-parity-harness.js';
import {
    ADVERSARIAL_SHAPES,
    type CapabilityEngine,
    everySzKey,
    lowerEveryCase,
    SHAPES,
} from './sz-capability-cases.js';

describe('every sz key: the lanes write the same bytes', () => {
    const keys = everySzKey();
    const cases = lowerEveryCase(ENGINES as ReadonlyArray<readonly [string, CapabilityEngine]>, {
        keys,
        shapes: [...SHAPES, ...ADVERSARIAL_SHAPES],
    });

    it('reaches the keys outside PROPERTY_MAP', () => {
        expect(keys).toEqual(expect.arrayContaining(['toPos', 'container', 'snapStrictness']));
        expect(cases).toHaveLength(keys.length * (SHAPES.length + ADVERSARIAL_SHAPES.length));
    });

    it('has no case where an engine writes other bytes than the runtime', () => {
        const differ = cases.flatMap(c =>
            c.engines
                .filter(([, output]) => output.className !== c.runtime.className)
                .map(
                    ([name, output]) =>
                        `${c.id}: runtime ${JSON.stringify(c.runtime.className)}, ${name} ${JSON.stringify(output.className)}`,
                ),
        );
        expect(differ).toEqual([]);
    });
});

describe('a value nested in a mask member: the lanes write the same bytes', () => {
    // The top-level shapes never reach a value inside an object, where the
    // mask layers render their stops and angles through formatters of their
    // own (a negative stop lost its sign on the engines only).
    const values: ReadonlyArray<number | string> = [
        4,
        -2,
        0.5,
        -12.5,
        0,
        '-2',
        '50%',
        '-10px',
        '--v',
        '.rem',
        -1e-7,
        -0.000001,
        -9.99e20,
        1e-7,
        -1e21,
    ];
    const members: ReadonlyArray<readonly [path: string, at: (value: unknown) => object]> = [
        ['from', value => ({ from: value })],
        ['to', value => ({ to: value })],
        ['from.at', value => ({ from: { at: value, color: 'red-500' } })],
        ['b.from', value => ({ b: { from: value } })],
        ['angle', value => ({ angle: value })],
    ];
    const shapes = members.flatMap(([path, at]) =>
        values.map(
            value =>
                [
                    `${path}=${JSON.stringify(value)}`,
                    (key: string) => ({ [key]: at(value) }),
                ] as const,
        ),
    );
    const cases = lowerEveryCase(ENGINES as ReadonlyArray<readonly [string, CapabilityEngine]>, {
        keys: ['maskLinear', 'maskRadial', 'maskConic'],
        shapes,
    });

    it('has no case where an engine writes other bytes than the runtime', () => {
        const differ = cases.flatMap(c =>
            c.engines
                .filter(([, output]) => output.className !== c.runtime.className)
                .map(
                    ([name, output]) =>
                        `${c.id}: runtime ${JSON.stringify(c.runtime.className)}, ${name} ${JSON.stringify(output.className)}`,
                ),
        );
        expect(differ).toEqual([]);
    });
});
