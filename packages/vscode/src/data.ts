/**
 * Static completion data derived from @csszyx/compiler metadata.
 * Built once at module load — all completion lookups are O(1) array reads.
 */

import {
    BOOLEAN_SHORTHANDS,
    MIGRATION_NOTES as GENERATED_MIGRATION_NOTES,
    SUGGESTION_MAP as GENERATED_SUGGESTION_MAP,
    objectKeyText,
    PROPERTY_MAP,
    SZ_PROPERTY_KEYS,
    SZ_VARIANT_KEYS,
    valueSuggestionsFor,
} from '@csszyx/tooling-metadata';
import * as vscode from 'vscode';

/** Widen generated literal keys for diagnostics fed by arbitrary user input. */
export const SUGGESTION_MAP: Readonly<Record<string, string>> = GENERATED_SUGGESTION_MAP;

/** Removed keys whose replacement is a shape, not a key name. */
export const MIGRATION_NOTES: Readonly<Record<string, string>> = GENERATED_MIGRATION_NOTES;

// ============================================================================
// PRE-BUILT COMPLETION ITEMS (built once at module load)
// ============================================================================

/**
 * Build a MarkdownString showing the Tailwind prefix for a sz prop.
 * @param tailwindPrefix - The Tailwind utility prefix (e.g. "bg", "p")
 * @returns Formatted MarkdownString for CompletionItem documentation
 */
function doc(tailwindPrefix: string): vscode.MarkdownString {
    const md = new vscode.MarkdownString(`**CSSzyx** → \`${tailwindPrefix}-*\``);
    md.isTrusted = true;
    return md;
}

const PREFIXES: Readonly<Record<string, string>> = PROPERTY_MAP;
const FLAGS: ReadonlySet<string> = new Set(BOOLEAN_SHORTHANDS);

/**
 * Build the completion item for one property key.
 * @param key - A key the `SzProps` type declares.
 * @returns The item, inserting `key: ,` with the cursor on the value.
 */
function propertyItem(key: string): vscode.CompletionItem {
    const prefix = PREFIXES[key];
    if (key === 'css') {
        const item = new vscode.CompletionItem(key, vscode.CompletionItemKind.Property);
        item.documentation = new vscode.MarkdownString(
            '**CSSzyx** arbitrary CSS escape hatch.\n\nAccepts any `CSS.Properties` key + CSS custom properties (`--*`).',
        );
        item.detail = 'sz arbitrary CSS';
        item.insertText = new vscode.SnippetString('css: { $1 },');
        return item;
    }
    if (prefix !== undefined) {
        const item = new vscode.CompletionItem(key, vscode.CompletionItemKind.Property);
        item.documentation = doc(prefix);
        item.detail = `sz prop → ${prefix}-*`;
        item.insertText = new vscode.SnippetString(`${key}: $1,`);
        return item;
    }
    if (FLAGS.has(key)) {
        const item = new vscode.CompletionItem(key, vscode.CompletionItemKind.Field);
        item.documentation = new vscode.MarkdownString(`**CSSzyx** boolean shorthand → \`${key}\``);
        item.detail = `sz boolean → ${key}`;
        item.insertText = new vscode.SnippetString(`${key}: true,`);
        return item;
    }
    // A property with its own lowering rather than a prefix.
    const item = new vscode.CompletionItem(key, vscode.CompletionItemKind.Property);
    item.documentation = new vscode.MarkdownString(`**CSSzyx** special sz prop → \`${key}\``);
    item.detail = 'sz prop';
    item.insertText = new vscode.SnippetString(`${objectKeyText(key)}: $1,`);
    return item;
}

/** CompletionItems for every property key the `SzProps` type declares. */
export const KEY_COMPLETIONS: vscode.CompletionItem[] = SZ_PROPERTY_KEYS.map(propertyItem);

/** CompletionItems for the keys inside a variant object like `hover: { | }`. */
export const VARIANT_KEY_COMPLETIONS: vscode.CompletionItem[] = SZ_PROPERTY_KEYS.filter(
    key => key !== 'css',
).map(propertyItem);

/** CompletionItems for top-level variant keys (hover, focus, sm, md, ...). */
export const TOP_LEVEL_VARIANT_COMPLETIONS: vscode.CompletionItem[] = SZ_VARIANT_KEYS.map(v => {
    const item = new vscode.CompletionItem(v, vscode.CompletionItemKind.Module);
    item.documentation = new vscode.MarkdownString(`**CSSzyx** variant → \`${v}:\` prefix`);
    item.detail = 'sz variant';
    item.insertText = new vscode.SnippetString(`${objectKeyText(v)}: { $1 },`);
    return item;
});

/**
 * Build value completion items for a given sz key.
 *
 * String values are labeled WITHOUT surrounding quotes (`center`, not `'center'`)
 * for a cleaner dropdown. The insertText keeps single quotes so a bare selection
 * still produces a valid JS object literal. The provider re-adjusts the
 * replacement range at completion time if the user has already typed a quote.
 * @param key - The sz prop key (e.g. "bg", "p")
 * @returns Array of CompletionItems, or empty array if no suggestions exist for this key
 */
export function getValueCompletions(key: string): vscode.CompletionItem[] {
    const values = valueSuggestionsFor(key);
    if (values.length === 0) {
        return [];
    }
    return values.map((v, index) => {
        const isNum = !Number.isNaN(Number(v)) && v !== '';
        const item = new vscode.CompletionItem(
            v,
            isNum ? vscode.CompletionItemKind.Value : vscode.CompletionItemKind.EnumMember,
        );
        item.insertText = isNum ? v : `'${v}'`;
        item.filterText = v;
        const detailValue = isNum ? v : `'${v}'`;
        item.detail = `${key}: ${detailValue}`;
        // Preserve the curated order (positives, then negatives) instead of
        // letting the client sort `-4` next to `4`: with an empty prefix the
        // dropdown should read as the natural positive scale. Padded so 10
        // sorts after 9.
        item.sortText = String(index).padStart(4, '0');
        return item;
    });
}

// Only re-exported, never read here, so they travel straight through rather
// than being imported into this module's scope first.
export {
    KNOWN_SPECIAL_PROPERTIES,
    KNOWN_VARIANTS,
    SPECIAL_VARIANTS,
} from '@csszyx/tooling-metadata';
// Export compiler data for use by diagnostic-provider and hover-provider
// Re-export for use by diagnostic-provider (avoids a second import of compiler/browser)
export { BOOLEAN_SHORTHANDS, PROPERTY_MAP, SZ_PROPERTY_KEYS, SZ_VARIANT_KEYS };
