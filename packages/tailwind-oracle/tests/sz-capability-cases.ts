/**
 * Every sz key × every value shape, lowered by every lane.
 *
 * One case set, read by two gates: the differential test
 * (`sz-capability-differential.test.ts`) asks whether the lanes agree byte for
 * byte and whether the pinned Tailwind serves what they wrote, and the
 * multi-version gate (`scripts/check-tailwind-versions.mjs`) asks the same
 * classes of every Tailwind v4 csszyx serves. Both lower through here, so the
 * two cannot drift into measuring different cases.
 *
 * NOT a `.test.ts` file on purpose: vitest must not collect it as a suite, and
 * it imports nothing from vitest so a plain Node script can load it.
 *
 * @module
 */

import { BOOLEAN_SHORTHANDS, KNOWN_SPECIAL_PROPERTIES } from '../../compiler/src/sz-key-tables.js';
import {
    __resetSzWarnDedupForTests,
    PROPERTY_MAP,
    transform,
} from '../../compiler/src/transform-core.js';
import { escapeUnsafeChars } from '../../mcp-server/src/tools/source-literal.js';

/** An sz object, as an author writes it. */
type SzObject = Record<string, unknown>;

/** The values every key is given at the top level of its sz object. */
const VALUE_SHAPES: ReadonlyArray<readonly [shape: string, value: number | string]> = [
    ['number', 4],
    ['negative-number', -2],
    ['half-step', 0.5],
    ['off-step', 1.3],
    ['negative-string', '-2'],
    ['fraction', '1/2'],
    ['negative-fraction', '-1/2'],
    ['length', '10px'],
    ['negative-length', '-10px'],
    ['auto', 'auto'],
    ['full', 'full'],
    ['none', 'none'],
    ['css-wide', 'inherit'],
    ['important', '4!'],
    ['negative-important', '-4!'],
    ['numeric-string', '4'],
    ['percent', '50%'],
    // A colour with its opacity after a slash, as Tailwind spells it.
    ['slash-opacity', 'red-500/50'],
    // A custom property, which lowers to Tailwind's `(--v)` shorthand.
    ['var', '--v'],
    // A space inside a value: one class, the space as `_`, never several.
    ['space', 'calc(1px + 2px)'],
];

/** The number the variant shapes put under their key. */
const VARIANT_NUMBER = 4;

/**
 * A value under a variant key: the lowering takes another path for it, and a
 * prefix that holds at the top level can be lost on the way.
 *
 * @param key - The sz key.
 * @returns `{ hover: { [key]: 4 } }`.
 */
function underVariant(key: string): SzObject {
    return { hover: { [key]: VARIANT_NUMBER } };
}

/**
 * A value under a parametric container, which takes a path of its own again.
 *
 * @param key - The sz key.
 * @returns `{ data: { 'state=open': { [key]: 4 } } }`.
 */
function underParametricContainer(key: string): SzObject {
    return { data: { 'state=open': { [key]: VARIANT_NUMBER } } };
}

/**
 * Values an author or a runtime source can hand any key, chosen to reach the
 * lowering's edges: text that opens like a number or a parenthesis and is
 * neither, an underscore at either end, a bare `!`, a sign on a fraction of a
 * step. The lane-agreement suite gives them to every key; no verdict on what
 * Tailwind serves is asked of them, only that the lanes write the same bytes.
 */
export const ADVERSARIAL_SHAPES: ReadonlyArray<
    readonly [shape: string, sz: (key: string) => SzObject]
> = (
    [
        ['dot-word', '.rem'],
        ['dot-number', '.5'],
        ['negative-off-step', -12.5],
        ['negative-off-step-string', '-12.5'],
        ['underscore', 'a_b'],
        ['underscore-end', 'x_'],
        ['underscore-start', '_x'],
        ['bare-important', '!'],
        ['word', 'center'],
        ['colour-token', 'red-500'],
        ['open-paren', '(x'],
        ['bracket-open-paren', '[(x]'],
        ['paren-space', '( x'],
        ['var-call', 'var(--x)'],
        ['negative-var', '-(--x)'],
        ['exponent', '1e3'],
        ['hex', '#fff'],
        ['bracket-hex', '[#fff]'],
        ['bracket-underscore', '[a_b]'],
        ['zero', 0],
        ['empty', ''],
    ] as const
).map(([shape, value]) => [shape, (key: string): SzObject => ({ [key]: value })] as const);

/**
 * Every sz key the compiler understands: the property keys, the boolean
 * shorthands and the keys lowered by a path of their own (`toPos`,
 * `container`), without the `css` escape hatch. The same set the dynamic
 * allowlist is generated from.
 *
 * @returns The keys, `PROPERTY_MAP` order first.
 */
export function everySzKey(): string[] {
    return [
        ...new Set([
            ...Object.keys(PROPERTY_MAP),
            ...BOOLEAN_SHORTHANDS,
            ...KNOWN_SPECIAL_PROPERTIES,
        ]),
    ].filter(key => key !== 'css');
}

/** The value shapes, each with the sz object it gives a key. */
export const SHAPES: ReadonlyArray<readonly [shape: string, sz: (key: string) => SzObject]> = [
    ...VALUE_SHAPES.map(
        ([shape, value]) => [shape, (key: string): SzObject => ({ [key]: value })] as const,
    ),
    ['hover', underVariant],
    ['data-container', underParametricContainer],
];

/** How a member puts a value into an sz object. */
type Member = (value: unknown) => SzObject;

/**
 * The members a mask layer's stops are written through: `from`, `to`, and
 * the `from` stop's `at` position (beside a colour).
 *
 * @param mask - `maskLinear`, `maskRadial` or `maskConic`.
 * @returns Each member as `mask.member`, with the sz object holding the value.
 */
function maskStops(mask: string): Record<string, Member> {
    return {
        [`${mask}.from`]: value => ({ [mask]: { from: value } }),
        [`${mask}.to`]: value => ({ [mask]: { to: value } }),
        [`${mask}.from.at`]: value => ({ [mask]: { from: { at: value, color: 'red-500' } } }),
    };
}

/**
 * Each place a value reaches a class that is not a `PROPERTY_MAP` key's
 * value: a gradient stop, a mask layer's stop, angle, side stop and stop
 * position, a `bgImg` direction. Named `key.member`, each gives the sz object
 * holding the value. The capability suite, the lane-agreement suite and the
 * multi-version gate all lower these, so none of them misses a member.
 */
export const NUMBER_MEMBERS: Readonly<Record<string, Member>> = {
    fromPos: value => ({ fromPos: value }),
    viaPos: value => ({ viaPos: value }),
    toPos: value => ({ toPos: value }),
    ...maskStops('maskLinear'),
    'maskLinear.angle': value => ({ maskLinear: { angle: value } }),
    'maskLinear.b.from': value => ({ maskLinear: { b: { from: value } } }),
    ...maskStops('maskRadial'),
    ...maskStops('maskConic'),
    'maskConic.angle': value => ({ maskConic: { angle: value } }),
    'bgImg.linear': value => ({ bgImg: { gradient: 'linear', dir: value } }),
    'bgImg.conic': value => ({ bgImg: { gradient: 'conic', dir: value } }),
    // No radial angle exists: a number is written as spelled and must stay
    // dead, so the build's dead-class check names it (ADR 0036).
    'bgImg.radial': value => ({ bgImg: { gradient: 'radial', dir: value } }),
};

/**
 * The numbers whose spelling differs: a sign, a fraction, zero, and the
 * edges where JavaScript prints an exponent (below 1e-6, from 1e21), with a
 * fractional mantissa too. Each stays finite so `JSON.stringify` writes it as
 * the source would.
 */
const MEMBER_NUMBERS: readonly number[] = [
    4, -4, 2.5, -2.5, 0, 1e-7, -1e-7, -1.5e-7, 0.000001, -0.000001, 1e21, -1e21, 1.5e21,
];

/**
 * A shape per value for {@link NUMBER_MEMBERS}, named `n=<value>`: the number
 * as JavaScript prints it, any other value as JSON.
 *
 * @param values - The values.
 * @returns The shapes, in the order given.
 */
export function memberShapes(values: readonly unknown[]): Shape[] {
    return values.map(
        value =>
            [
                `n=${typeof value === 'number' ? value : JSON.stringify(value)}`,
                (member: string): SzObject => NUMBER_MEMBERS[member](value),
            ] as const,
    );
}

/** {@link memberShapes} of the numbers whose spelling differs. */
export const MEMBER_SHAPES: readonly Shape[] = memberShapes(MEMBER_NUMBERS);

/**
 * Every member of {@link NUMBER_MEMBERS} × every value, on every lane.
 *
 * @param engines - The engine artifacts, by name.
 * @param shapes - The value shapes; {@link MEMBER_SHAPES} by default.
 * @returns One case per member and value, id `member|n=<value>`.
 */
export function lowerEveryMemberCase(
    engines: ReadonlyArray<readonly [name: string, engine: CapabilityEngine]>,
    shapes: readonly Shape[] = MEMBER_SHAPES,
): CapabilityCase[] {
    return lowerEveryCase(engines, { keys: Object.keys(NUMBER_MEMBERS), shapes });
}

/**
 * The number a shape gives its key, for the top-level number shapes, the
 * variant shapes ({@link VARIANT_NUMBER}) and {@link memberShapes} of a
 * number; none for any other value.
 *
 * @param shape - A shape name.
 * @returns The number, or `undefined`.
 */
export function numberOfShape(shape: string): number | undefined {
    if (shape.startsWith('n=')) {
        const value = Number(shape.slice(2));
        return Number.isNaN(value) ? undefined : value;
    }
    if (shape === 'hover' || shape === 'data-container') return VARIANT_NUMBER;
    const value = VALUE_SHAPES.find(([name]) => name === shape)?.[1];
    return typeof value === 'number' ? value : undefined;
}

/** What one lane wrote for a case, and whether it reported anything. */
export interface LaneOutput {
    className: string;
    reported: boolean;
}

/** One case: a key and a shape, with what every lane wrote for it. */
export interface CapabilityCase {
    /** `key|shape`. */
    id: string;
    shape: string;
    runtime: LaneOutput;
    /** Each engine artifact by name, in the order given. */
    engines: ReadonlyArray<readonly [name: string, output: LaneOutput]>;
}

/** What an engine artifact returns, narrowed to what a case reads. */
interface EngineResult {
    code?: string;
    issues?: ReadonlyArray<{ line: number }>;
}

/** One engine artifact: source in, transformed module out. */
export type CapabilityEngine = (source: string, options?: { filename?: string }) => EngineResult;

/** A value shape: its name, and the sz object it gives a key. */
type Shape = readonly [shape: string, sz: (key: string) => SzObject];

/** Which keys and shapes {@link lowerEveryCase} lowers. */
export interface LowerEveryCaseOptions {
    /** The keys; `PROPERTY_MAP`'s by default. */
    keys?: readonly string[];
    /** The shapes; {@link SHAPES} by default. */
    shapes?: readonly Shape[];
}

/**
 * The runtime lowering of one case, its console warnings counted.
 *
 * @param sz - The sz object.
 * @returns What it wrote and whether it warned.
 */
export function runtimeCase(sz: SzObject): LaneOutput {
    __resetSzWarnDedupForTests();
    const warnings: string[] = [];
    const original = console.warn;
    console.warn = (...args: unknown[]) => warnings.push(args.map(String).join(' '));
    try {
        return { className: transform(sz as never).className, reported: warnings.length > 0 };
    } catch {
        return { className: '<throw>', reported: true };
    } finally {
        console.warn = original;
    }
}

/**
 * Every shape of one key on one engine artifact, in one module.
 *
 * Each element sits on a line of its own and carries its index, so a class
 * and an issue are attributed to the shape that produced it.
 *
 * @param engine - The artifact.
 * @param key - The sz key.
 * @param shapes - The shapes; {@link SHAPES} by default.
 * @returns One output per shape, in the order given.
 */
export function engineCases(
    engine: CapabilityEngine,
    key: string,
    shapes: readonly Shape[] = SHAPES,
): LaneOutput[] {
    const lines = shapes.map(
        ([, sz], index) =>
            `<p data-i="${index}" sz={${escapeUnsafeChars(JSON.stringify(sz(key)))}} />`,
    );
    const source = `export const A = () => (<>\n${lines.join('\n')}\n</>);`;
    const result = engine(source, { filename: '/p/src/Capability.jsx' });
    const code = result.code ?? '';
    const reportedLines = new Set((result.issues ?? []).map(issue => issue.line));
    const elements = new Map(
        [...code.matchAll(/<p data-i="(\d+)"([^>]*)\/>/g)].map(match => [match[1], match[2]]),
    );
    return shapes.map((_, index) => ({
        className: /className="([^"]*)"/.exec(elements.get(String(index)) ?? '')?.[1] ?? '',
        reported: reportedLines.has(index + 2),
    }));
}

/**
 * Lower every key × shape on the runtime and on each engine artifact.
 *
 * One engine call per key renders all shapes as lines of one module, so the
 * whole set costs a few hundred engine calls.
 *
 * @param engines - The engine artifacts, by name.
 * @param options - The keys and shapes; every `PROPERTY_MAP` key × {@link SHAPES} by default.
 * @returns One case per key and shape, keys in the order given.
 */
export function lowerEveryCase(
    engines: ReadonlyArray<readonly [name: string, engine: CapabilityEngine]>,
    options: LowerEveryCaseOptions = {},
): CapabilityCase[] {
    const { keys = Object.keys(PROPERTY_MAP), shapes = SHAPES } = options;
    const byEngine = engines.map(
        ([name, engine]) =>
            [name, new Map(keys.map(key => [key, engineCases(engine, key, shapes)]))] as const,
    );
    return keys.flatMap(key =>
        shapes.map(([shape, sz], index) => ({
            id: `${key}|${shape}`,
            shape,
            runtime: runtimeCase(sz(key)),
            engines: byEngine.map(
                ([name, byKey]) =>
                    [name, byKey.get(key)?.[index] ?? { className: '', reported: false }] as const,
            ),
        })),
    );
}

/**
 * The class tokens a lane output names; a throw names none.
 *
 * @param className - What one lane wrote.
 * @returns Its tokens.
 */
export function tokensOf(className: string): string[] {
    return className === '<throw>' ? [] : className.split(' ').filter(Boolean);
}
