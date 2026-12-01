/**
 * A runtime value under a variant that composes with its child key.
 *
 * `sz={{ group: { hover: { bg: c } } }}` compiled to
 * `group:hover:bg-(--_sz-group-hover-bg)`: the CSS-variable path joined the
 * variant keys with `:` where the static lowering writes `group-hover:`. No
 * Tailwind variant is called `group`, so the class styled nothing and nothing
 * reported it. The same held for `peer`, `has`, `aria`, `data`, `not` and
 * `supports`, at the top level and nested (TASK-13.109).
 *
 * The variable's name is unchanged; only the class around it moves.
 */
import { describe, expect, it } from 'vitest';

import { transform as runtimeTransform } from '../src/transform-core.js';
import { captureWarnings, ENGINES } from './engine-parity-harness.js';

/**
 * Each chain as written in `sz`, with the leaf left as `LEAF`, and the name its
 * variable takes.
 */
const CHAINS: ReadonlyArray<readonly [chain: string, variable: string]> = [
    ['{ group: { hover: LEAF } }', '--_sz-group-hover-bg'],
    ['{ peer: { checked: LEAF } }', '--_sz-peer-checked-bg'],
    ['{ group: { card: { hover: LEAF } } }', '--_sz-group-card-hover-bg'],
    ['{ group: { has: { checked: LEAF } } }', '--_sz-group-has-checked-bg'],
    ['{ has: { focusVisible: LEAF } }', '--_sz-has-focus-visible-bg'],
    ['{ has: { img: LEAF } }', '--_sz-has-img-bg'],
    ['{ aria: { checked: LEAF } }', '--_sz-aria-checked-bg'],
    ['{ data: { open: LEAF } }', '--_sz-data-open-bg'],
    ['{ not: { hover: LEAF } }', '--_sz-not-hover-bg'],
    ['{ not: { has: { checked: LEAF } } }', '--_sz-not-has-checked-bg'],
    ["{ supports: { 'display:grid': LEAF } }", '--_sz-supports-display-grid-bg'],
    ['{ md: { group: { hover: LEAF } } }', '--_sz-md-group-hover-bg'],
    ['{ dark: { peer: { focus: LEAF } } }', '--_sz-dark-peer-focus-bg'],
];

/**
 * The variant prefix the static lowering writes for a chain, with its `:`.
 *
 * @param chain - The chain, `LEAF` in place of its leaf.
 * @returns The prefix.
 */
function staticPrefix(chain: string): string {
    // biome-ignore lint/security/noGlobalEval: a literal from the table above.
    const object = (0, eval)(`(${chain.replace('LEAF', "{ bg: 'red-500' }")})`);
    const [className] = runtimeTransform(object).className.split(' ');
    expect(className).toMatch(/bg-red-500$/);
    return (className as string).slice(0, -'bg-red-500'.length);
}

describe.each(ENGINES)('a runtime value under a composing variant (%s)', (_name, engine) => {
    it.each(CHAINS)('%s writes the prefix the static lowering writes', (chain, variable) => {
        const source = `export const A = ({ c }) => <div sz={${chain.replace('LEAF', '{ bg: c }')}} />;`;
        const run = captureWarnings(engine, source, '/p/App.tsx');

        expect(run.result.code).toContain(`className="${staticPrefix(chain)}bg-(${variable})"`);
        expect(run.result.code).toContain(`"${variable}": __szColorVar(c)`);
    });

    // The table above takes its oracle from the static lowering; these pin
    // the spelling itself, so a change to both lanes at once is still seen.
    it.each([
        [
            '{ group: { card: { hover: { bg: c } } } }',
            'group-hover/card:bg-(--_sz-group-card-hover-bg)',
        ],
        [
            '{ not: { has: { checked: { bg: c } } } }',
            'not-has-checked:bg-(--_sz-not-has-checked-bg)',
        ],
        [
            "{ supports: { 'display:grid': { bg: c } } }",
            'supports-[display:grid]:bg-(--_sz-supports-display-grid-bg)',
        ],
    ])('%s writes %s', (chain, expected) => {
        const source = `export const A = ({ c }) => <div sz={${chain}} />;`;

        expect(captureWarnings(engine, source, '/p/App.tsx').result.code).toContain(
            `className="${expected}"`,
        );
    });

    // An argument with a space, `=` or an `@` wrote both halves raw: the space
    // split the class attribute into two names that style nothing, and the
    // others made a variable name CSS does not read (TASK-13.118).
    it.each([
        [
            "{ supports: { 'display: grid': { bg: c } } }",
            'supports-[display:_grid]:bg-(--_sz-supports-display-grid-bg)',
        ],
        ["{ has: { 'img .x': { bg: c } } }", 'has-[img_.x]:bg-(--_sz-has-img-x-bg)'],
        ["{ aria: { 'busy=true': { bg: c } } }", 'aria-[busy=true]:bg-(--_sz-aria-busy-true-bg)'],
        ["{ '@min-[40rem]': { bg: c } }", '@min-[40rem]:bg-(--_sz-min-40rem-bg)'],
        ["{ '[&>li]': { bg: c } }", '[&>li]:bg-(--_sz-li-bg)'],
    ])('%s writes one class and a variable CSS reads', (chain, expected) => {
        const source = `export const A = ({ c }) => <div sz={${chain}} />;`;
        const code = captureWarnings(engine, source, '/p/App.tsx').result.code;
        const variable = expected.slice(expected.indexOf('(') + 1, -1);

        expect(code).toContain(`className="${expected}"`);
        expect(code).toContain(`"${variable}": __szColorVar(c)`);
        expect(variable).toMatch(/^--[\w-]+$/);
    });

    it('writes group-hover for a conditional with one absent branch', () => {
        const source =
            'export const A = ({ c, x }) => <div sz={{ group: { hover: { bg: c ? x : null } } }} />;';
        const run = captureWarnings(engine, source, '/p/App.tsx');

        expect(run.result.code).toContain('group-hover:bg-(--_sz-group-hover-bg)');
        expect(run.result.code).not.toContain('group:hover:');
    });

    // A chain the static lowering writes no class for (`group: { p: 4 }`, a
    // group with a property where it takes a state) keeps the class its keys
    // spell. Tailwind serves no such variant, so the build's dead-class check
    // names it; with no class written, nothing could (TASK-13.124).
    it.each([
        [
            'export const A = ({ c }) => <div sz={{ group: { bg: c } }} />;',
            'className="group:bg-(--_sz-group-bg)"',
            'group:bg-(--_sz-group-bg)',
        ],
        [
            'export const A = ({ c }) => <div sz={{ maskConic: { from: c } }} />;',
            'className="mask-conic:from-(--_sz-mask-conic-from)"',
            'mask-conic:from-(--_sz-mask-conic-from)',
        ],
        [
            'export const A = ({ c, x }) => <div sz={{ group: { has: { bg: c ? x : null } } }} />;',
            'c ? "group:has:bg-(--_sz-group-has-bg)" : undefined',
            'group:has:bg-(--_sz-group-has-bg)',
        ],
    ])('keeps a class for dead-class to name: %s', (source, written, className) => {
        const run = captureWarnings(engine, source, '/p/App.tsx');

        expect(run.result.code).toContain(written);
        expect([...(run.result.classes ?? [])]).toEqual([className]);
    });
});
