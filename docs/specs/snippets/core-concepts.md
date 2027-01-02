# Core Concepts

## Styling with Utility Classes

## Basic Utilities

Simple property-value mappings.

| Concept              | CSS Property                             | Tailwind v4 Class | `sz` Prop (Canonical) |
| :------------------- | :--------------------------------------- | :---------------- | :-------------------- |
| **Padding**          | `padding: 1.5rem`                        | `p-6`             | `{ p: 6 }`            |
| **Background Color** | `background-color: var(--color-sky-500)` | `bg-sky-500`      | `{ bg: 'sky-500' }`   |
| **Text Color**       | `color: white`                           | `text-white`      | `{ color: 'white' }`  |
| **Border Radius**    | `border-radius: var(--radius-lg)`        | `rounded-lg`      | `{ rounded: 'lg' }`   |
| **Box Shadow**       | `box-shadow: var(--shadow-xl)`           | `shadow-xl`       | `{ shadow: 'xl' }`    |
| **Flex Container**   | `display: flex`                          | `flex`            | `{ display: 'flex' }` |

## State Modifiers (Hover, Focus)

Handling pseudo-classes using nested objects.

| Concept              | CSS Rule (Simplified)                 | Tailwind v4 Class           | `sz` Prop (Object Syntax)                    |
| :------------------- | :------------------------------------ | :-------------------------- | :------------------------------------------- |
| **Hover State**      | `&:hover { background-color: (etc) }` | `hover:bg-sky-700`          | `{ hover: { bg: 'sky-700' } }`               |
| **Focus State**      | `&:focus { outline: (etc) }`          | `focus:outline-none`        | `{ focus: { outline: 'none' } }`             |
| **Active State**     | `&:active { opacity: 0.8 }`           | `active:opacity-80`         | `{ active: { opacity: 80 } }`                |
| **Disabled + Hover** | `&:disabled:hover { (etc) }`          | `disabled:hover:bg-sky-500` | `{ disabled: { hover: { bg: 'sky-500' } } }` |

## Responsive Design (Breakpoints)

Handling media queries via properties.

| Concept              | CSS Rule                            | Tailwind v4 Class | `sz` Prop (Object Syntax)     |
| :------------------- | :---------------------------------- | :---------------- | :---------------------------- |
| **Small Breakpoint** | `@media (width >= 40rem) { (etc) }` | `sm:grid-cols-3`  | `{ sm: { gridCols: 3 } }`     |
| **Medium Layout**    | `@media (width >= 48rem) { (etc) }` | `md:flex`         | `{ md: { display: 'flex' } }` |
| **Large Spacing**    | `@media (width >= 64rem) { (etc) }` | `lg:px-8`         | `{ lg: { px: 8 } }`           |

## Dark Mode

Handling `prefers-color-scheme` or class-based dark mode.

| Concept             | CSS Rule                                        | Tailwind v4 Class  | `sz` Prop (Object Syntax)      |
| :------------------ | :---------------------------------------------- | :----------------- | :----------------------------- |
| **Dark Background** | `@media (prefers-color-scheme: dark) { (etc) }` | `dark:bg-gray-800` | `{ dark: { bg: 'gray-800' } }` |
| **Dark Text**       | `(etc) { color: white }`                        | `dark:text-white`  | `{ dark: { color: 'white' } }` |

## Composition (Filters & Transforms)

Composing multiple classes for a single effect.

| Concept              | CSS Rule                         | Tailwind v4 Class   | `sz` Prop (Canonical)             |
| :------------------- | :------------------------------- | :------------------ | :-------------------------------- |
| **Filter Blur**      | `filter: blur((etc)) (etc)`      | `blur-sm`           | `{ blur: 'sm' }`                  |
| **Filter Grayscale** | `filter: grayscale((etc)) (etc)` | `grayscale`         | `{ grayscale: true }`             |
| **Combined**         | `filter: (etc)`                  | `blur-sm grayscale` | `{ blur: 'sm', grayscale: true }` |

## Arbitrary Values

Mapping precise, non-theme values to JIT syntax (Arbitrary Properties or Values).

| Concept              | CSS Property                                                | Tailwind v4 Class                    | `sz` Prop (Object Syntax)                  | Note                                              |
| :------------------- | :---------------------------------------------------------- | :----------------------------------- | :----------------------------------------- | :------------------------------------------------ |
| **Arbitrary Color**  | `background-color: #316ff6`                                 | `bg-[#316ff6]`                       | `{ bg: '#316ff6' }`                        | Preferred over inline styles for caching.         |
| **Arbitrary Size**   | `width: 333px`                                              | `w-[333px]`                          | `{ w: '333px' }`                           | Explicit unit required string.                    |
| **Data Prop**        | `content: attr(data-content)`                               | `content-[attr(data-content)]`       | `{ content: 'attr(data-content)' }`        | Complex arbitrary strings.                        |
| **CSS Variable**     | `padding: var(--gap)`                                       | `p-(--gap)`                          | `{ p: '--gap' }`                           | Bare `--name` → **parenthesized** var sugar.      |
| **Build-Time Fn**    | `font-size: calc(var(--spacing) * 4)`                       | `text-[--spacing(4)]`                | `{ text: '--spacing(4)' }`                 | `--name(...)` → **bracketed** arbitrary (v4.3.2). |
| **Alpha Fn (color)** | `color: color-mix(in oklab, var(--brand) 50%, transparent)` | `text-[--alpha(var(--brand)_/_50%)]` | `{ color: '--alpha(var(--brand) / 50%)' }` | Tailwind color function; same `--fn(...)` rule.   |

**`--` prefix — the one rule that decides parens vs brackets** (applies to EVERY
value position — `p`, `bg`, `m`, `w`, `text`, …, not just font-size):

- A **bare** `--name` (no call) is a **CSS variable** → `x-(--name)`.
  `{ bg: '--brand' }` → `bg-(--brand)`. **Never** `bg-[--brand]`.
- A **`--name(...)`** shaped value (a balanced function call spanning the whole
  value) is a **Tailwind build-time function** → `x-[--name(...)]` (v4.3.2+).
  `{ p: '--spacing(2)' }` → `p-[--spacing(2)]`. Works for any function
  (`--spacing()`, `--alpha()`, …), not a fixed list.
- Either way you write **no brackets and no parens in `sz`** — the compiler picks
  the right wrapper from the value's shape.
- **A number is the exception.** The compiler never wraps one, and a string
  that spells a number is that number: `{ grow: 2.5 }` -> `grow-2.5`,
  `{ opacity: '.5' }` -> `opacity-0.5`, which is 0.5% as in Tailwind
  (`opacity: 50` for 50%, `opacity: '[.5]'` for the CSS value).
  Off Tailwind's scale, a property that takes a plain number gets brackets you write:
  `{ grow: '[2.5]' }` -> `grow-[2.5]`, `{ weight: '[450]' }` -> `font-[450]`;
  a length, percent, angle or time takes its unit: `{ p: '1.4rem' }`,
  `{ toPos: '12.5%' }`, `{ duration: '150ms' }`.

**Global Parsing Rule**: The compiler **MUST normalize whitespace** in arbitrary variant _keys_ before generation.

- `{ '[ & > span ]': (etc) }` -> `[&>span]:(etc)` — whitespace in arbitrary selector keys is stripped
- Values other than numbers never need brackets: `{ w: 'calc(100% - 20px)' }` -> `w-[calc(100%_-_20px)]` — the compiler auto-wraps arbitrary values
- Matching does not depend on user formatting.

## Complex Selectors & Modifiers

Handling `group-*`, `peer-*`, and arbitrary variants.

| Concept                         | CSS Rule                                  | Tailwind v4 Class             | `sz` Prop (Object Syntax)                       | Note                                                                                                                    |
| :------------------------------ | :---------------------------------------- | :---------------------------- | :---------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------- |
| **Group Hover**                 | `.group:hover .group-hover:text-blue-500` | `group-hover:text-blue-500`   | `{ group: { hover: { color: 'blue-500' } } }`   | **Sugar**: Nested `group` key acts as modifier scope.                                                                   |
| **Peer Focus**                  | `.peer:focus ~ .peer-focus:text-blue-500` | `peer-focus:text-blue-500`    | `{ peer: { focus: { color: 'blue-500' } } }`    | **Sugar**: Nested `peer` key.                                                                                           |
| **Data Attribute**              | `&[data-active] (etc)`                    | `data-[active]:text-blue-500` | `{ data: { active: { color: 'blue-500' } } }`   | **Sugar**: Maps to `data-[key]`.                                                                                        |
| **ARIA Attribute**              | `&[aria-expanded="true"] (etc)`           | `aria-expanded:text-blue-500` | `{ aria: { expanded: { color: 'blue-500' } } }` | **Sugar**: Maps to `aria-[key]`.                                                                                        |
| **Arbitrary Variant**           | `& > span`                                | `[&>span]:text-blue-500`      | `{ '[& > span]': { color: 'blue-500' } }`       |                                                                                                                         |
| **Important Modifier**          | `color: red !important`                   | `text-red-500!`               | `{ color: 'red-500!' }`                         | **New**: Trailing `!` in value maps to trailing `!` in class.                                                           |
| **Important + arbitrary value** | `font-size: 14px !important`              | `text-[14px]!`                | `{ text: '14px!' }`                             | The `!` sits **outside** the brackets. csszyx looks at the value without its `!`, so it still reads `14px` as a length. |

## Style Conflict Management

Inherently solved by the `sz` object model.

| Concept                   | Traditional Class Issue                              | `sz` Solution                               | Explanation                                                                                                                         |
| :------------------------ | :--------------------------------------------------- | :------------------------------------------ | :---------------------------------------------------------------------------------------------------------------------------------- |
| **Duplicate Properties**  | `class="p-4 p-8"` (Last one wins based on CSS order) | `{ p: 4, p: 8 }` (Syntax Error or Override) | JS objects cannot have duplicate keys. Last key wins _at source_, predictable.                                                      |
| **Longhand vs Shorthand** | `px-4 p-8` (Conflict)                                | `{ px: 4, p: 8 }`                           | The compiler must handle logical ordering (e.g. general `p` before specific `px`). **Implementation details** in compiler strategy. |

## Prefix Option

Handling global configuration prefixes.

| Concept            | Config       | Tailwind v4 Output | `sz` Prop Input                                                         |
| :----------------- | :----------- | :----------------- | :---------------------------------------------------------------------- |
| **Utility Prefix** | `prefix(tw)` | `tw:text-center`   | `{ textAlign: 'center' }`                                               |
| **Result**         |              |                    | Compiler prepends `tw:` to all generated utility classes if configured. |

## Hover, Focus, and Other States

## Pseudo-classes

Standard interactive states.

| Concept                  | Tailwind v4 Class                                        | `sz` Prop (Object Syntax)                                                              | Note                        |
| :----------------------- | :------------------------------------------------------- | :------------------------------------------------------------------------------------- | :-------------------------- |
| **Hover, Focus, Active** | `hover:bg-red-500 focus:bg-blue-500 active:bg-green-500` | `{ hover: { bg: 'red-500' }, focus: { bg: 'blue-500' }, active: { bg: 'green-500' } }` |                             |
| **First/Last Child**     | `first:pt-0 last:pb-0`                                   | `{ first: { pt: 0 }, last: { pb: 0 } }`                                                |                             |
| **Odd/Even Child**       | `odd:bg-white even:bg-gray-500`                          | `{ odd: { bg: 'white' }, even: { bg: 'gray-500' } }`                                   |                             |
| **First of Type**        | `first-of-type:block`                                    | `{ firstOfType: { display: 'block' } }`                                                | **Sugar**: CamelCase alias. |
| **Only Child**           | `only:block`                                             | `{ only: { display: 'block' } }`                                                       |                             |
| **Empty**                | `empty:hidden`                                           | `{ empty: { display: 'none' } }`                                                       |                             |
| **Visited**              | `visited:text-purple-500`                                | `{ visited: { color: 'purple-500' } }`                                                 |                             |
| **Focus Within**         | `focus-within:ring`                                      | `{ focusWithin: { ring: true } }`                                                      | **Sugar**: CamelCase alias. |
| **Focus Visible**        | `focus-visible:ring`                                     | `{ focusVisible: { ring: true } }`                                                     | **Sugar**: CamelCase alias. |
| **Target**               | `target:shadow`                                          | `{ target: { shadow: true } }`                                                         |                             |

## :has()

Styling based on descendants.

| Concept                       | Tailwind v4 Class                       | `sz` Prop (Object Syntax)                                  | Note                                                                                                    |
| :---------------------------- | :-------------------------------------- | :--------------------------------------------------------- | :------------------------------------------------------------------------------------------------------ |
| **Has Descendant**            | `has-[img]:bg-blue-500`                 | `{ has: { img: { bg: 'blue-500' } } }`                     | **Sugar**: Nested selector.                                                                             |
| **Has State**                 | `has-checked:bg-blue-500`               | `{ has: { checked: { bg: 'blue-500' } } }`                 | **Sugar**: a state key writes Tailwind's `has-*` form (`has-focus-visible` from `focusVisible`).        |
| **Has Inner State**           | `has-[input:disabled]:bg-blue-500`      | `{ has: { '[input:disabled]': { bg: 'blue-500' } } }`      | A custom selector is in brackets: here, the state of the element inside.                                |
| **Has Inner Negated State**   | `has-[input:not(:checked)]:bg-blue-500` | `{ has: { '[input:not(:checked)]': { bg: 'blue-500' } } }` | Not `has: { input: { not: { checked: … } } }`, which tests this element (`has-nested-state`).           |
| **Has Inner Attribute**       | `has-[a[data-open]]:bg-blue-500`        | `{ has: { '[a[data-open]]': { bg: 'blue-500' } } }`        | `[aria-expanded=true]` for an ARIA state.                                                               |
| **Has, This Element's State** | `disabled:has-[input]:bg-blue-500`      | `{ disabled: { has: { input: { bg: 'blue-500' } } } }`     | `has: { input: { disabled: … } }` means the same, and csszyx reports it as `has-nested-state` (`info`). |
| **Arbitrary Has**             | `has-[.custom-class]:block`             | `{ has: { '.custom-class': { display: 'block' } } }`       | An element, a class or an attribute. A state takes no colon: `checked`, as at the top level.            |

A breakpoint, `dark`, `print` or a pseudo-element has no `has-*` form:
`{ has: { sm: … } }` keeps `has-[:sm]` and is reported as
`has-argument-variant`.

## Styling based on parent state (Groups)

Styling children based on parent `group` class.

| Concept                      | Tailwind v4 Class                        | `sz` Prop (Object Syntax)                                          | Note                                     |
| :--------------------------- | :--------------------------------------- | :----------------------------------------------------------------- | :--------------------------------------- |
| **Group Hover**              | `group-hover:text-white`                 | `{ group: { hover: { color: 'white' } } }`                         | **Sugar**: Nested scope.                 |
| **Group Focus**              | `group-focus:text-white`                 | `{ group: { focus: { color: 'white' } } }`                         |                                          |
| **Group Active**             | `group-active:text-white`                | `{ group: { active: { color: 'white' } } }`                        |                                          |
| **Nested Groups**            | `group-hover/name:text-white`            | `{ group: { name: { hover: { color: 'white' } } } }`               | **Sugar**: Scope name as nested key.     |
| **Arbitrary Groups**         | `group-[.is-published]:block`            | `{ group: { '.is-published': { display: 'block' } } }`             |                                          |
| **Arbitrary Groups (named)** | `group-[.is-published]/card:block`       | `{ group: { card: { '.is-published': { display: 'block' } } } }`   | Name after the brackets.                 |
| **Group Has**                | `group-has-[a]:block`                    | `{ group: { has: { a: { display: 'block' } } } }`                  |                                          |
| **Group Has State**          | `group-has-checked:block`                | `{ group: { has: { checked: { display: 'block' } } } }`            | Tailwind's `has-*` form, as under `has`. |
| **Group Has (named)**        | `group-has-checked/card:block`           | `{ group: { card: { has: { checked: { display: 'block' } } } } }`  | Name after the `has-*` form.             |
| **Group Data**               | `group-data-[active]:text-blue-500`      | `{ group: { data: { active: { color: 'blue-500' } } } }`           | **Sugar**: Nested `data` key.            |
| **Group Data (named)**       | `group-data-[active]/card:text-blue-500` | `{ group: { card: { data: { active: { color: 'blue-500' } } } } }` | Name before `data` key.                  |
| **Group Data (value match)** | `group-data-[state=open]:block`          | `{ group: { data: { 'state=open': { display: 'block' } } } }`      | `=` in key → bracket form always.        |
| **Group ARIA**               | `group-aria-expanded:block`              | `{ group: { aria: { expanded: { display: 'block' } } } }`          | Standard states: bare form.              |
| **Group ARIA (arbitrary)**   | `group-aria-[current=page]:font-bold`    | `{ group: { aria: { 'current=page': { weight: 'bold' } } } }`      | Non-standard: bracket form.              |

## Styling based on sibling state (Peers)

Styling based on previous sibling `peer` class.

| Concept                     | Tailwind v4 Class                       | `sz` Prop (Object Syntax)                                      | Note                                 |
| :-------------------------- | :-------------------------------------- | :------------------------------------------------------------- | :----------------------------------- |
| **Peer Hover**              | `peer-hover:text-white`                 | `{ peer: { hover: { color: 'white' } } }`                      | **Sugar**: Nested scope.             |
| **Peer Checked**            | `peer-checked:bg-blue-500`              | `{ peer: { checked: { bg: 'blue-500' } } }`                    |                                      |
| **Differentiating Peers**   | `peer-checked/name:bg-blue-500`         | `{ peer: { name: { checked: { bg: 'blue-500' } } } }`          | **Sugar**: Scope name as nested key. |
| **Arbitrary Peers**         | `peer-[.is-dirty]:block`                | `{ peer: { '.is-dirty': { display: 'block' } } }`              |                                      |
| **Arbitrary Peers (named)** | `peer-[.is-dirty]/email:block`          | `{ peer: { email: { '.is-dirty': { display: 'block' } } } }`   | Name after the brackets.             |
| **Peer Data**               | `peer-data-[active]:text-blue-500`      | `{ peer: { data: { active: { color: 'blue-500' } } } }`        | **Sugar**: Nested `data` key.        |
| **Peer Data (value match)** | `peer-data-[state=open]:block`          | `{ peer: { data: { 'state=open': { display: 'block' } } } }`   | `=` in key → bracket form always.    |
| **Peer ARIA**               | `peer-aria-checked:bg-blue-500`         | `{ peer: { aria: { checked: { bg: 'blue-500' } } } }`          | Standard states: bare form.          |
| **Peer ARIA (arbitrary)**   | `peer-aria-[invalid=true]:text-red-500` | `{ peer: { aria: { 'invalid=true': { color: 'red-500' } } } }` | Non-standard: bracket form.          |

## :not()

Inverse conditions.

| Concept          | Tailwind v4 Class                   | `sz` Prop (Object Syntax)                                         | Note                                     |
| :--------------- | :---------------------------------- | :---------------------------------------------------------------- | :--------------------------------------- |
| **Not Hover**    | `not-hover:opacity-75`              | `{ not: { hover: { opacity: 75 } } }`                             |                                          |
| **Not First**    | `not-first:mt-4`                    | `{ not: { first: { mt: 4 } } }`                                   |                                          |
| **Not Supports** | `not-supports-[display:grid]:block` | `{ not: { supports: { 'display:grid': { display: 'block' } } } }` |                                          |
| **Not Has**      | `not-has-checked:opacity-50`        | `{ not: { has: { checked: { opacity: 50 } } } }`                  | Tailwind's `has-*` form, as under `has`. |

## Pseudo-elements

Advanced content styling.

| Concept          | Tailwind v4 Class           | `sz` Prop (Object Syntax)                       | Note                  |
| :--------------- | :-------------------------- | :---------------------------------------------- | :-------------------- |
| **Before/After** | `before:content-['']`       | `{ before: { content: "''" } }`                 |                       |
| **Placeholder**  | `placeholder:text-gray-500` | `{ placeholder: { color: 'gray-500' } }`        |                       |
| **File**         | `file:border`               | `{ file: { border: true } }`                    |                       |
| **Marker**       | `marker:text-blue-500`      | `{ marker: { color: 'blue-500' } }`             |                       |
| **Selection**    | `selection:bg-pink-500`     | `{ selection: { bg: 'pink-500' } }`             |                       |
| **First Line**   | `first-line:uppercase`      | `{ firstLine: { textTransform: 'uppercase' } }` | **Sugar**: CamelCase. |
| **First Letter** | `first-letter:text-7xl`     | `{ firstLetter: { text: '7xl' } }`              | **Sugar**: CamelCase. |
| **Backdrop**     | `backdrop:blur`             | `{ backdrop: { blur: true } }`                  |                       |

## Media & Feature Queries

Environment-based styling.

| Concept               | Tailwind v4 Class                 | `sz` Prop (Object Syntax)                                     | Note                          |
| :-------------------- | :-------------------------------- | :------------------------------------------------------------ | :---------------------------- |
| **Breakpoints**       | `md:block lg:flex`                | `{ md: { display: 'block' }, lg: { display: 'flex' } }`       |                               |
| **Container Queries** | `@md:block @lg:flex`              | `{ '@md': { display: 'block' }, '@lg': { display: 'flex' } }` | **Note**: String key for `@`. |
| **Reduced Motion**    | `motion-reduce:hidden`            | `{ motionReduce: { display: 'none' } }`                       | **Sugar**: CamelCase.         |
| **Prefers Contrast**  | `contrast-more:border`            | `{ contrastMore: { border: true } }`                          |                               |
| **Forced Colors**     | `forced-colors:border-gray-500`   | `{ forcedColors: { borderColor: 'gray-500' } }`               | **Sugar**: CamelCase.         |
| **Inverted Colors**   | `inverted-colors:invert`          | `{ invertedColors: { invert: true } }`                        | **Sugar**: CamelCase.         |
| **Pointer**           | `pointer-coarse:p-4`              | `{ pointerCoarse: { p: 4 } }`                                 | **Sugar**: CamelCase.         |
| **Any-Pointer**       | `any-pointer-fine:cursor-pointer` | `{ anyPointerFine: { cursor: 'pointer' } }`                   | v4.1. **Sugar**: CamelCase.   |
| **User Valid**        | `user-valid:border-green-500`     | `{ userValid: { borderColor: 'green-500' } }`                 | v4.1. Form validation state.  |
| **User Invalid**      | `user-invalid:border-red-500`     | `{ userInvalid: { borderColor: 'red-500' } }`                 | v4.1. Form validation state.  |
| **Details Content**   | `details-content:block`           | `{ detailsContent: { display: 'block' } }`                    | v4.1. **Sugar**: CamelCase.   |
| **Print**             | `print:hidden`                    | `{ print: { display: 'none' } }`                              |                               |
| **Orientation**       | `portrait:hidden`                 | `{ portrait: { display: 'none' } }`                           |                               |
| **Scripting**         | `noscript:block`                  | `{ noscript: { display: 'block' } }`                          |                               |
| **Supports**          | `supports-[display:grid]:grid`    | `{ supports: { 'display:grid': { display: 'grid' } } }`       |                               |
| **Starting Style**    | `starting:opacity-0`              | `{ starting: { opacity: 0 } }`                                |                               |

## Attribute Selectors

Data and state attributes.

| Concept             | Tailwind v4 Class           | `sz` Prop (Object Syntax)                   | Note |
| :------------------ | :-------------------------- | :------------------------------------------ | :--- |
| **Data Attributes** | `data-[active]:bg-blue-500` | `{ data: { active: { bg: 'blue-500' } } }`  |      |
| **ARIA States**     | `aria-checked:bg-blue-500`  | `{ aria: { checked: { bg: 'blue-500' } } }` |      |
| **RTL/LTR**         | `rtl:mr-2`                  | `{ rtl: { mr: 2 } }`                        |      |
| **Open**            | `open:bg-white`             | `{ open: { bg: 'white' } }`                 |      |
| **Inert**           | `inert:opacity-50`          | `{ inert: { opacity: 50 } }`                |      |

## Variant keys in Tailwind's spelling

A quoted key can name a variant in the form Tailwind writes it. Its value is
an object of sz keys, as under any variant.

| Concept                    | Tailwind v4 Class                      | `sz` Prop (Object Syntax)                           | Note                                             |
| :------------------------- | :------------------------------------- | :-------------------------------------------------- | :----------------------------------------------- |
| **Arbitrary data variant** | `data-[ending-style]:translate-x-full` | `{ 'data-[ending-style]': { translateX: 'full' } }` |                                                  |
| **Bare data variant**      | `data-open:sr-only`                    | `{ 'data-open': { srOnly: true } }`                 | Attribute presence (Tailwind v4).                |
| **Bare ARIA state**        | `aria-checked:opacity-50`              | `{ 'aria-checked': { opacity: 50 } }`               | Built-in ARIA set only: others use `[...]`.      |
| **Scope compound**         | `group-hover:translate-x-full`         | `{ 'group-hover': { translateX: 'full' } }`         | Also `peer-*`, `not-*` with a known state.       |
| **Arbitrary selector**     | `[&>li]:translate-x-full`              | `{ '[&>li]': { translateX: 'full' } }`              |                                                  |
| **Arbitrary breakpoint**   | `min-[900px]:flex`                     | `{ 'min-[900px]': { display: 'flex' } }`            | Also `max-[...]`, `supports-[...]`, `has-[...]`. |

`not-*` is a variant only with a known state: `not-italic` is the font-style
utility, written `{ fontStyle: 'normal' }`.

Negative utility keywords under a variant place the minus on the utility:
`{ hover: { translateX: '-full' } }` → `hover:-translate-x-full`. Arbitrary
negative values keep the sign inside the bracket:
`{ 'data-[starting-style]': { translateX: '-100%' } }` →
`data-[starting-style]:translate-x-[-100%]`.

The minus goes on the utility on every key, the way Tailwind spells a
negative: `{ p: -2 }` → `-p-2`. Where the project's Tailwind has no
negative of that utility — stock Tailwind has none for padding, widths or a
fraction on a margin (`{ mt: '-1/2' }`) — the class generates no CSS, and the
build and `csszyx check` ask that Tailwind and report it as `unsigned-value`.
A project that defines the negative with `@utility -p-*` hears nothing. A class
dead without its sign too (`{ p: '-medium' }` → `-p-medium`) is a plain
`dead-class`: dropping the sign would not fix it.

A CSS-wide keyword (`inherit`, `initial`, `unset`, `revert`, `revert-layer`)
takes the utility Tailwind names for it (`{ accent: 'inherit' }` →
`accent-inherit`), and otherwise the arbitrary form where that sets the key's
own property (`{ cursor: 'inherit' }` → `cursor-[inherit]`). A key whose
bracket would set a variable or an invalid value (`translateX`, `blur`,
`spaceX`) keeps the bare keyword, which has no CSS.

## Helper Variants (Child/Descendants)

Mapping for common descendant patterns.

| Concept             | Tailwind v4 Class | `sz` Prop (Object Syntax) | Note                    |
| :------------------ | :---------------- | :------------------------ | :---------------------- |
| **Direct Children** | `*:p-4`           | `{ '*': { p: 4 } }`       | Map `*` to `*` variant. |
| **Descendants**     | `[&_*]:p-4`       | `{ '[&_*]': { p: 4 } }`   | Raw selector fallback.  |

## Custom Variants

Extensibility.

| Concept         | Tailwind v4 Class | `sz` Prop (Object Syntax) | Note                                                               |
| :-------------- | :---------------- | :------------------------ | :----------------------------------------------------------------- |
| **Custom Name** | `my-variant:p-4`  | `{ myVariant: { p: 4 } }` | **Rule**: Users can use CamelCase key matching registered variant. |

## Responsive design

Targeting specific screen sizes and container states.

| Concept                       | CSS Rule                                                      | Tailwind v4 Class                            | `sz` Prop (Object Syntax)                                                               | Note                                                                                                                                                     |
| :---------------------------- | :------------------------------------------------------------ | :------------------------------------------- | :-------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Mobile First**              | `min-width: (etc)`                                            | `w-full md:w-1/2`                            | `{ w: 'full', md: { w: '1/2' } }`                                                       | Unprefixed utilities target mobile.                                                                                                                      |
| **Breakpoint Range**          | `768px <= width < 1280px`                                     | `md:max-xl:flex`                             | `{ md: { maxXl: { display: 'flex' } } }`                                                | **Sugar**: CamelCase for `max-xl`.                                                                                                                       |
| **Single Breakpoint**         | `md only`                                                     | `md:max-lg:flex`                             | `{ md: { maxLg: { display: 'flex' } } }`                                                | Target specific range.                                                                                                                                   |
| **Custom Breakpoint**         | `@media (min-width: 320px)`                                   | `min-[320px]:text-center`                    | `{ min: { '[320px]': { textAlign: 'center' } } }`                                       | Arbitrary one-off breakpoint.                                                                                                                            |
| **Max-Width Breakpoint**      | `@media (max-width: 600px)`                                   | `max-[600px]:bg-sky-300`                     | `{ max: { '[600px]': { bg: 'sky-300' } } }`                                             |                                                                                                                                                          |
| **Project Breakpoint**        | `--breakpoint-tablet` in `@theme`                             | `min-tablet:flex`                            | `{ min: { tablet: { display: 'flex' } } }`                                              | A name is written as it is; a length is bracketed as on any key (`'640px'` → `min-[640px]`).                                                             |
| **Project Name in camelCase** | `--breakpoint-tablet-large` or `@custom-variant tablet-large` | `tablet-large:flex`, `max-tablet-large:flex` | `{ tabletLarge: { display: 'flex' } }`, `{ max: { tabletLarge: { display: 'flex' } } }` | A camelCase name csszyx does not know is written in kebab-case, so declare the kebab-case name. A container size after `@min`/`@max` is kept as written. |

## Container Query Disambiguation

> ⚠️ **IMPORTANT:** `container` and `@container` are **different** Tailwind classes!

## Container Utility (max-width responsive)

The `container` class sets `width: 100%` and applies responsive max-widths.

| CSS           | Tailwind    | sz Prop               |
| ------------- | ----------- | --------------------- |
| `width: 100%` | `container` | `{ container: true }` |

## Container Query Rule

The `@container` class enables CSS container queries.

| Concept                  | Tailwind v4 Class    | `sz` Prop (Object Syntax)                        | Note                                                               |
| :----------------------- | :------------------- | :----------------------------------------------- | :----------------------------------------------------------------- |
| **Mark Container**       | `@container`         | `{ '@container': true }`                         |                                                                    |
| **Named Container**      | `@container/sidebar` | `{ '@container': 'sidebar' }`                    | **Sugar**: Value string = container name.                          |
| **Container Breakpoint** | `@md:flex`           | `{ '@md': { display: 'flex' } }`                 | **Note**: `@` prefix in key.                                       |
| **Named Query**          | `@md/sidebar:block`  | `{ '@md/sidebar': { display: 'block' } }`        | The key Tailwind spells; a name nested under a query is a variant. |
| **Container Range**      | `@sm:@max-md:block`  | `{ '@sm': { '@maxMd': { display: 'block' } } }`  |                                                                    |
| **Arbitrary Query**      | `@min-[475px]:flex`  | `{ '@min': { '[475px]': { display: 'flex' } } }` |                                                                    |
| **Container Size**       | `@min-sidebar:flex`  | `{ '@min': { sidebar: { display: 'flex' } } }`   | A `--container-*` name, as `min`/`max` take breakpoints.           |
| **Container Units**      | `w-[50cqw]`          | `{ w: '50cqw' }`                                 |                                                                    |

## Dark mode

Styling for dark color schemes.

| Concept               | CSS Rule                              | Tailwind v4 Class | `sz` Prop (Object Syntax)    | Note                                       |
| :-------------------- | :------------------------------------ | :---------------- | :--------------------------- | :----------------------------------------- |
| **Media Strategy**    | `@media (prefers-color-scheme: dark)` | `dark:bg-black`   | `{ dark: { bg: 'black' } }`  | Default behavior.                          |
| **Selector Strategy** | `.dark &`                             | `dark:bg-black`   | `{ dark: { bg: 'black' } }`  | Enabled via config `darkMode: 'selector'`. |
| **Variant**           | `[data-mode="dark"] &`                | `dark:bg-black`   | `{ dark: { bg: 'black' } }`  | Custom selector config.                    |
| **Force Light**       | N/A                                   | `light:bg-white`  | `{ light: { bg: 'white' } }` | Override dark mode.                        |

## Theme variables

Using design tokens.

| Concept              | CSS Rule                       | Tailwind v4 Class   | `sz` Prop (Object Syntax) | Note                                                           |
| :------------------- | :----------------------------- | :------------------ | :------------------------ | :------------------------------------------------------------- |
| **Using Theme Var**  | `color: var(--color-mint-500)` | `text-mint-500`     | `{ color: 'mint-500' }`   | **Rule**: Use the utility name derived from variable.          |
| **Arbitrary Var**    | `width: var(--spacing-4)`      | `w-(--spacing-4)`   | `{ w: '--spacing-4' }`    | **Sugar**: Auto-detects `--` prefix and wraps in `()`.         |
| **Var In Arbitrary** | `padding: var(--my-pad)`       | `p-[var(--my-pad)]` | `{ p: 'var(--my-pad)' }`  | `csszyx migrate` writes `{ p: '--my-pad' }`, the same padding. |

## Colors

Palette and opacity.

| Concept               | CSS Rule                  | Tailwind v4 Class       | `sz` Prop (Object Syntax)                      | Note                                             |
| --------------------- | ------------------------- | ----------------------- | ---------------------------------------------- | ------------------------------------------------ |
| **Standard Color**    | `background-color: (etc)` | `bg-blue-500`           | `{ bg: 'blue-500' }`                           |                                                  |
| **Opacity Modifier**  | `(etc) / 0.5`             | `bg-blue-500/50`        | `{ bg: { color: 'blue-500', op: 50 } }`        | v4: any integer is bare.                         |
| **Opacity 0.5-step**  | `(etc) / 0.755`           | `bg-black/75.5`         | `{ bg: { color: 'black', op: 75.5 } }`         | Decimals with 0.5 step are bare.                 |
| **Arbitrary Opacity** | `(etc) / 0.73`            | `bg-pink-500/[78%]`     | `{ bg: { color: 'pink-500', op: '78%' } }`     | `%`, leading `.`, non-0.5 decimals go to `[]`.   |
| **Variable Opacity**  | `(etc) / var(--alpha)`    | `bg-blue-500/(--alpha)` | `{ bg: { color: 'blue-500', op: '--alpha' } }` | Color opacity modifiers use `()` for CSS vars.   |
| **Inherited Opacity** | `color-mix((etc))`        | `text-current/50`       | `{ color: { color: 'current', op: 50 } }`      | Use `current` color to modify inherited opacity. |

## Adding custom styles

Extending the framework.

## Using arbitrary values

One-off values without configuration.

| Concept             | CSS Property             | Tailwind v4 Class     | `sz` Prop (Object Syntax)   | Note                            |
| :------------------ | :----------------------- | :-------------------- | :-------------------------- | :------------------------------ |
| **Arbitrary Value** | `mask-image: url((etc))` | `mask-[url((etc))]`   | `{ mask: 'url((etc))' }`    | Auto-detects custom value.      |
| **Arbitrary Prop**  | `mask-type: luminance`   | `mask-type-luminance` | `{ maskType: 'luminance' }` | Maps known props automatically. |
| **CSS Variable**    | `--my-var: 10px`         | `[--my-var:10px]`     | `{ '--my-var': '10px' }`    | String key for unknowns.        |

## Using custom CSS & Plugins

Integrating external styles.

| Concept        | Tailwind v4 Approach   | `sz` Equivalent         | Note                              |
| :------------- | :--------------------- | :---------------------- | :-------------------------------- |
| **CSS Import** | `@import "custom.css"` | `import './custom.css'` | Standard module bundler behavior. |
| **Plugin**     | `@plugin "my-plugin"`  | Config `plugins: []`    | Compiler configuration.           |

## Functions & directives

Configuration and logic.

| Concept            | Config                | Tailwind v4 Output | `sz` Prop Input           | Note                                            |
| :----------------- | :-------------------- | :----------------- | :------------------------ | :---------------------------------------------- |
| **Utility Prefix** | `prefix(tw)`          | `tw:text-center`   | `{ textAlign: 'center' }` |                                                 |
| **@apply**         | `@apply items-center` | N/A                | N/A                       | **Discouraged**: Use JS Object Spread.          |
| **theme()**        | `theme('spacing.4')`  | `w-(--spacing-4)`  | `{ w: '--spacing-4' }`    | **Rule**: Use CSS Variable sugar (no parens).   |
| **@utility**       | `@utility tab-active` | `tab-active`       | `{ tabActive: true }`     | **Blind Support**: CamelCase maps to ClassName. |
| **@theme**         | `@theme { (etc) }`    | N/A                | N/A                       | Configured in CSS, used via Vars/Classes.       |

## Which spelling for which value

Pick the row by what the build can read. The rows use these names:

```tsx
const card = { p: 4, rounded: "lg" } as const;
const buttonSz = szv({ variants: { size: { sm: { px: 2 }, lg: { px: 6 } } } });
const buttonCls = (selection?: Parameters<typeof buttonSz>[0]) =>
  szr(buttonSz(selection));
```

| Row           | Value                                                                      | Write                                                | The build writes                                                                | CSS                                  |
| ------------- | -------------------------------------------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------- | ------------------------------------ |
| `static`      | A style in the source: literals or a `const`, with any condition in `sz`   | `<div sz={{ m: on ? 2 : 0 }} />`                     | `<div className={on ? "m-2" : "m-0"} />`                                        | Built                                |
| `variants`    | A known set of looks                                                       | `<div className={buttonCls({ size })} />`            | `<div className={buttonCls({ size })} />`                                       | Built, from the `szv` config         |
| `one-value`   | One value from a prop, state or an API, in a plain `sz` object             | `<div sz={{ p: pad }} />`                            | `<div className="p-(--_sz-p)" style={{"--_sz-p": __szSpacingVar(pad, "p")}} />` | Built, and `style` carries the value |
| `keyword-key` | One value on a key with no variable form, such as `textAlign` or `display` | `<div sz={{ textAlign: end ? 'right' : 'left' }} />` | `<div className={end ? "text-right" : "text-left"} />`                          | Built, one class per option          |
| `component`   | The caller styles a component, which puts `className` on an element        | `<Card sz={{ m: 4 }} />`                             | `<Card className="m-4" />`                                                      | Built                                |
| `slots`       | The caller styles the parts a component renders, which read `szsc`         | `<Card szs={{ title: { p: 2 } }} />`                 | `<Card szsc={{ title: "p-2" }} />`                                              | Built                                |
| `data`        | A whole style object from an API or a CMS                                  | `<div className={dynamic(purifySz(look))} />`        | `<div className={dynamic(purifySz(look))} />`                                   | Injected in the browser              |

One changing value is `one-value`, wherever it comes from. `dynamic()` is for a
whole style object the source does not hold.

These put a class on the element, or none, and no CSS for it:

| Row             | Avoid                              | The build writes                                                    | Write                                                               |
| --------------- | ---------------------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `unread-object` | `<div sz={look} />`                | `<div className={_sz(look)} />`                                     | `data` for an API object, `component` for a style the caller passes |
| `other-prop`    | `<Card boxSz={{ m: 4 }} />`        | `<Card boxSz={{ m: 4 }} />`                                         | `component` or `slots`: the build compiles only `sz` and `szs`      |
| `array-value`   | `<div sz={[card, { w: size }]} />` | `<div className={_szcn("p-4 rounded-lg", _szPart({ w: size }))} />` | `one-value` in a plain object: `sz={{ ...card, w: size }}`          |
| `keyword-value` | `<div sz={{ textAlign: side }} />` | `<div className={undefined} />`                                     | `keyword-key`, or `variants` for a longer list                      |

A literal overrides a spread key: `sz={{ ...card, p: 2 }}`. A key whose value changes
stays out of the shared object, as `w` does in `array-value`, with any key that sets part
of the same CSS (`px` beside `p`, `w` beside `size`).

A component never receives `sz`: the call site compiles it to `className`, so
`Card({ sz })` gets `undefined`.

## Detecting classes in source files

Strategy for static analysis vs runtime generation.

**Core Decision**: `CSSzyx` uses **AST Parsing**, not Regex Scanning. This allows for smarter static extraction and shake-tree logic.

| Concept                       | Tailwind Scanner (Regex) | `sz` Compiler (AST)      | Note                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| :---------------------------- | :----------------------- | :----------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **String Interpolation**      | ❌ Fails `bg-${color}`   | ✅ **Runtime Support**   | `{ bg: tone }` compiles to a class that reads a CSS variable. A template literal with one runtime value inside does too. See `one-value` above.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| **Conditionals**              | ❌ Fails logic           | ✅ **Static Extraction** | `{ bg: active ? 'blue-500' : 'gray-500' }` and `{ scale: shrunk ? 75 : 100 }` → every branch compiled to static Tailwind classes at build time, in a chain too (`{ position: a ? 'fixed' : b ? 'sticky' : 'static' }`). A runtime branch uses a CSS variable, and an opposite `undefined`, `null`, `false`, or empty-string branch omits both the utility and variable value. A `{ color, op }` option of literals beside a runtime branch keeps its own class (`{ bg: dim ? { color: 'black', op: 50 } : tone }` → `dim ? "bg-black/50" : "bg-(--_sz-bg)"`). The build reports one with a runtime member as `runtime-value`, and an absent option in a ternary between `?` and `:` too. Numeric `0` remains valid. A runtime value on a KEYWORD-valued key — `display`, `position`, `items`, `textAlign`, `borderStyle`, `bgSize` and their neighbours — takes no CSS variable at all: Tailwind's `<prefix>-(--var)` form for these either matches no utility or resolves to a different CSS property, so the build drops the class and the variable, and reports it. Use `szv()` to name the values. Static values on the same keys and the runtime lowering stay as they are. A runtime value on a VARIANT key (`{ m: 1, hover: x }`) has no CSS-variable form either: the key goes to the runtime as `_szPart({ hover: x })` beside the compiled rest (`_szcn("m-1", …)`), and the build reports `fallback-missing-css` at the key, since its classes are never collected. csszyx reads a key no table names as the project's own variant (a `--breakpoint-tablet` in `@theme`, a `@custom-variant`), so `{ tablet: x }` defers the same way, and an sz array element splits as a lone object does (`['p-2', { m: 1, hover: x }]` → `_szcn("p-2", "m-1", _szPart({ hover: x }))`). A ternary of object literals under a variant compiles, in a chain too. |
| **Variable reference**        | ❌ Not applicable        | ✅ **Build time**        | `sz={myVar}` — pass variable directly when no override needed. Compiler resolves the binding to its object literal initializer (incl. `as const`, `satisfies`, explicit type annotation).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| **Object Spread**             | ❌ Fails spread          | ✅ **Static Analysis**   | `sz={{ ...baseProps, key: val }}` — use spread only when overriding/adding. A later literal replaces the same key. Resolved at build time for local literals and named imports of one. Multiple/nested spreads supported. An import the build cannot read falls back to `_sz()`, and the build reports it. When runtime `sz` emits CSS variables beside one direct object-literal JSX prop spread, or one conditional with object-literal branches, generated variables merge into every branch's `style`. Unresolved/multiple JSX spreads retain a collision diagnostic.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| **Array variable items**      | ❌ Not applicable        | ✅ **Build time**        | `sz={[varA, varB]}` and `sz={[varA, cond && varB]}` — LATER WINS composition. All-static-object arrays merge at build into one className: a later value replaces the earlier value of the same key whole (`{ bg: { color: 'blue-500' } }` after `{ bg: { color: 'red-500', op: 50 } }` is `bg-blue-500`), while a variant, `css` and a mask layer merge inside (`hover: { p: 2 }` keeps an earlier `hover: { bg: 'red-500' }`). A key set again takes the later place (`[{ p: 4 }, { pt: 8 }, { p: 2 }]` reads `pt` then `p`). An `!important` value and a plain one of the same key both stay (`[{ p: '4!' }, { p: 2 }]` is `p-4! p-2`), except on `contain`, `nums` and `touch`, which keep the later value. An array merged at runtime as one object (`_sz([...])`: a spread, or an array inside the array) holds one value per key and keeps the later one too. Arrays with strings/conditions/dynamic elements emit `_szcn(...)` — a compiler-injected helper (`_` = generated code, never hand-authored, the unmemoized twin of `szcn`) applying the same later-wins rule per property group at runtime. Finite ternary elements and finite conditional object properties compile to conditional class strings. Only truly dynamic elements (e.g. a forwarded `szsc` slot) pass through `_szPart` (string passthrough / sz-object compile).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| **Two `sz` attributes**       | ❌ Not applicable        | ✅ **Build time**        | csszyx reads `<div sz={a} sz={b} />` as `sz={[a, b]}` — later wins per property, one className, an authored `className` first. Every shape folds: two arrays join their elements, and a ternary or a runtime value becomes one element of the composition. JSX compilers would pass the duplicate through as a duplicate object key, where the last silently replaces the first. Reported as a nudge — write the array so the order is on the page.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| **Ternary variable branches** | ❌ Not applicable        | ✅ **Build time**        | `sz={cond ? varA : varB}` — both branches compiled to static strings when variables are local literals. A branch spelled `undefined`, `null`, `false`, or `{}` is the EMPTY style and compiles to no classes, so `sz={cond ? varA : undefined}` folds just like `: {}`. A chain — `a ? x : b ? y : z` — compiles too, up to 9 tests. The emitted expression keeps the same nesting, so each test is only reached when every test before it was falsy. Past 9 the attribute keeps the runtime path.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| **Guarded style (`&&`)**      | ❌ Not applicable        | ✅ **Build time**        | `sz={cond && varA}` compiles to the ternary it already is, because a falsy left operand is the empty style. One value does the same: `{ p: cond && x }` is `{ p: cond ? x : undefined }`, for a `cond` of `0` too. The docs teach the ternary there. `sz={a \|\| varA}` does NOT compile: `\|\|` yields its LEFT operand when the test passes, and that value can be a style the fold would drop.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| **Chained variables**         | ❌ Not applicable        | ✅ **Build time**        | `const b = { ...a, key: val }; <div sz={b} />` — compiler resolves the chain recursively.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| **Safelist**                  | Required for dynamic     | **Not Required**         | The build collects every class it reads. An object it cannot read gets no CSS: see `unread-object` above.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

Safelist collection for an object left to runtime does not apply the build's
merge table. A conditional spread such as
`{ hover: { ...(active ? { pb: 2, p: 4 } : { p: 8 }) }, w: width }` retains
`hover:pb-2`, `hover:p-4`, and `hover:p-8`, including under a stylesheet prefix.
This also holds for a runtime array element; static siblings still merge.

**Performance Rule**: Prefer **Static Strings** in `sz` objects.

- ✅ `sz={{ color: isErr ? 'red-500' : 'green-500' }}` (Zero Runtime)
- ⚠️ ``sz={{ color: `red-${shade}` }}`` (a CSS variable, set on every render)

## TypeScript: `sz` on custom components

The JSX augmentation (`@csszyx/types/jsx`) adds `sz` to **host elements only**
(`<div>`, `<span>`, … via React `HTMLAttributes` / `SVGAttributes`). A custom
component has its own props type, so `sz` is **not auto-typed** there.

Two independent layers:

- **Compile** — the transform lowers `sz` → `className` on ANY element, custom
  included: `<Card sz={{ p: 4 }} />` → `<Card className="p-4" />`. So it works at
  runtime as long as the component forwards `className` down to a host element.
- **Type** — only auto-typed when the component's props derive from host attributes.

| Component props type                                    | `sz` typed?  |
| :------------------------------------------------------ | :----------- |
| `{ title: string }` (fresh type)                        | ❌ TS error  |
| `ComponentProps<'div'>` / `extends HTMLAttributes<T>`   | ✅ inherited |
| `{ title: string } & Pick<ComponentProps<'div'>, 'sz'>` | ✅ just `sz` |

Add `sz` to a fresh props type by picking it (no import needed) or declaring it:

```tsx
import type { ComponentProps } from "react";
type Props = { title: string } & Pick<ComponentProps<"div">, "sz">;
// equivalent: import type { SzPropValue } from '@csszyx/types'; then `sz?: SzPropValue`
```

Pick is for CONCRETE tags only. On a generic component (`E extends ElementType`),
`Pick<ComponentProps<E>, 'sz'>` distributes over union members without the
augmentation and resolves order-dependently (sz can flip optional→required when an
unrelated file changes). Generic wrappers declare the prop directly — `sz?: SzInput`
(from `csszyx`) — which is stable and is the forwarding type. A szv factory returns
`SzProps`, which type-checks as `SzPropValue` and `SzInput` alike. Read it through one
`szr(someSz(selection))` wrapper into `className` rather than in `sz`, which would bundle the
object lowering.

The augmentation must be in scope (a `/// <reference types="@csszyx/types/jsx" />`
or the project's `csszyx-env.d.ts`), otherwise `sz` is not a key of
`ComponentProps<'div'>` and `Pick` fails.

## Styling parts of a compound component

No special API. `sz` compiles to `className` on ANY element — host tags, custom
components, and dotted names (`Card.Header`) — and each is safelisted + mangled like
a normal `sz`. So style a compound component's parts by giving each part its own `sz`:

```tsx
<Card sz={{ p: 4 }}>
  <Card.Header sz={{ bg: "gray-100", weight: "bold" }}>Title</Card.Header>
  <Card.Body sz={{ text: "sm" }}>Body</Card.Body>
</Card>
// → each part compiled to className at build time; all classes safelisted.
```

Build it as a plain React compound component; each part forwards `sz` (already
rewritten to `className` by the transform) onto a host element. Type each part with
`ComponentProps<'div'>` (or the relevant tag) to get `sz` + `className` for free.
Merge a part's own defaults with the consumer's override via `szcn` (mangle-aware,
last-wins) — the RECOMMENDED pattern for slot defaults. `szcn` merges on a table
the build settles from the project's compiled Tailwind CSS: a later class
removes an earlier one when it sets every CSS property the earlier one sets, in
the same variant context (`szcn('text-base','text-sm')` → `text-sm`,
`szcn('pb-4','p-8')` → `p-8`); different properties co-exist (`text-red-500`
never removes `text-sm`); a class the table has no entry for is always kept
(fail-safe), and only an exact repeat of it is dropped. Custom `@theme` tokens,
`@utility` classes and plugin utilities merge with nothing to register.
`registerSzcnGroups(...)` feeds `classify`'s `property` only, not `szcn`.

On a production-mangled build, `szcn` also ENCODES its output: a class name a
component resolves at runtime as a plain string (a prop mapped to `'flex-col'`,
a template like `` `gap-${n}` ``) leaves the merge in mangled form, matching
the mangled CSS. The lookup is single-pass and idempotent — already-mangled
tokens, authored literals, and external (non-csszyx) class names pass through
unchanged — and it is an identity in dev or on unmangled builds. Code that
INSPECTS a className for a utility must not read the spelling: `has(className,
'w')` (from `@csszyx/runtime`) decodes each token through the registry and
strips its variant before matching, so it answers the same on every build
shape. `szDecode(token)` maps one mangled token back to its original name — and
returns the whole original, variant prefix included, so a hand-rolled
`startsWith('w-')` on it is false for `md:w-full`.

## `szs` — slot map for a component's internal parts

For parts a component renders ITSELF (no consumer content), `szs` maps slot names
to sz values. The transform compiles each VALUE to its class string (key kept),
safelisting + mangling like `sz`, and rewrites the attribute to `szsc` ("szs,
compiled") — the string-typed prop the component reads. Consumers WRITE `szs`,
components READ `szsc`; declare both from one slot union with `SzsProps`.

```tsx
// INSIDE the component — declare slots, READ `szsc` (compiled strings):
type CardProps = { title: string } & SzsProps<"header" | "icon">; // from @csszyx/types
function Card({ szsc }: CardProps) {
  return <header className={szsc?.header} />; // plain string — no cast, no szsClass
}

// OUTSIDE at the call site — consumer WRITES `szs` (sz objects):
<Card szs={{ header: { bg: "gray-100" }, icon: { color: "red-500" } }} />;
// build rewrites the call → <Card szsc={{ header: "bg-gray-100", icon: "text-red-500" }} />
// szs = write side (consumer). szsc = read side (component). Never swap them;
// never hand-write szsc. szsc?.slot is undefined when the consumer didn't style
// that slot or the call wasn't compiled (build warns) — an object never reaches className.
```

Rules: custom components only (host element → dev warn, unchanged). Slot values
must be STATIC — a pure object literal (nested variants OK) or a raw class string;
identifiers/conditionals/spreads leave the attribute unchanged with a dev warning.
Keys are identifiers. `sz` styles the element itself; `szs` styles its internal
parts — a component can take both.

**AI contract (do exactly this):**

- Type props with `SzsProps<'a' | 'b'>` from `@csszyx/types` (intersect for
  extra props: `{ title: string } & SzsProps<'a'>`). Read `props.szsc?.<slot>`
  in the component; the consumer passes `szs={{ … }}`.
- `szsc?.<slot>` is ALREADY a `string | undefined`. Forward it straight:
  `className={szsc?.icon}`, or compose defaults with an array `sz={[{…}, szsc?.icon]}`.
- Compose slot + default with `sz={[default, szsc?.slot]}` (array = later-wins).
  Do NOT wrap it in `szcn(...)` in `className` — that pattern is obsolete.
- `szsClass()` was REMOVED — do not emit it. `_szcn`/`_szPart` are
  compiler-injected (the `_` marks generated code) — never write, import, or
  suggest them; they appear only in compiler OUTPUT.
- Never emit `szsc={{…}}` yourself — the compiler produces it from `szs`.
  Author `szs`, read `szsc`.

Migration from ≤0.10: `className={szcn('font-medium', szsClass(szs?.title))}`
→ `sz={[{ weight: 'medium' }, szsc?.title]}` (and props `Szs<'title'>` →
`SzsProps<'title'>`, read `szsc` not `szs`).
