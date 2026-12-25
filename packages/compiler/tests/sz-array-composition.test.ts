/**
 * sz array composition — later-wins semantics, lane parity.
 *
 * `sz={[a, b]}` composes with LATER WINS: on the same property, a later
 * element's value overrides an earlier one's. Two lanes, one semantic:
 *   - every element a static object → deep merge at build (later leaf wins
 *     per key path, sibling keys survive) → one compiled className;
 *   - anything else (class strings, `cond && obj` guards, dynamic
 *     expressions like a forwarded `szsc` slot) → `_szcn(...)` at runtime (the unmemoized szcn twin),
 *     which applies the same later-wins rule per property group; dynamic
 *     elements pass through `_szPart` (string passthrough / object compile).
 *
 * Before this contract, arrays CONCATENATED conflicting classes
 * (`[{text:'base'},{text:'lg'}]` kept both) and stylesheet order decided the
 * winner — a field-reported footgun. The native artifact must stay
 * byte-identical to the wasm artifact.
 */

import { describe, expect, it } from 'vitest';
import { transformRust, transformWasm } from '../src/engine.js';
import type { SourceTransformResult } from '../src/index.js';
import { ENGINES, type ParityEngine, RUST_LANE } from './engine-parity-harness.js';

const PRELUDE = `const BASE = { p: 2, m: 1 };
declare const szsc: { title?: string } | undefined;
declare const big: boolean;
declare const things: object[];
`;

function run(transform: ParityEngine, attr: string) {
    const source = `${PRELUDE}export const A = () => <div ${attr} />;`;
    const result = transform(source, { filename: 'array.tsx' }) as SourceTransformResult;
    return {
        code: result.code,
        div: result.code.match(/<div[\s\S]*?\/>/)?.[0] ?? '',
        classes: [...result.classes],
        usesSzcn: result.usesSzcn,
        usesSzPart: result.usesSzPart,
        usesMerge: result.usesMerge,
    };
}

interface Fixture {
    name: string;
    attr: string;
    /** Expected `<div …/>` from every artifact, byte-for-byte. */
    expectDiv: string;
    /** Expected class discovery order (identical across engines). */
    classes: string[];
    usesSzcn?: boolean;
    usesSzPart?: boolean;
}

const FIXTURES: Fixture[] = [
    {
        name: 'static same-key override (later wins)',
        attr: 'sz={[{ text: "base", p: 4 }, { text: "lg" }]}',
        expectDiv: '<div className="p-4 text-lg" />',
        classes: ['p-4', 'text-lg'],
    },
    {
        name: 'static deep variant merge (sibling leaves survive)',
        attr: 'sz={[{ hover: { bg: "red-500" } }, { hover: { p: 2 } }]}',
        expectDiv: '<div className="hover:bg-red-500 hover:p-2" />',
        classes: ['hover:bg-red-500', 'hover:p-2'],
    },
    {
        name: 'a later colour object replaces the earlier one whole, its opacity too',
        attr: 'sz={[{ bg: { color: "red-500", op: 50 } }, { bg: { color: "blue-500" } }]}',
        expectDiv: '<div className="bg-blue-500" />',
        classes: ['bg-blue-500'],
    },
    {
        name: 'a later colour object replaces the earlier one under a variant',
        attr: 'sz={[{ hover: { bg: { color: "red-500", op: 50 }, p: 2 } }, { hover: { bg: { color: "blue-500" } } }]}',
        expectDiv: '<div className="hover:p-2 hover:bg-blue-500" />',
        classes: ['hover:p-2', 'hover:bg-blue-500'],
    },
    {
        name: 'a later shadow size object replaces the earlier one whole',
        attr: 'sz={[{ shadow: { size: "sm", op: 50 } }, { shadow: { size: "lg" } }]}',
        expectDiv: '<div className="shadow-lg" />',
        classes: ['shadow-lg'],
    },
    {
        name: 'a later gradient replaces the earlier one whole, its direction too',
        attr: 'sz={[{ bgImg: { gradient: "linear", dir: 45 } }, { bgImg: { gradient: "radial" } }]}',
        expectDiv: '<div className="bg-radial" />',
        classes: ['bg-radial'],
    },
    {
        name: 'a key set again moves to the end, after what was written between',
        attr: 'sz={[{ p: 4 }, { pt: 8 }, { p: 2 }]}',
        expectDiv: '<div className="pt-8 p-2" />',
        classes: ['pt-8', 'p-2'],
    },
    {
        name: 'a variant set again moves to the end and keeps its earlier keys',
        attr: 'sz={[{ hover: { p: 4 } }, { m: 1 }, { hover: { pt: 8 } }]}',
        expectDiv: '<div className="m-1 hover:p-4 hover:pt-8" />',
        classes: ['m-1', 'hover:p-4', 'hover:pt-8'],
    },
    {
        name: 'a mask stop keeps its position when a later element sets its colour',
        attr: 'sz={[{ maskLinear: { from: { at: "20%", color: "red-500" } } }, { maskLinear: { from: { color: "blue-500" } } }]}',
        expectDiv: '<div className="mask-linear-from-20% mask-linear-from-blue-500" />',
        classes: ['mask-linear-from-20%', 'mask-linear-from-blue-500'],
    },
    {
        name: 'a mask layer still merges inside',
        attr: 'sz={[{ maskLinear: { from: "20%" } }, { maskLinear: { to: "80%" } }]}',
        expectDiv: '<div className="mask-linear-from-20% mask-linear-to-80%" />',
        classes: ['mask-linear-from-20%', 'mask-linear-to-80%'],
    },
    {
        name: 'css declarations still merge inside',
        attr: 'sz={[{ css: { zIndex: 1, touchAction: "none" } }, { css: { zIndex: 2 } }]}',
        expectDiv: '<div className="[touch-action:none] [z-index:2]" />',
        classes: ['[touch-action:none]', '[z-index:2]'],
    },
    {
        name: 'identifier element deep-merges like an inline object',
        attr: 'sz={[BASE, { p: 8 }]}',
        expectDiv: '<div className="m-1 p-8" />',
        classes: ['m-1', 'p-8'],
    },
    {
        name: 'class-string element → szcn lane',
        attr: 'sz={[{ text: "base", p: 4 }, "text-lg font-bold"]}',
        expectDiv: '<div className={_szcn("text-base p-4", "text-lg font-bold")} />',
        classes: ['text-base', 'p-4', 'text-lg', 'font-bold'],
        usesSzcn: true,
    },
    {
        name: 'dynamic element (forwarded szsc slot) → _szPart',
        attr: 'sz={[{ text: "base", p: 4 }, szsc?.title]}',
        expectDiv: '<div className={_szcn("text-base p-4", _szPart(szsc?.title))} />',
        classes: ['text-base', 'p-4'],
        usesSzcn: true,
        usesSzPart: true,
    },
    {
        name: 'conditional object guard',
        attr: 'sz={[{ p: 4 }, big && { p: 8 }]}',
        expectDiv: '<div className={_szcn("p-4", big && "p-8")} />',
        classes: ['p-4', 'p-8'],
        usesSzcn: true,
    },
    {
        name: 'conditional class-string guard',
        attr: 'sz={[{ p: 4 }, big && "p-8"]}',
        expectDiv: '<div className={_szcn("p-4", big && "p-8")} />',
        classes: ['p-4', 'p-8'],
        usesSzcn: true,
    },
    {
        name: 'existing className joins as the first szcn argument',
        attr: 'className="card" sz={[{ p: 4 }, szsc?.title]}',
        expectDiv: '<div className={_szcn("card", "p-4", _szPart(szsc?.title))} />',
        classes: ['p-4'],
        usesSzcn: true,
        usesSzPart: true,
    },
    {
        name: 'static ternary element compiles both branches without _szPart',
        attr: 'sz={[{ p: 4 }, big ? { m: 2 } : { m: 8 }]}',
        expectDiv: '<div className={_szcn("p-4", big ? "m-2" : "m-8")} />',
        classes: ['p-4', 'm-2', 'm-8'],
        usesSzcn: true,
    },
    {
        name: 'static class-string ternary compiles without _szPart',
        attr: 'sz={[{ p: 4 }, big ? "flex" : "block"]}',
        expectDiv: '<div className={_szcn("p-4", big ? "flex" : "block")} />',
        classes: ['p-4', 'flex', 'block'],
        usesSzcn: true,
    },
    {
        name: 'static conditional property compiles inside an array object',
        attr: 'sz={[{ decoration: "none", color: big ? "muted" : "main" }, szsc?.title]}',
        expectDiv:
            '<div className={_szcn("no-underline", big ? "text-muted" : "text-main", _szPart(szsc?.title))} />',
        classes: ['no-underline', 'text-muted', 'text-main'],
        usesSzcn: true,
        usesSzPart: true,
    },
    {
        name: 'absent conditional property branch emits an empty class argument',
        attr: 'sz={[{ decoration: "none", flex: big ? 1 : undefined }, szsc?.title]}',
        expectDiv:
            '<div className={_szcn("no-underline", big ? "flex-1" : "", _szPart(szsc?.title))} />',
        classes: ['no-underline', 'flex-1'],
        usesSzcn: true,
        usesSzPart: true,
    },
    {
        name: 'falsy guards are dropped before composition',
        attr: 'sz={[false, { p: 4 }, null, undefined, { m: 2 }]}',
        expectDiv: '<div className="p-4 m-2" />',
        classes: ['p-4', 'm-2'],
    },
    {
        name: 'spread element keeps the whole array a runtime value',
        attr: 'sz={[...things, { p: 4 }]}',
        expectDiv: '<div className={_sz([...things, { p: 4 }])} />',
        classes: ['p-4'],
    },
];

describe('sz array composition — later wins (lane parity)', () => {
    for (const fixture of FIXTURES) {
        it(fixture.name, () => {
            for (const [name, transform] of ENGINES) {
                const out = run(transform, fixture.attr);
                expect(out.div, `${name} emission`).toBe(fixture.expectDiv);
                expect(out.classes, `${name} class discovery order`).toEqual(fixture.classes);
                expect(out.usesSzcn, `${name} usesSzcn`).toBe(fixture.usesSzcn ?? false);
                expect(out.usesSzPart, `${name} usesSzPart`).toBe(fixture.usesSzPart ?? false);
            }
        });

        it.skipIf(!RUST_LANE)(`native is byte-identical to wasm — ${fixture.name}`, () => {
            const wasm = run(transformWasm as ParityEngine, fixture.attr);
            const rust = run(transformRust as ParityEngine, fixture.attr);
            expect(rust.code, 'native code equals wasm byte-for-byte').toBe(wasm.code);
            expect(rust.classes, 'native class discovery order equals wasm').toEqual(wasm.classes);
            expect(rust.usesSzcn).toBe(wasm.usesSzcn);
            expect(rust.usesSzPart).toBe(wasm.usesSzPart);
        });
    }

    it('arrays no longer set usesMerge (szcn replaced _szMerge for composition)', () => {
        for (const [name, transform] of ENGINES) {
            const out = run(transform, 'sz={[{ p: 4 }, big && { p: 8 }]}');
            expect(out.usesMerge, name).toBe(false);
        }
    });

    it('three-level deep merge keeps unrelated branches intact', () => {
        const attr =
            'sz={[{ md: { hover: { bg: "red-500", p: 2 } } }, { md: { hover: { bg: "blue-500" } } }]}';
        const wasm = run(transformWasm as ParityEngine, attr);
        expect(wasm.div).toBe('<div className="md:hover:p-2 md:hover:bg-blue-500" />');
        if (RUST_LANE) {
            expect(run(transformRust as ParityEngine, attr).code).toBe(wasm.code);
        }
    });
});
