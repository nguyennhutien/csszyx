/* eslint-disable jsdoc/require-param-description, jsdoc/require-returns */
import type { SourceTransformResult, TransformSourceCodeOptions } from '@csszyx/compiler';
import { ensureRustTransformAvailable } from '@csszyx/compiler/engine';
import { transformRustUnrendered, transformWasmUnrendered } from '@csszyx/compiler/internal';
import { withPosixSeparators } from '@csszyx/compiler/posix-path';
import { JSX_SZ_ATTRIBUTE, jsxAttributes } from '@csszyx/tailwind-oracle';
import { startsInCode } from '@csszyx/tailwind-oracle/js-lexer';
import type { ResolvedCrossModuleEntries } from './cross-module-registry.js';
import { diagnosticError } from './diagnostic-message.js';
import { withCrossModuleStatics } from './next-cross-module.js';
import { projectRelative } from './path-case.js';
import {
    createTransformCacheKey,
    readTransformCache,
    type TransformCacheKeyInput,
    type TransformCacheProducer,
    writeTransformCache,
} from './transform-cache.js';

/** Parser mode supported by the Next Turbopack source transformer. */
export type NextSourceParserMode = 'rust' | 'wasm';

/** Inputs for one fail-closed source transform. */
export interface NextSourceTransformInput {
    source: string;
    filename: string;
    parserMode: NextSourceParserMode;
    compilerOptions?: TransformSourceCodeOptions;
    cacheRoot?: string;
    pluginVersion: string;
    compilerVersion: string;
    astBudget?: number;
}

/**
 * The compiler options a Next lane lowers one module with. The loader and the
 * prebuild both build them here: the prebuild's transform is cached and the
 * loader reads it back, so options that differ between them would serve the
 * loader output it did not ask for.
 *
 * `rootDir` names each diagnostic's file from the project root, as the Vite
 * and webpack lanes do; without it the header carried the absolute path.
 *
 * @param input - What the module is lowered with.
 * @param input.base - The lane's own compiler options.
 * @param input.statics - The cross-module values the module reads.
 * @param input.classPrefix - The project's Tailwind prefix, or null for none.
 * @param input.root - The project root.
 * @returns The options.
 */
export function nextCompilerOptions(input: {
    base: TransformSourceCodeOptions | undefined;
    statics: ResolvedCrossModuleEntries;
    classPrefix: string | null;
    root: string;
}): TransformSourceCodeOptions {
    return {
        ...withCrossModuleStatics(input.base, input.statics),
        classPrefix: input.classPrefix,
        rootDir: input.root,
    };
}

/** Result of one source transform plus cache metadata for loader diagnostics. */
export interface NextSourceTransformOutput {
    result: SourceTransformResult;
    cacheStatus: 'disabled' | 'hit' | 'miss' | 'write';
    producer: TransformCacheProducer;
}

/**
 * Transform one source module for the future Next Turbopack watcher/loader.
 *
 * This intentionally covers only the compiler source transform contract.
 * Runtime import injection, layout placeholders, and bundler-state collection
 * remain separate gates so the loader cannot accidentally claim full parity.
 *
 * @param input Source transform input.
 * @returns Transform result and cache metadata.
 */
export function transformNextSource(input: NextSourceTransformInput): NextSourceTransformOutput {
    // Null is a real answer: no stylesheet sets a prefix. Undefined means the
    // lane never asked, which only a lane csszyx forgot to wire can do.
    if (input.compilerOptions?.classPrefix === undefined) {
        throw diagnosticError('internal-error', {
            where: 'transformNextSource',
            detail: "a Next build asked the engine to transform a module before it read the project's Tailwind prefix",
        });
    }
    const filename = normalizeSourceFilename(input.filename);
    const producer: TransformCacheProducer = input.parserMode;
    const cacheInput = createNextSourceTransformCacheInput(input, filename, producer);

    if (input.parserMode === 'rust') {
        ensureRustTransformAvailable();
    }

    const cacheKey = input.cacheRoot ? createTransformCacheKey(cacheInput) : null;
    if (input.cacheRoot && cacheKey) {
        const cached = readTransformCache(input.cacheRoot, cacheInput, cacheKey);
        if (cached) {
            return { result: cached, cacheStatus: 'hit', producer };
        }
    }

    const result = runNextSourceTransform(input, filename);
    const rootDir = input.compilerOptions.rootDir;
    assertNoUnsafePassThrough(
        input.source,
        result.result,
        rootDir === undefined ? filename : projectRelative(rootDir, filename),
    );
    if (input.cacheRoot && cacheKey && result.producer === producer) {
        writeTransformCache(input.cacheRoot, cacheInput, result.result, cacheKey);
        return { ...result, cacheStatus: 'write' };
    }

    return { ...result, cacheStatus: input.cacheRoot ? 'miss' : 'disabled' };
}

/** The issues the engine reports on a module it hands back because it could not read it. */
const ENGINE_COULD_NOT_READ: ReadonlySet<string> = new Set([
    'parse-error',
    'nesting-depth',
    'ast-budget',
]);

/**
 * Stop on a module the transform could not read while it still holds an `sz`
 * attribute: passed through, it would ship an `sz` prop React renders as an
 * attribute, with no class at all.
 *
 * Two readers have to agree, because either alone can be wrong. The engine
 * says it could not read the module, but its gate only asks for the text
 * `sz`, so a module that spells `sz` in a string and is nested past the
 * limit carries the issue too. The lexer says the text holds an attribute in
 * code, but it has no JSX text state, so a backtick in JSX text can make a
 * template read as code in a module the engine read in full. A module only
 * one of them flags builds, and the engine's issue is still printed.
 *
 * @param source - The module as read.
 * @param result - What the transform returned.
 * @param file - The module, as its header names it.
 * @throws {CsszyxError} `next-sz-untransformed`.
 */
function assertNoUnsafePassThrough(
    source: string,
    result: SourceTransformResult,
    file: string,
): void {
    if (result.transformed || result.code !== source) {
        return;
    }
    if (!result.issues?.some(issue => ENGINE_COULD_NOT_READ.has(issue.code))) {
        return;
    }
    if (hasSzSyntax(source)) {
        throw diagnosticError('next-sz-untransformed', {}, { at: file });
    }
}

/**
 * Whether the module holds an `sz` JSX attribute outside its comments and
 * literals.
 *
 * The guard above asks it only of a module the compiler could not read, so
 * this asks the question the transform's own gate asks
 * (`JSX_SZ_ATTRIBUTE`, held to the engine's reading by
 * `jsx-attribute-cases.json`) and not a looser one: a name `sz` that is not
 * that attribute (`const sz = 12`, `data-sz`, an object key) is the
 * author's own, and stopping the build on it refused valid code. An
 * attribute is kept when its name is code, so `sz="p-4"` counts while the
 * same text inside a comment, a string or a regular expression does not.
 *
 * @param source - The module as read.
 * @returns True when an `sz` attribute is written in code.
 * @internal Exported for the shared source-reading cases.
 */
export function hasSzSyntax(source: string): boolean {
    const attributes = jsxAttributes(source, JSX_SZ_ATTRIBUTE);
    return (
        attributes.length > 0 &&
        startsInCode(
            source,
            attributes.map(attribute => attribute.start),
        ).length > 0
    );
}

/**
 *
 * @param input
 * @param filename
 */
function runNextSourceTransform(
    input: NextSourceTransformInput,
    filename: string,
): Pick<NextSourceTransformOutput, 'result' | 'producer'> {
    const compilerOptions = input.compilerOptions;
    if (input.parserMode === 'rust') {
        return {
            result: transformRustUnrendered(input.source, { ...compilerOptions, filename }),
            producer: 'rust',
        };
    }
    return {
        result: transformWasmUnrendered(input.source, { ...compilerOptions, filename }),
        producer: 'wasm',
    };
}

/**
 *
 * @param input
 * @param filename
 * @param producer
 */
function createNextSourceTransformCacheInput(
    input: NextSourceTransformInput,
    filename: string,
    producer: TransformCacheProducer,
): TransformCacheKeyInput {
    return {
        pluginVersion: input.pluginVersion,
        compilerVersion: input.compilerVersion,
        parserMode: input.parserMode,
        producer,
        astBudget: input.astBudget ?? input.compilerOptions?.astBudget,
        mangleVars: input.compilerOptions?.mangleVars,
        // A transform made under one Tailwind prefix emits classes a build under
        // another does not serve.
        classPrefix: input.compilerOptions?.classPrefix,
        mangleVarHoistMaxDepth: input.compilerOptions?.mangleVarHoistMaxDepth,
        globalVarAliases: input.compilerOptions?.globalVarAliases,
        // The registry slice this file was compiled against is part of its
        // identity. Without it an edited provider serves its importers the
        // cached output built from the value it used to have — the one failure
        // this lane refused to risk before it resolved anything at all.
        crossModuleStatics:
            input.compilerOptions?.crossModuleStatics === undefined
                ? undefined
                : JSON.stringify(input.compilerOptions.crossModuleStatics),
        crossModuleSzObjects:
            input.compilerOptions?.crossModuleSzObjects === undefined
                ? undefined
                : JSON.stringify(input.compilerOptions.crossModuleSzObjects),
        filename,
        source: input.source,
    };
}

/**
 *
 * @param filename
 */
function normalizeSourceFilename(filename: string): string {
    return withPosixSeparators(filename);
}
