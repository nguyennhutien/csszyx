/**
 * Splitting a CSS value or a selector list at its top level. A module of its
 * own: a diagnostic's help reads it without the value tables around it.
 *
 * @module top-level-parts
 */

/** The closer of each bracket a value can open. */
const CLOSER_OF: Readonly<Record<string, string>> = { '(': ')', '[': ']', '{': '}' };

/**
 * The parts of a value between top-level separators: a separator inside a
 * call, a bracket, a brace or a quote does not split it, and a closer closes
 * only the bracket it matches, as Tailwind's split reads it. Linear in the
 * value's length.
 *
 * @param value - The value.
 * @param separator - One character.
 * @returns The parts, empty ones included.
 */
export function topLevelParts(value: string, separator: string): string[] {
    const parts: string[] = [];
    // The closer the innermost open bracket waits for, and those of the
    // brackets around it; any other closer closes nothing.
    let closer = '';
    const outer: string[] = [];
    let quote = '';
    let start = 0;
    for (let at = 0; at < value.length; at++) {
        const char = value[at];
        if (char === '\\') at++;
        else if (quote) quote = char === quote ? '' : quote;
        else if (char === '"' || char === "'") quote = char;
        else if (char === '(' || char === '[' || char === '{') {
            outer.push(closer);
            closer = CLOSER_OF[char];
        } else if (char === closer) {
            // A closer is set only once the one around it is pushed.
            closer = outer.pop() as string;
        } else if (char === separator && closer === '') {
            parts.push(value.slice(start, at));
            start = at + 1;
        }
    }
    parts.push(value.slice(start));
    return parts;
}
