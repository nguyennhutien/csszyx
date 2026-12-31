/**
 * The one form of `szv` this server teaches, in the places an assistant reads:
 * the server's instructions, the prompts and `csszyx_compile_preview`.
 *
 * Stated once: an assistant copies the first spelling it meets, and a factory
 * called in `sz` renders correctly while adding the object lowering to the
 * bundle, so nothing on the page tells it the spelling was the heavy one.
 *
 * @module
 */

/** The one place a factory is called. */
const SZV_WRAPPER =
    '`const buttonCls = (selection?: Parameters<typeof buttonSz>[0]) => szr(buttonSz(selection))`';

/** The rule, short enough for the instructions a client keeps in context. */
export const SZV_RULE =
    'Component variants: declare them once with `szv`, call the factory only inside one wrapper, ' +
    `${SZV_WRAPPER}, ` +
    'and write `className={buttonCls({ size })}`, or `className={szcn(buttonCls({ size }), className)}` ' +
    'when the caller may pass a class. The wrapper takes the selection only, and `szcn` joins its result, not `szr`. ' +
    'Never write `sz={buttonSz(…)}` or `sz={[buttonSz(…), …]}`.';

/** A whole component in that form, which compiles to a table of class strings. */
export const SZV_EXAMPLE = `import { szcn, szr, szv } from 'csszyx';
import type { ReactNode } from 'react';

const buttonSz = szv({
  base: { display: 'inline-flex', items: 'center', rounded: 'md' },
  variants: {
    intent: {
      primary: { bg: 'blue-600', color: 'white' },
      outline: { border: true, borderColor: 'gray-300' },
    },
    size: { sm: { h: 9, px: 3, text: 'sm' }, lg: { h: 11, px: 8, text: 'base' } },
    state: { idle: {}, loading: { opacity: 50, cursor: 'wait' } },
  },
  defaultVariants: { intent: 'primary', size: 'sm', state: 'idle' },
});
export const buttonCls = (selection?: Parameters<typeof buttonSz>[0]) => szr(buttonSz(selection));

type ButtonLook = NonNullable<Parameters<typeof buttonSz>[0]>;
type ButtonProps = Omit<ButtonLook, 'state'> & {
  loading?: boolean;
  className?: string;
  children?: ReactNode;
};

export function Button({ intent, size, loading, className, children }: ButtonProps) {
  const state = loading ? 'loading' : 'idle';
  return (
    <button className={szcn(buttonCls({ intent, size, state }), className)}>{children}</button>
  );
}`;

/** What keeps a config in the table. */
export const SZV_CONFIG_RULES =
    'Set each CSS property in one dimension only: never in both `base` and a variant, nor in two dimensions. ' +
    'Make a condition a dimension (`state: { idle, loading }`), use `color` for a text colour and `text` for a text size, ' +
    'and write every row as an object literal in the config.';

/** What made a module load the object lowering; more than one may hold. */
export interface LoweringCauses {
    /** A `szr` holds a factory whose config the build could not read. */
    configFails: boolean;
    /** The module declares a `szv` factory, whose config may have no table. */
    declaresFactory: boolean;
    /** It reads `szr` from the full entry, where objects may still reach it. */
    szrTakesObjects: boolean;
    /** An `sz` attribute holds a value the build could not settle. */
    openSz: boolean;
}

/**
 * What to say beside a preview whose module lowers sz objects in the browser:
 * the cost, then what to change for each cause it has.
 *
 * Each cause has its own text because the assistant acts on it: a text for a
 * cause the module does not have starts a rewrite that cannot clear the note.
 *
 * @param causes - What loads the lowering.
 * @returns The note.
 */
export function loweringNote(causes: LoweringCauses): string {
    const notes = [
        'This module lowers sz objects in the browser, which adds about 16 KB gzipped to an app once.',
    ];
    if (causes.configFails) {
        // Such a factory keeps `szr` on the full entry by itself.
        notes.push(`The config of a \`szv\` factory does not compile. ${SZV_CONFIG_RULES}`);
    } else if (causes.szrTakesObjects) {
        notes.push(
            '`szr` takes only literal strings, conditions on them, or one `szv` factory call whose config compiles, and the file may not name it in other ' +
                'text: join a prop or a function call with `szcn`, and import the wrapper of a factory of another file.',
        );
        if (causes.declaresFactory) {
            // A config the build read reports nothing when it gets no table, so
            // the result cannot say whether that is the cause.
            notes.push(SZV_CONFIG_RULES);
        }
    }
    if (causes.openSz) {
        // The result does not say which function a call in `sz` names, so the
        // text covers a factory, its wrapper, and a value that stays.
        notes.push(
            'An `sz` that forwards a class, a slot or a runtime value is supported and has this cost. ' +
                `A \`szv\` factory or its wrapper goes in \`className\` instead: ${SZV_WRAPPER}, ` +
                'then `className={szcn(buttonCls({ size }), className)}`.',
        );
    }
    return notes.join(' ');
}
