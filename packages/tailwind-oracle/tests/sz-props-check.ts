/** Holds `sz` objects to the `SzProps` type, in one TypeScript program. */
import path from 'node:path';

import ts from 'typescript';

const REPO = path.resolve(import.meta.dirname, '../../..');
/** The virtual module that holds the objects, beside the type it imports. */
const PROBE = path.join(REPO, 'packages/compiler/src/__taught-spellings__.ts');

/**
 * What a project declares for the names the snippets use as its own: the
 * breakpoints and variants of its CSS, and one `@utility` it wrote.
 */
const PROJECT_TYPES = `import type { SzProps } from './types/sz-props.js';
declare module './types/sz-props.js' {
    interface VariantModifiers {
        tablet?: SzProps;
        tabletLarge?: SzProps;
        myVariant?: SzProps;
    }
    interface LayoutProps { tabActive?: boolean }
}`;

/** An `sz` object and where it comes from. */
export interface Taught {
    at: string;
    sz: object;
}

/**
 * Type-checks each object as an `SzProps`.
 *
 * The type checks each key on its own, so objects with no key in common are
 * first checked as one, which costs a fraction of one check per object. Only
 * when that finds something is each object checked alone: TypeScript names one
 * unknown key per object.
 *
 * @param taught - The objects.
 * @returns One line per object the type refuses, each object once.
 */
export function refusedBySzProps(taught: readonly Taught[]): string[] {
    return refusedOneByOne(merged(taught)).length === 0 ? [] : refusedOneByOne(taught);
}

/**
 * The objects as few objects, no key written twice in one. Linear in the keys.
 *
 * @param taught - The objects.
 * @returns Objects that hold every key and value of them.
 */
function merged(taught: readonly Taught[]): Taught[] {
    const groups: Taught[] = [];
    /** The first group each key is still free in. */
    const free = new Map<string, number>();
    for (const { sz } of taught) {
        const keys = Object.keys(sz);
        const group = Math.max(0, ...keys.map(key => free.get(key) ?? 0));
        groups[group] ??= { at: 'merged', sz: {} };
        Object.assign(groups[group].sz, sz);
        for (const key of keys) free.set(key, group + 1);
    }
    return groups;
}

/**
 * Type-checks each object as an `SzProps`, in a declaration of its own.
 *
 * @param taught - The objects.
 * @returns One line per object the type refuses, each object once.
 */
function refusedOneByOne(taught: readonly Taught[]): string[] {
    const head = PROJECT_TYPES.split('\n').length;
    const source = [
        PROJECT_TYPES,
        ...taught.map(
            ({ sz }, index) => `export const _${index}: SzProps = ${JSON.stringify(sz)};`,
        ),
    ].join('\n');
    const options: ts.CompilerOptions = {
        strict: true,
        noEmit: true,
        skipLibCheck: true,
        module: ts.ModuleKind.ESNext,
        moduleResolution: ts.ModuleResolutionKind.Bundler,
        target: ts.ScriptTarget.ES2022,
        types: [],
    };
    const host = ts.createCompilerHost(options);
    const { fileExists, readFile, getSourceFile } = host;
    host.fileExists = name => name === PROBE || fileExists(name);
    host.readFile = name => (name === PROBE ? source : readFile(name));
    host.getSourceFile = (name, languageVersion, ...rest) =>
        name === PROBE
            ? ts.createSourceFile(name, source, languageVersion, true)
            : getSourceFile(name, languageVersion, ...rest);
    const refused = new Map<string, string>();
    for (const { file, start, messageText } of ts.getPreEmitDiagnostics(
        ts.createProgram([PROBE], options, host),
    )) {
        const line = file?.getLineAndCharacterOfPosition(start ?? 0).line ?? 0;
        const row = file?.fileName === PROBE ? taught[line - head] : undefined;
        // A report outside the objects is a broken fixture, not a refusal.
        if (!row) throw new Error(ts.flattenDiagnosticMessageText(messageText, '\n'));
        const text = JSON.stringify(row.sz);
        if (!refused.has(text)) refused.set(text, `${text} (${row.at})`);
    }
    return [...refused.values()];
}
