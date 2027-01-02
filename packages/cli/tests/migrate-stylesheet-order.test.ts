import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { LONGHANDS } from '../../unplugin/src/longhand-table.generated.js';
import {
    type MergeSignature,
    mergeSignatureFromCss,
    removedByMerge,
    removedByOverride,
} from '../../unplugin/src/merge-signature.js';
import { classNameToSzObject } from '../src/migrate.js';

/**
 * Pins the codemod's copy of Tailwind's stylesheet order against Tailwind.
 *
 * Before 0.18, two keys of one group in one sz object both shipped their
 * class and the stylesheet decided which rendered. `migrate --keys-only`
 * keeps the property whose class the stylesheet puts later
 * (`packages/core/src/migrate/stylesheet_order.rs`), so that list is only as
 * right as this test makes it: the order Tailwind prints, and every class the
 * closed keys and their family flags emit.
 */
const REPO = resolve(import.meta.dirname, '../../..');

/**
 * The body of a Rust function or `const` in a file under the repository.
 *
 * @param file - Path under the repository root.
 * @param name - The function or const name.
 * @returns Its text up to the closing brace or bracket at column 0.
 */
function rustItem(file: string, name: string): string {
    const source = readFileSync(resolve(REPO, file), 'utf8');
    // The lookahead keeps `fn` in `const fn name` free for the next match.
    const start =
        Array.from(source.matchAll(/(?:fn|const) (?=(\w+))/g)).find(m => m[1] === name)?.index ??
        -1;
    expect(start).toBeGreaterThan(-1);
    return source.slice(start, source.slice(start).search(/\n[}\]]/) + start);
}

/**
 * A lookup function's arms, as the matched text and the string it returns.
 *
 * @param file - Path under the repository root.
 * @param name - The function name.
 * @returns `[pattern, result]` per `=> Some("…")` arm.
 */
function rustArms(file: string, name: string): Array<[string, string]> {
    // Line by line rather than one regex over the item: a leading-whitespace
    // run followed by a lazy capture is the quadratic shape the ReDoS lint
    // refuses.
    const arms: Array<[string, string]> = [];
    for (const line of rustItem(file, name).split('\n')) {
        const arrow = line.indexOf(' => Some("');
        if (arrow === -1) continue;
        const start = arrow + ' => Some("'.length;
        arms.push([line.slice(0, arrow).trim(), line.slice(start, line.indexOf('"', start))]);
    }
    return arms;
}

/**
 * The classes in the order Tailwind's stylesheet prints them.
 *
 * @param classes - Utility class names.
 * @returns Those Tailwind printed, sorted by where their rule starts.
 */
async function stylesheetOrder(classes: string[]): Promise<string[]> {
    // The repository's Tailwind v4, the one every other suite measures; this
    // package's own `tailwindcss` resolves to the v3 the init tests need.
    const require = createRequire(resolve(REPO, 'package.json'));
    const tailwind = dirname(require.resolve('tailwindcss/package.json'));
    expect(JSON.parse(readFileSync(resolve(tailwind, 'package.json'), 'utf8')).version).toMatch(
        /^4\./,
    );
    const { compile } = await import(resolve(tailwind, 'dist/lib.mjs'));
    const compiler = await compile('@import "tailwindcss/utilities";', {
        base: '/',
        loadStylesheet: async () => ({
            base: '/',
            content: readFileSync(resolve(tailwind, 'utilities.css'), 'utf8'),
        }),
    });
    const css: string = compiler.build(classes);
    return classes
        .map(name => [name, css.indexOf(`.${name} {`)] as const)
        .filter(([, at]) => at >= 0)
        .sort((a, b) => a[1] - b[1])
        .map(([name]) => name);
}

describe('the codemod reads the stylesheet order Tailwind prints', () => {
    const order = [
        ...rustItem('packages/core/src/migrate/stylesheet_order.rs', 'STYLESHEET_ORDER').matchAll(
            /"([^"]+)"/g,
        ),
    ].map(match => match[1] as string);
    const tables = 'packages/core/src/transform/generated/tables.rs';

    it('lists every class a closed key or a family flag emits', () => {
        const flagClass = new Map(
            rustArms(tables, 'boolean_class').map(([key, cls]) => [key.replaceAll('"', ''), cls]),
        );
        const familyFlags = rustArms(tables, 'global_keyword_groups')
            .flatMap(([, groups]) => groups.split(' '))
            .flatMap(key => flagClass.get(key) ?? []);
        const closed = rustArms(tables, 'closed_enum_class').map(([, cls]) => cls);
        expect(familyFlags).toEqual([
            'ordinal',
            'slashed-zero',
            'touch-pinch-zoom',
            'contain-layout',
            'contain-paint',
            'contain-style',
        ]);
        expect([...order].sort()).toEqual([...closed, ...familyFlags].sort());
    });

    it('is the order Tailwind puts them in', async () => {
        expect(await stylesheetOrder(order)).toEqual(order);
    });
});

/**
 * The design system of the repository's Tailwind, with its default theme.
 *
 * @returns The design system.
 */
async function loadDesign() {
    const require = createRequire(resolve(REPO, 'package.json'));
    return require('tailwindcss').__unstable__loadDesignSystem(
        readFileSync(require.resolve('tailwindcss/index.css'), 'utf8'),
    );
}

/**
 * Which sz keys a build removes when a wider key is written after them, read
 * off every utility Tailwind lists: `p-2` after `px-4` covers it, and the
 * stylesheet puts `p-2` first, so a `className` holding both shows `px-4`.
 *
 * Keys of a stand-alone keyword's family are left out: migrate keeps those
 * conflicts in `className`. So is a pair that covers each other.
 *
 * @returns `wide narrow` per pair, sorted.
 */
async function coveredPairs(): Promise<string[]> {
    const design = await loadDesign();
    const names: string[] = design.getClassList().map((entry: [string]) => entry[0]);
    const css: Array<string | null> = design.candidatesToCss(names);
    const signatures = new Map<string, MergeSignature>();
    // One class per key and set of declarations: the values do not matter.
    const samples = new Map<string, { key: string; name: string }>();
    names.forEach((name, index) => {
        const { szObject, unrecognized } = classNameToSzObject(name);
        const [key, ...rest] = Object.keys(szObject);
        const signature = mergeSignatureFromCss(name, css[index] ?? null);
        if (!key || rest.length > 0 || unrecognized.length > 0 || !signature) return;
        signatures.set(name, signature);
        const shape = `${key} ${JSON.stringify(signature.rules).replaceAll(name, '&')}`;
        if (!samples.has(shape)) samples.set(shape, { key, name });
    });
    const order = new Map<string, bigint>(
        design.getClassOrder([...samples.values()].map(({ name }) => name)),
    );
    const covers = (wide: string, narrow: string): boolean =>
        removedByMerge([narrow, wide], name => signatures.get(name) ?? null).includes(narrow);
    const before = (a: string, b: string): boolean => (order.get(a) ?? 0n) < (order.get(b) ?? 0n);
    const pairs = new Set<string>();
    for (const wide of samples.values()) {
        for (const narrow of samples.values()) {
            if (wide.key === narrow.key || !before(wide.name, narrow.name)) continue;
            if (!covers(wide.name, narrow.name) || covers(narrow.name, wide.name)) continue;
            pairs.add(`${wide.key} ${narrow.key}`);
        }
    }
    return [...pairs].sort();
}

/**
 * Which sz keys take the place of each CSS property in a `className`: the
 * build's own rule, asked about `[<property>:inherit]` beside one class of
 * every key and set of declarations.
 *
 * @returns `property: key key` per property some key replaces, sorted.
 */
async function coveredProperties(): Promise<string[]> {
    const design = await loadDesign();
    const values = ['[var(--v)]', '(--v)', '[length:var(--v)]', '[color:var(--v)]'];
    const names = [
        ...new Set<string>([
            ...design.getClassList().map((entry: [string]) => entry[0]),
            ...design.utilities.keys('static'),
            ...[...design.utilities.keys('functional')].flatMap(root =>
                values.map(value => `${root}-${value}`),
            ),
        ]),
    ];
    const css: Array<string | null> = design.candidatesToCss(names);
    const signatures = new Map<string, MergeSignature | null>();
    const samples = new Map<string, { key: string; name: string }>();
    names.forEach((name, index) => {
        const signature = mergeSignatureFromCss(name, css[index] ?? null);
        const { szObject, unrecognized } = classNameToSzObject(name);
        const [key] = Object.keys(szObject);
        if (!key || unrecognized.length > 0 || !signature) return;
        signatures.set(name, signature);
        const shape = `${key} ${JSON.stringify(signature.rules).replaceAll(name, '&')}`;
        if (!samples.has(shape)) samples.set(shape, { key, name });
    });
    const properties = new Set([...LONGHANDS].flatMap(([name, parts]) => [name, ...parts]));
    for (const signature of signatures.values()) {
        for (const property of signature?.rules.flatMap(rule => rule.properties) ?? []) {
            properties.add(property);
        }
    }
    const rows: string[] = [];
    for (const property of [...properties].filter(name => !name.startsWith('--')).sort()) {
        const arbitrary = `[${property}:inherit]`;
        signatures.set(
            arbitrary,
            mergeSignatureFromCss(arbitrary, design.candidatesToCss([arbitrary])[0] ?? null),
        );
        const keys = new Set<string>();
        for (const { key, name } of samples.values()) {
            if (removedByOverride([arbitrary], [name], of => signatures.get(of) ?? null).length) {
                keys.add(key);
            }
        }
        if (keys.size > 0) rows.push(`${property}: ${[...keys].sort().join(' ')}`);
    }
    return rows;
}

describe('a class name keeps its render as an sz object', () => {
    /**
     * Narrow keys with nothing to order: an axis covers them through a
     * stand-alone keyword alone (`scale-none`, `transform-gpu`), and migrate
     * leaves that keyword and the axis in `className`.
     */
    const SETTLED = new Set(['nums', 'touch', 'contain', 'transform', 'scale', 'translate']);

    it('knows every key that covers another', async () => {
        const table = [
            ...rustItem('packages/core/src/migrate/stylesheet_order.rs', 'COVERED_KEYS').matchAll(
                /\(\s*"(\w+)",\s*"([^"]+)",?\s*\)/g,
            ),
        ].flatMap(([, wide, narrow]) => (narrow ?? '').split(' ').map(key => `${wide} ${key}`));
        const tailwind = (await coveredPairs()).filter(
            pair => !SETTLED.has(pair.split(' ')[1] as string),
        );
        expect(tailwind.length).toBeGreaterThan(150);
        expect(table.sort()).toEqual(tailwind);
    });

    it('knows every key that takes the place of a property', async () => {
        const table = [
            ...rustItem('packages/core/src/migrate/property_keys.rs', 'KEYS_BY_PROPERTY').matchAll(
                /\(\s*"([a-z-]+)",\s*"([^"]+)",?\s*\)/g,
            ),
        ].map(([, property, keys]) => `${property}: ${keys}`);
        const tailwind = await coveredProperties();
        expect(tailwind.length).toBeGreaterThan(250);
        expect(table).toEqual(tailwind);
    });

    it.each([
        ['px-4 p-2', { p: 2, px: 4 }],
        ['pl-1 px-4 p-2', { p: 2, px: 4, pl: 1 }],
        ['pl-1 p-2 px-4', { p: 2, px: 4, pl: 1 }],
        ['col-start-2 flex col-span-3', { colSpan: 3, colStart: 2, display: 'flex' }],
        ['overflow-y-auto overflow-hidden', { overflow: 'hidden', overflowY: 'auto' }],
        ['hover:mb-4 hover:m-0', { hover: { m: 0, mb: 4 } }],
        ['m-2 p-4 px-1', { m: 2, p: 4, px: 1 }],
        ['py-2 px-4', { py: 2, px: 4 }],
        ['scale-x-75 scale-50', { scale: 50, scaleX: 75 }],
        ['translate-x-4 translate-1/2', { translate: '1/2', translateX: 4 }],
    ])('%s', (className, expected) => {
        const { szObject } = classNameToSzObject(className);
        expect(JSON.stringify(szObject)).toBe(JSON.stringify(expected));
    });

    // Tailwind sorts `scale-none` after `-scale-x-50` and before `scale-x-50`;
    // in an sz object the one written later removes the other.
    it.each([
        'scale-none -scale-x-50',
        '-scale-x-50 scale-none',
        '-scale-y-50 scale-3d',
        'scale-none scale-z-75',
        'scale-x-50 scale-[1.5]',
        'scale-(--s) scale-x-50',
        'translate-none -translate-x-1',
        '-translate-y-1 translate-3d',
        'translate-none translate-z-4',
        'transform-gpu rotate-x-45',
        'transform-none -rotate-z-6',
        'skew-x-3 transform-[rotate(3deg)]',
        'hover:scale-none hover:-scale-x-50',
    ])('%s stays as written', className => {
        const { szObject, unrecognized } = classNameToSzObject(className);
        expect({ szObject, unrecognized }).toEqual({
            szObject: {},
            unrecognized: className.split(' '),
        });
    });

    it('settles a keyword and its axes per scope', () => {
        expect(classNameToSzObject('scale-none hover:scale-x-50')).toMatchObject({
            szObject: { scale: 'none', hover: { scaleX: 50 } },
            unrecognized: [],
        });
    });
});
