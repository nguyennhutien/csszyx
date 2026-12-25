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
        name: 'an important value stays when a later plain one sets its key',
        attr: 'sz={[{ p: "4!" }, { p: 2 }]}',
        expectDiv: '<div className="p-4! p-2" />',
        classes: ['p-4!', 'p-2'],
    },
    {
        name: 'a plain value stays when a later important one sets its key',
        attr: 'sz={[{ p: 4 }, { p: "2!" }]}',
        expectDiv: '<div className="p-4 p-2!" />',
        classes: ['p-4', 'p-2!'],
    },
    {
        name: 'a later important value replaces the earlier important one only',
        attr: 'sz={[{ p: "4!" }, { p: 2 }, { p: "8!" }]}',
        expectDiv: '<div className="p-2 p-8!" />',
        classes: ['p-2', 'p-8!'],
    },
    {
        name: 'two important values of one key: the later wins',
        attr: 'sz={[{ p: "4!" }, { p: "2!" }]}',
        expectDiv: '<div className="p-2!" />',
        classes: ['p-2!'],
    },
    {
        name: 'an important value under a variant stays beside a later plain one',
        attr: 'sz={[{ hover: { p: "4!" }, m: 1 }, { hover: { p: 2 } }]}',
        expectDiv: '<div className="m-1 hover:p-4! hover:p-2" />',
        classes: ['m-1', 'hover:p-4!', 'hover:p-2'],
    },
    {
        name: 'an important colour object stays beside a later plain one',
        attr: 'sz={[{ bg: { color: "red-500!", op: 50 } }, { bg: { color: "blue-500" } }]}',
        expectDiv: '<div className="bg-red-500/50! bg-blue-500" />',
        classes: ['bg-red-500/50!', 'bg-blue-500'],
    },
    {
        name: 'a group name spelled like a key is a name: its states merge',
        attr: 'sz={[{ group: { content: { hover: { p: 4 } } } }, { group: { content: { hover: { m: 1 } } } }]}',
        expectDiv: '<div className="group-hover/content:p-4 group-hover/content:m-1" />',
        classes: ['group-hover/content:p-4', 'group-hover/content:m-1'],
    },
    {
        name: 'a peer name spelled like a key is a name',
        attr: 'sz={[{ peer: { color: { checked: { p: 2 } } } }, { peer: { color: { checked: { m: 2 } } } }]}',
        expectDiv: '<div className="peer-checked/color:p-2 peer-checked/color:m-2" />',
        classes: ['peer-checked/color:p-2', 'peer-checked/color:m-2'],
    },
    {
        name: 'a data attribute spelled like a key is a name',
        attr: 'sz={[{ data: { size: { p: 2 } } }, { data: { size: { m: 2 } } }]}',
        expectDiv: '<div className="data-[size]:p-2 data-[size]:m-2" />',
        classes: ['data-[size]:p-2', 'data-[size]:m-2'],
    },
    {
        name: 'a breakpoint named like a key is a name, under `min`',
        attr: 'sz={[{ min: { content: { p: 2 } } }, { min: { content: { m: 2 } } }]}',
        expectDiv: '<div className="min-content:p-2 min-content:m-2" />',
        classes: ['min-content:p-2', 'min-content:m-2'],
    },
    {
        name: 'a value object under a named group is still one value',
        attr: 'sz={[{ group: { content: { hover: { bg: { color: "red-500", op: 50 } } } } }, { group: { content: { hover: { bg: { color: "blue-500" } } } } }]}',
        expectDiv: '<div className="group-hover/content:bg-blue-500" />',
        classes: ['group-hover/content:bg-blue-500'],
    },
    {
        name: '`false` turns a key off, its important value too',
        attr: 'sz={[{ pt: "4!", m: 1 }, { pt: false }]}',
        expectDiv: '<div className="m-1" />',
        classes: ['m-1'],
    },
    {
        name: '`false` turns off a plain value and a kept important one',
        attr: 'sz={[{ pt: "4!", m: 1 }, { pt: 2 }, { pt: false }]}',
        expectDiv: '<div className="m-1" />',
        classes: ['m-1'],
    },
    {
        name: 'an important value keeps the place it was written at',
        attr: 'sz={[{ pb: "8!" }, { p: "4!" }, { p: 2 }]}',
        expectDiv: '<div className="pb-8! p-4! p-2" />',
        classes: ['pb-8!', 'p-4!', 'p-2'],
    },
    {
        name: 'a radial mask stop keeps its position when its colour changes',
        attr: 'sz={[{ maskRadial: { from: { at: "20%", color: "red-500" } } }, { maskRadial: { from: { color: "blue-500" } } }]}',
        expectDiv: '<div className="mask-radial-from-20% mask-radial-from-blue-500" />',
        classes: ['mask-radial-from-20%', 'mask-radial-from-blue-500'],
    },
    {
        name: 'a conic mask stop keeps its position when its colour changes',
        attr: 'sz={[{ maskConic: { from: { at: "20%", color: "red-500" } } }, { maskConic: { from: { color: "blue-500" } } }]}',
        expectDiv: '<div className="mask-conic-from-20% mask-conic-from-blue-500" />',
        classes: ['mask-conic-from-20%', 'mask-conic-from-blue-500'],
    },
    {
        name: 'an important shadow size object stays beside a later plain size',
        attr: 'sz={[{ shadow: { size: "lg!" } }, { shadow: "sm" }]}',
        expectDiv: '<div className="shadow-lg! shadow-sm" />',
        classes: ['shadow-lg!', 'shadow-sm'],
    },
    {
        name: 'a custom property keeps a trailing `!` in its value, so the later value replaces it',
        attr: 'sz={[{ "--x": "z!" }, { "--x": "b" }]}',
        expectDiv: '<div className="[--x:b]" />',
        classes: ['[--x:b]'],
    },
    {
        name: 'a custom property under a variant is replaced the same way',
        attr: 'sz={[{ hover: { "--x": "a!" } }, { hover: { "--x": "b" } }]}',
        expectDiv: '<div className="hover:[--x:b]" />',
        classes: ['hover:[--x:b]'],
    },
    {
        name: 'an important class string of a variant stays beside a later plain one',
        attr: 'sz={[{ hover: "underline!" }, { hover: "italic" }]}',
        expectDiv: '<div className="hover:underline! hover:italic" />',
        classes: ['hover:underline!', 'hover:italic'],
    },
    {
        name: 'a keyword family keeps the later value alone, important or not',
        attr: 'sz={[{ contain: "strict!" }, { contain: "none" }]}',
        expectDiv: '<div className="contain-none" />',
        classes: ['contain-none'],
    },
    {
        name: 'a space after the `!` of a class string is no part of the class',
        attr: 'sz={[{ hover: "underline! " }, { hover: "italic" }]}',
        expectDiv: '<div className="hover:underline! hover:italic" />',
        classes: ['hover:underline!', 'hover:italic'],
    },
    {
        name: 'a value that writes no class is replaced by a later important one',
        attr: 'sz={[{ fontStyle: "bogus!" }, { fontStyle: "italic!" }]}',
        expectDiv: '<div className="italic!" />',
        classes: ['italic!'],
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

describe('what the build records for an sz array that sets a key twice', () => {
    it.each([
        ['a plain value replaced', 'sz={[{ p: 4 }, { p: 2 }]}'],
        ['a dead value replaced', 'sz={[{ p: "zzz" }, { p: 2 }]}'],
        ['under a variant', 'sz={[{ hover: { p: "zzz" } }, { hover: { p: 2 } }]}'],
        ['an important value kept', 'sz={[{ p: "4!" }, { p: 2 }]}'],
    ])('names only the classes the element writes: %s', (_name, attr) => {
        // The merge asks the lowering what a value writes. The question must
        // leave no record: the dead-class report places a class by these
        // groups, and a class the element never wrote would be placed here.
        for (const [name, transform] of ENGINES) {
            const source = `${PRELUDE}export const A = () => <div ${attr} />;`;
            const result = transform(source, { filename: 'array.tsx' }) as SourceTransformResult & {
                mergeGroups?: ReadonlyArray<{ classes: string[] }>;
                singleClassGroups?: ReadonlyArray<{ classes: string[] }>;
            };
            const written = /className="([^"]*)"/.exec(result.code)?.[1].split(' ') ?? [];
            const recorded = [
                ...(result.mergeGroups ?? []),
                ...(result.singleClassGroups ?? []),
            ].flatMap(group => group.classes);
            expect(recorded.sort(), name).toEqual([...written].sort());
        }
    });

    it('lets a later value that writes no class replace an important one, and reports it', () => {
        // The later value of a key is its value, whether or not it writes a
        // class; the report says why none is written.
        for (const [name, transform] of ENGINES) {
            const source = `${PRELUDE}export const A = () => <div sz={[{ fontStyle: "italic!" }, { fontStyle: "bogus" }]} />;`;
            const result = transform(source, { filename: 'array.tsx' }) as SourceTransformResult & {
                issues?: ReadonlyArray<{ code: string }>;
            };
            expect(result.code, name).not.toContain('italic!');
            expect(
                (result.issues ?? []).map(issue => issue.code),
                name,
            ).toEqual(['closed-enum-value']);
        }
    });

    it('places a report about a later value at the later element', () => {
        // The merged property is the later one, position included: a report
        // about `{ op }` or `'bogus'` names the line that spells it.
        const cases: ReadonlyArray<readonly [string, string, string]> = [
            ["{ bg: { color: 'red-500' } }", '{ bg: { op: 80 } }', 'property-object'],
            ["{ touch: 'none' }", "{ touch: 'bogus' }", 'closed-enum-value'],
            ["{ fontStyle: 'italic' }", "{ fontStyle: 'bogus' }", 'closed-enum-value'],
        ];
        for (const [name, transform] of ENGINES) {
            for (const [earlier, later, code] of cases) {
                const source = `${PRELUDE}export const A = () => <div sz={[\n${earlier},\n${later},\n]} />;`;
                const result = transform(source, {
                    filename: 'array.tsx',
                }) as SourceTransformResult & {
                    issues?: ReadonlyArray<{ code: string; line: number }>;
                };
                const laterLine = source.slice(0, source.indexOf(later)).split('\n').length;
                expect(
                    (result.issues ?? [])
                        .filter(issue => issue.code === code)
                        .map(issue => issue.line),
                    `${name}: ${later}`,
                ).toEqual([laterLine]);
            }
        }
    });

    it('reports nothing for a value a later element replaced', () => {
        // `bogus!` writes no class, so it is neither important nor plain: the
        // later value replaces it, and its report goes with it.
        for (const [name, transform] of ENGINES) {
            const source = `${PRELUDE}export const A = () => <div sz={[{ fontStyle: "bogus!" }, { fontStyle: "italic!" }]} />;`;
            const result = transform(source, { filename: 'array.tsx' }) as SourceTransformResult & {
                issues?: ReadonlyArray<{ code: string }>;
            };
            expect(
                (result.issues ?? []).map(issue => issue.code),
                name,
            ).toEqual([]);
        }
    });
});
