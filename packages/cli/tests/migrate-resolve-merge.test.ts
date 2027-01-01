/**
 * `--resolve-todos` on a file that was already migrated once.
 *
 * The documented loop is migrate → audit → edit the todo map → resolve →
 * re-audit. After the first pass an element that had unrecognized classes
 * reads `className="mystery" sz={{ … }}`, so the resolve pass meets a
 * className next to an existing sz prop. Skipping it, as a plain migration
 * does to protect hand-written sz, would make the loop a no-op: the map's
 * decisions never land and the stripped @sz-todo marker is lost. With a map
 * in play the resolved classes merge into the existing sz object instead.
 */
import { describe, expect, it } from 'vitest';

import { migrateSource as transformSource } from '../src/migrate.js';

/**
 * @param source - The JSX source to migrate.
 * @param customMap - The migration-resolution map the pass runs with.
 * @param injectTodos - Whether unresolved classes get a marker comment.
 * @returns What migrate wrote.
 */
const run = (source: string, customMap: Record<string, unknown>, injectTodos = false) =>
    transformSource(source, { filename: 'Card.tsx', customMap, injectTodos });

describe('resolve-todos merges into an existing sz prop', () => {
    it('adds the resolved classes and drops an emptied className', () => {
        const out = run('<div sz={{ m: 1 }} className="mystery" />', { mystery: { p: 4 } });
        expect(out.code).toBe('<div sz={{ m: 1, p: 4 }} />');
        expect(out.changed).toBe(true);
        expect(out.stats.classNamesTransformed).toBe(1);
        expect(out.stats.classNamesSkipped).toBe(0);
    });

    it('fills an empty sz object', () => {
        const out = run('<div sz={{}} className="mystery" />', { mystery: { p: 4 } });
        expect(out.code).toBe('<div sz={{ p: 4 }} />');
    });

    it('keeps sz:keep and still-unrecognized classes in className and re-marks them', () => {
        const out = run(
            '<div sz={{ m: 1 }} className="mystery keepme other" />',
            { mystery: { p: 4 }, keepme: 'sz:keep' },
            true,
        );
        expect(out.code).toBe(
            '\n{/* @sz-todo: other */}\n<div sz={{ m: 1, p: 4 }} className="keepme other" />',
        );
        expect(out.stats.classesUnrecognized).toEqual(['other']);
    });

    it('applies a Tailwind-string entry and a removal', () => {
        const out = run('<div sz={{ m: 1 }} className="legacy gone" />', {
            legacy: 'p-4 bg-blue-500',
            gone: 'sz:remove',
        });
        expect(out.code).toBe("<div sz={{ m: 1, p: 4, bg: 'blue-500' }} />");
    });

    it('lays several resolved entries out the way the codegen does', () => {
        const out = run('<div sz={{ m: 1 }} className="legacy" />', {
            legacy: 'p-4 bg-blue-500 hover:underline',
        });
        expect(out.code).toBe(
            "<div sz={{ m: 1, p: 4,\n  bg: 'blue-500',\n  hover: { decoration: 'underline' } }} />",
        );
    });

    it('writes a resolved key before the ones it covers', () => {
        // Between classes Tailwind puts `p-2` before `px-4`, and in an sz
        // object the key written last wins.
        const merged = (existing: string, resolved: string) =>
            run(`<div sz={{ ${existing} }} className="mystery" />`, { mystery: resolved }).code;
        expect(merged('px: 4', 'p-2')).toBe('<div sz={{ p: 2, px: 4 }} />');
        expect(merged('m: 1, px: 4', 'p-2 flex')).toBe(
            "<div sz={{ m: 1, p: 2, px: 4, display: 'flex' }} />",
        );
        expect(merged('borderT: 2', 'border')).toBe('<div sz={{ border: true, borderT: 2 }} />');
        expect(merged('p: 4', 'px-2')).toBe('<div sz={{ p: 4, px: 2 }} />');
        expect(merged('p: 4, pl: 1', 'px-2')).toBe('<div sz={{ p: 4, px: 2, pl: 1 }} />');
        // `p` already replaces this `pl`, so `px` only has to follow `p`.
        expect(merged('pl: 1, p: 2', 'px-4')).toBe('<div sz={{ pl: 1, p: 2, px: 4 }} />');
    });

    it('keeps the layout and the comments of the sz object', () => {
        const sz = (lines: string[]) => ['<div sz={{', ...lines, '}}'].join('\n    ');
        const written = ['// the gutter', 'px: 4, // wide', 'pl: 1,'];
        const out = run(`${sz(written)} className="mystery" />`, { mystery: 'p-2 m-1' });
        expect(out.code).toBe(
            `${sz(['p: 2,', '// the gutter', 'px: 4, // wide', 'pl: 1, m: 1,'])} />`,
        );
    });

    it('writes no second comma into an sz object that ends with one', () => {
        // The layout migrate prints for three keys: both parts end in a comma.
        const out = run('<div sz={{\n  m: 1,\n  w: 2,\n  h: 3,\n}} className="legacy" />', {
            legacy: 'p-4 bg-blue-500 hover:underline',
        });
        expect(out.code).toBe(
            "<div sz={{\n  m: 1,\n  w: 2,\n  h: 3, p: 4,\n  bg: 'blue-500',\n  hover: { decoration: 'underline' },\n}} />",
        );
    });

    it('reads the legacy keys of the sz object by the names it gives them', () => {
        const merged = (source: string, resolved: string) => run(source, { mystery: resolved });
        // The rename and the new key are two edits at one place here.
        expect(merged('<div className="mystery" sz={{paddingX: 4}} />', 'p-2').code).toBe(
            '<div sz={{p: 2,px: 4}} />',
        );
        // `block: true` loses to `flex: true` and goes, with a key beside it.
        expect(
            merged('<div sz={{ flex: true, block: true, px: 4 }} className="mystery" />', 'p-2 m-1')
                .code,
        ).toBe("<div sz={{ display: 'flex', p: 2, px: 4, m: 1 }} />");
        expect(
            merged('<div sz={{ px: 4, flex: true, block: true }} className="mystery" />', 'm-1')
                .code,
        ).toBe("<div sz={{ px: 4, display: 'flex', m: 1 }} />");
        expect(
            merged('<div sz={{block: true, flex: true}} className="mystery" />', 'line-clamp-2')
                .code,
        ).toBe("<div sz={{lineClamp: 2,display: 'flex'}} />");

        const clash = merged('<div sz={{ padding: 4 }} className="mystery" />', 'p-2');
        expect(clash.code).toBe('<div sz={{ p: 4 }} className="mystery" />');
        expect(clash.warnings[0]).toContain('p is already set');
    });

    it('fails closed when a resolved key is already set on the sz prop', () => {
        const source = '<div sz={{ p: 2 }} className="mystery" />';
        const out = run(source, { mystery: { p: 4 } }, true);
        expect(out.code).toBe(source);
        expect(out.changed).toBe(false);
        expect(out.stats.classNamesSkipped).toBe(1);
        expect(out.warnings).toEqual([
            '[Card.tsx] Cannot merge resolved classes into the existing sz prop on <div>: p is already set. Resolve by hand.',
        ]);
    });

    it('re-marks an element the map did not resolve so the marker survives the strip', () => {
        const out = run('<div sz={{ m: 1 }} className="mystery" />', { other: { p: 4 } }, true);
        expect(out.code).toBe(
            '\n{/* @sz-todo: mystery */}\n<div sz={{ m: 1 }} className="mystery" />',
        );
        expect(out.stats.classNamesSkipped).toBe(1);
        expect(out.stats.classNamesTransformed).toBe(0);
    });

    it('leaves a dynamic className or a dynamic sz alone', () => {
        for (const source of [
            '<div sz={{ m: 1 }} className={clsx("mystery")} />',
            '<div sz={styles} className="mystery" />',
        ]) {
            const out = run(source, { mystery: { p: 4 } });
            expect(out.code).toBe(source);
            expect(out.stats.classNamesSkipped).toBe(1);
        }
    });

    it('names every clashing key, not just the first', () => {
        const source = '<div sz={{ p: 2, m: 3 }} className="two" />';
        const out = run(source, { two: { p: 4, m: 5 } }, true);
        expect(out.code).toBe(source);
        expect(out.warnings[0]).toContain('p, m are already set');
    });

    it('reads past a spread and an sz written with a computed key', () => {
        // The spread is not a JSX attribute and the computed key has no static
        // name, so both are skipped while the search carries on.
        const out = run('<div {...rest} sz={{ [k]: 1, m: 2 }} className="mystery" />', {
            mystery: { p: 4 },
        });
        expect(out.code).toBe('<div {...rest} sz={{ [k]: 1, m: 2, p: 4 }} />');
    });

    it('drops a className the map emptied even when it resolved no key', () => {
        const out = run('<div sz={{ m: 1 }} className="gone" />', { gone: 'sz:remove' });
        expect(out.code).toBe('<div sz={{ m: 1 }} />');
        expect(out.changed).toBe(true);
    });

    it('rewrites a className the map only shortened', () => {
        const out = run('<div sz={{ m: 1 }} className="gone other" />', { gone: 'sz:remove' });
        expect(out.code).toBe('<div sz={{ m: 1 }} className="other" />');
    });

    it('does not eat a character when nothing separates the attributes', () => {
        const out = run('<div sz={{ m: 1 }}className="mystery" />', { mystery: { p: 4 } });
        // The space that remains is the one before `/>` in the source; the
        // attribute took no character with it because none preceded it.
        expect(out.code).toBe('<div sz={{ m: 1, p: 4 }} />');
    });

    it('leaves a marker of a key the sz object has in className', () => {
        // The first pass left `group` there, beside the variant it wrote.
        const out = run(
            '<div className="group btn" sz={{ group: { hover: { p: 4 } } }} />',
            { btn: 'm-2' },
            true,
        );
        expect(out.code).toContain('className="group"');
        expect(out.code).toContain('m: 2');
        expect(out.code).not.toContain('@sz-todo');
        expect(out.warnings).toEqual([]);
    });

    it('does not rewrite a className the map decides nothing of', () => {
        const source = '<div className="btn group" sz={{ group: { hover: { p: 4 } } }} />';
        const out = run(source, { other: 'm-2' });
        expect(out.code).toBe(source);
        expect(out.changed).toBe(false);
        expect(out.warnings).toEqual([]);
    });

    it('describes an element whose name is not a plain identifier', () => {
        // A namespaced tag is not a component — migration applies — but it has
        // no bare name to put in the message.
        const source = '<svg:rect sz={{ p: 2 }} className="mystery" />';
        const out = run(source, { mystery: { p: 4 } }, true);
        expect(out.code).toBe(source);
        expect(out.warnings[0]).toContain('on <element>:');
    });

    it('still skips the element when no map is given', () => {
        const source = '<div sz={{ m: 1 }} className="p-4" />';
        const out = transformSource(source, { filename: 'Card.tsx' });
        expect(out.code).toBe(source);
        expect(out.changed).toBe(false);
    });
});
