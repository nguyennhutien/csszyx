/**
 * Branch-level edge cases for the RSC boundary detector: directive-prologue
 * lexing (BOM, escaped/unterminated strings, unterminated comments), the
 * App-Router entry filename guard, runtime imports in malformed input,
 * graph-walk cycle/diamond/dangling-edge handling, and record deletion across
 * path spellings. These reach the defensive branches the happy-path suite skips.
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

// Keep real filesystem behavior while allowing one permission error at the IO boundary.
vi.mock('node:fs', async importOriginal => ({
    ...(await importOriginal<typeof import('node:fs')>()),
}));

import {
    assertNoRSCGraphViolation,
    createRSCModuleRecord,
    deleteRSCModuleRecord,
    findRSCBoundaryViolation,
    findRSCGraphViolation,
    hasUseClientDirective,
    hasUseServerDirective,
    isRSCServerModule,
    type RSCModuleRecord,
} from '../src/rsc-boundary.js';

const tempDirs: string[] = [];
afterEach(() => {
    vi.restoreAllMocks();
    for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function tempDir(prefix = 'csszyx-rsc-edge-'): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
}

describe('directive prologue lexing', () => {
    it('handles an empty module and a semicolon-free directive after an unrelated directive', () => {
        expect(hasUseServerDirective('')).toBe(false);
        expect(hasUseClientDirective('')).toBe(false);
        expect(hasUseClientDirective("'use strict';\n'use client' \t\n")).toBe(true);
    });
    it('detects a use client directive behind a UTF-8 BOM', () => {
        expect(hasUseClientDirective('﻿"use client";\nexport const X = 1;')).toBe(true);
    });

    it('detects a directive after a comment containing astral text', () => {
        expect(hasUseClientDirective('// deploy 🚀\n"use client";')).toBe(true);
    });

    it('keeps reading directives after an escaped-string prologue literal', () => {
        // The first literal contains a backslash escape; the lexer must consume
        // the escape and still find the real directive that follows.
        const code = '"a\\"b";\n"use server";\nexport const X = 1;';
        expect(hasUseServerDirective(code)).toBe(true);
    });

    it('returns false for an unterminated prologue string', () => {
        expect(hasUseServerDirective('"use server')).toBe(false);
    });

    it('returns false for an unterminated line comment before any directive', () => {
        expect(hasUseClientDirective('// no newline and no directive')).toBe(false);
    });

    it('returns false for an unterminated block comment before any directive', () => {
        expect(hasUseClientDirective('/* never closed use client')).toBe(false);
    });
});

describe('Next App Router entry detection', () => {
    it('does not treat an extensionless app file as a server module', () => {
        // basename has no dot → not a recognised route entry.
        expect(isRSCServerModule('export const x = 1;', '/repo/app/page')).toBe(false);
    });

    it('does not treat a non-route app filename as a server module', () => {
        expect(isRSCServerModule('export const x = 1;', '/repo/app/helper.ts')).toBe(false);
    });

    it('treats app/page.tsx as a server module by default', () => {
        expect(isRSCServerModule('export const x = 1;', '/repo/app/page.tsx')).toBe(true);
    });
});

describe('runtime imports of malformed inputs', () => {
    it.each([
        "import 'unterminated",
        'import { x }',
        "import from './dependency';",
        "import { _sz } from '@csszyx/runtime",
        "import * as bad-name from '@csszyx/runtime';",
        "import bad-name from '@csszyx/runtime';",
        "// import { _sz } from '@csszyx/runtime';",
    ])('does not manufacture an import from incomplete or commented text: %s', statement => {
        const record = createRSCModuleRecord(
            `'use server';\n${statement}`,
            '/repo/rsc-scan-edge.ts',
        );
        expect(record.imports).toEqual([]);
        expect(record.runtimeImports).toEqual([]);
    });
    it('ignores a side-effect import of a non-whole-forbidden runtime module', () => {
        // `import 'csszyx'` is a runtime source but not a whole-module-forbidden
        // client entry, so the side-effect form contributes no symbols.
        const code = "'use server';\nimport 'csszyx';\nexport const x = 1;";
        expect(findRSCBoundaryViolation(code, '/repo/app/x.ts')).toBeNull();
    });

    it.each([
        {
            label: 'import text inside an identifier',
            code: "'use server';\nconst reimportx = 1;\nimport { _sz } from '@csszyx/runtime';",
            symbol: '_sz',
        },

        {
            // The parser stops on `import foo;`, and which names a statement
            // reads from a helper entry is read from the parse alone.
            label: 'a helper import after a malformed import',
            code: "'use server';\nimport foo;\nimport { _szMerge } from '@csszyx/runtime';",
            symbol: undefined,
        },
        {
            label: 'a client-only entry after a malformed import',
            code: "'use server';\nimport foo;\nimport { dynamic } from '@csszyx/dynamic';",
            symbol: '@csszyx/dynamic',
        },
        {
            label: 'an unquoted import specifier',
            code: 'import x from bareword;\n',
            symbol: undefined,
            emptyImports: true,
        },
        {
            label: 'escaped and unterminated import quotes',
            code: "import { a } from 'weird\\name';\nimport y from 'trailing\\",
            symbol: undefined,
        },
    ])('handles $label', ({ code, symbol, emptyImports }) => {
        const record = createRSCModuleRecord(code, '/repo/app/x.ts');
        const violation = findRSCBoundaryViolation(code, '/repo/app/x.ts');
        expect(violation?.symbol).toBe(symbol);
        expect(record.runtimeImports).toEqual(symbol ? [expect.anything()] : []);
        if (emptyImports) expect(record.imports).toEqual([]);
    });

    it('flags a helper whose name contains a digit', () => {
        const code = "'use server';\nimport { _sz2 } from '@csszyx/runtime';";
        const violation = findRSCBoundaryViolation(code, '/repo/app/x.ts');
        expect(violation?.symbol).toBe('_sz2');
    });

    it('returns null for an import specifier broken across a newline', () => {
        // The quoted specifier is never closed on its line, so no statement
        // loads a module there.
        const record = createRSCModuleRecord(
            'import y from "unterminated\nfrom \'./a\'";\n',
            '/repo/app/x.ts',
        );
        expect(record.runtimeImports).toEqual([]);
    });

    it('flags a type-prefixed named specifier is skipped but real ones counted', () => {
        // `type _sz2` inside the clause is a type-only member and must be
        // ignored, while a plain forbidden member in the same clause counts.
        const code = "'use server';\nimport { type _sz2, _sz } from '@csszyx/runtime';";
        const violation = findRSCBoundaryViolation(code, '/repo/app/x.ts');
        expect(violation?.symbol).toBe('_sz');
    });

    it('does not read an import clause that continues an identifier ending in a digit', () => {
        // Identifiers may contain digits, so a digit before the keyword means
        // the text continues a name rather than starting a statement. The row
        // above only covers the LETTER half of that test; without the digit
        // half, source that embeds example code — a template literal, a
        // generated fixture — reads as a real import and fails a build that
        // contains no violation at all.
        const code = "'use server';\nconst a0import { szr } from '@csszyx/runtime/core';\n";
        expect(findRSCBoundaryViolation(code, '/repo/app/x.ts')).toBeNull();
    });
});

describe('RSC graph walk', () => {
    function serverRecord(id: string, overrides: Partial<RSCModuleRecord> = {}): RSCModuleRecord {
        return {
            id,
            isServer: true,
            isClient: false,
            imports: [],
            runtimeImports: [],
            ...overrides,
        };
    }

    it('returns null for a diamond graph with no forbidden helpers', () => {
        // A imports B and C; both import D. Walking A must skip D the second
        // time (already seen) and find no violation.
        const records = new Map<string, RSCModuleRecord>([
            ['/A', serverRecord('/A', { imports: ['/B', '/C'] })],
            ['/B', serverRecord('/B', { isServer: false, imports: ['/D'] })],
            ['/C', serverRecord('/C', { isServer: false, imports: ['/D'] })],
            ['/D', serverRecord('/D', { isServer: false })],
        ]);
        expect(findRSCGraphViolation(records)).toBeNull();
    });

    it('skips import edges that point at modules absent from the graph', () => {
        const records = new Map<string, RSCModuleRecord>([
            ['/A', serverRecord('/A', { imports: ['/missing-node'] })],
        ]);
        expect(findRSCGraphViolation(records)).toBeNull();
    });

    it('ignores non-server roots while scanning the graph', () => {
        const records = new Map<string, RSCModuleRecord>([
            [
                '/client',
                serverRecord('/client', {
                    isServer: false,
                    isClient: true,
                    runtimeImports: [{ source: '@csszyx/runtime', symbols: ['_sz'] }],
                }),
            ],
        ]);
        expect(findRSCGraphViolation(records)).toBeNull();
    });

    it('reports a forbidden helper reachable through a server import chain', () => {
        const records = new Map<string, RSCModuleRecord>([
            ['/A', serverRecord('/A', { imports: ['/B'] })],
            [
                '/B',
                serverRecord('/B', {
                    isServer: false,
                    runtimeImports: [{ source: '@csszyx/runtime', symbols: ['_szMerge'] }],
                }),
            ],
        ]);
        const violation = findRSCGraphViolation(records);
        expect(violation?.symbol).toBe('_szMerge');
        expect(violation?.importChain).toEqual(['/A', '/B', '@csszyx/runtime']);
    });
});

describe('module record deletion across path spellings', () => {
    it('deletes a record stored under a relative (raw) spelling', () => {
        const records = new Map<string, RSCModuleRecord>();
        const raw = 'src/App.tsx';
        records.set(raw, {
            id: raw,
            isServer: false,
            isClient: false,
            imports: [],
            runtimeImports: [],
        });
        // The watcher reports the raw spelling with a query suffix; the deleter
        // tries the normalized, resolved, and clean spellings.
        expect(deleteRSCModuleRecord(records, `${raw}?v=1`)).toBe(true);
        expect(records.size).toBe(0);
    });

    it('deletes a record stored under the realpath when a symlinked id is reported', () => {
        const real = tempDir();
        fs.writeFileSync(path.join(real, 'mod.tsx'), 'export const x = 1;');
        const linkParent = tempDir();
        const link = path.join(linkParent, 'linked');
        fs.symlinkSync(real, link);

        const linkedId = path.join(link, 'mod.tsx');
        const realId = fs.realpathSync(path.join(real, 'mod.tsx')).replace(/\\/g, '/');
        const records = new Map<string, RSCModuleRecord>();
        records.set(realId, {
            id: realId,
            isServer: false,
            isClient: false,
            imports: [],
            runtimeImports: [],
        });
        // The normalized (realpath) spelling differs from resolve(linkedId), so
        // the deleter must fall through to the resolved-key delete branch.
        expect(deleteRSCModuleRecord(records, linkedId)).toBe(true);
        expect(records.size).toBe(0);
    });

    it('returns false when no spelling matches an existing record', () => {
        const records = new Map<string, RSCModuleRecord>();
        expect(deleteRSCModuleRecord(records, '/repo/app/never.tsx')).toBe(false);
    });

    it('deletes via the normalized spelling even when the raw spelling is absent', () => {
        // The record is keyed by the resolved absolute path; the watcher reports
        // a relative id with a query, so the normalized delete succeeds and the
        // later raw-spelling delete is a no-op that must not flip the result.
        const abs = path.resolve('rel-only.tsx').replace(/\\/g, '/');
        const records = new Map<string, RSCModuleRecord>();
        records.set(abs, {
            id: abs,
            isServer: false,
            isClient: false,
            imports: [],
            runtimeImports: [],
        });
        expect(deleteRSCModuleRecord(records, 'rel-only.tsx?v=2')).toBe(true);
        expect(records.size).toBe(0);
    });
});

describe('local import resolution against a real tree', () => {
    it('resolves a directory-style import to its index file and skips directories', () => {
        const root = tempDir();
        fs.mkdirSync(path.join(root, 'lib'), { recursive: true });
        fs.writeFileSync(path.join(root, 'lib/index.ts'), 'export const y = 1;');
        const importer = path.join(root, 'app/page.tsx');
        fs.mkdirSync(path.join(root, 'app'), { recursive: true });
        fs.writeFileSync(importer, "import { y } from '../lib';\n");

        const record = createRSCModuleRecord("import { y } from '../lib';\n", importer);
        const resolved = fs.realpathSync(path.join(root, 'lib/index.ts')).replace(/\\/g, '/');
        expect(record.imports).toContain(resolved);
    });

    it('resolves an absolute local import specifier', () => {
        const root = tempDir();
        fs.writeFileSync(path.join(root, 'shared.ts'), 'export const z = 1;');
        const abs = path.join(root, 'shared').replace(/\\/g, '/');
        const importer = path.join(root, 'app', 'page.tsx');
        fs.mkdirSync(path.join(root, 'app'), { recursive: true });

        const record = createRSCModuleRecord(`import { z } from '${abs}';\n`, importer);
        const resolved = fs.realpathSync(path.join(root, 'shared.ts')).replace(/\\/g, '/');
        expect(record.imports).toContain(resolved);
    });
});

describe('local import cache failures', () => {
    it('keeps unrelated positive entries when deleting another module', () => {
        const dir = tempDir();
        const provider = path.join(dir, 'kept.ts');
        fs.writeFileSync(provider, 'export const kept = 1;');
        const importer = path.join(dir, 'server.ts');
        const code = "import './kept';";
        const expected = createRSCModuleRecord(code, importer).imports;
        expect(expected).toEqual([fs.realpathSync(provider)]);
        expect(deleteRSCModuleRecord(new Map(), path.join(dir, 'other.ts'))).toBe(false);
        expect(createRSCModuleRecord(code, importer).imports).toEqual(expected);
    });

    it('ignores unrelated dynamic modules and reports a forbidden graph edge', () => {
        expect(() => assertNoRSCGraphViolation(new Map())).not.toThrow();
        expect(
            findRSCBoundaryViolation("'use server'; import('other-package');", '/repo/server.ts'),
        ).toBeNull();
        const root = createRSCModuleRecord(
            "'use server'; import { _sz } from '@csszyx/runtime';",
            '/repo/rsc-root.ts',
        );
        expect(() => assertNoRSCGraphViolation(new Map([[root.id, root]]))).toThrow(
            expect.objectContaining({ code: 'rsc-boundary-violation' }),
        );
    });
    it('forgets a cached provider removed without a watcher notification', () => {
        const dir = tempDir();
        const importer = path.join(dir, 'server.ts');
        const provider = path.join(dir, 'dependency.ts');
        fs.writeFileSync(provider, 'export const x = 1;');
        const code = "import { x } from './dependency';";
        expect(createRSCModuleRecord(code, importer).imports).toEqual([fs.realpathSync(provider)]);
        fs.unlinkSync(provider);
        expect(createRSCModuleRecord(code, importer).imports).toEqual([]);
    });

    it('propagates a provider permission failure instead of treating it as absent', () => {
        const dir = tempDir();
        const provider = path.join(dir, 'dependency');
        const stat = fs.statSync;
        const denied = Object.assign(new Error('permission denied'), { code: 'EACCES' });
        vi.spyOn(fs, 'statSync').mockImplementation((...args: Parameters<typeof fs.statSync>) => {
            if (args[0] === provider) throw denied;
            return stat(...args);
        });
        expect(() =>
            createRSCModuleRecord("import './dependency';", path.join(dir, 'server.ts')),
        ).toThrow(denied);
    });
});
