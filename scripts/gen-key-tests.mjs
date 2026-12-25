#!/usr/bin/env node
/**
 * gen-key-tests.mjs
 *
 * Generates packages/cli/tests/generated/sz-key-cases.json — a per-sz-key,
 * both-direction test corpus derived from docs/specs/snippets (the source of
 * truth). The companion test (sz-key-matrix.test.ts) iterates this file and the
 * coverage gate (sz-key-coverage.test.ts) asserts every compiler key is exercised.
 *
 *   forward:  transform(<documented sz>)        === <Tailwind class>
 *   reverse:  transform(classNameToSzObject(c)) === c   (migrate is exact inverse)
 *
 * Only pairs that round-trip at generation time are emitted. A row the compiler
 * does not reproduce is left out here and fails
 * packages/tailwind-oracle/tests/spec-snippet-rows.test.ts, which holds every row
 * to its class and to the CSS Tailwind writes for it. The committed JSON guards
 * against later drift, and `--check` fails CI if regenerating would change it.
 *
 * Usage:
 *   node --import tsx/esm scripts/gen-key-tests.mjs           # write JSON
 *   node --import tsx/esm scripts/gen-key-tests.mjs --check   # CI: fail if stale
 */

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
    migrateRustClassName as classNameToSzObject,
    migrateRustParseClass as parseClass,
} from '../packages/compiler/src/migrate-rust.js';
import { compareStrings } from '../packages/compiler/src/sort.js';
import {
    BOOLEAN_SHORTHANDS,
    PROPERTY_MAP,
    transform,
} from '../packages/compiler/src/transform-core.js';

const repoRoot = join(fileURLToPath(import.meta.url), '..', '..');
const snippetsDir = join(repoRoot, 'docs/specs/snippets');
const outPath = join(repoRoot, 'packages/cli/tests/generated/sz-key-cases.json');

// Classes that look like utilities but are not (custom CSS imports, demo markers).
const SKIP_CLASSES = new Set(["import './custom.css'", 'tab-active', 'N/A']);
const TW_TOKEN_RE = /^!?(?:[\w-]+:)*[\w\-./[\]()@#%:]+$/;
const CSS_FN_RE = /^(?:calc|var|url|rgb|rgba|hsl|hsla|oklch|color|env|min|max|clamp)\(/;

/**
 * Returns true when a token looks like a real Tailwind utility (mirrors the gate
 * in scripts/extract-corpus.ts).
 * @param token Candidate class token.
 * @returns Whether the token is a plausible Tailwind class.
 */
function isValidTwToken(token) {
    if (token === '-' || token === '/' || CSS_FN_RE.test(token)) return false;
    return TW_TOKEN_RE.test(token) && token.length >= 1 && token.length <= 120;
}

/**
 * Whether a class carries a variant: a `:` outside every `[]` and `()`.
 *
 * A colon inside one belongs to the value — a type hint (`bg-[length:8px]`,
 * `bg-(position:--x)`, `shadow-(color:--v)`) or an arbitrary property
 * (`[--brand:navy]`) — so those classes stay in the corpus.
 * @param cls Candidate class string.
 * @returns Whether a variant prefixes the utility.
 */
export function hasVariantColon(cls) {
    let depth = 0;
    for (const ch of cls) {
        if (ch === '[' || ch === '(') depth++;
        else if ((ch === ']' || ch === ')') && depth > 0) depth--;
        else if (ch === ':' && depth === 0) return true;
    }
    return false;
}

/**
 * Returns true when a class is a single concrete utility we can both compile and
 * migrate — no placeholders, ranges, variants, or multi-class strings.
 * @param cls Candidate class string.
 * @returns Whether the class is usable as a test case.
 */
function isConcrete(cls) {
    if (!cls || SKIP_CLASSES.has(cls)) return false;
    if (/\s/.test(cls)) return false; // multi-class element string
    if (hasVariantColon(cls)) return false; // variant — covered by roundtrip.test.ts
    if (/[<>]|\.\.\.|\betc\b|\(value\)|\(--x\)/.test(cls)) return false; // placeholder
    return isValidTwToken(cls);
}

// Representative substitutions for the `<number>` / `<fraction>` template rows
// (e.g. `pt-<number>` / `{ pt: <number> }`). The forward/reverse round-trip gate
// drops any substitution a prop does not actually accept, so this can only add
// genuinely-valid cases — never a false assertion.
const PLACEHOLDER_SUBS = [
    [/<number>/g, '4'],
    [/<fraction>/g, '1/2'],
    [/<percentage>/g, '50%'],
    [/<int>/g, '4'],
    [/<decimal>/g, '12.5'],
];

/**
 * Writes a concrete value for every placeholder of a class or sz literal.
 * @param text Text from either column.
 * @returns The text with no known placeholder left.
 */
export function fillPlaceholders(text) {
    return PLACEHOLDER_SUBS.reduce((filled, [re, value]) => filled.replace(re, value), text);
}

/**
 * Concretizes a class token, substituting a single supported placeholder kind.
 * @param cls Raw class token (may contain a `<number>`/`<fraction>` placeholder).
 * @returns A concrete class string, or null if it cannot be concretized.
 */
function concretizeClass(cls) {
    if (!cls || /\s/.test(cls) || hasVariantColon(cls)) return null;
    if (isConcrete(cls)) return cls;
    for (const [re, val] of PLACEHOLDER_SUBS) {
        if (re.test(cls)) {
            const c = cls.replace(re, val);
            return isConcrete(c) ? c : null;
        }
    }
    return null;
}

/**
 * Parses an sz literal, applying the same placeholder substitution as the class.
 * @param lit Raw `{ ... }` literal from the sz column.
 * @returns Parsed object or null.
 */
function concretizeSz(lit) {
    return parseSzProp(fillPlaceholders(lit));
}

/**
 * Splits a markdown table row into trimmed cells.
 * @param line Raw table row.
 * @returns Cell strings.
 */
function splitTableRow(line) {
    let inner = line.trim();
    if (inner.startsWith('|')) inner = inner.slice(1);
    if (inner.endsWith('|')) inner = inner.slice(0, -1);
    return inner.split('|').map(c => c.trim());
}
const isTableRow = l => l.trim().startsWith('|');
const isSeparatorRow = l => /^\|\s*:?-+/.test(l.trim());
const stripMarkdown = t => t.replace(/[`*]/g, '').trim();
/** The text of each code span in a cell; `*` is literal inside one. */
const codeSpans = cell => [...cell.matchAll(/`([^`]+)`/g)].map(m => m[1].trim());

/**
 * Splits a Tailwind cell into individual class tokens, respecting backticks and
 * top-level commas (commas inside [] or () are part of an arbitrary value).
 * @param cell Raw Tailwind-column cell.
 * @returns Class token strings.
 */
export function classTokens(cell) {
    const ticked = codeSpans(cell);
    const raw = ticked.length ? ticked : [stripMarkdown(cell)];
    return raw.flatMap(splitClassChunk);
}

/**
 * Split one class-list chunk at commas outside brackets and parentheses.
 * @param {string} chunk Class-list text.
 * @returns {string[]} Trimmed class tokens.
 */
function splitClassChunk(chunk) {
    const tokens = [];
    let depth = 0;
    let start = 0;
    for (let index = 0; index < chunk.length; index++) {
        const character = chunk[index];
        if (character === '[' || character === '(') depth++;
        else if (character === ']' || character === ')') depth--;
        else if (character === ',' && depth === 0) {
            pushTrimmedSlice(tokens, chunk, start, index);
            start = index + 1;
        }
    }
    pushTrimmedSlice(tokens, chunk, start, chunk.length);
    return tokens;
}

/** Add one non-empty trimmed source slice to a token list. */
function pushTrimmedSlice(tokens, source, start, end) {
    const token = source.slice(start, end).trim();
    if (token) tokens.push(token);
}

/**
 * Parses an `sz` object literal from a spec cell into a plain object.
 *
 * One left-to-right pass quotes the keys and rewrites the strings, so text
 * inside a string is never read as a key and either quote may hold the other.
 * @param raw Object literal, as written in its code span.
 * @returns Parsed object, or null when it is not a literal (a spread, a variable).
 */
export function parseSzProp(raw) {
    const json = raw
        .trim()
        .replace(
            /"([^"]*)"|'([^']*)'|([{,]\s*)([a-z_$][\w$]*)(?=\s*:)/gi,
            (_match, double, single, before, key) =>
                key ? `${before}"${key}"` : JSON.stringify(double ?? single),
        );
    try {
        const value = JSON.parse(json);
        return value && typeof value === 'object' ? value : null;
    } catch {
        return null;
    }
}

/**
 * Extracts every `sz` object literal from an sz-column cell: one per code span.
 * @param cell Raw sz-column cell.
 * @returns Object-literal texts.
 */
export function szObjectLiterals(cell) {
    return codeSpans(cell).filter(span => span.startsWith('{'));
}

/**
 * The text of an sz-column cell that holds a `{` {@link szObjectLiterals}
 * reads no object from: an object outside a code span, an array, a whole
 * `sz={{…}}` attribute. Such a cell teaches a spelling no check lowers.
 * @param cell Raw sz-column cell.
 * @returns One sentence naming the cell, or nothing when every brace stands in
 * an object literal.
 */
function unreadSzCell(cell) {
    // Spans are paired as `codeSpans` pairs them, so both read one cell alike.
    return cell
        .replace(/`([^`]+)`/g, (span, text) => (text.trim().startsWith('{') ? '' : span))
        .includes('{')
        ? [`${cell} holds a \`{\` that no object literal in a code span accounts for`]
        : [];
}

const roundTrip = cls => transform(classNameToSzObject(cls).szObject).className;
const topKey = sz => (sz && typeof sz === 'object' ? Object.keys(sz)[0] : undefined);

function ensureKey(keys, key) {
    if (!keys[key]) keys[key] = { forward: new Map(), reverse: new Set() };
    return keys[key];
}

/** The headers a class column is written under. */
const CLASS_HEADER_RE =
    /^(?:tailwind.*(?:class|output).*|tailwind|output class|example output|output)$/i;
/** The headers an sz column is written under. */
const SZ_HEADER_RE = /\bsz\b|^input$/i;

/**
 * Tables that explain `sz` in prose: an sz column, and no class a row is held
 * to. Each is named by its header, so a new table with an sz column and a
 * class header this reader does not know is reported, not skipped.
 */
const PROSE_TABLES = new Set([
    'Concept | Traditional Class Issue | sz Solution | Explanation',
    'Concept | Tailwind v4 Approach | sz Equivalent | Note',
    'Concept | Tailwind Scanner (Regex) | sz Compiler (AST) | Note',
    'Component props type | sz typed?',
]);

function readTableColumns(cells) {
    const cls = cells.findIndex(cell => CLASS_HEADER_RE.test(cell));
    const sz = cells.flatMap((cell, index) => (SZ_HEADER_RE.test(cell) ? [index] : []));
    if (cls >= 0) return { cls, sz };
    const header = cells.map(stripMarkdown).join(' | ');
    return sz.length > 0 && !PROSE_TABLES.has(header) ? { header } : null;
}

/**
 * Every row of a snippet table that has a class column.
 *
 * A row above a separator is a header, and its columns hold until the next
 * header: some tables group their rows with blank lines. Every sz column
 * counts, so an alias column is read like the canonical one; a table with none
 * gives rows with no object.
 *
 * What the reader cannot hold to a class is named in `unread`, never dropped:
 * an sz cell with a brace outside an object literal, and, on its header line,
 * a table with an sz column and no class column that is not listed as prose.
 * @param markdown Snippet file text.
 * @returns The rows, each with its 1-based line, class tokens, sz object
 * literals, and what could not be read.
 */
export function snippetRows(markdown) {
    const rows = [];
    const lines = markdown.split('\n');
    let columns = null;
    for (const [index, line] of lines.entries()) {
        if (!isTableRow(line) || isSeparatorRow(line)) continue;
        const cells = splitTableRow(line);
        if (isSeparatorRow(lines[index + 1] ?? '')) {
            columns = readTableColumns(cells);
            if (columns?.header === undefined) continue;
            rows.push({
                line: index + 1,
                classes: [],
                objects: [],
                unread: [`a table with an \`sz\` column and no class column: ${columns.header}`],
            });
            columns = null;
            continue;
        }
        if (!columns) continue;
        rows.push({
            line: index + 1,
            classes: classTokens(cells[columns.cls] ?? ''),
            objects: columns.sz.flatMap(column => szObjectLiterals(cells[column] ?? '')),
            unread: columns.sz.flatMap(column => unreadSzCell(cells[column] ?? '')),
        });
    }
    return rows;
}

/**
 * Every snippet file, in name order.
 * @returns Each file's name and text.
 */
export function snippetFiles() {
    return readdirSync(snippetsDir)
        .filter(file => file.endsWith('.md'))
        .sort(compareStrings)
        .map(file => ({ file, markdown: readFileSync(join(snippetsDir, file), 'utf8') }));
}

/**
 * Pairs one documented class with one documented sz object.
 *
 * A row listing several of each is paired by index, which is wrong whenever the
 * cells list their values in a different order, so a mismatch here means only
 * "not a case"; the snippet-row gate judges the row as a whole.
 *
 * @param rawClass Raw Tailwind-class cell.
 * @param rawObject Raw sz-literal cell.
 * @returns The pair, or null when it is unreadable or does not match.
 */
function verifiedForwardPair(rawClass, rawObject) {
    const cls = concretizeClass(rawClass);
    if (!cls) return null;
    const sz = concretizeSz(rawObject);
    const key = topKey(sz);
    if (!sz || !key) return null;
    try {
        return transform(sz).className === cls ? { key, sz, class: cls } : null;
    } catch {
        return null;
    }
}

function recordForwardPairs(keys, classes, objects) {
    const pairCount = Math.min(classes.length, objects.length);
    for (let index = 0; index < pairCount; index++) {
        const pair = verifiedForwardPair(classes[index], objects[index]);
        if (!pair) continue;
        ensureKey(keys, pair.key).forward.set(JSON.stringify([pair.key, pair.class]), {
            sz: pair.sz,
            class: pair.class,
        });
    }
}

function recordReverseCandidates(candidates, classes) {
    for (const raw of classes) {
        const cls = concretizeClass(raw);
        if (cls) candidates.add(cls);
    }
}

function roundTripsExactly(className) {
    try {
        return roundTrip(className) === className;
    } catch {
        return false;
    }
}

function canonicalKey(className) {
    try {
        return parseClass(className)?.prop;
    } catch {
        return undefined;
    }
}

function collectSnippetCases(keys, reverseCandidates) {
    for (const { markdown } of snippetFiles()) {
        for (const { classes, objects } of snippetRows(markdown)) {
            recordForwardPairs(keys, classes, objects);
            recordReverseCandidates(reverseCandidates, classes);
        }
    }
}

function indexDocumentedClasses(keys) {
    const classToDocKey = new Map();
    for (const [key, cases] of Object.entries(keys)) {
        for (const { class: className } of cases.forward.values()) {
            const docKeys = classToDocKey.get(className) ?? new Set();
            docKeys.add(key);
            classToDocKey.set(className, docKeys);
        }
    }
    return classToDocKey;
}

function bucketReverseCases(keys, reverseCandidates, reverseSkipped, classToDocKey) {
    for (const className of reverseCandidates) {
        if (!roundTripsExactly(className)) {
            reverseSkipped.push(className);
            continue;
        }
        const docKeys = classToDocKey.get(className);
        if (docKeys?.size) {
            for (const key of docKeys) ensureKey(keys, key).reverse.add(className);
            continue;
        }
        const key = canonicalKey(className);
        if (key) ensureKey(keys, key).reverse.add(className);
    }
}

/**
 * Walks every snippet table and collects forward/reverse cases per sz key.
 * @returns The keyed case map plus skipped-class diagnostics.
 */
function collect() {
    const keys = {}; // key -> { forward: Map<sig,{sz,class}>, reverse: Set<class> }
    const reverseSkipped = [];
    const reverseCandidates = new Set();
    collectSnippetCases(keys, reverseCandidates);
    const classToDocKey = indexDocumentedClasses(keys);
    bucketReverseCases(keys, reverseCandidates, reverseSkipped, classToDocKey);
    return { keys, reverseSkipped };
}

/**
 * Builds the serialisable JSON payload from collected cases, computing the
 * exempt set for compiler keys with no concrete snippet representation.
 * @returns The full JSON object to emit.
 */
function build() {
    const { keys, reverseSkipped } = collect();

    const outKeys = {};
    for (const k of Object.keys(keys).sort()) {
        const forward = [...keys[k].forward.values()].sort((a, b) =>
            compareStrings(a.class, b.class),
        );
        const reverse = [...keys[k].reverse].sort();
        outKeys[k] = { forward, reverse };
    }

    const covered = new Set(Object.keys(outKeys));
    const allKeys = new Set([...Object.keys(PROPERTY_MAP), ...BOOLEAN_SHORTHANDS]);
    const exempt = {};
    for (const k of [...allKeys].sort()) {
        if (!covered.has(k)) {
            exempt[k] = 'no concrete single-class snippet example';
        }
    }

    return {
        $comment:
            'GENERATED by scripts/gen-key-tests.mjs from docs/specs/snippets. Do not edit by hand. Run pnpm gen:key-tests.',
        keyCount: Object.keys(outKeys).length,
        reverseSkippedCount: new Set(reverseSkipped).size,
        keys: outKeys,
        exempt,
    };
}

function main() {
    const payload = build();
    const json = `${JSON.stringify(payload, null, 4)}\n`;
    if (process.argv.includes('--check')) {
        let current = '';
        try {
            current = readFileSync(outPath, 'utf8');
        } catch {
            /* missing */
        }
        if (current !== json) {
            console.error(
                '[gen-key-tests] sz-key-cases.json is stale. Run pnpm gen:key-tests and commit.',
            );
            process.exitCode = 1;
            return;
        }
        console.log('[gen-key-tests] up to date.');
        return;
    }

    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, json);
    console.log(
        `[gen-key-tests] wrote ${payload.keyCount} keys (${payload.reverseSkippedCount} reverse-only classes skipped).`,
    );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    main();
}
