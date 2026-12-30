/**
 * Which row of "Which spelling for which value" answers a diagnostic. Docs data
 * only: no package ships it.
 *
 * Every id the build or `csszyx check` reports is in one of the two lists, and
 * a test fails for a new id in neither.
 */
import coreConcepts from '../../../../docs/specs/snippets/core-concepts.md?raw';

import { readSpellingGuide } from '../utils/spelling-table';

/** The tables, as the snippet holds them. */
export const SPELLING_GUIDE = readSpellingGuide(coreConcepts);

/** The row of each id about how `sz` is written. */
export const SPELLING_ROWS: Readonly<Record<string, string>> = {
    // A key or a value in the source that no Tailwind class matches.
    'bracketed-value': 'static',
    'broken-opacity': 'static',
    'canonical-key': 'static',
    'closed-enum-value': 'static',
    'color-slash-opacity': 'static',
    'dead-class': 'static',
    'duplicate-sz': 'static',
    'global-before-group': 'static',
    'has-argument-variant': 'static',
    'has-nested-state': 'static',
    'inert-keyword': 'static',
    'merge-covered-class': 'static',
    'merge-covered-key': 'static',
    'moved-value': 'static',
    'non-variant-object': 'static',
    'numeric-key': 'static',
    'off-scale-value': 'static',
    'opacity-value': 'static',
    'per-side-border-style': 'static',
    'property-object': 'static',
    'redundant-bracket': 'static',
    'removed-key': 'static',
    'sibling-keyword': 'static',
    'slash-opacity-string': 'static',
    'underscore-space': 'static',
    'unknown-field': 'static',
    'unknown-key': 'static',
    'unserved-variant': 'static',
    'unsigned-value': 'static',
    'unsupported-dynamic-sz': 'static',
    'variable-shadow-opacity': 'static',
    // One value known at run time.
    'runtime-family-conflict': 'one-value',
    'style-override': 'one-value',
    'runtime-value': 'keyword-key',
    // A style that comes from the caller.
    'class-precedence': 'component',
    'spread-split-class': 'component',
    'szs-slot-map': 'slots',
    // An object the build cannot read.
    'fallback-missing-css': 'unread-object',
    'fallback-nudge': 'unread-object',
    'unresolvable-spread': 'unread-object',
};

/** Ids of the build and `csszyx check` that are not about how `sz` is written. */
export const NOT_ABOUT_SPELLING: ReadonlySet<string> = new Set([
    'ast-budget',
    'mangle-vars-hoist-skipped',
    'merge-classifier-unavailable',
    'nesting-depth',
    'parse-error',
    'prefix-disagreement',
    'sz-recover',
    'theme-collision',
]);
