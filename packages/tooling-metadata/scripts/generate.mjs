import { readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';
import {
    BOOLEAN_SHORTHANDS,
    KNOWN_SPECIAL_PROPERTIES,
    KNOWN_VARIANTS,
    MASK_SIDES,
    MIGRATION_NOTES,
    NEGATIVE_ALLOWED,
    PROPERTY_MAP,
    SHADOW_SIZE_KEYS,
    SPECIAL_VARIANTS,
    SUGGESTION_MAP,
} from '../../compiler/src/transform-core.ts';
import { readSzType } from './sz-type.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const outputPath = resolve(here, '../src/tooling.generated.ts');
const check = process.argv.includes('--check');

/**
 * The theme categories the compiler's types read, named as the generated
 * declaration names them: `type CT_Animations = CustomTheme extends
 * { animations: infer T } ? T : never` is the category `animations`. Read from
 * the aliases so a namespace the types take reaches editors with no second list.
 */
const readThemeTypeCategories = (sourceFile, aliases) => {
    const categories = new Map();
    for (const [name, type] of aliases) {
        if (
            !ts.isConditionalTypeNode(type) ||
            !ts.isTypeReferenceNode(type.checkType) ||
            type.checkType.typeName.getText(sourceFile) !== 'CustomTheme' ||
            !ts.isTypeLiteralNode(type.extendsType)
        )
            continue;
        const [member] = type.extendsType.members;
        if (member && ts.isPropertySignature(member) && ts.isIdentifier(member.name)) {
            categories.set(name, member.name.text);
        }
    }
    if (categories.size === 0) throw new Error('sz-props.ts declares no `CustomTheme` category');
    return categories;
};

/** Derive theme-fed properties from the compiler's public type graph. */
const readThemeValueProperties = async validPropertyKeys => {
    const source = await readFile(resolve(here, '../../compiler/src/types/sz-props.ts'), 'utf8');
    const sourceFile = ts.createSourceFile('sz-props.ts', source, ts.ScriptTarget.Latest, true);
    const aliases = new Map();
    for (const statement of sourceFile.statements) {
        if (ts.isTypeAliasDeclaration(statement)) aliases.set(statement.name.text, statement.type);
    }
    const themeTypeCategories = readThemeTypeCategories(sourceFile, aliases);

    const categoriesFor = (node, seen = new Set()) => {
        const categories = new Set();
        const visit = child => {
            if (ts.isTypeReferenceNode(child) && ts.isIdentifier(child.typeName)) {
                const name = child.typeName.text;
                const category = themeTypeCategories.get(name);
                if (category) categories.add(category);
                const alias = aliases.get(name);
                if (alias && !seen.has(name)) {
                    const nextSeen = new Set(seen).add(name);
                    for (const nested of categoriesFor(alias, nextSeen)) categories.add(nested);
                }
            }
            ts.forEachChild(child, visit);
        };
        visit(node);
        return categories;
    };

    const properties = Object.fromEntries(
        [...themeTypeCategories.values()].map(category => [category, new Set()]),
    );
    for (const statement of sourceFile.statements) {
        if (!ts.isInterfaceDeclaration(statement) || !statement.name.text.endsWith('Props'))
            continue;
        for (const member of statement.members) {
            if (!ts.isPropertySignature(member) || !member.type || !member.name) continue;
            const name =
                ts.isIdentifier(member.name) || ts.isStringLiteral(member.name)
                    ? member.name.text
                    : null;
            if (!name || !validPropertyKeys.has(name)) continue;
            for (const category of categoriesFor(member.type)) properties[category].add(name);
        }
    }
    return Object.fromEntries(
        Object.entries(properties).map(([category, values]) => [category, [...values].sort()]),
    );
};

/** Read the top-level VALUE_SUGGESTIONS keys without executing the module.
 * value-suggestions.ts sits in a commonjs package, so importing it from this
 * ESM script hits loader interop edge cases; parsing its AST is hermetic. */
const readValueSuggestionKeys = async () => {
    const source = await readFile(resolve(here, '../src/value-suggestions.ts'), 'utf8');
    const sourceFile = ts.createSourceFile('value-suggestions.ts', source, ts.ScriptTarget.Latest);
    const keys = [];
    for (const statement of sourceFile.statements) {
        if (!ts.isVariableStatement(statement)) continue;
        for (const declaration of statement.declarationList.declarations) {
            if (
                !ts.isIdentifier(declaration.name) ||
                declaration.name.text !== 'VALUE_SUGGESTIONS' ||
                !declaration.initializer ||
                !ts.isObjectLiteralExpression(declaration.initializer)
            )
                continue;
            for (const property of declaration.initializer.properties) {
                if (!ts.isPropertyAssignment(property)) continue;
                if (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name))
                    keys.push(property.name.text);
            }
        }
    }
    return keys;
};

// Drift gate: every curated value key must be a real sz key, or its suggestions
// are dead (never surface at a value slot). Runs in both generate and --check.
const validKeys = new Set([...Object.keys(PROPERTY_MAP), ...BOOLEAN_SHORTHANDS]);
const orphanKeys = (await readValueSuggestionKeys()).filter(
    key => !validKeys.has(key) && !KNOWN_SPECIAL_PROPERTIES.has(key),
);
if (orphanKeys.length > 0) {
    throw new Error(
        `value-suggestions.ts keys that name no sz property (dead suggestions): ${orphanKeys.join(', ')}`,
    );
}

const themeValueProperties = await readThemeValueProperties(validKeys);

// The keys an editor offers are the ones the type declares: the property map's
// order first, then the variants, then what only the type names.
const szType = readSzType();
const typedKeys = [
    ...new Set([
        ...Object.keys(PROPERTY_MAP),
        ...[...KNOWN_SPECIAL_PROPERTIES].sort(),
        ...[...BOOLEAN_SHORTHANDS].sort(),
        ...[...KNOWN_VARIANTS].sort(),
        ...szType.keys(),
    ]),
].filter(key => szType.has(key));
const variantKeys = typedKeys.filter(key => szType.get(key).holdsStyles);
const propertyKeys = typedKeys.filter(key => !szType.get(key).holdsStyles);

// Keys that take the same values share one list; 28 colour keys take the same
// few hundred names, and the spacing keys one scale.
const valueGroups = new Map();
for (const key of typedKeys) {
    const { keywords, numbers } = szType.get(key);
    const values = [...keywords, ...numbers.sort((a, b) => Number(a) - Number(b))];
    if (values.length === 0) continue;
    const id = JSON.stringify(values);
    const group = valueGroups.get(id) ?? { keys: [], values };
    group.keys.push(key);
    valueGroups.set(id, group);
}

const serialize = value => JSON.stringify(value, null, 4);
const serializeFrozenRecord = value => {
    const entries = Object.entries(value).map(
        ([key, values]) =>
            `        ${key}: Object.freeze(${serialize(values).replaceAll('\n', '\n        ')}),`,
    );
    return `Object.freeze({\n${entries.join('\n')}\n    })`;
};
const generated = `/** GENERATED by packages/tooling-metadata/scripts/generate.mjs. */
export const METADATA_SCHEMA_VERSION = 1 as const;
export const PROPERTY_MAP = ${serialize(PROPERTY_MAP)} as const;
export const BOOLEAN_SHORTHANDS = ${serialize([...BOOLEAN_SHORTHANDS].sort())} as const;
/** Canonical properties lowered by dedicated compiler branches. */
export const KNOWN_SPECIAL_PROPERTIES = ${serialize([...KNOWN_SPECIAL_PROPERTIES].sort())} as const;
export const KNOWN_VARIANTS = ${serialize([...KNOWN_VARIANTS].sort())} as const;
/** Variants that take a nested KEY rather than a value: \`group: { hover: … }\`,
 * \`data: { active: … }\`. They live outside KNOWN_VARIANTS because the compiler
 * resolves them by descending, so a consumer that validates top-level keys
 * against KNOWN_VARIANTS alone reports every one of them as an unknown prop. */
export const SPECIAL_VARIANTS = ${serialize([...SPECIAL_VARIANTS].sort())} as const;
export const SUGGESTION_MAP = ${serialize(SUGGESTION_MAP)} as const;
/** Sides of the linear mask slot, in the compiler's order. Editor tooling
 * offers exactly these, so a side added to the compiler shows up without a
 * second list to remember. */
export const MASK_SIDES = ${serialize([...MASK_SIDES])} as const;
/** The keys whose \`{ size, op }\` object writes a shadow with its opacity,
 * in the compiler's order. */
export const SHADOW_SIZE_KEYS = ${serialize([...SHADOW_SIZE_KEYS])} as const;
/** Removed keys whose replacement is a SHAPE, not another key name — rendered
 * as "was removed: <note>", never through the did-you-mean template. */
export const MIGRATION_NOTES = ${serialize(MIGRATION_NOTES)} as const;
/** sz keys whose utility accepts a negative value (\`{ mt: '-4' }\` → \`-mt-4\`).
 * Derived from the compiler's NEGATIVE_ALLOWED, which is keyed by Tailwind
 * prefix; editors need the sz-key view to offer negative value completions. */
export const NEGATIVE_VALUE_KEYS = ${serialize(
    Object.keys(PROPERTY_MAP)
        .filter(key => NEGATIVE_ALLOWED.has(PROPERTY_MAP[key]))
        .sort(),
)} as const;
/** The keys \`SzProps\` declares that take a value. */
export const SZ_PROPERTY_KEYS: readonly string[] = ${serialize(propertyKeys)};
/** The keys \`SzProps\` declares that hold styles, or a record of them. */
export const SZ_VARIANT_KEYS: readonly string[] = ${serialize(variantKeys)};
/** The keys that take a \`{ color, op }\` object. */
export const COLOR_OBJECT_KEYS: readonly string[] = ${serialize(
    typedKeys.filter(key => szType.get(key).takesColor),
)};
/** The values the type names for each key, one list for the keys that share it. */
export const TYPE_VALUES: readonly {
    readonly keys: readonly string[];
    readonly values: readonly string[];
}[] = [
${[...valueGroups.values()].map(group => `    ${JSON.stringify(group)},`).join('\n')}
];
/** Generated-theme declaration categories understood by editor integrations. */
export type ThemeValueCategory = ${Object.keys(themeValueProperties)
    .map(category => `'${category}'`)
    .join(' | ')};
/** Canonical sz properties fed by each generated Tailwind theme namespace. */
export const THEME_VALUE_PROPERTIES: Readonly<Record<ThemeValueCategory, readonly string[]>> =
    ${serializeFrozenRecord(themeValueProperties)};
export { VALUE_SUGGESTIONS } from './value-suggestions';
`;

if (check) {
    const current = await readFile(outputPath, 'utf8').catch(() => '');
    if (current !== generated) {
        // Which line drifted, and both spellings of it. "Stale" alone leaves
        // the reader running the generator on a machine where it may not
        // reproduce, which is where this gate has cost the most time.
        const currentLines = current.split('\n');
        const generatedLines = generated.split('\n');
        const at = currentLines.findIndex((line, index) => line !== generatedLines[index]);
        const shown = at === -1 ? currentLines.length : at;
        throw new Error(
            `tooling metadata is stale; run pnpm --filter @csszyx/tooling-metadata generate\n` +
                `first difference at line ${shown + 1} of ${outputPath}\n` +
                `  committed:  ${JSON.stringify(currentLines[shown] ?? '<end of file>')}\n` +
                `  generated:  ${JSON.stringify(generatedLines[shown] ?? '<end of file>')}\n` +
                `  committed lines: ${currentLines.length}, generated lines: ${generatedLines.length}`,
        );
    }
} else {
    await writeFile(outputPath, generated);
}
