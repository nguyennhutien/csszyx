/**
 * What the `SzProps` type declares, read by TypeScript itself: the keys, which
 * of them hold styles, and the keywords and numbers each one names.
 *
 * The type is the one list of `sz` spellings that `tsc` holds a project to, so
 * the editor data is generated from it and the gate reads it the same way.
 */
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

const SZ_PROPS = resolve(
    dirname(fileURLToPath(import.meta.url)),
    '../../compiler/src/types/sz-props.ts',
);

/** @param {ts.Type} type @returns {readonly ts.Type[]} The members of a union, or the type. */
const membersOf = type => (type.isUnion() ? type.types : [type]);

/**
 * @param {ts.TypeChecker} checker - The program's checker.
 * @param {readonly ts.Type[]} members - The members of a key's type.
 * @returns {boolean} Whether one of them is the `{ color, op }` object.
 */
const takesColorObject = (checker, members) =>
    members.some(member => {
        const names = checker.getPropertiesOfType(member).map(({ name }) => name);
        return names.length === 2 && names.includes('color') && names.includes('op');
    });

/**
 * @param {ts.TypeChecker} checker - The program's checker.
 * @param {readonly ts.Type[]} members - The members of a key's type.
 * @returns {boolean} Whether one of them is an `sz` object, or a record of them.
 */
const holdsSzObject = (checker, members) =>
    members.some(
        member =>
            (member.flags & (ts.TypeFlags.Object | ts.TypeFlags.Intersection)) !== 0 &&
            (checker.getPropertyOfType(member, 'hover') !== undefined ||
                checker.getIndexInfoOfType(member, ts.IndexKind.String) !== undefined),
    );

/**
 * Reads every key `SzProps` declares by name.
 *
 * `keywords` leaves out the `!` forms, which every keyword has.
 *
 * @returns {Map<string, { keywords: string[], numbers: string[], holdsStyles: boolean,
 * takesColor: boolean, takesTrue: boolean }>}
 * The keys in declaration order.
 */
export const readSzType = () => {
    const program = ts.createProgram([SZ_PROPS], {
        strict: true,
        noEmit: true,
        skipLibCheck: true,
        module: ts.ModuleKind.ESNext,
        moduleResolution: ts.ModuleResolutionKind.Bundler,
        target: ts.ScriptTarget.ES2022,
        types: [],
    });
    const checker = program.getTypeChecker();
    const exported = checker.getExportsOfModule(
        checker.getSymbolAtLocation(program.getSourceFile(SZ_PROPS)),
    );
    const szProps = checker.getDeclaredTypeOfSymbol(
        exported.find(({ name }) => name === 'SzProps'),
    );
    return new Map(
        checker.getPropertiesOfType(szProps).map(property => {
            const members = membersOf(
                checker.getNonNullableType(checker.getTypeOfSymbol(property)),
            );
            return [
                property.name,
                {
                    keywords: members
                        .filter(member => member.isStringLiteral())
                        .map(({ value }) => value)
                        .filter(value => !value.endsWith('!')),
                    numbers: members
                        .filter(member => member.isNumberLiteral())
                        .map(({ value }) => String(value)),
                    holdsStyles: holdsSzObject(checker, members),
                    takesColor: takesColorObject(checker, members),
                    takesTrue: members.some(
                        ({ flags }) => (flags & ts.TypeFlags.BooleanLike) !== 0,
                    ),
                },
            ];
        }),
    );
};
