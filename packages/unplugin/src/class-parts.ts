/**
 * Where the parts of an emitted class begin: its variants, the sign `sz`
 * hoists in front of a utility, and the utility. Read by the dead-class
 * report and by the spelling it suggests (`number-fix.ts`).
 *
 * @module
 */

/**
 * Where a class's variants end: just past the last `:` outside brackets and
 * parentheses, or 0 when it has none. Linear in the class's length.
 *
 * @param className - The class, as emitted.
 * @returns The index its utility starts at.
 */
export function utilityStart(className: string): number {
    let depth = 0;
    let start = 0;
    for (let index = 0; index < className.length; index++) {
        const char = className[index];
        if (char === '[' || char === '(') depth++;
        else if ((char === ']' || char === ')') && depth > 0) depth--;
        else if (char === ':' && depth === 0) start = index + 1;
    }
    return start;
}

/**
 * A class split at the sign `sz` hoists in front of its utility, the way
 * Tailwind spells a negative: after every variant and the prefix (`hover:`,
 * `data-[state=open]:`, `tw:`), and after a leading `!`, `-<utility>`. A sign
 * inside a bracket (`mt-[-10px]`) is the value's own and not hoisted.
 *
 * @param className - The class, as emitted.
 * @returns What comes before the sign (variants, prefix, `!`) and the utility
 *          after it, or null when the class carries no hoisted sign.
 */
export function splitHoistedSign(className: string): { head: string; utility: string } | null {
    let start = utilityStart(className);
    if (className[start] === '!') start++;
    if (!/^-[a-z]/i.test(className.slice(start))) return null;
    return { head: className.slice(0, start), utility: className.slice(start + 1) };
}
