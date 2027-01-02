# csszyx

## [0.18.1](https://github.com/nguyennhutien/csszyx/compare/v0.18.0...v0.18.1) (2027-01-02)

### Features

* **compiler:** lower numbers and numeric strings by what the bracket means ([#497](https://github.com/nguyennhutien/csszyx/issues/497))
* **compiler:** write the class a key writes for a bracketed value ([#500](https://github.com/nguyennhutien/csszyx/issues/500))
* **compiler:** give a shadow's size and opacity the object form ([#504](https://github.com/nguyennhutien/csszyx/issues/504))
* **dynamic:** write Tailwind's rule for each class, wrapped by the project's variants ([#506](https://github.com/nguyennhutien/csszyx/issues/506))
* **dynamic:** say in development when a class gets no rule or a rule does not apply ([#506](https://github.com/nguyennhutien/csszyx/issues/506))
* **oracle:** read how the project Tailwind wraps each variant ([#506](https://github.com/nguyennhutien/csszyx/issues/506))
* list every development report with `__csszyx_dev.reports()` and agree on one class per value ([#518](https://github.com/nguyennhutien/csszyx/issues/518))
* keep every development report and list it with `__csszyx.reports()` ([#518](https://github.com/nguyennhutien/csszyx/issues/518))
* lower imported sz objects everywhere and read `importedStaticSz` from `csszyx.config` ([#532](https://github.com/nguyennhutien/csszyx/issues/532))
* read `importedStaticSz` from `csszyx.config` on every lane ([#532](https://github.com/nguyennhutien/csszyx/issues/532))
* say where a dead class is written and what to write instead ([#557](https://github.com/nguyennhutien/csszyx/issues/557))
* name a nested dead class at its own key, with its value ([#557](https://github.com/nguyennhutien/csszyx/issues/557))
* point the `unknown-key` help at a docs search and `csszyx_lookup` for the words of the key ([#573](https://github.com/nguyennhutien/csszyx/issues/573))
* **compiler:** point the `unknown-key` help at a docs search ([#573](https://github.com/nguyennhutien/csszyx/issues/573))
* **mcp-server:** answer `csszyx_lookup` for an unknown key ([#573](https://github.com/nguyennhutien/csszyx/issues/573))
* **mcp:** teach one `szv` form that compiles to class strings ([#580](https://github.com/nguyennhutien/csszyx/issues/580))
* **types:** write the theme's types to a file the project commits ([#596](https://github.com/nguyennhutien/csszyx/issues/596))
* **types:** keep the theme's types in a file the project commits ([#596](https://github.com/nguyennhutien/csszyx/issues/596))

### Bug Fixes

* **vscode:** publish with the Entra token even when a PAT is set ([#433](https://github.com/nguyennhutien/csszyx/issues/433))
* **unplugin:** read only the top level of a runtime `_sz` object ([#434](https://github.com/nguyennhutien/csszyx/issues/434))
* **tailwind-oracle:** read `.gitignore` with the latest `ignore` ([#450](https://github.com/nguyennhutien/csszyx/issues/450))
* **runtime:** name the setup-file route in `merge-table-missing` help ([#457](https://github.com/nguyennhutien/csszyx/issues/457))
* **core:** merge class names across a spread that carries no class ([#459](https://github.com/nguyennhutien/csszyx/issues/459))
* **core:** read `null`, `undefined` and `false` branches as class-free ([#459](https://github.com/nguyennhutien/csszyx/issues/459))
* type project breakpoints and `szv` selections under every package manager ([#460](https://github.com/nguyennhutien/csszyx/issues/460))
* **runtime:** keep the `szv` selection type mutable ([#460](https://github.com/nguyennhutien/csszyx/issues/460))
* **compiler:** type `snapStrictness` on `SzProps` ([#460](https://github.com/nguyennhutien/csszyx/issues/460))
* **unplugin:** import `SzProps` for breakpoints in `theme.d.ts` ([#460](https://github.com/nguyennhutien/csszyx/issues/460))
* **unplugin:** augment `csszyx` in the generated theme declaration ([#460](https://github.com/nguyennhutien/csszyx/issues/460))
* **core:** lower grid line names and name only one outer bracket pair in `bracketed-value` ([#461](https://github.com/nguyennhutien/csszyx/issues/461))
* **unplugin:** emit the webpack manifest from the parent compilation only ([#462](https://github.com/nguyennhutien/csszyx/issues/462))
* warn when an `_` in an `sz` value styles a space, and keep the one migrate should keep ([#463](https://github.com/nguyennhutien/csszyx/issues/463))
* warn when an `_` in an `sz` value styles a space ([#463](https://github.com/nguyennhutien/csszyx/issues/463))
* **migrate:** keep the `_` the project's Tailwind keeps in an arbitrary value ([#463](https://github.com/nguyennhutien/csszyx/issues/463))
* scan every module the build lowers in `check`, and follow `.gitignore` in the sz walk ([#464](https://github.com/nguyennhutien/csszyx/issues/464))
* **cli:** scan every module the build lowers in `csszyx check` ([#464](https://github.com/nguyennhutien/csszyx/issues/464))
* lower `.cts`, `.mts` and `.cjs` modules in the Next scan and jest ([#464](https://github.com/nguyennhutien/csszyx/issues/464))
* skip what `.gitignore` covers in the sz walk and `check`, and read what `@source` names ([#464](https://github.com/nguyennhutien/csszyx/issues/464))
* read whitespace as Unicode White_Space in the runtime `transform`, as the engine does ([#471](https://github.com/nguyennhutien/csszyx/issues/471))
* name a colour object member other than `color` and `op` instead of dropping it ([#468](https://github.com/nguyennhutien/csszyx/issues/468))
* ask each stylesheet under its own prefix when the MCP tools check an `_` ([#467](https://github.com/nguyennhutien/csszyx/issues/467))
* **mcp-server:** show the classes under the project's prefix, or say they are not its ([#466](https://github.com/nguyennhutien/csszyx/issues/466))
* **unplugin:** emit the webpack manifest only when `build.emitManifest` asks for it ([#469](https://github.com/nguyennhutien/csszyx/issues/469))
* rename only the class strings the compiler marks in a mangle build ([#475](https://github.com/nguyennhutien/csszyx/issues/475))
* **core:** update oxc and keep lone-surrogate strings at runtime ([#478](https://github.com/nguyennhutien/csszyx/issues/478))
* **core:** keep sibling classes and css scans whole around a lone surrogate ([#478](https://github.com/nguyennhutien/csszyx/issues/478))
* bind compiled class marks and helper calls to csszyx in a mangle build ([#480](https://github.com/nguyennhutien/csszyx/issues/480))
* read directives, whitespace and szs escapes through shared helpers ([#481](https://github.com/nguyennhutien/csszyx/issues/481))
* **unplugin:** read comments and code through one shared lexer ([#484](https://github.com/nguyennhutien/csszyx/issues/484))
* **unplugin:** mangle an Astro build that a content sync served first ([#485](https://github.com/nguyennhutien/csszyx/issues/485))
* **core:** read a JSX attribute string as JSX decodes it ([#486](https://github.com/nguyennhutien/csszyx/issues/486))
* read HTML `class` and JSX attributes as their parsers do ([#492](https://github.com/nguyennhutien/csszyx/issues/492))
* **cli:** migrate an attribute written with spaces around its `=` ([#492](https://github.com/nguyennhutien/csszyx/issues/492))
* read a JSX attribute the same way wherever it is looked for ([#492](https://github.com/nguyennhutien/csszyx/issues/492))
* read HTML `class` with one tokenizer in the engine ([#492](https://github.com/nguyennhutien/csszyx/issues/492))
* **unplugin:** mangle the pages and files a later webpack stage adds ([#492](https://github.com/nguyennhutien/csszyx/issues/492))
* read class attributes and Vue and Svelte templates as the DOM gets them ([#494](https://github.com/nguyennhutien/csszyx/issues/494))
* read class attributes as the DOM gets them in the mangle census ([#494](https://github.com/nguyennhutien/csszyx/issues/494))
* **cli:** migrate a className as JSX decodes its character references ([#494](https://github.com/nguyennhutien/csszyx/issues/494))
* **unplugin:** safelist the classes a template adapter writes ([#494](https://github.com/nguyennhutien/csszyx/issues/494))
* read the HTML5 names that stand for one ASCII character ([#494](https://github.com/nguyennhutien/csszyx/issues/494))
* **unplugin:** safelist the classes a template lowers in a production build ([#494](https://github.com/nguyennhutien/csszyx/issues/494))
* **unplugin:** read a template's lowered classes as HTML, not as code ([#494](https://github.com/nguyennhutien/csszyx/issues/494))
* read a Vue or Svelte file's classes with its framework's parser ([#494](https://github.com/nguyennhutien/csszyx/issues/494))
* **unplugin:** read a template as markup when its framework is missing ([#494](https://github.com/nguyennhutien/csszyx/issues/494))
* report a non-boolean value on a boolean key, and keep stale output out of two build caches ([#495](https://github.com/nguyennhutien/csszyx/issues/495))
* bracket a decimal on a utility whose scale takes whole numbers ([#495](https://github.com/nguyennhutien/csszyx/issues/495))
* **unplugin:** keep every Vite environment's output out of the prescan ([#495](https://github.com/nguyennhutien/csszyx/issues/495))
* drop a non-boolean value on a key that takes only a boolean ([#495](https://github.com/nguyennhutien/csszyx/issues/495))
* **unplugin:** make webpack's persistent cache depend on csszyx ([#495](https://github.com/nguyennhutien/csszyx/issues/495))
* report a bracketed value on a flag-only key once ([#495](https://github.com/nguyennhutien/csszyx/issues/495))
* **unplugin:** keep a project's own `buildDependencies.csszyx` entries ([#495](https://github.com/nguyennhutien/csszyx/issues/495))
* keep the class for a non-boolean value on a flag-only key ([#495](https://github.com/nguyennhutien/csszyx/issues/495))
* word the flag-only note like the closed-enum one ([#495](https://github.com/nguyennhutien/csszyx/issues/495))
* **compiler:** print numbers as JavaScript does on every lane, and re-key the transform cache ([#497](https://github.com/nguyennhutien/csszyx/issues/497))
* **compiler:** keep the colour opacity percent free of an exponent in the engine ([#497](https://github.com/nguyennhutien/csszyx/issues/497))
* **compiler:** fold `leading` only into a font size, report spacing fractions with no CSS ([#498](https://github.com/nguyennhutien/csszyx/issues/498))
* **compiler:** fold `leading` only into a `text` class that is a font size ([#498](https://github.com/nguyennhutien/csszyx/issues/498))
* **compiler:** report `p: '1/2'` and other spacing fractions that produce no CSS ([#498](https://github.com/nguyennhutien/csszyx/issues/498))
* **dynamic:** keep a runtime value inside its own declaration ([#499](https://github.com/nguyennhutien/csszyx/issues/499))
* **dynamic:** reject a bracket segment whose inner brackets do not balance ([#499](https://github.com/nguyennhutien/csszyx/issues/499))
* **dynamic:** write no rule for a variant dynamic() cannot select, or for `css:` ([#499](https://github.com/nguyennhutien/csszyx/issues/499))
* **dynamic:** read a `\` escape as one character when checking a value ([#499](https://github.com/nguyennhutien/csszyx/issues/499))
* **dynamic:** refuse a CSS comment in an arbitrary value ([#499](https://github.com/nguyennhutien/csszyx/issues/499))
* **dynamic:** refuse an unquoted url that CSS reads as a bad url ([#499](https://github.com/nguyennhutien/csszyx/issues/499))
* **dynamic:** read an opacity modifier as Tailwind reads it ([#500](https://github.com/nguyennhutien/csszyx/issues/500))
* **cli:** migrate a class only to a value that writes it back ([#504](https://github.com/nguyennhutien/csszyx/issues/504))
* **cli:** keep a class's `!` where migrate can write it back ([#504](https://github.com/nguyennhutien/csszyx/issues/504))
* read a shadow's size as the shadow, not its colour ([#504](https://github.com/nguyennhutien/csszyx/issues/504))
* **compiler:** bracket a value in any CSS unit, on every lane ([#504](https://github.com/nguyennhutien/csszyx/issues/504))
* **compiler:** report a shadow size as the same value on its key ([#504](https://github.com/nguyennhutien/csszyx/issues/504))
* **dynamic:** write no rule for an inset or text shadow's size ([#504](https://github.com/nguyennhutien/csszyx/issues/504))
* **compiler:** name the member a slash report replaces, on every lane ([#504](https://github.com/nguyennhutien/csszyx/issues/504))
* **dynamic:** decode an arbitrary value and its hint as Tailwind does ([#504](https://github.com/nguyennhutien/csszyx/issues/504))
* **dynamic:** read a bracket's type as Tailwind infers it ([#504](https://github.com/nguyennhutien/csszyx/issues/504))
* **dynamic:** write `!important` for a class that ends or starts with `!` ([#506](https://github.com/nguyennhutien/csszyx/issues/506))
* **dynamic:** write the rule a colour prefix's other names write ([#506](https://github.com/nguyennhutien/csszyx/issues/506))
* **dynamic:** write the declaration that reads a border spacing or ring offset ([#506](https://github.com/nguyennhutien/csszyx/issues/506))
* **dynamic:** write a divide on the children, with its width and reverse ([#506](https://github.com/nguyennhutien/csszyx/issues/506))
* **dynamic:** read a bracket modifier after a bracket colour, and a call in one ([#506](https://github.com/nguyennhutien/csszyx/issues/506))
* **dynamic:** set a translate or scale axis as its own variable ([#506](https://github.com/nguyennhutien/csszyx/issues/506))
* **dynamic:** negate any value on the prefixes Tailwind negates, and only there ([#506](https://github.com/nguyennhutien/csszyx/issues/506))
* **dynamic:** read a font size's modifier as its line height ([#506](https://github.com/nguyennhutien/csszyx/issues/506))
* **dynamic:** write a decoration thickness, stroke width and stop position with no bracket ([#506](https://github.com/nguyennhutien/csszyx/issues/506))
* **dynamic:** drop the spellings sz never writes, and read one bracket modifier ([#506](https://github.com/nguyennhutien/csszyx/issues/506))
* **dynamic:** write no negative of a keyword or a static utility's name ([#506](https://github.com/nguyennhutien/csszyx/issues/506))
* **dynamic:** register the custom properties a rule reads, as Tailwind does ([#506](https://github.com/nguyennhutien/csszyx/issues/506))
* **dynamic:** sweep what the lowering writes, and write those rules as Tailwind 4 does ([#506](https://github.com/nguyennhutien/csszyx/issues/506))
* **dynamic:** wrap each breakpoint and container tier in the query Tailwind writes ([#506](https://github.com/nguyennhutien/csszyx/issues/506))
* **dynamic:** write no rule for a value with a `;` outside a string or `url()` ([#506](https://github.com/nguyennhutien/csszyx/issues/506))
* **dynamic:** wrap each variant by the table, and insert in Tailwind's order ([#506](https://github.com/nguyennhutien/csszyx/issues/506))
* **dynamic:** purifySz drops a selector written in the data ([#506](https://github.com/nguyennhutien/csszyx/issues/506))
* **unplugin:** hand dynamic() the project variant table on every lane ([#506](https://github.com/nguyennhutien/csszyx/issues/506))
* **dynamic:** write the default `dark:` in Tailwind's media query ([#506](https://github.com/nguyennhutien/csszyx/issues/506))
* **unplugin:** deliver the variant table on esbuild and after a dev edit ([#506](https://github.com/nguyennhutien/csszyx/issues/506))
* **dynamic:** keep the default table when the build's table is malformed ([#506](https://github.com/nguyennhutien/csszyx/issues/506))
* **dynamic:** refuse a bracket variant key with a line break ([#506](https://github.com/nguyennhutien/csszyx/issues/506))
* **unplugin:** import `registerVariantTable` through the package installed ([#506](https://github.com/nguyennhutien/csszyx/issues/506))
* **unplugin:** re-run a Turbopack module when the variant table appears ([#506](https://github.com/nguyennhutien/csszyx/issues/506))
* **unplugin:** warn when the root resolves neither dynamic package ([#506](https://github.com/nguyennhutien/csszyx/issues/506))
* **dynamic:** order runtime rules the way the project's Tailwind does ([#507](https://github.com/nguyennhutien/csszyx/issues/507))
* **dynamic:** keep a built breakpoint class above a runtime class of one call ([#507](https://github.com/nguyennhutien/csszyx/issues/507))
* **unplugin:** warn when Tailwind roots write variants differently ([#507](https://github.com/nguyennhutien/csszyx/issues/507))
* **dynamic:** write no rule for a corrupt variant table row a family reads ([#507](https://github.com/nguyennhutien/csszyx/issues/507))
* **dynamic:** add one fallback style element, not one per class ([#507](https://github.com/nguyennhutien/csszyx/issues/507))
* **dynamic:** write injected rules again when a new variant table arrives ([#507](https://github.com/nguyennhutien/csszyx/issues/507))
* **dynamic:** compose group-* and peer-* without the build's variant table ([#507](https://github.com/nguyennhutien/csszyx/issues/507))
* **dynamic:** read the theme variables a project prefix renames ([#507](https://github.com/nguyennhutien/csszyx/issues/507))
* **dynamic:** write runtime rules into the layer of an important stylesheet ([#507](https://github.com/nguyennhutien/csszyx/issues/507))
* **unplugin:** name a failed variant table write; warn once each ([#507](https://github.com/nguyennhutien/csszyx/issues/507))
* **dynamic:** refuse a variant table whose layer is not a string ([#507](https://github.com/nguyennhutien/csszyx/issues/507))
* **dynamic:** write no rule for `light:`, which Tailwind does not have ([#507](https://github.com/nguyennhutien/csszyx/issues/507))
* **dynamic:** keep built-class copies across a variant table change ([#508](https://github.com/nguyennhutien/csszyx/issues/508))
* **unplugin:** write generated-file imports as string literals ([#508](https://github.com/nguyennhutien/csszyx/issues/508))
* **dynamic:** write no rule for `before:` and `after:` without a build table ([#508](https://github.com/nguyennhutien/csszyx/issues/508))
* **dynamic:** write the copies of built classes again under a new table ([#508](https://github.com/nguyennhutien/csszyx/issues/508))
* **dynamic:** keep the theme-variable report behind its own NODE_ENV check ([#508](https://github.com/nguyennhutien/csszyx/issues/508))
* **unplugin:** write every `.csszyx/` file through a fresh staging name ([#508](https://github.com/nguyennhutien/csszyx/issues/508))
* **dynamic:** skip the theme-variable read when a cleanup emptied the queue ([#508](https://github.com/nguyennhutien/csszyx/issues/508))
* write Tailwind's `has-*` compound for a variant used as a `has` argument ([#509](https://github.com/nguyennhutien/csszyx/issues/509))
* write Tailwind's `has-*` compound for a variant as a `has` argument ([#509](https://github.com/nguyennhutien/csszyx/issues/509))
* **mcp-server:** answer variant names in `csszyx_lookup` ([#509](https://github.com/nguyennhutien/csszyx/issues/509))
* read a kebab `has` argument through its camelCase, and lower case ASCII only ([#509](https://github.com/nguyennhutien/csszyx/issues/509))
* write the `has-*` compound under a named group or peer and under `not` ([#510](https://github.com/nguyennhutien/csszyx/issues/510))
* **migrate:** read `not-has-*` as `not: { has: { … } }` ([#510](https://github.com/nguyennhutien/csszyx/issues/510))
* write no `/` after a group or peer named with an empty string ([#510](https://github.com/nguyennhutien/csszyx/issues/510))
* **migrate:** keep `not-has-[:…]` and `not-has-aria-*` as one `not` key ([#510](https://github.com/nguyennhutien/csszyx/issues/510))
* **migrate:** read `not-has-*` through `has` only when it lowers back ([#510](https://github.com/nguyennhutien/csszyx/issues/510))
* write the variant prefix the static lowering writes for a runtime value ([#511](https://github.com/nguyennhutien/csszyx/issues/511))
* keep a reportable class and one variable per class for a runtime variant value ([#514](https://github.com/nguyennhutien/csszyx/issues/514))
* keep a class the build can report for a runtime value, and a variable name CSS reads ([#514](https://github.com/nguyennhutien/csszyx/issues/514))
* give each runtime variant its own variable, and keep a spaced key one class ([#514](https://github.com/nguyennhutien/csszyx/issues/514))
* name a runtime value's variable after its class ([#514](https://github.com/nguyennhutien/csszyx/issues/514))
* write one class per value on the runtime and both engines ([#518](https://github.com/nguyennhutien/csszyx/issues/518))
* leave a non-finite gradient position bare so the build reports it ([#518](https://github.com/nguyennhutien/csszyx/issues/518))
* bracket a number only when finite, and keep a text stop a position ([#518](https://github.com/nguyennhutien/csszyx/issues/518))
* keep the console caps out of the `dynamic-*` report notes ([#518](https://github.com/nguyennhutien/csszyx/issues/518))
* give the report store its own global and say when the console stops ([#518](https://github.com/nguyennhutien/csszyx/issues/518))
* keep report counts honest and the store from throwing ([#518](https://github.com/nguyennhutien/csszyx/issues/518))
* print the unknown-key cap line without keeping it as a report ([#518](https://github.com/nguyennhutien/csszyx/issues/518))
* keep the sign and value of a number in a mask stop, angle or gradient direction ([#519](https://github.com/nguyennhutien/csszyx/issues/519))
* keep the sign of a negative mask stop ([#519](https://github.com/nguyennhutien/csszyx/issues/519))
* spell every number a key writes through one function ([#519](https://github.com/nguyennhutien/csszyx/issues/519))
* lower a numeric string in an object member like its number ([#519](https://github.com/nguyennhutien/csszyx/issues/519))
* write a radial gradient number and read a numeric-string `op` ([#521](https://github.com/nguyennhutien/csszyx/issues/521))
* report a dead class from MCP `csszyx_validate` and `csszyx explain` ([#522](https://github.com/nguyennhutien/csszyx/issues/522))
* write no `dynamic()` rule for a bare number Tailwind does not read ([#523](https://github.com/nguyennhutien/csszyx/issues/523))
* write a number as Tailwind writes it; a custom number takes `'[…]'` ([#524](https://github.com/nguyennhutien/csszyx/issues/524))
* a numeric string on `scale`, `brightness`, `contrast`, `saturate` and `leading` is Tailwind's scale (`scale: '1'` is 1%); write `'[1]'` for the CSS value ([#524](https://github.com/nguyennhutien/csszyx/issues/524))
* a string that starts with a dot is the number (`opacity: '.5'` is 0.5%, `p: '.5'` is `p-0.5`) ([#524](https://github.com/nguyennhutien/csszyx/issues/524))
* a runtime value on `opacity`, `scale`, `zoom`, the filters and `leading` is read on Tailwind's scale; pass `'[.5]'` for the CSS value ([#524](https://github.com/nguyennhutien/csszyx/issues/524))
* **migrate:** keep the brackets of a number alone in a class (`font-[700]` is `{ weight: '[700]' }`) ([#524](https://github.com/nguyennhutien/csszyx/issues/524))
* **check:** the `dead-class` and `unsigned-value` help name the bracket or the unit to write ([#524](https://github.com/nguyennhutien/csszyx/issues/524))
* read a runtime value in brackets as its static class reads it ([#525](https://github.com/nguyennhutien/csszyx/issues/525))
* name a dropped `![…]` runtime bracket as its static class does ([#525](https://github.com/nguyennhutien/csszyx/issues/525))
* name a dropped runtime bracket in production too ([#527](https://github.com/nguyennhutien/csszyx/issues/527))
* show the production `bracketed-value` line the browser prints ([#527](https://github.com/nguyennhutien/csszyx/issues/527))
* **core:** rename a custom property in a class by its whole name ([#528](https://github.com/nguyennhutien/csszyx/issues/528))
* sort build output by code unit, not by the machine locale ([#529](https://github.com/nguyennhutien/csszyx/issues/529))
* **unplugin:** build the alias cache identity in one place ([#529](https://github.com/nguyennhutien/csszyx/issues/529))
* sort shipped lists by code unit instead of the machine locale ([#529](https://github.com/nguyennhutien/csszyx/issues/529))
* sort generator output by code unit, so gen checks pass in any locale ([#529](https://github.com/nguyennhutien/csszyx/issues/529))
* **unplugin:** read a module id as its file the same way everywhere ([#531](https://github.com/nguyennhutien/csszyx/issues/531))
* **deps:** patch the two `serde_json` advisories the engine bundles ([#533](https://github.com/nguyennhutien/csszyx/issues/533))
* **core:** report a wrong value inside an `szs` slot like one on `sz` ([#532](https://github.com/nguyennhutien/csszyx/issues/532))
* **core:** lower an imported sz object wherever a local one lowers ([#532](https://github.com/nguyennhutien/csszyx/issues/532))
* **core:** collect the classes of an sz array element read off a map ([#532](https://github.com/nguyennhutien/csszyx/issues/532))
* **cli:** read an imported sz object in `check` as the build does ([#532](https://github.com/nguyennhutien/csszyx/issues/532))
* **unplugin:** read sz attributes, globs and runtime imports one way ([#544](https://github.com/nguyennhutien/csszyx/issues/544))
* **unplugin:** stop the Next build only on an sz attribute ([#544](https://github.com/nguyennhutien/csszyx/issues/544))
* **unplugin:** read include and exclude as check --ignore reads them ([#544](https://github.com/nguyennhutien/csszyx/issues/544))
* **unplugin:** check .mjs and .mts modules at the RSC boundary ([#544](https://github.com/nguyennhutien/csszyx/issues/544))
* **unplugin:** read import specifiers one way for the RSC check ([#544](https://github.com/nguyennhutien/csszyx/issues/544))
* **unplugin:** keep a bracketed route directory matching its own path ([#544](https://github.com/nguyennhutien/csszyx/issues/544))
* **unplugin:** match a glob that leaves the root, and extglobs ([#544](https://github.com/nguyennhutien/csszyx/issues/544))
* **unplugin:** ignore runtime imports shown in comments and strings ([#544](https://github.com/nguyennhutien/csszyx/issues/544))
* **unplugin:** read a file under the root by its path under it ([#544](https://github.com/nguyennhutien/csszyx/issues/544))
* **unplugin:** read an absolute glob as written and a root as a path ([#544](https://github.com/nguyennhutien/csszyx/issues/544))
* **unplugin:** count only imports as binding a runtime helper ([#544](https://github.com/nguyennhutien/csszyx/issues/544))
* **unplugin:** keep the include/exclude directory memo small ([#544](https://github.com/nguyennhutien/csszyx/issues/544))
* **unplugin:** a trailing globstar after a glob names directories only ([#544](https://github.com/nguyennhutien/csszyx/issues/544))
* read RSC imports from the engine parse, so a multi-line import reaches the boundary check ([#545](https://github.com/nguyennhutien/csszyx/issues/545))
* **core:** list a statement that names nothing among a module's loads ([#545](https://github.com/nguyennhutien/csszyx/issues/545))
* **unplugin:** read the RSC graph's local imports from the engine ([#545](https://github.com/nguyennhutien/csszyx/issues/545))
* **unplugin:** confirm a runtime import with the engine before stopping ([#545](https://github.com/nguyennhutien/csszyx/issues/545))
* **tailwind-oracle:** let a comment before an sz `=` through the gate ([#545](https://github.com/nguyennhutien/csszyx/issues/545))
* **unplugin:** keep RSC edges for inline types and a stopped parse ([#545](https://github.com/nguyennhutien/csszyx/issues/545))
* **unplugin:** leave erased statements out of the stopped-parse edges ([#545](https://github.com/nguyennhutien/csszyx/issues/545))
* **unplugin:** read the stopped-parse statement keyword as code ([#545](https://github.com/nguyennhutien/csszyx/issues/545))
* **unplugin:** stop a Server Component on every load of client-only csszyx ([#546](https://github.com/nguyennhutien/csszyx/issues/546))
* **unplugin:** write helper imports as their own statement ([#546](https://github.com/nguyennhutien/csszyx/issues/546))
* **unplugin:** read the RSC guard's runtime imports from the engine parse ([#546](https://github.com/nguyennhutien/csszyx/issues/546))
* **unplugin:** name the client-only entry a Server Component loads ([#546](https://github.com/nguyennhutien/csszyx/issues/546))
* **unplugin:** name the helper entry a Server Component loads whole ([#546](https://github.com/nguyennhutien/csszyx/issues/546))
* **core:** declare `reexport` on `NativeModuleLoad` ([#546](https://github.com/nguyennhutien/csszyx/issues/546))
* check nesting before every parse; stop Next only on a module the engine could not read ([#547](https://github.com/nguyennhutien/csszyx/issues/547))
* **core:** run the nesting check before every whole-file parse ([#547](https://github.com/nguyennhutien/csszyx/issues/547))
* **unplugin:** stop a Next build only when the engine could not read the module ([#547](https://github.com/nguyennhutien/csszyx/issues/547))
* **unplugin:** read the stylesheets of a module the engine could not parse ([#547](https://github.com/nguyennhutien/csszyx/issues/547))
* **unplugin:** close a build that reported findings at error with one line ([#554](https://github.com/nguyennhutien/csszyx/issues/554))
* **unplugin:** count every error the build printed in its closing line ([#554](https://github.com/nguyennhutien/csszyx/issues/554))
* name only spellings that keep the number's size and sign ([#557](https://github.com/nguyennhutien/csszyx/issues/557))
* keep a class at its own key when a helper lowers a stand-in ([#557](https://github.com/nguyennhutien/csszyx/issues/557))
* **core:** read `x && {…}` and an empty side as a spread without `style` ([#559](https://github.com/nguyennhutien/csszyx/issues/559))
* **dynamic:** keep a custom variant with `&` in a string in the variant table ([#560](https://github.com/nguyennhutien/csszyx/issues/560))
* **dynamic:** keep a custom variant with `&` in a string in the table ([#560](https://github.com/nguyennhutien/csszyx/issues/560))
* **dynamic:** leave out a custom variant that sets a declaration ([#560](https://github.com/nguyennhutien/csszyx/issues/560))
* **core:** update oxc so a nested `a<(b = …)` parses in linear time ([#561](https://github.com/nguyennhutien/csszyx/issues/561))
* **core:** read a method member without scanning the strings beside it ([#561](https://github.com/nguyennhutien/csszyx/issues/561))
* **deps:** move `minimatch` and dev tooling past open advisories ([#562](https://github.com/nguyennhutien/csszyx/issues/562))
* **unplugin:** stop `csszyx next watch` from exiting with `Lock file is already being held` ([#568](https://github.com/nguyennhutien/csszyx/issues/568))
* **unplugin:** wait for the holder of the safelist lock to show itself ([#568](https://github.com/nguyennhutien/csszyx/issues/568))
* **unplugin:** wait out the `EPERM` Windows gives for a lock being released ([#568](https://github.com/nguyennhutien/csszyx/issues/568))
* report `transformGpu` and a stray `transformStyle` value on every lane ([#565](https://github.com/nguyennhutien/csszyx/issues/565))
* **core:** collect a value object left to the runtime as whole classes ([#578](https://github.com/nguyennhutien/csszyx/issues/578))
* **core:** replace a key's whole value in a static `sz` array, and keep `!important` beside plain ([#582](https://github.com/nguyennhutien/csszyx/issues/582))
* **core:** replace a value object whole when a later `sz` array element sets its key ([#582](https://github.com/nguyennhutien/csszyx/issues/582))
* **core:** move a key a later `sz` array element sets again to the end ([#582](https://github.com/nguyennhutien/csszyx/issues/582))
* **core:** keep an `!important` value beside a later plain one in a static `sz` array ([#582](https://github.com/nguyennhutien/csszyx/issues/582))
* **core:** keep the `szv` table when an import follows on the same byte ([#583](https://github.com/nguyennhutien/csszyx/issues/583))
* **deps:** move `postcss-selector-parser` and dev tooling past advisories ([#584](https://github.com/nguyennhutien/csszyx/issues/584))
* **core:** compile a ternary of three or more options as an `sz` value ([#587](https://github.com/nguyennhutien/csszyx/issues/587))
* **core:** compile or report every option of a conditional `sz` value ([#589](https://github.com/nguyennhutien/csszyx/issues/589))
* **core:** write a class per option beside a runtime `sz` value ([#589](https://github.com/nguyennhutien/csszyx/issues/589))
* **core:** leave a constant that reads itself to the runtime ([#589](https://github.com/nguyennhutien/csszyx/issues/589))
* **runtime:** report an object that reaches a colour variable ([#589](https://github.com/nguyennhutien/csszyx/issues/589))
* **core:** write no class when `&&` gives an `sz` value nothing ([#589](https://github.com/nguyennhutien/csszyx/issues/589))
* **core:** collect the literals beside `&&`, `||` and `??` ([#589](https://github.com/nguyennhutien/csszyx/issues/589))
* **core:** compile a file with an element inside an `sz` value ([#590](https://github.com/nguyennhutien/csszyx/issues/590))
* **core:** keep source edits inside a replaced value from meeting ([#590](https://github.com/nguyennhutien/csszyx/issues/590))
* **compiler:** say where to declare an element used in an `sz` value ([#590](https://github.com/nguyennhutien/csszyx/issues/590))
* **compiler:** say which `sz` spelling gives a value its CSS ([#592](https://github.com/nguyennhutien/csszyx/issues/592))
* **compiler:** say when a runtime `sz` value gets no CSS ([#592](https://github.com/nguyennhutien/csszyx/issues/592))
* **core:** report an `sz` value the build could not read, where it is ([#594](https://github.com/nguyennhutien/csszyx/issues/594))
* **unplugin:** read a `paths` target of `*` against `baseUrl` ([#594](https://github.com/nguyennhutien/csszyx/issues/594))
* **core:** keep a named ternary of styles when its test can change ([#594](https://github.com/nguyennhutien/csszyx/issues/594))
* **cli:** apply `--ignore` to the paths `check --files` is given ([#596](https://github.com/nguyennhutien/csszyx/issues/596))
* **types:** accept the `sz` values the docs teach and `migrate` writes ([#596](https://github.com/nguyennhutien/csszyx/issues/596))
* **cli:** list the generated theme types last in `csszyx init` ([#596](https://github.com/nguyennhutien/csszyx/issues/596))
* **vscode:** suggest every key and keyword the `sz` type takes ([#596](https://github.com/nguyennhutien/csszyx/issues/596))
* **migrate:** keep both the width and the colour of a border side ([#596](https://github.com/nguyennhutien/csszyx/issues/596))
* **core:** report every state nested under a `has` argument ([#596](https://github.com/nguyennhutien/csszyx/issues/596))
* **vscode:** accept a breakpoint the project's theme defines ([#596](https://github.com/nguyennhutien/csszyx/issues/596))
* **cli:** read the folder of `migrate [dir]` from `--cwd` ([#596](https://github.com/nguyennhutien/csszyx/issues/596))
* **cli:** type the `sz` prop in a project made from Vite's template ([#596](https://github.com/nguyennhutien/csszyx/issues/596))
* **cli:** print the clean line only for a clean `check` ([#596](https://github.com/nguyennhutien/csszyx/issues/596))
* **migrate:** keep the project's own classes that start like a utility ([#596](https://github.com/nguyennhutien/csszyx/issues/596))
* **vscode:** read an `sz` object that holds a comment ([#596](https://github.com/nguyennhutien/csszyx/issues/596))
* **core:** accept `flex: 'initial'` ([#596](https://github.com/nguyennhutien/csszyx/issues/596))
* **cli:** read the folder after a flag such as `--dry-run` ([#596](https://github.com/nguyennhutien/csszyx/issues/596))
* **compiler:** show both orders in the `unresolvable-spread` help ([#596](https://github.com/nguyennhutien/csszyx/issues/596))
* **migrate:** keep the parentheses of a compound condition ([#596](https://github.com/nguyennhutien/csszyx/issues/596))
* **migrate:** read `shadow-[color:var(--c)]` as the colour it names ([#596](https://github.com/nguyennhutien/csszyx/issues/596))
* **migrate:** write a key before the ones it covers ([#596](https://github.com/nguyennhutien/csszyx/issues/596))
* **core:** keep `leading` beside a colour from a custom property ([#596](https://github.com/nguyennhutien/csszyx/issues/596))
* **migrate:** read a background corner as a position ([#596](https://github.com/nguyennhutien/csszyx/issues/596))
* **migrate:** leave two classes of one key in `className` ([#596](https://github.com/nguyennhutien/csszyx/issues/596))
* **migrate:** keep the keys of a resolve pass in stylesheet order ([#596](https://github.com/nguyennhutien/csszyx/issues/596))
* **migrate:** merge a resolution map entry into the element's variants ([#596](https://github.com/nguyennhutien/csszyx/issues/596))
* **migrate:** write the `@sz-todo` comment where the file still parses ([#596](https://github.com/nguyennhutien/csszyx/issues/596))
* **migrate:** list every class a run leaves for you to decide ([#596](https://github.com/nguyennhutien/csszyx/issues/596))
* **migrate:** read `var()` as the whole value only when it is ([#596](https://github.com/nguyennhutien/csszyx/issues/596))
* **migrate:** leave a class whose variants `sz` cannot write back ([#596](https://github.com/nguyennhutien/csszyx/issues/596))
* **core:** write `text` and `leading` as a class each ([#596](https://github.com/nguyennhutien/csszyx/issues/596))
* **core:** read brackets under `has` and `group` as a custom selector ([#596](https://github.com/nguyennhutien/csszyx/issues/596))

### Performance

* load the template adapters' kit only for a template file ([#443](https://github.com/nguyennhutien/csszyx/issues/443))
* **dynamic:** read a family's rank denominator once per table ([#506](https://github.com/nguyennhutien/csszyx/issues/506))
* **unplugin:** read the variant table only once a module loads dynamic() ([#507](https://github.com/nguyennhutien/csszyx/issues/507))
* **dynamic:** read the root for theme variables once per task in dev ([#508](https://github.com/nguyennhutien/csszyx/issues/508))
* **cli:** read each provider module once in a prefixed `check` ([#532](https://github.com/nguyennhutien/csszyx/issues/532))
* hand each file only the exports its imports name ([#532](https://github.com/nguyennhutien/csszyx/issues/532))
* **unplugin:** read a module's runtime imports once per text ([#544](https://github.com/nguyennhutien/csszyx/issues/544))
* **core:** cut 242 gzip bytes from the style spread rewrite ([#559](https://github.com/nguyennhutien/csszyx/issues/559))

### Reverts

* keep a decimal on a whole-number utility as written ([#495](https://github.com/nguyennhutien/csszyx/issues/495))

## [0.18.0](https://github.com/nguyennhutien/csszyx/compare/v0.17.2...v0.18.0) (2026-11-03)

### ⚠ BREAKING CHANGES

* `sz` classes carry the prefix the project's Tailwind sets: with `@import "tailwindcss" prefix(tw)` they are written `tw:p-4`. When the project's Tailwind stylesheets set different prefixes the build stops with `prefix-disagreement`; list the stylesheets the build loads with the `tailwindStylesheet` option. ([#324](https://github.com/nguyennhutien/csszyx/issues/324))
* **runtime:** `szcn` and `_szcn` now drop an earlier class only when the table the build generates from the project's compiled CSS proves the later class sets everything it set. Output changes for pairs the old prefix rules merged or kept apart differently: `flex block` now keeps only `block` and `border-t-2 border-2` only `border-2`, while `text-2xl text-[0.8rem]`, `transition transition-none` and any pair that differs in its `!` flag keep both. Where no table is registered, `szcn` removes only exact repeats and prints one development warning: the esbuild, Rspack, Rsbuild, Rolldown, Farm and Bun lanes, jest before the build or `csszyx next prebuild` has run, and the runtime used on its own. `registerSzcnGroups` and `setSzcnGroups` no longer affect `szcn`; they still name the property `classify` and `splitBox` read. Custom `@theme` tokens merge with nothing to register. ([#329](https://github.com/nguyennhutien/csszyx/issues/329))
* **unplugin:** `csszyxTurbopack` takes one options object. `csszyxTurbopack({}, opts)` becomes `csszyxTurbopack(opts)`; `csszyxTurbopack(config, opts)` becomes `csszyxTurbopack({ turbopack: config, ...opts })`. For a config alone, use `csszyxTurbopack({ turbopack: config })`. Extra arguments and unrecognized top-level keys throw and name the replacement; `rules` and `resolveAlias` belong inside `turbopack`. ([#334](https://github.com/nguyennhutien/csszyx/issues/334))
* **compiler:** `transform` takes an options object: `transform(sz, 'hover:')` becomes `transform(sz, { prefix: 'hover:' })` and `transform(sz, '', map)` becomes `transform(sz, { mangleMap: map })`. A call that passes anything but an options object throws and names the replacement. ([#334](https://github.com/nguyennhutien/csszyx/issues/334))
* **unplugin:** `@csszyx/unplugin` exports `unplugin` (also the default export), `vitePlugin`, `webpackPlugin`, `rollupPlugin`, `esbuildPlugin`, `parseThemeBlocks` and `hasTokens` from its main entry. The other 72 names it used to re-export are internal; import a lane's own entry — `@csszyx/unplugin/css-mangler`, `/next`, `/next-prebuild`, `/jest`, `/postcss` — for what that lane offers. ([#334](https://github.com/nguyennhutien/csszyx/issues/334))
* **unplugin:** a later key in a static `sz` object or array now replaces an earlier key whose CSS it fully covers, so `{ pb: 2, p: 4 }` compiles to `p-4`; write `{ p: 4, pb: 2 }` to keep both. ([#338](https://github.com/nguyennhutien/csszyx/issues/338))
* **unplugin:** `sz` objects, `szcn` and `_szcn` merge only Tailwind's own utilities: a class from `@utility`, a plugin or plain CSS, and a Tailwind class a rule of the project's CSS selects on, is never removed and never removes another, so `szcn('z-10', 'z-modal')` now keeps both; give such a class a `@theme` token (`--color-brand`, `--radius-pill`) and delete its hand-written rule, which also replaces `registerSzcnGroups`. ([#339](https://github.com/nguyennhutien/csszyx/issues/339))
* **unplugin:** a Tailwind utility in a static `className` is dropped when a static `sz` on the same element sets every property it sets (`className="card pb-2" sz={{ p: 4 }}` renders `card p-4`), and jest snapshots follow the build's table; find affected sites with `csszyx check --rule merge-covered-key --rule merge-covered-class`, keep a refinement by writing it in `sz` after its shorthand, or set `build.mergeCoveredClasses: false`, or the `mergeCoveredClasses` option of `csszyxTurbopack` on Turbopack. ([#341](https://github.com/nguyennhutien/csszyx/issues/341))
* **core:** class names and `sz` written on different sides of a spread no longer merge: each side becomes one class name where its `sz` stands, so in React the last one replaces the others (`className="card" {...rest} sz={{ p: 4 }}` renders `p-4`) and the build prints a `spread-split-class` warning naming the element; write them in one `sz` array after the spread, in the order that should win, such as `sz={['card', rest.className, { p: 4 }]}`. A Svelte component with `class` and `sz` on either side of a spread fails to compile with `attribute_duplicate`; put both after the spread, reading the spread's class in the string: `{...rest} class="card {rest.class ?? ''}" sz={{ p: 4 }}`. ([#345](https://github.com/nguyennhutien/csszyx/issues/345))
* `liningNums`, `oldstyleNums`, `proportionalNums`, `tabularNums`, `diagonalFractions` and `stackedFractions` are replaced by `numFigure`, `numSpacing` and `numFraction`, so `tabularNums: true` becomes `numSpacing: 'tabular'`; `ordinal` and `slashedZero` are renamed `numOrdinal` and `numSlashedZero`, and `fontVariant` is removed. An old key emits no class and warns once with its replacement, in production too, and `csszyx migrate --keys-only` rewrites it. ([#356](https://github.com/nguyennhutien/csszyx/issues/356))
* `touch` no longer takes `pan-x`, `pan-left`, `pan-right`, `pan-y`, `pan-up`, `pan-down` or `pinch-zoom`; they move to `touchPanX`, `touchPanY` and `touchPinchZoom`, so `touch: 'pan-x'` becomes `touchPanX: 'x'`. A moved value emits no class and warns once with its replacement, in production too, and `csszyx migrate --keys-only` rewrites it. ([#356](https://github.com/nguyennhutien/csszyx/issues/356))
* **adapters:** `require` of `@csszyx/vue-adapter` or `@csszyx/svelte-adapter` returns the named exports, `default` included, instead of a bare function. ([#356](https://github.com/nguyennhutien/csszyx/issues/356))
* `csszyx.config` is now read by every plugin and by `check`; replace the file `csszyx init` wrote before this release with `export default defineConfig({ diagnostics: { … } })`, or delete it. `CsszyxConfig` is deprecated in favour of `defineConfig`, and `development.strictMode` is removed. ([#371](https://github.com/nguyennhutien/csszyx/issues/371))
* **runtime:** `szv()` factories now return `SzProps` instead of `SzObject`, and every variant row is type-checked like `sz={...}`: an unknown key (also nested, e.g. `hover: { bgg }`) or an invalid value is a compile error. A row typed `SzObject` or with an index signature no longer compiles (type it `SzProps`), a shared row without `as const` fails inside `szv` as it already did at `sz={row}`, and `const o: SzObject = f()` must become `SzProps`. Types only; runtime behaviour is unchanged. ([#371](https://github.com/nguyennhutien/csszyx/issues/371))
* **cli:** `check --json` `kind` is never `other` for engine diagnostics, and `SZ_DIAGNOSTIC_CODES` lists every engine code; filters on `other` must name the new ids. ([#371](https://github.com/nguyennhutien/csszyx/issues/371))
* **cli:** `csszyx check` exits 0 when only `info`/`warn` findings remain; `class-precedence` and `duplicate-sz` are `info` by default. A gate that must fail on them sets those ids to `'error'` under `diagnostics.rules` in `csszyx.config`, or passes `--fail-on info`. ([#371](https://github.com/nguyennhutien/csszyx/issues/371))
* **unplugin:** builds print `dead-class` warnings for `sz` classes the project's Tailwind does not serve; set `diagnostics.rules['dead-class']` to `off` to hide them. ([#371](https://github.com/nguyennhutien/csszyx/issues/371))
* **core:** a custom property on a width or position key now sets that width or position, where 0.17 wrote the untyped class Tailwind reads as the colour: `{ border: '--x' }` writes `border-(length:--x)` (was `border-(--x)`), and so do `borderT`, `borderR`, `borderB`, `borderL`, `borderX`, `borderY`, `borderS`, `borderE`, `borderBs`, `borderBe`, `outline`, `ring`, `insetRing`, `ringOffset`, `strokeWidth` and `decorationThickness`; `fromPos`, `viaPos` and `toPos` write `(length:…)` for the stop position. Write the colour key (`borderColor`, `outlineColor`, …) for a colour variable. ([#372](https://github.com/nguyennhutien/csszyx/issues/372))
* **core:** some keys write the spelling every Tailwind v4 serves: `start`/`insetS` and `end`/`insetE` write `start-4`/`end-4` (was `inset-s-4`/`inset-e-4`), `bgSize` writes `bg-[length:…]` and `bg-(length:--x)` (was `bg-size-…`), `bgPos: '--x'` writes `bg-(position:--x)`, and a runtime `shadowColor` writes `shadow-(color:--…)`; tests and selectors on the 0.17 names change. ([#372](https://github.com/nguyennhutien/csszyx/issues/372))
* **compiler:** `@csszyx/compiler` exports `RustTransformUnavailableError` instead of `OxcRustNotImplementedError`, and no longer exports `ASTBudgetExceededError`; read the `ast-budget` issue on the result. ([#373](https://github.com/nguyennhutien/csszyx/issues/373))
* **adapters:** `parseObjectLiteral` is no longer exported from `@csszyx/vue-adapter` or `@csszyx/svelte-adapter`, and an `sz` value in a Vue or Svelte template that only the runtime knows stops the build instead of being left as written. ([#378](https://github.com/nguyennhutien/csszyx/issues/378))
* **compiler:** `@csszyx/compiler` no longer exports `parseStaticObjectLiteral`, `explainStaticObjectLiteral` or `StaticObjectResult`. Lower an sz object with `transformSource`, or read one with `scanModuleLinks` and `registryEntries: true`. ([#378](https://github.com/nguyennhutien/csszyx/issues/378))
* **adapters:** `@csszyx/vue-adapter` needs `vue` 3.5 and `@csszyx/svelte-adapter` needs `svelte` 5; Svelte's quoted `sz="{ p: 4 }"` is no longer read (write `sz={{ p: 4 }}`); a file the framework cannot parse stops the build; `mergeClassAttributes` is no longer exported from either adapter. ([#381](https://github.com/nguyennhutien/csszyx/issues/381))
* **compiler:** the engine functions (`transformSource`, `transformRust`, `transformWasm`, `scanModuleLinks`, `scanGlobalVarUsages`, `extractCrossModuleRegistryEntries` and their variants, the availability probes and `*UnavailableError`) are imported from `@csszyx/compiler/engine`; code that calls them with only `@csszyx/compiler` installed must add `@csszyx/core`. `CsszyxCompiler` is removed. ([#382](https://github.com/nguyennhutien/csszyx/issues/382))
* **unplugin:** `@csszyx/unplugin` requires `@csszyx/runtime` at exactly its own version and throws `runtime-version-skew` at build start when the project resolves another one. ([#382](https://github.com/nguyennhutien/csszyx/issues/382))
* **runtime:** `@csszyx/core` resolves in Node only (no `default` condition, its bundler build is gone), and `verifyMangleMapIntegrity` is removed from `@csszyx/runtime` and `csszyx`; call `verifyMangleChecksumAsync` and drop any `window.verify_mangle_checksum` wiring. ([#382](https://github.com/nguyennhutien/csszyx/issues/382))
* **unplugin:** `@csszyx/unplugin` and `@csszyx/compiler` ship no CommonJS files outside the compiler entries `@csszyx/runtime` loads. A TypeScript file compiled as CommonJS that imports them needs `"module": "nodenext"` and TypeScript 5.8 or later. ([#382](https://github.com/nguyennhutien/csszyx/issues/382))
* **recovery:** the recovery mode reaches the DOM as `data-sz-recover`, and `getRecoveryMode` and `verifyRecoveryToken` read it from there. Code that read `szRecover` off an element must read `data-sz-recover`. ([#386](https://github.com/nguyennhutien/csszyx/issues/386))
* **diagnostics:** every engine diagnostic starts with `[csszyx] <code>: <place>`, then its sentence, `help:` and `note:` lines, and a `docs:` link; the sentences are reworded. `szKeySuggestionFor` is removed from `@csszyx/compiler`: read `issue.args.suggestion`. ([#387](https://github.com/nguyennhutien/csszyx/issues/387))
* **diagnostics:** `@csszyx/core` transform results no longer carry `diagnostics` and its options no longer take `rootDir`; render `issues` with `@csszyx/compiler`. `csszyx check` fails on `fallback-missing-css`. ([#387](https://github.com/nguyennhutien/csszyx/issues/387))
* **cli:** `csszyx check --json` writes `version: 2`: an `sz-diagnostic` finding's `message` is the main sentence only, with `help` and `note` as their own fields, and the MCP `csszyx_validate` tool returns the same fields per diagnostic. ([#387](https://github.com/nguyennhutien/csszyx/issues/387))
* **compiler:** `@csszyx/compiler` no longer exports `szDiagnosticKindOf`, `isAdvisorySzDiagnostic`, `SZ_DIAGNOSTIC_KIND_IDS` or `SzDiagnosticKindId`; read `result.issues[i].code` instead. ([#387](https://github.com/nguyennhutien/csszyx/issues/387))
* **errors:** `CsszyxNativeUnavailableError` from `@csszyx/core/native` has `code` `native-engine-unavailable` (was `CSSZYX_NATIVE_UNAVAILABLE`), and its message starts `[csszyx] native-engine-unavailable:`. ([#396](https://github.com/nguyennhutien/csszyx/issues/396))
* **errors:** errors the browser packages throw carry `code` and `args`, and their message starts `[csszyx] <code>:`; test them with `isCsszyxError(err)` and `err.code` (from `csszyx` or `@csszyx/runtime`). ([#396](https://github.com/nguyennhutien/csszyx/issues/396))
* **diagnostics:** `CsszyxNativeUnavailableError` from `@csszyx/core/native` no longer has `detail`, `help` or `helpIsExplicit`, and its constructor takes one args object; read `err.args` and `err.code` instead. ([#396](https://github.com/nguyennhutien/csszyx/issues/396))
* **core:** `op` is a percent from 0 to 100 on every value. `op: 0.05` is now 0.05%, where it wrote `/[0.05]` (5%); write `op: 5`. A numeric string such as `op: '20'` no longer writes an opacity; write `op: 20`, or a percent string such as `op: '20%'`. ([#401](https://github.com/nguyennhutien/csszyx/issues/401))
* **core:** a string value with spaces writes one class. A keyword key given several words, such as `display: 'flex hidden'`, no longer writes one class per word; write each on its own key. ([#401](https://github.com/nguyennhutien/csszyx/issues/401))
* **core:** a value wrapped in its own brackets, such as `w: '[100px]'`, no longer writes a class; write `w: '100px'`. Grid line names at both ends of a value go in `css: { gridTemplateColumns: … }`. ([#401](https://github.com/nguyennhutien/csszyx/issues/401))
* **core:** some keys write a different class. `textOverflow`, `lineClamp`, `textWrap`, `listPos`, `backface`, `transitionBehavior`, `divideStyle` and `decorationStyle` take the generic spelling for a value outside their keywords; `textTransform` and the `snap*` keys no longer drop such a value; `x!!` keeps one `!` in the value. ([#401](https://github.com/nguyennhutien/csszyx/issues/401))
* **unplugin:** `csszyx check` exits 1 on an `inert-keyword` finding, a kind of `dead-class` at `error` under both presets; and `bgImg` with a CSS-wide keyword writes `bg-[image:<keyword>]`. ([#401](https://github.com/nguyennhutien/csszyx/issues/401))
* **core:** a string with a slash opacity on `borderTColor` through `borderYColor`, `insetRingColor` or `insetShadowColor` emits nothing and reports `slash-opacity-string`; write the object form. ([#401](https://github.com/nguyennhutien/csszyx/issues/401))
* **core:** a mask stop's `op` that is not a quarter step is bracketed with its percent (`/[33.3%]`), a custom property is written `/(--x)`, and any other value writes the colour alone. ([#401](https://github.com/nguyennhutien/csszyx/issues/401))
* **core:** a breakpoint name outside `sm`…`2xl` under `min`, `max`, `@min` or `@max` is written bare (`min-tablet`), and a container query's members follow the spec on the engine. ([#401](https://github.com/nguyennhutien/csszyx/issues/401))
* **cli:** `classNameToSzObject(className, customMap)` from `@csszyx/cli` is `classNameToSzObject(className, { customMap })`. ([#401](https://github.com/nguyennhutien/csszyx/issues/401))
* **core:** `{ '@md': { sidebar: … } }` writes `@md:sidebar:` where it wrote `@md/sidebar:`; write `{ '@md/sidebar': … }`. The build reports the old form as `unserved-variant` when the project has no such variant. ([#401](https://github.com/nguyennhutien/csszyx/issues/401))
* **core:** a value such as `animate: '(--spin)'` emits nothing and is reported as `bracketed-value`; write `animate: '--spin'`. ([#404](https://github.com/nguyennhutien/csszyx/issues/404))
* **compiler:** `serializeManifest(manifest, true)` is now `serializeManifest(manifest, { pretty: true })`. ([#406](https://github.com/nguyennhutien/csszyx/issues/406))
* **cli:** `migrateSource(source, 'Card.tsx', options)` is now `migrateSource(source, { filename: 'Card.tsx', ...options })`. ([#406](https://github.com/nguyennhutien/csszyx/issues/406))
* **unplugin:** `.csszyx/global-var-map.json` is `{ "format": 1, "aliases": { … } }`; read the aliases from `aliases`. ([#406](https://github.com/nguyennhutien/csszyx/issues/406))
* **compiler:** `transformSource(source, 'a.tsx', options)` is now `transformSource(source, { filename: 'a.tsx', ...options })`, and the same holds for `transformRust`, `transformWasm` and `scanGlobalVarUsages`; `scanModuleLinks(files, query, parser)` is `scanModuleLinks(files, { ...query, parser })`; the cross-module extractors take `{ filename, parser }`. ([#406](https://github.com/nguyennhutien/csszyx/issues/406))
* **compiler:** a write to a key of `PROPERTY_MAP`, `VARIANT_MAP` or another exported record table throws a `TypeError` in an ES module, and the exported `Set`s are typed `ReadonlySet`. Define a class csszyx has no key for with Tailwind's `@utility` and write it as a string in an `sz` array. ([#406](https://github.com/nguyennhutien/csszyx/issues/406))
* **types:** a write to `DEFAULT_CSSZYX_CONFIG`, one of its parts, `DEFAULT_RUNTIME_CONFIG` or `DEFAULT_COMPILER_OPTIONS` throws a `TypeError` in an ES module; spread each level you change. ([#406](https://github.com/nguyennhutien/csszyx/issues/406))
* **core:** a camelCase variant or breakpoint name csszyx does not know is written in kebab-case by the build as well as the runtime, after `min` and `max` too: `{ tabletLarge: … }` writes `tablet-large:` and `{ max: { tabletLarge: … } }` writes `max-tablet-large:`. Declare the kebab-case name (`@custom-variant tablet-large`, `--breakpoint-tablet-large`). ([#425](https://github.com/nguyennhutien/csszyx/issues/425))

### Features

* lower sz with the prefix the project's Tailwind sets ([#324](https://github.com/nguyennhutien/csszyx/issues/324))
* let the engine write a Tailwind prefix before every class ([#324](https://github.com/nguyennhutien/csszyx/issues/324))
* stop the build when Tailwind entries set different prefixes ([#324](https://github.com/nguyennhutien/csszyx/issues/324))
* stop the build when a Tailwind entry does not compile ([#324](https://github.com/nguyennhutien/csszyx/issues/324))
* follow a Tailwind prefix that changes on a running dev server ([#324](https://github.com/nguyennhutien/csszyx/issues/324))
* fail a watch rebuild when the Tailwind prefix changes ([#324](https://github.com/nguyennhutien/csszyx/issues/324))
* lower sz with the Tailwind prefix on the Next Turbopack lane ([#324](https://github.com/nguyennhutien/csszyx/issues/324))
* record the Tailwind prefix from next prebuild and next watch ([#324](https://github.com/nguyennhutien/csszyx/issues/324))
* let the MCP compile preview take the Tailwind prefix ([#324](https://github.com/nguyennhutien/csszyx/issues/324))
* record the stylesheet facts from every bundler build ([#324](https://github.com/nguyennhutien/csszyx/issues/324))
* lower sz objects with the Tailwind prefix at runtime ([#324](https://github.com/nguyennhutien/csszyx/issues/324))
* lower sz with the Tailwind prefix under jest ([#324](https://github.com/nguyennhutien/csszyx/issues/324))
* **unplugin:** derive merge signatures from project CSS ([#329](https://github.com/nguyennhutien/csszyx/issues/329))
* **runtime:** merge classes only on evidence from compiled CSS ([#329](https://github.com/nguyennhutien/csszyx/issues/329))
* **unplugin:** deliver the merge table to Turbopack, jest and Vite dev ([#329](https://github.com/nguyennhutien/csszyx/issues/329))
* **unplugin:** let the jest transformer take `ignore` patterns ([#332](https://github.com/nguyennhutien/csszyx/issues/332))
* **api:** use options objects and narrow unplugin exports ([#334](https://github.com/nguyennhutien/csszyx/issues/334))
* **unplugin:** give `csszyxTurbopack` one options object ([#334](https://github.com/nguyennhutien/csszyx/issues/334))
* **compiler:** give `transform` its prefix and mangle map as options ([#334](https://github.com/nguyennhutien/csszyx/issues/334))
* **unplugin:** list what the package entry exports ([#334](https://github.com/nguyennhutien/csszyx/issues/334))
* **unplugin:** merge a later `sz` key over an earlier one it covers ([#338](https://github.com/nguyennhutien/csszyx/issues/338))
* **unplugin:** merge covered `sz` keys under Turbopack ([#338](https://github.com/nguyennhutien/csszyx/issues/338))
* **mcp-server:** say that the compile preview does not merge ([#338](https://github.com/nguyennhutien/csszyx/issues/338))
* **unplugin:** say what a merge-related reload or refusal leaves behind ([#338](https://github.com/nguyennhutien/csszyx/issues/338))
* **unplugin:** drop the class-name classes a static `sz` covers ([#341](https://github.com/nguyennhutien/csszyx/issues/341))
* write `font-variant-numeric` as one sz key per group ([#356](https://github.com/nguyennhutien/csszyx/issues/356))
* write `touch-action` and `contain` as one sz key per group, settled by object order ([#356](https://github.com/nguyennhutien/csszyx/issues/356))
* read csszyx.config in every plugin and the Next commands, typed by defineConfig ([#371](https://github.com/nguyennhutien/csszyx/issues/371))
* **runtime:** let a `szv()` result stand wherever `sz` takes a value ([#371](https://github.com/nguyennhutien/csszyx/issues/371))
* **core:** give every engine diagnostic a code and a position ([#371](https://github.com/nguyennhutien/csszyx/issues/371))
* **cli:** read each diagnostic's kind from its engine code ([#371](https://github.com/nguyennhutien/csszyx/issues/371))
* **cli:** print each merge-audit removal at its file, line and key ([#371](https://github.com/nguyennhutien/csszyx/issues/371))
* **cli:** fail check only on error-level findings, and add --fail-on ([#371](https://github.com/nguyennhutien/csszyx/issues/371))
* **unplugin:** print each build diagnostic at the level csszyx.config gives it ([#371](https://github.com/nguyennhutien/csszyx/issues/371))
* **unplugin:** warn at build about sz classes the project Tailwind serves no CSS for ([#371](https://github.com/nguyennhutien/csszyx/issues/371))
* **unplugin:** read csszyx.config again when it or a module it imports changes ([#372](https://github.com/nguyennhutien/csszyx/issues/372))
* **diagnostics:** give every diagnostic an id and a page ([#385](https://github.com/nguyennhutien/csszyx/issues/385))
* **diagnostics:** render every engine diagnostic from the registry ([#387](https://github.com/nguyennhutien/csszyx/issues/387))
* **diagnostics:** carry each diagnostic's named args on its issue ([#387](https://github.com/nguyennhutien/csszyx/issues/387))
* **diagnostics:** stop writing diagnostic sentences in the engine ([#387](https://github.com/nguyennhutien/csszyx/issues/387))
* **cli:** write `help` and `note` as fields in `check --json` ([#387](https://github.com/nguyennhutien/csszyx/issues/387))
* **diagnostics:** head the cap, held and config lines with a code ([#387](https://github.com/nguyennhutien/csszyx/issues/387))
* **compiler:** drop the text classifiers of diagnostic kinds ([#387](https://github.com/nguyennhutien/csszyx/issues/387))
* **diagnostics:** print every diagnostic and error from one reviewed registry ([#396](https://github.com/nguyennhutien/csszyx/issues/396))
* **diagnostics:** word every browser console line and throw ([#396](https://github.com/nguyennhutien/csszyx/issues/396))
* **compiler:** render browser diagnostics from per-code templates ([#396](https://github.com/nguyennhutien/csszyx/issues/396))
* **compiler:** print the browser lane's diagnostics from the registry ([#396](https://github.com/nguyennhutien/csszyx/issues/396))
* **runtime:** print runtime and dynamic diagnostics from the registry ([#396](https://github.com/nguyennhutien/csszyx/issues/396))
* **csszyx:** ship a development CDN bundle beside the production one ([#396](https://github.com/nguyennhutien/csszyx/issues/396))
* **errors:** give every error the browser packages throw a code ([#396](https://github.com/nguyennhutien/csszyx/issues/396))
* **errors:** give the errors csszyx throws in Node a code ([#396](https://github.com/nguyennhutien/csszyx/issues/396))
* **docs:** show each code's message on its page ([#396](https://github.com/nguyennhutien/csszyx/issues/396))
* **diagnostics:** report a variant name Tailwind does not serve ([#396](https://github.com/nguyennhutien/csszyx/issues/396))
* **diagnostics:** word every diagnostic id ([#396](https://github.com/nguyennhutien/csszyx/issues/396))
* **diagnostics:** print every Node line from the registry ([#396](https://github.com/nguyennhutien/csszyx/issues/396))
* register the prefix for `szr` and keep classes a React `<style>` selects on ([#420](https://github.com/nguyennhutien/csszyx/issues/420))
* **compiler:** read the module format, its loads and its style text in `scanModuleLinks` ([#420](https://github.com/nguyennhutien/csszyx/issues/420))

### Bug Fixes

* free the parse behind cross-module forwards ([#324](https://github.com/nguyennhutien/csszyx/issues/324))
* resolve stylesheet imports the way the project's Tailwind does ([#324](https://github.com/nguyennhutien/csszyx/issues/324))
* decide Tailwind entry stylesheets the way Tailwind's build does ([#324](https://github.com/nguyennhutien/csszyx/issues/324))
* read the stylesheets an app imports from JavaScript ([#324](https://github.com/nguyennhutien/csszyx/issues/324))
* judge markers and opacity under a Tailwind prefix ([#324](https://github.com/nguyennhutien/csszyx/issues/324))
* check a prefixed project against the classes it serves ([#324](https://github.com/nguyennhutien/csszyx/issues/324))
* **unplugin:** retain important across style roots ([#324](https://github.com/nguyennhutien/csszyx/issues/324))
* **unplugin:** keep the theme-group import below a module's directives ([#329](https://github.com/nguyennhutien/csszyx/issues/329))
* **unplugin:** escape the unserved list inside webpack's eval wrapper ([#329](https://github.com/nguyennhutien/csszyx/issues/329))
* **unplugin:** keep stylesheets under `--ignore` out of the Next prefix vote ([#332](https://github.com/nguyennhutien/csszyx/issues/332))
* **cli:** keep a glob group in `--ignore` as one pattern ([#332](https://github.com/nguyennhutien/csszyx/issues/332))
* **unplugin:** merge only Tailwind's own utilities ([#339](https://github.com/nguyennhutien/csszyx/issues/339))
* **unplugin:** keep a Vite dev page when csszyx writes its own files ([#340](https://github.com/nguyennhutien/csszyx/issues/340))
* **unplugin:** keep a class an arbitrary variant or a style block selects on ([#343](https://github.com/nguyennhutien/csszyx/issues/343))
* **core:** read an element's whole tag on the AST-free lane ([#344](https://github.com/nguyennhutien/csszyx/issues/344))
* **core:** merge a class name and `sz` only on the same side of a spread ([#345](https://github.com/nguyennhutien/csszyx/issues/345))
* **cli:** watch through `fs.watch` on macOS and Windows in `next watch` ([#346](https://github.com/nguyennhutien/csszyx/issues/346))
* **cli:** reconcile everything when `fs.watch` reports a change without a name ([#346](https://github.com/nguyennhutien/csszyx/issues/346))
* **adapters:** give `require()` the named exports `import` gets ([#356](https://github.com/nguyennhutien/csszyx/issues/356))
* **unplugin:** declare the namespace that `require` of the CommonJS entries returns ([#356](https://github.com/nguyennhutien/csszyx/issues/356))
* **csszyx:** stop the CDN runtime freezing the page on an unquoted value ([#356](https://github.com/nguyennhutien/csszyx/issues/356))
* **dynamic:** keep the special sz keys in `purifySz` ([#356](https://github.com/nguyennhutien/csszyx/issues/356))
* **dynamic:** keep the unsafe-value warning out of production browsers ([#356](https://github.com/nguyennhutien/csszyx/issues/356))
* **runtime:** place the `inline-table` and `table-*` display classes with `display` in `splitBox` ([#356](https://github.com/nguyennhutien/csszyx/issues/356))
* **core:** report removed boolean sugar whatever shape its value has ([#356](https://github.com/nguyennhutien/csszyx/issues/356))
* **cli:** resolve a relative `--cwd` before `check` resolves Tailwind ([#356](https://github.com/nguyennhutien/csszyx/issues/356))
* **migrate:** write the sz key `check` accepts for keyword classes ([#356](https://github.com/nguyennhutien/csszyx/issues/356))
* **migrate:** keep `ring-inset` in `className` so the ring width survives ([#356](https://github.com/nguyennhutien/csszyx/issues/356))
* **migrate:** read mask utilities onto their layers and a negative axis rotation onto its axis ([#356](https://github.com/nguyennhutien/csszyx/issues/356))
* **cli:** reap a removed source's classes when the watcher never reports it ([#368](https://github.com/nguyennhutien/csszyx/issues/368))
* **unplugin:** let esbuild wait for the plugin's setup ([#369](https://github.com/nguyennhutien/csszyx/issues/369))
* **csszyx:** keep a `__proto__` key in a parsed `sz` attribute ([#369](https://github.com/nguyennhutien/csszyx/issues/369))
* **core:** emit only the last value of a repeated key in a `.jsx` sz object ([#369](https://github.com/nguyennhutien/csszyx/issues/369))
* point each package's `require` lane at its CommonJS declarations ([#369](https://github.com/nguyennhutien/csszyx/issues/369))
* **csszyx:** read `sz="flex gap-2"` as a class list in the CDN runtime ([#369](https://github.com/nguyennhutien/csszyx/issues/369))
* **compiler:** report an unknown or replaced sz key once at runtime ([#369](https://github.com/nguyennhutien/csszyx/issues/369))
* **runtime:** place the special sz keys in `splitBoxSz` as `splitBox` places their classes ([#369](https://github.com/nguyennhutien/csszyx/issues/369))
* **unplugin:** print the engine's diagnostics under Turbopack ([#371](https://github.com/nguyennhutien/csszyx/issues/371))
* **core:** write classes Tailwind serves for negative scales, fractions and CSS-wide keywords ([#371](https://github.com/nguyennhutien/csszyx/issues/371))
* **migrate:** keep size fractions and the `-safe` align-content keywords ([#371](https://github.com/nguyennhutien/csszyx/issues/371))
* **unplugin:** skip gitignored stylesheets and markup when reading theme tokens and merge hooks ([#371](https://github.com/nguyennhutien/csszyx/issues/371))
* **core:** report a fast-path key on the line it is written ([#371](https://github.com/nguyennhutien/csszyx/issues/371))
* **core:** write the same class at runtime and at build, in a spelling every Tailwind v4 serves ([#372](https://github.com/nguyennhutien/csszyx/issues/372))
* **core:** defer a runtime value under a variant key and report it ([#372](https://github.com/nguyennhutien/csszyx/issues/372))
* **migrate:** ask the project's Tailwind before turning a class into sz ([#372](https://github.com/nguyennhutien/csszyx/issues/372))
* **unplugin:** place every dead class at its sz key, and name a sign the project does not serve ([#372](https://github.com/nguyennhutien/csszyx/issues/372))
* **unplugin:** read stylesheets the way the project's Tailwind reads them ([#372](https://github.com/nguyennhutien/csszyx/issues/372))
* **compiler:** drop the names and code left from the removed Babel and oxc lanes ([#373](https://github.com/nguyennhutien/csszyx/issues/373))
* **compiler:** name the native-unavailable error after the engine ([#373](https://github.com/nguyennhutien/csszyx/issues/373))
* **core:** take a colour object's opacity from `op`, and report a slash in `color` ([#373](https://github.com/nguyennhutien/csszyx/issues/373))
* **adapters:** lower Vue and Svelte sz through the engine ([#378](https://github.com/nguyennhutien/csszyx/issues/378))
* **compiler:** read a cross-module export with the local sz evaluator ([#378](https://github.com/nguyennhutien/csszyx/issues/378))
* **cli:** answer `csszyx explain` with the build's engine ([#378](https://github.com/nguyennhutien/csszyx/issues/378))
* **unplugin:** scan global-var usages with the engine's own parser ([#378](https://github.com/nguyennhutien/csszyx/issues/378))
* **core:** lower a template literal with no substitution as its string ([#378](https://github.com/nguyennhutien/csszyx/issues/378))
* **compiler:** drop the static-object reader and `oxc-parser` ([#378](https://github.com/nguyennhutien/csszyx/issues/378))
* **runtime:** drop the `@csszyx/core` dependency nothing imports ([#378](https://github.com/nguyennhutien/csszyx/issues/378))
* **cli:** list the types-only `@csszyx/types` as a dev dependency ([#378](https://github.com/nguyennhutien/csszyx/issues/378))
* **vue-adapter:** end the root template at its own `</template>` ([#378](https://github.com/nguyennhutien/csszyx/issues/378))
* **svelte-adapter:** read `sz` past `<script` in comments and values ([#378](https://github.com/nguyennhutien/csszyx/issues/378))
* **mcp-server:** install `@csszyx/runtime`, the peer unplugin requires ([#378](https://github.com/nguyennhutien/csszyx/issues/378))
* declare the optional peers that shipped types and plugins import ([#378](https://github.com/nguyennhutien/csszyx/issues/378))
* **adapters:** read Vue and Svelte templates with their own parsers ([#381](https://github.com/nguyennhutien/csszyx/issues/381))
* ship the license text in every published package ([#381](https://github.com/nguyennhutien/csszyx/issues/381))
* install only what each setup runs, and stop on mismatched csszyx packages ([#382](https://github.com/nguyennhutien/csszyx/issues/382))
* **compiler:** depend on csstype instead of inlining it into the declarations ([#382](https://github.com/nguyennhutien/csszyx/issues/382))
* **types:** declare the compiler its declarations import ([#382](https://github.com/nguyennhutien/csszyx/issues/382))
* **compiler:** refuse an engine from another release or another source ([#382](https://github.com/nguyennhutien/csszyx/issues/382))
* **compiler:** make the engine an optional peer ([#382](https://github.com/nguyennhutien/csszyx/issues/382))
* **unplugin:** stop the build on a runtime from another release ([#382](https://github.com/nguyennhutien/csszyx/issues/382))
* **runtime:** verify the mangle checksum without the browser engine build ([#382](https://github.com/nguyennhutien/csszyx/issues/382))
* **diagnostics:** describe only what messages do today on /e/ pages ([#385](https://github.com/nguyennhutien/csszyx/issues/385))
* **recovery:** write the `szRecover` mode as `data-sz-recover` ([#386](https://github.com/nguyennhutien/csszyx/issues/386))
* **diagnostics:** reword the engine diagnostics after a DX pass ([#387](https://github.com/nguyennhutien/csszyx/issues/387))
* **diagnostics:** skip `runtime-family-conflict` for a dropped key ([#387](https://github.com/nguyennhutien/csszyx/issues/387))
* **diagnostics:** drop the nudge beside `unresolvable-spread` ([#387](https://github.com/nguyennhutien/csszyx/issues/387))
* **diagnostics:** name a group value before its group as its group's ([#387](https://github.com/nguyennhutien/csszyx/issues/387))
* **engine:** report the `closed-enum-value` forms the runtime names ([#387](https://github.com/nguyennhutien/csszyx/issues/387))
* **diagnostics:** report each syntax error once, with its message ([#387](https://github.com/nguyennhutien/csszyx/issues/387))
* **diagnostics:** drop the nudge for an `sz` value the szr report names ([#387](https://github.com/nguyennhutien/csszyx/issues/387))
* **engine:** send a file with a bare `sz` to the parser path ([#387](https://github.com/nguyennhutien/csszyx/issues/387))
* **diagnostics:** hold every sentence to one casing rule ([#387](https://github.com/nguyennhutien/csszyx/issues/387))
* **next:** print each Turbopack warning once, from the project root ([#387](https://github.com/nguyennhutien/csszyx/issues/387))
* **config:** name a rule id whose level cannot be set ([#387](https://github.com/nguyennhutien/csszyx/issues/387))
* **diagnostics:** retire `other` now every lane keeps the engine code ([#387](https://github.com/nguyennhutien/csszyx/issues/387))
* **vscode:** report each sz key with the code and words of the build ([#387](https://github.com/nguyennhutien/csszyx/issues/387))
* **compiler:** count a lone low surrogate as three bytes in span columns ([#387](https://github.com/nguyennhutien/csszyx/issues/387))
* **cli:** write what `check --json` says about the run to stderr ([#387](https://github.com/nguyennhutien/csszyx/issues/387))
* **compiler:** match a Windows root in any separator or letter case ([#387](https://github.com/nguyennhutien/csszyx/issues/387))
* **engine:** report inside variants and on an important value ([#396](https://github.com/nguyennhutien/csszyx/issues/396))
* **engine:** report an ARIA state name used as a property key ([#396](https://github.com/nguyennhutien/csszyx/issues/396))
* **cli:** make init's framework lines paste and stop silent checks ([#396](https://github.com/nguyennhutien/csszyx/issues/396))
* **cli:** name the missing Vite plugin and word generate-types failures ([#396](https://github.com/nguyennhutien/csszyx/issues/396))
* **cli:** print PostCSS setup for a framework init does not detect ([#396](https://github.com/nguyennhutien/csszyx/issues/396))
* **diagnostics:** type every code's args and close the council's gaps ([#396](https://github.com/nguyennhutien/csszyx/issues/396))
* **csszyx:** stop reporting the brace the attribute parser adds ([#396](https://github.com/nguyennhutien/csszyx/issues/396))
* **cli:** stop acting on watch events once `next watch` closes ([#399](https://github.com/nguyennhutien/csszyx/issues/399))
* **unplugin:** keep csszyx's own files out of Tailwind's scan ([#400](https://github.com/nguyennhutien/csszyx/issues/400))
* **core:** write every 0.18 value one way on the runtime and the engine ([#401](https://github.com/nguyennhutien/csszyx/issues/401))
* **compiler:** read a key or value named like an `Object.prototype` member as a word ([#401](https://github.com/nguyennhutien/csszyx/issues/401))
* **core:** read a colour object's `op` as the percent it is ([#401](https://github.com/nguyennhutien/csszyx/issues/401))
* **core:** write a value with a space in it as one class ([#401](https://github.com/nguyennhutien/csszyx/issues/401))
* **core:** report a value wrapped in the brackets csszyx writes ([#401](https://github.com/nguyennhutien/csszyx/issues/401))
* **core:** write one spelling per key on the runtime and the engine ([#401](https://github.com/nguyennhutien/csszyx/issues/401))
* **unplugin:** report a CSS-wide keyword no property takes ([#401](https://github.com/nguyennhutien/csszyx/issues/401))
* **next:** keep `next watch` running when the loader holds the lock at startup ([#401](https://github.com/nguyennhutien/csszyx/issues/401))
* **core:** migrate a class that is exactly a prefix to that prefix's key ([#401](https://github.com/nguyennhutien/csszyx/issues/401))
* **core:** read every colour key as one, and an opacity only on one ([#401](https://github.com/nguyennhutien/csszyx/issues/401))
* **core:** collect a spread's classes under a project's own variant ([#401](https://github.com/nguyennhutien/csszyx/issues/401))
* **mcp-server:** judge keys by the engine, and name the compiler that answers ([#401](https://github.com/nguyennhutien/csszyx/issues/401))
* **core:** lower a spread's classes under their variant keys ([#401](https://github.com/nguyennhutien/csszyx/issues/401))
* read a name an author wrote as a word in every runtime lookup ([#401](https://github.com/nguyennhutien/csszyx/issues/401))
* **core:** write a mask stop's opacity as a colour object's ([#401](https://github.com/nguyennhutien/csszyx/issues/401))
* **core:** spell breakpoints and container queries as Tailwind serves them ([#401](https://github.com/nguyennhutien/csszyx/issues/401))
* **core:** give a gradient stop's runtime position its stop's prefix ([#401](https://github.com/nguyennhutien/csszyx/issues/401))
* **core:** report an `op` between 0 and 1 with the percent to write ([#401](https://github.com/nguyennhutien/csszyx/issues/401))
* **core:** name the class a closed-enum value emits ([#401](https://github.com/nguyennhutien/csszyx/issues/401))
* **cli:** take `classNameToSzObject`'s map in an options object ([#401](https://github.com/nguyennhutien/csszyx/issues/401))
* **mcp-server:** require the SDK and zod releases with the advisories fixed ([#401](https://github.com/nguyennhutien/csszyx/issues/401))
* **mcp-server:** read a key named like an `Object.prototype` member as a key ([#401](https://github.com/nguyennhutien/csszyx/issues/401))
* **core:** spell a named container query as the key Tailwind spells ([#401](https://github.com/nguyennhutien/csszyx/issues/401))
* **core:** report a variable written in parentheses, and read every theme namespace ([#404](https://github.com/nguyennhutien/csszyx/issues/404))
* **core:** name a bracketed closed-enum value once, as the runtime does ([#404](https://github.com/nguyennhutien/csszyx/issues/404))
* **core:** write a variable `animationDelay` as `var()` ([#404](https://github.com/nguyennhutien/csszyx/issues/404))
* **unplugin:** read every Tailwind theme namespace, with the class name it serves ([#404](https://github.com/nguyennhutien/csszyx/issues/404))
* **mcp-server:** count every theme category and show a colour's whole class ([#404](https://github.com/nguyennhutien/csszyx/issues/404))
* **core:** report a variable written in parentheses ([#404](https://github.com/nguyennhutien/csszyx/issues/404))
* **ts-plugin:** suggest every theme category the declaration writes ([#405](https://github.com/nguyennhutien/csszyx/issues/405))
* settle the shape of every public call and entry ([#406](https://github.com/nguyennhutien/csszyx/issues/406))
* **compiler:** take `serializeManifest` options in one object ([#406](https://github.com/nguyennhutien/csszyx/issues/406))
* **cli:** take the `migrateSource` path under `filename` ([#406](https://github.com/nguyennhutien/csszyx/issues/406))
* **unplugin:** write the global variable map's format beside its aliases ([#406](https://github.com/nguyennhutien/csszyx/issues/406))
* **compiler:** take every single-file engine call's options in one object ([#406](https://github.com/nguyennhutien/csszyx/issues/406))
* **compiler:** freeze the tables the entries export ([#406](https://github.com/nguyennhutien/csszyx/issues/406))
* **types:** freeze the default configs ([#406](https://github.com/nguyennhutien/csszyx/issues/406))
* catch a changed ignore matcher, read Rolldown's new markers, quiet Turbopack warnings ([#411](https://github.com/nguyennhutien/csszyx/issues/411))
* **tailwind-oracle:** report an `ignore` matcher that changed shape, not only one that is gone ([#411](https://github.com/nguyennhutien/csszyx/issues/411))
* keep the loader's dynamic loads out of a Next Turbopack build's warnings ([#411](https://github.com/nguyennhutien/csszyx/issues/411))
* **compiler:** run `transformSource` on the artifact `parser` or `CSSZYX_PARSER` names ([#416](https://github.com/nguyennhutien/csszyx/issues/416))
* read the project's Tailwind prefix and answers in `migrate`, `classNameToSzObject` and MCP ([#417](https://github.com/nguyennhutien/csszyx/issues/417))
* let the project's Tailwind answer `classNameToSzObject` and MCP `reverse`, as for `migrate` ([#417](https://github.com/nguyennhutien/csszyx/issues/417))
* read the project's Tailwind prefix off each class in `migrate` and MCP `reverse` ([#417](https://github.com/nguyennhutien/csszyx/issues/417))
* **mcp-server:** compile `compile_preview` under the prefix the project sets ([#417](https://github.com/nguyennhutien/csszyx/issues/417))
* **mcp-server:** read `csszyx_migrate` snippets with the project's prefix and answers ([#417](https://github.com/nguyennhutien/csszyx/issues/417))
* **mcp-server:** fail `csszyx_validate` when the engine cannot run ([#418](https://github.com/nguyennhutien/csszyx/issues/418))
* **cli:** read the project's prefix again when an imported stylesheet or config module changes ([#419](https://github.com/nguyennhutien/csszyx/issues/419))
* **unplugin:** register the Tailwind prefix in a module that calls `szr` itself ([#420](https://github.com/nguyennhutien/csszyx/issues/420))
* **unplugin:** keep a class a React `<style>` element selects on ([#420](https://github.com/nguyennhutien/csszyx/issues/420))
* **unplugin:** read a file of string literals in time linear in its length ([#424](https://github.com/nguyennhutien/csszyx/issues/424))
* **core:** spell a camelCase breakpoint after `min` and `max` as its variant ([#425](https://github.com/nguyennhutien/csszyx/issues/425))
* **unplugin:** load the Vue and Svelte adapters only for their own files ([#427](https://github.com/nguyennhutien/csszyx/issues/427))
* **cli:** fail `csszyx check` when the engine cannot run ([#428](https://github.com/nguyennhutien/csszyx/issues/428))
* **unplugin:** take `minimatch` 11, out of the globparts advisory ([#430](https://github.com/nguyennhutien/csszyx/issues/430))

### Performance

* **unplugin:** bound concurrent style root inspection ([#324](https://github.com/nguyennhutien/csszyx/issues/324))
* **compiler:** drop dev-only warnings from production app bundles ([#356](https://github.com/nguyennhutien/csszyx/issues/356))
* **unplugin:** stop loading fast-glob when the plugin is imported ([#369](https://github.com/nguyennhutien/csszyx/issues/369))
* **compiler:** skip the environment reads when a key cannot warn ([#369](https://github.com/nguyennhutien/csszyx/issues/369))
* **core:** strip symbols from the native engine ([#382](https://github.com/nguyennhutien/csszyx/issues/382))
* **core:** ship one WebAssembly build for Node ([#382](https://github.com/nguyennhutien/csszyx/issues/382))
* **unplugin:** ship ES modules only from unplugin and compiler ([#382](https://github.com/nguyennhutien/csszyx/issues/382))
* **compiler:** bound and remember the unknown-key suggestion ([#387](https://github.com/nguyennhutien/csszyx/issues/387))
* **compiler:** locate spans from a mark every 64 bytes, not the line ([#387](https://github.com/nguyennhutien/csszyx/issues/387))
* **compiler:** search sz key typos by length with a bit-parallel distance ([#387](https://github.com/nguyennhutien/csszyx/issues/387))
* **compiler:** split diagnostic templates into segments once per entry ([#387](https://github.com/nguyennhutien/csszyx/issues/387))
* **compiler:** add transforms that leave diagnostics for the caller ([#387](https://github.com/nguyennhutien/csszyx/issues/387))
* **unplugin:** render only the diagnostics a build lane prints ([#387](https://github.com/nguyennhutien/csszyx/issues/387))
* **compiler:** load the renderer's tables without the lowering ([#387](https://github.com/nguyennhutien/csszyx/issues/387))
* **compiler:** place the key tables' chunk after the capability rows ([#387](https://github.com/nguyennhutien/csszyx/issues/387))
* **compiler:** put the category map ahead of the key tables' chunk ([#387](https://github.com/nguyennhutien/csszyx/issues/387))
* **core:** win back the transform speed 0.18 lost ([#398](https://github.com/nguyennhutien/csszyx/issues/398))
* **core:** record each merge group once and decode a batch's table once ([#398](https://github.com/nguyennhutien/csszyx/issues/398))
* **unplugin:** resolve class positions only for dead classes ([#398](https://github.com/nguyennhutien/csszyx/issues/398))
* **unplugin:** load the reporter only when the Next config throws ([#398](https://github.com/nguyennhutien/csszyx/issues/398))
* **core:** trim per-object allocations on the lowering path ([#398](https://github.com/nguyennhutien/csszyx/issues/398))
* **core:** pass a file's spans as length-prefixed text ([#398](https://github.com/nguyennhutien/csszyx/issues/398))
* place source positions without rescanning the file ([#399](https://github.com/nguyennhutien/csszyx/issues/399))
* **core:** place recovery tokens through one line index per file ([#399](https://github.com/nguyennhutien/csszyx/issues/399))
* **compiler:** read only the lines that hold non-ASCII text when placing ([#399](https://github.com/nguyennhutien/csszyx/issues/399))
* **unplugin:** read the prescan's source hooks in one Tailwind scan ([#400](https://github.com/nguyennhutien/csszyx/issues/400))
* **unplugin:** answer each merge check once per class and per pair ([#400](https://github.com/nguyennhutien/csszyx/issues/400))
* **unplugin:** read a file's authored classes once per text ([#400](https://github.com/nguyennhutien/csszyx/issues/400))
* **unplugin:** place a file's classes only when the report names one ([#400](https://github.com/nguyennhutien/csszyx/issues/400))
* **unplugin:** write transform cache entries flat in the cache root ([#400](https://github.com/nguyennhutien/csszyx/issues/400))
* **compiler:** lower a nested sz object without reworking its children ([#401](https://github.com/nguyennhutien/csszyx/issues/401))
* **unplugin:** do each per-file step of a build once ([#421](https://github.com/nguyennhutien/csszyx/issues/421))
* **unplugin:** ask only the signature pairs that can cover in a merge table ([#421](https://github.com/nguyennhutien/csszyx/issues/421))
* **unplugin:** read authored class names by character code ([#421](https://github.com/nguyennhutien/csszyx/issues/421))
* **unplugin:** read the jest lane's prefix once per test file ([#421](https://github.com/nguyennhutien/csszyx/issues/421))
* **unplugin:** encode and checksum mangled classes on the build's engine ([#421](https://github.com/nguyennhutien/csszyx/issues/421))
* **unplugin:** read the prescan's module links in one engine call a question ([#421](https://github.com/nguyennhutien/csszyx/issues/421))
* **unplugin:** digest each source text once a build ([#421](https://github.com/nguyennhutien/csszyx/issues/421))

## [0.17.2](https://github.com/nguyennhutien/csszyx/compare/v0.17.1...v0.17.2) (2026-09-14)

### Features

* let `csszyx check` gate CI by kind, and suggest misspelled keys ([#318](https://github.com/nguyennhutien/csszyx/issues/318))
* **cli:** accept a directory argument in `check` ([#318](https://github.com/nguyennhutien/csszyx/issues/318))
* **cli:** name the kind of each `check` finding and filter by it ([#318](https://github.com/nguyennhutien/csszyx/issues/318))
* suggest the key an unknown `sz` key most likely misspells ([#318](https://github.com/nguyennhutien/csszyx/issues/318))

### Bug Fixes

* **cli:** say `scan-collisions` lists where a selector is declared ([#318](https://github.com/nguyennhutien/csszyx/issues/318))
* **types:** spell safe alignment values the way Tailwind serves them ([#318](https://github.com/nguyennhutien/csszyx/issues/318))

## [0.17.1](https://github.com/nguyennhutien/csszyx/compare/v0.17.0...v0.17.1) (2026-09-13)

### Features

* **cli:** report a class the toolkit reads with false confidence ([#296](https://github.com/nguyennhutien/csszyx/issues/296))
* **runtime:** say how the classifier reached its answer ([#296](https://github.com/nguyennhutien/csszyx/issues/296))
* **unplugin:** place a class the project's Tailwind does not serve by the fallback ([#312](https://github.com/nguyennhutien/csszyx/issues/312))
* **runtime:** place a class the project's Tailwind does not serve by the fallback ([#312](https://github.com/nguyennhutien/csszyx/issues/312))
* **unplugin:** work out which authored classes the design system serves nothing for ([#312](https://github.com/nguyennhutien/csszyx/issues/312))
* **unplugin:** compile the project's design systems to answer what it serves ([#312](https://github.com/nguyennhutien/csszyx/issues/312))
* **unplugin:** hand the runtime the classes this project's Tailwind does not serve ([#312](https://github.com/nguyennhutien/csszyx/issues/312))
* **unplugin:** carry the unserved-class list on the webpack lane too ([#312](https://github.com/nguyennhutien/csszyx/issues/312))
* read the project's Tailwind once, and stop the merge deleting live classes ([#314](https://github.com/nguyennhutien/csszyx/issues/314))
* **tailwind-oracle:** report what the project's Tailwind import settled ([#314](https://github.com/nguyennhutien/csszyx/issues/314))
* **unplugin:** say so when the project's Tailwind renames every utility ([#314](https://github.com/nguyennhutien/csszyx/issues/314))

### Bug Fixes

* **compiler:** keep string-valued effect keys inside their variant and namespace ([#309](https://github.com/nguyennhutien/csszyx/issues/309))
* **compiler:** keep the variant prefix on string-valued effect keys ([#309](https://github.com/nguyennhutien/csszyx/issues/309))
* **compiler:** drop the maxW container special case ([#309](https://github.com/nguyennhutien/csszyx/issues/309))
* **unplugin:** fill the unserved-class module in a dev server too ([#312](https://github.com/nguyennhutien/csszyx/issues/312))
* **core:** keep transforming a file when one `sz` lowers to nothing ([#313](https://github.com/nguyennhutien/csszyx/issues/313))
* **core:** compose an element's several `sz` attributes as one array ([#314](https://github.com/nguyennhutien/csszyx/issues/314))
* **runtime:** stop a ring offset from deleting the ring's colour ([#314](https://github.com/nguyennhutien/csszyx/issues/314))
* **runtime:** keep the five keyword families that share a prefix apart ([#314](https://github.com/nguyennhutien/csszyx/issues/314))
* **runtime:** let a later gap and scroll offset cover what they write over ([#314](https://github.com/nguyennhutien/csszyx/issues/314))
* **dynamic:** ask the class toolkit what a value means before writing CSS ([#314](https://github.com/nguyennhutien/csszyx/issues/314))
* **unplugin:** keep `next watch` running while the Turbopack loader holds the lock ([#315](https://github.com/nguyennhutien/csszyx/issues/315))
* **unplugin:** see `next watch` through a Turbopack loader holding the lock ([#315](https://github.com/nguyennhutien/csszyx/issues/315))
* **compiler:** name the defects in objects a conditional or folded sz resolves ([#316](https://github.com/nguyennhutien/csszyx/issues/316))

### Performance

* **runtime:** take the depth limits from their own compiler entry ([#314](https://github.com/nguyennhutien/csszyx/issues/314))
* **runtime:** build the box coverage lazily and classify by switch ([#314](https://github.com/nguyennhutien/csszyx/issues/314))
* **runtime:** stop a barrel import from shipping the box-role tables ([#315](https://github.com/nguyennhutien/csszyx/issues/315))

## [0.17.0](https://github.com/nguyennhutien/csszyx/compare/v0.16.0...v0.17.0) (2026-09-06)

### ⚠ BREAKING CHANGES

* **runtime:** `splitBox` / `splitBoxSz` / `classify` route by CSS role. Now `outer`: `overflow-hidden`/`overflow-clip` (also `-x`/`-y`), `cursor-*`, `select-*`, `pointer-events-*`, `will-change-*`, `scroll-m*`, `snap-start`/`snap-end`/`snap-center`/`snap-align-none`, `snap-normal`/`snap-always`, `align-*`, `inset-ring*`, `inset-shadow*`. Now `inner`: `divide-*`, `perspective*`, `transform-3d`/`transform-flat`. `transition*`, `duration-*`, `ease-*` and `delay-*` land on both nodes, so `outer` + `inner` can repeat those tokens. `overflow-auto`/`overflow-scroll`/`overflow-visible` stay `inner`. A one-line `{ inner: [...] }` / `{ outer: [...] }` override restores any previous placement. The documented `ScrollArea` recipe was replaced: the old one pinned overflow outer with `{ outer: ['overflow'] }` and derived the scroller with `has`, and it produced a frame that did not scroll. ([#286](https://github.com/nguyennhutien/csszyx/issues/286))
* **runtime:** `splitBox` / `splitBoxSz` / `classify` now report flex and grid item utilities (`grow`, `shrink`, `basis`, `flex-1`, `order-*`, `self-*`, `justify-self-*`, `place-self-*`, `col-*`, `row-*`) as `outer`; they were `inner`. A component whose frame is itself the flex container laying out its one content node keeps the old placement with `{ inner: ['grow', 'self', 'order'] }`. ([#286](https://github.com/nguyennhutien/csszyx/issues/286))
* **unplugin:** ship the census only when it decodes something ([#288](https://github.com/nguyennhutien/csszyx/issues/288))
* `production.injectChecksum` is removed from `CsszyxConfig`. It was never read: the hydration checksum and the inert census ship on every production build and no value of it changed either. Delete the option; a build that still sets it warns once. `csszyx init` no longer scaffolds a `production` block. The internal `InjectionMode` type and `injectMangleMapAttribute` are removed from `@csszyx/unplugin`, which exported neither. ([#288](https://github.com/nguyennhutien/csszyx/issues/288))
* **unplugin:** the `__CSSZYX_MANGLE_MAP__` census is no longer written into the HTML of a build with `production.mangle` off, where it only ever carried `{}`. A build that mangles is unchanged unless it sets the new `production.hydrationCensus: false`. `loadMangleMapFromDOM` returns `null` and `verifyMangleMapIntegrity` returns `true` — nothing to read rather than a failed read — on a document with no census. ([#288](https://github.com/nguyennhutien/csszyx/issues/288))
* **runtime:** every `peer-*` and `not-peer-*` utility now routes `outer`, whatever side its base belongs to — `peer-hover:p-4`, `peer-checked:block` and `peer-focus:text-*` were `inner` and are `outer`. A peer rule reaches its target through the general sibling combinator, and `splitBox` renders the content node as a child of the frame, so a peer rule placed there could never match; `not-peer-*` there was permanently on, because the negation of a match that cannot happen is always true. `splitBox('peer-checked:block hidden')` returned `{ outer: '', inner: 'peer-checked:block hidden' }` and now returns `{ outer: 'peer-checked:block', inner: 'hidden' }`. `group-*`, `has-*` and `in-*` are unchanged — their rules reach descendants. To put the effect on the content node, write the child variant on the frame: `peer-hover:[&>*]:p-4`. An explicit `{ inner: [...] }` override still wins. ([#295](https://github.com/nguyennhutien/csszyx/issues/295))
* **runtime:** `classify` now recognises three families it used to return `undefined` for, so `has` / `pick` / `omit` / `splitBox` return different strings for the same input: `placeholder-<color>` (category `placeholder`, `inner`), `start-*` and `end-*` — the pre-v4.2 spelling of `inset-s-*` / `inset-e-*` — (category `position`, `outer`), and the `group` / `peer` markers including named forms such as `group/item` (category `scope`, `outer`). `pick('top-2 end-2', 'position')` returned `'top-2'` and now returns `'top-2 end-2'`; `splitBox('group p-4', { fallback: 'inner' })` returned `{ outer: '', inner: 'group p-4' }` and now returns `{ outer: 'group', inner: 'p-4' }`, because a marker must stay on the node its dependents resolve against. `scope` is a new category name. A one-line `{ inner: [...] }` / `{ outer: [...] }` override restores any previous placement. ([#289](https://github.com/nguyennhutien/csszyx/issues/289))

### Features

* print what the build already knew, and compile sz where tests run ([#284](https://github.com/nguyennhutien/csszyx/issues/284))
* **unplugin:** give a test runner the classes the browser gets ([#284](https://github.com/nguyennhutien/csszyx/issues/284))
* **runtime:** route splitBox by CSS role ([#286](https://github.com/nguyennhutien/csszyx/issues/286))
* **runtime:** warn when a split cannot do what the className meant ([#286](https://github.com/nguyennhutien/csszyx/issues/286))
* **unplugin:** ship the census only when it decodes something ([#288](https://github.com/nguyennhutien/csszyx/issues/288))
* **unplugin:** write the census only for a build that renames something ([#288](https://github.com/nguyennhutien/csszyx/issues/288))
* **runtime:** publish the className toolkit as its own entry ([#291](https://github.com/nguyennhutien/csszyx/issues/291))
* **runtime:** say which property a class sets, not just its category ([#293](https://github.com/nguyennhutien/csszyx/issues/293))

### Bug Fixes

* **compiler:** refuse a value the four bare-utility keys cannot spell ([#284](https://github.com/nguyennhutien/csszyx/issues/284))
* **cli:** keep `scan-collisions` out of directories a tool writes ([#284](https://github.com/nguyennhutien/csszyx/issues/284))
* **unplugin:** print a dead key or value in a production build ([#284](https://github.com/nguyennhutien/csszyx/issues/284))
* report the version each package was actually published as ([#284](https://github.com/nguyennhutien/csszyx/issues/284))
* **unplugin:** stop the hazard report recommending work it already covers ([#284](https://github.com/nguyennhutien/csszyx/issues/284))
* **compiler:** keep emitting the class a closed enum refuses, and name it ([#284](https://github.com/nguyennhutien/csszyx/issues/284))
* **unplugin:** hold the mangleVars hoist note back from production logs ([#284](https://github.com/nguyennhutien/csszyx/issues/284))
* **unplugin:** finish the jest lane's output the way the plugin does ([#284](https://github.com/nguyennhutien/csszyx/issues/284))
* **unplugin:** choose between cache entries by a timestamp that is one ([#284](https://github.com/nguyennhutien/csszyx/issues/284))
* **runtime:** route flex and grid item properties to the outer box ([#286](https://github.com/nguyennhutien/csszyx/issues/286))
* **cli:** make audit report what the build left, and give the CLI a reference page ([#287](https://github.com/nguyennhutien/csszyx/issues/287))
* **cli:** stop `csszyx audit` inventing a mangle saving ([#287](https://github.com/nguyennhutien/csszyx/issues/287))
* **cli:** drop audit's dead flags and its false build instruction ([#287](https://github.com/nguyennhutien/csszyx/issues/287))
* **cli:** drop audit's mangle-statistics section, which never had data ([#287](https://github.com/nguyennhutien/csszyx/issues/287))
* **unplugin:** count advisory notes, not advisory sz fallbacks ([#288](https://github.com/nguyennhutien/csszyx/issues/288))
* **unplugin:** stop attesting a census the page never carried ([#288](https://github.com/nguyennhutien/csszyx/issues/288))
* drop two carriers nothing read, and a switch that switched nothing ([#288](https://github.com/nguyennhutien/csszyx/issues/288))
* **runtime:** compare the bundle to the document, not the document to itself ([#288](https://github.com/nguyennhutien/csszyx/issues/288))
* **unplugin:** keep the census for a build that renamed only variables ([#288](https://github.com/nguyennhutien/csszyx/issues/288))
* **runtime:** classify the Tailwind utilities csszyx never emits ([#289](https://github.com/nguyennhutien/csszyx/issues/289))
* **runtime:** let the scope-marker table carry its own entry ([#289](https://github.com/nguyennhutien/csszyx/issues/289))
* **runtime:** say when a class was placed by the fallback, and let it be moved ([#292](https://github.com/nguyennhutien/csszyx/issues/292))
* **runtime:** stop reporting a placement the author already made ([#292](https://github.com/nguyennhutien/csszyx/issues/292))
* **runtime:** say when a placement names a variant, and let sz pin one ([#292](https://github.com/nguyennhutien/csszyx/issues/292))
* **runtime:** cap the development-warning cache, and say when it fills ([#292](https://github.com/nguyennhutien/csszyx/issues/292))
* **runtime:** reject a property half csszyx does not tell apart ([#293](https://github.com/nguyennhutien/csszyx/issues/293))
* **runtime:** keep a peer consumer on the node its rule can reach ([#295](https://github.com/nguyennhutien/csszyx/issues/295))
* **runtime:** guard the selector diagnostics, and name the sz form to pass ([#295](https://github.com/nguyennhutien/csszyx/issues/295))

### Performance

* **runtime:** let the partition memo admit a className after its cap ([#295](https://github.com/nguyennhutien/csszyx/issues/295))

## [0.16.0](https://github.com/nguyennhutien/csszyx/compare/v0.15.3...v0.16.0) (2026-09-04)

### ⚠ BREAKING CHANGES

* make Tailwind v3 an optional peer and drop the lite `SzInput` alias ([#280](https://github.com/nguyennhutien/csszyx/issues/280))
* **cli:** `@csszyx/cli` no longer installs `tailwindcss`. A project that runs `csszyx generate-types` must add `tailwindcss@3` itself (`npm install -D tailwindcss@3`); the command explains this when it is missing. Every other command runs without Tailwind. ([#280](https://github.com/nguyennhutien/csszyx/issues/280))
* **runtime:** `SzInput` is no longer exported from `csszyx/lite` or `@csszyx/runtime/lite`. Import `SzStringInput` instead; it is the same type. The `SzInput` exported from `csszyx` and `@csszyx/runtime` is unchanged. ([#280](https://github.com/nguyennhutien/csszyx/issues/280))

### Features

* make Tailwind v3 an optional peer and drop the lite `SzInput` alias ([#280](https://github.com/nguyennhutien/csszyx/issues/280))
* **cli:** make Tailwind v3 an optional peer instead of a dependency ([#280](https://github.com/nguyennhutien/csszyx/issues/280))
* **runtime:** drop the deprecated `SzInput` alias from the lite entry ([#280](https://github.com/nguyennhutien/csszyx/issues/280))

### Bug Fixes

* **compiler:** lower a custom property written as an `sz` key ([#280](https://github.com/nguyennhutien/csszyx/issues/280))
* **unplugin:** keep each mangle hazard's remedy with its own finding ([#280](https://github.com/nguyennhutien/csszyx/issues/280))
* **unplugin:** read a `manglePreserve` entry under the class variants ([#280](https://github.com/nguyennhutien/csszyx/issues/280))
* **unplugin:** list advisory sz fallbacks in a dev server ([#280](https://github.com/nguyennhutien/csszyx/issues/280))
* **compiler:** match the TypeScript rules for booleans, case and brackets in a declaration ([#280](https://github.com/nguyennhutien/csszyx/issues/280))
* **core:** lower a runtime custom-property value as a bracketed declaration ([#280](https://github.com/nguyennhutien/csszyx/issues/280))
* **unplugin:** give a newly-matched selector hazard its remedy ([#280](https://github.com/nguyennhutien/csszyx/issues/280))
* **cli:** find the Tailwind the project asked about ([#280](https://github.com/nguyennhutien/csszyx/issues/280))

### Performance

* **unplugin:** split a class into its candidate names once, not once per entry ([#280](https://github.com/nguyennhutien/csszyx/issues/280))
* **unplugin:** stream unmatched preserve checks ([#280](https://github.com/nguyennhutien/csszyx/issues/280))

## [0.15.3](https://github.com/nguyennhutien/csszyx/compare/v0.15.2...v0.15.3) (2026-09-03)

### Features

* **unplugin:** keep named classes out of mangling and warn on attribute selectors ([#274](https://github.com/nguyennhutien/csszyx/issues/274))

### Bug Fixes

* **unplugin:** keep named classes out of mangling and give Vite 5 its HMR hook back ([#274](https://github.com/nguyennhutien/csszyx/issues/274))
* **unplugin:** keep the legacy HMR hook so Vite 5 dev servers learn new sz classes ([#274](https://github.com/nguyennhutien/csszyx/issues/274))
* **compiler:** drop a per-side border style on the TypeScript lane too ([#276](https://github.com/nguyennhutien/csszyx/issues/276))

## [0.15.2](https://github.com/nguyennhutien/csszyx/compare/v0.15.1...v0.15.2) (2026-09-03)

### Features

* **runtime:** export the token scanner the class toolkit classifies with ([#263](https://github.com/nguyennhutien/csszyx/issues/263))

### Bug Fixes

* keep the class toolkit truthful on a mangled build ([#263](https://github.com/nguyennhutien/csszyx/issues/263))
* **runtime:** decode mangled tokens before the class toolkit classifies them ([#263](https://github.com/nguyennhutien/csszyx/issues/263))
* **runtime:** let a later size-* replace an earlier width or height ([#263](https://github.com/nguyennhutien/csszyx/issues/263))
* **runtime:** refuse a selector the class toolkit cannot act on ([#263](https://github.com/nguyennhutien/csszyx/issues/263))
* **unplugin:** mangle the first key of a class-keyed object literal ([#263](https://github.com/nguyennhutien/csszyx/issues/263))
* **runtime:** keep every selector the toolkit ever matched, in both families ([#263](https://github.com/nguyennhutien/csszyx/issues/263))
* **unplugin:** claim a braced string only where it is an object key ([#263](https://github.com/nguyennhutien/csszyx/issues/263))

## [0.15.1](https://github.com/nguyennhutien/csszyx/compare/v0.15.0...v0.15.1) (2026-09-01)

### Bug Fixes

* stop one failure costing more than the thing that failed ([#260](https://github.com/nguyennhutien/csszyx/issues/260))
* **unplugin:** keep a component out of the Tailwind entry list ([#260](https://github.com/nguyennhutien/csszyx/issues/260))
* **unplugin:** replace the safelist file instead of writing through it ([#260](https://github.com/nguyennhutien/csszyx/issues/260))
* **unplugin:** say when the generated safelist could not be written ([#260](https://github.com/nguyennhutien/csszyx/issues/260))
* **cli:** charge a refused HTML file to itself, not to the whole run ([#260](https://github.com/nguyennhutien/csszyx/issues/260))
* **core,compiler:** give the too-old binding advice that can work ([#260](https://github.com/nguyennhutien/csszyx/issues/260))

## [0.15.0](https://github.com/nguyennhutien/csszyx/compare/v0.14.5...v0.15.0) (2026-08-31)

### ⚠ BREAKING CHANGES

* `production.mangleMapDelivery` is removed. There is one delivery — a registration module inside the JS bundle — on Vite, Rollup and webpack alike, so no build emits an executable inline `<script>` for the mangle map and a strict `script-src 'self'` policy needs no exception. A config still setting the option is warned once and the value ignored; delete the line, and drop any import of the `MangleMapDelivery` type from `@csszyx/types/config`, which is gone with it. `window.__csszyx` is no longer installed by default — set `production.mangleDebugGlobal: true` to get it, or read `getMangleRegistry()` from `@csszyx/runtime`. A build with mangling off (the default) installs nothing on `window`. ([#250](https://github.com/nguyennhutien/csszyx/issues/250))
* **core:** the mangle checksum is computed over a different canonical form, so every checksum value changes. A page keeps its build's checksum embedded in it and the runtime that verifies it ships alongside, so an upgrade needs no action; a checksum recorded outside a build — a fixture, a snapshot, a monitoring baseline — has to be re-taken. ([#250](https://github.com/nguyennhutien/csszyx/issues/250))
* **cli:** `csszyx migrate` requires the `@csszyx/core-<platform>` package and no longer falls back to a TypeScript implementation, so it fails on a platform with no prebuilt binary or after an install that skipped optional packages. `CSSZYX_MIGRATE_ENGINE` is gone: there is one engine to select. `migrateSource` and `classNameToSzObject` keep their names and shapes but throw when that package is absent. ([#255](https://github.com/nguyennhutien/csszyx/issues/255))
* **unplugin:** the safelist is written to `.csszyx/csszyx-classes.txt` instead of `csszyx-classes.html`. Remove any hand-written `@source "…/csszyx-classes.html"`: the bundler plugins inject the directive, and a Next.js project gets it from `@csszyx/unplugin/postcss` listed before `@tailwindcss/postcss` in `postcss.config`, with `@csszyx/unplugin` as a direct dependency. A build whose stylesheet still names the old file fails with this guidance. Ignore, lint-ignore and clean entries for `csszyx-classes.html` can go; `.csszyx/` covers the new file. A project that passes its own `--output-file` or `safelistOutputFile` keeps it, and lists that file in the PostCSS plugin's `safelistFiles`. ([#258](https://github.com/nguyennhutien/csszyx/issues/258))

### Features

* deliver the mangle map inside the bundle instead of an inline script ([#250](https://github.com/nguyennhutien/csszyx/issues/250))
* register the runtime mangle map from the bundle, not an inline script ([#250](https://github.com/nguyennhutien/csszyx/issues/250))
* drop the inline mangle installer from every lane and remove the delivery option ([#250](https://github.com/nguyennhutien/csszyx/issues/250))
* **cli:** run migrate on the engine only, and delete the TypeScript one ([#255](https://github.com/nguyennhutien/csszyx/issues/255))
* **core:** answer the class-level migrate question from the engine ([#255](https://github.com/nguyennhutien/csszyx/issues/255))
* **unplugin:** move the safelist to .csszyx/csszyx-classes.txt ([#258](https://github.com/nguyennhutien/csszyx/issues/258))
* **unplugin:** add a PostCSS plugin that points Tailwind at the safelist ([#258](https://github.com/nguyennhutien/csszyx/issues/258))
* **cli:** wire the csszyx PostCSS plugin into Next.js projects ([#258](https://github.com/nguyennhutien/csszyx/issues/258))

### Bug Fixes

* **unplugin:** register the mangle map from the webpack build, not from imports ([#250](https://github.com/nguyennhutien/csszyx/issues/250))
* **runtime:** decode an element's classes from its class attribute ([#250](https://github.com/nguyennhutien/csszyx/issues/250))
* **runtime:** read the checksum attribute the build actually writes ([#250](https://github.com/nguyennhutien/csszyx/issues/250))
* **runtime:** derive the checksum the way the Rust core derives it ([#250](https://github.com/nguyennhutien/csszyx/issues/250))
* **core:** make the mangle checksum tell two different maps apart ([#250](https://github.com/nguyennhutien/csszyx/issues/250))
* **runtime:** order names by the bytes that get hashed ([#250](https://github.com/nguyennhutien/csszyx/issues/250))
* **unplugin:** let the Turbopack loader yield to a running watcher ([#253](https://github.com/nguyennhutien/csszyx/issues/253))
* **core:** tell a migrate user what this install actually needs ([#255](https://github.com/nguyennhutien/csszyx/issues/255))
* **core:** let the loader answer for what the caller needed ([#255](https://github.com/nguyennhutien/csszyx/issues/255))
* **core:** say what a migrate user can do, in the layer that knows ([#255](https://github.com/nguyennhutien/csszyx/issues/255))
* **cli:** keep a migrate run answering when it cannot do the job ([#255](https://github.com/nguyennhutien/csszyx/issues/255))
* **core:** say what the native engine is missing, what to do and what still holds ([#256](https://github.com/nguyennhutien/csszyx/issues/256))
* **unplugin:** stop a growing safelist from reloading the dev page ([#257](https://github.com/nguyennhutien/csszyx/issues/257))
* **unplugin:** compare the safelist path the way Vite reports it ([#257](https://github.com/nguyennhutien/csszyx/issues/257))
* **cli:** install @csszyx/unplugin for Next.js and keep every PostCSS config Next reads ([#258](https://github.com/nguyennhutien/csszyx/issues/258))
* **unplugin:** recognise every legacy safelist csszyx wrote, and only those ([#258](https://github.com/nguyennhutien/csszyx/issues/258))
* **unplugin:** have PostCSS watch the safelist directory ([#258](https://github.com/nguyennhutien/csszyx/issues/258))
* **unplugin:** stop a Next.js upgrade whose stylesheet still names the old safelist ([#259](https://github.com/nguyennhutien/csszyx/issues/259))
* **unplugin:** refuse to run the PostCSS plugin after Tailwind ([#259](https://github.com/nguyennhutien/csszyx/issues/259))
* **compiler:** keep the loader's diagnosis when migrate cannot use the native engine ([#259](https://github.com/nguyennhutien/csszyx/issues/259))
* **compiler:** read type-only and from-clause re-exports as the AST walker did ([#259](https://github.com/nguyennhutien/csszyx/issues/259))
* **cli:** install the Tailwind PostCSS adapter the written config names ([#259](https://github.com/nguyennhutien/csszyx/issues/259))
* **unplugin:** name the safelist from a stylesheet that imports Tailwind through another file ([#259](https://github.com/nguyennhutien/csszyx/issues/259))

### Performance

* **vscode:** share one TypeScript environment across the drift table ([#254](https://github.com/nguyennhutien/csszyx/issues/254))
* **unplugin:** merge the CSS variable maps when read, not on every write ([#255](https://github.com/nguyennhutien/csszyx/issues/255))
* **cli:** migrate in runs of 25 files or 2 MiB instead of one call ([#255](https://github.com/nguyennhutien/csszyx/issues/255))
* **compiler:** parse only modules that can carry a forward, and parse cheaper ([#255](https://github.com/nguyennhutien/csszyx/issues/255))
* **unplugin:** build RSC module records only when a server module exists ([#255](https://github.com/nguyennhutien/csszyx/issues/255))

## [0.14.5](https://github.com/nguyennhutien/csszyx/compare/v0.14.4...v0.14.5) (2026-08-25)

### Features

* **cli:** run migrate on the native engine by default, falling back when absent ([#245](https://github.com/nguyennhutien/csszyx/issues/245))
* **cli:** run migrate on the native Rust core behind CSSZYX_MIGRATE_ENGINE=rust ([#245](https://github.com/nguyennhutien/csszyx/issues/245))

### Bug Fixes

* **cli:** stop migrate writing later tokens into the resolution map ([#245](https://github.com/nguyennhutien/csszyx/issues/245))
* **cli:** let a resolve pass merge into the sz prop an earlier migration wrote ([#245](https://github.com/nguyennhutien/csszyx/issues/245))
* **core:** keep the font-stretch rule the sz-key path needs ([#245](https://github.com/nguyennhutien/csszyx/issues/245))
* **cli:** resolve a legacy font value, not only its key ([#245](https://github.com/nguyennhutien/csszyx/issues/245))
* **compiler:** report a font weight written as a string instead of emitting a dead class ([#245](https://github.com/nguyennhutien/csszyx/issues/245))
* **cli:** see a call written with optional chaining ([#245](https://github.com/nguyennhutien/csszyx/issues/245))
* **core:** spell a number the way JavaScript spells it ([#245](https://github.com/nguyennhutien/csszyx/issues/245))
* **core:** state the number invariant instead of handling it ([#245](https://github.com/nguyennhutien/csszyx/issues/245))

## [0.14.4](https://github.com/nguyennhutien/csszyx/compare/v0.14.3...v0.14.4) (2026-08-22)

### Features

* **mcp-server:** compile the reverse answer back before returning it ([#243](https://github.com/nguyennhutien/csszyx/issues/243))

### Bug Fixes

* compile breakpoints and font-stretch the same on every engine, and run the CLI on Windows ([#243](https://github.com/nguyennhutien/csszyx/issues/243))
* **core:** lower min and max breakpoints as one variant on the native engine ([#243](https://github.com/nguyennhutien/csszyx/issues/243))
* **compiler:** lower fontStretch keywords under the font-stretch prefix ([#243](https://github.com/nguyennhutien/csszyx/issues/243))
* **cli:** read a Windows-style --pattern and emit posix paths everywhere ([#243](https://github.com/nguyennhutien/csszyx/issues/243))
* **cli:** register the Next watch root under its canonical name ([#243](https://github.com/nguyennhutien/csszyx/issues/243))

## [0.14.3](https://github.com/nguyennhutien/csszyx/compare/v0.14.2...v0.14.3) (2026-08-22)

### Bug Fixes

* **cli:** keep a migrated file's line endings ([#240](https://github.com/nguyennhutien/csszyx/issues/240))

## [0.14.2](https://github.com/nguyennhutien/csszyx/compare/v0.14.1...v0.14.2) (2026-08-21)

### Features

* compile a style whose other branch is nothing ([#237](https://github.com/nguyennhutien/csszyx/issues/237))
* precompile an szv branch that nests a variant csszyx cannot name ([#237](https://github.com/nguyennhutien/csszyx/issues/237))
* compile a conditional whose else-branch is another conditional ([#237](https://github.com/nguyennhutien/csszyx/issues/237))
* read a style through a module that re-exports it ([#237](https://github.com/nguyennhutien/csszyx/issues/237))
* **compiler:** report an element whose className and sz precedence is unstated ([#237](https://github.com/nguyennhutien/csszyx/issues/237))
* **unplugin:** report a utility block that claims a name twice ([#237](https://github.com/nguyennhutien/csszyx/issues/237))
* **cli:** report an sz value that belongs to a sibling key ([#237](https://github.com/nguyennhutien/csszyx/issues/237))
* **cli:** fail the check on a theme token that shadows a built-in ([#237](https://github.com/nguyennhutien/csszyx/issues/237))
* **cli:** give check a file list, a JSON report and line numbers ([#237](https://github.com/nguyennhutien/csszyx/issues/237))

### Bug Fixes

* check a file list, name a colliding theme token, and stop passing on work not done ([#237](https://github.com/nguyennhutien/csszyx/issues/237))
* stop lowering a runtime value Tailwind cannot read ([#237](https://github.com/nguyennhutien/csszyx/issues/237))
* name the szv factory an sz attribute could not precompile ([#237](https://github.com/nguyennhutien/csszyx/issues/237))
* point a refused szv config at the property that refused it ([#237](https://github.com/nguyennhutien/csszyx/issues/237))
* drop a border style Tailwind cannot spell per side ([#237](https://github.com/nguyennhutien/csszyx/issues/237))
* **compiler:** keep the wasm core out of the import graph ([#237](https://github.com/nguyennhutien/csszyx/issues/237))
* **compiler:** precompile an szv branch that sets a boolean flag ([#237](https://github.com/nguyennhutien/csszyx/issues/237))
* **compiler:** report removed boolean sugar where it is written ([#237](https://github.com/nguyennhutien/csszyx/issues/237))
* **runtime:** block the theme names Tailwind reads two ways ([#237](https://github.com/nguyennhutien/csszyx/issues/237))
* **runtime:** stop calling the shadowed-token fallback safe ([#237](https://github.com/nguyennhutien/csszyx/issues/237))
* **cli:** check the bg key for values another background key owns ([#237](https://github.com/nguyennhutien/csszyx/issues/237))
* **cli:** generate migrate's reverse map from the compiler's property map ([#237](https://github.com/nguyennhutien/csszyx/issues/237))
* **vscode:** read sz object text without a JavaScript parser ([#237](https://github.com/nguyennhutien/csszyx/issues/237))
* **unplugin:** strip css comments without a quadratic scan ([#237](https://github.com/nguyennhutien/csszyx/issues/237))
* **cli:** fail the check on a listed file it could not read ([#237](https://github.com/nguyennhutien/csszyx/issues/237))
* **cli:** order css entries by the separator fast-glob actually returns ([#237](https://github.com/nguyennhutien/csszyx/issues/237))

### Performance

* **cli:** load a command only when it is the one being run ([#237](https://github.com/nguyennhutien/csszyx/issues/237))

## [0.14.1](https://github.com/nguyennhutien/csszyx/compare/v0.14.0...v0.14.1) (2026-08-16)

### Features

* read a style a module shares, however it exports it ([#234](https://github.com/nguyennhutien/csszyx/issues/234))
* **tooling:** benchmark external app build artifacts ([#234](https://github.com/nguyennhutien/csszyx/issues/234))
* **ts-plugin:** complete generated theme value suggestions ([#234](https://github.com/nguyennhutien/csszyx/issues/234))
* **core:** read a token map an sz value imports from another module ([#234](https://github.com/nguyennhutien/csszyx/issues/234))
* **compiler:** record a value the module exports through a list ([#234](https://github.com/nguyennhutien/csszyx/issues/234))
* resolve a style a module exports as its default ([#234](https://github.com/nguyennhutien/csszyx/issues/234))
* read a style through a namespace import ([#234](https://github.com/nguyennhutien/csszyx/issues/234))

### Bug Fixes

* **compiler:** drop removed sz aliases instead of dead classes ([#234](https://github.com/nguyennhutien/csszyx/issues/234))
* **cli:** watch source files inside a directory that appears mid-session ([#234](https://github.com/nguyennhutien/csszyx/issues/234))
* keep changed lines within the limits the services enforce ([#234](https://github.com/nguyennhutien/csszyx/issues/234))
* **ts-plugin:** align the type surface with the engine floor it declares ([#234](https://github.com/nguyennhutien/csszyx/issues/234))
* **cli:** wait for the signal handler instead of guessing when it exists ([#236](https://github.com/nguyennhutien/csszyx/issues/236))

## [0.14.0](https://github.com/nguyennhutien/csszyx/compare/v0.13.0...v0.14.0) (2026-08-14)

### ⚠ BREAKING CHANGES

* one engine, two artifacts — remove the babel and oxc parser lanes ([#216](https://github.com/nguyennhutien/csszyx/issues/216))
* **unplugin:** `build.parser` and `CSSZYX_PARSER` accept `'rust'` and `'wasm'` only. The `'oxc'` and `'babel'` values are gone, along with the oxc transform branch, the oxc→Babel compatibility fallback, and the degrade-to-oxc last resort. A config still saying `'oxc'`/`'babel'` (reachable from untyped JavaScript) is ignored like an invalid env var: the build runs on the default and the active-parser banner names the lane that actually ran. ([#216](https://github.com/nguyennhutien/csszyx/issues/216))
* **compiler:** transformSourceCode, transformOxc, OxcNotImplementedError, TransformOxcResult, hoistCSSVariables, buildParentMap and CSSVarUsage are no longer exported. transform.ts (the Babel lane), transform-oxc.ts (the oxc lane) and hoisting.ts are deleted; the contract types (SourceTransformResult, TransformSourceCodeOptions, GlobalVarAliasTableInput, CssVariableMangleValue) now live in transform-core. Callers that just want a transform use the new transformSource, which picks the native addon when the host has one and the wasm build otherwise — the same signature transformSourceCode had, so most migrations are a rename. The CLI project scan and the MCP compile preview migrated exactly that way. ([#216](https://github.com/nguyennhutien/csszyx/issues/216))

### Features

* ship the native engine's wasm build as the parser fallback lane ([#215](https://github.com/nguyennhutien/csszyx/issues/215))
* **unplugin:** say how many fallbacks the build did not list ([#215](https://github.com/nguyennhutien/csszyx/issues/215))
* **core:** compile the transform engine to wasm as pkg-parser ([#215](https://github.com/nguyennhutien/csszyx/issues/215))
* **compiler:** expose the wasm engine as a lane ([#215](https://github.com/nguyennhutien/csszyx/issues/215))
* **unplugin:** degrade the default rust parser to its wasm build ([#215](https://github.com/nguyennhutien/csszyx/issues/215))
* **core:** put the parser wasm artifact under performance gates ([#215](https://github.com/nguyennhutien/csszyx/issues/215))
* one engine, two artifacts — remove the babel and oxc parser lanes ([#216](https://github.com/nguyennhutien/csszyx/issues/216))
* **unplugin:** run on the engine's two artifacts only ([#216](https://github.com/nguyennhutien/csszyx/issues/216))
* **compiler:** one engine, two artifacts — the TypeScript parser lanes are gone ([#216](https://github.com/nguyennhutien/csszyx/issues/216))
* **core:** check catalog keys the way an sz prop is checked ([#216](https://github.com/nguyennhutien/csszyx/issues/216))
* **core:** suggest the canonical key from engine diagnostics ([#216](https://github.com/nguyennhutien/csszyx/issues/216))

### Bug Fixes

* **unplugin:** detect source() wherever it sits in the import ([#215](https://github.com/nguyennhutien/csszyx/issues/215))
* **unplugin:** describe the scan that happens, not a worse one ([#215](https://github.com/nguyennhutien/csszyx/issues/215))
* **unplugin:** weigh the class shortening the advisory disclaimed ([#215](https://github.com/nguyennhutien/csszyx/issues/215))
* **unplugin:** print the size verdict after the asset table ([#215](https://github.com/nguyennhutien/csszyx/issues/215))
* **cli:** resolve stylesheet imports that name a package ([#215](https://github.com/nguyennhutien/csszyx/issues/215))
* **cli:** fail when the dead-class check could not run ([#215](https://github.com/nguyennhutien/csszyx/issues/215))
* **compiler:** compile a colour-fusion op inside its own property ([#215](https://github.com/nguyennhutien/csszyx/issues/215))
* **unplugin:** stop promising the parser fallback keeps classes ([#215](https://github.com/nguyennhutien/csszyx/issues/215))
* **cli:** read the engine's diagnostics instead of a console latch ([#216](https://github.com/nguyennhutien/csszyx/issues/216))
* **core:** drop a redundant clone the strict clippy gate rejects ([#216](https://github.com/nguyennhutien/csszyx/issues/216))
* the 0.14.0 defect queue ([#222](https://github.com/nguyennhutien/csszyx/issues/222))
* **compiler:** name the disqualifying config position in the szr factory fallback ([#222](https://github.com/nguyennhutien/csszyx/issues/222))
* **cli:** judge opacity modifiers from the compiled rule, not the token's text ([#222](https://github.com/nguyennhutien/csszyx/issues/222))
* **compiler:** add a runtime resolver for dynamic boolean-only keys ([#222](https://github.com/nguyennhutien/csszyx/issues/222))
* **engine:** lower a dynamic boolean-only key to a conditional class ([#222](https://github.com/nguyennhutien/csszyx/issues/222))
* **unplugin:** mangle before the bundler hashes the output ([#222](https://github.com/nguyennhutien/csszyx/issues/222))
* **cli:** prove the watcher delivers before reporting ready ([#222](https://github.com/nguyennhutien/csszyx/issues/222))
* **engine:** read a static value off a constant map ([#222](https://github.com/nguyennhutien/csszyx/issues/222))

## [0.13.0](https://github.com/nguyennhutien/csszyx/compare/v0.12.0...v0.13.0) (2026-08-11)

### ⚠ BREAKING CHANGES

* compile sz objects a component imports from another module ([#206](https://github.com/nguyennhutien/csszyx/issues/206))
* **unplugin:** `shouldEmitWarning`, `shouldEmitMissingCssFallback` and `emitMissingCssFallback` now type their first parameter as the resolved `QuietMode` rather than the authored option. TypeScript callers passing a boolean should pass `resolveQuietMode(value)` instead; the runtime still accepts a boolean, so JavaScript callers are unaffected. ([#206](https://github.com/nguyennhutien/csszyx/issues/206))
* **unplugin:** `csszyx-manifest.json` is no longer emitted by default. An app using `@csszyx/dynamic` that relies on it must set `build: { emitManifest: true }` and await `preloadManifest()` before its first render; run `dynamicReport()` from `@csszyx/dynamic` to check whether the file earns its transfer on that app. Apps that do not use `dynamic()` need no change. ([#206](https://github.com/nguyennhutien/csszyx/issues/206))
* `build.importedStaticSz` defaults to true. A component that imports a static sz object now compiles it instead of resolving it at runtime. Set it to false to keep the previous behaviour, and pass `--no-imported-static-sz` to `csszyx next prebuild` and `csszyx next watch` so the Next lanes agree. ([#206](https://github.com/nguyennhutien/csszyx/issues/206))
* **types:** `performance` and its four options (`parallel`, `workers`, `optimizeVariables`, `zeroRuntime`) are removed, along with `production.contentHashing`, `production.incrementalBuild`, `build.tailwindConfig`, `hydration.auditLog` and `hydration.defaultRecoveryMode`. Remove them from your plugin config; none of them affected the build. `PerformanceConfig` and `DEFAULT_PERFORMANCE_CONFIG` are no longer exported. ([#206](https://github.com/nguyennhutien/csszyx/issues/206))
* **compiler:** `OxcNotImplementedError` takes only the construct description. The first argument was a planning label that no caller read — every consumer catches the type and reads `detail` — and it was the reason the label reached build logs at all. ([#206](https://github.com/nguyennhutien/csszyx/issues/206))

### Features

* compile sz objects a component imports from another module ([#206](https://github.com/nguyennhutien/csszyx/issues/206))
* **unplugin:** let quiet keep the reports that matter ([#206](https://github.com/nguyennhutien/csszyx/issues/206))
* **unplugin:** precompile imported szv factories in watch modes too ([#206](https://github.com/nguyennhutien/csszyx/issues/206))
* **dynamic:** report whether the manifest paid for itself ([#206](https://github.com/nguyennhutien/csszyx/issues/206))
* **unplugin:** type the quiet gates as the resolved mode ([#206](https://github.com/nguyennhutien/csszyx/issues/206))
* **unplugin:** emit the dynamic manifest only when asked ([#206](https://github.com/nguyennhutien/csszyx/issues/206))
* **mcp:** preview what csszyx compiles a whole module into ([#206](https://github.com/nguyennhutien/csszyx/issues/206))
* **cli:** ask the project's own Tailwind which emitted classes are real ([#206](https://github.com/nguyennhutien/csszyx/issues/206))
* **cli:** load the plugins a project stylesheet asks for ([#206](https://github.com/nguyennhutien/csszyx/issues/206))
* **cli:** let a project vouch for a class the stylesheet cannot show ([#206](https://github.com/nguyennhutien/csszyx/issues/206))
* **compiler:** read exported static sz objects into the registry extractor ([#206](https://github.com/nguyennhutien/csszyx/issues/206))
* compile a static sz object that a component imports ([#206](https://github.com/nguyennhutien/csszyx/issues/206))
* **unplugin:** refresh szcn theme groups live on the Turbopack lane ([#206](https://github.com/nguyennhutien/csszyx/issues/206))
* **runtime:** give the theme group registry a full lifecycle ([#206](https://github.com/nguyennhutien/csszyx/issues/206))
* compile imported static sz objects by default ([#206](https://github.com/nguyennhutien/csszyx/issues/206))
* **unplugin:** resolve cross-module style objects on the Turbopack lane ([#206](https://github.com/nguyennhutien/csszyx/issues/206))
* **unplugin:** resolve imported style modules named through a project alias ([#206](https://github.com/nguyennhutien/csszyx/issues/206))
* **compiler:** describe the code instead of the plan that produced it ([#206](https://github.com/nguyennhutien/csszyx/issues/206))
* **types:** drop the config options nothing ever read ([#206](https://github.com/nguyennhutien/csszyx/issues/206))

### Bug Fixes

* **compiler:** compose the sz merge with the szv precompile ([#206](https://github.com/nguyennhutien/csszyx/issues/206))
* **unplugin:** report a package skip that costs the szv registry ([#206](https://github.com/nguyennhutien/csszyx/issues/206))
* **compiler:** bracket any CSS function value, not a list of names ([#206](https://github.com/nguyennhutien/csszyx/issues/206))
* **unplugin:** stop reporting fallbacks csszyx caused by design ([#206](https://github.com/nguyennhutien/csszyx/issues/206))
* **compiler:** keep a trailing variable shorthand out of the bracket rule ([#206](https://github.com/nguyennhutien/csszyx/issues/206))
* **unplugin:** keep the quiet gates accepting the authored boolean ([#206](https://github.com/nguyennhutien/csszyx/issues/206))
* **unplugin:** warn on a plugin option that will never be read ([#206](https://github.com/nguyennhutien/csszyx/issues/206))
* **ts-plugin:** complete values after a quote at end of line ([#206](https://github.com/nguyennhutien/csszyx/issues/206))
* **vscode:** stop flagging the parametric variants as unknown props ([#206](https://github.com/nguyennhutien/csszyx/issues/206))
* **ts-plugin:** complete a key slot whose comma is not typed yet, and add it ([#206](https://github.com/nguyennhutien/csszyx/issues/206))
* **compiler:** bracket a numeric font weight so it styles something ([#206](https://github.com/nguyennhutien/csszyx/issues/206))
* **cli:** stop calling the group and peer markers dead classes ([#206](https://github.com/nguyennhutien/csszyx/issues/206))
* **compiler:** surface an sz fallback that collected no classes ([#206](https://github.com/nguyennhutien/csszyx/issues/206))
* **compiler:** stop folding a binding that is written to again ([#206](https://github.com/nguyennhutien/csszyx/issues/206))
* **compiler:** unwrap a TS assertion written at the sz site ([#206](https://github.com/nguyennhutien/csszyx/issues/206))
* **types:** accept a readonly array as an sz value ([#206](https://github.com/nguyennhutien/csszyx/issues/206))
* **compiler:** report a lost import, not a forwarded prop ([#206](https://github.com/nguyennhutien/csszyx/issues/206))
* **core:** keep an important modifier outside the arbitrary brackets ([#206](https://github.com/nguyennhutien/csszyx/issues/206))
* **core:** tell the two szRecover failures apart on every engine ([#206](https://github.com/nguyennhutien/csszyx/issues/206))
* **cli:** quote the apostrophe the way the compiler quotes it ([#206](https://github.com/nguyennhutien/csszyx/issues/206))
* **runtime:** stop a colour from deleting a size on eight more prefixes ([#206](https://github.com/nguyennhutien/csszyx/issues/206))
* **unplugin:** keep theme merge groups whole when scanCss narrows typing ([#206](https://github.com/nguyennhutien/csszyx/issues/206))
* **cli:** ask every Tailwind entry before calling a class dead ([#206](https://github.com/nguyennhutien/csszyx/issues/206))
* **unplugin:** register szcn theme groups on the Turbopack lane ([#206](https://github.com/nguyennhutien/csszyx/issues/206))
* **unplugin:** register szcn theme groups on the webpack lane ([#206](https://github.com/nguyennhutien/csszyx/issues/206))
* **unplugin:** create the theme-group registration at build start ([#206](https://github.com/nguyennhutien/csszyx/issues/206))
* **unplugin:** give the rust prescan its per-file registry entries ([#206](https://github.com/nguyennhutien/csszyx/issues/206))
* **compiler:** honour the quiet switch on the WASM color path ([#206](https://github.com/nguyennhutien/csszyx/issues/206))
* **unplugin:** keep imported names out of Object.prototype ([#206](https://github.com/nguyennhutien/csszyx/issues/206))
* **unplugin:** read a style module first imported mid dev session ([#206](https://github.com/nguyennhutien/csszyx/issues/206))
* **unplugin:** refuse `__proto__` as a cross-module table key ([#206](https://github.com/nguyennhutien/csszyx/issues/206))
* **compiler:** refuse an imported array where an sz object was expected ([#206](https://github.com/nguyennhutien/csszyx/issues/206))
* **unplugin:** reload the page when a theme edit changes szcn groups ([#206](https://github.com/nguyennhutien/csszyx/issues/206))
* **unplugin:** rewrite a Next safelist shard when its classes change ([#206](https://github.com/nguyennhutien/csszyx/issues/206))
* **csszyx:** serve browsers an umbrella entry they can bundle ([#206](https://github.com/nguyennhutien/csszyx/issues/206))

## [0.12.0](https://github.com/nguyennhutien/csszyx/compare/v0.11.11...v0.12.0) (2026-08-03)

### ⚠ BREAKING CHANGES

* compile-time variants, a compiler-free runtime entry, and opt-in mangling ([#190](https://github.com/nguyennhutien/csszyx/issues/190))
* **unplugin:** production.mangle now defaults to false. Builds relying on the implicit default keep their original class names; set `production: { mangle: true }` to restore mangling. ([#190](https://github.com/nguyennhutien/csszyx/issues/190))
* **compiler:** one way to declare each mask gradient class ([#190](https://github.com/nguyennhutien/csszyx/issues/190))

### Features

* compile-time variants, a compiler-free runtime entry, and opt-in mangling ([#190](https://github.com/nguyennhutien/csszyx/issues/190))
* **unplugin:** let a build choose where the mangle map ships ([#190](https://github.com/nguyennhutien/csszyx/issues/190))
* **unplugin:** make class mangling opt-in ([#190](https://github.com/nguyennhutien/csszyx/issues/190))
* **compiler:** emit the sz fallback matrix on every engine ([#190](https://github.com/nguyennhutien/csszyx/issues/190))
* **tooling-metadata:** suggest negative values where the utility allows them ([#190](https://github.com/nguyennhutien/csszyx/issues/190))
* **compiler:** report unresolvable szr, szv and szs through the shared matrix ([#190](https://github.com/nguyennhutien/csszyx/issues/190))
* **runtime:** compiler-free core entry with opt-in object lowering ([#190](https://github.com/nguyennhutien/csszyx/issues/190))
* **compiler:** rewrite proven string-only szr imports to the core entry ([#190](https://github.com/nguyennhutien/csszyx/issues/190))
* **runtime:** szv table picker for build-precompiled variants ([#190](https://github.com/nguyennhutien/csszyx/issues/190))
* **compiler:** precompile szv variant tables at qualifying szr call sites ([#190](https://github.com/nguyennhutien/csszyx/issues/190))
* **compiler:** split mixed import clauses when retargeting szr ([#190](https://github.com/nguyennhutien/csszyx/issues/190))
* **compiler:** cross-module szv registry for imported factory precompile ([#190](https://github.com/nguyennhutien/csszyx/issues/190))
* **runtime:** route provable szPart helpers through a compiler-free entry ([#190](https://github.com/nguyennhutien/csszyx/issues/190))
* **compiler:** model mask gradients as the three CSS layers they are ([#190](https://github.com/nguyennhutien/csszyx/issues/190))
* **core:** mirror the mask gradient slots in the Rust engine ([#190](https://github.com/nguyennhutien/csszyx/issues/190))
* **compiler:** one way to declare each mask gradient class ([#190](https://github.com/nguyennhutien/csszyx/issues/190))
* **ts-plugin:** assist the nested mask layer shapes ([#190](https://github.com/nguyennhutien/csszyx/issues/190))

### Bug Fixes

* **compiler:** join variant-key string values with a colon on every engine ([#190](https://github.com/nguyennhutien/csszyx/issues/190))
* **core:** stop reporting custom theme variant keys as typos ([#190](https://github.com/nguyennhutien/csszyx/issues/190))
* **compiler:** negative-selection parity, catalog idempotency, szv scan gate ([#190](https://github.com/nguyennhutien/csszyx/issues/190))
* **core:** mirror JS object key iteration order in szv table compilation ([#190](https://github.com/nguyennhutien/csszyx/issues/190))
* **compiler:** treat lowering fusions as conflicts in the szv precompile ([#190](https://github.com/nguyennhutien/csszyx/issues/190))
* **compiler:** stop claiming an unknown sz key is ignored ([#190](https://github.com/nguyennhutien/csszyx/issues/190))
* **runtime:** deep-merge adjacent sz objects in an array ([#190](https://github.com/nguyennhutien/csszyx/issues/190))
* **runtime:** key mask utilities by the variable they write ([#190](https://github.com/nguyennhutien/csszyx/issues/190))
* **core:** apply the mask layer merge rule in the Rust engine too ([#190](https://github.com/nguyennhutien/csszyx/issues/190))
* **compiler:** bracket a gradient function used as a mask image ([#190](https://github.com/nguyennhutien/csszyx/issues/190))
* **compiler:** treat a gradient function as an arbitrary background image ([#190](https://github.com/nguyennhutien/csszyx/issues/190))
* **types:** default production mangling off in the exported config ([#190](https://github.com/nguyennhutien/csszyx/issues/190))
* **deps:** block yaml and glob denial-of-service paths ([#194](https://github.com/nguyennhutien/csszyx/issues/194))

### Performance

* **core:** resolve diagnostic positions from a line table ([#190](https://github.com/nguyennhutien/csszyx/issues/190))
* **compiler:** prove guarded factory calls and ignore comment mentions ([#190](https://github.com/nguyennhutien/csszyx/issues/190))
* **runtime:** memoize szcn by argument and cache splitBox results ([#190](https://github.com/nguyennhutien/csszyx/issues/190))
* **compiler:** add a single-dimension szv picker ([#190](https://github.com/nguyennhutien/csszyx/issues/190))

## [0.11.11](https://github.com/nguyennhutien/csszyx/compare/v0.11.10...v0.11.11) (2026-07-23)

### Features

* deliver the runtime mangle map inside the bundle and encode runtime-resolved classes ([#180](https://github.com/nguyennhutien/csszyx/issues/180))
* **runtime:** encode runtime-resolved classes in szcn, expose szDecode ([#180](https://github.com/nguyennhutien/csszyx/issues/180))

### Bug Fixes

* preserve szs slots, typed ternaries, and CSS var reservations in the native engine ([#178](https://github.com/nguyennhutien/csszyx/issues/178))
* **core:** reject invalid radial gradient directions ([#178](https://github.com/nguyennhutien/csszyx/issues/178))
* **core:** preserve secondary collision names ([#178](https://github.com/nguyennhutien/csszyx/issues/178))
* **ts-plugin:** reject computed style ancestry ([#178](https://github.com/nguyennhutien/csszyx/issues/178))
* **compiler:** keep recovery tokens ESM-safe ([#178](https://github.com/nguyennhutien/csszyx/issues/178))
* **core:** retain CSS var reservations after escaped quotes ([#178](https://github.com/nguyennhutien/csszyx/issues/178))
* **core:** unwrap typed static sz ternaries ([#178](https://github.com/nguyennhutien/csszyx/issues/178))
* **core:** rewrite component szs slots behind the AST-free triage ([#178](https://github.com/nguyennhutien/csszyx/issues/178))
* **unplugin:** deliver the runtime mangle map inside the bundle ([#180](https://github.com/nguyennhutien/csszyx/issues/180))
* **unplugin:** reserve census class names from the mangle token space ([#180](https://github.com/nguyennhutien/csszyx/issues/180))
* **unplugin:** require the eval-devtool pragma before double-escaping ([#180](https://github.com/nguyennhutien/csszyx/issues/180))
* **unplugin:** keep the runtime mangle map out of webpack dev builds ([#180](https://github.com/nguyennhutien/csszyx/issues/180))
* **unplugin:** restrict bundle map delivery to rollup-convention bundlers ([#180](https://github.com/nguyennhutien/csszyx/issues/180))

### Performance

* **runtime:** read the mangle bridge once per merge ([#180](https://github.com/nguyennhutien/csszyx/issues/180))
* **unplugin:** order the injection guards by cost ([#180](https://github.com/nguyennhutien/csszyx/issues/180))
* **unplugin:** memoize the Base62 token encoder across finalizes ([#180](https://github.com/nguyennhutien/csszyx/issues/180))

## [0.11.10](https://github.com/nguyennhutien/csszyx/compare/v0.11.9...v0.11.10) (2026-07-19)

### Features

* **core:** compile any number of sz property conditionals statically ([#169](https://github.com/nguyennhutien/csszyx/issues/169))

### Bug Fixes

* correct slash-modifier handling across engines and adopt current toolchain majors ([#169](https://github.com/nguyennhutien/csszyx/issues/169))
* **core:** stop the rust parser silently dropping or inventing sz classes ([#169](https://github.com/nguyennhutien/csszyx/issues/169))
* **compiler:** resolve as-cast literals in conditional sz branches ([#169](https://github.com/nguyennhutien/csszyx/issues/169))
* **compiler:** lower className merges natively in the oxc and babel lanes ([#169](https://github.com/nguyennhutien/csszyx/issues/169))
* **unplugin:** keep internal slice labels out of the Babel-fallback warning ([#169](https://github.com/nguyennhutien/csszyx/issues/169))
* **compiler:** converge the color-opacity conditional lane and punt-path safelists ([#169](https://github.com/nguyennhutien/csszyx/issues/169))
* **core:** merge a single ternary with statics as the Babel template ([#169](https://github.com/nguyennhutien/csszyx/issues/169))
* **deps:** move published runtime deps to current majors ([#169](https://github.com/nguyennhutien/csszyx/issues/169))
* **runtime:** drop leaked esbuild binary from optional deps ([#169](https://github.com/nguyennhutien/csszyx/issues/169))
* **compiler:** route shadow-family var colors through the color hint ([#169](https://github.com/nguyennhutien/csszyx/issues/169))
* **cli:** stop misreading slash modifiers as color opacity in migrate ([#169](https://github.com/nguyennhutien/csszyx/issues/169))
* **core:** emit named group and peer markers as slash classes ([#169](https://github.com/nguyennhutien/csszyx/issues/169))
* **cli:** split font-size line-height shorthand into text plus leading ([#169](https://github.com/nguyennhutien/csszyx/issues/169))
* **compiler:** give unitless line-height a bracket-free sz spelling ([#169](https://github.com/nguyennhutien/csszyx/issues/169))
* **compiler:** warn when a spacing number is not a quarter step ([#169](https://github.com/nguyennhutien/csszyx/issues/169))
* **compiler:** warn when a property key receives an object value ([#169](https://github.com/nguyennhutien/csszyx/issues/169))
* **core:** move the native engine to current oxc, napi, and rust ([#169](https://github.com/nguyennhutien/csszyx/issues/169))
* **compiler:** adopt the new babel major and raise the engines floor ([#169](https://github.com/nguyennhutien/csszyx/issues/169))
* harden runtime CSS and dependency security ([#172](https://github.com/nguyennhutien/csszyx/issues/172))

## [0.11.9](https://github.com/nguyennhutien/csszyx/compare/v0.11.8...v0.11.9) (2026-07-16)

### Bug Fixes

* register custom theme colors for szcn without scanCss ([#163](https://github.com/nguyennhutien/csszyx/issues/163))
* **unplugin:** discover @theme tokens without scanCss and accept option keywords ([#163](https://github.com/nguyennhutien/csszyx/issues/163))
* **runtime:** classify data-type-hinted css variables in szcn ([#163](https://github.com/nguyennhutien/csszyx/issues/163))
* restore sitewide search under the docs CSP hardening headers ([#167](https://github.com/nguyennhutien/csszyx/issues/167))
* **docs:** unbreak sitewide search under the CSP hardening headers ([#167](https://github.com/nguyennhutien/csszyx/issues/167))
* **docs:** allow the Cloudflare Web Analytics beacon through the CSP ([#167](https://github.com/nguyennhutien/csszyx/issues/167))

## [0.11.8](https://github.com/nguyennhutien/csszyx/compare/v0.11.7...v0.11.8) (2026-07-16)

### Bug Fixes

* resolve vui 0.11.7 issues and hybrid production mangling ([#160](https://github.com/nguyennhutien/csszyx/issues/160))
* **compiler:** omit nullable dynamic utilities ([#160](https://github.com/nguyennhutien/csszyx/issues/160))
* **compiler:** warn on spread style collisions ([#160](https://github.com/nguyennhutien/csszyx/issues/160))
* **compiler:** preserve raw class discovery order ([#160](https://github.com/nguyennhutien/csszyx/issues/160))
* **runtime:** align generated class merging with szcn ([#160](https://github.com/nguyennhutien/csszyx/issues/160))
* **compiler:** precompile finite ternaries in sz arrays ([#160](https://github.com/nguyennhutien/csszyx/issues/160))
* **compiler:** preserve style through safe prop spreads ([#160](https://github.com/nguyennhutien/csszyx/issues/160))
* **compiler:** recognize boolean text overflow keys ([#160](https://github.com/nguyennhutien/csszyx/issues/160))
* **compiler:** recognize css escape hatch in diagnostics ([#160](https://github.com/nguyennhutien/csszyx/issues/160))
* **unplugin:** preserve arbitrary variants in safelists ([#160](https://github.com/nguyennhutien/csszyx/issues/160))
* **unplugin:** retain exact arbitrary selector bytes ([#160](https://github.com/nguyennhutien/csszyx/issues/160))
* **compiler:** serialize quoted arbitrary variants safely ([#160](https://github.com/nguyennhutien/csszyx/issues/160))
* **tooling:** sync text overflow keys ([#160](https://github.com/nguyennhutien/csszyx/issues/160))
* **runtime:** reject object variant selections cleanly ([#160](https://github.com/nguyennhutien/csszyx/issues/160))
* **cli:** drop unsupported codegen values ([#160](https://github.com/nguyennhutien/csszyx/issues/160))
* **mcp-server:** show quoted theme CSS literally ([#160](https://github.com/nguyennhutien/csszyx/issues/160))
* **runtime:** retain lite input alias compatibility ([#160](https://github.com/nguyennhutien/csszyx/issues/160))
* **tooling:** route playground lint locally ([#160](https://github.com/nguyennhutien/csszyx/issues/160))
* **unplugin:** preserve shared raw class names ([#160](https://github.com/nguyennhutien/csszyx/issues/160))
* **unplugin:** harden raw class ownership scan ([#160](https://github.com/nguyennhutien/csszyx/issues/160))
* **unplugin:** align standalone bundler mangling ([#160](https://github.com/nguyennhutien/csszyx/issues/160))
* **unplugin:** close raw scanner lexical gaps ([#160](https://github.com/nguyennhutien/csszyx/issues/160))

## [0.11.7](https://github.com/nguyennhutien/csszyx/compare/v0.11.6...v0.11.7) (2026-07-14)

### Bug Fixes

* resolve dynamic spacing and unit values the way the static path would ([#150](https://github.com/nguyennhutien/csszyx/issues/150))

## [0.11.6](https://github.com/nguyennhutien/csszyx/compare/v0.11.5...v0.11.6) (2026-07-13)

### Bug Fixes

* emit negative spacing CSS at runtime, drop the dead attributes field, surface MCP validate warnings ([#148](https://github.com/nguyennhutien/csszyx/issues/148))
* **dynamic:** emit CSS for negative spacing utilities at runtime ([#148](https://github.com/nguyennhutien/csszyx/issues/148))
* drop the never-populated attributes field from transform results ([#148](https://github.com/nguyennhutien/csszyx/issues/148))
* **mcp-server:** surface compiler warnings from the validate tool ([#148](https://github.com/nguyennhutien/csszyx/issues/148))

## [0.11.5](https://github.com/nguyennhutien/csszyx/compare/v0.11.4...v0.11.5) (2026-07-12)

### Bug Fixes

* hoist CSS vars on parsed ASTs, merge Vue :class shorthand, raise all packages to 90%+ coverage ([#144](https://github.com/nguyennhutien/csszyx/issues/144))
* **compiler:** find hoisting ancestors in parsed ASTs ([#144](https://github.com/nguyennhutien/csszyx/issues/144))
* **vue-adapter:** merge the :class shorthand — \b can never precede a colon ([#144](https://github.com/nguyennhutien/csszyx/issues/144))

## [0.11.4](https://github.com/nguyennhutien/csszyx/compare/v0.11.3...v0.11.4) (2026-07-10)

### Features

* sz/szv/szs editor autocomplete via a TypeScript language-service plugin ([#138](https://github.com/nguyennhutien/csszyx/issues/138))
* **ts-plugin:** sz/szv/szs autocomplete via a TypeScript language-service plugin ([#138](https://github.com/nguyennhutien/csszyx/issues/138))
* **ts-plugin:** bounded sz completions, bundled metadata, extension coexistence ([#138](https://github.com/nguyennhutien/csszyx/issues/138))
* **vscode:** bundle @csszyx/ts-plugin for zero-config sz completions ([#138](https://github.com/nguyennhutien/csszyx/issues/138))
* **ts-plugin:** decorate typed-position collisions, gate property nesting, preselect values ([#138](https://github.com/nguyennhutien/csszyx/issues/138))
* **vscode:** trigger-character companion for the moments tsserver cannot open ([#138](https://github.com/nguyennhutien/csszyx/issues/138))
* **completions:** token-relationship awareness shared by both providers ([#138](https://github.com/nguyennhutien/csszyx/issues/138))
* **completions:** assist structured object values instead of silencing them ([#138](https://github.com/nguyennhutien/csszyx/issues/138))

### Bug Fixes

* **ts-plugin:** escape backslashes before quotes in value insertion text ([#138](https://github.com/nguyennhutien/csszyx/issues/138))

## [0.11.3](https://github.com/nguyennhutien/csszyx/compare/v0.11.2...v0.11.3) (2026-07-07)

### Bug Fixes

* **deps:** bump crossbeam-epoch to 0.9.20 for RUSTSEC-2026-0204 ([#135](https://github.com/nguyennhutien/csszyx/issues/135))

## [0.11.2](https://github.com/nguyennhutien/csszyx/compare/v0.11.1...v0.11.2) (2026-07-07)

### Features

* **compiler:** add CSSZYX_QUIET_SZ_WARNINGS to mute dev sz warnings ([#133](https://github.com/nguyennhutien/csszyx/issues/133))

### Bug Fixes

* sz key diagnostics — flag utilities, traceable runtime warnings, check coverage ([#133](https://github.com/nguyennhutien/csszyx/issues/133))
* **core,compiler:** stop the rust engine warning on flag-only sz utilities ([#133](https://github.com/nguyennhutien/csszyx/issues/133))
* **core,compiler:** tell users a numeric sz key means an array or spread, not a typo ([#133](https://github.com/nguyennhutien/csszyx/issues/133))
* **compiler,cli:** locate szv and szr catalog key warnings for csszyx check ([#133](https://github.com/nguyennhutien/csszyx/issues/133))
* **compiler:** give runtime sz warnings the object shape and the calling frame ([#133](https://github.com/nguyennhutien/csszyx/issues/133))

## [0.11.1](https://github.com/nguyennhutien/csszyx/compare/v0.11.0...v0.11.1) (2026-07-06)

### Bug Fixes

* **core:** fast path must not drop an szv/szr/dynamic catalog beside a static sz ([#129](https://github.com/nguyennhutien/csszyx/issues/129))
* **release:** reject commit messages with unbalanced parentheses that silently skip a release ([#130](https://github.com/nguyennhutien/csszyx/issues/130))

## [0.11.0](https://github.com/nguyennhutien/csszyx/compare/v0.10.12...v0.11.0) (2026-07-05)

### ⚠ BREAKING CHANGES

* sz array later-wins, szs slots on szsc, Tailwind 4.3.2 ([#125](https://github.com/nguyennhutien/csszyx/issues/125))
* **compiler,core,runtime:** components must read slot styles from the new szsc prop (type both faces with `SzsProps<Slots>`) instead of narrowing szs values through szsClass, which no longer exists — change `szsClass(szs?.title)` to `szsc?.title`. Consumer call sites are unaffected: they keep writing `szs={{ ... }}`. ([#125](https://github.com/nguyennhutien/csszyx/issues/125))
* **compiler,core,runtime:** array elements that touch the same property no longer keep both classes — the later element wins, at build time for static arrays and via szcn group merge at runtime otherwise. Code that relied on stylesheet order to resolve the old keep-both output now gets the later element deterministically. The transform cache schema version is bumped, so existing caches rebuild once. ([#125](https://github.com/nguyennhutien/csszyx/issues/125))
* **compiler,core,runtime,unplugin:** compiled sz arrays merge through unmemoized _szcn ([#125](https://github.com/nguyennhutien/csszyx/issues/125))

### Features

* sz array later-wins, szs slots on szsc, Tailwind 4.3.2 ([#125](https://github.com/nguyennhutien/csszyx/issues/125))
* **compiler,core,runtime:** compiled szs slots land on a dedicated szsc prop ([#125](https://github.com/nguyennhutien/csszyx/issues/125))
* **compiler,core,runtime:** sz arrays compose with later-wins semantics ([#125](https://github.com/nguyennhutien/csszyx/issues/125))
* **compiler:** support Tailwind functions and grid track spacing ([#125](https://github.com/nguyennhutien/csszyx/issues/125))

### Bug Fixes

* **unplugin,cli:** replace polynomial regexes with linear scans ([#125](https://github.com/nguyennhutien/csszyx/issues/125))
* **core,compiler,unplugin:** stop silent safelist loss on AST-budget bails ([#125](https://github.com/nguyennhutien/csszyx/issues/125))
* **compiler,core:** make szv catalog extraction per-key lenient in all engines ([#125](https://github.com/nguyennhutien/csszyx/issues/125))
* **compiler,core:** keep the szv catalog walk linear on const-doubling DAGs ([#125](https://github.com/nguyennhutien/csszyx/issues/125))

### Performance

* **compiler,core,runtime,unplugin:** compiled sz arrays merge through unmemoized _szcn ([#125](https://github.com/nguyennhutien/csszyx/issues/125))
* **unplugin:** hand prescan results to the transform hook (1x cold transform) ([#125](https://github.com/nguyennhutien/csszyx/issues/125))

## [0.10.12](https://github.com/nguyennhutien/csszyx/compare/v0.10.11...v0.10.12) (2026-07-04)

### Bug Fixes

* umbrella runtime exports and linear script-id gates ([#122](https://github.com/nguyennhutien/csszyx/issues/122))
* **csszyx:** export szr, szcn, and szsClass from the umbrella package ([#122](https://github.com/nguyennhutien/csszyx/issues/122))
* **unplugin:** replace backtracking script-id regexes with linear scans ([#122](https://github.com/nguyennhutien/csszyx/issues/122))

## [0.10.11](https://github.com/nguyennhutien/csszyx/compare/v0.10.10...v0.10.11) (2026-07-04)

### Features

* szcn merge groups, engine scan fixes, and runtime memory hardening ([#120](https://github.com/nguyennhutien/csszyx/issues/120))
* **runtime:** szcn classifies ambiguous-prefix values into property groups ([#120](https://github.com/nguyennhutien/csszyx/issues/120))
* **unplugin:** custom @theme tokens join szcn merge groups with zero wiring ([#120](https://github.com/nguyennhutien/csszyx/issues/120))

### Bug Fixes

* **runtime:** szcn under-merges font-* instead of dropping a class ([#120](https://github.com/nguyennhutien/csszyx/issues/120))
* **compiler:** oxc keeps a className expression next to a static sz ([#120](https://github.com/nguyennhutien/csszyx/issues/120))
* **compiler:** szv extraction looks through satisfies and as expressions ([#120](https://github.com/nguyennhutien/csszyx/issues/120))
* **compiler:** native scan no longer silently loses JSX-in-.js files ([#120](https://github.com/nguyennhutien/csszyx/issues/120))
* **runtime:** szv supports base-only configs and traps string coercion ([#120](https://github.com/nguyennhutien/csszyx/issues/120))
* **compiler:** bare szr() static args reach the safelist ([#120](https://github.com/nguyennhutien/csszyx/issues/120))
* **compiler:** nudge when slash-opacity may not apply to a theme token ([#120](https://github.com/nguyennhutien/csszyx/issues/120))
* **compiler:** native engine unwraps parens in dynamic css-var emission ([#120](https://github.com/nguyennhutien/csszyx/issues/120))
* **unplugin:** scan module-flavour files and announce the parser at build time ([#120](https://github.com/nguyennhutien/csszyx/issues/120))
* **dynamic:** ref-count useSz so one unmount cannot wipe live styles ([#120](https://github.com/nguyennhutien/csszyx/issues/120))
* **runtime:** bound hydration error state so aborted subtrees can be GC'd ([#120](https://github.com/nguyennhutien/csszyx/issues/120))
* **dynamic:** warn once when runtime injection grows without bound ([#120](https://github.com/nguyennhutien/csszyx/issues/120))
* **vscode:** drop debounced validation for documents closed mid-window ([#120](https://github.com/nguyennhutien/csszyx/issues/120))
* **runtime:** remember szcn ambiguity drops across registration batches ([#120](https://github.com/nguyennhutien/csszyx/issues/120))

### Performance

* **runtime:** memoize szcn and bucket the prefix table ([#120](https://github.com/nguyennhutien/csszyx/issues/120))
* **runtime:** memoize token classification and share the prefix buckets ([#120](https://github.com/nguyennhutien/csszyx/issues/120))
* **unplugin:** retain source text only while global-var mangling is on ([#120](https://github.com/nguyennhutien/csszyx/issues/120))
* **runtime:** bump szcn group generation only on real registry changes ([#120](https://github.com/nguyennhutien/csszyx/issues/120))

## [0.10.10](https://github.com/nguyennhutien/csszyx/compare/v0.10.9...v0.10.10) (2026-07-03)

### Features

* szs slot styling, engine order parity, and component typing docs ([#117](https://github.com/nguyennhutien/csszyx/issues/117))
* szs slot map styles a compound component's internal parts ([#117](https://github.com/nguyennhutien/csszyx/issues/117))

### Bug Fixes

* **compiler:** factor a hoisted nested conditional so all engines emit one order ([#117](https://github.com/nguyennhutien/csszyx/issues/117))

## [0.10.9](https://github.com/nguyennhutien/csszyx/compare/v0.10.8...v0.10.9) (2026-07-01)

### Features

* **mcp-server:** support --version/--help and document a stdio health probe ([#103](https://github.com/nguyennhutien/csszyx/issues/103))

### Bug Fixes

* **compiler:** expand a finite conditional nested in an sz value across all engines ([#103](https://github.com/nguyennhutien/csszyx/issues/103))
* **compiler:** babel expands a finite conditional nested in a color value ([#103](https://github.com/nguyennhutien/csszyx/issues/103))
* **compiler:** oxc expands a finite conditional nested in a value, matching rust ([#103](https://github.com/nguyennhutien/csszyx/issues/103))
* **core:** native engine joins parametric variants around a nested conditional ([#103](https://github.com/nguyennhutien/csszyx/issues/103))
* remove dead conditionals and suppress SonarCloud sz false positives ([#103](https://github.com/nguyennhutien/csszyx/issues/103))
* pin brace-expansion past the ReDoS advisory ([#103](https://github.com/nguyennhutien/csszyx/issues/103))
* suppress the string-sort SonarCloud false positive ([#103](https://github.com/nguyennhutien/csszyx/issues/103))
* **unplugin:** sort via a local helper so buildless tests still resolve ([#103](https://github.com/nguyennhutien/csszyx/issues/103))

## [0.10.8](https://github.com/nguyennhutien/csszyx/compare/v0.10.7...v0.10.8) (2026-06-29)

### Features

* hybrid-mangle safety, sz-forwarding type bridge, and DX/correctness fixes ([#101](https://github.com/nguyennhutien/csszyx/issues/101))
* **unplugin:** announce the active parser and surface oxc→Babel fallbacks ([#101](https://github.com/nguyennhutien/csszyx/issues/101))
* **cli:** add `csszyx check` to scan a whole project for sz key issues ([#101](https://github.com/nguyennhutien/csszyx/issues/101))
* **unplugin:** warn on hybrid-mangle hazards instead of shipping silently ([#101](https://github.com/nguyennhutien/csszyx/issues/101))
* **unplugin:** reserve class names from the mangler via production.mangleExclude ([#101](https://github.com/nguyennhutien/csszyx/issues/101))
* **cli:** add scan-collisions to surface mangle-token risks ([#101](https://github.com/nguyennhutien/csszyx/issues/101))
* **runtime:** bridge SzPropValue into SzInput so wrappers forward sz without a cast ([#101](https://github.com/nguyennhutien/csszyx/issues/101))

### Bug Fixes

* **cli:** migrate resolves the ambiguous `font` sz key by its value ([#101](https://github.com/nguyennhutien/csszyx/issues/101))
* **compiler:** omit the class attribute for an sz that lowers to zero classes ([#101](https://github.com/nguyennhutien/csszyx/issues/101))
* **unplugin:** rewrite ReDoS-prone regexes to linear time ([#101](https://github.com/nguyennhutien/csszyx/issues/101))
* **cli:** ignore dots in comments, url() and strings in scan-collisions ([#101](https://github.com/nguyennhutien/csszyx/issues/101))
* **unplugin:** guide the hybrid-mangle hotfix and rename-over-exclude order ([#101](https://github.com/nguyennhutien/csszyx/issues/101))
* **unplugin:** clarify the disable-mangle syntax and Turbopack scope ([#101](https://github.com/nguyennhutien/csszyx/issues/101))
* send the parser banner and scan hint to stderr, not stdout ([#101](https://github.com/nguyennhutien/csszyx/issues/101))
* **mcp-server:** resolve llms-full.txt from the monorepo source too ([#101](https://github.com/nguyennhutien/csszyx/issues/101))

## [0.10.7](https://github.com/nguyennhutien/csszyx/compare/v0.10.6...v0.10.7) (2026-06-26)

### Features

* **compiler:** locate unknown-sz-property warnings + DX/crash fixes from vui reports ([#98](https://github.com/nguyennhutien/csszyx/issues/98))
* **compiler:** locate the unknown-sz-property warning by file and line ([#98](https://github.com/nguyennhutien/csszyx/issues/98))
* **core:** locate unknown-sz-property warnings in the native Rust engine ([#98](https://github.com/nguyennhutien/csszyx/issues/98))
* **types:** add @csszyx/types/jsx-react as an alias of /jsx ([#98](https://github.com/nguyennhutien/csszyx/issues/98))

### Bug Fixes

* **runtime:** keep a BEM base class when its --modifier sibling is present ([#98](https://github.com/nguyennhutien/csszyx/issues/98))
* **mcp-server:** csszyx_validate flags removed boolean-sugar aliases ([#98](https://github.com/nguyennhutien/csszyx/issues/98))
* **unplugin:** never apply the mangle map in a dev server ([#98](https://github.com/nguyennhutien/csszyx/issues/98))
* **mcp-server:** resolve packaged llms-full.txt regardless of bundle layout ([#98](https://github.com/nguyennhutien/csszyx/issues/98))
* **unplugin:** only warn about a missing Tailwind entry after observing CSS ([#98](https://github.com/nguyennhutien/csszyx/issues/98))
* **compiler:** __szColorVar omits undefined/null instead of crashing ([#98](https://github.com/nguyennhutien/csszyx/issues/98))
* **compiler:** avoid polynomial-ReDoS regex when relativizing the warn path ([#98](https://github.com/nguyennhutien/csszyx/issues/98))
* **unplugin:** keep the CSS-variable mangle map in a dev server ([#98](https://github.com/nguyennhutien/csszyx/issues/98))

## [0.10.6](https://github.com/nguyennhutien/csszyx/compare/v0.10.5...v0.10.6) (2026-06-25)

### Features

* **runtime:** add public szr — the hand-written name for the _sz resolver ([#96](https://github.com/nguyennhutien/csszyx/issues/96))
* **unplugin:** degrade default rust parser to oxc when no native binary ([#96](https://github.com/nguyennhutien/csszyx/issues/96))

### Bug Fixes

* **unplugin:** szv-only safelist + native fallback, public szr resolver ([#96](https://github.com/nguyennhutien/csszyx/issues/96))
* **unplugin:** safelist a szv-only file's catalog (transformed=false) ([#96](https://github.com/nguyennhutien/csszyx/issues/96))

## [0.10.5](https://github.com/nguyennhutien/csszyx/compare/v0.10.4...v0.10.5) (2026-06-24)

### Features

* szv const-binding + non-static-key extraction, and szcn crash hardening ([#93](https://github.com/nguyennhutien/csszyx/issues/93))
* **compiler:** resolve a const-bound szv config and base/variants ([#93](https://github.com/nguyennhutien/csszyx/issues/93))

### Bug Fixes

* **compiler:** keep szv catalog when a config key is non-static ([#93](https://github.com/nguyennhutien/csszyx/issues/93))
* **runtime:** szcn must not crash on a broken decode map ([#93](https://github.com/nguyennhutien/csszyx/issues/93))
* **core:** Rust szv parity — resolve shorthand const + dedup catalog ([#93](https://github.com/nguyennhutien/csszyx/issues/93))

## [0.10.4](https://github.com/nguyennhutien/csszyx/compare/v0.10.3...v0.10.4) (2026-06-23)

### Features

* szcn directional override, szv prescan discovery, and path-based compileSources ([#91](https://github.com/nguyennhutien/csszyx/issues/91))
* **runtime:** szcn resolves directional shorthand/longhand spacing ([#91](https://github.com/nguyennhutien/csszyx/issues/91))
* **unplugin:** prescan files that declare szv, not just sz props ([#91](https://github.com/nguyennhutien/csszyx/issues/91))
* **compiler:** warn when an alignment prop gets a CSS-longhand value ([#91](https://github.com/nguyennhutien/csszyx/issues/91))
* **runtime:** extend szcn directional override to inset and rounded ([#91](https://github.com/nguyennhutien/csszyx/issues/91))
* **unplugin:** replace compilePackages with path-based compileSources ([#91](https://github.com/nguyennhutien/csszyx/issues/91))

## [0.10.3](https://github.com/nguyennhutien/csszyx/compare/v0.10.2...v0.10.3) (2026-06-23)

### Features

* **runtime:** szcn — mangle-aware className merge (+ docs table fix) ([#88](https://github.com/nguyennhutien/csszyx/issues/88))
* **runtime:** add mergeClasses for mangle-aware className override ([#88](https://github.com/nguyennhutien/csszyx/issues/88))

### Bug Fixes

* **docs:** render markdown tables (enable remark-gfm) ([#88](https://github.com/nguyennhutien/csszyx/issues/88))

## [0.10.2](https://github.com/nguyennhutien/csszyx/compare/v0.10.1...v0.10.2) (2026-06-22)

### Features

* compile workspace-package szv, szv validation, and the quiet warning gate ([#85](https://github.com/nguyennhutien/csszyx/issues/85))
* **unplugin:** prescan opted-in workspace package directories ([#85](https://github.com/nguyennhutien/csszyx/issues/85))
* **runtime:** validate szv config and selection with dev warnings ([#85](https://github.com/nguyennhutien/csszyx/issues/85))
* **unplugin:** add quiet option and route warnings through one gate ([#85](https://github.com/nguyennhutien/csszyx/issues/85))

## [0.10.1](https://github.com/nguyennhutien/csszyx/compare/v0.10.0...v0.10.1) (2026-06-22)

### Features

* **runtime:** partition an sz object with splitBoxSz ([#83](https://github.com/nguyennhutien/csszyx/issues/83))

## [0.10.0](https://github.com/nguyennhutien/csszyx/compare/v0.9.10...v0.10.0) (2026-06-21)

### ⚠ BREAKING CHANGES

* `fontWeight`→`weight`, `fontSize`→`text`, boolean value-sugar (`flex:true`/`absolute:true`/…)→value-keyed form, `_szIf`/`_szSwitch` removed (use plain JS), and the `sz` prop type is now closed (unknown keys are tsc errors). ([#66](https://github.com/nguyennhutien/csszyx/issues/66))

### Features

* single-way sz keys, splitBox nested routing, and security + DX hardening ([#66](https://github.com/nguyennhutien/csszyx/issues/66))

## [0.9.10](https://github.com/nguyennhutien/csszyx/compare/v0.9.9...v0.9.10) (2026-06-13)

### Features

* **types:** ship the SolidJS sz prop JSX augmentation ([#59](https://github.com/nguyennhutien/csszyx/issues/59))

### Bug Fixes

* **cli:** split the executable from the library entry ([#55](https://github.com/nguyennhutien/csszyx/issues/55))
* **cli:** point the turbopack verify script at the executable entry ([#55](https://github.com/nguyennhutien/csszyx/issues/55))
* **unplugin:** make the Turbopack prebuild requirement actionable ([#56](https://github.com/nguyennhutien/csszyx/issues/56))
* **unplugin:** stop the webpack load loader from capturing every module ([#57](https://github.com/nguyennhutien/csszyx/issues/57))
* **unplugin:** mangle Solid-compiled dynamic class expressions ([#58](https://github.com/nguyennhutien/csszyx/issues/58))
* **unplugin:** make stale Next safelist lock recovery single-winner ([#60](https://github.com/nguyennhutien/csszyx/issues/60))

## [0.9.9](https://github.com/nguyennhutien/csszyx/compare/v0.9.8...v0.9.9) (2026-06-12)

* **mcp-server:** add a package README and node engine, and cut the release ([4595027](https://github.com/nguyennhutien/csszyx/commit/4595027f96b56254325213c5374a8826212a05d3))

## [0.9.8](https://github.com/nguyennhutien/csszyx/compare/v0.9.7...v0.9.8) (2026-06-11)

### Bug Fixes

* **unplugin:** escape mangle-map JSON embedded in generated inline scripts ([#50](https://github.com/nguyennhutien/csszyx/issues/50))
* **unplugin:** complete the eval-wrap escaping of the embedded mangle map ([#52](https://github.com/nguyennhutien/csszyx/issues/52))

## [0.9.7](https://github.com/nguyennhutien/csszyx/compare/v0.9.6...v0.9.7) (2026-06-11)

### Bug Fixes

* **mcp-server:** upgrade the MCP SDK past its ReDoS advisory ([#46](https://github.com/nguyennhutien/csszyx/issues/46))

## [0.9.6](https://github.com/nguyennhutien/csszyx/compare/v0.9.5...v0.9.6) (2026-06-10)

### Bug Fixes

* **core:** compile static `sz` business logic at build time in the rust engine — trailing object overrides, static and conditional arrays, `dynamic()`/`szv()` catalogs (identifier-backed and numeric-keyed), `css` arbitrary properties, `text`/`leading` compounds, structured values such as gradients, and a static const spread beside one conditional prop (only the conditional stays runtime) ([#40](https://github.com/nguyennhutien/csszyx/issues/40))
* **compiler:** the same static-beside-conditional fix in the oxc path; the rust and oxc wrappers no longer run a secondary catalog pass ([#40](https://github.com/nguyennhutien/csszyx/issues/40))
* **unplugin:** key the transform cache on the native engine binary identity, so a rebuilt engine never serves stale transforms ([#40](https://github.com/nguyennhutien/csszyx/issues/40))
* **runtime:** concatenation helpers compose array and recursively nested inputs ([#40](https://github.com/nguyennhutien/csszyx/issues/40))

## [0.9.5](https://github.com/nguyennhutien/csszyx/compare/v0.9.4...v0.9.5) (2026-06-07)

### Features

* zero-friction csszyx setup (init types, MCP setup resource, docs) ([#38](https://github.com/nguyennhutien/csszyx/issues/38)) ([924b007](https://github.com/nguyennhutien/csszyx/commit/924b0075cdbcd5e87fb12ec08dbc6f8d3822b145))
* **cli:** `csszyx init` now adds `@csszyx/runtime` + `@csszyx/types` as direct dependencies and generates `csszyx-env.d.ts`, so the `sz` prop types work out of the box (no more "Property 'sz' does not exist") ([#38](https://github.com/nguyennhutien/csszyx/issues/38))
* **mcp-server:** add a `csszyx://setup` resource so AI tools wire csszyx correctly — direct runtime/types deps, the `sz` JSX types, and the Turbopack no-`as` rule ([#38](https://github.com/nguyennhutien/csszyx/issues/38))

## [0.9.4](https://github.com/nguyennhutien/csszyx/compare/v0.9.3...v0.9.4) (2026-06-07)

### Bug Fixes

* **unplugin:** csszyxTurbopack config/runtime defects + release-pipeline improvements ([#36](https://github.com/nguyennhutien/csszyx/issues/36)) ([0b16ed1](https://github.com/nguyennhutien/csszyx/commit/0b16ed1d5978c3bf4efa6eb12d636d537b0ac113))
* **unplugin:** default `csszyxTurbopack()` `config` to `{ mangleVars: false }` so it matches the `csszyx next prebuild` manifest hash — the Turbopack production build no longer fails the config-hash gate ([#36](https://github.com/nguyennhutien/csszyx/issues/36))
* **unplugin:** drop the broken `@csszyx/runtime` resolveAlias (a raw absolute path is treated as project-relative); the injected runtime import resolves when `@csszyx/runtime` is a direct dependency ([#36](https://github.com/nguyennhutien/csszyx/issues/36))

## [0.9.3](https://github.com/nguyennhutien/csszyx/compare/v0.9.2...v0.9.3) (2026-06-07)

### Features

* **unplugin:** Turbopack production-build support — csszyxTurbopack helper + @csszyx/runtime resolution ([#34](https://github.com/nguyennhutien/csszyx/issues/34)) ([412626e](https://github.com/nguyennhutien/csszyx/commit/412626e918a0717566ee1cb36be45b9b86d7b406))
* **unplugin:** add the `@csszyx/unplugin/next` `csszyxTurbopack()` config helper — emits the Turbopack `*.tsx` loader rule without `as` (a broad-glob `as` self-matches into `./X.tsx.tsx`) and aliases `@csszyx/runtime` ([#34](https://github.com/nguyennhutien/csszyx/issues/34))
* **unplugin:** declare `@csszyx/runtime` as a peer dependency so production Turbopack builds resolve the injected runtime helpers ([#34](https://github.com/nguyennhutien/csszyx/issues/34))

## [0.9.2](https://github.com/nguyennhutien/csszyx/compare/v0.9.1...v0.9.2) (2026-06-07)

### Features

* rust transform parity, new variants, and migrate/MCP tooling ([#32](https://github.com/nguyennhutien/csszyx/issues/32)) ([40ca7d4](https://github.com/nguyennhutien/csszyx/commit/40ca7d4047ef64e29031f3deff5073af7f0bc6c7))
* **compiler:** recognize forced-colors, starting, and inert variants ([#32](https://github.com/nguyennhutien/csszyx/issues/32))
* **mcp-server:** expose parametric variants and refresh prompt examples ([#32](https://github.com/nguyennhutien/csszyx/issues/32))

### Bug Fixes

* **core:** emit bare display/position/visibility utilities in the rust path ([#32](https://github.com/nguyennhutien/csszyx/issues/32))
* **core:** escape spaces in arbitrary values in the rust path ([#32](https://github.com/nguyennhutien/csszyx/issues/32))
* **core:** lower color-opacity objects in the rust path ([#32](https://github.com/nguyennhutien/csszyx/issues/32))
* **core:** lower isolation to the bare isolate utility in the rust path ([#32](https://github.com/nguyennhutien/csszyx/issues/32))
* **core:** lower bare numeric fractions in the rust path ([#32](https://github.com/nguyennhutien/csszyx/issues/32))
* **core:** kebab-case unknown property keys in the rust path ([#32](https://github.com/nguyennhutien/csszyx/issues/32))
* **core:** lower supports, data, and not variants in the rust path ([#32](https://github.com/nguyennhutien/csszyx/issues/32))
* **core:** lower group, peer, has, and aria variants in the rust path ([#32](https://github.com/nguyennhutien/csszyx/issues/32))
* **core:** split static class attributes into individual tokens ([#32](https://github.com/nguyennhutien/csszyx/issues/32))
* **cli:** recognize transition and group/peer markers in migrate ([#32](https://github.com/nguyennhutien/csszyx/issues/32))
* **cli:** report component classNames kept by migrate separately ([#32](https://github.com/nguyennhutien/csszyx/issues/32))
* **cli:** surface unrecognized classes from skipped dynamic patterns ([#32](https://github.com/nguyennhutien/csszyx/issues/32))
* **cli:** read the CLI version from the package manifest at runtime ([#32](https://github.com/nguyennhutien/csszyx/issues/32))

## [0.9.1](https://github.com/nguyennhutien/csszyx/compare/v0.9.0...v0.9.1) (2026-06-05)

### Features

* **cli:** add Next.js Turbopack prebuild and safelist watcher commands ([590deb2](https://github.com/nguyennhutien/csszyx/commit/590deb291953b3ce9a9f46ac584b70b5bdc5b9f9))
* **compiler:** add opt-in dynamic CSS variable mangling and global token aliases ([590deb2](https://github.com/nguyennhutien/csszyx/commit/590deb291953b3ce9a9f46ac584b70b5bdc5b9f9))
* **compiler:** add Tailwind v4.3 utilities and variants ([590deb2](https://github.com/nguyennhutien/csszyx/commit/590deb291953b3ce9a9f46ac584b70b5bdc5b9f9))
* **unplugin:** support Next.js 16 Turbopack compile and safelist workflows ([590deb2](https://github.com/nguyennhutien/csszyx/commit/590deb291953b3ce9a9f46ac584b70b5bdc5b9f9))

### Bug Fixes

* **cli:** canonicalize conflicting display utilities during Tailwind migrations ([590deb2](https://github.com/nguyennhutien/csszyx/commit/590deb291953b3ce9a9f46ac584b70b5bdc5b9f9))
* **release:** publish the Svelte and Vue adapters required by unplugin ([590deb2](https://github.com/nguyennhutien/csszyx/commit/590deb291953b3ce9a9f46ac584b70b5bdc5b9f9))
* **runtime:** load the current hydration map script with legacy fallback ([590deb2](https://github.com/nguyennhutien/csszyx/commit/590deb291953b3ce9a9f46ac584b70b5bdc5b9f9))
* **security:** harden template scanners, file snapshots, and packaging inputs ([590deb2](https://github.com/nguyennhutien/csszyx/commit/590deb291953b3ce9a9f46ac584b70b5bdc5b9f9))
* **vite:** support Tailwind v4.3 resolver options on Vite 8 ([590deb2](https://github.com/nguyennhutien/csszyx/commit/590deb291953b3ce9a9f46ac584b70b5bdc5b9f9))

### Performance

* **cli:** replace Babel traversal in Tailwind migration ([590deb2](https://github.com/nguyennhutien/csszyx/commit/590deb291953b3ce9a9f46ac584b70b5bdc5b9f9))
* **unplugin:** batch Rust prescan transforms ([590deb2](https://github.com/nguyennhutien/csszyx/commit/590deb291953b3ce9a9f46ac584b70b5bdc5b9f9))

## [0.9.0](https://github.com/nguyennhutien/csszyx/compare/v0.8.0...v0.9.0) (2026-05-24)

### ⚠ BREAKING CHANGES

* **unplugin:** build.parser default is now "rust". Set build.parser: "oxc" or CSSZYX_PARSER=oxc to keep the previous JavaScript parser path. Missing native binaries on unsupported platforms surface CsszyxNativeUnavailableError with parser-fallback guidance.

### Features

* **unplugin:** flip default parser from oxc to rust ([#28](https://github.com/nguyennhutien/csszyx/issues/28)) ([f6b596c](https://github.com/nguyennhutien/csszyx/commit/f6b596c0a2a0e9848a207d93088b2c5bc638341d))

## [0.8.0](https://github.com/nguyennhutien/csszyx/compare/v0.7.0...v0.8.0) (2026-05-17)

### ⚠ BREAKING CHANGES

- **The default source parser is now oxc-parser + magic-string** (was Babel). No action needed for most projects — produced class names and source maps are byte-identical to Babel output.

  Two operator-visible behavior changes:
  1. **Surgical source preservation.** Whitespace, parentheses, and JSX destructuring that Babel's code generator would have stripped are now preserved verbatim. First-build diffs after upgrade may show original formatting returning. This is intentional — see Phase D rationale in the project roadmap.
  2. **Fallback engaged on unexpected oxc failures.** If oxc throws on a file (parser error, unsupported pattern), the unplugin logs `[csszyx] oxc parser fell back to Babel for ...` and re-runs through Babel. No build break — worth grepping CI logs after upgrade to surface coverage gaps.

  **Opting out:**
  - Per project: set `build.parser: 'babel'` in your csszyx config.
  - Per build: set `CSSZYX_PARSER=babel` in the build environment.

  Both paths route prescan, transform, and HMR discovery through Babel exactly as before this release. Babel removal is not in v0.8.0 scope — `@babel/*` packages remain shipped for the fallback path.

### Features

- default source parser to oxc + build pipeline modernization ([#23](https://github.com/nguyennhutien/csszyx/issues/23)) ([64f32ae](https://github.com/nguyennhutien/csszyx/commit/64f32ae58a1ba1f7eb234c256db370d5c85c6366))

### Bug Fixes

- post-merge CI failures (types dts bundling + Lint job pre-build) ([#24](https://github.com/nguyennhutien/csszyx/issues/24)) ([d0e7a40](https://github.com/nguyennhutien/csszyx/commit/d0e7a40561d58a830d81d158df9321b0514c0486))

## [0.7.0](https://github.com/nguyennhutien/csszyx/compare/v0.6.2...v0.7.0) (2026-05-15)

### Features

- **unplugin:** RSC boundary guard — fail build when csszyx runtime helpers leak into Server Components (direct imports + local import graph traversal) ([#21](https://github.com/nguyennhutien/csszyx/pull/21))
- **compiler:** AST budget guard caps transform input at 50k nodes, fails fast on hostile payloads ([#21](https://github.com/nguyennhutien/csszyx/pull/21))

### Bug Fixes

- **runtime:** separate recovery-manifest checksum from mangle-map checksum (fixes hydration verifier conflating the two) ([#21](https://github.com/nguyennhutien/csszyx/pull/21))

### Security

- devcontainer isolates AI credentials — SSH agent strip + GIT*SSH_COMMAND wrapper-only + filesystem cleanup of /root/.ssh/id*\* ([#21](https://github.com/nguyennhutien/csszyx/pull/21))
- AI commit policy — unsigned commits allowed, push remains the human checkpoint via host SSH agent forwarding ([#21](https://github.com/nguyennhutien/csszyx/pull/21))
- CODEOWNERS routing + npm-publish environment gate ([#21](https://github.com/nguyennhutien/csszyx/pull/21))

## [0.6.2](https://github.com/nguyennhutien/csszyx/compare/v0.6.1...v0.6.2) (2026-05-08)

### Bug Fixes

- **release:** redirect changelog paths to umbrella + add node-workspace plugin ([#10](https://github.com/nguyennhutien/csszyx/issues/10)) ([91d2144](https://github.com/nguyennhutien/csszyx/commit/91d21447f76228f0beaf203c4d8e4d8b2239f9d3))

## [0.6.1](https://github.com/nguyennhutien/csszyx/compare/v0.6.0...v0.6.1) (2026-05-08)

### Bug Fixes

- v0.6.1 — clean stale legacy recovery refs + backfill changelog ([#8](https://github.com/nguyennhutien/csszyx/issues/8)) ([8efe58f](https://github.com/nguyennhutien/csszyx/commit/8efe58f642b10ba2a573f2133c74fb5e5af55878))

## 0.6.0

### ⚠️ Breaking Changes

- **types:** remove legacy `autoInjectRecovery` + `allowCSRRecovery` from `DevelopmentConfig`. Recovery is now controlled per-element via the `szRecover` JSX attribute (`"csr"` or `"dev-only"`). The runtime-level `allowCSRRecovery` option in `RuntimeConfig` (passed to `initRuntime`) remains available.

### ✨ Features

- **compiler:** AST budget guard — aborts traversal at 50k nodes per file with `ASTBudgetExceededError`.
- **compiler:** make AST budget configurable via `build.astBudgetLimit` plugin option.
- **compiler:** emit recovery tokens from `szRecover` JSX attributes (deterministic 12-hex SHA-256 of `filename:line:column:elementType`).
- **unplugin:** aggregate recovery tokens across all transformed files and inject `__SZ_RECOVERY_MANIFEST__` script in HTML.
- **unplugin:** strip `szRecover='dev-only'` tokens from production manifest.

### 🐛 Bug Fixes

- **unplugin:** strip `path` field from production recovery manifest (avoid leaking source layout).
- **ci:** serialize `@csszyx/core` build/test to avoid `wasm-pack` race.
- **vscode-release:** use `package.json` version for artifact name.

### 🔧 Internals

- **ci:** publish to npm with `--provenance` (OIDC attestation).
- **ci:** migrate from changesets to release-please for automated version + changelog.

## 0.5.0

### Minor Changes

- 9385bd5: ### `csszyx/browser` — standalone IIFE runtime for vanilla HTML

  A new sub-path bundles a self-contained runtime that processes `sz="..."`
  attributes in plain HTML pages, no bundler required. Drop a single
  `<script>` tag from unpkg or jsdelivr and start writing `sz` attributes
  directly in `.html` files:

  ```html
  <script src="https://unpkg.com/@tailwindcss/browser@4"></script>
  <script src="https://unpkg.com/csszyx@0.5.0"></script>

  <body sz="{ p: 8, bg: 'slate-950' }">
    <h1 sz="{ text: '4xl', color: 'blue-500' }">Hello csszyx</h1>
  </body>
  ```

  The runtime walks the DOM on load, compiles each `[sz]` element into
  Tailwind classes, and installs a `MutationObserver` so dynamically-added
  elements are processed automatically. CSP-safe (no `eval`/`new Function`).

  **`package.json` changes for CDN auto-discovery:**
  - `unpkg` field → `./dist/browser.iife.js`
  - `jsdelivr` field → `./dist/browser.iife.js`
  - New `./browser` entry in `exports`

  See the new [CDN — Vanilla HTML](https://csszyx.com/docs/cdn-html/) guide
  for full usage including anti-FOUC, version pinning, and offline use.

  ### `@csszyx/vscode` — full HTML attribute support

  The extension now provides autocomplete, hover, and syntax highlighting
  for `sz="..."` attributes in `.html` files (previously JSX/TSX only).
  Both explicit (`sz="{ p: 4 }"`) and implicit (`sz="p: 4, bg: 'red-500'"`)
  syntax forms are supported. Pairs naturally with the new `csszyx/browser`
  runtime — author with full IntelliSense, ship via CDN.

### Patch Changes

- Updated dependencies [9385bd5]
  - @csszyx/compiler@0.5.0
  - @csszyx/runtime@0.5.0
  - @csszyx/core@0.5.0
  - @csszyx/types@0.5.0
  - @csszyx/unplugin@0.5.0
  - @csszyx/dynamic@0.5.0

## 0.4.0

### Minor Changes

- ce9f07f: v0.4.0 — @csszyx/dynamic, MCP server, VS Code extension, migration CLI, compiler hardening.

  ### ⚠️ Breaking Changes
  - **compiler:** `scale3d` and `translate3d` boolean shorthands removed. Use the string form on `scale` / `translate` instead.

    **Migration:**

    ```diff
    - sz={{ scale3d: true }}
    + sz={{ scale: '3d' }}

    - sz={{ translate3d: true }}
    + sz={{ translate: '3d' }}
    ```

  ### ✨ New Packages
  - **`@csszyx/dynamic`** — runtime CSS injection engine. Delta-injects only styles not already in the pre-built stylesheet.
    - API: `dynamic(sz)`, `preloadManifest(url)`, `cleanup()`.
    - 3-layer architecture: manifest (O(1) class lookup) → generator (Tailwind v4 CSS-variable patterns) → injector (21-tier `CSSStyleSheet` for correct cascade).
    - SSR-safe: returns class names only on the server, no CSSOM access.
    - React integration via `@csszyx/dynamic/react` — `useSz()` hook with StrictMode-safe deferred cleanup, `sz` alias, `CsszyxProvider` for custom manifest URLs.
    - Accepts both mutable `SzObject` and `as const` (`ReadonlySzObject`) inputs — no `as any` workaround needed.
  - **`@csszyx/mcp-server`** — Model Context Protocol server for AI assistants (Claude Desktop, Cursor, Copilot). Transport: stdio.
    - **Tools (7):** `sz_lookup`, `sz_reverse`, `sz_expand`, `sz_batch`, `sz_migrate`, `sz_theme`, `sz_validate`.
    - **Resources (3):** `csszyx://docs/sz-props`, `csszyx://docs/variants`, `csszyx://llms-full`.
    - **Prompts (2):** `review-sz-usage`, `migrate-tailwind-component`.
  - **VS Code extension** (`@csszyx/vscode`, marked `private` for now — marketplace publish tracked separately).
    - Completions: key + value (variant-aware depth-1 vs depth-2), boolean shorthands, known variants.
    - Hover: inline CSS preview via sandboxed evaluation of the sz object.
    - Diagnostics: unknown prop warnings with `SUGGESTION_MAP` hints (e.g. `padding` → "Did you mean `p`?"), 300 ms debounce, toggleable via `csszyx.enableDiagnostics`.
    - TextMate grammar injected into `tsx` / `ts` / `jsx` / `js` / `html` scopes.
    - Zero-Babel: uses `@csszyx/compiler/browser` subpath — 85 KB CJS bundle.

  ### 🔧 Compiler

  **New subpath exports (consumer-facing):**
  - **`@csszyx/compiler/browser`** — pure JS transform, no Babel / WASM dependency. Points directly at `src/transform-core.ts`; requires a bundler-aware consumer (Vite, webpack, esbuild, tsc). Used by `@csszyx/dynamic`, the VS Code extension, and the runtime lite bundle.
  - **`@csszyx/compiler/color-var`** — standalone 309 B export of the `__szColorVar` helper. Single source of truth, inlined into `@csszyx/runtime`'s lite bundle to prevent drift.

  **Features:**
  - `css: {}` sub-prop — arbitrary CSS escape hatch (e.g. `css: { display: 'grid' }`). Replaces the internal `NEEDS_ARBITRARY_PROPERTY` mechanism.
  - Build-time ternary literal compilation: `sz={{ p: isLg ? 8 : 4 }}` → `p-8` or `p-4`.
  - Build-time variable and spread resolution with a dev-mode safety guard.
  - Dev-mode runtime-fallback diagnostics: when sz cannot be compiled statically, the compiler explains why and suggests `szv` or `dynamic()`.
  - New props: `animationDelay`, `insetRing` / `insetRingColor` (Tailwind v4.2).
  - New exports for tooling: `PROPERTY_MAP`, `KNOWN_VARIANTS`, `BOOLEAN_SHORTHANDS`, `SUGGESTION_MAP`, `ReadonlySzObject`, `ReadonlySzValue`.

  **Fixes:**
  - Variant prefix propagation to arbitrary-value `filter` / `dropShadow` / `ease` / `animate` / `origin` classes (e.g. `hover:drop-shadow-[...]` now correctly keeps the `hover:` prefix).
  - Hex / rgb / hsl color opacity wrapping: `{ color: '#0d0d12', op: 90 }` → `bg-[#0d0d12]/90`.
  - Opacity formatter: sub-half-step decimals (`0.05`) use `/[0.05]`; integer and half-step use `/50`.
  - CSS variable in color-object form now wraps in `()`.
  - `bgRepeat` `x` / `y` / `repeat-x` / `repeat-y` normalized to `bg-repeat-x` / `bg-repeat-y`.
  - `content` double-quote form normalized to single-quote (Tailwind convention).
  - `translate` shorthand, bg variant prefix, nested spread resolution.
  - User-provided `[]` brackets on sz arbitrary values are now stripped (compiler auto-wraps).
  - `SpacingScale` and `FractionValue` type expansion for Tailwind v4.
  - `browser.d.ts` stub added for `moduleResolution: node` consumers of `@csszyx/compiler/browser`.

  **Removed:**
  - `scale3d` / `translate3d` boolean shorthands (see Breaking Changes).
  - Duplicate transform props.

  ### 🔌 Unplugin
  - **Attribute merging** — sz prop merges cleanly with an existing `className` attribute.
  - **Theme auto-scan** — reads Tailwind `@theme` CSS blocks, generates `.csszyx/theme.d.ts` for IntelliSense on custom design tokens; warns in dev if `tsconfig.json` is missing the entry.
  - **HMR incremental class discovery** — only re-scans changed files in dev mode.
  - **Mangling hardening** (all 3 passes):
    - Pass 1: handle escaped quotes in class string literals.
    - Pass 2: balanced-paren scanner (handles nested template literals).
    - Pass 3: mangle after `&&` operators + SSR template-literal quasi form; merges auto-injected runtime helpers into the existing `@csszyx/runtime` import instead of duplicating.
  - **Webpack dev mode:** class mangling skipped entirely (avoids source-map corruption); mangle-map `"` escaped inside `eval()`-wrapped modules to prevent `SyntaxError: missing ) after argument list`.
  - **SSR regex fix** — handles unminified `className: \`...\`` template-literal form.
  - **HeroSection production mangling fix** — specific regex edge case repaired.

  ### 🛠️ CLI (`@csszyx/cli`)

  **New migrate commands:**
  - `csszyx migrate <path>` — now with HTML file support (`class=` → `sz=`).
  - `csszyx migrate audit <path>` — static analysis; classifies sz fallbacks as static (inline-able), dynamic (needs `szv` / `dynamic()`), or unknown.
  - `csszyx migrate resolve-todos` — resolves TODO markers left by a prior migration.
  - `csszyx migrate inject-todos` — inserts TODO markers for items that need manual review.

  **New flags:** `--braces`, `--no-fouc`, `--inject-runtime (local|cdn)`, `--cdn-url`, `--local-path`.

  **Other:**
  - `customMap` support — maps legacy class strings to sz prop equivalents.
  - Two-pass `injectTodos` workflow (auto + manual review round).
  - Reverse migration normalizes `content` strings to double-quote form.
  - Type generator — produces TypeScript types from `PROPERTY_MAP` for IDE support.
  - `transform-gpu` / `cpu` / `none` moved from boolean map to value map in reverse-map.
  - Arbitrary bracket opacity values (`[0.05]`) now parse to numbers in class-parser.

  ### 📦 Runtime
  - **Lite bundle auto-gen** — `__szColorVar` moved from `runtime/src/lite.ts` (manual copy) to `@csszyx/compiler/color-var` (single source of truth). `tsup noExternal` inlines it at build time — `dist/lite.js` has zero runtime dependency on `@csszyx/compiler`.
  - **Browser-safe internals** — runtime internal imports switched to `@csszyx/compiler/browser` (pure JS, no Babel / WASM).
  - **New `variants` entry** — small helper for variant composition.

  ### 📖 Docs
  - **Landing page** — hero animation, Delta architecture section, benchmarks, Pagefind full-text search modal.
  - **Reference docs for 16 sz prop categories** — layout, spacing, typography, colors, borders, effects, filters, transforms, transitions, animations, interactivity, SVG, tables, flexbox/grid, backgrounds, misc — each with `PropTable` and live preview.
  - **Guide pages:** installation, sz-props, variants, SSR, reusing styles, `szv`, `dynamic()`, migrate CLI, MCP server, VS Code extension.
  - **AI-discovery files** — `llms.txt` / `llms-full.txt` fully regenerated from `scripts/gen-llms.mjs` + spec snippets for transforms, filters, backgrounds, and new props.

  ### 🧪 Testing & CI
  - **`scripts/extract-corpus.ts`** — extracts Tailwind class strings from real-world component libraries (Catalyst, Flowbite, Radix, shadcn, Tremor) into `scripts/corpus/`.
  - **`scripts/check-corpus.ts`** + `pnpm corpus:check` — round-trip validator (migrate → compile → diff). Added as a CI gate.
  - **`property-map-coverage.test.ts`** — fails if any `PROPERTY_MAP` key has no test.
  - **`docs-proptable-sync.test.ts`** — fails if compiler exports drift from reference docs.
  - **E2E suite (23 Playwright tests):** 5 vite-react, 6 `@csszyx/dynamic`, 5 Next.js SSR (hydration checksum, mangle map, edge runtime), 7 edge-case tests.
  - **Test counts:** compiler 2362, unplugin 173, runtime 104, dynamic 114, mcp-server 35, CLI 409, core (WASM) 12.

  ### 🧹 Release & Tooling
  - `@csszyx/vscode` marked `private: true` to prevent accidental npm publish.
  - `eslint.config.js` now ignores `.pnpm-store/` (prevents spurious `jsonc/key-spacing` noise when the pnpm store is inside the repo).
  - `scripts/changeset-auto.mjs` (`pnpm changeset:auto`) — new helper that parses Conventional Commits since the last tag into a draft changeset. Assistive only — the developer still reviews and edits before committing.
  - Devcontainer (Node 22, pnpm 10, Rust + wasm-pack) + `.mise.toml` / `.nvmrc` / `.tool-versions` for reproducible toolchain pinning (local + Cloudflare Pages).
  - CI: pnpm bumped to v10, Node to v22; `wasm-pack` installed via `init.sh` for speed; Rust + wasm-pack added to the lint job.

### Patch Changes

- @csszyx/compiler@0.4.0
- @csszyx/runtime@0.4.0
- @csszyx/core@0.4.0
- @csszyx/types@0.4.0
- @csszyx/unplugin@0.4.0
- @csszyx/dynamic@0.4.0

## 0.3.1

### Patch Changes

- **fix(compiler):** `color` + `leading` props no longer merge into an invalid `text-color/leading` shorthand — the text/leading shorthand regex is now restricted to font-size suffixes only.
- **fix(compiler):** `content` (CSS content property) and `alignContent` (align-content layout) are now separate handlers — previously both mapped to `content-*` causing a naming collision. A single sz object can now express both simultaneously.

## 0.3.0

### Minor Changes

- feat(compiler): add sz props — scheme, fieldSizing, rotateX/Y/Z, skewX/Y, proseInvert; improve arbitrary value and negative number handling

  fix(unplugin): resolve class mangling collision — negative lookahead prevents re-encoding of already-mangled symbols; Babel piggyback prescan eliminates false positives from JSDoc and string literals

  feat: add @csszyx/vars package — low-level CSS custom property helpers (applySzVars, patchSzVars for vanilla JS; useSzVars hook via @csszyx/vars/react)

### Patch Changes

- @csszyx/compiler@0.3.0
- @csszyx/runtime@0.3.0
- @csszyx/core@0.3.0
- @csszyx/types@0.3.0
- @csszyx/unplugin@0.3.0
- @csszyx/vars@0.3.0

## 0.2.0

### Minor Changes

- Add 21 Tailwind v4.2 logical/block props: pbs/pbe, mbs/mbe, blockSize/inlineSize families,
  insetS/E/Bs/Be, borderBs/Be, scrollPbs/Pbe/Mbs/Mbe, fontFeatures. New color names: mauve,
  olive, mist, taupe. The `start`/`end` props now emit `inset-s-*`/`inset-e-*` (TW v4.2
  deprecation; CSS output unchanged).

### Patch Changes

- Updated dependencies
  - @csszyx/compiler@0.2.0
  - @csszyx/runtime@0.2.0
  - @csszyx/core@0.2.0
  - @csszyx/types@0.2.0
  - @csszyx/unplugin@0.2.0

## 0.1.3

### Patch Changes

- Strict color string validation — zero mismatch between TypeScript and Rust.
  String slash opacity (`bg: 'blue-500/20'`) now warns and is suppressed; use
  object form `{ bg: { color: 'blue-500', op: 20 } }` instead.
- `needs_brackets()` in Rust core expanded to match TypeScript exactly: added
  `ch`, `dvh`, `dvw`, `rad`, `turn`, `fr` units and color function prefixes
  (`rgb`, `hsl`, `oklch`, etc.).
- Removed redundant `| (string & {})` union on `bg` type in `sz-props.ts`.

## 0.1.2

### Patch Changes

- `csszyx` README: corrected architecture diagram, feature list, and usage examples.
- `@csszyx/unplugin` README: fixed plugin setup instructions and configuration options.
- `@csszyx/core` README: updated WASM API documentation and build instructions.

## 0.1.1

### Minor Changes

- CSS variable type hints for ambiguous properties — `fontFamily: '--var'` now
  emits `font-(family-name:--var)`, `fontWeight: '--var'` emits
  `font-(weight:--var)`, `text: '--var'` emits `text-(length:--var)`.
- Text/leading shorthand merge — `{ text: 'lg', leading: 7 }` compiles to `text-lg/7`.
- `insetShadowColor` property mapping (`inset-shadow-{color}`).

### Breaking Changes

- `text` key restricted to font-size only. Use `color` for text color, `textAlign`
  for alignment.
- `border` key restricted to width only. Use `borderColor` for border colors.
- `font` catch-all key removed. Use `fontWeight` or `fontFamily`. Using `font`
  now emits a dev warning.

## 0.1.0

### Minor Changes

- Initial public release.
- Build-time `sz` prop transform → Tailwind class strings via `@csszyx/unplugin`
  (Vite + Webpack + esbuild).
- Runtime helpers: `_sz`, `_szIf`, `_szSwitch`, `_szMerge`.
- SSR hydration safety: SHA-256 checksum verification via `@csszyx/core` WASM.
- Production class name mangling: reversed tier encoding (`p-4` → `z`).
- Full TypeScript types with autocomplete for all ~200 `sz` props.
- Tailwind CSS v4 compatibility (JIT engine).
