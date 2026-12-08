/**
 * Reading the `--imported-static-sz` pair of the Next commands.
 *
 * @module
 */

/**
 * The `importedStaticSz` flag, only when the command line wrote it.
 *
 * cac reads `--no-imported-static-sz` as a default of `true`, so the value
 * alone cannot tell a flag from its absence; `csszyx.config` sets the key
 * over the flag, and an unwritten flag must not read as disagreeing with it.
 * cac also accepts the camelCase spellings, so those count as written too.
 *
 * @param value - The value cac parsed.
 * @param argv - The command line.
 * @returns The value, or undefined when neither flag was written.
 */
export function givenImportedStaticSz(
    value: boolean | undefined,
    argv: readonly string[],
): boolean | undefined {
    const written = argv.some(arg =>
        /^--(no-)?(imported-static-sz|importedStaticSz)(=|$)/.test(arg),
    );
    return written ? value : undefined;
}
