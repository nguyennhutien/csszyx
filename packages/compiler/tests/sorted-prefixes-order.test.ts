import { expect, it } from 'vitest';

import { referenceOrder } from '../../core/tests/helpers/string-order.js';
import { REVERSE_PROPERTY_MAP, SORTED_PREFIXES } from '../src/migrate-tables/reverse-map.js';

it('lists migrate prefixes longest first, then by code unit, whatever the locale', () => {
    // `gen:migrate-tables` writes this list into `migrate_tables.rs`. With a
    // collator as the tie-break the list, and so the generated file, followed
    // the locale of the machine that ran the generator.
    const expected = Object.keys(REVERSE_PROPERTY_MAP).sort(
        (left, right) => right.length - left.length || referenceOrder(left, right),
    );

    expect(SORTED_PREFIXES).toEqual(expected);
});
