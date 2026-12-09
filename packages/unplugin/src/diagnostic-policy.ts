/**
 * The diagnostic policy: how loudly each kind of finding is reported.
 *
 * One module answers that for every consumer — `csszyx check`, the bundler
 * plugins, and the Next commands that hand it to the Turbopack loader — so a
 * level cannot be resolved twice and drift. It is pure: the config file is
 * loaded by `csszyx-config-file.ts`, and what a consumer does with a level
 * (print, count, fail) stays with the consumer.
 *
 * ## Resolution
 *
 * A finding is named by the pass that reported it (`rule`), the kind of
 * problem (`kind`, equal to `rule` for every pass but `sz-diagnostic` and the
 * dead-class pass's `prefix-disagreement`), and the project-relative file it
 * is in. Its level comes from three layers, the later winning:
 *
 * 1. the preset (`recommended` unless the config names `atomic`);
 * 2. `rules`;
 * 3. each `overrides[]` entry whose `files` globs match the file, in order.
 *
 * Within one layer, an entry for the kind beats an entry for its pass, so
 * `{ 'sz-diagnostic': 'warn', 'unknown-key': 'error' }` keeps unknown keys
 * failing. An id no preset knows resolves to `error`: a finding nobody has
 * classified yet must not pass a gate in silence.
 *
 * `allow` is a report filter only — the class or token is still emitted —
 * and is answered by {@link DiagnosticPolicy.allowsClass} and
 * {@link DiagnosticPolicy.allowsToken}, never by a level.
 *
 * ## Consumers
 *
 * - Bundler lanes (Vite, webpack, rollup, esbuild) route each engine
 *   diagnostic through {@link DiagnosticPolicy.levelOf} with
 *   `rule: 'sz-diagnostic'`, `kind: result.issues[i].code` and the file
 *   relative to the project root, in `routeTransformDiagnostics`
 *   (`transform-diagnostics.ts`): `off` drops it, `info` is listed on a dev
 *   build and counted in production, `warn` and `error` are listed with
 *   file:line in every mode. A build never fails on a level. The plugin loads
 *   the policy once per root (`loadProjectDiagnosticPolicy` in `unplugin.ts`).
 * - The Turbopack loader and jest cannot import a TypeScript config; they read
 *   the policy `csszyx next prebuild`/`watch` resolved into
 *   `.csszyx/diagnostic-policy.json` with `readDiagnosticPolicyState`, which
 *   rebuilds it through {@link createDiagnosticPolicy} from
 *   {@link DiagnosticPolicy.toJSON}'s `config`.
 * - The build-time `dead-class` finding (`dead-class.ts`) uses
 *   `rule: 'dead-class'` and {@link DiagnosticPolicy.allowsClass}; the merge
 *   report uses `merge-covered-key`/`merge-covered-class`.
 *
 * @module diagnostic-policy
 */

import {
    isSzDiagnosticId,
    nearestName,
    renderSzDiagnosticBody,
    renderSzDiagnosticParts,
    SZ_DIAGNOSTIC_COMPUTED_VALUES,
    SZ_DIAGNOSTIC_DEFAULT_LEVELS,
    SZ_DIAGNOSTIC_GROUP_IDS,
    SZ_REMOVED_DIAGNOSTIC_IDS,
    SZ_SETTABLE_DIAGNOSTIC_IDS,
    type SzDiagnosticId,
    type SzRemovedDiagnosticId,
    type SzTypedDiagnostic,
} from '@csszyx/compiler';
import { withPosixSeparators } from '@csszyx/compiler/posix-path';

import type {
    SzDiagnosticLevel,
    SzDiagnosticOverride,
    SzDiagnosticPassId,
    SzDiagnosticPreset,
    SzDiagnosticRuleId,
    SzDiagnosticsConfig,
} from '@csszyx/types';
import { Minimatch } from 'minimatch';

/**
 * The format of the policy state file this version writes. Bumped only when
 * a reader of the file would have to change; a field an old reader can pass
 * over is not a new format. 2: the file lists the files the config load read
 * (`inputs`), which a reader compares before it trusts the levels.
 *
 * The readers keep their own number (`DIAGNOSTIC_POLICY_READ_FORMAT` in
 * `csszyx-config-file.ts`), and a test holds the two equal within a release.
 */
export const DIAGNOSTIC_POLICY_FORMAT = 2;

/** Every level, quietest first. */
export const SZ_DIAGNOSTIC_LEVELS: readonly SzDiagnosticLevel[] = ['off', 'info', 'warn', 'error'];

/** Every preset. */
export const SZ_DIAGNOSTIC_PRESETS: readonly SzDiagnosticPreset[] = ['recommended', 'atomic'];

/** The passes of `csszyx check`, in the order it runs them. */
export const SZ_DIAGNOSTIC_PASS_IDS: readonly SzDiagnosticPassId[] = SZ_DIAGNOSTIC_GROUP_IDS;

/**
 * Every id a level can be set for, from the diagnostic registry: each pass,
 * each kind the engine or a pass reports, and each id a release shipped that
 * no longer reports, so a config naming one keeps loading.
 */
export const SZ_DIAGNOSTIC_RULE_IDS: readonly SzDiagnosticRuleId[] = [
    ...SZ_SETTABLE_DIAGNOSTIC_IDS,
    ...(Object.keys(SZ_REMOVED_DIAGNOSTIC_IDS) as SzDiagnosticRuleId[]),
];

const SETTABLE_IDS: ReadonlySet<string> = new Set(SZ_SETTABLE_DIAGNOSTIC_IDS);

const REMOVED_IDS: ReadonlySet<string> = new Set(Object.keys(SZ_REMOVED_DIAGNOSTIC_IDS));

/**
 * Whether an id is one a release shipped and csszyx no longer reports.
 *
 * @param id - Any id, as a user wrote it.
 * @returns True for a tombstoned rule or kind id.
 */
export function isRemovedRuleId(id: string): id is SzRemovedDiagnosticId {
    return REMOVED_IDS.has(id);
}

/**
 * The diagnostic for a removed id: it sets nothing, and the id that replaced
 * it, if any, is the one to name.
 *
 * @param id - A removed id.
 * @param replacedBy - The live id that reports what it did, if one does.
 * @returns The `removed-rule-id` diagnostic.
 */
export function removedRuleIdDiagnostic(
    id: string,
    replacedBy: string | undefined,
): SzTypedDiagnostic<'removed-rule-id'> {
    return {
        code: 'removed-rule-id',
        args:
            replacedBy === undefined
                ? { form: 'removed', id }
                : { form: 'replaced', id, replacedBy },
    };
}

/**
 * Where `recommended` and `atomic` differ from `error`, from the registry.
 * Everything not listed is `error` under both: that is the 0.17.2 verdict of
 * `csszyx check`, which failed on every finding it reported.
 */
const PRESET_EXCEPTIONS = SZ_DIAGNOSTIC_DEFAULT_LEVELS;

/**
 * The level a preset gives an id.
 *
 * @param preset - The preset.
 * @param id - A rule or kind id.
 * @returns Its level.
 */
function presetLevel(preset: SzDiagnosticPreset, id: string): SzDiagnosticLevel {
    const exception = PRESET_EXCEPTIONS[id];
    if (exception === undefined) return 'error';
    return preset === 'recommended' ? exception[0] : exception[1];
}

/**
 * Whether a level is at least as loud as a threshold.
 *
 * @param level - The finding's level.
 * @param threshold - The quietest level that counts.
 * @returns True when `level` is `threshold` or louder.
 */
export function isAtLeastLevel(level: SzDiagnosticLevel, threshold: SzDiagnosticLevel): boolean {
    return SZ_DIAGNOSTIC_LEVELS.indexOf(level) >= SZ_DIAGNOSTIC_LEVELS.indexOf(threshold);
}

/** One finding, as the policy needs to name it. */
export interface DiagnosticSubject {
    /** The pass that reported it, such as `sz-diagnostic` or `dead-class`. */
    rule: string;
    /** The kind of problem; the rule itself when omitted. */
    kind?: string;
    /** The file, relative to the project root in forward-slash form. */
    file?: string;
}

/** A config as the policy keeps it: every field present, globs as arrays. */
export interface NormalizedDiagnosticsConfig {
    preset: SzDiagnosticPreset;
    rules: Partial<Record<SzDiagnosticRuleId, SzDiagnosticLevel>>;
    allow: { classes: string[]; tokens: string[] };
    overrides: Array<{
        files: string[];
        rules: Partial<Record<SzDiagnosticRuleId, SzDiagnosticLevel>>;
    }>;
}

/**
 * The keys of `csszyx.config` beside `diagnostics` that decide output, which
 * `csszyx check` and every lane read from the one file (ADR 0043). Each is
 * absent when the file does not set it, so a lane can tell "unset" from the
 * default and fall back to its own option.
 */
export interface CsszyxProjectOptions {
    /** Whether a plain exported sz object is compiled into its importers. */
    importedStaticSz?: boolean;
}

/** What the state file holds. */
export interface DiagnosticPolicyState {
    format: typeof DIAGNOSTIC_POLICY_FORMAT;
    config: NormalizedDiagnosticsConfig;
    /** Absent from a file written before csszyx.config held any. */
    options?: CsszyxProjectOptions;
}

/** The resolved policy for one project. */
export interface DiagnosticPolicy {
    /** The level of one finding. */
    levelOf(subject: DiagnosticSubject): SzDiagnosticLevel;
    /** Whether `allow.classes` names this emitted class. */
    allowsClass(name: string): boolean;
    /** Whether `allow.tokens` names this theme token. */
    allowsToken(name: string): boolean;
    /** The keys beside `diagnostics` the file set. */
    readonly options: CsszyxProjectOptions;
    /** The config the policy was built from, for the state file. */
    toJSON(): DiagnosticPolicyState;
}

/**
 * Fill the fields a config left out, so the policy never asks "is it set?".
 *
 * @param config - A config already checked by {@link readCsszyxFileConfig}.
 * @returns The same config with every field present.
 */
function normalize(config: SzDiagnosticsConfig = {}): NormalizedDiagnosticsConfig {
    return {
        preset: config.preset ?? 'recommended',
        rules: { ...config.rules },
        allow: {
            classes: [...(config.allow?.classes ?? [])],
            tokens: [...(config.allow?.tokens ?? [])],
        },
        overrides: (config.overrides ?? []).map(override => ({
            files: [override.files].flat(),
            rules: { ...override.rules },
        })),
    };
}

/**
 * The level one layer sets for a finding, if it sets one.
 *
 * @param rules - The layer's levels by id.
 * @param rule - The finding's pass.
 * @param kind - The finding's kind.
 * @returns The level, or undefined when the layer is silent on it.
 */
function layerLevel(
    rules: Partial<Record<string, SzDiagnosticLevel>>,
    rule: string,
    kind: string,
): SzDiagnosticLevel | undefined {
    return rules[kind] ?? rules[rule];
}

/**
 * Build the policy for a config.
 *
 * O(1) per {@link DiagnosticPolicy.levelOf} call plus one glob test per
 * override; matchers are compiled once here.
 *
 * @param config - The `diagnostics` section, already validated; omitted for the defaults.
 * @param options - The keys beside it, already validated.
 * @returns The policy.
 */
export function createDiagnosticPolicy(
    config?: SzDiagnosticsConfig,
    options: CsszyxProjectOptions = {},
): DiagnosticPolicy {
    const normalized = normalize(config);
    const overrides = normalized.overrides.map(override => ({
        matchers: override.files.map(glob => new Minimatch(glob, { dot: true })),
        rules: override.rules as Partial<Record<string, SzDiagnosticLevel>>,
    }));
    const rules = normalized.rules as Partial<Record<string, SzDiagnosticLevel>>;
    const classes = new Set(normalized.allow.classes);
    const tokens = new Set(normalized.allow.tokens);
    return {
        levelOf({ rule, kind = rule, file }) {
            let level = presetLevel(normalized.preset, kind);
            level = layerLevel(rules, rule, kind) ?? level;
            if (file === undefined) return level;
            for (const override of overrides) {
                if (!override.matchers.some(matcher => matcher.match(file))) continue;
                level = layerLevel(override.rules, rule, kind) ?? level;
            }
            return level;
        },
        allowsClass: name => classes.has(name),
        allowsToken: name => tokens.has(name),
        options,
        toJSON: () => ({ format: DIAGNOSTIC_POLICY_FORMAT, config: normalized, options }),
    };
}

/** One thing wrong with a config file. */
export interface DiagnosticConfigProblem {
    /** `error` fails `csszyx check`; `warning` is only printed. */
    severity: 'error' | 'warning';
    /** Where in the file, such as `diagnostics.rules`. */
    path: string;
    /** What is wrong, in one sentence. */
    message: string;
    /**
     * True when the problem stops the whole file from applying — it did not
     * load, or exported nothing to read — rather than one entry in it.
     */
    fileIgnored?: boolean;
}

/** What {@link readCsszyxFileConfig} made of a file's default export. */
export interface ReadFileConfig {
    /** The usable part, with every problem entry dropped. */
    config: NormalizedDiagnosticsConfig;
    /** The keys beside `diagnostics`, each only when set and valid. */
    options: CsszyxProjectOptions;
    problems: DiagnosticConfigProblem[];
}

/** Keys of the `diagnostics` section. */
const DIAGNOSTICS_KEYS = new Set(['preset', 'rules', 'allow', 'overrides']);

/** Keys of `diagnostics.allow`. */
const ALLOW_KEYS = new Set(['classes', 'tokens']);

/**
 * Whether a value is a plain object, as a config section must be.
 *
 * @param value - Anything.
 * @returns True for a non-null, non-array object.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Whether a value is a list of strings.
 *
 * @param value - Anything.
 * @returns True for an array whose every entry is a string.
 */
function isStringList(value: unknown): value is string[] {
    return Array.isArray(value) && value.every(entry => typeof entry === 'string');
}

/**
 * A config problem's words: the registry's sentence and its `help:` line,
 * without the header, for a bullet of the `config-invalid` message.
 *
 * @param code - The id of the problem.
 * @param args - Its args.
 * @returns The body, its continuation lines indented by two spaces.
 */
export function configProblemMessage(code: SzDiagnosticId, args: object): string {
    return renderSzDiagnosticBody({ code, args }, SZ_DIAGNOSTIC_COMPUTED_VALUES);
}

/**
 * The name a misspelt one most likely means.
 *
 * @param name - The name as written.
 * @param known - The names it could mean.
 * @returns The nearest, or undefined when none is near.
 */
function nearest(name: string, known: readonly string[]): string | undefined {
    const near = nearestName(
        name,
        known.map(entry => [entry, entry] as const),
        Math.max(1, Math.floor(name.length / 4)),
    );
    return near ?? undefined;
}

/**
 * Why an id `rules` cannot use sets nothing.
 *
 * A live id that only the runtime prints or a call throws is a real id, so
 * it is named as one whose level cannot be set rather than as a typo:
 * `rules` reaches the engine's diagnostics and the passes of `csszyx check`
 * only. Anything else is taken for a misspelling.
 *
 * @param id - The id as written.
 * @returns The problem's message.
 */
function unknownIdMessage(id: string): string {
    if (isSzDiagnosticId(id)) return configProblemMessage('config-id-not-settable', { id });
    return configProblemMessage('unknown-rule-id', {
        form: 'config',
        ids: [id],
        suggestion: nearest(id, SZ_SETTABLE_DIAGNOSTIC_IDS),
    });
}

/**
 * Keep the valid entries of a `rules` object, recording each invalid one.
 *
 * @param value - The `rules` value as written.
 * @param at - Its path, for the problems.
 * @param problems - Collector.
 * @returns The valid levels.
 */
function readRules(
    value: unknown,
    at: string,
    problems: DiagnosticConfigProblem[],
): Partial<Record<SzDiagnosticRuleId, SzDiagnosticLevel>> {
    const rules: Partial<Record<SzDiagnosticRuleId, SzDiagnosticLevel>> = {};
    if (value === undefined) return rules;
    if (!isRecord(value)) {
        problems.push({
            severity: 'error',
            path: at,
            message: configProblemMessage('config-field-invalid', {
                field: at,
                expected: 'rules-object',
            }),
        });
        return rules;
    }
    for (const [id, level] of Object.entries(value)) {
        if (isRemovedRuleId(id)) {
            // Shipped once, so a config naming it keeps loading; it sets nothing.
            problems.push({
                severity: 'warning',
                path: at,
                message: renderSzDiagnosticBody(
                    removedRuleIdDiagnostic(id, SZ_REMOVED_DIAGNOSTIC_IDS[id]),
                    SZ_DIAGNOSTIC_COMPUTED_VALUES,
                ),
            });
        } else if (!SETTABLE_IDS.has(id)) {
            problems.push({ severity: 'error', path: at, message: unknownIdMessage(id) });
        } else if (!SZ_DIAGNOSTIC_LEVELS.includes(level as SzDiagnosticLevel)) {
            problems.push({
                severity: 'error',
                path: at,
                message: configProblemMessage('config-level-invalid', {
                    id,
                    // `undefined` and a function have no JSON spelling.
                    level: JSON.stringify(level) ?? String(level),
                }),
            });
        } else {
            rules[id as SzDiagnosticRuleId] = level as SzDiagnosticLevel;
        }
    }
    return rules;
}

/**
 * Keep the valid part of `diagnostics.allow`.
 *
 * @param value - The `allow` value as written.
 * @param problems - Collector.
 * @returns The valid lists.
 */
function readAllow(
    value: unknown,
    problems: DiagnosticConfigProblem[],
): SzDiagnosticsConfig['allow'] {
    if (value === undefined) return {};
    if (!isRecord(value)) {
        problems.push({
            severity: 'error',
            path: 'diagnostics.allow',
            message: configProblemMessage('config-field-invalid', {
                field: 'diagnostics.allow',
                expected: 'object',
            }),
        });
        return {};
    }
    const allow: NonNullable<SzDiagnosticsConfig['allow']> = {};
    for (const key of ['classes', 'tokens'] as const) {
        const list = value[key];
        if (list === undefined) continue;
        if (isStringList(list)) allow[key] = list;
        else {
            problems.push({
                severity: 'error',
                path: `diagnostics.allow.${key}`,
                message: configProblemMessage('config-field-invalid', {
                    field: `diagnostics.allow.${key}`,
                    expected: 'name-list',
                }),
            });
        }
    }
    for (const key of Object.keys(value)) {
        if (ALLOW_KEYS.has(key)) continue;
        problems.push({
            severity: 'error',
            path: 'diagnostics.allow',
            message: configProblemMessage('config-field-unknown', { form: 'allow', key }),
        });
    }
    return allow;
}

/** A glob character: a pattern with none of these is a plain path. */
const GLOB_MAGIC = /[*?[\]{}]/;

/**
 * Bring one `overrides[].files` glob to the form a finding's file is matched
 * in — a forward-slash path from the project root — or null when it can never
 * match.
 *
 * A backslash is a separator, as Windows writes one. A `.` segment is dropped,
 * so `./src/**` is `src/**` and `.`, `./` or `./.` is the whole project. An
 * absolute glob (`/src`, `C:/app`) or one with a `..` segment names no file
 * under the root; it is checked after the `.` segments go, so `./../src` is
 * refused too.
 *
 * @param glob - The glob as written.
 * @returns The project-relative glob, or null.
 */
function projectGlob(glob: string): string | null {
    const slashed = withPosixSeparators(glob);
    if (slashed.startsWith('/') || /^[a-z]:\//i.test(slashed)) return null;
    const segments = slashed.split('/').filter(segment => segment !== '' && segment !== '.');
    if (segments.includes('..')) return null;
    return segments.length === 0 ? '**' : segments.join('/');
}

/**
 * Bring each `overrides[].files` glob to the form a finding's file is matched
 * in, recording the ones that can never match.
 *
 * A plain path, such as `src/legacy` or `src/Old.tsx`, matches itself and
 * everything under it, since nothing tells a directory from a file here. A
 * glob {@link projectGlob} cannot place under the root is dropped as an
 * `error`, as an unknown id is, because it would set nothing without a word.
 *
 * @param globs - The globs as written.
 * @param at - Their path, for the problems.
 * @param problems - Collector.
 * @returns The usable globs.
 */
function readOverrideGlobs(
    globs: readonly string[],
    at: string,
    problems: DiagnosticConfigProblem[],
): string[] {
    const usable: string[] = [];
    for (const glob of globs) {
        const relative = projectGlob(glob);
        if (relative === null) {
            problems.push({
                severity: 'error',
                path: at,
                message: configProblemMessage('config-glob-unmatchable', { glob }),
            });
        } else if (GLOB_MAGIC.test(relative)) {
            usable.push(relative);
        } else {
            usable.push(relative, `${relative}/**`);
        }
    }
    return usable;
}

/**
 * Keep the valid entries of `diagnostics.overrides`.
 *
 * @param value - The `overrides` value as written.
 * @param problems - Collector.
 * @returns The valid entries.
 */
function readOverrides(
    value: unknown,
    problems: DiagnosticConfigProblem[],
): SzDiagnosticOverride[] {
    if (value === undefined) return [];
    if (!Array.isArray(value)) {
        problems.push({
            severity: 'error',
            path: 'diagnostics.overrides',
            message: configProblemMessage('config-field-invalid', {
                field: 'diagnostics.overrides',
                expected: 'overrides-list',
            }),
        });
        return [];
    }
    const overrides: SzDiagnosticOverride[] = [];
    for (const [index, entry] of value.entries()) {
        const at = `diagnostics.overrides[${index}]`;
        if (!isRecord(entry)) {
            problems.push({
                severity: 'error',
                path: at,
                message: configProblemMessage('config-field-invalid', {
                    field: at,
                    expected: 'override',
                }),
            });
            continue;
        }
        const files = entry.files;
        if (!(typeof files === 'string' || isStringList(files))) {
            problems.push({
                severity: 'error',
                path: `${at}.files`,
                message: configProblemMessage('config-field-invalid', {
                    field: `${at}.files`,
                    expected: 'globs',
                }),
            });
            continue;
        }
        overrides.push({
            files: readOverrideGlobs([files].flat(), `${at}.files`, problems),
            rules: readRules(entry.rules, `${at}.rules`, problems),
        });
    }
    return overrides;
}

/** The keys this file is read for. */
const TOP_LEVEL_KEYS = ['diagnostics', 'importedStaticSz'] as const;

/**
 * The problem with a top-level key the file is not read for.
 *
 * A near miss of `diagnostics`, or a key of `diagnostics` written one level
 * too high (`rules`, as an ESLint flat config has it), is an `error`: read as
 * a plugin option it would only warn, and every level under it would fall
 * back to the defaults with `check` still passing. Without a `diagnostics`
 * beside it nothing in the file applies, which the problem says. Anything
 * else is taken for a plugin option the file used to be scaffolded with, and
 * only warned about.
 *
 * @param key - The key as written.
 * @param hasDiagnostics - Whether the file has a `diagnostics` key too.
 * @returns The problem.
 */
function topLevelKeyProblem(key: string, hasDiagnostics: boolean): DiagnosticConfigProblem {
    const ignored = hasDiagnostics ? {} : { fileIgnored: true };
    if (DIAGNOSTICS_KEYS.has(key)) {
        return {
            severity: 'error',
            path: 'default export',
            message: configProblemMessage('config-field-unknown', { form: 'top-level', key }),
            ...ignored,
        };
    }
    const suggestion = nearest(key, TOP_LEVEL_KEYS);
    if (suggestion !== undefined) {
        return {
            severity: 'error',
            path: 'default export',
            message: configProblemMessage('config-field-unknown', {
                form: 'misspelt',
                key,
                suggestion,
            }),
            ...ignored,
        };
    }
    return {
        severity: 'warning',
        path: key,
        message: configProblemMessage('config-field-unknown', { form: 'plugin-option', key }),
    };
}

/**
 * Validate a config file's default export and keep what is usable.
 *
 * Unknown ids, levels and shapes are `error` problems: an id that matched
 * nothing would set nothing, and the finding it was meant for would keep its
 * default without a word. A top-level key other than `diagnostics` is a
 * `warning`: the file used to be scaffolded with plugin options that nothing
 * read, and a project still carrying them should not start failing `check`.
 * A near miss of `diagnostics` is the exception: see {@link topLevelKeyProblem}.
 *
 * @param value - The default export.
 * @returns The usable config and every problem, in the order written.
 */
export function readCsszyxFileConfig(value: unknown): ReadFileConfig {
    const problems: DiagnosticConfigProblem[] = [];
    if (value === undefined) return { config: normalize(), options: {}, problems };
    if (!isRecord(value)) {
        problems.push({
            severity: 'error',
            path: 'default export',
            message: configProblemMessage('config-field-invalid', {
                field: 'default export',
                expected: 'config-object',
            }),
            fileIgnored: true,
        });
        return { config: normalize(), options: {}, problems };
    }
    const readsAKey = TOP_LEVEL_KEYS.some(key => value[key] !== undefined);
    for (const key of Object.keys(value)) {
        if ((TOP_LEVEL_KEYS as readonly string[]).includes(key)) continue;
        problems.push(topLevelKeyProblem(key, readsAKey));
    }
    const options = readProjectOptions(value, problems);
    return { config: readDiagnosticsSection(value.diagnostics, problems), options, problems };
}

/**
 * The keys beside `diagnostics`, each kept only when it has its type.
 *
 * @param value - The default export.
 * @param problems - Appended to.
 * @returns The keys set.
 */
function readProjectOptions(
    value: Record<string, unknown>,
    problems: DiagnosticConfigProblem[],
): CsszyxProjectOptions {
    const { importedStaticSz } = value;
    if (importedStaticSz === undefined) return {};
    if (typeof importedStaticSz === 'boolean') return { importedStaticSz };
    problems.push({
        severity: 'error',
        path: 'importedStaticSz',
        message: configProblemMessage('config-field-invalid', {
            field: 'importedStaticSz',
            expected: 'boolean',
        }),
    });
    return {};
}

/**
 * The `diagnostics` section, with every problem entry dropped.
 *
 * @param section - The section as written.
 * @param problems - Appended to.
 * @returns The normalized section.
 */
function readDiagnosticsSection(
    section: unknown,
    problems: DiagnosticConfigProblem[],
): NormalizedDiagnosticsConfig {
    if (section === undefined) return normalize();
    if (!isRecord(section)) {
        problems.push({
            severity: 'error',
            path: 'diagnostics',
            message: configProblemMessage('config-field-invalid', {
                field: 'diagnostics',
                expected: 'object',
            }),
            fileIgnored: true,
        });
        return normalize();
    }
    for (const key of Object.keys(section)) {
        if (DIAGNOSTICS_KEYS.has(key)) continue;
        problems.push({
            severity: 'error',
            path: 'diagnostics',
            message: configProblemMessage('config-field-unknown', { form: 'diagnostics', key }),
        });
    }
    const config: SzDiagnosticsConfig = {};
    if (section.preset !== undefined) {
        if (SZ_DIAGNOSTIC_PRESETS.includes(section.preset as SzDiagnosticPreset)) {
            config.preset = section.preset as SzDiagnosticPreset;
        } else {
            problems.push({
                severity: 'error',
                path: 'diagnostics.preset',
                message: configProblemMessage('config-preset-unknown', {
                    preset: JSON.stringify(section.preset),
                }),
            });
        }
    }
    config.rules = readRules(section.rules, 'diagnostics.rules', problems);
    config.allow = readAllow(section.allow, problems);
    config.overrides = readOverrides(section.overrides, problems);
    return normalize(config);
}

/**
 * Render a config file's problems as one `config-invalid` message: the
 * registry's sentence, each problem on its own line, then the help.
 *
 * @param file - The config file, as the user would name it.
 * @param problems - Its problems; at least one.
 * @returns The message, `[csszyx] config-invalid:`-headed.
 */
export function diagnosticConfigProblemsMessage(
    file: string,
    problems: readonly DiagnosticConfigProblem[],
): string {
    // A problem with the file itself is already named by the header; a
    // problem's own `help:` line sits under its bullet.
    const lines = problems.map(problem => {
        const message = problem.message.replaceAll('\n', '\n  ');
        return problem.path === file
            ? `- (${problem.severity}) ${message}`
            : `- (${problem.severity}) ${problem.path}: ${message}`;
    });
    const form = problems.some(problem => problem.fileIgnored === true)
        ? 'not-applied'
        : 'partly-applied';
    const { text, help, docs } = renderSzDiagnosticParts(
        { code: 'config-invalid', args: { form, count: problems.length } },
        SZ_DIAGNOSTIC_COMPUTED_VALUES,
    );
    return [
        `[csszyx] config-invalid: ${file}`,
        text,
        ...lines,
        `help: ${help}`,
        `docs: ${docs}`,
    ].join('\n  ');
}
