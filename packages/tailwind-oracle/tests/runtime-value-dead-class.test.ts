/**
 * A runtime value under keys the static lowering writes no class for keeps the
 * class its keys spell, and that class is one the dead-class check names.
 *
 * `group: { bg: c }` wrote a style variable and no class for a while, so the
 * build and `csszyx check` had nothing to report (TASK-13.124). The engine
 * test pins what is written; this one asks the same oracle the build asks
 * whether it is dead, so a lowering that writes a class Tailwind serves, or
 * none at all, goes red here.
 */
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { ENGINES } from '../../compiler/tests/engine-parity-harness.js';
import { createEmittedClassOracle } from '../src/index.js';

const REPO = path.resolve(import.meta.dirname, '../../..');

/** Keys whose chain the static lowering writes no class for. */
const SOURCES = [
    'export const A = ({ c }) => <div sz={{ group: { bg: c } }} />;',
    'export const A = ({ c }) => <div sz={{ maskConic: { from: c } }} />;',
    'export const A = ({ c, x }) => <div sz={{ group: { has: { bg: c ? x : null } } }} />;',
    "export const A = ({ c }) => <div sz={{ group: { 'x md': { bg: c } } }} />;",
];

describe.each(ENGINES)('a runtime value under keys with no class (%s)', (_name, engine) => {
    it('writes one class per value, and the oracle calls each one dead', async () => {
        const oracle = await createEmittedClassOracle({
            resolveFrom: REPO,
            css: '@import "tailwindcss";',
            cssBase: REPO,
        });
        if (!oracle.ok) throw new Error(`expected a ready oracle, got: ${oracle.reason}`);
        const classes = SOURCES.map(source => [
            ...(engine(source, { filename: '/p/src/App.tsx' }).classes ?? []),
        ]);

        expect(classes.map(list => list.length)).toEqual([1, 1, 1, 1]);
        expect(classes.flat().filter(cls => /\s/.test(cls))).toEqual([]);
        const written = classes.flat();
        expect(oracle.findDead(written)).toEqual(written);
    });
});
