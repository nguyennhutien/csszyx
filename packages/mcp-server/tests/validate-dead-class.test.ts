/**
 * `csszyx_validate` asks the project's Tailwind about the object's classes,
 * as `csszyx check` asks it of a scan: a class the project serves no CSS
 * for is reported on the entry that writes it, at the config's level.
 */
import { afterEach, describe, expect, it } from 'vitest';

import { handleValidateInProject } from '../src/tools/validate';
import { project, removeProjects } from './helpers/project';
import { warmUp } from './helpers/warm-up';

// The first call loads the engine and compiles Tailwind: kept out of a case's time.
warmUp(() => handleValidateInProject({ sz: { p: 4 } }, { cwd: tailwind() }));

afterEach(() => {
    removeProjects();
});

/**
 * @param files - Files beside the stylesheet.
 * @param prefix - The prefix the stylesheet sets, or null.
 * @param theme - CSS after the import.
 * @returns A project whose stylesheet imports Tailwind.
 */
function tailwind(
    files: Record<string, string> = {},
    prefix: string | null = null,
    theme = '',
): string {
    const suffix = prefix ? ` prefix(${prefix})` : '';
    return project({ 'app.css': `@import "tailwindcss"${suffix};\n${theme}`, ...files });
}

/**
 * @param sz - The object.
 * @param cwd - The project.
 * @returns The tool's answer.
 */
async function validate(sz: Record<string, unknown>, cwd: string) {
    return JSON.parse((await handleValidateInProject({ sz }, { cwd })).content[0].text);
}

describe('csszyx_validate dead-class', () => {
    it('reports a class the project serves no CSS for, on its entry', async () => {
        const reply = await validate({ z: 1.5, bg: 'blue-500' }, tailwind());
        expect(reply.valid).toBe(false);
        expect(reply.errors).toEqual([
            expect.objectContaining({
                key: 'z',
                code: 'dead-class',
                message: "`z-1.5` produces no CSS: this project's Tailwind serves no such utility.",
                url: 'https://csszyx.com/e/dead-class',
            }),
        ]);
    });

    it('names the variant chain of the entry that writes it', async () => {
        const reply = await validate({ hover: { p: 'bogus-9' } }, tailwind());
        expect(reply.errors.map((error: { key: string }) => error.key)).toEqual(['hover.p']);
    });

    it('asks under the prefix the project sets', async () => {
        const reply = await validate({ z: 1.5, p: 4 }, tailwind({}, 'tw'));
        expect(reply.errors).toHaveLength(1);
        expect(reply.errors[0].message).toContain('`tw:z-1.5`');
    });

    it('says a negative its Tailwind serves only unsigned as `unsigned-value`', async () => {
        const reply = await validate({ p: -2 }, tailwind());
        expect(reply.errors).toEqual([
            expect.objectContaining({ key: 'p', code: 'unsigned-value' }),
        ]);
    });

    it('reports at the level the config sets, and not a class it allows', async () => {
        const warn = await validate(
            { z: 1.5 },
            tailwind({
                'csszyx.config.mjs':
                    "export default { diagnostics: { rules: { 'dead-class': 'warn' } } };",
            }),
        );
        expect(warn.valid).toBe(true);
        // A warning carries no key, as the engine's warnings do not.
        expect(warn.warnings).toEqual([
            expect.objectContaining({
                code: 'dead-class',
                message: expect.stringContaining('`z-1.5`'),
            }),
        ]);
        expect(warn.warnings[0]).not.toHaveProperty('key');
        const allowed = await validate(
            { z: 1.5 },
            tailwind({
                'csszyx.config.mjs':
                    "export default { diagnostics: { allow: { classes: ['z-1.5'] } } };",
            }),
        );
        expect(allowed.valid).toBe(true);
        expect(allowed.errors).toBeUndefined();
        expect(allowed.warnings).toBeUndefined();
    });

    it('reports one error per entry that writes the dead class', async () => {
        const reply = await validate({ z: 1.5, hover: { z: 1.5 }, md: { z: 1.5 } }, tailwind());
        expect(reply.errors.map((error: { key: string }) => error.key)).toEqual([
            'z',
            'hover.z',
            'md.z',
        ]);
    });

    it('asks nothing of an object JSON cannot write', async () => {
        const sz: Record<string, unknown> = {};
        sz.hover = sz;
        const reply = await validate(sz, tailwind());
        expect(reply.valid).toBe(false);
        expect(reply.transformError).toEqual(expect.any(String));
    });

    it('reports each kind `csszyx check` sorts a class into, on its entry', async () => {
        const reply = await validate(
            { hidden: { p: 4 }, ring: 'inherit', bg: { color: 'direct', op: 30 } },
            tailwind({}, null, '@theme {\n  --color-direct: 17, 119, 224;\n}\n'),
        );
        expect(
            reply.errors.map((error: { key: string; code: string }) => [error.key, error.code]),
        ).toEqual([
            ['hidden.p', 'unserved-variant'],
            ['ring', 'inert-keyword'],
            ['bg', 'broken-opacity'],
        ]);
    });

    it('reports an error and a warning at their own levels', async () => {
        const reply = await validate(
            { z: 1.5, bg: { color: 'direct', op: 30 } },
            tailwind(
                {
                    'csszyx.config.mjs':
                        "export default { diagnostics: { rules: { 'broken-opacity': 'warn' } } };",
                },
                null,
                '@theme {\n  --color-direct: 17, 119, 224;\n}\n',
            ),
        );
        expect(reply.valid).toBe(false);
        expect(reply.errors.map((error: { code: string }) => error.code)).toEqual(['dead-class']);
        expect(reply.warnings.map((warning: { code: string }) => warning.code)).toEqual([
            'broken-opacity',
        ]);
    });

    it("applies the config's overrides for the file it is given", async () => {
        const cwd = tailwind({
            'csszyx.config.mjs':
                "export default { diagnostics: { overrides: [{ files: ['src/legacy/**'], rules: { 'dead-class': 'off' } }] } };",
        });
        const legacy = JSON.parse(
            (await handleValidateInProject({ sz: { z: 1.5 }, file: 'src/legacy/A.tsx' }, { cwd }))
                .content[0].text,
        );
        expect(legacy.valid).toBe(true);
        expect(legacy.errors).toBeUndefined();
        expect((await validate({ z: 1.5 }, cwd)).valid).toBe(false);
    });

    it('reads the allow list under the prefix the project sets', async () => {
        const reply = await validate(
            { z: 1.5 },
            tailwind(
                {
                    'csszyx.config.mjs':
                        "export default { diagnostics: { allow: { classes: ['tw:z-1.5'] } } };",
                },
                'tw',
            ),
        );
        expect(reply.valid).toBe(true);
    });

    it('asks nothing where the stylesheets set different prefixes, and says so', async () => {
        const cwd = project({
            'a.css': '@import "tailwindcss" prefix(tw);\n',
            'b.css': '@import "tailwindcss";\n',
        });
        const reply = await validate({ z: 1.5 }, cwd);
        expect(reply.valid).toBe(true);
        expect(reply.classesUnchecked).toContain('the Tailwind stylesheets set different prefixes');
    });

    it('says why the classes were not asked about where no stylesheet answers', async () => {
        const reply = await validate({ z: 1.5 }, project({}, { tailwind: false }));
        expect(reply.valid).toBe(true);
        expect(reply.classesUnchecked).toBe('this project has no Tailwind stylesheet');
    });
});
