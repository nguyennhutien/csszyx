/**
 * The variant-table reader on design systems Tailwind's stock theme never
 * shows: a sample that is not one rule, a theme with no `focus`, a family
 * that does not compose, a stylesheet whose `p-4` renders nothing.
 *
 * @module
 */
import { describe, expect, it } from 'vitest';

import {
    cssEscape,
    readFlatRule,
    readUtilitiesLayer,
    readVariantTable,
    type VariantDesignSystem,
} from '../src/variant-table.js';

const BODY = 'padding: 1rem;';

/**
 * A design system that renders the classes it is given and nothing else.
 *
 * @param css - The CSS for each class.
 * @param variants - What `getVariants` lists, as names; a name with values is `name=value,value`.
 * @param order - A variant order for each name; missing ones are left out of the map.
 * @returns The design system.
 */
function fake(
    css: Record<string, string>,
    variants: readonly string[],
    order: Record<string, number> = {},
): VariantDesignSystem {
    return {
        candidatesToCss: classes => classes.map(cls => css[cls] ?? null),
        getVariants: () =>
            variants.map(entry => {
                const [name = '', values] = entry.split('=');
                return {
                    name,
                    values: values === undefined ? [] : values.split(','),
                    isArbitrary: values !== undefined,
                    hasDash: true,
                };
            }),
        getClassOrder: classes => classes.map(cls => [cls, null]),
        parseVariant: name => name,
        getVariantOrder: () => new Map(Object.entries(order)),
    };
}

/**
 * The flat rule Tailwind writes for a class under a selector.
 *
 * @param selector - The selector.
 * @returns The CSS.
 */
const rule = (selector: string): string => `${selector} { ${BODY} }`;

const facts = { prefix: null, important: false };

describe('reading a sample as one rule', () => {
    it('reads flat and nested CSS alike, and nothing that is not one rule', () => {
        expect(readFlatRule('.a { &:hover { @media x { b: c } } }')).toEqual({
            atRules: ['@media x'],
            selector: '.a:hover',
            body: 'b: c',
        });
        // A nested selector without `&`, a block left open, declarations alone.
        expect(readFlatRule('.a { .b { b: c } }')).toBeNull();
        expect(readFlatRule('.a { b: c')).toBeNull();
        expect(readFlatRule('b: c')).toBeNull();
        // A string with a brace in it is text.
        expect(readFlatRule('.a[x="}"] { b: c }')?.selector).toBe('.a[x="}"]');
        expect(readFlatRule('.a[x="{"] { b: c }')?.selector).toBe('.a[x="{"]');
    });

    it('puts the parent only where `&` stands in code, not in a string or an escape', () => {
        // Tailwind 4.0 to 4.3.0 answer a custom variant nested.
        expect(readFlatRule('.a { &[x="b&c"] { b: c } }')?.selector).toBe('.a[x="b&c"]');
        expect(readFlatRule(".a { &:where([x='&']) { b: c } }")?.selector).toBe(
            ".a:where([x='&'])",
        );
        expect(readFlatRule('.a { &.b\\&c { b: c } }')?.selector).toBe('.a.b\\&c');
        expect(readFlatRule('.a { & + &[x="{"] { b: c } }')?.selector).toBe('.a + .a[x="{"]');
    });

    it('reads no rule when a declaration stands beside a nested one', () => {
        // `@custom-variant foo { color: red; &:hover { @slot; } }`, as every
        // Tailwind 4 renders it: the declaration is not part of a selector.
        expect(readFlatRule('.a { color: red; &:hover { b: c } }')).toBeNull();
        expect(readFlatRule('.a { &:hover { color: red; @media x { b: c } } }')).toBeNull();
        // A `;` in a string is text.
        expect(readFlatRule('.a { &[x=";"] { b: c } }')?.selector).toBe('.a[x=";"]');
    });

    it('escapes a NUL and a control character as CSS.escape does', () => {
        expect(cssEscape('a\u0000b')).toBe('a�b');
        expect(cssEscape('a\u0001')).toBe('a\\1 ');
    });
});

describe('the table on a design system of its own', () => {
    it('gives no table when the bare sample renders no plain rule', () => {
        expect(readVariantTable(fake({}, []), facts)).toEqual({ table: null, dropped: [] });
        expect(
            readVariantTable(fake({ 'p-4': '@media x { .p-4 { b: c } }' }, []), facts).table,
        ).toBeNull();
    });

    it('leaves out a sample with the class twice, inside a longer name, or missing', () => {
        const { table } = readVariantTable(
            fake(
                {
                    'p-4': rule('.p-4'),
                    'twice:p-4': rule('.twice\\:p-4, .twice\\:p-4:x'),
                    'longer:p-4': rule('.longer\\:p-4x'),
                    'gone:p-4': rule('.other'),
                    'ok:p-4': rule('.ok\\:p-4:ok'),
                },
                ['twice', 'longer', 'gone', 'ok'],
                { ok: 1 },
            ),
            facts,
        );

        expect(Object.keys(table?.s ?? {})).toEqual(['ok']);
    });

    it('keeps a custom variant whose nested selector holds `&` in a string', () => {
        const { table } = readVariantTable(
            fake(
                {
                    'p-4': rule('.p-4'),
                    'amp:p-4': `.amp\\:p-4 { &[data-x="a&b"] { ${BODY} } }`,
                },
                ['amp'],
                { amp: 1 },
            ),
            facts,
        );

        expect(table?.s.amp).toEqual([0, '', '[data-x="a&b"]']);
    });

    it('reads families by another selector variant where the theme has no focus', () => {
        const { table } = readVariantTable(
            fake(
                {
                    'p-4': rule('.p-4'),
                    'pick:p-4': rule('.pick\\:p-4:pick'),
                    'md:p-4': `@media m { ${rule('.md\\:p-4')} }`,
                    'has-pick:p-4': rule('.has-pick\\:p-4:has(:pick)'),
                    // A family that renders the probe twice is no rule.
                    'in-pick:p-4': rule('.in-pick\\:p-4:x(:pick:pick)'),
                    // One that wraps both sides of the class is no rule either.
                    'group-pick:p-4': rule(':a .group-pick\\:p-4:b(:pick)'),
                    // One whose sample carries an at-rule is not read.
                    'peer-pick:p-4': `@media q { ${rule('.peer-pick\\:p-4:is(:pick)')} }`,
                    // One whose name comes out elsewhere than the rule says.
                    'not-pick:p-4': rule('.not-pick\\:p-4:not(:pick)'),
                    'not-pick/csszyxprobe:p-4': rule('.not-pick\\/csszyxprobe\\:p-4:q(:pick)'),
                },
                // `values` lists the families under `has`; `md` is a value too.
                ['pick', 'bp=md', 'has=pick', 'in=pick', 'group=pick', 'peer=pick', 'not=pick'],
                { pick: 1, 'bp-md': 2, 'has-pick': 3, 'not-pick': 0 },
            ),
            facts,
        );

        expect(Object.keys(table?.s ?? {})).toEqual(['pick']);
        expect(Object.keys(table?.g ?? {}).sort()).toEqual(['has', 'not']);
        // `not` renders a name it does not keep where the rule says: no name;
        // and no at-rule variant here selects anything, so none composes.
        expect(table?.g.not?.slice(1, 7)).toEqual([0, 0, 0, ':not(', '', ')']);
    });

    it('reads no family without a selector variant to read it by', () => {
        const { table } = readVariantTable(
            fake(
                { 'p-4': rule('.p-4'), 'md:p-4': `@media m { ${rule('.md\\:p-4')} }` },
                ['md', 'has=md'],
                { md: 0 },
            ),
            facts,
        );

        expect(table?.g).toEqual({});
        expect(table?.s.md?.[0]).toBe(0);
    });

    it('keeps the at-rule variants a family composes but one, and lists that one', () => {
        const { table } = readVariantTable(
            fake(
                {
                    'p-4': rule('.p-4'),
                    'focus:p-4': rule('.focus\\:p-4:focus'),
                    'hov:p-4': `@media h { ${rule('.hov\\:p-4:hov')} }`,
                    'tap:p-4': `@media t { ${rule('.tap\\:p-4:tap')} }`,
                    'has-focus:p-4': rule('.has-focus\\:p-4:has(:focus)'),
                    'has-hov:p-4': `@media h { ${rule('.has-hov\\:p-4:has(:hov)')} }`,
                    'has-tap:p-4': `@media other { ${rule('.has-tap\\:p-4:has(:tap)')} }`,
                },
                ['focus', 'hov', 'tap', 'has=focus'],
                { focus: 0, hov: 1, tap: 2 },
            ),
            facts,
        );

        expect(table?.g.has?.slice(1)).toEqual([0, 1, 0, ':has(', '', ')', 'tap']);
    });

    it('reads where a name goes in a family whose selector comes before the class', () => {
        const { table } = readVariantTable(
            fake(
                {
                    'p-4': rule('.p-4'),
                    'focus:p-4': rule('.focus\\:p-4:focus'),
                    'in-focus:p-4': rule(':where(.in:focus) .in-focus\\:p-4'),
                    'in-focus/csszyxprobe:p-4': rule(
                        ':where(.in\\/csszyxprobe:focus) .in-focus\\/csszyxprobe\\:p-4',
                    ),
                },
                ['focus', 'in=focus'],
                { focus: 0 },
            ),
            facts,
        );

        expect(table?.g.in?.slice(1)).toEqual([1, 0, 1, ':where(.in', '', ') ']);
    });

    it('reads the family unnamed when the named sample takes another shape', () => {
        const { table } = readVariantTable(
            fake(
                {
                    'p-4': rule('.p-4'),
                    'focus:p-4': rule('.focus\\:p-4:focus'),
                    'in-focus:p-4': rule(':where(.in:focus) .in-focus\\:p-4'),
                    'in-focus/csszyxprobe:p-4': rule(
                        ':is(.in\\/csszyxprobe:focus) .in-focus\\/csszyxprobe\\:p-4',
                    ),
                },
                ['focus', 'in=focus'],
                { focus: 0 },
            ),
            facts,
        );

        // Not nameable (0): `in-focus/x` gets no rule, where a wrong one would match.
        expect(table?.g.in?.slice(1)).toEqual([1, 0, 0, ':where(.in', '', ') ']);
    });
});

describe('the layer a compiled stylesheet puts its utilities in', () => {
    it('reads past a comment, a string and an escape that hold a brace', () => {
        const css = `/* { */ @layer theme { :root { --x: "}"; } }
@layer a { @layer b { .\\{ { --y: '{'; } .tw\\:p-4 { padding: 1rem; } } }`;
        expect(readUtilitiesLayer(() => css, 'tw')).toBe('a.b');
    });

    it('reads none when no rule has the sample class', () => {
        expect(readUtilitiesLayer(() => '@layer u { .m-4 { margin: 1rem; } }', null)).toBe('');
    });
});
