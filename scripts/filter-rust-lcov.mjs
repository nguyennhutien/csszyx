import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SUMMARY_PREFIXES = ['FNF:', 'FNH:', 'LF:', 'LH:', 'BRF:', 'BRH:'];
/**
 * Marked regions the native report cannot reach, each named by its class:
 * `wasm-only` is a JsValue adapter only the wasm build runs; `infallible` is
 * an error path the code cannot produce (encoding crate-owned data, a batch
 * that returns `Ok` whenever the engine is compiled in). Each marked place
 * says why in a comment above its marker.
 */
const MARKERS = ['wasm-only', 'infallible'];

function testModuleStart(source) {
    const lines = source.split(/\r?\n/);
    for (let index = 0; index < lines.length; index += 1) {
        if (lines[index].trim() !== 'mod tests {') continue;
        let previous = index - 1;
        while (previous >= 0 && lines[previous].trim() === '') previous -= 1;
        if (previous >= 0 && lines[previous].trim() === '#[cfg(test)]') return previous + 1;
    }
    return undefined;
}

/**
 * Top-level items compiled only for tests: `#[cfg(test)]` at column 0 on a
 * module with any name, a function, a `use` or a `static`, each up to the `}`
 * or `};` at column 0 that closes it (or its one line, when it closes on the
 * line it opens). An item that ends in `;` (`mod test_rng;`) has no body here
 * and is kept, and so is one with no close before the end of the file.
 * `testModuleStart` only knows `mod tests`, which a file keeps last; a file
 * holding several test items between production items needs each one cut on
 * its own, or its lines count as production lines.
 */
function testItemRanges(source) {
    const lines = source.split(/\r?\n/);
    const ranges = [];
    for (let index = 0; index + 1 < lines.length; index += 1) {
        if (lines[index] !== '#[cfg(test)]') continue;
        let header = index + 1;
        while (header < lines.length && !/[{};]$/.test(lines[header].trimEnd())) header += 1;
        const opening = lines[header]?.trimEnd() ?? '';
        if (!opening.endsWith('{')) {
            if (opening.endsWith('}')) ranges.push([index + 1, header + 1]);
            continue;
        }
        let end = header + 1;
        while (end < lines.length && !/^\};?$/.test(lines[end])) end += 1;
        // No close before the end of the file: the item is not one this
        // reader understands, so its lines stay in the count.
        if (end === lines.length) continue;
        ranges.push([index + 1, end + 1]);
        index = end;
    }
    return ranges;
}

function lineNumber(record) {
    return Number(record.slice(record.indexOf(':') + 1).split(',', 1)[0]);
}

/** The ranges between `// coverage:<kind>:start` and `:end`; none when unbalanced. */
function markedRanges(source, kind) {
    const startMarker = `// coverage:${kind}:start`;
    const endMarker = `// coverage:${kind}:end`;
    const ranges = [];
    let start;
    for (const [index, line] of source.split(/\r?\n/).entries()) {
        if (line.trim() === startMarker) {
            if (start !== undefined) return [];
            start = index + 1;
        } else if (line.trim() === endMarker) {
            if (start === undefined) return [];
            ranges.push([start, index + 1]);
            start = undefined;
        }
    }
    return start === undefined ? ranges : [];
}

function summary(prefix, total, hit) {
    return [`${prefix}F:${total}`, `${prefix}H:${hit}`];
}

/**
 * Read a source file the report claims coverage for, naming the real cause
 * when it is not there.
 *
 * A report can only cover a file that does not exist if it was produced
 * somewhere else. The repository is mounted at a different path inside the
 * devcontainer, and `target/` is the SAME directory on disk for both, so
 * object files built in one environment stay behind and llvm-cov folds them
 * into the next run's report. A bare ENOENT sends the reader looking at this
 * script instead of at the stale build tree.
 */
function readCoveredSource(sourceFile, readSource) {
    try {
        return readSource(sourceFile);
    } catch (error) {
        if (error?.code !== 'ENOENT') throw error;
        throw new Error(
            `the coverage report covers ${sourceFile}, which does not exist. The report was ` +
                'built somewhere else — most likely target/llvm-cov-target still holds objects ' +
                'from a run in the other environment, host versus devcontainer, since both share ' +
                'that directory. Remove target/llvm-cov-target and re-run the coverage gate.',
            { cause: error },
        );
    }
}

function filterRecord(record, readSource) {
    const sourceFile = record.find(line => line.startsWith('SF:'))?.slice(3);
    if (!sourceFile?.includes('/packages/core/src/')) return [...record, 'end_of_record'];

    const source = readCoveredSource(sourceFile, readSource);
    const cutoff = testModuleStart(source);
    const ranges = [
        ...MARKERS.flatMap(kind => markedRanges(source, kind)),
        ...testItemRanges(source),
    ];

    const isExcludedLine = line =>
        (cutoff !== undefined && line >= cutoff) ||
        ranges.some(([start, end]) => line >= start && line <= end);

    const removedFunctions = new Set(
        record
            .filter(line => line.startsWith('FN:') && isExcludedLine(lineNumber(line)))
            .map(line => line.slice(line.lastIndexOf(',') + 1)),
    );
    const kept = record.filter(line => {
        if (SUMMARY_PREFIXES.some(prefix => line.startsWith(prefix))) return false;
        if (line.startsWith('FN:')) return !isExcludedLine(lineNumber(line));
        if (line.startsWith('FNDA:')) {
            return !removedFunctions.has(line.slice(line.indexOf(',') + 1));
        }
        if (line.startsWith('DA:') || line.startsWith('BRDA:')) {
            return !isExcludedLine(lineNumber(line));
        }
        return line !== 'end_of_record';
    });

    const functions = kept.filter(line => line.startsWith('FNDA:'));
    const functionHits = functions.filter(line => Number(line.slice(5).split(',', 1)[0]) > 0);
    const lines = kept.filter(line => line.startsWith('DA:'));
    const lineHits = lines.filter(line => Number(line.slice(3).split(',')[1]) > 0);
    const branches = kept.filter(line => line.startsWith('BRDA:'));
    const branchHits = branches.filter(line => line.slice(line.lastIndexOf(',') + 1) !== '-');

    return [
        ...kept,
        ...summary('FN', functions.length, functionHits.length),
        ...summary('L', lines.length, lineHits.length),
        ...summary('BR', branches.length, branchHits.length),
        'end_of_record',
    ];
}

export function filterRustLcov(lcov, readSource = path => readFileSync(path, 'utf8')) {
    const records = lcov
        .trimEnd()
        .split('end_of_record')
        .map(record => record.trim().split('\n').filter(Boolean))
        .filter(record => record.length > 0)
        .map(record => filterRecord(record, readSource));
    return `${records.map(record => record.join('\n')).join('\n')}\n`;
}

function lineCoverage(lcov) {
    let found = 0;
    let hit = 0;
    for (const line of lcov.split('\n')) {
        if (line.startsWith('LF:')) found += Number(line.slice(3));
        if (line.startsWith('LH:')) hit += Number(line.slice(3));
    }
    return { found, hit, percent: found === 0 ? 100 : (hit / found) * 100 };
}

/**
 * Fail when filtered production coverage does not meet the configured gate.
 *
 * The threshold belongs here rather than on `cargo llvm-cov`: the raw report
 * still contains inline tests and native-unreachable WASM adapters that this
 * script deliberately removes before Codecov sees the Rust flag.
 */
export function assertMinimumLineCoverage(lcov, minimum) {
    const coverage = lineCoverage(lcov);
    if (coverage.percent < minimum) {
        throw new Error(
            `Rust production line coverage ${coverage.hit}/${coverage.found} ` +
                `(${coverage.percent.toFixed(2)}%) is below the required ${minimum}%`,
        );
    }
    return coverage;
}

const isCli = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isCli) {
    const reportPath = resolve(process.argv[2] ?? 'coverage/rust-lcov.info');
    const filtered = filterRustLcov(readFileSync(reportPath, 'utf8'));
    writeFileSync(reportPath, filtered);
    const coverage = assertMinimumLineCoverage(filtered, 100);
    console.log(
        `Rust production line coverage: ${coverage.hit}/${coverage.found} (${coverage.percent.toFixed(2)}%)`,
    );
}
