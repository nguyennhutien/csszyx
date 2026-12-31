import { afterEach, describe, expect, it } from 'vitest';

import { SZV_EXAMPLE } from '../src/szv-form';
import { handleCompilePreview } from '../src/tools/compile-preview';
import { project, removeProjects } from './helpers/project';
import { warmUp } from './helpers/warm-up';

afterEach(() => {
    removeProjects();
});

/**
 * Parse the tool's single text payload.
 *
 * @param source - Source module to compile.
 * @param cwd - The project the server runs in; one with no stylesheet by default.
 * @param classPrefix - The prefix to pass, if any.
 * @returns The decoded preview payload.
 */
async function preview(
    source: string,
    cwd: string = project(),
    classPrefix?: string,
): Promise<Record<string, unknown>> {
    return JSON.parse(
        (await handleCompilePreview({ source, classPrefix }, { cwd })).content[0].text,
    );
}

warmUp(() => preview('export const A = () => <div sz={{ p: 4 }} />;'));

describe('csszyx_compile_preview', () => {
    it('reports the classes a sz prop compiles to, in emission order', async () => {
        const data = await preview('export const A = () => <div sz={{ p: 4, bg: "blue-500" }} />;');
        expect(data.classes).toEqual(['p-4', 'bg-blue-500']);
    });

    it('reports the rewritten source', async () => {
        const data = await preview('export const A = () => <div sz={{ p: 4 }} />;');
        expect(data.code).toContain('className="p-4"');
    });

    it('reports that a module without sz was left alone', async () => {
        const source = 'export const A = () => <div className="p-4" />;';
        expect(await preview(source)).toMatchObject({ transformed: false, code: source });
    });

    it('surfaces the diagnostic an unknown sz key produces', async () => {
        const data = await preview('export const A = () => <div sz={{ paddng: 4 }} />;');
        expect(data.diagnostics).toContainEqual(expect.stringContaining('paddng'));
    });

    // The class ships even though nothing styles it — decision 0001 keeps the
    // pass-through so a utility newer than csszyx still reaches Tailwind. A
    // preview that showed the class without the warning would read as success.
    it('reports the dead class an unknown sz key still emits', async () => {
        const data = await preview('export const A = () => <div sz={{ paddng: 4 }} />;');
        expect(data.classes).toEqual(['paddng-4']);
    });

    it('reports the classes a szv factory contributes', async () => {
        const data = await preview(
            `import { szv } from '@csszyx/runtime';
             const box = szv({ variants: { pad: { sm: { p: 2 }, lg: { p: 8 } } } });
             export const A = () => <div className={box({ pad: 'lg' })} />;`,
        );
        expect(data.classes).toContain('p-8');
    });

    // A project whose stylesheet sets `prefix(tw)` serves `tw:p-4`; a preview
    // without the prefix would show classes that style nothing there.
    it('writes the Tailwind prefix it is given before every class, and says which it used', async () => {
        const data = await preview(
            'export const A = () => <div sz={{ p: 4, bg: "blue-500" }} />;',
            project(),
            'tw',
        );
        expect(data.classes).toEqual(['tw:p-4', 'tw:bg-blue-500']);
        expect(data.classPrefix).toBe('tw');
        expect(data.classPrefixFrom).toBe('input');
    });

    it("reads the prefix the project's stylesheet sets when none is given", async () => {
        const root = project({ 'app.css': '@import "tailwindcss" prefix(tw);\n' });
        const data = await preview('export const A = () => <div sz={{ p: 4 }} />;', root);
        expect(data.classes).toEqual(['tw:p-4']);
        expect(data.classPrefix).toBe('tw');
        expect(data.classPrefixFrom).toBe('project');
        expect(data.note).toBeUndefined();
    });

    it('takes the prefix it is given over the one the project sets', async () => {
        const root = project({ 'app.css': '@import "tailwindcss" prefix(tw);\n' });
        const data = await preview('export const A = () => <div sz={{ p: 4 }} />;', root, 'ui');
        expect(data.classes).toEqual(['ui:p-4']);
        expect(data.classPrefixFrom).toBe('input');
    });

    it('says where it looked when neither the input nor the project gives a prefix', async () => {
        const root = project({ 'app.css': '@import "tailwindcss";\n' });
        const data = await preview('export const A = () => <div sz={{ p: 4 }} />;', root);
        expect(data.classPrefix).toBeNull();
        expect(data.classPrefixFrom).toBe('project');
        expect(String(data.note)).toContain(root);
        expect(String(data.note)).toContain('classPrefix');
    });

    it('says why it read none when the stylesheets set different prefixes', async () => {
        const root = project({
            'app.css': '@import "tailwindcss" prefix(tw);\n',
            'admin/admin.css': '@import "tailwindcss";\n',
        });
        const data = await preview('export const A = () => <div sz={{ p: 4 }} />;', root);
        expect(data.classPrefix).toBeNull();
        expect(String(data.note)).toContain('the Tailwind stylesheets set different prefixes');
        expect(String(data.note)).not.toContain('sets one');
        expect(String(data.note)).toContain('classPrefix');
    });

    // The build merges a later key over an earlier one it covers, from the
    // project's stylesheet, which the preview does not have.
    it('says the classes are unmerged when a build could drop one of them', async () => {
        const data = await preview('export const A = () => <div sz={{ pb: 2, p: 4 }} />;');
        expect(data.classes).toEqual(['pb-2', 'p-4']);
        expect(String(data.mergeNote)).toContain('`p-4`');
    });

    it('says the classes are unmerged when a class name sits beside an sz', async () => {
        const data = await preview(
            'export const A = () => <div className="pb-2" sz={{ p: 4 }} />;',
        );
        expect(String(data.mergeNote)).toContain('className');
    });

    // Two elements never merge with each other, whatever their classes cover.
    it('adds no merge note when no object holds two classes', async () => {
        expect(
            await preview('export const A = () => <><div sz={{ p: 4 }} /><b sz={{ pb: 2 }} /></>;'),
        ).not.toHaveProperty('mergeNote');
    });

    it('adds no merge note for a single class', async () => {
        expect(await preview('export const A = () => <div sz={{ p: 4 }} />;')).not.toHaveProperty(
            'mergeNote',
        );
    });

    it('compiles the szv example this server teaches to a table, with nothing to say', async () => {
        const data = await preview(SZV_EXAMPLE);
        expect(data.runtimeHelpers).toEqual(['__szvPick']);
        expect(data.diagnostics).toEqual([]);
        expect(data).not.toHaveProperty('loweringNote');
    });

    const FACTORY =
        "import { szcn, szr, szv } from 'csszyx'; const boxSz = szv({ base: { m: 1 }, variants: { size: { sm: { p: 2 } } } }); ";
    const WRAPPER = 'const boxCls = selection => szr(boxSz(selection)); ';
    /** What each cause is told, by a phrase only that text holds. */
    const FORM = 'szr(buttonSz(selection))';
    const STRINGS_ONLY = 'join a prop or a function call with `szcn`';
    const FORWARDING = 'is supported and has this cost';
    const CONFIG = 'Set each CSS property in one dimension only';
    /** What a module that declares a factory is told when no report names the cause. */
    const EITHER = [STRINGS_ONLY, CONFIG];
    const BAD =
        'const badSz = szv({ base: { p: 1 }, variants: { size: { sm: { p: 2 } } } }); const badCls = selection => szr(badSz(selection)); ';

    it.each([
        [
            'a szv factory called in sz',
            `${FACTORY} export const A = ({ size }) => <b sz={boxSz({ size })} />;`,
            [FORM, FORWARDING],
        ],
        [
            'a factory in an sz array',
            `${FACTORY} export const A = ({ size, on }) => <b sz={[boxSz({ size }), on && { m: 1 }]} />;`,
            [FORM, FORWARDING],
        ],
        [
            'a config that sets one property twice',
            "import { szr, szv } from 'csszyx'; const boxSz = szv({ base: { p: 1 }, variants: { size: { sm: { p: 2 } } } }); export const boxCls = selection => szr(boxSz(selection));",
            EITHER,
        ],
        [
            'a row that names a constant',
            "import { szr, szv } from 'csszyx'; const row = { p: 2 }; const boxSz = szv({ variants: { size: { sm: row } } }); export const boxCls = selection => szr(boxSz(selection));",
            [CONFIG],
        ],
        [
            'a wrapper that takes the class of the caller too',
            `${FACTORY} export const boxCls = (selection, c) => szr(boxSz(selection), c);`,
            EITHER,
        ],
        [
            'a wrapper read through a second szr',
            `${FACTORY}${WRAPPER} export const A = ({ on }) => <b className={szr(boxCls(), on && 'x')} />;`,
            EITHER,
        ],
        [
            'an object given to szr beside a wrapper',
            `${FACTORY}${WRAPPER} export const A = ({ c }) => <b className={szcn(boxCls(), szr({ mt: 2 }), c)} />;`,
            EITHER,
        ],
        [
            'a class joined with szr from the runtime package',
            "import { szr } from '@csszyx/runtime'; export const A = ({ c }) => <b className={szr('a', c)} />;",
            [STRINGS_ONLY],
        ],
        [
            'szr read through a namespace',
            "import * as z from 'csszyx'; export const A = ({ c }) => <b className={z.szr('a', c)} />;",
            [STRINGS_ONLY],
        ],
        [
            'a factory of another file',
            "import { szr } from 'csszyx'; import { boxSz } from './box'; export const boxCls = selection => szr(boxSz(selection));",
            [STRINGS_ONLY, 'import the wrapper'],
        ],
        [
            'a forwarded class beside sz',
            'export const A = ({ className }) => <b className={className} sz={{ p: 4 }} />;',
            [FORM, FORWARDING],
        ],
        [
            'a slot in an sz array',
            'export const A = ({ szsc }) => <b sz={[{ p: 4 }, szsc?.root]} />;',
            [FORM, FORWARDING],
        ],
        [
            'a forwarded class beside a wrapper that has its table',
            `${FACTORY}${WRAPPER} export const A = ({ className }) => <i className={className} sz={{ p: 4 }}><b className={boxCls()} /></i>;`,
            [FORM, FORWARDING],
        ],
        [
            'a factory of another file in an sz array',
            "import { boxSz } from './box'; export const A = ({ size, c }) => <b sz={[boxSz({ size }), c]} />;",
            [FORM, FORWARDING],
        ],
        [
            'a second factory called in sz beside one that has its table',
            `${FACTORY}${WRAPPER} const rowSz = szv({ variants: { size: { sm: { p: 3 } } } }); export const A = ({ size }) => <b className={boxCls()}><i sz={rowSz({ size })} /></b>;`,
            [FORM, FORWARDING],
        ],
        [
            'a wrapper in sz',
            `${FACTORY}${WRAPPER} export const A = ({ size }) => <b sz={boxCls({ size })} />;`,
            [FORM, FORWARDING],
        ],
        [
            'a second factory whose config sets one property twice',
            `${FACTORY}${WRAPPER}${BAD} export const A = () => <b className={boxCls()}><i className={badCls()} /></b>;`,
            EITHER,
        ],
        [
            'a forwarded class beside a factory whose selection is static',
            `${FACTORY} export const A = ({ c }) => <i sz={[{ p: 4 }, c]}><b className={szr(boxSz({ size: 'sm' }))} /></i>;`,
            [FORM, FORWARDING],
        ],
        [
            'a forwarded class beside a factory the file only exports',
            "import { szv } from 'csszyx'; export const boxSz = szv({ variants: { size: { sm: { p: 2 } } } }); export const A = ({ c }) => <i sz={[{ p: 4 }, c]} />;",
            [FORM, FORWARDING],
        ],
    ])('names the cause when the browser lowers objects: %s', async (_label, source, said) => {
        const note = String((await preview(source)).loweringNote);
        expect(note).toContain('16 KB gzipped');
        const texts = [FORM, STRINGS_ONLY, FORWARDING, CONFIG, 'import the wrapper'];
        const allowed = said.includes(STRINGS_ONLY) ? [...said, 'import the wrapper'] : said;
        expect(texts.filter(text => note.includes(text) && !allowed.includes(text))).toEqual([]);
        for (const text of said) expect(note).toContain(text);
    });

    it.each([
        [
            'no part needs the part helper',
            "export const A = ({ on }) => <b sz={[on ? 'p-2' : 'p-4', { m: 1 }]} />;",
        ],
        [
            'the part helper takes only strings',
            'export const A = ({ n }) => <b sz={[`p-${n}`, { m: 1 }]} />;',
        ],
        [
            'szr joins only strings',
            "import { szr } from 'csszyx'; export const A = ({ on }) => <b className={szr('a', on && 'b')} />;",
        ],
        [
            'szr is only named as a type',
            "import type { szr } from 'csszyx'; export type R = typeof szr; export const A = () => <b sz={{ p: 4 }} />;",
        ],
        ['the module does not parse', `${FACTORY}${WRAPPER} export const A = (<b;`],
    ])('adds no lowering note when %s', async (_label, source) => {
        expect(await preview(source)).not.toHaveProperty('loweringNote');
    });

    it('reports the runtime helper a dynamic spacing value falls back to', async () => {
        const data = await preview('export const A = ({ p }) => <div sz={{ p }} />;');
        expect(data.runtimeHelpers).toEqual(['__szSpacingVar']);
    });
});
