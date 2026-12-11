import { describe, expect, it } from 'vitest';

import {
    escapeDoubleQuotedString,
    escapeSingleQuotedString,
    replaceEveryLiteral,
    unicodeEscape,
} from '../src/string-escape.js';

/** Characters a generated string literal has to survive. */
const AWKWARD = ["it's", 'say "hi"', 'a\\b', 'line\nbreak', 'cr\r', '$&', '</script>'];

/**
 * Read a generated literal back the way a JavaScript engine would.
 *
 * @param literal - The literal, quotes included.
 * @returns Its value.
 */
function readBack(literal: string): unknown {
    return new Function(`return ${literal};`)();
}

describe('string escapes for generated JavaScript', () => {
    it.each(AWKWARD)('round-trips %j through a single-quoted literal', value => {
        expect(readBack(`'${escapeSingleQuotedString(value)}'`)).toBe(value);
    });

    it.each(AWKWARD.filter(value => !/[\r\n]/.test(value)))(
        'round-trips %j through a double-quoted literal',
        value => {
            expect(readBack(`"${escapeDoubleQuotedString(value)}"`)).toBe(value);
        },
    );

    it('replaces every occurrence literally', () => {
        expect(replaceEveryLiteral('a.b.c', '.', '$&')).toBe('a$&b$&c');
    });

    it('writes a unicode escape', () => {
        expect(readBack(`'${unicodeEscape('003c')}'`)).toBe('<');
    });
});
