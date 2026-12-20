import { parseSync } from 'oxc-parser';
import { describe, expect, it } from 'vitest';
import { transformRust } from '../src/transform-rust.js';
import { transformWasm } from '../src/transform-wasm.js';

import { ENGINES, RUST_LANE } from './engine-parity-harness.js';

const collisionSource =
    'const A=({width,cond,flex})=><div sz={{w:width}} {...(cond?{style:{flex,},}:{})}/>;';
const diagnosticCode = 'style-override';

/**
 * The code of each issue every artifact reports for one source.
 *
 * @param source - Module source.
 * @returns `[artifact name, issue codes]` per engine artifact.
 */
function codesPerEngine(source: string): Array<readonly [string, string[]]> {
    return ENGINES.map(
        ([name, transform]) =>
            [
                name,
                (transform(source, { filename: 'probe.tsx' }).issues ?? []).map(
                    issue => issue.code,
                ),
            ] as const,
    );
}

describe('style supplied by a prop spread beside runtime sz values', () => {
    it('every artifact normalizes safe conditional object branches', () => {
        for (const [name, codes] of codesPerEngine(collisionSource)) {
            expect(codes, name).not.toContain(diagnosticCode);
        }
    });

    it('injects generated style into every conditional branch exactly once', () => {
        for (const [, transform] of ENGINES) {
            const code = transform(collisionSource, { filename: 'probe.tsx' }).code ?? '';
            expect(code.match(/__szSpacingVar/g)).toHaveLength(2);
            expect(code).not.toMatch(/\sstyle=\{\{/);
        }
    });

    it.runIf(RUST_LANE)('native is byte-identical to wasm for safe branches', () => {
        const wasm = transformWasm(collisionSource, { filename: 'probe.tsx' });
        const rust = transformRust(collisionSource, { filename: 'probe.tsx' });
        expect(rust.code).toBe(wasm.code);
        expect(rust.diagnostics).toEqual(wasm.diagnostics);
    });

    // The shapes the docs teach for a guarded prop spread (sz-props.mdx,
    // "JSX spreads"): `x && {…}`, and a chosen branch that is `null`,
    // `undefined` or `false`, which JSX spreads as nothing.
    it.each([
        ['a guarded object', '{...(cond && {onClick})}'],
        ['a null alternate', '{...(cond ? {onClick} : null)}'],
        ['an undefined alternate', '{...(cond ? {onClick} : undefined)}'],
        ['a false consequent', '{...(cond ? false : {onClick})}'],
        ['a guard with nothing on its right', '{...(cond && false)}'],
        ['two empty sides', '{...(cond ? null : undefined)}'],
    ])('reads %s as a spread that carries no style', (_, spread) => {
        const source = `const A=({width,cond,onClick})=><div sz={{w:width}} ${spread}/>;`;
        for (const [name, transform] of ENGINES) {
            const result = transform(source, { filename: 'probe.tsx' });
            expect(
                (result.issues ?? []).map(issue => issue.code),
                name,
            ).not.toContain(diagnosticCode);
            // The style the sz value writes reaches the element on both sides
            // of the guard, once each.
            expect(result.code?.match(/__szSpacingVar/g), name).toHaveLength(2);
            expect(result.code, name).not.toMatch(/\sstyle=\{\{/);
        }
    });

    it.each([
        ['unresolved spread', 'const A=({width,props})=><div sz={{w:width}} {...props}/>;'],
        [
            'object branch with an unknown nested spread',
            'const A=({width,cond,rest})=><div sz={{w:width}} {...(cond?{...rest}:{})}/>;',
        ],
        ['multiple prop spreads', 'const A=({width,a,b})=><div sz={{w:width}} {...a} {...b}/>;'],
        [
            'computed object-branch keys',
            'const A=({width,key,value})=><div sz={{w:width}} {...{[key]:value}}/>;',
        ],
        [
            'a guard whose right side is not an object literal',
            'const A=({width,cond,props})=><div sz={{w:width}} {...(cond && props)}/>;',
        ],
    ])('keeps the warning for %s', (_, source) => {
        for (const [name, codes] of codesPerEngine(source)) {
            expect(codes, name).toContain(diagnosticCode);
        }
    });

    // Text inside a spread can be rewritten on its own: an element's `sz`, or
    // a `szr(…)` call the build turns into its class string. The style goes
    // into the spread beside those edits, never over them.
    const factory =
        "import { szr, szv } from '@csszyx/runtime';" +
        "const t=szv({base:{rounded:'lg'},variants:{pad:{sm:{p:2},lg:{p:8}}}});";
    it.each([
        ['an object holding an element', '{...{icon: <i sz={{p:2}}/>}}'],
        ['a guarded object holding an element', '{...(cond && {icon: <i sz={{p:2}}/>})}'],
        [
            'a chosen object holding an element',
            '{...(cond ? {render: () => <i sz={{w:width}}/>} : null)}',
        ],
        ['an object holding a plain element', '{...{icon: <i/>}}'],
        ['a guarded object holding a fragment', '{...(cond && {icon: <></>})}'],
        ['an object holding szr', "{...{title: szr(t({pad:'sm'}))}}"],
        ['a guarded object holding szr', "{...(cond && {title: szr(t({pad:'sm'}))})}"],
        ['a chosen object holding szr', "{...(cond ? null : {title: szr(t({pad:'sm'}))})}"],
        ['a guard that is szr', "{...(szr(t({pad:'sm'})) ? {id:1} : null)}"],
        ['a style that is szr', "{...{style: szr(t({pad:'sm'}))}}"],
        ['a style object holding szr', "{...{style: {color: szr(t({pad:'sm'}))}}}"],
    ])('puts the style into %s spread', (_, spread) => {
        const source = `${factory}const A=({width,cond})=><div sz={{w:width}} ${spread}/>;`;
        for (const [name, transform] of ENGINES) {
            const result = transform(source, { filename: 'probe.tsx' });
            expect(
                (result.issues ?? []).map(issue => issue.code),
                name,
            ).not.toContain(diagnosticCode);
            const code = result.code ?? '';
            expect(parseSync('out.tsx', code).errors, name).toEqual([]);
            // The outer element's attributes before its spread; an element
            // inside the spread may take a style attribute of its own.
            expect(code, name).not.toMatch(/<div [^{]*\sstyle=\{\{/);
            expect(code, name).not.toContain(' sz=');
            expect(code, name).not.toContain('szr(t(');
            expect(code, name).toContain('__szSpacingVar(width');
        }
    });

    it('merges a safe expression-valued style without an explicit style attribute', () => {
        const source = 'const A=({width,base})=><div sz={{w:width}} {...{style:base,id:"x"}}/>;';
        for (const [, transform] of ENGINES) {
            const result = transform(source, { filename: 'probe.tsx' });
            expect((result.issues ?? []).map(issue => issue.code)).not.toContain(diagnosticCode);
            expect(result.code).toMatch(/\.\.\.\(?base\)?/);
            expect(result.code).not.toMatch(/\sstyle=\{\{/);
        }
    });

    it.each([
        ['static sz does not emit style', 'const A=({props})=><div sz={{p:4}} {...props}/>;'],
        [
            'an explicit style attribute is mergeable',
            'const A=({width,flex})=><div sz={{w:width}} style={{flex}}/>;',
        ],
        [
            'a runtime sz value without a spread is safe',
            'const A=({width})=><div sz={{w:width}}/>;',
        ],
    ])('does not warn when %s', (_, source) => {
        for (const [name, codes] of codesPerEngine(source)) {
            expect(codes, name).not.toContain(diagnosticCode);
        }
    });
});
