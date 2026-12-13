import { describe, expect, it } from 'vitest';
import { namedSpecifiers } from '../src/runtime-import-scan.js';

describe('namedSpecifiers', () => {
    it.each([
        ['_sz', [{ imported: '_sz', local: '_sz', typeOnly: false }]],
        ['_sz as cx', [{ imported: '_sz', local: 'cx', typeOnly: false }]],
        ['type SzInput', [{ imported: 'SzInput', local: 'SzInput', typeOnly: true }]],
        ['type\n_sz as cx', [{ imported: '_sz', local: 'cx', typeOnly: true }]],
        ['type', [{ imported: 'type', local: 'type', typeOnly: false }]],
        ['type as kind', [{ imported: 'type', local: 'kind', typeOnly: false }]],
        [
            'a,\n b as c,',
            [
                { imported: 'a', local: 'a', typeOnly: false },
                { imported: 'b', local: 'c', typeOnly: false },
            ],
        ],
    ])('reads %j', (body, expected) => {
        expect(namedSpecifiers(body)).toEqual(expected);
    });
});
