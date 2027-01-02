# @csszyx/cli

> Command-line tools for CSSzyx.

Initialize projects, migrate Tailwind classNames to `sz`, diagnose configuration
and mangling issues, and maintain the Next.js Turbopack safelist.

## Installation

```bash
npm install -g @csszyx/cli
# or run via npx
npx csszyx <command>
```

## Commands

### `init`

Initialize CSSzyx in a new or existing project.

```bash
npx csszyx init
```

### `doctor`

Diagnose configuration and mangling issues. It loads `csszyx.config` the way
`check` does and lists each problem in it.

```bash
npx csszyx doctor
```

### `check`

Scan the whole project for unknown or aliased `sz` keys, then ask your own
Tailwind whether every class csszyx emitted actually produces CSS. It exits 1
on a finding at `error`, the level the
[`csszyx.config`](https://csszyx.com/docs/reference/config/#csszyxconfig) of
the project gives it, so it can gate CI.

```bash
npx csszyx check
```

The second pass loads the stylesheet that imports Tailwind, so your `@theme`
tokens, custom breakpoints and `@utility` definitions all count as real. That
catches the mistakes a key check cannot see: a canonical key whose value has no
utility behind it, or a breakpoint spelled `tablt:` instead of `tablet:`. Both
ship a class that sits in the DOM and styles nothing.

It needs Tailwind v4 resolvable from the project. Without it — no v4, no
stylesheet importing Tailwind, a stylesheet that will not compile — the pass
reports why it was skipped and the key check still runs. It never reports a
class dead because it could not find the design system.

`@plugin` is loaded the same way Tailwind loads it, so classes that typography,
forms or a local plugin add count as real. `group` and `peer`, bare or scoped
(`group/sidebar`), are markers rather than utilities and are never reported.

If a class is real in a way the stylesheet cannot show — defined by a later
build step, or emitted for a consumer that ships its own CSS — vouch for it
instead of turning the check off:

```bash
npx csszyx check --allow legacy-widget --allow vendor-grid
```

Keep that in a `package.json` script so the list is committed and reviewable.
Accepted classes are counted in the summary, so the list cannot quietly grow
into a place where findings go to be forgotten.

This is the command to gate CI on: a production build only counts its advisory
notes, while `check` lists every finding with its level. Notes such as
`class-precedence` and `duplicate-sz` are `info` under the default preset: they
are listed and do not fail the run. Set a level per id in `csszyx.config`, or
fail on quieter findings for one run:

```bash
npx csszyx check src --fail-on warn
```

A config with an error in it fails the run as well. `--rule` and
`--ignore-rule` choose which findings are reported, and `--json` writes one
document for a later step to read.

### `explain`

Print the Tailwind className an sz object compiles to — quick one-off checks
without a build. The object is lowered by the same engine as the build, so
the answer is the build's: the className, any style variable a class reads
at runtime, and the build's warnings. An object the build leaves to the
runtime `_sz()` helper exits 1 with the reason.

Each class is then asked of the project's Tailwind, as `csszyx check` asks
it: a class it serves no CSS for is reported (`dead-class`), and one at the
`error` level exits 1, at the config's level for `--file <path>` when given.
`--json` prints the same answer as one document.

```bash
npx csszyx explain '{ p: 4, hover: { bg: "blue-500" } }'
# → p-4 hover:bg-blue-500
npx csszyx explain '{ z: 1.5 }'
# → z-1.5
# ⚠ dead-class: `z-1.5` produces no CSS: this project's Tailwind serves no such utility.
#   help: the nearest this project serves: `z-1` and `z-2`; …
```

### `scan-collisions`

Find app-owned class names that could collide with a production mangle token
(short names like `x`, `y` in hand-written CSS of a hybrid Tailwind setup).
Feed the results to `production.mangleExclude`.

```bash
npx @csszyx/cli scan-collisions --pattern "src/**/*.css"
```

### `next-prebuild` / `next-watch`

Maintain the Tailwind `@source` safelist for the Next.js Turbopack dev path:
`next-prebuild` seeds it before `next build --turbopack`; `next-watch` runs
beside `next dev --turbo` and keeps it fresh as sources change.

```bash
npx csszyx next-prebuild
npx csszyx next-watch
```

`--tailwind-stylesheet` names the stylesheets the app loads; `--ignore` leaves a
directory out of the source scan and of the Tailwind prefix vote.

### `audit`

Lists what the build left in `dist/`: the first HTML and CSS file, each at its
size on disk.

```bash
npx csszyx audit
```

No figure is scaled or compared — `statSync` answers and the report prints what
it said. Mangling hides class names; it does not shrink a gzip-served payload,
and the production build prints its own verdict on that trade. Full reference:
[CLI Commands](https://csszyx.com/docs/reference/cli/#audit).

### `generate-types`

> **Needs Tailwind CSS v3, and only v3 projects need it.**
>
> This command reads a v3 `tailwind.config.js` through Tailwind's own `resolveConfig()`
> and writes TypeScript declarations for its theme. Tailwind v4 replaced that config with
> `@theme {}` blocks in CSS and removed `resolveConfig()`, so on v4 there is nothing to
> read and nothing to generate: use the plugin's `build.themeTypes` option instead
> ([Plugin Config docs](https://csszyx.com/docs/reference/config/#theme-types-themetypes)).
>
> `tailwindcss@3` is an **optional peer** of `@csszyx/cli` rather than a dependency: it is
> 12 MB across 37 packages for this one command, and `csszyx check` in a CI runner should
> not pay for it. Install it next to the config when you need the command:
>
> ```bash
> npm install -D tailwindcss@3
> ```
>
> Without it the command stops before reading the config — and before reporting that it
> found none — and says which of three states the install is in (absent, v4, or a v3 whose
> entry does not load), each with its own fix.

```bash
npx @csszyx/cli generate-types
npx @csszyx/cli generate-types --config ./path/to/tailwind.config.js
npx @csszyx/cli generate-types --output ./src/csszyx.d.ts
```

### `migrate`

Convert Tailwind `className="..."` to CSSzyx `sz={...}` props. Static string classNames are supported.
Display utilities migrate to canonical `display` props (`flex` →
`{ display: 'flex' }`) instead of boolean sugar, and conflicting display
utilities in the same variant scope stay unresolved for manual review.

```bash
npx csszyx migrate src/
npx csszyx migrate --dry-run          # preview changes
npx csszyx migrate --ignore "*.test.*"  # skip test files
```

## License

MIT © [CSSzyx contributors](https://github.com/nguyennhutien/csszyx)
