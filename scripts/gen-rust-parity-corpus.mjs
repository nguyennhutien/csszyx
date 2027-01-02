#!/usr/bin/env node
/**
 * Generates the TS↔Rust lowering parity corpus.
 *
 * Sources two sets of sz objects: the hand-curated edge cases below (variants,
 * nesting, color-opacity, arbitrary spaces) plus every documented single-key
 * forward case from the per-key matrix fixture
 * (`packages/cli/tests/generated/sz-key-cases.json`), so the Rust engine is
 * proven equivalent to the TS runtime lowering for every key the snippets
 * document — not just the curated edges. For each object it records the
 * transform-core `transform()` className as `runtime` and serializes the object
 * into the Rust `StaticSzObject` IR shape. `packages/core/tests/parity_corpus.rs`
 * replays the same objects through the native `lower_static_sz_object` and
 * asserts identical class output, so a divergence between build-time and
 * runtime lowering fails closed instead of shipping silently.
 *
 * Usage: pnpm gen:parity-corpus       (write)
 *        pnpm gen:parity-corpus:check (verify committed file is in sync)
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
    BOOLEAN_TO_CLASS,
    transform,
    VARIANT_MAP,
} from '../packages/compiler/src/transform-core.js';

const here = dirname(fileURLToPath(import.meta.url));
const outFile = resolve(here, '../packages/core/tests/fixtures/parity-corpus.json');
const keyCasesFile = resolve(here, '../packages/cli/tests/generated/sz-key-cases.json');
const check = process.argv.includes('--check');

/** Converts a JS sz value into the serde `StaticSzValue` tagged shape. */
function toIrValue(value) {
    if (value === null) {
        return { kind: 'string', value: '' };
    }
    if (typeof value === 'string') {
        return { kind: 'string', value };
    }
    if (typeof value === 'number') {
        return { kind: 'number', value };
    }
    if (typeof value === 'boolean') {
        return { kind: 'boolean', value };
    }
    if (typeof value === 'object') {
        return { kind: 'object', value: toIrObject(value) };
    }
    return { kind: 'string', value: String(value) };
}

/** Converts a JS sz object into the serde `StaticSzObject` shape (order kept). */
function toIrObject(object) {
    return {
        properties: Object.entries(object).map(([key, value]) => ({
            key,
            span: { start: 0, end: 0 },
            value: toIrValue(value),
        })),
    };
}

// Representative, spec-aligned sz objects across every category, plus the
// edge cases the KLTN dogfood surfaced (display, color opacity, arbitrary
// spaces) and variant/nesting forms. Nonsensical-for-a-key values are fine:
// the harness asserts the two paths AGREE, not that the value is meaningful.
const corpus = [
    // A value with no class of its own: a `not.supports` condition that is
    // not an object, and a radial mask shape other than circle or ellipse.
    { not: { supports: { grid: 'x' } } },
    { maskRadial: { shape: 'square' } },
    // spacing
    { p: 4 },
    { px: 2 },
    { py: 8 },
    { m: 'auto' },
    { m: -2 },
    { gap: 6 },
    { p: '100px' },
    { mx: '--space' },
    { p: '1/2' },
    { gap: '[10px]' },
    { autoCols: 12 },
    { autoRows: 16 },
    // sizing
    { w: 4 },
    { w: 'full' },
    { w: '1/2' },
    { h: 'screen' },
    { minW: '3px' },
    { maxW: 'prose' },
    { size: 10 },
    { w: 'calc(100% - 1rem)' },
    { h: '[var(--h)]' },
    { text: '--spacing(4)' },
    { text: '--spacing(calc(2 + 2)' },
    { text: '--9(4)' },
    { text: '---x(4)' },
    { text: '--_x(4)' },
    { color: { color: '--alpha(var(--brand) / 50%)' } },
    // layout — display / position / visibility (KLTN P0-1)
    { display: 'block' },
    { display: 'inline-block' },
    { display: 'flex' },
    { display: 'inline-flex' },
    { display: 'grid' },
    { display: 'none' },
    { display: 'contents' },
    { display: 'table-cell' },
    { display: 'flow-root' },
    { position: 'absolute' },
    { position: 'fixed' },
    { position: 'sticky' },
    { visibility: 'visible' },
    { visibility: 'hidden' },
    { visibility: 'collapse' },
    { float: 'left' },
    { clear: 'both' },
    { object: 'cover' },
    { overflow: 'hidden' },
    { z: 10 },
    { z: 'auto' },
    { inset: 0 },
    { top: 4 },
    { isolation: 'isolate' },
    // flex / grid (KLTN P1-4 arbitrary spaces)
    { display: 'flex' },
    { flex: 1 },
    { flex: 'auto' },
    { flexDir: 'row' },
    { flexDir: 'col' },
    { items: 'center' },
    { justify: 'between' },
    { self: 'end' },
    { content: 'center' },
    { grow: true },
    { shrink: 0 },
    { order: 2 },
    { basis: '14.28%' },
    { gridCols: 3 },
    { gridCols: 'none' },
    { gridCols: '200px' },
    { gridCols: '280px minmax(0,1fr)' },
    { gridCols: '1fr auto' },
    { gridRows: 'subgrid' },
    // colors + opacity object (KLTN P1-3)
    { bg: 'red-500' },
    { bg: '--my-color' },
    { bg: '#0d0d12' },
    { bg: 'transparent' },
    { bg: { color: 'blue-500', op: 20 } },
    { bg: { color: '--my-color', op: 50 } },
    { bg: { color: '#0d0d12', op: 90 } },
    { bg: { color: 'black', op: 0.05 } },
    { bg: { color: 'pink-500', op: '78%' } },
    { bg: { color: 'white' } },
    { color: 'gray-900' },
    { color: { color: 'white', op: 70 } },
    { border: 'red-200' },
    { ring: { color: 'blue-500', op: 50 } },
    // typography
    { text: 'sm' },
    { text: 'lg' },
    { text: '[13px]' },
    { font: 'bold' },
    { font: 'mono' },
    { leading: 7 },
    { leading: 'tight' },
    { tracking: 'wide' },
    { align: 'middle' },
    { whitespace: 'nowrap' },
    { fontStyle: 'italic' },
    { italic: false },
    { decoration: 'underline' },
    { weight: 600 },
    { indent: 4 },
    { breakWord: true },
    // borders
    { rounded: 'lg' },
    { rounded: 'full' },
    { rounded: '[4px]' },
    { border: 2 },
    { borderStyle: 'dashed' },
    { divide: 'gray-200' },
    { outline: 2 },
    { ring: 4 },
    { ringOffset: 2 },
    // backgrounds
    { bgSize: 'cover' },
    { bgSize: '8px 8px' },
    { bgRepeat: 'no-repeat' },
    { bgPos: 'center' },
    { bgImg: { gradient: 'linear', dir: 45 } },
    // effects / filters
    { shadow: 'lg' },
    { shadow: '0 35px 60px -15px rgba(0,0,0,0.3)' },
    // Tailwind 4.3.3: fractional opacity modifiers on named shadow sizes
    { shadow: 'sm/12.5' },
    { shadow: '2xl/50' },
    { textShadow: 'sm/12.5' },
    { dropShadow: 'sm/12.5' },
    { insetShadow: 'sm/12.5' },
    // Shadow-family var colors need the `color:` type hint in both engines
    { shadowColor: '--c' },
    { textShadowColor: '--c' },
    { shadowColor: { color: '--c', op: 12.5 } },
    { dropShadowColor: { color: '--c', op: 40 } },
    // Two keys, two classes: a size under a variant keeps the line height
    { text: '4xl', leading: 'tight', md: { text: '6xl' } },
    { text: 'sm', leading: 6 },
    { text: 'base', leading: 1.5 },
    { text: '14px', leading: 6 },
    { text: 'sm', leading: 'tight' },
    // leading semantics: number = spacing scale, numeric string = unitless
    // ratio (auto-bracketed), non-quarter-step number = ratio fallback
    { text: 'sm', leading: '1.4' },
    { text: 'sm', leading: '1.5' },
    { leading: 1.4 },
    { leading: '1.5' },
    { leading: '6' },
    { flex: '1/2' },
    { group: 'item' },
    { peer: 'form' },
    { from: { color: 'purple-500', op: 70 } },
    { via: { color: '--c', op: 40 } },
    { to: { color: 'purple-500', op: 70 } },
    { opacity: 80 },
    { mixBlend: 'multiply' },
    { blur: 'sm' },
    { brightness: 110 },
    { grayscale: true },
    // transforms / transitions
    { scale: 110 },
    { rotate: 45 },
    { rotate: -90 },
    { translateX: 4 },
    { transition: 'colors' },
    { duration: 300 },
    { ease: 'in-out' },
    { delay: 150 },
    // interactivity
    { cursor: 'pointer' },
    { select: 'none' },
    { pointer: 'none' },
    { scroll: 'smooth' },
    // variants — responsive / state / dark / group / peer / arbitrary / supports
    { md: { display: 'flex' } },
    { lg: { gridCols: 4 } },
    { sm: { p: 2 } },
    { hover: { bg: 'blue-600' } },
    { focus: { ring: 2 } },
    { active: { scale: 95 } },
    { dark: { bg: 'gray-900' } },
    { group: { hover: { color: 'white' } } },
    { peer: { focus: { text: 'red-500' } } },
    { peer: { checked: { bg: 'green-500' } } },
    { group: { has: { input: { display: 'block' } } } },
    { group: { data: { active: { bg: 'blue-500' } } } },
    { group: { aria: { checked: { bg: 'blue-500' } } } },
    { group: { '.is-published': { display: 'block' } } },
    { group: { sidebar: { hover: { color: 'white' } } } },
    { has: { checked: { bg: 'blue-500' } } },
    { has: { img: { rounded: 'lg' } } },
    // A variant as a has argument: Tailwind's compound where it has one, from
    // the variant name the top level writes; a selector or any other variant
    // kept as written.
    { has: { focusVisible: { p: 4 } } },
    { has: { firstChild: { p: 4 } } },
    { has: { 'first-child': { p: 4 } } },
    { has: { hover: { p: 4 } } },
    { has: { '[input:disabled]': { p: 4 } } },
    { has: { '[data-error]': { p: 4 } } },
    { group: { '[.is-open:hover]': { p: 4 } } },
    { has: { sm: { p: 4 } } },
    { has: { input: { disabled: { p: 4 } } } },
    { has: { not: { checked: { p: 4 } } } },
    { group: { has: { checked: { p: 4 } } } },
    { group: { has: { print: { p: 4 } } } },
    { peer: { has: { userInvalid: { p: 4 } } } },
    { peer: { has: { motionReduce: { p: 4 } } } },
    { aria: { checked: { bg: 'blue-500' } } },
    { aria: { 'busy=true': { p: 2 } } },
    { 'group-hover': { dark: { text: 'white' } } },
    { md: { hover: { text: 'white' } } },
    { '[&>span]': { p: 1 } },
    { supports: { 'display:grid': { display: 'grid' } } },
    { supports: { 'backdrop-filter:blur(1px)': { rounded: 'lg' } } },
    { not: { first: { mt: 4 } } },
    { not: { hover: { opacity: 75 } } },
    { not: { supports: { 'display:grid': { display: 'block' } } } },
    { data: { active: { bg: 'blue-500' } } },
    { data: { 'state=open': { p: 2 } } },
    { firstChild: { ml: 0 } },
    // combinations / multiple props / important
    { p: 4, bg: 'red-500', display: 'flex' },
    { display: 'flex', items: 'center', gap: 3 },
    { md: { display: 'grid', gridCols: 2 }, p: 6 },
    { mt: 6, display: 'flex', flexWrap: 'wrap', gap: 3 },
    // css escape hatch (arbitrary [prop:value]) — a nested object that is NOT a
    // variant; the runtime path historically lowered it as a `css:` variant.
    { css: { color: 'red', backgroundColor: 'blue' } },
    { css: { '--brand': 'navy' } },
    // A custom property written as a KEY (not inside `css`) is its own
    // declaration form: the TypeScript lowering emits the Tailwind
    // arbitrary-property class `[--name:value]`, under any variant. Covered
    // here because the corpus only ever exercised the `css:` spelling, which
    // let the native lowering concatenate `--name-value` instead — a class
    // Tailwind generates no CSS for, emitted without a diagnostic.
    { '--v-bg-alpha': '0.18' },
    { '--v-gap': 4 },
    { bg: 'blue-500', dark: { '--v-bg-alpha': '0.18' } },
    { hover: { '--v-x': '1' } },
    { '--v-border': '1px solid red' },
    { css: { '--v-neg': -4, zIndex: -1 } },
    // The boolean rule, the case rule and the bracket rule of a declaration
    // value, each of which the native lowering once answered differently.
    { '--v-off': false, bg: 'red-500', hover: { '--v-off': false } },
    { '--v-on': true, css: { '--v-on': true, '--v-off': false } },
    { '--MyToken': 1, css: { '--MyToken': 1, fontSize: '1rem' } },
    { '--v-cols': '[a]', css: { '--v-rows': '[a] 1fr [b]' } },
    // order-locking multi-prop + nested handlers combined with sibling props
    { p: 4, m: 2, bg: 'red-500', display: 'flex', items: 'center' },
    { bg: { color: 'blue-500', op: 30 }, p: 4 },
    { aria: { checked: { bg: 'blue-500' } }, p: 2 },
    { group: { hover: { opacity: 100 } }, p: 1 },
    // Shapes formerly asserted by the integration.test.ts spot-check, folded in
    // so the cross-engine harness covers them instead of a 4-case JS duplicate.
    { bgImg: 'url(/hero.png)' },
    { hover: { start: 2 } },
    // Keys whose class prefix is NOT the kebab form of the key. The lowering
    // falls back to kebab when it finds no prefix entry, so for these — and
    // only these — a lost table entry changes the emitted class instead of
    // reproducing it. The snippets carry no single-class example for any of
    // them, so the per-key matrix skips them and this is the only place they
    // are pinned. Both value shapes, because the colour-opacity form reads
    // the prefix through a second call site.
    { ringColor: 'red-500' },
    { ringColor: { color: 'red-500', op: 50 } },
    { ringOffsetColor: 'red-500' },
    { ringOffsetColor: { color: 'red-500', op: 50 } },
    { insetRingColor: 'red-500' },
    { insetRingColor: { color: 'red-500', op: 50 } },
    { borderRColor: 'red-500' },
    { borderRColor: { color: 'red-500', op: 50 } },
    { borderBColor: 'red-500' },
    { borderBColor: { color: 'red-500', op: 50 } },
    { borderLColor: 'red-500' },
    { borderLColor: { color: 'red-500', op: 50 } },
    { borderXColor: 'red-500' },
    { borderXColor: { color: 'red-500', op: 50 } },
    { borderYColor: 'red-500' },
    { borderYColor: { color: 'red-500', op: 50 } },
    { textOverflow: 'ellipsis' },
    // Variant aliases that are likewise not the kebab form of their key. The
    // kebab fallback produces a variant Tailwind does not have, so the rule is
    // dropped with no error anywhere.
    { onlyChild: { p: 2 } },
    { lastChild: { mb: 0 } },
    { screenPortrait: { p: 2 } },
    { screenLandscape: { p: 4 } },
    { '@max2xl': { p: 2 } },
    // A variant written as a string KEY with a class string as its value. The
    // key has to be recognised as a variant here, or it is treated as a
    // property and joined with a dash into a class that does not exist.
    { 'peer-checked': 'text-red-500' },
    { 'not-hover': 'underline' },
    { 'group-hover': 'underline' },
    { 'aria-checked': 'font-bold' },
    { 'data-open': 'block' },
    // Selector-shaped children under group/peer. Only the class form was
    // covered, and the other three fall into the named-scope branch, where a
    // scalar child is skipped and the element gets no class at all.
    { group: { '[data-open]': { p: 2 } } },
    { group: { ':nth-child(2)': { p: 2 } } },
    { peer: { '#main': { p: 2 } } },
    { peer: { '[data-open]': { p: 2 } } },
    // A fractional number is special-cased for lineHeight alone, so both a
    // lineHeight case and a non-lineHeight neighbour are needed to pin which
    // key the special case belongs to.
    { lineHeight: 1.4 },
    { aspect: 1.6 },
    { scale: 1.05 },
    // Named gradient shapes as plain strings; without them only the object
    // form was covered, and the string form falls through to a url() wrap.
    { bgImg: 'radial' },
    { bgImg: 'conic' },
    { bgImg: 'linear-to-r' },
];

// Merge the hand-curated corpus (first, order preserved) with every documented
// single-key forward case from the per-key matrix fixture. Dedup by stable JSON
// key so a curated object and its fixture twin collapse to one record, and the
// Map preserves insertion order for a diff-clean, deterministic output.
const byKey = new Map();
for (const sz of corpus) {
    byKey.set(JSON.stringify(sz), sz);
}

const keyCases = JSON.parse(readFileSync(keyCasesFile, 'utf8'));
for (const entry of Object.values(keyCases.keys)) {
    for (const { sz } of entry.forward ?? []) {
        const key = JSON.stringify(sz);
        if (!byKey.has(key)) {
            byKey.set(key, sz);
        }
    }
}

// Every variant key once, under one property: the snippets document keys, not
// variants, so without this a variant the Rust table maps wrongly (or not at
// all) reaches no record.
//
// The same holds for the boolean utilities, read from their own table. A
// removed sugar key lowers to nothing; its report is read at the parse level,
// so its records live in the parse corpus.
const tableCases = [
    ...Object.keys(VARIANT_MAP).map(variant => ({ [variant]: { p: 4 } })),
    ...Object.keys(BOOLEAN_TO_CLASS).map(key => ({ [key]: true })),
];
for (const sz of tableCases) {
    const key = JSON.stringify(sz);
    if (!byKey.has(key)) {
        byKey.set(key, sz);
    }
}

const records = [...byKey.values()].map(sz => ({
    sz: JSON.stringify(sz),
    ir: toIrObject(sz),
    runtime: transform(sz).className,
}));

const serialized = `${JSON.stringify(records, null, 2)}\n`;

if (check) {
    const current = readFileSync(outFile, 'utf8');
    if (current !== serialized) {
        console.error(
            '[gen-rust-parity-corpus] parity corpus is stale. Run pnpm gen:parity-corpus.',
        );
        process.exit(1);
    }
    console.log(`[gen-rust-parity-corpus] up to date (${records.length} records).`);
    process.exit(0);
}

mkdirSync(dirname(outFile), { recursive: true });
writeFileSync(outFile, serialized, 'utf8');
console.log(`Wrote ${records.length} parity records to ${outFile}`);
