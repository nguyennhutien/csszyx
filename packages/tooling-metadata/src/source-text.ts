/** Source text an editor inserts for a key or a value. */

const IDENTIFIER_START = /[A-Z_$]/i;
const IDENTIFIER_PART = /[\w$]/;
const BACKSLASH = String.fromCodePoint(92);

/** Quote a value as a single-quoted string literal, escaping backslashes before
 * quotes so a value containing either cannot break out of the literal.
 * @param value - Raw value text.
 * @returns The safely quoted insertion text.
 */
export function singleQuoted(value: string): string {
    const escapedBackslashes = replaceEvery(value, BACKSLASH, BACKSLASH.repeat(2));
    const escaped = replaceEvery(escapedBackslashes, "'", `${BACKSLASH}'`);
    return `'${escaped}'`;
}

/**
 * Replace every literal occurrence without requiring the ES2021 String library.
 * @param value - Source text.
 * @param search - Literal text to replace.
 * @param replacement - Text inserted for each occurrence.
 * @returns The replaced text.
 */
function replaceEvery(value: string, search: string, replacement: string): string {
    return value.split(search).join(replacement);
}

/** Test whether a metadata key can be emitted as an unquoted object key.
 * @param name - Candidate metadata key.
 * @returns Whether the key is a JavaScript identifier.
 */
function isIdentifier(name: string): boolean {
    if (!name || !IDENTIFIER_START.test(name.charAt(0))) return false;
    for (let index = 1; index < name.length; index += 1)
        if (!IDENTIFIER_PART.test(name.charAt(index))) return false;
    return true;
}

/** Write a name as an object literal's key.
 * @param name - Key name.
 * @returns The name, in quotes when it is not a JavaScript identifier.
 */
export function objectKeyText(name: string): string {
    return isIdentifier(name) ? name : singleQuoted(name);
}
