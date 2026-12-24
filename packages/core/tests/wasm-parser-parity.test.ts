/**
 * Parser-level parity for the WASM build of the native engine.
 *
 * `pkg-parser/` is the same `parser.rs`/`engine.rs` source compiled with the
 * `native-engine` feature to `wasm32-unknown-unknown` — the universal fallback
 * a machine uses when no `@csszyx/core-<platform>` binary is available. The
 * corpus replayed here is the same frozen regression corpus
 * `parse_parity_corpus.rs` runs through the napi binding, so the two artifacts
 * of the one engine cannot drift apart without this file or that one going red.
 *
 * Like `wasm-runtime-parity.test.ts`, this suite requires `pnpm build` to have
 * produced the wasm packages first.
 */
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';
import { decodeEngineSpans, storeEngineSpans } from '../../compiler/src/engine-spans.js';

interface ParseRecord {
    source: string;
    classes: string[];
    rawClassNames: string[];
    issues: unknown[];
}

interface WasmTransformResult {
    code: string;
    classes: string[];
    raw_class_names: string[];
    /** The file's spans text, issues among them, as the native binding returns it. */
    spans: string;
}

interface ParserWasm {
    transform_source(filename: string, source: string): string;
    transform_batch_json(filesJson: string, optionsJson: string): string;
}

const wasmEntry = fileURLToPath(new URL('../pkg-parser/csszyx_core.js', import.meta.url));

const MISSING = 'pkg-parser wasm build is missing — run `pnpm --filter @csszyx/core build`';

function loadParserWasm(): ParserWasm | null {
    if (!existsSync(wasmEntry)) return null;
    return createRequire(import.meta.url)(wasmEntry) as ParserWasm;
}

const corpus: ParseRecord[] = JSON.parse(
    readFileSync(
        fileURLToPath(new URL('./fixtures/parse-parity-corpus.json', import.meta.url)),
        'utf8',
    ),
);

const sortedUnique = (values: readonly string[]): string[] => [...new Set(values)].sort();

/**
 * The cross-module transport is ordered pairs RECURSIVELY — every object at
 * every depth becomes `[[key, value], …]` (see `encodeOrderedValue` in
 * `transform-rust.ts`); a plain JSON object is rejected by the decoder.
 * @param value - Plain config value to re-encode.
 * @returns The ordered-pair transport form; scalars pass through unchanged.
 */
function encodeOrdered(value: unknown): unknown {
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
        return Object.entries(value as Record<string, unknown>).map(([key, entry]) => [
            key,
            encodeOrdered(entry),
        ]);
    }
    return value;
}

describe('wasm parser artifact', () => {
    it('ships transform_source and transform_batch_json', () => {
        const wasm = loadParserWasm();
        expect(wasm, MISSING).not.toBeNull();
        expect(typeof wasm?.transform_source).toBe('function');
        expect(typeof wasm?.transform_batch_json).toBe('function');
    });

    it('replays the parse-parity corpus with the same classes, class names and issues as the engine records', () => {
        const wasm = loadParserWasm();
        expect(wasm, MISSING).not.toBeNull();
        if (!wasm) return;

        const mismatches: string[] = [];
        for (const record of corpus) {
            const result = JSON.parse(
                wasm.transform_source('corpus.tsx', record.source),
            ) as WasmTransformResult;
            const classLists = [
                ['classes', record.classes, result.classes],
                ['rawClassNames', record.rawClassNames, result.raw_class_names],
            ] as const;
            for (const [field, recorded, returned] of classLists) {
                const expected = JSON.stringify(sortedUnique(recorded));
                const got = JSON.stringify(sortedUnique(returned));
                if (got !== expected) {
                    mismatches.push(
                        `${record.source}\n  ${field} expected ${expected}\n  ${field} got      ${got}`,
                    );
                }
            }
            // The same bytes as the native artifact recorded: key order included.
            const { issues } = storeEngineSpans(decodeEngineSpans(record.source, result.spans));
            if (JSON.stringify(issues) !== JSON.stringify(record.issues)) {
                mismatches.push(
                    `${record.source}\n  issues expected ${JSON.stringify(record.issues)}\n  issues got      ${JSON.stringify(issues)}`,
                );
            }
        }
        expect(mismatches, mismatches.join('\n')).toEqual([]);
    });

    it('resolves a cross-module szv registry through transform_batch_json', () => {
        const wasm = loadParserWasm();
        expect(wasm, MISSING).not.toBeNull();
        if (!wasm) return;

        // Mirrors `szv-cross-module.test.ts` "collapses a static selection on
        // an imported factory": registry keys are import SPECIFIERS, and the
        // collapse happens on the szr() path.
        const files = [
            {
                filename: '/p/t.tsx',
                source:
                    "import { szr } from '@csszyx/runtime';\n" +
                    "import { cardSz } from './styles';\n" +
                    "export const cls = szr(cardSz({ pad: 'lg' }));",
            },
        ];
        const options = {
            mangle_vars: false,
            mangle_var_hoist_max_depth: null,
            global_var_aliases: [],
            ast_budget: null,
            cross_module_statics_json: JSON.stringify([
                [
                    './styles',
                    [
                        [
                            'cardSz',
                            encodeOrdered({
                                base: { rounded: 'lg' },
                                variants: {
                                    pad: { sm: { p: 2 }, lg: { p: 8 } },
                                    tone: {
                                        red: { bg: 'red-500' },
                                        blue: { bg: 'blue-500', color: 'white' },
                                    },
                                },
                                defaultVariants: { tone: 'blue' },
                            }),
                        ],
                    ],
                ],
            ]),
            cross_module_sz_objects_json: null,
        };

        const results = JSON.parse(
            wasm.transform_batch_json(JSON.stringify(files), JSON.stringify(options)),
        ) as WasmTransformResult[];

        expect(results).toHaveLength(1);
        expect(results[0].code).toContain('"rounded-lg p-8 bg-blue-500 text-white"');
        expect(results[0].code).not.toContain('__szvPick');
    });
});
