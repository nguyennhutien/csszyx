/**
 * The `unknown-key` help names a docs search for the key's words and the MCP
 * tool that takes the same words, on every lane.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

import { transform } from '../src/transform-core.js';
import { captureWarnings, ENGINES } from './engine-parity-harness.js';

/**
 * The help line of the one `unknown-key` message among some messages.
 *
 * @param messages - Rendered messages.
 * @returns The line, without its indent.
 */
function helpOf(messages: readonly string[]): string | undefined {
    const [message, ...more] = messages.filter(m => m.startsWith('[csszyx] unknown-key:'));
    expect(more).toEqual([]);
    return message
        ?.split('\n')
        .map(line => line.trim())
        .find(line => line.startsWith('help: '));
}

/**
 * The help the runtime lane prints for one sz object.
 *
 * @param sz - The object.
 * @returns The help line.
 */
function runtimeHelp(sz: Record<string, unknown>): string | undefined {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    transform(sz as Parameters<typeof transform>[0]);
    return helpOf(warn.mock.calls.map(call => String(call[0])));
}

const GPU_HELP =
    "help: check the spelling, or search the docs at https://csszyx.com/e/unknown-key?q=transform%20gpu (the MCP tool `csszyx_lookup` takes the same words); for a custom utility, define it with Tailwind's `@utility`.";

const NO_SEARCH_HELP =
    "help: check the spelling; for a custom utility, define it with Tailwind's `@utility`.";

describe('unknown-key help: a docs search for the words of the key', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it.each(ENGINES)('%s names the search URL and `csszyx_lookup`', (_name, engine) => {
        const { warnings } = captureWarnings(
            engine,
            'export const A = () => <div sz={{ transformGpu: true }} />;',
        );
        expect(helpOf(warnings)).toBe(GPU_HELP);
    });

    it('the runtime names the same search URL and tool', () => {
        expect(runtimeHelp({ transformGpu: true })).toBe(GPU_HELP);
    });

    it.each(ENGINES)('%s keeps the spelling hint before the search', (_name, engine) => {
        const { warnings } = captureWarnings(
            engine,
            "export const A = () => <div sz={{ workBreak: 'all' }} />;",
        );
        expect(helpOf(warnings)).toMatch(
            /^help: write `break` if you meant it, or search the docs at https:\/\/csszyx\.com\/e\/unknown-key\?q=work%20break \(/,
        );
    });

    it.each(ENGINES)(
        '%s writes only a-z, 0-9 and the encoded space after `?q=`',
        (_name, engine) => {
            const { warnings } = captureWarnings(
                engine,
                `export const A = () => <div sz={{ 'x<y>&q=1#frag "z"': 4 }} />;`,
            );
            const url = /https:\/\/csszyx\.com\S*/.exec(helpOf(warnings) ?? '')?.[0];
            expect(url).toBe('https://csszyx.com/e/unknown-key?q=x%20y%20q%201%20frag%20z');
        },
    );

    it.each(ENGINES)('%s leaves the search out for a key with no ASCII word', (_name, engine) => {
        const { warnings } = captureWarnings(
            engine,
            "export const A = () => <div sz={{ 'màuNền': 4 }} />;",
        );
        expect(helpOf(warnings)).toBe(NO_SEARCH_HELP);
    });

    it.each(['$$', 'màuNền'])('the runtime leaves the search out for %s', key => {
        expect(runtimeHelp({ [key]: 4 })).toBe(NO_SEARCH_HELP);
    });

    it('searches for the ASCII words of a key that has some', () => {
        expect(runtimeHelp({ bgMàu: 4 })).toContain(
            'search the docs at https://csszyx.com/e/unknown-key?q=bg (',
        );
    });
});
