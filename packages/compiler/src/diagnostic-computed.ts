/**
 * The computed values a browser can fill: every one that reads a table the
 * browser lowering ships anyway, a generated constant, or only an arg.
 *
 * Browser-safe: it imports the key and closed-enum tables and the browser
 * module's constants, never the Node registry. `szReport` fills a console
 * line with these; the Node renderer adds the values that read the fallback
 * matrix (`diagnostic-render-helpers.ts`), which no console line names.
 *
 * Each one reads data both engines take from one source, or only presents an
 * arg, so rendering it never runs engine logic a second time (ADR 0031). A
 * lookup that misses renders `''`, as the engine's `unwrap_or_default` did.
 *
 * @module diagnostic-computed
 */

import {
    bareClosedEnumClass,
    CLOSED_ENUM_CLASSES,
    CLOSED_ENUM_VALUE_MOVES,
} from './closed-enum-tables.js';
import { SZ_DIAGNOSTIC_CONSTANTS, SZ_DIAGNOSTIC_WORDS } from './diagnostic-constants.generated.js';
import type { SzDiagnosticComputed } from './diagnostic-template.js';
import { joinKeyWords } from './key-words.js';
import { GLOBAL_KEYWORD_GROUPS } from './keyword-families.js';
import { own } from './own.js';
import { ARIA_STATES, MIGRATION_NOTES, SUGGESTION_MAP, selectorArgument } from './sz-key-tables.js';
import { topLevelParts } from './top-level-parts.js';

/** One arg value, as the wire carries it. */
type Args = Parameters<SzDiagnosticComputed>[0];

/**
 * Registry words with their one `{name}` filled.
 *
 * @param words - The words.
 * @param name - The placeholder's name.
 * @param value - What it becomes, taken as written.
 * @returns The filled words.
 */
function fill(words: string, name: string, value: string): string {
    return words.split(`{${name}}`).join(value);
}

/**
 * A text arg, or `''` when the issue has none.
 *
 * @param args - The issue's args.
 * @param name - The arg.
 * @returns The text.
 */
export function textArg(args: Args, name: string): string {
    const value = args[name];
    return typeof value === 'string' ? value : '';
}

/**
 * The values a closed-enum key takes, in table order.
 *
 * @param key - The key.
 * @returns The values joined by `, `.
 */
function allowedOf(key: string): string {
    return Object.keys(CLOSED_ENUM_CLASSES[key] ?? {}).join(', ');
}

/**
 * Where `key: value` moved: under the key itself, then under its canonical
 * key, as the engine's `moved_value` looks it up.
 *
 * @param args - The issue's args.
 * @returns The key and value it moved to, when it did.
 */
function movedOf(args: Args): Record<'key' | 'value', string> | undefined {
    const key = textArg(args, 'key');
    const value = textArg(args, 'value');
    return (
        CLOSED_ENUM_VALUE_MOVES[`${key}:${value}`] ??
        CLOSED_ENUM_VALUE_MOVES[`${SUGGESTION_MAP[key]}:${value}`]
    );
}

/**
 * A value as a JS literal: `true` bare, anything else in single quotes.
 *
 * @param value - The value.
 * @returns The literal.
 */
function literal(value: string): string {
    return value === 'true' ? 'true' : `'${value}'`;
}

/**
 * The earlier sides of a split element as a reader names them: each class in
 * a code span, and the earlier `sz` attributes as one item where the first sits.
 *
 * @param args - The issue's args.
 * @returns The items joined by ` and `.
 */
function earlierOf(args: Args): string {
    const classes = Array.isArray(args.classes) ? args.classes : [];
    const items = classes.map(codeSpan);
    const count = typeof args.szCount === 'number' ? args.szCount : 0;
    if (count > 0) {
        const named =
            count === 1
                ? SZ_DIAGNOSTIC_WORDS.earlier.one
                : fill(SZ_DIAGNOSTIC_WORDS.earlier.many, 'szCount', String(count));
        items.splice(typeof args.szAt === 'number' ? args.szAt : 0, 0, named);
    }
    return items.join(' and ');
}

/**
 * A Markdown code span around text that may itself hold a backtick. Mirrors
 * `code_span` in the engine's parser.
 *
 * @param value - The text.
 * @returns The span.
 */
function codeSpan(value: string): string {
    return value.includes('`') ? `\`\` ${value} \`\`` : `\`${value}\``;
}

/**
 * Who writes a class: `` (`z: 1.5`, 2 more places)``, `` (key `hover`)`` when
 * the value is an object or not known, less what is not known.
 *
 * @param args - The issue's args.
 * @returns The words, with the space before them, or `''`.
 */
function writtenByOf(args: Args): string {
    const more = args.morePlaces;
    const key = typeof args.key === 'string' ? args.key : null;
    const value = typeof args.writtenValue === 'string' ? args.writtenValue : null;
    const about = [
        key !== null && (value === null ? `key ${codeSpan(key)}` : codeSpan(`${key}: ${value}`)),
        typeof more === 'number' && `${more} more place${more === 1 ? '' : 's'}`,
    ].filter(Boolean);
    return about[0] ? ` (${about.join(', ')})` : '';
}

/**
 * The clause that sends an unknown key to the docs search: `` , or search the
 * docs at <url>?q=transform%20gpu (the MCP tool `csszyx_lookup` takes the same
 * words)``.
 *
 * @param args - The issue's args.
 * @returns The clause, with the comma before it, or `''` when the key has no word.
 */
function docsSearchOf(args: Args): string {
    const words = joinKeyWords(textArg(args, 'key'), '%20');
    const { before, after } = SZ_DIAGNOSTIC_WORDS.docsSearch;
    return words === '' ? '' : before + words + after;
}

/**
 * A string as a JS literal, in the quotes it does not hold where it can.
 *
 * @param text - The string.
 * @returns The literal.
 */
function quoted(text: string): string {
    const escaped = text.replaceAll('\\', String.raw`\\`);
    if (!text.includes("'")) return `'${escaped}'`;
    const inDoubleQuotes = escaped.replaceAll('"', String.raw`\"`);
    return `"${inDoubleQuotes}"`;
}

/**
 * An object key as written: bare when it is an identifier.
 *
 * @param key - The key.
 * @returns The key's source text.
 */
function keyText(key: string): string {
    return /^[a-z_$][\w$]*$/i.test(key) ? key : quoted(key);
}

/**
 * A `has` with one argument, inside the scope the issue's form names:
 * `group: { has: { input: … } }`.
 *
 * @param args - The issue's args.
 * @returns The property's source text.
 */
function hasPathOf(args: Args): string {
    const has = `has: { ${keyText(textArg(args, 'argument'))}: … }`;
    const scope = textArg(args, 'form');
    return scope === 'has' ? has : `${scope}: { ${has} }`;
}

/**
 * The issue's state holding a value, inside the variant that holds it:
 * `not: { checked: … }`.
 *
 * @param args - The issue's args.
 * @param value - The value's source text.
 * @returns The property's source text.
 */
function stateHolding(args: Args, value: string): string {
    const state = `${keyText(textArg(args, 'state'))}: ${value}`;
    const under = textArg(args, 'under');
    return under === '' ? state : `${under}: { ${state} }`;
}

/** The states whose CSS selector is not a pseudo-class of their own name. */
const STATE_SELECTORS: Readonly<Record<string, string>> = {
    first: ':first-child',
    last: ':last-child',
    only: ':only-child',
    odd: ':nth-child(odd)',
    even: ':nth-child(even)',
    ltr: ':dir(ltr)',
    rtl: ':dir(rtl)',
    open: '[open]',
    inert: '[inert]',
};

/**
 * An attribute test as CSS reads it. `data: { 'size=2': … }` works because
 * Tailwind quotes the value of its own variant; inside a selector nobody does,
 * and `[data-size=2]` matches nothing.
 *
 * @param test - An attribute name, or `name=value`.
 * @returns The test, its value in quotes when it is not an identifier.
 */
function attributeTest(test: string): string {
    const at = test.indexOf('=') + 1;
    const value = test.slice(at);
    if (at === 0 || /^(?:["']|-?[a-z_][\w-]*$)/i.test(value)) return test;
    return `${test.slice(0, at)}"${value}"`;
}

/**
 * The CSS selector of the issue's state, to write after an element: the
 * pseudo-class (`:focus-visible`) or the attribute (`[data-open]`) its
 * variant tests.
 *
 * @param args - The issue's args.
 * @returns The selector.
 */
function stateSelectorOf(args: Args): string {
    const state = textArg(args, 'state');
    const under = textArg(args, 'under');
    if (under === 'data') return `[data-${attributeTest(state)}]`;
    if (under === 'aria') {
        const test = ARIA_STATES.has(state) ? `${state}=true` : attributeTest(state);
        return `[aria-${test}]`;
    }
    const pseudoClass = state.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`);
    const selector = own(STATE_SELECTORS, state) ?? `:${pseudoClass}`;
    return under === 'not' ? `:not(${selector})` : selector;
}

/** Every computed value a browser fills, by the name a template uses. */
export const SZ_BROWSER_DIAGNOSTIC_COMPUTED_VALUES: Readonly<Record<string, SzDiagnosticComputed>> =
    {
        canonical: args => SUGGESTION_MAP[textArg(args, 'key')] ?? '',
        note: args => MIGRATION_NOTES[textArg(args, 'key')] ?? '',
        enumAllowed: args => allowedOf(textArg(args, 'key')),
        canonicalAllowed: args => allowedOf(SUGGESTION_MAP[textArg(args, 'key')] ?? ''),
        bare: args => bareClosedEnumClass(textArg(args, 'key'), textArg(args, 'value')),
        movedKey: args => movedOf(args)?.key ?? '',
        movedValue: args => {
            const moved = movedOf(args);
            return moved === undefined ? '' : literal(moved.value);
        },
        groups: args =>
            (GLOBAL_KEYWORD_GROUPS[SUGGESTION_MAP[textArg(args, 'key')] ?? '']?.groups ?? '')
                .split(' ')
                .join(', '),
        maxNestingDepth: () => String(SZ_DIAGNOSTIC_CONSTANTS.maxNestingDepth),
        mergeTableFormat: () => String(SZ_DIAGNOSTIC_CONSTANTS.mergeTableFormat),
        earlier: earlierOf,
        example: args => [...(Array.isArray(args.parts) ? args.parts : []), '{ … }'].join(', '),
        spreadPlace: args =>
            typeof args.spread === 'string'
                ? `\`{...${args.spread}}\``
                : SZ_DIAGNOSTIC_WORDS.spreadPlace.none,
        spellingHint: args =>
            typeof args.suggestion === 'string'
                ? fill(SZ_DIAGNOSTIC_WORDS.spellingHint.suggested, 'suggestion', args.suggestion)
                : SZ_DIAGNOSTIC_WORDS.spellingHint.none,
        docsSearch: docsSearchOf,
        parserMessage: args => textArg(args, 'message').replace(/\.$/, ''),
        writtenBy: writtenByOf,
        nestedState: args =>
            textArg(args, 'under') === '' ? textArg(args, 'state') : stateHolding(args, '…'),
        hasPath: hasPathOf,
        innerState: args => {
            // A list takes the state on each selector, not on its last one. An
            // `:is()` around it matches nothing when one starts with `>`.
            const state = stateSelectorOf(args);
            const selectors = topLevelParts(selectorArgument(textArg(args, 'argument')), ',');
            const argument = selectors.map(selector => selector.trim() + state).join(', ');
            // A selector with a state in it is custom, so it goes in brackets.
            return hasPathOf({ ...args, argument: `[${argument}]` });
        },
        outerState: args => stateHolding(args, `{ ${hasPathOf(args)} }`),
        groupLiteral: args => literal(textArg(args, 'groupValue')),
        valueLiteral: args =>
            textArg(args, 'valueType') === 'string'
                ? `'${textArg(args, 'value')}'`
                : textArg(args, 'value'),
    };
