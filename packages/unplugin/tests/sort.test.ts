import { describe, expect, it } from 'vitest';

import {
    brokenOrderLaws,
    orderCases,
    referenceOrder,
    shuffled,
} from '../../core/tests/helpers/string-order.js';
import { compareStrings, sortStrings } from '../src/sort.js';

describe('sortStrings', () => {
    it('sorts by UTF-16 code units without dropping equal entries or mutating the input', () => {
        const input = ['b', 'a', 'a'] as const;

        expect(sortStrings(input)).toEqual(['a', 'a', 'b']);
        expect(input).toEqual(['b', 'a', 'a']);
    });
});

describe('compareStrings', () => {
    it('orders by UTF-16 code unit and answers 0 only for the same string', () => {
        expect(brokenOrderLaws(compareStrings)).toEqual([]);
    });

    it('gives sortStrings its order, whatever order the input arrives in', () => {
        const strings = orderCases(200, 7);
        const sorted = [...strings].sort(referenceOrder);

        expect(sortStrings(strings)).toEqual(sorted);
        expect(sortStrings(shuffled(strings, 11))).toEqual(sorted);
        expect([...strings].sort(compareStrings)).toEqual(sorted);
    });

    it('is told apart from an order by code point and from one that never answers 0', () => {
        const byCodePoint = (left: string, right: string) => {
            const a = [...left].map(unit => unit.codePointAt(0) as number);
            const b = [...right].map(unit => unit.codePointAt(0) as number);
            const at = a.findIndex((unit, index) => unit !== b[index]);
            return at === -1 ? a.length - b.length : (a[at] as number) - (b[at] ?? -1);
        };

        expect(brokenOrderLaws(byCodePoint)).not.toEqual([]);
        expect(brokenOrderLaws((left, right) => (left < right ? -1 : 1))).not.toEqual([]);
    });
});
