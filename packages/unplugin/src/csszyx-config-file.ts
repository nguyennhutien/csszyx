/**
 * Loading `csszyx.config.{ts,mts,js,mjs}` and handing its policy to the lanes
 * that cannot load it.
 *
 * Node's own `import()` reads every name: Node `^22.18 || >=24.11` strips
 * TypeScript types natively, so no bundler or transpiler is involved. One case
 * needs help, measured on Node 24.18: outside a `"type": "module"` package a
 * `.ts` or `.js` file is CommonJS to Node, and the config every project is
 * told to write uses `export default`. Under `"type": "commonjs"` `import()`
 * throws "Cannot use import statement outside a module"; with no `"type"` it
 * loads, but Node prints `MODULE_TYPELESS_PACKAGE_JSON` advising
 * `"type": "module"`, which would break a CommonJS app. So when the nearest
 * package.json is not `"type": "module"` and the file is written as an ES
 * module, the loader imports the same text under an `.mts`/`.mjs` name written
 * beside the original — so its relative imports and packages resolve from the
 * same place — and removes it again. Vite loads its own config the same way.
 *
 * The Turbopack loader and jest run synchronously and never import TypeScript,
 * so `csszyx next prebuild`/`watch` resolve the policy into
 * `.csszyx/diagnostic-policy.json`, the way they write `merge-table.json`, and
 * those lanes read it with {@link readDiagnosticPolicyState}.
 *
 * @module csszyx-config-file
 */
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { maskJsComments } from '@csszyx/tailwind-oracle/js-lexer';
import { atomicWriteFileSync } from './atomic-write.js';
import { diagnosticMessage } from './diagnostic-message.js';
import {
    configProblemMessage,
    createDiagnosticPolicy,
    type DiagnosticConfigProblem,
    type DiagnosticPolicy,
    type DiagnosticPolicyState,
    readCsszyxFileConfig,
} from './diagnostic-policy.js';
import type { DiagnosticPolicyInput } from './diagnostic-policy-inputs.js';
import { hasModuleSyntax, isModulePackage } from './module-syntax.js';
import { samePath } from './path-case.js';

/** Every name the config file can have, in the order they are looked for. */
export const CSSZYX_CONFIG_FILE_NAMES = [
    'csszyx.config.ts',
    'csszyx.config.mts',
    'csszyx.config.js',
    'csszyx.config.mjs',
] as const;

/** The state file the Turbopack loader and jest read, under `.csszyx/`. */
export const DIAGNOSTIC_POLICY_STATE_FILE = 'diagnostic-policy.json';

/**
 * The state file holding `importedStaticSz`, under `.csszyx/`.
 *
 * Kept apart from the levels: the Turbopack loader declares it for every
 * module that reads a provider, and a file rewritten for a change of level
 * would re-run them all.
 */
export const IMPORTED_STATIC_SZ_STATE_FILE = 'imported-static-sz.json';

/** The format of {@link IMPORTED_STATIC_SZ_STATE_FILE}, written and read. */
const IMPORTED_STATIC_SZ_STATE_FORMAT = 1;

/**
 * The format of the policy state file this version reads.
 *
 * The reader's own number, not the writer's (`DIAGNOSTIC_POLICY_FORMAT` in
 * `diagnostic-policy.ts`): a test holds the two equal within a release, and a
 * file another release wrote is refused with a line naming the command that
 * writes it again, instead of being read as the levels it does not hold.
 */
export const DIAGNOSTIC_POLICY_READ_FORMAT = 2;

/** Each project and format already said to be unread, so it is said once. */
const unreadStateFormats = new Set<string>();

/**
 * Whether a parsed state file is of the format this version reads.
 *
 * A file of another number is said once per project and number; one without
 * a number is not a state file of any format, and is passed over in silence
 * like a file that does not parse.
 *
 * @param root - The project root.
 * @param state - The parsed file.
 * @param state.format - Its format number, as written.
 * @returns True when its levels can be read.
 */
export function isReadableDiagnosticPolicyState(
    root: string,
    state: { format?: unknown },
): boolean {
    if (state.format === DIAGNOSTIC_POLICY_READ_FORMAT) return true;
    const key = `${path.resolve(root)}\0${String(state.format)}`;
    if (typeof state.format === 'number' && !unreadStateFormats.has(key)) {
        unreadStateFormats.add(key);
        console.warn(
            diagnosticMessage(
                'policy-state-format-skew',
                { format: state.format, expected: DIAGNOSTIC_POLICY_READ_FORMAT },
                `.csszyx/${DIAGNOSTIC_POLICY_STATE_FILE}`,
            ),
        );
    }
    return false;
}

/** The config file a project has, and any others it holds that are not read. */
export interface FoundConfigFile {
    /** Absolute path of the file that is read. */
    file: string;
    /** Names of the other config files present, which are not read. */
    ignored: string[];
}

/**
 * Find the project's config file.
 *
 * @param root - The project root.
 * @returns The file read and the ones left unread, or null when there is none.
 */
export function findCsszyxConfigFile(root: string): FoundConfigFile | null {
    const present = CSSZYX_CONFIG_FILE_NAMES.filter(name => existsSync(path.join(root, name)));
    const [first, ...ignored] = present;
    return first === undefined ? null : { file: path.join(root, first), ignored };
}

/**
 * Every path a project's config file can have, present or not: what a session
 * watches so that creating, editing or deleting any of them is seen.
 *
 * @param root - The project root.
 * @returns Absolute paths, in the order they are looked for.
 */
export function csszyxConfigFilePaths(root: string): string[] {
    return CSSZYX_CONFIG_FILE_NAMES.map(name => path.join(root, name));
}

/**
 * Whether a path a watcher reported is one of the project's config file names.
 *
 * Compared by the rule of the file system the project lives on: where it
 * folds case, `C:\App\csszyx.config.ts` and `c:\app\CSSZYX.config.ts` are
 * one file, as Node's own lookup of the name reads them.
 *
 * @param root - The project root.
 * @param file - The reported path.
 * @returns True for `csszyx.config.*` at the root, false for anything else.
 */
export function isCsszyxConfigFile(root: string, file: string): boolean {
    const resolved = path.resolve(file);
    return csszyxConfigFilePaths(root).some(name => samePath(root, name, resolved));
}

/** Imports a module by URL; Node's `import()` unless a caller substitutes one. */
export type ModuleImporter = (url: string) => Promise<unknown>;

/**
 * Node's own `import()`.
 *
 * @param url - A `file:` URL.
 * @returns The module namespace.
 */
const nativeImport: ModuleImporter = url => import(/* turbopackIgnore: true */ url);

/** The ES-module twin of each name that Node may read as CommonJS. */
const ESM_TWIN: Readonly<Record<string, string>> = { '.ts': '.mts', '.js': '.mjs' };

/**
 * The name a new config file gets in a project: one Node reads as an ES
 * module whatever the package type, so `export default` loads without Node
 * advising `"type": "module"` — `.ts`/`.js` in an ES-module package,
 * `.mts`/`.mjs` everywhere else.
 *
 * @param root - The project root.
 * @param options - What the project is written in.
 * @param options.typescript - Whether the project uses TypeScript.
 * @returns The file name, such as `csszyx.config.mts`.
 */
export function csszyxConfigFileNameFor(root: string, options: { typescript: boolean }): string {
    const esm = isModulePackage(root);
    if (options.typescript) return esm ? 'csszyx.config.ts' : 'csszyx.config.mts';
    return esm ? 'csszyx.config.js' : 'csszyx.config.mjs';
}

/**
 * The URL a config is imported from directly. It carries the file's mtime, so
 * a config edited during a dev session is read again rather than served from
 * the module cache.
 *
 * @param file - Absolute path.
 * @returns The URL.
 */
function versionedUrl(file: string): string {
    return `${pathToFileURL(file).href}?mtime=${statSync(file).mtimeMs}`;
}

/** The write errors of a directory the loader may not write into. */
const UNWRITABLE = new Set(['EACCES', 'EPERM', 'EROFS']);

/**
 * Import the same text under a name Node reads as an ES module, beside the
 * original, and remove it again.
 *
 * The name is unique per call — process id plus random bytes, and `wx` refuses
 * an existing file — so two loads in one process never share, and remove,
 * each other's copy. In a directory that cannot be written (a read-only
 * checkout or mount) the original is imported instead: Node may print its own
 * advice about the package type, and the config still loads.
 *
 * @param file - Absolute path of the config.
 * @param text - Its text.
 * @param twin - The ES-module extension.
 * @param importModule - The importer.
 * @returns The module namespace.
 */
async function importCopy(
    file: string,
    text: string,
    twin: string,
    importModule: ModuleImporter,
): Promise<unknown> {
    const unique = `${Date.now()}-${process.pid}-${randomBytes(4).toString('hex')}`;
    const copy = `${file}.timestamp-${unique}${twin}`;
    try {
        writeFileSync(copy, text, { flag: 'wx' });
    } catch (error) {
        if (UNWRITABLE.has((error as NodeJS.ErrnoException).code ?? '')) {
            return importModule(versionedUrl(file));
        }
        throw error;
    }
    try {
        return await importModule(pathToFileURL(copy).href);
    } finally {
        rmSync(copy, { force: true });
    }
}

/**
 * Import a config file, as an ES module when Node would read it as CommonJS.
 *
 * A file whose ES syntax {@link hasModuleSyntax} did not recognise is still
 * retried from a copy when Node throws a `SyntaxError` for it.
 *
 * @param file - Absolute path.
 * @param importModule - The importer.
 * @returns The module namespace.
 */
async function importConfig(file: string, importModule: ModuleImporter): Promise<unknown> {
    const twin = ESM_TWIN[path.extname(file)];
    if (twin === undefined) return importModule(versionedUrl(file));
    const text = readFileSync(file, 'utf8');
    if (!isModulePackage(path.dirname(file)) && hasModuleSyntax(text)) {
        return importCopy(file, text, twin, importModule);
    }
    try {
        return await importModule(versionedUrl(file));
    } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
    }
    return importCopy(file, text, twin, importModule);
}

/**
 * The file `csszyx init` 0.17 and earlier wrote: plugin options typed with
 * `CsszyxConfig`, in TypeScript syntax even into `csszyx.config.js`. Matched
 * on the code with comments removed and whitespace squeezed out around
 * punctuation, so either quote, any spacing, a trailing comma and optional
 * semicolons are still the template: a copy a formatter rewrote is one.
 */
const OLD_INIT_TEMPLATE_HEAD = /^import type\{CsszyxConfig,?\}from ?(['"])csszyx\1;?/;
/** The declaration that follows the import, up to the object's opening brace. */
const OLD_INIT_TEMPLATE_DECLARATION = 'const config:CsszyxConfig={';
/** The end of the template, after the object's closing brace. */
const OLD_INIT_TEMPLATE_TAIL = /\};?export default config;?$/;

/** Longer than any copy of the template; such a file is someone's code. */
const OLD_INIT_TEMPLATE_MAX_LENGTH = 65_536;

/**
 * Whether braces close in order and never close one that was not opened, so
 * the text between the template's own braces is one object, not two
 * statements around a `};`.
 *
 * @param body - The text inside the object literal.
 * @returns True when it is balanced.
 */
function hasBalancedBraces(body: string): boolean {
    let depth = 0;
    for (const char of body) {
        if (char === '{') depth++;
        else if (char === '}' && --depth < 0) return false;
    }
    return depth === 0;
}

/**
 * Whether a config file's text is the one an older `csszyx init` wrote,
 * unchanged in shape and setting no `diagnostics`.
 *
 * Nothing read that file, so it never failed anyone; now the file is
 * imported, its TypeScript syntax does not load as `.js`, and failing `check`
 * over it would turn a file the project never configured into a red CI. Any
 * other file that fails to load stays an error: its levels were meant.
 * `csszyx init` replaces this file and keeps any other.
 *
 * @param text - The file's text.
 * @returns True for the old template.
 */
export function isLegacyInitTemplate(text: string): boolean {
    if (text.length > OLD_INIT_TEMPLATE_MAX_LENGTH) return false;
    const code = maskJsComments(text, { jsx: false })
        .replace(/\s+/g, ' ')
        .replace(/ ?([,:;={}]) ?/g, '$1')
        .trim();
    const head = OLD_INIT_TEMPLATE_HEAD.exec(code);
    if (head === null) return false;
    const rest = code.slice(head[0].length).trimStart();
    if (!rest.startsWith(OLD_INIT_TEMPLATE_DECLARATION)) return false;
    const object = rest.slice(OLD_INIT_TEMPLATE_DECLARATION.length);
    const tail = OLD_INIT_TEMPLATE_TAIL.exec(object);
    if (tail === null) return false;
    const body = object.slice(0, tail.index);
    return hasBalancedBraces(body) && !body.includes('diagnostics');
}

/**
 * Whether the config file is the old `csszyx init` template.
 *
 * @param file - Absolute path.
 * @returns True for the old template; false for a file it cannot read.
 */
function isOldInitTemplate(file: string): boolean {
    try {
        return isLegacyInitTemplate(readFileSync(file, 'utf8'));
    } catch {
        return false;
    }
}

/**
 * TypeScript-only syntax a `.js` or `.mjs` config may hold: a type import or
 * export, an interface or type alias, a typed declaration, `satisfies` or
 * `as const`.
 */
const TYPESCRIPT_SYNTAX: readonly RegExp[] = [
    /^[ \t]*(?:import|export)[ \t]+type\b/m,
    /^[ \t]*(?:export[ \t]+)?(?:interface|type)[ \t]+[\w$]+[ \t]*[<={]/m,
    /\b(?:const|let|var)[ \t]+[\w$]+[ \t]*:[ \t]*[\w${[]/,
    /\bsatisfies[ \t]+[\w$]/,
    /\bas[ \t]+const\b/,
];

/**
 * What may follow the config's path where an error names it: the name of its
 * ES-module copy, the query that busts the module cache, and a line and
 * column.
 */
const AFTER_CONFIG_PATH = /^(?:\.timestamp-[\w-]+\.m[jt]s)?(?:\?[^\s:)]*)?(?::(\d+)(?::(\d+))?)?/;

/**
 * Name the config the way the user knows it wherever an error's text names
 * it, by URL or path, as itself or as its ES-module copy.
 *
 * @param text - Error text: a message or a stack.
 * @param file - Absolute path of the config.
 * @returns The text with each mention as the file name, and the first
 * `name:line[:column]` it names, or null.
 */
function namingUserFile(text: string, file: string): { text: string; location: string | null } {
    const name = path.basename(file);
    const spellings = [pathToFileURL(file).href, file];
    let out = '';
    let rest = text;
    let location: string | null = null;
    for (;;) {
        const found = spellings
            .map(spelling => ({ spelling, index: rest.indexOf(spelling) }))
            .filter(hit => hit.index !== -1)
            .sort((a, b) => a.index - b.index)[0];
        if (found === undefined) return { text: out + rest, location };
        const after = rest.slice(found.index + found.spelling.length);
        // Every part is optional, so this always matches, if only nothing.
        const [suffix, line, column] = AFTER_CONFIG_PATH.exec(after) as RegExpExecArray;
        const position = [line, column].filter(part => part !== undefined).join(':');
        const at = position === '' ? name : `${name}:${position}`;
        if (position !== '') location ??= at;
        out += rest.slice(0, found.index) + at;
        rest = after.slice(suffix.length);
    }
}

/**
 * Why a config did not load, in the user's terms: the first line of the
 * error with the ES-module copy named as the user's file, and the line and
 * column of the file's own stack frame when the error has one; with the name
 * to rename it to when a JavaScript file failed on TypeScript syntax.
 *
 * @param error - What the import threw.
 * @param file - Absolute path of the config.
 * @returns The reason, and the rename when there is one.
 */
function loadFailure(error: unknown, file: string): { reason: string; renameTo?: string } {
    const name = path.basename(file);
    const message = error instanceof Error ? error.message : String(error);
    let reason = namingUserFile(message.split('\n')[0] as string, file).text;
    // Node's SyntaxError for a module names no file; a runtime error does.
    const location =
        error instanceof Error ? namingUserFile(error.stack ?? '', file).location : null;
    if (location !== null) reason += ` (at ${location})`;
    if (error instanceof SyntaxError && /\.m?js$/.test(name) && looksLikeTypeScript(file)) {
        return {
            reason,
            renameTo: csszyxConfigFileNameFor(path.dirname(file), { typescript: true }),
        };
    }
    return { reason };
}

/**
 * Whether a file's code holds TypeScript-only syntax.
 *
 * @param file - Absolute path.
 * @returns True when it does; false for a file it cannot read.
 */
function looksLikeTypeScript(file: string): boolean {
    try {
        const code = maskJsComments(readFileSync(file, 'utf8'), { jsx: false });
        return TYPESCRIPT_SYNTAX.some(syntax => syntax.test(code));
    } catch {
        return false;
    }
}

/** What loading a project's config produced. */
export interface LoadedDiagnosticPolicy {
    /** Absolute path of the config read, or null when the project has none. */
    file: string | null;
    /** The policy; the defaults when there is no file or it did not load. */
    policy: DiagnosticPolicy;
    /** Everything wrong with the file, `error` first in the order found. */
    problems: DiagnosticConfigProblem[];
}

/**
 * Load the project's config and build its diagnostic policy.
 *
 * Never throws: a config that does not load is an `error` problem and the
 * defaults apply, so each caller decides what a broken config costs — `check`
 * fails the run, a build prints the problem and carries on. So is one with no
 * default export. The file an older `csszyx init` wrote, which does not load,
 * is only a `warning`: see {@link isOldInitTemplate}.
 *
 * @param root - The project root.
 * @param importModule - The importer; Node's `import()` by default.
 * @returns The file, the policy and the problems.
 */
export async function loadDiagnosticPolicy(
    root: string,
    importModule: ModuleImporter = nativeImport,
): Promise<LoadedDiagnosticPolicy> {
    const found = findCsszyxConfigFile(root);
    if (found === null) return { file: null, policy: createDiagnosticPolicy(), problems: [] };
    const name = path.basename(found.file);
    const problems: DiagnosticConfigProblem[] = found.ignored.map(ignored => ({
        severity: 'warning',
        path: ignored,
        message: configProblemMessage('config-file-duplicate', { read: name }),
    }));
    let module: unknown;
    try {
        module = await importConfig(found.file, importModule);
    } catch (error) {
        const { reason, renameTo } = loadFailure(error, found.file);
        problems.unshift(
            isOldInitTemplate(found.file)
                ? {
                      severity: 'warning',
                      path: name,
                      message: configProblemMessage('config-unloadable', {
                          form: 'legacy-template',
                          reason,
                      }),
                      fileIgnored: true,
                  }
                : {
                      severity: 'error',
                      path: name,
                      message: configProblemMessage('config-unloadable', {
                          form: renameTo === undefined ? 'load' : 'typescript-in-js',
                          reason,
                          renameTo,
                      }),
                      fileIgnored: true,
                  },
        );
        return { file: found.file, policy: createDiagnosticPolicy(), problems };
    }
    const exported = (module as { default?: unknown }).default;
    if (exported === undefined) {
        // `export const config = …` loads cleanly and sets nothing.
        problems.unshift({
            severity: 'error',
            path: name,
            message: configProblemMessage('config-no-default-export', {}),
            fileIgnored: true,
        });
        return { file: found.file, policy: createDiagnosticPolicy(), problems };
    }
    const read = readCsszyxFileConfig(exported);
    return {
        file: found.file,
        policy: createDiagnosticPolicy(read.config, read.options),
        problems: [...read.problems, ...problems],
    };
}

/**
 * Where the policy state file lives for a project.
 *
 * @param root - The project root.
 * @returns Absolute path.
 */
export function diagnosticPolicyStatePath(root: string): string {
    return path.join(root, '.csszyx', DIAGNOSTIC_POLICY_STATE_FILE);
}

/**
 * Where the `importedStaticSz` state file lives for a project.
 *
 * @param root - The project root.
 * @returns Absolute path.
 */
export function importedStaticSzStatePath(root: string): string {
    return path.join(root, '.csszyx', IMPORTED_STATIC_SZ_STATE_FILE);
}

/** What the state file holds: the policy, and the files it was resolved from. */
export interface DiagnosticPolicyStateFile extends DiagnosticPolicyState {
    /**
     * Every file the config load read, the config first, as they stood before
     * it ran; empty when the project has no config. A lane trusts the levels
     * only while each is unchanged.
     */
    inputs: DiagnosticPolicyInput[];
}

/**
 * Write the policy for the lanes that cannot load the config, when it changed.
 *
 * The levels and `importedStaticSz` go to two files, each rewritten only
 * when its own content changed: Turbopack re-runs every module that depends
 * on a file when it changes, and the modules that depend on each differ.
 * The key file is written first, so a levels file that cannot be written
 * leaves the value the safelist was written with.
 *
 * @param root - The project root.
 * @param policy - The resolved policy.
 * @param inputs - The files the load read, from `diagnosticPolicyInputs`
 *        taken before it ran; none for a project without a config.
 * @returns Whether the file was written.
 */
export function writeDiagnosticPolicyState(
    root: string,
    policy: DiagnosticPolicy,
    inputs: readonly DiagnosticPolicyInput[] = [],
): boolean {
    const { options, ...levels } = policy.toJSON();
    const key = writeWhenChanged(importedStaticSzStatePath(root), {
        format: IMPORTED_STATIC_SZ_STATE_FORMAT,
        importedStaticSz: options?.importedStaticSz,
    });
    const state: DiagnosticPolicyStateFile = { ...levels, inputs: [...inputs] };
    return writeWhenChanged(diagnosticPolicyStatePath(root), state) || key;
}

/**
 * Write a value as JSON, unless the file already holds exactly that.
 *
 * @param target - The file.
 * @param value - The value.
 * @returns Whether the file was written.
 * @throws The fs error, its `path` set to `target` when Node left it unset
 *         (a read of a directory), so a caller can name the file.
 */
function writeWhenChanged(target: string, value: unknown): boolean {
    const text = `${JSON.stringify(value)}\n`;
    try {
        if (existsSync(target) && readFileSync(target, 'utf8') === text) return false;
        atomicWriteFileSync(target, text);
    } catch (error) {
        (error as NodeJS.ErrnoException).path ??= target;
        throw error;
    }
    return true;
}

/**
 * Read the `importedStaticSz` a Next command wrote from `csszyx.config`.
 *
 * Unset for a missing, unreadable or other-format file, and when the config
 * sets none: then the loader option or the default applies, as nothing
 * wrote a safelist from the config either.
 *
 * @param root - The project root.
 * @returns The value, or `undefined` when none was written.
 */
export function readImportedStaticSzState(root: string): boolean | undefined {
    try {
        const state = JSON.parse(readFileSync(importedStaticSzStatePath(root), 'utf8'));
        return state?.format === IMPORTED_STATIC_SZ_STATE_FORMAT &&
            typeof state.importedStaticSz === 'boolean'
            ? state.importedStaticSz
            : undefined;
    } catch {
        return undefined;
    }
}

/**
 * Read the policy a Next command wrote.
 *
 * A missing, unreadable or other-format file gives the defaults. The file
 * holds the levels only; `importedStaticSz` is read from its own file
 * ({@link readImportedStaticSzState}). A file of another format is said
 * once ({@link isReadableDiagnosticPolicyState}).
 *
 * @param root - The project root.
 * @returns The policy.
 */
export function readDiagnosticPolicyState(root: string): DiagnosticPolicy {
    let state: Partial<DiagnosticPolicyState> | null;
    try {
        state = JSON.parse(readFileSync(diagnosticPolicyStatePath(root), 'utf8'));
    } catch {
        return createDiagnosticPolicy();
    }
    if (
        typeof state !== 'object' ||
        state === null ||
        !isReadableDiagnosticPolicyState(root, state)
    ) {
        return createDiagnosticPolicy();
    }
    return diagnosticPolicyFromState(state);
}

/**
 * Build the policy a {@link DiagnosticPolicy.toJSON} record describes.
 *
 * @param state - The parsed record.
 * @returns The policy; the defaults for another format.
 */
export function diagnosticPolicyFromState(state: Partial<DiagnosticPolicyState>): DiagnosticPolicy {
    if (state.format !== DIAGNOSTIC_POLICY_READ_FORMAT) return createDiagnosticPolicy();
    const read = readCsszyxFileConfig({ ...state.options, diagnostics: state.config });
    return createDiagnosticPolicy(read.config, read.options);
}
