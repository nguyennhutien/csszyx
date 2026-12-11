/**
 * A runtime helper import written in a comment or a string is not an import.
 * A JSDoc `@example` that shows `import { _sz } from '@csszyx/runtime'` above a
 * component with a runtime `sz` once made the plugin append the helper into the
 * comment, so the bundle called a name nothing bound.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { maskJsComments } from '../src/js-lexer.js';
import { vitePlugin } from '../src/unplugin.js';

type TransformHook = {
    buildStart?: () => Promise<void>;
    transform(this: { warn(m: string): void }, code: string, id: string): unknown;
};

const DOC_EXAMPLE = [
    '/**',
    ' * @example',
    " * import { _sz } from '@csszyx/runtime';",
    ' * <Card styles={{ p: 4 }} />',
    ' */',
].join('\n');

const roots: string[] = [];

afterEach(() => {
    for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

/**
 * @param source - The module.
 * @returns The code the plugin's transform hook returns for it.
 */
async function transformed(source: string): Promise<string> {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'csszyx-import-outside-'));
    roots.push(root);
    const cwd = vi.spyOn(process, 'cwd').mockReturnValue(root);
    const [pre] = vitePlugin({ build: { cache: false } }) as unknown as TransformHook[];
    cwd.mockRestore();
    await pre.buildStart?.();
    const result = pre.transform.call({ warn() {} }, source, path.join(root, 'src/Card.tsx')) as {
        code: string;
    };
    return result.code;
}

describe('a runtime helper import shown in a JSDoc example', () => {
    it('leaves the example as written and imports the helper in code', async () => {
        const source = `${DOC_EXAMPLE}\nexport function Card({ styles }) {\n    return <div sz={styles} />;\n}\n`;

        const code = await transformed(source);
        const called = /className=\{([\w$]+)\(/.exec(code)?.[1];
        const bound = maskJsComments(code)
            .split('\n')
            .filter(line => line.includes("from '@csszyx/runtime'"))
            .join('\n');

        expect(code).toContain(DOC_EXAMPLE);
        expect(called).toBeDefined();
        expect(bound).toContain(called === '_sz' ? '_sz' : `_sz as ${called}`);
    });
});
