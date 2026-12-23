import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { ESLint } from 'eslint';
import ts from 'typescript';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function runNode(script) {
    return spawnSync(process.execPath, [script, '--version'], {
        cwd: root,
        encoding: 'utf8',
    });
}

test('ESLint 10 loads the flat config and JSDoc 63 rules', async () => {
    assert.match(ESLint.version, /^10\./);
    const eslint = new ESLint({ cwd: root });
    const config = await eslint.calculateConfigForFile(
        path.join(root, 'packages/runtime/src/index.ts'),
    );

    assert.ok(config);
    const requireJsdoc = config.rules['jsdoc/require-jsdoc'];
    assert.notEqual(requireJsdoc, undefined);
    assert.notEqual(Array.isArray(requireJsdoc) ? requireJsdoc[0] : requireJsdoc, 0);
});

test('TypeScript 7 owns the project compiler CLI', () => {
    const result = runNode('node_modules/@typescript/native/lib/tsc.js');

    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /^Version 7\./);
});

test('TypeScript 6 remains available for programmatic API consumers', () => {
    assert.match(ts.version, /^6\./);
    const source = ts.createSourceFile(
        'fixture.ts',
        'export const answer: number = 42;',
        ts.ScriptTarget.Latest,
    );

    assert.equal(source.statements.length, 1);
});

test('docs tooling pins the programmatic TypeScript 6 API', () => {
    const docsPackage = JSON.parse(readFileSync(path.join(root, 'apps/docs/package.json'), 'utf8'));

    assert.match(docsPackage.devDependencies.typescript, /^\^6\./);
});

test('pnpm 11 pins stay synchronized and workspace config uses the v11 location', () => {
    const packageJson = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
    const mise = readFileSync(path.join(root, '.mise.toml'), 'utf8');
    const workspace = readFileSync(path.join(root, 'pnpm-workspace.yaml'), 'utf8');
    const packageManagerVersion = packageJson.packageManager.match(/^pnpm@(\d+\.\d+\.\d+)$/)?.[1];

    assert.match(packageManagerVersion, /^11\./);
    assert.match(packageJson.engines.pnpm, /^>=11\./);
    assert.match(mise, new RegExp(`^pnpm = "${packageManagerVersion}"$`, 'm'));
    assert.equal(packageJson.pnpm, undefined);
    assert.match(workspace, /^overrides:/m);
    assert.match(workspace, /^supportedArchitectures:/m);
    assert.match(workspace, /^strictDepBuilds: false$/m);
    // allowBuilds records an explicit review decision per build-script dependency.
    // Every known package is denied (`false`) — same deny-all posture as the empty
    // map, but pnpm 11 stops rewriting the file into a "set this to true or false"
    // placeholder on every install once each entry is an explicit decision.
    assert.match(workspace, /^allowBuilds:$/m);
    assert.doesNotMatch(workspace, /set this to true or false/);
    assert.match(workspace, /^ {2}'esbuild': false$/m);
    assert.match(workspace, /^ {2}'lefthook': false$/m);
    // Behavior settings pnpm 11 no longer reads from .npmrc must live here.
    assert.match(workspace, /^shamefullyHoist: true$/m);
    assert.match(workspace, /^strictPeerDependencies: false$/m);
    assert.match(workspace, /^autoInstallPeers: true$/m);
    assert.match(workspace, /^verifyDepsBeforeRun: false$/m);
    assert.match(workspace, /^pmOnFail: ignore$/m);
    assert.doesNotMatch(workspace, /^managePackageManagerVersions:/m);
    // .npmrc must not keep the moved pnpm keys (pnpm 11 reads only auth/registry there).
    const npmrc = readFileSync(path.join(root, '.npmrc'), 'utf8');
    assert.doesNotMatch(npmrc, /^shamefully-hoist/m);
});

test('node version pins stay synchronized and clear the pnpm 11 floor', () => {
    const mise = readFileSync(path.join(root, '.mise.toml'), 'utf8');
    const toolVersions = readFileSync(path.join(root, '.tool-versions'), 'utf8');

    // .mise.toml is the single source of truth for the node version. .tool-versions
    // exists only because Cloudflare Pages' asdf build image reads it (it does not
    // read .mise.toml), so the two must agree — a drift here silently broke the CF
    // docs deploy once (.tool-versions lagged at 22.12.0 while .mise.toml was
    // 22.22.1). This guard fails fast instead of surfacing at deploy time.
    const miseNode = mise.match(/^node = "(\d+)\.(\d+)\.(\d+)"$/m);
    const toolNode = toolVersions.match(/^nodejs (\d+)\.(\d+)\.(\d+)$/m);
    assert.ok(miseNode, '.mise.toml must pin an exact node version');
    assert.ok(toolNode, '.tool-versions must pin an exact nodejs version');
    assert.equal(
        toolNode[0].replace('nodejs ', ''),
        `${miseNode[1]}.${miseNode[2]}.${miseNode[3]}`,
    );

    // pnpm 11.13.0 requires Node >= 22.13; anything below that cannot activate it
    // via corepack (the exact CF Pages failure). Guard the floor explicitly.
    const [major, minor] = [Number(miseNode[1]), Number(miseNode[2])];
    assert.ok(
        major > 22 || (major === 22 && minor >= 13),
        `node ${miseNode[0]} is below the pnpm 11 floor (>= 22.13)`,
    );
});

test('cargo-llvm-cov pins stay synchronized between the devcontainer and CI', () => {
    // .mise.toml installs cargo-llvm-cov for the devcontainer and the host, and the
    // Coverage workflow installs it with taiki-e/install-action. The two must name one
    // version: `pnpm verify:ci` mirrors the Rust coverage gate locally, and a different
    // cargo-llvm-cov can count regions differently, so a gate green here could be red
    // in CI.
    const mise = readFileSync(path.join(root, '.mise.toml'), 'utf8');
    const coverage = readFileSync(path.join(root, '.github/workflows/coverage.yml'), 'utf8');

    const misePin = mise.match(/^"github:taiki-e\/cargo-llvm-cov" = "(\d+\.\d+\.\d+)"$/m);
    const ciPin = coverage.match(/^\s+tool: cargo-llvm-cov@(\d+\.\d+\.\d+)$/m);
    assert.ok(misePin, '.mise.toml must pin an exact cargo-llvm-cov version');
    assert.ok(ciPin, 'coverage.yml must install an exact cargo-llvm-cov version');
    assert.equal(misePin[1], ciPin[1]);
});

test('wasm-pack is one version in the devcontainer and in CI', () => {
    // CI downloads the version `install-wasm-pack` names; the devcontainer builds
    // it with `cargo install`. Left without a version, the Dockerfile takes the
    // newest release at the next rebuild (0.15.2 on 2026-12-21, CI on 0.14.0), and
    // the wasm a local build ships is then built by another tool than CI's.
    const dockerfile = readFileSync(path.join(root, '.devcontainer/Dockerfile'), 'utf8');
    const action = readFileSync(
        path.join(root, '.github/actions/install-wasm-pack/action.yml'),
        'utf8',
    );

    const imagePin = dockerfile.match(
        /^RUN cargo install wasm-pack --locked --version (\d+\.\d+\.\d+)$/m,
    );
    const ciPin = action.match(/^\s+WASM_PACK_VERSION: v(\d+\.\d+\.\d+)$/m);
    assert.ok(imagePin, 'the Dockerfile must install an exact wasm-pack version');
    assert.ok(ciPin, 'install-wasm-pack must name an exact wasm-pack version');
    assert.equal(imagePin[1], ciPin[1]);
});

test('gitleaks is one version in .mise.toml, the pre-commit hook and the Security workflow', () => {
    // `pnpm security:secrets` runs the gitleaks .mise.toml installs, the
    // pre-commit hook the one its `rev` names, CI the one gitleaks-action
    // downloads. Another version can ship other default rules, so a scan clean
    // here could report a leak in CI.
    const mise = readFileSync(path.join(root, '.mise.toml'), 'utf8');
    const preCommit = readFileSync(path.join(root, '.pre-commit-config.yaml'), 'utf8');
    const security = readFileSync(path.join(root, '.github/workflows/security.yml'), 'utf8');

    const misePin = mise.match(/^"aqua:gitleaks\/gitleaks" = "(\d+\.\d+\.\d+)"$/m);
    const hookPin = preCommit.match(
        /repo: https:\/\/github\.com\/gitleaks\/gitleaks\n\s+rev: v(\d+\.\d+\.\d+)$/m,
    );
    const ciPin = security.match(/^\s+GITLEAKS_VERSION: "?(\d+\.\d+\.\d+)"?$/m);
    assert.ok(misePin, '.mise.toml must pin an exact gitleaks version');
    assert.ok(hookPin, '.pre-commit-config.yaml must pin an exact gitleaks rev');
    assert.ok(ciPin, 'security.yml must name an exact gitleaks version');
    assert.equal(misePin[1], ciPin[1]);
    assert.equal(hookPin[1], ciPin[1]);
});

test('CodeQL is one version in .mise.toml and the Security workflow', () => {
    // `pnpm codeql:local` runs the bundle .mise.toml installs. Left to itself,
    // `github/codeql-action` takes whichever bundle the runner image caches, so
    // the version CI runs moves with no change here and a local run then asks
    // other queries than CI. The workflow names the version and hands `init`
    // that bundle, which makes it a line this test can read.
    const mise = readFileSync(path.join(root, '.mise.toml'), 'utf8');
    const security = readFileSync(path.join(root, '.github/workflows/security.yml'), 'utf8');

    const misePin = mise.match(/^"github:github\/codeql-action" = \{ version = "(\d+\.\d+\.\d+)"/m);
    const ciPin = security.match(/^\s+CODEQL_VERSION: "?(\d+\.\d+\.\d+)"?$/m);
    assert.ok(misePin, '.mise.toml must pin an exact CodeQL bundle version');
    assert.ok(ciPin, 'security.yml must name an exact CodeQL version');
    assert.equal(misePin[1], ciPin[1]);

    // The name is the version that runs only while `init` is given the bundle of
    // that name.
    assert.ok(
        security.includes(
            'tools: https://github.com/github/codeql-action/releases/download/codeql-bundle-v${{ env.CODEQL_VERSION }}/codeql-bundle-linux64.tar.zst',
        ),
        'the init step must take the bundle CODEQL_VERSION names through `tools`',
    );

    // init, autobuild and analyze are one release of the action.
    const actionPins = [...security.matchAll(/github\/codeql-action\/\w+@([0-9a-f]{40})/g)].map(
        use => use[1],
    );
    assert.equal(
        actionPins.length,
        3,
        'security.yml is read as using codeql-action in three steps (init, autobuild, analyze); a step added or removed changes this number',
    );
    assert.equal(
        new Set(actionPins).size,
        1,
        'every codeql-action step must be pinned to the same commit',
    );
});
