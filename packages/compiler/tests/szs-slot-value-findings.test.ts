/**
 * A wrong value inside an `szs` slot is reported like one on `sz`.
 *
 * Each slot object lowers to the classes a component reads through `szsc`,
 * so `szs={{ root: { p: 1.8 } }}` ships `p-1.8`, a class Tailwind writes no
 * CSS for. The same value on `sz` is reported at build time and by
 * `csszyx check`; inside a slot it shipped the dead class with no report on
 * either surface (ADR 0036: a wrong value keeps its class and is reported).
 */
import { describe, expect, it } from 'vitest';
import { ENGINES } from './engine-parity-harness.js';

const FILENAME = '/proj/src/A.tsx';

/**
 * The code, key and position of each issue a source reports.
 *
 * @param engine - Engine artifact under test.
 * @param source - Full module source.
 * @returns One `code key line:column` line per issue.
 */
function findings(engine: (typeof ENGINES)[number][1], source: string): string[] {
    const { issues } = engine(source, { filename: FILENAME, rootDir: '/proj' });
    return (issues ?? []).map(
        issue =>
            `${issue.code} ${String((issue.args as { key?: string } | undefined)?.key)} ${issue.line}:${issue.column}`,
    );
}

describe.each(ENGINES)('szs slot values on %s', (_name, engine) => {
    it('reports an off-scale step and a closed-enum value inside a slot', () => {
        const source = [
            "import { Card } from './Card';",
            'export const A = () => (',
            '  <Card szs={{ root: { p: 1.8, truncate: 3 }, label: { mx: 1.9 } }} />',
            ');',
        ].join('\n');
        expect(findings(engine, source)).toEqual([
            'off-scale-value p 3:24',
            'closed-enum-value truncate 3:32',
            'off-scale-value mx 3:56',
        ]);
    });

    it('reports an unknown key inside a slot', () => {
        const source = 'export const A = () => <Card szs={{ root: { xyzzy: 4 } }} />;';
        expect(findings(engine, source)).toEqual(['unknown-key xyzzy 1:45']);
    });

    it('stays quiet for values on the scale', () => {
        const source = 'export const A = () => <Card szs={{ root: { p: 2, truncate: true } }} />;';
        expect(findings(engine, source)).toEqual([]);
    });

    it('reports only the shape when one slot cannot be read', () => {
        const source = 'export const A = ({ x }) => <Card szs={{ root: { p: 1.8 }, label: x }} />;';
        expect(findings(engine, source).map(line => line.split(' ')[0])).toEqual(['szs-slot-map']);
    });
});
