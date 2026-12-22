//! Native Rust transform contract.
//!
//! This module defines the stable Rust-side request/result shape shared by the
//! native engine, NAPI bindings, and JavaScript wrapper.

#[cfg(feature = "native-engine")]
pub(crate) mod class_mark;
mod contract;
#[cfg(feature = "native-engine")]
pub(crate) mod css_var_hoist_planner;
#[cfg(feature = "native-engine")]
pub(crate) mod css_var_planner;
#[cfg(feature = "native-engine")]
pub(crate) mod diagnostics;
#[cfg(feature = "native-engine")]
#[allow(dead_code)]
pub(crate) mod engine;
pub(crate) mod fast_path;
pub(crate) mod generated;
#[cfg(feature = "native-engine")]
pub(crate) mod global_var_aliases;
#[cfg(feature = "native-engine")]
pub mod global_var_usages;
// Read by `rewrite`, which builds without the engine too.
#[allow(dead_code)]
pub(crate) mod helper_names;
mod ir;
#[cfg(any(feature = "native-engine", feature = "migrate"))]
pub(crate) mod jsx_text;
#[cfg(feature = "native-engine")]
mod lone_surrogate;
pub mod lower;
pub mod merge;
#[cfg(feature = "native-engine")]
pub mod module_links;
#[cfg(feature = "native-engine")]
#[allow(dead_code)]
pub(crate) mod parser;
#[cfg(feature = "native-engine")]
pub(crate) mod recovery;
#[cfg(feature = "native-engine")]
pub mod registry_entries;
#[cfg(feature = "native-engine")]
#[allow(dead_code)]
pub(crate) mod rewrite;
#[cfg(feature = "native-engine")]
#[allow(dead_code)]
pub(crate) mod scope;
#[cfg(any(feature = "native-engine", feature = "migrate"))]
pub(crate) mod source_nesting;
#[cfg(feature = "native-engine")]
mod source_walk;
pub mod spans;
#[cfg(feature = "native-engine")]
pub(crate) mod szv_precompile;
#[cfg(test)]
pub(crate) mod test_rng;
#[cfg(feature = "native-engine")]
pub(crate) mod var_hostile;

#[cfg(not(feature = "native-engine"))]
use fast_path::{triage_source, FastPathTriage};
#[cfg(feature = "native-engine")]
#[cfg(all(feature = "native-engine", not(target_arch = "wasm32")))]
use rayon::prelude::*;

pub use contract::{
    ArgValue, Args, CssVariableMapEntry, GlobalVarAliasEntry, Issue, ParserPath, RecoveryMode,
    RecoveryToken, TransformFile, TransformMetadata, TransformOptions, TransformProducer,
    TransformResult, TransformTimings,
};
pub use generated::diagnostic_codes::{DiagnosticCode, DIAGNOSTIC_CODES};
pub use ir::{
    ClassAttributeIr, DeferredVariantKeyIr, DroppedKeyReason, DroppedSzKeyIr,
    DuplicateSzAttributeIr, DynamicCssVarCategory, DynamicCssVarIr, DynamicGroupConflictIr,
    IrError, JsxOpeningElementIr, RecoveryAttributeIr, RewriteScope, RuntimeFallbackDiagnosticIr,
    RuntimeFallbackKindIr, SafeStyleSpreadBranchIr, SafeStyleSpreadExpressionIr, SafeStyleSpreadIr,
    SafeStyleSpreadObjectIr, SafeStyleSpreadValueIr, SiteFallbackIr, SourceIr, SpreadSplitClassIr,
    StaticArrayPartIr, StaticSzObject, StaticSzProperty, StaticSzValue, StaticTernaryArmIr,
    StaticTernaryIr, StyleAttributeIr, SzAttributeIr, SzFallbackSiteIr, SzrImportRewriteIr,
    SzsAttributeIr, SzsDiagnosticIr, SzsSlotEntryIr, SzvReplacementIr, SzvTableInsertionIr,
    TextSpan, UnsupportedRecoveryIr,
};

/// Error returned when the Rust transform engine cannot run in this build.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TransformError {
    /// The native transform requires the `native-engine` Cargo feature.
    NotImplemented,
}

impl std::fmt::Display for TransformError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::NotImplemented => {
                f.write_str("csszyx Rust transform core requires the native-engine feature")
            }
        }
    }
}

impl std::error::Error for TransformError {}

/// Transforms a batch of files with the native Rust core.
///
/// # Errors
///
/// Returns [`TransformError::NotImplemented`] when this crate was built without
/// the native engine feature.
#[allow(clippy::missing_const_for_fn)]
pub fn transform_batch(files: &[TransformFile]) -> Result<Vec<TransformResult>, TransformError> {
    transform_batch_with_options(files, TransformOptions::default())
}

/// Transforms a batch of files with explicit native options.
///
/// # Errors
///
/// Returns [`TransformError::NotImplemented`] when this crate was built without
/// the native engine feature.
#[allow(clippy::missing_const_for_fn, clippy::needless_pass_by_value)]
pub fn transform_batch_with_options(
    files: &[TransformFile],
    options: TransformOptions,
) -> Result<Vec<TransformResult>, TransformError> {
    #[cfg(feature = "native-engine")]
    {
        let mut options = options;
        let table = engine::BatchMergeTable::read(options.merge_table_json.take().as_deref());
        Ok(map_files(files, |file| {
            engine::transform_file_with_table(file, options.clone(), &table)
        }))
    }

    #[cfg(not(feature = "native-engine"))]
    {
        let _ = options;
        let _needs_parser = files
            .iter()
            .any(|file| matches!(triage_source(file), FastPathTriage::NeedsParser(_)));
        Err(TransformError::NotImplemented)
    }
}

/// Run `read` on every file, results in input order: on the rayon pool
/// natively, one after another on wasm, which has no threads to run a pool on.
#[cfg(feature = "native-engine")]
pub(crate) fn map_files<R: Send>(
    files: &[TransformFile],
    read: impl Fn(&TransformFile) -> R + Sync + Send,
) -> Vec<R> {
    #[cfg(not(target_arch = "wasm32"))]
    return files.par_iter().map(read).collect();
    #[cfg(target_arch = "wasm32")]
    return files.iter().map(read).collect();
}

#[cfg(test)]
mod tests {
    use super::TransformError;
    use super::{transform_batch, TransformFile};

    #[test]
    fn transform_error_has_a_stable_public_message() {
        let error = TransformError::NotImplemented;

        assert_eq!(
            error.to_string(),
            "csszyx Rust transform core requires the native-engine feature"
        );
        assert!(std::error::Error::source(&error).is_none());
    }

    #[cfg(not(feature = "native-engine"))]
    #[test]
    fn transform_batch_requires_native_engine_feature() {
        let files = [TransformFile {
            filename: "/repo/src/App.tsx".to_string(),
            source: "const App = () => <div sz={{ p: 4 }} />;".to_string(),
        }];

        assert_eq!(transform_batch(&files), Err(TransformError::NotImplemented));
    }

    /// One table serves every file of a batch, and so does its refusal.
    #[cfg(feature = "native-engine")]
    #[test]
    fn every_file_of_a_batch_reads_the_one_table() {
        let file = |name: &str| TransformFile {
            filename: format!("/repo/src/{name}.tsx"),
            source: "const App = () => <div sz={{ pb: 2, p: 4 }} />;".to_string(),
        };
        let files = [file("A"), file("B"), file("C")];
        let with = |json: &str| super::TransformOptions {
            merge_table_json: Some(json.to_string()),
            ..super::TransformOptions::default()
        };
        let merged = super::transform_batch_with_options(
            &files,
            with(r#"{"format":1,"signatures":{"p-4":0,"pb-2":1},"coverage":[[1],[]]}"#),
        )
        .expect("native engine result");
        for result in &merged {
            assert_eq!(result.code, "const App = () => <div className=\"p-4\" />;");
            assert!(result.merge_groups.is_empty() && result.issues.is_empty());
        }
        let refused =
            super::transform_batch_with_options(&files, with("[]")).expect("native engine result");
        for result in &refused {
            assert_eq!(
                result.code,
                "const App = () => <div className=\"pb-2 p-4\" />;"
            );
            assert_eq!(result.issues.len(), 1);
            assert_eq!(
                result.merge_groups.len(),
                1,
                "a refused table merges nothing"
            );
        }
    }

    #[cfg(feature = "native-engine")]
    #[test]
    fn transform_batch_uses_native_engine_when_enabled() {
        let files = [
            TransformFile {
                filename: "/repo/src/App.tsx".to_string(),
                source: "const App = () => <div sz={{ p: 4 }} />;".to_string(),
            },
            TransformFile {
                filename: "/repo/src/Plain.tsx".to_string(),
                source: "const Plain = () => <div className=\"x\" />;".to_string(),
            },
        ];

        let results = transform_batch(&files).expect("native engine result");

        assert_eq!(results.len(), 2);
        assert_eq!(
            results[0].code,
            "const App = () => <div className=\"p-4\" />;"
        );
        assert!(results[0].metadata.transformed);
        assert_eq!(results[0].classes, ["p-4"]);
        assert_eq!(results[1].code, files[1].source);
        assert!(!results[1].metadata.transformed);
        assert_eq!(results[1].classes, [] as [String; 0]);
    }
}
