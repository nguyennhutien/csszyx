# CSSzyx

> Object-syntax Tailwind CSS. Type-safe. Zero runtime. SSR-safe.

CSSzyx is a build-time CSS framework that transforms JSX `sz` props into Tailwind v4 utility classes. The compiler runs at build time — no runtime overhead in the browser.

## Install

```bash
npm install csszyx
```

### Vite

```js
// vite.config.ts
import csszyx from "csszyx/vite";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [
    ...csszyx(), // csszyx MUST come before tailwindcss
    tailwindcss(),
  ],
});
```

### Next.js (Webpack)

```js
// next.config.js
const csszyxWebpack = require("@csszyx/unplugin/webpack").default;

module.exports = {
  webpack(config) {
    config.plugins.unshift(csszyxWebpack());
    return config;
  },
};
```

## Core Syntax

### Basic usage

```tsx
// Before (Tailwind)
<div className="flex items-center p-4 bg-blue-500 rounded-lg" />

// After (CSSzyx)
<div sz={{ display: 'flex', items: 'center', p: 4, bg: 'blue-500', rounded: 'lg' }} />
```

The compiler transforms `sz` props → Tailwind classes at build time. The browser never sees `sz`.

### One key per property

Single-property props use their canonical key with a value — one way, no
aliases. display/position/visibility/isolation/textTransform/fontStyle/
fontSmoothing/decoration:

```tsx
<div
  sz={{
    display: "flex",
    position: "relative",
    visibility: "hidden",
    fontStyle: "italic",
  }}
/>
// → className="flex relative invisible italic"
```

Boolean aliases (`{ flex: true }`, `{ italic: true }`, `{ uppercase: true }`)
were **removed** — they emit nothing and warn; run `csszyx migrate` to rewrite.
Each property has exactly one key, so it can never be set twice in one object.

Genuinely on/off utilities — composite (`truncate`, `srOnly`), single-keyword
font-variant-numeric groups (`numOrdinal`, `numSlashedZero`), default-or-value
(`grow`, `ring`, `blur`), plugin (`container`, `prose`) — stay boolean.

### Arbitrary values

```tsx
<div sz={{ w: "333px", top: "-1px", bg: "#316ff6" }} />
// → className="w-[333px] top-[-1px] bg-[#316ff6]"
// Note: compiler auto-wraps in [] — no need to add them yourself

// A number is never wrapped. Off Tailwind's scale, a plain number (weight, flex factor,
// line-height ratio) takes brackets; a length, percent, angle or time takes its unit.
<div sz={{ grow: "[2.5]", weight: "[450]", p: "1.4rem", toPos: "12.5%" }} />
// → className="grow-[2.5] font-[450] p-[1.4rem] to-[12.5%]"

// Math as CSS writes it: a space on each side of + and - (* and / need none)
<div sz={{ w: "calc(100% - 2rem)", maxW: "min(100%, 40rem)" }} />
// → className="w-[calc(100%_-_2rem)] max-w-[min(100%,_40rem)]"
```

### CSS variables

```tsx
<div sz={{ color: "--ds-primary", p: "--spacing-4" }} />
// → className="text-(--ds-primary) p-(--spacing-4)"
// Plain --tokens use CSS-variable (); --functions(...) use arbitrary []

<div sz={{ text: "--spacing(4)" }} />
// → className="text-[--spacing(4)]"
```

### Color with opacity

```tsx
<div sz={{ bg: { color: 'blue-500', op: 50 } }} />
// → className="bg-blue-500/50"

// Hex/rgb/hsl values are auto-wrapped in brackets
<div sz={{ bg: { color: '#0d0d12', op: 90 } }} />
// → className="bg-[#0d0d12]/90"

// `op` is a percent from 0 to 100; off a quarter step it keeps its percent
<div sz={{ bg: { color: 'black', op: 7.3 } }} />
// → className="bg-black/[7.3%]"
```

## Variants

Variants are nested objects:

```tsx
<div
  sz={{
    bg: "white",
    hover: { bg: "blue-100" },
    dark: { bg: "gray-800" },
    md: { p: 8 },
    focus: { outline: "none", ring: 2 },
  }}
/>
```

### Responsive

```tsx
sz={{ w: 'full', md: { w: '1/2' }, lg: { w: '1/3' } }}
// → className="w-full md:w-1/2 lg:w-1/3"
```

### State modifiers

```tsx
sz={{
  hover: { bg: 'sky-700' },
  focus: { outline: 'none' },
  active: { opacity: 80 },
  disabled: { opacity: 50 },
  focusVisible: { ring: 2 },
}}
```

### Dark mode

```tsx
sz={{ bg: 'white', dark: { bg: 'gray-900' } }}
```

### Group / Peer

```tsx
sz={{ group: { hover: { color: 'white' } } }}
// → className="group-hover:text-white"

sz={{ peer: { checked: { bg: 'blue-500' } } }}
// → className="peer-checked:bg-blue-500"
```

### Group Data / ARIA (parent data-_and aria-_ attributes)

```tsx
// group-data: style children based on data-* attr on group parent
sz={{ group: { data: { active: { color: 'blue-600' } } } }}
// → className="group-data-[active]:text-blue-600"

sz={{ group: { data: { 'state=open': { bg: 'green-50' } } } }}
// → className="group-data-[state=open]:bg-green-50"

// named group + data
sz={{ group: { card: { data: { active: { color: 'blue-600' } } } } }}
// → className="group-data-[active]/card:text-blue-600"

// group-aria: standard states use bare form, non-standard use brackets
sz={{ group: { aria: { expanded: { color: 'blue-600' } } } }}
// → className="group-aria-expanded:text-blue-600"

sz={{ group: { aria: { 'current=page': { weight: 'bold' } } } }}
// → className="group-aria-[current=page]:font-bold"

// peer-data / peer-aria work the same way
sz={{ peer: { data: { error: { color: 'red-600' } } } }}
// → className="peer-data-[error]:text-red-600"

sz={{ peer: { aria: { checked: { bg: 'blue-100' } } } }}
// → className="peer-aria-checked:bg-blue-100"
```

### Data / ARIA attributes

```tsx
sz={{ data: { active: { bg: 'blue-500' } } }}
// → className="data-[active]:bg-blue-500"

sz={{ aria: { expanded: { color: 'blue-500' } } }}
// → className="aria-expanded:text-blue-500"
```

### Pseudo-elements

```tsx
sz={{ before: { content: '""' }, after: { bg: 'blue-500' } }}
// content: '""' → content-[''] (compiler normalizes double-quote form to single-quote)
// content: "''" also works → content-[''] (same output)
sz={{ placeholder: { color: 'gray-400' } }}
```

### Container queries

```tsx
sz={{ '@container': true, '@md': { display: 'flex' } }}
// → className="@container @md:flex"
```

## Critical Rules — Common Mistakes

```text
// ❌ CSS property names as keys — use sz keys
{ padding: 4 }               // Wrong → { p: 4 }
{ backgroundColor: 'blue-500' }  // Wrong → { bg: 'blue-500' }
{ flexDirection: 'col' }     // Wrong → { flexDir: 'col' }
{ marginTop: 4 }             // Wrong → { mt: 4 }
{ fontSize: 'lg' }           // Wrong → { text: 'lg' }

// ❌ Manual brackets on a value with a unit — compiler auto-wraps it
{ w: '[333px]' }             // Wrong → { w: '333px' }
{ top: '[-1px]' }            // Wrong → { top: '-1px' }
// ✅ A custom unitless number is the one value you bracket yourself
{ weight: '[450]' }          // → font-[450]; weight: 450 is font-450, no CSS by default
{ opacity: '[.5]' }          // the CSS value; opacity: .5 or '.5' is 0.5%, 50% is opacity: 50

// ❌ `_` for a space — write the space; csszyx spells it `_` in the class
{ gridCols: '1fr_2fr' }      // Wrong → { gridCols: '1fr 2fr' }
{ content: "'a_b'" }         // Tailwind styles `a b`; for an underscore write "'a\\_b'"

// ❌ `+` or `-` with no space in calc/min/max/clamp: a runtime value or dynamic() passes it as written, the browser drops it
{ w: 'calc(100%-2rem)' }     // Wrong → { w: 'calc(100% - 2rem)' }

// ❌ Tailwind class strings as values
{ p: 'p-4' }                 // Wrong → { p: 4 }
{ bg: 'bg-blue-500' }        // Wrong → { bg: 'blue-500' }
```

```tsx
// ❌ A szv factory in sz — same look, 16 KB gzipped more JavaScript
<button sz={buttonSz({ size })} />               // ❌ Wrong → className={buttonCls({ size })}
<button sz={[buttonSz({ size }), className]} />  // ❌ Wrong → className={szcn(buttonCls({ size }), className)}
```

```tsx
// ✅ Call the factory in ONE wrapper that returns a class string
const buttonCls = (selection?: Parameters<typeof buttonSz>[0]) =>
  szr(buttonSz(selection));
```

```tsx
// ❌ Mixing className= and sz= on the same element
<div className="p-4" sz={{ m: 2 }} />  // Wrong — use sz only

// ✅ Correct
<div sz={{ p: 4, bg: 'blue-500', display: 'flex', flexDir: 'col', w: '333px', mt: 4, text: 'lg' }} />
```

Known CSS-name aliases and removed migration keys are rejected rather than
auto-mapped: the compiler warns and emits no class. Rename the source to the
canonical key or replacement shape. A truly unknown key is different: it warns
but still emits a kebab-case candidate so an intentional Tailwind `@utility`
can serve it.

Diagnostics retain the statically resolved objects inside conditional branches,
ternary spreads and sz arrays. Shared source properties are reported once, without
changing emitted classes. Unresolved spreads still have incomplete key/value
checking: a fallback warning does not mean their readable properties are clean.

## Type safety — unknown keys are TypeScript errors

The `sz` prop type is **closed**: a key that is not a known sz prop or variant is a
compile error, so typos and legacy CSS-property names are caught by `tsc` (run
`tsc --noEmit` in CI to enforce it).

```tsx
{
  bgColor: "red-500";
} // ❌ tsc error — unknown key; canonical is { bg: 'red-500' }

// Forcing a brand-new Tailwind utility csszyx has no key for yet — opt out explicitly:
// @ts-expect-error - forward-compat utility not yet in csszyx
{
  someNewUtility: "x";
} // ✅ allowed; the runtime still emits the class
```

The types take arbitrary variants by pattern: `{ '@md': {…} }`, `{ 'min-[320px]': {…} }`,
`{ '[&>span]': {…} }`. The value under a variant key is an object of sz keys:
`{ 'data-[open]': { srOnly: true } }` → `data-[open]:sr-only`. **csszyx types custom breakpoints from your CSS** — define one once in
Tailwind `@theme`, set `build.themeTypes`, and the build writes the type:

```css
@theme {
  --breakpoint-tablet: 40rem;
} /* → { tablet: { p: 6 } } now type-checks */
```

{{CONTENT_SLOT}}

## css: {} — Arbitrary CSS Escape Hatch

For CSS properties with no sz prop or Tailwind equivalent. Keys are camelCase; the compiler
converts to kebab-case. CSS custom properties (`--*`) are passed through unchanged.

```tsx
<div sz={{ p: 4, css: { writingMode: 'vertical-lr', touchAction: 'none' } }} />
// → p-4 [writing-mode:vertical-lr] [touch-action:none]

<div sz={{ hover: { css: { cursor: 'crosshair' } } }} />
// → hover:[cursor:crosshair]

<div sz={{ css: { '--my-color': 'red' } }} />
// → [--my-color:red]
```

TypeScript: `css?` is typed as `CSS.Properties` — full IDE autocomplete, typo protection.
Works inside `dynamic()` at runtime.

## sz Array Syntax

Pass an array to the `sz` prop to compose styles with LATER-WINS semantics: on
the same property, a later element overrides an earlier one. All-static-object
arrays merge at build time into one className with zero runtime: a later value
replaces the earlier value of the same key whole (`{ bg: { color: 'blue-500' } }`
after `{ bg: { color: 'red-500', op: 50 } }` is `bg-blue-500`, the opacity goes
with its colour), while a variant, `css` and a mask layer merge inside
(`hover: { p: 2 }` keeps an earlier `hover: { bg: 'red-500' }`). Arrays containing class strings,
`cond && …` guards, or dynamic values compose at runtime through `_szcn(...)`
— a compiler-injected helper (the `_` prefix marks generated code you never
hand-author; it is the unmemoized twin of the authorable `szcn`), applying the
same later-wins rule per property group, mangle-safe; dynamic elements (e.g. a
forwarded `szsc` slot) pass through `_szPart`.

Key ORDER matters across keys too: in a static `sz` object or array a later key
replaces an earlier key whose CSS it fully covers, read from the project's
compiled Tailwind — `{ pb: 2, p: 4 }` → `p-4`. Write the refinement last:
`{ p: 4, pb: 2 }` → `p-4 pb-2`. In an array, a key set again takes the later
place: `[{ p: 4 }, { pt: 8 }, { p: 2 }]` reads `pt` then `p` and gives `p-2`.
A class in another variant never covers one
outside it, and an `!important` class and a plain one never replace each other;
only Tailwind's own utilities merge — a class from `@utility`, a plugin or
plain CSS, or one a selector names — in the project's CSS, a component's
`<style>` block, or an arbitrary variant like `group-[.shadow-md]:` — is kept;
runtime values, `szr({…})`, `szv` factories, jest before a build writes the table, and the Svelte/Vue adapters
keep every class. Safelisting a runtime object never applies the build's merge
table: statically known classes inside conditional spreads retain their full
variant and stylesheet prefixes, even when static siblings are merged.

Array composition:

```tsx
<div sz={[{ text: "base", p: 4 }, { text: "lg" }]} />
// → className="p-4 text-lg"   (text-lg replaced text-base, at the later place)

<div
  sz={[
    { display: "flex", items: "center", p: 4 }, // always — compiled at build time
    isActive && { bg: "blue-500" }, // runtime conditional
    szsc?.title, // dynamic — resolved by _szPart, merged by _szcn
  ]}
/>
// slot-default one-liner in a compound component:
<h3 sz={[{ weight: "semibold", text: "base" }, szsc?.title]} />

// Finite ternaries stay compiler-owned, including conditionals inside an object:
<a sz={[{ decoration: "none" }, disabled ? { color: "muted" } : { color: "main" }, szsc?.link]} />
// → _szcn("no-underline", disabled ? "text-muted" : "text-main", _szPart(szsc?.link))

<div sz={[{ decoration: "none", flex: fluid ? 1 : undefined }, szsc?.root]} />
// → _szcn("no-underline", fluid ? "flex-1" : "", _szPart(szsc?.root))
```

## Reusing Styles

CSSzyx resolves style variables at build time — same output as inline objects, zero runtime.

```tsx
const card = { p: 6, rounded: 'xl', shadow: 'md' } as const;

sz={card}                          // direct — no override needed
sz={{ ...card, p: 4 }}             // spread — override p, keep rest
sz={[card, isActive && { bg: 'blue-50' }]}  // array — conditional composition
sz={on ? activeStyle : inactiveStyle}        // ternary — both branches resolved
sz={{ scale: shrunk ? 75 : 100 }}            // inline prop ternary — both literal values compiled at build time
```

**Rules:**

- Use `sz={var}` when no override needed (simpler)
- Use `sz={{ ...var, key: val }}` only when overriding/adding. Override with a literal. A key whose value changes at runtime stays OUT of the shared object, with any key that sets part of the same CSS (`px` beside `p`, `w` beside `size`) and any variant that holds the value: `const panel = { rounded: 'xl' }` with `sz={{ ...panel, p: on ? 6 : 3 }}`
- Variables in array elements, ternary branches, and chained initializers all resolve at build time
- `importedStaticSz` (default TRUE), set at the top level of `csszyx.config` (read by every bundler lane, `csszyx next prebuild`/`watch` and `csszyx check`; wins over `build.importedStaticSz` and `csszyxTurbopack({ importedStaticSz })`, with a warning when they disagree; `csszyx check` reads it only there), compiles a static sz object imported from another module wherever a local one compiles — the whole `sz={binding}`, a spread, a ternary branch and an array element — from a NAMED import of an `export const` object literal, written relative or through a project alias (read from the bundler's `resolve.alias` and tsconfig `compilerOptions.paths`; `csszyx check` reads tsconfig only and names an import it could not follow); a named re-export through a barrel is followed to the module that declares the value, up to eight modules deep; `export *`, package specifiers, absolute specifiers and a name bound again where the `sz` reads it (a parameter, a catch clause) keep the runtime fallback and report it; without `csszyx.config` turning it OFF must be done in every Next place — `csszyxTurbopack({ importedStaticSz: false })` PLUS `csszyx next prebuild --no-imported-static-sz` PLUS `csszyx next watch --no-imported-static-sz` — because a mismatch fails the production build on the config hash
- `build.mergeCoveredClasses` (default TRUE) drops a class a later one on the same element fully covers, read from the project's compiled Tailwind: a later key of a static `sz` object over an earlier key (`{ pb: 2, p: 4 }` → `p-4`) and a static `sz` over a static class name (`className="pb-2" sz={{ p: 4 }}` → `p-4`); set FALSE only when that reading is wrong for a project and a class you need is removed — static output then keeps every class as before 0.18; on Turbopack pass `csszyxTurbopack({ mergeCoveredClasses: false })`
- A static `className` beside a static `sz` loses only the Tailwind classes an `sz` class fully covers; classes inside a static `className` are never compared with each other (a `className={expr}` goes through `szcn`, where the later class wins inside it too), and a refinement survives only when written in `sz` after its shorthand (`sz={{ p: 4, pb: 2 }}`). `csszyx check --rule merge-covered-key --rule merge-covered-class` lists every class a build drops (audit only, exit 0)
- A shared sz object is a build-time value: the compiler reads it where it is DECLARED. Reassigning the binding (`let s = {...}; s = {...}`) is detected and falls back to the runtime; a property write (`s.p = 8`) is NOT detected and the class still describes the declared value. Declare once, never write to it — vary with spread overrides or `szv()`
- `sz={{ key: cond ? a : b }}` — both literal branches compile to static classes; a runtime branch uses a CSS variable. An opposite `undefined`, `null`, `false`, or `''` branch omits the utility and variable value (`0` remains valid)
- Keys whose value is a boolean — `border` and every side, `ring`, `outline`, `shadow`, `truncate` — never use a CSS variable: a runtime value on them compiles to `__szBoolClass(value, key, "border-b")`, which renders the bare class for `true`, nothing for `false`/`null`/`undefined`/`''`, and warns for any other type instead of emitting a utility that would style a different property. React discards booleans in `style`, so the variable form could never have applied
- When runtime `sz` values emit inline CSS variables beside one direct object-literal JSX spread, or one conditional whose branches are object literals, the compiler injects the variables into every spread branch's `style` so both authored and generated values survive. Keep unresolved or multiple spreads' style explicit; csszyx warns when it cannot prove a single-evaluation merge is safe
- A JSX spread is a wall for `className` + `sz`: each side merges on its own and becomes one `className` where its `sz` stood — `className="card" {...rest} sz={{ p: 4 }}` → `className="card" {...rest} className="p-4"`, so in React/Preact/Solid/Qwik `card` never applies and the build warns (`spread-split-class`); Vue JSX merges every `class`, so all apply. A spread that is an object literal, `cond && { … }` or `cond ? { … } : { … }` (a branch may be `null`/`undefined`/`false`) with no `className`/`class`/`sz`/`...other`/`[key]` key carries no class and is no wall: `className="card" {...(open && { onClick })} sz={{ p: 4 }}` → `className="card p-4" {...(open && { onClick })}`. To keep both, write one `sz` array after the spread in winning order — `sz={['card', rest.className, { p: 4 }]}` (Solid: `rest.class`). Svelte: the two `class` attributes stop the build (`attribute_duplicate`), and the adapter lowers only a fully static `sz` (literal objects, or arrays of them), so `rest.class` cannot go in it; write `{...rest} class="card {rest.class ?? ''}" sz={{ p: 4 }}`
- `sz={{ ...(cond ? a : b), static: val }}` — conditional spread hoist: compiler resolves both branches at build time
- Imported variables / function call results fall back to `_sz()` runtime — a build-time compiler warning explains the fallback reason and suggests `szv()` or `dynamic()`. An expression rooted in an IMPORT collects no classes at all, so it is an `error`. Every other value the build cannot read (`sz={theme.card}`) is a `warn`, and gets CSS only when another `sz` holds the same classes. Production builds and `csszyx check` print both. A component never receives `sz`: the call site compiles it to `className`, so read and forward `className`, never `sz={sz}`

Full guide: `/docs/reusing-styles`

## szv() — Variant Authoring

CVA-equivalent, for a component with a known set of looks. THE form — copy it:

```tsx
import { szcn, szr, szv } from "csszyx";
import type { ReactNode } from "react";

const buttonSz = szv({
  base: {
    display: "inline-flex",
    items: "center",
    rounded: "md",
    weight: "medium",
  },
  variants: {
    intent: {
      primary: { bg: "blue-600", color: "white" },
      danger: { bg: "red-600", color: "white" },
      outline: {
        border: true,
        borderColor: "gray-300",
        hover: { bg: "gray-50" },
      },
    },
    size: {
      sm: { h: 9, px: 3, text: "sm" },
      md: { h: 10, px: 4, text: "sm" },
      lg: { h: 11, px: 8, text: "base" },
    },
    state: { idle: {}, loading: { opacity: 50, cursor: "wait" } },
  },
  defaultVariants: { intent: "primary", size: "md", state: "idle" },
});

// ONE wrapper per factory. Export this, not the factory.
export const buttonCls = (selection?: Parameters<typeof buttonSz>[0]) =>
  szr(buttonSz(selection));

// Prop types come from the factory; there is no `VariantProps` helper.
type ButtonLook = NonNullable<Parameters<typeof buttonSz>[0]>;
type ButtonProps = Omit<ButtonLook, "state"> & {
  loading?: boolean;
  className?: string;
  children?: ReactNode;
};

export function Button({
  intent,
  size,
  loading,
  className,
  children,
}: ButtonProps) {
  return (
    <button
      className={szcn(
        buttonCls({ intent, size, state: loading ? "loading" : "idle" }),
        className, // the caller's class, last = wins
      )}
    >
      {children}
    </button>
  );
}
```

Rules:

1. Call the factory ONLY inside its wrapper. The wrapper returns a string → `className`.
   Another file imports the wrapper: `<a className={buttonCls({ intent: "outline" })}>`.
   `sz={buttonSz(…)}` renders the same but bundles the object lowering (16 KB gzipped)
   and takes that factory's table from its wrapper in that file. `className={buttonSz(…)}` is
   an object: no class. The wrapper takes the selection only, and `szcn` joins its result:
   `szr(buttonCls(…), className)` bundles the lowering again.
2. A condition is a dimension (`state: { idle, loading }`), not `loading && { … }`.
   A boolean prop picks a name: `state: loading ? "loading" : "idle"`.
3. A CSS property lives in ONE place: `px` in `base` and in `size`, or in two
   dimensions, stops the precompile (`fallback-missing-css … fails at base.px`). Drop it
   from `base`, set it in every value of the dimension. `text` + `leading` are one property.
4. `color` = text colour, `text` = text size.
5. Rows are object literals in the config. A row that names a constant, spreads or calls
   type-checks but stays at runtime.
6. Also an `sz` object to compose? `sz={[buttonCls({ size }), { mt: 2 }, className]}` — the
   wrapper in the array, never the factory. This bundles the lowering (a call or a prop
   in an `sz` array could be an object), so prefer rule 1 with `szcn`.
7. A tenant's colour: name a CSS variable, `brand: { bg: "--tenant-bg" }`, and set
   `--tenant-bg` on the page. A row unknown at build → `dynamic(purifySz(row))`. Tailwind writes
   a `@theme inline` token as its value, so overriding it on the page does nothing.

A name left out, `null` or `undefined` takes its value from `defaultVariants`. Numeric keys work: `idx: { 0: { opacity: 50 }, 1: { opacity: 70 } }`,
`itemCls({ idx: 1 })`. TypeScript infers the names from the config, and rejects
`buttonCls({ intent: "invalid" })`. It checks every row like `sz={…}`: an unknown key (top
level or nested, e.g. `hover: { bgg: … }`) or a bad value is a compile error.

To keep the table, repeat a shared row as a literal in each config (rule 5). A named row
type-checks when declared `as const` (or typed `SzProps`), as for
`sz={row}`: `const pill = { display: "inline-flex", px: 3 } as const;`. Without
`as const` the values widen, and the row fails inside `szv` exactly as at `sz={row}`
for any key with a closed value type (`{ display: string }` is not a display value);
keys that take any string (`rounded`, `bg`) still compile widened. A row typed
`SzObject` (an index signature, any key) is rejected — type it `SzProps`. A mistyped
row key errors once, on that key: `... not assignable to type '"red-500" & NotAnSzKey<"bgg">'`.
A row table built at runtime as `Record<string, SzProps>` is accepted.

All variant class combinations are catalogued at build time (compiler prescan) — Tailwind
generates CSS for every combination, no runtime injection needed. Cataloguing is
lenient PER KEY, identically in all three parser engines: an unreadable value (a
call, a template string with a `${}` substitution, an imported constant) skips
only that key while sibling keys and other variants still reach the safelist; a finite conditional
(`p: dense ? 2 : 4`) contributes BOTH branches; `null`/`undefined` mean "key
unset"; same-file `const` references and `const` object spreads are followed.

## @csszyx/dynamic — Runtime CSS Injection

For styles from JSON / API / CMS / form renderer schemas:

```tsx
import { dynamic } from "@csszyx/dynamic";
// or: import { dynamic } from 'csszyx/dynamic';

// Apply runtime sz object — CSS is injected for classes not already built
const cls = dynamic({
  p: 4,
  bg: "white",
  hover: { bg: "gray-50" },
  dark: { bg: "gray-900" },
});
```

**The manifest is opt-in.** `csszyx-manifest.json` lets `dynamic()` skip injecting
rules the built CSS already has, but it carries the WHOLE class census to answer
questions about the few classes `dynamic()` renders — measured on a 668-class
census it costs ~2 kB gz to spare a few hundred bytes of injection, and only wins
once most of the app is styled at runtime. `build.emitManifest` defaults to
`false`; a missing manifest is not an error, `dynamic()` just injects its own
rules and the styles are identical.

If you enable it, preload it — `dynamic()` is synchronous and the fetch is not,
so an unawaited manifest arrives after the first paint has already injected
everything and the build pays both costs:

```tsx
import { dynamicReport, preloadManifest } from "@csszyx/dynamic";

await preloadManifest(); // before the first render
console.log(dynamicReport().summary); // development: did it pay off here?
```

**Build-time extraction (Layer-1 prescan):** When `dynamic()` receives a static literal or
module-level const, the compiler extracts classes at build time → Tailwind generates CSS
ahead of time → no runtime injection needed. Works in Astro SSR without `client:*`.

```tsx
const boxStyles = { w: 7, h: 8, rounded: "sm" } as const;
<div className={dynamic(boxStyles)} />; // CSS pre-generated, zero runtime inject
```

### React hook

```tsx
import { useSz } from "@csszyx/dynamic/react";
// or: import { useSz } from 'csszyx/dynamic/react';

function DynamicCard({ style }) {
  const { sz } = useSz();
  return <div className={sz(style)} />;
}
```

Delta injection: CSS is injected only for classes not already in the pre-built stylesheet.
SSR-safe: on the server, returns class names without CSSOM access.

## Runtime Helpers

For dynamic classes at runtime (the only runtime overhead). Use these PUBLIC,
hand-written names (no `_` prefix — `_`-prefixed helpers like `_sz`/`_szMerge`
are compiler-injected, do not hand-author them):

- **`szr(...)`** — resolve sz OBJECT(s) and/or class strings → a mangle-aware
  className (concatenates, filters falsy). The hand-name for the injected `_sz`.
  Reach for it in the one wrapper that reads a `szv` factory (see szv() above).
- **`szcn(...)`** — merge className STRINGS with last-wins override on a
  same-utility conflict, mangle-aware (the Box-level merge). Contract:
  - Variants isolate: `szcn('md:gap-2','gap-8')` keeps both; same variant+utility → last wins.
  - Decided by a table the build settles from the project's COMPILED Tailwind
    CSS, never by class name: a LATER class removes an EARLIER one when it sets
    every CSS property the earlier one sets, in the same context.
  - Shorthand coverage: `szcn('pb-4','p-8')` → `p-8`; a later longhand only
    refines (`szcn('p-4','pb-8')` → `p-4 pb-8`). Logical sides resolve to
    physical ones and must be covered in BOTH ltr and rtl:
    `szcn('ps-4','px-4')` → `px-4`, but `szcn('ps-4','pl-4')` keeps both.
  - Same properties → last wins (`szcn('text-base','text-sm')` → `text-sm`);
    different → co-exist (`text-red-500` never removes `text-sm`,
    `shadow-lg shadow-red-500` keeps both).
  - `!important` is its own context: `szcn('p-4','p-4!')` keeps both;
    `szcn('p-4!','p-8!')` → `p-8!`.
  - Custom `@theme` tokens merge with nothing to register. Only Tailwind's
    own utilities merge: classes from `@utility`, a plugin or plain CSS, and
    built-in classes the project's CSS selects on (`.card.shadow-md`), are
    never removed and never remove another. To make a custom value merge,
    declare a `@theme` token, not an `@utility` or a CSS rule.
    `registerSzcnGroups(...)` feeds `classify`'s `property` only — `szcn` does
    not read it.
  - The table covers every class the project's Tailwind generates CSS for:
    its own source scan (maps of variants, constants, `@source` packages)
    plus `sz` output.
  - Fail-safe: a class the table has no entry for is NEVER dropped (only an
    exact repeat is). That covers classes built only at runtime
    (`` `gap-${n}` ``) and every class on a lane with no table: esbuild,
    Rspack, Rsbuild, Rolldown, Farm, Bun. There, pass a `szv` value, not a
    class to override. esbuild cannot bundle a `szcn` call at all yet, so join
    with a template string. Turbopack gets the table from
    `csszyx next prebuild` / `csszyx next watch`; jest reads the file the last
    build wrote (`.csszyx/merge-registration.cjs`, `.mjs` for native-ESM jest),
    through `@csszyx/unplugin/jest` or, without it, a `setupFiles` entry that
    requires it from the build's root.
  - Several Tailwind entries: a pair merges only when EVERY entry agrees.
- Compiler-injected `_szMerge(existingClassName, compiledSz)` in the full
  runtime uses the same uncached, mangle-aware utility merge engine as `szcn`,
  so the compiled `sz` argument wins same-utility conflicts. The intentionally
  tiny `@csszyx/runtime/lite` compatibility helper only exact-dedupes tokens.
- `szr` takes sz OBJECTS and concatenates; `szcn` takes STRINGS and overrides.

```tsx
import { szcn, szr } from '@csszyx/runtime';

// Join a class from a prop, a variable or a call → szcn (szr would bundle the lowering)
<div className={szcn('base-class', className)} />

// Literals and conditions on literals → szr
<div className={szr('base-class', isActive && 'active-class')} />
<div className={isActive ? 'active-class' : 'inactive-class'} />

// Switch/enum — a plain object lookup
<div className={{
  loading: 'opacity-50',
  error: 'border-red-500',
  success: 'border-green-500',
}[status]} />

// Merge className strings, last-wins for same-utility conflicts
<div className={szcn(baseClasses, overrideClasses)} />
```

For color CSS variables:

```tsx
import { __szColorVar } from "csszyx/lite";
// Usage: __szColorVar('--ds-primary') → 'var(--ds-primary)'
//        __szColorVar('blue-500')      → 'var(--color-blue-500)'
//        __szColorVar('#ff0000')       → '#ff0000'
//        __szColorVar('[#abc]')        → '#abc'  (the value inside one pair of brackets)
```

## Nested Element Routing — splitBox + class toolkit

For className-only consumers, import `classify`, `has`, `pick`, `omit` and
`splitBox` from `@csszyx/runtime/split`. The entry excludes sz-object adapters;
ESM can tree-shake the main entry too, while CommonJS benefits from the narrower
surface. The compiler dependency remains.

The supported vocabulary is atomic utilities. A multi-property custom
`@utility card` is not classified: `pick` excludes it, `omit` retains it, and
`splitBox` leaves it on the fallback node with a development warning unless
explicitly placed. Use `splitBox('card p-4', { inner: ['card'] })` to place the
whole class; no CSS declarations are split. Literal placement matches a whole
base name, so `card` does not match `card-lg`. Use authored names when mangling.
`{ outer: ['hidden'] }` matches every variant of `hidden`; naming `md:hidden`
in a class placement list matches nothing and warns. Query helpers still
require recognised selectors.

`scope` is the category for `group` and `peer`, including `group/item`. Both
route outer: `group` supplies an ancestor and `peer` keeps its sibling position.
The expanded vocabulary also recognises `placeholder-*` as inner and
`start-*`/`end-*` as outer. These classes previously used the fallback, so
review old routing assumptions and category-query expectations when upgrading.

When a caller passes one flat `className` to a component that renders nested elements, `splitBox` partitions it at the CSS box-model border line so each element gets the classes that act on it. Pure string functions, framework-agnostic. The class-token → box-role map is generated from the compiler's property tables (never drifts).

```tsx
import {
  splitBox,
  splitBoxSz,
  classify,
  has,
  pick,
  omit,
  stripSzProps,
} from "@csszyx/runtime";

// Partition: outer = border-outward (margin/position/border/ring/sizing/bg/shadow/transform/
//            visibility/overflow-hidden+clip/cursor/select/pointer-events/scroll-m/snap-start/align),
//            inner = border-inward (padding/overflow-auto+scroll/display/flex/grid/gap/text/divide/
//            perspective/transform-3d/resize/appearance)
// Both: transition/duration/ease/delay are declared on BOTH nodes (a transition is inert until a
//       property changes, and the state that changes it can sit on either side).
const { outer, inner } = splitBox("m-4 px-2 md:flex");
// outer: "m-4"   inner: "px-2 md:flex"

// overflow routes by VALUE: hidden/clip clip the frame, auto/scroll scroll the content
splitBox("overflow-hidden overflow-y-auto p-4");
// outer: "overflow-hidden"   inner: "overflow-y-auto p-4"

// Override any default per call (BoxSelector = box-role | category | class-prefix | { category: value })
splitBox("overflow-hidden p-4", { inner: ["overflow"] });
// outer: ""   inner: "overflow-hidden p-4"

// Toolkit: csszyx owns the truth (box-role/category), your project owns the rule
classify("inset-ring-2"); // { role: 'outer', category: 'ring' }
has("p-2 overflow-y-auto", "overflow"); // true
pick("m-4 text-sm", "text"); // "text-sm"
omit("p-2 overflow-y-auto flex", "overflow"); // "p-2 flex"

// A scroll frame: the clip and the height land outer on their own; the plumbing that lets a
// child inherit the frame's height is the component's own (min-h-0 defeats flex's min-height:auto)
// frame: `${outer} flex flex-col min-h-0 overflow-hidden`
// content: `${inner} flex-1 min-h-0 overflow-y-auto`

// sz-OBJECT routing: splitBoxSz partitions an sz OBJECT (not a className) into
// { outer, inner } sz objects for nested sz= props, which lower them in the
// browser (keeps the object lowering in the bundle). A szv component reads its
// factory through the szr wrapper and calls splitBox on the class string.
// Each key goes to the side its class would (splitBoxSz(x) ≡ splitBox(compile(x))).
splitBoxSz({ m: 4, px: 2 }); // { outer: { m: 4 }, inner: { px: 2 } }
splitBoxSz({ gap: 2, hover: { px: 1 }, md: { m: 4 } }); // variants route by inner prop; split when they disagree
splitBoxSz({ grow: 2, self: "center" }, { inner: ["grow", "self"] }); // item utils (grow/order/self/col-span) are OUTER by default; this forces them back to the content
// Placement lists can pin a whole literal variant key, preserving its contents.
splitBoxSz({ hover: { p: 2, m: 4 } }, { outer: ["hover"] });
// { outer: { hover: { p: 2, m: 4 } }, inner: {} }
// Literal keys such as "[&:hover]" work too; inner wins if both lists name it.
splitBoxSz({ overflow: "hidden", p: 4 }); // { outer: { overflow: 'hidden' }, inner: { p: 4 } }
// css: {} is raw CSS — never recursed, kept whole on the fallback node (dev warning); place it with { inner: ["css"] }
// classifySzKey(key, value?) / hasSz / pickSz / omitSz — the sz-object toolkit twins
// (pass the value for a key whose side depends on it: classifySzKey('overflow', 'hidden') → outer;
// classifySzKey('css') is undefined on purpose)

// stripSzProps: drop sz before forwarding ...rest to the DOM (guards uncompiled files
// whose raw sz would leak as sz="[object Object]"; dev-warns once on a raw-object sz)
function Box({ sz, ...rest }) {
  return <div {...stripSzProps(rest)} />;
}
```

## Build-time vs runtime (when does sz become CSS)

Pick by what the build can read:

- **Static (build-time, default):** literals + `szv` variants. The compiler lowers
  sz → Tailwind classes and safelists them; Tailwind generates CSS at build. Zero
  runtime, SSR-safe.
- **One changing value (prop, state, API, user `#hex`):** `sz={{ p: x }}` → a built
  class that reads a CSS variable, value set in `style`. NOT `dynamic()`. Keep it in a
  plain `sz` object: inside an `sz` ARRAY (`sz={[a, { w: x }]}`) its class gets no CSS.
  Keyword keys (`textAlign`, `display`, …) take a ternary of literals or `szv` instead.
- **Runtime (`dynamic()`):** a WHOLE style object the source does not hold (API, CMS):
  `className={dynamic(purifySz(data))}`. It generates + injects CSS in the browser via
  insertRule. Escape hatch only. The same object in `sz={data}` gets classes, no CSS.

Engine (BUILD-TIME parse of JSX source only): ONE engine, two artifacts —
`rust` (native addon, default) and `wasm` (the same engine compiled to
WebAssembly, shipped inside `@csszyx/core`). Identical output by construction
(same source, gate-pinned) — the artifact only affects build speed. The native
binary ships as per-platform optional deps (`@csszyx/core-*`); if it's missing
(unsupported arch, omitted optional deps, a lockfile npm <= 11.2 wrote without
the other platforms) the DEFAULT `rust` auto-degrades to `wasm` with a one-time warning — builds still
succeed with identical classes. An EXPLICIT `parser:'rust'` (config or
`CSSZYX_PARSER=rust`) hard-fails instead. Don't tell users a missing native
binary breaks csszyx or changes classes; tell them to ignore the warning or set
`build.parser:'wasm'`. The former `'oxc'`/`'babel'` values were removed. The RUNTIME
has no parser: `_sz`/`szr`/`szv`/`splitBox` are plain JS; `dynamic()` lowers an sz
OBJECT via `@csszyx/compiler/browser` (pure JS, no JSX parsing).

Helper build-time/runtime:

- `sz={{…}}` literal → build-time (extracted + safelisted).
- `szv` → build-time, read through one `szr(factory(selection))` wrapper into `className`:
  each call becomes a table lookup. The compiler extracts the `szv({…})` config from its
  DECLARATION, regardless of how the factory output is used (direct sz=, through
  splitBoxSz, or unused). Indirection does NOT break safelisting.
- `splitBox`/`splitBoxSz` → RUNTIME routing only (pure JS). They re-partition
  existing classes; they emit no new CSS and do NOT force `dynamic()`. CSS comes
  from the static source (a literal or a szv config).
- `dynamic()` → ESCAPE HATCH, not a default. The only helper that generates CSS at
  RUNTIME (injects rules), and the only one that is NOT mangled + has a security
  surface. Use ONLY for a whole style object from runtime data (JSON/API/user config),
  or the rare case build-time helpers can't express it. One server value is
  `sz={{ w: serverValue }}`, no `dynamic()`. A literal or a finite set of choices is ALWAYS
  build-time (`sz`/`szv`) — do not reach for `dynamic()` there.

Safelist requires a statically analyzable position (a literal sz, or a szv config
literal). File discovery: the prescan scans any file containing `sz=`/`sz:` or a
`szv(` declaration, so a standalone szv-config file (no JSX) is still scanned.
Co-locating szv in the component file is the recommended layout (tree-shaking
unit). For a sibling workspace package, opt it in with
`compileSources: ['packages/name']`.

Tree-shaking is content-presence (same as Tailwind), not import-graph. Co-locating
szv makes the component the shaking unit.

Specificity: a `dynamic()`-injected rule is UNLAYERED → beats static sz / Tailwind
`@layer utilities` at equal specificity (CSS Cascade Level 5). They don't collide
by design (dynamic injects only not-yet-built classes); prefer all-static in a
component.

CRITICAL — sz on an HTML tag vs a component: the compiler rewrites `sz=` to
`className=` on ANY element. On an html tag (`<div sz>`) the class lands on the DOM
and applies. On a COMPONENT (`<Box sz={{p:4}}>` → `<Box className="p-4">`) the
class becomes a `className` PROP — the component does NOT receive an sz object and
MUST forward `className` onto a real html tag, else the style is lost. Putting sz
on a component is NOT enough; every style must reach an html tag.

Vue and Svelte templates are read with the frameworks' own parsers (Vue 3.5+,
Svelte 5+), so `sz` is found only where the framework sees an attribute. In
Svelte write `sz={{ p: 4 }}`; `sz="{ p: 4 }"` is not Svelte and fails the file.
The class joins the element's static `class`. These templates have no csszyx
runtime: `sz` there takes static values only (literals, nested variant objects, template strings without `${}`, spreads
of literal objects, arrays of those). A name, prop, conditional or call is a
build error at its file:line:col — bind `class`/`style` yourself for runtime
values. On a template component `sz` becomes a `class` attribute, as on an html
tag: Vue falls it through to the component's root element (unless
`inheritAttrs: false`); a Svelte component must take `class` from its props and
put it on an element. A library component whose own prop is named `sz` gets that
prop replaced by `class`; pass it with `v-bind="{ sz: size }"` (Vue) or
`{...{ sz: size }}` (Svelte), which the adapters do not read.

Design-system rules: (1) a component is styled from the app via the `className` it
receives (the compiled app sz); forward it to a DOM tag
(`function Box({className}) { return <div className={className}/> }`). NEVER
`dynamic(sz)` inside a component (makes every consumer runtime). (2) a multi-part
component receives ONE className and routes it with `splitBox(className)` (STRING),
combining with its own base classes on plain className (don't mix sz= and
className= on one element). `splitBoxSz` (object) is only for an sz object the
component holds at run time. Its halves go onto nested sz= props, which lower them
in the browser. A szv component calls `splitBox` on its `szr` wrapper's string.

## Security — untrusted sz

csszyx is safe-by-default for AUTHORED sz (compiled to class strings at build time). When sz comes from UNTRUSTED input (JSON-driven UI, CMS, user data), it controls keys and values that reach the runtime CSS pipeline — purify it.

```tsx
import { dynamic, purifySz } from "@csszyx/dynamic";
// stripSzProps is exported from '@csszyx/runtime'

// Untrusted sz → dynamic() runtime CSS: purify first (allowlist + value sanitize + proto guard)
const className = dynamic(purifySz(untrustedSzFromJson));
// strict (default) also strips url()/image-set()/@import/expression(); { strict:false } for trusted input
```

Guarantees on the runtime path: CSS is injected via atomic `insertRule` (a `}`/`</style>` rule-breakout throws, no 2nd rule/markup); declaration value + arbitrary property name are validated before injection; recursion depth is capped (`SzDepthError`). `dynamic()`/`_sz`/`_szMerge` return React-escaped-only strings — safe in `className={}`, NEVER interpolate into raw HTML. `stripSzProps(props)` keeps a raw `sz` object off the DOM. SSR mangle map is schema-validated (`isValidMangleMap`); `verifyMangleChecksumAsync` gives real integrity verification without the WASM core (tamper-detection, not authentication). The constructable-`adoptedStyleSheets` injection path is CSP-clean (no inline style text). Posture: treat all sz/DOM/config as untrusted by default.

## SSR Hydration

CSSzyx validates that server and client use the same mangle map:

```tsx
// Server (Next.js app/layout.tsx)
import { initRuntime } from "@csszyx/runtime";
import { headers } from "next/headers";

const hdrs = await headers();
initRuntime({ checksum: hdrs.get("x-csszyx-checksum") ?? "" });
```

If the checksum mismatches, the runtime aborts hydration to prevent CSS corruption.

### szRecover — per-element recovery opt-in

By default a hydration mismatch aborts the entire page. For specific
subtrees where re-rendering on the client is cheaper than aborting,
opt in per-element with the `szRecover` JSX attribute:

```tsx
<section szRecover="csr">
  {/* mismatch in this subtree triggers a client re-render instead of abort */}
  <UserGeneratedContent />
</section>

<aside szRecover="dev-only">
  {/* same, but only in development; stripped from prod manifest */}
  <DebugPanel />
</aside>
```

The build emits a `data-sz-recovery-token` attribute on each element
plus a `<script id="__SZ_RECOVERY_MANIFEST__">` JSON tag in `<head>`.
The runtime's `verifyRecoveryToken` matches the two at hydration time.
The manifest stores both `checksum` (recovery token-set checksum) and
`mangleChecksum` (the value checked against the page `data-sz-checksum`).

`szRecover` is typed on `React.HTMLAttributes` via `@csszyx/types/jsx` —
no tsconfig change needed.

## Production Build (Mangling)

Class-name mangling is **opt-in** (`production.mangle` defaults to `false`) and is an
obfuscation feature, not a size optimization: the runtime mangle map the page must ship
costs more bytes than the shorter class names save, so enable it only when the original
utility names should not be readable in the production bundle.

```js
// vite.config.ts (production)
...csszyx({ production: { mangle: true } })
```

Output: `<div class="z y x" />` — the CSS `.z { padding: 1rem }` etc. is injected
automatically. The runtime map is registered from a module inside the JS bundle on
every lane (virtual module on vite/rollup, generated `.csszyx/` file on webpack), so
the built HTML carries no executable inline script and a strict CSP
(`script-src 'self'`) needs no exception. There is no delivery option;
`production.mangleMapDelivery` was removed. `window.__csszyx` is opt-in via
`production.mangleDebugGlobal: true`; helpers read the registry directly.

If an `sz`-generated utility also appears as a static string or template quasi in a
source-level `class` or `className` attribute/property (including a `clsx(...)`
expression), csszyx keeps that class unmangled. This ensures raw and `sz` consumers
continue to reference the same emitted rule. When something else depends on the
class NAME — a stylesheet matching by attribute (`[class*="bg-tag"]`), a DOM
query, a class assembled outside any visible `className` — list it in
`production.manglePreserve` (exact name, or a prefix ending in `*`); the
hybrid-hazard warning prints a paste-ready value. `production.mangleExclude` is
the other switch: it keeps the allocator from producing a token equal to a short
class in third-party CSS, and never keeps a csszyx class from being renamed.

Final-output class mangling is available in Vite, Webpack, and Rollup. The esbuild
adapter keeps class names readable (and warns when `production.mangle: true` is
explicit) because normal esbuild write-to-disk builds do not expose mutable final
assets; source transforms and safelist generation still run.

With mangling left at its default (off), a build keeps readable class names — the
supported way to inspect the emitted CSS. To check what a single `sz` object
compiles to without a build, run `csszyx explain "{ p: 4, bg: 'blue-500' }"`.

### AST budget guard

Files larger than 50 000 AST nodes are skipped by the transform with a
build warning — pathologically large generated files (json-as-ts fixtures,
GraphQL schemas) would otherwise hang the build. A skipped file is left
unrewritten and contributes no classes to the safelist. The safelist
prescan runs with a 10× cap by default so legitimate large page files keep
their CSS; every parser engine (including the native `rust` one) honours
the cap and the warning. Raise the cap when a warning names a file you
need:

```js
...csszyx({ build: { astBudgetLimit: 100_000 } })
```

Or exclude the file from csszyx processing entirely before parsing:

```js
...csszyx({ exclude: ['src/generated/**', /icon-dump\.tsx$/] })
```

## Monorepo Workspace Sources (compileSources)

`/packages/` is hard-ignored by default (a published library ships pre-extracted
CSS) and only the build root is pre-scanned. To compile `sz`/`szv` in a monorepo
design-system you author — under `/packages/` or a sibling outside the build root
— opt it in BY PATH. Paths resolve like Vite config paths (relative to
`config.root`); pnpm symlinks matched after realpath; `node_modules`/`.next` stay
ignored unless a path points into them:

```js
...csszyx({ compileSources: ['packages/vui', '../libs/ui'] })
```

A non-`/packages/` lib INSIDE the build root needs no config (compiled + scanned
automatically); `compileSources` is for `/packages/` or sources OUTSIDE the root.

The option used to be `compilePackages`, which took package NAMES. An old config
still passing that name is never read, so every effect below silently does not
happen. csszyx now warns on any plugin option it does not recognize, naming the
replacement.

A `/packages/` file using csszyx that is not opted in is skipped (no CSS); csszyx
warns at build end and lists those files.

Opting in is also what makes the cross-module `szv` precompile work inside the
package: the prescan is what records a module's exported factories, so a skipped
module keeps them out of the registry and every importer — its own siblings
included — falls back to the runtime path. That case warns in production builds
too; a skip affecting only one file's own classes stays development-only.

## Theme Auto-Scan (Custom Tokens → TypeScript Types)

Declare custom tokens and breakpoints once, in a Tailwind v4 `@theme` block. Set
`build.themeTypes` and the Vite or webpack plugin writes their TypeScript types to
that file. On those two, never declare a breakpoint of your own CSS by hand. Turbopack
writes no types, and no lane types a theme your CSS `@import`s from a package outside
`compileSources`: for those, put `interface VariantModifiers { tablet?: SzProps }` in
`declare module 'csszyx'`.

```ts
// vite.config.ts
...csszyx({ build: { themeTypes: 'src/csszyx-theme.d.ts' } })
```

```css
/* src/index.css */
@theme {
  --color-brand-500: #6d28d9;
  --spacing-prose: 65ch;
  --breakpoint-tablet: 40rem;
}
```

Commit the file: it is under `src`, so `tsconfig.json` already includes it, and it
changes only when the theme does. Result: `{ bg: 'brand-500' }` and
`{ tablet: { p: 4 } }` get autocomplete and type-checking, before the first build too.

`build.scanCss` (a path, glob or array) limits the types to the stylesheets it
lists. Without `themeTypes` it writes `.csszyx/theme.d.ts`, which `tsconfig.json`
must list in `"include"`.

## Tailwind v4 Compatibility

- Requires `@tailwindcss/vite` or `@tailwindcss/postcss` v4.x
- `csszyx` Vite plugin MUST come before `tailwindcss` in plugins array
- All spacing values are dynamic (any integer, 0.5-step decimals work bare)
- Arbitrary values: `{ p: '5px' }` → `p-[5px]` (auto-wrapped)
- CSS variables: `{ p: '--my-var' }` → `p-(--my-var)` (auto-wrapped)
- Build-time functions: `{ text: '--spacing(4)' }` → `text-[--spacing(4)]`
- Grid auto-track spacing: `{ autoCols: 12, autoRows: 16 }` → `auto-cols-12 auto-rows-16`
- Tailwind prefix: with `@import "tailwindcss" prefix(tw)` the build writes it for you — keep writing `sz={{ p: 4 }}`, never `tw:` inside `sz`; it emits `tw:p-4`. Write `tw:` only in hand-written `className` strings

## Migrate CLI

Convert `className=` (JSX/TSX) or `class=` (HTML) to `sz=` props:

### Basic usage

```bash
npx @csszyx/cli migrate src/           # migrate all JSX/TSX/HTML under src/
npx @csszyx/cli migrate --dry-run      # preview changes without writing files
npx @csszyx/cli migrate --ignore "**/*.test.tsx,**/{fixtures,mocks}/**"
npx @csszyx/cli migrate --pattern "src/components/**/*.tsx"
npx @csszyx/cli migrate --keys-only    # upgrade existing csszyx code: normalize sz KEYS only, leave className untouched
```

Migration logs are written to `.csszyx/logs/`. Add `.csszyx/` to `.gitignore`.

### `--keys-only` — upgrade existing csszyx code (not a Tailwind→sz migration)

Plain `migrate` converts Tailwind `className` strings into `sz` props — for
adopting csszyx. If you ALREADY use csszyx and are bumping a version that renamed
sz-prop keys to their canonical form (e.g. the 0.9.10 → 0.10.0 key normalization),
use `--keys-only`: it rewrites legacy sz-prop keys to canonical inside `sz={...}`
and leaves `className` (and everything else) completely untouched. It only edits
JSX/TSX (HTML has no sz objects). This is the safe, surgical upgrade path — it
won't touch your hand-written classes.

```bash
npx @csszyx/cli migrate --keys-only --dry-run   # preview the key rewrites first
```

### Audit — discover unrecognized classes

```bash
npx @csszyx/cli migrate --audit        # scan + write .csszyx-todo.json (no file edits)
```

`.csszyx-todo.json` is a snapshot map of every class csszyx couldn't recognize.
Each entry starts as `"sz:todo"` (not yet decided). A later audit keeps the entries you
have decided, and lists each other class it finds as `"sz:todo"`:

```json
{
  "btn": "sz:todo",
  "custom-card": "sz:todo"
}
```

### `.csszyx-todo.json` resolution routes

Edit the file to tell csszyx what to do with each class:

| Value                      | Meaning                                          |
| -------------------------- | ------------------------------------------------ |
| `"sz:todo"`                | Not yet decided — skip, surface in reports       |
| `"sz:keep"`                | Keep in `className`, acknowledged as intentional |
| `"sz:remove"`              | Drop from output entirely                        |
| `{ p: 4, bg: 'blue-500' }` | Direct sz object — merge into sz prop            |
| `"p-4 bg-blue-500"`        | Tailwind string — auto-converted to sz           |
| `null` / `false`           | Same as `"sz:todo"` (backwards compat)           |

`sz:todo` entries always skip conversion — they are never silently parsed, even if
the class happens to be a valid Tailwind class. This prevents accidental conversion
of classes the developer has explicitly flagged as "not yet decided."

### Display utilities

`csszyx migrate` emits canonical display props, not boolean sugar:

| Tailwind      | Migrated sz                  |
| ------------- | ---------------------------- |
| `block`       | `{ display: 'block' }`       |
| `inline`      | `{ display: 'inline' }`      |
| `flex`        | `{ display: 'flex' }`        |
| `inline-flex` | `{ display: 'inline-flex' }` |
| `hidden`      | `{ display: 'none' }`        |

Boolean sugar like `{ flex: true }` was removed — use `{ display: 'flex' }`.
The migrate command uses `display` so duplicate display utilities are visible as
one semantic CSS property. Two classes that set the same thing in one variant
scope, such as `block flex` or `md:p-4 md:p-2`, stay in `className`, and migrate
lists them: an `sz` key holds one value. A `group` or `peer` marker beside its own
variants (`group group-hover:p-4`) stays there for the same reason. Migrate does
not list it, since that is its final form. `flex flex-1` is safe and migrates to
`{ display: 'flex', flex: '1' }` (the `flex` shorthand stays — only the
`flex: true` display alias was removed).

### `--resolve-todos` — apply the resolution map

```bash
npx @csszyx/cli migrate --resolve-todos .csszyx-todo.json
```

Reads `.csszyx-todo.json` and applies it during migration.
`--resolve-todos` is **read-only**: it never writes to the todo file.
On a file an earlier pass already migrated, the classes the map decides merge into the
element's existing `sz={{ … }}` object; a key that object already sets is left alone and
reported, and undecided classes keep their `@sz-todo` marker.
The new keys go where a single pass over all the classes would put them, so `p-2` merged
into `{ px: 4 }` gives `{ p: 2, px: 4 }`.
Still-unresolved classes appear in the console and log only.
Re-run `--audit` to get a fresh snapshot when ready.

### What migrate needs

`migrate` runs on the native engine and needs the `@csszyx/core-<platform>` package for
your platform, which npm installs automatically on Linux, macOS and Windows for x64 and
arm64. There is no second implementation behind it, so on a platform with no prebuilt
binary — or after an install that skipped optional packages — migrate reports that the
platform package is missing instead of producing different output. Building and the
runtime are unaffected: those fall back to the WASM engine that ships in the package.

### `--inject-todos` — mark unrecognized classes in code

```bash
npx @csszyx/cli migrate --inject-todos
```

Adds a `@sz-todo` comment above each element with unrecognized classes, and the comment
names them: `{/* @sz-todo: classname1, classname2 */}` between the children of an element,
`/* @sz-todo: classname1, classname2 */` anywhere else. Grep for it, or skim the diff, to
find what still needs attention. When `--resolve-todos` is active, `--inject-todos` is
automatically enabled for still-unresolved classes, and that pass takes out the comments
of the classes the map decides.

### Full workflow

```bash
# 1. Dry run to preview
npx @csszyx/cli migrate --dry-run

# 2. Audit to find unknowns
npx @csszyx/cli migrate --audit
# → writes .csszyx-todo.json

# 3. Edit .csszyx-todo.json
# → set "sz:keep", "sz:remove", or direct sz objects for each entry

# 4. Apply with resolution map
npx @csszyx/cli migrate --resolve-todos .csszyx-todo.json

# 5. Re-audit if anything remains unresolved
npx @csszyx/cli migrate --audit
```

### HTML files

Converts `class="..."` → `sz="..."`. FOUC prevention CSS is injected into
`<head>` by default. Runtime script injection is **opt-in** — without it,
`[sz]` elements stay hidden (FOUC CSS hides them until the runtime sets
`body.sz-ready`).

```bash
# CDN runtime (default URL: https://cdn.csszyx.com/runtime.js)
npx @csszyx/cli migrate public/ --inject-runtime cdn
# Local runtime (default path: csszyx-runtime.js)
npx @csszyx/cli migrate public/ --inject-runtime local
# Custom URLs
npx @csszyx/cli migrate public/ --inject-runtime cdn --cdn-url https://my-cdn.com/csszyx.js
npx @csszyx/cli migrate public/ --inject-runtime local --local-path ./vendor/csszyx-runtime.js
# Format and FOUC options
npx @csszyx/cli migrate public/ --braces    # sz="{ p: 4 }" instead of sz="p: 4"
npx @csszyx/cli migrate public/ --no-fouc  # skip FOUC prevention CSS injection
```
