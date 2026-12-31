/**
 * `csszyx check` reads an imported sz object the way the build does.
 *
 * The build hands each file the static sz objects its imports resolve to, so
 * `sz={card}` with `card` exported from another module is lowered and its
 * values are checked. `check` lowered every file with no such registry: it
 * reported `fallback-missing-css` ("could not be read at build time") for an
 * object the build reads, and never checked the values inside it.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { check } from '../src/commands/check.js';

const dirs: string[] = [];

function projectWith(files: Record<string, string>): string {
    const dir = mkdtempSync(join(tmpdir(), 'csszyx-cli-check-xmod-'));
    dirs.push(dir);
    for (const [rel, content] of Object.entries(files)) {
        const full = join(dir, rel);
        mkdirSync(join(full, '..'), { recursive: true });
        writeFileSync(full, content);
    }
    return dir;
}

afterEach(() => {
    for (const dir of dirs.splice(0)) {
        rmSync(dir, { recursive: true, force: true });
    }
    process.exitCode = undefined;
    vi.restoreAllMocks();
});

/**
 * The `kind key` of each sz finding a project reports, by file.
 *
 * @param cwd - Project root.
 * @param narrowed - What the run is narrowed to, when it is.
 * @param narrowed.files - The only files to read.
 * @param narrowed.dir - The only folder to read.
 * @returns One `file kind key` line per finding.
 */
async function szFindings(
    cwd: string,
    narrowed?: { files?: string[]; dir?: string },
): Promise<string[]> {
    const log = vi
        .spyOn(console, 'log')
        .mockReset()
        .mockImplementation(() => {});
    await check({ cwd, json: true, ...narrowed });
    const { findings } = JSON.parse(log.mock.calls.flat().join('\n'));
    return findings
        .filter((finding: { rule: string }) => finding.rule === 'sz-diagnostic')
        .map(
            (finding: { file: string; kind: string; args?: { key?: string } }) =>
                `${finding.file} ${finding.kind} ${String(finding.args?.key)}`,
        );
}

const TOKENS = 'export const card = { p: 1.4, truncate: 2 };\n';
const USES_CARD = 'export const A = () => <div sz={card} />;';

describe('csszyx check with imported sz objects', () => {
    it('checks the values of an object imported by a relative path', async () => {
        const cwd = projectWith({
            'src/tokens.ts': TOKENS,
            'src/A.tsx': `import { card } from './tokens';\n${USES_CARD}`,
        });
        expect(await szFindings(cwd)).toEqual([
            'src/A.tsx off-scale-value p',
            'src/A.tsx closed-enum-value truncate',
        ]);
    });

    it('follows a tsconfig path alias and a barrel', async () => {
        const cwd = projectWith({
            'tsconfig.json': JSON.stringify({
                compilerOptions: { baseUrl: '.', paths: { '@/*': ['src/*'] } },
            }),
            'src/styles/tokens.ts': TOKENS,
            'src/styles/index.ts': "export { card } from './tokens';\n",
            'src/A.tsx': `import { card } from '@/styles';\n${USES_CARD}`,
        });
        expect(await szFindings(cwd)).toEqual([
            'src/A.tsx off-scale-value p',
            'src/A.tsx closed-enum-value truncate',
        ]);
    });

    it('still reports an import the build cannot read', async () => {
        const cwd = projectWith({
            'src/tokens.ts': 'export const card = makeCard();\n',
            'src/A.tsx': `import { card } from './tokens';\n${USES_CARD}`,
        });
        expect(await szFindings(cwd)).toEqual(['src/A.tsx fallback-missing-css undefined']);
    });
});

/**
 * Every line `check` writes about the run, which `--json` sends to stderr.
 *
 * @param cwd - Project root.
 * @returns The stderr text and the `file kind key` findings.
 */
async function runNotes(cwd: string): Promise<{ notes: string; findings: string[] }> {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const findings = await szFindings(cwd);
    return { notes: errors.mock.calls.flat().map(String).join('\n'), findings };
}

describe('an import `check` could not follow', () => {
    it('names a specifier no tsconfig alias matches, which a bundler alias may map', async () => {
        const cwd = projectWith({
            'src/ui/tokens.ts': TOKENS,
            'src/A.tsx': `import { card } from '~ui/tokens';\n${USES_CARD}`,
        });
        const { notes, findings } = await runNotes(cwd);
        expect(findings).toEqual(['src/A.tsx fallback-missing-css undefined']);
        expect(notes).toContain('`~ui/tokens`');
        expect(notes).toContain('src/A.tsx');
        expect(notes).toContain('tsconfig `paths`');
    });

    it('names only the import the unread object came from', async () => {
        const cwd = projectWith({
            'src/tokens.ts': 'export const card = makeCard();\n',
            'src/A.tsx': `export { first } from '~ui/first';\nimport { readFileSync } from 'fs';\nimport { env } from '#app/env';\nimport { icon } from 'virtual:icons';\nimport { other } from '~ui/other';\nimport { card } from './tokens';\nexport { card as again } from '~ui/again';\n${USES_CARD}`,
        });
        const { notes, findings } = await runNotes(cwd);
        expect(findings).toEqual(['src/A.tsx fallback-missing-css undefined']);
        for (const specifier of [
            'fs',
            '#app/env',
            'virtual:icons',
            '~ui/other',
            '~ui/first',
            '~ui/again',
        ]) {
            expect(notes).not.toContain(`\`${specifier}\``);
        }
    });

    it('reads a clause whose binding names contain `import`', async () => {
        const cwd = projectWith({
            'src/A.tsx': `import { card, importantCard } from '~ui/tokens';\n${USES_CARD}`,
        });
        const { notes } = await runNotes(cwd);
        expect(notes).toContain('`~ui/tokens`');
    });

    it('does not give a later re-export the clause of an import, in a file without semicolons', async () => {
        const cwd = projectWith({
            'src/A.tsx': `import { card } from '~ui/tokens'\nexport { other } from '~ui/other'\n${USES_CARD}`,
        });
        const { notes } = await runNotes(cwd);
        expect(notes).toContain('`~ui/tokens`');
        expect(notes).not.toContain('`~ui/other`');
    });

    it('finds no clause for a `from` with only a name before it that starts with `import`', async () => {
        const cwd = projectWith({
            'src/A.tsx': `importsReady()\nexport { other } from '~ui/other'\nimport { card } from '~ui/tokens'\n${USES_CARD}`,
        });
        const { notes } = await runNotes(cwd);
        expect(notes).toContain('`~ui/tokens`');
        expect(notes).not.toContain('`~ui/other`');
    });

    it('leaves a builtin, a subpath import and a scheme out even when the binding comes from one', async () => {
        const cwd = projectWith({
            'src/A.tsx': `import { card } from '#app/tokens';\n${USES_CARD}`,
        });
        const { notes } = await runNotes(cwd);
        expect(notes).not.toContain('#app/tokens');
    });

    it('says nothing about a package import', async () => {
        const cwd = projectWith({
            'node_modules/@acme/ui/package.json': '{"name":"@acme/ui"}',
            'src/A.tsx': `import { join } from 'node:path';\nimport { card } from '@acme/ui/tokens';\n${USES_CARD}`,
        });
        const { notes, findings } = await runNotes(cwd);
        expect(findings).toEqual(['src/A.tsx fallback-missing-css undefined']);
        expect(notes).not.toContain('@acme/ui');
        expect(notes).not.toContain('node:path');
    });

    it('says nothing when the file reports no import it could not read', async () => {
        const cwd = projectWith({
            'src/A.tsx':
                "import { helper } from '~ui/helpers';\nexport const A = () => <div sz={{ p: 4 }} onClick={helper} />;",
        });
        const { notes } = await runNotes(cwd);
        expect(notes).not.toContain('~ui/helpers');
    });

    it('says nothing for a value an `szr` call could not read, which is not an `sz` import', async () => {
        const cwd = projectWith({
            'src/A.tsx':
                "import { szr } from 'csszyx';\nimport { make } from '~ui/config';\nconst cfg = make();\nexport const a = szr(cfg);\n",
        });
        const { notes, findings } = await runNotes(cwd);
        expect(findings).toEqual(['src/A.tsx fallback-missing-css undefined']);
        expect(notes).not.toContain('~ui/config');
    });
});

describe('the positions and names the engine reads an import in', () => {
    it('checks an imported object spread into a literal and placed in an array', async () => {
        const cwd = projectWith({
            'src/tokens.ts': TOKENS,
            'src/A.tsx':
                "import { card } from './tokens';\nexport const A = () => <div sz={{ ...card, m: 2 }} />;\nexport const B = () => <div sz={[card, { m: 2 }]} />;",
        });
        expect(await szFindings(cwd)).toEqual([
            'src/A.tsx off-scale-value p',
            'src/A.tsx closed-enum-value truncate',
            'src/A.tsx off-scale-value p',
            'src/A.tsx closed-enum-value truncate',
        ]);
    });

    it('reads a parameter of the same name as the parameter, not as the import', async () => {
        const cwd = projectWith({
            'src/tokens.ts': TOKENS,
            'src/A.tsx':
                "import { card } from './tokens';\nexport const A = () => <div sz={card} />;\nexport const B = ({ card }) => <div sz={card} />;",
        });
        // A's read is the import and is checked once; B's is the prop, so the
        // import's values are not reported for it and nothing calls it an
        // import that could not be read, only a prop this file does not give.
        expect(await szFindings(cwd)).toEqual([
            'src/A.tsx fallback-nudge undefined',
            'src/A.tsx off-scale-value p',
            'src/A.tsx closed-enum-value truncate',
        ]);
    });

    it('checks the config of an imported szv factory', async () => {
        const cwd = projectWith({
            'src/variants.ts':
                "import { szv } from '@csszyx/runtime';\nexport const button = szv({ base: { p: 1.4 }, variants: { size: { sm: { truncate: 2 } } } });\n",
            'src/A.tsx':
                "import { button } from './variants';\nexport const A = () => <div sz={button({ size: 'sm' })} />;",
        });
        const findings = await szFindings(cwd);
        expect(findings).toContain('src/variants.ts off-scale-value p');
        expect(findings).toContain('src/variants.ts closed-enum-value truncate');
        expect(findings.filter(line => line.includes('fallback'))).toEqual([]);
    });
});

describe('importedStaticSz in csszyx.config on `check`', () => {
    it('reads an imported object as the runtime does when the config turns it off', async () => {
        const cwd = projectWith({
            'package.json': '{"type":"module"}',
            'csszyx.config.js': 'export default { importedStaticSz: false };\n',
            'src/tokens.ts': TOKENS,
            'src/A.tsx': `import { card } from './tokens';\n${USES_CARD}`,
        });
        expect(await szFindings(cwd)).toEqual(['src/A.tsx fallback-missing-css undefined']);
    });
});

describe('an szv factory declared in a file the run does not read', () => {
    const USES =
        "import { szr } from 'csszyx';\nimport { t } from 'PROVIDER';\nexport const a = (x) => szr(t({ pad: x }));\n";
    const TABLE =
        "import { szv } from 'csszyx';\nexport const t = szv({ variants: { pad: { lg: { p: 5 } } } });\n";
    const TWICE =
        "import { szv } from 'csszyx';\nexport const t = szv({ base: { p: 3 }, variants: { pad: { lg: { p: 5 } } } });\n";

    it.each([
        ['compiles to a table', TABLE],
        ['sets one property twice', TWICE],
    ])('is missing CSS outside the project, when its config %s', async (_shape, provider) => {
        // The build reads no file outside the project, so nothing collects `p-5`.
        const root = projectWith({
            'ui/card.ts': provider,
            'app/src/A.tsx': USES.replace('PROVIDER', '../../ui/card'),
        });
        expect(await szFindings(join(root, 'app'))).toEqual([
            'src/A.tsx fallback-missing-css undefined',
        ]);
    });

    it('is read by the build when only this run leaves its file out', async () => {
        const cwd = projectWith({
            'src/card.ts': TWICE,
            'src/A.tsx': USES.replace('PROVIDER', './card'),
            'src/pages/B.tsx': USES.replace('PROVIDER', '../card'),
        });
        expect(await szFindings(cwd)).toEqual([]);
        expect(await szFindings(cwd, { files: ['src/A.tsx'] })).toEqual([]);
        expect(await szFindings(cwd, { dir: 'src/pages' })).toEqual([]);
    });
});
