import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';

import { buildSync } from 'esbuild';

import ts from 'typescript';

import { cdnBuildOptions, INSTALLED_RESOLUTION } from '../packages/csszyx/cdn-build.mjs';
import { browserSourceFiles } from './diagnostics/browser-sources.mjs';
import * as registry from './diagnostics/registry.mjs';
import { browserDiagnostics, EDITOR_IDS } from './gen-diagnostic-codes.mjs';

/**
 * Size gate for the JS that ships to end users. Bytes are the one performance
 * metric here that is fully deterministic — the same build produces the same
 * gzip total on any machine — so unlike wall-clock timing (see tdd.md TDD-6)
 * this can be a hard merge gate with zero flake risk.
 *
 * Three JS surfaces are guarded, each one code a user's bundler pulls into the
 * browser bundle:
 * - `@csszyx/runtime` exports — the `_sz`/`szv` helper layer every app imports.
 * - `@csszyx/dynamic` exports — the runtime dynamic-styling layer.
 * - `@csszyx/compiler` `./browser` entry — `@csszyx/dynamic` imports it at
 *   runtime. The rest of the compiler is build-time code that never leaves the
 *   dev machine.
 *
 * Each is measured as an app ships it (`kind: 'app-bundle'`): the export entries
 * bundled with esbuild, tree-shaken, minified, `process.env.NODE_ENV` defined as
 * `"production"`, then gzipped — the method size-limit uses. The other
 * `@csszyx/*` packages stay external so each budget counts its own code once.
 * Until 2026-10-01 this gzipped the package's `dist` files as published, which
 * counted comments and development-only warnings that no production app
 * downloads; the notes on the runtime budget below kept saying "package weight
 * only, not app weight" because the number measured the wrong thing. The
 * install-size question that method answered is the wasm budget's job, the
 * one artifact where package weight is what users pay.
 *
 * The same bundles are measured a second time with Vite (`vite` on each
 * app-bundle budget, `checkViteBudgets`), the bundler most apps ship csszyx
 * with. Totals differ from esbuild's by 0.1 to 3 percent (the runtime most,
 * 15,686 against 16,170 on 2026-10-19), and where a module lands moves gzip
 * by tens of bytes, which the two bundlers do not lay out alike: the same day
 * a chunk-order change measured 8 bytes under its baseline in esbuild and 19
 * over in Vite. The lane adds ~0.35 s to the gate (17 Vite builds).
 *
 * Every app-bundle budget carries two kinds of ceiling. `maxGzipBytes` caps
 * the union of its entries — what an app that imports all of them ships, and
 * the bundle whose console messages are checked. `entryBudgets` caps each
 * export subpath bundled on its own, the way size-limit lists one check per
 * entry: an app that imports only `@csszyx/runtime/lite` pays for `/lite`, and
 * a heavy import added to a light entry hides inside the union, which the
 * largest entry already dominates (the 13 KB browser transform landing in a
 * 400-byte entry moves the union by little and the entry by 30x). Every
 * runtime subpath in scope needs a budget and every budget a subpath, so a new
 * export cannot ship unmeasured. Scope is every JS export minus the ones a
 * budget names in `excludeSubpaths` — an exclusion list, never an inclusion
 * one, so a subpath added to `exports` is measured until someone decides in
 * this file that it never reaches a browser. The union stays because it is the one
 * bundle that holds every message the package can print, and because the
 * entries' headrooms add up: each entry can grow ~300 bytes and still pass.
 *
 * A fourth kind prices code that never reaches a browser but runs at the
 * start of every build: `kind: 'node-entry'` sums the gzip bytes of the files
 * a Node process loads when it imports one export subpath (or runs one `bin`),
 * the entry and every file it reaches through a static import. Node compiles each of them whole
 * before the first call returns, so a heavy import added to a build-time
 * entry is start-up time for every build, dev server and CLI run.
 *
 * A fifth, `kind: 'installed-app'`, bundles the csszyx packages together the
 * way an app that installed them gets them, each from its built `dist` and
 * the compiler in once, so a chunk layout that only shows when the packages
 * meet is measured somewhere.
 *
 * Budgets are absolute gzip byte ceilings committed here, not diffs against a
 * stored baseline — nothing external to fetch, nothing that can go stale.
 * Crossing one is a one-line change to the number below plus a sentence in the
 * PR explaining the growth. Set them ~300 gzip bytes above a measurement,
 * or 2% for a Node entry over 30 KB: wide enough that legitimate small growth
 * does not thrash the number, tight enough that silently swallowing a 30KB
 * dependency fails.
 */

/**
 * The sources of one package that a browser bundle can hold.
 *
 * @param {string} name - The package's directory under `packages/`.
 * @returns {Set<string>} The files, repository-relative.
 */
function sourcesOf(name) {
    return new Set(
        [...browserSourceFiles()].filter(file => file.startsWith(`packages/${name}/src/`)),
    );
}

/** Gzip ceilings per user-shipped surface, set the usual ~300 bytes above a
 * measurement. Re-measure with `pnpm check:package-size` after a build.
 *
 * The JS budgets were re-based 2026-10-01 when the measurement moved from the
 * published `dist` text to the production app bundle. Their history before
 * that — every raise and the reason for it — is in git, against a number that
 * also counted comments and development-only warning text: 28,300 / 15,360 /
 * 24,576 then, against 15,447 / 10,626 / 14,376 measured the new way the same
 * day, after the compiler's warnings moved behind a `NODE_ENV` check a bundler
 * folds and with peer dependencies left to the app. */
export const SIZE_BUDGETS = [
    {
        name: '@csszyx/runtime app bundle',
        kind: 'app-bundle',
        target: 'packages/runtime',
        // Raised from 15,750 on 2026-10-08, measured 15,851: `splitBox` and
        // `splitBoxSz` gained the box roles of nine special keys, the
        // `content-<keyword>` alignment tokens, and `css` kept whole on the
        // fallback node. Budget set the usual ~300 above the measurement.
        //
        // Raised from 16,150 on 2026-10-17, measured 16,152: the async
        // mangle check finds its map on the page or in the bundle, says why
        // every `false` happened, and fails a census the page carries but
        // cannot read instead of reading past it to the bundle's map.
        //
        // Lowered from 16,450 on 2026-10-20, measured 15,689 (16,170 before):
        // its production lines print their code and args instead of the
        // sentence (ADR 0031), and the development ones are the registry's
        // templates, which a production build drops. Budget the usual ~300
        // above.
        //
        // Lowered from 16,000 on 2026-10-20, measured 15,547 (15,744 before):
        // the errors it throws carry their code and throw the compact line in
        // production instead of the sentence (`lowering-not-loaded`,
        // `runtime-prefix-conflict`, `web-crypto-unavailable`).
        maxGzipBytes: 15_850,
        // Measured 2026-10-08, after those roles: 15,417 / 426 / 1,359 / 434 /
        // 8,144 / 1,082. `.` raised from 15,700 on 2026-10-17, measured 15,721,
        // for the same check, and lowered from 16,000 on 2026-10-20, measured
        // 15,250, with the union. The other entries measured 426 / 1,366 / 434
        // / 8,153 / 1,096 that day: each module that reports keeps a bare
        // import of `@csszyx/compiler/report`, external here, which an app
        // that bundles the compiler drops (`sideEffects: false`).
        //
        // `.` lowered from 15,550 and `./merge` from 1,400 on 2026-10-20 with
        // the union, measured 15,064 and 1,030 (15,307 and 1,137 before), the
        // others 477 / 1,308 / 463 / 8,160: `./lite` and `./lowering` grew by
        // a bare import of `@csszyx/compiler/errors` each, external here.
        entryBudgets: {
            '.': 15_400,
            './lite': 750,
            './core': 1_650,
            './lowering': 750,
            './split': 8_450,
            './merge': 1_350,
        },
        // The same bundles built by Vite (see `checkViteBudgets`), measured
        // 2026-10-19: 15,686, then 15,376 / 464 / 1,362 / 515 / 8,059 / 996.
        // Each the usual ~300 above, rounded up to 50. The union and `.`
        // lowered on 2026-10-20 with the esbuild ones, measured 15,331 and
        // 15,014.
        //
        // Lowered on 2026-10-20 with the thrown errors' compact lines,
        // measured 15,088, then 14,693 / 478 / 1,264 / 530 / 8,072 / 892
        // (15,352, then 15,026 / 464 / 1,375 / 515 / 8,066 / 1,004 before).
        vite: {
            maxGzipBytes: 15_400,
            entryBudgets: {
                '.': 15_000,
                './lite': 800,
                './core': 1_600,
                './lowering': 850,
                './split': 8_400,
                './merge': 1_200,
            },
        },
        // Each one reports csszyx's own output as wrong or an integrity check
        // failing (ADR 0011), so it prints in production as its code and
        // args: the mangle map, census and recovery manifest the page
        // carries, a mangle check that answered false, hydration that
        // aborted or fell back, and a merge table from another csszyx
        // version. Read from the registry (`runtime.production`), never listed
        // here. A usage nudge belongs behind `NODE_ENV`.
        productionCodes: productionCodesOf(registry.DIAGNOSTICS, sourcesOf('runtime')),
        // The two lines `initRuntime({ debug: true })` prints. They report no
        // problem, so the registry has no id for them (ADR 0031 item 5), and
        // they are the only lines allowed beside its codes.
        nonRegistryMessages: [
            'log: [csszyx] Runtime initialized',
            'warn: [csszyx] Runtime already initialized',
        ],
    },
    {
        name: '@csszyx/dynamic app bundle',
        kind: 'app-bundle',
        target: 'packages/dynamic',
        // 13,902 measured with React bundled in; React is a peer dependency the
        // app already ships, and the unsafe-value warning now folds away.
        //
        // Raised on 2026-11-22, measured 10,977 / 10,676 / 8,217 (10,822 /
        // 10,517 / 8,060 before, same build): `dynamic()` splits a variant only
        // outside brackets and writes no rule for a variant it has no selector
        // for or for a `css:` declaration, so a runtime value cannot bring in a
        // utility after a `:` (`w-'a';position:fixed` declared `position:
        // fixed`). Vite 10,925 / 10,641 / 8,082 (10,810 / 10,520 / 7,960).
        //
        // Raised again the same day, measured 11,216 / 10,918 / 8,447, Vite
        // 11,168 / 10,880 / 8,309: the scanners read a `\` escape as one
        // character and a utility's text outside its brackets must be a plain
        // token or a custom property, so an escape cannot carry a `;` out of a
        // value (`x\(;position:fixed;--z:\)`). About 200 bytes of headroom.
        //
        // Raised on 2026-11-27, measured 11,883 / 11,578 / 9,122, Vite 11,821 /
        // 11,534 / 8,987 (11,216 / 10,918 / 8,447 at the last raise above, so
        // about 670 across this branch's `dynamic()` commits, not measured one
        // by one): `dynamic()` decodes a bracket as Tailwind does, keeping the
        // `_` of a variable's name and of `url()`; drops a type hint where
        // Tailwind does and writes no rule where the hint names another
        // property (`bg-(image:--x)`); and writes no rule for a shadow size.
        // Raised on 2026-11-27, measured 12,153 / 11,845 / 9,377, Vite 12,094 /
        // 11,811 / 9,248 (+270 over the raise above): a bracket on a prefix
        // several properties share takes the type Tailwind infers for it
        // (`inferDataType`, `text-[12px]` the size, `bg-[12px]` the position),
        // in place of the hint table, the opacity table and three resolvers'
        // own bracket readings, which went.
        // Raised on 2026-11-28, measured 13,868 / 13,568 / 11,105, Vite
        // 13,792 / 13,505 / 10,955 (12,153 / 11,845 / 9,377 at the raise
        // above, so `.` +1,723): the rule Tailwind writes for each class the
        // two-way sweep found unlike it, the custom properties
        // registered as Tailwind registers them, and `hover:` inside its media
        // query. The development reports fold away in production. Measured by
        // `pnpm check:package-size` after building each package.
        // Raised on 2026-11-28, measured 14,452 / 14,139 / 11,616, Vite 14,326 /
        // 14,045 / 11,417 (13,868 / 13,568 / 11,105 at the raise above): the
        // variant table the build hands over and the composition by its rules
        // (ADR 0039), one sheet with each rule at its rank in place of 21 tier
        // sheets, and the two fixes after that measurement (each breakpoint in
        // Tailwind's query, no rule for a `;` outside a string).
        // Raised on 2026-11-29, measured 14,913 / 14,604 / 12,068, Vite 14,756
        // / 14,471 / 11,824 (14,500 / 14,202 on `main` the same day, so `.`
        // +402): a built class of a `dynamic()` call that Tailwind orders
        // after one of its runtime classes gets a copy scoped to the element
        // (`cascade.ts`, TASK-13.72).
        // Raised on 2026-11-30, measured 15,211 / 14,910 / 12,292, Vite 15,065
        // / 14,774 / 12,054 (`.` +306 on the raise above): rules written again
        // under a new variant table (+88, TASK-13.80), the default table's
        // families (+108, TASK-13.86), theme variables under a prefix (+71,
        // TASK-13.75), and the layer of an `important` stylesheet (+33,
        // TASK-13.94).
        maxGzipBytes: 15_500,
        // Measured 2026-10-08: 10,358 / 7,897. `./react` raised to 9,650 on
        // 2026-11-27, measured 9,377, then with the raises above.
        entryBudgets: { '.': 15_200, './react': 12_600 },
        // Built by Vite, measured 2026-10-19: 10,659, then 10,373 / 7,800.
        // `./react` raised to 9,500 on 2026-11-27, measured 9,248, then with
        // the raises above.
        vite: { maxGzipBytes: 15_350, entryBudgets: { '.': 15_050, './react': 12_350 } },
        // None today: its one production failure, an unreachable manifest, is
        // a rejected fetch it catches. Read from the registry all the same, so
        // a production line added to its sources has to be registered.
        productionCodes: productionCodesOf(registry.DIAGNOSTICS, sourcesOf('dynamic')),
    },
    {
        name: '@csszyx/compiler browser app bundle',
        kind: 'app-bundle',
        target: 'packages/compiler',
        // Every other export ships to the browser: `./browser` for
        // `@csszyx/dynamic` and `@csszyx/runtime`, and the leaf modules the
        // runtime's `/lite`, `/core` and variant helpers import by subpath.
        // Only `.`, `./engine`, `./internal`, `./migrate` and `./posix-path`
        // stay out: build-time code that never leaves the dev machine
        // (`./engine` calls the engine; `./internal` is what the adapters, the
        // CLI and the build plugin share; `./posix-path` imports `node:path`). A new export is measured, and needs an entry budget,
        // unless it is added here.
        //
        // `./report` ships to the browser but only in development: the
        // reporter and every template, re-exported whole, which a namespace
        // import keeps live, so an entry budget would price the full template
        // set no app ships. It is priced through its consumers instead: a
        // site imports it from a `NODE_ENV` branch, and `checkTemplateLeaks`
        // fails any production bundle that keeps a template.
        excludeSubpaths: [
            '.',
            './engine',
            './internal',
            './migrate',
            './posix-path',
            './report',
            './template',
        ],
        // Raised from 14,700 on 2026-10-02, measured 14,903: a replaced key, a
        // moved value and a later group overriding a stand-alone key now warn
        // in production as well (ADR 0011, its `productionMessages` below), so
        // their text ships by design, plus the settlement of family keys
        // across sz layers. Budget set the usual ~300 above the measurement.
        //
        // Raised from 15,200 on 2026-10-08, measured 15,752: no code grew, the
        // union took in the five leaf subpaths the runtime ships (they were
        // measured by no budget before), on top of `./browser` at 14,969.
        // Re-measured later the same day at 15,891, with `./browser` at
        // 15,104 after the special-key box roles.
        //
        // Raised from 16,050 on 2026-10-09, measured 16,420: the CSS-wide
        // keyword tables (the keywords, the prefixes whose bracket sets the
        // key's own property, the utilities Tailwind names) and the added
        // negative-capable and fraction-taking keys ship with the runtime
        // lowering, so the browser carries them. Budget the usual ~300 above.
        //
        // Raised from 16,750 on 2026-10-10, measured 16,759: the per-key
        // capability table generated from Tailwind (159 rows; a row for every
        // key, empty ones included, measured ~400 more and was not taken)
        // replaces the CSS-wide prefix list, and a sign Tailwind does not
        // serve now warns in development (the text folds out of production).
        //
        // Lowered from 17,050 on 2026-10-10, measured 16,687: the runtime no
        // longer judges a sign from the baked table (ADR 0022) — the lookup
        // and its development warning are gone, and the table only spells.
        //
        // Raised from 16,990 on 2026-10-10, measured 17,056 (+369 over
        // 16,687): the runtime writes every colour string the engines write
        // instead of judging it (ADR 0022), the per-key variable type hints
        // are one table for both lanes and cover the width, position and
        // shadow-colour keys (`border-(length:--w)`, `bg-[position:var(--x)]`),
        // and a gradient layer on `mask` warns in production, as the engines
        // now report it (`moved-value`); the side and decoration colour keys
        // take the generic lowering instead of a copy of it. Budget the usual
        // ~300 above.
        //
        // 17,191 on 2026-10-19 after the key and closed-enum tables moved out
        // of `transform-core.ts` into two leaf modules (so the engine entries
        // load the tables without the lowering): 2 under the 17,193 before.
        // The move first measured 17,364, because the bundle placed the two
        // table modules' chunk at the top, more than gzip's 32 KB window away
        // from the code that repeats their keys; the capability table now
        // builds into a chunk of its own, imported ahead of them (see
        // `packages/compiler/tsdown.config.mjs`), and the budget was not
        // raised. 17,125 the same day once the property category map joined
        // that chunk ahead of the capability rows: it had stayed in the
        // lowering's chunk, after the tables, which cost `./browser` 89 to 115
        // bytes in each bundler measured (esbuild, Vite, Rollup).
        //
        // Raised from 17,360 on 2026-11-07, measured 17,511 (17,317 before,
        // +194): `gridCols` and `gridRows` lower grid line names and tracks
        // spelled with `_`, which takes a bracket-balance scan, a track test
        // and the grid key set in the runtime lowering, and a signed or
        // unbalanced grid value stays reported. Budget the usual ~300 above.
        //
        // Raised from 17,800 on 2026-11-21, measured 17,929 (17,716 at the
        // branch base, +213): numbers and numeric strings lowered by what the bracket means
        // (the four numeric key cells, and `__szFactorVar` for a runtime
        // value on a factor key). ~300 above.
        //
        // Raised from 18,200 on 2026-11-22, measured 18,290 (18,015 at the
        // branch base, +275): the bracket lane (ADR 0037 §2) writes
        // `key-[…]` for `'[…]'`, which takes the reading of what a bracket
        // can carry and of the keys with no arbitrary utility in the runtime
        // lowering. ~300 above.
        // Lowered from 18,600 on 2026-11-23, measured 18,094: a slash opacity
        // in a colour string or in `color` goes straight through, so the
        // drop, its two collectors and their words are gone. ~270 above.
        // Raised to 18,600 on 2026-11-23, measured 18,318: a bracketed value
        // writes the class its key writes for the value without brackets,
        // which takes a trial lowering in production too (ADR 0037 §2).
        // Raised to 18,900 on 2026-11-24, measured 18,753: `./color-modifier`, the
        // slash-opacity reader `dynamic()` shares; `./browser` itself did not grow.
        // Raised to 19,250 on 2026-11-25, measured 18,952: the shadow size object
        // (`./browser` +125 over `main`), and `./color-modifier` +110 for the
        // shadow-value test `dynamic()` reads so it writes no colour for
        // `shadow-sm/50`.
        // Raised to 20,350 on 2026-11-27, measured 20,077: `./color-modifier`
        // +979 for the type reading `dynamic()` takes a bracket with (see
        // `@csszyx/dynamic`, which grew 270 for it); `./browser` did not grow.
        // Raised to 20,550 on 2026-12-03, measured 20,519 (20,471 on `main`):
        // a negative mask stop keeps its sign in a spacing `calc` bracket (TASK-13.129).
        // Raised to 20,600 on 2026-12-04, measured 20,552 (20,538 on `main`, same container): a radial `bgImg` direction number is written bare and a numeric-string `op` is its number (TASK-13.143, 13.145).
        // Raised to 21,000 on 2026-12-26, measured 20,687 (20,598 before): the
        // `sz` array merge reads what the names of a level are (`szLevelUnder`,
        // the mirror of `SzLevel` in `lower.rs`), so the run-time `_sz([...])`
        // merge treats a group, peer or attribute name spelled like a key as
        // the engine does. A switch over regex tests measured 29 B larger.
        maxGzipBytes: 21_000,
        // Measured 2026-10-08: 15,104 / 346 / 675 / 366 / 257 / 691.
        // `./browser` raised from 15,250 the same day: the special-key box
        // roles took it to 15,104, 146 under, so it went back to the usual
        // ~300 above the measurement.
        entryBudgets: {
            // 15,646 after the CSS-wide keyword tables, 2026-10-09; 15,989
            // after the capability table, 2026-10-10 (+343, see the union);
            // 15,920 once the runtime stopped judging a sign (ADR 0022), the
            // same day, so lowered from 16,300; 16,297 with the variable type
            // hints, the unjudged colour strings and the production mask
            // warning (+377, see the union), so raised from 16,220. 16,425
            // once the tables moved to leaf modules, 2026-10-19 (-8; 16,584
            // in the chunk order that put them first, see the union), and
            // 16,332 with the category map ahead of them, the same day.
            // 16,793 with grid line names lowering, 2026-11-07 (16,581
            // before, see the union), so raised from 16,600. 17,137 on
            // 2026-11-21 (16,980 before, see the union), so raised from 17,100.
            // 17,486 on 2026-11-22 with the bracket lane (17,213 before, see
            // the union), so raised from 17,400.
            // Lowered from 17,800 on 2026-11-23, measured 17,284: a slash opacity
            // in a colour string or in `color` goes straight through, so the
            // drop, its two collectors and their words are gone. ~270 above.
            // Raised to 17,800 on 2026-11-23, measured 17,499: a bracketed value
            // writes the class its key writes for the value without brackets,
            // which takes a trial lowering in production too (ADR 0037 §2).
            // Raised to 18,150 on 2026-11-25, measured 17,859 (17,657 on `main`):
            // the shadow size object, and every CSS Values 4 unit bracketed
            // (`ARBITRARY_LENGTH_UNITS`, which the engine's list is generated
            // from) where `w: '2lh'` wrote the dead `w-2lh`.
            // Raised to 18,175 on 2026-12-02, measured 18,155: a gradient
            // position brackets a fraction or a negative number, as the engine
            // does, so the runtime and both engines write one class per value.
            // Raised to 18,200 on 2026-12-03, measured 18,183: a non-finite
            // number stays out of brackets, and a text gradient stop takes
            // the `length:` hint.
            // Raised to 18,250 on 2026-12-03, measured 18,236 (18,190 on
            // `main`): a negative mask stop keeps its sign in a spacing `calc` bracket (TASK-13.129).
            // Raised to 18,300 on 2026-12-03, measured 18,251: a numeric string in an object member (`dir: '-45'`, `angle`, a mask stop) lowers like its number (TASK-13.141).
            './browser': 18_300,
            // `./sz-limits` measured 501 on 2026-10-20 (346 before):
            // `SzDepthError` extends the error class of `./errors`, measured
            // 357 alone, which ships to the browser because the runtime
            // re-exports its guard and every csszyx error extends it.
            './sz-limits': 650,
            './errors': 650,
            './keyword-families': 1_000,
            './bool-class': 650,
            // Raised from 550 on 2026-12-06, measured 544 (405 before): a
            // dropped runtime bracket prints one `bracketed-value` line in
            // production too, as `dynamic-unresolvable` (ADR 0011, TASK-13.174).
            './color-var': 650,
            // Measured 2026-11-24: 526. Raised to 2,100 on 2026-11-27, measured
            // 1,829: `inferDataType`, which only `dynamic()` loads.
            './color-modifier': 2_100,
            // Raised from 1,000 on 2026-12-06, measured 997 (905 before): the
            // production `bracketed-value` line (see `./color-var`).
            './spacing-var': 1_100,
        },
        // The capability rows (with the category map) have to be laid out
        // before the key and closed-enum tables' chunk, in both lanes: with
        // the tables first, `./browser` measured 16,561 gzip bytes against
        // 16,425 in esbuild, under its budget, so only the order shows the
        // drift. A bundler upgrade that stops laying chunks out in
        // first-import order fails here, not in
        // `packages/compiler/tests/browser-chunk-order.test.ts`, which reads
        // the source.
        moduleOrder: { './browser': ['per-key-rows-', 'closed-enum-tables-'] },
        // Built by Vite, measured 2026-10-19: 17,151, then 16,323 / 384 /
        // 705 / 401 / 300 / 729. This lane is why it exists: when the key
        // tables moved to leaf modules, esbuild measured `./browser` 8 bytes
        // under the layout before the move and Vite 19 over (16,413 against
        // 16,394), the union 2 under and 27 over; the category map moving
        // ahead of the tables brought both lanes under.
        vite: {
            // 17,362 on 2026-11-07 with grid line names lowering (see the
            // esbuild union), 138 under, so raised from 17,500. 17,860 on
            // 2026-11-21 (17,627 before, see the esbuild union), so raised
            // from 17,650. 18,199 on 2026-11-22 with the bracket lane (17,945
            // before, see the esbuild union), so raised from 18,150.
            // Lowered from 18,500 on 2026-11-23, measured 17,974: a slash opacity
            // in a colour string or in `color` goes straight through, so the
            // drop, its two collectors and their words are gone. ~270 above.
            // Raised to 18,500 on 2026-11-23, measured 18,221: a bracketed value
            // writes the class its key writes for the value without brackets,
            // which takes a trial lowering in production too (ADR 0037 §2).
            // Raised to 18,750 on 2026-11-24, measured 18,628: `./color-modifier`, the
            // slash-opacity reader `dynamic()` shares; `./browser` itself did not grow.
            // Raised to 19,100 on 2026-11-25, measured 18,828: the shadow size
            // object and the shadow-value test (see the esbuild budget).
            // Raised to 20,200 on 2026-11-27, measured 19,942 (see esbuild).
            // Raised to 20,400 on 2026-12-03, measured 20,384 (see esbuild).
            // Raised to 20,450 on 2026-12-03, measured 20,414 (see esbuild).
            // Raised to 20,800 on 2026-12-26, measured 20,499 (20,400 before):
            // `szLevelUnder` (see esbuild).
            maxGzipBytes: 20_800,
            entryBudgets: {
                // 16,589 on 2026-11-07 with grid line names lowering (see the
                // esbuild union), so raised from 16,650. 17,021 on 2026-11-21
                // (16,823 before, see the esbuild union), so raised from 16,900.
                // 17,362 on 2026-11-22 (17,101 before, see the esbuild
                // union), so raised from 17,300.
                // Lowered from 17,650 on 2026-11-23, measured 17,131: a slash opacity
                // in a colour string or in `color` goes straight through, so the
                // drop, its two collectors and their words are gone. ~270 above.
                // Raised to 17,650 on 2026-11-23, measured 17,343: a bracketed value
                // writes the class its key writes for the value without brackets,
                // which takes a trial lowering in production too (ADR 0037 §2).
                // Raised to 18,000 on 2026-11-25, measured 17,717 (see esbuild).
                // Raised to 18,025 on 2026-12-03, measured 18,003 (see esbuild).
                // Raised to 18,075 on 2026-12-03, measured 18,047 (see esbuild).
                // Raised to 18,100 on 2026-12-04, measured 18,077 (18,068 on `main`, same container): a radial `bgImg` direction number is written bare and a numeric-string `op` is its number (TASK-13.143, 13.145).
                './browser': 18_100,
                // Measured 2026-10-20: 527 and 393.
                './sz-limits': 700,
                './errors': 700,
                './keyword-families': 1_050,
                './bool-class': 750,
                './color-var': 600,
                // Measured 2026-11-24: 561. Raised to 2,150 on 2026-11-27,
                // measured 1,874 (see esbuild).
                './color-modifier': 2_150,
                './spacing-var': 1_050,
            },
        },
        // Each one reports a class the transform did not emit (ADR 0011), so
        // it prints in production and in the browser, once each, as its code
        // and args; only `CSSZYX_QUIET_SZ_WARNINGS=1` mutes the sz key and
        // value lines. Read from the registry (`runtime.production`), never
        // listed here: a removed or replaced key, a moved value and a
        // gradient layer on `mask`, a stand-alone key a later group replaces,
        // a group's value written on that stand-alone key, a slash-opacity
        // string, and the two dynamic values the runtime helpers cannot lower.
        productionCodes: productionCodesOf(registry.DIAGNOSTICS, sourcesOf('compiler')),
    },
    // What an app that installs csszyx ships when it imports the runtime and
    // the dynamic layer: both resolved from `packages/csszyx`'s
    // `node_modules` to their built `dist`, the compiler bundled in once,
    // which no budget above measures (each leaves the other csszyx packages
    // external). It is where the compiler's chunk layout lands in a real app:
    // moving the closed-enum import to the top of `transform-core.ts`, where
    // the import sort puts it, measured +234 here; dropping the per-key-rows
    // chunk group +286; building `./report` with the entries +276. Each is
    // under the usual headroom, so the module order is what fails: the first
    // two lose a chunk, the third lays the key tables first (it fails the
    // Node budgets below too). Measured 39,733 on 2026-10-21. Budget the
    // usual ~300 above. 40,350 on 2026-10-27, measured 40,055 (40,029
    // before the branch): the exported tables and the runtime's default config
    // are frozen, so an importer's write cannot change what later code reads.
    // 40,700 on 2026-11-12, measured 40,381: `__szCss`, the runtime half of
    // the class marks a mangle build inlines (ADR 0034), and the
    // `mangle-mark-missed` registry entry.
    {
        name: 'csszyx installed app bundle (runtime + dynamic, compiler bundled)',
        kind: 'installed-app',
        target: 'packages/csszyx',
        imports: ['@csszyx/runtime', '@csszyx/dynamic'],
        // Raised from 40,700 to 41,000 on 2026-11-22, measured 40,747 (40,682
        // with `main`'s sanitizer, same build): `isUtilityArbitrarySafe`
        // checks that a bracket segment's inner brackets balance, so
        // `w-[1px]_p-[2px]` no longer declares `width: 1px] p-[2px` (+65;
        // `@csszyx/dynamic` alone +81). ~250 bytes of headroom.
        // Raised to 41,300 the same day, measured 41,144 (40,906 one commit
        // earlier, same build): the declaration scanners read a `\` escape as
        // one character, and a utility's text outside its brackets must be a
        // plain token or a custom property, so an escape cannot carry a `;`
        // out of a value (+238; `@csszyx/dynamic` alone +239).
        // Raised to 41,450 two commits later, measured 41,251: outside a
        // string the scanner refuses an escape, a comment and a bad url, the
        // three places it and CSS disagreed on nesting (+95; `@csszyx/dynamic`
        // alone +105).
        // Raised to 41,800 on 2026-11-22, measured 41,528 (41,251 at the
        // branch base, +277): the bracket lane (see the compiler's budget).
        // Lowered from 41,800 on 2026-11-23, measured 41,378: a slash opacity
        // in a colour string or in `color` goes straight through, so the
        // drop, its two collectors and their words are gone. ~270 above.
        // Raised to 41,850 on 2026-11-23, measured 41,580: a bracketed value
        // writes the class its key writes for the value without brackets,
        // which takes a trial lowering in production too (ADR 0037 §2).
        // Raised to 42,100 on 2026-11-24, measured 41,954: `dynamic()` reads a
        // colour class's modifier through `./color-modifier`, as Tailwind reads it.
        // Raised to 42,450 on 2026-11-25, measured 42,141: the shadow size object
        // and `dynamic()` telling a shadow from its colour.
        // Raised to 43,150 on 2026-11-27, measured 42,886: `dynamic()` decodes
        // a bracket as Tailwind does (see `@csszyx/dynamic`), and a shadow
        // bracket is a colour by Tailwind's own test.
        // Raised to 44,250 on 2026-11-27, measured 43,957: the type reading
        // `dynamic()` takes a bracket with, in `./color-modifier` (+979 of its
        // own; see `@csszyx/dynamic`, whose app bundle grew 270 for it).
        // Raised to 46,000 on 2026-11-28, measured 45,737 (43,957 at the raise
        // above, +1,780): `dynamic()` writes the rule Tailwind writes for the
        // classes the two-way sweep found (see `@csszyx/dynamic`, whose `.` grew
        // 1,723).
        // Raised to 46,550 on 2026-11-28, measured 46,274 (+537): the variant
        // table `dynamic()` composes by (ADR 0039; see `@csszyx/dynamic`).
        // Raised to 47,000 on 2026-11-29, measured 46,728 (46,312 on `main`,
        // +416): the scoped copy of a built class (TASK-13.72; see
        // `@csszyx/dynamic`).
        // Raised to 47,300 on 2026-11-30, measured 47,001 (+273): the four
        // `dynamic()` fixes after it (TASK-13.80, 13.86, 13.75, 13.94; see
        // `@csszyx/dynamic`).
        // Raised to 47,325 on 2026-12-03, measured 47,307: a gradient
        // position brackets only a finite fraction or negative number, as the
        // engine does (see the compiler's `./browser` budget).
        // Raised to 47,350 on 2026-12-03, measured 47,328: a non-finite
        // number stays out of brackets, and a text gradient stop takes the
        // `length:` hint (see the compiler's `./browser` budget).
        // Raised to 47,425 on 2026-12-03, measured 47,389: a numeric string in an
        // object member lowers like its number (see the compiler's `./browser`).
        // Raised to 47,750 on 2026-12-26, measured 47,450 (47,369 before):
        // `szLevelUnder` (see the compiler's `./browser`).
        maxGzipBytes: 47_750,
        moduleOrder: ['per-key-rows-', 'closed-enum-tables-'],
    },
    // The wasm build of the parser is the fourth surface: not browser code,
    // but a file every `npm install` downloads inside @csszyx/core. Measured
    // 2026-08-12 at 460,116 gzip bytes un-optimized (the release workflow's
    // wasm-opt pass only shrinks it). The ceiling exists to catch a debug
    // -profile build or dependency bloat slipping into the artifact — either
    // multiplies the size, a creep of +10% does not.
    //
    // Raised 2026-09-14 from 520,000: the module-link scan (stylesheet imports
    // and re-export forwards read from the engine's own module record) moved
    // off the JS parser, whose per-call arena leaked, and costs ~15 KB gzip in
    // this artifact (507,792 without it, 522,327 with it, un-optimized).
    //
    // Raised 2026-09-22 from 530,000: the object rule applies a per-file merge
    // table inside the engine and reports each static object's class list,
    // which costs 9,112 gzip bytes here (522,744 at the merge base, 531,856
    // on the branch, both un-optimized, gzip -9 of the nodejs parser build).
    //
    // Raised 2026-09-27 from 542,000: a spread splits an element into sides
    // that merge and rewrite on their own, and the note for a split element
    // writes its fix from the element's own spread and class values, which
    // costs 4,693 gzip bytes here (537,756 at the merge base, 542,449 on the
    // branch, measured the same way).
    {
        name: '@csszyx/core parser wasm artifact',
        kind: 'file',
        target: 'packages/core/pkg-parser/csszyx_core_bg.wasm',
        // Raised from 550,000 on 2026-10-02: settling stand-alone and group
        // keys across sz array layers, and the diagnostics for a moved value
        // in a ternary or parametric variant, a dynamic family conflict and a
        // spread override, cost 7,099 gzip bytes here (547,198 before,
        // 554,297 after, un-optimized, same build).
        //
        // Raised from 557,500 on 2026-10-09: the branch base already measured
        // 558,738 (the negative-scale and fraction class fixes), and every
        // diagnostic now carries a code and a byte offset beside its text,
        // and each merge group the key behind each class and where it is,
        // which costs 1,073 gzip bytes here (559,811 after, un-optimized,
        // same build). Serializing the code as a number instead of its id
        // saved 204 of those and was not taken: the id is what keeps an
        // engine and a compiler from mislabelling each other's codes.
        // Raised again the same day: each merge group places every class at
        // the key it came from, one offset per class instead of one per
        // object (561,094 → 561,272), and a registry object's nested keys
        // are placed where the importing module names it, as its top-level
        // keys are (561,293, un-optimized, same build). The budget keeps
        // ~300 bytes of headroom, as the JS budgets do.
        //
        // Raised from 561,600 on 2026-10-10: a variant key with a runtime
        // value goes to `_szPart` with its keys rebuilt around it and reports
        // `fallback-missing-css` at the key, instead of a css variable that
        // styled nothing, and a mask slot's members are no longer walked as sz
        // keys (2,603 gzip bytes); a one-class object is placed at its key in
        // a list of its own beside the merge groups (1,399). 561,293 at the
        // branch base, 565,295 after, un-optimized, gzip -9 of the nodejs
        // parser build, same machine.
        //
        // Raised from 565,600 on 2026-10-10: the per-key capability table
        // generated from Tailwind (159 rows, binary-searched — a `match` over
        // the same keys cost 417 bytes more), the CSS-wide column replacing
        // the prefix list, `decoration` values reaching the generic lowering,
        // and the `unsigned-value` diagnostic (its collector and message,
        // ~900 of the total) cost 1,720 gzip bytes here: 565,270 on the same
        // tree without them, 566,990 with them, un-optimized, gzip -9 of the
        // nodejs parser build.
        //
        // Raised from 567,300 on 2026-10-10: an sz array element with a
        // runtime variant value splits as a lone object does and reports the
        // key, a guarded element reports it too, and a key no table claims
        // (a project breakpoint or `@custom-variant`) defers like a built-in
        // variant: 566,992 on the same tree without them, 567,792 with them
        // (split 713, guarded report 81, project variants 6), un-optimized,
        // gzip -9 of the nodejs parser build. `#[inline(never)]` on the two
        // part builders saved 2 and was not taken.
        //
        // Lowered from 568,100 on 2026-10-10, measured 567,527: the
        // `unsigned-value` verdict left the engine (its collector, its
        // message and their plumbing) for the build-time oracle, which reads
        // the project's own Tailwind (ADR 0012, 0022); a generated
        // colour-key match and the kebab-case variant segment came in.
        // Un-optimized, gzip -9 of the nodejs parser build, the working tree
        // of `fix/0.18.0-lowering-parity` with the other slices in flight.
        //
        // Raised from 567,830 on 2026-10-10, measured 568,891 (+1,364 over
        // 567,527): a colour key's slash-opacity string, which the lowering
        // drops, is reported as `slash-opacity-string` (its collector, its
        // message and the code), and a runtime value takes its key's type hint
        // (`bg-(position:…)`, `shadow-(color:…)`). Un-optimized, gzip -9 of the
        // nodejs parser build, same working tree.
        //
        // Raised from 569,190 on 2026-10-10, measured 569,814 (+923 over
        // 568,891): a gradient layer on `mask`, which the lowering drops, is
        // reported as `moved-value` (its collector and message), and a
        // variable on a key whose prefix reads it as another type takes the
        // key's hint in every spelling (`(--x)`, `var(--x)`), from one
        // generated table. Un-optimized, gzip -9 of the nodejs parser build,
        // same working tree.
        //
        // Raised from 570,110 on 2026-10-11, measured 571,447: a slash opacity
        // in a colour object's `color` is reported as `color-slash-opacity`
        // (its collector, message and code), and the colour object keeps its
        // important modifier at the end of the class. Un-optimized, gzip -9 of
        // the nodejs parser build, same working tree.
        //
        // Raised from 571,750 on 2026-10-12: the cross-module registry's
        // exported values are read by the engine's own evaluators in the
        // module-link scan (the export walk, the plain-object encoder and the
        // query), replacing a narrower evaluator in the compiler, and cost
        // 3,465 gzip bytes as this script measures them: 571,348 at the
        // branch base, 574,813 after, un-optimized nodejs parser build, same
        // machine.
        //
        // Raised from 575,100 on 2026-10-12: the global-var usage scan moved
        // from the compiler's second parse into the engine, and costs 10,323
        // gzip bytes as this script measures them: 574,813 at the branch base,
        // 585,136 after, un-optimized nodejs parser build, same machine. About
        // 7,200 of that is the scan's own oxc AST walker (each `Visit` impl
        // carries a full copy); the scan already reads constants in the same
        // walk to keep it to one.
        //
        // Raised from 585,500 on 2026-10-17: the engine reports its version
        // and source digest, which the compiler checks before its first call,
        // and refuses an option it does not know, which costs 362 gzip bytes:
        // 585,425 at the branch base, 585,787 after, un-optimized nodejs
        // parser build, same machine.
        //
        // Lowered from 586,100 on 2026-10-18 (ADR 0031): every issue carries its
        // named args and the engine no longer writes sentences, which the
        // compiler renders from the diagnostic registry. 583,410 at main
        // bd3f3f33, 577,844 after (gzip -9 of the un-optimized nodejs parser
        // build; 580,859 as this script measures it). The args alone had
        // cost 6,506; the sentences, their position lookups and the fallback
        // reason tables they read were 12,072. ~300 bytes of headroom.
        //
        // Raised from 581,200 on 2026-10-18: six diagnostic fixes from the
        // DX review of ADR 0031 cost 1,210 gzip bytes, 580,852 to 582,062 as
        // this script measures the un-optimized nodejs parser build, same
        // machine. Most of it is the three `closed-enum-value` forms the
        // engine now reports, with the alignment tables they read (+484), and
        // naming a group value before its group as the group's (+407); the
        // fast path counting a bare `sz` (+200), the dropped family conflict
        // (+186) and the szr nudge (+90) are the rest, less 157 from one
        // issue per syntax error and the spread notice alone.
        //
        // Raised from 582,400 on 2026-10-22: a file's spans cross to
        // JavaScript as one length-prefixed text instead of a JSON object per
        // span, and the recorded lowering copies each key and class once.
        // 582,254 before, 583,616 after, as this script measures the
        // un-optimized nodejs parser build, same machine; each part measured
        // alone on the base: the text writer +949, the single-copy recording
        // +183, the short-object key check +130, the cheaper dedupe hasher +2.
        // Two more fixes were measured and not taken: sorting the dedupe by
        // place (+3,796, nearly all of it `sort_unstable` instantiated per item
        // type) and inlining the global-keyword fast check (+599, for an
        // instruction-count gain inside wall-clock noise). ~300 bytes of
        // headroom.
        //
        // Raised from 583,900 on 2026-10-26: the 0.18 lowering fixes cost
        // 3,166 gzip bytes, 583,289 after #399 to 586,455, as this script
        // measures the un-optimized nodejs parser build, same machine. Most of
        // it is diagnostics a user now sees: a value in the brackets csszyx
        // writes (+709), an `op` read as a percent and its 0-1 form (+696,
        // +269), and a mask stop's `op` (+171); breakpoints and container
        // queries spelled as Tailwind serves them (+585), one spelling per
        // key (+447) and a value with a space as one class (+295) are the
        // rest. The wasm loads in Node at build time and never reaches a
        // browser, so this is install size. ~300 bytes of headroom.
        //
        // Raised from 586,750 on 2026-10-27: 586,486 after #401 to 586,776,
        // same build and machine. Reading a variable in parentheses as a
        // bracketed value, a variable `animationDelay` written as `var()` and
        // a bracketed closed-enum value reported once cost the 290 bytes
        // together; not measured apart. ~300 bytes of headroom.
        //
        // Raised from 587,100 on 2026-11-16: a JSX attribute string is read
        // as JSX reads it, its character references decoded with oxc's own
        // table of 253 names (every JSX transform measured decodes exactly
        // those). It costs 5,298 gzip -9 bytes (581,558 without, 586,856 with,
        // same build); this script reads 589,256. A 253-row table of our own
        // saved ~1 KB and a six-name subset ~3.8 KB but read 247 names
        // differently from every JSX transform. ~300 bytes of headroom.
        //
        // Raised from 589,550 the same day, after review: a lone surrogate
        // reference is kept one reference at a time instead of leaving the
        // whole attribute raw, a class is written as an attribute string only
        // when JSX reads it back unchanged, and an authored class name is split
        // at ASCII whitespace. 1,126 gzip -9 bytes over the first fix (586,856
        // to 587,982, same build), 145 of them the control-character check;
        // this script reads 590,368. ~280 bytes of headroom.
        //
        // Raised from 590,650 on 2026-11-16, measured 590,670: one reader of
        // a JSX attribute by name for the fast path and migrate, which reads
        // whitespace around `=` (a spaced `className` got a second one, a
        // spaced `sz` shipped raw). `str::match_indices`; `memchr::memmem`
        // was ten times faster on 1.76 MB of source but added 1,457 gzip -9
        // bytes, for about 0.01 ms a file. 591,150 the same day, measured
        // 590,835, after review: the reader takes a comment before the value,
        // the fast path lowers only `sz` after whitespace or `<` (a name that
        // ends in `sz`, such as `ns:sz`, is the parser's), and migrate reads an
        // HTML `class` by the tokenizer's rules (any case, unquoted values,
        // `data-class` another name). ~300 bytes of headroom.
        //
        // Raised from 591,150 on 2026-11-17: the HTML `class` reader moved
        // into the engine for every lane, so the webpack lane's mangle reads
        // a page through this artifact when the native one is absent. A
        // tokenizer of tags, comments, raw text and SVG/MathML content, with
        // the five named references and numeric ones decoded. 5,040 gzip -9
        // bytes (588,124 without the export, 593,164 with it, same build);
        // writing the answer as lines instead of JSON saved 4. This script
        // reads 596,631. ~300 bytes of headroom.
        //
        // Raised from 596,930 the same day, after review: the reader decodes
        // the 106 legacy references and reads any other `&` before a letter
        // as text instead of leaving the attribute alone, reads a script's
        // escaped states, and reads HTML again inside SVG and MathML
        // integration points. 1,594 gzip -9 bytes (593,164 → 594,758, same
        // build); the legacy names as one string and their characters as
        // one byte each, rather than a table of slices, saved 222 of them.
        // This script reads 598,117. ~300 bytes of headroom.
        //
        // Raised from 598,420 the same day, after a third review: a named
        // reference the reader cannot tell leaves out only the class name it
        // is written in, not the whole attribute, and `&Tab;` and `&NewLine;`
        // (the only two that read as whitespace) split a list. 424 gzip -9
        // bytes (594,758 → 595,182, same build). This script reads 598,733.
        // ~300 bytes of headroom.
        //
        // Raised from 599,030 on 2026-11-18: `class_attribute_readings_json`,
        // the texts a class attribute string can put in the DOM as JSX and
        // as HTML read it, so the mangle census reads `className="p&#45;4"`
        // as `p-4`. This script reads 599,257 with no wasm-opt (container).
        // ~300 bytes of headroom.
        //
        // Raised from 599,560 on 2026-11-20: a number or a string on a key
        // typed `boolean` (`truncate: 2`) is reported as `closed-enum-value`,
        // form `flag`. CI read 600,082 before a second walk over every sz
        // object was folded into the closed-enum collector (-140 gzip -9
        // bytes, 596,624 -> 596,484 on one host, no wasm-opt). ~300 bytes
        // of headroom, on the user's call.
        //
        // Raised from 600,250 on 2026-11-21: numbers and numeric strings lowered by what the bracket means
        // (the four numeric key cells, and `__szFactorVar` for a runtime
        // value on a factor key). This script
        // reads 601,020 on the host, 600,019 at the branch base in the
        // container, no wasm-opt; the same build on both sides in one container
        // grew 1,138 gzip -9 bytes. ~300 bytes of headroom.
        //
        // Raised from 601,300 the same day: the engine prints numbers as
        // JavaScript does (`1e-7`, `1e+21`), so a numeric string writes one
        // class on every lane. +383 gzip -9 bytes, read from `Display`, which
        // the wasm already links (`{:e}` cost +2,453). CI read 601,420.
        // ~300 bytes of headroom.
        //
        // Raised from 601,700 on 2026-11-22: CI read 602,249 (601,420 on
        // `main`, +829). A spacing fraction (`p: '1/2'`) lowers bare and is
        // reported, which adds a collector, a findings family and the percent
        // formatting; the spacing key list moves into the lowering so every
        // build reads it; and `leading` checks that `text` is a font size
        // before it folds. ~300 bytes of headroom.
        //
        // Raised from 602,550 on 2026-11-24: CI read 602,249 on `main`; this
        // branch measures +5,453 over `main` with the same toolchain (598,977
        // -> 604,430, un-optimized, gzip -9 of the nodejs parser build). A
        // bracketed value writes the class its key writes and is reported as
        // the value it stands for (`bracket_spelling`, the trial in
        // `bracket_swaps`, `swap_bracketed`), and a slash opacity on a colour
        // key is reported with the `op` its modifier names (`modifier_op`,
        // the two slash collectors). Reporting through a swap rather than
        // merging each family's findings back in keeps a new family free; the
        // merge cost +18,862 as a sort per family, +7,771 as a rotation.
        // ~300 bytes of headroom.
        //
        // Raised to 609,100 on 2026-11-25: +895 over `main` with the same
        // toolchain (604,431 -> 605,326): a shadow's `{ size, op }` goes
        // through the colour object's formatter (`value_member`,
        // `format_value_object`), a shadow key's slash string is reported with
        // the member to write (`slash_member`), and a size held in a variable
        // is noted from the invalid-opacity walk, not a family of its own
        // (+1,263 as one). CI reads `main` at 607,897.
        // Raised to 609,650 on 2026-11-25: 605,882 on the same toolchain, +1,451
        // over `main`. Every CSS Values 4 unit bracketed (+174), and a shadow
        // size reported as its string on the key would be (+382: one view of
        // an object that holds one, `sizes_as_values`; `collect_group` takes a
        // slice so its callers share one copy, +1,211 with an iterator each).
        // Raised to 610,450 on 2026-11-27: CI reads 610,148, +2,251 over
        // `main`'s 607,897 and +498 over the raise above, from each slash
        // report carrying the member it replaces and from Tailwind's
        // shadow-bracket test on the engine, not measured one by one.
        // Raised to 612,400 on 2026-11-30: 612,272, +2,028 over `main` at
        // `fe5c4507` (610,244), both built in one container and read as this
        // gate reads them, from Tailwind's `has-*` compound: the measured
        // `is_has_argument_variant` table, the `has` argument collector and
        // its two diagnostics.
        // Raised to 613,000 on 2026-11-30: 612,862, +590 over the 612,272
        // above, read the same way in the same container, from the `not` form
        // of both `has` diagnostics (two texts, two helps) and `has` under a
        // named group/peer and under `not`.
        // Raised to 613,600 on 2026-12-01: 613,304, +404 over `main` at
        // `d8ae189e` (612,900), read the same way in the same container. A
        // runtime value under a variant takes the prefix the static lowering
        // writes for its chain (`variant_chain_prefix`, a probe leaf lowered
        // through the chain) rather than the keys joined with `:`.
        // Raised to 614,000 on 2026-12-01: 613,693, +389 over `main` at
        // `d44fd2d1` (613,304), read the same way in the same container. A
        // runtime value's variable name keeps only what a CSS identifier reads
        // (`variable_name_segment`), and its prefix takes `_` for a space as a
        // static value does.
        // Raised to 614,400 on 2026-12-02: 614,331, +682 over `main` at
        // `1a68b209` (613,649), read the same way in the same container. The
        // engine writes what the runtime writes for a key outside its tables:
        // `bgPos` with `_` bracketed, `container: 'name'` as
        // `@container/name`, a fractional or negative gradient position
        // bracketed, and a leading-dot decimal with a unit bracketed.
        // Raised to 614,550 on 2026-12-03: 614,493, +146 over `main` at
        // `185a8fe9` (614,347), same container: a negative mask stop keeps its sign in a spacing `calc` bracket (TASK-13.129).
        // Lowered to 613,750 on 2026-12-03, measured 613,683 (614,347 on
        // `main`): every number a key writes is spelled by one
        // `numeric_utility`, which replaced the sign and bracket arms of the
        // angle, gradient-stop and mask-stop paths (-810 B against the arms).
        // Raised to 613,950 on 2026-12-03, measured 613,882 (+199): a numeric string in an object member (`dir: '-45'`, `angle`, a mask stop) lowers like its number (TASK-13.141).
        // Raised to 614,150 on 2026-12-04, measured 614,094 (613,882 on `main`, same container): a radial `bgImg` direction number is written bare and a numeric-string `op` is its number (TASK-13.143, 13.145).
        // Raised to 614,300 on 2026-12-07, measured 614,212 (613,029 on `main`, same container, node gzip level 9): an imported sz object lowers in a spread, a ternary branch and an array element, and a name the file binds again is not read as its import (TASK-13.30); the bound-name insert is out of line, which saved 1,470 B against inlining it.
        // Measured 614,276 on 2026-12-07 with the name guard read by scope (a binding withdraws the import only where it is visible, a closer binding withdraws an outer declarator, every rebinding write counts): the scope stack is two saved fields and the visitors are out of line, 2,331 B less than a stack with inlined visitors.
        // Lowered to 610,800 on 2026-12-07, measured 610,731 (614,276 before, same container): a declarator keeps a pointer to its initializer instead of a visitor walking the program for it on every lookup, and the bindings are indexed by name; the scope also opens on a switch, a static block and a class expression, skips TS types, and gives each write to the binding it reaches.
        // Raised to 610,950 on 2026-12-07, measured 610,898 (+167): a scope ends before its end offset, a namespace body holds its own declarations, a write through a TS wrapper counts, and each write is matched to its binding in one pass over the bindings. A sorted list with a binary search would be linear in declarators too, at 1.8 KB more for `sort_unstable`.
        // Raised to 615,170 on 2026-12-08, measured 614,866 on CI (612,935 on `main`, +1,931): the `serde_json` release that patches RUSTSEC-2026-0649 and 0650.
        // Lowered to 612,800 on 2026-12-08, measured 612,511 without `wasm-opt` as CI builds it (614,913 on `main` the same way): the scope and resolver work above, on top of the patched `serde_json`.
        // Raised to 613,120 on 2026-12-12, measured 612,821 the same way (612,588 at the merge base): module facts list a statement that names nothing (`import './x'`) as a bare load, which the RSC module graph reads in place of its line scanner. Reading the module record's request map and sorting it measured +2,907; the loop over top-level statements is the +233 kept. Measured 612,870 with a clause of inline types only (`import { type T } from './x'`) read as a bare load too (+49).
        // Raised to 613,550 on 2026-12-20: a guarded spread `c && {…}` and a `null`/`undefined`/`false` side take the style, and the style goes into a spread by edits at its own punctuation, so an element or a `szr(…)` call inside it keeps its own edit. +442 over `main` built the same way (612,861 to 613,303, one macOS host); CI read 612,804 on `main`. The first version was +684; moving `SpreadSide::of` out of line and dropping `prepend_right` took 242 of it.
        // Raised to 715,700 on 2026-12-20, measured 715,398 without `wasm-opt` (613,302 on `main` the same way, one macOS host; 672,134 against 568,909 after `wasm-opt -O`): oxc 0.158.0 to 0.163.0, on Rust 1.98.0, the oldest it builds with. The parser crate is nearly all of the +102,096: from 0.160.0 it reads `(…)` once with a cover grammar and keeps a failed type-argument guess, which is what stops a nested `a<(b = …)` from doubling the parse at every level (232 bytes took 742 MB). oxc 0.160.0 read 696,725 on Rust 1.100.1. `oxc_parser` has no feature that leaves the new code out; built at opt-level `"s"`, the 0.160.0 parser alone was 36 KB smaller and parsed about as fast as 0.158.0 did, which is not taken here.
        // Raised to 716,700 on 2027-01-01, measured 716,552 without `wasm-opt`
        // (715,650 on `main` the same way): `has-nested-state` covers a state
        // under `not`, `data`, `aria` or a breakpoint, and its help writes the
        // state as a CSS selector.
        maxGzipBytes: 716_700,
    },
    // The VS Code extension: one CommonJS file that `packages/vscode/esbuild.mjs`
    // bundles from the compiler's source, unminified, and that every editor
    // with the extension loads at activation. It had no ceiling, so a heavy
    // import in the compiler grew it unseen. Measured 2026-10-19, gzip -9 of
    // `dist/extension.js` (raw bytes in brackets): 46,531 [195,793] at main
    // bd3f3f33, 51,219 [211,264] on `feat/0.18.0-diagnostic-render`. Most of
    // the 4,688 is the extension reporting each sz key with the code and
    // words of the diagnostic registry (+3,864, 62704628); the bit-parallel
    // typo search (+215), the template segments (+289), the tables moving to
    // leaf modules (+186) and smaller steps are the rest (per-commit deltas
    // from a worktree build, whose module path comments differ, so only the
    // deltas carry over). Budget the usual ~300 above.
    //
    // 49,180 on 2026-10-20, lowered from 51,500: the compiler's browser lane
    // now renders its development warnings from the registry, and the
    // extension, built without `NODE_ENV`, carried those templates (53,138)
    // to print warnings into the extension host's log. `esbuild.mjs` now
    // builds it as production, which folds them out.
    //
    // Raised from 49,500 on 2026-10-21, measured 49,629: the extension keeps
    // the tooling metadata of the 0.18 registry, the editor words of each id
    // (+468 raw) and the canonical key forms with their value types (+438
    // raw). A module order that measured smaller was a compression accident
    // nothing would hold, so it was not taken. Budget the usual ~300 above.
    //
    // Raised from 49,950 on 2026-10-27, measured 49,989 (49,856 before): the
    // theme categories editors read went from 7 to 18 with the namespaces the
    // types take, +129 gzip in the tooling metadata. Budget the usual ~300 above.
    {
        name: '@csszyx/vscode extension bundle',
        kind: 'file',
        target: 'packages/vscode/dist/extension.js',
        // Raised from 50,300 on 2026-11-07, measured 50,587: the grid line
        // names lowering it carries with the compiler's (see that budget).
        // Raised from 50,900 on 2026-11-13, measured 51,095: the
        // `lone-surrogate` fallback kind, its reason and its advice in the
        // diagnostic tables it bundles (50,889 with the same files from
        // `main`, same build). Raised from 51,400 on 2026-11-16, measured
        // 51,407: the scanner reads `sz` through the shared attribute reader,
        // so `sz = {{…}}` is an expression the editor reads (+163 gzip -9).
        // Raised from 51,700 on 2026-11-21, measured 51,790 (51,521 at the
        // branch base): the numeric lowering it carries with the compiler's
        // (see that budget). ~300 bytes of headroom. Raised from 52,050 on
        // 2026-11-24, measured 52,443: the bracket lane it carries with the
        // compiler's (a bracketed value writes the class its key writes for
        // the value without brackets, with the words of `redundant-bracket`
        // and the `type-hint` form). ~300 bytes of headroom.
        // Raised to 53,050 on 2026-11-24, measured 52,754: a slash opacity on a
        // colour key is reported again (`slash-opacity-string`,
        // `color-slash-opacity`), whose words only a development build prints.
        // Raised to 53,500 on 2026-11-26, measured 53,216: the two slash
        // reports name the member they replace and the shadow's colour key.
        // Raised to 53,900 on 2026-12-03, measured 53,855 (53,792 on `main`):
        // the shared `numericUtility` (every number one formatter) costs this
        // bundle +18 over the per-family arms, while the wasm parser lost 810.
        // Earlier the same day 53,837:
        // a negative mask stop keeps its sign in a spacing `calc` bracket (TASK-13.129).
        // Raised to 53,950 on 2026-12-03, measured 53,915: a numeric string in an object member (`dir: '-45'`, `angle`, a mask stop) lowers like its number (TASK-13.141).
        // Raised to 54,300 on 2026-12-22, measured 54,021 (53,847 on `main`): the `unknown-key` help names a docs search for the words of the key and `csszyx_lookup`.
        // Raised to 54,350 the same day, measured 54,307: the `unknown-key` help leaves its docs search out for a key with no ASCII word, so the clause is a computed value.
        // Raised to 61,750 on 2027-01-01, measured 61,610 (54,300 on `main`):
        // the editor suggests every key and value the `sz` type names, from
        // lists generated from the type, and `has-nested-state` covers a state
        // under `not`, `data`, `aria` or a breakpoint, and its help writes the
        // state as a CSS selector. No app ships this bundle.
        // Raised to 62,800 the same day, measured 62,699: the extension reads an
        // `sz` object with the shared JavaScript lexer, so a comment in it is
        // no longer read as code.
        maxGzipBytes: 62_800,
        // Built as production, so the leak gate reads it, except for the ids
        // whose words the extension shows as its own editor diagnostics
        // (`diagnostic-provider.ts`, from `SZ_EDITOR_DIAGNOSTIC_TEMPLATES`).
        templateFree: { allowedIds: EDITOR_IDS },
    },
    // The CDN bundles, which a `<script>` tag loads whole: unpkg and jsdelivr
    // serve the production one at the package root, and nothing priced it.
    // Measured 2026-10-20: 16,097 production, 24,368 development (the
    // sentences and the development warnings the production one folds out).
    // Budget the usual ~300 above.
    //
    // Lowered from 16,400 and 25,400 on 2026-10-21, measured 15,854 and
    // 22,351 (16,117 and 25,355 before): both are built from the compiler's
    // `dist` instead of its source (`packages/csszyx/cdn-build.mjs`), so they
    // get the chunk layout the compiler's build sets up for gzip and one copy
    // of `errors` (the source's and `dist/errors.mjs` before), and the
    // development one one copy of the reporter and its templates (the
    // source's `report.ts` and `dist/report.mjs` before). `build` names the
    // options the file is written from, so the gate reads the layout back
    // from the same build: the per-key rows have to come before the key
    // tables, as in the compiler's own budget, and a bundle built from the
    // source again has neither chunk and fails here.
    {
        name: 'csszyx CDN bundle',
        kind: 'file',
        target: 'packages/csszyx/dist/browser.iife.js',
        // Raised from 16,200 on 2026-11-07, measured 16,347: the grid line
        // names lowering (see the compiler's budget). Raised from 16,650 on
        // 2026-11-21, measured 16,662 (16,497 at the branch base): the numeric
        // lowering (see the compiler's budget). Raised from 16,950 on
        // 2026-11-22, measured 17,023 (16,745 at the branch base): the
        // bracket lane (see the compiler's budget).
        // Lowered from 17,300 on 2026-11-23, measured 16,825: a slash opacity
        // in a colour string or in `color` goes straight through, so the
        // drop, its two collectors and their words are gone. ~270 above.
        // Raised to 17,300 on 2026-11-23, measured 17,035: a bracketed value
        // writes the class its key writes for the value without brackets,
        // which takes a trial lowering in production too (ADR 0037 §2).
        // Raised to 17,600 on 2026-11-25, measured 17,305 (17,197 on `main`): a
        // shadow's `{ size, op }` lowers through the colour object's builder,
        // the size through the key's own string lane.
        // Raised to 17,650 on 2026-12-02, measured 17,618: a gradient
        // position brackets a fraction or a negative number, as the engine
        // does (see the compiler's `./browser` budget).
        // Raised to 17,700 on 2026-12-03, measured 17,691 (17,646 on `main`):
        // a negative mask stop (see the compiler's `./browser` budget).
        // Raised to 17,750 on 2026-12-03, measured 17,715 (see the compiler's `./browser`).
        maxGzipBytes: 17_750,
        // A `<script>` tag loads it as built, so the leak gate reads its bytes.
        templateFree: {},
        build: cdnBuildOptions('production'),
        moduleOrder: ['per-key-rows-', 'closed-enum-tables-'],
        // Its sinks are read as an app's (ADR 0031 §6): every line it prints
        // and every error it throws carries a code the registry lets print in
        // production. The file holds only what `browser.ts` reaches, so the
        // codes of every browser source are allowed and those of its own
        // sources required.
        productionCodes: productionCodesOf(registry.DIAGNOSTICS, browserSourceFiles()),
        requiredCodes: productionCodesOf(registry.DIAGNOSTICS, sourcesOf('csszyx')),
        // `reportUnreadable` prints an error the parse or the transform threw
        // that is not the attribute's syntax as it was thrown: a csszyx error
        // carries its own code, and anything else is not csszyx's to word.
        passthroughSinks: ['error: <expr>'],
    },
    // The development one raised from 24,650 on 2026-10-20, measured 24,795
    // (+427): the errors it can throw (`sz-object-depth`,
    // `options-object-required`, `sz-attribute-syntax`) carry the registry's
    // words, help and note included, where they threw a one-line sentence,
    // and the error class came with them. The production one measured 16,069
    // (-28) the same day. Raised again to 25,400 on 2026-10-20, measured 25,114
    // (+319): `unserved-variant` prints only in Node, but its gate reads
    // `typeof window`, which no bundler folds, so the table (84), the words
    // (120) and the report (~109) ride along, as every Node-only line does.
    // Raised to 22,800 on 2026-10-24, measured 22,724 (+41): every table the
    // lowering reads with an authored key or value goes through one own-entry
    // lookup, so `constructor` or `toString` no longer reads `Object.prototype`
    // and writes the text of a function as a class. Making the tables
    // themselves prototype-free cost +137 here and was dropped. Raised to
    // 23,000 the same day, measured 22,949 (+225): `op` is read as a percent
    // (`/[33.3%]`, where `/[33.3]` was 3,330%), a percent string is kept, and
    // anything else writes the colour alone with `opacity-value`, whose words
    // the development build prints; the production one measured +139. Raised
    // to 23,200 on 2026-10-25, measured 23,147 (+163): a value in the brackets
    // csszyx writes itself (`w: '[100px]'`) writes nothing and reports
    // `bracketed-value`, whose words only this build prints; the production
    // one measured +46, against +105 for a matched-bracket scan. Raised to
    // 23,300 on 2026-10-26, measured 23,209 (+9 over): an `op` between 0 and
    // 1 is written as the percent it is and reported (`opacity-value`,
    // `fraction` form), because 0.17 wrote `op: 0.05` as 5%; the user chose
    // the report over an upgrade note alone. Raised to 23,550 on 2026-10-26,
    // measured 23,285 (+46 against 23,239): a named container's query is
    // mapped when the key is camelCase (`@maxLg/sidebar` → `@max-lg/sidebar`,
    // +41, the same in production). The help of `unserved-variant`'s new
    // `container-name` form cost +44 more and was taken out: the registry
    // marks a form only the build reports (`buildForms`), and the browser
    // module leaves its words out. Budget 265 above, on the user's
    // call. Raised from 23,550 to 23,900 on 2026-11-07, measured 23,629,
    // over the old budget: grid line names lowering (see the compiler's
    // budget). Budget 271 above, about the same margin. Raised from 23,900
    // to 24,200 on 2026-11-20, measured 23,940, over the old budget: a
    // number or a string on a key typed `boolean` (`truncate: 2`) is
    // reported in development (`closed-enum-value`, form `flag`), which
    // ships the list of those keys and the form's words. Production is
    // unchanged. Budget 260 above, on the user's call. Raised from 24,200 to
    // 24,600 on 2026-11-22, measured 24,333 (24,121 on `main`): the words of
    // `off-scale-value`'s new `fraction` form, which development prints
    // (`p: '1/2'`), and the font-size check before `leading` folds into
    // `text`. Production carries the checks but not the words: the production
    // bundle measured 16,748 (16,654 on `main`), under its budget. Budget 267
    // above. Raised from 24,600 to 25,000 on 2026-11-22, measured 24,717
    // (24,338 at the branch base, +379): the bracket lane, and in
    // development the trial lowering that says whether `'[…]'` writes the
    // class its value without brackets writes (`redundant-bracket`) with its
    // words. Production +278. That note as an id of its own measured 24,731
    // (+14).
    {
        name: 'csszyx CDN development bundle',
        kind: 'file',
        target: 'packages/csszyx/dist/browser.dev.iife.js',
        // Lowered from 25,000 on 2026-11-23, measured 24,190: a slash opacity
        // in a colour string or in `color` goes straight through, so the
        // drop, its two collectors and their words are gone. ~270 above.
        // Raised to 24,900 on 2026-11-23, measured 24,618: a bracketed value
        // writes the class its key writes for the value without brackets,
        // which takes a trial lowering in production too (ADR 0037 §2).
        // Raised to 25,500 on 2026-11-24, measured 25,202: a slash opacity on a
        // colour key is reported again (`slash-opacity-string`,
        // `color-slash-opacity`), whose words only a development build prints.
        // Raised to 26,050 on 2026-11-25, measured 25,756 (25,481 on `main`):
        // the shadow size object, a shadow key's slash string reported with the
        // member to write, and `variable-shadow-opacity`'s words.
        // Raised to 26,450 on 2026-11-26, measured 26,165: a shadow bracket is
        // a colour by Tailwind's own test (a `color:` hint, a leading `#` or
        // colour function, one colour word).
        // Raised to 27,300 on 2026-12-03, measured 27,259 (26,897 before): the
        // development report store, its 20-per-diagnostic and 60-in-all
        // console caps, and `__csszyx_dev.reports()` (TASK-13.127).
        // Raised to 27,450 on 2026-12-03, measured 27,413: the council fixes
        // to the report store (`__csszyx_dev`, the `console` cap line, caps
        // per form, a guarded install, repeats of a runtime warning kept).
        // Raised to 27,530 on 2026-12-03, measured 27,489: the second review's
        // fixes (a private store when the shared one is frozen, `reports`
        // reinstalled, cap lines printed without being kept).
        // Raised to 27,560 on 2026-12-03, measured 27,544 (27,495 on `main`):
        // a negative mask stop (see the compiler's `./browser` budget).
        // Raised to 27,600 on 2026-12-03, measured 27,571 (see the compiler's `./browser`).
        // Raised to 27,900 on 2026-12-22, measured 27,697 (27,474 on `main`): the `unknown-key` help names a docs search for the words of the key, and this bundle prints it. The loop that joins the words is 100 bytes larger than a regex split and allocates less per message (`check-diagnostic-cost.mjs`).
        // Raised to 28,600 on 2027-01-01, measured 28,480 (27,751 on `main`):
        // `has-nested-state` covers a state under `not`, `data`, `aria` or a
        // breakpoint, and its help writes the state as a CSS selector.
        // Development bundle only.
        maxGzipBytes: 28_600,
        build: cdnBuildOptions('development'),
        moduleOrder: ['per-key-rows-', 'closed-enum-tables-'],
    },
    // What Node loads for the two entries the build tools import: the engine
    // calls and the diagnostic renderer, which reads the diagnostic registry
    // and the key tables. Measured 2026-10-19 from a fresh process, p50 of 30
    // each: importing `./engine` took 1.76 ms at 6,631 gzip bytes, 4.69 ms
    // once the renderer pulled the whole browser lowering in for its tables
    // (49,614), and 3.61 ms after the tables moved to their own module
    // (30,115). `./internal` measured 33,093 the same day. Budgets the usual
    // ~300 above the measurement.
    //
    // Raised 2026-10-20 from 30,400 / 33,400, measured 30,964 / 33,882 (+702
    // / +703 against 30,262 / 33,179): the engine's error classes extend
    // `CsszyxError` and carry the registry's `code` and `args`, so both
    // entries load `./errors` (394) and the code that fills those args
    // (`transform-rust` +192, `transform-select` +119). Branding the classes
    // without extending measured 30,594 / 33,510, still over (user accepted).
    //
    // Lowered 2026-10-21 from 31,250 / 34,200, measured 25,652 / 28,678
    // (-6,320 / -6,320 against 31,972 / 34,998 with the 0.18 words in): the
    // renderer reads `diagnostic-registry.generated.ts`, which now carries per
    // id only what a line is rendered from (id, position, arg joiners,
    // `variesBy`, words); the summaries, surfaces, forms and arg types moved
    // to `diagnostic-spec.generated.ts`, which no compiler entry imports
    // (`tests/diagnostic-render-specs.test.ts`). Importing `./engine` took
    // 4.95 ms p50 against 5.30 ms before, p50 of 60 fresh processes on the
    // devcontainer, where the 1.76 ms above measures about 5 ms.
    //
    // The state-variant table (`unserved-variant`, its forms generated from
    // Tailwind) stays in the lowering's chunk, which the root loads and
    // neither entry does. Grouped into the key tables' chunk, which both
    // load, it cost `./engine` +166 and `./internal` +165 gzip bytes on
    // 2026-10-21, under the ~300 headroom of each. `excludedModules` reads the
    // module-start markers of the files each entry loads, so the drift fails
    // at any size.
    //
    // Raised 2026-10-21 from 25,950 / 29,000, measured 26,936 / 29,974
    // (+1,284 / +1,296 against 25,652 / 28,678): the errors these entries
    // throw now carry the registry's words in full — `engine-version-skew`,
    // `internal-error`, `wasm-engine-unavailable`, and on `./internal`
    // `template-sz-invalid`, `template-runtime-value` and
    // `peer-module-unresolved` — each one plain literal of
    // `diagnostic-browser.generated.ts`, which the bundle keeps alone
    // (`tests/engine-entry-isolation.test.ts` pins which). Kept in full on
    // the user's call (2026-10-21) rather than cut to a compact line.
    //
    // Raised 2026-10-21 from 27,250 / 30,250, measured 27,103 / 30,135
    // (+139 / +131 against 26,964 / 30,004): a development render refuses a
    // diagnostic missing a required arg or a form with no sentence
    // (`assertFillable`, +189), the registry gained the
    // `stale-binding-versions` and `sz-attribute-syntax` `end` forms (+60),
    // and `diagnosticPath` changed (+11). Marking each arg's optionality as
    // an object per arg cost a further +221 / +234; the generator now writes
    // an entry's args as one string (`'form key replacement?'`) and its list
    // joiners apart (`templateArgs`, `templateJoiners`), which removes that
    // and keeps the check's semantics. Budgets the usual ~300 above.
    //
    // Raised 2026-10-22 from 27,400 / 30,450, measured 28,199 / 31,234
    // (+1,096 / +1,099 against 27,103 / 30,135): the engine's per-file spans
    // cross as length-prefixed text read by one decoder in
    // `engine-spans.ts` instead of napi objects or `JSON.parse`, which takes
    // 1.75 ms off 800 clean files and lowers the diagnostic-cost scavenges.
    // Folding the decoder's readers into one shared list reader and dropping
    // dead helpers saved 157 bytes; the rest is the decoder and its error
    // messages. Minifying these entries (about −5.3 / −6.1 KB) was measured
    // and not taken: most build tools ship readable Node code, and a
    // minified stack trace names `I` where it named `runWasmBatch`.
    //
    // Raised 2026-10-23 from 28,500 / 31,550, measured 28,641 / 31,671
    // (+442 / +437 against 28,199 / 31,234): the byte-offset locator in
    // `engine-spans.ts` reads only the lines holding non-ASCII text, which
    // takes 42% off placing positions across this repository's 382 source
    // files and 63% off the index memory a cached result holds. One shared
    // walk for indexing and lookup, and one table builder for ASCII and
    // non-ASCII sources, saved 187 bytes; the rest is the line table and the
    // marks that keep a lookup on a long minified line bounded. The built
    // chunk carries no comments, so this is code. Raised on the user's call.
    {
        name: '@csszyx/compiler `./engine`, loaded by Node',
        kind: 'node-entry',
        target: 'packages/compiler',
        subpath: './engine',
        // 29,050 on 2026-10-26, measured 28,974: the `opacity-value`
        // `fraction` form's words, which the engine's issues render with.
        // 29,550 on 2026-10-27, measured 29,470 (28,990 before): every
        // single-file engine call refuses the positional shape, ~260 of it the
        // words of that one form, from its own export so the other forms of
        // `options-object-required` stay out (all of them cost +808).
        // 30,250 on 2026-10-31, measured 29,932: the class-name encoder and
        // the mangle checksum moved here from the wasm entry the plugin
        // imported, on both artifacts behind `chooseEngine` and the version
        // check, so a native build no longer loads the wasm to mangle (about
        // 5 MB of resident memory a process); and the wasm module-link scan
        // goes in runs of 8 MB of source. Raised on the user's call.
        // 30,500 on 2026-11-04, measured 30,154 (29,925 before): no code
        // grew. `./template` now shares the engine-choice chunk, so Rolldown
        // split it from the transform-select chunk `./engine` and
        // `./internal` load alone, and this sum pays one more file's gzip
        // header and dictionary. Merging the two with a `codeSplitting`
        // group was measured: 0.2 to 0.8 ms faster per Node import, no
        // resident-memory change, none in a Vue build, and any added group
        // re-lays out the browser `transform-core` chunk (`./browser` +107).
        // 31,200 on 2026-11-08, measured 30,581: the `underscore-space` registry entry and the step that moves its fact out of
        // `issues`, so no lane renders a verdict the engine did not make.
        // 31,650 on 2026-11-18, measured 31,341: `classAttributeReadings` on
        // both artifacts, which the mangle census decodes attribute strings
        // through.
        // 31,950 on 2026-11-21, measured 31,695 (31,424 at the branch base):
        // numbers and numeric strings lowered by what the bracket means
        // (the four numeric key cells, and `__szFactorVar` for a runtime
        // value on a factor key).
        // Raised to 32,000 on 2026-11-24, measured 31,960: the two slash-opacity
        // reports carry a note.
        // Raised to 32,350 on 2026-11-25, measured 32,062 (31,960 on `main`):
        // `{ size, op }` on the shadow keys and `variable-shadow-opacity`.
        // Raised to 32,750 on 2026-12-14, measured 32,568 (32,446 on `main`):
        // the words computed values write around what they read moved from
        // code into the registry, so the prose gate reads them (TASK-20).
        // Raised to 33,150 on 2026-12-17, measured 33,016: spans format 2
        // carries each key's value, read when a report asks for it, and the
        // dead-class words name it (`writtenValue`).
        // Raised to 33,550 on 2026-12-22, measured 33,253 (33,044 on `main`): the `unknown-key` help names a docs search for the words of the key and `csszyx_lookup`.
        // Raised to 33,600 on 2026-12-28, measured 33,547: no source of the entry
        // changed. The engine digest it carries and the hashed names of its
        // chunks compress to a few bytes more or less, 33,537 to 33,552 over
        // four builds.
        // Raised to 33,800 on 2026-12-29, measured 33,730 (33,540 on `main`):
        // `runtime-value` gained the words of two forms, for an option of a
        // ternary that leaves the CSS variable of its key unset.
        // Raised to 33,900 on 2026-12-30, measured 33,840: `unsupported-dynamic-sz`
        // gained the words of a form, for an element inside an `sz` value.
        // Raised to 35,250 on 2027-01-01, measured 35,091 (33,885 on `main`):
        // `has-nested-state` covers a state under `not`, `data`, `aria` or a
        // breakpoint, and its help writes the state as a CSS selector.
        // Raised to 35,450 on 2027-01-02, measured 35,288: a custom
        // selector comes out of its brackets under `has`, `group` and `peer`.
        maxGzipBytes: 35_450,
        excludedModules: [
            'src/state-variants.generated.ts',
            'src/template-sz.ts',
            'src/peer-module.ts',
        ],
    },
    {
        name: '@csszyx/compiler `./internal`, loaded by Node',
        kind: 'node-entry',
        target: 'packages/compiler',
        subpath: './internal',
        // 32,100 on 2026-10-26, measured 32,007: the same words, and the
        // migrate class-name options object. 32,500 on 2026-10-27, measured
        // 32,427 (32,023 before): the same engine-call refusal. 33,050 on
        // 2026-10-31, measured 32,759: the same encoder, checksum and runs.
        // 31,000 on 2026-11-04, measured 30,663: a template adapter's kit
        // moved to `./template`, and with it `magic-string`, which every
        // build loaded through this entry: 2 ms and 1.2 MB importing this
        // entry alone, about 0.3 MB and no time above the noise in the
        // whole plugin process.
        // 31,700 on 2026-11-08, measured 31,089: the `underscore-space` registry entry and the step that moves its fact out of
        // `issues`, so no lane renders a verdict the engine did not make.
        // 32,050 on 2026-11-18, measured 31,748: `classAttributeReadings`
        // (see `./engine`).
        // 32,400 on 2026-11-21, measured 32,105 (31,829 at the branch base):
        // the numeric lowering (see `./engine`).
        // 32,750 on 2026-11-25, measured 32,471 (32,366 on `main`): the shadow
        // size object (see `./engine`).
        // 33,350 on 2026-12-08, measured 33,050 (32,880 on `main`): the
        // renderer takes `withPosixSeparators`, which the CLI, the build
        // plugin and the oracle now share from `./posix-path` instead of a
        // copy each, from a chunk of its own (see `.`).
        // Raised to 33,750 on 2026-12-17, measured 33,629: spans format 2
        // carries each key's value, read when a report asks for it, and the
        // dead-class words name it (`writtenValue`).
        // Raised to 34,200 on 2026-12-22, measured 33,924 (33,658 on `main`): the `unknown-key` help names a docs search for the words of the key and `csszyx_lookup`, and `keyWords`, which splits a key into those words, is exported here for the MCP server.
        // Raised to 34,450 on 2026-12-29, measured 34,364 (34,174 on `main`):
        // the two new forms of `runtime-value` (see `./engine`).
        // Raised to 34,500 on 2026-12-30, measured 34,474: the words of
        // `unsupported-dynamic-sz` (see `./engine`).
        // Raised to 34,550 the same day, measured 34,519: the words of
        // `fallback-nudge`, which say when a class has CSS.
        // Raised to 35,900 on 2027-01-01, measured 35,725 (34,519 on `main`):
        // the words and selectors of `has-nested-state`, as `./engine`.
        // Raised to 36,100 on 2027-01-02, measured 35,922: a custom
        // selector comes out of its brackets, as `./engine`.
        maxGzipBytes: 36_100,
        excludedModules: [
            'src/state-variants.generated.ts',
            'src/template-sz.ts',
            'src/peer-module.ts',
        ],
    },
    {
        name: '@csszyx/compiler `./template`, loaded by Node',
        kind: 'node-entry',
        target: 'packages/compiler',
        subpath: './template',
        // Measured 32,324 on 2026-11-04: what a template adapter lowers with,
        // loaded only when a build meets a `.vue` or `.svelte` file.
        // 33,400 on 2026-11-08, measured 32,757: the `underscore-space` registry entry and the step that moves its fact out of
        // `issues`, so no lane renders a verdict the engine did not make.
        // 33,700 on 2026-11-18, measured 33,416: `classAttributeReadings`
        // (see `./engine`).
        // 34,050 on 2026-11-21, measured 33,769 (33,497 at the branch base):
        // the numeric lowering (see `./engine`).
        // 34,400 on 2026-11-25, measured 34,139 (34,034 on `main`): the shadow
        // size object (see `./engine`).
        // 34,850 on 2026-12-17, measured 34,654: the `diagnostics-at-error`
        // registry entry (see `./report`).
        // Raised to 35,250 on 2026-12-17, measured 35,092: spans format 2
        // carries each key's value, read when a report asks for it, and the
        // dead-class words name it (`writtenValue`).
        // Raised to 35,600 on 2026-12-22, measured 35,328 (35,122 on `main`): the `unknown-key` help names a docs search for the words of the key and `csszyx_lookup`.
        // Raised to 35,650 the same day, measured 35,617: the `unknown-key` help leaves its docs search out for a key with no ASCII word, so the clause is a computed value.
        // Raised to 35,900 on 2026-12-29, measured 35,812 (35,622 on `main`):
        // the two new forms of `runtime-value` (see `./engine`).
        // Raised to 35,950 on 2026-12-30, measured 35,922: the words of
        // `unsupported-dynamic-sz` (see `./engine`).
        // Raised to 36,000 the same day, measured 35,967: the words of
        // `fallback-nudge`, which say when a class has CSS.
        // Raised to 37,350 on 2027-01-01, measured 37,173 (35,967 on `main`):
        // the words and selectors of `has-nested-state`, as `./engine`.
        // Raised to 37,550 on 2027-01-02, measured 37,370: a custom
        // selector comes out of its brackets, as `./engine`.
        maxGzipBytes: 37_550,
        excludedModules: ['src/state-variants.generated.ts'],
    },
    {
        name: '@csszyx/compiler `./posix-path`, loaded by Node',
        kind: 'node-entry',
        target: 'packages/compiler',
        subpath: './posix-path',
        // Measured 374 on 2026-12-08: the path-separator helpers and the
        // chunk the renderer shares, nothing else, so the CLI's bin and the
        // plugin's `./postcss` load them without `./internal`. A ceiling so
        // an import added to `posix-path.ts` that pulls a shared chunk in
        // fails here.
        maxGzipBytes: 700,
    },
    // The plugin and the CLI run in Node at the start of every build, dev
    // server, test worker and CLI run, so every entry a user process imports
    // gets a ceiling on the files of its own package that it loads, shared
    // chunks included. The other csszyx packages it imports are not counted
    // here. Measured 2026-11-04. Headroom is 300 bytes, or 2% above
    // 30 KB: the shared chunks behind `.` and the Next and Jest lanes grow
    // together, by up to 1,834 bytes in one PR over the
    // 23 main commits before this one, and 300 would have made 3 of those
    // PRs raise 15 numbers. 2% still fails the 30 KB dependency this gate is
    // for.
    {
        name: '@csszyx/unplugin `.`, loaded by Node',
        kind: 'node-entry',
        target: 'packages/unplugin',
        subpath: '.',
        // Measured 119,372: +1,608 over 117,764 on main `02b6b2da`, for the
        // walk that follows `.gitignore`, the files `@source` takes back
        // (read as Tailwind reads a gitignored folder a rule opens, in the
        // caller's spelling of a linked root) and the `gitignored-sz`
        // warning with one `@source` per folder or file (ADR 0033). `./vite`
        // and `./webpack` re-export it from the same chunk, 76 gzip bytes
        // each of their own.
        // 122,700 on 2026-11-13, measured 122,370: the bundle pass that
        // inlines the class marks (with webpack's shortened export callees
        // and the calls a transformer stripped of their annotation), the
        // census of names left unmarked, and the `mangle-mark-missed` warning
        // (ADR 0034); the mangle passes split into named functions to keep
        // each under the cognitive-complexity limit. 123,700 on 2026-11-14,
        // measured 123,647: the census reads strings as JavaScript lexes
        // them, a helper the engine renamed is imported under its alias, and
        // the walk skips the build's own output folder. 124,600, measured
        // 124,537: each slim helper is imported by its alias on its own, a
        // module's runtime loads are read by a forward lexer that skips
        // comments, strings and regexes, and a variable the chunk declares
        // under the mark helper's name is not a missed mark. 124,950 on
        // 2026-11-15, measured 124,672: a directive ends where JavaScript
        // ends its statement, read past comments by the shared lexer.
        // 125,000 on 2026-11-16, measured 124,986: the transform and hot
        // update gates read an `sz`/`szs` attribute whatever the whitespace
        // around its `=`, one exported regex per name so only those two ship.
        // 125,550 the same day, measured 125,259, after review: the webpack
        // HTML mangle reads `class` through the shared HTML reader (spaced
        // `=`, unquoted values, any case). ~300 bytes of headroom.
        // 126,100 on 2026-11-18, measured 125,777: a template's classes are
        // read by its adapter's framework parser, cached per file, with the
        // HTML reader as the fallback. ~300 bytes of headroom.
        // 126,500 on 2026-11-20, measured 126,210: webpack's persistent
        // cache takes csszyx as a build dependency and in its version, and
        // every Vite environment's output directory stays out of the
        // prescan. ~290 bytes of headroom, on the user's call.
        // 130,300 on 2026-11-29, measured 130,008: the build reads the variant table off the project's Tailwind and hands it to `dynamic()` on every lane (ADR 0039). ~290 bytes of
        // headroom.
        // 130,750 on 2026-11-29, measured 130,459: the variant table module imports `registerVariantTable` through whichever of `@csszyx/dynamic` or `csszyx/dynamic` the project resolves, and the build warns once when neither does. Node-side only.
        // 131,700 on 2026-11-30, measured 131,397: the build reads the layer an `important` stylesheet's utilities sit in, writes the variant table on its own and warns once per state, and reads the table only once a module loads `dynamic()`. Node-side only.
        // 132,450 on 2026-12-07, measured 132,132 (131,538 before, same container): `importedStaticSz` is read from `csszyx.config` on every lane and by `check`, with a warning when a lane option disagrees (ADR 0043, TASK-37.1). Node-side only.
        // Measured 132,346 on 2026-12-07, after the review fixes on the same branch: the plugin shares the state-file writer with the Next commands. Node-side only.
        // 133,320 on 2026-12-08, measured 133,020: each file is handed only the exports its imports name, read off the import clause by one shared reader (`check` on 300 files and a 12,000-export module: 2.5 s to 0.16 s), plus the review fixes to the `importedStaticSz` edit path. Node-side only.
        // 134,030 on 2026-12-12, measured 133,729 (133,020 on main): the shared source readers of TASK-1.4/1.5/1.7/1.15/1.21 (`include`/`exclude` read as `check --ignore` reads them, runtime imports and the Next guard read only where they are code, `startsInCode`). The text readers could move into the engine's metadata (TASK-1.22). Node-side only.
        // Raised to 134,850 on 2027-01-01, measured 134,825: the build writes
        // the theme types to the file `build.themeTypes` names, and says when
        // the project's tsconfig leaves that file out. Node-side only.
        maxGzipBytes: 135_250,
        wrappers: ['./vite', './webpack'],
    },
    {
        name: '@csszyx/unplugin `./css-mangler`, loaded by Node',
        kind: 'node-entry',
        target: 'packages/unplugin',
        subpath: './css-mangler',
        // Measured 1,928.
        maxGzipBytes: 2250,
    },
    {
        name: '@csszyx/unplugin `./next`, loaded by Node',
        kind: 'node-entry',
        target: 'packages/unplugin',
        subpath: './next',
        // Measured 753.
        maxGzipBytes: 1100,
    },
    {
        name: '@csszyx/unplugin `./diagnostics`, loaded by Node',
        kind: 'node-entry',
        target: 'packages/unplugin',
        subpath: './diagnostics',
        // Measured 21,344. 22,700 on 2026-11-08, measured 22,417: the
        // comparison that asks the project's Tailwind whether an `_` reads as
        // a space, and its report, which `csszyx check` and the Next commands
        // import from here. 23,000 on 2026-11-09, measured 22,696: the same
        // comparison reads facts through one helper and splits whitespace as
        // the engine does. 23,700 on 2026-11-11, measured 23,386: the
        // readings per stylesheet prefix that `csszyx migrate` and the MCP
        // tools share (`underscore-roots.ts`). 24,650 on 2026-11-15, measured
        // 24,339: the config-file reader masks comments through the shared
        // lexer. Loading the lexer by `import()` measured 23,161 here but
        // gave it a chunk of its own, about 400 bytes more on every entry
        // that loads it statically, for no start-up time Node could measure.
        // 24,750 on 2026-11-16, measured 24,686: the shared lexer ends a line
        // comment at every line terminator and reads a `/*` that never closes
        // as JSX text. 24,850 on 2026-12-06, measured 24,795 (was 24,720):
        // the string order is the compiler's one copy, imported from
        // `@csszyx/compiler/internal` by two chunks here instead of written
        // into one, and every keyed sort calls `compareStrings`. The entry
        // loaded that compiler entry before. Node-side only. 25,050 on
        // 2026-12-07, measured 24,977 (was 24,795): every reader of a module
        // id takes its file through `moduleIdPath`, `moduleFormatOf` reads
        // no package for an id with no directory, and the bundler moved
        // `path-normalization.ts` into the chunk this entry shares. The
        // fragment lookup sits in `url-fragment.ts`, which only the main
        // entry loads (126 bytes less here than beside the other helpers).
        // 25,450 on 2026-12-07, measured 25,137 (24,977 before, same container): `importedStaticSz` is read from `csszyx.config` on every lane and by `check`, with a warning when a lane option disagrees (ADR 0043, TASK-37.1). Node-side only.
        // 25,700 on 2026-12-17, measured 25,514: the limiter counts findings at
        // `error` for the build's closing line, and the prescan's lines go
        // through it. Node-side only.
        // Raised to 27,100 on 2026-12-17, measured 26,890: the dead-class report says who writes a
        // class and what to write instead (`number-fix.ts`), and `csszyx check`
        // reads the same functions in place of its own copy.
        // Raised to 27,150 on 2027-01-01, measured 27,108: a utility whose own
        // name ends in a CSS keyword (`flex-initial`) is not reported.
        maxGzipBytes: 27_400,
    },
    {
        name: '@csszyx/unplugin `./next-turbo-loader`, loaded by Node',
        kind: 'node-entry',
        target: 'packages/unplugin',
        subpath: './next-turbo-loader',
        // Measured 78,516. 81,800 on 2026-11-09, measured 80,197: the
        // `_` facts the transform cache replays, and finding a value in its
        // class however its whitespace was written. 82,100 on 2026-11-14,
        // measured 81,993: each slim helper imported by its alias, and the
        // runtime loads read by the forward lexer. 82,700 on 2026-11-15,
        // measured 82,416: a directive ends where JavaScript ends its
        // statement, read past comments by the shared lexer.
        // 86,300 on 2026-11-29, measured 86,020: the build reads the variant table off the project's Tailwind and hands it to `dynamic()` on every lane (ADR 0039).
        // 86,650 on 2026-11-29, measured 86,376: the variant table module imports `registerVariantTable` through whichever of `@csszyx/dynamic` or `csszyx/dynamic` the project resolves, and the build warns once when neither does. Node-side only.
        // 87,400 on 2026-11-30, measured 87,088: the build reads the layer an `important` stylesheet's utilities sit in, writes the variant table on its own and warns once per state, and reads the table only once a module loads `dynamic()`. Node-side only.
        // 87,850 on 2026-12-07, measured 87,533 (87,063 before, same container): `importedStaticSz` is read from `csszyx.config` on every lane and by `check`, with a warning when a lane option disagrees (ADR 0043, TASK-37.1). Node-side only.
        // 88,300 on 2026-12-07, measured 88,004 (87,799 before): the loader reads `importedStaticSz` from a state file of its own, so a change of level does not re-run every module that reads a provider, and says a conflict again only when the value changes. Node-side only.
        // 89,070 on 2026-12-08, measured 88,772: each file is handed only the exports its imports name, read off the import clause by one shared reader (`check` on 300 files and a 12,000-export module: 2.5 s to 0.16 s), plus the review fixes to the `importedStaticSz` edit path. Node-side only.
        // 89,830 on 2026-12-12, measured 89,528 (88,772 on main): the shared source readers of TASK-1.4/1.5/1.7/1.15/1.21 (`include`/`exclude` read as `check --ignore` reads them, runtime imports and the Next guard read only where they are code, `startsInCode`). The text readers could move into the engine's metadata (TASK-1.22). Node-side only.
        // Raised to 90,975 on 2026-12-17, measured 90,771: the dead-class report (see
        // `./diagnostics`).
        // 91,069 on 2026-12-20, measured 91,069 (90,947 on main): the variant table reads a nested sample's `&`, `{` and `;` only where they stand in code (`cssCodeIndexOf`), so a `@custom-variant` with `&` in a string is kept and one that sets a declaration is left out (TASK-1.8). Node-side only.
        // 91,247 on 2026-12-22, measured 91,247 (91,069 on main): the acquire of the safelist lock waits up to 100 ms for a holder whose metadata file is not on disk yet, so `csszyx next watch` and the Turbopack loader meet a named holder and step aside (the watch process ended with "Lock file is already being held"), and the `EPERM` Windows gives a `mkdir` on a lock directory still being removed is waited for like a held lock.
        // Raised to 91,260 on 2027-01-01, measured 91,249: the same code, compressed
        // with the chunks `build.themeTypes` changed. Node-side only.
        // Raised to 91,340 the same day, measured 91,293: `flex-initial` (see
        // `./diagnostics`). Node-side only.
        maxGzipBytes: 91_580,
    },
    {
        name: '@csszyx/unplugin `./next-prebuild`, loaded by Node',
        kind: 'node-entry',
        target: 'packages/unplugin',
        subpath: './next-prebuild',
        // Measured 68,217. 71,050 on 2026-11-08, measured 69,676: the
        // `underscore-space` sites a shard carries, and the compiler's split.
        // 71,550 on 2026-11-14, measured 71,457: each slim helper imported
        // by its alias, and the runtime loads read by the forward lexer.
        // 71,650, measured 71,552: the import injection reads the whole
        // directive prologue, so it finds a `'use client'` after another
        // directive. 72,200 on 2026-11-15, measured 71,889: a directive
        // ends where JavaScript ends its statement, read past comments by the
        // shared lexer. 72,300 on 2026-11-16, measured 72,230: the shared
        // lexer ends a line comment at every line terminator and reads a `/*`
        // that never closes as JSX text.
        // 75,950 on 2026-11-29, measured 75,662: the build reads the variant table off the project's Tailwind and hands it to `dynamic()` on every lane (ADR 0039).
        // 76,300 on 2026-11-29, measured 76,010: the variant table module imports `registerVariantTable` through whichever of `@csszyx/dynamic` or `csszyx/dynamic` the project resolves, and the build warns once when neither does. Node-side only.
        // 77,050 on 2026-11-30, measured 76,750: the build reads the layer an `important` stylesheet's utilities sit in, writes the variant table on its own and warns once per state, and reads the table only once a module loads `dynamic()`. Node-side only.
        // 77,450 on 2026-12-07, measured 77,141 (76,721 before, same container): `importedStaticSz` is read from `csszyx.config` on every lane and by `check`, with a warning when a lane option disagrees (ADR 0043, TASK-37.1). Node-side only.
        // 78,100 on 2026-12-08, measured 77,799: each file is handed only the exports its imports name, read off the import clause by one shared reader (`check` on 300 files and a 12,000-export module: 2.5 s to 0.16 s), plus the review fixes to the `importedStaticSz` edit path. Node-side only.
        // 78,480 on 2026-12-12, measured 78,181 (77,799 on main): the shared source readers of TASK-1.4/1.5/1.7/1.15/1.21 (`include`/`exclude` read as `check --ignore` reads them, runtime imports and the Next guard read only where they are code, `startsInCode`). The text readers could move into the engine's metadata (TASK-1.22). Node-side only.
        // 79,050 on 2026-12-14, measured 78,761 (78,283 before, same container): a module the engine could not parse (a syntax error, or nesting past 64 levels) still hands the style model its stylesheet imports, read by the shared lexer the RSC boundary already falls back to. Node-side only.
        // Raised to 80,450 on 2026-12-17, measured 80,252: the dead-class report (see
        // `./diagnostics`).
        // 80,549 on 2026-12-20, measured 80,549 (80,429 on main): the variant table reads a nested sample's `&`, `{` and `;` only where they stand in code (`cssCodeIndexOf`), so a `@custom-variant` with `&` in a string is kept and one that sets a declaration is left out (TASK-1.8). Node-side only.
        // 80,725 on 2026-12-22, measured 80,725 (80,549 on main): the acquire of the safelist lock waits up to 100 ms for a holder whose metadata file is not on disk yet, so `csszyx next watch` and the Turbopack loader meet a named holder and step aside (the watch process ended with "Lock file is already being held"), and the `EPERM` Windows gives a `mkdir` on a lock directory still being removed is waited for like a held lock.
        // Raised to 80,740 on 2027-01-01, measured 80,728: the same code, compressed
        // with the chunks `build.themeTypes` changed. Node-side only.
        // Raised to 80,820 the same day, measured 80,771: `flex-initial` (see
        // `./diagnostics`). Node-side only.
        maxGzipBytes: 81_060,
    },
    {
        name: '@csszyx/unplugin `./next-watcher`, loaded by Node',
        kind: 'node-entry',
        target: 'packages/unplugin',
        subpath: './next-watcher',
        // Measured 16,454: `createGitignoreQuery` asks about a folder too
        // (ADR 0033). 16,800 on 2026-11-15, measured 16,511: CSS comments and
        // strings are skipped by one shared reader, bundled into a chunk this
        // entry loads.
        maxGzipBytes: 16_800,
    },
    {
        name: '@csszyx/unplugin `./jest`, loaded by Node',
        kind: 'node-entry',
        target: 'packages/unplugin',
        subpath: './jest',
        // Measured 59,152. 61,650 on 2026-11-08, measured 60,428: the
        // compiler's `underscore-space` split, in the chunk this lane shares.
        // 61,700 on 2026-11-14, measured 61,655: a helper the engine renamed
        // is imported under its alias, and a module that loads the runtime
        // through `import()` gets the mangle registry. 62,500, measured
        // 62,476: each slim helper is imported by its alias on its own, and
        // runtime loads are read by the forward lexer. 62,650, measured
        // 62,564: the import injection reads the whole directive prologue.
        // 63,200 on 2026-11-15, measured 62,898: a directive ends where
        // JavaScript ends its statement, read past comments by the shared
        // lexer. 63,700 on 2026-11-16, measured 63,408: comments and code
        // are read through the shared lexer.
        // 67,400 on 2026-11-29, measured 67,116: the build reads the variant table off the project's Tailwind and hands it to `dynamic()` on every lane (ADR 0039).
        // 67,750 on 2026-11-29, measured 67,473: the variant table module imports `registerVariantTable` through whichever of `@csszyx/dynamic` or `csszyx/dynamic` the project resolves, and the build warns once when neither does. Node-side only.
        // 68,500 on 2026-11-30, measured 68,184: the build reads the layer an `important` stylesheet's utilities sit in, writes the variant table on its own and warns once per state, and reads the table only once a module loads `dynamic()`. Node-side only.
        // 68,800 on 2026-12-07, measured 68,506 (68,351 before, same container): `importedStaticSz` is read from `csszyx.config` on every lane and by `check`, with a warning when a lane option disagrees (ADR 0043, TASK-37.1). Node-side only.
        // 69,470 on 2026-12-12, measured 69,168 (68,506 on main): the shared source readers of TASK-1.4/1.5/1.7/1.15/1.21 (`include`/`exclude` read as `check --ignore` reads them, runtime imports and the Next guard read only where they are code, `startsInCode`). The text readers could move into the engine's metadata (TASK-1.22). Node-side only.
        // Raised to 70,525 on 2026-12-17, measured 70,313: the dead-class report (see
        // `./diagnostics`).
        // 70,573 on 2026-12-20, measured 70,573 (70,454 on main): the variant table reads a nested sample's `&`, `{` and `;` only where they stand in code (`cssCodeIndexOf`), so a `@custom-variant` with `&` in a string is kept and one that sets a declaration is left out (TASK-1.8). Node-side only.
        // 70,585 on 2026-12-22, measured 70,585 (70,573 on main): `sleepSync` is exported from the chunk this lane shares, for the safelist lock's wait (see `./next-turbo-loader`).
        // Raised to 70,600 on 2027-01-01, measured 70,588: the same code, compressed
        // with the chunks `build.themeTypes` changed. Node-side only.
        // Raised to 70,680 the same day, measured 70,631: `flex-initial` (see
        // `./diagnostics`). Node-side only.
        maxGzipBytes: 70_920,
    },
    {
        name: '@csszyx/unplugin `./postcss`, loaded by Node',
        kind: 'node-entry',
        target: 'packages/unplugin',
        subpath: './postcss',
        // Measured 8,385. 8,750 on 2026-11-16, measured 8,705: the CSS reader
        // steps over an escape outside a string, so `.a\'b` opens none.
        // 8,850 on 2026-12-07, measured 8,764 (was 8,705): the include and
        // exclude filter cuts a module id at `?` only, through the one
        // `moduleIdPath`, which now shares a chunk with this entry.
        maxGzipBytes: 8850,
    },
    {
        name: '@csszyx/cli `.`, loaded by Node',
        kind: 'node-entry',
        target: 'packages/cli',
        subpath: '.',
        // Measured 9,363. 10,450 on 2026-11-09, measured 10,131: migrate asks
        // the project's Tailwind which `_` of an arbitrary value it keeps,
        // under each stylesheet's own prefix, and names what went unanswered.
        maxGzipBytes: 10_450,
    },
    {
        name: '@csszyx/cli bin `csszyx`, loaded by Node',
        kind: 'node-entry',
        target: 'packages/cli',
        bin: 'csszyx',
        // Measured 3,865.
        maxGzipBytes: 4200,
    },
    // The compiler's other Node-only exports, which its app bundle leaves
    // out because no browser loads them: the plugin imports `.` and
    // `./report`, and `csszyx migrate` imports `./migrate`. Same headroom.
    {
        name: '@csszyx/compiler `.`, loaded by Node',
        kind: 'node-entry',
        target: 'packages/compiler',
        subpath: '.',
        // Measured 58,492. 60,300 on 2026-11-11, measured 59,994 with the
        // other 0.18.1 changes merged (59,923 alone): the runtime reads
        // whitespace as the engine does (White_Space trim and strip, and the
        // two class-list separators). 60,350 on 2026-11-16, measured 60,306:
        // the grid track keywords are exported, so the parity test walks the
        // set the engine's table is generated from. 61,150 on 2026-11-21,
        // measured 60,889 (60,478 at the branch base): the numeric lowering
        // (see `./engine`). ~300 bytes of headroom. 61,550 on 2026-11-22,
        // measured 61,257 (60,935 on `main`): `off-scale-value` gains its
        // `fraction` form, reported where `p: '1/2'` is written, and `leading`
        // folds only into a `text` class that is a font size. 62,200 on
        // 2026-11-22, measured 61,902 (61,278 at the branch base): the
        // bracket lane and its `redundant` form (see the CDN development
        // bundle).
        // Lowered from 62,200 on 2026-11-23, measured 60,980: a slash opacity
        // in a colour string or in `color` goes straight through, so the
        // drop, its two collectors and their words are gone. ~270 above.
        // Raised to 61,750 on 2026-11-23, measured 61,460: a bracketed value
        // writes the class its key writes for the value without brackets,
        // which takes a trial lowering in production too (ADR 0037 §2).
        // Raised to 62,700 on 2026-11-24, measured 62,402: a slash opacity on a
        // colour key is reported again (`slash-opacity-string`,
        // `color-slash-opacity`), whose words only a development build prints.
        // Raised to 63,100 on 2026-11-24, measured 63,018: the slash-opacity
        // reader is the `./color-modifier` chunk `dynamic()` shares, a file of its
        // own, and the two reports carry a note.
        // Raised to 63,800 on 2026-11-25, measured 63,513 (63,019 on `main`):
        // the shadow size object on the TypeScript lane and its two reports'
        // words (see `./engine`).
        // Raised to 64,200 on 2026-11-26, measured 63,903: the slash reports
        // name the member and the colour key, and a shadow bracket is read by
        // its parts outside a colour function.
        // Raised to 65,275 on 2026-12-02, measured 65,253: a gradient
        // position brackets a fraction or a negative number, as the engine
        // does (see `./browser`).
        // Raised to 65,350 on 2026-12-03, measured 65,318: the report store
        // the Node lane carries with `szReport` (see `./report`).
        // Raised to 65,400 on 2026-12-03, measured 65,337 (see `./report`).
        // Raised to 65,475 on 2026-12-03, measured 65,449 (see the compiler's `./browser`).
        // Raised to 65,775 on 2026-12-08, measured 65,477 (65,350 with the
        // helper inline): `withPosixSeparators` is a chunk of its own, shared
        // by the renderer and `./posix-path`, so the CLI's bin and the
        // plugin's `./postcss` use it without loading `./internal`. One more
        // file costs each compiler entry 126 or 127; the bin loads 4 modules
        // instead of 15, `./postcss` 20 instead of 26.
        // Raised to 66,025 on 2026-12-17, measured 65,828: the
        // `diagnostics-at-error` registry entry (see `./report`).
        // Raised to 66,350 on 2026-12-17, measured 66,136: the `dead-class` forms and the
        // `writtenBy` words (see `./report`). Raised to 66,550 the same day,
        // measured 66,420: each key's value in spans format 2 (see `./engine`).
        // Raised to 66,900 on 2026-12-22, measured 66,630 (66,422 on `main`): the `unknown-key` help names a docs search for the words of the key and `csszyx_lookup`.
        // Raised to 66,950 the same day, measured 66,921: the `unknown-key` help leaves its docs search out for a key with no ASCII word, so the clause is a computed value.
        // Raised to 67,300 on 2026-12-26, measured 66,979 (66,949 before): the
        // `sz` array merge reads the level a name is on, so a group, peer or
        // attribute name spelled like a key (`group: { content }`) merges
        // inside instead of being replaced whole. One recursion argument and
        // the names of the parametric variants; three spellings were
        // measured and this is the smallest.
        // Raised to 67,400 on 2026-12-29, measured 67,318 (67,128 on `main`):
        // the two new forms of `runtime-value` (see `./engine`).
        // Raised to 67,450 on 2026-12-30, measured 67,428: the words of
        // `unsupported-dynamic-sz` (see `./engine`).
        // Raised to 67,500 the same day, measured 67,473: the words of
        // `fallback-nudge`, which say when a class has CSS.
        // Raised to 68,400 on 2027-01-01, measured 68,265 (67,453 on `main`):
        // the words and selectors of `has-nested-state`, as `./engine`.
        // Raised to 69,250 the same day, measured 69,082: the words of
        // `theme-types-not-written`, and the `has-nested-state` help splits a
        // selector list.
        maxGzipBytes: 69_250,
    },
    {
        name: '@csszyx/compiler `./migrate`, loaded by Node',
        kind: 'node-entry',
        target: 'packages/compiler',
        subpath: './migrate',
        // Measured 27,572. 28,300 on 2026-11-08, measured 27,982: the
        // `underscore-space` registry entry. 28,600 on 2026-11-12, measured
        // 28,325: the `mangle-mark-missed` registry entry.
        // 28,900 on 2026-11-18, measured 28,601: `classAttributeReadings`
        // (see `./engine`).
        // 29,200 on 2026-11-21, measured 28,941 (28,686 at the branch base):
        // the numeric lowering (see `./engine`).
        // Raised to 29,250 on 2026-11-24, measured 29,207: the two slash-opacity
        // reports carry a note, which the migrate entry's words ship.
        // Raised to 29,600 on 2026-11-25, measured 29,316 (29,206 on `main`):
        // the shadow size object's words (see `./engine`).
        // Raised to 30,000 on 2026-12-14, measured 29,817 (29,693 on `main`):
        // the computed values' words (see `./engine`).
        // Raised to 30,400 on 2026-12-17, measured 30,267: spans format 2
        // carries each key's value, read when a report asks for it, and the
        // dead-class words name it (`writtenValue`).
        // Raised to 30,800 on 2026-12-22, measured 30,501 (30,293 on `main`): the `unknown-key` help names a docs search for the words of the key and `csszyx_lookup`.
        // Raised to 31,050 on 2026-12-29, measured 30,989 (30,799 on `main`):
        // the two new forms of `runtime-value` (see `./engine`).
        // Raised to 31,150 on 2026-12-30, measured 31,099: `unsupported-dynamic-sz`
        // gained the words of a form, for an element inside an `sz` value.
        // Raised to 32,500 on 2027-01-01, measured 32,350 (31,144 on `main`):
        // the words and selectors of `has-nested-state`, as `./engine`.
        // Raised to 32,700 on 2027-01-02, measured 32,547: a custom
        // selector comes out of its brackets, as `./engine`.
        maxGzipBytes: 32_700,
    },
    {
        name: '@csszyx/compiler `./report`, loaded by Node',
        kind: 'node-entry',
        target: 'packages/compiler',
        subpath: './report',
        // Measured 31,045. 32,000 on 2026-11-12, measured 31,733: the
        // `mangle-mark-missed` registry entry. 32,350 on 2026-11-22, measured
        // 32,072 (31,883 before): the `dynamic-unsupported` registry entry.
        // 32,650 on 2026-11-26, measured 32,364: the `slash-opacity-string`
        // forms and the `member` argument in the registry.
        // 33,600 on 2026-12-03, measured 33,568 (33,033 before): the report
        // store and `__csszyx_dev.reports()`, and the three `dynamic-*` notes that
        // name it (TASK-13.127).
        // 33,820 on 2026-12-03, measured 33,784: the `console` cap line and
        // the store's caps per form and guarded install (TASK-13.127 review).
        // 33,940 on 2026-12-03, measured 33,877: the second review's store
        // fixes and the `dev-warnings` line without a number.
        // 34,000 on 2026-12-05, measured 33,954: the `dead-class` and
        // `unsigned-value` help name the bracket or unit to write (ADR 0042).
        // 34,050 on 2026-12-07, measured 34,008: `config-field-invalid` says a
        // non-boolean `importedStaticSz` leaves each plugin's own setting, and
        // the `import` help names `csszyx.config` (ADR 0043).
        // 34,150 on 2026-12-13, measured 34,065: `rsc-boundary-violation`
        // names a client-only entry in its own `entry` form (TASK-56).
        // 34,350 on 2026-12-14, measured 34,240 (34,115 on `main`): the
        // computed values' words (see `./engine`).
        // 34,575 on 2026-12-17, measured 34,375: `diagnostics-at-error`, the
        // line that closes a build which reported findings at `error`.
        // Raised to 34,900 on 2026-12-17, measured 34,690: the `dead-class` forms and the
        // `writtenBy` words, read by the build only.
        // Raised to 35,250 on 2026-12-22, measured 34,944 (34,772 on `main`): the `unknown-key` help names a docs search for the words of the key and `csszyx_lookup`.
        // Raised to 35,950 on 2027-01-01, measured 35,812 (35,234 on `main`):
        // the words and selectors of `has-nested-state`, as `./engine`.
        // Raised to 36,650 the same day, measured 36,471: the words of
        // `theme-types-not-written`, and the `has-nested-state` help splits a
        // selector list.
        maxGzipBytes: 36_730,
    },
    // The MCP server's bin, which is also its `.` export: an editor starts
    // it for every session.
    {
        name: '@csszyx/mcp-server bin `csszyx-mcp`, loaded by Node',
        kind: 'node-entry',
        target: 'packages/mcp-server',
        bin: 'csszyx-mcp',
        // Measured 13,382. 14,550 on 2026-11-09, measured 14,268: the tools
        // ask the project's Tailwind about an `_` in a value
        // (`csszyx_validate`, `csszyx_compile_preview`) and say when
        // `csszyx_migrate` and `csszyx_reverse` could not. 14,900 on
        // 2026-11-11, measured 14,598 with the other 0.18.1 changes merged
        // (14,482 alone): the preview names a classPrefix the build does not
        // lower under, and validate shows the engine's prefixed classes.
        // 16,350 on 2026-12-05, measured 16,039 (main 15,484 on the same
        // machine, +512 by `gzip -9`): validate asks the project's Tailwind
        // whether each class produces CSS (`dead-class` on the entry that
        // writes it), says when it could not, and takes the file the object
        // is written in for the config's per-file overrides.
        // Raised to 16,800 on 2026-12-22, measured 16,521 (16,113 on `main`): `csszyx_lookup` reads a query no term holds as words and ranks the keys by the words they carry.
        // Raised to 16,900 the same day, measured 16,878: a key the query names whole comes first, and a query no word matches gets the key one edit away.
        // Raised to 17,950 on 2026-12-26, measured 17,807: the instructions, both prompts and the preview state one `szv` form, with a whole example.
        // Raised to 18,350 the same day, measured 18,348: the preview names each cause of the lowering, a `szr` left on the full entry included, and the example has its prop types.
        // Raised to 18,450 on 2026-12-27, measured 18,437: the preview says where a factory or a wrapper called in `sz` goes, and names a config that does not compile.
        // Raised to 18,500 on 2026-12-30, measured 18,477: the instructions say which spelling one changing value takes.
        // Raised to 18,550 on 2027-01-01, measured 18,525: the note leaves out a
        // class `migrate` only guessed is a utility.
        maxGzipBytes: 18_640,
    },
    {
        name: '@csszyx/vue-adapter `.`, loaded by Node',
        kind: 'node-entry',
        target: 'packages/vue-adapter',
        subpath: '.',
        // A Vue build loads it with its first `.vue` file, and Vite loads it
        // from the config of a project that uses the adapter's own plugin.
        // Its own files only: the template kit and `@vue/compiler-sfc` are
        // other packages. Measured 2,837.
        maxGzipBytes: 3_150,
    },
    {
        name: '@csszyx/svelte-adapter `.`, loaded by Node',
        kind: 'node-entry',
        target: 'packages/svelte-adapter',
        subpath: '.',
        // The same for a Svelte build and `svelte.config.js`; the template
        // kit and `svelte/compiler` are other packages. Measured 2,087.
        // 3,100 on 2026-11-18, measured 2,782: `templateClassNames` reads a
        // component's classes from Svelte's own tree, expressions included.
        maxGzipBytes: 3_100,
    },
];

const RUNTIME_EXTENSIONS = new Set(['.js', '.mjs', '.cjs']);

/** Whether a file is runtime JS a bundler would ship, as opposed to
 * declarations (`.d.ts`/`.d.mts`/`.d.cts`), source maps, or metadata.
 * Declaration extensions never collide with the allowlist: `index.d.mts`
 * parses as `.mts`, not `.mjs`.
 *
 * @param {string} filePath file path (any base directory)
 * @returns {boolean} true when the file counts toward the budget
 */
export function isRuntimeArtifact(filePath) {
    return RUNTIME_EXTENSIONS.has(path.extname(filePath));
}

/** Pick the file a bundler resolves for one export subpath: the `import`
 * condition when present, else `default`, recursively through nested
 * condition objects.
 *
 * @param {unknown} conditionValue one subpath value from an exports map
 * @returns {string | null} relative target file, or null when unresolvable
 */
function importTarget(conditionValue) {
    if (typeof conditionValue === 'string') return conditionValue;
    if (conditionValue && typeof conditionValue === 'object') {
        const narrowed = conditionValue.import ?? conditionValue.default ?? null;
        return narrowed === null ? null : importTarget(narrowed);
    }
    return null;
}

/** List the export subpaths of a package that ship runtime JS under the
 * `import` condition, each with its entry file. Non-runtime targets (type
 * declarations, the `./package.json` subpath) are skipped.
 *
 * @param {string} packageDir absolute package directory
 * @param {string[]} [excludeSubpaths] export subpaths left out of scope; every
 *   one must exist, so a renamed export cannot leave a stale exclusion behind
 * @returns {Array<{ subpath: string, file: string }>} subpaths in `exports` order, absolute files
 */
export function listExportSubpaths(packageDir, excludeSubpaths = []) {
    const manifest = JSON.parse(readFileSync(path.join(packageDir, 'package.json'), 'utf8'));
    const exportsMap = manifest.exports ?? {};
    const missing = excludeSubpaths.filter(subpath => !Object.hasOwn(exportsMap, subpath));
    if (missing.length > 0) {
        throw new Error(
            `no export subpath ${missing.join(', ')} in ${manifest.name ?? packageDir}`,
        );
    }
    const entries = [];
    for (const [subpath, conditionValue] of Object.entries(exportsMap)) {
        if (excludeSubpaths.includes(subpath)) continue;
        const target = importTarget(conditionValue);
        if (target !== null && isRuntimeArtifact(target)) {
            entries.push({ subpath, file: path.resolve(packageDir, target) });
        }
    }
    return entries;
}

/** List the runtime entry files a package's `exports` map ships under the
 * `import` condition, once each.
 *
 * @param {string} packageDir absolute package directory
 * @param {string[]} [excludeSubpaths] export subpaths left out of scope
 * @returns {string[]} absolute entry file paths, sorted
 */
export function listExportEntries(packageDir, excludeSubpaths) {
    return [
        ...new Set(listExportSubpaths(packageDir, excludeSubpaths).map(({ file }) => file)),
    ].sort();
}

/** Compare the subpaths a package ships with the ones its budget prices, both
 * ways: an export with no budget ships unmeasured, a budget with no export is
 * stale.
 *
 * @param {string[]} shipped runtime subpaths in scope
 * @param {Record<string, number>} budgeted the budget's `entryBudgets`
 * @returns {string[]} one problem per mismatch
 */
export function entryBudgetProblems(shipped, budgeted) {
    const problems = [];
    for (const subpath of shipped) {
        if (!Object.hasOwn(budgeted, subpath)) {
            problems.push(`export \`${subpath}\` has no entry budget`);
        }
    }
    for (const subpath of Object.keys(budgeted)) {
        if (!shipped.includes(subpath)) {
            problems.push(`entry budget \`${subpath}\` names no runtime export`);
        }
    }
    return problems;
}

/** Bundle a package's export entries the way a production app ships them:
 * every entry imported as a namespace (so nothing a consumer could reach is
 * shaken out), tree-shaken, minified, `process.env.NODE_ENV` defined as
 * production, browser platform. Other `@csszyx/*` packages stay external so
 * each budget counts its own code once, and so do the package's peer
 * dependencies, which the app has whether or not it uses this package (React
 * for `@csszyx/dynamic`). A build error throws — an import that
 * resolves to nothing must fail the gate, never shrink the number.
 *
 * @param {string[]} entryPaths absolute entry files
 * @param {string} packageDir absolute package directory, the resolve root
 * @returns {string} the minified production bundle
 */
export function appBundle(entryPaths, packageDir) {
    return appBuild(entryPaths, packageDir).code;
}

/** An app entry that imports each entry as a namespace and exports them all,
 * so nothing a consumer could reach is shaken out.
 *
 * @param {string[]} entryPaths absolute entry files
 * @returns {string} the entry's source
 */
function namespaceEntry(entryPaths) {
    return entryPaths
        .map((entry, i) => `import * as e${i} from ${JSON.stringify(entry)};`)
        .concat(`export { ${entryPaths.map((_, i) => `e${i}`).join(', ')} };`)
        .join('\n');
}

/** The esbuild app build behind {@link appBundle}, with the bundle's modules
 * in the order it lays them out (esbuild's metafile lists an output's inputs
 * in that order).
 *
 * @param {string[]} entryPaths absolute entry files
 * @param {string} packageDir absolute package directory, the resolve root
 * @returns {{ code: string, moduleIds: string[] }} the bundle and its modules in order
 */
function appBuild(entryPaths, packageDir) {
    const manifest = JSON.parse(readFileSync(path.join(packageDir, 'package.json'), 'utf8'));
    const result = buildSync({
        stdin: { contents: namespaceEntry(entryPaths), resolveDir: packageDir, loader: 'js' },
        bundle: true,
        write: false,
        format: 'esm',
        platform: 'browser',
        minify: true,
        treeShaking: true,
        metafile: true,
        ...INSTALLED_RESOLUTION,
        external: ['@csszyx/*', ...Object.keys(manifest.peerDependencies ?? {})],
        define: { 'process.env.NODE_ENV': '"production"' },
        logLevel: 'silent',
    });
    const [output] = Object.values(result.metafile.outputs);
    return {
        code: result.outputFiles[0].text,
        moduleIds: Object.keys(output.inputs).map(id => path.resolve(packageDir, id)),
    };
}

/** Where a budget's `moduleOrder` is broken: each prefix names the first
 * module whose file name starts with it, and those modules must be laid out in
 * the listed order. Gzip finds a repeat only within 32 KB, so a table placed
 * far from the code that spells the same keys costs bytes no line of source
 * shows (see the compiler's budget).
 *
 * @param {string[]} moduleIds module paths in bundle order
 * @param {string[]} prefixes file-name prefixes, in the order required
 * @returns {string[]} one problem per prefix with no module or out of order
 */
export function moduleOrderProblems(moduleIds, prefixes) {
    const names = moduleIds.map(id => path.basename(id));
    const problems = [];
    let previous;
    for (const prefix of prefixes) {
        const at = names.findIndex(name => name.startsWith(prefix));
        if (at === -1) {
            problems.push(`bundles no module whose file name starts with \`${prefix}\``);
            continue;
        }
        if (previous !== undefined && at < previous.at) {
            problems.push(`bundles \`${prefix}\` before \`${previous.prefix}\``);
        }
        previous = { prefix, at };
    }
    return problems;
}

/** The failures of one module order, worded for the gate.
 *
 * @param {string} label who lays the modules out: the budget's name, and its subpath if any
 * @param {string[]} moduleIds module paths in bundle order
 * @param {string[]} prefixes file-name prefixes, in the order required
 * @returns {string[]} failure messages
 */
function orderFailures(label, moduleIds, prefixes) {
    return moduleOrderProblems(moduleIds, prefixes).map(
        problem =>
            `${label} ${problem}. The order keeps tables within gzip's reach of the code ` +
            'that repeats their keys; restore it in the import order or the chunk groups ' +
            'before moving the budget.',
    );
}

/** The failures of a budget's `moduleOrder` for one lane.
 *
 * @param {{ name: string, moduleOrder?: Record<string, string[]> }} budget the budget
 * @param {string} name the lane's budget name
 * @param {Array<{ subpath: string }>} entries the package's export entries
 * @param {Map<string, string[]>} modulesBySubpath each measured entry's modules in bundle order
 * @returns {string[]} failure messages
 */
function moduleOrderFailures(budget, name, entries, modulesBySubpath) {
    const failures = [];
    for (const [subpath, prefixes] of Object.entries(budget.moduleOrder ?? {})) {
        if (!entries.some(entry => entry.subpath === subpath)) {
            failures.push(`${name}: \`${subpath}\` has a module order but no export`);
            continue;
        }
        failures.push(
            ...orderFailures(
                `${name}: \`${subpath}\``,
                modulesBySubpath.get(subpath) ?? [],
                prefixes,
            ),
        );
    }
    return failures;
}

/** The failures of a file budget that names the esbuild options its file is
 * written from (`build`): the file has to be what those options write, and
 * the modules of that build laid out in its `moduleOrder`. The order is read
 * from esbuild's metafile, which a written file does not keep, so the build
 * runs again in memory and is compared byte for byte with the file first.
 *
 * @param {{ name: string, build: object, moduleOrder?: string[] }} budget the budget
 * @param {string} target absolute path of the file
 * @param {string} written the file's text, as the gate read it
 * @returns {string[]} failure messages
 */
function builtFileFailures(budget, target, written) {
    const result = buildSync({
        ...budget.build,
        outfile: target,
        write: false,
        metafile: true,
        logLevel: 'silent',
    });
    if (result.outputFiles[0].text !== written) {
        return [
            `${budget.name}: the file is not what its build options write, so the order ` +
                'of its modules cannot be read from them. Rebuild it, or build it from the ' +
                'options the budget names.',
        ];
    }
    const [output] = Object.values(result.metafile.outputs);
    return orderFailures(`${budget.name}:`, Object.keys(output.inputs), budget.moduleOrder ?? []);
}

/** Bundle the csszyx packages an app imports the way an app that installed
 * them ships them: each specifier imported as a namespace from the package
 * that depends on them, so they resolve through its `node_modules` to their
 * built `dist`, the compiler bundled in ({@link INSTALLED_RESOLUTION}).
 * Production, minified, the
 * peer dependencies left to the app. A build error throws.
 *
 * @param {{ target: string, imports: string[] }} budget the budget
 * @param {string} rootDir absolute repository root
 * @returns {{ code: string, moduleIds: string[] }} the bundle and its modules in order
 */
function installedAppBuild(budget, rootDir) {
    const packageDir = path.join(rootDir, budget.target);
    const result = buildSync({
        stdin: { contents: namespaceEntry(budget.imports), resolveDir: packageDir, loader: 'js' },
        bundle: true,
        write: false,
        format: 'esm',
        platform: 'browser',
        minify: true,
        treeShaking: true,
        metafile: true,
        ...INSTALLED_RESOLUTION,
        external: appPeers(packageDir),
        define: { 'process.env.NODE_ENV': '"production"' },
        logLevel: 'silent',
    });
    const [output] = Object.values(result.metafile.outputs);
    return {
        code: result.outputFiles[0].text,
        moduleIds: Object.keys(output.inputs)
            .filter(id => id !== '<stdin>')
            .map(id => path.resolve(id)),
    };
}

/** Where Rolldown, and so tsdown, marks a module's start: a `//#region <id>`
 * line up to 1.2.14, a bare `// <id>` line from 1.2.15 (rolldown#11235). The
 * bare form is told from an ordinary comment by being one path with a file
 * extension and nothing else on the line. */
const MODULE_START = /^\/\/(?:#region | )([\w@.-]+(?:\/[\w@.-]+)*\.[A-Za-z]+)$/gm;

/** The modules a build marks in its output, by the file that holds them.
 *
 * @param {string[]} files absolute file paths
 * @returns {Map<string, string[]>} file → the sources it holds
 */
function regionsOf(files) {
    return new Map(
        files.map(file => [
            file,
            [...readFileSync(file, 'utf8').matchAll(MODULE_START)].map(m => m[1]),
        ]),
    );
}

/** Where the files a Node entry loads hold a module its budget keeps out of
 * them (`excludedModules`, package-relative source paths). Read from the
 * region markers, so a files list with none fails rather than passing; and a
 * name no source file has fails too, or a rename would leave an exclusion
 * that holds nothing.
 *
 * @param {string[]} files absolute files the entry loads
 * @param {string[]} excluded package-relative source paths kept out
 * @param {string} packageDir absolute package directory
 * @returns {string[]} one problem per mismatch
 */
export function excludedModuleProblems(files, excluded, packageDir) {
    const regions = regionsOf(files);
    const problems = [];
    if (![...regions.values()].some(sources => sources.length > 0)) {
        problems.push(
            'no file it loads carries a module-start marker (`//#region <id>` or `// <id>`), so which modules it holds cannot be read',
        );
    }
    for (const source of excluded) {
        if (!existsSync(path.join(packageDir, source))) {
            problems.push(`\`${source}\` names no source file`);
            continue;
        }
        for (const [file, sources] of regions) {
            if (sources.includes(source)) {
                problems.push(`loads \`${source}\` (${path.relative(packageDir, file)})`);
            }
        }
    }
    return problems;
}

/** The id of the entry module the Vite lane bundles from. */
const VITE_ENTRY = '\0csszyx-size-gate-entry';

/** Bundle a package's export entries the way a Vite app ships them: `vite
 * build` with no config of its own, so its defaults (Rolldown, the Oxc
 * minifier, the default browser target) decide, and the same inputs as
 * {@link appBundle}: every entry imported as a namespace and kept reachable,
 * `process.env.NODE_ENV` defined as production, and the other `@csszyx/*`
 * packages and the peer dependencies left external. A build error rejects.
 *
 * @param {string[]} entryPaths absolute entry files
 * @param {string} packageDir absolute package directory, the resolve root
 * @returns {Promise<string[]>} the code of every chunk the build emits
 */
export async function viteAppBundle(entryPaths, packageDir) {
    return (await viteAppBuild(entryPaths, packageDir)).map(chunk => chunk.code);
}

/** The Vite build behind {@link viteAppBundle}.
 *
 * @param {string[]} entryPaths absolute entry files
 * @param {string} packageDir absolute package directory, the resolve root
 * @returns {Promise<Array<{ code: string, moduleIds: string[] }>>} every chunk with its modules in layout order
 */
async function viteAppBuild(entryPaths, packageDir) {
    const manifest = JSON.parse(readFileSync(path.join(packageDir, 'package.json'), 'utf8'));
    return viteSiteBuild({
        contents: globalEntry(entryPaths),
        root: packageDir,
        nodeEnv: 'production',
        external: ['@csszyx', ...Object.keys(manifest.peerDependencies ?? {})],
    });
}

/** An app entry for Vite: it exports nothing, so each namespace is kept
 * reachable through a global.
 *
 * @param {string[]} entryPaths absolute entry files
 * @returns {string} the entry's source
 */
function globalEntry(entryPaths) {
    return entryPaths
        .map((entry, i) => `import * as e${i} from ${JSON.stringify(entry)};`)
        .concat(`globalThis.__csszyxSizeGate = [${entryPaths.map((_, i) => `e${i}`).join(', ')}];`)
        .join('\n');
}

/** `vite build` of one entry source with no config of its own, so its
 * defaults (Rolldown, the Oxc minifier, the default browser target) decide.
 * A build error rejects.
 *
 * @param {object} options what to build
 * @param {string} options.contents the entry's source
 * @param {string} options.root absolute directory imports resolve from
 * @param {'production' | 'development'} options.nodeEnv the `process.env.NODE_ENV` to define
 * @param {string[]} options.external packages left out, each with its subpaths
 * @returns {Promise<Array<{ code: string, moduleIds: string[] }>>} every chunk with its modules in layout order
 */
async function viteSiteBuild(options) {
    const { build } = await import('vite');
    const { contents, root, nodeEnv, external } = options;
    // One output, so one result: a watcher or a list would fail on `.output`.
    const { output } = await build({
        configFile: false,
        root,
        publicDir: false,
        logLevel: 'silent',
        mode: nodeEnv,
        define: { 'process.env.NODE_ENV': JSON.stringify(nodeEnv) },
        plugins: [
            {
                name: 'csszyx-size-gate-entry',
                resolveId: id => (id === VITE_ENTRY ? id : null),
                load: id => (id === VITE_ENTRY ? contents : null),
            },
        ],
        build: {
            write: false,
            modulePreload: false,
            rollupOptions: {
                input: VITE_ENTRY,
                external: id => external.some(name => id === name || id.startsWith(`${name}/`)),
            },
        },
    });
    return output
        .filter(file => file.type === 'chunk')
        .map(chunk => ({ code: chunk.code, moduleIds: chunk.moduleIds }));
}

/** The parser the sink gate reads a bundle with: the compiler's own
 * dependency, resolved from the compiler so the gate needs no copy of it. */
const { parseSync } = createRequire(new URL('../packages/compiler/package.json', import.meta.url))(
    'oxc-parser',
);

/** The console methods whose first argument is a message. */
const CONSOLE_METHODS = new Set(['warn', 'error', 'log', 'info', 'debug']);

/** A native error class, the one constructor name a minifier keeps:
 * `Error`, `TypeError`, `SyntaxError`, … */
const NATIVE_ERROR = /^(?:[A-Z][A-Za-z]*)?Error$/;

/** The head of a registered line: `[csszyx] <code>: `. */
const CODE_HEAD = /^\[csszyx\] ([a-z][a-z0-9]*(?:-[a-z0-9]+)*): /;

/** How much of a prose literal a head keeps. */
const HEAD_LENGTH = 56;

/** Each error class the registry names (`surfaces.error.classes`), by the one
 * id it throws under. A class listed under two ids throws either, so its
 * code is not known from the class and it is left out.
 *
 * @param {Array<{ id: string, surfaces: { error?: { classes?: string[] } } }>} diagnostics the registry's entries
 * @returns {Map<string, string>} class name → id
 */
export function errorClassCodesOf(diagnostics) {
    const codes = new Map();
    const shared = new Set();
    for (const { id, surfaces } of diagnostics) {
        for (const name of surfaces.error?.classes ?? []) {
            if (codes.has(name)) shared.add(name);
            codes.set(name, id);
        }
    }
    for (const name of shared) codes.delete(name);
    return codes;
}

/** The registry's error classes, by id. */
const ERROR_CLASS_CODES = errorClassCodesOf(registry.DIAGNOSTICS);

/** A message as the literal text and the expressions it is built from, in
 * order: a string, a template literal, or a `+` chain of them.
 *
 * @param {any} node an expression
 * @returns {Array<{ text: string } | { expr: true }>} the parts
 */
function messageParts(node) {
    if (node.type === 'ParenthesizedExpression') return messageParts(node.expression);
    if (node.type === 'Literal' && typeof node.value === 'string') return [{ text: node.value }];
    if (node.type === 'TemplateLiteral') {
        return node.quasis.flatMap((quasi, i) =>
            i < node.expressions.length
                ? [{ text: quasi.value.cooked }, { expr: true }]
                : [{ text: quasi.value.cooked }],
        );
    }
    if (node.type === 'BinaryExpression' && node.operator === '+') {
        return [...messageParts(node.left), ...messageParts(node.right)];
    }
    return [{ expr: true }];
}

/** Whether a message opens with literal text. */
const literalLed = node => 'text' in messageParts(node)[0];

/** The head a sink's message is read by. The compact production line,
 * `[csszyx] <code>: <args> https://csszyx.com/e/<code>`, reads as its code
 * head alone; any other literal text beside it is prose, read as written so
 * no list can allow it by its code. A message that opens with no literal is
 * `<expr>`.
 *
 * @param {any} node the message expression, or nothing
 * @returns {string} the head
 */
function messageHead(node) {
    if (node === undefined) return '<expr>';
    const parts = messageParts(node);
    const [first] = parts;
    if (!('text' in first)) return '<expr>';
    const head = CODE_HEAD.exec(first.text);
    if (head === null || first.text.length > head[0].length) {
        return first.text.slice(0, HEAD_LENGTH);
    }
    const link = ` https://csszyx.com/e/${head[1]}`;
    const prose = parts
        .slice(1)
        .find(part => 'text' in part && part.text !== '' && part.text !== link);
    return prose === undefined ? head[0] : `${head[0]}…${prose.text}`;
}

/** The message of a csszyx error built from its options,
 * `{ code, args, message }`, with the code checked against the head: a
 * `code` the message does not name is a line no page explains.
 *
 * @param {any} node an argument
 * @returns {string | undefined} the head, or nothing for any other argument
 */
function optionsHead(node) {
    if (node?.type !== 'ObjectExpression') return undefined;
    const property = name =>
        node.properties.find(
            p => p.type === 'Property' && !p.computed && (p.key.name ?? p.key.value) === name,
        )?.value;
    const message = property('message');
    const code = property('code');
    if (message === undefined || code === undefined) return undefined;
    const head = messageHead(message);
    const named = CODE_HEAD.exec(head)?.[1];
    return code.type === 'Literal' && named !== undefined && code.value !== named
        ? `${head}(code ${code.value})`
        : head;
}

/** The messages a bundle can print or throw, read from its syntax tree, one
 * head per sink (ADR 0031 §6, the sinks `validate-undocumented-warnings`
 * reads): `method: head` for a console call, and `throw: head` for
 *
 * - a native error built with a message (`new TypeError(…)`),
 * - a csszyx error built from its options, by whatever name the minifier
 *   gave its class, directly or through a subclass's `super(…)`,
 * - a `super(…)` or a `throw` handed literal text, and
 * - a class the registry names, imported under any name, which throws its
 *   id: its message is worded, and read, in the package that defines it.
 *
 * Passthrough sinks are allowed by what they are (ADR 0031 item 5): a throw
 * of a caught value, of a call's result, or of a class that words its own
 * message carries no message at the throw, and its message is read where the
 * error is built. A non-literal message handed to a console call or a native
 * error reads `<expr>`, which a budget must name to let through.
 *
 * @param {string} code a bundle
 * @param {ReadonlyMap<string, string>} [classCodes] error class → id, from {@link errorClassCodesOf}
 * @returns {string[]} the heads, sorted
 */
export function sinkMessages(code, classCodes = ERROR_CLASS_CODES) {
    const { program, errors } = parseSync('bundle.js', code, { sourceType: 'module' });
    if (errors.length > 0) throw new Error(`cannot read the bundle: ${errors[0].message}`);
    const imported = new Map();
    for (const node of program.body) {
        if (node.type !== 'ImportDeclaration') continue;
        for (const specifier of node.specifiers) {
            const name = specifier.imported?.name ?? specifier.imported?.value;
            if (classCodes.has(name)) imported.set(specifier.local.name, classCodes.get(name));
        }
    }
    const heads = [];
    const sink = node => {
        const [first] = node.arguments ?? [];
        const { callee } = node;
        if (node.type === 'ThrowStatement') {
            if (literalLed(node.argument)) heads.push(`throw: ${messageHead(node.argument)}`);
        } else if (
            node.type === 'CallExpression' &&
            callee.type === 'MemberExpression' &&
            !callee.computed &&
            callee.object.type === 'Identifier' &&
            callee.object.name === 'console' &&
            CONSOLE_METHODS.has(callee.property.name)
        ) {
            heads.push(`${callee.property.name}: ${messageHead(first)}`);
        } else if (node.type === 'NewExpression' && imported.has(callee.name)) {
            heads.push(`throw: [csszyx] ${imported.get(callee.name)}: `);
        } else if (
            node.type === 'NewExpression' ||
            (node.type === 'CallExpression' && callee.type === 'Super')
        ) {
            const head =
                optionsHead(first) ??
                (NATIVE_ERROR.test(callee.name) ||
                (callee.type === 'Super' && first !== undefined && literalLed(first))
                    ? messageHead(first)
                    : undefined);
            if (head !== undefined) heads.push(`throw: ${head}`);
        }
    };
    const visit = node => {
        if (Array.isArray(node)) {
            for (const child of node) visit(child);
            return;
        }
        if (node === null || typeof node !== 'object') return;
        if (typeof node.type === 'string') sink(node);
        for (const [key, value] of Object.entries(node)) {
            if (key !== 'parent') visit(value);
        }
    };
    visit(program);
    return heads.sort();
}

/** The lines a production bundle may print and the errors it may throw, by
 * the code that heads them: every registry id that prints in production
 * (`runtime.production` true, or a list of the forms that do) from one of
 * the bundle's source files, with the method its entry names, and every id
 * it throws (`surfaces.error`, unless `production` is false) from one of
 * them. Read from the registry so the list is never written twice (ADR
 * 0031); a site writes the compact form inline,
 * `[csszyx] <code>: <args JSON> <link>`, whose head {@link sinkMessages}
 * reads.
 *
 * @param {Array<{ id: string, surfaces: { runtime?: { production: boolean | string[], console?: 'error' }, error?: { host: string, production?: false } }, sources?: string[] }>} diagnostics the registry's entries
 * @param {ReadonlySet<string>} files the sources the bundle can hold, repository-relative
 * @returns {string[]} the heads, `method: [csszyx] <code>: ` and `throw: [csszyx] <code>: `, sorted
 */
export function productionCodesOf(diagnostics, files) {
    const heads = [];
    for (const { id, surfaces, sources = [] } of diagnostics) {
        if (!sources.some(source => files.has(source.replace(/:\d+$/, '')))) continue;
        const production = surfaces.runtime?.production;
        if (production === true || (Array.isArray(production) && production.length > 0)) {
            heads.push(`${surfaces.runtime.console ?? 'warn'}: [csszyx] ${id}: `);
        }
        const thrown = surfaces.error;
        if (thrown !== undefined && thrown.host !== 'node' && thrown.production !== false) {
            heads.push(`throw: [csszyx] ${id}: `);
        }
    }
    return heads.sort();
}

/** Compare the lines a bundle prints and throws with the codes the registry
 * lets it print in production, as sets: one sink per site, and one code may
 * have several sites. A head no code allows is a development line that
 * failed to fold, a sentence where the compact line belongs, or a line
 * printed through another method than the registry names; a required head
 * the bundle no longer prints is a stale entry or a lost site. The required
 * heads are the allowed ones, unless a budget measures a file that holds
 * only what its entry reaches. A bundle with no sink at all fails too when
 * the registry lets it print something: the scan must find the sinks it
 * checks, or a reader that stopped matching would pass every bundle. One the
 * registry lets print nothing passes only while it prints nothing.
 *
 * @param {string[]} printed heads from {@link sinkMessages}
 * @param {string[]} allowed heads from {@link productionCodesOf}, and the ones a budget names
 * @param {string[]} [required] heads the bundle must print
 * @returns {string[]} one problem per mismatch
 */
export function codeProblems(printed, allowed, required = allowed) {
    const problems = [];
    if (printed.length === 0 && allowed.length > 0) {
        problems.push('found no sink to check, so the sink scan read nothing');
    }
    for (const head of new Set(printed)) {
        if (!allowed.includes(head)) {
            problems.push(
                `prints "${head}", which the registry does not mark as printing in production`,
            );
        }
    }
    for (const head of required) {
        if (!printed.includes(head)) problems.push(`no longer prints "${head}"`);
    }
    return problems;
}

/** The sink failures of one production bundle against its budget: the
 * registry's codes when the budget reads them, and a hand-written list
 * otherwise.
 *
 * @param {(typeof SIZE_BUDGETS)[number]} budget the budget
 * @param {string} bundle the bundle
 * @returns {string[]} failure messages
 */
function sinkFailures(budget, bundle) {
    const printed = sinkMessages(bundle);
    const named = [...(budget.nonRegistryMessages ?? []), ...(budget.passthroughSinks ?? [])];
    const problems =
        budget.productionCodes === undefined
            ? messageProblems(printed, budget.productionMessages ?? [])
            : codeProblems(
                  printed,
                  [...budget.productionCodes, ...named],
                  [...(budget.requiredCodes ?? budget.productionCodes), ...named],
              );
    return problems.map(
        problem =>
            `${budget.name}: the production bundle ${problem}. Only a message that ` +
            "reports csszyx's own output as wrong or missing, a security or a crash " +
            'stays in production (ADR 0011), as its code (ADR 0031); anything else checks ' +
            "`process.env.NODE_ENV !== 'production'` at the call site so the bundler drops it.",
    );
}

/** Compare a bundle's sink messages with the ones its budget allows, as
 * multisets, both ways: a message nobody listed is a development warning that
 * failed to fold (or a new production message that needs a decision, ADR
 * 0011), and a listed message the bundle no longer prints is a stale list.
 *
 * @param {string[]} printed heads from {@link sinkMessages}
 * @param {string[]} allowed heads the budget lists
 * @returns {string[]} one problem per mismatch
 */
export function messageProblems(printed, allowed) {
    const left = [...allowed];
    const problems = [];
    for (const head of printed) {
        const at = left.indexOf(head);
        if (at === -1) problems.push(`prints "${head}", which its budget does not list`);
        else left.splice(at, 1);
    }
    for (const head of left) problems.push(`no longer prints "${head}"`);
    return problems;
}

/** The files a Node process loads when it imports one entry: the entry and
 * every file it reaches through a static `import` or `export … from`, read
 * from esbuild's metafile. A dynamic `import()` loads only when it runs, so
 * it is not followed, and other packages and Node builtins are left out.
 *
 * @param {string} entryFile absolute entry file
 * @returns {string[]} absolute file paths, sorted
 */
export function nodeEntryFiles(entryFile) {
    const dir = path.dirname(entryFile);
    const { metafile } = buildSync({
        entryPoints: [entryFile],
        absWorkingDir: dir,
        bundle: true,
        write: false,
        metafile: true,
        format: 'esm',
        platform: 'node',
        packages: 'external',
        // The workspace tsconfig maps each `@csszyx/*` package to its `src`
        // for the type checker, and esbuild follows `paths` before it decides
        // what is external, which counted that source as this entry's.
        tsconfigRaw: '{}',
        logLevel: 'silent',
    });
    const seen = new Set();
    const queue = [path.relative(dir, entryFile)];
    while (queue.length > 0) {
        const file = queue.pop();
        if (seen.has(file)) continue;
        seen.add(file);
        for (const { path: target, kind, external } of metafile.inputs[file].imports) {
            if (kind === 'import-statement' && !external) queue.push(target);
        }
    }
    return [...seen].map(file => path.resolve(dir, file)).sort();
}

/** The file a node-entry budget prices: the export `subpath` it names, or
 * the `bin` a package's manifest maps to a file, which is what a user runs.
 *
 * @param {{ subpath?: string, bin?: string }} budget the node-entry budget, naming exactly one
 * @param {string} target absolute package directory
 * @returns {string} absolute entry file
 */
function nodeEntryFile(budget, target) {
    if ((budget.subpath === undefined) === (budget.bin === undefined)) {
        throw new Error('a node-entry budget names exactly one of `subpath` and `bin`');
    }
    const manifest = JSON.parse(readFileSync(path.join(target, 'package.json'), 'utf8'));
    if (budget.bin !== undefined) {
        const file = manifest.bin?.[budget.bin];
        if (file === undefined) throw new Error(`no bin \`${budget.bin}\` in ${manifest.name}`);
        return path.resolve(target, file);
    }
    const entry = listExportSubpaths(target).find(({ subpath }) => subpath === budget.subpath);
    if (entry === undefined) {
        throw new Error(`no export subpath \`${budget.subpath}\` in ${manifest.name}`);
    }
    return entry.file;
}

/** The most gzip bytes a node-entry wrapper may add of its own. */
const WRAPPER_MAX_GZIP_BYTES = 300;

/** Check the exports a node-entry budget names as `wrappers`: each re-exports
 * the budget's entry, so it may load only its own file and files the entry
 * loads, and its own file stays small. One ceiling then covers the code the
 * entry and its wrappers share, instead of one number per wrapper that every
 * change to that code would have to raise.
 *
 * @param {{ subpath?: string, wrappers?: string[] }} budget the node-entry budget
 * @param {string} target absolute package directory
 * @param {string[]} files what the budget's entry loads
 * @returns {string[]} one problem per wrapper that is not thin
 */
function wrapperProblems(budget, target, files) {
    const loaded = new Set(files);
    const problems = [];
    for (const wrapper of budget.wrappers ?? []) {
        const file = nodeEntryFile({ subpath: wrapper }, target);
        for (const extra of nodeEntryFiles(file)) {
            if (extra !== file && !loaded.has(extra)) {
                problems.push(
                    `\`${wrapper}\` loads ${path.relative(path.dirname(file), extra)}, which ` +
                        `\`${budget.subpath}\` does not; give it a budget of its own`,
                );
            }
        }
        const own = gzipTotalBytes([file]);
        if (own > WRAPPER_MAX_GZIP_BYTES) {
            problems.push(
                `\`${wrapper}\` is ${own} gzip bytes of its own, over the ` +
                    `${WRAPPER_MAX_GZIP_BYTES} a wrapper may add; give it a budget of its own`,
            );
        }
    }
    return problems;
}

/** An engine digest to measure with; any 16 hex digits without a pattern do. */
const MEASURED_ENGINE_DIGEST = createHash('sha256').update('engine').digest('hex').slice(0, 16);

/** Replace the hashes a build writes into a file with fixed ones of the same
 * length. The compiler carries a digest of the engine source, and a chunk is
 * named by a hash of its content, so any engine change rewrites both, and gzip
 * packs each hash a few bytes differently. Left in, an entry near its ceiling
 * would pass or fail by chance on a change that adds no code to it.
 *
 * Each chunk name gets its own stand-in, because one repeated value would
 * compress better than what ships. A name with no capital, digit or `_` in its
 * last eight characters is a word (`keyword-families`), not a hash.
 *
 * @param {string} code file content
 * @returns {string} the content with fixed hashes
 */
export function withFixedHashes(code) {
    return code
        .replace(/(?<=\bdigest: ")[0-9a-f]{16}(?=")/g, MEASURED_ENGINE_DIGEST)
        .replace(
            /(["']\.\/([\w./-]+)-)(?=[\w-]*[A-Z0-9_])[\w-]{8}(\.m?js["'])/g,
            (_, start, name, end) =>
                start + createHash('sha256').update(name).digest('base64url').slice(0, 8) + end,
        );
}

/** Sum the gzip size of each file, compressed independently at a fixed level
 * and with fixed build hashes, so the total is stable across runs, machines
 * and engine builds.
 *
 * @param {string[]} filePaths absolute file paths
 * @returns {number} total gzip bytes
 */
export function gzipTotalBytes(filePaths) {
    let total = 0;
    for (const filePath of filePaths) {
        total += gzipSync(withFixedHashes(readFileSync(filePath, 'utf8')), { level: 9 }).length;
    }
    return total;
}

/** A function that records one measurement against its ceiling, into
 * `results`, and a failure with the raise-and-explain message when it is over.
 *
 * @param {Array<{ name: string, files: string[], gzipBytes: number, maxGzipBytes: number, ok: boolean }>} results measurements so far
 * @param {string[]} failures failure messages so far
 * @returns {(name: string, files: string[], gzipBytes: number, maxGzipBytes: number) => void} the recorder
 */
function recorder(results, failures) {
    return (name, files, gzipBytes, maxGzipBytes) => {
        const ok = gzipBytes <= maxGzipBytes;
        results.push({ name, files, gzipBytes, maxGzipBytes, ok });
        if (!ok) {
            failures.push(
                `${name}: ${gzipBytes} gzip bytes exceeds the ${maxGzipBytes}-byte budget ` +
                    `(+${gzipBytes - maxGzipBytes}). If the growth is intentional, raise the ` +
                    'budget in scripts/check-package-size.mjs and say why in the PR.',
            );
        }
    };
}

/** Measure every budget target and compare against its ceiling. A target
 * whose package or entries are missing is a failure, not a pass — a green
 * result must always mean "measured and under budget", never "nothing there
 * to measure" (an unbuilt or restructured package would otherwise pass
 * silently).
 *
 * @param {typeof SIZE_BUDGETS} budgets budget entries with repo-relative targets
 * @param {string} rootDir absolute repository root
 * @returns {{ results: Array<{ name: string, files: string[], gzipBytes: number, maxGzipBytes: number, ok: boolean }>, failures: string[] }} measurements and failure messages
 */
export function checkBudgets(budgets, rootDir) {
    const results = [];
    const failures = [];
    const record = recorder(results, failures);
    for (const budget of budgets) {
        const target = path.join(rootDir, budget.target);
        let files;
        let gzipBytes;
        const entryMeasurements = [];
        try {
            if (budget.kind === 'node-entry') {
                files = nodeEntryFiles(nodeEntryFile(budget, target));
                for (const problem of wrapperProblems(budget, target, files)) {
                    failures.push(`${budget.name}: ${problem}`);
                }
                gzipBytes = gzipTotalBytes(files);
                const excluded = budget.excludedModules ?? [];
                for (const problem of excluded.length > 0
                    ? excludedModuleProblems(files, excluded, target)
                    : []) {
                    failures.push(
                        `${budget.name}: ${problem}. A module kept out of what Node loads ` +
                            'costs every build its bytes; see the budget for where it belongs.',
                    );
                }
            } else if (budget.kind === 'installed-app') {
                const { code, moduleIds } = installedAppBuild(budget, rootDir);
                files = moduleIds;
                gzipBytes = gzipSync(code, { level: 9 }).length;
                failures.push(
                    ...orderFailures(`${budget.name}:`, moduleIds, budget.moduleOrder ?? []),
                );
            } else if (budget.kind === 'file') {
                // A binary artifact is one opaque file: no import graph to
                // bundle, but its absence is still a failure, never a pass.
                // Read once: the size, the sinks and the build comparison all
                // judge these bytes, not a file that may change between reads.
                const bytes = readFileSync(target);
                files = [target];
                gzipBytes = gzipSync(bytes, { level: 9 }).length;
                // A production bundle shipped as a file is read like an app's.
                if (budget.productionCodes !== undefined) {
                    failures.push(...sinkFailures(budget, bytes.toString('utf8')));
                }
                if (budget.build !== undefined) {
                    failures.push(...builtFileFailures(budget, target, bytes.toString('utf8')));
                }
            } else {
                files = listExportEntries(target, budget.excludeSubpaths);
                if (files.length === 0) {
                    throw new Error(`no runtime export entries in ${budget.target}/package.json`);
                }
                const bundle = appBundle(files, target);
                gzipBytes = gzipSync(bundle, { level: 9 }).length;
                failures.push(...sinkFailures(budget, bundle));
                if (budget.entryBudgets) {
                    const entries = listExportSubpaths(target, budget.excludeSubpaths);
                    for (const problem of entryBudgetProblems(
                        entries.map(({ subpath }) => subpath),
                        budget.entryBudgets,
                    )) {
                        failures.push(
                            `${budget.name}: ${problem}. Each runtime export gets its own ceiling ` +
                                '(measured alone, ~300 bytes of headroom) in `entryBudgets`.',
                        );
                    }
                    const modulesBySubpath = new Map();
                    for (const { subpath, file } of entries) {
                        if (!Object.hasOwn(budget.entryBudgets, subpath)) continue;
                        const { code, moduleIds } = appBuild([file], target);
                        modulesBySubpath.set(subpath, moduleIds);
                        entryMeasurements.push([
                            subpath,
                            file,
                            gzipSync(code, { level: 9 }).length,
                        ]);
                    }
                    failures.push(
                        ...moduleOrderFailures(budget, budget.name, entries, modulesBySubpath),
                    );
                }
            }
        } catch (error) {
            failures.push(`${budget.name}: ${error.message} — run \`pnpm build\` first?`);
            continue;
        }
        record(budget.name, files, gzipBytes, budget.maxGzipBytes);
        for (const [subpath, file, entryBytes] of entryMeasurements) {
            record(
                `${budget.name} \`${subpath}\``,
                [file],
                entryBytes,
                budget.entryBudgets[subpath],
            );
        }
    }
    return { results, failures };
}

/** Measure the app-bundle budgets that carry a `vite` field with Vite, the
 * union and each entry, against the ceilings in that field. Rolldown lays
 * modules out and names identifiers its own way, and the bytes a layout
 * change costs in a Vite build need not show in an esbuild one. A target that
 * is missing or fails to build is a failure, as in {@link checkBudgets}.
 *
 * @param {typeof SIZE_BUDGETS} budgets budget entries with repo-relative targets
 * @param {string} rootDir absolute repository root
 * @returns {Promise<{ results: Array<{ name: string, files: string[], gzipBytes: number, maxGzipBytes: number, ok: boolean }>, failures: string[] }>} measurements and failure messages
 */
export async function checkViteBudgets(budgets, rootDir) {
    const results = [];
    const failures = [];
    const record = recorder(results, failures);
    /** Gzip each chunk at a fixed level and sum them. */
    const gzipChunks = chunks =>
        chunks.reduce((total, code) => total + gzipSync(code, { level: 9 }).length, 0);
    for (const budget of budgets) {
        if (budget.kind !== 'app-bundle' || budget.vite === undefined) continue;
        const name = `${budget.name} (Vite)`;
        const target = path.join(rootDir, budget.target);
        const ceilings = budget.vite.entryBudgets ?? {};
        try {
            const files = listExportEntries(target, budget.excludeSubpaths);
            if (files.length === 0) {
                throw new Error(`no runtime export entries in ${budget.target}/package.json`);
            }
            const gzipBytes = gzipChunks(await viteAppBundle(files, target));
            const entries = listExportSubpaths(target, budget.excludeSubpaths);
            for (const problem of entryBudgetProblems(
                entries.map(({ subpath }) => subpath),
                ceilings,
            )) {
                failures.push(
                    `${name}: ${problem}. Each runtime export gets its own Vite ceiling.`,
                );
            }
            const entryMeasurements = [];
            const modulesBySubpath = new Map();
            for (const { subpath, file } of entries) {
                if (!Object.hasOwn(ceilings, subpath)) continue;
                const chunks = await viteAppBuild([file], target);
                modulesBySubpath.set(
                    subpath,
                    chunks.flatMap(chunk => chunk.moduleIds),
                );
                entryMeasurements.push([
                    subpath,
                    file,
                    gzipChunks(chunks.map(chunk => chunk.code)),
                ]);
            }
            failures.push(...moduleOrderFailures(budget, name, entries, modulesBySubpath));
            record(name, files, gzipBytes, budget.vite.maxGzipBytes);
            for (const [subpath, file, entryBytes] of entryMeasurements) {
                record(`${name} \`${subpath}\``, [file], entryBytes, ceilings[subpath]);
            }
        } catch (error) {
            failures.push(`${name}: ${error.message} — run \`pnpm build\` first?`);
        }
    }
    return { results, failures };
}

/** The ids whose templates the leak gate looks for: every id the browser
 * module carries, read from the registry the generator writes it from. */
export const TEMPLATE_DIAGNOSTICS = browserDiagnostics(registry);

/** The positive control: a site written the way a browser entry reports a
 * diagnostic, `szReport` on the development branch of a `NODE_ENV` check. A
 * development build of it must carry the id's templates, or the production
 * check could pass for a template that was never bundled at all. */
export const TEMPLATE_CONTROL = {
    resolveDir: 'packages/runtime',
    id: 'removed-key',
    contents:
        "import { REMOVED_KEY, szReport } from '@csszyx/compiler/report';\n" +
        "if (process.env.NODE_ENV !== 'production') {\n" +
        "    szReport({ diagnostic: REMOVED_KEY, args: { form: 'removed', key: 'fontVariant' } });\n" +
        '}\n',
};

/** Every template string the ids carry, each form of each field: what a
 * bundle holds as a string literal whenever it holds the template.
 *
 * @param {Array<{ id: string, text?: unknown, help?: unknown, note?: unknown }>} diagnostics the ids, with their templates
 * @returns {Array<{ id: string, text: string }>} the templates, in registry order
 */
export function templateTexts(diagnostics) {
    const texts = [];
    for (const diagnostic of diagnostics) {
        for (const field of ['text', 'help', 'note']) {
            const value = diagnostic[field];
            if (value === undefined) continue;
            for (const text of typeof value === 'string' ? [value] : Object.values(value)) {
                texts.push({ id: diagnostic.id, text });
            }
        }
    }
    return texts;
}

/** The value of every string literal in a bundle, as parsed: whichever
 * quotes and escapes a minifier picks, a literal reads as the text it holds.
 *
 * @param {string} code a bundle
 * @returns {Set<string>} the values
 */
function stringLiterals(code) {
    const source = ts.createSourceFile(
        'bundle.js',
        code,
        ts.ScriptTarget.Latest,
        false,
        ts.ScriptKind.JS,
    );
    const values = new Set();
    const visit = node => {
        if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
            values.add(node.text);
        ts.forEachChild(node, visit);
    };
    visit(source);
    return values;
}

/** The templates a bundle holds, each as a whole string literal. Prose that
 * shares words with a template is not one: a template holds its `{name}`
 * placeholders, or, with none, is the whole sentence as the registry words it.
 *
 * @param {string} code a bundle
 * @param {Array<{ id: string, text: string }>} texts from {@link templateTexts}
 * @returns {Array<{ id: string, text: string }>} the ones found
 */
export function templateLeaks(code, texts) {
    const literals = stringLiterals(code);
    return texts.filter(({ text }) => literals.has(text));
}

/** The peer dependencies an app brings itself, for a package and the csszyx
 * packages it depends on: a build that bundles the siblings leaves these out.
 * Each sibling is read where the package resolves it, its `node_modules`. A
 * csszyx package is never one of them, though one names another as its peer
 * (`@csszyx/unplugin` names `@csszyx/runtime`): the csszyx packages are what
 * the build bundles.
 *
 * @param {string} packageDir absolute package directory
 * @returns {string[]} the package names
 */
function appPeers(packageDir) {
    const read = dir => JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'));
    const manifest = read(packageDir);
    const peers = new Set(Object.keys(manifest.peerDependencies ?? {}));
    for (const name of Object.keys(manifest.dependencies ?? {})) {
        const sibling = path.join(packageDir, 'node_modules', name);
        if (!name.startsWith('@csszyx/') || !existsSync(path.join(sibling, 'package.json'))) {
            continue;
        }
        for (const peer of Object.keys(read(sibling).peerDependencies ?? {})) peers.add(peer);
    }
    return [...peers].filter(name => !name.startsWith('@csszyx/'));
}

/** Bundle a site the way an app ships it, csszyx siblings included, so code
 * a package imports from another csszyx package is in the bundle, each
 * sibling from its built `dist` ({@link INSTALLED_RESOLUTION}): through the
 * repository's tsconfig `paths` the runtime's bundle held the compiler's
 * source, a layout no user gets, with a second copy of `errors` and
 * `sz-limits` beside the `dist` ones its subpath imports reach.
 *
 * @param {object} options what to build
 * @param {string} options.contents the entry's source
 * @param {string} options.resolveDir absolute directory imports resolve from
 * @param {'production' | 'development'} options.nodeEnv the `process.env.NODE_ENV` to define
 * @param {string[]} options.external packages left out
 * @returns {string} the minified bundle
 */
function siteBundle(options) {
    const { contents, resolveDir, nodeEnv, external } = options;
    return buildSync({
        stdin: { contents, resolveDir, loader: 'js' },
        bundle: true,
        write: false,
        format: 'esm',
        platform: 'browser',
        minify: true,
        treeShaking: true,
        ...INSTALLED_RESOLUTION,
        external,
        define: { 'process.env.NODE_ENV': JSON.stringify(nodeEnv) },
        logLevel: 'silent',
    }).outputFiles[0].text;
}

/** The two-way template gate (ADR 0031, PR C). Every app bundle, built for
 * production by esbuild and by Vite ({@link TEMPLATE_LANES}) with the csszyx
 * packages it imports bundled in, must carry no
 * template text: a template reaches production only through a call outside a
 * `NODE_ENV` branch, or a template that is not a plain literal (a bare
 * `Object.freeze` survives in esbuild, Vite and webpack). And a development
 * build of {@link TEMPLATE_CONTROL} must carry its id's templates, so "none
 * found" cannot come from a check that sees nothing.
 *
 * @param {typeof SIZE_BUDGETS} budgets budget entries with repo-relative targets
 * @param {string} rootDir absolute repository root
 * @param {object} [options] what to look for
 * @param {Array<{ id: string }>} [options.diagnostics] the ids and their templates
 * @param {{ resolveDir: string, id: string, contents: string }} [options.control] the positive control
 * @returns {Promise<{ failures: string[], templates: number, bundles: number }>} failures, and what was checked
 */
export async function checkTemplateLeaks(budgets, rootDir, options = {}) {
    const { diagnostics = TEMPLATE_DIAGNOSTICS, control = TEMPLATE_CONTROL } = options;
    const texts = templateTexts(diagnostics);
    const failures = [];
    if (texts.length === 0) {
        failures.push('template leak gate: no template to look for, so no bundle can fail');
        return { failures, templates: 0, bundles: 0 };
    }
    let bundles = 0;
    for (const lane of TEMPLATE_LANES) {
        for (const budget of budgets.filter(b => b.kind === 'app-bundle')) {
            const target = path.join(rootDir, budget.target);
            const name = `${budget.name}${lane.suffix}`;
            let code;
            try {
                const entries = listExportEntries(target, budget.excludeSubpaths);
                code = await lane.build({
                    contents: lane.entry(entries),
                    resolveDir: target,
                    nodeEnv: 'production',
                    external: appPeers(target),
                });
            } catch (error) {
                failures.push(`${name}: ${error.message} — run \`pnpm build\` first?`);
                continue;
            }
            bundles += 1;
            for (const { id, text } of templateLeaks(code, texts)) {
                failures.push(
                    `${name}: the production bundle carries the development text "${text}" ` +
                        `of \`${id}\`. Report it with \`szReport\` only inside a ` +
                        "`process.env.NODE_ENV !== 'production'` branch, and keep the template a plain literal.",
                );
            }
        }
        failures.push(...(await controlFailures(lane, rootDir, control, texts)));
    }
    const shipped = shippedTemplateFailures(budgets, rootDir, texts);
    failures.push(...shipped.failures);
    return { failures, templates: texts.length, bundles: bundles + shipped.bundles };
}

/** The leak gate over what ships built rather than what an app builds: each
 * `kind: 'file'` budget that declares `templateFree`, read from its bytes on
 * disk, and the installed app, built for production. A file's `allowedIds`
 * names the ids it carries the words of by design.
 *
 * @param {typeof SIZE_BUDGETS} budgets budget entries with repo-relative targets
 * @param {string} rootDir absolute repository root
 * @param {Array<{ id: string, text: string }>} texts every template
 * @returns {{ failures: string[], bundles: number }} failures, and how many were read
 */
function shippedTemplateFailures(budgets, rootDir, texts) {
    const failures = [];
    let bundles = 0;
    for (const budget of budgets) {
        const scan =
            budget.kind === 'installed-app'
                ? {}
                : budget.kind === 'file'
                  ? budget.templateFree
                  : undefined;
        if (scan === undefined) continue;
        let code;
        try {
            code =
                budget.kind === 'installed-app'
                    ? installedAppBuild(budget, rootDir).code
                    : readFileSync(path.join(rootDir, budget.target), 'utf8');
        } catch (error) {
            failures.push(`${budget.name}: ${error.message} — run \`pnpm build\` first?`);
            continue;
        }
        bundles += 1;
        const allowed = new Set(scan.allowedIds ?? []);
        for (const { id, text } of templateLeaks(code, texts)) {
            if (allowed.has(id)) continue;
            failures.push(
                `${budget.name}: the production bundle carries the development text "${text}" ` +
                    `of \`${id}\`. Report it with \`szReport\` only inside a ` +
                    "`process.env.NODE_ENV !== 'production'` branch, and keep the template a plain literal.",
            );
        }
    }
    return { failures, bundles };
}

/** The control's failures in one lane: its development build must carry each
 * of its id's templates, its production build none.
 *
 * @param {(typeof TEMPLATE_LANES)[number]} lane the bundler
 * @param {string} rootDir absolute repository root
 * @param {{ resolveDir: string, id: string, contents: string }} control the positive control
 * @param {Array<{ id: string, text: string }>} texts every template
 * @returns {Promise<string[]>} failure messages
 */
async function controlFailures(lane, rootDir, control, texts) {
    const label = `template leak control${lane.suffix}`;
    const dir = path.join(rootDir, control.resolveDir);
    const build = nodeEnv =>
        lane.build({
            contents: control.contents,
            resolveDir: dir,
            nodeEnv,
            external: appPeers(dir),
        });
    const failures = [];
    try {
        const expected = texts.filter(({ id }) => id === control.id);
        const kept = templateLeaks(await build('development'), expected);
        for (const { text } of expected.filter(template => !kept.includes(template))) {
            failures.push(
                `${label}: a development build of a site that reports \`${control.id}\` ` +
                    `lacks "${text}", so a production bundle without it proves nothing.`,
            );
        }
        for (const { id, text } of templateLeaks(await build('production'), texts)) {
            failures.push(`${label}: its production build carries "${text}" of \`${id}\`.`);
        }
    } catch (error) {
        failures.push(`${label}: ${error.message} — run \`pnpm build\` first?`);
    }
    return failures;
}

/** The bundlers the template gate builds with: esbuild, and Vite (Rolldown
 * and the Oxc minifier), which drop dead branches and unused literals by
 * different rules. */
const TEMPLATE_LANES = [
    { suffix: '', entry: namespaceEntry, build: async options => siteBundle(options) },
    {
        suffix: ' (Vite)',
        entry: globalEntry,
        build: async ({ contents, resolveDir, nodeEnv, external }) =>
            (await viteSiteBuild({ contents, root: resolveDir, nodeEnv, external }))
                .map(chunk => chunk.code)
                .join('\n'),
    },
];

async function main() {
    const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
    const { results, failures } = checkBudgets(SIZE_BUDGETS, rootDir);
    const vite = await checkViteBudgets(SIZE_BUDGETS, rootDir);
    results.push(...vite.results);
    failures.push(...vite.failures);
    const leaks = await checkTemplateLeaks(SIZE_BUDGETS, rootDir);
    failures.push(...leaks.failures);
    for (const result of results) {
        const headroom = result.maxGzipBytes - result.gzipBytes;
        console.log(
            `${result.ok ? 'OK  ' : 'OVER'} ${result.name}: ${result.gzipBytes} / ${result.maxGzipBytes} gzip bytes ` +
                `(${result.files.length} files, ${headroom >= 0 ? `${headroom} under` : `${-headroom} over`})`,
        );
    }
    console.log(
        `Template leak gate: ${leaks.templates} templates looked for in ${leaks.bundles} ` +
            'production app bundles and shipped files, and the development control.',
    );
    if (failures.length > 0) {
        throw new Error(`Package size check failed:\n- ${failures.join('\n- ')}`);
    }
    console.log(`Package size check passed (${results.length} budgets).`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    await main();
}
