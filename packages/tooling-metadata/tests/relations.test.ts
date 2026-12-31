/**
 * Token-relationship predicates shared by the ts-plugin and the VS Code
 * companion. They are exercised end-to-end through both providers elsewhere;
 * this suite pins each branch directly so a rule change is caught at the source.
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
    COLOR_OBJECT_PROPS,
    chainAllowsNesting,
    classifyStyleChain,
    descendObjectForm,
    isUtilityPropertyKey,
    negativeValueSuggestions,
    objectKeyText,
    objectValueForm,
    PROPERTY_KEYS,
    resolveStyleChain,
    singleQuoted,
    szvStyleChain,
    THEME_VALUE_PROPERTIES,
    VALUE_SUGGESTIONS,
    valueSuggestionsFor,
} from '../src/index.js';

describe('isUtilityPropertyKey', () => {
    it('is true for utility properties and false for variants/unknowns', () => {
        expect(isUtilityPropertyKey('bg')).toBe(true);
        expect(isUtilityPropertyKey('p')).toBe(true);
        expect(isUtilityPropertyKey('hover')).toBe(false);
        expect(isUtilityPropertyKey('somethingCustom')).toBe(false);
    });
});

describe('THEME_VALUE_PROPERTIES', () => {
    it('maps every theme-fed property to one canonical utility key', () => {
        for (const [category, properties] of Object.entries(THEME_VALUE_PROPERTIES)) {
            expect(Object.isFrozen(properties), `${category} must be immutable`).toBe(true);
            expect(new Set(properties).size, `${category} contains duplicates`).toBe(
                properties.length,
            );
            for (const property of properties) {
                expect(
                    PROPERTY_KEYS.has(property),
                    `${category}.${property} is not canonical`,
                ).toBe(true);
            }
        }
        expect(THEME_VALUE_PROPERTIES.colors).toEqual(
            expect.arrayContaining(['borderTColor', 'borderXColor', 'insetRingColor']),
        );
        expect(THEME_VALUE_PROPERTIES.textSizes).toEqual(['text']);
        expect(THEME_VALUE_PROPERTIES.fontWeights).toEqual(['weight']);
    });

    it('has one category for each theme type the compiler declares', () => {
        const props = readFileSync(
            new URL('../../compiler/src/types/sz-props.ts', import.meta.url),
            'utf8',
        );
        const declared = [...props.matchAll(/CustomTheme extends \{ (\w+): infer T \}/g)].map(
            ([, category]) => category,
        );
        expect(Object.keys(THEME_VALUE_PROPERTIES).sort()).toEqual(declared.sort());
    });

    it('feeds a namespace to the keys Tailwind serves it on', () => {
        const categories = THEME_VALUE_PROPERTIES as Readonly<Record<string, readonly string[]>>;
        expect(categories.animations).toEqual(['animate']);
        expect(categories.easings).toEqual(['ease']);
        expect(categories.containers).toEqual([
            'basis',
            'columns',
            'inlineSize',
            'maxInlineSize',
            'maxW',
            'minInlineSize',
            'minW',
            'w',
        ]);
    });
});

describe('chainAllowsNesting', () => {
    it('permits variant/unknown owners and empty slots', () => {
        expect(chainAllowsNesting([])).toBe(true);
        expect(chainAllowsNesting(['hover'])).toBe(true);
        expect(chainAllowsNesting(['', 'hover'])).toBe(true);
    });

    it('rejects a chain that runs through a utility property', () => {
        expect(chainAllowsNesting(['p'])).toBe(false);
        expect(chainAllowsNesting(['hover', 'bg'])).toBe(false);
    });
});

describe('objectValueForm', () => {
    it('offers the { color, op } opacity form for color properties', () => {
        expect(objectValueForm('bg')?.members.map(m => m.name)).toEqual(['color', 'op']);
    });

    it('offers the gradient form for bgImg', () => {
        expect(objectValueForm('bgImg')?.members.map(m => m.name)).toEqual([
            'gradient',
            'dir',
            'in',
        ]);
    });

    it('returns null for a plain utility property', () => {
        expect(objectValueForm('p')).toBeNull();
        for (const key of ['shadow', 'insetShadow', 'textShadow', 'dropShadow']) {
            expect(objectValueForm(key)?.members.map(m => m.name)).toEqual(['size', 'op']);
        }
        // A shadow colour takes the colour object, as any colour key does.
        expect(objectValueForm('shadowColor')?.members.map(m => m.name)).toEqual(['color', 'op']);
    });

    it('descends through structured members and stops at scalar leaves', () => {
        const mask = objectValueForm('maskLinear');
        expect(descendObjectForm(mask, ['b', 'from'])?.members.map(member => member.name)).toEqual([
            'at',
            'color',
            'op',
        ]);
        expect(descendObjectForm(mask, ['angle'])).toBeNull();
        expect(descendObjectForm(mask, ['missing'])).toBeNull();
        expect(descendObjectForm(null, ['missing'])).toBeNull();
        expect(descendObjectForm(mask, ['angle', 'nested'])).toBeNull();
    });

    it('exposes every mask layer form', () => {
        expect(objectValueForm('maskRadial')?.members.map(member => member.name)).toContain(
            'shape',
        );
        expect(objectValueForm('maskConic')?.members.map(member => member.name)).toContain('angle');
    });
});

describe('classifyStyleChain', () => {
    it('treats an empty chain and variant/unknown owners as a style object', () => {
        expect(classifyStyleChain([])).toBe('style');
        expect(classifyStyleChain(['hover'])).toBe('style');
        expect(classifyStyleChain(['', 'hover'])).toBe('style');
    });

    it('recognizes a color/bgImg property object as its structured value form', () => {
        expect(classifyStyleChain(['bg'])).toBe('object-form');
        expect(classifyStyleChain(['bgImg'])).toBe('object-form');
    });

    it('marks the arbitrary-CSS css object opaque only at the innermost level', () => {
        expect(classifyStyleChain(['css'])).toBe('opaque');
        expect(classifyStyleChain(['css', 'hover'])).toBe('opaque');
        expect(classifyStyleChain(['hover', 'css'])).toBe('invalid');
    });

    it('rejects a nested object under a plain or non-innermost utility property', () => {
        expect(classifyStyleChain(['p'])).toBe('invalid');
        expect(classifyStyleChain(['hover', 'bg'])).toBe('invalid');
        expect(classifyStyleChain(['hover', 'maskLinear'])).toBe('invalid');
        expect(classifyStyleChain(['missing', 'maskLinear', 'hover'])).toBe('invalid');
    });
});

describe('resolveStyleChain', () => {
    it('returns the exact nested structured form at the cursor', () => {
        expect(resolveStyleChain(['from', 'b', 'maskLinear']).kind).toBe('object-form');
        expect(
            resolveStyleChain(['from', 'b', 'maskLinear']).form?.members.map(member => member.name),
        ).toEqual(['at', 'color', 'op']);
    });

    it('returns no form for style, opaque, and invalid chains', () => {
        expect(resolveStyleChain(['hover'])).toEqual({ kind: 'style', form: null });
        expect(resolveStyleChain(['css'])).toEqual({ kind: 'opaque', form: null });
        expect(resolveStyleChain(['p'])).toEqual({ kind: 'invalid', form: null });
        expect(resolveStyleChain(['missing', 'maskLinear'])).toEqual({
            kind: 'invalid',
            form: null,
        });
    });
});

describe('szvStyleChain', () => {
    it('unwraps base, variants, and compoundVariants style positions', () => {
        expect(szvStyleChain(['base', 'p'])).toEqual(['p']);
        expect(szvStyleChain(['variants', 'size', 'sm', 'bg'])).toEqual(['bg']);
        expect(szvStyleChain(['compoundVariants', '0', 'sz', 'p'])).toEqual(['p']);
    });

    it('returns null for schema levels and unknown sections', () => {
        expect(szvStyleChain(['variants', 'size'])).toBeNull();
        expect(szvStyleChain(['compoundVariants', '0'])).toBeNull();
        expect(szvStyleChain(['whatever'])).toBeNull();
    });
});

describe('metadata data surface', () => {
    it('takes the `{ color, op }` keys from the type', () => {
        for (const key of ['bg', 'fill', 'stroke', 'borderXColor', 'scrollbarThumb']) {
            expect(COLOR_OBJECT_PROPS.has(key), key).toBe(true);
        }
        expect(COLOR_OBJECT_PROPS.has('border')).toBe(false);
    });

    it('writes a key as an object literal needs it', () => {
        expect(objectKeyText('hover')).toBe('hover');
        expect(objectKeyText('2xl')).toBe("'2xl'");
        expect(objectKeyText('@md')).toBe("'@md'");
        expect(objectKeyText('')).toBe("''");
        expect(singleQuoted("a'b\\c")).toBe("'a\\'b\\\\c'");
    });

    it('puts the curated values first, then the names only the type has', () => {
        expect(valueSuggestionsFor('break').sort()).toEqual(['all', 'keep', 'normal', 'words']);
        const display = valueSuggestionsFor('display');
        expect(display[0]).toBe('block');
        expect(display).toContain('table-caption');
    });

    it('exposes non-empty property keys and value suggestions', () => {
        expect(PROPERTY_KEYS.has('p')).toBe(true);
        expect(VALUE_SUGGESTIONS.color?.length ?? 0).toBeGreaterThan(0);
        expect(VALUE_SUGGESTIONS.opacity?.length ?? 0).toBeGreaterThan(0);
    });

    it('builds positive and negative suggestion lists at the metadata source', () => {
        expect(valueSuggestionsFor('translateX')).toContain('-full');
        expect(valueSuggestionsFor('definitely-missing')).toEqual([]);
        expect(negativeValueSuggestions('translateX', false)).toEqual([]);
        expect(negativeValueSuggestions('translateX', true)).toContain('-full');
        expect(negativeValueSuggestions('definitely-missing', true)).toEqual([]);
    });
});

it('keeps dynamic holes in a style chain permissive', () => {
    expect(resolveStyleChain(new Array<string>(1))).toEqual({ kind: 'style', form: null });
});

it('offers real color and opacity values in the color object form', () => {
    const members = objectValueForm('bg')?.members;
    expect(members?.find(member => member.name === 'color')?.values).toContain('red-500');
    expect(members?.find(member => member.name === 'op')?.values).toContain('50');
});
