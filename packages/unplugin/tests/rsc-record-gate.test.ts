/**
 * When the transform hook builds RSC module records at all.
 *
 * The records feed one check: at build end, no Server Component may reach a
 * browser-only runtime helper through its imports. Building them meant a
 * regex import scan of every module - 1.7 s of an 18 000-file build - on
 * projects with no Server Component anywhere. The prescan walk reads every
 * file before the first transform, so a one-shot production build knows by
 * then whether a server module exists; when none does, there is nothing the
 * graph could be walked from and the records are skipped. A watch build and
 * the lanes with no prescan keep building them: a module can turn into a
 * server module after the walk there.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRSCModuleRecord } from '../src/rsc-boundary.js';
import { vitePlugin } from '../src/unplugin.js';

vi.mock('../src/rsc-boundary.js', async importOriginal => {
    const actual = await importOriginal<typeof import('../src/rsc-boundary.js')>();
    return { ...actual, createRSCModuleRecord: vi.fn(actual.createRSCModuleRecord) };
});

type PrePlugin = {
    buildStart?: () => Promise<void>;
    configResolved?: (c: {
        root: string;
        command: string;
        build?: { watch?: unknown };
    }) => Promise<void>;
    transform(this: { warn(m: string): void }, code: string, id: string): unknown;
};

const tempDirs: string[] = [];
const CLIENT_MODULE = 'export const Card = () => <div sz={{ p: 4 }} />;\n';

/**
 * @param files - Relative path to source.
 * @returns A project root holding them.
 */
function project(files: Record<string, string>): string {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'csszyx-rsc-gate-')));
    tempDirs.push(root);
    for (const [file, source] of Object.entries(files)) {
        fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
        fs.writeFileSync(path.join(root, file), source);
    }
    return root;
}

/**
 * Run a one-shot vite build's config hook, then transform one client module.
 *
 * @param root - Project root.
 * @param build - The build section of the resolved config.
 * @param build.watch - Set for a watch build, which keeps building records.
 */
async function buildThenTransform(root: string, build: { watch?: unknown } = {}): Promise<void> {
    const [pre] = vitePlugin({ build: { cache: false } }) as unknown as [PrePlugin];
    await pre.configResolved?.({ root, command: 'build', build });
    pre.transform.call({ warn() {} }, CLIENT_MODULE, path.join(root, 'src/Card.tsx'));
}

afterEach(() => {
    vi.mocked(createRSCModuleRecord).mockClear();
    for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('a one-shot build whose walk saw no server module', () => {
    it('builds no records', async () => {
        const root = project({ 'src/Card.tsx': CLIENT_MODULE, 'src/Other.tsx': CLIENT_MODULE });

        await buildThenTransform(root);

        expect(createRSCModuleRecord).not.toHaveBeenCalled();
    });
});

describe('a one-shot build whose walk saw a server module', () => {
    it('builds records when a file carries `use server`', async () => {
        const root = project({
            'src/Card.tsx': CLIENT_MODULE,
            'src/actions.ts': "'use server';\nexport async function save() {}\n",
        });

        await buildThenTransform(root);

        expect(createRSCModuleRecord).toHaveBeenCalledTimes(1);
    });

    it('builds records when an App Router entry is present', async () => {
        const root = project({
            'src/Card.tsx': CLIENT_MODULE,
            'app/page.tsx': 'export default function Page() { return <div />; }\n',
        });

        await buildThenTransform(root);

        expect(createRSCModuleRecord).toHaveBeenCalledTimes(1);
    });
});

describe('builds where a server module can still appear after the walk', () => {
    it('keeps building records in a watch build', async () => {
        const root = project({ 'src/Card.tsx': CLIENT_MODULE });

        await buildThenTransform(root, { watch: {} });

        expect(createRSCModuleRecord).toHaveBeenCalledTimes(1);
    });

    it('keeps building records when no config hook ran at all', async () => {
        // The rollup and esbuild lanes reach the transform hook with no walk
        // before it, so nothing has answered the question yet. They do read
        // the stylesheets at build start, from the working directory.
        const root = project({});
        const cwd = vi.spyOn(process, 'cwd').mockReturnValue(root);
        const [pre] = vitePlugin({ build: { cache: false } }) as unknown as [PrePlugin];
        cwd.mockRestore();
        await pre.buildStart?.();

        pre.transform.call({ warn() {} }, CLIENT_MODULE, '/repo/src/Card.tsx');

        expect(createRSCModuleRecord).toHaveBeenCalledTimes(1);
    });
});

// The transform reads every source module extension; a module the graph
// leaves out is a path from a Server Component the build-end check never walks.
describe('records for every source module extension', () => {
    it.each(['.mjs', '.mts', '.cjs', '.cts'])('records a %s module', async extension => {
        const root = project({ 'src/Card.tsx': CLIENT_MODULE });
        const [pre] = vitePlugin({ build: { cache: false } }) as unknown as [PrePlugin];
        await pre.configResolved?.({ root, command: 'build', build: { watch: {} } });

        pre.transform.call(
            { warn() {} },
            "export { helper } from './helper.js';\n",
            path.join(root, `src/tokens${extension}`),
        );

        expect(vi.mocked(createRSCModuleRecord).mock.calls.map(call => call[1])).toEqual([
            path.join(root, `src/tokens${extension}`),
        ]);
    });
});
