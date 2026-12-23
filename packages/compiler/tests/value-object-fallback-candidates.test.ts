/**
 * The classes collected for a value object that stays at runtime.
 *
 * `sz={{ bg: { color, op: c ? 50 : 20 } }}` is left to `_sz`, which writes
 * `bg-red-500/50` or `bg-red-500/20`. The build has to hand Tailwind those two
 * classes. It handed it `bg-red-500`, `bg:op-20` and `bg:op-50`: each member
 * lowered alone, so the element had no background, and `dead-class` named a
 * class the source never wrote.
 *
 * `color` and `op` (or `size` and `op`) form one class, so the object is
 * lowered whole, once for each combination of the branches the build can read.
 */
import { describe, expect, it } from 'vitest';

import { captureWarnings, ENGINES } from './engine-parity-harness.js';

/**
 * The classes one engine collects for one `sz` value.
 *
 * @param engine - Engine entry under test.
 * @param sz - The object written in `sz={…}`.
 * @returns The collected classes, sorted.
 */
function collected(engine: (typeof ENGINES)[number][1], sz: string): string[] {
    const source = `const color = 'red-500'; export const A = ({ a, c, k, rest }) => <div sz={${sz}} />;`;
    const run = captureWarnings(engine, source, '/p/App.tsx');
    expect(run.result.code).toContain('_sz(');
    return [...(run.result.classes ?? [])].sort();
}

describe.each(ENGINES)('candidates of a value object left to the runtime (%s)', (_name, engine) => {
    it('joins a shorthand `color` with each branch of `op`', () => {
        expect(collected(engine, '{ bg: { color, op: c ? 50 : 20 } }')).toEqual([
            'bg-red-500/20',
            'bg-red-500/50',
        ]);
    });

    it('joins a computed `color` key with each branch of `op`', () => {
        expect(collected(engine, "{ bg: { ['color']: 'red-500', op: c ? 50 : 20 } }")).toEqual([
            'bg-red-500/20',
            'bg-red-500/50',
        ]);
    });

    it('joins every branch of `color` with every branch of `op`', () => {
        expect(
            collected(engine, "{ bg: { color: a ? 'amber-500' : 'purple-500', op: c ? 50 : 20 } }"),
        ).toEqual(['bg-amber-500/20', 'bg-amber-500/50', 'bg-purple-500/20', 'bg-purple-500/50']);
    });

    it('joins a shadow `size` with each branch of `op`', () => {
        expect(collected(engine, "{ shadow: { size: 'lg', op: c ? 50 : 20 } }")).toEqual([
            'shadow-lg/20',
            'shadow-lg/50',
        ]);
    });

    it('joins the members that follow a spread the build can read', () => {
        expect(
            collected(engine, "{ ring: { ...(c ? {} : {}), color: 'pink-500', op: 40 } }"),
        ).toEqual(['ring-pink-500/40']);
    });

    it('joins a shorthand `color` with a plain `op`', () => {
        expect(collected(engine, '{ text: { color, op: 70 } }')).toEqual(['text-red-500/70']);
    });

    it('collects no class for an `op` whose `color` only the runtime knows', () => {
        expect(collected(engine, '{ bg: { color: k, op: 30 } }')).toEqual([]);
    });

    it('keeps the colour alone when `op` only the runtime knows', () => {
        expect(collected(engine, "{ bg: { color: 'red-500', op: k } }")).toEqual(['bg-red-500']);
    });

    it('stops at 64 readings of an object whose members branch many ways', () => {
        // 40 colours by 40 opacities are 1,600 classes when nothing cuts the
        // product, and a longer chain is as many as the author cares to write.
        const chain = (value: (i: number) => string): string =>
            Array.from({ length: 39 }, (_, i) => `c === ${i} ? ${value(i)} : `).join('') +
            value(39);
        const colors = chain(i => `'tone-${i}'`);
        const opacities = chain(i => String(i + 1));
        const classes = collected(engine, `{ bg: { color: ${colors}, op: ${opacities} } }`);

        expect(classes).toContain('bg-tone-0/1');
        expect(classes.length).toBeLessThanOrEqual(64);
    });

    it('keeps the members beside a spread only the runtime knows', () => {
        expect(collected(engine, "{ ring: { ...rest, color: 'pink-500', op: 40 } }")).toEqual([
            'ring-pink-500/40',
        ]);
    });
});
