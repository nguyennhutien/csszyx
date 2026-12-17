#!/usr/bin/env node
// Build, load, and clean the current host's native-engine addon.
//
// `--prebuilt` loads the addon already in the host's package and leaves it
// there: the release workflow checks the exact binary it is about to publish.
// `--binary <file>` loads that file directly and leaves it there, for a
// release binary on a machine whose package manager never linked its package
// (a musl binary in an Alpine container, a cross-compiled one).

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { getHostNativePackage } from "./native-platforms.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const coreDir = path.resolve(__dirname, "..");

// The number the spans text opens with, read from the engine's own source so a
// change to the grammar is checked here without a second copy of the number.
const SPANS_FORMAT = /pub const SPANS_FORMAT: u32 = (\d+);/.exec(
  readFileSync(path.join(coreDir, "src/transform/spans.rs"), "utf8"),
)?.[1];
if (SPANS_FORMAT === undefined) throw new Error("spans.rs no longer declares SPANS_FORMAT");
const repoRoot = path.resolve(coreDir, "../..");

const binaryFlag = process.argv.indexOf("--binary");
const binaryArg = binaryFlag === -1 ? undefined : process.argv[binaryFlag + 1];
if (binaryFlag !== -1 && !binaryArg) {
  fail("--binary takes the path of a .node file.");
}
const prebuilt = binaryArg !== undefined || process.argv.includes("--prebuilt");

const host = binaryArg === undefined ? getHostNativePackage(repoRoot) : null;
if (host && (!host.packageDir || !host.nodePath)) {
  fail(`Unsupported native platform: ${host.platformKey}`);
}
const nodePath = host ? host.nodePath : path.resolve(binaryArg);
const generatedDtsPath = host ? path.join(host.packageDir, "index.d.ts") : null;

try {
  if (!prebuilt) runBuild();
  assertFile(nodePath);

  const binding = host
    ? (
        await import(pathToFileURL(path.join(coreDir, "native", "index.js")))
      ).loadNativeBinding()
    : createRequire(import.meta.url)(nodePath);

  if (typeof binding?.transformBatch !== "function") {
    fail("Loaded native binding does not export transformBatch().");
  }

  assertNativeEngineTransform(binding);
  assertNativeEngineMangleVars(binding);
  console.log(
    `[native-engine-smoke] Loaded ${path.relative(repoRoot, nodePath)}`,
  );
} finally {
  if (!prebuilt) {
    rmSync(nodePath, { force: true });
    rmSync(generatedDtsPath, { force: true });
  }
}

function runBuild() {
  const result = spawnSync(
    process.execPath,
    [
      path.join(__dirname, "build-native.mjs"),
      "--release",
      "--clean",
      "--native-engine",
    ],
    {
      cwd: coreDir,
      stdio: "inherit",
    },
  );

  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

function assertFile(filePath) {
  if (!existsSync(filePath)) {
    fail(
      `Expected native binary was not created: ${path.relative(repoRoot, filePath)}`,
    );
  }
}

function assertNativeEngineTransform(binding) {
  const results = binding.transformBatch([
    {
      filename: path.join(repoRoot, "fixtures", "native-engine-smoke.tsx"),
      source:
        'const App = () => <><div sz={{ p: 4 }} /><span className="x" sz={{ m: 2 }} /></>;',
    },
    {
      filename: path.join(repoRoot, "fixtures", "plain.tsx"),
      source: 'const Plain = () => <div className="x" />;',
    },
    {
      filename: path.join(repoRoot, "fixtures", "string-sz.tsx"),
      source: 'const StringSz = () => <div sz="px-4 py-2" />;',
    },
    {
      filename: path.join(repoRoot, "fixtures", "array-sz.tsx"),
      source:
        "const ArraySz = () => <div sz={[{ display: 'flex' }, false, null, { p: 4 }]} />;",
    },
    {
      filename: path.join(repoRoot, "fixtures", "spread-sz.tsx"),
      source: "const SpreadSz = () => <div sz={{ ...{ p: 4 }, m: 2 }} />;",
    },
    {
      filename: path.join(repoRoot, "fixtures", "empty-array-sz.tsx"),
      source:
        "const EmptyArraySz = () => <div sz={[false, null, undefined]} />;",
    },
    {
      filename: path.join(repoRoot, "fixtures", "dynamic-sz.tsx"),
      source:
        "const DynamicSz = ({ styles }) => <><div sz={{ p: 4 }} /><span sz={styles} /></>;",
    },
    {
      filename: path.join(repoRoot, "fixtures", "merge-runtime-sz.tsx"),
      source:
        'const MergeRuntimeSz = ({ styles }) => <div className="existing" sz={styles} />;',
    },
    {
      filename: path.join(repoRoot, "fixtures", "merge-dynamic-class.tsx"),
      source:
        "const MergeDynamicClass = ({ styles }) => <div className={getClass()} sz={styles} />;",
    },
    {
      filename: path.join(repoRoot, "fixtures", "recover.tsx"),
      source: 'const Recover = () => <div szRecover="csr">x</div>;',
    },
  ]);

  const [
    rewritten,
    noop,
    stringSz,
    arraySz,
    spreadSz,
    emptyArraySz,
    dynamicSz,
    mergeRuntimeSz,
    mergeDynamicClass,
    recover,
  ] = results;
  if (
    results.length !== 10 ||
    !rewritten ||
    !noop ||
    !stringSz ||
    !arraySz ||
    !spreadSz ||
    !emptyArraySz ||
    !dynamicSz ||
    !mergeRuntimeSz ||
    !mergeDynamicClass ||
    !recover
  ) {
    fail(`Expected 10 transform results, received ${results.length}.`);
  }

  if (
    rewritten.code !==
    'const App = () => <><div className="p-4" /><span className="x m-2" /></>;'
  ) {
    fail(`Unexpected rewritten code: ${rewritten.code}`);
  }
  if (rewritten.metadata?.transformed !== true) {
    fail("Expected first result to be marked transformed.");
  }
  if (!rewritten.metadata?.timings || rewritten.metadata.timings.totalNs <= 0) {
    fail(
      `Expected native timing metadata, received ${JSON.stringify(rewritten.metadata?.timings)}`,
    );
  }
  if (rewritten.parserPath !== "static") {
    fail(`Expected static parserPath, received ${rewritten.parserPath}.`);
  }
  if (JSON.stringify(rewritten.classes) !== JSON.stringify(["p-4", "m-2"])) {
    fail(`Unexpected classes: ${JSON.stringify(rewritten.classes)}`);
  }
  if (JSON.stringify(rewritten.rawClassNames) !== JSON.stringify(["x"])) {
    fail(
      `Unexpected rawClassNames: ${JSON.stringify(rewritten.rawClassNames)}`,
    );
  }

  if (noop.code !== 'const Plain = () => <div className="x" />;') {
    fail(`Unexpected no-op code: ${noop.code}`);
  }
  if (noop.metadata?.transformed !== false) {
    fail("Expected no-op result to stay untransformed.");
  }
  if (noop.parserPath !== "fastRegex") {
    fail(`Expected fastRegex parserPath, received ${noop.parserPath}.`);
  }

  if (
    stringSz.code !== 'const StringSz = () => <div className="px-4 py-2" />;'
  ) {
    fail(`Unexpected string sz code: ${stringSz.code}`);
  }
  if (JSON.stringify(stringSz.classes) !== JSON.stringify(["px-4", "py-2"])) {
    fail(`Unexpected string sz classes: ${JSON.stringify(stringSz.classes)}`);
  }

  if (arraySz.code !== 'const ArraySz = () => <div className="flex p-4" />;') {
    fail(`Unexpected array sz code: ${arraySz.code}`);
  }
  if (JSON.stringify(arraySz.classes) !== JSON.stringify(["flex", "p-4"])) {
    fail(`Unexpected array sz classes: ${JSON.stringify(arraySz.classes)}`);
  }

  if (spreadSz.code !== 'const SpreadSz = () => <div className="p-4 m-2" />;') {
    fail(`Unexpected spread sz code: ${spreadSz.code}`);
  }
  if (JSON.stringify(spreadSz.classes) !== JSON.stringify(["p-4", "m-2"])) {
    fail(`Unexpected spread sz classes: ${JSON.stringify(spreadSz.classes)}`);
  }

  if (
    emptyArraySz.code !==
    'const EmptyArraySz = () => <div className={undefined} />;'
  ) {
    fail(`Unexpected empty array sz code: ${emptyArraySz.code}`);
  }
  if (JSON.stringify(emptyArraySz.classes) !== JSON.stringify([])) {
    fail(
      `Unexpected empty array sz classes: ${JSON.stringify(emptyArraySz.classes)}`,
    );
  }

  if (
    dynamicSz.code !==
    'const DynamicSz = ({ styles }) => <><div className="p-4" /><span className={_sz(styles)} /></>;'
  ) {
    fail(`Unexpected dynamic sz code: ${dynamicSz.code}`);
  }
  if (dynamicSz.metadata?.transformed !== true) {
    fail("Expected dynamic sz result to be marked transformed.");
  }
  if (dynamicSz.metadata?.usesRuntime !== true) {
    fail("Expected dynamic sz result to require the _sz runtime helper.");
  }
  if (JSON.stringify(dynamicSz.classes) !== JSON.stringify(["p-4"])) {
    fail(`Unexpected dynamic sz classes: ${JSON.stringify(dynamicSz.classes)}`);
  }
  assertIdentifierFallbackDiagnostic(dynamicSz, 68, "dynamic sz");

  if (
    mergeRuntimeSz.code !==
    'const MergeRuntimeSz = ({ styles }) => <div className={_szMerge("existing", _sz(styles))} />;'
  ) {
    fail(`Unexpected merge runtime sz code: ${mergeRuntimeSz.code}`);
  }
  if (mergeRuntimeSz.metadata?.transformed !== true) {
    fail("Expected merge runtime sz result to be marked transformed.");
  }
  if (
    mergeRuntimeSz.metadata?.usesRuntime !== true ||
    mergeRuntimeSz.metadata?.usesMerge !== true
  ) {
    fail(
      `Expected merge runtime sz to require _sz and _szMerge: ${JSON.stringify(mergeRuntimeSz.metadata)}`,
    );
  }
  if (
    JSON.stringify(mergeRuntimeSz.rawClassNames) !==
    JSON.stringify(["existing"])
  ) {
    fail(
      `Unexpected merge runtime rawClassNames: ${JSON.stringify(mergeRuntimeSz.rawClassNames)}`,
    );
  }
  assertIdentifierFallbackDiagnostic(mergeRuntimeSz, 70, "merge runtime sz");

  if (
    mergeDynamicClass.code !==
    "const MergeDynamicClass = ({ styles }) => <div className={_szMerge(getClass(), _sz(styles))} />;"
  ) {
    fail(`Unexpected merge dynamic class code: ${mergeDynamicClass.code}`);
  }
  if (
    mergeDynamicClass.metadata?.usesRuntime !== true ||
    mergeDynamicClass.metadata?.usesMerge !== true
  ) {
    fail(
      `Expected merge dynamic class to require _sz and _szMerge: ${JSON.stringify(mergeDynamicClass.metadata)}`,
    );
  }
  if (mergeDynamicClass.rawClassNames?.length !== 0) {
    fail(
      `Unexpected merge dynamic class rawClassNames: ${JSON.stringify(mergeDynamicClass.rawClassNames)}`,
    );
  }
  // This fixture's className is a call result, so it also draws the precedence
  // advisory: sz is emitted last and wins, and whatever getClass() returns is
  // the losing side. The runtime-sz fixture beside it keeps a literal
  // className and stays at one diagnostic, which is what makes the advisory
  // precise rather than blanket.
  assertIdentifierFallbackDiagnostic(mergeDynamicClass, 75, "merge dynamic class", [
    ["class-precedence", "{}"],
  ]);

  if (!recover.code.includes('data-sz-recover="csr" data-sz-recovery-token="')) {
    fail(`Unexpected recovery code: ${recover.code}`);
  }
  if (recover.metadata?.transformed !== true) {
    fail("Expected recovery result to be marked transformed.");
  }
  if (recover.recoveryTokens?.length !== 1) {
    fail(
      `Expected one recovery token, received ${recover.recoveryTokens?.length}`,
    );
  }
  const [recoveryToken] = recover.recoveryTokens;
  if (!/^[0-9a-f]{12}$/.test(recoveryToken.token)) {
    fail(`Unexpected recovery token: ${recoveryToken.token}`);
  }
  if (
    recoveryToken.mode !== "csr" ||
    recoveryToken.component !== "div" ||
    !recoveryToken.path.replaceAll("\\", "/").endsWith("fixtures/recover.tsx:1:27")
  ) {
    fail(`Unexpected recovery token data: ${JSON.stringify(recoveryToken)}`);
  }
}

// The binding returns each issue's code, offset and args in the file's spans
// text, and no sentence: the compiler renders the text from the diagnostic
// registry. The text opens with its format, the issue count, each issue's
// code and offset, then every issue's args as one JSON list (`index.d.ts`
// writes out the grammar). `column` is 1-based on a one-line ASCII source,
// so the first offset is one less.
function assertIdentifierFallbackDiagnostic(result, column, label, alsoExpect = []) {
  if ("diagnostics" in result) {
    fail(`Expected ${label} result to carry no rendered diagnostics: ${JSON.stringify(result.diagnostics)}`);
  }
  const expected = [
    [
      "fallback-nudge",
      '{"site":"sz","shape":"identifier","detail":"styles","path":""}',
    ],
    ...alsoExpect,
  ];
  const issues = expected
    .map(([code], index) => `${code.length}:${code}${index === 0 ? column - 1 : "\\d+"},`)
    .join("");
  const args = `[${expected.map(([, json]) => json).join(",")}]`;
  const opening = new RegExp(`^${SPANS_FORMAT},${expected.length},${issues}${args.length}:${escapeRegExp(args)}`);
  if (typeof result.spans !== "string" || !opening.test(result.spans)) {
    fail(`Unexpected ${label} issues: ${JSON.stringify(result.spans)}`);
  }
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function assertNativeEngineMangleVars(binding) {
  const [result, fanoutResult] = binding.transformBatch(
    [
      {
        filename: path.join(repoRoot, "fixtures", "mangle-vars.tsx"),
        source:
          "const Vars = ({ pad }) => <section><div sz={{ p: pad }} /><button sz={{ p: pad }} /></section>;",
      },
      {
        filename: path.join(repoRoot, "fixtures", "mangle-vars-fanout.tsx"),
        source:
          "const Vars = ({ pad, gap }) => <main><section><div sz={{ p: pad }} /><button sz={{ p: pad }} /></section><aside sz={{ p: gap }} /></main>;",
      },
    ],
    { mangleVars: true },
  );

  if (!result || !fanoutResult) {
    fail("Expected two mangleVars transform results.");
  }
  if (
    result.code !==
    'const Vars = ({ pad }) => <section style={{"--cz": __szSpacingVar(pad, "p")}}><div className="p-(--cz)" /><button className="p-(--cz)" /></section>;'
  ) {
    fail(`Unexpected mangleVars code: ${result.code}`);
  }
  if (
    JSON.stringify(result.classes) !== JSON.stringify(["p-(--cz)", "p-(--cz)"])
  ) {
    fail(`Unexpected mangleVars classes: ${JSON.stringify(result.classes)}`);
  }
  if (
    JSON.stringify(result.cssVariableMap) !==
    JSON.stringify([{ original: "--_sz-p", mangled: "--cz" }])
  ) {
    fail(
      `Unexpected mangleVars cssVariableMap: ${JSON.stringify(result.cssVariableMap)}`,
    );
  }
  if (
    result.metadata?.transformed !== true ||
    result.metadata?.producer !== "rust" ||
    result.metadata?.usesSpacingVar !== true
  ) {
    fail(`Unexpected mangleVars metadata: ${JSON.stringify(result.metadata)}`);
  }

  if (
    fanoutResult.code !==
    'const Vars = ({ pad, gap }) => <main><section style={{"--cz": __szSpacingVar(pad, "p")}}><div className="p-(--cz)" /><button className="p-(--cz)" /></section><aside className="p-(--sz)" style={{"--sz": __szSpacingVar(gap, "p")}} /></main>;'
  ) {
    fail(`Unexpected mangleVars fanout code: ${fanoutResult.code}`);
  }
  if (
    JSON.stringify(fanoutResult.classes) !==
    JSON.stringify(["p-(--cz)", "p-(--cz)", "p-(--sz)"])
  ) {
    fail(
      `Unexpected mangleVars fanout classes: ${JSON.stringify(fanoutResult.classes)}`,
    );
  }
  if (
    JSON.stringify(fanoutResult.cssVariableMap) !==
    JSON.stringify([
      { original: "--_sz-p", mangled: "--cz" },
      { original: "--_sz-p", mangled: "--sz" },
    ])
  ) {
    fail(
      `Unexpected mangleVars fanout cssVariableMap: ${JSON.stringify(fanoutResult.cssVariableMap)}`,
    );
  }
  if (
    fanoutResult.metadata?.transformed !== true ||
    fanoutResult.metadata?.producer !== "rust"
  ) {
    fail(
      `Unexpected mangleVars fanout metadata: ${JSON.stringify(fanoutResult.metadata)}`,
    );
  }
}

/**
 * Print a smoke failure and exit.
 *
 * @param {string} message Failure message.
 * @returns {never}
 */
function fail(message) {
  console.error(`[native-engine-smoke] ${message}`);
  process.exit(1);
}
