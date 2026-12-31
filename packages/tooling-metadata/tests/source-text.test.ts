/** The text an editor inserts for a key or a value has to parse as written. */
import { describe, expect, it } from 'vitest';

import { objectKeyText, singleQuoted } from '../src/source-text.js';

describe('source text an editor inserts', () => {
    it.each([
        ['hover', 'hover'],
        ['_name$1', '_name$1'],
        ['2xl', "'2xl'"],
        ['@md', "'@md'"],
        ['focus-visible', "'focus-visible'"],
        ['', "''"],
    ])('writes the key %j as %s', (name, text) => {
        expect(objectKeyText(name)).toBe(text);
    });

    it.each(['plain', "it's", 'a\\b', "\\'"])('quotes %j so it reads back the same', value => {
        const literal = singleQuoted(value);
        expect(literal.startsWith("'") && literal.endsWith("'")).toBe(true);
        expect(JSON.parse(`"${literal.slice(1, -1).replaceAll("\\'", "'")}"`)).toBe(value);
    });
});
