// The multi-version gate decides which differences between Tailwind versions
// fail CI, so those decisions are pinned here on hand-made answers, without a
// Tailwind install or the network.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';

import {
    bracketDifferences,
    compareVersions,
    compareWithBaseline,
    cssDifferences,
    deadBeyondPin,
    readBaseline,
    regressions,
    renderBaseline,
    selfBracketed,
    servedCases,
    spellingFindings,
    TAILWIND_VERSIONS,
    tableFindings,
    UNDERSCORE_CASES,
    underscoreDifferences,
    verifyIntegrity,
} from './check-tailwind-versions.mjs';

test('lists each version once, in order, each with the integrity it is pinned to', () => {
    const versions = TAILWIND_VERSIONS.map(([version]) => version);

    assert.deepEqual(versions, [...new Set(versions)].sort(compareVersions));
    assert.ok(versions.every(version => /^4\.\d+\.\d+$/.test(version)));
    assert.ok(TAILWIND_VERSIONS.every(([, integrity]) => /^sha512-[\w+/]+=*$/.test(integrity)));
    assert.equal(compareVersions('4.0.17', '4.1.0') < 0, true);
    assert.equal(compareVersions('4.10.0', '4.9.9') > 0, true);
});

test('refuses a tarball whose bytes are not the pinned ones', () => {
    const bytes = Buffer.from('tailwindcss');
    const integrity = `sha512-${createHash('sha512').update(bytes).digest('base64')}`;

    assert.doesNotThrow(() => verifyIntegrity(bytes, integrity, '4.0.0'));
    assert.throws(
        () => verifyIntegrity(Buffer.from('tampered'), integrity, '4.0.0'),
        /tailwindcss@4\.0\.0: the tarball is not the pinned one/,
    );
});

test('a case is served only when every lane wrote something Tailwind serves', () => {
    const cases = [
        { id: 'p|number', outputs: ['p-4'] },
        { id: 'p|var', outputs: ['p-(--v)', 'p-[var(--v)]'] },
        { id: 'p|none', outputs: [''] },
    ];
    const alive = new Set(['p-4', 'p-(--v)']);

    assert.deepEqual([...servedCases(cases, token => alive.has(token))], ['p|number']);
});

test('reports a case a later Tailwind stopped serving, once, at the version it died', () => {
    const versions = ['4.0.0', '4.1.0', '4.2.0'];
    const served = new Map([
        ['4.0.0', new Set(['a', 'b'])],
        ['4.1.0', new Set(['b'])],
        ['4.2.0', new Set(['c'])],
    ]);

    assert.deepEqual(Object.fromEntries(regressions(versions, served)), {
        '4.0.0': [],
        '4.1.0': ['a'],
        '4.2.0': ['b'],
    });
});

test('names what an older Tailwind does not serve that the pin does', () => {
    const served = new Map([
        ['4.0.0', new Set(['a'])],
        ['4.3.3', new Set(['a', 'b', 'c'])],
    ]);
    const written = ['a', 'b', 'c', 'd'];

    assert.deepEqual(deadBeyondPin(written, served.get('4.0.0'), served.get('4.3.3')), ['b', 'c']);
});

test('flags a table spelling that is dead where the plain value is served', () => {
    const map = { mt: 'mt', insetS: 'inset-s', cursor: 'cursor' };
    const pinned = { mt: 'n', insetS: 'n', cursor: 'w' };
    // 4.0: `-mt-2` dead though `mt-2` is served; `inset-s` has no utility at
    // all, so its spelling is not a convention problem; `cursor` holds.
    const alive = new Set(['mt-2', 'cursor-[inherit]', 'cursor-4']);

    assert.deepEqual(
        spellingFindings(map, pinned, token => alive.has(token)),
        ['mt: -mt-2 is dead, mt-2 is served'],
    );
});

test('flags a table row that disagrees where the utility exists', () => {
    const map = { col: 'col', insetS: 'inset-s', mt: 'mt' };
    const pinned = { col: 'nw', insetS: 'nfw', mt: 'n' };
    const measured = new Map([
        ['col', 'w'],
        ['insetS', ''],
        ['mt', 'n'],
    ]);

    assert.deepEqual(
        tableFindings(map, pinned, measured, prefix => prefix !== 'inset-s'),
        ["col: pinned 'nw', measured 'w'"],
    );
});

test('fails on growth and on a stale entry, so the baseline only shrinks by hand', () => {
    const baseline = { dead: ['a', 'b'], regressed: [] };

    assert.deepEqual(compareWithBaseline({ dead: ['a', 'b'], regressed: [] }, baseline), []);
    assert.deepEqual(compareWithBaseline({ dead: ['a', 'c'], regressed: ['x'] }, baseline), [
        'regressed: x (not in the baseline)',
        'dead: c (not in the baseline)',
        'dead: b no longer found — remove it from the baseline',
    ]);
    assert.deepEqual(compareWithBaseline({ dead: [] }, undefined), []);
    assert.deepEqual(compareWithBaseline({ dead: ['a'] }, undefined), [
        'dead: a (not in the baseline)',
    ]);
});

test('writes the baseline so a regenerated file is already the formatted one', () => {
    const found = {
        '4.0.0': {
            regressed: [],
            dead: ['p|var'],
            spelling: [],
            table: [],
            variant: [],
            underscore: [],
            css: [],
            bracket: [],
            cells: [],
            wrapper: [],
            has: [],
        },
    };
    const text = renderBaseline('4.3.3', found);

    // One key per line: the formatter leaves an object written that way alone.
    assert.match(text, /\n {12}"dead": \{\n {16}"p\|var": true\n {12}\}/);
    assert.deepEqual(readBaseline(text).versions, found);
});

test('holds the served state variants to the baseline like every other finding', () => {
    // The runtime reports a bare state name from the table measured on the pin;
    // a version that serves another set is a difference a person reads.
    const found = { variant: ['inert: served by the pin, not here'] };

    assert.deepEqual(compareWithBaseline(found, {}), [
        'variant: inert: served by the pin, not here (not in the baseline)',
    ]);
    const text = renderBaseline('4.3.3', { '4.0.0': found });
    assert.match(text, /"variant": \{\n {16}"inert: served by the pin, not here": true\n {12}\}/);
});

test('holds the has arguments to the baseline like every other finding', () => {
    // The lanes write `has-<name>` for each name the pin takes as a has
    // argument; a version that takes another set is a difference a person reads.
    const found = { has: ['user-valid: served by the pin, not here'] };

    assert.deepEqual(compareWithBaseline(found, {}), [
        'has: user-valid: served by the pin, not here (not in the baseline)',
    ]);
    const text = renderBaseline('4.3.3', { '4.0.0': found });
    assert.match(text, /"has": \{\n {16}"user-valid: served by the pin, not here": true\n {12}\}/);
});

test('names an `_` one version reads as a space and the pin keeps, both ways', () => {
    const pinned = new Set(["content-['a_b']", 'grid-cols-[1fr_2fr]']);
    assert.deepEqual(underscoreDifferences(new Set(pinned), pinned), []);
    assert.deepEqual(
        underscoreDifferences(new Set(["content-['a_b']", 'bg-[url(/a_b.png)]']), pinned),
        [
            'bg-[url(/a_b.png)]: reads the `_` of `url(/a_b.png)`, the pin keeps it',
            'grid-cols-[1fr_2fr]: keeps the `_` of `1fr_2fr`, the pin reads it',
        ],
    );
    for (const [, value, className] of UNDERSCORE_CASES) {
        assert.ok(className.includes(value), `${className} carries ${value}`);
    }
});

test('names a class two versions both serve with other CSS, and nothing else', () => {
    const pinned = new Map([
        ['w-4', '.w-4 {\n  width: calc(var(--spacing) * 4);\n}\n'],
        ['scale-50', '.scale-50 { scale: 50%; }'],
        ['p-4', '.p-4 { padding: 1rem; }'],
    ]);
    const here = new Map([
        // Only the whitespace differs.
        ['w-4', '.w-4 {  width: calc(var(--spacing) * 4);  }'],
        ['scale-50', '.scale-50 { scale: 0.5; }'],
        // Absent from the pin: a class only one side serves is `dead` or
        // `regressed`, not this.
        ['bs-4', '.bs-4 { x: 1; }'],
    ]);
    assert.deepEqual(cssDifferences(here, pinned), ['scale-50']);
    // A form that reads two spellings as one, as the gate's flattening does.
    const form = css =>
        css
            .replaceAll(/\s+/g, ' ')
            .trim()
            .replace(/0\.5|50%/, 'half');
    assert.deepEqual(cssDifferences(here, pinned, form), []);
});

test('names a declaration of a number csszyx bracketed that a version writes otherwise', () => {
    const token = 'mask-l-from-[calc(var(--spacing)*-1e-7)]';
    const filter = 'brightness-[1.3]';
    const pinned = new Map([
        [
            token,
            '.x{--tw-mask-left:linear-gradient();--tw-mask-left-from-position:calc(var(--spacing) * -1e-7)}',
        ],
        [
            filter,
            '.y{--tw-brightness:brightness(1.3);filter:var(--tw-blur,) var(--tw-brightness,)}',
        ],
        ['aspect-[2.5]', '.z{aspect-ratio:2.5}'],
    ]);
    const here = new Map([
        // Tailwind 4.1.0 splits the exponent inside `calc`.
        [
            token,
            '.x{--tw-mask-left:linear-gradient();--tw-mask-left-from-position:calc(var(--spacing) * -1e - 7)}',
        ],
        // Another way of composing `filter`, the number's own declaration kept.
        [filter, '.y{--tw-brightness:brightness(1.3);filter:var(--tw-brightness,)}'],
        // Another declaration for the same number.
        ['aspect-[2.5]', '.z{aspect-ratio:5/2}'],
        // Not served by the pin: `dead` or `regressed` speaks for it.
        ['aspect-[4]', '.w{aspect-ratio:4}'],
    ]);
    const bracketed = [
        [token, -1e-7],
        [filter, 1.3],
        ['aspect-[2.5]', 2.5],
        ['aspect-[4]', 4],
    ];
    assert.deepEqual(bracketDifferences(bracketed, here, pinned), [
        'aspect-[2.5]: the pin writes `.z { aspect-ratio:2.5 }`',
        `${token}: the pin writes \`.x { --tw-mask-left-from-position:calc(var(--spacing) * -1e-7) }\``,
    ]);
});

test('reads the number as the class spells it, in CSS as Tailwind writes it', () => {
    // Tailwind's own `optimize` would print `.5` and `10e-8%`: the gate reads
    // the rule as the oracle answers, whitespace aside.
    const pinned = new Map([
        ['aspect-[0.5]', '.aspect-\\[0\\.5\\] {\n  aspect-ratio: 0.5;\n}\n'],
        ['from-[1e-7%]', '.from-\\[1e-7\\%\\] {\n  --tw-gradient-from-position: 1e-7%;\n}\n'],
        // The selector's escaped `:` is not a declaration.
        ['[animation-delay:4ms]', '.\\[animation-delay\\:4ms\\] {\n  animation-delay: 4ms;\n}\n'],
    ]);
    const here = new Map([
        ['aspect-[0.5]', '.aspect-\\[0\\.5\\] { aspect-ratio:0.5 }'],
        ['from-[1e-7%]', '.from-\\[1e-7\\%\\] { --tw-gradient-from-position: 1e - 7%; }'],
        ['[animation-delay:4ms]', '.\\[animation-delay\\:4ms\\] { animation-delay: 4ms; }'],
    ]);
    const bracketed = [
        ['aspect-[0.5]', 0.5],
        ['from-[1e-7%]', 1e-7],
        ['[animation-delay:4ms]', 4],
    ];
    assert.deepEqual(bracketDifferences(bracketed, here, pinned), [
        'from-[1e-7%]: the pin writes `.from-\\[1e-7\\%\\] { --tw-gradient-from-position:1e-7% }`',
    ]);
});

test('names a declaration the version moves, wraps or adds to', () => {
    // The same declaration text under another rule, or beside a second
    // declaration for the number, is a difference.
    const pinned = new Map([
        ['aspect-[4]', '.aspect-\\[4\\] { aspect-ratio: 4; }'],
        ['aspect-[3]', '.aspect-\\[3\\] { aspect-ratio: 3; }'],
        ['aspect-[2]', '.aspect-\\[2\\] { aspect-ratio: 2; }'],
        ['content-[1]', '.content-\\[1\\] { content: "1;}"; }'],
    ]);
    const here = new Map([
        ['aspect-[4]', '.aspect-\\[4\\] > * { aspect-ratio: 4; }'],
        ['aspect-[3]', '@supports (x: y) { .aspect-\\[3\\] { aspect-ratio: 3; } }'],
        ['aspect-[2]', '.aspect-\\[2\\] { aspect-ratio: 2; aspect-ratio: 20; }'],
        ['content-[1]', '.content-\\[1\\] { content: "1;}"; }'],
    ]);
    const bracketed = [
        ['aspect-[4]', 4],
        ['aspect-[3]', 3],
        ['aspect-[2]', 2],
        ['content-[1]', 1],
    ];
    assert.deepEqual(bracketDifferences(bracketed, here, pinned), [
        'aspect-[2]: the pin does not write `.aspect-\\[2\\] { aspect-ratio:20 }`',
        'aspect-[3]: the pin does not write `@supports (x: y) { .aspect-\\[3\\] { aspect-ratio:3 } }`',
        'aspect-[3]: the pin writes `.aspect-\\[3\\] { aspect-ratio:3 }`',
        'aspect-[4]: the pin does not write `.aspect-\\[4\\] > * { aspect-ratio:4 }`',
        'aspect-[4]: the pin writes `.aspect-\\[4\\] { aspect-ratio:4 }`',
    ]);
});

test('reads a nested rule as the flat rule it stands for', () => {
    // One version prints the variant nested, another flat: the same rule.
    const pinned = new Map([
        ['hover:aspect-[4]', '@media (hover: hover) { .h\\:a:hover { aspect-ratio: 4; } }'],
        ['data-x:aspect-[4]', '.d\\:a[data-x] { aspect-ratio: 4 }'],
        ['data-y:aspect-[4]', '.e\\&f[data-y] { aspect-ratio: 4 }'],
    ]);
    const here = new Map([
        ['hover:aspect-[4]', '.h\\:a { &:hover { @media (hover: hover) { aspect-ratio: 4; } } }'],
        ['data-x:aspect-[4]', '.d\\:a { &[data-x] { aspect-ratio: 4 } }'],
        // An escaped `&` is part of the class, a child without `&` a descendant.
        ['data-y:aspect-[4]', '.e\\&f { [data-y] { aspect-ratio: 4 } }'],
    ]);
    const bracketed = [
        ['hover:aspect-[4]', 4],
        ['data-x:aspect-[4]', 4],
        ['data-y:aspect-[4]', 4],
    ];
    assert.deepEqual(bracketDifferences(bracketed, here, pinned), [
        'data-y:aspect-[4]: the pin does not write `.e\\&f [data-y] { aspect-ratio:4 }`',
        'data-y:aspect-[4]: the pin writes `.e\\&f[data-y] { aspect-ratio:4 }`',
    ]);
});

test('reads the gradient position 4.0.0 writes with its separator as the same position', () => {
    // 4.0.0 keeps the comma after the position in the value and leaves it out
    // of its `--tw-gradient-stops` template (`var(--tw-gradient-position,)
    // var(--tw-gradient-from)`); 4.0.17 and later put it in the template. One
    // angle either way. A comma anywhere else is still a difference.
    const pinned = new Map([
        ['bg-linear-[2.5deg]', '.l { --tw-gradient-position: 2.5deg; }'],
        ['x-[2.5]', '.x { --tw-x: 2.5; }'],
    ]);
    const here = new Map([
        ['bg-linear-[2.5deg]', '.l { --tw-gradient-position: 2.5deg,; }'],
        ['x-[2.5]', '.x { --tw-x: 2.5,; }'],
    ]);
    const bracketed = [
        ['bg-linear-[2.5deg]', 2.5],
        ['x-[2.5]', 2.5],
    ];
    assert.deepEqual(bracketDifferences(bracketed, here, pinned), [
        'x-[2.5]: the pin does not write `.x { --tw-x:2.5, }`',
        'x-[2.5]: the pin writes `.x { --tw-x:2.5 }`',
    ]);
});

test('names a class the pin serves with no declaration naming its number', () => {
    // Nothing would be compared, so the class is named rather than passed.
    const pinned = new Map([['aspect-[0.5]', '.a { aspect-ratio: .5; }']]);
    assert.deepEqual(bracketDifferences([['aspect-[0.5]', 0.5]], pinned, pinned), [
        'aspect-[0.5]: no declaration of the pin names 0.5',
    ]);
});

test('compares a class once per number it holds', () => {
    const pinned = new Map([['x-[2_4]', '.x { a: 2; b: 4; }']]);
    const here = new Map([['x-[2_4]', '.x { a: 2; b: 5; }']]);
    assert.deepEqual(
        bracketDifferences(
            [
                ['x-[2_4]', 2],
                ['x-[2_4]', 4],
            ],
            here,
            pinned,
        ),
        ['x-[2_4]: the pin writes `.x { b:4 }`'],
    );
});

test('takes each class a numeric case bracketed, once per number', () => {
    const cases = [
        { value: -2, outputs: ['mask-linear-from-[calc(var(--spacing)*-2)]', 'p-2'] },
        // Every lane wrote the same class: one pair.
        { value: 2.5, outputs: ['aspect-[2.5] md:aspect-[2.5]', 'aspect-[2.5] md:aspect-[2.5]'] },
        // Bare, or a bracket that holds another number: nothing csszyx bracketed.
        { value: 1e-7, outputs: ['-mask-linear-from-1e-7', 'w-[1px]'] },
        // The bracket is the variant's; the number stands bare.
        { value: 4, outputs: ['data-[state=open]:top-4', 'data-[state=open]:aspect-[4]'] },
        // A value that is not a number.
        { outputs: ['p-[10px]'] },
    ];
    assert.deepEqual(selfBracketed(cases), [
        ['mask-linear-from-[calc(var(--spacing)*-2)]', -2],
        ['aspect-[2.5]', 2.5],
        ['md:aspect-[2.5]', 2.5],
        ['data-[state=open]:aspect-[4]', 4],
    ]);
});
