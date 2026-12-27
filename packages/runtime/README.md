# @csszyx/runtime

Runtime helpers for [CSSzyx](https://github.com/nguyennhutien/csszyx) — className
composition, mangle-aware merging, variant authoring, box-model class routing,
and SSR hydration guards.

Most CSSzyx styling is **zero-runtime**: the build plugin compiles `sz` props to
static class strings. This package is what runs in the browser for the parts
that can't be static — resolving variant factories, merging overrides, routing
classes to nested elements, and verifying the mangle map during hydration.

## Installation

```bash
pnpm add @csszyx/runtime
```

Keep it a **direct** dependency: the build transform injects bare
`@csszyx/runtime` imports into your modules, which strict package managers
(pnpm) only resolve for direct dependencies.

## The helpers you author with

> Helpers with a `_` prefix (`_sz`, `_szMerge`, …) are **compiler-injected** —
> the build transform emits calls to them. Don't hand-author them; use the
> public names below.

The full-runtime `_szMerge` uses the same mangle-aware last-wins merge as
`szcn`; generated `className + sz` merges therefore follow the same override
contract. The deliberately tiny `@csszyx/runtime/lite` compatibility
helper only removes exact duplicate tokens.

### `szr(...inputs)` — resolve to a className

Resolves sz objects and/or class strings into one mangle-aware className.
Concatenates, filters falsy — the hand-written name for what the compiler
injects as `_sz`.

```tsx
import { szcn, szr, szv } from "@csszyx/runtime";

const cardSz = szv({ variants: { pad: { lg: { p: 8 } } } });
const cardCls = (selection?: Parameters<typeof cardSz>[0]) =>
  szr(cardSz(selection));

<div className={szcn(cardCls({ pad: "lg" }), isActive && "active")} />;
```

### `szcn(...classes)` — merge with last-wins override

Merges className strings so a later class **overrides** an earlier one of the
same utility — the merge for the single resolution point of a layered
component, and for combining a part's defaults with a consumer override.

```ts
import { szcn } from "@csszyx/runtime";

szcn("gap-2 p-4", "gap-8"); // → 'p-4 gap-8'   (gap-8 wins)
szcn("pb-4", "p-8"); // → 'p-8'         (shorthand covers the longhand)
szcn("text-base", "text-sm"); // → 'text-sm'     (same CSS properties)
szcn("text-red-500", "text-sm"); // → 'text-red-500 text-sm' (color vs size co-exist)
```

These results need the table a csszyx build registers. The runtime used on its
own, with no build, removes only exact repeats and says so once in development.

Unlike `tailwind-merge`, `szcn` keeps working in production builds where CSSzyx
**mangles** class names — it decodes tokens through the runtime mangle map
before merging.

It merges on a table the build settles from your compiled Tailwind CSS, not on
class names: a later class removes an earlier one when it sets every CSS
property the earlier one sets, in the same variant context. Custom `@theme`
tokens, `@utility` classes and plugin utilities therefore merge with nothing to
register. Fail-safe contract: a class the table has no entry for is kept, never
dropped — including every class on a build lane that ships no table (the
esbuild family), where `szcn` only drops exact repeats.

### `szv(config)` — variant authoring

Type-safe variant factory (the CVA equivalent for sz objects). The build
extracts and safelists every variant combination. Call the factory in one `szr`
wrapper only: a csszyx build turns that call into a lookup in a table of class strings,
while `sz={buttonSz(…)}` lowers the object in the browser.

```tsx
import { szr, szv } from "@csszyx/runtime";

const buttonSz = szv({
  base: { display: "inline-flex", rounded: "md" },
  variants: {
    intent: {
      primary: { bg: "blue-500", color: "white" },
      danger: { bg: "red-500", color: "white" },
    },
  },
  defaultVariants: { intent: "primary" },
});

const buttonCls = (selection?: Parameters<typeof buttonSz>[0]) =>
  szr(buttonSz(selection));

<button className={buttonCls({ intent: "danger" })} />;
```

### `splitBox(className)` — route one className to nested elements

Partitions a flat className at the CSS box-model border line: margin/position
onto the outer element, padding/overflow/text onto the inner one. Comes with a
class toolkit — `classify`, `has`, `pick`, `omit` — and sz-object analogs
(`splitBoxSz`, `hasSz`, `pickSz`, `omitSz`).

```ts
import { splitBox } from "@csszyx/runtime";

const { outer, inner } = splitBox("m-4 px-2 md:flex");
// outer: "m-4"   inner: "px-2 md:flex"
```

The vocabulary is atomic utilities — a class whose name states one feature. A
custom `@utility` declaring several properties at once is out of scope on
purpose: `classify` returns `undefined` for it and the helpers leave it where
it is, rather than guessing which element half of its declarations belong to.

For a project that only reads className strings, `@csszyx/runtime/split`
publishes these five without the sz-object adapters — worth 19% under
`require()` (25.2 KB gz against 31.2 KB), and within 73 B of the main entry
under a bundler that tree-shakes. It is a smaller entry, not a dependency-free
one: `@csszyx/compiler` stays in the graph because both halves of the toolkit
live in one module.

### `stripSzProps(props)` — safe prop forwarding

Removes `sz`/`szs`/`szRecover` from a props object before spreading onto a DOM
element, so wrappers don't leak framework props into the DOM.

## SSR hydration guards

In production, CSSzyx injects a mangle map and SHA-256 checksum into the HTML.
These helpers verify integrity during hydration and abort — preserving the
server-rendered HTML — instead of hydrating against a mismatched map:

```ts
import { guardHydration, loadManifestFromDOM } from "@csszyx/runtime";

const manifest = loadManifestFromDOM();
if (manifest && !guardHydration(manifest)) {
  console.error("Hydration guard failed — mangle map mismatch");
}
```

The full surface — `verifyMangleChecksum` / `verifyMangleChecksumAsync`,
`abortHydration`, `isHydrationAborted`, `attemptCSRRecovery`,
`verifyRecoveryToken`, `getHydrationErrors` — is documented in the
[runtime reference](https://csszyx.com/docs/reference/runtime/). Per-element
recovery is opted in via the `szRecover` JSX attribute (`"csr"` or
`"dev-only"`), not a global flag.

## Lite entry

`@csszyx/runtime/lite` ships only the injected concatenation helpers (`_sz`,
`_sz2`, `_sz3`, `_szMerge`, `__szColorVar`) with no hydration machinery — for
edge/serverless bundles that only need the compiled output to run.

## Documentation

Full API reference with worked examples:
<https://csszyx.com/docs/reference/runtime/>

## License

MIT
