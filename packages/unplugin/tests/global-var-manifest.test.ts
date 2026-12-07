import { describe, expect, it } from 'vitest';

import { normalizeGlobalVarAliasesForCache } from '../src/transform-cache.js';
import {
    createGlobalVarMapAssetSource,
    extractGlobalVarAliasesForManifest,
} from '../src/unplugin.js';

describe('extractGlobalVarAliasesForManifest', () => {
    it('keeps only active global aliases in stable original-name order', () => {
        expect(
            extractGlobalVarAliasesForManifest({
                '--z-token': '---gx',
                '--_sz-p': '--sz',
                '--brand-primary': '---gz',
                '--card-gap': ['--cz', '---gy'],
                '--component-local': ['--cz', '--sz'],
            }),
        ).toEqual({
            '--brand-primary': '---gz',
            '--card-gap': '---gy',
            '--z-token': '---gx',
        });
    });

    it('filters global aliases with a custom active prefix', () => {
        expect(
            extractGlobalVarAliasesForManifest(
                {
                    '--brand-primary': '--gxz',
                    '--default-prefix': '---gz',
                    '--component-local': ['--cz', '--sz'],
                },
                '--gx',
            ),
        ).toEqual({
            '--brand-primary': '--gxz',
        });
    });

    it('returns an empty map when no global aliases are present', () => {
        expect(
            extractGlobalVarAliasesForManifest({
                '--_sz-p': '--sz',
                '--component-local': ['--cz', '--sz'],
            }),
        ).toEqual({});
    });

    it('serializes the standalone global var map asset only when aliases exist', () => {
        expect(
            createGlobalVarMapAssetSource({
                '--brand-primary': '---gz',
                '--_sz-p': '--sz',
            }),
        ).toBe('{"format":1,"aliases":{"--brand-primary":"---gz"}}');
        expect(createGlobalVarMapAssetSource({ '--_sz-p': '--sz' })).toBeNull();
    });

    it('includes aliases from the validated CSS plan even without TSX metadata', () => {
        const validation = {
            plan: {
                entries: [
                    { original: '--brand-primary', alias: '---gz', scopes: ['rule::root'] },
                    { original: '--other', alias: '--another-prefix', scopes: ['rule::root'] },
                ],
            },
        } as never;

        expect(extractGlobalVarAliasesForManifest({}, '---g', validation)).toEqual({
            '--brand-primary': '---gz',
        });
        expect(createGlobalVarMapAssetSource({}, '---g', validation)).toBe(
            '{"format":1,"aliases":{"--brand-primary":"---gz"}}',
        );
    });

    it('keeps merged metadata and validated CSS aliases sorted by original name', () => {
        const validation = {
            plan: {
                entries: [{ original: '--brand-primary', alias: '---gz', scopes: ['rule::root'] }],
            },
        } as never;

        expect(createGlobalVarMapAssetSource({ '--z-token': '---gy' }, '---g', validation)).toBe(
            '{"format":1,"aliases":{"--brand-primary":"---gz","--z-token":"---gy"}}',
        );
    });

    it('writes the alias map in code-unit order of the original names', () => {
        // A collator puts `--accent` before `--Brand`.
        const map = { '--accent': '---gy', '--Brand': '---gz', '--a_b': '---gx' };

        expect(Object.keys(extractGlobalVarAliasesForManifest(map))).toEqual([
            '--Brand',
            '--a_b',
            '--accent',
        ]);
        expect(createGlobalVarMapAssetSource(map)).toBe(
            '{"format":1,"aliases":{"--Brand":"---gz","--a_b":"---gx","--accent":"---gy"}}',
        );
    });

    it('normalizes compiler aliases for transform cache identity', () => {
        expect(
            normalizeGlobalVarAliasesForCache({
                '--z-token': '--g2',
                nope: '--bad',
                '--bad': 'g3',
                '--brand-primary': '--g0',
            }),
        ).toEqual([
            ['--brand-primary', '--g0'],
            ['--z-token', '--g2'],
        ]);
        expect(
            normalizeGlobalVarAliasesForCache(
                new Map([
                    ['--z-token', '--g2'],
                    ['--brand-primary', '--g0'],
                ]),
            ),
        ).toEqual([
            ['--brand-primary', '--g0'],
            ['--z-token', '--g2'],
        ]);
    });
});
