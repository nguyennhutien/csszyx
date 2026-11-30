/**
 * A runtime class beside a built class of the same `dynamic()` call
 * (TASK-13.72).
 *
 * Injected rules come after Tailwind's in the cascade (unlayered, or in the
 * layer of an `important` stylesheet after the page's), so an injected `p-4`
 * beats a built `md:p-8` at every width. The build would
 * order `md:p-8` after `p-4`; so a built class of the call that Tailwind
 * orders after one of its runtime classes, on a property the two share, gets
 * a copy in the runtime sheet at its own place in the order, scoped to the
 * elements that carry the runtime class. A runtime class wins against a built
 * one of the same variant, and against any class from outside the call.
 */
import { declaredProperties, scopedCopyRule, variantKey } from './css-generator.js';
import { injectCopy } from './injector.js';
import { compareKeys } from './variants.js';

/**
 * Property roots that set the same box as another root: `top` is part of
 * `inset`, `row-gap` of `gap`, `place-*` of `align-*` and `justify-*`.
 */
const ROOT_ALIASES: ReadonlyMap<string, string> = new Map([
    ['top', 'inset'],
    ['right', 'inset'],
    ['bottom', 'inset'],
    ['left', 'inset'],
    ['row', 'gap'],
    ['column', 'gap'],
    ['justify', 'align'],
    ['place', 'align'],
]);

/**
 * The groups of properties a rule sets, so a shorthand and its longhands
 * (`padding`, `padding-inline`) fall in one. Wider than exact, on purpose: a
 * group too wide costs one copy, one too narrow a wrong cascade.
 *
 * @param cssRule - A generated rule.
 * @returns Its groups.
 */
function propertyGroups(cssRule: string): Set<string> {
    const groups = new Set<string>();
    for (const property of declaredProperties(cssRule)) {
        const name = property.startsWith('--tw-') ? property.slice(5) : property;
        const dash = name.indexOf('-');
        const root = dash === -1 ? name : name.slice(0, dash);
        groups.add(ROOT_ALIASES.get(root) ?? root);
    }
    return groups;
}

/** A runtime class of the call, with its rule. */
export interface RuntimeRule {
    className: string;
    rule: string;
}

/**
 * Copy each built class of a call that the build orders after one of its
 * runtime classes on a shared property.
 *
 * @param runtime - The call's injected classes that have a rule.
 * @param built - The call's built classes: as lowered, and the name the
 *   element carries.
 */
export function copyOutrankingBuilt(
    runtime: readonly RuntimeRule[],
    built: ReadonlyArray<readonly [className: string, name: string]>,
): void {
    if (runtime.length === 0 || built.length === 0) return;
    const sources = runtime.map(({ className, rule }) => ({
        className,
        key: variantKey(className),
        groups: propertyGroups(rule),
    }));
    for (const [className, name] of built) {
        const key = variantKey(className);
        for (const source of sources) {
            if (compareKeys(key, source.key) <= 0) continue;
            injectCopy(
                `${name} ${source.className}`,
                () => {
                    const rule = scopedCopyRule(className, name, source.className);
                    const shared = [...propertyGroups(rule)].some(group =>
                        source.groups.has(group),
                    );
                    return shared ? rule : '';
                },
                key,
            );
        }
    }
}
