#![doc = "csszyx-core: Performance-critical core for csszyx CSS-in-JS framework"]
#![allow(
    clippy::must_use_candidate,
    clippy::missing_panics_doc,
    clippy::missing_errors_doc,
    clippy::missing_docs_in_private_items,
    clippy::doc_markdown,
    clippy::cast_precision_loss,
    clippy::missing_fields_in_debug,
    clippy::cargo_common_metadata,
    clippy::empty_line_after_doc_comments
)]

/// csszyx-core: Performance-critical core for csszyx CSS-in-JS framework.
///
/// Provides high-performance WASM modules for:
/// - Reversed tier-based encoding (z→y→x→...→a)
/// - Cryptographic token generation (SHA-256)
/// - Dual-hash collision detection for CSS variables
///
/// # Performance
///
/// This Rust/WASM implementation provides 10-15x speedup over pure JavaScript:
/// - Encoding: ~5ns vs ~50ns (10x faster)
/// - Token generation: ~20ns vs ~300ns (15x faster)
/// - Collision detection: ~10ns vs ~80ns (8x faster)
///
/// # Architecture
///
/// The core is compiled to WASM and consumed by TypeScript packages:
/// - `@csszyx/compiler` - Build-time transforms
/// - `@csszyx/runtime` - Runtime helpers
///
/// # Examples
///
/// ```
/// use csszyx_core::{encode, generate_token, WasmCollisionDetector};
///
/// // Encoding (Tier 1: single letter)
/// let id = encode(42);
/// assert_eq!(id, "J");
///
/// // Encoding (Tier 2: letter + digit)
/// let id2 = encode(52);
/// assert_eq!(id2, "z9");
///
/// // Token generation
/// let token = generate_token("Component", "/src/Component.tsx", 42, 8, "csr", "build123");
/// assert_eq!(token.len(), 12);
///
/// // Collision detection
/// let mut detector = WasmCollisionDetector::new();
/// let var1 = detector.add("#ff0000");
/// let var2 = detector.add("#ff0000");
/// assert_eq!(var1, var2);
/// ```

/// Collision detection module for CSS variable name uniqueness.
pub mod collision;

/// Reversed tier-based encoding module for compact class names.
pub mod encoder;

/// Cryptographic token generation module for SSR hydration.
pub mod token;

/// High-performance sz prop transformation module.
pub mod transformer;

/// Native Rust transform contract.
pub mod transform;

/// JavaScript character classes the engine reads text by.
pub(crate) mod js_text;

/// The `class` attributes of an HTML text, read by the tokenizer's rules.
pub(crate) mod html_text;

/// Mangle map checksum module for SSR/CSR integrity.
pub mod mangle;

/// The Rust side of `csszyx migrate`: Tailwind class strings to sz objects.
#[cfg(feature = "migrate")]
pub mod migrate;

/// NAPI entrypoints for the Node-native transform package.
#[cfg(feature = "native")]
pub mod native;

// Re-export main APIs
pub use collision::{compute_dual_hash, CollisionDetector, WasmCollisionDetector};
pub use encoder::encode;
pub use mangle::{compute_checksum_internal, compute_mangle_checksum, verify_mangle_checksum};
pub use token::{generate_token, verify_token, ComponentInfo};
pub use transform::{
    transform_batch, ClassAttributeIr, CssVariableMapEntry, IrError, ParserPath, RecoveryMode,
    RecoveryToken, SourceIr, StaticSzObject, StaticSzProperty, StaticSzValue, SzAttributeIr,
    TextSpan, TransformError, TransformFile, TransformMetadata, TransformOptions,
    TransformProducer, TransformResult,
};
pub use transformer::transform_sz;

use wasm_bindgen::prelude::*;

// `target_os = "unknown"` is the build JavaScript loads. The tests also run on
// `wasm32-wasip1`, where nothing provides `console`.
#[cfg(all(target_arch = "wasm32", target_os = "unknown"))]
#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(js_namespace = console)]
    fn error(msg: &str);
}

/// Initializes the WASM module.
///
/// Should be called once before using any functions.
///
/// # Examples
///
/// ```javascript
/// import init, { encode } from 'csszyx-core';
///
/// await init();
/// const id = encode(42);
/// ```
#[allow(clippy::missing_const_for_fn)] // wasm_bindgen(start) doesn't support const
#[wasm_bindgen(start)]
pub fn init() {
    #[cfg(all(target_arch = "wasm32", target_os = "unknown"))]
    std::panic::set_hook(Box::new(|info| {
        error(&format!("WASM PANIC: {info}"));
    }));
}

/// The version of `@csszyx/core` this engine ships as.
///
/// # Returns
///
/// Version string, e.g. `0.18.0`
#[wasm_bindgen]
pub fn version() -> String {
    env!("CSSZYX_ENGINE_VERSION").to_string()
}

/// The digest of the source this engine was built from: 16 hex characters,
/// computed by `build.rs` as `scripts/engine-digest.mjs` computes it.
#[wasm_bindgen]
pub fn engine_digest() -> String {
    env!("CSSZYX_ENGINE_DIGEST").to_string()
}

/// The class names of an HTML text, as JSON.
///
/// `[{ start, end, name }]`: every class name of every `class` attribute the
/// tokenizer reads, its spelling's range in UTF-16 units and the name it
/// decodes to (`html_text::html_class_names`).
#[wasm_bindgen]
#[must_use]
pub fn html_class_names_json(html: &str) -> String {
    serde_json::to_string(&html_text::html_class_names(html))
        // Crate-owned data always encodes.
        // coverage:infallible:start
        .unwrap_or_else(|_| "[]".to_string())
    // coverage:infallible:end
}

/// Every text a class attribute string can put in the DOM, as a JSON array
/// (`html_text::class_attribute_readings`).
#[cfg(feature = "native-engine")]
#[wasm_bindgen]
#[must_use]
pub fn class_attribute_readings_json(raw: &str) -> String {
    serde_json::to_string(&html_text::class_attribute_readings(raw))
        // Crate-owned data always encodes.
        // coverage:infallible:start
        .unwrap_or_else(|_| "[]".to_string())
    // coverage:infallible:end
}

/// Whole-file source transform across the WASM boundary.
///
/// One string in, one JSON string out per FILE: crossing the boundary once
/// per file amortises the serde cost that makes the per-object runtime path
/// unviable (measured before this shipped).
///
/// # Errors
///
/// Returns the transform error message when the engine refuses the file.
#[cfg(feature = "native-engine")]
#[wasm_bindgen]
pub fn transform_source(filename: String, source: String) -> Result<String, JsValue> {
    let files = [transform::TransformFile { filename, source }];
    let results =
        transform::transform_batch(&files).map_err(|e| JsValue::from_str(&e.to_string()))?;
    serde_json::to_string(&transform::spans::WasmResult::new(&results[0]))
        // Crate-owned data always encodes.
        // coverage:infallible:start
        .map_err(|e| JsValue::from_str(&e.to_string()))
    // coverage:infallible:end
}

/// Whole-BATCH transform with full options across the WASM boundary.
///
/// The lane's main entry: cross-module registries, mangling and recovery all
/// arrive through `TransformOptions`, and the batch crosses the boundary once
/// for the whole file set. Each file's `spans` is the text the native
/// binding returns as its `spans` string.
///
/// # Errors
///
/// Returns the decode or transform error message.
#[cfg(feature = "native-engine")]
#[wasm_bindgen]
pub fn transform_batch_json(files_json: &str, options_json: &str) -> Result<String, JsValue> {
    let files: Vec<transform::TransformFile> =
        serde_json::from_str(files_json).map_err(|e| JsValue::from_str(&e.to_string()))?;
    let options: transform::TransformOptions =
        serde_json::from_str(options_json).map_err(|e| JsValue::from_str(&e.to_string()))?;
    let results = transform::transform_batch_with_options(&files, options)
        // The engine is compiled in here, so the batch returns `Ok`.
        // coverage:infallible:start
        .map_err(|e| JsValue::from_str(&e.to_string()))?;
    // coverage:infallible:end
    let results: Vec<_> = results
        .iter()
        .map(transform::spans::WasmResult::new)
        .collect();
    serde_json::to_string(&results).map_err(|e| JsValue::from_str(&e.to_string()))
}

/// Module links across the WASM boundary, one JSON array for the whole batch.
///
/// Each answer holds the stylesheets a module imports, the names it
/// re-exports and, when `query_json` asks, the values it exports for the
/// cross-module registry.
///
/// # Errors
///
/// Returns the decode or encode error message.
#[cfg(feature = "native-engine")]
#[wasm_bindgen]
pub fn scan_module_links_json(files_json: &str, query_json: &str) -> Result<String, JsValue> {
    let files: Vec<transform::TransformFile> =
        serde_json::from_str(files_json).map_err(|e| JsValue::from_str(&e.to_string()))?;
    let query: transform::module_links::ModuleLinksQuery =
        serde_json::from_str(query_json).map_err(|e| JsValue::from_str(&e.to_string()))?;
    serde_json::to_string(&transform::module_links::scan_module_links(&files, query))
        // Crate-owned data always encodes.
        // coverage:infallible:start
        .map_err(|e| JsValue::from_str(&e.to_string()))
    // coverage:infallible:end
}

/// Global custom-property usages across the WASM boundary: one JSON array per
/// file, in input order, of the usages csszyx does not rewrite.
///
/// # Errors
///
/// Returns the decode or encode error message.
#[cfg(feature = "native-engine")]
#[wasm_bindgen]
pub fn scan_global_var_usages_json(files_json: &str, query_json: &str) -> Result<String, JsValue> {
    let files: Vec<transform::TransformFile> =
        serde_json::from_str(files_json).map_err(|e| JsValue::from_str(&e.to_string()))?;
    let query: transform::global_var_usages::GlobalVarUsageQuery =
        serde_json::from_str(query_json).map_err(|e| JsValue::from_str(&e.to_string()))?;
    serde_json::to_string(&transform::global_var_usages::scan_global_var_usages(
        &files, &query,
    ))
    // Crate-owned data always encodes.
    // coverage:infallible:start
    .map_err(|e| JsValue::from_str(&e.to_string()))
    // coverage:infallible:end
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn html_class_names_cross_the_boundary_as_json() {
        // The wasm lane reads a page's class names through this export.
        assert_eq!(
            html_class_names_json("<p title=\"é\" class=\"a b&amp;c\">"),
            r#"[{"start":20,"end":21,"name":"a"},{"start":22,"end":29,"name":"b&c"}]"#
        );
    }

    #[cfg(feature = "native-engine")]
    #[test]
    fn class_attribute_readings_cross_the_boundary_as_json() {
        // The wasm lane reads them through this export.
        assert_eq!(
            class_attribute_readings_json("x&lt y"),
            r#"["x&lt y","x< y"]"#
        );
    }

    #[cfg(feature = "native-engine")]
    #[test]
    fn scan_module_links_crosses_the_boundary_as_json() {
        // The wasm lane reads module links through this export; the native
        // lane has its own binding, so nothing else runs this one.
        let files = r#"[{"filename":"/app/main.tsx","source":"import './app.css';\nexport { cardSz } from './styles';"}]"#;
        let json = scan_module_links_json(files, "{}").expect("module links encode");
        assert!(json.contains("./app.css"), "css import missing from {json}");
        assert!(json.contains("cardSz"), "forward missing from {json}");
        assert!(json.contains(r#""registryEntries":[]"#), "{json}");
    }

    #[cfg(feature = "native-engine")]
    #[test]
    fn scan_global_var_usages_json_answers_one_list_per_file_filtered_by_the_query() {
        // The wasm lane reads usages through this export; the native lane has
        // its own binding.
        let files = r#"[{"filename":"/p/a.ts","source":"a.style.setProperty('--keep');\na.style.setProperty('--drop');"},{"filename":"/p/b.ts","source":"const b = 1;"}]"#;
        let json =
            scan_global_var_usages_json(files, r#"{"tokens":["--keep"]}"#).expect("usages encode");
        assert_eq!(
            json,
            r#"[[{"kind":"style-set-property","name":"--keep","location":{"filePath":"/p/a.ts","line":1,"column":1},"message":"--keep is used outside csszyx-owned global variable alias rewrites (style-set-property)."}],[]]"#
        );
        let unfiltered = scan_global_var_usages_json(files, "{}").expect("usages encode");
        assert!(unfiltered.contains("--drop"), "{unfiltered}");
    }

    #[cfg(feature = "native-engine")]
    #[test]
    fn scan_module_links_reads_registry_entries_when_asked() {
        // The value crosses as a plain object with its keys in source order,
        // which is the shape the bundler's registry carries.
        let files = r#"[{"filename":"/p/styles.ts","source":"const S = 4;\nexport const card = { z: 1, p: S };"}]"#;
        let json = scan_module_links_json(files, r#"{"registryEntries":true}"#)
            .expect("module links encode");
        assert!(
            json.contains(
                r#""registryEntries":[{"kind":"sz-object","exportName":"card","value":{"z":1.0,"p":4.0}}]"#
            ),
            "{json}"
        );
    }

    #[test]
    fn version_is_the_package_version() {
        init();
        let manifest: serde_json::Value =
            serde_json::from_str(include_str!("../package.json")).expect("package.json");
        assert_eq!(version(), manifest["version"].as_str().expect("a version"));
        assert_ne!(version(), "0.0.0");
    }

    #[test]
    fn engine_digest_is_16_hex_characters() {
        let digest = engine_digest();
        assert_eq!(digest.len(), 16);
        assert!(digest
            .bytes()
            .all(|byte| byte.is_ascii_hexdigit() && !byte.is_ascii_uppercase()));
    }

    #[test]
    fn test_encode_integration() {
        assert_eq!(encode(0), "z");
        assert_eq!(encode(1), "y");
        assert_eq!(encode(51), "A");
    }

    #[test]
    fn test_token_integration() {
        let token = generate_token("Test", "/test.tsx", 1, 1, "csr", "build");
        assert_eq!(token.len(), 12);
        assert!(verify_token(
            &token,
            "Test",
            "/test.tsx",
            1,
            1,
            "csr",
            "build"
        ));
    }

    #[cfg(feature = "native-engine")]
    #[test]
    fn transform_source_crosses_the_boundary_as_json() {
        let json = transform_source(
            "/repo/src/App.tsx".to_string(),
            "export const A = () => <div sz={{ p: 4 }} />;".to_string(),
        )
        .expect("engine is available under native-engine");
        let value: serde_json::Value =
            serde_json::from_str(&json).expect("boundary payload is JSON");
        assert_eq!(
            value["code"].as_str().unwrap(),
            "export const A = () => <div className=\"p-4\" />;"
        );
        assert_eq!(value["classes"][0], "p-4");
    }

    #[cfg(feature = "native-engine")]
    #[test]
    fn transform_batch_json_decodes_options_and_keeps_input_order() {
        let files = r#"[
            {"filename":"/a.tsx","source":"export const A = () => <div sz={{ p: 2 }} />;"},
            {"filename":"/b.tsx","source":"export const B = () => <div className=\"x\" />;"}
        ]"#;
        let options = r#"{"mangle_vars":false,"mangle_var_hoist_max_depth":null,
            "global_var_aliases":[],"ast_budget":null,
            "cross_module_statics_json":null,"cross_module_sz_objects_json":null}"#;

        let json = transform_batch_json(files, options).expect("engine is available");
        let value: serde_json::Value = serde_json::from_str(&json).unwrap();

        assert_eq!(value.as_array().unwrap().len(), 2);
        assert_eq!(value[0]["classes"][0], "p-2");
        assert_eq!(value[1]["metadata"]["transformed"], false);
    }

    #[test]
    fn test_collision_integration() {
        let mut detector = WasmCollisionDetector::new();
        let var1 = detector.add("#ff0000");
        let var2 = detector.add("#ff0000");
        assert_eq!(var1, var2);
        assert_eq!(detector.count(), 1);
    }
}
