/**
 * The native migrate seen from JavaScript.
 *
 * `packages/core/tests/migrate_source_parity.rs` proves the Rust port writes
 * what the TypeScript writes. This replays the same corpus through the napi
 * binding, so the bridging — options across, batching, results back in the
 * TypeScript's shape — is proven on the built binary too. Batching groups
 * the cases by option set, the way a migrate run sends a whole job at once.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
    isRustMigrateAvailable,
    migrateRustBatch,
    migrateRustClassName,
    migrateRustHtml,
    migrateRustParseClass,
    RustMigrateUnavailableError,
} from '../src/migrate-rust.js';

interface Corpus {
    customMap: Record<string, unknown>;
    sources: { file: string; source: string }[];
    cases: {
        src: number;
        options: { injectTodos?: boolean; keysOnly?: boolean; customMap?: boolean };
        result: Record<string, unknown> & { warnings: string[] };
    }[];
    htmlCases: {
        name: string;
        source: string;
        options: Record<string, unknown>;
        result: Record<string, unknown>;
    }[];
}

const corpus: Corpus = JSON.parse(
    readFileSync(
        fileURLToPath(
            new URL('../../core/tests/fixtures/migrate-source-parity-corpus.json', import.meta.url),
        ),
        'utf8',
    ),
);

/**
 * A parser failure is worded by the parser; only its prefix is shared.
 *
 * @param result - A recorded or produced transform result.
 * @param file - The file the result is for.
 * @returns The result with a parse-error warning reduced to its prefix.
 */
function withoutParserWording(result: Record<string, unknown>, file: string) {
    const warnings = result.warnings as string[];
    const prefix = `Parse error in ${file}: `;
    if (warnings.length === 1 && warnings[0]?.startsWith(prefix)) {
        return { ...result, warnings: [prefix] };
    }
    return result;
}

describe('migrateRustBatch', () => {
    it('answers availability once and keeps answering the same', () => {
        const first = isRustMigrateAvailable();
        expect(isRustMigrateAvailable()).toBe(first);
    });

    it.skipIf(!isRustMigrateAvailable())(
        'writes what the TypeScript transformer writes, one batch per option set',
        () => {
            const groups = new Map<string, Corpus['cases']>();
            for (const entry of corpus.cases) {
                const key = JSON.stringify(entry.options);
                groups.set(key, [...(groups.get(key) ?? []), entry]);
            }
            let changed = 0;
            for (const [key, entries] of groups) {
                const options = JSON.parse(key) as Corpus['cases'][number]['options'];
                const results = migrateRustBatch(
                    entries.map(entry => ({
                        filename: corpus.sources[entry.src]?.file ?? '',
                        source: corpus.sources[entry.src]?.source ?? '',
                    })),
                    {
                        injectTodos: options.injectTodos,
                        keysOnly: options.keysOnly,
                        customMap: options.customMap ? corpus.customMap : undefined,
                    },
                );
                expect(results).toHaveLength(entries.length);
                entries.forEach((entry, index) => {
                    const file = corpus.sources[entry.src]?.file ?? '';
                    if (entry.result.changed) changed++;
                    expect(
                        withoutParserWording(results[index] as Record<string, unknown>, file),
                        file,
                    ).toEqual(withoutParserWording(entry.result, file));
                });
            }
            expect(changed).toBeGreaterThan(100);
        },
    );

    it.skipIf(!isRustMigrateAvailable())('writes what the TypeScript HTML pass writes', () => {
        for (const entry of corpus.htmlCases) {
            expect(migrateRustHtml(entry.source, entry.options), entry.name).toEqual(entry.result);
        }
    });

    it.skipIf(!isRustMigrateAvailable())('refuses a resolution map that is not an object', () => {
        expect(() =>
            migrateRustBatch([{ filename: 'a.tsx', source: '<div className="p-4" />' }], {
                customMap: [1] as unknown as Record<string, unknown>,
            }),
        ).toThrow(/customMapJson/);
    });

    it.skipIf(isRustMigrateAvailable())(
        'names the install problem when the engine is absent',
        () => {
            expect(() => migrateRustBatch([])).toThrow(RustMigrateUnavailableError);
            expect(() => migrateRustHtml('<div class="p-4" />')).toThrow(
                RustMigrateUnavailableError,
            );
            // migrate has no wasm artifact, so the transform's offer of
            // `build.parser: "wasm"` must not reach a migrate user; and the
            // platform package is named once, not twice.
            try {
                migrateRustBatch([]);
            } catch (error) {
                const { message } = error as RustMigrateUnavailableError;
                expect(message).not.toContain('build.parser');
                expect(message).not.toContain('native package:');
            }
        },
    );
});

describe('the class-level entry points', () => {
    // The file entry points cannot answer what ONE class becomes, which is
    // the question the corpus round-trip, the per-key matrix and the sz
    // golden all ask. These cross as JSON so the answer keeps sz value order.
    it.skipIf(!isRustMigrateAvailable())('converts a whole className attribute', () => {
        expect(migrateRustClassName('p-4 not-a-tailwind-class')).toEqual({
            szObject: { p: 4 },
            unrecognized: ['not-a-tailwind-class'],
            keepInClassName: [],
        });
    });

    it.skipIf(!isRustMigrateAvailable())('lets a resolution map answer first', () => {
        expect(migrateRustClassName('btn', { customMap: { btn: { p: 4 } } })).toEqual({
            szObject: { p: 4 },
            unrecognized: [],
            keepInClassName: [],
        });
    });

    it.skipIf(!isRustMigrateAvailable())('reads one class, or says it cannot', () => {
        expect(migrateRustParseClass('p-4')).toEqual({ prop: 'p', value: 4 });
        expect(migrateRustParseClass('not-a-tailwind-class')).toBeNull();
    });

    it.skipIf(!isRustMigrateAvailable())('refuses a resolution map that is not an object', () => {
        expect(() =>
            migrateRustClassName('btn', {
                customMap: [1] as unknown as Record<string, unknown>,
            }),
        ).toThrow(/resolution map/);
    });

    it.skipIf(isRustMigrateAvailable())(
        'names the install problem when the engine is absent',
        () => {
            expect(() => migrateRustClassName('p-4')).toThrow(RustMigrateUnavailableError);
            expect(() => migrateRustParseClass('p-4')).toThrow(RustMigrateUnavailableError);
        },
    );
});

describe('the project answering where a migrate table would', () => {
    const source = 'export const A = () => <div className="-z-auto -inset-1/2 p-4" />;';
    const html = '<div class="-z-auto -inset-1/2 p-4"></div>';

    it('reports what each table decided unasked, and only when it decided something', () => {
        const [asked] = migrateRustBatch([{ filename: 'a.tsx', source }]);
        expect(asked?.stats.tableVerdicts).toEqual([
            { class: '-inset-1/2', served: true },
            { class: '-z-auto', served: false },
        ]);
        const [plain] = migrateRustBatch([
            { filename: 'b.tsx', source: 'export const B = () => <div className="p-4" />;' },
        ]);
        expect(plain?.stats).not.toHaveProperty('tableVerdicts');
        expect(migrateRustHtml(html).stats.tableVerdicts).toHaveLength(2);
    });

    it('says which classes it guessed, and keeps one the project does not serve', () => {
        const own = [
            {
                filename: 'a.tsx',
                source: 'export const A = () => <div className="tab-label p-4" />;',
            },
        ];
        expect(migrateRustBatch(own)[0]?.stats.tableVerdicts).toEqual([
            { class: 'tab-label', served: true, guessed: true },
        ]);
        const served = new Map([['tab-label', false]]);
        expect(migrateRustBatch(own, { served })[0]?.code).toContain('className="tab-label"');
    });

    it('carries the answers across, both ways, and asks nothing it was answered', () => {
        const served = new Map([
            ['-z-auto', true],
            ['-inset-1/2', false],
        ]);
        const [answered] = migrateRustBatch([{ filename: 'a.tsx', source }], { served });
        expect(answered?.code).toContain("z: '-auto'");
        expect(answered?.code).toContain('className="-inset-1/2"');
        expect(answered?.stats).not.toHaveProperty('tableVerdicts');

        const markup = migrateRustHtml(html, { served });
        expect(markup.code).toContain("z: '-auto'");
        expect(markup.code).toContain('class="-inset-1/2"');
    });
});
