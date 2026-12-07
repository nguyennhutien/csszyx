/* eslint-disable jsdoc/require-param-description, jsdoc/require-returns */

import {
    type ModuleLinks,
    type ScanModuleLinksOptions,
    scanModuleLinks,
} from '@csszyx/compiler/engine';

import { insertAfterUseDirective } from './directive-prologue.js';
import { moduleFormatOf } from './module-syntax.js';
import { moduleIdPath } from './path-normalization.js';
import { importsRuntimeHelper, reachesAuthorRuntimeCall } from './runtime-import-scan.js';

/** Runtime helpers emitted by csszyx compiler transforms. */
export type NextRuntimeHelper =
    | '_sz'
    | '_szMerge'
    | '_szcn'
    | '_szPart'
    | '__szvPick'
    | '__szvPick1'
    | '__szColorVar'
    | '__szSpacingVar'
    | '__szUnitVar'
    | '__szFactorVar'
    | '__szBoolClass'
    | '__szCss';

/** Runtime helper usage flags from a compiler transform result. */
export interface NextRuntimeImportUsage {
    usesRuntime?: boolean;
    usesMerge?: boolean;
    usesSzcn?: boolean;
    usesSzPart?: boolean;
    usesSzvPick?: boolean;
    usesSzvPick1?: boolean;
    szPartArgsProvable?: boolean;
    usesColorVar?: boolean;
    usesSpacingVar?: boolean;
    usesUnitVar?: boolean;
    usesFactorVar?: boolean;
    usesBoolClass?: boolean;
    usesClassMark?: boolean;
    /** The names the code calls a renamed helper by (`_szMerge$1`). */
    helperAliases?: readonly string[];
}

/** Result of runtime helper import injection. */
export interface NextRuntimeImportInjectionResult {
    code: string;
    injected: NextRuntimeHelper[];
}

/** Runtime helpers grouped by their package entry while preserving global order. */
export interface RuntimeHelperGroups {
    readonly all: NextRuntimeHelper[];
    readonly barrel: NextRuntimeHelper[];
    readonly merge: NextRuntimeHelper[];
}

/**
 * Collect compiler runtime helpers and assign slim-safe merge helpers to the
 * compiler-free entry.
 *
 * @param usage Runtime helper usage flags.
 * @returns Stable helper order plus package-entry groups.
 */
export function runtimeHelperGroupsFromUsage(usage: NextRuntimeImportUsage): RuntimeHelperGroups {
    const slim =
        usage.usesSzPart === true &&
        usage.szPartArgsProvable === true &&
        usage.usesRuntime !== true &&
        usage.usesMerge !== true;
    const groups: RuntimeHelperGroups = { all: [], barrel: [], merge: [] };
    const append = (helper: NextRuntimeHelper, toMerge = false): void => {
        groups.all.push(helper);
        (toMerge ? groups.merge : groups.barrel).push(helper);
    };
    if (usage.usesRuntime) append('_sz');
    if (usage.usesMerge) append('_szMerge');
    if (usage.usesSzcn) append('_szcn', slim);
    if (usage.usesSzPart) append('_szPart', slim);
    if (usage.usesSzvPick) append('__szvPick');
    if (usage.usesSzvPick1) append('__szvPick1');
    if (usage.usesColorVar) append('__szColorVar');
    if (usage.usesSpacingVar) append('__szSpacingVar');
    if (usage.usesUnitVar) append('__szUnitVar');
    if (usage.usesFactorVar) append('__szFactorVar');
    if (usage.usesBoolClass) append('__szBoolClass');
    if (usage.usesClassMark) append('__szCss');
    return groups;
}

/**
 * The name the code calls `helper` by: the engine renames a helper whose own
 * name the module spells to `helper$k`.
 *
 * @param helper A runtime helper.
 * @param aliases The aliases the transform reported.
 * @returns Its alias, or undefined when the code calls it by its own name.
 */
export function helperAlias(helper: string, aliases: readonly string[] = []): string | undefined {
    return aliases.find(alias => alias.slice(0, alias.lastIndexOf('$')) === helper);
}

/**
 * The import specifier for `helper`, bound to the name the code calls it by.
 *
 * @param helper A runtime helper.
 * @param aliases The aliases the transform reported.
 * @returns `helper`, or `helper as alias` for a renamed one.
 */
export function helperSpecifier(helper: string, aliases: readonly string[] = []): string {
    const alias = helperAlias(helper, aliases);
    return alias === undefined ? helper : `${helper} as ${alias}`;
}

/** Helpers that lower an sz object in the browser, and so need the prefix. */
const OBJECT_LOWERING_HELPERS: ReadonlySet<string> = new Set<NextRuntimeHelper>([
    '_sz',
    '_szMerge',
    '_szPart',
]);

/**
 * The calls an author imports that lower an sz object in the browser: `szr`
 * is the public name of `_sz`, and the compiler leaves such a call as written.
 */
const AUTHOR_LOWERING_CALLS: ReadonlySet<string> = new Set(['szr', ...OBJECT_LOWERING_HELPERS]);

/** What a lane knows of the module it writes a registration into. */
export interface RuntimeModuleContext {
    /** The module's path; its extension and package type settle the format. */
    readonly file?: string;
    /** The format, when the lane loads every module one way (Vite: `esm`). */
    readonly format?: 'esm' | 'cjs';
    /** The engine artifact the build names, for the parse that reads the module. */
    readonly parser?: EngineArtifact;
}

/** The engine artifact a build names, as `build.parser` names it. */
export type EngineArtifact = NonNullable<ScanModuleLinksOptions['parser']>;

/** The local name the registration is imported under, clear of any author binding. */
const CLASS_PREFIX_REGISTRATION = '__szRegisterClassPrefix';

/**
 * Register the Tailwind prefix in a module that lowers an sz object at runtime.
 *
 * The browser cannot read the project's stylesheet, so the build writes the
 * prefix into the module beside the runtime import every lane already adds,
 * or beside the author's own import, `require()` or `import()` of `szr`. A module whose helpers only join
 * class strings lowers nothing and registers nothing, and a project with no
 * prefix gets exactly the code it got before.
 *
 * @param code Module code with its runtime imports in place.
 * @param groups The runtime helpers the module imports from the barrel entry.
 * @param groups.barrel Helper names imported from `@csszyx/runtime` itself.
 * @param classPrefix The prefix the project's stylesheet sets, or null.
 * @param module Where the module comes from, so the registration is written
 *        in the format it is loaded in.
 * @returns The code, with the registration when one is needed.
 */
export function registerRuntimeClassPrefix(
    code: string,
    groups: { readonly barrel: readonly string[] },
    classPrefix: string | null,
    module: RuntimeModuleContext = {},
): string {
    const statically = groups.barrel.some(helper => OBJECT_LOWERING_HELPERS.has(helper));
    // The engine's own parse, at most once and only when needed: it tells a
    // statement from text that spells one in a comment, string or template.
    let facts: ModuleLinks | undefined;
    const filename = module.file === undefined ? 'module.js' : moduleIdPath(module.file);
    const parsed = (): ModuleLinks =>
        (facts ??= scanModuleLinks([{ filename, source: code }], {
            moduleFacts: true,
            parser: module.parser,
        })[0] as ModuleLinks);
    // A parse that stopped early may have missed the call, and a registration
    // the module does not need costs one import, where a missing one costs
    // every class the runtime lowers.
    const lowers =
        statically ||
        (code.includes('csszyx') &&
            (parsed().parseFailed ||
                reachesAuthorRuntimeCall(parsed().loads, AUTHOR_LOWERING_CALLS)));
    if (!lowers || code.includes(`${CLASS_PREFIX_REGISTRATION}(`)) {
        return code;
    }
    // In the module's own format, whatever reached the runtime: a CommonJS
    // file may load it with `import()`, where an `import` statement is a syntax
    // error, and an ES module may `require` it through `createRequire`.
    const format = module.format ?? moduleFormatOf(module.file, () => parsed().moduleSyntax);
    const binding =
        format === 'cjs'
            ? `const { registerSzClassPrefix: ${CLASS_PREFIX_REGISTRATION} } = require('@csszyx/runtime');`
            : `import { registerSzClassPrefix as ${CLASS_PREFIX_REGISTRATION} } from '@csszyx/runtime';`;
    // Imports hoist, so a call placed with them still runs after every one.
    return insertRuntimeImport(
        code,
        `${binding}\n${CLASS_PREFIX_REGISTRATION}(${JSON.stringify(classPrefix)});\n`,
    );
}

/**
 * Inject missing `@csszyx/runtime` helper imports while preserving directives.
 *
 * @param code Transformed source code.
 * @param usage Runtime helper usage flags.
 * @param classPrefix The Tailwind prefix to register for runtime lowering, or null.
 * @param module Where the module comes from, which settles the format a
 *        registration is written in, and the engine artifact the build names.
 * @returns Code plus the helper names injected by this pass.
 */
export function injectNextRuntimeImports(
    code: string,
    usage: NextRuntimeImportUsage,
    classPrefix: string | null = null,
    module: RuntimeModuleContext = {},
): NextRuntimeImportInjectionResult {
    // Same slim rule as the vite/webpack hook: provably string-only _szPart
    // arguments route the merge helpers through the compiler-free entry.
    const groups = runtimeHelperGroupsFromUsage(usage);
    const injected = injectHelperImports(code, groups, usage.helperAliases);
    return {
        ...injected,
        code: registerRuntimeClassPrefix(injected.code, groups, classPrefix, module),
    };
}

/**
 * Inject the helper imports a module is missing.
 *
 * @param code Transformed source code.
 * @param groups The runtime helpers the module uses.
 * @param aliases The names the code calls a renamed helper by.
 * @returns Code plus the helper names injected by this pass.
 */
function injectHelperImports(
    code: string,
    groups: RuntimeHelperGroups,
    aliases: readonly string[] = [],
): NextRuntimeImportInjectionResult {
    const helpers = groups.all;
    if (helpers.length === 0) {
        return { code, injected: [] };
    }

    const hasRuntimeImport = code.includes('@csszyx/runtime');
    const missing = hasRuntimeImport
        ? helpers.filter(
              helper => !importsRuntimeHelper(code, helper, helperAlias(helper, aliases)),
          )
        : helpers;
    const specifiers = (names: readonly NextRuntimeHelper[]): string =>
        names.map(helper => helperSpecifier(helper, aliases)).join(', ');
    if (missing.length === 0) {
        return { code, injected: [] };
    }

    if (groups.merge.length > 0) {
        const mergeHelpers = missing.filter(helper => groups.merge.includes(helper));
        const barrelHelpers = missing.filter(helper => groups.barrel.includes(helper));
        let next =
            mergeHelpers.length > 0
                ? insertRuntimeImport(
                      code,
                      `import { ${specifiers(mergeHelpers)} } from '@csszyx/runtime/merge';\n`,
                  )
                : code;
        if (barrelHelpers.length > 0) {
            next = insertRuntimeImport(
                next,
                `import { ${specifiers(barrelHelpers)} } from '@csszyx/runtime';\n`,
            );
        }
        return { code: next, injected: missing };
    }

    return {
        code: insertRuntimeImport(
            code,
            `import { ${specifiers(missing)} } from '@csszyx/runtime';\n`,
        ),
        injected: missing,
    };
}

/**
 *
 * @param code
 * @param importStmt
 */
function insertRuntimeImport(code: string, importStmt: string): string {
    return insertAfterUseDirective(code, importStmt);
}
