#!/usr/bin/env node
/**
 * @csszyx/mcp-server — Model Context Protocol server for csszyx.
 *
 * Enables AI agents (Cursor, Windsurf, Claude Desktop, Cline) to natively
 * understand and generate csszyx sz props.
 *
 * Architecture follows Tier-1 Proxy patterns:
 * - 8 Stateless Sandbox tools (no destructive edits)
 * - 3 Reference Data Endpoints
 * - Unified Single Source of Truth via @csszyx/compiler and @csszyx/unplugin
 *
 * @module
 */

import { realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
    CallToolRequestSchema,
    GetPromptRequestSchema,
    ListPromptsRequestSchema,
    ListResourcesRequestSchema,
    ListToolsRequestSchema,
    ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';

const _require = createRequire(import.meta.url);
const packageJson = _require(
    path.resolve(fileURLToPath(import.meta.url), '../../package.json'),
) as { version: string };
const VERSION = packageJson.version;

import {
    compilerInstructions,
    installedCompilerVersion,
    withCompilerVersions,
} from './compiler-version.js';
import { getPrompt, listPrompts } from './prompts/index.js';
import { listResources, readResource } from './resources/index.js';
import { SZV_RULE } from './szv-form.js';
import { batchSchema, handleBatch } from './tools/batch.js';
import { compilePreviewSchema, handleCompilePreview } from './tools/compile-preview.js';
import { expandSchema, handleExpand } from './tools/expand.js';
import { handleLookup, lookupSchema } from './tools/lookup.js';
import { handleMigrate, migrateSchema } from './tools/migrate.js';
import { handleReverse, reverseSchema } from './tools/reverse.js';
import { handleTheme, themeSchema } from './tools/theme.js';
import { handleValidateInProject, validateSchema } from './tools/validate.js';

// ============================================================================
// SERVER INIT
// ============================================================================

/** The compiler that answers, beside this file, and the one the project has. */
const COMPILER_VERSIONS = {
    answering: installedCompilerVersion(path.dirname(fileURLToPath(import.meta.url))),
    project: installedCompilerVersion(process.cwd()),
};

export const server = new McpServer(
    {
        name: 'csszyx-mcp-server',
        version: VERSION,
    },
    {
        instructions: `${compilerInstructions(COMPILER_VERSIONS)}\n\n${SZV_RULE}`,
        capabilities: {
            tools: {},
            resources: {},
            prompts: {},
        },
    },
);

// ============================================================================
// TOOL DEFINITIONS
// ============================================================================

/** @internal Used by csszyx's own packages; not a stable API. */
export const TOOLS = [
    {
        name: 'csszyx_expand',
        description:
            'Expand ONE csszyx sz object into a Tailwind CSS className string. Use this for a single component or quick lookup. For multiple objects at once, use csszyx_batch instead.',
        inputSchema: {
            type: 'object' as const,
            properties: {
                sz: {
                    type: 'object' as const,
                    description:
                        "The sz prop object. Example: { p: 4, bg: 'blue-500', hover: { bg: 'blue-700' } }",
                },
            },
            required: ['sz'],
        },
    },
    {
        name: 'csszyx_reverse',
        description:
            'Convert a Tailwind CSS class string into a csszyx sz object. Input: class string. Output: structured sz object, unrecognized classes, and roundTrip — the object compiled back to classes, with ok=false when that differs from the input. Do not use an answer whose roundTrip.ok is false.',
        inputSchema: {
            type: 'object' as const,
            properties: {
                classes: {
                    type: 'string' as const,
                    description:
                        'Tailwind CSS class string. Example: "p-4 bg-blue-500 hover:text-white"',
                },
            },
            required: ['classes'],
        },
    },
    {
        name: 'csszyx_validate',
        description:
            "Validate a csszyx sz object for correctness. Detects unknown props, wrong types, deprecated CSS property names, and suggests fixes. Also asks the Tailwind stylesheets of the project the server runs in whether an `_` in a value is read as a space (`underscore-space`); `underscoreNote` says when they could not be asked. Each class is asked of that Tailwind too: one it serves no CSS for is a `dead-class` error on the entry that writes it. `valid` covers the classes only when `classesUnchecked` is absent; pass `file` for the config's per-file overrides.",
        inputSchema: {
            type: 'object' as const,
            properties: {
                sz: {
                    type: 'object' as const,
                    description:
                        'The sz prop object to validate. Example: { padding: 4, bg: "blue-500" }',
                },
                file: {
                    type: 'string' as const,
                    description:
                        "The file the object is written in, for csszyx.config's per-file overrides.",
                },
            },
            required: ['sz'],
        },
    },
    {
        name: 'csszyx_lookup',
        description:
            'Look up how a CSS property or a variant maps to csszyx sz syntax. Search by CSS property name, sz key, variant name (hover, focus-visible, has, group), or keyword. Also takes the key an `unknown-key` report names, as written (`transformGpu`) or as its words (`transform gpu`). Returns sz key, Tailwind prefix, and usage examples with the class each one writes.',
        inputSchema: {
            type: 'object' as const,
            properties: {
                query: {
                    type: 'string' as const,
                    description:
                        'CSS property name, sz key, search term, or a key a report called unknown. Examples: "background-color", "bg", "padding", "flex-direction", "transformGpu"',
                },
            },
            required: ['query'],
        },
    },
    {
        name: 'csszyx_migrate',
        description:
            'Transform JSX/TSX code from Tailwind className attributes to csszyx sz props. Handles static strings, clsx/cn calls, ternary expressions, and template literals. Optionally pass a customMap (parsed .csszyx-todo.json) to resolve custom class names, and injectTodos to annotate unrecognized classes.',
        inputSchema: {
            type: 'object' as const,
            properties: {
                code: {
                    type: 'string' as const,
                    description:
                        'JSX/TSX code snippet. Example: \'<div className="p-4 bg-blue-500" />\'',
                },
                customMap: {
                    type: 'object' as const,
                    description:
                        'Parsed .csszyx-todo.json map. Values per entry: sz object | Tailwind string | "sz:keep" | "sz:remove" | "sz:todo" | null | false.',
                },
                injectTodos: {
                    type: 'boolean' as const,
                    description:
                        'If true, inserts {/* @sz-todo: ... */} comments above elements with unrecognized classes.',
                },
            },
            required: ['code'],
        },
    },
    {
        name: 'csszyx_batch',
        description:
            'Expand MULTIPLE sz objects into Tailwind class strings in one call. Use when you need to process an array of components. For a single object, use csszyx_expand instead.',
        inputSchema: {
            type: 'object' as const,
            properties: {
                items: {
                    type: 'array' as const,
                    items: { type: 'object' as const },
                    description:
                        "Array of sz objects. Example: [{ p: 4 }, { m: 2, bg: 'red-500' }]",
                },
            },
            required: ['items'],
        },
    },
    {
        name: 'csszyx_theme',
        description:
            'Extract @theme CSS custom properties from Tailwind CSS file content. Categorizes variables by type: colors, fonts, spacing, breakpoints.',
        inputSchema: {
            type: 'object' as const,
            properties: {
                css: {
                    type: 'string' as const,
                    description: 'CSS file content containing @theme blocks',
                },
            },
            required: ['css'],
        },
    },
    {
        name: 'csszyx_compile_preview',
        description:
            'Compile a whole SOURCE MODULE and report what csszyx made of it: the rewritten code, the classes, the diagnostics, and the runtime helpers left over. Use this when the question is about the code AROUND the sz prop — whether a szv factory precompiles into a table of class strings (`__szvPick` or the class string in the code, no `loweringNote`), whether a value stays dynamic, whether a key is unknown. For a bare sz object, use csszyx_expand instead.',
        inputSchema: {
            type: 'object' as const,
            properties: {
                source: {
                    type: 'string' as const,
                    description:
                        'A source module, including its imports and component. Example: export const A = () => <div sz={{ p: 4 }} />;',
                },
                filename: {
                    type: 'string' as const,
                    description:
                        'Filename to attribute diagnostics to. The extension selects the parser, so use .tsx for JSX. Defaults to preview.tsx.',
                },
                classPrefix: {
                    type: 'string' as const,
                    description:
                        'The Tailwind prefix to compile with, e.g. "tw" for @import "tailwindcss" prefix(tw). Leave it out to use the prefix the stylesheets of the project the server runs in set; pass it when the project is elsewhere or to override that.',
                },
            },
            required: ['source'],
        },
    },
];

// ============================================================================
// TOOL HANDLER ROUTING
// ============================================================================

/** A tool's handler; `csszyx_reverse` answers asynchronously, as it may compile the project's stylesheets. */
type ToolHandler = (
    args: Record<string, unknown>,
) => ReturnType<typeof handleExpand> | Promise<ReturnType<typeof handleExpand>>;

const TOOL_HANDLERS: Record<
    string,
    { schema: { parse: (a: unknown) => unknown }; handler: ToolHandler }
> = {
    csszyx_expand: { schema: expandSchema, handler: handleExpand as ToolHandler },
    csszyx_reverse: { schema: reverseSchema, handler: handleReverse as ToolHandler },
    csszyx_validate: { schema: validateSchema, handler: handleValidateInProject as ToolHandler },
    csszyx_lookup: { schema: lookupSchema, handler: handleLookup as ToolHandler },
    csszyx_migrate: { schema: migrateSchema, handler: handleMigrate as ToolHandler },
    csszyx_batch: { schema: batchSchema, handler: handleBatch as ToolHandler },
    csszyx_theme: { schema: themeSchema, handler: handleTheme as ToolHandler },
    csszyx_compile_preview: {
        schema: compilePreviewSchema,
        handler: handleCompilePreview as ToolHandler,
    },
};

// The low-level request handlers intentionally preserve the established wire
// contract while the non-deprecated McpServer owns lifecycle and transport.
server.server.setRequestHandler(ListToolsRequestSchema, () => {
    return { tools: TOOLS };
});

server.server.setRequestHandler(CallToolRequestSchema, async request => {
    const { name, arguments: args } = request.params;
    const entry = TOOL_HANDLERS[name];

    if (!entry) {
        throw new Error(
            `Unknown tool: ${name}. Available: ${Object.keys(TOOL_HANDLERS).join(', ')}`,
        );
    }

    try {
        const validated = entry.schema.parse(args);
        return withCompilerVersions(
            await entry.handler(validated as Record<string, unknown>),
            COMPILER_VERSIONS,
        );
    } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error);
        return {
            content: [{ type: 'text' as const, text: `Error in ${name}: ${message}` }],
            isError: true,
        };
    }
});

server.server.setRequestHandler(ListResourcesRequestSchema, () => {
    return { resources: listResources() };
});

server.server.setRequestHandler(ReadResourceRequestSchema, request => {
    try {
        return readResource(request.params.uri);
    } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`Resource error: ${message}`);
    }
});

server.server.setRequestHandler(ListPromptsRequestSchema, () => {
    return { prompts: listPrompts() };
});

server.server.setRequestHandler(GetPromptRequestSchema, request => {
    try {
        return getPrompt(
            request.params.name,
            (request.params.arguments ?? {}) as Record<string, string>,
        );
    } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`Prompt error: ${message}`);
    }
});

// ============================================================================
// MAIN
// ============================================================================

/**
 *
 */
/**
 * Handle conventional `--version` / `--help` flags by printing diagnostics to
 * stdout and exiting, WITHOUT starting the stdio server. Lets a host or a human
 * separate a server/package failure from an MCP attachment failure without having
 * to speak JSON-RPC. Returns true when a flag was handled (caller should not start
 * the server).
 *
 * @param argv - process arguments (`process.argv.slice(2)`).
 * @returns whether a flag was handled.
 * @internal Used by csszyx's own packages; not a stable API.
 */
export function handleCliFlags(argv: string[]): boolean {
    if (argv.includes('--version') || argv.includes('-v')) {
        console.log(VERSION);
        return true;
    }
    if (argv.includes('--help') || argv.includes('-h')) {
        console.log(
            [
                `csszyx MCP Server v${VERSION}`,
                '',
                'Usage: csszyx-mcp            start the MCP server on stdio (JSON-RPC)',
                '       csszyx-mcp --version  print the version and exit',
                '       csszyx-mcp --help     print this help and exit',
                '',
                `Exposes ${TOOLS.length} tools, ${listResources().length} resources, ${listPrompts().length} prompts.`,
                '',
                'Health probe (no extra deps) — a clean initialize over stdio:',
                `  echo '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"probe","version":"0"}}}' | csszyx-mcp`,
                'A JSON-RPC result on stdout means the server/package is healthy; then',
                'the problem is the host MCP attachment, not csszyx.',
            ].join('\n'),
        );
        return true;
    }
    return false;
}

/**
 *
 */
async function main(): Promise<void> {
    if (handleCliFlags(process.argv.slice(2))) {
        return;
    }
    const transport = new StdioServerTransport();
    await server.connect(transport);
    console.error(`csszyx MCP Server v${VERSION} running on stdio`);
    console.error(
        `  Tools: ${TOOLS.length} | Resources: ${listResources().length} | Prompts: ${listPrompts().length}`,
    );
}

/**
 * Only start the stdio server when this module is the process entry point, not
 * when a test imports it to exercise the handlers in-process. realpath so the
 * bin symlink (node_modules/.bin/csszyx-mcp) still resolves to this module.
 * @returns Whether this module was run directly.
 * @internal Used by csszyx's own packages; not a stable API.
 */
export function isEntrypoint(): boolean {
    const invoked = process.argv[1];
    if (!invoked) return false;
    try {
        return realpathSync(invoked) === fileURLToPath(import.meta.url);
    } catch {
        return false;
    }
}

/**
 * Start the server when this module is the process entry point; a failure to
 * start is named and exits 1.
 *
 * @param entry - Whether this module is the entry point.
 * @param start - What starts the server; the stdio server by default.
 * @internal Used by csszyx's own packages; not a stable API.
 */
export async function startWhenEntrypoint(
    entry: boolean,
    start: () => Promise<void> = main,
): Promise<void> {
    if (!entry) return;
    try {
        await start();
    } catch (error) {
        console.error('Server error:', error);
        process.exit(1);
    }
}

await startWhenEntrypoint(isEntrypoint());
