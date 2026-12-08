/**
 * Which `importedStaticSz` a lane runs with, when `csszyx.config` and the
 * lane's own option may both set it (ADR 0043).
 *
 * Its own module because the bundler plugin and the Next lanes both read it,
 * and the plugin's entry must not load the Next resolver to do so.
 *
 * @module
 */
import { DEFAULT_IMPORTED_STATIC_SZ } from '@csszyx/types';

/**
 * The `importedStaticSz` a lane runs with: `csszyx.config`'s when the file
 * sets it, so every lane and `csszyx check` read one value (ADR 0043), else
 * the lane's own option, else the default.
 *
 * @param fromConfig - The value `csszyx.config` sets, if it sets one.
 * @param fromLane - The lane's own option, if it was set.
 * @returns Whether imported static sz objects are compiled.
 */
export function projectImportedStaticSz(
    fromConfig: boolean | undefined,
    fromLane: boolean | undefined,
): boolean {
    return fromConfig ?? fromLane ?? DEFAULT_IMPORTED_STATIC_SZ;
}

/**
 * The warning for a lane option `csszyx.config` overrides with another value.
 *
 * @param fromConfig - The value `csszyx.config` sets, if it sets one.
 * @param fromLane - The lane's own option, if it was set.
 * @param where - Where the lane's option is written, as the warning names it.
 * @returns The warning, or null when the two do not disagree.
 */
export function importedStaticSzConflictMessage(
    fromConfig: boolean | undefined,
    fromLane: boolean | undefined,
    where: string,
): string | null {
    if (fromConfig === undefined || fromLane === undefined || fromConfig === fromLane) return null;
    return (
        `[csszyx] \`importedStaticSz\` is \`${fromConfig}\` in csszyx.config and \`${fromLane}\` in ${where}, so csszyx.config's value applies.\n` +
        `  help: set it in csszyx.config only; every bundler lane and \`csszyx check\` read it from there.`
    );
}
