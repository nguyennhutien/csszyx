import assert from 'node:assert/strict';
import test from 'node:test';

import { assertMinimumLineCoverage, filterRustLcov } from './filter-rust-lcov.mjs';

test('removes inline test instrumentation while preserving production coverage', () => {
    const source = [
        'fn production() {}',
        '',
        '#[cfg(test)]',
        'mod tests {',
        '    fn test_only() {}',
        '}',
    ].join('\n');
    const input = `SF:/repo/packages/core/src/example.rs
FN:1,production
FN:5,test_only
FNDA:1,production
FNDA:1,test_only
FNF:2
FNH:2
DA:1,1
DA:3,0
DA:5,1
LF:3
LH:2
BRDA:1,0,0,1
BRDA:5,0,0,1
BRF:2
BRH:2
end_of_record
`;

    const output = filterRustLcov(input, () => source);

    assert.match(output, /FN:1,production/);
    assert.doesNotMatch(output, /test_only/);
    assert.match(output, /DA:1,1/);
    assert.doesNotMatch(output, /DA:3,0/);
    assert.doesNotMatch(output, /DA:5,1/);
    assert.match(output, /FNF:1\nFNH:1\nLF:1\nLH:1\nBRF:1\nBRH:1/);
});

test('removes a named test module between production items and keeps what follows', () => {
    const source = [
        'fn before() {}',
        '#[cfg(test)]',
        'mod table_tests {',
        '    fn helper() {',
        '        if x {',
        '        }',
        '    }',
        '}',
        'fn after() {}',
    ].join('\n');
    const input = `SF:/repo/packages/core/src/example.rs
FN:1,before
FN:4,helper
FN:9,after
FNDA:1,before
FNDA:1,helper
FNDA:0,after
DA:1,1
DA:4,1
DA:6,0
DA:8,1
DA:9,0
end_of_record
`;

    const output = filterRustLcov(input, () => source);

    assert.doesNotMatch(output, /helper/);
    assert.doesNotMatch(output, /DA:[2-8],/);
    assert.match(output, /DA:1,1/);
    assert.match(output, /DA:9,0/);
    assert.match(output, /LF:2\nLH:1/);
});

test('removes a test-only function and keeps a test module declared without a body', () => {
    const source = [
        '#[cfg(test)]',
        'pub(crate) mod test_rng;',
        'fn before() {}',
        '#[cfg(test)]',
        'pub fn plan(',
        '    a: u8,',
        ') -> u8 {',
        '    a',
        '}',
        'fn after() {}',
    ].join('\n');
    const input = `SF:/repo/packages/core/src/example.rs
DA:3,1
DA:5,1
DA:8,0
DA:10,1
end_of_record
`;

    const output = filterRustLcov(input, () => source);

    assert.match(output, /DA:3,1/);
    assert.doesNotMatch(output, /DA:[5-9],/);
    assert.match(output, /DA:10,1/);
    assert.match(output, /LF:2\nLH:2/);
});

test('counts a production item written after the test module', () => {
    const source = [
        'fn before() {}',
        '#[cfg(test)]',
        'mod tests {',
        '    fn helper() {}',
        '}',
        'fn after() {}',
    ].join('\n');
    const input = `SF:/repo/packages/core/src/example.rs
DA:1,1
DA:4,1
DA:6,0
end_of_record
`;

    const output = filterRustLcov(input, () => source);

    assert.doesNotMatch(output, /DA:4,/);
    assert.match(output, /DA:6,0/);
    assert.match(output, /LF:2\nLH:1/);
});

test('ends a test-only item at its `};` and keeps the production lines after it', () => {
    const source = [
        '#[cfg(test)]',
        'static FIXTURE: Fixture = Fixture {',
        '    value: build(),',
        '};',
        'fn production() {',
        '    work();',
        '}',
    ].join('\n');
    const input = `SF:/repo/packages/core/src/example.rs
DA:3,1
DA:5,1
DA:6,0
end_of_record
`;

    const output = filterRustLcov(input, () => source);

    assert.doesNotMatch(output, /DA:3,/);
    assert.match(output, /DA:5,1/);
    assert.match(output, /DA:6,0/);
    assert.match(output, /LF:2\nLH:1/);
});

test('counts every line of a test-only item that never closes at column 0', () => {
    const source = [
        '#[cfg(test)]',
        'mod table_tests {',
        '    fn helper() {}',
        'fn production() {}',
    ].join('\n');
    const input = `SF:/repo/packages/core/src/example.rs
DA:3,1
DA:4,0
end_of_record
`;

    const output = filterRustLcov(input, () => source);

    assert.match(output, /DA:3,1/);
    assert.match(output, /DA:4,0/);
    assert.match(output, /LF:2\nLH:1/);
});

test('removes an error path marked infallible and fails closed on an open marker', () => {
    const source = [
        'fn encode() -> Result<String, E> {',
        '    to_string(&value)',
        '        // coverage:infallible:start',
        '        .map_err(wrap)',
        '        // coverage:infallible:end',
        '}',
    ].join('\n');
    const input = `SF:/repo/packages/core/src/example.rs
DA:1,1
DA:2,1
DA:4,0
DA:6,1
end_of_record
`;

    const output = filterRustLcov(input, () => source);
    assert.doesNotMatch(output, /DA:4,/);
    assert.match(output, /LF:3\nLH:3/);

    const open = source.replace('        // coverage:infallible:end', '');
    assert.match(
        filterRustLcov(input, () => open),
        /DA:4,0/,
    );
});

test('counts a core file by its DA lines even when nothing in it is cut', () => {
    // llvm-cov's own LF/LH can disagree with the lines it lists: on 1.100.1
    // a file with every DA line hit read LH 817 of LF 826.
    const input = `SF:/repo/packages/core/src/example.rs
DA:1,3
DA:2,1
LF:3
LH:1
end_of_record
`;

    assert.match(
        filterRustLcov(input, () => 'fn a() {}\nfn b() {}'),
        /DA:1,3\nDA:2,1\nFNF:0\nFNH:0\nLF:2\nLH:2/,
    );
});

test('leaves a record outside packages/core unchanged', () => {
    const input = `SF:/repo/packages/other/src/example.rs
DA:1,0
LF:1
LH:0
end_of_record
`;

    assert.equal(filterRustLcov(input), input);
});

test('removes only explicitly marked WASM adapters from native coverage', () => {
    const source = [
        'fn native_before() {}',
        '// coverage:wasm-only:start',
        'fn wasm_adapter() {}',
        '// coverage:wasm-only:end',
        'fn native_after() {}',
    ].join('\n');
    const input = `SF:/repo/packages/core/src/example.rs
FN:1,native_before
FN:3,wasm_adapter
FN:5,native_after
FNDA:1,native_before
FNDA:0,wasm_adapter
FNDA:1,native_after
DA:1,1
DA:3,0
DA:5,1
BRDA:3,0,0,-
end_of_record
`;

    const output = filterRustLcov(input, () => source);

    assert.match(output, /native_before/);
    assert.match(output, /native_after/);
    assert.doesNotMatch(output, /wasm_adapter/);
    assert.doesNotMatch(output, /DA:3,0/);
    assert.match(output, /FNF:2\nFNH:2\nLF:2\nLH:2\nBRF:0\nBRH:0/);
});

test('fails closed when WASM coverage markers are unbalanced', () => {
    const source = ['fn native() {}', '// coverage:wasm-only:start', 'fn still_native() {}'].join(
        '\n',
    );
    const input = `SF:/repo/packages/core/src/example.rs
DA:1,1
DA:3,0
LF:2
LH:1
end_of_record
`;

    const output = filterRustLcov(input, () => source);
    assert.match(output, /DA:3,0/);
    assert.match(output, /LF:2\nLH:1/);
});

test('names the stale-report cause when a covered source file is gone', () => {
    const input = `SF:/elsewhere/csszyx/packages/core/src/example.rs
DA:1,1
LF:1
LH:1
end_of_record
`;
    const missing = () => {
        throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    };

    assert.throws(
        () => filterRustLcov(input, missing),
        error =>
            /\/elsewhere\/csszyx\/packages\/core\/src\/example\.rs/.test(error.message) &&
            /target\/llvm-cov-target/.test(error.message),
    );
});

test('accepts a filtered report that meets the production line threshold', () => {
    const coverage = assertMinimumLineCoverage('LF:2\nLH:2\n', 100);

    assert.deepEqual(coverage, { found: 2, hit: 2, percent: 100 });
});

test('rejects a filtered report below the production line threshold', () => {
    assert.throws(
        () => assertMinimumLineCoverage('LF:2\nLH:1\n', 100),
        /Rust production line coverage 1\/2 \(50\.00%\) is below the required 100%/,
    );
});
