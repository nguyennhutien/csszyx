#!/usr/bin/env node
// What Sonar checks on a pull request that nothing here checks before the push.
//
// Chasing Sonar findings one rule at a time is how two releases in a row ended
// with a green local run and a red quality gate. The rules themselves are not
// the problem; not knowing WHICH rules only exist on the server is. This asks
// the server directly and prints the difference.
//
// The mapping is exact where it exists: `eslint-plugin-sonarjs` is Sonar's own
// implementation and every rule carries its RSPEC id in `meta.docs.url`, so an
// active `typescript:S3776` lines up with `sonarjs/cognitive-complexity` with
// no table to maintain. The rules SonarJS takes unchanged from ESLint core,
// typescript-eslint and unicorn carry no RSPEC id of their own, but the
// plugin's README lists one beside each, and this reads that table from the
// installed plugin (`foreignRules`).
//
// READ THE SECOND BUCKET CAREFULLY. "A local rule exists and is off" does not
// mean the check is missing: biome covers a lot of the same ground under
// different names, and a rule SonarJS decorates reports differently from the
// original, so neither is mapped here. The bucket is a list of candidates to look at, not
// a list of rules to switch on, and switching one on can light up code nobody
// intended to touch. Each one is its own decision: enable it, record here that
// something else already covers it, or deactivate it on the Sonar profile
// because it does not apply to this repository.
//
// Not wired into CI on purpose. A gate that calls an external API fails when
// the API is slow, and a report nobody can reproduce offline is worse than one
// run by hand when the quality profile changes.
//
// `--write-profile` also writes `scripts/sonar-profile-rules.json`: every rule
// of the profile a local rule implements, which `check-changed-sonar.mjs` runs
// on the lines a change touches. Re-run it when the Sonar profile changes.
//
// Usage: node scripts/check-sonar-rule-drift.mjs [--json] [--write-profile] [--language=<lang>]

import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { compareStrings } from '../packages/compiler/src/sort.ts';

/** The organisation and project this repository reports to. */
const SONAR_HOST = 'https://sonarcloud.io';

/**
 * Rules a dedicated gate enforces rather than the shared eslint config.
 *
 * These do not appear in `calculateConfigForFile`, because the gate passes them
 * on the command line for the files it has decided to check. Without this list
 * the report would name a rule that is already enforced as something to
 * consider enabling, which is the fastest way to make a report ignored.
 */
const GATED_RULES = new Map([
    ['sonarjs/cognitive-complexity', 'scripts/check-changed-complexity.mjs'],
]);

/**
 * Sonar rules a local rule from another plugin covers, by RSPEC id.
 *
 * `eslint-plugin-sonarjs` does not implement every rule the profile runs, and
 * the plugin that does implement one publishes no RSPEC id, so nothing can
 * derive these. Each entry is a claim someone verified by hand: the local rule
 * reports the same defect, on a deliberate violation.
 *
 * Both entries below were added after SonarCloud found the defect on a pull
 * request whose local run was green.
 */
const FOREIGN_RULES = new Map([
    ['S7778', 'unicorn/prefer-single-call'],
    ['S7780', 'unicorn/prefer-string-raw'],
    // Reported on a pull request before anything local had a word to say. The
    // typescript-eslint rule prints the same sentence SonarCloud does, verified
    // on a deliberate violation before this pair went in.
    ['S6551', '@typescript-eslint/no-base-to-string'],
    ['S3358', 'sonarjs/no-nested-conditional'],
    ['S6582', '@typescript-eslint/prefer-optional-chain'],
    // Created by SonarSource on 2026-09-29 and reported on the next pull
    // requests; the local rules print the same sentences.
    ['S9383', '@typescript-eslint/no-floating-promises'],
    ['S7503', 'require-await'],
    ['S9382', 'no-await-in-loop'],
    // Reported on #387; on the same code the local rules flag the same lines
    // with the same sentences. Unicorn's rule of that name checks regexes
    // only, so S6557's `s[0] === 'x'` is typescript-eslint's.
    ['S6557', '@typescript-eslint/prefer-string-starts-ends-with'],
    ['S7758', 'unicorn/prefer-code-point'],
    // Reported on #396 (`typeof x !== 'undefined'`, an object literal as a
    // parameter's default) while the local run was green; the unicorn rules
    // flag the same lines, verified on that code.
    ['S7741', 'unicorn/no-typeof-undefined'],
    ['S7737', 'unicorn/no-object-as-default-parameter'],
    // Reported on #401 (`main().catch(…)` at a module's top level). SonarJS
    // decorates the unicorn rule, so the README's external table leaves it
    // out; on that code the local rule flags the same line with the same
    // sentence, and nothing on the `await` that replaced it.
    ['S7785', 'unicorn/prefer-top-level-await'],
    // Reported on #504 (`closers[closers.length - 1]`). Decorated too; run over
    // `packages/*/src` the local rule flagged the line SonarCloud did, with its
    // sentence, the one open S7755 issue on `main`, and one line more.
    ['S7755', 'unicorn/prefer-at'],
    // Reported on #557 (a private field set only in the constructor). On the
    // file before the fix the local rule flags the same field with the same
    // advice, and over `packages/*/src` on `main` it reports 0 lines, as
    // SonarCloud has 0 open S2933 issues there (2026-12-17).
    ['S2933', '@typescript-eslint/prefer-readonly'],
]);

/**
 * The rules SonarJS runs from ESLint core and other plugins without changing
 * them, by RSPEC id, as `eslint-plugin-sonarjs` lists them in its README.
 *
 * {@link FOREIGN_RULES} was this table, copied a pair at a time after
 * SonarCloud reported a rule the local gate had no name for: #387, #396 and
 * #401 (`S6653` `prefer-object-has-own`, `S7785` `unicorn/prefer-top-level-await`).
 * On 2026-10-26 the plugin's table named a local rule for 111 profile rules the
 * drift report counted as having none. Read from the installed plugin, the
 * table follows its version. The decorated table is not run: SonarJS changes
 * those rules, so the original need not report what Sonar does. Over
 * `packages/<name>/src` on 2026-11-27, `max-params` reported 175 lines Sonar
 * reported none of, so a decorated rule joins {@link FOREIGN_RULES} only once
 * checked; the drift report lists the ones a local rule could cover.
 *
 * @param readme - The plugin's README.
 * @param table - Which table: `external` or `decorated`.
 * @returns RSPEC id to the rule as the README names it (`eslint/no-empty`).
 */
export function externalRulesFromReadme(readme, table = 'external') {
    const start = readme.indexOf(`<!--- start ${table} rules -->`);
    const end = readme.indexOf(`<!--- end ${table} rules -->`);
    if (start === -1 || end === -1) return new Map();
    return new Map(
        [...readme.slice(start, end).matchAll(/^\|\s*(S\d+)\s*\|\s*\[([^\]]+)\]/gm)].map(
            ([, id, rule]) => [id, rule],
        ),
    );
}

/** The README's plugin names, as the local eslint config registers them. */
const LOCAL_PLUGIN_PREFIX = {
    eslint: '',
    'typescript-eslint': '@typescript-eslint/',
    unicorn: 'unicorn/',
};

/**
 * A rule the README names, as the local eslint config knows it.
 *
 * @param rule - `<plugin>/<rule>`, as the README writes it.
 * @returns The local rule name, or null when no local config registers the plugin.
 */
export function localRuleName(rule) {
    const slash = rule.indexOf('/');
    const prefix = Object.hasOwn(LOCAL_PLUGIN_PREFIX, rule.slice(0, slash))
        ? LOCAL_PLUGIN_PREFIX[rule.slice(0, slash)]
        : null;
    return prefix === null ? null : `${prefix}${rule.slice(slash + 1)}`;
}

/**
 * One of the installed plugin's README tables, kept to the rules the
 * installed plugins define under that name.
 *
 * @param table - Which table: `external` or `decorated`.
 * @returns RSPEC id to the local rule name.
 */
async function readmeRules(table) {
    const require = createRequire(import.meta.url);
    const readme = readFileSync(require.resolve('eslint-plugin-sonarjs/README.md'), 'utf8');
    const { builtinRules } = await import('eslint/use-at-your-own-risk');
    const { default: typescript } = await import('@typescript-eslint/eslint-plugin');
    const { default: unicorn } = await import('eslint-plugin-unicorn');
    const defined = name => {
        if (name.startsWith('@typescript-eslint/')) {
            return Object.hasOwn(typescript.rules, name.slice('@typescript-eslint/'.length));
        }
        if (name.startsWith('unicorn/'))
            return Object.hasOwn(unicorn.rules, name.slice('unicorn/'.length));
        return builtinRules.has(name);
    };
    const found = new Map();
    for (const [id, rule] of externalRulesFromReadme(readme, table)) {
        const local = localRuleName(rule);
        if (local !== null && defined(local)) found.set(id, local);
    }
    return found;
}

/**
 * The external table's rules, with {@link FOREIGN_RULES} on top.
 *
 * @returns RSPEC id to the local rule name.
 */
async function foreignRules() {
    return new Map([...(await readmeRules('external')), ...FOREIGN_RULES]);
}

/**
 * Split the profile rules nothing local runs into those a decorated rule's
 * original could cover and those with no local rule at all.
 *
 * @param noLocal - The `noLocal` bucket of {@link bucketRules}.
 * @param decoratedByRspec - RSPEC id to the original of a decorated rule.
 * @returns The two lists, in the order given.
 */
export function splitDecorated(noLocal, decoratedByRspec) {
    const decorated = [];
    const none = [];
    for (const rule of noLocal) {
        const local = decoratedByRspec.get(rule.key.split(':')[1]);
        if (local === undefined) none.push(rule);
        else decorated.push({ ...rule, local });
    }
    return { decorated, none };
}

/**
 * Read `sonar-project.properties` into a plain map.
 *
 * @param file - Path to the properties file.
 * @returns Key to value, comments and blank lines dropped.
 */
export function readSonarProperties(file) {
    return parseSonarProperties(readFileSync(file, 'utf8'));
}

/**
 * Parse properties text into a plain map. A line ending in a backslash goes
 * on to the next, as Java properties do: `sonar.exclusions` and
 * `sonar.coverage.exclusions` are written one glob per line that way, and
 * reading each line alone kept nothing of them but the backslash.
 *
 * @param text - The file's text.
 * @returns Key to value, comments and blank lines dropped.
 */
export function parseSonarProperties(text) {
    const entries = text
        .replaceAll(/\\\r?\n[ \t]*/g, '')
        .split('\n')
        .map(line => line.trim())
        .filter(line => line !== '' && !line.startsWith('#'))
        .map(line => {
            const split = line.indexOf('=');
            return split === -1
                ? null
                : [line.slice(0, split).trim(), line.slice(split + 1).trim()];
        })
        .filter(entry => entry !== null);
    return Object.fromEntries(entries);
}

/**
 * The RSPEC identifier a sonarjs rule documents itself with.
 *
 * @param url - The `meta.docs.url` of an eslint rule.
 * @returns The identifier, or null when the url is not an RSPEC link.
 */
export function rspecId(url) {
    const match = /rspec\/(S\d+)\//.exec(url ?? '');
    return match === null ? null : match[1];
}

/**
 * Whether an eslint rule setting turns the rule on.
 *
 * @param setting - A severity, or an array whose first element is one.
 * @returns True when the rule would report.
 */
export function isEnabled(setting) {
    const severity = Array.isArray(setting) ? setting[0] : setting;
    return severity !== 0 && severity !== 'off';
}

/**
 * Sort Sonar's active rules into what is covered here and what is not.
 *
 * @param sonarRules - Active rules, each with a `key` like `typescript:S3776`.
 * @param localByRspec - RSPEC id mapped to the local rule name implementing it.
 * @param enabled - Names of the local rules that are switched on.
 * @param foreignByRspec - Rules another plugin covers, by RSPEC id, already
 * carrying their plugin prefix.
 * @returns The three buckets, each sorted by rule key. A rule the sonarjs
 * plugin implements is named without its prefix, as that plugin's rules
 * always carry it; one from the map is named as written.
 */
export function bucketRules(sonarRules, localByRspec, enabled, foreignByRspec = new Map()) {
    const covered = [];
    const availableOff = [];
    const noLocal = [];
    for (const rule of sonarRules) {
        const id = rule.key.split(':')[1];
        const sonarjsRule = localByRspec.get(id);
        const local = sonarjsRule ?? foreignByRspec.get(id);
        if (local === undefined) noLocal.push({ ...rule, local: null });
        else if (enabled.has(sonarjsRule === undefined ? local : `sonarjs/${local}`)) {
            covered.push({ ...rule, local });
        } else availableOff.push({ ...rule, local });
    }
    const byKey = (left, right) => compareStrings(left.key, right.key);
    return {
        covered: covered.sort(byKey),
        availableOff: availableOff.sort(byKey),
        noLocal: noLocal.sort(byKey),
    };
}

/**
 * Every rule the project's quality profile has switched on for one language.
 *
 * Read without a token: the project is public, and SonarCloud answers profile
 * and rule queries anonymously for those. A private project would need one.
 *
 * @param organization - Sonar organisation key.
 * @param project - Sonar project key.
 * @param language - Sonar language key, `ts` for TypeScript.
 * @returns The active rules.
 */
async function activeRules(organization, project, language) {
    const profiles = await fetch(
        `${SONAR_HOST}/api/qualityprofiles/search?organization=${organization}&project=${project}`,
    ).then(response => response.json());
    const profile = (profiles.profiles ?? []).find(entry => entry.language === language);
    if (profile === undefined) {
        throw new Error(`no quality profile for language '${language}' on ${project}`);
    }
    const rules = await fetch(
        `${SONAR_HOST}/api/rules/search?organization=${organization}` +
            `&activation=true&qprofile=${profile.key}&ps=500&f=name,scope`,
    ).then(response => response.json());
    return { profile, rules: rules.rules ?? [], total: rules.total ?? 0 };
}

/** The repository prefix of each Sonar language key's rules. */
const RULE_REPOSITORY = { ts: 'typescript', js: 'javascript' };

/**
 * The RSPEC ids a local rule implements that the profile's listing left out.
 *
 * @param listed - The rules the search returned.
 * @param localIds - Every RSPEC id a local rule implements.
 * @returns The ids to ask about one by one.
 */
export function unlistedLocalIds(listed, localIds) {
    const seen = new Set(listed.map(rule => rule.key.split(':')[1]));
    return [...localIds].filter(id => !seen.has(id)).sort();
}

/**
 * The profile's active rules, with the ones its listing leaves out.
 *
 * The rule search undercounts: on 2026-10-22 it listed 467 of the JavaScript
 * profile's 481 active rules, and `javascript:S9382`, active since 2026-09-29
 * and raised on #396, was not among them. `api/rules/show` answers for the rule
 * itself, so every RSPEC id a local rule implements and the listing lacks is
 * asked about there; the rules nothing here implements stay unlisted, as they
 * would change nothing the gate can run.
 *
 * @param organization - Sonar organisation key.
 * @param active - What {@link activeRules} returned.
 * @param language - Sonar language key.
 * @param localIds - Every RSPEC id a local rule implements.
 * @returns The listing, completed.
 */
async function completeActiveRules(organization, active, language, localIds) {
    const { profile } = active;
    if (active.total >= (profile.activeRuleCount ?? 0)) return active;
    console.log(
        `[sonar-drift] ${language}: the search lists ${active.total} of ` +
            `${profile.activeRuleCount} active rules; asking for each local one it left out.`,
    );
    const found = [];
    for (const id of unlistedLocalIds(active.rules, localIds)) {
        const key = `${RULE_REPOSITORY[language]}:${id}`;
        const shown = await fetch(
            `${SONAR_HOST}/api/rules/show?organization=${organization}&key=${key}&actives=true`,
        ).then(response => (response.ok ? response.json() : {}));
        if ((shown.actives ?? []).some(entry => entry.qProfile === profile.key)) {
            found.push({ key, name: shown.rule?.name ?? '', scope: shown.rule?.scope });
            console.log(`  active but unlisted: ${key}`);
        }
    }
    return { ...active, rules: [...active.rules, ...found], total: active.total + found.length };
}

/**
 * The RSPEC ids `eslint-plugin-sonarjs` implements, mapped to its rule names.
 *
 * @returns RSPEC id to rule name.
 */
async function localSonarRules() {
    const { default: plugin } = await import('eslint-plugin-sonarjs');
    const byRspec = new Map();
    for (const [name, rule] of Object.entries(plugin.rules ?? {})) {
        const id = rspecId(rule.meta?.docs?.url);
        if (id !== null) byRspec.set(id, name);
    }
    return byRspec;
}

/**
 * The eslint rules switched on for a file representative of package source.
 *
 * Asked per file because the config is per path: the `sonarjs` block covers
 * `packages/**` and nothing else, so asking about a script would answer for a
 * different rule set entirely.
 *
 * @param file - Repo-relative path to ask about.
 * @returns Rule names that are on.
 */
async function enabledLocalRules(file) {
    const { ESLint } = await import('eslint');
    const config = await new ESLint().calculateConfigForFile(file);
    return new Set([
        ...Object.entries(config?.rules ?? {})
            .filter(([, setting]) => isEnabled(setting))
            .map(([name]) => name),
        ...GATED_RULES.keys(),
    ]);
}

/** Where `--write-profile` writes the rules the changed-line gate runs. */
export const PROFILE_RULES_FILE = 'scripts/sonar-profile-rules.json';

/**
 * The profile list of each language Sonar analyses here, by Sonar language
 * key. JavaScript has a profile of its own (`javascript:S9382` on a
 * `tsdown.config.mjs`, #396), which a TypeScript list never carried.
 */
export const PROFILE_RULES_FILES = {
    ts: PROFILE_RULES_FILE,
    js: 'scripts/sonar-profile-rules-js.json',
};

/**
 * Whether a local rule can run on a language's files. A typescript-eslint
 * rule needs the TypeScript parser, which JavaScript files are not given.
 *
 * @param rule - The eslint rule name.
 * @param language - Sonar language key.
 * @returns True when the changed-line gate can run it there.
 */
export function runsOn(rule, language) {
    return language !== 'js' || !rule.startsWith('@typescript-eslint/');
}

/**
 * The profile rules a local rule implements, in the shape the changed-line gate
 * reads: the Sonar key and the eslint rule name, sorted by key.
 *
 * @param buckets - What {@link bucketRules} returned.
 * @param foreignByRspec - Rules another plugin covers, named as eslint knows them.
 * @returns Rules covered or available locally, each named as eslint knows it.
 */
export function profileRuleList(buckets, foreignByRspec = FOREIGN_RULES) {
    const foreign = new Set(foreignByRspec.values());
    return [...buckets.covered, ...buckets.availableOff]
        .map(rule => ({
            key: rule.key,
            rule: foreign.has(rule.local) ? rule.local : `sonarjs/${rule.local}`,
            // MAIN, TEST or ALL: which of Sonar's two file sets the rule reads.
            scope: rule.scope ?? 'ALL',
        }))
        .sort((left, right) => compareStrings(left.key, right.key));
}

/** Sonar's language prefix on a rule key, by the profile files' language. */
const SONAR_KEY_PREFIX = { ts: 'typescript', js: 'javascript' };

/** The file sets a rule can read, spelled as the gate expects them. */
const RULE_SCOPES = { MAIN: 'MAIN', TEST: 'TEST', ALL: 'ALL' };

/**
 * The profile file's content, built only from names this repository already
 * holds: a key is kept when its rule id is one the local rule set knows, and
 * is written from that local id, and a scope is one of the three the gate
 * reads. What SonarCloud returns decides which entries are kept, never the
 * text written to disk.
 *
 * @param list - What {@link profileRuleList} returned, filtered to the language.
 * @param language - `ts` or `js`.
 * @param localIds - Rule ids (`S1119`) a local plugin implements.
 * @returns The object to write, format 1.
 */
export function profileFile(list, language, localIds) {
    const prefix = SONAR_KEY_PREFIX[language];
    const ids = [...localIds];
    const rules = [];
    for (const entry of list) {
        const id = ids.find(local => entry.key === `${prefix}:${local}`);
        if (id === undefined) continue;
        const scope = Object.hasOwn(RULE_SCOPES, entry.scope) ? RULE_SCOPES[entry.scope] : 'ALL';
        rules.push({ key: `${prefix}:${id}`, rule: entry.rule, scope });
    }
    return { format: 1, language, rules };
}

/**
 * Print the drift, or emit it as JSON.
 *
 * @param options - Language to ask about and output format.
 * @param options.language - Sonar language key.
 * @param options.json - Whether to print machine-readable output.
 * @returns Process exit code.
 */
async function main({ language, json, writeProfile }) {
    const properties = readSonarProperties('sonar-project.properties');
    const organization = properties['sonar.organization'];
    const project = properties['sonar.projectKey'];
    const localByRspec = await localSonarRules();
    const foreign = await foreignRules();
    if (writeProfile) {
        const localIds = new Set([...localByRspec.keys(), ...foreign.keys()]);
        for (const [key, file] of Object.entries(PROFILE_RULES_FILES)) {
            const active = await completeActiveRules(
                organization,
                await activeRules(organization, project, key),
                key,
                localIds,
            );
            const list = profileRuleList(
                bucketRules(active.rules, localByRspec, new Set(), foreign),
                foreign,
            );
            const runnable = list.filter(entry => runsOn(entry.rule, key));
            const written = profileFile(runnable, key, localIds);
            writeFileSync(file, `${JSON.stringify(written, null, 4)}\n`);
            console.log(`[sonar-drift] wrote ${written.rules.length} rules to ${file}`);
            for (const entry of list.filter(item => !runsOn(item.rule, key))) {
                console.log(`  not runnable on ${key} files: ${entry.key} ${entry.rule}`);
            }
        }
    }
    const [{ profile, rules, total }, enabled] = await Promise.all([
        activeRules(organization, project, language),
        enabledLocalRules(
            language === 'js'
                ? 'packages/csszyx/cdn-build.mjs'
                : 'packages/unplugin/src/unplugin.ts',
        ),
    ]);
    const buckets = bucketRules(rules, localByRspec, enabled, foreign);
    const { decorated, none } = splitDecorated(buckets.noLocal, await readmeRules('decorated'));

    if (json) {
        console.log(JSON.stringify({ profile: profile.name, total, ...buckets }, null, 2));
        return 0;
    }

    console.log(`Sonar profile '${profile.name}' (${language}) has ${total} rules active.`);
    console.log(`  ${buckets.covered.length} covered by a local rule that is on`);
    for (const rule of buckets.covered) {
        const name = rule.local.includes('/') ? rule.local : `sonarjs/${rule.local}`;
        const gate = GATED_RULES.get(name);
        console.log(`      ${rule.key} ${name}${gate === undefined ? '' : ` (via ${gate})`}`);
    }
    console.log(`  ${buckets.availableOff.length} have a local rule that is off — candidates`);
    console.log(`  ${decorated.length} run by SonarJS as a decorated rule a local one could cover`);
    console.log(`  ${none.length} have no local implementation at all\n`);
    console.log('Candidates (a local rule exists and is not on):');
    for (const rule of buckets.availableOff) {
        const name = rule.local.includes('/') ? rule.local : `sonarjs/${rule.local}`;
        console.log(`  ${rule.key.padEnd(20)} ${name.padEnd(43)} ${rule.name}`);
    }
    console.log('\nDecorated by SonarJS; the local original may report more than Sonar does:');
    for (const rule of decorated) {
        console.log(`  ${rule.key.padEnd(20)} ${rule.local.padEnd(43)} ${rule.name}`);
    }
    console.log('\nNo local implementation at all (nothing here can report these):');
    for (const rule of none) {
        console.log(`  ${rule.key.padEnd(20)} ${rule.name}`);
    }
    console.log(
        '\nBefore switching a candidate on, check whether biome or typescript-eslint\n' +
            'already covers it under another name — this script cannot see that, because\n' +
            'those rules publish no RSPEC id.\n' +
            'The last two lists are where a finding arrives with no warning: a rule there\n' +
            'is reported by SonarCloud and by nothing that runs before the push. For a\n' +
            'decorated rule, run its local original over packages/*/src and check it flags\n' +
            'what Sonar does and little more; for one with no local rule, find the plugin\n' +
            'that implements it and verify that rule on a deliberate violation. Then add the\n' +
            'pair to FOREIGN_RULES.',
    );
    return 0;
}

if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
    const args = process.argv.slice(2);
    const languageFlag = args.find(argument => argument.startsWith('--language='));
    main({
        language: languageFlag === undefined ? 'ts' : languageFlag.slice('--language='.length),
        json: args.includes('--json'),
        writeProfile: args.includes('--write-profile'),
    })
        .then(code => process.exit(code))
        .catch(error => {
            console.error(`[sonar-drift] ${error.message}`);
            process.exit(1);
        });
}
